// S-BTN-467 a posted decision is answered from the dashboard (BATON_SPEC §7.3 R-BTN-163, §11.4
// R-BTN-155, §11.2 R-BTN-57). Must hold:
//   1. needs-you, the ticket's read and the needs-you count show an open sync-posted decision;
//   2. an administrator's session takes an option that grants runs or holds the ticket, once, and
//      the record names the administrator, not an owner;
//   3. any other option is refused `forbidden` and changes nothing; an owner key still takes it;
//   4. an unknown ticket, decision, option or field is refused; a key cannot call the route.
//   5. an omitted decision survives an unchanged owner wait; an unanswered closure is withdrawn.
// Runs on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import { course, keyCall, placed, rows } from '../helpers';
import { COURSE, fixture, postSession, readAs, readSession, REVIEWED, type Fixture, type Json } from '../lib/needsYouFixture';
import { makeKey } from '../lib/sshKeys';

const ROUNDS = {
  id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', question: '3 failed reviews — manual review or start a 4th round?',
  options: [{ id: 'merge' }, { id: 'later', hold: 'parked' }, { id: 'round', grants: { leg: 'review', runs: 1 } }],
};
const ROUTE = '/v1/ui/tickets/docs%3AD/decisions/review-rounds-3/answer';

let f: Fixture;
const waiting = placed('reviewed', REVIEWED, [['adjudicate', 'waiting', 'owner']], { decisions: [ROUNDS] });

beforeEach(async () => {
  f = await fixture();
  f.git.add('D', {}, waiting);
  expect((await f.git.postWithHistory(['D'])).status).toBe(200);
});

