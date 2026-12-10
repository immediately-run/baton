import { it, expect } from 'vitest';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { resolveDependencies } from '../../src/core/dependencies';
import { advance, claimItem, course, cutover, endClaim, evidenceFound, Git, keyCall, placed, register, seedTicketOverride, setAdminKeys, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const coordinated = { source: { kind: 'markdown', baton_closure: true } };

it('S-BTN-426: a merge closes at the same head, live status cannot reopen it, and withdrawal remains distinct', async () => {
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const git = new Git();
  git.registry = [course(3, 3, { course: CREATE_PR_COURSE, step_kinds: Object.keys(CREATE_PR_COURSE.legs) }), course(3, 3, { id: 'alternate' })];
  git.add('T-1', { display: { status: 'in-progress' }, path: 'tickets/T-1.mdx' });
  git.add('T-2');
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  await cutover();
  const mergeHead = git.head;
  expect(await git.refresh({ attestations: [{ type: 'std:arrival@1', ticket: 'T-1', ref: 'a'.repeat(40),
    value: { leg: 'merged-by-hand', reached: 'merged' } }] })).toMatchObject({ status: 200 });
  const ticketRows = async () => (await keyCall(admin, '/v1/repositories/docs/tickets')).json.tickets;
  expect(await ticketRows()).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-1', state: 'closed', position: expect.objectContaining({ station: 'merged' }) }));
  expect(git.head).toBe(mergeHead);
  await seedTicketOverride({ ticket_id: 'docs:T-1', hold: 1, hold_reason: 'owner', set_by: 'owner:test', set_at: 0 });
  git.add('T-1', { course_id: 'alternate', display: { status: 'in-progress' }, path: 'tickets/T-1.mdx' });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await ticketRows()).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-1', closed: true,
    course: 'roadmap-pr', position: expect.objectContaining({ station: 'merged', next_leg: null }) }));

  const file = (id: string, status: string) => ({ path: `${id}.mdx`, text: `---\nid: ${id}\nstatus: ${status}\n---\n` });
  const read = ticketsMarkdown([file('T-1', 'in-progress'), file('T-2', 'withdrawn'), file('T-3', 'done'),
    { ...file('T-4', 'done'), path: 'archive/T-4.mdx' }], { batonClosure: true });
  expect(read.closed).toEqual([{ id: 'T-2', as: 'withdrawn' }, { id: 'T-4', as: 'done' }]);
  expect(read.tickets.map((t) => t.id)).toEqual(['T-1', 'T-3']);
  git.close('T-1', 'withdrawn');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await ticketRows()).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-1', closed: true,
    detail: expect.objectContaining({ end: 'merged' }) }));
  git.add('T-1', { display: { status: 'in-progress' }, path: 'tickets/T-1.mdx' }, placed('filed', [], [['implement', 'ready']]));
  git.close('T-2', 'withdrawn');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await ticketRows()).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticket_id: 'docs:T-1', state: 'closed', closed: true, detail: expect.objectContaining({ end: 'merged' }),
      position: expect.objectContaining({ station: 'merged', next_leg: null }) }),
    expect.objectContaining({ ticket_id: 'docs:T-2', state: 'closed', closed: true, detail: expect.objectContaining({ end: 'withdrawn' }) }),
  ]));
  expect(await withCore((core) => core.sql('SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = ?', 'docs:T-1')))
    .toEqual([{ hold: 1, hold_reason: 'owner' }]);
  expect(await withCore((core) => resolveDependencies(core.sql.bind(core), 'docs', ['docs:T-1', 'docs:T-2'])))
    .toEqual([expect.objectContaining({ done: true, withdrawn: false }), expect.objectContaining({ done: false, withdrawn: true })]);
});

