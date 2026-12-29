import { describe, expect, it } from 'vitest';
import { admitAttempt, ATTEMPT_HOST_FRESH_MS, recheckAttempt, type AttemptBudget, type AttemptHost } from '../../src/core/attemptAdmission';
import { attemptHostReport, attemptOverheadMs } from '../../src/defaults/attempt-budget';

const now = 1_800_000_000_000;
const budget: AttemptBudget = { profile: 'gate-1', turn_until: now + 5_000_000, claim_until: null, leg_until: null,
  overhead_ms: attemptOverheadMs({ setup: 20_000, ci: 40_000, handoff: 10_000, cleanup: 30_000 }) };
function host(env = {}, limits: Partial<AttemptHost> = {}): AttemptHost {
  const { payload } = attemptHostReport('docs', { profile: 'gate-1', observed_at: now, slots: 1,
    sandbox_until: now + 6_000_000, credential_until: now + 6_000_000 }, env);
  return { ...payload, runner_id: 1, received_at: now, ...limits };
}

describe('S-BTN-468 full attempt budget', () => {
  it.each(['turn', 'claim', 'leg', 'sandbox', 'credential'] as const)('reports %s as the limiting clock', (clock) => {
    const at = now + 1_899_999;
    const b = { ...budget, [`${clock}_until`]: at };
    expect(admitAttempt(now, b, [host({}, { [`${clock}_until`]: at })])).toMatchObject({
      notice: { reason: 'deadline', limit: { clock, at } },
    });
  });

  it('allows an exact fit with no leg limit but requires a finite turn', () => {
    const turn_until = now + 1_900_000;
    expect(admitAttempt(now, { ...budget, turn_until }, [host()]).fit).toEqual({
      runner_id: 1, limit: { clock: 'turn', at: turn_until }, required_ms: 1_900_000,
    });
    expect(admitAttempt(now, { ...budget, turn_until: Infinity }, [host()]).notice).toEqual({ reason: 'invalid-budget' });
  });

  it('uses the raised host gate bound and finds the only feasible eligible host', () => {
    const b = { ...budget, turn_until: now + 3_600_000 };
    const slow = host({ BATON_RUN_TESTS_TIMEOUT_S: '3600' });
    expect(admitAttempt(now, b, [slow]).notice?.reason).toBe('deadline');
    expect(admitAttempt(now, b, [slow, host({}, { runner_id: 2, slots: 0 }), host({}, { runner_id: 3 })]).fit?.runner_id).toBe(3);
  });

  it('withholds missing, stale, future and mismatched observations', () => {
    for (const hosts of [[], [host({}, { observed_at: now - ATTEMPT_HOST_FRESH_MS })],
      [host({}, { observed_at: now + 1 })], [host({}, { profile: 'another-config' })]]) {
      expect(admitAttempt(now, budget, hosts).notice?.reason).toBe('no-capacity');
    }
  });

  it('pins the earliest absolute deadline and requeue count through transfer and lease renewal', () => {
    const first = host({}, { sandbox_until: now + 2_000_000 });
    const accepted = admitAttempt(now, budget, [first]);
    const yielded = recheckAttempt(now, budget, undefined, now + 10_000, accepted.state);
    expect(yielded.action).toBe('yield');
    expect(recheckAttempt(now, budget, first, now + 20_000, yielded.state).action).toBe('stop');
    const successor = host({}, { runner_id: 2 });
    const moved = admitAttempt(now, budget, [successor], yielded.state);
    expect(moved.state).toMatchObject({ requeues: 1, runner_id: 2, bound: { clock: 'sandbox', at: now + 2_000_000 } });
    expect(moved.state.proof_epoch).toBeGreaterThan(accepted.state.proof_epoch);
    expect(recheckAttempt(now + 100_001, budget, successor, now + 3_000_000, moved.state))
      .toMatchObject({ action: 'yield', state: { requeues: 2, bound: moved.state.bound } });
  });
});
