// S-BTN-289. Count queue membership, not claims. The same visit can have
// several mutually exclusive states (e.g. waiting, ready, held, ready).
import type { Store } from './ports';
import type { StationRoute, StationWaitReport, WaitState } from '../shared/stationWaits';

export const STATION_WAITS_MIGRATION = 224;
export const WAIT_HISTORY_MS = 30 * 86_400_000;

export function settleStationWaits(store: Store, now: number, seed = false) {
  // Triggers identify only affected tickets. Read final state once at commit;
  // a board refresh can delete and restore every block in between.
  const changes = store.exec<{ id: string; repo: string | null; course: string; station: string;
    leg: string; state: string; arrived: number; seeded: number; same_route: number; previous: string | null;
    blocked: number | null; retry: number | null; old_blocked: number | null; old_retry: number | null }>(
    `SELECT d.ticket_id AS id, m.repository_id AS repo, m.course_id AS course, s.station, m.leg,
       w.arrived, w.seeded, w.state AS previous, (w.repository_id = m.repository_id AND w.course_id = m.course_id
         AND w.station = s.station AND w.leg = m.leg) AS same_route,
       w.blocked_until AS old_blocked, w.retry_after AS old_retry, o.retry_after AS retry,
       (SELECT MAX(COALESCE(b.until, ?)) FROM ticket_blocks b WHERE b.ticket_id = m.ticket_id
           AND b.leg IN ('', m.leg) AND b.binds = 'gate') AS blocked,
       CASE WHEN o.hold THEN 'held'
         WHEN m.leg IN (SELECT value FROM json_each(c.person_legs_json)) THEN 'person'
         WHEN n.state = 'ready' THEN 'ready' ELSE 'waiting' END AS state
     FROM station_wait_changes d
     LEFT JOIN leg_queue_members m ON m.ticket_id = d.ticket_id
     LEFT JOIN station_waits w ON w.ticket_id = m.ticket_id
     LEFT JOIN ticket_stations s ON s.ticket_id = m.ticket_id
     LEFT JOIN ticket_next_legs n ON n.ticket_id = m.ticket_id AND n.leg = m.leg
     LEFT JOIN ticket_overrides o ON o.ticket_id = m.ticket_id
     LEFT JOIN courses c ON c.repository_id = m.repository_id AND c.id = m.course_id`,
    Number.MAX_SAFE_INTEGER).toArray();
  if (!changes.length) return;
  const close: [string, number][] = [];
  const open: (string | number | null)[][] = [];
  for (const r of changes) {
    // A claim removes membership. Close by the unique open-ticket index
    // without first reading that interval or the ticket's remaining gates.
    if (!r.repo) { close.push([r.id, 1]); continue; }
    if (r.same_route && r.previous === r.state && r.blocked === r.old_blocked && r.retry === r.old_retry) continue;
    if (r.previous) close.push([r.id, Number(!r.same_route)]);
    if (r.station != null) open.push([r.id, r.repo, r.course, r.station, r.leg, r.state,
      r.same_route ? r.arrived : now, Number(!r.same_route && !seed), r.same_route ? r.seeded : Number(seed), r.blocked, r.retry]);
  }
  if (close.length === 1) {
    store.exec('UPDATE station_waits SET ended = ?, departed = ?, ticket_id = NULL WHERE ticket_id = ?', now, close[0][1], close[0][0]);
  } else for (let i = 0; i < close.length; i += 500) store.exec(`UPDATE station_waits SET ended = ?, departed = x.value ->> 1, ticket_id = NULL
    FROM json_each(?) x WHERE ticket_id = x.value ->> 0`, now, JSON.stringify(close.slice(i, i + 500)));
  for (let i = 0; i < open.length; i += 500) store.exec(`INSERT INTO station_waits(ticket_id, repository_id, course_id, station, leg, state,
      arrived, entered, seeded, blocked_until, retry_after, since)
    SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5,
      value ->> 6, value ->> 7, value ->> 8, value ->> 9, value ->> 10, ?
    FROM json_each(?)`, now, JSON.stringify(open.slice(i, i + 500)));
  store.exec('DELETE FROM station_wait_changes');
}

const counts = () => ({ ready: 0, held: 0, blocked: 0, backing_off: 0, person: 0, waiting: 0 });

/** At the window end, even on a historical read. Never use the paged ticket
 * list or infer a claim from a queue departure (reroutes also depart). */
