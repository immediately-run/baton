// S-BTN-338 (B-361): queue notices and a post-end snapshot wait, on both hosts.
import { expect, it } from 'vitest';
import roadmap from '../fixtures/courses/roadmap-pr/course.json';
import { adminSession, advance, beat, claimItem, course, cutover, endClaim, Git, observe, placed, register,
  seedTicketOverride, sessionCall, setAdminKeys, setClock, syncCall, tick, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const start = Date.parse('2026-11-25T12:00:00Z');
const minute = 60_000;
const repo = '/v1/repositories/docs';
const notices = () => withCore((c) => c.conditions.list('docs', { open: true, type: 'baton' }).conditions);

async function setup(git: Git) {
  await setClock(start);
  expect((await git.post()).status).toBe(200);
  await cutover(start);
}

it('names chain on the ticket and the starved runner, then closes each on a successful claim', async () => {
  const git = new Git().add('T-1');
  git.registry = [course(3, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
    review: { ...roadmap.legs.review, no_chain_from: ['implement', 'fix'] } } } })];
  await setup(git);
  const a = await register('vm-a');
  const claim = await claimItem('vm-a', a.secret);
  expect(claim.status).toBe(200);
  expect((await advance('vm-a', a.secret, claim.json.claim_id, { leg: 'implement' })).status).toBe(200);
  expect((await endClaim('vm-a', a.secret, claim.json.claim_id,
    { end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review' })).status).toBe(200);
  git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
  expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  await setClock(start + 14 * minute);
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  await tick();
  expect(await notices()).toEqual([]);
  await setClock(start + 15 * minute);
  await tick();
  expect(await notices()).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'baton.unclaimable', ticket_id: 'docs:T-1', leg: 'review', detail: { codes: [{ code: 'chain', count: 2 }] } }),
    expect.objectContaining({ type: 'baton.runner-starved', runner_id: a.id, detail: { codes: [{ code: 'chain', count: 2 }] } }),
  ]));
  git.add('T-2');
  expect((await git.post()).status).toBe(200);
  expect((await claimItem('vm-a', a.secret)).json.ticket_id).toBe('docs:T-2');
  await tick();
  expect(await notices()).toMatchObject([
    { type: 'baton.unclaimable', ticket_id: 'docs:T-1', detail: { codes: [{ code: 'chain', count: 3 }] } },
  ]);
  const b = await register('vm-b');
  expect((await claimItem('vm-b', b.secret)).status).toBe(200);
  expect(await notices()).toEqual([]);
});

it('waits fifteen minutes with no live runner and closes on registration', async () => {
  await setup(new Git().add('T-1'));
  await setClock(start + 14 * minute);
  await tick();
  expect(await notices()).toEqual([]);
  await setClock(start + 15 * minute);
  await tick();
  expect((await notices()).map((n) => n.type)).toEqual(['baton.no-runner']);
  await register('vm-a');
  await tick();
  expect(await notices()).toEqual([]);
  await setClock(start + 30 * minute);
  await tick();
  expect(await notices()).toEqual([]); // the lease just expired, not fifteen minutes ago
});

it('counts a newly posted outside need as a blocked claim, not a passing ask', async () => {
  const git = new Git().add('T-1');
  await setup(git);
  const a = await register('vm-a');
  git.add('T-1', { outside_needs: [{ kind: 'person', text: 'Approve the release' }] });
  expect((await git.post()).status).toBe(200);
  expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  await setClock(start + 14 * minute);
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect(await notices()).toContainEqual(expect.objectContaining({
    type: 'baton.unclaimable', ticket_id: 'docs:T-1', detail: { codes: [{ code: 'blocked', count: 1 }] },
  }));
  git.add('T-1', { outside_needs: [] });
  expect((await git.post()).status).toBe(200);
  expect((await claimItem('vm-a', a.secret)).json.ticket_id).toBe('docs:T-1');
  await tick();
  expect(await notices()).toEqual([]);
});

