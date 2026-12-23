// S-BTN-289. Bounded first-page diagnostics. No polling writes, no allocation,
// no conclusions from the paged ticket list or the truncated run list.
import type { CourseMetrics, FlowPoint, Intervention } from '../shared/courseMetrics';
import type { ViewCtx } from './courseView';
import { VISIBLE_RUNNERS } from './reads/runners';
import { liveRunnerSql } from './runnerLiveness';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Leg = { leg: string; queue: { depth: number; over: boolean; max_queue: number | null }; state: { ready: number }; window: { finished: number } | null };

export function offerCapacity(c: ViewCtx, repo: string, course: string, ready: string[], now: number) {
  const fleet = c.sql<{ id: number; elsewhere: number; live: number }>(
    `SELECT w.id, COUNT(*) OVER () AS live, EXISTS (
       SELECT 1 FROM claims k WHERE k.runner_id = w.id AND k.status = 'active'
       AND substr(k.ticket_id, 1, length(?)) <> ?
     ) AS elsewhere ${VISIBLE_RUNNERS} AND ${liveRunnerSql('w.')} AND w.kind <> 'legacy'
     ORDER BY EXISTS (SELECT 1 FROM runner_courses f WHERE f.runner_id = w.id AND f.repository_id = ? AND f.course_id = ?) DESC,
       w.id LIMIT 64`, repo + ':', repo + ':', repo, repo, now, repo, course);
  const limit = Math.min(50, Math.floor(256 / Math.max(1, fleet.length)));
  return { live: fleet[0]?.live ?? 0, sampled: fleet.length,
    groups: ready.length ? c.core.claims.capacity(repo, course, ready.slice(0, limit), fleet) : [] };
}

// A pace, not a deadline. Use three complete hours with consistent net
// drainage and finishes, only when one legacy queue determines reopening.
export function drainEstimate(points: FlowPoint[], excess: number): number | null {
  const hours = points.slice(-4, -1);
  if (excess <= 0 || hours.length !== 3 || hours.some(h => h.arrivals == null || h.departures == null ||
    h.depth == null || h.departures <= h.arrivals || !h.finished)) return null;
  const pace = hours.reduce((n, h) => n + h.departures! - h.arrivals!, 0) / hours.length;
  const latest = points.at(-1)!;
  return latest.depth != null && latest.depth <= hours[2].depth! ? Math.ceil(excess / pace * HOUR) : null;
}

function flow(c: ViewCtx, repo: string, course: string, leg: Leg, now: number, legacyLimit: number | null) {
  const end = Math.floor(now / HOUR) * HOUR;
  const from = end - 23 * HOUR;
  const counts = c.sql<{ hour: number; arrivals: number; departures: number; returns: number }>(
    `SELECT hour, arrivals, departures, returns FROM queue_hours
     WHERE repository_id = ? AND course_id = ? AND leg = ? AND hour BETWEEN ? AND ? ORDER BY hour`,
    repo, course, leg.leg, end - 8 * DAY, end);
  const changes = new Map(counts.map(h => [h.hour, h]));
  const finishes = new Map(c.sql<{ hour: number; n: number; moved: number }>(
    `SELECT CAST(l.finished_at / 3600000 AS INTEGER) * 3600000 AS hour, COUNT(*) AS n, SUM(l.to_station <> l.from_station) AS moved
     FROM claim_legs l JOIN claims k ON k.id = l.claim_id
     WHERE l.leg = ? AND l.finished_at BETWEEN ? AND ? AND k.course_id = ?
       AND k.ticket_id >= ? AND k.ticket_id < ? GROUP BY hour`,
    leg.leg, from, now, course, repo + ':', repo + ';').map(h => [h.hour, h]));
  // Work backwards from authoritative depth. The first recorded hour may
  // have started before collection. Never zero-fill that or earlier hours.
  let depth = leg.queue.depth;
  const points: FlowPoint[] = [];
  for (let hour = end; hour >= from; hour -= HOUR) {
    const row = changes.get(hour);
    const known = counts.length > 0 && hour > counts[0].hour;
    points.unshift({ hour, depth: known || row || hour === end ? depth : null,
      arrivals: known ? row?.arrivals ?? 0 : null, departures: known ? row?.departures ?? 0 : null,
      returns: known ? row?.returns ?? 0 : null, finished: finishes.get(hour)?.n ?? 0, moved: finishes.get(hour)?.moved ?? 0 });
    if (row) depth += row.departures - row.arrivals;
  }
  // Many legs finish at their starting station. The recorded next leg
  // distinguishes different routes even on such a loop. A destination is
  // evidence of routing, never a verdict inferred from a course-specific name.
  const routes = c.sql<{ leg: string; runs: number }>(
    `SELECT h.next_leg AS leg, COUNT(*) AS runs FROM ticket_history h
     JOIN claims k ON k.id = h.claim_id AND k.ticket_id = h.ticket_id
     WHERE h.repository_id = ? AND h.kind = 'leg-finished' AND h.leg = ? AND h.at BETWEEN ? AND ?
       AND h.next_leg IS NOT NULL AND k.course_id = ?
     GROUP BY h.next_leg ORDER BY runs DESC, h.next_leg LIMIT 5`, repo, leg.leg, from, now, course);
  return { leg: leg.leg, points, routes, estimate_ms: legacyLimit == null ? null : drainEstimate(points, leg.queue.depth - legacyLimit) };
}

