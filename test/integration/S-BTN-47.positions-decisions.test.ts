// S-BTN-47 positions, course changes and the dead-ticket queue (BATON_SPEC §15, §4.7 R-BTN-81,
// R-BTN-85, §5.3 R-BTN-83, §6.4 R-BTN-78; R3-1257), on both hosts — the half R3-1257 builds. The holder's
// provisional position, the owner's re-route and the discrepancies they log are B-38's half.
// In `docs`: a human pushes work with no marker; the course adds a `squash-merge` leg out of
// `reviewed`, and later removes `adjudicate` while a ticket is queued for it; a ticket's retries
// are spent (a `cannot-finish:spec` end holds it at once), and another's queued leg waits 72 hours.
// Must hold: the unmarked work is posted `inferred` and recorded as `git-moved`; tickets queued
// for `merge` keep it; the ticket queued for the removed leg waits on `course-changed` under Needs
// you; Baton raises `baton:retries` and `baton:stalled` (the latter only for a leg posted waiting
// 72 hours, closing by itself when posted ready), each blocking its ticket with an `owner` notice,
// listed by `blocked?on=decision:baton:*`; a posted `baton:x` is dropped; and `baton owner resolve
// … retry` clears one and unblocks the ticket.
import { describe, it, expect, beforeEach } from 'vitest';
import { Git, adminSession, course, cutover, keyCall, observe, placed, rows, seedPreUpgradeExhaustion, setAdminKeys, setClock, tick } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { grantedRunner, signed } from '../lib/fleet';
import { postSession } from '../lib/needsYouFixture';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const MIN = 60_000;
const H = 60 * MIN;
const REVIEWED: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];

let admin: TestKey;
let owner: TestKey;
let cli: TestKey;
let git: Git;

const queued = (local: string) => rows<{ next_leg: string | null; next_source: string }>('SELECT next_leg, next_source FROM ticket_stations WHERE ticket_id = ?', `docs:${local}`);
const nextLegs = (local: string) => rows<{ leg: string; state: string; waiting_on: string | null }>('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', `docs:${local}`);
const history = async (local: string, as: TestKey = owner) => (await signed(as, `/v1/repositories/docs/tickets/${local}/history`, { method: 'GET' })).json;
const decisions = (local: string) => rows<{ decision_id: string; source: string }>('SELECT decision_id, source FROM ticket_decisions WHERE ticket_id = ? ORDER BY decision_id', `docs:${local}`);
const needsYou = async () => ((await keyCall(admin, '/v1/admin/state')).json as { needs_you: Record<string, unknown[]> }).needs_you;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  cli = await makeKey('ssh-ed25519', 'owner-cli');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(owner, '/v1/owner/docs/couriers', { public_key: cli.publicKey, asks: ['owner'] })).status).toBe(200);
  git = new Git()
    .add('A', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]))
    .add('M', {}, placed('reviewed', REVIEWED, [['merge', 'ready']], { bars: { merge: ['family:glm'] } }))
    .add('J', {}, placed('reviewed', REVIEWED, [['adjudicate', 'ready']]))
    .add('R')
    .add('S', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'ci']]));
  expect((await git.post()).status).toBe(200);
  await cutover(T0);
});

