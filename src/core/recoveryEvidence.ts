// S-BTN-289. Join evidence locally. A reported error can suggest an investigation,
// never establish a successful check or lift a hold.
import type { Evidence, Finding, ForgeReading, Remedy, Trigger } from '../shared/recovery';
import type { Incident, Store } from './ports';

type Attempt = {
  ticket_id: string; since: number; decision: number | null; reason: string;
  last_leg: string | null; last_end: string | null; detail: string | null;
};
export type Hold = Attempt & { evidence?: Evidence; finding?: number };
type Row = {
  ticket_id: string; claim: number | null; ended: number | null; runner: number | null;
  head: string | null; recovery: string | null; synced: number | null; gate: string | null;
  reheld: number; attempts: number; failed_activity: string | null; report: string | null;
};

function classify(h: Hold, row: Row, forge: ForgeReading | null, changed: boolean): Remedy {
  if (h.reason === 'owner' || h.reason === 'parked') return 'owner';
  if (h.reason.startsWith('non-retryable:contract-')) return 'contract';
  if (h.reason === 'non-retryable:spec') return 'spec';
  if (h.reason === 'non-retryable:capability') return 'capability';
  if (row.gate) return 'gate';
  if (forge?.merge === 'conflict') return 'conflict';
  if (forge?.checks === 'red') return 'checks';
  if (forge?.review === 'changes') return 'changes';
  if (forge?.checks === 'running') return 'waiting';
  if (row.reheld) return 'recurred';
  if (forge?.candidate) return forge.candidate === 'changed' ? 'revision' : 'inspect';
  if (changed) return 'revision';
  if (/runner environment|out of memory|enospc|trusted director|clean tmp|docker daemon|no space left/i.test(row.report ?? '')) return 'environment';
  if (h.decision && forge?.checks === 'green' && forge.merge === 'clean' && forge.review === 'approve') return 'verify';
  return 'inspect';
}

// Exclude banners, separators and other common non-diagnostic log fragments.
function signature(row: Row) {
  const text = row.report?.trim();
  return text && text.length >= 16 && /fail|error|conflict|timeout|timed out|denied|exhausted|enospc|unavailable/i.test(text)
    ? text : null;
}

// Compare the same queue and reason at decision time. Stop attributing
// subsequent events to that decision when the next decision is made.
function outcomes(store: Store, repo: string, course: string, leg: string, now: number) {
  const rows = store.exec<{ reason: string; retries: number; finished: number; held: number }>(`
    WITH recent AS (
      SELECT id, ticket_id, detail_json AS d FROM ticket_history
      WHERE repository_id = ? AND kind = 'condition' AND at BETWEEN ? AND ?
        AND detail_json ->> 'type' = 'baton.retries' AND detail_json ->> 'reason' = 'resolved'
        AND detail_json ->> 'queue_course' = ? AND detail_json ->> 'queue_leg' = ?
      ORDER BY at DESC, id DESC LIMIT 100
    ), intervals AS (
      SELECT r.*, n.id AS next_id, n.detail_json ->> 'last_hold' AS next_hold
      FROM recent r LEFT JOIN ticket_history n ON n.id = (
        SELECT h.id FROM ticket_history h WHERE h.ticket_id = r.ticket_id AND h.id > r.id
          AND h.kind = 'condition' AND h.detail_json ->> 'type' = 'baton.retries'
          AND h.detail_json ->> 'reason' = 'resolved' ORDER BY h.id LIMIT 1
      )
    )
    SELECT d ->> 'hold_reason' AS reason, COUNT(*) AS retries,
      SUM(EXISTS (SELECT 1 FROM ticket_history h WHERE h.ticket_id = i.ticket_id AND h.kind = 'leg-finished'
        AND h.id > i.id AND (i.next_id IS NULL OR h.id < i.next_id))) AS finished,
      SUM(EXISTS (SELECT 1 FROM events e WHERE e.ticket_id = i.ticket_id AND e.kind = 'held'
        AND e.seq > i.d ->> 'last_hold' AND (i.next_hold IS NULL OR e.seq <= i.next_hold))) AS held
    FROM intervals i WHERE d ->> 'restart' = 'retry' GROUP BY d ->> 'hold_reason'`,
    repo, now - 7 * 86_400_000, now, course, leg);
  return new Map([...rows].map(({ reason, ...counts }) => [reason, counts]));
}

