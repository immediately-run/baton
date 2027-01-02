// R-BTN-79, S-BTN-459. Only admission and the hysteresis latch need history.
// The lease itself owns the leg assignment; the board owns ticket positions.
import { resolveLeg, resolveStation, type Graph } from './graph';
import type { Store } from './ports';
import { cyclicComponents } from './ticketPrerequisites';
import type { Conditions } from './conditions';

type Pressure = { station: string; high: number; low: number; occupancy: number; paused: number };
type Assignment = { id: number; slot_leg: string };
type Position = { id: string; course_id: string; station: string; admitted: number; next_leg: string | null };
type Waiter = Position & { external: number; changed_at: number };
type Group = { tickets: string[]; stations: string[]; recovery: string | null };
export type Diagnosis = { groups: Group[]; incomplete: boolean };
/** One synchronous selection reads these facts before it takes any slot. */
export class FlowSnapshot {
  diagnoses = new Map<string, Diagnosis>();
  paused = new Map<string, Set<string>>();
  held = new Map<string, Map<string, number[]>>();
}
export type FlowRefusal =
  | { code: 'leg-full'; leg: string; slots_held: number; max_concurrency: number; scope?: 'host' }
  | { code: 'station-pressure'; leg: string; stations: string[] };

// Each ticket has one selected action (R-BTN-83). Multiple outcomes of
// that action are simultaneous checks, never independently selectable exits.
function destinations(g: Graph, leg: string, from: string, pending: boolean): string[] {
  const action = g.legs.get(leg);
  // An unchanged reconciliation stays at this source. Other sources in
  // the graph's union of outcomes are unreachable unless explicitly named.
  const targets = new Set(action?.reconciles ? Object.keys(action.reconciles) : action?.to);
  targets.delete(from);
  // S-BTN-459: the union of a shared check's self-loops includes other
  // departures that this run cannot fill. A new admission still checks start.
  for (const station of action?.pressureReturns ?? []) targets.delete(station);
  if (pending) targets.add(g.start);
  return [...targets].filter((s) => g.thresholds.has(s));
}

export class CourseFlow {
  constructor(private readonly store: Store, private readonly graph: (repo: string, course: string) => Graph | null,
    private readonly now: () => number) {}

  private rows<T>(sql: string, ...args: unknown[]) {
    return this.store.exec<T>(sql, ...args).toArray();
  }

  pressure(repo: string, course: string) {
    return this.rows<Pressure>('SELECT * FROM station_pressure WHERE repository_id = ? AND course_id = ?', repo, course);
  }

  configure(repo: string, course: string, g: Graph | null, closed: boolean) {
    const old = this.pressure(repo, course);
    if (old.length || g?.thresholds.size) {
      // Re-evaluate the entry legs even when only their outcomes changed.
      this.store.exec(`INSERT INTO course_intake(repository_id, course_id, closed) VALUES (?, ?, ?)
        ON CONFLICT(repository_id, course_id) DO UPDATE SET dirty = 1 WHERE dirty = 0`, repo, course, Number(closed));
    }
    for (const p of old) if (!g?.thresholds.has(p.station)) {
      this.store.exec('DELETE FROM station_pressure WHERE repository_id = ? AND course_id = ? AND station = ?', repo, course, p.station);
    }
    if (!g) return;
    for (const [station, { high, low }] of g.thresholds) {
      const previous = old.find((p) => resolveStation(g, p.station) === station);
      if (previous?.station === station && previous.high === high && previous.low === low) continue;
      this.store.exec(`INSERT INTO station_pressure(repository_id, course_id, station, high, low, paused)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(repository_id, course_id, station)
        DO UPDATE SET high = excluded.high, low = excluded.low`, repo, course, station, high, low, previous?.paused ?? 0);
    }
  }