describe('S-BTN-47 positions, course changes and the dead-ticket queue', () => {
  async function start(w: Awaited<ReturnType<typeof grantedRunner>>, id: string, leg: string, request: string, targeted = true) {
    const c = await w.call('/v1/runner/claim', { request_id: request, ...(targeted ? { ticket_id: `docs:${id}` } : {}) });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.ticket_id).toBe(`docs:${id}`);
    const path = `/v1/runner/claims/${c.json.claim_id}`;
    expect((await w.call(`${path}/advance`, { leg })).status).toBe(200);
    return path;
  }

  async function fail(w: Awaited<ReturnType<typeof grantedRunner>>, id: string, leg: string, request: string, kind = 'transient') {
    const path = await start(w, id, leg, request);
    expect((await w.call(`${path}/end`, { end_reason: `released:cannot-finish:${kind}` })).status).toBe(200);
  }

  it.each(['new hold', 'pre-upgrade hold with pruned events'])('an exhausted leg retries once at the configured age: %s', async (hold) => {
    for (const id of ['A', 'M', 'J', 'S']) git.close(id, 'done');
    expect((await git.post()).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/settings', { retry: { backoff_ms: [MIN], max_failed: 1 }, exhausted_retry_s: 120 }, 'PUT')).status).toBe(200);
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'initial-failure');
    if (hold !== 'new hold') await seedPreUpgradeExhaustion('docs:R', true);
    expect((await git.refresh()).status).toBe(200);
    await setClock(T0 + MIN);
    expect((await keyCall(owner, '/v1/owner/docs/overrides/R', { expedite: true })).status).toBe(200);
    await setClock(T0 + 2 * MIN - 1);
    await tick();
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1 }]);
    await setClock(T0 + 2 * MIN);
    await tick();
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 0 }]);
    expect(await decisions('R')).toHaveLength(1);
    const path = await start(w, 'R', 'implement', 'automatic-retry', false);
    expect((await w.call(`${path}/end`, { end_reason: 'released:cannot-finish:transient' })).status).toBe(200);
    await setClock(T0 + 24 * H);
    await tick();
    expect(await rows(`SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1, hold_reason: 'attempts-exhausted' }]);
    expect(await decisions('R')).toHaveLength(1);
    expect(await rows(`SELECT seq FROM events WHERE json_extract(detail_json, '$.reason') = 'exhausted-retry'`)).toHaveLength(1);
  });

  it.each([
    ['failure', 'after', 'new hold'], ['success', 'after', 'new hold'],
    ['failure', 'before', 'new hold'], ['failure', 'before', 'pre-upgrade hold'],
    ['failure', 'before', 'pre-upgrade hold with pruned events'],
    ['failure', 'before', 'pre-upgrade hold with pruned events and unchanged ticket id'],
    ['failure', 'before', 'pre-upgrade hold with pruned events and first rename before upgrade'],
  ])('carries exhaustion through successive leg renames: %s, renames %s alarm, %s', async (outcome, timing, hold) => {
    for (const id of ['A', 'M', 'J', 'S']) git.close(id, 'done');
    expect((await git.post()).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/settings', { retry: { backoff_ms: [MIN], max_failed: 2 }, exhausted_retry_s: 120 }, 'PUT')).status).toBe(200);
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'first-failure');
    await setClock(T0 + MIN);
    expect((await git.refresh()).status).toBe(200);
    await fail(w, 'R', 'implement', 'exhaustion');
    const { implement, ...legs } = roadmapPr.legs;
    const renameToBuild = async (id: string) => {
      git.registry = [course(4, 3, { course: { ...roadmapPr, start_leg: 'build', legs: { ...legs, build: { ...implement, renamed_from: 'implement' } } } })];
      git.place(id, placed('filed', [], [['build', 'ready']]));
      const renamed = await git.post();
      expect(renamed.status).toBe(200);
      expect(renamed).not.toHaveProperty('courses_refused');
    };
    const renamedBeforeUpgrade = hold.includes('first rename before upgrade');
    if (renamedBeforeUpgrade) await renameToBuild('R');
    if (hold !== 'new hold') await seedPreUpgradeExhaustion('docs:R', hold.includes('pruned events'));
    await setClock(T0 + 2 * MIN);
    const id = hold.includes('unchanged ticket id') ? 'R' : 'R2';
    const ticket = `docs:${id}`;
    if (id !== 'R') {
      const oldPath = git.tickets.get('R')?.path;
      git.tickets.delete('R');
      delete git.stations.R;
      git.add(id, { path: oldPath }, placed('filed', [], [[renamedBeforeUpgrade ? 'build' : 'implement', 'ready']]));
      const renumbered = renamedBeforeUpgrade ? await git.refresh() : await git.post();
      expect(renumbered).toMatchObject({ status: 200, renumbered: [expect.objectContaining({ from: 'R', to: id })] });
      expect(await decisions('R')).toEqual([]);
    }
    const preview = await keyCall(owner, '/v1/owner/docs/resolve', { decision: 'baton:retries', answer: 'retry', dry_run: true });
    expect(preview.json.tickets).toEqual([{ ticket_id: ticket, station: 'filed', opened_at: T0 + MIN }]);
    const alarm = async () => {
      await setClock(T0 + 3 * MIN - 1);
      await tick();
      expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = ?`, ticket)).toEqual([{ hold: 1 }]);
      await setClock(T0 + 3 * MIN);
      await tick();
      expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = ?`, ticket)).toEqual([{ hold: 0 }]);
    };
    if (timing === 'after') await alarm();

    if (!renamedBeforeUpgrade) await renameToBuild(id);
    git.registry = [course(5, 3, { course: { ...roadmapPr, start_leg: 'deliver', legs: { ...legs, deliver: { ...implement, renamed_from: 'build' } } } })];
    git.place(id, placed('filed', [], [['deliver', 'ready']]));
    const renamedAgain = await git.post();
    expect(renamedAgain.status).toBe(200);
    expect(renamedAgain).not.toHaveProperty('courses_refused');
    if (timing === 'before') await alarm();
    const path = await start(w, id, 'deliver', 'renamed-retry', false);
    if (outcome === 'failure') {
      expect((await w.call(`${path}/end`, { end_reason: 'released:cannot-finish:transient' })).status).toBe(200);
      expect(await rows(`SELECT hold_reason FROM ticket_overrides WHERE ticket_id = ?`, ticket)).toEqual([{ hold_reason: 'attempts-exhausted' }]);
      expect(await decisions(id)).toHaveLength(1);
    } else {
      expect((await w.call(`${path}/advance`, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
      expect(await decisions(id)).toEqual([]);
    }
  });

  it('bulk retry answers the retry decision without touching an open contract decision or hold', async () => {
    expect((await keyCall(owner, '/v1/owner/docs/settings', { retry: { backoff_ms: [MIN], max_failed: 1 }, exhausted_retry_s: 120 }, 'PUT')).status).toBe(200);
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'initial-failure');
    expect((await git.refresh()).status).toBe(200);
    await setClock(T0 + 2 * MIN);
    await tick();
    await fail(w, 'R', 'implement', 'contract-retry', 'contract-input');
    expect(await decisions('R')).toHaveLength(2);
    const batch = await keyCall(owner, '/v1/owner/docs/resolve', { decision: 'baton:retries', answer: 'retry' });
    expect(batch.status).toBe(200);
    expect(await decisions('R')).toEqual([{ decision_id: 'baton.contract', source: 'baton' }]);
    expect(await rows(`SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1, hold_reason: 'non-retryable:contract-input' }]);
  });

  it('S-BTN-47: a source closure or end station settles Baton holds but never an owner hold', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'fail-closed', 'spec');
    await fail(w, 'A', 'review', 'fail-end', 'spec');
    expect((await keyCall(owner, '/v1/owner/docs/overrides/J', { hold: true })).status).toBe(200);
    git.close('R', 'withdrawn');
    git.close('J', 'done');
    git.place('A', placed('merged', [...REVIEWED, ['merge', 'merged']], []));
    expect((await git.post()).status).toBe(200);
    expect(await rows(`SELECT ticket_id, hold, hold_reason FROM ticket_overrides ORDER BY ticket_id`)).toEqual([
      { ticket_id: 'docs:A', hold: 0, hold_reason: null },
      { ticket_id: 'docs:J', hold: 1, hold_reason: 'owner' },
      { ticket_id: 'docs:R', hold: 0, hold_reason: null },
    ]);
    expect(await decisions('A')).toEqual([]);
    expect(await decisions('R')).toEqual([]);
    expect(await rows(`SELECT ticket_id FROM events WHERE json_extract(detail_json, '$.reason') = 'snapshot-closed'
      AND json_extract(detail_json, '$.sha') IS NOT NULL AND json_extract(detail_json, '$.observation') > 0 ORDER BY ticket_id`)).toEqual([{ ticket_id: 'docs:A' }, { ticket_id: 'docs:R' }]);
  });

  it('does not attribute a refused force post closure to a later accepted snapshot that omits the ticket', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'fail-omitted', 'spec');
    git.tickets.delete('R');
    delete git.stations.R;
    expect((await git.post()).status).toBe(200);
    const closure = [{ id: 'R', as: 'withdrawn' }];
    expect(await git.post({ force: true, closed: closure })).toMatchObject({ status: 409, code: 'snapshot-rejected' });
    expect(await rows(`SELECT closed_as FROM closed_tickets WHERE ticket_id = 'docs:R'`)).toEqual([{ closed_as: 'withdrawn' }]);
    expect((await git.post()).status).toBe(200);
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1 }]);
    expect((await git.post({ closed: closure })).status).toBe(200);
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 0 }]);
    expect(await rows(`SELECT json_extract(detail_json, '$.sha') AS sha FROM events WHERE ticket_id = 'docs:R'
      AND json_extract(detail_json, '$.reason') = 'snapshot-closed'`)).toEqual([{ sha: git.head }]);
  });

  it.each(['new head', 'refresh', 'deferred'])('settles an automatic retry after a terminal fact arrival: %s', async (post) => {
    git.registry = [course(4, 3, { course: { ...roadmapPr, legs: {
      ...roadmapPr.legs, 'merged-by-hand': { from: ['filed'], to: 'merged', arrives: { fact: 'pr-merged' } },
    } } })];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect((await keyCall(owner, '/v1/owner/docs/settings', { retry: { backoff_ms: [MIN], max_failed: 1 }, exhausted_retry_s: 120 }, 'PUT')).status).toBe(200);
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'fail-before-fact');
    const alarm = async () => {
      await setClock(T0 + 2 * MIN);
      await tick();
    };
    if (post !== 'deferred') await alarm();
    expect(await decisions('R')).toHaveLength(1);
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: post === 'deferred' ? 1 : 0 }]);

    const ref = 'a'.repeat(40);
    git.place('R', placed('filed', [], [['implement', 'ready']]));
    const fact = { type: 'std:arrival@1', ticket: 'R', ref, value: { leg: 'merged-by-hand', reached: 'merged' } };
    expect(await git.refresh({ attestations: [{ ...fact, value: { ...fact.value, leg: 'not-a-leg' } }] })).toMatchObject({ status: 200 });
    expect(await decisions('R')).toHaveLength(1);
    const read = { attestations: [fact] };
    expect(await (post === 'refresh' ? git.refresh(read) : git.post(read))).toMatchObject({ status: 200 });
    if (post === 'deferred') {
      expect(await rows(`SELECT ref FROM pending_fact_arrivals WHERE ticket_id = 'docs:R'`)).toEqual([{ ref }]);
      expect(await decisions('R')).toHaveLength(1);
      await alarm();
      expect(await rows(`SELECT ref FROM pending_fact_arrivals WHERE ticket_id = 'docs:R'`)).toEqual([]);
      expect(await rows(`SELECT seq FROM events WHERE ticket_id = 'docs:R' AND json_extract(detail_json, '$.reason') = 'snapshot-closed'`)).toEqual([]);
    }
    expect(await rows(`SELECT station, next_leg FROM ticket_stations WHERE ticket_id = 'docs:R'`)).toEqual([{ station: 'merged', next_leg: null }]);
    expect(await decisions('R')).toEqual([]);
    expect(await rows(`SELECT exhausted_retry_position FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ exhausted_retry_position: null }]);
  });

  it('S-BTN-47: dry run lists the matching decisions and one owner request answers the batch', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'fail-batch-r', 'spec');
    await setClock(T0 + MIN);
    await fail(w, 'A', 'review', 'fail-batch-a', 'spec');
    const path = '/v1/owner/docs/resolve';
    const body = { decision: 'baton:retries', answer: 'retry' };
    expect((await keyCall(cli, path, body)).status).toBeGreaterThanOrEqual(400);
    expect((await keyCall(owner, path, { ...body, since: '2026-02-30T00:00:00Z' })).json.code).toBe('invalid-params');
    const preview = await keyCall(owner, path, { ...body, station: 'pr-open', since: new Date(T0 + MIN).toISOString(), dry_run: true });
    expect(preview.status).toBe(200);
    expect(preview.json.tickets).toEqual([{ ticket_id: 'docs:A', station: 'pr-open', opened_at: T0 + MIN }]);
    expect(await decisions('A')).toHaveLength(1);
    expect(await decisions('R')).toHaveLength(1);
    const batch = await keyCall(owner, path, body);
    expect(batch.status).toBe(200);
    expect(batch.json.tickets.map((t: { ticket_id: string }) => t.ticket_id)).toEqual(['docs:A', 'docs:R']);
    expect(await decisions('A')).toEqual([]);
    expect(await decisions('R')).toEqual([]);
    expect(await rows(`SELECT seq FROM events WHERE json_extract(detail_json, '$.act') = 'resolve-all'`)).toHaveLength(1);
  });

  it('previews and confirms a dashboard batch without allowing credentials across key routes', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    await fail(w, 'R', 'implement', 'fail-dashboard-batch', 'spec');
    const cookie = await adminSession(admin);
    const ui = '/v1/ui/repositories/docs/resolve';
    const adminPath = '/v1/admin/repositories/docs/resolve';
    const ownerPath = '/v1/owner/docs/resolve';
    const body = { decision: 'baton:retries', answer: 'park' };
    expect((await keyCall(admin, ownerPath, body)).json.code).toBe('forbidden');
    expect((await keyCall(owner, adminPath, body)).json.code).toBe('forbidden');
    const adminPreview = await keyCall(admin, adminPath, { ...body, dry_run: true });
    expect(adminPreview.status).toBe(200);
    expect(adminPreview.json.tickets).toHaveLength(1);
    const preview = await postSession(cookie, ui, { ...body, dry_run: true });
    expect(preview.status).toBe(200);
    expect(preview.json.tickets).toEqual(adminPreview.json.tickets);
    expect((await postSession(cookie, ui, body)).json.code).toBe('confirm-required');
    expect(await decisions('R')).toHaveLength(1);
    expect((await postSession(cookie, ui, { ...body, confirm: true })).status).toBe(200);
    expect(await decisions('R')).toEqual([]);
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1 }]);
  });

  it('work git shows without a marker is posted inferred and recorded as git moving the ticket', async () => {
    await setClock(T0 + MIN);
    git.place('A', placed('reviewed', REVIEWED, [['merge', 'ready']], { next_source: 'inferred' }));
    expect((await git.post()).status).toBe(200);
    expect(await queued('A')).toEqual([{ next_leg: 'merge', next_source: 'inferred' }]);
    expect((await history('A')).rows).toEqual([expect.objectContaining({
      kind: 'git-moved', reached: 'reviewed', next_leg: 'merge', at: T0 + MIN,
      detail: { from: 'pr-open', to: 'reviewed', path: REVIEWED.map(([leg, reached]) => ({ leg, reached })), observation: expect.any(Number), next_source: 'inferred' },
    })]);
  });

  it('a leg added later changes no queued leg; a removed queued leg waits on course-changed under Needs you', async () => {
    // The course adds squash-merge out of `reviewed`: M stays queued for merge.
    const ADDED = { ...roadmapPr, legs: { ...roadmapPr.legs, 'squash-merge': { from: ['reviewed'], to: 'merged' } } };
    git.registry = [course(4, 3, { course: ADDED })];
    expect((await git.post()).status).toBe(200);
    expect(await queued('M')).toEqual([{ next_leg: 'merge', next_source: 'marker' }]);
    expect(await nextLegs('M')).toEqual([{ leg: 'merge', state: 'ready', waiting_on: null }]);

    // It then removes adjudicate (and the station it reaches) while J is queued for it. The file is
    // accepted, J's queued leg waits on course-changed — the snapshot posting it ready is not refused
    // and does not override the wait — and Needs you lists it.
    await setClock(T0 + 2 * MIN);
    const { adjudicate: _a, ...legs } = ADDED.legs;
    const { adjudicated: _s, ...stations } = ADDED.stations;
    const REMOVED = { ...ADDED, stations, legs: { ...legs, merge: { ...legs.merge, from: ['reviewed'] } } };
    git.registry = [course(5, 5, { course: REMOVED })];
    expect((await git.post()).status).toBe(200);
    expect(await queued('J')).toEqual([{ next_leg: 'adjudicate', next_source: 'marker' }]);
    expect(await nextLegs('J')).toEqual([{ leg: 'adjudicate', state: 'waiting', waiting_on: 'course-changed' }]);
    expect(await rows(`SELECT kind FROM events WHERE ticket_id = 'docs:J' AND kind = 'off-graph'`)).toEqual([]);
    expect((await needsYou()).course_changed).toEqual([{ ticket_id: 'docs:J', leg: 'adjudicate', waiting_since: T0 + 2 * MIN }]);
    // A runner is never offered it.
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    expect((await w.call('/v1/runner/claim', { request_id: 'req-claim-j', ticket_id: 'docs:J' })).status).toBe(409);
    // The sync's own fix — git posts J at reviewed queued for merge — clears the wait.
    git.place('J', placed('reviewed', REVIEWED, [['merge', 'ready']], { bars: { merge: ['family:glm'] } }));
    expect((await git.post()).status).toBe(200);
    expect(await nextLegs('J')).toEqual([{ leg: 'merge', state: 'ready', waiting_on: null }]);
    expect((await needsYou()).course_changed).toEqual([]);
  });

  it('retries spent raise baton:retries with an owner notice; a posted baton: id is dropped; resolve retry unblocks', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    const c = await w.call('/v1/runner/claim', { request_id: 'req-claim-r', ticket_id: 'docs:R' });
    expect(c.status).toBe(200);
    expect((await w.call('/v1/runner/claims/' + c.json.claim_id + '/advance', { leg: 'implement' })).status).toBe(200);
    // `cannot-finish:spec` is non-retryable: the ticket is held at once and the hold is put to the owner.
    expect((await w.call(`/v1/runner/claims/${c.json.claim_id}/end`, { end_reason: 'released:cannot-finish:spec' })).status).toBe(200);
    expect(await rows(`SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 1, hold_reason: 'non-retryable:spec' }]);
    expect(await decisions('R')).toEqual([{ decision_id: 'baton:retries', source: 'baton' }]);
    expect(await rows(`SELECT credential_id, ref, state FROM notices WHERE ticket_id = 'docs:R'`)).toEqual([{ credential_id: cli.fingerprint, ref: 'baton:retries', state: 'queued' }]);
    const deadQueue = (await signed(owner, `/v1/repositories/docs/blocked?on=${encodeURIComponent('decision:*')}`, { method: 'GET' })).json;
    expect(deadQueue.tickets.map((t: { ticket_id: string }) => t.ticket_id)).toEqual(['docs:R']);
    // The history, newest first: the run, its end, the decision and the block it put on the ticket.
    expect((await history('R')).rows.map((r: { kind: string }) => r.kind)).toEqual(['blocked', 'decision-opened', 'leg-abandoned', 'leg-started']);
    expect((await history('R')).rows[2]).toMatchObject({ kind: 'leg-abandoned', leg: 'implement', run: 1, claim_id: c.json.claim_id, detail: { end_reason: 'released:cannot-finish:spec' } });

    // A sync posting a decision under Baton's reserved prefix has it dropped; Baton's own stays.
    git.place('R', placed('filed', [], [['implement', 'ready']], { decisions: [{ id: 'baton:x', asks: 'owner' }] }));
    expect(((await git.post()) as { dropped?: string[] }).dropped).toEqual(['docs:R:decision:baton:x']);
    expect(await decisions('R')).toEqual([{ decision_id: 'baton:retries', source: 'baton' }]);

    // The owner answers retry: the hold lifts, the decision and its notice close, the ticket unblocks.
    await setClock(T0 + 5 * MIN);
    const r = await keyCall(owner, '/v1/owner/docs/tickets/docs%3AR/resolve', { decision: 'baton:retries', answer: 'retry' });
    expect(r).toMatchObject({ status: 200, json: { ok: true } });
    expect(await rows(`SELECT hold FROM ticket_overrides WHERE ticket_id = 'docs:R'`)).toEqual([{ hold: 0 }]);
    expect(await decisions('R')).toEqual([]);
    expect(await rows(`SELECT state FROM notices WHERE ticket_id = 'docs:R'`)).toEqual([{ state: 'closed' }]);
    const unblocked = await rows<{ detail_json: string }>(`SELECT detail_json FROM events WHERE ticket_id = 'docs:R' AND kind = 'unblocked'`);
    expect(unblocked.map((e) => JSON.parse(e.detail_json))).toEqual([{ ticket: 'docs:R', cleared: [expect.objectContaining({ kind: 'decision', ref: 'baton:retries' })] }]);
    expect((await history('R')).rows[0]).toMatchObject({ kind: 'unblocked' });
    // Answered once: a second answer finds none.
    expect((await keyCall(owner, '/v1/owner/docs/tickets/docs%3AR/resolve', { decision: 'baton:retries', answer: 'retry' })).json.code).toBe('not-found');
  });

  it('a queued leg posted waiting for 72 hours raises baton:stalled, which closes when it is posted ready', async () => {
    // S's review waits on ci from T0; 72 hours on, the alarm raises baton:stalled.
    await setClock(T0 + 72 * H - MIN);
    await tick();
    expect(await decisions('S')).toEqual([]);
    await setClock(T0 + 72 * H);
    await tick();
    expect(await decisions('S')).toEqual([{ decision_id: 'baton:stalled', source: 'baton' }]);
    expect(await rows(`SELECT ref FROM notices WHERE ticket_id = 'docs:S' AND state = 'queued'`)).toEqual([{ ref: 'baton:stalled' }]);
    expect((await signed(owner, `/v1/repositories/docs/blocked?on=${encodeURIComponent('decision:baton:stalled')}`, { method: 'GET' })).json.tickets
      .map((t: { ticket_id: string }) => t.ticket_id)).toEqual(['docs:S']);
    // A wait Baton stores itself raises none: J's course-changed (from the previous case) is not here,
    // and a ticket an owner holds is skipped — covered in the unit tests.
    git.place('S', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await git.post()).status).toBe(200);
    expect(await decisions('S')).toEqual([]);
    expect(await rows(`SELECT state FROM notices WHERE ticket_id = 'docs:S'`)).toEqual([{ state: 'closed' }]);
  });

  // B-110 round 1 (findings 3, 5, 6, 16): a decision the sync posts is answered through Baton's
  // owner route — the way Baton's own decisions are — never by a line in git; the answer is one
  // of the decision's options and carries that option's grant in its own transaction (the
  // owner, 2026-11-03, "The answer carries the grant"), each leg its own key. S-BTN-17's run
  // limit, with the grants: an advance refused without a grant, accepted with one, refused again
  // once the grant is spent.
  it('a posted decision is answered with baton owner resolve, its option\'s grant lifting max_runs by exactly what it says, leg by leg', async () => {
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    const c = await w.call('/v1/runner/claim', { request_id: 'req-claim-a', ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    const adv = (body: Record<string, unknown>) => w.call(`/v1/runner/claims/${c.json.claim_id}/advance`, body);
    // review, fix, review, fix, review: three reviews, two fixes — both legs at their max_runs.
    expect((await adv({ leg: 'review' })).status).toBe(200);
    for (let i = 0; i < 2; i++) {
      expect((await adv({ reached: 'reviewed', leg: 'fix' })).status).toBe(200);
      expect((await adv({ reached: 'fixed', leg: 'review' })).status).toBe(200);
    }
    expect((await adv({ reached: 'reviewed', leg: 'fix' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'max-runs' });

    // The sync posts two decisions on A, each with its options and what each option grants.
    const path: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed']];
    const rounds = { id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', url: 'https://github.com/immediately-run/docs/pull/7', question: '3 failed reviews — manual review or start a 4th round?',
      options: [{ id: 'merge' }, { id: 'owner' }, { id: 'round', grants: { leg: 'review', runs: 1 } }] };
    const fixes = (id: string) => ({ id, asks: 'owner', options: [{ id: 'yes', grants: { leg: 'fix', runs: 1 } }, { id: 'no' }] });
    git.place('A', placed('reviewed', path, [['adjudicate', 'waiting', 'owner']], { decisions: [rounds, fixes('more-fix-1')] }));
    expect((await git.post()).status).toBe(200);
    expect(await rows(`SELECT decision_id, question, options_json FROM ticket_decisions WHERE ticket_id = 'docs:A' ORDER BY decision_id`)).toEqual([
      { decision_id: 'more-fix-1', question: null, options_json: JSON.stringify(fixes('more-fix-1').options) },
      { decision_id: 'review-rounds-3', question: rounds.question, options_json: JSON.stringify(rounds.options) },
    ]);
    // The courier's view carries the question and the options it may answer, each with its
    // COMPUTED action (B-133): what the answer does, beside the packet's words.
    const view = (await signed(cli, '/v1/courier/decisions', { method: 'GET' })).json;
    expect(view.decisions.find((d: { decision: { id: string } }) => d.decision.id === 'review-rounds-3').decision).toEqual({
      id: 'review-rounds-3', asks: 'owner', url: rounds.url, question: rounds.question,
      options: [
        { id: 'merge', action: 'records this answer, closes the decision and its notices, and unblocks the ticket' },
        { id: 'owner', action: 'records this answer, closes the decision and its notices, and unblocks the ticket' },
        { id: 'round', action: 'records this answer, closes the decision and its notices, and unblocks the ticket, granting the leg ‘review’ 1 more run beyond the course’s max_runs' },
      ],
    });

    const resolve = (decision: string, answer: string, as: TestKey = owner) => keyCall(as, '/v1/owner/docs/tickets/A/resolve', { decision, answer });
    // An answer the decision does not offer, and a decision not open, are refused; a key that
    // owns nothing here is refused before anything is read.
    expect((await resolve('more-fix-1', 'maybe')).json).toMatchObject({ code: 'invalid-params' });
    expect((await resolve('no-such-decision', 'yes')).json).toMatchObject({ code: 'not-found' });
    expect((await resolve('more-fix-1', 'yes', cli)).status).toBe(401); // a courier key is no owner's
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:A'`)).toEqual([]);

    // The owner's answer: one more fix, granted by the answer itself — no separate grant step.
    await setClock(T0 + MIN);
    expect(await resolve('more-fix-1', 'yes')).toMatchObject({ status: 200, json: { ok: true } });
    expect(await rows(`SELECT decision_id, answer, answered_by, answered_at FROM decision_answers WHERE ticket_id = 'docs:A'`)).toEqual([
      { decision_id: 'more-fix-1', answer: 'yes', answered_by: owner.fingerprint, answered_at: T0 + MIN },
    ]);
    expect((await decisions('A')).map((d) => d.decision_id)).toEqual(['review-rounds-3']);
    expect((await resolve('more-fix-1', 'yes')).json.code).toBe('not-found'); // answered once
    expect((await adv({ reached: 'reviewed', leg: 'fix' })).status).toBe(200); // the third fix, granted
    // The fourth review is past review's max_runs with no grant of its own: refused.
    expect((await adv({ reached: 'fixed', leg: 'review' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'max-runs' });
    // The owner's `round`: exactly one more review, beside the fix grant — neither resets the other.
    expect((await resolve('review-rounds-3', 'round')).status).toBe(200);
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:A'`)).toEqual([{ runs_json: JSON.stringify({ fix: 1, review: 1 }) }]);
    expect((await adv({ reached: 'fixed', leg: 'review' })).status).toBe(200); // the fourth review
    // A re-post of an answered decision opens nothing again.
    git.place('A', placed('reviewed', path, [['adjudicate', 'waiting', 'owner']], { decisions: [rounds, fixes('more-fix-1'), fixes('more-fix-2')] }));
    expect((await git.post()).status).toBe(200);
    expect((await decisions('A')).map((d) => d.decision_id)).toEqual(['more-fix-2']);
    expect((await resolve('more-fix-2', 'yes')).status).toBe(200);
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:A'`)).toEqual([{ runs_json: JSON.stringify({ fix: 2, review: 1 }) }]);
    expect((await adv({ reached: 'reviewed', leg: 'fix' })).status).toBe(200); // the fourth fix
    // The fifth review: the round the owner granted is spent, so it is refused.
    expect((await adv({ reached: 'fixed', leg: 'review' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'max-runs' });

    // The sync reads Baton's record with its observation number: the owner's answers, and the
    // legs claims finished with their evidence and nonce (what a run-tests marker is counted by).
    const o = await observe();
    expect(o.status).toBe(200);
    expect((o.json as unknown as { answers: unknown[] }).answers).toEqual(expect.arrayContaining([
      { ticket: 'A', decision: 'review-rounds-3', answer: 'round', answered_at: T0 + MIN },
      { ticket: 'A', decision: 'more-fix-1', answer: 'yes', answered_at: T0 + MIN },
    ]));
    expect((o.json as unknown as { legs: unknown[] }).legs).toEqual([]); // no leg here passed an evidence pointer
  });

  it('grants one new review when the corrected path already exceeds max_runs (B-419)', async () => {
    const path: [string, string][] = [['implement', 'pr-open'], ...Array.from({ length: 4 }, () => ['review', 'reviewed'] as [string, string])];
    const decision = { id: 'review-rounds-4', leg: 'adjudicate', asks: 'owner', options: [{ id: 'round', grants: { leg: 'review', runs: 1 } }] };
    expect((await git.place('A', placed('reviewed', path, [['adjudicate', 'waiting', 'owner']], { decisions: [decision] })).post()).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/tickets/A/resolve', { decision: decision.id, answer: 'round' })).status).toBe(200);
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:A'`)).toEqual([{ runs_json: '{"review":2}' }]);
    expect((await git.place('A', placed('fixed', [...path, ['fix', 'fixed']], [['review', 'ready']])).post()).status).toBe(200);
    const w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    const claim = await start(w, 'A', 'review', 'req-granted-fifth-review');
    expect((await w.call(`${claim}/advance`, { reached: 'reviewed', leg: 'fix' })).status).toBe(200);
    expect((await w.call(`${claim}/advance`, { reached: 'fixed', leg: 'review' })).json).toMatchObject({ rule_code: 'max-runs' });
  });
});
