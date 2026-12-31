// S-BTN-336: runner-key fault attribution, ticket retries, admission and fleet notices.
import { it, expect } from 'vitest';
import { backoffMs, backoffSample, fixedBackoff } from '../../src/core/backoff';
import { advance, beat, claimItem, course, cutover, endClaim, Git, grantRunnerConcurrency, keyCall, ORIGIN, ownerCall, register, rows, seedExhaustedRetryDelay, seedRetryPolicy, seedRunnerFaultPolicy, setAdminKeys, setClock, syncToken, tick, withCore } from '../helpers';
import { MIGRATIONS } from '../../src/migrations';
import { rewindRunnerFaultMigration, RUNNER_FAULT_TABLES } from '../lib/migrationRewind';
import { makeKey } from '../lib/sshKeys';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';

const owner = (path: string, body: unknown) =>
  ownerCall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });
const start = Date.parse('2026-11-27T12:00:00Z');
const minute = 60_000;
const faultWait = (id: number, step = 1) => backoffMs({ first_s: 300, factor: 2, cap_s: 3600 }, step, backoffSample(`fault:${id}`));
const ticketWait = (id: number, seconds = 60) => backoffMs(fixedBackoff(seconds), 1, backoffSample(`claim:${id}`));
const transient = 'released:cannot-finish:transient';
type Key = 'vm-a' | 'vm-b' | 'mac';

async function faultBoard(size: number) {
  await setClock(start);
  const git = new Git();
  for (let n = 0; n < size; n++) git.add(`FAULT-${n}`);
  expect((await git.post()).status).toBe(200);
  await cutover();
  return git;
}

async function runner(key: Key, repositories = ['docs']) {
  const { id, secret } = await register(key, { concurrency: 20, courses: repositories.map((repository) => ({ repository, course: 'roadmap-pr', version: 3 })) });
  for (const repository of repositories) await grantRunnerConcurrency(id, 20, repository);
  return {
    secret,
    claim: (n?: number, repo = 'docs') => claimItem(key, secret, n === undefined ? {} : { ticket_id: `${repo}:FAULT-${n}` }),
    fail: async (claim: number, reason = transient, type = 'error.gateway') => {
      expect(await endClaim(key, secret, claim, { end_reason: reason, error: { type, message: 'not condition detail' } })).toMatchObject({ status: 200 });
    },
  };
}

async function take(w: Awaited<ReturnType<typeof runner>>, ...tickets: number[]) {
  const ids: number[] = [];
  for (const n of tickets) {
    const res = await w.claim(n);
    expect(res, JSON.stringify(res.json)).toMatchObject({ status: 200 });
    ids.push(res.json.claim_id);
  }
  return ids;
}

const notices = () => rows<{ id: number; type: string; detail_json: string }>(
  `SELECT id, type, detail_json FROM conditions WHERE outcome = 'open' AND type LIKE 'baton.%faulting' ORDER BY id`);

it('S-BTN-336 installs the runner-fault schema on a database already migrated through 0155', async () => {
  await withCore((c) => {
    const ids = MIGRATIONS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    rewindRunnerFaultMigration(c.store, 157);
    expect(c.sql('SELECT id FROM _baton_migrations WHERE id IN (146, 155) ORDER BY id')).toEqual([{ id: 146 }, { id: 155 }]);
    expect(c.sql("SELECT name FROM pragma_table_info('repositories') WHERE name = 'exhausted_retry_s'")).toEqual([{ name: 'exhausted_retry_s' }]);

    c.migrate();
    expect(c.sql('SELECT id FROM _baton_migrations WHERE id IN (146, 155, 157) ORDER BY id')).toEqual([{ id: 146 }, { id: 155 }, { id: 157 }]);
    for (const table of RUNNER_FAULT_TABLES) expect(c.sql(`SELECT * FROM ${table}`)).toEqual([]);
    expect(c.sql("SELECT name FROM pragma_table_info('repositories') WHERE name IN ('exhausted_retry_s', 'runner_faults') ORDER BY name"))
      .toEqual([{ name: 'exhausted_retry_s' }, { name: 'runner_faults' }]);
  });
});