  // Sample once after a whole post or move. A partially rewritten board
  // must never toggle the latch. A claimed ticket still occupies its source.
  settle(legacyClosed: (repo: string, course: string) => boolean, changed: (repo: string, course: string, closed: boolean) => void) {
    for (const { repository_id: repo, course_id: course, closed } of this.rows<{ repository_id: string; course_id: string; closed: number }>(
      'SELECT * FROM course_intake WHERE dirty = 1')) {
      const g = this.graph(repo, course);
      if (!g?.thresholds.size) {
        this.store.exec('DELETE FROM course_intake WHERE repository_id = ? AND course_id = ?', repo, course);
        const next = legacyClosed(repo, course);
        if (next !== !!closed) changed(repo, course, next);
        continue;
      }
      const counts = this.rows<{ station: string; n: number }>(`SELECT s.station, COUNT(*) AS n
        FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
        WHERE t.repository_id = ? AND t.course_id = ? AND (s.admitted OR s.path_len > 0)
        AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
        GROUP BY s.station`, repo, course);
      const depths = new Map(counts.map((r) => [r.station, r.n]));
      for (const p of this.pressure(repo, course)) {
        const n = depths.get(p.station) ?? 0;
        const paused = n >= p.high ? 1 : n <= p.low ? 0 : p.paused;
        if (n !== p.occupancy || paused !== p.paused) {
          this.store.exec(`UPDATE station_pressure SET occupancy = ?, paused = ?
            WHERE repository_id = ? AND course_id = ? AND station = ?`, n, paused, repo, course, p.station);
        }
      }
      const next = this.entries(repo, course, g).every((e) => e.paused.length > 0);
      this.store.exec('UPDATE course_intake SET closed = ?, dirty = 0 WHERE repository_id = ? AND course_id = ?', Number(next), repo, course);
      if (next !== !!closed) changed(repo, course, next);
    }
  }

  entries(repo: string, course: string, g: Graph) {
    const paused = new Set(this.pressure(repo, course).filter((p) => p.paused).map((p) => p.station));
    const pending = this.rows<{ leg: string; n: number }>(`SELECT s.next_leg AS leg, COUNT(*) AS n
      FROM tickets t JOIN ticket_stations s ON t.id = s.ticket_id WHERE t.repository_id = ? AND t.course_id = ?
      AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
      AND s.station = ? AND NOT s.admitted AND s.path_len = 0 AND s.next_leg IS NOT NULL GROUP BY s.next_leg`, repo, course, g.start);
    if (!pending.length) pending.push({ leg: g.startLeg, n: 0 });
    return pending.map(({ leg, n }) => ({ leg, pending: n,
      paused: destinations(g, leg, g.start, true).filter((s) => paused.has(s)) }));
  }

  assignments(repo: string, course: string, g: Graph, hostname?: string) {
    const held = new Map<string, number[]>();
    for (const r of this.rows<Assignment>(`SELECT id, slot_leg FROM claims WHERE course_id = ?
      AND (status = 'active' OR fence_pending = 1) AND slot_leg IS NOT NULL
      AND substr(ticket_id, 1, instr(ticket_id, ':') - 1) = ?
      ${hostname == null ? '' : 'AND runner_id IN (SELECT id FROM runners WHERE hostname = ?)'}`,
      course, repo, ...(hostname == null ? [] : [hostname]))) {
      const leg = resolveLeg(g, r.slot_leg) ?? r.slot_leg;
      if (!held.has(leg)) held.set(leg, []);
      held.get(leg)!.push(r.id);
    }
    return held;
  }

  remainingSlots(item: { repository: string; course: string }, leg: string, cache?: FlowSnapshot, hostname?: string): [string, number][] {
    const { repository: repo, course } = item;
    const g = this.graph(repo, course);
    const def = g?.legs.get(leg);
    if (!g || def?.maxConcurrency == null) return [];
    const key = `${repo}\0${course}`;
    const remaining = (poolKey: string, limit: number, host?: string): [string, number] => {
      const pool = cache?.held.get(poolKey) ?? this.assignments(repo, course, g, host);
      cache?.held.set(poolKey, pool);
      return [`leg\0${poolKey}\0${leg}`, limit - (pool.get(leg)?.length ?? 0)];
    };
    const slots = [remaining(key, def.maxConcurrency)];
    if (def.maxPerHost != null && hostname != null) slots.push(remaining(`${key}\0${hostname}`, def.maxPerHost, hostname));
    return slots;
  }

