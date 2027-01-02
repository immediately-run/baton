// Snapshot placement and queue materialization (R-BTN-39, R-BTN-70).
import { nonScheduling } from './stateVersion';
import { graphOf, leaves, resolveLeg, resolveStation, type Graph, type Step } from './graph';
import { missingQueuedLeg, type PostedStation } from './board';
import type { Store } from './ports';
import { meetsRequiredBar, requiredBarCovers, type RequiredBar } from './admin';
import { qualify } from './validate';
import { repositoryOf } from './registry';
import { BATON_WAITS } from './blocks';
import { ticketInputs } from './contracts';
import { legacyExhaustion } from './retryState';
import { logEvent } from './db';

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
  pending_position: boolean;
  station: { station: string; path: string; path_len: number; to_end: number; next_leg: string | null; next_source: string; handoff_url: string | null; changed_at: number; person_expires_at: number | null; implied_station: string | null; migrated_queue: number } | null;
  next: NextRow[];
  bars: { leg: string; tag: string }[];
}

/** A wait Baton stores itself (R-BTN-78's `BATON_WAITS`), not one a sync posts. */
function batonWait(on: string | null | undefined): boolean {
  return on != null && (BATON_WAITS as readonly string[]).includes(on);
}

export class Stations {
  private graphs = new Map<string, Graph | null>();

  constructor(private readonly c: { store: Store; now: () => number; requiredBars: (repo: string) => RequiredBar[] }) {}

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