it('S-BTN-336 restores ten tickets, lifts only burst holds, and recovers on a leg outcome', async () => {
  const git = await faultBoard(12);
  // A one-attempt repository exercises the retroactive hold/decision removal.
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const ids = await take(a, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9);
  // Already-held work can finish during the backoff, and can restore admission early.
  const [healthy] = await take(a, 10);
  expect((await advance('vm-a', a.secret, healthy, { leg: 'implement' })).status).toBe(200);
  await a.fail(ids[0], transient, 'error.other');
  expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'`)).toEqual([{ hold: 1 }]);
  for (const id of ids.slice(1)) await a.fail(id);
  expect(await rows('SELECT id, end_reason FROM claims WHERE failed_attempt = 0 AND end_reason = ? ORDER BY id', transient))
    .toEqual(ids.map((id) => ({ id, end_reason: transient })));
  expect(await rows('SELECT 1 FROM ticket_overrides WHERE hold = 1 OR retry_after IS NOT NULL')).toEqual([]);
  expect(await rows(`SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'`)).toEqual([]);
  expect(await rows(`SELECT claim_id FROM events WHERE json_extract(detail_json, '$.hold_lifted') = 1 ORDER BY claim_id`))
    .toEqual(ids.slice(0, 2).map((claim_id) => ({ claim_id })));
  expect(await a.claim()).toMatchObject({ status: 409, json: { code: 'runner-backing-off', until: start + faultWait(ids[2]),
    class: 'waiting', reason: 'runner-backing-off', retry_at: start + faultWait(ids[2]) } });
  const [notice] = await notices();
  expect(await notices()).toHaveLength(1);
  expect(notice.type).toBe('baton.runner-faulting');
  expect(JSON.parse(notice.detail_json).reasons).toEqual([
    { end_reason: transient, error_type: 'error.gateway', count: 9 },
    { end_reason: transient, error_type: 'error.other', count: 1 },
  ]);
  expect((await git.refresh()).status).toBe(200);
  await take(b, 0);
  expect(await endClaim('vm-a', a.secret, healthy, { end_reason: 'suspended:pr-open' })).toMatchObject({ status: 200 });
  expect(await notices()).toEqual([]);
  await take(a, 11);
});

it('S-BTN-336 deduplicates fleet and runner notices and doubles a repeated backoff', async () => {
  await faultBoard(12);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const first = await take(a, 0, 1, 2);
  const second = await take(b, 3, 4, 5, 6);
  for (const id of first) await a.fail(id);
  for (const id of second) await b.fail(id);
  const open = await notices();
  expect(open.map((c) => c.type)).toEqual(['baton.runner-faulting', 'baton.runner-faulting', 'baton.fleet-faulting']);
  expect(JSON.parse(open[2].detail_json).reasons[0].count).toBe(7);
  const firstDue = start + faultWait(first[2]);
  await setClock(firstDue);
  expect((await beat('vm-a', a.secret, { concurrency: 20 })).status).toBe(200);
  const repeated = await take(a, 7, 8, 9);
  for (const id of repeated) await a.fail(id);
  expect(await a.claim(10)).toMatchObject({ status: 409, json: { code: 'runner-backing-off', until: firstDue + faultWait(repeated[2], 2) } });
  expect((await notices()).map((c) => c.id)).toEqual(open.map((c) => c.id));
});

