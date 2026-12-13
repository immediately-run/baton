// attempts.ts — retry policy and replay (BATON_SPEC §6.10 R-BTN-23; R3-1217).
import { backoffMs, backoffSample, type Backoff } from './backoff';
import { resolveLeg, type Graph } from './graph';
import type { Store } from './ports';

export const HOUR = 3_600_000;
export const DEFAULT_BACKOFF = { first_s: 3600, factor: 4, cap_s: 14400 };
/** R-BTN-23: the failed attempt that holds the item `attempts-exhausted`. */
export const ATTEMPTS_HOLD_AT = 3;

/**
 * §6.10: whether an end counts as a failed attempt. A reap by the alarm for silence, any
 * retryable or non-retryable `cannot-finish`, `unsupported`, `lease-lost` once per distinct runner (`leaseLostBefore`: this runner
 * already has a counted lease-lost on the item since the last hold-lift) and a run the claim's
 * `deadline_s` took back (`leg-timeout`, R-BTN-90 — the ask of R-BTN-195 ends this way when
 * nobody joins). Nothing else — not an owner's force-reap, the unacknowledged-release reap, a
 * legacy reap, nor stale-board, requested, owner-cancel, provider-suspended,
 * provider-exhausted, host-placement, host-setup, course-changed or any completion, suspensions included.
 */
export function countsAsFailed(endReason: string, leaseLostBefore = false): boolean {
  if (endReason === 'released:cannot-finish:contract-input') return false;
  if (endReason === 'reaped:silent' || endReason === 'released:unsupported') return true;
  if (endReason.startsWith('released:cannot-finish:')) return true;
  if (endReason === 'released:leg-timeout' || endReason === 'reaped:leg-timeout') return true;
  if (endReason === 'released:lease-lost') return !leaseLostBefore;
  return false;
}

/** These failed attempts need an owner decision before another try. */
export function nonRetryableClass(endReason: string): 'capability' | 'spec' | 'blocked' | 'contract-output' | null {
  if (endReason === 'released:cannot-finish:blocked') return 'blocked';
  if (endReason === 'released:cannot-finish:contract-output') return 'contract-output';
  if (endReason === 'released:cannot-finish:capability') return 'capability';
  if (endReason === 'released:cannot-finish:spec') return 'spec';
  return null;
}

export interface RetryPolicy {
  backoff: Backoff;
  max_failed: number;
}

export const DEFAULT_RETRY: RetryPolicy = { backoff: DEFAULT_BACKOFF, max_failed: ATTEMPTS_HOLD_AT };
export const TIMED_RETRY = { backoff: null, max_failed: 1 } as const;

// Old decision events are immutable; replay their original schedules rather than migrating them.
type RecordedPolicy = RetryPolicy | typeof TIMED_RETRY | { backoff_ms: number[]; max_failed: number } | null;

/** R-BTN-122: only the count decides exhaustion; jitter affects the deadline alone. */
export function afterFailure(count: number, policy: RecordedPolicy = DEFAULT_RETRY, sample = 0.5): { hold: 'attempts-exhausted' } | { retryAfterMs: number } | null {
  if (count >= (policy?.max_failed ?? ATTEMPTS_HOLD_AT)) return { hold: 'attempts-exhausted' };
  if (count < 1) return null;
  if (policy && 'backoff_ms' in policy) return { retryAfterMs: policy.backoff_ms[Math.min(count, policy.backoff_ms.length) - 1] };
  return { retryAfterMs: backoffMs(policy?.backoff ?? DEFAULT_BACKOFF, count, policy ? sample : 0.5) };
}

/** The ids one ticket has had, oldest first, with the stretch of the event log each was its name.
 *  Counting and refunds follow a renumbered ticket (R-BTN-147); its claims and events keep their ids. */
export type Lineage = { id: string; from: number; to: number }[];

const MAX_SEQ = Number.MAX_SAFE_INTEGER;

/** The lineage of the ticket that is `ticket` now: back over the source's renumberings to its first id.
 *  An id handed on and taken again by another ticket is that other ticket's only since. */
export function lineageOf(store: Store, ticket: string): Lineage {
  const repository = ticket.slice(0, ticket.indexOf(':'));
  const local = (id: string) => id.slice(repository.length + 1);
  const move = (end: 'from' | 'to', id: string, before: number) => store.exec<{ seq: number; was: string }>(
    `SELECT seq, json_extract(detail_json, '$.from') AS was FROM events
     WHERE kind = 'renumbered' AND +repository_id = ? AND seq < ? AND json_extract(detail_json, '$.${end}') = ?
     ORDER BY seq DESC LIMIT 1`, repository, before, local(id)).toArray()[0];
  const out: Lineage = [];
  for (let id = ticket, to = MAX_SEQ; ;) {
    const taken = move('to', id, to);
    const left = move('from', id, to);
    const from = Math.max(taken?.seq ?? 0, left?.seq ?? 0);
    out.unshift({ id, from, to });
    if (!taken || taken.seq !== from) return out;
    id = `${repository}:${taken.was}`;
    to = taken.seq;
  }
}

