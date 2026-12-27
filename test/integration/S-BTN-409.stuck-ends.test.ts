// S-BTN-409 a wait reaches Needs you through its stuck end (B-543; BATON_SPEC §7.3 R-BTN-163,
// §6.6 R-BTN-370, R-BTN-12, R-BTN-116, R-BTN-120). Must hold, each case afresh:
//   1. a wait on a live target makes no entry: the waiting ticket shows blocked with an empty
//      `stuck_on`; once the target has a queued person's leg its question lists the waiting
//      tickets (a chain's too) and they name it in `stuck_on`, with no entry of their own; when
//      the leg is answered and the target moves on, both are gone;
//   2. a chain stops at the nearest stuck end: with A → M → E, M held and E at a person's leg,
//      M's `baton.dependents-on-hold` lists A and E's question lists M, not A;
//   3. a ticket waiting on two stuck ends is listed under both;
//   4. a hold alone opens `baton.dependents-on-hold`; `park` closes it and nothing reopens while
//      the target stays parked, until a ticket starts waiting after the park; `unhold` lifts it;
//   5. a retry-policy hold lists its waiters on `baton.retries`; `park` keeps the hold and opens
//      no `baton.dependents-on-hold`;
//   6. 60 waiters: `count` 60, 50 ids;
//   7. a withdrawn target: the waiting ticket's entry is recorded `baton.prerequisite-unmet`, it
//      keeps its block and leaves the target's `waiting` (a live ticket waits only on a live one);
//   8. an overdue `baton.unconfirmed` condition is a stuck end's own entry and lists its waiters.
// Runs on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import { endClaim, placed, rows, setClock, stateView, tick } from '../helpers';
import { atDecide, fixture, MIN, postSession, readAs, readSession, REVIEWED, running, T0, type Fixture, type Json } from '../lib/needsYouFixture';

let f: Fixture;

beforeEach(async () => {
  f = await fixture();
});

const waitsOn = (...tickets: string[]) => ({ depends_at: tickets.map((ticket) => ({ ticket, reached: ['merged'] })) });
const needsYou = async (): Promise<Json> => (await readSession(f.cookie, '/v1/repositories/docs/needs-you')).json;
const read = async (ticket: string): Promise<Json> => (await readAs(f.owner, `/v1/repositories/docs/tickets/${ticket}`)).json;
const post = async (...history: string[]) =>
  expect((await (history.length ? f.git.postWithHistory(history) : f.git.post())).status).toBe(200);
const hold = async (ticket: string, on: boolean) => {
  const res = await postSession(f.cookie, `/v1/ui/overrides/${encodeURIComponent(`docs:${ticket}`)}`, { hold: on });
  expect([res.status, res.json.code]).toEqual([200, undefined]);
};
const resolve = async (id: number, restart: string) =>
  expect(await postSession(f.cookie, `/v1/ui/conditions/${id}/resolve`, { restart })).toEqual({ status: 200, json: { ok: true } });
const ofType = (n: Json, type: string, ticket: string): Json | undefined =>
  (n.conditions as Json[]).find((c) => c.type === type && c.ticket_id === `docs:${ticket}`);
const question = (n: Json, ticket: string): Json | undefined => (n.questions as Json[]).find((q) => q.ticket_id === `docs:${ticket}`);
const ids = (...locals: string[]) => locals.map((l) => `docs:${l}`);

async function checkImpact(ticket: string, expected: Json) {
  const type = 'baton.dependents-on-hold';
  const inbox = ofType(await needsYou(), type, ticket)!;
  const path = '/v1/repositories/docs/conditions';
  const list = ofType((await readSession(f.cookie, `${path}?open=1`)).json, type, ticket)!;
  const detail = (await readSession(f.cookie, `${path}/${inbox.condition_id}`)).json;
  for (const entry of [inbox, list, detail]) expect(entry.waiting).toEqual(expected);
  return { inbox, detail };
}