it('S-BTN-336 refunds an attributed failure of the timed retry without granting a second one', async () => {
  const git = await faultBoard(3);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  await seedExhaustedRetryDelay(120);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  await b.fail((await take(b, 0))[0]);
  await setClock(start + 2 * minute);
  expect((await git.refresh()).status).toBe(200);
  await tick();
  for (const id of await take(a, 0, 1, 2)) await a.fail(id);
  const state = () => rows("SELECT hold, exhausted_retry_position IS NOT NULL AS timed FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'");
  const decisions = () => rows("SELECT 1 FROM conditions WHERE ticket_id = 'docs:FAULT-0' AND outcome = 'open' AND type = 'baton.retries'");
  expect(await state()).toEqual([{ hold: 0, timed: 1 }]);
  expect(await decisions()).toHaveLength(1);
  const [{ id: condition_id }] = await rows<{ id: number }>("SELECT id FROM conditions WHERE ticket_id = 'docs:FAULT-0' AND type = 'baton.retries' AND outcome = 'open'");
  expect(await withCore(core => core.previewHold('docs:FAULT-0', { condition_id, restart: 'retry' }, { read: ['docs'], answer: ['docs'] })))
    .toMatchObject({ timer: { state: 'spent', due: false, restrains_alarm: false } });
  expect((await git.refresh()).status).toBe(200);
  await b.fail((await take(b, 0))[0]);
  await setClock(start + 4 * minute);
  await tick();
  expect(await state()).toEqual([{ hold: 1, timed: 1 }]);
  expect(await decisions()).toHaveLength(1);
});

it('S-BTN-336 keeps a solitary ticket exhausted and non-retryable ends out of a burst', async () => {
  const git = await faultBoard(4);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 3 });
  const a = await runner('vm-a');
  for (let i = 0; i < 3; i++) {
    await setClock(start + i * minute);
    if (i) expect((await git.refresh()).status).toBe(200);
    await a.fail((await take(a, 0))[0]);
  }
  for (const id of await take(a, 1, 2)) await a.fail(id, 'released:cannot-finish:spec', 'error.permanent');
  expect(await rows('SELECT hold_reason FROM ticket_overrides WHERE hold = 1 ORDER BY ticket_id'))
    .toEqual(['attempts-exhausted', 'non-retryable:spec', 'non-retryable:spec'].map((hold_reason) => ({ hold_reason })));
  expect(await notices()).toEqual([]);
  await take(a, 3);
});

it.each([false, true])('recomputes a later exhaustion hold and never restores a refunded backoff (second burst: %s)', async (secondBurst) => {
  const git = await faultBoard(6);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 2 });
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const [x, a1, a2] = await take(a, 0, 1, 2);
  const [b1, b2] = await take(b, 3, 4);
  await a.fail(x);
  const firstDue = start + ticketWait(x);
  await setClock(firstDue);
  expect((await git.refresh()).status).toBe(200);
  const [later] = await take(b, 0);
  await b.fail(later);
  const override = () => rows("SELECT hold, retry_after FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'");
  expect(await override()).toEqual([{ hold: 1, retry_after: firstDue }]);
  await a.fail(a1);
  await a.fail(a2);
  expect(await override()).toEqual([{ hold: 0, retry_after: firstDue + ticketWait(later) }]);
  expect(await rows("SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'")).toEqual([]);
  if (secondBurst) {
    // An independent owner hold and expedite survive the second refund.
    expect((await owner('/v1/ui/overrides/docs:FAULT-0', { hold: true, expedite: true })).status).toBe(200);
    await b.fail(b1);
    await b.fail(b2);
    expect(await override()).toEqual([{ hold: 1, retry_after: null }]);
    expect(await rows("SELECT hold_reason, expedite FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'"))
      .toEqual([{ hold_reason: 'owner', expedite: 1 }]);
  }
});

it.each(['ticket', 'batch'] as const)('keeps an explicitly parked exhaustion while refunding its attempt (%s answer)', async (endpoint) => {
  await faultBoard(4);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  const a = await runner('vm-a');
  const [first, second, third] = await take(a, 0, 1, 2);
  await a.fail(first);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const repoOwner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [repoOwner.publicKey] })).status).toBe(200);
  const path = endpoint === 'ticket' ? '/v1/owner/docs/tickets/FAULT-0/resolve' : '/v1/owner/docs/resolve';
  expect((await keyCall(repoOwner, path, endpoint === 'ticket' ? { restart: 'park' } : { decision: 'baton.retries', answer: 'park' })).status).toBe(200);
  await a.fail(second);
  await a.fail(third);
  expect(await rows('SELECT 1 FROM claims WHERE failed_attempt = 1')).toEqual([]);
  expect(await rows('SELECT ticket_id FROM ticket_overrides WHERE hold = 1')).toEqual([{ ticket_id: 'docs:FAULT-0' }]);
  expect(await rows("SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'")).toEqual([]);
});

