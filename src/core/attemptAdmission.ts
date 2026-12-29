// R-BTN-378, R-BTN-379, S-BTN-468. The reservation transaction owns this state;
// neither a report nor a fit grants a turn.
import { ATTEMPT_HOST_REPORT, type AttemptHostReport } from '../shared/attemptBudget';
import type { Store } from './ports';
import { CLAIM_FENCE_DEADLINE_SQL, claimFleetSql } from './runnerLiveness';
import { attemptHostPayload } from './validate';

export const ATTEMPT_HOST_FRESH_MS = 120_000;
export const ATTEMPT_REQUEUES = 2;

export interface AttemptBudget {
  profile: string;
  overhead_ms: number;
  turn_until: number;
  claim_until: number | null;
  leg_until: number | null;
}

export type AttemptHost = AttemptHostReport & { runner_id: number; received_at: number };
type Deadline = { clock: 'turn' | 'claim' | 'leg' | 'sandbox' | 'credential'; at: number };
type Failure = { reason: 'invalid-budget' | 'no-capacity' | 'deadline'; limit?: Deadline };
type Fit = { runner_id: number; limit: Deadline; required_ms: number };
type Notice = Failure | { reason: 'requeues-exhausted'; failure: Failure };
export type AttemptState = {
  requeues: number;
  proof_epoch: number;
  bound?: Deadline;
  runner_id?: number;
  skipped?: { inputs: string; failure: Failure };
  stopped?: 'fenced' | 'exhausted';
};

/** Use only runner ids that already passed this request's eligibility gates, in the same transaction. */
export function attemptHosts(store: Store, now: number, repository: string, eligible: readonly number[]): AttemptHost[] {
  if (!eligible.length) return [];
  return store.exec<{ runner_id: number; received_at: number; payload: string }>(`
    SELECT r.runner_id, r.received_at, r.payload FROM runner_reports r
    JOIN runners w ON w.id = r.runner_id JOIN credentials c ON c.id = w.credential_id
    WHERE r.repository_id = ? AND r.claim_id = 0 AND r.key = ? AND r.received_at > ?
      AND r.runner_id IN (SELECT value FROM json_each(?)) AND ${claimFleetSql()}
    ORDER BY r.runner_id`, repository, ATTEMPT_HOST_REPORT, now - ATTEMPT_HOST_FRESH_MS, JSON.stringify(eligible), now)
    .toArray().flatMap(({ runner_id, received_at, payload }) => {
      const observation = attemptHostPayload(JSON.parse(payload));
      return observation ? [{ ...observation, runner_id, received_at }] : [];
    });
}

/** Use in the current holder's transaction after normal claim/advance authorization. */
export function attemptClaimWindow(store: Store, claimId: number, runnerId: number) {
  return store.exec<{ fence_until: number; claim_until: number | null; leg_until: number | null }>(`
    SELECT ${CLAIM_FENCE_DEADLINE_SQL} AS fence_until, c.api_lease_cap_at AS claim_until, c.deadline_at AS leg_until
    FROM claims c JOIN runners w ON w.id = c.runner_id
    WHERE c.id = ? AND w.id = ? AND c.status = 'active' AND w.kind != 'legacy'`, claimId, runnerId).toArray()[0];
}

const earliest = (a: Deadline, b: Deadline) => b.at < a.at ? b : a;
const millis = (n: number) => Number.isSafeInteger(n) && n >= 0;

function requestLimit(b: AttemptBudget, pinned?: Deadline): Deadline | undefined {
  if (!millis(b.turn_until) || !millis(b.overhead_ms) || (b.claim_until !== null && !millis(b.claim_until))
    || (b.leg_until !== null && !millis(b.leg_until))) return;
  let limit: Deadline = { clock: 'turn', at: b.turn_until };
  if (b.claim_until !== null) limit = earliest(limit, { clock: 'claim', at: b.claim_until });
  if (b.leg_until !== null) limit = earliest(limit, { clock: 'leg', at: b.leg_until });
  return pinned ? earliest(pinned, limit) : limit;
}

function freshHosts(now: number, profile: string, hosts: readonly AttemptHost[]) {
  return hosts.filter((h) => h.profile === profile && h.observed_at <= h.received_at && h.received_at <= now
    && now - h.observed_at < ATTEMPT_HOST_FRESH_MS).sort((a, b) => a.runner_id - b.runner_id);
}

