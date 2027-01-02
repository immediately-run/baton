// S-BTN-459 — actual queue selections, lease transactions and reads on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import file from '../fixtures/courses/roadmap-pr/course.json';
import { adminSession, advance, beat, claimItem, course, cutover, endClaim, Git, grantRunnerConcurrency, ORIGIN, ownerCall, placed, recommended, register, rows, seedPosition, sessionCall, setAdminKeys, setClock, tick, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { postSession, readSession } from '../lib/needsYouFixture';

const open = placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]);
const reviewed = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready']]);
const fixed = placed('fixed', [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]);
const exit = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]);
const high = { high_watermark: 1 };
const pressure = () => rows('SELECT station, occupancy, paused FROM station_pressure ORDER BY station');
const diagnosis = () => withCore((c) => c.flow.diagnose('docs'));
const intake = () => withCore((c) => c.queues.intake('docs', 'roadmap-pr'));
const board = (stations: Record<string, unknown>, legs: Record<string, unknown> = {}) => {
  const git = new Git();
  git.registry = [course(3, 3, { course: { ...file, stations: { ...file.stations, ...stations }, legs: { ...file.legs, ...legs } } })];
  return git;
};

beforeEach(async () => {
  await setClock(Date.parse('2026-12-22T10:00:00Z'));
  await cutover();
});