it.each([false, true])('refunds a renumbered ticket at its present id (owner parked it: %s)', async (parked) => {
  const git = await faultBoard(3);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  const a = await runner('vm-a');
  const [first, second, third] = await take(a, 0, 1, 2);
  await a.fail(first);
  const path = git.tickets.get('FAULT-0')?.path;
  git.tickets.delete('FAULT-0');
  delete git.stations['FAULT-0'];
  git.add('FAULT-9', { path });
  expect(await git.post()).toMatchObject({ status: 200, renumbered: [expect.objectContaining({ from: 'FAULT-0', to: 'FAULT-9' })] });
  const state = () => rows("SELECT ticket_id, hold FROM ticket_overrides WHERE ticket_id IN ('docs:FAULT-0', 'docs:FAULT-9')");
  expect(await state()).toEqual([{ ticket_id: 'docs:FAULT-9', hold: 1 }]);
  if (parked) {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const repoOwner = await makeKey('ssh-ed25519', 'docs-owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [repoOwner.publicKey] })).status).toBe(200);
    expect((await keyCall(repoOwner, '/v1/owner/docs/tickets/FAULT-9/resolve', { restart: 'park' })).status).toBe(200);
  }
  await a.fail(second);
  await a.fail(third);
  expect(await state()).toEqual([{ ticket_id: 'docs:FAULT-9', hold: parked ? 1 : 0 }]);
  expect(await rows("SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'")).toEqual([]);
  // History keeps the id the claim ran under.
  expect(await rows('SELECT ticket_id, failed_attempt FROM claims WHERE id = ?', first)).toEqual([{ ticket_id: 'docs:FAULT-0', failed_attempt: 0 }]);
  if (!parked) await take(await runner('vm-b'), 9);
});

it.each([false, true])('a refund that undoes the first exhaustion makes the timed retry an ordinary attempt (retry failed: %s)', async (retryFailed) => {
  const git = await faultBoard(3);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 2 });
  await seedExhaustedRetryDelay(60);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const [, a1, a2] = await take(a, 0, 1, 2).then(async (ids) => { await a.fail(ids[0]); return ids; });
  await setClock(start + minute);
  expect((await git.refresh()).status).toBe(200);
  await a.fail((await take(a, 0))[0]);
  const state = () => rows("SELECT hold, retry_after, exhausted_retry_position IS NOT NULL AS timed FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'");
  expect(await state()).toMatchObject([{ hold: 1, timed: 1 }]);
  await setClock(start + 2 * minute);
  await tick();
  expect(await state()).toEqual([{ hold: 0, retry_after: null, timed: 1 }]);
  expect((await git.refresh()).status).toBe(200);
  let timedClaim: number | undefined;
  if (retryFailed) {
    [timedClaim] = await take(b, 0);
    await b.fail(timedClaim);
    expect(await state()).toMatchObject([{ hold: 1, timed: 1 }]);
  }
  await a.fail(a1);
  await a.fail(a2);
  // No exhaustion stands: B's lone failure backs off as a first one, and nothing is left to ask.
  const retryDue = timedClaim === undefined ? null : start + 2 * minute + ticketWait(timedClaim);
  expect(await state()).toEqual([{ hold: 0, retry_after: retryDue, timed: 0 }]);
  expect(await rows("SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'")).toEqual([]);
  await setClock(retryDue ?? start + 3 * minute);
  expect((await git.refresh()).status).toBe(200);
  await b.fail((await take(b, 0))[0]);
  expect(await state()).toMatchObject([{ hold: retryFailed ? 1 : 0 }]);
});