function outcomes(c: ViewCtx, repo: string, course: string, now: number, ready: Set<string>) {
  // Resolved rows are immutable even if a condition is raised again. Older
  // answers without a batch marker stay separate. Never guess from nearby times.
  const rows = c.sql<{ id: number; batch: number | null; ticket_id: string; at: number; answer: string;
    leg: string | null; current: string | null; closed: number | null; held: number | null; waiting: number }>(
    `SELECT h.id, h.ticket_id, h.at, h.detail_json ->> 'batch' AS batch, h.detail_json ->> 'restart' AS answer,
       s.next_leg AS leg, k.leg AS current, d.closed_at AS closed, o.hold AS held, k.id IS NOT NULL AS waiting
     FROM ticket_history h LEFT JOIN tickets t ON t.id = h.ticket_id
     LEFT JOIN closed_tickets d ON d.ticket_id = h.ticket_id
     LEFT JOIN ticket_stations s ON s.ticket_id = h.ticket_id
     LEFT JOIN ticket_overrides o ON o.ticket_id = h.ticket_id
     LEFT JOIN claims k ON k.ticket_id = h.ticket_id AND k.status = 'active'
     WHERE h.repository_id = ? AND h.kind = 'condition' AND h.at BETWEEN ? AND ?
       AND h.detail_json ->> 'type' = 'baton.retries' AND h.detail_json ->> 'reason' = 'resolved'
       AND h.detail_json ->> 'restart' IN ('retry','park') AND COALESCE(t.course_id, d.course_id) = ?
     ORDER BY h.at DESC, h.id DESC LIMIT 101`, repo, now - 7 * DAY, now, course);
  const groups = new Map<number, Intervention>();
  const boundaries = new Map<Intervention, [string, number][]>();
  for (const row of rows.slice(0, 100)) {
    const key = row.batch ?? row.id;
    if (!groups.has(key) && groups.size === 3) break;
    const group: Intervention = groups.get(key) ?? { at: row.at, answer: row.answer, tickets: [], comparison: null };
    group.at = Math.min(group.at, row.at);
    const state = row.closed != null && row.closed >= row.at ? 'closed' : row.current ? 'running'
      : row.waiting ? 'claimed' : row.held ? 'held' : ready.has(row.ticket_id) ? 'ready' : row.leg ? 'queued' : 'no queued leg';
    group.tickets.push({ ticket_id: row.ticket_id, state, leg: row.current ?? row.leg,
      claimed: false, started: false, moved: false, reconciled: false, held_again: false });
    if (!boundaries.has(group)) boundaries.set(group, []);
    boundaries.get(group)!.push([row.ticket_id, row.id]);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const ids = JSON.stringify(boundaries.get(group));
    const duration = Math.min(HOUR, now - group.at);
    const data = c.sql<{ id: string; claimed: number; started: number; moved: number; reconciled: number; held_again: number; prior: number; later: number }>(
      `WITH cohort AS (SELECT value ->> 0 AS id, value ->> 1 AS boundary FROM json_each(?))
       SELECT a.id, MAX(k.claimed_at > ?) AS claimed, MAX(l.started_at > ?) AS started,
         MAX(l.finished_at > ? AND l.to_station <> l.from_station) AS moved,
         EXISTS (SELECT 1 FROM ticket_history h WHERE h.ticket_id = a.id AND h.kind = 'reconcile-queued' AND h.id > a.boundary) AS reconciled,
         EXISTS (SELECT 1 FROM events e WHERE e.ticket_id = a.id AND e.kind = 'held' AND e.at > ?) AS held_again,
         SUM(l.finished_at > ? AND l.finished_at <= ?) AS prior, SUM(l.finished_at > ? AND l.finished_at <= ?) AS later
       FROM cohort a LEFT JOIN claims k ON k.ticket_id = a.id AND k.course_id = ?
       LEFT JOIN claim_legs l ON l.claim_id = k.id GROUP BY a.id`,
      ids, group.at, group.at, group.at, group.at, group.at - duration, group.at, group.at, group.at + duration, course);
    const byId = new Map(data.map(r => [r.id, r]));
    for (const t of group.tickets) {
      const row = byId.get(t.ticket_id)!;
      t.claimed = !!row.claimed;
      t.started = !!row.started;
      t.moved = !!row.moved;
      t.reconciled = !!row.reconciled;
      t.held_again = !!row.held_again;
    }
    if (duration >= 60_000) group.comparison = { duration, before: data.reduce((n, r) => n + r.prior, 0), after: data.reduce((n, r) => n + r.later, 0) };
  }
  return { interventions: [...groups.values()], truncated: rows.length > 100 };
}