export function examine(store: Store, repo: string, course: string, leg: string, holds: Hold[], now: number) {
  if (!holds.length) return [];
  const history = outcomes(store, repo, course, leg, now);
  const rows = store.exec<Row>(`WITH sampled AS (
    SELECT value AS ticket_id FROM json_each(?)
  ), attempts AS (
    SELECT s.ticket_id, MAX(c.id) AS claim, COUNT(c.id) AS attempts FROM sampled s
    LEFT JOIN claims c ON c.ticket_id = s.ticket_id AND c.course_id = ? AND c.ended_at IS NOT NULL GROUP BY s.ticket_id
  )
  SELECT a.*, k.ended_at AS ended, k.runner_id AS runner, k.end_detail AS report,
    (SELECT l.head_sha FROM claim_legs l WHERE l.claim_id = a.claim ORDER BY l.seq DESC LIMIT 1) AS head,
    (SELECT x.kind FROM activities x WHERE x.claim_id = a.claim AND x.outcome = 'failed'
       ORDER BY x.received_at DESC, x.id LIMIT 1) AS failed_activity,
    w.recovery, b.last_posted_at AS synced,
    (SELECT g.kind FROM ticket_blocks g WHERE g.ticket_id = a.ticket_id AND g.binds = 'gate'
       AND g.leg IN ('', ?) AND (g.until IS NULL OR g.until > ?) ORDER BY g.kind LIMIT 1) AS gate,
    COALESCE((SELECT h.detail_json ->> 'restart' = 'retry' AND EXISTS (
        SELECT 1 FROM events e WHERE e.ticket_id = h.ticket_id AND e.kind = 'held'
          AND (e.at > h.at OR (e.at = h.at AND e.seq > h.detail_json ->> 'last_hold'))
          AND e.detail_json ->> 'hold_reason' IN ('attempts-exhausted', 'non-retryable:blocked',
            'non-retryable:contract-input', 'non-retryable:contract-output', 'non-retryable:spec', 'non-retryable:capability')
          AND e.claim_id = k.id)
      FROM ticket_history h WHERE h.ticket_id = a.ticket_id AND h.kind = 'condition'
      AND h.detail_json ->> 'type' = 'baton.retries' AND h.detail_json ->> 'reason' = 'resolved'
      AND h.at >= ? ORDER BY h.id DESC LIMIT 1), 0) AS reheld
  FROM attempts a LEFT JOIN claims k ON k.id = a.claim
  LEFT JOIN board_head b ON b.repository_id = ?
  LEFT JOIN ticket_work_heads w ON w.ticket_id = a.ticket_id AND w.observation = b.observation AND w.is_base = 0`,
  JSON.stringify(holds.map(h => h.ticket_id)), course, leg, now, now - 7 * 86_400_000, repo).toArray();
  const byTicket = new Map(rows.map(r => [r.ticket_id, r]));
  const groups = new Map<string, { hold: Hold; row: Row }[]>();
  for (const hold of holds) {
    const row = byTicket.get(hold.ticket_id)!;
    const forge: ForgeReading | null = row.recovery && row.synced != null && row.synced <= now &&
      now - row.synced <= 30 * 60_000 && row.synced >= (row.ended ?? 0) ? JSON.parse(row.recovery) : null;
    const changed = !!(row.head && forge && row.head !== forge.head);
    const remedy = classify(hold, row, forge, changed);
    hold.evidence = { remedy, changed, forge, reheld: !!row.reheld, synced: row.synced, claim: row.claim,
      ended: row.ended, runner: row.runner, gate: row.gate, attempts: row.attempts, failed_activity: row.failed_activity };
    const key = JSON.stringify([remedy, hold.reason, hold.last_leg, row.gate]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ hold, row });
  }
  return [...groups.values()].sort((a, b) => b.length - a.length).map((items, i): Finding => {
    const reports = new Map<string, number>();
    for (const { hold, row } of items) {
      hold.finding = i;
      const text = signature(row);
      if (text) reports.set(text, (reports.get(text) ?? 0) + 1);
    }
    const first = items[0].hold;
    return { remedy: first.evidence!.remedy, history: history.get(first.reason),
      count: items.length, decisions: items.filter(t => t.hold.decision != null).length,
      other_leg: !!first.last_leg && first.last_leg !== leg, runners: new Set(items.flatMap(t => t.row.runner == null ? [] : [t.row.runner])).size,
      changed: items.filter(t => t.hold.evidence?.changed).length, reheld: items.filter(t => t.row.reheld).length,
      matches: Math.max(0, ...reports.values()), reports: items.filter(t => signature(t.row)).length };
  });
}

export function triggerFor(p: Incident, quiet: number, idle: number): Trigger | undefined {
  if (p.stalled) return 'stalled';
  if (p.findings?.some(f => f.reheld && f.decisions)) return 'retry';
  if (p.findings?.some(f => f.matches >= 3 || (f.count >= 3 && ['checks','conflict','contract','capability'].includes(f.remedy)))) return 'pattern';
  if (!p.closed) return;
  if (!p.active && p.depth > 0 && p.groups.reduce((n, g) => n + g.count, 0) === p.depth && idle >= 900_000) return 'idle';
  if (p.depth && quiet >= 1_800_000) return 'progress';
}

export function detection(store: Store, repo: string, p: Incident, now: number) {
  const state = store.exec<{ active: number; last: number; departure: number; closed: number; held: number; paused: number }>(`SELECT
    (SELECT COUNT(*) FROM claims WHERE status = 'active' AND course_id = ? AND ticket_id >= ? AND ticket_id < ?) AS active,
    (SELECT MAX(ended_at) FROM claims WHERE course_id = ? AND ended_at IS NOT NULL AND ended_at > ?
      AND ticket_id >= ? AND ticket_id < ?) AS last,
    (SELECT last_departure FROM leg_queues WHERE repository_id = ? AND course_id = ? AND leg = ?) AS departure,
    COALESCE((SELECT closed FROM course_intake WHERE repository_id = ? AND course_id = ?), ?) AS closed,
    (SELECT at FROM events WHERE repository_id = ? AND kind = 'course-closed' AND detail_json ->> 'course' = ?
      ORDER BY seq DESC LIMIT 1) AS paused,
    (SELECT MAX(COALESCE(o.hold_since,o.set_at)) FROM leg_queue_members m JOIN ticket_overrides o ON o.ticket_id = m.ticket_id
      WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ? AND o.hold = 1) AS held`,
    p.course, repo + ':', repo + ';', p.course, now - 900_000, repo + ':', repo + ';', repo, p.course, p.leg,
    repo, p.course, Number(!p.watch), repo, p.course, repo, p.course, p.leg).one();
  if (p.watch && state.closed && state.paused != null) p.raised = state.paused;
  const since = Math.max(p.raised ?? now, state.departure ?? 0, state.paused ?? 0);
  p.active = state.active;
  p.closed = !!state.closed;
  p.trigger = triggerFor(p, now - since, now - Math.max(since, state.held ?? 0, state.last ?? 0));
  return p;
}