it('S-BTN-426: only a confirmed terminal runner end satisfies a done prerequisite', async () => {
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const git = new Git();
  git.registry = [course(3, 3, { course: { start: 'filed', start_leg: 'implement', end: ['merged'],
    stations: { filed: {}, built: {}, merged: {} }, legs: {
      implement: { from: ['filed'], to: ['built', 'merged'] }, merge: { from: ['built'], to: ['merged'] },
    } } })];
  for (const id of ['RELEASE', 'CONFIRM', 'SUSPEND', 'OMIT', 'WITHDRAW', 'WITHDRAW-NO-EVIDENCE']) git.add(id);
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  await cutover();
  const deps = async () => withCore((core) => resolveDependencies(core.sql.bind(core), 'docs', ['docs:CONFIRM', 'docs:RELEASE', 'docs:SUSPEND']));
  const sha = 'a'.repeat(40);
  const runner = await register('vm-a');
  const complete = async (id: string, reached: string, end_reason = `suspended:${reached}`) => {
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: `docs:${id}` });
    expect(claim.status).toBe(200);
    const { claim_id } = claim.json;
    expect((await advance('vm-a', runner.secret, claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await endClaim('vm-a', runner.secret, claim_id, { end_reason, reached, ended_at_sha: sha })).status).toBe(200);
    return claim_id;
  };
  const released = await complete('RELEASE', 'merged');
  expect((await deps()).map((d) => [d.station, d.done])).toContainEqual(['merged', false]);
  expect((await keyCall(admin, `/v1/admin/claims/${released}/release`, { confirm: true })).status).toBe(200);
  const confirmed = await complete('CONFIRM', 'merged');
  expect((await keyCall(admin, `/v1/admin/claims/${confirmed}/confirm`, { confirm: true })).status).toBe(200);
  const suspended = await complete('SUSPEND', 'built');
  expect(await git.refresh(evidenceFound(suspended, sha, 'SUSPEND'))).toMatchObject({ status: 200, confirmed: 1 });
  const omitted = await complete('OMIT', 'merged', 'done');
  git.tickets.delete('OMIT');
  delete git.stations.OMIT;
  expect(await git.post(evidenceFound(omitted, sha, 'OMIT'))).toMatchObject({ status: 200, confirmed: 1 });
  expect(await withCore((core) => core.sql(`SELECT course_id, final_station, final_path FROM closed_tickets WHERE ticket_id = 'docs:OMIT'`)))
    .toEqual([{ course_id: 'roadmap-pr', final_station: 'merged', final_path: JSON.stringify([{ leg: 'implement', reached: 'merged' }]) }]);

  const withdrawn = await complete('WITHDRAW', 'merged', 'done');
  const unverified = await complete('WITHDRAW-NO-EVIDENCE', 'merged', 'done');
  git.close('WITHDRAW', 'withdrawn');
  git.close('WITHDRAW-NO-EVIDENCE', 'withdrawn');
  expect(await git.post(evidenceFound(withdrawn, sha, 'WITHDRAW'))).toMatchObject({ status: 200, confirmed: 1 });
  expect(await withCore((core) => core.sql('SELECT confirmed_at FROM claims WHERE id = ?', unverified)))
    .toEqual([{ confirmed_at: null }]);
  const closureOf = (id: string) => withCore((core) => core.sql(
    'SELECT closed_as, baton_owned, final_station, final_path FROM closed_tickets WHERE ticket_id = ?', `docs:${id}`));
  expect(await closureOf('WITHDRAW-NO-EVIDENCE')).toEqual([expect.objectContaining({ closed_as: 'withdrawn', baton_owned: 0 })]);
  const verifiedClosure = { closed_as: 'done', baton_owned: 1, final_station: 'merged',
    final_path: JSON.stringify([{ leg: 'implement', reached: 'merged' }]) };
  expect(await closureOf('WITHDRAW')).toEqual([verifiedClosure]);
  git.add('WITHDRAW', {}, placed('filed', [], [['implement', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 0 });
  expect(await closureOf('WITHDRAW')).toEqual([verifiedClosure]);
  expect((await deps()).map((d) => [d.station, d.done])).toEqual([['merged', true], ['merged', false], ['built', false]]);
  const { json } = await keyCall(admin, '/v1/repositories/docs/tickets');
  expect(json.tickets).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticket_id: 'docs:WITHDRAW', closed: true,
      position: expect.objectContaining({ station: 'merged', next_leg: null }) }),
    expect.objectContaining({ ticket_id: 'docs:CONFIRM', closed: true }),
    expect.objectContaining({ ticket_id: 'docs:RELEASE', closed: false }),
    expect.objectContaining({ ticket_id: 'docs:SUSPEND', closed: false, position: expect.objectContaining({ station: 'built', next_leg: null }) }),
  ]));
});