function evaluate(now: number, budget: AttemptBudget, hosts: readonly AttemptHost[], pinned?: Deadline): Fit | Failure {
  const request = requestLimit(budget, pinned);
  if (!request) return { reason: 'invalid-budget' };
  let best: Fit | undefined;
  for (const host of hosts) {
    if (host.slots === 0) continue;
    const limit = earliest(earliest(request, { clock: 'sandbox', at: host.sandbox_until }),
      { clock: 'credential', at: host.credential_until });
    const required_ms = budget.overhead_ms + host.work_ms;
    if (!Number.isSafeInteger(required_ms)) continue;
    const fit = { runner_id: host.runner_id, limit, required_ms };
    if (required_ms <= limit.at - now) return fit;
    // Show the limiting clock of the closest host, not of an arbitrary first host.
    if (!best || limit.at - required_ms > best.limit.at - best.required_ms) best = fit;
  }
  return best ? { reason: 'deadline', limit: best.limit } : { reason: 'no-capacity', limit: request };
}

export function admitAttempt(now: number, budget: AttemptBudget, hosts: readonly AttemptHost[],
  state: AttemptState = { requeues: 0, proof_epoch: 0 }): { state: AttemptState; fit?: Fit; notice?: Notice } {
  if (state.stopped) return { state };
  const fresh = freshHosts(now, budget.profile, hosts);
  // An unchanged reading refreshed in a heartbeat is not a change of capacity.
  const inputs = JSON.stringify([!!requestLimit(budget), budget.profile, budget.overhead_ms, budget.turn_until, budget.claim_until, budget.leg_until,
    fresh.map((h) => [h.runner_id, h.slots, h.work_ms, h.sandbox_until, h.credential_until])]);
  if (state.skipped?.inputs === inputs) return { state };
  const result = evaluate(now, budget, fresh, state.bound);
  if ('runner_id' in result) return { fit: result, state: { ...state, bound: result.limit, runner_id: result.runner_id,
    proof_epoch: state.proof_epoch + 1, skipped: undefined } };
  return { notice: result, state: { ...state, skipped: { inputs, failure: result } } };
}

/** Scan in queue order without treating infeasible requests as demand. The caller must commit
 * the state updates and any reservation together, after checking the returned host can claim. */
export function nextAttempt(now: number, queued: Iterable<{ id: string; budget: AttemptBudget; hosts: readonly AttemptHost[]; state?: AttemptState }>) {
  const updates: { id: string; state: AttemptState; notice?: Notice }[] = [];
  for (const { id, budget, hosts, state } of queued) {
    const result = admitAttempt(now, budget, hosts, state);
    if (result.state !== state) updates.push({ id, state: result.state, notice: result.notice });
    if (result.fit) return { updates, selected: { id, ...result.fit } };
  }
  return { updates };
}

/** Call for the current holder immediately before each test, using the authoritative fence
 * deadline (not reap grace). Zero free slots is irrelevant to a holder already using its slot. */
export function recheckAttempt(now: number, budget: AttemptBudget, host: AttemptHost | undefined,
  fenceUntil: number | null, state: AttemptState): { state: AttemptState; action: 'test' | 'yield' | 'stop'; notice?: Notice } {
  if (state.stopped || state.skipped || !state.bound || state.runner_id === undefined) return { state, action: 'stop' };
  const next = { ...state, proof_epoch: state.proof_epoch + 1 };
  if (fenceUntil === null || !millis(fenceUntil) || now >= fenceUntil) {
    return { state: { ...next, stopped: 'fenced' }, action: 'stop' };
  }
  const fresh = host?.runner_id === state.runner_id ? freshHosts(now, budget.profile, [{ ...host, slots: 1 }]) : [];
  const result = evaluate(now, budget, fresh, state.bound);
  if ('runner_id' in result) return { state: { ...next, bound: result.limit }, action: 'test' };
  if (result.limit) next.bound = result.limit;
  if (state.requeues >= ATTEMPT_REQUEUES) {
    return { state: { ...next, stopped: 'exhausted' }, action: 'stop', notice: { reason: 'requeues-exhausted', failure: result } };
  }
  // No test started. Keep the original clock and counter when putting the request back.
  return { state: { ...next, runner_id: undefined, requeues: state.requeues + 1 }, action: 'yield' };
}