/** The present id of the ticket whose claim under `ticket` ended at event `seq`. */
export function presentId(store: Store, ticket: string, seq: number): string {
  const repository = ticket.slice(0, ticket.indexOf(':'));
  for (let id = ticket, at = seq; ;) {
    const moved = store.exec<{ seq: number; next: string }>(`SELECT seq, json_extract(detail_json, '$.to') AS next FROM events
      WHERE kind = 'renumbered' AND +repository_id = ? AND seq > ? AND json_extract(detail_json, '$.from') = ?
      ORDER BY seq LIMIT 1`, repository, at, id.slice(repository.length + 1)).toArray()[0];
    if (!moved) return id;
    id = `${repository}:${moved.next}`;
    at = moved.seq;
  }
}

type Decision = { attempts?: number[]; retry_policy?: RecordedPolicy; retry_after?: number };
/** Joins events `e` to a lineage (JSON): the events one ticket has had under each of its ids. */
export const LINEAGE = `JOIN json_each(?) s ON e.ticket_id = json_extract(s.value, '$.id')
  AND e.seq > json_extract(s.value, '$.from') AND e.seq <= json_extract(s.value, '$.to')`;

/** The retry history of a ticket as its surviving charges now read it. A lift of a hold starts a
 *  new count (§6.10). The alarm's own lift (the timed retry of an exhaustion) does so only while
 *  that exhaustion still stands: a refund that takes it below its limit leaves one history, in
 *  which the timed retry's failure is an ordinary one. */
