// waits.ts — B-543: waiting on a ticket, the urgency a dependency target takes from the tickets
// that wait on it (BATON_SPEC R-BTN-370), and the stuck end a wait reaches Needs you through
// (R-BTN-163). One edge query, one bounded walk: every reader and writer here goes through them.
import { logEvent } from './db';
import { openEntryTickets } from './conditions';
import type { Store } from './ports';

/** R-BTN-370: every walk follows chains of at most 16 waits and visits at most 1,000 tickets. */
export const WAIT_EDGES = 16;
export const WAIT_VISITS = 1000;
/** §14: `waits_on`, `waiting` and `stuck_on` list at most 50 ids. */
export const WAIT_IDS = 50;
/** R-BTN-163: a stuck end with a hold, no other entry and a waiting ticket. */
export const DEPENDENTS_ON_HOLD = 'baton.dependents-on-hold';
/** Past this many targets one settle reads its arenas' waits whole rather than level by level. */
const PRELOAD_AT = 64;

type Edge = { waiter: string; target: string; since: number };
type Facts = { id: string; rank: number | null; expedite: number; hold: number };
type Prior = { expedite_from: string | null; rank: number | null; rank_from: string | null; truncated: number };
export interface Walk { ids: string[]; truncated: boolean }
export interface Waiting { count: number; ids: string[]; truncated?: true }
export interface Inherited { expedite?: string; rank?: { rank: number; from: string } }

/** A wait (R-BTN-370): a posted `depends_at` entry or a leg's `select: "posted"` (selector `''` or
 *  `posted:<n>`), naming a live ticket of the waiting ticket's own arena, whose block is in force
 *  on the whole ticket or its queued leg. A provisional row has no `ticket_dependents` row, so it
 *  makes none; a met prerequisite has no block, so it makes none either. */
const EDGES = `FROM ticket_dependents d
  JOIN tickets w ON w.id = d.ticket_id
  JOIN tickets t ON t.id = d.on_ticket AND t.repository_id = w.repository_id
  JOIN ticket_blocks b ON b.ticket_id = d.ticket_id AND b.kind = 'ticket' AND b.ref = d.ref AND b.leg = d.leg
  LEFT JOIN ticket_stations s ON s.ticket_id = d.ticket_id
  WHERE (d.selector = '' OR d.selector LIKE 'posted:%') AND d.on_ticket <> d.ticket_id
    AND (b.leg = '' OR b.leg = s.next_leg) AND (b.until IS NULL OR b.until > ?)`;

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** R-BTN-370: the adapters expand one frontier and mark discoveries. This walk owns the
 *  breadth-first order, bounds, and stopping at held tickets or stuck ends. A reduction that
 *  does not expose order can omit sorting complete levels; the capped level still uses id. */
function breadthFirst<T>(start: T, expand: (frontier: T[]) => T[], through: (level: T[]) => T[],
  compare: (a: T, b: T) => number, ordered: boolean, admitted?: (level: T[]) => void) {
  const ids: T[] = [];
  let frontier = [start];
  for (let depth = 1; frontier.length; depth++) {
    const fresh = expand(frontier);
    if (!fresh.length) break;
    if (depth > WAIT_EDGES) return { ids, truncated: true };
    const room = WAIT_VISITS - ids.length;
    const truncated = fresh.length > room;
    if (ordered || truncated) fresh.sort(compare);
    const level = truncated ? fresh.slice(0, room) : fresh;
    for (const id of level) ids.push(id);
    admitted?.(level);
    if (truncated) return { ids, truncated };
    frontier = through(level);
  }
  return { ids, truncated: false };
}

export interface Ctx {
  store: Store;
  now: () => number;
}

/** The edges and facts one settle or one read uses, each read once. */
class Index {
  private up = new Map<string, Edge[]>();
  private down = new Map<string, Edge[]>();
  private facts = new Map<string, Facts>();
  private stuck = new Map<string, boolean>();
  /** A preloaded arena's waits on integer ids, for a settle that walks up from every target. */
  private compiled: { num: Map<string, number>; facts: Facts[]; start: Int32Array; list: Int32Array; stamp: Int32Array; gen: number } | null = null;

