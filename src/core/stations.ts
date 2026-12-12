// Snapshot placement and queue materialization (R-BTN-39, R-BTN-70).
import { nonScheduling } from './stateVersion';
import { logEvent } from './db';
import { extendsPath, graphOf, leaves, modelsOutsideWork, onGraph, resolveLeg, type Graph, type Step } from './graph';
import { missingQueuedLeg, type PostedStation } from './board';
import type { Store } from './ports';
import { meetsRequiredBar, requiredBarCovers, type RequiredBar } from './admin';
import { qualify } from './validate';
import { repositoryOf } from './registry';
import type { History } from './history';
import { BATON_WAITS } from './blocks';
import { ticketInputs } from './contracts';
import { legacyExhaustion } from './retryState';

/** The placement and bars of a ticket after applying the snapshot. */
export interface Seen {
  station: string;
  path: Step[];
  bars: Record<string, string[]>;
}

export type ClosingPosition = { parent: string | null; course_id: string; station: string | null; path: string | null };

/** A queued or next leg as `ticket_next_legs` holds it. */
type NextRow = { leg: string; state: string; waiting_on: string | null; ready_since: number | null; waiting_since: number | null };

/** What a post finds stored for one live ticket before it applies its station (B-241): read for
 *  the whole repository in three queries, not seven per ticket, so a post whose tickets did not
 *  move reads its rows once and writes nothing. */
interface Stored {
  course_id: string;
  baton_closed: boolean;
  station: { station: string; path: string; path_len: number; to_end: number; next_leg: string | null; next_source: string; handoff_url: string | null; observation: number; person_expires_at: number | null; implied_station: string | null } | null;
  next: NextRow[];
  bars: { leg: string; tag: string }[];
}

/** A wait Baton stores itself (R-BTN-78's `BATON_WAITS`), not one a sync posts. */
function batonWait(on: string | null | undefined): boolean {
  return on != null && (BATON_WAITS as readonly string[]).includes(on);
}

export class Stations {
  private graphs = new Map<string, Graph | null>();

  constructor(private readonly c: { store: Store; now: () => number; requiredBars: (repo: string) => RequiredBar[]; history: Pick<History, 'record' | 'discrepancy'> }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }
  private exec(q: string, ...p: unknown[]) {
    return this.c.store.exec(q, ...p);
  }

  /** The graph of a repository's course in force, or null when it has none. Cached until the next
   *  board post, which resets it before and after it runs and again once its registry is applied:
   *  the course table changes only there. */
  graph(repo: string, course: string): Graph | null {
    const key = `${repo}\u0000${course}`;
    if (!this.graphs.has(key)) {
      const row = this.rows<{ course_json: string }>('SELECT course_json FROM courses WHERE repository_id = ? AND id = ?', repo, course)[0];
      this.graphs.set(key, row ? graphOf(JSON.parse(row.course_json)) : null);
    }
    return this.graphs.get(key)!;
  }

  /** Forget the cached graphs: a registry was applied. */
  reset() {
    this.graphs.clear();
  }

  /** The interim post's stations (docs until R3-1233), which place nothing: each ticket rests at
   *  its course's start with the start leg queued, ready exactly when factory-state calls the
   *  item ready. Interim tickets therefore claim as before, and run their legs by `advance`. */
  interim(repo: string, items: { id: string; course: string; node: string }[]): Map<string, PostedStation> {
    const out = new Map<string, PostedStation>();
    for (const it of items) {
      const g = this.graph(repo, it.course);
      if (!g) continue;
      const ready = it.node.startsWith('ready-');
      out.set(it.id, {
        station: g.start, path: [], next_leg: g.startLeg, next_source: 'course', handoff_url: null,
        next: [{ leg: g.startLeg, state: ready ? 'ready' : 'waiting', waiting_on: ready ? null : it.node.slice(0, 64) }], bars: {},
      });
    }
    return out;
  }