it.each(['before', 'after'] as const)('counts a failure after a renumber and an undone exhaustion together (renumbered %s the timed retry)', async (when) => {
  const git = await faultBoard(3);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 3 });
  await seedExhaustedRetryDelay(60);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const c = await runner('mac');
  const [x, a1, a2] = await take(a, 0, 1, 2);
  await a.fail(x);
  for (const [n, w] of [[1, b], [2, a]] as const) {
    await setClock(start + n * minute);
    expect((await git.refresh()).status).toBe(200);
    await w.fail((await take(w, 0))[0]);
  }
  const renumber = async () => {
    const path = git.tickets.get('FAULT-0')?.path;
    git.tickets.delete('FAULT-0');
    delete git.stations['FAULT-0'];
    git.add('FAULT-9', { path });
    expect(await git.post()).toMatchObject({ status: 200, renumbered: [expect.objectContaining({ from: 'FAULT-0', to: 'FAULT-9' })] });
  };
  const hold = (n: number) => rows(`SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-${n}'`);
  expect(await hold(0)).toEqual([{ hold: 1, hold_reason: 'attempts-exhausted' }]);
  if (when === 'before') await renumber();
  await setClock(start + 3 * minute);
  await tick();
  expect((await git.refresh()).status).toBe(200);
  if (when === 'after') await renumber();
  await b.fail((await take(b, 9))[0]);
  expect(await hold(9)).toEqual([{ hold: 1, hold_reason: 'attempts-exhausted' }]);
  // A's burst refunds two of the three failures behind the exhaustion: B's two survive, one under each id.
  await a.fail(a1);
  await a.fail(a2);
  expect(await hold(9)).toMatchObject([{ hold: 0 }]);
  expect(await rows('SELECT ticket_id FROM claims WHERE failed_attempt = 1 ORDER BY id'))
    .toEqual([{ ticket_id: 'docs:FAULT-0' }, { ticket_id: 'docs:FAULT-9' }]);
  await setClock(start + 5 * minute);
  expect((await git.refresh()).status).toBe(200);
  await c.fail((await take(c, 9))[0]);
  expect(await hold(9)).toEqual([{ hold: 1, hold_reason: 'attempts-exhausted' }]);
});

it('keeps a renumbered ticket backing off after reconcile is queued in front of its failed leg', async () => {
  await setClock(start);
  const git = new Git();
  const legs = Object.fromEntries(Object.entries(CREATE_PR_COURSE.legs as Record<string, object>).map(([name, leg]) => [name, { ...leg, requires: undefined }]));
  git.registry = [course(3, 2, { course: { ...CREATE_PR_COURSE, legs } })];
  git.add('FAULT-0');
  expect((await git.post()).status).toBe(200);
  await cutover();
  await seedRetryPolicy({ backoff: { first_s: 3600, factor: 1, cap_s: 3600 }, max_failed: 3 });
  const a = await runner('vm-a');
  const [first] = await take(a, 0);
  expect((await advance('vm-a', a.secret, first, { leg: 'implement' })).status).toBe(200);
  await a.fail(first);
  const path = git.tickets.get('FAULT-0')?.path;
  git.tickets.delete('FAULT-0');
  delete git.stations['FAULT-0'];
  git.add('FAULT-9', { path });
  expect(await git.post()).toMatchObject({ status: 200, renumbered: [expect.objectContaining({ from: 'FAULT-0', to: 'FAULT-9' })] });
  expect((await git.post({ attestations: [{ type: 'std:evidence@1', ticket: 'FAULT-9',
    value: { ref: 'a'.repeat(40), kind: 'mention' } }] })).status).toBe(200);
  const reconciled = await a.claim(9);
  expect(reconciled, JSON.stringify(reconciled.json)).toMatchObject({ status: 200, json: { legs: ['reconcile'] } });
  const id = reconciled.json.claim_id;
  expect((await advance('vm-a', a.secret, id, { leg: 'reconcile' })).status).toBe(200);
  expect((await endClaim('vm-a', a.secret, id, { end_reason: 'done', reached: 'filed', next: 'implement' })).status).toBe(200);
  expect(await rows("SELECT retry_after FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-9'")).toEqual([{ retry_after: start + ticketWait(first, 3600) }]);
  expect((await git.refresh()).status).toBe(200);
  expect(await a.claim(9)).toMatchObject({ status: 409, json: { code: 'backing-off' } });
});