  constructor(private readonly store: Store, private readonly now: number) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.store.exec<T>(q, ...p).toArray();
  }

  /** Read whole arenas' waits at once: one query each instead of one per level per target. */
  preload(arenas: Iterable<string>) {
    for (const arena of arenas) {
      const edges = this.rows<Edge>(`SELECT d.ticket_id AS waiter, d.on_ticket AS target, MIN(b.since) AS since ${EDGES}
        AND w.repository_id = ? GROUP BY d.ticket_id, d.on_ticket`, this.now, arena);
      const ids = this.rows<{ id: string }>('SELECT id FROM tickets WHERE repository_id = ?', arena);
      for (const { id } of ids) {
        if (!this.up.has(id)) this.up.set(id, []);
        if (!this.down.has(id)) this.down.set(id, []);
      }
      for (const e of edges) {
        this.up.get(e.target)?.push(e);
        this.down.get(e.waiter)?.push(e);
      }
      this.fact(ids.map((r) => r.id));
    }
    this.compile();
  }

  /** Number every preloaded ticket and lay its waiters out flat. A wait never leaves its arena,
   *  so a preloaded arena is closed under the walk. */
  private compile() {
    const num = new Map<string, number>();
    const facts: Facts[] = [];
    for (const id of this.up.keys()) {
      const f = this.facts.get(id);
      if (!f) continue;
      num.set(id, facts.length);
      facts.push(f);
    }
    const start = new Int32Array(facts.length + 1);
    for (let i = 0; i < facts.length; i++) start[i + 1] = start[i] + (this.up.get(facts[i].id)?.length ?? 0);
    const list = new Int32Array(start[facts.length]);
    for (let i = 0; i < facts.length; i++) {
      let k = start[i];
      for (const e of this.up.get(facts[i].id) ?? []) {
        const w = num.get(e.waiter);
        if (w != null) list[k++] = w;
      }
      start[i + 1] = k;
    }
    this.compiled = { num, facts, start, list, stamp: new Int32Array(facts.length), gen: 0 };
  }

  /** `walk(start, 'up', held)`'s tickets, as their facts, over a compiled arena: the walk a
   *  settle runs per target. Null where `start` was not preloaded. */
  foldUp(start: string): { lenders: Facts[]; truncated: boolean } | null {
    const c = this.compiled;
    const s = c?.num.get(start);
    if (!c || s == null) return null;
    const gen = ++c.gen;
    c.stamp[s] = gen;
    const { ids, truncated } = breadthFirst(s, (frontier) => {
      const fresh: number[] = [];
      for (const f of frontier) {
        for (let k = c.start[f]; k < c.start[f + 1]; k++) {
          const w = c.list[k];
          if (c.stamp[w] !== gen) { c.stamp[w] = gen; fresh.push(w); }
        }
      }
      return fresh;
    }, (level) => level.filter((w) => !c.facts[w].hold), (a, b) => byId(c.facts[a].id, c.facts[b].id), false);
    return { lenders: ids.map((w) => c.facts[w]), truncated };
  }

  private edges(ids: string[], dir: 'up' | 'down'): Edge[] {
    const map = dir === 'up' ? this.up : this.down;
    const missing = ids.filter((id) => !map.has(id));
    if (missing.length) {
      for (const id of missing) map.set(id, []);
      const column = dir === 'up' ? 'd.on_ticket' : 'd.ticket_id';
      for (const e of this.rows<Edge>(`SELECT d.ticket_id AS waiter, d.on_ticket AS target, MIN(b.since) AS since ${EDGES}
        AND ${column} IN (SELECT value FROM json_each(?)) GROUP BY d.ticket_id, d.on_ticket`, this.now, JSON.stringify(missing))) {
        map.get(dir === 'up' ? e.target : e.waiter)!.push(e);
      }
    }
    return ids.flatMap((id) => map.get(id) ?? []);
  }

  waitersOf(ids: string[]): Edge[] { return this.edges(ids, 'up'); }
  targetsOf(ids: string[]): Edge[] { return this.edges(ids, 'down'); }

  fact(ids: string[]): Map<string, Facts> {
    const missing = ids.filter((id) => !this.facts.has(id));
    if (missing.length) {
      for (const f of this.rows<Facts>(`SELECT t.id, t.rank,
          (t.expedite > 0 OR COALESCE(o.expedite, 0) > 0) AS expedite, COALESCE(o.hold, 0) AS hold
        FROM tickets t LEFT JOIN ticket_overrides o ON o.ticket_id = t.id WHERE t.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(missing))) this.facts.set(f.id, f);
    }
    return this.facts;
  }

  held(ids: string[]): Set<string> {
    const f = this.fact(ids);
    return new Set(ids.filter((id) => f.get(id)?.hold));
  }

  /** R-BTN-163: stuck for a reason of its own — a hold, an open condition other than
   *  `baton.dependents-on-hold` that Needs you lists, or a queued person's leg not yet answered. */
  stuckEnds(ids: string[]): Set<string> {
    const missing = ids.filter((id) => !this.stuck.has(id));
    if (missing.length) {
      const list = JSON.stringify(missing);
      for (const id of missing) this.stuck.set(id, false);
      for (const id of this.held(missing)) this.stuck.set(id, true);
      for (const id of openEntryTickets(this.store, missing, DEPENDENTS_ON_HOLD)) this.stuck.set(id, true);
      for (const { id } of this.rows<{ id: string }>(`SELECT s.ticket_id AS id FROM ticket_stations s
        JOIN tickets t ON t.id = s.ticket_id
        JOIN course_legs l ON l.repository_id = t.repository_id AND l.course_id = t.course_id AND l.leg = s.next_leg AND l.person = 1
        LEFT JOIN ticket_questions q ON q.ticket_id = s.ticket_id AND q.leg = s.next_leg
        WHERE s.ticket_id IN (SELECT value FROM json_each(?)) AND (q.ticket_id IS NULL OR q.answered_at IS NULL)`, list)) this.stuck.set(id, true);
    }
    return new Set(ids.filter((id) => this.stuck.get(id)));
  }

  /** A ticket in `stop` is visited but not walked through. A park reads the first qualifying
   *  edge into each admitted waiter, never an edge beyond a stuck end or a walk bound. */
  walk(start: string, dir: 'up' | 'down', stop?: (ids: string[]) => Set<string>, since?: (at: number) => void): Walk {
    const seen = new Set([start]);
    const starts = since && new Map<string, number>();
    return breadthFirst(start, (frontier) => {
      const next = new Set<string>();
      starts?.clear();
      for (const edge of this.edges(frontier, dir)) {
        const id = dir === 'up' ? edge.waiter : edge.target;
        if (seen.has(id)) continue;
        next.add(id);
        if (starts) starts.set(id, Math.min(starts.get(id) ?? Infinity, edge.since));
      }
      for (const id of next) seen.add(id);
      return [...next];
    }, (level) => {
      if (!stop) return level;
      const stopped = stop(level);
      return level.filter((id) => !stopped.has(id));
    }, byId, true, since && ((level) => { for (const id of level) since(starts!.get(id)!); }));
  }
}

export class Waits {
  constructor(private readonly c: Ctx) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }
  private exec(q: string, ...p: unknown[]) {
    return this.c.store.exec(q, ...p);
  }

  /** A read's view: the stuck ends computed once per read (R-BTN-163), never stored. */
  view(): WaitsView {
    return new WaitsView(new Index(this.c.store, this.c.now()));
  }

  /** The tables whose writes can change a wait, a hold, an expedite, a rank, a queued leg or an
   *  entry: the store settles after the last of them in a transaction (`beforeCommit`). */
  static readonly SOURCES = ['tickets', 'ticket_blocks', 'ticket_dependents', 'ticket_overrides', 'ticket_stations',
    'conditions', 'ticket_questions', 'inherited_urgency_queue'] as const;

  /** R-BTN-370 and R-BTN-163, once per transaction after its last row change: the targets whose
   *  chains the transaction changed take their inheritance again, and their stuck ends' hold
   *  notices open or close. */
  settle() {
    const queued = this.rows<{ ticket_id: string }>('SELECT DISTINCT ticket_id FROM inherited_urgency_queue').map((r) => r.ticket_id);
    if (!queued.length) return;
    this.exec('DELETE FROM inherited_urgency_queue');
    // Every target a changed ticket's chains can reach: its posted entries, followed as far as a
    // walk goes, read from the index itself so a closed or newly met entry still counts.
    const affected = new Set(queued.filter((id) => id !== ''));
    let frontier = [...affected];
    for (let depth = 0; depth < WAIT_EDGES && frontier.length; depth++) {
      const next = this.rows<{ id: string }>(`SELECT DISTINCT on_ticket AS id FROM ticket_dependents
        WHERE ticket_id IN (SELECT value FROM json_each(?)) AND on_ticket <> ''`, JSON.stringify(frontier))
        .map((r) => r.id).filter((id) => !affected.has(id));
      for (const id of next) affected.add(id);
      frontier = next;
    }
    const list = JSON.stringify([...affected]);
    for (const { id } of this.rows<{ id: string }>(`SELECT ticket_id AS id FROM inherited_urgency
      WHERE expedite_from IN (SELECT value FROM json_each(?)) OR rank_from IN (SELECT value FROM json_each(?))`, list, list)) affected.add(id);
    const live = this.rows<{ id: string; repository_id: string }>(
      'SELECT id, repository_id FROM tickets WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', JSON.stringify([...affected]));
    const index = new Index(this.c.store, this.c.now());
    if (live.length >= PRELOAD_AT) index.preload(new Set(live.map((t) => t.repository_id)));
    this.exec('DELETE FROM inherited_urgency WHERE ticket_id IN (SELECT value FROM json_each(?)) AND ticket_id NOT IN (SELECT id FROM tickets)', list);
    const prior = new Map(this.rows<Prior & { ticket_id: string }>(`SELECT ticket_id, expedite_from, rank, rank_from, truncated
      FROM inherited_urgency WHERE ticket_id IN (SELECT value FROM json_each(?))`, JSON.stringify(live.map((t) => t.id))).map((r) => [r.ticket_id, r]));
    for (const { id } of live) this.inherit(index, id, prior.get(id));
    this.dependentsOnHold(index, live.map((t) => t.id));
  }

  /** R-BTN-370: the lowest rank of every ticket that waits on `id` through a chain on which no
   *  ticket but `id` has a hold, and expedite where one of them has its own; each key's source
   *  the waiting ticket with the lowest rank, then the lowest id. A row only while it inherits. */
  private inherit(index: Index, id: string, prior: Prior | undefined) {
    const own = index.fact([id]).get(id);
    let lenders: Facts[];
    let truncated: boolean;
    const folded = index.foldUp(id);
    if (folded) ({ lenders, truncated } = folded);
    else {
      const walk = index.walk(id, 'up', (ids) => index.held(ids));
      const facts = index.fact(walk.ids);
      lenders = walk.ids.map((w) => facts.get(w)!).filter(Boolean);
      truncated = walk.truncated;
    }
    // One pass: the lowest rank, then the lowest id, among the unheld lenders, and among those
    // with their own expedite.
    const before = (a: Facts, b: Facts | undefined) =>
      !b || (a.rank ?? Infinity) < (b.rank ?? Infinity) || ((a.rank ?? Infinity) === (b.rank ?? Infinity) && a.id < b.id);
    let ranked: Facts | undefined;
    let expedite: Facts | undefined;
    for (const f of lenders) {
      if (f.hold) continue;
      if (f.rank != null && before(f, ranked)) ranked = f;
      if (f.expedite && before(f, expedite)) expedite = f;
    }
    const rank = ranked && (own?.rank == null || ranked.rank! < own.rank) ? ranked : undefined;
    if (!rank && !expedite) {
      if (prior) this.exec('DELETE FROM inherited_urgency WHERE ticket_id = ?', id);
      return;
    }
    const row = { expedite_from: expedite?.id ?? null, rank: rank?.rank ?? null, rank_from: rank?.id ?? null, truncated: Number(truncated) };
    if (prior && prior.expedite_from === row.expedite_from && prior.rank === row.rank && prior.rank_from === row.rank_from
      && prior.truncated === row.truncated) return;
    this.exec(`INSERT INTO inherited_urgency (ticket_id, expedite_from, rank, rank_from, truncated) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(ticket_id) DO UPDATE SET expedite_from = excluded.expedite_from, rank = excluded.rank,
        rank_from = excluded.rank_from, truncated = excluded.truncated`, id, row.expedite_from, row.rank, row.rank_from, row.truncated);
  }

  /** R-BTN-163's hold notice on each settled ticket: open on a stuck end with a hold, no other
   *  entry and a waiting ticket — unless the hold is `parked`, or was kept by an owner's `park`
   *  on one of its conditions, and no ticket in its `waiting` started waiting after that park —
   *  and closed when it no longer applies. */
  private dependentsOnHold(index: Index, ids: string[]) {
    if (!ids.length) return;
    const list = JSON.stringify(ids);
    const candidates = this.rows<{ id: string; repository_id: string; hold: number; hold_reason: string | null; hold_since: number | null; open: number | null }>(
      `SELECT t.id, t.repository_id, COALESCE(o.hold, 0) AS hold, o.hold_reason, COALESCE(o.hold_since, o.set_at) AS hold_since,
         (SELECT d.id FROM conditions d WHERE d.ticket_id = t.id AND d.type = ? AND d.outcome = 'open') AS open
       FROM tickets t LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
       WHERE t.id IN (SELECT value FROM json_each(?)) AND (o.hold = 1 OR EXISTS (SELECT 1 FROM conditions d
         WHERE d.ticket_id = t.id AND d.type = ? AND d.outcome = 'open'))`, DEPENDENTS_ON_HOLD, list, DEPENDENTS_ON_HOLD);
    const view = new WaitsView(index);
    for (const t of candidates) {
      let applies = false;
      if (t.hold && !this.hasOtherEntry(t.id)) {
        const waiting = view.waitingEdges(t.id);
        if (waiting.ids.length) {
          const park = this.lastPark(t.id, t.hold_reason, t.hold_since);
          applies = park == null || waiting.since.some((since) => since > park);
        }
      }
      if (applies && t.open == null) this.raise(t.id, t.repository_id);
      else if (!applies && t.open != null) this.close(t.id, t.open);
    }
  }

  private hasOtherEntry(id: string): boolean {
    return openEntryTickets(this.c.store, [id], DEPENDENTS_ON_HOLD).size > 0
      || this.rows(`SELECT 1 FROM ticket_stations s JOIN tickets t ON t.id = s.ticket_id
        JOIN course_legs l ON l.repository_id = t.repository_id AND l.course_id = t.course_id AND l.leg = s.next_leg AND l.person = 1
        LEFT JOIN ticket_questions q ON q.ticket_id = s.ticket_id AND q.leg = s.next_leg
        WHERE s.ticket_id = ? AND (q.ticket_id IS NULL OR q.answered_at IS NULL)`, id).length > 0;
  }

  /** When an owner's `park` last answered for this hold: the latest `park` on one of the ticket's
   *  conditions while the hold stood, or the `parked` hold's own start. Null: none did. */
  private lastPark(id: string, reason: string | null, holdSince: number | null): number | null {
    const park = this.rows<{ at: number | null }>(`SELECT MAX(closed_at) AS at FROM conditions
      WHERE ticket_id = ? AND restart = 'park' AND closed_how = 'resolved' AND closed_at >= ?`, id, holdSince ?? 0)[0]?.at ?? null;
    if (park != null) return park;
    return reason === 'parked' ? holdSince ?? 0 : null;
  }

  private raise(ticket: string, repo: string) {
    const at = this.c.now();
    const row = this.rows<{ id: number }>(`INSERT INTO conditions (repository_id, ticket_id, type, disposition, raised_at, restarts_json)
      VALUES (?, ?, ?, 'notify', ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
    repo, ticket, DEPENDENTS_ON_HOLD, at, JSON.stringify({ unhold: 'Lift the hold', park: 'Keep it parked' }))[0];
    if (row) logEvent(this.c.store, at, 'condition', 'baton', { condition_id: row.id, type: DEPENDENTS_ON_HOLD, disposition: 'notify' }, ticket, null, repo);
  }

  private close(ticket: string, id: number) {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ? AND outcome = 'open'`, this.c.now(), id);
    logEvent(this.c.store, this.c.now(), 'condition', 'baton', { condition_id: id, type: DEPENDENTS_ON_HOLD, outcome: 'closed' }, ticket);
  }
}

/** One read's walks over waits (R-BTN-163, R-BTN-370): computed when read, never stored. */
export class WaitsView {
  constructor(private readonly index: Index) {}

  /** `waits_on`: the tickets `id` waits on directly. */
  waitsOn(id: string): { count: number; ids: string[] } {
    const ids = [...new Set(this.index.targetsOf([id]).map((e) => e.target))].sort(byId);
    return { count: ids.length, ids: ids.slice(0, WAIT_IDS) };
  }

  /** The ticket read's `waiting`: every ticket that waits on `id`, directly or through a chain. */
  waiting(id: string): Waiting {
    return shown(this.index.walk(id, 'up'));
  }

  /** An entry's `waiting` on a stuck end: the tickets whose chain reaches it passing no other
   *  stuck end (R-BTN-163). Null only outside a stuck end; an empty walk is a known zero. */
  stuckWaiting(id: string): Waiting | null {
    if (!this.index.stuckEnds([id]).has(id)) return null;
    return shown(this.index.walk(id, 'up', (ids) => this.index.stuckEnds(ids)));
  }

  /** The same walk, with each waiting ticket's block `since` on its first wait (for a park). */
  waitingEdges(id: string): Walk & { since: number[] } {
    const since: number[] = [];
    const walk = this.index.walk(id, 'up', (ids) => this.index.stuckEnds(ids), (at) => since.push(at));
    return { ...walk, since };
  }

  /** `stuck_on`: the nearest stuck ends `id`'s chains meet (R-BTN-163), up to 50. */
  stuckOn(id: string): string[] {
    const walk = this.index.walk(id, 'down', (ids) => this.index.stuckEnds(ids));
    const ends = this.index.stuckEnds(walk.ids);
    return walk.ids.filter((t) => ends.has(t)).slice(0, WAIT_IDS);
  }
}

/** R-BTN-163: each entry on a stuck end with its `waiting`, an entry elsewhere as it was. */
export function withWaiting<T extends { ticket_id: string | null; outcome?: string | null }>(view: WaitsView, entries: T[]): (T & { waiting?: Waiting })[] {
  const memo = new Map<string, Waiting | null>();
  return entries.map((e) => {
    // History can include closed conditions on a ticket that is still stuck for another reason.
    if (!e.ticket_id || (e.outcome !== undefined && e.outcome !== 'open')) return e;
    if (!memo.has(e.ticket_id)) memo.set(e.ticket_id, view.stuckWaiting(e.ticket_id));
    const waiting = memo.get(e.ticket_id);
    return waiting ? { ...e, waiting } : e;
  });
}

function shown(walk: Walk): Waiting {
  return { count: walk.ids.length, ids: walk.ids.slice(0, WAIT_IDS), ...(walk.truncated ? { truncated: true as const } : {}) };
}

/** R-BTN-370's `inherited?` for a read: where a target's inherited keys came from. */
export function inheritedOf(store: Store, ids: string[]): Map<string, Inherited> {
  const out = new Map<string, Inherited>();
  if (!ids.length) return out;
  for (const r of store.exec<{ ticket_id: string; expedite_from: string | null; rank: number | null; rank_from: string | null }>(
    'SELECT ticket_id, expedite_from, rank, rank_from FROM inherited_urgency WHERE ticket_id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids)).toArray()) {
    out.set(r.ticket_id, { ...(r.expedite_from ? { expedite: r.expedite_from } : {}),
      ...(r.rank != null && r.rank_from ? { rank: { rank: r.rank, from: r.rank_from } } : {}) });
  }
  return out;
}
