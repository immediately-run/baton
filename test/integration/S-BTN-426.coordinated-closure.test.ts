import { it, expect } from 'vitest';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { resolveDependencies } from '../../src/core/dependencies';
import { course, cutover, Git, keyCall, placed, seedTicketOverride, setAdminKeys, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

it('S-BTN-426: a merge closes at the same head, live status cannot reopen it, and withdrawal remains distinct', async () => {
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const git = new Git();
  git.registry = [course(3, 3, { course: CREATE_PR_COURSE, step_kinds: Object.keys(CREATE_PR_COURSE.legs) })];
  git.add('T-1', { display: { status: 'in-progress' }, path: 'tickets/T-1.mdx' });
  git.add('T-2');
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  const mergeHead = git.head;
  expect(await git.refresh({ attestations: [{ type: 'std:arrival@1', ticket: 'T-1', ref: 'a'.repeat(40),
    value: { leg: 'merged-by-hand', reached: 'merged' } }] })).toMatchObject({ status: 200 });
  const ticketRows = async () => (await keyCall(admin, '/v1/repositories/docs/tickets')).json.tickets;
  expect(await ticketRows()).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-1', state: 'closed', position: expect.objectContaining({ station: 'merged' }) }));
  expect(git.head).toBe(mergeHead);
  await seedTicketOverride({ ticket_id: 'docs:T-1', hold: 1, hold_reason: 'owner', set_by: 'owner:test', set_at: 0 });

  const file = (id: string, status: string) => ({ path: `${id}.mdx`, text: `---\nid: ${id}\nstatus: ${status}\n---\n` });
  const read = ticketsMarkdown([file('T-1', 'in-progress'), file('T-2', 'withdrawn'), file('T-3', 'done'),
    { ...file('T-4', 'done'), path: 'archive/T-4.mdx' }], { batonClosure: true });
  expect(read.closed).toEqual([{ id: 'T-2', as: 'withdrawn' }, { id: 'T-4', as: 'done' }]);
  expect(read.tickets.map((t) => t.id)).toEqual(['T-1', 'T-3']);
  git.tickets.delete('T-1');
  delete git.stations['T-1'];
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await ticketRows()).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-1', state: 'closed' }));
  git.add('T-1', { display: { status: 'in-progress' }, path: 'tickets/T-1.mdx' }, placed('filed', [], [['implement', 'ready']]));
  git.close('T-2', 'withdrawn');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await ticketRows()).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticket_id: 'docs:T-1', state: 'closed', detail: { at: null, end: 'merged' } }),
    expect.objectContaining({ ticket_id: 'docs:T-2', state: 'closed', detail: expect.objectContaining({ end: 'withdrawn' }) }),
  ]));
  expect(await withCore((core) => core.sql('SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = ?', 'docs:T-1')))
    .toEqual([{ hold: 1, hold_reason: 'owner' }]);
  expect(await withCore((core) => resolveDependencies(core.sql.bind(core), 'docs', ['docs:T-1', 'docs:T-2'])))
    .toEqual([expect.objectContaining({ done: true, withdrawn: false }), expect.objectContaining({ done: false, withdrawn: true })]);
});
