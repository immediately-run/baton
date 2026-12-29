// Server-side liveness only: the sidecar's earlier, local fence is R-BTN-6's last_ok rule.
import type { Store } from './ports';

export type Lease = { last_seen_at: number; lease_timeout_ms: number };
type Runner = Lease & { reaped_at: number | null };
type ClaimRunner = Lease & { kind: string; api_lease_cap_at?: number | null };

export function leaseEndsAt(runner: Lease): number {
  return runner.last_seen_at + runner.lease_timeout_ms;
}

/** R-BTN-3/9: runner liveness, including the dashboard's runner roster and timeline.
 *  A revoked credential does not rewrite the runner's last-seen or reap time. */
export function isLive(runner: Runner, now: number): boolean {
  return runner.reaped_at == null && now < leaseEndsAt(runner);
}

/** R-BTN-19: the recorded lease when reaping an active claim, also shown on the dashboard's
 *  claim views. The active claim's runner row supplies the lease, not the roster's reap flag;
 *  imported claims have a separate reap_after, not a heartbeat lease (R-BTN-28). */
export function isClaimLeaseLive(runner: ClaimRunner, now: number): boolean {
  return runner.kind !== 'legacy' && now < claimLeaseEndsAt(runner);
}

/** R-BTN-19: recovery gives an active claim time to reconnect, not authority to fence. */
export function isClaimFenceLive(runner: Lease & { kind: string }, frozenHeartbeatDeadline: number | null, now: number): boolean {
  return runner.kind !== 'legacy' && now < (frozenHeartbeatDeadline ?? leaseEndsAt(runner));
}

export function claimLeaseEndsAt(claim: ClaimRunner): number {
  return claim.api_lease_cap_at ?? leaseEndsAt(claim);
}

// Keep the lease sum identical to the expression in the partial runners_live index (0061).
// Only fixed query aliases/placeholders go here; the clock value is always bound separately.
type Prefix = '' | 'w.';
const RUNNER_LEASE_END_SQL = 'w.last_seen_at + w.lease_timeout_ms';
const leaseEndSql = (prefix: Prefix) => prefix === 'w.' ? RUNNER_LEASE_END_SQL : 'last_seen_at + lease_timeout_ms';

export function liveRunnerSql(prefix: Prefix = '', now: '?' | ':now' = '?'): string {
  return `${prefix}reaped_at IS NULL AND ${leaseEndSql(prefix)} > ${now}`;
}

/** R-BTN-75/77: a live runner counted for the claim gates must be able to claim: no imported
 *  placeholders and no revoked keys (R-BTN-28/58). The caller joins credentials as c. */
export function claimFleetSql(now: '?' | ':now' = '?'): string {
  return `${liveRunnerSql('w.', now)} AND w.kind != 'legacy' AND c.revoked_at IS NULL`;
}

export type LiveClaimRunner = { id: number; fingerprint: string | null; lease_end: number };

export function liveClaimRunners(store: Store, now: number): LiveClaimRunner[] {
  return store.exec<LiveClaimRunner>(`
    SELECT w.id, CASE WHEN c.public_key IS NOT NULL THEN c.id END AS fingerprint,
      w.last_seen_at + w.lease_timeout_ms AS lease_end
    FROM runners w INDEXED BY runners_live JOIN credentials c ON c.id = w.credential_id
    WHERE ${claimFleetSql()} ORDER BY +w.id`, now).toArray();
}

/** R-BTN-22: stale skills apply only to live runners that can declare a course. */
export const liveDeclaringRunnerSql = `${liveRunnerSql('w.')} AND w.kind != 'legacy'`;

/** R-BTN-87: the existing capacity-envelope count is unreaped non-legacy rows, not a lease read. */
export const unreapedCapacityRunnerSql = `reaped_at IS NULL AND kind != 'legacy'`;

/** R-BTN-19: the alarm expires the heartbeat lease at equality, even if the runner has
 *  already been marked reaped. Callers handle the imported claim's timer separately. */
export const expiredLeaseSql = `${RUNNER_LEASE_END_SQL} <= ?`;

// An already-ended claim's fence does not get recovery grace.
export const CLAIM_FENCE_DEADLINE_SQL = `COALESCE(c.fence_deadline, c.api_lease_cap_at, ${RUNNER_LEASE_END_SQL})`;

export const LAPSED_FENCES_SQL = `SELECT c.id, c.ticket_id, c.runner_id, c.fence_deadline, (${expiredLeaseSql}) AS runner_expired
  FROM claims c JOIN runners w ON w.id = c.runner_id
  WHERE c.status = 'reaped' AND c.fence_pending = 1 AND ${CLAIM_FENCE_DEADLINE_SQL} <= ?`;

export const FENCE_DIAGNOSTICS_SQL = `SELECT c.id, c.ticket_id, c.runner_id, c.ended_at, w.hostname, w.session_name, w.last_seen_at,
    ROUND(w.lease_timeout_ms / 1000.0) AS lease_timeout_s, w.isolation, ${CLAIM_FENCE_DEADLINE_SQL} AS fence_deadline
  FROM claims c JOIN runners w ON w.id = c.runner_id WHERE c.status = 'reaped' AND c.fence_pending = 1
    AND (? IS NULL OR c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';') ORDER BY c.ended_at`;