it('requires a live asker even when a different live runner has a grant', async () => {
  await setup(new Git().add('T-1', { requires: ['agent-venue'] }));
  const a = await register('vm-a', { capabilities: [] });
  expect((await claimItem('vm-a', a.secret)).status).not.toBe(200);
  await setClock(start + 14 * minute);
  await register('vm-b');
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect((await notices()).map((n) => n.type)).toEqual(expect.arrayContaining(['baton.unclaimable', 'baton.runner-starved']));
  await setClock(start + 28 * minute);
  await register('mac');
  await setClock(start + 29 * minute);
  await tick();
  expect(await notices()).toEqual([]);
});

it('keeps both refusal totals after one asker expires in the same queue episode', async () => {
  await setup(new Git().add('T-1', { requires: ['agent-venue'] }));
  const a = await register('vm-a', { capabilities: [] });
  expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  expect((await claimItem('vm-a', a.secret)).json.code).toBe('no-eligible-ticket');
  await setClock(start + minute);
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  await setClock(start + 14 * minute);
  const b = await register('vm-b', { capabilities: [] });
  expect((await claimItem('vm-b', b.secret)).json.code).toBe('no-eligible-ticket');
  const ticketNotice = async () => (await notices()).find((n) => n.type === 'baton.unclaimable');
  await setClock(start + 15 * minute);
  await tick();
  const opened = await ticketNotice();
  expect(opened).toMatchObject({ detail: { codes: [{ code: 'missing-capability', count: 3 }] } });
  await setClock(start + 16 * minute);
  await tick();
  expect(await ticketNotice()).toEqual(opened);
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
  await seedTicketOverride({ ticket_id: 'docs:LATE-HOLD', hold: 1, set_by: 'test', set_at: start });
  const a = await register('vm-a', { capabilities: [], tags: ['test:barred'] });
  expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 200, json: { ticket_id: 'docs:FITS' } });
  // Both legs would pass now. The alarm must not use these declarations to infer their old verdicts.
  await setClock(start + 14 * minute);
  expect((await beat('vm-a', a.secret, { capabilities: ['agent-venue'], tags: [] })).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect(await notices()).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'baton.unclaimable', ticket_id: 'docs:MISSES', detail: { codes: [{ code: 'missing-capability', count: 1 }] } }),
    expect.objectContaining({ type: 'baton.unclaimable', ticket_id: 'docs:LATE-BAR', detail: { codes: [{ code: 'barred-tag', count: 1 }] } }),
    expect.objectContaining({ type: 'baton.unclaimable', ticket_id: 'docs:LATE-HOLD', detail: { codes: [{ code: 'held', count: 1 }] } }),
    expect.objectContaining({ type: 'baton.unclaimable', ticket_id: 'docs:LATE-ISOLATION', detail: { codes: [{ code: 'isolation', count: 1 }] } }),
  ]));
  expect(await notices()).toHaveLength(4);
});

it('counts a named barred-tag refusal for starvation, not ticket unclaimability', async () => {
  const git = new Git().add('T-1').place('T-1', { ...placed('filed', [], [['implement', 'ready']]), bars: { implement: ['worker:test'] } });
  await setup(git);
  const a = await register('vm-a', { tags: ['worker:test'] });
  expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:T-1' })).json.code).toBe('barred-tag');
  await setClock(start + 14 * minute);
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  await setClock(start + 15 * minute);
  await tick();
  expect(await notices()).toMatchObject([{ type: 'baton.runner-starved', runner_id: a.id, detail: { codes: [{ code: 'barred-tag', count: 1 }] } }]);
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
  expect(await read('needs-you')).toMatchObject({ listings: { awaiting_sync: [{ waiting_tickets: 1, last_sync_at: start + minute, failure: expect.stringContaining('failed') }] } });
  await setClock(start + 2 * minute);
  expect((await git.refresh()).status).toBe(200);
  expect(await read('tickets?state=ready')).toMatchObject({ tickets: [{ state: 'ready' }] });
  await setClock(start + 3 * minute);
  expect(await git.refresh()).toMatchObject({ status: 200, unchanged: true });
  await setClock(start + 4 * minute);
  const next = await claimItem('vm-a', a.secret);
  expect(next.status).toBe(200);
  expect((await endClaim('vm-a', a.secret, next.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  expect(await read('needs-you')).toMatchObject({ listings: { awaiting_sync: [{ waiting_tickets: 1, last_sync_at: start + 3 * minute, failure: null }] } });
});
