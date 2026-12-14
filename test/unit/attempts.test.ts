// R3-1217 — attempts, retries and holds (BATON_SPEC §6.10 R-BTN-23, §7.4, §8): G-BTN-31 — only
// the listed ends count as failed attempts; backoff is 1 h then 4 h; the third failed attempt,
// or a non-retryable class, holds the item. The policy is pure (src/core/attempts.ts) and is tested
// both alone and through the server.
import { describe, it, expect, inject, beforeEach } from 'vitest';
import { afterFailure, countsAsFailed, nonRetryableClass, resumeRecord } from '../../src/core/attempts';
import {
  beat, claimItem, claimRow, cutover, endClaim, ORIGIN, ownerCall, payload, register, rows, setClock, syncCall, tick, runnerCall,
  refresh,
} from '../helpers';

import { backoffMs } from '../../src/core/backoff';
import { NOTICE_BACKOFF } from '../../src/core/notices';

it('S-BTN-5 gives ticket and notice retries the same wait for the same triple, step and jitter sample', () => {
  const policy = { backoff: NOTICE_BACKOFF, max_failed: 10 };
  for (const sample of [0, 0.5, 1]) {
    for (const step of [1, 2, 3, 4, 5]) {
      expect(afterFailure(step, policy, sample)).toEqual({ retryAfterMs: backoffMs(NOTICE_BACKOFF, step, sample) });
    }
  }
  expect([1, 2, 3, 4, 5].map((step) => backoffMs(NOTICE_BACKOFF, step, 0.5))).toEqual([60_000, 300_000, 1_500_000, H, H]);
});

const board = inject('board');
const T0 = Date.parse('2026-10-13T12:00:00Z');
const H = 3_600_000;
const owner = (path: string, body: unknown) =>
  ownerCall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });
const override = async (item: string) => (await rows<{ hold: number; hold_reason: string | null; retry_after: number | null }>(
  'SELECT hold, hold_reason, retry_after FROM ticket_overrides WHERE ticket_id = ?', item))[0] ?? null;
const failed = async (item: string) => (await rows<{ n: number }>('SELECT count(*) AS n FROM claims WHERE ticket_id = ? AND failed_attempt = 1', item))[0].n;

describe('the policy, pure', () => {
  it('counts only a reap for silence, cannot-finish, and lease-lost once per runner', () => {
    for (const r of ['reaped:silent', 'released:cannot-finish:transient', 'released:cannot-finish:capability', 'released:cannot-finish:spec', 'released:lease-lost']) {
      expect([r, countsAsFailed(r)]).toEqual([r, true]);
    }
    expect(countsAsFailed('released:lease-lost', true)).toBe(false);
    for (const r of ['reaped:owner', 'reaped:release-unacknowledged', 'reaped:legacy', 'released:stale-board', 'released:requested',
      'released:owner-cancel', 'released:provider-suspended', 'released:provider-exhausted', 'released:course-changed', 'done', 'suspended:pr-open']) {
      expect([r, countsAsFailed(r)]).toEqual([r, false]);
    }
  });

  it('backs off 1 h then 4 h, and holds at the third; capability and spec are non-retryable', () => {
    expect([afterFailure(0), afterFailure(1), afterFailure(2), afterFailure(3), afterFailure(4)]).toEqual([
      null, { retryAfterMs: H }, { retryAfterMs: 4 * H }, { hold: 'attempts-exhausted' }, { hold: 'attempts-exhausted' }]);
    expect([nonRetryableClass('released:cannot-finish:capability'), nonRetryableClass('released:cannot-finish:spec'), nonRetryableClass('released:cannot-finish:transient')])
      .toEqual(['capability', 'spec', null]);
  });

  it('an owner’s policy: its backoffs in turn, the last repeating, held at its max_failed (R-BTN-23)', () => {
    const policy = { backoff: { first_s: 600, factor: 12, cap_s: 7200 }, max_failed: 4 };
    expect([0, 1, 2, 3, 4].map((n) => afterFailure(n, policy))).toEqual([
      null, { retryAfterMs: 10 * 60_000 }, { retryAfterMs: 2 * H }, { retryAfterMs: 2 * H }, { hold: 'attempts-exhausted' }]);
    expect(afterFailure(1, { backoff: { first_s: 3600, factor: 1, cap_s: 3600 }, max_failed: 1 })).toEqual({ hold: 'attempts-exhausted' });
  });

  it('a resume record takes branches, PRs, rounds and the last activity from activities only', () => {
    const r = resumeRecord('released:cannot-finish:transient', 5, [
      { kind: 'push', seq: null, label: null, started_at: 1, ended_at: 2, outcome: 'succeeded', detail_json: JSON.stringify({ branch: 'claude/r3-1-x', sha: 'abc' }) },
      { kind: 'open-pr', seq: null, label: null, started_at: 2, ended_at: 3, outcome: 'succeeded', detail_json: JSON.stringify({ pr: 'https://github.com/immediately-run/baton/pull/9' }) },
      { kind: 'review-round', seq: 2, label: null, started_at: 3, ended_at: 4, outcome: 'failed', detail_json: JSON.stringify({ findings: 4, blocking: 1 }) },
      { kind: 'ci-wait', seq: null, label: 'verify', started_at: 4, ended_at: 5, outcome: 'abandoned', detail_json: 'not json' },
    ], [{ repo: 'immediately-run/claude-sessions', path: 'a.jsonl', role: 'session' }]);
    expect(r).toEqual({
      end_reason: 'released:cannot-finish:transient', ended_at: 5,
      branches: ['claude/r3-1-x'], prs: ['https://github.com/immediately-run/baton/pull/9'],
      review_rounds: [{ seq: 2, findings: 4, blocking: 1, should_fix: null, nit: null, outcome: 'failed' }],
      last_activity: { kind: 'ci-wait', label: 'verify', outcome: 'abandoned', started_at: 4, ended_at: 5 },
      transcripts: [{ repo: 'immediately-run/claude-sessions', path: 'a.jsonl', role: 'session' }],
    });
  });
});