  check(item: { repository: string; course: string; id: string }, leg: string, except?: number, from?: string,
    cache?: FlowSnapshot, hostname?: string): FlowRefusal | undefined {
    const { repository: repo, course, id } = item;
    const g = this.graph(repo, course);
    if (!g) return;
    const key = `${repo}\0${course}`;
    const limit = g.legs.get(leg)?.maxConcurrency;
    if (limit != null) {
      const pool = cache?.held.get(key) ?? this.assignments(repo, course, g);
      cache?.held.set(key, pool);
      const held = pool.get(leg) ?? [];
      if (held.length >= limit && (except == null || !held.includes(except))) {
        return { code: 'leg-full', leg, slots_held: held.length, max_concurrency: limit };
      }
      const localLimit = g.legs.get(leg)?.maxPerHost;
      if (localLimit != null && hostname != null) {
        const hostKey = `${key}\0${hostname}`;
        const local = cache?.held.get(hostKey) ?? this.assignments(repo, course, g, hostname);
        cache?.held.set(hostKey, local);
        const ids = local.get(leg) ?? [];
        if (ids.length >= localLimit && (except == null || !ids.includes(except))) {
          return { code: 'leg-full', leg, scope: 'host', slots_held: ids.length, max_concurrency: localLimit };
        }
      }
    }
    if (!g.thresholds.size) return;
    const paused = cache?.paused.get(key) ?? new Set(this.pressure(repo, course).filter((p) => p.paused).map((p) => p.station));
    cache?.paused.set(key, paused);
    if (!paused.size) return;
    const position = this.rows<Pick<Position, 'station' | 'admitted'>>('SELECT station, (admitted OR path_len > 0) AS admitted FROM ticket_stations WHERE ticket_id = ?', id)[0];
    if (!position) return;
    const pending = !position.admitted && position.station === g.start && except == null;
    const targets = destinations(g, leg, from ?? position.station, pending);
    if (!targets.length) return;
    const stations = targets.filter((s) => paused.has(s));
    if (!stations.length) return;
    if (!pending && except == null) {
      const result = cache?.diagnoses.get(repo) ?? this.diagnose(repo);
      cache?.diagnoses.set(repo, result);
      if (result.groups.some((group) => group.recovery === id)) return;
    }
    return { code: 'station-pressure', leg, stations };
  }

  /** One actionable notice per arena. Short-lived cycles can clear through a
   * recovery claim between alarm ticks; the live read never waits for a tick. */
  alarm(conditions: Conditions) {
    for (const { repository_id: repo } of this.rows<{ repository_id: string }>(`
      SELECT repository_id FROM station_pressure WHERE paused = 1
      UNION SELECT repository_id FROM ticket_blocks WHERE kind = 'ticket'
      UNION SELECT repository_id FROM conditions WHERE type = 'baton.deadlock' AND outcome = 'open'`)) {
      const { incomplete, groups } = this.diagnose(repo);
      if (incomplete || groups.length) {
        const ids = groups.flatMap((group) => group.tickets);
        conditions.notifyCore(repo, 'baton.deadlock', null, { count: ids.length, ids: ids.slice(0, 50),
          reason: incomplete ? 'Deadlock check incomplete: arena exceeds the analysis limit.'
            : `${groups.length} closed wait group(s). Check course details for tickets and recovery options.` });
      } else conditions.closeCore(repo, 'baton.deadlock', null);
    }
  }

