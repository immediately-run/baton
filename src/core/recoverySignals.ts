// S-BTN-289. Compute the same discrete evidence on the alarm and on a cache hit.
// No clock, runner, ticket or batch identifiers enter the new evidence.
import type { BatonCore } from './baton';
import { flowPoints, offerCapacity } from './courseMetrics';
import type { Incident } from './ports';
import type { CourseMetrics, FlowPoint } from '../shared/courseMetrics';

const HOUR = 3_600_000;
type Signals = NonNullable<Incident['signals']>;
export type RecoveryCore = Pick<BatonCore, 'store' | 'sql' | 'claims' | 'stations'>;

export function capacitySignals(capacity: CourseMetrics['capacity']): Signals {
  if (capacity.live !== capacity.sampled) return {};
  let unavailable = 0;
  let saturated = 0;
  let intake = 0;
  for (const { tickets, sessions } of capacity.groups) {
    if (sessions.some(s => s.code === 'available')) continue;
    unavailable += tickets.length;
    if (sessions.some(s => s.code === 'max-claims')) saturated += tickets.length;
    if (sessions.some(s => s.code === 'intake')) intake += tickets.length;
  }
  return unavailable ? { unavailable, saturated, ...(intake && { intake }) } : {};
}

export function movementSignals(points: FlowPoint[], raised: number): Signals {
  const [before, after, current] = points.slice(-3);
  if (!current || raised > before.hour || before.returns == null || after.returns == null) return {};
  const signals: Signals = {};
  if ([before, after, current].every(p => p.arrivals != null && p.departures != null && p.arrivals >= p.departures)) {
    signals.no_drain = true;
  }
  const returns = before.returns + after.returns;
  if (returns >= 2) signals.returns = returns;
  if (before.finished >= 2 && after.finished * 2 <= before.finished) {
    signals.finishes_before = before.finished;
    signals.finishes_after = after.finished;
  }
  return signals;
}

export function withSignals(core: RecoveryCore, repo: string, packet: Incident, now: number): Incident {
  const { course, leg, depth, raised } = packet;
  if (raised == null || raised > now - HOUR) return packet;
  const signals = movementSignals(flowPoints(core, repo, course, leg, depth, now), raised);

  // Only current members. Take the newest decision per ticket *before* applying
  // the age threshold. A later park or leg start (even in the same ms) supersedes it.
  const [{ waiting }] = core.sql<{ waiting: number }>(
    `WITH recent AS (
       SELECT id, ticket_id, at, detail_json ->> 'restart' AS answer FROM ticket_history
       WHERE repository_id = ? AND kind = 'condition' AND at BETWEEN ? AND ?
         AND detail_json ->> 'type' = 'baton.retries' AND detail_json ->> 'reason' = 'resolved'
       ORDER BY at DESC, id DESC LIMIT 100
     )
     SELECT COUNT(*) AS waiting FROM recent r JOIN leg_queue_members m ON m.ticket_id = r.ticket_id
     WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ? AND r.answer = 'retry' AND r.at <= ?
       AND NOT EXISTS (SELECT 1 FROM recent s WHERE s.ticket_id = r.ticket_id AND s.id > r.id)
       AND NOT EXISTS (SELECT 1 FROM ticket_history h WHERE h.ticket_id = r.ticket_id AND h.id > r.id AND h.kind = 'leg-started')`,
    repo, now - 24 * HOUR, now, repo, course, leg, now - HOUR);
  if (waiting >= 2) signals.retry_waiting = waiting;

  // Match courseView's ready population, excluding person legs. Sample at most
  // four tickets across all visible sessions; a truncated fleet proves nothing.
  const definition = core.stations.graph(repo, course)?.legs.get(leg);
  if (definition && !definition.person && packet.groups.reduce((n, g) => n + g.count, 0) < depth) {
    const ready = core.sql<{ ticket_id: string }>(
      `SELECT m.ticket_id FROM leg_queue_members m
       JOIN ticket_stations s ON s.ticket_id = m.ticket_id AND s.next_leg = m.leg
       JOIN ticket_next_legs n ON n.ticket_id = m.ticket_id AND n.leg = m.leg AND n.state = 'ready'
       LEFT JOIN ticket_overrides o ON o.ticket_id = m.ticket_id
       WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ?
         AND COALESCE(o.hold, 0) = 0 AND (o.retry_after IS NULL OR o.retry_after <= ?)
         AND NOT EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = m.ticket_id AND b.binds = 'gate'
           AND (b.leg = '' OR b.leg = m.leg) AND (b.until IS NULL OR b.until > ?))
       ORDER BY m.ticket_id LIMIT 4`, repo, course, leg, now, now);
    if (ready.length) Object.assign(signals, capacitySignals(offerCapacity({ core }, repo, course, ready.map(t => t.ticket_id), now)));
  }
  return Object.keys(signals).length ? { ...packet, signals } : packet;
}
