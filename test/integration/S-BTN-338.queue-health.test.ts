// S-BTN-338 (B-361): queue notices and a post-end snapshot wait, on both hosts.
import { expect, it } from 'vitest';
import roadmap from '../fixtures/courses/roadmap-pr/course.json';
import { adminSession, beat, claimItem, course, endClaim, Git, grantRunnerConcurrency, keyCall, observe, placed, register,
  rows, seedPosition, seedTicketOverride, sessionCall, setAdminKeys, setClock, syncCall, syncToken, tick, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const start = Date.parse('2026-11-25T12:00:00Z');
const minute = 60_000;
const repo = '/v1/repositories/docs';
const notices = () => withCore((c) => c.conditions.list('docs', { open: true, type: 'baton' }).conditions);

async function setup(git: Git) {
  await setClock(start);
  expect((await git.post()).status).toBe(200);
}

const report = () => withCore((c) => c.queueHealth.report('docs', c.now(), []));
const queueNotice = { type: 'baton.queue-health', disposition: 'notify', ticket_id: null };

it('reports a capability block and the dead asker’s counts, once per arena and at one threshold', async () => {
  const git = new Git().add('T-1', { requires: ['agent-venue'] }).add('T-2', { requires: ['agent-venue'] });
  await setup(git);
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const cookie = await adminSession(admin);
  const a = await register('vm-a', { capabilities: [] });
  for (let i = 0; i < 2; i++) expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  await setClock(start + 14 * minute);
  const b = await register('vm-b', { capabilities: [] });
  expect((await claimItem('vm-b', b.secret)).json.code).toBe('no-eligible-ticket');
  await tick();
  expect(await notices()).toEqual([]);
  expect((await report()).legs).toEqual([]);
  await setClock(start + 15 * minute);
  await tick();
  const read = await sessionCall(cookie, `${repo}/queue-health`);
  expect(read.status).toBe(200);
  const refusals = (count: number) => ['T-1', 'T-2'].map((id) => ({ ticket_id: `docs:${id}`, leg: 'implement', code: 'missing-capability', count }));
  expect(await read.json()).toMatchObject({ repository: 'docs',
    legs: ['T-1', 'T-2'].map((id) => ({ ticket_id: `docs:${id}`, leg: 'implement', queued_ms: 15 * minute,
      codes: [{ code: 'missing-capability', count: 3 }] })),
    live_runners: [{ runner_id: b.id, hostname: 'vm-b' }],
    by_runner: [{ runner: { runner_id: a.id, alive: false }, refusals: refusals(2) },
      { runner: { runner_id: b.id, alive: true }, refusals: refusals(1) }],
  });
  expect((await sessionCall(cookie, '/v1/repositories/unknown/queue-health')).status).toBe(403);
  expect(await rows("SELECT DISTINCT ticket_id FROM ticket_blocks WHERE kind = 'capability' ORDER BY ticket_id")).toEqual([
    { ticket_id: 'docs:T-1' }, { ticket_id: 'docs:T-2' },
  ]);
  expect(await notices()).toMatchObject([queueNotice]);
  const capable = await register('mac');
  expect((await claimItem('mac', capable.secret, { ticket_id: 'docs:T-1' })).status).toBe(200);
  await tick();
  expect((await report()).legs).toHaveLength(1);
  expect(await notices()).toMatchObject([queueNotice]);
  git.add('T-2', { requires: [] });
  expect((await git.post()).status).toBe(200);
  const next = await register('test');
  expect((await claimItem('test', next.secret, { ticket_id: 'docs:T-2' })).status).toBe(200);
  await tick();
  expect((await report()).legs).toEqual([]);
  expect(await notices()).toEqual([]);
});

it('reports an unasked-for leg in an arena with no cutover timestamp and keeps it open after runner registration', async () => {
  await setup(new Git().add('T-1'));
  expect(await rows("SELECT cutover_at FROM repositories WHERE id = 'docs'")).toEqual([{ cutover_at: null }]);
  await setClock(start + 15 * minute);
  await tick();
  expect(await report()).toMatchObject({ legs: [{ ticket_id: 'docs:T-1', codes: [] }], live_runners: [], by_runner: [] });
  const opened = await notices();
  expect(opened).toMatchObject([queueNotice]);
  expect(await rows("SELECT seq FROM events WHERE kind = 'condition' AND detail_json->>'type' = ?", queueNotice.type)).toEqual([]);
  const a = await register('vm-a');
  await tick();
  expect(await notices()).toEqual(opened);
  expect((await claimItem('vm-a', a.secret)).status).toBe(200);
  await tick();
  expect(await notices()).toEqual([]);
});

it('starts the wait clock anew when a dead runner’s claim is reaped', async () => {
  await setup(new Git().add('T-1'));
  const a = await register('vm-a');
  expect((await claimItem('vm-a', a.secret)).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect(await rows("SELECT status FROM claims WHERE ticket_id = 'docs:T-1'")).toEqual([{ status: 'reaped' }]);
  expect((await report()).legs).toEqual([]);
  expect(await notices()).toEqual([]);
  await setClock(start + 30 * minute);
  await tick();
  expect((await report()).legs).toMatchObject([{ ticket_id: 'docs:T-1', queued_ms: 15 * minute, codes: [] }]);
  expect(await notices()).toMatchObject([queueNotice]);
});

it('counts exclusions outside the matcher on a successful claim, using the facts at the ask', async () => {
  const git = new Git().add('MISSES', { rank: 0, requires: ['agent-venue'] }).add('FITS', { rank: 1 }).add('LATE-HOLD', { rank: 101 });
  for (let i = 0; i < 17; i++) git.add(`PLAIN-${i}`, { rank: i + 2 });
  git.add('LATE-BAR', { rank: 100 }).place('LATE-BAR', {
    ...placed('filed', [], [['implement', 'ready']]), bars: { implement: ['test:barred'] },
  });
  git.add('LATE-ISOLATION', { rank: 102 }).place('LATE-ISOLATION', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  git.registry = [course(3, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
    review: { ...roadmap.legs.review, isolation: 'session' } } } })];
  await setup(git);
  await seedPosition('docs:LATE-ISOLATION', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  await seedTicketOverride({ ticket_id: 'docs:LATE-HOLD', hold: 1, set_by: 'test', set_at: start });
  const a = await register('vm-a', { capabilities: [], tags: ['test:barred'] });
  expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 200, json: { ticket_id: 'docs:FITS' } });
  // Both legs would pass now. The alarm must not use these declarations to infer their old verdicts.
  await setClock(start + 14 * minute);
  expect((await beat('vm-a', a.secret, { capabilities: ['agent-venue'], tags: [] })).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect((await report()).legs).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticket_id: 'docs:MISSES', codes: [{ code: 'missing-capability', count: 1 }] }),
    expect.objectContaining({ ticket_id: 'docs:LATE-BAR', codes: [{ code: 'barred-tag', count: 1 }] }),
    expect.objectContaining({ ticket_id: 'docs:LATE-HOLD', codes: [{ code: 'held', count: 1 }] }),
    expect.objectContaining({ ticket_id: 'docs:LATE-ISOLATION', codes: [{ code: 'isolation', count: 1 }] }),
  ]));
  expect(await notices()).toHaveLength(1);
});