  // Conservative snapshot: give every external action, active lease, fence,
  // timer, question and unselected continuation the benefit of a release.
  // Hard slots have only independently releasable holders: a refused chain
  // can always finish/suspend. They cannot supply a permanent wait edge.
  diagnose(repo: string): Diagnosis {
    const incomplete = { groups: [], incomplete: true };
    if (!this.rows('SELECT 1 FROM station_pressure WHERE repository_id = ? AND paused = 1 LIMIT 1', repo).length
      && !this.rows("SELECT 1 FROM ticket_blocks WHERE repository_id = ? AND kind = 'ticket' LIMIT 1", repo).length) {
      return { groups: [], incomplete: false };
    }
    const tickets = this.rows<Waiter>(`SELECT t.id, t.course_id, s.station, s.next_leg, s.changed_at,
      (s.admitted OR s.path_len > 0) AS admitted,
      (n.state IS NOT 'ready' OR COALESCE(o.hold, 0) OR COALESCE(o.retry_after, 0) > ?
       OR EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND (c.status = 'active' OR c.fence_pending = 1
          OR c.end_observation >= h.observation OR (c.status = 'completed' AND c.confirmed_at IS NULL)))
       OR EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind <> 'ticket'
         AND (b.leg = '' OR b.leg = s.next_leg) AND (b.until IS NULL OR b.until > ?))) AS external
      FROM tickets t JOIN ticket_stations s ON t.id = s.ticket_id
      JOIN board_head h ON h.repository_id = t.repository_id
      LEFT JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg
      LEFT JOIN ticket_overrides o ON o.ticket_id = t.id WHERE t.repository_id = ?
      AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id) LIMIT 5001`, this.now(), this.now(), repo);
    if (tickets.length > 5000) return incomplete;
    const deps = this.rows<{ ticket_id: string; on_ticket: string }>(`SELECT d.ticket_id, d.on_ticket
      FROM ticket_dependents d JOIN ticket_blocks b ON b.ticket_id = d.ticket_id AND b.ref = d.ref AND b.leg = d.leg
      JOIN ticket_stations s ON s.ticket_id = d.ticket_id WHERE b.repository_id = ? AND b.kind = 'ticket'
      AND (b.leg = '' OR b.leg = s.next_leg) AND b.until IS NULL AND d.why IS NOT NULL LIMIT 20001`, repo);
    if (deps.length > 20000) return incomplete;
    const byId = new Map(tickets.map((t) => [t.id, t]));
    const waits = new Map<string, Set<string>>();
    const low = new Map<string, number>();
    const dependent = new Set<string>();
    const pausedTargets = new Map<string, string[]>();
    const resource = (course: string, station: string) => `${course}\0${station}`;
    for (const p of this.rows<Pressure & { course_id: string }>('SELECT * FROM station_pressure WHERE repository_id = ? AND paused = 1', repo)) {
      low.set(resource(p.course_id, p.station), p.low);
    }
    const add = (a: string, b: string) => {
      if (!waits.has(a)) waits.set(a, new Set());
      waits.get(a)!.add(b);
    };
    let edges = deps.length;
    for (const t of tickets) {
      if (t.external || !t.next_leg) continue;
      const g = this.graph(repo, t.course_id);
      const l = g?.legs.get(t.next_leg);
      if (!g || !l || l.person || l.arrives || g.ends.has(t.station)) continue;
      const source = resource(t.course_id, t.station);
      if (t.admitted && low.has(source)) {
        add(source, t.id);
        edges++;
      }
      const targets: string[] = [];
      for (const s of destinations(g, t.next_leg, t.station, !t.admitted)) {
        const target = resource(t.course_id, s);
        if (low.has(target)) {
          add(t.id, target);
          targets.push(target);
          edges++;
        }
      }
      if (edges > 20000) return incomplete;
      if (targets.length) pausedTargets.set(t.id, targets);
    }
    for (const d of deps) {
      dependent.add(d.ticket_id);
      const t = byId.get(d.ticket_id);
      const leg = t?.next_leg && this.graph(repo, t.course_id)?.legs.get(t.next_leg);
      if (t && !t.external && leg && !leg.person && !leg.arrives && byId.has(d.on_ticket)) add(t.id, d.on_ticket);
    }

    // Optimistically remove runnable tickets and credit all their releases.
    // A paused station remains an obstacle only with > low *remaining*
    // occupants. Shared station vertices avoid a producer × occupant graph.
    const reverse = new Map<string, string[]>();
    for (const [a, targets] of waits) for (const b of targets) {
      if (!reverse.has(b)) reverse.set(b, []);
      reverse.get(b)!.push(a);
    }
    const free = [...reverse.keys()].filter((id) => (waits.get(id)?.size ?? 0) <= (low.get(id) ?? 0));
    for (const id of free) {
      waits.delete(id);
      for (const a of reverse.get(id) ?? []) {
        const targets = waits.get(a);
        if (targets?.delete(id) && targets.size === (low.get(a) ?? 0)) free.push(a);
      }
    }
    const components = cyclicComponents([...waits].flatMap(([ticket_id, targets]) =>
      [...targets].map((on_ticket) => ({ ticket_id, on_ticket }))));
    const groups: Group[] = [];
    for (const nodes of new Set(components.values())) {
      // Only a closed component is a cause. Others are waiting behind it.
      if (nodes.some((a) => [...waits.get(a)!].some((b) => components.get(b) !== nodes))) continue;
      const members = nodes.filter((id) => byId.has(id));
      const stations = nodes.filter((id) => low.has(id)).map((id) => id.replace('\0', ':'));
      // Reduction can credit an unrelated drain. Its pause still stands until
      // that departure commits: recovery can waive only this group's waits.
      const choices = members.map((id) => byId.get(id)!).filter((t) => t.admitted && !dependent.has(t.id)
        && pausedTargets.get(t.id)?.every((target) => components.get(target) === nodes));
      choices.sort((a, b) => a.changed_at - b.changed_at || a.id.localeCompare(b.id));
      groups.push({ tickets: members, stations, recovery: choices[0]?.id ?? null });
    }
    return { groups, incomplete: false };
  }
}
