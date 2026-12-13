import { beforeEach, expect, it } from 'vitest';
import { answerPlan } from '../../cli/baton.mjs';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { advance, armedAt, claimItem, course, cutover, endClaim, Git, keyCall, placed, recommended, register, rows, setAdminKeys, setClock, setHumanKeys, syncToken, tick, withCore } from '../helpers';
import { claimAndStart, grantedRunner } from '../lib/runnerFleet';
import { makeKey, sshsig, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-23T21:57:00Z');
const MIN = 60_000;
const DAY = 1440 * MIN;
const endpoint = '/v1/repositories/docs/report/soak';
const window = (from: number, to: number) => `from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`;
let admin: TestKey;
let owner: TestKey;
let git: Git;

beforeEach(async () => {
  await setClock(T0 - MIN);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  git = new Git();
  await setClock(T0);
  await cutover();
});

async function ops() {
  const key = await makeKey('ssh-ed25519', 'ops-owner');
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [key.publicKey] })).status).toBe(200);
  await cutover(1, 'ops');
  return key;
}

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
  expect((await git.postWithHistory(['A'])).status).toBe(200);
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

it('S-BTN-368 fails sparse capacity coverage even with samples on every day', async () => {
  const start = Math.ceil(T0 / DAY) * DAY;
  const sample = (at: number) => withCore((core) => core.store.transaction(() => core.soak.record(at, MIN, [
    { repository: 'docs', runner_id: 1, key: null, until: at + MIN, slots: 1, idle_slots: 0, refusals: {} },
  ])));
  for (let i = 0; i < 3; i++) {
    await setClock(start + i * DAY);
    await sample(start + i * DAY);
  }
  await setClock(start + 3 * DAY);
  const { json } = await keyCall(owner, `${endpoint}?${window(start, start + 3 * DAY)}`);
  expect(json.verdict).toBe('FAIL');
  expect(json.failing).toContain('capacity-coverage');
  expect(json.days.map((d: { capacity: unknown[] }) => d.capacity)).toMatchObject(Array.from({ length: 3 }, () => [{ live_minutes: 1, unknown_minutes: 1439 }]));
  expect(json.total.capacity).toMatchObject([{ live_minutes: 3, unknown_minutes: 4317, idle_share: 0 }]);
});

it('S-BTN-368 tolerates small alarm jitter without double-counting overlapping samples', async () => {
  await register();
  for (const offset of [0, MIN + 2000, 2 * MIN + 4000]) {
    await setClock(T0 + offset);
    await tick();
  }
  await setClock(T0 + 3 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?${window(T0, T0 + 3 * MIN)}`);
  expect(json.total.capacity).toMatchObject([{ live_minutes: 3, unknown_minutes: 0 }]);
  expect(json.verdict).toBe('PASS');
});

it.each([5_000, MIN / 2])('S-BTN-368 keeps the sample deadline across an alarm after %i ms and tolerates late delivery', async (offset) => {
  // Keep workerd's actual scheduler from firing the test's alarms in the background.
  const start = Math.ceil(Date.now() / 1000) * 1000 + 10 * MIN;
  await setClock(start);
  await register();
  await tick();
  await withCore((core) => core.armBy(start + offset));
  const early = await armedAt();
  expect(early).toBe(start + offset);
  await setClock(early!);
  await tick();
  const next = await armedAt();
  expect(next).toBe(start + MIN);
  await setClock(next! + 1_000);
  await tick();
  await setClock(start + 2 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?${window(start, start + 2 * MIN)}`);
  expect(json.total.capacity).toMatchObject([{ live_minutes: 2, unknown_minutes: 0 }]);
  expect(json.verdict).toBe('PASS');
});