  /**
   * Write a snapshot's stations for the repository's live tickets (by local id) and its closures.
   * A station naming a station or leg the course file does not have — the file or the sync is
   * wrong — places the ticket nowhere and logs `off-graph`, so it is never offered on a guess. A
   * path with invalid edges is recorded as `off-graph` but still stored. Returns the bars of
   * each placed ticket, by qualified id.
   */
  apply(repo: string, sha: string, observation: number, stations: Map<string, PostedStation>, closed: { id: string; as: 'done' | 'withdrawn' }[], at: number, closingPositions?: ReadonlyMap<string, ClosingPosition>): Map<string, Seen> {
    const seen = new Map<string, Seen>();
    // The reading that placed every station row before this one (R-BTN-62): a row this post
    // leaves unchanged keeps its own, older `observation`, so the repository's stands for it.
    const placedBefore = this.rows<{ n: number | null }>('SELECT stations_observation AS n FROM board_head WHERE repository_id = ?', repo)[0]?.n ?? 0;
    nonScheduling(this.c.store, () => this.exec('UPDATE board_head SET stations_observation = ? WHERE repository_id = ?', observation, repo));
    // B-241: the repository's stored stations, next legs and bars, and its required bars, read
    // once for the post; each ticket's writes touch only its own rows, so what was read for the
    // others stays true while the loop runs.
    const stored = this.storedOf(repo);
    // Placement runs before confirmation. Keep an unconfirmed holder's recorded arrival
    // through the post that settles it, even on courses that still accept legacy placement.
    const pending = new Set(this.rows<{ ticket_id: string }>(
      `SELECT c.ticket_id FROM claims c INDEXED BY claims_unconfirmed CROSS JOIN ticket_stations s ON s.ticket_id = c.ticket_id
       WHERE c.status = 'completed' AND c.confirmed_at IS NULL AND c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';'
         AND s.next_source = 'baton' AND s.station = c.station`, repo, repo).map((c) => c.ticket_id));
    const required = this.c.requiredBars(repo);
    for (const [local, postedStation] of stations) {
      const id = qualify(repo, local);
      const t = stored.get(id);
      if (!t || t.baton_closed) continue;
      const g = this.graph(repo, t.course_id);
      let given = postedStation;
      if (g?.legRenames.size) {
        // R-BTN-64: placement and readiness must compare current leg names, not aliases.
        const name = (leg: string) => resolveLeg(g, leg) ?? leg;
        given = { ...given, next_leg: given.next_leg == null ? null : name(given.next_leg),
          next: given.next.map((n) => ({ ...n, leg: name(n.leg) })) };
      }
      const outside = g != null && modelsOutsideWork(g);
      const prevRow = t.station;
      const prev = prevRow ? (JSON.parse(prevRow.path) as Step[]) : null;
      let st = given;
      // A holder's terminal arrival stands even after confirmation. The post still supplies
      // bars for judgement, but cannot queue a continuation at an ordinary terminal station.
      if (g && prevRow?.next_source === 'baton' && g.ends.has(prevRow.station)) {
        st = { ...given, station: prevRow.station, path: prev!, next_leg: null, next: [],
          next_source: 'baton', handoff_url: null };
      } else if (g && prevRow?.next_source === 'baton' && prevRow.next_leg && g.legs.get(prevRow.next_leg)?.person) {
        // A sync cannot replace the person's queued turn with a runner leg (R-BTN-116).
        st = { ...given, station: prevRow.station, path: prev!, next_leg: prevRow.next_leg, next_source: 'baton',
          handoff_url: prevRow.handoff_url, next: [{ leg: prevRow.next_leg, state: 'ready', waiting_on: null }] };
      } else if (g && !outside && prevRow?.next_source === 'baton' && prevRow.next_leg == null
        && g.legs.get(prev?.at(-1)?.leg ?? '')?.answerSource === 'person') {
        // A placement after a direct answer must extend the accepted arrival, not undo it.
        const next = given.next_leg == null ? undefined : g.legs.get(given.next_leg);
        const matches = given.station === prevRow.station && JSON.stringify(given.path) === prevRow.path
          && next?.from.includes(prevRow.station) && !next.person && !next.arrives && !next.reconciles;
        st = { ...given, station: prevRow.station, path: prev!, next_leg: matches ? given.next_leg : null,
          next: matches ? given.next.filter((n) => n.leg === given.next_leg) : [], next_source: 'baton', handoff_url: null };
      } else if (!outside && pending.has(id) && prevRow?.station === given.station
        && prevRow.path === JSON.stringify(given.path)
        && (prevRow.next_leg == null || given.next_leg === prevRow.next_leg)) {
        // An exact echo can supply readiness and a hand-off, or fill an empty queue.
        // If it proposes a different continuation, project readiness onto Baton's queue below.
        st = { ...given, next_source: 'baton' };
      } else if (g && (outside || pending.has(id))) {
        const station = prevRow?.station ?? g.start;
        const queued = prevRow ? prevRow.next_leg : g.startLeg;
        const waiting = queued == null ? undefined : g.legs.get(queued);
        const replacement = given.next_leg == null ? undefined : g.legs.get(given.next_leg);
        const runnerLeg = replacement?.from.includes(station) && !replacement.arrives && !replacement.reconciles && !replacement.person;
        const idle = () => !this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active'", id).length;
        // A completed leg can suspend without a continuation. A course observation
        // may queue the next runner leg, but only on the exact accepted arrival.
        const resume = queued == null && prevRow?.next_source === 'baton' && given.station === station
          && prevRow.path === JSON.stringify(given.path) && runnerLeg && idle();
        // A station function can retire a queued runner leg and offer an alternative at
        // the same station. It still cannot supply a new station or amend Baton's path.
        const switchExhausted = outside && waiting && !waiting.arrives && !waiting.reconciles && !waiting.person
          && runnerLeg && !prevRow?.handoff_url
          && !t.next.some((n) => n.leg === queued && ['routed', 'expired'].includes(n.waiting_on ?? ''))
          && given.next.some((n) => n.leg === queued && n.state === 'waiting' && n.waiting_on === 'exhausted')
          && given.next.some((n) => n.leg === given.next_leg && (n.state === 'ready'
            || (given.station === station && (n.waiting_on === 'owner' || n.waiting_on === 'ci'))))
          && idle();
        const next_leg = resume || switchExhausted ? given.next_leg : queued;
        const old = t.next.find((n) => n.leg === next_leg);
        const posted = switchExhausted || given.station === station ? given.next.find((n) => n.leg === next_leg) : undefined;
        st = { ...given, station, next_leg, path: prev ?? [], next_source: prevRow?.next_source ?? 'course',
          handoff_url: prevRow?.handoff_url ?? null, next: next_leg == null ? [] : [posted ?? {
            leg: next_leg, state: old?.state === 'waiting' ? 'waiting' : 'ready', waiting_on: old?.waiting_on ?? null,
          }] };
      }
      const unknown = !g ? 'no course in force' : this.unknownNames(g, st);
      if (unknown) {
        this.clear(id);
        // Once per distinct fault, not on every snapshot that repeats it (the sync posts every
        // 15 minutes).
        const last = this.rows<{ why: string | null }>(
          `SELECT json_extract(detail_json, '$.why') AS why FROM events WHERE ticket_id = ? AND kind = 'off-graph' ORDER BY seq DESC LIMIT 1`, id)[0];
        if (last?.why !== unknown) this.offGraph(repo, id, { observation, why: unknown });
        continue;
      }
      // R-BTN-39, R-BTN-116: a position Baton itself wrote — an applied person's answer or
      // expiry — stands until git shows the ticket further along. The sync's echo carries the
      // person step the answer rode, so its path extends Baton's; an answer written only to
      // Baton (`baton decision answer`, the dashboard) never rides git, and the ticket's next
      // leg still counts: a posted path that follows the file from its start, covers at least
      // as many steps and ends no farther from the end (`to_end`) releases the guard too — git
      // wins (§2e). A snapshot still placing the ticket where it stood before the answer — a
      // shorter path, or one sideways — does not undo the answer: the station function reads
      // the answer's `answer:` and catches up, and until it does, Baton's own record is the
      // position — for the claims' judgement too, which reads `seen`: the stored position, not
      // the stale post. Nothing is logged — about what Baton owns there is no disagreement
      // (R-BTN-39).
      if (prevRow && prevRow.next_source === 'baton' && !extendsPath(g!, prev!, st.path, g!.start)) {
        const ours = g!.toEnd.get(prevRow.station);
        const asFar = ours == null
          || (onGraph(g!, st.path) && st.path.length >= prev!.length && (g!.toEnd.get(st.station) ?? Infinity) <= ours);
        if (!asFar) {
          if (prevRow.implied_station !== given.station) {
            nonScheduling(this.c.store, () => this.exec('UPDATE ticket_stations SET implied_station = ? WHERE ticket_id = ?', given.station, id));
          }
          seen.set(id, { station: prevRow.station, path: prev!, bars: st.bars });
          continue;
        }
      }
      if (!onGraph(g!, st.path)) this.offGraph(repo, id, { observation, why: 'the path does not follow the course file from its start', path: st.path });
      this.write(id, g!, st, sha, observation, at, required, t);
      if (prevRow?.implied_station !== given.station) {
        nonScheduling(this.c.store, () => this.exec('UPDATE ticket_stations SET implied_station = ? WHERE ticket_id = ?', given.station, id));
      }
      // R-BTN-81: git moved the ticket and no claim said so — someone else's work.
      if (prevRow && (prevRow.station !== st.station || prevRow.path !== JSON.stringify(st.path)) && !this.claimMoved(id, st.station, Math.max(prevRow.observation, placedBefore))) {
        this.c.history.record(id, { kind: 'git-moved', reached: st.station, next_leg: st.next_leg, detail: { from: prevRow.station, to: st.station, path: st.path, observation, next_source: st.next_source } });
      }
      seen.set(id, { station: st.station, path: st.path, bars: st.bars });
    }
    for (const c of closed) {
      // The first snapshot to report a closure stands (R-BTN-10 compares its observation).
      // R-BTN-86: the relation outlives the close — the parent the closing ticket's row held,
      // passed by the materialization that just dropped it (or read from the row a held
      // history's refresh still leaves standing).
      const closing = closingPositions?.get(c.id);
      const parent = closing?.parent
        ?? this.rows<{ parent: string | null }>('SELECT parent FROM tickets WHERE id = ?', qualify(repo, c.id))[0]?.parent
        ?? null;
      const id = qualify(repo, c.id);
      const previous = stored.get(id);
      const position = previous?.station;
      this.exec(`INSERT INTO closed_tickets (ticket_id, closed_as, observation, closed_at, parent, final_station, final_path, course_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ticket_id) DO NOTHING`,
        id, c.as, observation, at, parent, closing?.station ?? position?.station ?? null, closing?.path ?? position?.path ?? null, closing?.course_id ?? previous?.course_id ?? null);
    }
    return seen;
  }

