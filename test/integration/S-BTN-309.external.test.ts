import { expect, it } from 'vitest';
import { advance, claimItem, course, cutover, Git, INFERS, keyCall, recommended, register, rows, setAdminKeys } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { COURSE, fixture, postSession, readSession, running, T0 } from '../lib/needsYouFixture';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';

const tickets = '/v1/repositories/docs/tickets';
const take = { execution: 'external', confirm: true };
const allocate = '/v1/repositories/docs/sequences/ticket-e/next';
const external = { execution: 'external', prefix: 'E' };

it('S-BTN-309: an external filing tracks status and dependencies without creating demand or allowing any claim', async () => {
  const file = (execution: string) => ({ path: 'E.md', text: `---\nid: E\nexecution: ${execution}\nstatus: in-progress\n---\n` });
  expect(ticketsMarkdown([file('external')]).tickets[0]).not.toHaveProperty('execution');
  const f = await fixture();
  expect(await keyCall(f.reader, allocate, external)).toMatchObject({ status: 200, json: { execution: 'external', id: 'E-1', number: 1 } });
  expect((await readSession(f.cookie, `${tickets}/E-1`)).status).toBe(404);
  const g = f.git.add('E-1', { execution: 'factory', display: { status: 'in-progress' }, expedite: true })
    .add('B', { depends_at: [{ ticket: 'E-1', done: true }] });
  expect(await g.post()).toMatchObject({ status: 200 });
  const w = await register('vm-a');
  expect(await recommended(w.id)).toEqual(['docs:A']);
  const board = (await readSession(f.cookie, '/v1/repositories/docs/board')).json;
  expect(board.external).toMatchObject([{ id: 'docs:E-1', source_status: 'in-progress' }]);
  expect(board.ready).not.toContainEqual(expect.objectContaining({ id: 'docs:E-1' }));
  const list = (await readSession(f.cookie, `${tickets}?state=external`)).json;
  expect(list).toMatchObject({ matched: 1, counts: { external: 1 } });
  expect((await readSession(f.cookie, `${tickets}/E-1`)).json).toMatchObject({
    state: 'external', detail: { source_status: 'in-progress', handover_pending: false, reservation_id: expect.any(String), reserved_by: expect.any(String) },
  });
  for (const table of ['ready_tickets', 'ready_ticket_source', 'leg_queue_members']) {
    expect(await rows(`SELECT 1 FROM ${table} WHERE ticket_id = 'docs:E-1'`)).toEqual([]);
  }
  const ticket_id = 'docs:E-1';
  expect((await claimItem('vm-a', w.secret, { ticket_id })).json.rule_code).toBe('externally-managed');
  expect((await keyCall(f.owner, '/v1/session/claims', { ticket_id, request_id: 'external-owner-1' })).json.rule_code).toBe('externally-managed');
  expect(await rows('SELECT 1 FROM claims WHERE ticket_id = ?', ticket_id)).toEqual([]);
  expect(await g.close('E-1', 'done').post()).toMatchObject({ status: 200 });
  expect(await recommended(w.id)).toContain('docs:B');
});