it('S-BTN-368 counts floor edits, resyncs, and only key revocations that affect this repository', async () => {
  const opsOwner = await ops();
  const both = await grantedRunner('both', 'both-host', [{ repository: 'docs', owner }, { repository: 'ops', owner: opsOwner }]);
  const other = await grantedRunner('other', 'other-host', [{ repository: 'ops', owner: opsOwner }],
    { courses: [{ repository: 'ops', course: 'roadmap-pr', version: 3 }] });
  await setHumanKeys(owner);
  const human = await makeKey('ssh-ed25519', 'floor-approver');
  const signature = await sshsig(owner, new TextEncoder().encode(human.publicKey.trim()), 'baton-human-keys@1');
  expect((await keyCall(owner, '/v1/human-keys', { public_key: human.publicKey, signature: btoa(String.fromCharCode(...signature)) })).status).toBe(200);
  expect((await keyCall(owner, '/v1/owner/docs/owners', { public_key: human.publicKey })).status).toBe(200);
  expect((await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1, preset: 'protected' }, 'PUT')).status).toBe(200);
  await setClock(T0 + MIN);
  const floors = '/v1/owner/docs/policy/floors';
  expect((await keyCall(human, floors, { name: 'guard', guarantees: ['independent-review'] })).status).toBe(200);
  expect((await keyCall(human, floors, { name: 'guard', remove: true, confirm: true })).status).toBe(200);
  expect((await keyCall(opsOwner, '/v1/owner/ops/resync', { repository: 'ops' })).status).toBe(200);
  for (const w of [both, other]) {
    expect((await keyCall(admin, `/v1/admin/keys/${encodeURIComponent(w.key.fingerprint)}/revoke`, { confirm: true })).status).toBe(200);
  }
  await setClock(T0 + 2 * MIN);
  const read = async (key: TestKey, repo: string) => (await keyCall(key, `/v1/repositories/${repo}/report/soak?${window(T0 + MIN, T0 + 2 * MIN)}`)).json.total.interventions;
  const act = (name: string, key: TestKey) => ({ act: name, at: T0 + MIN, key: key.fingerprint, ticket_id: null });
  expect(await read(owner, 'docs')).toEqual([act('floor-added', human), act('floor-removed', human), act('key-revoked', admin)]);
  expect(await read(opsOwner, 'ops')).toEqual([act('resync', opsOwner), act('key-revoked', admin), act('key-revoked', admin)]);
});