const needsYou = async (): Promise<Json[]> => (await readSession(f.cookie, '/v1/repositories/docs/needs-you')).json.decisions;
const ticket = async (): Promise<Json> => (await readSession(f.cookie, '/v1/repositories/docs/tickets/D')).json;
const answers = () => rows<Json>('SELECT decision_id, answer, answered_by FROM decision_answers');
const closures = async () => {
  const { json } = await readSession(f.cookie, '/v1/repositories/docs/tickets/D/history');
  return json.rows.filter((r: Json) => ['decision-answered', 'decision-withdrawn'].includes(r.kind))
    .map(({ kind, detail }: Json) => ({ kind, detail }));
};
const notices = () => rows<Json>(`SELECT state FROM notices WHERE ticket_id = 'docs:D' AND kind = 'decision' AND ref = ?`, ROUNDS.id);
const grant = () => rows<Json>(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:D'`);
const can = (d: Json) => Object.fromEntries(d.options.map((o: Json) => [o.id, o.answerable]));
const renamedCourse = (version: number, alias: boolean) => {
  const { adjudicate, ...legs } = COURSE.legs;
  return course(version, version, { course: { ...COURSE, legs: {
    ...legs, arbitrate: { ...adjudicate, ...(alias ? { renamed_from: 'adjudicate' } : {}) },
  } } });
};
const arbitrate = placed('reviewed', REVIEWED, [['arbitrate', 'waiting', 'owner']]);

describe('S-BTN-467 a posted decision is answered from the dashboard', () => {
  it('lists the decision, its question and what each option does, on Needs you and on the ticket', async () => {
    const [d, ...others] = await needsYou();
    expect(others).toEqual([]);
    expect(d).toMatchObject({ ticket_id: 'docs:D', decision_id: ROUNDS.id, asks: 'owner', question: ROUNDS.question, since: expect.any(Number) });
    expect(can(d)).toEqual({ merge: false, later: true, round: true });
    expect(d.options[2].action).toContain('granting the leg ‘review’ 1 more run');
    expect((await ticket()).decisions).toEqual([d]);
    expect((await readSession(f.cookie, '/v1/repositories/docs/tickets/A')).json.decisions).toEqual([]);
    const { repositories } = (await readSession(f.cookie, '/v1/repositories')).json;
    expect(repositories.find((r: Json) => r.id === 'docs').needs_you).toBe(1);
    const as = async (key: Fixture['owner']) => can((await readAs(key, '/v1/repositories/docs/tickets/D')).json.decisions[0]);
    expect(await as(f.owner)).toEqual({ merge: true, later: true, round: true });
    expect(await as(f.reader)).toEqual({ merge: false, later: false, round: false });
  });

  it('grants the round once, as the administrator, and a repeated post does not reopen it', async () => {
    expect(await postSession(f.cookie, ROUTE, { answer: 'round' })).toEqual({ status: 200, json: { ok: true } });
    const [row] = await answers();
    expect(row).toMatchObject({ decision_id: ROUNDS.id, answer: 'round' });
    expect(row.answered_by).toMatch(/^admin:SHA256:/);
    expect(await grant()).toEqual([{ runs_json: '{"review":1}' }]);
    expect((await postSession(f.cookie, ROUTE, { answer: 'round' })).json.code).toBe('not-found');
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([]);
    expect((await ticket()).decisions).toEqual([]);
    expect(await closures()).toEqual([{ kind: 'decision-answered', detail: { decision: ROUNDS.id } }]);
  });

  it.each([
    ['the same station with another leg', placed('reviewed', REVIEWED, [['fix', 'ready']])],
    ['another station', placed('pr-open', [REVIEWED[0]], [['review', 'ready']])],
  ])('keeps the queued owner decision when the next post hints at %s', async (_hint, placement) => {
    const [opened] = await needsYou();
    f.git.place('D', placement);
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).position).toMatchObject({ station: 'reviewed', next_leg: 'adjudicate' });
    expect(await rows(`SELECT state, waiting_on FROM ticket_next_legs WHERE ticket_id = 'docs:D' AND leg = 'adjudicate'`))
      .toEqual([{ state: 'waiting', waiting_on: 'owner' }]);
    expect(await needsYou()).toEqual([opened]);
    expect(await closures()).toEqual([]);
    expect((await keyCall(f.owner, '/v1/owner/docs/tickets/D/resolve', { decision: ROUNDS.id, answer: 'round' })).status).toBe(200);
    expect(await grant()).toEqual([{ runs_json: '{"review":1}' }]);
    expect(await needsYou()).toEqual([]);
    expect(await closures()).toEqual([{ kind: 'decision-answered', detail: { decision: ROUNDS.id } }]);
  });

  it('withdraws a dropped decision and closes its queued notice when the owner wait ends', async () => {
    const courier = await makeKey('ssh-ed25519', 'docs-courier');
    expect((await keyCall(f.owner, '/v1/owner/docs/couriers', { public_key: courier.publicKey, asks: ['owner'] })).status).toBe(200);
    expect(await notices()).toEqual([{ state: 'queued' }]);
    f.git.place('D', placed('reviewed', REVIEWED, [['adjudicate', 'ready']]));
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([]);
    expect(await closures()).toEqual([{ kind: 'decision-withdrawn', detail: { decision: ROUNDS.id } }]);
    expect(await answers()).toEqual([]);
    expect(await notices()).toEqual([{ state: 'closed' }]);
  });

  it('keeps an omitted decision across a course rename and after the alias is removed', async () => {
    f.git.registry = [renamedCourse(4, true)];
    f.git.place('D', arbitrate);
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).position.next_leg).toBe('arbitrate');
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: ROUNDS.id, leg: 'arbitrate' })]);
    f.git.registry = [renamedCourse(5, false)];
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: ROUNDS.id, leg: 'arbitrate' })]);
    expect(await closures()).toEqual([]);
    expect((await keyCall(f.owner, '/v1/owner/docs/tickets/D/resolve', { decision: ROUNDS.id, answer: 'round' })).status).toBe(200);
    expect(await grant()).toEqual([{ runs_json: '{"review":1}' }]);
  });

  it('keeps a legacy decision stored under an alias that the next post removes', async () => {
    f.git.registry = [renamedCourse(4, true)];
    f.git.place('D', arbitrate);
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).position.next_leg).toBe('arbitrate');
    // The pre-B-708 writer stored the posted alias even though readiness used the current name.
    await rows(`UPDATE ticket_decisions SET leg = 'adjudicate' WHERE ticket_id = 'docs:D' AND decision_id = ?`, ROUNDS.id);
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: ROUNDS.id, leg: 'adjudicate' })]);

    f.git.registry = [renamedCourse(5, false)];
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).position.next_leg).toBe('arbitrate');
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: ROUNDS.id, leg: 'arbitrate' })]);
    expect(await closures()).toEqual([]);
    expect((await keyCall(f.owner, '/v1/owner/docs/tickets/D/resolve', { decision: ROUNDS.id, answer: 'round' })).status).toBe(200);
    expect(await grant()).toEqual([{ runs_json: '{"review":1}' }]);
  });

  it('withdraws an omitted decision when a replacement names the held leg via an alias, not in next', async () => {
    f.git.registry = [renamedCourse(4, true)];
    f.git.place('D', { ...waiting, decisions: [ROUNDS] });
    expect((await f.git.post()).status).toBe(200);
    f.git.place('D', arbitrate);
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: ROUNDS.id, leg: 'arbitrate' })]);
    expect(await closures()).toEqual([]);
    const replacement = { ...ROUNDS, id: 'review-rounds-4' };
    f.git.place('D', placed('reviewed', REVIEWED, [['fix', 'ready']], { decisions: [replacement] }));
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).position.next_leg).toBe('arbitrate');
    expect(await needsYou()).toEqual([expect.objectContaining({ decision_id: replacement.id, leg: 'arbitrate' })]);
    expect(await closures()).toEqual([{ kind: 'decision-withdrawn', detail: { decision: ROUNDS.id } }]);
    expect(await answers()).toEqual([]);
  });

  it('strips the URL from an omitted decision when its repository is removed, but keeps it answerable', async () => {
    const url = 'https://github.com/immediately-run/ops/pull/42';
    f.git.add('D', { repos: ['immediately-run/ops'] }, { ...waiting, decisions: [{ ...ROUNDS, url }] });
    expect((await f.git.post()).status).toBe(200);
    const [opened] = await needsYou();
    expect(opened.url).toBe(url);
    const courier = await makeKey('ssh-ed25519', 'docs-courier');
    expect((await keyCall(f.owner, '/v1/owner/docs/couriers', { public_key: courier.publicKey, asks: ['owner'] })).status).toBe(200);

    f.git.add('D', {}, placed('reviewed', REVIEWED, [['adjudicate', 'waiting', 'owner']]));
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([{ ...opened, url: null }]);
    const claimed = await keyCall(courier, '/v1/courier/notices/claim', {});
    expect(claimed.status).toBe(200);
    expect(claimed.json.notices).toEqual([expect.objectContaining({ decision: expect.objectContaining({ id: ROUNDS.id }) })]);
    expect(claimed.json.notices[0].decision).not.toHaveProperty('url');
    expect(await closures()).toEqual([]);
    expect((await keyCall(f.owner, '/v1/owner/docs/tickets/D/resolve', { decision: ROUNDS.id, answer: 'round' })).status).toBe(200);
    expect(await grant()).toEqual([{ runs_json: '{"review":1}' }]);
  });

  it('withdraws the open decision when the ticket closes', async () => {
    expect((await f.git.close('D', 'withdrawn').post()).status).toBe(200);
    expect(await needsYou()).toEqual([]);
    expect(await closures()).toEqual([{ kind: 'decision-withdrawn', detail: { decision: ROUNDS.id } }]);
    expect(await answers()).toEqual([]);
  });

  it('holds the ticket with an option that holds', async () => {
    expect((await postSession(f.cookie, ROUTE, { answer: 'later' })).status).toBe(200);
    expect((await ticket()).overrides.hold).toMatchObject({ reason: 'parked' });
  });

  it('keeps every other option for an owner key', async () => {
    expect((await postSession(f.cookie, ROUTE, { answer: 'merge' })).json).toMatchObject({ code: 'forbidden', message: expect.stringContaining('only an owner key') });
    expect(await answers()).toEqual([]);
    expect(await needsYou()).toHaveLength(1);
    expect((await keyCall(f.owner, '/v1/owner/docs/tickets/D/resolve', { decision: ROUNDS.id, answer: 'merge' })).status).toBe(200);
    expect((await answers())[0]).toMatchObject({ answer: 'merge', answered_by: expect.stringMatching(/^SHA256:/) });
  });

  it('refuses what it cannot place', async () => {
    const code = async (path: string, body: unknown) => (await postSession(f.cookie, path, body)).json.code;
    expect(await code(ROUTE, { answer: 'nothing' })).toBe('invalid-params');
    expect(await code(ROUTE, { answer: 'round', leg: 'review' })).toBe('invalid-params');
    expect(await code(ROUTE, {})).toBe('invalid-params');
    expect(await code('/v1/ui/tickets/docs%3AD/decisions/other/answer', { answer: 'round' })).toBe('not-found');
    expect(await code('/v1/ui/tickets/docs%3AD/decisions/baton.retries/answer', { answer: 'round' })).toBe('invalid-params');
    expect(await code('/v1/ui/tickets/none%3AD/decisions/review-rounds-3/answer', { answer: 'round' })).not.toBeUndefined();
    for (const key of [f.owner, f.reader, f.admin]) expect((await keyCall(key, ROUTE, { answer: 'round' })).status).toBeGreaterThanOrEqual(400);
    expect(await answers()).toEqual([]);
  });
});