describe('S-BTN-455 condition impact on the list, Inbox and direct link', () => {
  it('counts nine distinct waiters through typed predicates and a diamond, stopping at a second hold', async () => {
    f.git.add('A').add('B', waitsOn('A')).add('C', waitsOn('A')).add('D', waitsOn('B', 'C'));
    for (const w of ['E', 'F', 'G', 'H', 'I', 'J']) f.git.add(w, waitsOn('D'));
    await post();
    await hold('A', true);
    const { inbox, detail } = await checkImpact('A', { count: 9, ids: ids('B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J') });
    expect(inbox.unblocks).toEqual(ids('B', 'C'));
    expect(detail.unblocks).toEqual([]);
    const denied = await readAs(f.opsOwner, `/v1/repositories/docs/conditions/${detail.condition_id}`);
    expect(denied.json.code).toBe('forbidden');
    expect(JSON.stringify(denied.json)).not.toContain('docs:J');
    expect(denied.json).not.toHaveProperty('waiting');
    await hold('D', true);
    await checkImpact('A', { count: 3, ids: ids('B', 'C', 'D') });
    await checkImpact('D', { count: 6, ids: ids('E', 'F', 'G', 'H', 'I', 'J') });
  });

  it('separates a capped sample from a truncated walk', async () => {
    const wide = Array.from({ length: 60 }, (_, i) => `W${i + 10}`);
    const deep = Array.from({ length: 17 }, (_, i) => `D${i + 10}`);
    f.git.add('B');
    for (const w of wide) f.git.add(w, waitsOn('A'));
    deep.forEach((w, i) => f.git.add(w, waitsOn(deep[i - 1] ?? 'B')));
    await post();
    await hold('A', true);
    await hold('B', true);
    await checkImpact('A', { count: 60, ids: ids(...wide.slice(0, 50)) });
    await checkImpact('B', { count: 16, ids: ids(...deep.slice(0, 16)), truncated: true });
  });
});