it('counts a named refusal only on the leg the runner asked for', async () => {
  const git = new Git().add('T-2').add('T-1').place('T-1', { ...placed('filed', [], [['implement', 'ready']]), bars: { implement: ['worker:test'] } });
  await setup(git);
  const a = await register('vm-a', { tags: ['worker:test'] });
  expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:T-1' })).json.code).toBe('barred-tag');
  await setClock(start + 15 * minute);
  await tick();
  expect((await report()).legs).toMatchObject([
    { ticket_id: 'docs:T-1', codes: [{ code: 'barred-tag', count: 1 }] },
    { ticket_id: 'docs:T-2', codes: [] },
  ]);
});

function preferredQueue() {
  return new Git().add('BARRED').place('BARRED', {
    ...placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]), bars: { review: ['worker:test'] },
  }).add('FITS').add('UNTRIED', { requires: ['other-capability'] });
}

it('counts canonical preferred refusals only for the matching queued leg', async () => {
  const git = preferredQueue();
  await setup(git);
  await seedPosition('docs:BARRED', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect(await git.refresh()).toMatchObject({ status: 200 });
  await setClock(start + 15 * minute);
  const a = await register('vm-a', { tags: ['worker:test'] });
  expect(await claimItem('vm-a', a.secret, { prefer: [
    { ticket_id: 'docs:BARRED', leg: 'review' }, { ticket_id: 'docs:BARRED', leg: 'fix' },
    { ticket_id: 'docs:UNTRIED' },
  ] })).toMatchObject({ status: 404, json: { code: 'no-eligible-ticket' } });
  await tick();
  expect((await report()).legs).toMatchObject([
    { ticket_id: 'docs:BARRED', codes: [{ code: 'barred-tag', count: 1 }] },
    { ticket_id: 'docs:FITS', codes: [] },
    { ticket_id: 'docs:UNTRIED', codes: [{ code: 'missing-capability', count: 1 }] },
  ]);
});

it('counts earlier preferred refusals on success without counting the untried suffix or a replay', async () => {
  const git = preferredQueue();
  await setup(git);
  await seedPosition('docs:BARRED', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect(await git.refresh()).toMatchObject({ status: 200 });
  await setClock(start + 15 * minute);
  const a = await register('vm-a', { tags: ['worker:test'] });
  const request = { request_id: 'preferred-queue-health', prefer: [
    { ticket_id: 'docs:BARRED', leg: 'review' }, { ticket_id: 'docs:FITS' }, { ticket_id: 'docs:UNTRIED' },
  ] };
  const winner = await claimItem('vm-a', a.secret, request);
  expect(winner).toMatchObject({ status: 200, json: { ticket_id: 'docs:FITS' } });
  expect(await claimItem('vm-a', a.secret, request)).toMatchObject({ status: 200, json: { claim_id: winner.json.claim_id } });
  await tick();
  expect((await report()).legs).toMatchObject([
    { ticket_id: 'docs:BARRED', codes: [{ code: 'barred-tag', count: 1 }] },
    { ticket_id: 'docs:UNTRIED', codes: [] },
  ]);
});

it('counts request-wide refusals once per requested queued leg', async () => {
  const git = preferredQueue();
  await setup(git);
  await seedPosition('docs:BARRED', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect(await git.refresh()).toMatchObject({ status: 200 });
  await setClock(start + 15 * minute);
  const a = await register('vm-a', { concurrency: 1 });
  expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:FITS' })).status).toBe(200);
  const prefer = [{ ticket_id: 'docs:BARRED', leg: 'review' }, { ticket_id: 'docs:BARRED' },
    { ticket_id: 'docs:UNTRIED', leg: 'fix' }];
  expect((await claimItem('vm-a', a.secret, { prefer })).json).toMatchObject({ code: 'not-eligible', rule_code: 'max-claims' });
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/freeze', {})).status).toBe(200);
  expect((await claimItem('vm-a', a.secret, { prefer })).json.code).toBe('frozen');
  await tick();
  expect((await report()).legs).toMatchObject([
    { ticket_id: 'docs:BARRED', codes: [{ code: 'frozen', count: 1 }, { code: 'max-claims', count: 1 }] },
    { ticket_id: 'docs:UNTRIED', codes: [] },
  ]);
});

it('diagnoses unnamed grant-ceiling refusals per arena', async () => {
  await setup(new Git().add('HELD').add('WAITING'));
  const token = await syncToken({ repository: 'immediately-run/baton', job_workflow_ref: 'immediately-run/baton/.github/workflows/baton-sync.yml@refs/heads/main' });
  expect((await new Git(token).add('WAITING').post()).status).toBe(200);
  await setClock(start + 15 * minute);
  const a = await register('vm-a', { concurrency: 2 }); // declares only the docs course
  await grantRunnerConcurrency(a.id, 1, 'docs');
  await grantRunnerConcurrency(a.id, 2, 'baton');
  expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:HELD' })).status).toBe(200);
  expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 409, json: { rule_code: 'max-claims', max_claims: 1 } });
  await tick();
  expect((await report()).legs).toMatchObject([
    { ticket_id: 'docs:WAITING', codes: [{ code: 'max-claims', count: 1 }] },
  ]);
  const other = await withCore((c) => c.queueHealth.report('baton', c.now(), []));
  expect(other.legs).toMatchObject([
    { ticket_id: 'baton:WAITING', codes: [{ code: 'stale-skills', count: 1 }] },
  ]);
});

it('ranks awaiting-sync above missing-capability, exposes the failed sync and clears on a fresh post', async () => {
  const git = new Git().add('T-1', { requires: ['agent-venue'] });
  await setup(git);
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const cookie = await adminSession(admin);
  const a = await register('vm-a');
  const b = await register('vm-b', { capabilities: [] });
  const claim = await claimItem('vm-a', a.secret);
  expect(claim.status).toBe(200);
  expect((await endClaim('vm-a', a.secret, claim.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  expect(await withCore((c) => c.claims.eligibility(['docs:T-1'], [a.id, b.id]).get('docs:T-1')))
    .toEqual({ eligible: [], failed_rule: 'awaiting-sync' });
  const read = async (suffix: string) => (await sessionCall(cookie, `${repo}/${suffix}`)).json();
  expect(await read('tickets?state=awaiting-sync')).toMatchObject({ tickets: [{ state: 'awaiting-sync' }] });
  await setClock(start + minute);
  const { json: { observation } } = await observe();
  expect((await syncCall('/v1/sync/observation', { release: observation, failure: 'read-failed' })).status).toBe(200);
  expect(await read('sync')).toMatchObject({ diagnostics: { awaiting_sync: [{ waiting_tickets: 1, last_sync_at: start + minute, failure: expect.stringContaining('failed') }] } });
  await setClock(start + 2 * minute);
  expect((await git.refresh()).status).toBe(200);
  expect(await read('tickets?state=ready')).toMatchObject({ tickets: [{ state: 'ready' }] });
  await setClock(start + 3 * minute);
  expect(await git.refresh()).toMatchObject({ status: 200, unchanged: true });
  await setClock(start + 4 * minute);
  const next = await claimItem('vm-a', a.secret);
  expect(next.status).toBe(200);
  expect((await endClaim('vm-a', a.secret, next.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  expect(await read('sync')).toMatchObject({ diagnostics: { awaiting_sync: [{ waiting_tickets: 1, last_sync_at: start + 3 * minute, failure: null }] } });
});