  /** R-BTN-83 (S-BTN-312): read the final placement, including any move by a sync attestation. */
  missingNext(repo: string): Set<string> {
    const missing = new Set<string>();
    for (const row of this.rows<{ id: string; course_id: string; station: string; next_leg: null }>(
      `SELECT t.id, t.course_id, s.station, s.next_leg FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE t.repository_id = ? AND s.next_leg IS NULL
         AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)
         AND NOT EXISTS (SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = t.id AND d.source = 'sync' AND d.leg = '')
         AND NOT EXISTS (SELECT 1 FROM ticket_overrides o WHERE o.ticket_id = t.id AND o.hold_reason = 'parked')`, repo)) {
      const g = this.graph(repo, row.course_id);
      if (g?.stations.has(row.station) && missingQueuedLeg(row, g.ends)) missing.add(row.id);
    }
    return missing;
  }

  /** Every live ticket of the repository with its stored station, next legs and bars (B-241).
   *  A ticket's id is `<repository>:<local id>`, so the repository's rows of a table keyed by
   *  ticket are the key range from `<repository>:` up to `<repository>;` (';' follows ':'). */
  private storedOf(repo: string): Map<string, Stored> {
    const out = new Map<string, Stored>(this.rows<{ id: string; course_id: string; baton_owned: number | null; station: string | null; path: string; path_len: number; to_end: number;
      next_leg: string | null; next_source: string; handoff_url: string | null; observation: number; person_expires_at: number | null; implied_station: string | null }>(
      `SELECT t.id, t.course_id, c.baton_owned, s.station, s.path, s.path_len, s.to_end, s.next_leg, s.next_source, s.handoff_url, s.observation, s.person_expires_at, s.implied_station
       FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id LEFT JOIN closed_tickets c ON c.ticket_id = t.id
       WHERE t.repository_id = ?`, repo)
      .map(({ id, course_id, baton_owned, ...s }) => [id, { course_id, baton_closed: !!baton_owned, station: s.station == null ? null : (s as NonNullable<Stored['station']>), next: [], bars: [] }]));
    for (const n of this.rows<NextRow & { ticket_id: string }>(
      `SELECT ticket_id, leg, state, waiting_on, ready_since, waiting_since FROM ticket_next_legs
       WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';' ORDER BY ticket_id, leg`, repo, repo)) {
      const { ticket_id, ...row } = n;
      out.get(ticket_id)?.next.push(row);
    }
    for (const b of this.rows<{ ticket_id: string; leg: string; tag: string }>(
      `SELECT ticket_id, leg, tag FROM ticket_bars WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';' ORDER BY ticket_id, leg, tag`, repo, repo)) {
      out.get(b.ticket_id)?.bars.push({ leg: b.leg, tag: b.tag });
    }
    return out;
  }