export function courseMetrics(c: ViewCtx, repo: string, course: string, now: number, legs: Leg[],
  ready: Map<string, string[]>, stalled: number, legacy: boolean, person: Set<string>): CourseMetrics {
  const excess = (l: Leg) => l.queue.over ? l.queue.depth - l.queue.max_queue! : 0;
  const ranked = legs.filter(l => l.queue.depth || l.state.ready || l.window?.finished).sort((a, b) =>
    excess(b) - excess(a) ||
    b.state.ready - a.state.ready || b.queue.depth - a.queue.depth || (b.window?.finished ?? 0) - (a.window?.finished ?? 0));
  const queues = ranked.filter(l => !person.has(l.leg)).map(l => (ready.get(l.leg) ?? []).sort());
  const tickets = [...queues.flatMap(ids => ids.slice(0, 1)), ...queues.flatMap(ids => ids.slice(1))];
  const decisions = c.sql<{ id: number; type: string; ticket_id: string; severity: string; total: number }>(
    `SELECT d.id, d.ticket_id, d.type, d.severity, COUNT(*) OVER () AS total FROM conditions d
     JOIN tickets t ON t.id = d.ticket_id WHERE d.repository_id = ? AND t.course_id = ?
       AND d.outcome = 'open' AND d.disposition = 'suspend'
     ORDER BY CASE d.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, d.raised_at, d.id LIMIT 5`, repo, course);
  const rank = (s: string | null) => s === 'critical' ? 0 : s === 'high' ? 1 : 2;
  const questions = person.size ? c.core.questions.queuedQuestions(repo).filter(q => q.course === course)
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.waiting_since - b.waiting_since) : [];
  const single = legacy && ranked.filter(l => l.queue.over).length === 1;
  return { capacity: offerCapacity(c, repo, course, tickets, now), stalled, decisions, decision_count: decisions[0]?.total ?? 0,
    questions: questions.slice(0, 5).map(({ ticket_id, leg, severity }) => ({ ticket_id, leg, severity })), question_count: questions.length,
    flows: ranked.slice(0, 5).map(l => flow(c, repo, course, l, now, single && l.queue.over ? l.queue.max_queue : null)),
    ...outcomes(c, repo, course, now, new Set([...ready.values()].flat())) };
}