it('does not count the failures of a renumbered ticket against another that takes its old id', async () => {
  const git = await faultBoard(1);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 2 });
  const a = await runner('vm-a');
  await a.fail((await take(a, 0))[0]);
  const path = git.tickets.get('FAULT-0')?.path;
  git.tickets.delete('FAULT-0');
  delete git.stations['FAULT-0'];
  git.add('FAULT-9', { path });
  expect((await git.post()).status).toBe(200);
  git.add('FAULT-0', { path: 'tickets/another.mdx' });
  expect((await git.post()).status).toBe(200);
  await a.fail((await take(a, 0))[0]);
  expect(await rows("SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'")).toEqual([{ hold: 0 }]);
  await setClock(start + minute);
  expect((await git.refresh()).status).toBe(200);
  await a.fail((await take(a, 9))[0]);
  expect(await rows("SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-9'")).toEqual([{ hold: 1 }]);
});

it('preserves an owner hold placed while the failing claim is active', async () => {
  await faultBoard(3);
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  const a = await runner('vm-a');
  const [first, second, third] = await take(a, 0, 1, 2);
  const hold = () => rows("SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'");
  expect((await owner('/v1/ui/overrides/docs:FAULT-0', { hold: true })).status).toBe(200);
  await a.fail(first);
  await a.fail(second);
  await a.fail(third);
  expect(await hold()).toEqual([{ hold: 1, hold_reason: 'owner' }]);
  expect(await rows('SELECT 1 FROM claims WHERE failed_attempt = 1')).toEqual([]);
  expect(await rows("SELECT 1 FROM conditions WHERE outcome = 'open' AND type = 'baton.retries'")).toEqual([]);
});