it('S-BTN-368 counts explicit held-post acceptance only in its repository, not alarm acceptance', async () => {
  const opsOwner = await ops();
  const token = await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main' });
  const opsGit = new Git(token);
  for (const board of [git, opsGit]) expect((await board.add('A').post()).status).toBe(200);
  await setClock(T0 + MIN);
  for (const board of [git, opsGit]) expect(await board.post({ force: true })).toMatchObject({ status: 409, code: 'snapshot-rejected' });
  const held = await rows<{ sha: string }>('SELECT sha FROM held_snapshots WHERE repository_id = ?', 'docs');
  expect((await keyCall(admin, '/v1/admin/board/accept', { repository: 'docs', sha: held[0].sha })).status).toBe(200);
  await setClock(T0 + MIN + DAY);
  await tick();
  expect(await rows(`SELECT actor, repository_id FROM events WHERE kind = 'snapshot-accepted' ORDER BY seq`)).toEqual([
    { actor: 'sync', repository_id: 'docs' },
    { actor: 'sync', repository_id: 'ops' },
    { actor: `owner:${admin.fingerprint}`, repository_id: 'docs' },
    { actor: 'alarm', repository_id: 'ops' },
  ]);
  await setClock(T0 + 2 * MIN + DAY);
  const query = window(T0, T0 + 2 * MIN + DAY);
  expect((await keyCall(owner, `${endpoint}?${query}`)).json.total.interventions).toEqual([
    { ticket_id: null, at: T0 + MIN, act: 'snapshot-accepted', key: admin.fingerprint },
  ]);
  expect((await keyCall(opsOwner, `/v1/repositories/ops/report/soak?${query}`)).json.total.interventions).toEqual([]);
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

it('S-BTN-368 takes the merged default order without disclosing another repository’s skipped ticket', async () => {
  const opsOwner = await ops();
  const token = await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main' });
  expect((await new Git(token).add('O-1', { expedite: true }).post()).status).toBe(200);
  expect((await git.add('A').post()).status).toBe(200);
  const w = await grantedRunner('merged', 'merged-host', [{ repository: 'docs', owner }, { repository: 'ops', owner: opsOwner }],
    { courses: ['docs', 'ops'].map((repository) => ({ repository, course: 'roadmap-pr', version: 3 })) });
  expect(await recommended(w.id)).toEqual(['ops:O-1', 'docs:A']);
  await claimAndStart(w, 'docs:A', 'implement');
  await setClock(T0 + MIN);
  const { json } = await keyCall(owner, `${endpoint}?${window(T0, T0 + MIN)}`);
  expect(json.total.order).toMatchObject({ inversions: 1, unmeasured: 0, claims: [
    { ticket_id: 'docs:A', position: 2, skipped: [], skipped_outside: 1, overridden: false, inversion: true },
  ] });
  expect(JSON.stringify(json)).not.toContain('ops:O-1');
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
  await tick();
  await setClock(T0 + 3 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?from=${new Date(T0).toISOString()}&max-stale-s=0`);
  expect(json.total.course.deviations).toContainEqual({ ticket_id: 'docs:A', at: T0 + MIN, leg: 'implement', code: 'loop' });
  expect(json.total.course.stale).toMatchObject([{ ticket_id: 'docs:A', code: 'stale' }]);
  expect(await rows('SELECT 1 FROM ticket_blocks WHERE ticket_id = ? AND kind = ?', 'docs:B', 'ticket')).toHaveLength(1);
});

it('S-BTN-368 detects two same-head completions without end pointers', async () => {
  const path: [string, string][] = [['implement', 'pr-open']];
  git.add('A', {}, placed('pr-open', path, [['review', 'ready']]));
  expect((await git.postWithHistory(['A'])).status).toBe(200);
  const w = await register();
  for (const [i, leg] of ['review', 'fix', 'review'].entries()) {
    await setClock(T0 + i * MIN);
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect((await advance('vm-a', w.secret, c.json.claim_id, { leg })).status).toBe(200);
    const reached = leg === 'review' ? 'reviewed' : 'fixed';
    const next = leg === 'review' ? 'fix' : 'review';
    const end = await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: `suspended:${reached}`, reached, next });
    expect(end.status, JSON.stringify(end.json)).toBe(200);
    path.push([leg, reached]);
    git.place('A', placed(reached, path, [[next, 'ready']]));
    expect((await git.refresh()).status).toBe(200);
  }
  expect(await rows('SELECT ended_at_sha FROM claims WHERE ticket_id = ? ORDER BY id', 'docs:A')).toEqual(Array.from({ length: 3 }, () => ({ ended_at_sha: '' })));
  await setClock(T0 + 3 * MIN);
  const { json } = await keyCall(owner, `${endpoint}?${window(T0, T0 + 3 * MIN)}`);
  expect(json.total.course.deviations).toContainEqual({ ticket_id: 'docs:A', at: T0 + 2 * MIN, leg: 'review', code: 'loop' });
});

it('S-BTN-368 reports staleness in its UTC bucket and a later closure cannot erase it', async () => {
  expect((await git.add('A').post()).status).toBe(200);
  const midnight = Math.ceil(T0 / DAY) * DAY;
  await setClock(midnight - MIN);
  await tick();
  const end = midnight + 2 * MIN;
  await setClock(end);
  const reportUrl = `${endpoint}?${window(T0, end)}`;
  const path = `${reportUrl}&max-stale-s=3600`;
  const { json } = await keyCall(owner, path);
  expect(json).toMatchObject({ max_stale_s: 3600, max_stale_hours: 1 });
  expect((await keyCall(owner, `${reportUrl}&max-stale-hours=1`)).json).toEqual(json);
  expect((await keyCall(owner, `${path}&max-stale-hours=24`)).json).toEqual(json);
  expect((await keyCall(owner, reportUrl)).json).toMatchObject({ max_stale_s: 86_400, max_stale_hours: 24 });
  const elapsedS = (midnight - MIN - T0) / 1000;
  expect((await keyCall(owner, `${reportUrl}&max-stale-s=${elapsedS}`)).json.total.course.stale)
    .toEqual([{ ticket_id: 'docs:A', at: midnight - MIN + 1, code: 'stale' }]);
  expect(json.days.map((d: { course: unknown }) => d.course)).toMatchObject([
    { stale_measured: true, stale: [{ ticket_id: 'docs:A', at: midnight - MIN, code: 'stale' }] },
    { stale_measured: false, stale: [{ ticket_id: 'docs:A', at: midnight, code: 'stale' }] },
  ]);
  expect(json.total.course.stale).toEqual([{ ticket_id: 'docs:A', at: midnight - MIN, code: 'stale' }]);
  expect(json.failing).toContain('stale-coverage');
  await setClock(end + MIN);
  expect((await git.close('A', 'withdrawn').post()).status).toBe(200);
  await tick();
  expect((await keyCall(owner, path)).json).toEqual(json);
});

it.each([
  { label: 'keeps stale evidence before a normal arrival', start: T0 + 25 * 60 * MIN, stale: true, person: false },
  { label: 'does not extend the old position past a normal arrival before the stale cutoff', start: T0 + DAY - 30_000, stale: false, person: false },
  { label: 'does not extend the old position past a person-leg arrival before the stale cutoff', start: T0 + DAY - 30_000, stale: false, person: true },
])('S-BTN-368 $label', async ({ start, stale: wasStale, person }) => {
  const next = person ? 'decide' : 'review';
  if (person) git.registry = [course(3, 3, { course: { ...roadmapPr, legs: { ...roadmapPr.legs,
    decide: { kind: 'person', asks: 'owner', from: ['pr-open'], to: 'merged' },
  } } })];
  expect((await git.add('A', person ? {
    question: { id: 'q-1', severity: 'high', options: [{ id: 'ship', reached: 'merged' }] },
  } : {}).post()).status).toBe(200);
  await setClock(start);
  const w = await register();
  const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
  expect(c.status).toBe(200);
  expect((await advance('vm-a', w.secret, c.json.claim_id, { leg: 'implement' })).status).toBe(200);
  await tick();
  const arrived = start + 20_000;
  await setClock(arrived);
  expect((await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'suspended:pr-open', reached: 'pr-open', next })).status).toBe(200);
  git.place('A', placed('pr-open', [['implement', 'pr-open']], [[next, 'ready']]));
  expect((await git.refresh()).status).toBe(200);
  expect(await rows('SELECT next_leg, changed_at FROM ticket_stations WHERE ticket_id = ?', 'docs:A')).toEqual([
    { next_leg: next, changed_at: arrived },
  ]);
  await setClock(start + MIN);
  await tick();
  await setClock(start + 2 * MIN);
  // With a runner review next, the second sample sees a ready review and a free slot.
  const { json } = await keyCall(owner, `${endpoint}?${window(start, start + 2 * MIN)}&max-idle-share=100`);
  const stale = wasStale ? [{ ticket_id: 'docs:A', at: start, code: 'stale' }] : [];
  expect(json.total.course).toEqual({ stale, stale_measured: true, deviations: [] });
  expect(json.days).toMatchObject([{ course: { stale, stale_measured: true } }]);
  expect(json.failing).toEqual(wasStale ? ['stale'] : []);
  if (!wasStale) {
    const partial = await keyCall(owner, `${endpoint}?${window(start, T0 + DAY + 2)}`);
    expect(partial.json.total.course).toEqual({ stale: [], stale_measured: true, deviations: [] });
    expect(partial.json.verdict).toBe('PASS');
  }
  if (person) {
    const waiting = await keyCall(owner, `${endpoint}?${window(start + MIN, start + 2 * MIN)}&max-stale-s=0`);
    expect(waiting.json.total.course).toEqual({ stale: [], stale_measured: true, deviations: [] });
    expect(waiting.json.verdict).toBe('PASS');
  }
  const samples = await rows<{ at: number; arrivals_json: string }>('SELECT at, arrivals_json FROM soak_positions WHERE repository_id = ? ORDER BY at', 'docs');
  expect(samples.map((s) => ({ at: s.at, arrivals: JSON.parse(s.arrivals_json) }))).toEqual([
    { at: start, arrivals: [{ ticket_id: 'docs:A', arrived: T0 }] },
    { at: start + MIN, arrivals: [{ ticket_id: 'docs:A', arrived, ...(person ? { exempt: true } : {}) }] },
  ]);
});