export function stationWaitReport(store: Store, repo: string, course: string, since: number, until: number, now: number): StationWaitReport {
  const installed = store.exec<{ applied_at: number }>('SELECT applied_at FROM _baton_migrations WHERE id = ?', STATION_WAITS_MIGRATION).one().applied_at;
  const from = Math.max(since, installed, now - WAIT_HISTORY_MS);
  const routes = new Map<string, StationRoute>();
  const waits = new Map<StationRoute, number[]>();
  const route = (station: string, leg: string) => {
    const key = `${station}\0${leg}`;
    let r = routes.get(key);
    if (!r) {
      r = { station, leg, queued: counts(), ticket_ms: counts(), ready_halves_ms: [0, 0], arrivals: 0, departures: 0, oldest_ms: null, peak_age_ms: null,
        completed_waits: 0, median_ms: null, p90_ms: null, starts: 0, running: 0, repeat_starts: 0, run_ms: 0, abandoned: 0 };
      routes.set(key, r);
      waits.set(r, []);
    }
    return r;
  };
  type Span = { station: string; leg: string; state: WaitState; since: number; ended: number | null;
    arrived: number; entered: number; departed: number; seeded: number; blocked_until: number | null; retry_after: number | null };
  const middle = from + (until - from) / 2;
  if (from <= until) for (const s of store.exec<Span>(
    `SELECT station, leg, state, since, ended, arrived, entered, departed, seeded, blocked_until, retry_after FROM station_waits
     WHERE repository_id = ? AND course_id = ? AND since <= ? AND (ended IS NULL OR ended >= ?)`,
    repo, course, until, from)) {
    const r = route(s.station, s.leg);
    // A deadline can pass without another write. Split at the actual deadline,
    // including on historical reads made after a later change of state.
    let start = Math.max(from, s.since);
    const end = Math.min(until, s.ended ?? until);
    r.peak_age_ms = Math.max(r.peak_age_ms ?? 0, end - s.arrived);
    let state = s.state;
    if (state !== 'held' && state !== 'person') {
      for (const [kind, expiry] of [['blocked', s.blocked_until], ['backing_off', s.retry_after]] as const) {
        if (expiry == null || expiry <= start) continue;
        const stop = Math.min(expiry, end);
        r.ticket_ms[kind] += stop - start;
        start = stop;
        if (expiry > end) { state = kind; break; }
      }
    }
    r.ticket_ms[state] += end - start;
    if (state === 'ready') {
      r.ready_halves_ms[0] += Math.max(0, Math.min(middle, end) - start);
      r.ready_halves_ms[1] += Math.max(0, end - Math.max(middle, start));
    }
    if (s.entered && s.since >= from) r.arrivals++;
    if (s.ended == null || s.ended > until) {
      r.queued[state]++;
      r.oldest_ms = Math.max(r.oldest_ms ?? 0, until - s.arrived);
    } else if (s.departed) {
      r.departures++;
      // The first observation on upgrade is a lower bound, never a full wait.
      if (!s.seeded) waits.get(r)!.push(s.ended - s.arrived);
    }
  }
  for (const [r, times] of waits) {
    if (!times.length) continue;
    times.sort((a, b) => a - b);
    r.completed_waits = times.length;
    r.median_ms = (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2;
    r.p90_ms = times[Math.ceil(times.length * 0.9) - 1];
  }
  const lo = `${repo}:`, hi = `${repo};`;
  for (const x of store.exec<{ station: string; leg: string; starts: number; running: number; tickets: number; elapsed: number; abandoned: number }>(
    `WITH bounds AS (SELECT ? AS window_start, ? AS window_end),
     runs AS (
       SELECT k.ticket_id, l.from_station AS station, l.leg, l.started_at, l.abandoned_at,
         COALESCE(l.finished_at, l.abandoned_at, k.ended_at) AS stopped_at
       FROM claims k JOIN claim_legs l ON l.claim_id = k.id
       WHERE k.course_id = ? AND k.ticket_id >= ? AND k.ticket_id < ?
     )
     SELECT station, leg,
       COUNT(*) FILTER (WHERE started_at >= window_start) AS starts,
       COUNT(*) FILTER (WHERE stopped_at IS NULL OR stopped_at > window_end) AS running,
       COUNT(DISTINCT ticket_id) FILTER (WHERE started_at >= window_start) AS tickets,
       SUM(CASE WHEN stopped_at < window_end THEN stopped_at ELSE window_end END
           - CASE WHEN started_at < window_start THEN window_start ELSE started_at END) AS elapsed,
       COUNT(*) FILTER (WHERE abandoned_at BETWEEN window_start AND window_end) AS abandoned
     FROM runs CROSS JOIN bounds
     WHERE started_at <= window_end AND (stopped_at IS NULL OR stopped_at >= window_start)
     GROUP BY station, leg`, since, until, course, lo, hi)) {
    const r = route(x.station, x.leg);
    r.starts = x.starts;
    r.running = x.running;
    r.repeat_starts = x.starts - x.tickets;
    r.run_ms = x.elapsed;
    r.abandoned = x.abandoned;
  }
  const { deliveries } = store.exec<{ deliveries: number }>(
    `SELECT COUNT(*) AS deliveries FROM closed_tickets WHERE ticket_id >= ? AND ticket_id < ?
      AND course_id = ? AND closed_as = 'done' AND closed_at BETWEEN ? AND ?`, lo, hi, course, since, until).one();
  return { observed_since: from <= until ? from : null, deliveries, routes: [...routes.values()].sort((a, b) =>
    b.ticket_ms.ready - a.ticket_ms.ready || b.run_ms - a.run_ms || a.station.localeCompare(b.station) || a.leg.localeCompare(b.leg)) };
}