it.each(['idle', 'requested', 'failed', 'failed-advance'] as const)('reoffers reconcile with its surviving backoff (displaced leg: %s)', async (displacedEnd) => {
  const failed = displacedEnd === 'failed' || displacedEnd === 'failed-advance';
  await setClock(start);
  const git = new Git();
  // Any runner may take these synthetic legs: capability matching is covered by S-BTN-64 and S-BTN-383.
  const legs = Object.fromEntries(Object.entries(CREATE_PR_COURSE.legs as Record<string, object>).map(([name, leg]) => [name, { ...leg, requires: undefined }]));
  const graph = { ...CREATE_PR_COURSE, legs: { ...legs,
    reconcile: { ...legs.reconcile, max_runs: 4 } } };
  git.registry = [course(3, 2, { course: graph })];
  for (let n = 0; n < 3; n++) git.add(`FAULT-${n}`);
  expect((await git.post()).status).toBe(200);
  await cutover();
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 2 });
  expect((await git.post({ attestations: [{ type: 'std:evidence@1', ticket: 'FAULT-0',
    value: { ref: 'a'.repeat(40), kind: 'mention' } }] })).status).toBe(200);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  const [first, second, third] = await take(a, 0, 1, 2);
  expect((await advance('vm-a', a.secret, first, { leg: 'reconcile' })).status).toBe(200);
  await a.fail(first);
  await setClock(start + minute);
  expect((await git.refresh()).status).toBe(200);
  const [later] = await take(b, 0);
  expect((await advance('vm-b', b.secret, later, { leg: 'reconcile' })).status).toBe(200);
  await b.fail(later);
  const queued = () => rows("SELECT next_leg FROM ticket_stations WHERE ticket_id = 'docs:FAULT-0'");
  expect(await queued()).toEqual([{ next_leg: 'implement' }]);
  let displaced: number | undefined;
  if (displacedEnd !== 'idle') {
    expect((await git.refresh()).status).toBe(200);
    const claim = await b.claim(0);
    expect(claim).toMatchObject({ status: 200, json: { legs: ['implement'] } });
    const id: number = claim.json.claim_id;
    expect((await advance('vm-b', b.secret, id, { leg: 'implement' })).status).toBe(200);
    displaced = id;
  }
  // Neither a later settings change nor the time of the refund starts a new retry delay.
  await seedRetryPolicy({ backoff: { first_s: 240, factor: 1, cap_s: 240 }, max_failed: 2 });
  await setClock(start + minute + 10_000);
  await a.fail(second);
  await a.fail(third);
  if (displaced !== undefined) {
    expect(await queued()).toEqual([{ next_leg: 'implement' }]);
    expect(await rows("SELECT retry_after FROM ticket_overrides WHERE ticket_id = 'docs:FAULT-0'"))
      .toEqual([{ retry_after: null }]);
    if (failed) await b.fail(displaced);
    else expect((await endClaim('vm-b', b.secret, displaced, { end_reason: 'released:requested' })).status).toBe(200);
  }
  expect(await queued()).toEqual([{ next_leg: 'reconcile' }]);
  expect(await rows('SELECT id FROM claims WHERE failed_attempt = 1 ORDER BY id'))
    .toEqual(failed ? [{ id: later }, { id: displaced }] : [{ id: later }]);
  expect((await git.refresh()).status).toBe(200);
  expect(await b.claim(0)).toMatchObject({ status: 409, json: { code: 'backing-off' } });
  await setClock(start + 2 * minute);
  expect((await git.refresh()).status).toBe(200);
  const reconciled = await b.claim(0);
  expect(reconciled).toMatchObject({ status: 200, json: { legs: ['reconcile'] } });
  if (failed) {
    const id = reconciled.json.claim_id;
    expect((await advance('vm-b', b.secret, id, { leg: 'reconcile' })).status).toBe(200);
    if (displacedEnd === 'failed-advance') {
      const chain = () => advance('vm-b', b.secret, id, { reached: 'filed', leg: 'implement' });
      expect(await chain()).toMatchObject({ status: 409, json: { code: 'backing-off' } });
      expect(await queued()).toEqual([{ next_leg: 'reconcile' }]);
      await setClock(start + 5 * minute + 10_000);
      expect((await beat('vm-b', b.secret, { concurrency: 20 })).status).toBe(200);
      expect(await chain()).toMatchObject({ status: 200 });
      expect(await queued()).toEqual([{ next_leg: 'implement' }]);
      return;
    }
    expect((await endClaim('vm-b', b.secret, id, { end_reason: 'done', reached: 'filed', next: 'implement' })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    expect(await b.claim(0)).toMatchObject({ status: 409, json: { code: 'backing-off' } });
    await setClock(start + 5 * minute + 10_000);
    expect((await beat('vm-b', b.secret, { concurrency: 20 })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    expect(await b.claim(0)).toMatchObject({ status: 200, json: { legs: ['implement'] } });
  }
});

it.each([false, true])('attributes from qualifying ends, not admission or detection time (short window: %s)', async (short) => {
  await faultBoard(5);
  if (short) await seedRunnerFaultPolicy({ tickets: 3, window_s: 120 });
  const a = await runner('vm-a');
  const [first, second, third, late] = await take(a, 0, 1, 2, 3);
  await a.fail(first);
  await a.fail(second);
  await setClock(start + (short ? 110_000 : 0));
  await a.fail(third);
  await setClock(start + (short ? 130_000 : 6 * minute));
  await a.fail(late);
  expect(await rows('SELECT failed_attempt FROM claims WHERE id = ?', late)).toEqual([{ failed_attempt: short ? 1 : 0 }]);
  if (!short) await take(a, 4); // Attribution did not extend admission.
  else expect(await a.claim()).toMatchObject({ status: 409, json: { code: 'runner-backing-off' } });
});

it('keeps pending failures across an unrelated leg outcome', async () => {
  await faultBoard(5);
  const a = await runner('vm-a');
  const [first, second, third, healthy] = await take(a, 0, 1, 2, 3);
  expect((await advance('vm-a', a.secret, healthy, { leg: 'implement' })).status).toBe(200);
  await a.fail(first);
  await a.fail(second);
  expect((await endClaim('vm-a', a.secret, healthy, { end_reason: 'suspended:pr-open' })).status).toBe(200);
  await a.fail(third);
  expect(await notices()).toEqual([expect.objectContaining({ type: 'baton.runner-faulting' })]);
  expect(await rows('SELECT 1 FROM claims WHERE failed_attempt = 1')).toEqual([]);
});

it('keeps attributed failures eligible after an unrelated leg outcome', async () => {
  await faultBoard(7);
  const a = await runner('vm-a');
  // Acquire the two late failures first, so claim ID order disagrees with end order.
  const [late, secondLate, first, second, third, healthy] = await take(a, 3, 4, 0, 1, 2, 5);
  expect((await advance('vm-a', a.secret, healthy, { leg: 'implement' })).status).toBe(200);
  for (const id of [first, second, third]) await a.fail(id);
  expect(await notices()).toHaveLength(1);
  expect((await endClaim('vm-a', a.secret, healthy, { end_reason: 'suspended:pr-open' })).status).toBe(200);
  expect(await notices()).toEqual([]);
  await take(a, 6);
  await a.fail(late, transient, 'error.first-late');
  await a.fail(secondLate, transient, 'error.second-late');
  expect(await rows('SELECT 1 FROM claims WHERE failed_attempt = 1')).toEqual([]);
  expect(await a.claim()).toMatchObject({ status: 409, json: { code: 'runner-backing-off', until: start + faultWait(late) } });
  const open = await notices();
  expect(open.map((n) => n.type)).toEqual(['baton.runner-faulting']);
  expect(JSON.parse(open[0].detail_json)).toMatchObject({ burst: late, reasons: [
    { end_reason: transient, error_type: 'error.first-late', count: 1 },
    { end_reason: transient, error_type: 'error.second-late', count: 1 },
  ] });
});

it('does not resurrect a stale fleet cohort when the latest runner recovers', async () => {
  await faultBoard(11);
  const a = await runner('vm-a');
  const b = await runner('vm-b');
  for (const id of await take(a, 0, 1, 2)) await a.fail(id);
  for (const id of await take(b, 3, 4, 5)) await b.fail(id);
  expect((await notices()).filter((n) => n.type === 'baton.fleet-faulting')).toHaveLength(1);
  await setClock(start + 30 * minute);
  const c = await runner('mac');
  const [healthy, ...ids] = await take(c, 6, 7, 8, 9);
  expect((await advance('mac', c.secret, healthy, { leg: 'implement' })).status).toBe(200);
  for (const id of ids) await c.fail(id);
  expect((await notices()).filter((n) => n.type === 'baton.fleet-faulting')).toEqual([]);
  expect((await endClaim('mac', c.secret, healthy, { end_reason: 'suspended:pr-open' })).status).toBe(200);
  expect((await notices()).filter((n) => n.type === 'baton.fleet-faulting')).toEqual([]);
});

it('uses the newest end repository policy over distinct tickets across the key', async () => {
  await faultBoard(4);
  const token = await syncToken({ repository: 'immediately-run/baton', job_workflow_ref: 'immediately-run/baton/.github/workflows/baton-sync.yml@refs/heads/main' });
  const git = new Git(token).add('FAULT-0');
  expect((await git.post()).status).toBe(200);
  await seedRunnerFaultPolicy({ tickets: 4, window_s: 900 });
  const a = await runner('vm-a', ['docs', 'baton']);
  const [first, second] = await take(a, 0, 1);
  const third = await a.claim(0, 'baton');
  expect(third, JSON.stringify(third.json)).toMatchObject({ status: 200 });
  await a.fail(first);
  await a.fail(second);
  await a.fail(third.json.claim_id);
  expect(await rows('SELECT 1 FROM claims WHERE failed_attempt = 1')).toEqual([]);
  expect((await notices()).map((n) => n.type)).toEqual(['baton.runner-faulting', 'baton.runner-faulting']);
  expect(await a.claim(2)).toMatchObject({ status: 409, json: { code: 'runner-backing-off' } });
});