describe('S-BTN-459 local admission and feedback', () => {
  it('external work keeps its position without occupying the station or blocking intake', async () => {
    const git = board({ 'pr-open': high });
    git.add('D', {}, open).add('A');
    expect((await git.postWithHistory(['D'])).status).toBe(200);
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const cookie = await adminSession(admin);
    const path = '/v1/repositories/docs/tickets/D/overrides';
    expect(await intake()).toBe('closed');
    const { reservation_id } = (await postSession(cookie, path, { execution: 'external', confirm: true })).json;
    expect(await intake()).toBe('open');
    const summary = await readSession(cookie, '/v1/repositories/docs/courses/roadmap-pr?summary=1');
    expect(summary.json.stations).toContainEqual(expect.objectContaining({ station: 'pr-open', occupancy: 0, paused: false }));
    expect((await postSession(cookie, path, { execution: 'factory', reservation_id })).status).toBe(200);
    expect(await intake()).toBe('closed');
  });

  it('lets a first-gate fix leave pr-open while reviewed is full', async () => {
    const git = board({ reviewed: high }, { fix: {
      from: ['reviewed', 'pr-open', 'fixed', 'adjudicated'], to: ['fixed', 'merged', 'reviewed'],
      pressure_returns: ['reviewed'], max_runs: 30,
    } });
    const red = placed('pr-open', [['implement', 'pr-open']], [['fix', 'ready']]);
    git.add('D', {}, exit).add('A', {}, red).add('R', {}, open);
    expect((await git.postWithHistory(['D', 'A', 'R'])).status).toBe(200);
    const w = await register('vm-a');
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:R' })).json).toMatchObject({ rule_code: 'station-pressure' });
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' })).json).toMatchObject({ ticket_id: 'docs:A' });
  });

  it('keeps final checks runnable when their other departure is full', async () => {
    const git = board({ 'pr-open': high }, { check: {
      from: ['pr-open', 'reviewed'], to: ['pr-open', 'reviewed', 'merged'],
      pressure_returns: ['pr-open', 'reviewed'], max_runs: 3, max_concurrency: 1,
    } });
    const final = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['check', 'ready']]);
    git.add('D', {}, open).add('A', {}, final).add('N');
    expect((await git.postWithHistory(['D', 'A'])).status).toBe(200);
    const w = await register('vm-a');
    expect(await intake()).toBe('closed');
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:N' })).json).toMatchObject({ rule_code: 'station-pressure' });
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' })).json).toMatchObject({ ticket_id: 'docs:A' });
  });

  it('finds the drain past 200 expedited paused filings', async () => {
    const git = board({ 'pr-open': high });
    git.add('D', {}, open);
    for (let i = 0; i < 201; i++) git.add(`N-${i}`, { expedite: true });
    expect((await git.postWithHistory(['D'])).status).toBe(200);
    const w = await register('vm-a');
    expect(await recommended(w.id, 1)).toEqual(['docs:D']);
    expect((await claimItem('vm-a', w.secret)).json.ticket_id).toBe('docs:D');
  });

  it('a self-loop reuses the source; a detached and reposted ticket keeps its admission', async () => {
    const git = board({ filed: high }, { implement: { ...file.legs.implement, to: ['filed', 'pr-open'], max_runs: 2 } });
    expect((await git.add('A').add('N').post()).status).toBe(200);
    const w = await register('vm-a');
    const id = (await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' })).json.claim_id;
    expect((await endClaim('vm-a', w.secret, id, { end_reason: 'released:requested' })).status).toBe(200);
    git.tickets.delete('A');
    delete git.stations.A;
    expect((await git.post()).status).toBe(200);
    expect(await intake()).toBe('open');
    expect((await git.add('A').post()).status).toBe(200);
    expect(await intake()).toBe('closed');
    expect(await recommended(w.id)).toEqual(['docs:A']);
  });

  it('propagates only as the next station fills; a departure remains possible', async () => {
    const git = board({ 'pr-open': high, reviewed: high }, { implement: { ...file.legs.implement, max_queue: 1 } });
    git.add('D', {}, exit).add('A').add('N', { expedite: true });
    expect((await git.postWithHistory(['D'])).status).toBe(200);
    const w = await register('vm-a');
    expect(await intake()).toBe('open');
    expect(await recommended(w.id)).toContain('docs:N');
    await seedPosition('docs:A', open);
    expect(await intake()).toBe('closed');
    expect(await recommended(w.id)).toEqual(['docs:D']);
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:N' })).json).toMatchObject({
      code: 'not-eligible', rule_code: 'station-pressure', class: 'capacity', flow: { stations: ['pr-open'] },
    });
    expect((await claimItem('vm-a', w.secret)).json.ticket_id).toBe('docs:D');
    expect((await diagnosis()).groups).toEqual([]);
  });

  it('keeps pending filings outside occupancy and a released first claim inside', async () => {
    const git = board({ filed: high });
    expect((await git.add('A').add('B').post()).status).toBe(200);
    const w = await register('vm-a');
    expect(await pressure()).toEqual([{ station: 'filed', occupancy: 0, paused: 0 }]);
    const c = (await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' })).json;
    expect(await intake()).toBe('closed');
    expect((await endClaim('vm-a', w.secret, c.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    expect(await recommended(w.id)).toEqual(['docs:A']);
    expect(await pressure()).toEqual([{ station: 'filed', occupancy: 1, paused: 1 }]);
  });

  it('accepts overshoot by authorized claims and retains a pause between watermarks', async () => {
    const git = board({ 'pr-open': { high_watermark: 2, low_watermark: 0 } });
    git.add('A').add('B').add('C', {}, open).add('N');
    expect((await git.postWithHistory(['C'])).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const x = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:A' })).json.claim_id;
    const y = (await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' })).json.claim_id;
    for (const [key, w, id] of [['vm-a', a, x], ['vm-b', b, y]] as const) {
      expect((await advance(key, w.secret, id, { leg: 'implement' })).status).toBe(200);
      expect((await advance(key, w.secret, id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
    }
    expect(await pressure()).toEqual([{ station: 'pr-open', occupancy: 3, paused: 1 }]);
    for (const [key, w, id] of [['vm-a', a, x], ['vm-b', b, y]] as const) {
      expect((await advance(key, w.secret, id, { reached: 'reviewed', leg: 'merge' })).status).toBe(200);
    }
    expect(await pressure()).toEqual([{ station: 'pr-open', occupancy: 1, paused: 1 }]);
    await seedPosition('docs:C', exit);
    expect(await intake()).toBe('open');
  });

  it('checks every potential outcome but keeps an unrelated selected entry open', async () => {
    const git = board({ reviewed: high }, {
      implement: { from: ['filed'], to: ['reviewed', 'pr-open'] },
      other: { from: ['filed'], to: 'pr-open' },
    });
    git.add('D', {}, exit).add('A').add('B', {}, placed('filed', [], [['other', 'ready']]));
    expect((await git.postWithHistory(['D', 'B'])).status).toBe(200);
    const w = await register('vm-a');
    expect(await intake()).toBe('open');
    expect(await recommended(w.id)).toContain('docs:B');
    expect(await recommended(w.id)).not.toContain('docs:A');
  });

  it('ignores another reconciliation source unless it is an outcome of this action', async () => {
    const git = board({ reviewed: high, fixed: high }, {
      reconcile: { from: ['pr-open', 'reviewed'], max_runs: 2, reconciles: { to: { fixed: 'review' } } },
    });
    git.add('D', {}, exit).add('A', {}, open);
    expect((await git.postWithHistory(['D', 'A'])).status).toBe(200);
    const check = () => withCore((c) => c.flow.check({ repository: 'docs', course: 'roadmap-pr', id: 'docs:A' }, 'reconcile') ?? null);
    expect(await check()).toBeNull();
    await seedPosition('docs:D', fixed);
    expect(await check()).toMatchObject({ code: 'station-pressure', stations: ['fixed'] });
  });
});

describe('S-BTN-459 hard leg concurrency', () => {
  it('does not lend an unstarted assignment to a new leg reusing the original name', async () => {
    const git = board({});
    git.add('X', {}, reviewed);
    expect((await git.postWithHistory(['X'])).status).toBe(200);
    const a = await register('vm-a');
    const id = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:X' })).json.claim_id;
    const { fix, ...others } = file.legs;
    git.registry = [course(4, 3, { course: { ...file, legs: { ...others, repair: { ...fix, renamed_from: 'fix' } } } })];
    expect((await git.post()).status).toBe(200);
    git.registry = [course(5, 3, { course: { ...file, legs: { ...others, amend: { ...fix, renamed_from: 'repair' },
      fix: { ...fix, max_concurrency: 1 } } } })];
    expect((await git.post()).status).toBe(200);
    expect((await advance('vm-a', a.secret, id, { leg: 'fix' })).json.rule_code).toBe('not-queued');
    // Neither the reused spelling nor a script absent from the pinned file can run.
    expect((await advance('vm-a', a.secret, id, { leg: 'amend' })).json.rule_code).toBe('off-graph');
    expect(await rows('SELECT slot_leg FROM claims WHERE id = ?', id)).toEqual([{ slot_leg: 'amend' }]);
    expect((await endClaim('vm-a', a.secret, id, { end_reason: 'released:course-changed' })).status).toBe(200);
  });

  it('counts an existing assignment through a rename and a newly imposed limit', async () => {
    const git = board({});
    git.add('X', {}, reviewed).add('Y', {}, reviewed);
    expect((await git.postWithHistory(['X', 'Y'])).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const id = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:X' })).json.claim_id;
    const { fix, ...others } = file.legs;
    git.registry = [course(4, 3, { course: { ...file, legs: { ...others, repair: { ...fix, renamed_from: 'fix', max_concurrency: 1 } } } })];
    expect((await git.post()).status).toBe(200);
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:Y' })).json).toMatchObject({
      rule_code: 'leg-full', flow: { leg: 'repair', slots_held: 1 },
    });
    expect((await advance('vm-a', a.secret, id, { leg: 'fix' })).status).toBe(200);
    git.registry = [course(5, 3, { course: { ...file, legs: { ...others, amend: { ...fix, renamed_from: 'repair', max_concurrency: 1 } } } })];
    expect((await git.post()).status).toBe(200);
    expect(await rows('SELECT slot_leg FROM claims WHERE id = ?', id)).toEqual([{ slot_leg: 'amend' }]);
    expect(await recommended(b.id)).toEqual([]);
  });

  it('shares a host limit across sessions while the second host can still take a slot', async () => {
    const git = board({}, { implement: { ...file.legs.implement, max_concurrency: 2, max_per_host: 1 } });
    expect((await git.add('A').add('B').add('C').post()).status).toBe(200);
    const a = await register('vm-a');
    const second = await register('vm-a', { session_name: 'second' });
    await grantRunnerConcurrency(a.id, 3);
    const b = await register('vm-b');
    const { claim_id } = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:A' })).json;
    expect((await advance('vm-a', a.secret, claim_id, { leg: 'implement' })).status).toBe(200);
    expect(await recommended(second.id)).toEqual([]);
    expect((await claimItem('vm-a', second.secret, { ticket_id: 'docs:B' })).json).toMatchObject({
      rule_code: 'leg-full', flow: { scope: 'host', max_concurrency: 1, slots_held: 1 },
    });
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' })).status).toBe(200);
    expect((await claimItem('vm-a', second.secret, { ticket_id: 'docs:C' })).json.flow).toMatchObject({ max_concurrency: 2, slots_held: 2 });
    expect((await advance('vm-a', a.secret, claim_id, { leg: 'review', reached: 'pr-open' })).status).toBe(200);
    expect(await recommended(second.id)).toEqual(['docs:C']);
    expect((await claimItem('vm-a', second.secret)).json.ticket_id).toBe('docs:C');
  });

  it('checks the destination host on a chain and keeps a reaped slot until fenced', async () => {
    const git = board({}, { review: { ...file.legs.review, max_concurrency: 2, max_per_host: 1 } });
    git.add('A').add('B', {}, fixed);
    expect((await git.postWithHistory(['B'])).status).toBe(200);
    const a = await register('vm-a');
    const second = await register('vm-a', { session_name: 'second' });
    await grantRunnerConcurrency(a.id, 3);
    const id = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:A' })).json.claim_id;
    expect((await advance('vm-a', a.secret, id, { leg: 'implement' })).status).toBe(200);
    const held = (await claimItem('vm-a', second.secret, { ticket_id: 'docs:B' })).json.claim_id;
    const chain = () => advance('vm-a', a.secret, id, { leg: 'review', reached: 'pr-open' });
    expect((await chain()).json.flow).toMatchObject({ scope: 'host' });
    const reap = await ownerCall(`/v1/ui/claims/${held}/reap`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ confirm: true }),
    });
    expect(await reap.json()).toMatchObject({ fence_pending: true });
    expect((await chain()).json.rule_code).toBe('leg-full');
    await beat('vm-a', second.secret, { session_name: 'second', fenced: [{ claim_id: held, terminated: true }] });
    expect((await chain()).status).toBe(200);
  });

  it('retains the assignment until the reaped runner is fenced', async () => {
    const git = board({}, { implement: { ...file.legs.implement, max_concurrency: 1 } });
    expect((await git.add('A').add('B').post()).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const { claim_id } = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:A' })).json;
    const reap = await ownerCall(`/v1/ui/claims/${claim_id}/reap`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ confirm: true }),
    });
    expect(await reap.json()).toMatchObject({ fence_pending: true });
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' })).json.rule_code).toBe('leg-full');
    await beat('vm-a', a.secret, { fenced: [{ claim_id, terminated: true }] });
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' })).status).toBe(200);
  });
  it('assigns the slot atomically at claim, keeps it at first advance, and transfers it on a chain', async () => {
    const git = board({}, { implement: { ...file.legs.implement, max_concurrency: 1 } });
    expect((await git.add('A').add('B').post()).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const contenders = [['vm-a', a, 'docs:A'], ['vm-b', b, 'docs:B']] as const;
    const results = await Promise.all(contenders.map(([key, w, ticket_id]) => claimItem(key, w.secret, { ticket_id })));
    expect(results.map((r) => r.status === 200).filter(Boolean)).toHaveLength(1);
    const index = results.findIndex((r) => r.status === 200);
    const [key, w] = contenders[index];
    const [, other, ticket] = contenders[1 - index];
    expect(results[1 - index].json).toMatchObject({ rule_code: 'leg-full', class: 'capacity', flow: { slots_held: 1, max_concurrency: 1 } });
    const id = results[index].json.claim_id;
    expect((await advance(key, w.secret, id, { leg: 'implement' })).status).toBe(200);
    expect(await recommended(other.id)).toEqual([]);
    expect((await advance(key, w.secret, id, { leg: 'review', reached: 'pr-open' })).status).toBe(200);
    expect(await recommended(other.id)).toEqual([ticket]);
  });

  it('shares a slot across sources and permits a finish after refusing a chain', async () => {
    const git = board({}, { review: { ...file.legs.review, max_concurrency: 1 } });
    git.add('A').add('B', {}, fixed);
    expect((await git.postWithHistory(['B'])).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const id = (await claimItem('vm-a', a.secret, { ticket_id: 'docs:A' })).json.claim_id;
    expect((await advance('vm-a', a.secret, id, { leg: 'implement' })).status).toBe(200);
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' })).status).toBe(200);
    expect((await advance('vm-a', a.secret, id, { leg: 'review', reached: 'pr-open' })).json.rule_code).toBe('leg-full');
    expect((await endClaim('vm-a', a.secret, id, { end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review' })).status).toBe(200);
    expect(await rows("SELECT station FROM ticket_stations WHERE ticket_id = 'docs:A'")).toEqual([{ station: 'pr-open' }]);
  });
});

describe('S-BTN-459 actual closed waits', () => {
  it('distinguishes a selected drain and in-flight work from a closed reentrant pair', async () => {
    const git = board({ reviewed: high, fixed: high });
    git.add('X', {}, exit).add('Y', {}, fixed).add('Z', {}, open);
    expect((await git.postWithHistory(['X', 'Y', 'Z'])).status).toBe(200);
    expect((await diagnosis()).groups).toEqual([]);
    await seedPosition('docs:X', reviewed);
    expect((await diagnosis()).groups).toEqual([{ tickets: ['docs:X', 'docs:Y'], stations: ['roadmap-pr:fixed', 'roadmap-pr:reviewed'], recovery: 'docs:X' }]);
    const w = await register('vm-a');
    expect(await recommended(w.id)).toEqual(['docs:X']);
    expect((await claimItem('vm-a', w.secret)).status).toBe(200);
    expect((await diagnosis()).groups).toEqual([]);
  });

  it('credits another occupant that can drain down to low', async () => {
    const git = board({ reviewed: { high_watermark: 2 }, fixed: high });
    git.add('X', {}, reviewed).add('Y', {}, fixed).add('E', {}, exit);
    expect((await git.postWithHistory(['X', 'Y', 'E'])).status).toBe(200);
    expect((await diagnosis()).groups).toEqual([]);
  });

  it('only waives pauses inside the closed group, and leaves hard slots in force', async () => {
    const git = board({ reviewed: high, fixed: high, adjudicated: high }, {
      fix: { ...file.legs.fix, to: ['fixed', 'adjudicated'] },
      review: { ...file.legs.review, max_concurrency: 1 },
    });
    const drain = placed('adjudicated', [['implement', 'pr-open'], ['review', 'reviewed'], ['adjudicate', 'adjudicated']], [['merge', 'ready']]);
    git.add('Z', {}, open).add('D', {}, drain);
    expect((await git.postWithHistory(['Z', 'D'])).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    expect((await claimItem('vm-a', a.secret, { ticket_id: 'docs:Z' })).status).toBe(200);
    git.add('X', {}, reviewed).add('Y', {}, fixed);
    expect((await git.postWithHistory(['X', 'Y'])).status).toBe(200);
    expect((await diagnosis()).groups).toMatchObject([{ tickets: ['docs:X', 'docs:Y'], recovery: 'docs:Y' }]);
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:Y' })).json.rule_code).toBe('leg-full');
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:X' })).json.rule_code).toBe('station-pressure');
    expect(await recommended(b.id)).toEqual(['docs:D']);
  });

  it('reports the pending prerequisite caught behind its own dependent without admitting it', async () => {
    const git = board({ 'pr-open': high });
    git.add('X', { depends_at: [{ ticket: 'docs:N', reached: ['merged'] }] }, open).add('N');
    expect((await git.postWithHistory(['X'])).status).toBe(200);
    expect((await diagnosis()).groups).toEqual([{ tickets: ['docs:N', 'docs:X'], stations: ['roadmap-pr:pr-open'], recovery: null }]);
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const response = await sessionCall(await adminSession(admin), '/v1/repositories/docs/courses/roadmap-pr?summary=1');
    expect(await response.json()).toMatchObject({
      intake: 'closed', entries: [{ leg: 'implement', pending: 1, paused: ['pr-open'] }],
      stations: expect.arrayContaining([expect.objectContaining({ station: 'pr-open', occupancy: 1, high_watermark: 1, paused: true })]),
      detection_incomplete: false, deadlocks: [{ tickets: ['docs:N', 'docs:X'], recovery: null }],
    });
    const w = await register('vm-a');
    expect(await recommended(w.id)).toEqual([]);
    await tick();
    expect(await rows("SELECT outcome FROM conditions WHERE type = 'baton.deadlock'")).toEqual([{ outcome: 'open' }]);
    await seedPosition('docs:X', exit);
    await tick();
    expect(await rows("SELECT outcome FROM conditions WHERE type = 'baton.deadlock'")).toEqual([{ outcome: 'closed' }]);
  });
});