it('S-BTN-309: takeover trims pending wakes without dropping other tickets or idle alerts', async () => {
  const f = await fixture();
  const w = await register('vm-a');
  expect((await f.git.add('C').post()).status).toBe(200);
  const entries = ['docs:A', 'docs:C'].map(ticket_id => ({ ticket_id, cleared: [{ kind: 'ticket', ref: 'docs:B' }] }));
  await rows(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status)
    VALUES ('unblocked', ?, 'baton', ?, ?, 'pending')`, JSON.stringify({ tickets: entries }), w.id, T0);
  const wake = async () => (await rows<{ payload_json: string }>(
    `SELECT payload_json FROM messages WHERE kind = 'unblocked' AND status = 'pending' AND to_runner_id = ?`, w.id))
    .flatMap(row => JSON.parse(row.payload_json).tickets.map((t: { ticket_id: string }) => t.ticket_id)).sort();
  expect(await wake()).toEqual(['docs:A', 'docs:C']);
  const pending = [{ ticket: 'docs:A', cleared: [] }, 'runner-idle', { ticket: 'docs:C', cleared: [] }];
  await rows(`INSERT INTO unblocked_dispatch (repository_id, pending_json, due_at) VALUES ('docs', ?, ?)`,
    JSON.stringify(pending), T0 + 30000);
  const dispatch = async () => JSON.parse((await rows<{ pending_json: string }>(
    `SELECT pending_json FROM unblocked_dispatch WHERE repository_id = 'docs'`))[0].pending_json);
  expect((await keyCall(f.owner, `${tickets}/A/overrides`, take)).status).toBe(200);
  expect(await wake()).toEqual(['docs:C']);
  expect(await dispatch()).toEqual(pending.slice(1));
  expect((await keyCall(f.owner, `${tickets}/C/overrides`, take)).status).toBe(200);
  expect(await wake()).toEqual([]);
  expect(await dispatch()).toEqual(['runner-idle']);
});

it('S-BTN-309: only an authorized return of the current reservation restores eligibility', async () => {
  const f = await fixture();
  const path = `${tickets}/A/overrides`;
  const w = await register('vm-a');
  expect((await keyCall(f.opsOwner, path, take)).status).toBe(403);
  expect((await keyCall(f.owner, path, { execution: 'external' })).json.code).toBe('confirm-required');
  for (const body of [{ ...take, hold: true }, { execution: 'factory' }, { execution: 'other' }]) {
    expect((await keyCall(f.owner, path, body)).status).toBe(400);
  }
  const { reservation_id } = (await keyCall(f.owner, path, take)).json;
  const back = { execution: 'factory', reservation_id };
  expect((await keyCall(f.reader, path, back)).status).toBe(401);
  for (const hold of [true, false]) expect((await keyCall(f.owner, path, { hold })).status).toBe(200);
  expect(await f.git.add('A', { execution: 'factory' }).post()).toMatchObject({ status: 200 });
  expect(await recommended(w.id)).toEqual([]);
  expect((await claimItem('vm-a', w.secret)).json.code).toBe('no-eligible-ticket');
  expect((await postSession(f.cookie, path, back)).json).toMatchObject({ execution: 'factory' });
  expect(await recommended(w.id)).toEqual(['docs:A']);
  expect(await f.git.add('A', { execution: 'external' }).post()).toMatchObject({ status: 200 });
  expect(await recommended(w.id)).toEqual(['docs:A']);
  const next = await keyCall(f.owner, path, take);
  expect(next.json.reservation_id).not.toBe(reservation_id);
  expect((await keyCall(f.owner, path, back)).status).toBe(409);
  expect(await recommended(w.id)).toEqual([]);
  expect((await keyCall(f.owner, path, { hold: true })).status).toBe(200);
  expect((await keyCall(f.owner, path, { ...back, reservation_id: next.json.reservation_id })).status).toBe(200);
  expect(await recommended(w.id)).toEqual([]);
  expect((await readSession(f.cookie, `${tickets}/A`)).json).toMatchObject({ state: 'held', execution: 'factory' });
  const history = (await readSession(f.cookie, `${tickets}/A/history?stream=overrides`)).json;
  expect(history.rows.map((r: { detail: { execution?: string } }) => r.detail.execution).filter(Boolean))
    .toEqual(['factory', 'external', 'factory', 'external']);
});

it('S-BTN-309: a handover blocks advances and waits for release and the fence', async () => {
  const f = await fixture();
  const run = await running();
  const path = `${tickets}/A/overrides`;
  const pending = async () => (await readSession(f.cookie, `${tickets}/A`)).json.detail.handover_pending;
  expect(await f.git.add('A', { execution: 'external' }).post()).toMatchObject({ status: 200 });
  expect((await readSession(f.cookie, `${tickets}/A`)).json).toMatchObject({ state: 'running', execution: 'factory' });
  expect(await rows("SELECT 1 FROM messages WHERE kind = 'release'")).toEqual([]);
  const { reservation_id } = (await postSession(f.cookie, path, take)).json;
  const back = { execution: 'factory', reservation_id };
  expect((await postSession(f.cookie, path, take)).json).toMatchObject({ handover_pending: true, reservation_id });
  expect(await pending()).toBe(true);
  expect(await rows(`SELECT 1 FROM messages WHERE kind = 'release' AND payload_json ->> 'claim_id' = ?`, run.claimId)).toHaveLength(1);
  const advanceResult = await advance(run.cred, run.secret, run.claimId, { leg: 'review', reached: 'pr-open' });
  expect(advanceResult.json.rule_code).toBe('externally-managed');
  const act = (verb: string) => postSession(f.cookie, `/v1/ui/claims/${run.claimId}/${verb}`, { confirm: true });
  expect((await act('reap')).status).toBe(200);
  expect(await pending()).toBe(true);
  expect((await keyCall(f.owner, path, back)).status).toBe(409);
  const key = f.git.tickets.get('A')!.path;
  f.git.tickets.delete('A');
  delete f.git.stations.A;
  expect(await f.git.add('A2', { key }).post()).toMatchObject({ status: 409 });
  expect((await act('fence-clear')).status).toBe(200);
  expect(await pending()).toBe(false);
  expect(await f.git.post()).toMatchObject({ status: 409 });
  expect((await keyCall(f.owner, path, back)).status).toBe(200);
  expect(await f.git.post()).toMatchObject({ status: 200 });
  expect((await readSession(f.cookie, `${tickets}/A2`)).json).toMatchObject({ execution: 'factory' });
  expect(await rows(`SELECT 1 FROM ready_tickets WHERE ticket_id = 'docs:A'`)).toEqual([]);
});

it('S-BTN-309: the session holder remains visible until it receives the targeted release', async () => {
  const f = await fixture();
  f.git.registry = [course(4, 3, { course: { ...COURSE, legs: { ...COURSE.legs, implement: { ...COURSE.legs.implement, sessions: 'allow' } } } })];
  expect((await f.git.post()).status).toBe(200);
  const session = await keyCall(f.owner, '/v1/session/claims', { ticket_id: 'docs:A', request_id: 'external-session-1' });
  expect(session.status).toBe(200);
  const { claim_id } = session.json;
  expect((await keyCall(f.owner, `${tickets}/A/overrides`, take)).json.handover_pending).toBe(true);
  expect((await readSession(f.cookie, `${tickets}/A`)).json).toMatchObject({
    state: 'running', claim: { claim_id, runner_id: null }, detail: { handover_pending: true },
  });
  expect((await keyCall(f.owner, `/v1/session/claims/${claim_id}/renew`, {})).json).toMatchObject({ status: 'released' });
  expect((await readSession(f.cookie, `${tickets}/A`)).json).toMatchObject({ state: 'external', detail: { handover_pending: false } });
});

it('S-BTN-234: a stale floor cannot transfer an existing ticket, including a case variant', async () => {
  const f = await fixture();
  expect((await f.git.add('e-1').post()).status).toBe(200);
  expect((await keyCall(f.reader, allocate, external)).status).toBe(409);
  expect(await rows('SELECT * FROM external_tickets')).toEqual([]);
  expect(await rows('SELECT * FROM sequences')).toEqual([]);
  expect((await keyCall(f.reader, allocate, { ...external, floor: 1, for: 'e-1' })).json.id).toBe('E-2');
  expect(await rows('SELECT ticket_id FROM external_tickets')).toEqual([{ ticket_id: 'docs:E-2' }]);
});

it('S-BTN-309: evidence waits, passive arrivals retain the exclusion and a coordinated merge releases dependents', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: CREATE_PR_COURSE, step_kinds: Object.keys(CREATE_PR_COURSE.legs) })];
  git.add('E', { display: { status: 'in-progress' } })
    .add('F', { depends_at: [{ ticket: 'E', done: true }] });
  expect(await git.post({ source: { kind: 'markdown', baton_closure: true } })).toMatchObject({ status: 200 });
  await cutover();
  const w = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const admin = await makeKey('ssh-ed25519', 'external-admin');
  await setAdminKeys(admin);
  expect((await keyCall(admin, `${tickets}/E/overrides`, take)).status).toBe(200);
  const post = (type: string, value: object, ref: string) => git.refresh({ attestations: [{ type, ticket: 'E', ref, value }] });
  const opened = 'a'.repeat(40);
  const merged = 'b'.repeat(40);
  expect(await post('std:arrival@1', { leg: 'opened-by-hand', reached: 'pr-open', next: 'run-tests' }, opened)).toMatchObject({ status: 200 });
  expect(await post('std:evidence@1', { kind: 'merged-early', ref: merged }, merged)).toMatchObject({ status: 200 });
  expect(await rows("SELECT station, next_leg FROM ticket_stations WHERE ticket_id = 'docs:E'")).toEqual([{ station: 'pr-open', next_leg: 'run-tests' }]);
  expect(await rows("SELECT 1 FROM ticket_evidence WHERE ticket_id = 'docs:E' AND weighed_at IS NULL")).toHaveLength(1);
  expect(await recommended(w.id)).toEqual([]);
  expect(await post('std:arrival@1', { leg: 'merged-by-hand', reached: 'merged' }, merged)).toMatchObject({ status: 200 });
  expect(await rows("SELECT final_station FROM closed_tickets WHERE ticket_id = 'docs:E'")).toEqual([{ final_station: 'merged' }]);
  expect(await rows("SELECT 1 FROM external_tickets WHERE ticket_id = 'docs:E'")).toHaveLength(1);
  expect(await recommended(w.id)).toEqual(['docs:F']);
  expect(await rows("SELECT 1 FROM claims WHERE ticket_id = 'docs:E'")).toEqual([]);
});