  /** Materialize readiness and bars against Baton's position, not the snapshot's hint. */
  apply(repo: string, sha: string, observation: number, stations: Map<string, PostedStation>, closed: { id: string; as: 'done' | 'withdrawn' }[], at: number, closingPositions?: ReadonlyMap<string, ClosingPosition>): Map<string, Seen> {
    const seen = new Map<string, Seen>();
    nonScheduling(this.c.store, () => this.exec('UPDATE board_head SET stations_observation = ? WHERE repository_id = ?', observation, repo));
    const stored = this.storedOf(repo);
    const required = this.c.requiredBars(repo);
    for (const [id, t] of stored) {
      // R-BTN-88: do not initialize at start while an imported position awaits placement.
      // Downstream question and block materialization must not see a placement either.
      if (t.pending_position) {
        if (t.station || t.next.length || t.bars.length) this.clearLegacyPlacement(id);
        t.station = null;
        stations.delete(id.slice(repo.length + 1));
        continue;
      }
      if (t.baton_closed) continue;
      const g = this.graph(repo, t.course_id);
      if (!g) continue;
      const prev = t.station;
      const given = stations.get(id.slice(repo.length + 1));
      if (!given && prev) continue;
      const station = prev?.station ?? g.start;
      const path = prev ? JSON.parse(prev.path) as Step[] : [];
      const queued = prev ? prev.next_leg : g.startLeg;
      const name = (leg: string) => resolveLeg(g, leg) ?? leg;
      const proposed = given?.next_leg == null ? null : name(given.next_leg);
      const posted = given?.next.map((n) => ({ ...n, leg: name(n.leg) })) ?? [];
      const matches = given != null && resolveStation(g, given.station) === station;
      const canonical = (steps: Step[]) => JSON.stringify(steps.map((s) => ({ leg: name(s.leg), reached: resolveStation(g, s.reached) ?? s.reached })));
      const echoes = matches && canonical(given.path) === canonical(path);
      const replacement = proposed == null ? undefined : g.legs.get(proposed);
      const runnerLeg = replacement?.from.includes(station) && !replacement.arrives && !replacement.reconciles && !replacement.person;
      const waiting = queued == null ? undefined : g.legs.get(queued);
      const replaceable = prev && !prev.handoff_url && waiting
        && !waiting.arrives && !waiting.reconciles && !waiting.person
        && !t.next.some((n) => n.leg === queued && ['routed', 'expired', 'course-changed'].includes(n.waiting_on ?? ''));
      // Interim readiness can fill an empty queue on an exact echo, or replace an exhausted
      // runner leg with an offered one at the recorded station. A migrated queue switches only
      // on an exact echo: a stale post must not replace the leg the upgrade kept (B-120).
      const resume = echoes && queued == null && !g.ends.has(station);
      const switchExhausted = replaceable && (!prev.migrated_queue || echoes)
        && posted.some((n) => n.leg === queued && n.state === 'waiting' && n.waiting_on === 'exhausted')
        && posted.some((n) => n.leg === proposed && (n.state === 'ready' || (matches && (n.waiting_on === 'owner' || n.waiting_on === 'ci'))));
      // An in-place suspension that left the next leg to sync can leave the old offer in
      // the row (no traversal was recorded). Accept a continuation only on an exact echo.
      const deferred = replaceable && !prev.migrated_queue && runnerLeg && echoes && queued !== proposed
        && posted.some((n) => n.leg === proposed && n.state === 'ready')
        && this.rows(`SELECT 1 FROM claims WHERE id = (SELECT MAX(id) FROM claims WHERE ticket_id = ?)
          AND status = 'completed' AND end_reason = ? AND offered_leg = ? AND ended_at_sha = '' AND ended_at >= ?
          AND json_type(resume_json, '$.next') = 'null'`, id, `suspended:${station}`, queued, prev.changed_at).length > 0;
      const next_leg = runnerLeg && (resume || switchExhausted || deferred)
        && !this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active'", id).length ? proposed : queued;
      const old = t.next.find((n) => n.leg === next_leg);
      const readiness = posted.filter((n) => n.leg === next_leg ? matches || next_leg !== queued
        : matches && n.waiting_on !== 'exhausted');
      if (next_leg != null && !readiness.some((n) => n.leg === next_leg)) {
        readiness.push({ leg: next_leg, state: old?.state === 'waiting' ? 'waiting' : 'ready', waiting_on: old?.waiting_on ?? null });
      }
      const bars = given?.bars ?? {};
      this.write(id, g, {
        station, path, next_leg, next_source: prev?.next_source ?? 'baton',
        handoff_url: echoes ? given.handoff_url ?? null : prev?.handoff_url ?? null, bars,
        next: next_leg == null ? [] : readiness,
      }, sha, observation, at, required, t);
      if (given && prev?.implied_station !== given.station) {
        nonScheduling(this.c.store, () => this.exec('UPDATE ticket_stations SET implied_station = ? WHERE ticket_id = ?', given.station, id));
      }
      if (given) seen.set(id, { station, path, bars });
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
         AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active')
         AND NOT EXISTS (SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = t.id AND d.source = 'sync' AND d.leg = '')
         AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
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
    const out = new Map<string, Stored>(this.rows<{ id: string; course_id: string; baton_owned: number | null; pending_position: number; station: string | null; path: string; path_len: number; to_end: number;
      next_leg: string | null; next_source: string; handoff_url: string | null; changed_at: number; person_expires_at: number | null; implied_station: string | null; migrated_queue: number }>(
      `SELECT t.id, t.course_id, c.baton_owned, s.station, s.path, s.path_len, s.to_end, s.next_leg, s.next_source, s.handoff_url, s.changed_at, s.person_expires_at, s.implied_station, s.migrated_queue,
        EXISTS (SELECT 1 FROM pending_owner_state p WHERE p.repository_id = t.repository_id AND p.ticket_id = t.id AND p.kind = 'station') AS pending_position
       FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id
       LEFT JOIN closed_tickets c ON c.ticket_id = t.id WHERE t.repository_id = ?`, repo)
      .map(({ id, course_id, baton_owned, pending_position, ...s }) => [id, { course_id, baton_closed: !!baton_owned, pending_position: !!pending_position, station: s.station == null ? null : (s as NonNullable<Stored['station']>), next: [], bars: [] }]));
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

  /** R-BTN-88: readiness is projected onto Baton's position, but the placement that unlocks
   *  an import must itself name stations and legs in the accepted graph (aliases included). */
  canRestorePlacement(repo: string, local: string, st: PostedStation, observation: number): boolean {
    const id = qualify(repo, local);
    const ticket = this.rows<{ course_id: string }>('SELECT course_id FROM tickets WHERE id = ?', id)[0];
    const g = ticket ? this.graph(repo, ticket.course_id) : null;
    const why = this.unknownPlacementName(g, st);
    if (!why) return true;
    const last = this.rows<{ why: string | null }>(
      `SELECT json_extract(detail_json, '$.why') AS why FROM events WHERE ticket_id = ? AND kind = 'off-graph' ORDER BY seq DESC LIMIT 1`, id)[0];
    if (last?.why !== why) logEvent(this.c.store, this.c.now(), 'off-graph', 'sync', { observation, why }, id, null, repo);
    return false;
  }

  private unknownPlacementName(g: Graph | null, st: PostedStation): string | null {
    if (!g) return 'no course in force';
    if (!resolveStation(g, st.station)) return `unknown station ${st.station}`;
    for (const s of st.path) {
      if (!resolveLeg(g, s.leg)) return `unknown leg ${s.leg} in the path`;
      if (!resolveStation(g, s.reached)) return `unknown station ${s.reached} in the path`;
    }
    for (const leg of Object.keys(st.bars)) if (!resolveLeg(g, leg)) return `bars for unknown leg ${leg}`;
    return null;
  }

  /** Remove a legacy held placement and its readiness, whether or not the import is restored. */
  clearLegacyPlacement(id: string): void {
    this.exec('DELETE FROM ticket_stations WHERE ticket_id = ?', id);
    this.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ?', id);
    this.exec('DELETE FROM ticket_bars WHERE ticket_id = ?', id);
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

  /** Refresh the distance and apply R-BTN-64 station renames without recording a traversal. */
  private recheckPosition(id: string, g: Graph, stored: string, storedDistance: number): string {
    const station = resolveStation(g, stored) ?? stored;
    const distance = g.toEnd.get(station);
    if (station !== stored) {
      this.exec('UPDATE ticket_overrides SET route_station = ? WHERE ticket_id = ? AND route_station = ?', station, id, stored);
      this.exec('UPDATE ticket_stations SET station = ?, to_end = ? WHERE ticket_id = ?', station, distance ?? 0, id);
    } else if (distance != null && distance !== storedDistance) {
      this.exec('UPDATE ticket_stations SET to_end = ? WHERE ticket_id = ?', distance, id);
    }
    return station;
  }

  private renameQueuedLeg(id: string, from: string, leg: string) {
    this.exec('UPDATE ticket_overrides SET route_leg = ? WHERE ticket_id = ? AND route_leg = ?', leg, id, from);
    this.exec('UPDATE ticket_stations SET next_leg = ? WHERE ticket_id = ?', leg, id);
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
    // Older sync decisions could store an alias even when the queue held the canonical name.
    // Resolve changing aliases under the previous graph before moving the queue to new names.
    for (const [alias, priorLeg] of previous?.legRenames ?? []) {
      if (resolveLeg(g, alias) === priorLeg) continue;
      this.exec(`UPDATE ticket_decisions SET leg = ? WHERE source = 'sync' AND leg = ?
                 AND ticket_id IN (SELECT id FROM tickets WHERE repository_id = ? AND course_id = ?)`, priorLeg, alias, repo, course);
    }
    // A retained position can outlast the alias itself and return without a placement repost.
    for (const t of this.rows<{ ticket_id: string; station: string; to_end: number; next_leg: string | null }>(
      `SELECT s.ticket_id, s.station, s.to_end, s.next_leg FROM ticket_stations s
       WHERE s.repository_id = ? AND s.detached_course_id = ?
         AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.id = s.ticket_id)`, repo, course)) {
      this.recheckPosition(t.ticket_id, g, t.station, t.to_end);
      const leg = t.next_leg == null ? null : resolveLeg(g, t.next_leg) ?? t.next_leg;
      if (leg != null && t.next_leg != null && leg !== t.next_leg) this.renameQueuedLeg(t.ticket_id, t.next_leg, leg);
    }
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
    for (const t of this.rows<{ id: string; station: string; to_end: number; next_leg: string | null }>(
      `SELECT t.id, s.station, s.to_end, s.next_leg FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE t.repository_id = ? AND t.course_id = ?`, repo, course)) {
      const station = this.recheckPosition(t.id, g, t.station, t.to_end);
      if (t.next_leg == null) continue;
      if (g.ends.has(station) && previous?.stations.has(t.station) && !previous.ends.has(t.station)) {
        this.exec('UPDATE ticket_stations SET next_leg = NULL WHERE ticket_id = ?', t.id);
        this.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ?', t.id);
        continue;
      }
      const leg = resolveLeg(g, t.next_leg) ?? t.next_leg;
      if (leg !== t.next_leg) {
        this.renameQueuedLeg(t.id, t.next_leg, leg);
        this.exec('UPDATE ticket_next_legs SET leg = ? WHERE ticket_id = ? AND leg = ?', leg, t.id, t.next_leg);
        this.exec(`UPDATE ticket_decisions SET leg = ? WHERE ticket_id = ? AND source = 'sync' AND leg = ?`, leg, t.id, t.next_leg);
      }
      if (!leaves(g, leg, station)) this.courseChanged(t.id, leg, this.c.now());
    }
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
      if (leg !== queued) this.renameQueuedLeg(id, queued, leg);
      if (!leaves(g, leg, station)) this.courseChanged(id, leg, at);
    }
  }

  /** Store initial placement or refresh readiness, writing only what changed (R-BTN-70): the sync
   *  re-posts every live ticket on every push and every refresh, and rows rewritten unchanged
   *  are what spend a plan's rows written (R-BTN-2; S-BTN-188). */
  private write(id: string, g: Graph, st: PostedStation, sha: string, observation: number, at: number, required: RequiredBar[], was: Stored) {
    const course = was.course_id;
    const before = new Map(was.next.map((r) => [r.leg, r]));
    const row = [st.station, JSON.stringify(st.path), st.path.length, g.toEnd.get(st.station) ?? 0, st.next_leg, st.next_source, st.handoff_url ?? null];
    const stored = was.station;
    if (!stored) {
      this.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, handoff_url, snapshot_sha, observation, changed_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ...row, sha, observation, at);
    } else if (stored.to_end !== row[3] || stored.next_leg !== st.next_leg || stored.handoff_url !== st.handoff_url) {
      this.exec('UPDATE ticket_stations SET to_end = ?, next_leg = ?, handoff_url = ?, changed_at = ?, migrated_queue = ? WHERE ticket_id = ?',
        row[3], st.next_leg, st.handoff_url, stored.next_leg === st.next_leg ? stored.changed_at : at, stored.next_leg === st.next_leg ? stored.migrated_queue : 0, id);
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

}