  /** A live post can clear a source closure, not a confirmed Baton end. */
  reopened(repo: string, liveLocals: string[]) {
    this.exec(`DELETE FROM closed_tickets WHERE baton_owned = 0 AND ticket_id IN (SELECT ? || ':' || value FROM json_each(?))`, repo, JSON.stringify(liveLocals));
  }

  /** Where the ticket's station row has it, with the observation of the latest snapshot to place
   *  it there (R-BTN-62): the row's own, or its repository's when a later post left it unchanged. */
  placed(id: string): { station: string; path: string; observation: number } | undefined {
    return this.rows<{ station: string; path: string; observation: number }>(
      `SELECT s.station, s.path, MAX(s.observation, COALESCE(h.stations_observation, 0)) AS observation
       FROM ticket_stations s LEFT JOIN board_head h ON h.repository_id = ? WHERE s.ticket_id = ?`, repositoryOf(id), id)[0];
  }

  /** A ticket that left the board leaves the cache. A missing station on a live ticket,
   *  however, cannot erase a position Baton wrote. */
  clearMissing(id: string) {
    if (!this.rows("SELECT 1 FROM ticket_stations WHERE ticket_id = ? AND next_source = 'baton'", id).length) this.clear(id);
  }

  clear(id: string) {
    this.exec('DELETE FROM ticket_stations WHERE ticket_id = ?', id);
    this.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ?', id);
    this.exec('DELETE FROM ticket_bars WHERE ticket_id = ?', id);
  }