describe('G-BTN-31 through the server', () => {
  beforeEach(async () => {
    await setClock(T0);
    await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
    await cutover();
  });

  it('an owner force-reap, an unacknowledged-release reap and a provider-suspended release do not count', async () => {
    const a = await register('vm-a', { lease_timeout_s: 43_200 });
    const one = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    await owner(`/v1/ui/claims/${one.json.claim_id}/reap`, { confirm: true });
    await beat('vm-a', a.secret, { lease_timeout_s: 43_200, fenced: { claim_id: one.json.claim_id, terminated: true } });
    await refresh(); // §6.7: claimable again only after a reading since the end
    const two = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    await owner('/v1/ui/messages', { to_runner_id: a.id, kind: 'release', confirm: true, payload: { ticket_id: 'docs:R3-9001', reason: 'requested' } });
    await beat('vm-a', a.secret, { lease_timeout_s: 43_200 });
    await setClock(T0 + 2 * H - 1);
    await tick();
    expect((await claimRow(two.json.claim_id)).status).toBe('active');
    await setClock(T0 + 2 * H);
    await tick();
    expect((await claimRow(two.json.claim_id)).end_reason).toBe('reaped:release-unacknowledged');
    await beat('vm-a', a.secret, { lease_timeout_s: 43_200, fenced: { claim_id: two.json.claim_id, terminated: true } });
    await refresh();
    const three = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    await endClaim('vm-a', a.secret, three.json.claim_id, { end_reason: 'released:provider-suspended' });
    expect(await failed('docs:R3-9001')).toBe(0);
    expect(await override('docs:R3-9001')).toBeNull();
    // Each such end still writes the resume record.
    expect(await rows(`SELECT count(*) AS n FROM claims WHERE resume_json IS NOT NULL`)).toEqual([{ n: 3 }]);
  });

  it('lease-lost counts once per runner; a second runner’s counts', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    let t = T0;
    const loseLease = async (cred: 'vm-a' | 'vm-b', secret: string) => {
      t += 5 * H; // past any backoff
      await setClock(t);
      await beat(cred, secret);
      await refresh();
      const c = await claimItem(cred, secret, { ticket_id: 'docs:R3-9001' });
      expect(c.status).toBe(200);
      await endClaim(cred, secret, c.json.claim_id, { end_reason: 'released:lease-lost' });
    };
    await loseLease('vm-a', a.secret);
    await loseLease('vm-a', a.secret);
    expect(await failed('docs:R3-9001')).toBe(1);
    await loseLease('vm-b', b.secret);
    expect(await failed('docs:R3-9001')).toBe(2);
  });

  it('backoff is 1 h after the first failure and 4 h after the second; the third holds attempts-exhausted', async () => {
    const a = await register('vm-a');
    const fail = async () => {
      await refresh();
      const c = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
      expect(c.status).toBe(200);
      await endClaim('vm-a', a.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
      return c.json.claim_id as number;
    };
    const first = await fail();
    const firstDue = (await override('docs:R3-9001'))!.retry_after!;
    expect(firstDue - T0).toBeGreaterThanOrEqual(0.9 * H);
    expect(firstDue - T0).toBeLessThanOrEqual(1.1 * H);
    await setClock(firstDue - 1);
    await beat('vm-a', a.secret);
    expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' })).json).toMatchObject({ code: 'backing-off', rule: 10 });
    await setClock(firstDue);
    await beat('vm-a', a.secret);
    const second = await fail();
    const secondDue = (await override('docs:R3-9001'))!.retry_after!;
    expect(secondDue - firstDue).toBeGreaterThanOrEqual(3.6 * H);
    expect(secondDue - firstDue).toBeLessThanOrEqual(4.4 * H);
    await setClock(secondDue);
    await beat('vm-a', a.secret);
    const third = await fail();
    expect(await override('docs:R3-9001')).toMatchObject({ hold: 1, hold_reason: 'attempts-exhausted' });
    expect(await rows(`SELECT kind, json_extract(detail_json, '$.attempts') AS attempts FROM events WHERE kind IN ('attempts-exhausted', 'held') ORDER BY seq`)).toEqual([
      { kind: 'attempts-exhausted', attempts: JSON.stringify([first, second, third]) }, { kind: 'held', attempts: JSON.stringify([first, second, third]) }]);
    expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' })).json).toMatchObject({ code: 'not-eligible', rule: 3 });
  });

  it('awaiting-review-capacity is retired (§6.5): a review with no capacity is not ready, so no release names it', async () => {
    const a = await register('vm-a');
    const c = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9002' });
    const res = await endClaim('vm-a', a.secret, c.json.claim_id, { end_reason: 'released:awaiting-review-capacity' });
    expect([res.status, res.json.code]).toEqual([400, 'invalid-params']);
    expect((await claimRow(c.json.claim_id)).status).toBe('active');
  });

  it('manually lifting a hold before its automatic retry resets the count and clears the backoff', async () => {
    const a = await register('vm-a');
    for (let i = 0; i < 3; i++) {
      await setClock(T0 + i * 5 * H);
      await beat('vm-a', a.secret);
      await refresh();
      const c = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
      await endClaim('vm-a', a.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
    }
    expect((await override('docs:R3-9001'))!.hold).toBe(1);
    // It stays held before the 24-hour delay.
    await setClock(T0 + 33 * H);
    await tick();
    await beat('vm-a', a.secret);
    expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' })).json.rule).toBe(3);
    expect((await owner('/v1/ui/overrides/docs:R3-9001', { hold: false })).status).toBe(200);
    expect(await override('docs:R3-9001')).toEqual({ hold: 0, hold_reason: null, retry_after: null });
    await refresh();
    const c = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    expect(c.status).toBe(200);
    // One more failure after the lift is the first again: 1 h, not a hold.
    await endClaim('vm-a', a.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
    expect(await override('docs:R3-9001')).toMatchObject({ hold: 0 });
    const due = (await override('docs:R3-9001'))!.retry_after!;
    expect(due - (T0 + 33 * H)).toBeGreaterThanOrEqual(0.9 * H);
    expect(due - (T0 + 33 * H)).toBeLessThanOrEqual(1.1 * H);
  });

  it('the owner can hold and expedite through overrides; each change is an override event', async () => {
    expect((await owner('/v1/ui/overrides/docs:R3-9002', { expedite: true })).status).toBe(200);
    expect((await owner('/v1/ui/overrides/docs:R3-9002', { hold: true })).status).toBe(200);
    expect((await owner('/v1/ui/overrides/docs:R3-9002', { hold: 'yes' })).status).toBe(400);
    expect(await rows(`SELECT kind FROM events WHERE ticket_id = 'docs:R3-9002' AND kind NOT IN ('blocked', 'unblocked') ORDER BY seq`)).toEqual([{ kind: 'override' }, { kind: 'override' }, { kind: 'held' }]);
    expect(await rows(`SELECT expedite, hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:R3-9002'`)).toEqual([{ expedite: 1, hold: 1, hold_reason: 'owner' }]);
    const { secret } = await register('vm-a');
    expect((await runnerCall('/v1/runner/next', { secret })).status).toBe(200);
  });

  it('no override grants runs: the answer carries the grant (B-110 round 1, finding 6)', async () => {
    // The owner, 2026-11-03, "The answer carries the grant": a run beyond a leg's max_runs is
    // granted only by the owner's authenticated answer to a posted decision (S-BTN-47), never by
    // a separate override, so the override route takes no `runs`.
    expect((await owner('/v1/ui/overrides/docs:R3-9002', { runs: { leg: 'review', add: 1 } })).status).toBe(400);
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:R3-9002'`)).toEqual([]);
  });
});