describe('S-BTN-409 a wait reaches Needs you through its stuck end', () => {
  it('a live target makes no entry; a person’s leg on it lists the chain; answered, it is gone', async () => {
    f.git.add('A', waitsOn('B')).add('B');
    await post();
    let n = await needsYou();
    expect([n.conditions, n.questions]).toEqual([[], []]);
    let a = await read('A');
    expect(a).toMatchObject({ state: 'blocked', stuck_on: [], waits_on: { count: 1, ids: ids('B') } });
    // B reaches its person's leg: its question lists A, and A names B.
    atDecide(f.git, 'B');
    await post('B');
    n = await needsYou();
    expect(question(n, 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
    expect(question(n, 'A')).toBeUndefined();
    expect(n.conditions).toEqual([]);
    a = await read('A');
    expect(a).toMatchObject({ state: 'blocked', stuck_on: ids('B') });
    // C waits on A: it joins B's `waiting` through the chain.
    f.git.add('C', waitsOn('A'));
    await post();
    expect(question(await needsYou(), 'B')?.waiting).toEqual({ count: 2, ids: ids('A', 'C') });
    expect((await read('C')).stuck_on).toEqual(ids('B'));
    // The leg is answered and B moves on: nothing is left to list.
    f.git.place('B', placed('adjudicated', [...REVIEWED, ['decide', 'adjudicated']], [['merge', 'ready']]));
    await post('B');
    n = await needsYou();
    expect([question(n, 'B'), n.conditions]).toEqual([undefined, []]);
    expect([(await read('A')).stuck_on, (await read('C')).stuck_on]).toEqual([[], []]);
  });

  it('a chain stops at the nearest stuck end', async () => {
    f.git.add('A', waitsOn('M')).add('M', waitsOn('E'));
    atDecide(f.git, 'E');
    await post('E');
    await hold('M', true);
    const n = await needsYou();
    expect(ofType(n, 'baton.dependents-on-hold', 'M')).toMatchObject({ disposition: 'notify', waiting: { count: 1, ids: ids('A') } });
    expect(ofType(n, 'baton.dependents-on-hold', 'M')!.restarts).toMatchObject({ unhold: expect.any(String), park: expect.any(String) });
    expect(question(n, 'E')?.waiting).toEqual({ count: 1, ids: ids('M') });
    expect([(await read('A')).stuck_on, (await read('M')).stuck_on]).toEqual([ids('M'), ids('E')]);
  });

  it('a ticket waiting on two stuck ends is listed under both', async () => {
    f.git.add('A', waitsOn('B', 'C')).add('C');
    atDecide(f.git, 'B');
    await post('B');
    await hold('C', true);
    const n = await needsYou();
    expect(question(n, 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
    expect(ofType(n, 'baton.dependents-on-hold', 'C')?.waiting).toEqual({ count: 1, ids: ids('A') });
    expect((await read('A')).stuck_on).toEqual(ids('B', 'C'));
  });

  it('a hold alone asks; a park answers for the waiters it could list; a later waiter asks again; unhold lifts it', async () => {
    f.git.add('A', waitsOn('B')).add('B');
    await post();
    await hold('B', true);
    let n = await needsYou();
    const first = ofType(n, 'baton.dependents-on-hold', 'B')!;
    expect(first).toMatchObject({ waiting: { count: 1, ids: ids('A') }, outcome: 'open' });
    await resolve(first.condition_id, 'park');
    expect(await rows("SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:B'")).toEqual([{ hold: 1, hold_reason: 'parked' }]);
    n = await needsYou();
    expect(ofType(n, 'baton.dependents-on-hold', 'B')).toBeUndefined();
    // B still parks A: it is a stuck end with no entry.
    expect((await read('A')).stuck_on).toEqual(ids('B'));
    // A later sync that changes nothing on the chain reopens nothing.
    await setClock(T0 + MIN);
    f.git.add('E');
    await post();
    expect(ofType(await needsYou(), 'baton.dependents-on-hold', 'B')).toBeUndefined();
    // D starts waiting after the park: asked again, listing both.
    await setClock(T0 + 2 * MIN);
    f.git.add('D', waitsOn('B'));
    await post();
    n = await needsYou();
    const again = ofType(n, 'baton.dependents-on-hold', 'B')!;
    expect(again).toMatchObject({ waiting: { count: 2, ids: ids('A', 'D') } });
    expect(again.condition_id).not.toBe(first.condition_id);
    await resolve(again.condition_id, 'unhold');
    expect(await rows("SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:B'")).toEqual([{ hold: 0 }]);
    n = await needsYou();
    expect(ofType(n, 'baton.dependents-on-hold', 'B')).toBeUndefined();
    expect((await read('A')).stuck_on).toEqual([]);
  });

  it('a retry-policy hold lists its waiters on baton.retries; its park keeps the hold and asks nothing more', async () => {
    f.git.add('A', waitsOn('B')).add('B');
    await post();
    const run = await running('B');
    expect((await endClaim(run.cred, run.secret, run.claimId, { end_reason: 'released:cannot-finish:spec' })).status).toBe(200);
    let n = await needsYou();
    const retries = ofType(n, 'baton.retries', 'B')!;
    expect(retries.waiting).toEqual({ count: 1, ids: ids('A') });
    expect(ofType(n, 'baton.dependents-on-hold', 'B')).toBeUndefined();
    await resolve(retries.condition_id, 'park');
    expect(await rows("SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:B'")).toEqual([{ hold: 1 }]);
    n = await needsYou();
    expect([ofType(n, 'baton.retries', 'B'), ofType(n, 'baton.dependents-on-hold', 'B')]).toEqual([undefined, undefined]);
    expect((await read('A')).stuck_on).toEqual(ids('B'));
    await setClock(T0 + MIN);
    expect((await postSession(f.cookie, '/v1/ui/overrides/docs%3AB', { expedite: true })).status).toBe(200);
    expect(ofType(await needsYou(), 'baton.dependents-on-hold', 'B')).toBeUndefined();
    // A genuinely new hold no longer uses the old retry decision.
    await hold('B', false);
    await hold('B', true);
    expect(ofType(await needsYou(), 'baton.dependents-on-hold', 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
  });

  it('a new edge through a different stuck end does not undo a park', async () => {
    f.git.add('A', waitsOn('B')).add('M', waitsOn('B')).add('B');
    await post();
    await hold('M', true);
    await hold('B', true);
    const b = ofType(await needsYou(), 'baton.dependents-on-hold', 'B')!;
    expect(b.waiting).toEqual({ count: 2, ids: ids('A', 'M') });
    await resolve(b.condition_id, 'park');
    await setClock(T0 + MIN);
    f.git.add('A', waitsOn('B', 'M'));
    await post();
    const n = await needsYou();
    expect(ofType(n, 'baton.dependents-on-hold', 'M')?.waiting).toEqual({ count: 1, ids: ids('A') });
    expect(ofType(n, 'baton.dependents-on-hold', 'B')).toBeUndefined();
  });

  it('60 waiting tickets: the count says 60, the ids stop at 50', async () => {
    const waiters = Array.from({ length: 60 }, (_, i) => `W${String(i + 1).padStart(2, '0')}`);
    for (const w of waiters) f.git.add(w, waitsOn('B'));
    atDecide(f.git, 'B');
    await post('B');
    const waiting = question(await needsYou(), 'B')!.waiting;
    expect([waiting.count, waiting.ids.length, waiting.truncated]).toEqual([60, 50, undefined]);
    expect(waiting.ids).toEqual(ids(...waiters.slice(0, 50)));
    expect((await read('B')).waiting).toMatchObject({ count: 60 });
  });

  it('a withdrawn target: the waiting ticket is recorded baton.prerequisite-unmet and waits on nothing', async () => {
    f.git.add('A', waitsOn('B'));
    atDecide(f.git, 'B');
    await post('B');
    expect(question(await needsYou(), 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
    f.git.close('B', 'withdrawn');
    await post();
    const n = await needsYou();
    expect(question(n, 'B')).toBeUndefined();
    // R-BTN-120 records the unmeetable entry as `baton.prerequisite-unmet`; raising it as a
    // Needs-you condition is B-10's (R-BTN-120 `partly B-10`), so no entry stands for it yet.
    expect(await rows("SELECT json_extract(detail_json, '$.type') AS type, json_extract(detail_json, '$.why') AS why FROM events WHERE kind = 'discrepancy' AND ticket_id = 'docs:A'"))
      .toEqual([{ type: 'baton.prerequisite-unmet', why: 'withdrawn' }]);
    const a = await read('A');
    expect([a.state, a.waits_on, a.stuck_on]).toEqual(['blocked', { count: 0, ids: [] }, []]);
  });

  it('baton.unconfirmed lists waiters as a condition, not a legacy listing', async () => {
    f.git.add('A', waitsOn('B')).add('B');
    await post();
    const run = await running('B');
    expect((await endClaim(run.cred, run.secret, run.claimId, { end_reason: 'done', ended_at_sha: 'c'.repeat(40) })).status).toBe(200);
    await setClock(T0 + 6 * 3_600_000);
    await tick();
    const n = await needsYou();
    expect(n.listings).toBeUndefined();
    expect(ofType(n, 'baton.unconfirmed', 'B')).toMatchObject({
      outcome: 'open', detail: { claim: run.claimId }, waiting: { count: 1, ids: ids('A') },
    });
    expect((await read('A')).stuck_on).toEqual(ids('B'));
    const list = (await readSession(f.cookie, '/v1/repositories/docs/conditions?open=1&type=baton.unconfirmed')).json;
    expect(ofType(list, 'baton.unconfirmed', 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
    expect(ofType((await stateView()).needs_you, 'baton.unconfirmed', 'B')?.waiting).toEqual({ count: 1, ids: ids('A') });
  });
});