  /** Whether a claim reported the ticket at `station`: an active one is there or ran a leg from or
   *  to it — a snapshot lagging the holder shows a station it passed — or one ended there since
   *  the previous snapshot was read. Anything else is R-BTN-81's `git-moved`: someone else's work,
   *  a person's push during a claim included. */
  private claimMoved(id: string, station: string, prevObservation: number): boolean {
    return this.rows(
      `SELECT 1 FROM claims c WHERE c.ticket_id = ? AND (
         (c.status = 'active' AND (c.station = ? OR EXISTS (SELECT 1 FROM claim_legs l WHERE l.claim_id = c.id AND (l.from_station = ? OR l.to_station = ?))))
         OR (c.station = ? AND COALESCE(c.end_observation, 0) >= ?)) LIMIT 1`,
      id, station, station, station, station, prevObservation).length > 0;
  }

  /** The station and path a posted station names must be in the course file (§7.1). A queued or
   *  next leg the file no longer has leaving the station is not refused: it waits on
   *  `course-changed` (R-BTN-83, below). */
  private unknownNames(g: Graph, st: PostedStation): string | null {
    if (!g.stations.has(st.station)) return `unknown station ${st.station}`;
    for (const s of st.path) {
      if (!g.legs.has(s.leg)) return `unknown leg ${s.leg} in the path`;
      if (!g.stations.has(s.reached)) return `unknown station ${s.reached} in the path`;
    }
    for (const leg of Object.keys(st.bars)) if (!g.legs.has(leg)) return `bars for unknown leg ${leg}`;
    return null;
  }

