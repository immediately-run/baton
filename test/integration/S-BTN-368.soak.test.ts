import { beforeEach, expect, it } from 'vitest';
import { answerPlan } from '../../cli/baton.mjs';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { advance, claimItem, course, cutover, endClaim, Git, keyCall, placed, register, rows, setAdminKeys, setClock, tick } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-23T21:57:00Z');
const MIN = 60_000;
const endpoint = '/v1/repositories/docs/report/soak';
let owner: TestKey;
let git: Git;

beforeEach(async () => {
  await setClock(T0 - MIN);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  git = new Git();
  await setClock(T0);
  await cutover();
});

it('S-BTN-368 measures idle slot-minutes and refusal codes with one of 77 ready tickets claimable', async () => {
  git.add('T-1', { rank: 1 });
  for (let i = 2; i <= 77; i++) git.add(`T-${i}`, { rank: i, requires: ['real-iphone'] });
  expect((await git.post()).status).toBe(200);
  const runner = await register();
  await tick();
  await setClock(T0 + MIN);
  const from = new Date(T0).toISOString();
  const path = `${endpoint}?from=${from}&to=${new Date(T0 + MIN).toISOString()}`;
  const read = await keyCall(owner, path);
  expect(read).toMatchObject({ status: 200, json: { schema: 'baton.soak/v1', verdict: 'FAIL', failing: ['capacity'],
    total: { capacity: [{ runner_id: runner.id, idle_slot_minutes: 1, live_minutes: 1, slot_minutes: 1, idle_share: 1,
      refusals: { 'missing-capability': 76 } }] }, days: [{ date: '2026-11-23' }] } });
  expect((await keyCall(owner, path)).json).toEqual(read.json);
  expect((await keyCall(owner, `${path}&max-idle-share=100`)).json.verdict).toBe('PASS');
  expect((await keyCall(owner, `${path}&max-idle-share=101`)).json.code).toBe('invalid-params');
  expect((await keyCall(await makeKey('ssh-ed25519', 'stranger'), path)).status).toBe(401);
});

it('S-BTN-368 distinguishes an owner resolve, a course answer and an outside closure', async () => {
  git.registry = [course(3, 3, { course: { ...roadmapPr, legs: { ...roadmapPr.legs,
    decide: { kind: 'person', asks: 'owner', from: ['reviewed'], to: 'merged' },
  } } })];
  git.add('A', { question: { id: 'q-1', severity: 'high', options: [{ id: 'ship', reached: 'merged' }] } },
    placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['decide', 'ready']]));
  git.add('B', {}, placed('filed', [], [['implement', 'ready']], { decisions: [{ id: 'fix-it', asks: 'owner', options: [{ id: 'yes' }] }] }));
  expect((await git.post()).status).toBe(200);
  await setClock(T0 + MIN);
  expect((await keyCall(owner, '/v1/owner/docs/tickets/B/resolve', { decision: 'fix-it', answer: 'yes' })).status).toBe(200);
  const p = answerPlan('docs:A', 'ship');
  expect((await keyCall(owner, p.path, p.body)).status).toBe(200);
  git.close('B', 'done');
  expect((await git.post()).status).toBe(200);
  await setClock(T0 + 2 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?from=${new Date(T0).toISOString()}`);
  expect(json.total.interventions).toEqual([
    { ticket_id: 'docs:B', at: T0 + MIN, act: 'resolve', key: owner.fingerprint },
    { ticket_id: 'docs:B', at: T0 + MIN, act: 'closed-outside-course', key: null },
  ]);
  expect(json.total.course.deviations).toEqual([{ ticket_id: 'docs:B', at: T0 + MIN, code: 'closed-outside-course' }]);
});

it('S-BTN-368 keeps claim-time positions and exempts recorded advice overrides', async () => {
  git.add('A', { rank: 1 }).add('B', { rank: 2 }).add('C', { rank: 3, expedite: true })
    .add('D', { rank: 4, expedite: true }).add('E', { rank: 5, expedite: true });
  expect((await git.post()).status).toBe(200);
  const runners = await Promise.all([register('vm-a'), register('vm-b'), register('mac'), register('test')]);
  const creds = ['vm-a', 'vm-b', 'mac', 'test'] as const;
  for (const [i, ticket] of ['C', 'D', 'E', 'B'].entries()) {
    expect((await claimItem(creds[i], runners[i].secret, { ticket_id: `docs:${ticket}` })).status).toBe(200);
  }
  await setClock(T0 + MIN);
  const { json } = await keyCall(owner, `${endpoint}?from=${new Date(T0).toISOString()}`);
  expect(json.total.order).toMatchObject({ inversions: 1, unmeasured: 0, claims: [
    { ticket_id: 'docs:C', position: 1, skipped: [], inversion: false },
    { ticket_id: 'docs:D', position: 1, skipped: [], inversion: false },
    { ticket_id: 'docs:E', position: 3, skipped: ['docs:A', 'docs:B'], overridden: true, inversion: false },
    { ticket_id: 'docs:B', position: 2, skipped: ['docs:A'], overridden: false, inversion: true },
  ] });
});

it('S-BTN-368 reports repeated ends without a changed head and stale tickets, except prerequisites', async () => {
  git.add('A').add('B', { blocked_by: ['A'] });
  expect((await git.post()).status).toBe(200);
  const w = await register();
  for (let i = 0; i < 2; i++) {
    await setClock(T0 + i * MIN);
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    expect((await advance('vm-a', w.secret, c.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
  }
  await setClock(T0 + 2 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?from=${new Date(T0).toISOString()}&max-stale-hours=0`);
  expect(json.total.course.deviations).toContainEqual({ ticket_id: 'docs:A', at: T0 + MIN, leg: 'implement', code: 'loop' });
  expect(json.total.course.stale).toMatchObject([{ ticket_id: 'docs:A', code: 'stale' }]);
  expect(await rows('SELECT 1 FROM ticket_blocks WHERE ticket_id = ? AND kind = ?', 'docs:B', 'ticket')).toHaveLength(1);
});
