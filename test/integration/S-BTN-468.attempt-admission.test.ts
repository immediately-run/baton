import { beforeEach, expect, it } from 'vitest';
import { admitAttempt, attemptClaimWindow, attemptHosts, ATTEMPT_REQUEUES, nextAttempt, recheckAttempt, type AttemptState } from '../../src/core/attemptAdmission';
import { attemptHostReport } from '../../src/defaults/attempt-budget';
import { advance, beat, claimItem, cutover, endClaim, Git, register, rows, setClock, withCore } from '../helpers';

const T0 = 1_800_000_000_000;
const profile = 'gate-1';
const report = (observed_at: number, override?: string, slots = 1) => attemptHostReport('docs', {
  observed_at, profile, slots, sandbox_until: T0 + 8_000_000, credential_until: T0 + 8_000_000,
}, { BATON_RUN_TESTS_TIMEOUT_S: override });
const budget = { profile, overhead_ms: 100_000, turn_until: T0 + 3_000_000, claim_until: null, leg_until: null };
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git().add('FIRST', { rank: 1 }).add('NEXT', { rank: 2 }).add('DRAFT');
  expect((await git.post()).status).toBe(200);
  await cutover();
});

it('skips an infeasible first writer, lets a draft and later writer claim, and announces changed inputs once', async () => {
  const a = await register('vm-a', { reports: [report(T0)] });
  const b = await register('vm-b', { reports: [report(T0, '3600')] });
  const select = (state?: AttemptState, onlyFirst = false) => withCore(({ store, now }) => store.transaction(() => {
    const hosts = attemptHosts(store, now(), 'docs', [a.id, b.id]);
    const first = { id: 'docs:FIRST', budget: { ...budget, turn_until: T0 + 1_000_000 }, hosts, state };
    return nextAttempt(now(), onlyFirst ? [first] : [first, { id: 'docs:NEXT', budget, hosts }]);
  }));
  const skip = await select(undefined, true);
  expect(skip.selected).toBeUndefined();
  expect(skip.updates).toMatchObject([{ id: 'docs:FIRST', notice: { reason: 'deadline', limit: { clock: 'turn', at: T0 + 1_000_000 } } }]);
  const state = skip.updates[0].state;
  expect(await rows('SELECT id FROM claims')).toEqual([]);
  expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:DRAFT' })).json.ticket_id).toBe('docs:DRAFT');
  await setClock(T0 + 1_000);
  expect((await beat('vm-a', 'wrong-secret', { reports: [report(T0 + 1_000, '4000')] })).status).not.toBe(200);
  expect((await beat('vm-a', a.secret, { reports: [report(T0 + 1_000)] })).status).toBe(200);
  const next = await select(state);
  expect(next.selected).toMatchObject({ id: 'docs:NEXT', runner_id: a.id });
  expect(next.updates.map((u) => u.id)).toEqual(['docs:NEXT']);
  expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:NEXT' })).json.ticket_id).toBe('docs:NEXT');
  expect(await rows('SELECT ticket_id FROM claims ORDER BY ticket_id')).toEqual([{ ticket_id: 'docs:DRAFT' }, { ticket_id: 'docs:NEXT' }]);
  expect((await beat('vm-a', a.secret, { reports: [report(T0 + 1_000, '2100')] })).status).toBe(200);
  const changed = await select(state, true);
  expect(changed.updates).toMatchObject([{ notice: { reason: 'deadline' } }]);
  expect((await select(changed.updates[0].state, true)).updates).toEqual([]);
});

it.each(['exhaustion', 'lease loss'] as const)('handles %s independently of attempts and the hard turn', async (mode) => {
  const w = await register('vm-a', { reports: [report(T0)] });
  const offer = (state?: AttemptState) => withCore(({ store, now }) => admitAttempt(now(), budget, attemptHosts(store, now(), 'docs', [w.id]), state));
  const check = (id: number, state: AttemptState) => withCore(({ store, now }) => store.transaction(() => {
    const window = attemptClaimWindow(store, id, w.id);
    return recheckAttempt(now(), { ...budget, claim_until: window?.claim_until ?? null, leg_until: window?.leg_until ?? null },
      attemptHosts(store, now(), 'docs', [w.id])[0], window?.fence_until ?? null, state);
  }));
  let state: AttemptState | undefined;
  for (let n = 0; n <= (mode === 'exhaustion' ? ATTEMPT_REQUEUES : 0); n++) {
    const admitted = await offer(state);
    expect(admitted.fit?.runner_id).toBe(w.id);
    const claim = await claimItem('vm-a', w.secret, { ticket_id: 'docs:FIRST' });
    expect(claim.status, JSON.stringify(claim.json)).toBe(200);
    const id = Number(claim.json.claim_id);
    expect((await advance('vm-a', w.secret, id, { leg: 'implement' })).status).toBe(200);
    const first = await check(id, admitted.state);
    expect(first.action).toBe('test');
    if (mode === 'lease loss') {
      // The renewable lease is shorter than even one gate, but is not a hard fit input.
      await setClock(T0 + 900_000);
      const fenced = await check(id, first.state);
      expect(fenced).toMatchObject({ action: 'stop', state: { stopped: 'fenced', requeues: 0, proof_epoch: first.state.proof_epoch + 1 } });
      expect(fenced.notice).toBeUndefined();
      return;
    }
    const malformed = { ...report(T0), payload: { version: 2 } };
    expect((await beat('vm-a', w.secret, { reports: [malformed] })).status).toBe(200);
    const lost = await check(id, first.state);
    expect(lost.state.proof_epoch).toBe(first.state.proof_epoch + 1);
    expect(lost.state.bound).toEqual(first.state.bound);
    if (n === ATTEMPT_REQUEUES) {
      expect(lost).toMatchObject({ action: 'stop', notice: { reason: 'requeues-exhausted' }, state: { stopped: 'exhausted', requeues: n } });
    } else {
      expect(lost).toMatchObject({ action: 'yield', state: { requeues: n + 1 } });
    }
    state = lost.state;
    expect((await endClaim('vm-a', w.secret, id, { end_reason: 'released:requested' })).status).toBe(200);
    expect(await rows('SELECT failed_attempt FROM claims WHERE id = ?', id)).toEqual([{ failed_attempt: 0 }]);
    expect((await beat('vm-a', w.secret, { reports: [report(T0)] })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
  }
  expect(await offer(state)).toEqual({ state });
});
