// S-BTN-467 a posted decision is answered from the dashboard (BATON_SPEC §7.3 R-BTN-163, §11.4
// R-BTN-155, §11.2 R-BTN-57). Must hold:
//   1. needs-you, the ticket's read and the needs-you count show an open sync-posted decision;
//   2. an administrator's session takes an option that grants runs or holds the ticket, once, and
//      the record names the administrator, not an owner;
//   3. any other option is refused `forbidden` and changes nothing; an owner key still takes it;
//   4. an unknown ticket, decision, option or field is refused; a key cannot call the route.
// Runs on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import { keyCall, placed, rows } from '../helpers';
import { fixture, postSession, readAs, readSession, REVIEWED, type Fixture, type Json } from '../lib/needsYouFixture';

const ROUNDS = {
  id: 'review-rounds-3', asks: 'owner', question: '3 failed reviews — manual review or start a 4th round?',
  options: [{ id: 'merge' }, { id: 'later', hold: 'parked' }, { id: 'round', grants: { leg: 'review', runs: 1 } }],
};
const ROUTE = '/v1/ui/tickets/docs%3AD/decisions/review-rounds-3/answer';

let f: Fixture;

beforeEach(async () => {
  f = await fixture();
  f.git.add('D', {}, placed('reviewed', REVIEWED, [['merge', 'ready']], { decisions: [ROUNDS] }));
  expect((await f.git.post()).status).toBe(200);
});

const needsYou = async (): Promise<Json[]> => (await readSession(f.cookie, '/v1/repositories/docs/needs-you')).json.decisions;
const ticket = async (): Promise<Json> => (await readSession(f.cookie, '/v1/repositories/docs/tickets/D')).json;
const answers = () => rows<Json>('SELECT decision_id, answer, answered_by FROM decision_answers');
const can = (d: Json) => Object.fromEntries(d.options.map((o: Json) => [o.id, o.answerable]));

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
    expect(await rows<Json>(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:D'`)).toEqual([{ runs_json: '{"review":1}' }]);
    expect((await postSession(f.cookie, ROUTE, { answer: 'round' })).json.code).toBe('not-found');
    expect((await f.git.post()).status).toBe(200);
    expect(await needsYou()).toEqual([]);
    expect((await ticket()).decisions).toEqual([]);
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
