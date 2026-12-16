import { expect, it } from 'vitest';
import { plan, printTicketOrder } from '../../cli/baton.mjs';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { claimRow, course, cutover, Git, keyCall, placed, seedPosition, setAdminKeys, setClock } from '../helpers';
import { grantedRunner, signed } from '../lib/fleet';
import { makeKey } from '../lib/sshKeys';

const root = '/v1/repositories/docs';
const type = 'baton.missing-next';
const path: [string, string][] = [['implement', 'pr-open']];
const reviewed: [string, string][] = [...path, ['review', 'reviewed']];
const merged = placed('merged', [...reviewed, ['merge', 'merged']], []);

async function setup(person = false) {
  await setClock(Date.parse('2026-12-15T12:00:00Z'));
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  const git = new Git();
  git.registry = [course(3, 3, { course: { ...roadmapPr, legs: {
    ...roadmapPr.legs,
    review: { ...roadmapPr.legs.review, from: ['pr-open', 'fixed', 'reviewed'] },
    probe: { from: ['pr-open', 'reviewed'], to: ['pr-open', 'reviewed'], max_runs: 1 },
    'merged-by-hand': { from: ['reviewed'], to: 'merged', arrives: { fact: 'pr-merged' } },
    ...(person ? { decide: { from: ['reviewed'], to: ['adjudicated'], kind: 'person', asks: 'owner' } } : {}),
  } } })];
  const read = (suffix: string) => signed(owner, root + suffix, { method: 'GET' });
  const resolve = (id: string, condition_id: number, restart: string) => signed(owner, `/v1/owner/docs/tickets/${id}/resolve`, { body: { condition_id, restart } });
  return { owner, git, read, resolve };
}

it('S-BTN-448 suspends a stale-board arrival, keeps ends closed, and queues fix on the owner answer', async () => {
  const { owner, git, read, resolve } = await setup();
  const prior = placed('pr-open', [...path, ['probe', 'pr-open']], [['review', 'ready']]);
  git.add('STUCK', {}, prior).add('END', {}, merged).add('WAITER', { depends_at: [{ ticket: 'STUCK', reached: ['merged'] }] });
  expect((await git.post()).status).toBe(200);
  await cutover();
  await seedPosition('docs:STUCK', prior);
  await seedPosition('docs:END', merged);
  expect((await git.refresh()).status).toBe(200);
  const runner = await grantedRunner(owner, 'docs', 'runner', ['agent-venue']);
  const claim = await runner.call('/v1/runner/claim', { request_id: 'req-review', ticket_id: 'docs:STUCK', leg: 'review' });
  expect(claim.status, JSON.stringify(claim.json)).toBe(200);
  const id = claim.json.claim_id;
  expect((await runner.call(`/v1/runner/claims/${id}/advance`, { leg: 'review' })).status).toBe(200);
  expect((await runner.call(`/v1/runner/claims/${id}/advance`, { reached: 'reviewed' })).status).toBe(200);
  expect((await runner.call(`/v1/runner/claims/${id}/end`, { end_reason: 'released:stale-board' })).status).toBe(200);
  expect(await claimRow(id)).toMatchObject({ status: 'released', end_reason: 'released:stale-board' });

  const restarts = { 'queue:review': 'Queue review', 'queue:fix': 'Queue fix', 'queue:adjudicate': 'Queue adjudicate', 'queue:merge': 'Queue merge', park: 'Hold the ticket' };
  const { json: { tickets } } = await read('/tickets');
  expect(tickets).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticket_id: 'docs:STUCK', state: 'suspended', position: expect.objectContaining({ station: 'reviewed', next_leg: null }), detail: { station: 'reviewed', waits_for: null, reason: 'No leg is queued', restarts } }),
    expect.objectContaining({ ticket_id: 'docs:END', state: 'closed' }),
  ]));
  expect((await read('/tickets/WAITER')).json).toMatchObject({ state: 'blocked', stuck_on: ['docs:STUCK'] });
  const { json: { conditions } } = await read('/needs-you');
  const notice = conditions.find((c: { type: string }) => c.type === type);
  expect(notice).toMatchObject({ ticket_id: 'docs:STUCK', disposition: 'notify', default: null, waiting: { count: 1, ids: ['docs:WAITER'] }, allowed: ['ticket.resolve'] });
  expect(notice.restarts).toEqual(restarts);
  expect((await read('/tickets/STUCK')).json).toMatchObject({
    state: 'suspended', position: { station: 'reviewed', next_leg: null }, detail: { reason: 'No leg is queued' },
    conditions: [expect.objectContaining({ condition_id: notice.condition_id, type, restarts: Object.keys(notice.restarts) })],
  });
  expect((await read(`/conditions/${notice.condition_id}`)).json).toMatchObject({ allowed: ['ticket.resolve'], restarts });
  expect((await read('/conditions?open=1&type=baton.missing-next')).json.conditions[0].restarts).toEqual(restarts);

  const lines: string[] = [];
  expect(await printTicketOrder(plan('tickets', ['list', 'docs']), ({ path: url }: { path: string }) => read(url.slice(root.length)), (line: string) => { lines.push(line); return true; })).toBe(0);
  expect(lines.find((line) => line.startsWith('docs:STUCK\t'))).toMatch(/\tsuspended\tNo leg is queued\t.*queue:fix.*park/);

  expect((await resolve('STUCK', notice.condition_id, 'queue:probe')).status).toBe(400);
  expect((await resolve('STUCK', notice.condition_id, 'queue:merged-by-hand')).status).toBe(400);
  expect((await resolve('STUCK', notice.condition_id, 'queue:fix')).status).toBe(200);
  expect((await read('/tickets/STUCK')).json).toMatchObject({ position: { station: 'reviewed', next_leg: 'fix' } });
  expect((await read(`/conditions/${notice.condition_id}`)).json).toMatchObject({ outcome: 'closed', closed_how: 'resolved', allowed: [] });
  expect((await read('/tickets/WAITER')).json).toMatchObject({ state: 'blocked', stuck_on: [] });
});

it('S-BTN-448 queues a person with a question or parks without re-raising on sync', async () => {
  const { git, read, resolve } = await setup(true);
  const missing = placed('reviewed', reviewed, []);
  git.add('ASK', {}, missing).add('PARK', {}, missing);
  expect((await git.post()).status).toBe(200);
  await cutover();
  await seedPosition('docs:ASK', missing);
  await seedPosition('docs:PARK', missing);
  expect((await git.refresh()).status).toBe(200);
  const { json: { conditions } } = await read('/needs-you');
  const ask = conditions.find((c: { ticket_id: string; type: string }) => c.ticket_id === 'docs:ASK' && c.type === type);
  const park = conditions.find((c: { ticket_id: string; type: string }) => c.ticket_id === 'docs:PARK' && c.type === type);
  expect(ask.restarts['queue:decide']).toBe('Queue decide');
  expect((await resolve('ASK', ask.condition_id, 'queue:decide')).status).toBe(200);
  expect((await resolve('PARK', park.condition_id, 'park')).status).toBe(200);
  expect((await git.refresh()).status).toBe(200);
  const { json: needs } = await read('/needs-you');
  expect(needs.conditions.filter((c: { type: string }) => c.type === type)).toEqual([]);
  expect(needs.questions).toEqual([expect.objectContaining({ ticket_id: 'docs:ASK', leg: 'decide' })]);
  expect((await read('/tickets/PARK')).json).toMatchObject({ state: 'held', detail: { reason: 'parked' } });
});