  /**
   * R-BTN-83, course changes: a queued leg the course file in force no longer has leaving the
   * ticket's station waits on `course-changed`, overriding its posted state, and is listed under
   * Needs you; a renamed one is read through `renamed_from`. Run when a course file is accepted —
   * a snapshot's stations are judged as they are written.
   */
  recheckCourse(repo: string, course: string, previous: Graph | null = null) {
    const g = this.graph(repo, course);
    if (!g) return;
    // Carry the failed leg through renames both during the hold and after the alarm lifts it.
    for (const [oldLeg, leg] of g.legRenames) {
      this.exec(`UPDATE ticket_overrides SET exhausted_retry_position = json_set(exhausted_retry_position, '$.leg', ?)
                 WHERE ticket_id IN (SELECT id FROM tickets WHERE repository_id = ? AND course_id = ?)
                   AND json_extract(exhausted_retry_position, '$.leg') = ?`, leg, repo, course, oldLeg);
    }
    // Pre-upgrade holds have no marker. Recover the failed leg from the final counted claim before
    // a later course drops the old alias; the queued leg alone is not evidence of what failed.
    if (g.legRenames.size) {
      for (const t of this.rows<{ id: string }>(
        `SELECT t.id
         FROM ticket_overrides o JOIN tickets t ON t.id = o.ticket_id
         JOIN conditions d ON d.ticket_id = t.id AND d.type = 'baton.retries' AND d.outcome = 'open'
         WHERE t.repository_id = ? AND t.course_id = ? AND o.hold = 1
           AND o.hold_reason = 'attempts-exhausted' AND o.exhausted_retry_position IS NULL`, repo, course)) {
        const held = legacyExhaustion(this.c.store, t.id);
        if (!held?.leg) continue;
        const prior = (previous && resolveLeg(previous, held.leg)) ?? held.leg;
        const leg = resolveLeg(g, prior) ?? resolveLeg(g, held.leg) ?? prior;
        this.exec('UPDATE ticket_overrides SET exhausted_retry_position = ? WHERE ticket_id = ?',
          JSON.stringify({ ...held, leg, awaiting_alarm: 1 }), t.id);
      }
    }
    // A previously terminal person answer still stands. If the new graph gives it a single
    // runner continuation, queue that leg from the recorded position, not from git's shorter path.
    const continued = [...(previous?.ends ?? [])].filter((s) => g.stations.has(s) && !g.ends.has(s));
    for (const s of continued) {
      const next = [...g.legs].filter(([, l]) => l.from.includes(s));
      if (next.length !== 1 || next[0][1].person) continue;
      for (const t of this.rows<{ id: string; path: string; leg: string; answered_by: string }>(
        `SELECT t.id, s.path, q.leg, q.answered_by FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
         JOIN ticket_questions q ON q.ticket_id = t.id
         WHERE t.repository_id = ? AND t.course_id = ? AND s.station = ? AND s.next_leg IS NULL
           AND s.next_source = 'baton' AND q.option IS NOT NULL AND q.answered_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id AND x.baton_owned = 1)`, repo, course, s)) {
        const last = (JSON.parse(t.path) as Step[]).at(-1);
        if (last?.leg !== t.leg || last.reached !== s) continue;
        const answered = g.legs.get(resolveLeg(g, t.leg) ?? '');
        if (!answered?.person || !answered.to.includes(s)) continue;
        if (answered.answerSource === 'person' && !/^(owner|human):/.test(t.answered_by)) {
          const path = (JSON.parse(t.path) as Step[]).slice(0, -1);
          const from = path.at(-1)?.reached ?? g.start;
          const leg = resolveLeg(g, t.leg)!;
          if (!answered.from.includes(from)) continue;
          const now = this.c.now();
          const expires = answered.expires == null ? null : now + answered.expires.afterS * 1000;
          this.exec(`UPDATE ticket_stations SET station = ?, path = ?, path_len = ?, to_end = ?, next_leg = ?, person_expires_at = ?
                     WHERE ticket_id = ?`, from, JSON.stringify(path), path.length, g.toEnd.get(from) ?? 0, leg, expires, t.id);
          // The working question row is replaceable; the applied answer stays in history and outputs.
          this.exec('DELETE FROM ticket_questions WHERE ticket_id = ?', t.id);
          this.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, ?, 'ready', ?)`, t.id, leg, now);
          continue;
        }
        const [leg] = next[0];
        this.exec('UPDATE ticket_stations SET next_leg = ?, to_end = ? WHERE ticket_id = ?', leg, g.toEnd.get(s) ?? 0, t.id);
        this.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, ?, 'ready', ?)`, t.id, leg, this.c.now());
      }
    }
    for (const t of this.rows<{ id: string; station: string; next_leg: string | null }>(
      `SELECT t.id, s.station, s.next_leg FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE t.repository_id = ? AND t.course_id = ? AND s.next_leg IS NOT NULL`, repo, course)) {
      if (g.ends.has(t.station) && previous?.stations.has(t.station) && !previous.ends.has(t.station)) {
        this.exec('UPDATE ticket_stations SET next_leg = NULL, to_end = 0 WHERE ticket_id = ?', t.id);
        this.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ?', t.id);
        continue;
      }
      const leg = resolveLeg(g, t.next_leg!) ?? t.next_leg!;
      if (leg !== t.next_leg) {
        this.exec('UPDATE ticket_stations SET next_leg = ? WHERE ticket_id = ?', leg, t.id);
        this.exec('UPDATE ticket_next_legs SET leg = ? WHERE ticket_id = ? AND leg = ?', leg, t.id, t.next_leg);
      }
      if (!leaves(g, leg, t.station)) this.courseChanged(t.id, leg, this.c.now());
    }
  }

  /** §14 Needs you (R-BTN-83): tickets whose queued leg waits on `course-changed` — read from
   *  the waiting legs (`next_legs_waiting`, B-240; the CROSS JOIN keeps that order), not by
   *  probing every station. */
  needsYou() {
    return {
      course_changed: this.rows(`SELECT n.ticket_id, n.leg, n.waiting_since FROM ticket_next_legs n CROSS JOIN ticket_stations s ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
                                 WHERE n.state = 'waiting' AND n.waiting_on = 'course-changed' ORDER BY n.waiting_since, n.ticket_id`),
    };
  }

  /** Leg `leg` of ticket `id` waits on `course-changed` since `since`; a wait on it already stored
   *  keeps its own start. */
  private courseChanged(id: string, leg: string, since: number) {
    this.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, waiting_on, ready_since, waiting_since) VALUES (?, ?, 'waiting', 'course-changed', NULL, ?)
               ON CONFLICT (ticket_id, leg) DO UPDATE SET state = 'waiting', waiting_on = 'course-changed', ready_since = NULL,
                 waiting_since = CASE WHEN ticket_next_legs.state = 'waiting' AND ticket_next_legs.waiting_on = 'course-changed'
                                      THEN ticket_next_legs.waiting_since ELSE excluded.waiting_since END`, id, leg, since);
  }

  /** Rebuild the queue an imported person-leg arrival left, using the course now in force.
   *  A stale first placement may leave this queue standing (R-BTN-39, S-BTN-50). */
  restoreNext(repo: string, id: string, station: string, queued: string | null, at: number) {
    const ticket = this.rows<{ course_id: string }>('SELECT course_id FROM tickets WHERE id = ?', id)[0];
    const g = ticket && this.graph(repo, ticket.course_id);
    if (!g) return;
    const required = this.c.requiredBars?.(repo) ?? [];
    for (const [leg, def] of g.legs) {
      if (!def.from.includes(station)) continue;
      // No posted bars for this restored queue have been accepted yet.
      const unmet = required.some((bar) => requiredBarCovers(bar, ticket.course_id, leg, g));
      this.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, waiting_on, ready_since, waiting_since) VALUES (?, ?, ?, ?, ?, ?)`,
        id, leg, unmet ? 'waiting' : 'ready', unmet ? 'policy' : null, unmet ? null : at, unmet ? at : null);
    }
    if (queued != null) {
      const leg = resolveLeg(g, queued) ?? queued;
      if (leg !== queued) this.exec('UPDATE ticket_stations SET next_leg = ? WHERE ticket_id = ?', leg, id);
      if (!leaves(g, leg, station)) this.courseChanged(id, leg, at);
    }
  }

  /** Store where a snapshot places the ticket, writing only what changed (R-BTN-70): the sync
   *  re-posts every live ticket on every push and every refresh, and rows rewritten unchanged
   *  are what spend a plan's rows written (R-BTN-2; S-BTN-188). */
  private write(id: string, g: Graph, st: PostedStation, sha: string, observation: number, at: number, required: RequiredBar[], was: Stored) {
    const course = was.course_id;
    const before = new Map(was.next.map((r) => [r.leg, r]));
    const row = [st.station, JSON.stringify(st.path), st.path.length, g.toEnd.get(st.station) ?? 0, st.next_leg, st.next_source, st.handoff_url ?? null];
    const stored = was.station;
    if (!stored || [stored.station, stored.path, stored.path_len, stored.to_end, stored.next_leg, stored.next_source, stored.handoff_url].some((v, i) => v !== row[i])) {
      this.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, handoff_url, snapshot_sha, observation)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT (ticket_id) DO UPDATE SET station = excluded.station, path = excluded.path, path_len = excluded.path_len,
                   to_end = excluded.to_end, next_leg = excluded.next_leg, next_source = excluded.next_source, handoff_url = excluded.handoff_url,
                   snapshot_sha = excluded.snapshot_sha, observation = excluded.observation`,
        id, ...row, sha, observation);
      if (!stored || stored.station !== st.station || stored.path !== row[1] || stored.next_leg !== st.next_leg) {
        this.exec('UPDATE ticket_stations SET changed_at = ? WHERE ticket_id = ?', at, id);
      }
    }
    // R-BTN-116, R-BTN-167: a person leg's expiry instant. Set when the person leg becomes the
    // queued leg — the row above just changed, or no instant is held yet — counting from this
    // moment, by Baton's clock; kept while the ticket stays where it is (the sync re-posts every
    // quarter hour, and a re-post of the same station and queued leg restarts nothing); cleared
    // when the queued leg is no longer a person leg with `expires`. `Questions.settle` clears it
    // with the move it makes itself.
    {
      const def = st.next_leg != null ? g.legs.get(st.next_leg) : undefined;
      const wanted = def?.person && def.expires != null ? at + def.expires.afterS * 1000 : null;
      // The upsert above never writes the instant, and a new row starts without one.
      const have = stored?.person_expires_at ?? null;
      // §6.4: the clock restarts only when the ticket's station changes — the station's, with
      // the queued leg, is the change that matters (a route re-queues at the same station); the
      // row's other columns (`handoff_url`, `next_source`, the path's spelling) restart nothing,
      // or a churny one would extend the wait without bound.
      const moved = !stored || stored.station !== st.station || stored.next_leg !== st.next_leg;
      if (moved && def?.person) this.exec('DELETE FROM ticket_questions WHERE ticket_id = ? AND leg = ? AND answered_at IS NOT NULL', id, st.next_leg);
      const set = moved ? wanted : wanted == null ? null : have ?? wanted;
      if (set !== have) this.exec('UPDATE ticket_stations SET person_expires_at = ? WHERE ticket_id = ?', set, id);
    }
    const next = new Map<string, NextRow>();
    for (const posted of st.next) {
      // R-BTN-67: a leg a required bar covers whose posted bars hold no tag with its prefix is
      // stored waiting on `policy` — the board still moves — and listed under Needs you.
      const unmet = required.some((r) => requiredBarCovers(r, course, posted.leg, g) && !meetsRequiredBar(r, Object.hasOwn(st.bars, posted.leg) ? st.bars[posted.leg] : []));
      const wait = unmet ? 'policy' : posted.state === 'ready' ? ticketInputs(this.c.store, id, g, posted.leg).wait : undefined;
      const n = wait ? { leg: posted.leg, state: 'waiting' as const, waiting_on: wait } : posted;
      const b = before.get(n.leg);
      // Age (the default order's fourth key) runs from the first snapshot that showed the leg
      // ready, and an unbroken wait from the first that showed it waiting. A wait git posts never
      // inherits the start of one Baton stored itself, nor the reverse: `baton:stalled` counts
      // posted waits only (R-BTN-78).
      const readySince = n.state === 'ready' ? (b?.state === 'ready' ? b.ready_since : at) : null;
      const unbroken = b?.state === 'waiting' && batonWait(b.waiting_on) === batonWait(n.waiting_on ?? null);
      const waitingSince = n.state === 'waiting' ? (unbroken ? b.waiting_since : at) : null;
      next.set(n.leg, { leg: n.leg, state: n.state, waiting_on: n.waiting_on ?? null, ready_since: readySince, waiting_since: waitingSince });
    }
    // R-BTN-83: a queued leg — or any next leg posted with it — that does not leave the station in
    // the course file in force waits on `course-changed` whatever the snapshot posted for it; the
    // snapshot is not refused.
    for (const leg of new Set([...(st.next_leg != null ? [st.next_leg] : []), ...st.next.map((n) => n.leg)])) {
      if (leaves(g, leg, st.station)) continue;
      // The wait runs from when Baton first stored it, whatever this snapshot posted (Needs you's age).
      const b = before.get(leg);
      const posted = next.get(leg);
      const since = posted?.state === 'waiting' && posted.waiting_on === 'course-changed' ? posted.waiting_since
        : b?.state === 'waiting' && b.waiting_on === 'course-changed' && b.waiting_since != null ? b.waiting_since : at;
      next.set(leg, { leg, state: 'waiting', waiting_on: 'course-changed', ready_since: null, waiting_since: since });
    }
    for (const leg of before.keys()) if (!next.has(leg)) this.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', id, leg);
    for (const n of next.values()) {
      const b = before.get(n.leg);
      if (b && b.state === n.state && b.waiting_on === n.waiting_on && b.ready_since === n.ready_since && b.waiting_since === n.waiting_since) continue;
      this.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, waiting_on, ready_since, waiting_since) VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT (ticket_id, leg) DO UPDATE SET state = excluded.state, waiting_on = excluded.waiting_on,
                   ready_since = excluded.ready_since, waiting_since = excluded.waiting_since`,
        id, n.leg, n.state, n.waiting_on, n.ready_since, n.waiting_since);
    }
    const bars = new Set(Object.entries(st.bars).flatMap(([leg, tags]) => tags.map((tag) => JSON.stringify([leg, tag]))));
    for (const b of was.bars) {
      if (!bars.delete(JSON.stringify([b.leg, b.tag]))) this.exec('DELETE FROM ticket_bars WHERE ticket_id = ? AND leg = ? AND tag = ?', id, b.leg, b.tag);
    }
    for (const b of bars) {
      const [leg, tag] = JSON.parse(b) as [string, string];
      this.exec('INSERT INTO ticket_bars (ticket_id, leg, tag) VALUES (?, ?, ?)', id, leg, tag);
    }
  }

  private offGraph(repo: string, id: string, detail: { observation: number; why: string; path?: Step[] }) {
    logEvent(this.c.store, this.c.now(), 'off-graph', 'sync', detail, id, null, repo);
    // R-BTN-85: git's path wins; what Baton held beside it is logged.
    this.c.history.discrepancy(id, 'off-graph', { path: null, source: 'snapshot' }, { why: detail.why, ...(detail.path ? { path: detail.path } : {}) }, detail.observation);
  }
}