export function retryHistory(store: Store, lineage: Lineage) {
  const ids = JSON.stringify(lineage);
  const lifts = store.exec<{ seq: number; alarm: number }>(`SELECT e.seq, json_extract(e.detail_json, '$.reason') IS 'exhausted-retry' AS alarm
    FROM events e ${LINEAGE} WHERE e.kind = 'override' AND json_extract(e.detail_json, '$.hold') = 0 ORDER BY e.seq DESC`, ids).toArray();
  const hard = lifts.find((l) => !l.alarm)?.seq ?? 0;
  const alarms = lifts.filter((l) => l.alarm && l.seq > hard);
  // Read only where an alarm has lifted a hold since the last owner's or sync's lift.
  const exhaustions = !alarms.length ? [] : store.exec<{ seq: number; detail_json: string }>(`SELECT e.seq, e.detail_json FROM events e ${LINEAGE}
    WHERE e.kind = 'attempts-exhausted' AND e.seq > ? AND json_extract(e.detail_json, '$.reconcile') IS NULL ORDER BY e.seq DESC`, ids, hard)
    .toArray().map((e) => ({ seq: e.seq, ...(JSON.parse(e.detail_json) as Decision) }));
  const surviving = (attempts: number[]) => store.exec<{ n: number }>(
    'SELECT COUNT(*) AS n FROM claims WHERE failed_attempt = 1 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(attempts)).toArray()[0].n;
  const alarmBefore = (seq: number) => alarms.find((l) => l.seq < seq);
  /** The failures and policy a decision made at `seq` counts under, with every unwarranted alarm
   *  lift before it taken out. Null: recorded before attribution, so it stands as it was. */
  const effective = (seq: number, d: Decision): { attempts: number[]; policy: RecordedPolicy } | null => {
    if (!d.attempts || d.retry_policy === undefined) return null;
    const own = { attempts: d.attempts, policy: d.retry_policy };
    const before = carried(seq);
    if (!before) return own;
    // The timed retry's own policy is one attempt with no backoff; an owner's always has one.
    const timed = own.policy?.max_failed === 1 && ('backoff_ms' in own.policy ? own.policy.backoff_ms.length === 0 : own.policy.backoff === null);
    return { attempts: [...new Set([...before.attempts, ...own.attempts])], policy: timed ? before.policy : own.policy };
  };
  /** The history the unwarranted alarm lift before `seq` no longer cuts off; null when it stands. */
  const carried = (seq: number): { attempts: number[]; policy: RecordedPolicy } | null => {
    const lift = alarmBefore(seq);
    const exhaustion = lift && exhaustions.find((e) => e.seq < lift.seq);
    const under = exhaustion ? effective(exhaustion.seq, exhaustion) : null;
    if (!under || surviving(under.attempts) >= (under.policy?.max_failed ?? ATTEMPTS_HOLD_AT)) return null;
    return under;
  };
  const standing = alarms.find((l) => !carried(l.seq + 1));
  return { since: standing?.seq ?? hard, effective, surviving, carried: () => carried(MAX_SEQ) };
}

/** Project the original decisions for just the queued retry group. Displacement switches
 *  the gate's deadline, not the underlying decisions; a refund changes their surviving charges. */
export function replayRetry(store: Store, tickets: Lineage, graph: (course: string) => Graph | null,
  reconcile?: { course: string; leg: string; station: string }) {
  const history = retryHistory(store, tickets);
  const decisions = store.exec<{ seq: number; claim_id: number; ended_at: number; detail_json: string; course_id: string | null; station: string; leg: string | null }>(`
    SELECT e.seq, c.id AS claim_id, c.ended_at, e.detail_json, c.course_id, c.station,
      (SELECT l.leg FROM claim_legs l WHERE l.claim_id = c.id ORDER BY l.seq DESC LIMIT 1) AS leg
    FROM events e ${LINEAGE} JOIN claims c ON c.id = e.claim_id
    WHERE c.failed_attempt = 1 AND e.seq > ?
      AND (e.kind = 'attempts-exhausted'
        OR (e.kind = 'override' AND json_type(e.detail_json, '$.retry_after') = 'integer'))
    ORDER BY e.seq DESC`, JSON.stringify(tickets), history.since).toArray();
  let retryAfter: number | null = null;
  let exhausted = false;
  let exhaustedAt: number | null = null;
  let latest = true;
  for (const row of decisions) {
    const g = row.course_id ? graph(row.course_id) : null;
    const leg = g && row.leg ? resolveLeg(g, row.leg) : null;
    const isReconcile = !!leg && !!g?.legs.get(leg)?.reconciles;
    if (reconcile ? (!isReconcile || row.course_id !== reconcile.course || row.station !== reconcile.station || leg !== reconcile.leg) : isReconcile) continue;
    const detail = JSON.parse(row.detail_json) as Decision;
    const counted = isReconcile && detail.attempts && detail.retry_policy !== undefined
      ? { attempts: detail.attempts, policy: detail.retry_policy } : history.effective(row.seq, detail);
    if (!counted) {
      retryAfter = detail.retry_after ?? null;
      exhausted = latest && detail.retry_after === undefined;
      break;
    }
    const next = afterFailure(history.surviving(counted.attempts), counted.policy, backoffSample(`claim:${row.claim_id}`));
    if (latest) {
      exhausted = !!next && 'hold' in next;
      if (exhausted) exhaustedAt = row.ended_at;
    }
    latest = false;
    if (next && 'retryAfterMs' in next) {
      retryAfter = row.ended_at + next.retryAfterMs;
      break;
    }
  }
  return { retryAfter, exhausted, exhaustedAt, since: history.since, unwarranted: history.carried() != null };
}

export interface ResumeActivity {
  kind: string;
  seq: number | null;
  label: string | null;
  started_at: number;
  ended_at: number | null;
  outcome: string | null;
  detail_json: string | null;
}

/**
 * R-BTN-24: the resume record of a claim that ended other than completed, from its activities —
 * the branches and PRs its `push` and `open-pr` activities recorded, the review rounds reached
 * with their open-finding counts, the last activity and its outcome, the end reason, and the
 * transcript pointers. Nothing is taken from the item's body (R-BTN-33).
 */
export function resumeRecord(endReason: string, endedAt: number, activities: ResumeActivity[], transcripts: { repo: string; path: string; role: string }[]) {
  const detail = (a: ResumeActivity): Record<string, unknown> => {
    try {
      return a.detail_json ? JSON.parse(a.detail_json) : {};
    } catch {
      return {};
    }
  };
  const branches = new Set<string>();
  const prs = new Set<string>();
  const rounds: { seq: number | null; findings: unknown; blocking: unknown; should_fix: unknown; nit: unknown; outcome: string | null }[] = [];
  for (const a of activities) {
    const d = detail(a);
    if (a.kind === 'push' && typeof d.branch === 'string') branches.add(d.branch);
    if (typeof d.pr === 'string') prs.add(d.pr);
    if (a.kind === 'review-round') {
      rounds.push({ seq: a.seq, findings: d.findings ?? null, blocking: d.blocking ?? null, should_fix: d.should_fix ?? null, nit: d.nit ?? null, outcome: a.outcome });
    }
  }
  const last = [...activities].sort((x, y) => x.started_at - y.started_at).at(-1) ?? null;
  return {
    end_reason: endReason,
    ended_at: endedAt,
    branches: [...branches],
    prs: [...prs],
    review_rounds: rounds,
    last_activity: last ? { kind: last.kind, label: last.label, outcome: last.outcome, started_at: last.started_at, ended_at: last.ended_at } : null,
    transcripts,
  };
}
