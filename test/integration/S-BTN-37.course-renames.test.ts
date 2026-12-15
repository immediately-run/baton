// S-BTN-37 a course changes under a claim — the rename half (BATON_SPEC §15, R-BTN-64, R-BTN-22;
// R3-1232): while W1 runs fix, roadmap-pr merges a course file renaming fix to address
// (`renamed_from: fix`) and adding a station, raising `version` but not `min_runner_version`.
// Must hold: W1's claim carries over — Baton rewrites its leg to address, its next advance into
// review is accepted with its earlier fix runs counted as address's, and a W2 advance still naming
// fix resolves to address; W2, still on the old version, keeps claiming. A later file that drops
// the claim's station shows `station: unknown` on the heartbeat. The removal half (R3-1248): a
// second change removes the `adjudicate` leg and the `adjudicated` station and raises
// `min_runner_version`; a third adds a loop with no `max_runs`; a fourth adds a leg leaving the
// end station. Must hold: owner bars match current leg names literally; a claim at
// `adjudicated` gets `station: unknown` and ends
// `released:course-changed`, no failed attempt; W2, on the old version, is refused `stale-skills`
// only after the second change; the third and fourth files are refused (R-BTN-69) and listed
// under Needs you, the second staying in force. (`baton test-course` failing the second change without its
// `min_runner_version` raise is test/unit/test-course.test.ts.) Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { adminSession, advance, beat, claimItem, course, cutover, endClaim, Git, keyCall, placed, register, rows, sessionCall, setAdminKeys, setClock, seedPosition } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const REVIEWED: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
const { fix, ...others } = roadmapPr.legs;
/** roadmap-pr with fix renamed address, and a station `triaged` that one more leg reaches. */
const RENAMED = {
  ...roadmapPr,
  stations: { ...roadmapPr.stations, triaged: { label: 'Triaged' } },
  // The renamed file carries its own bound for address — two, so the run the holder still
  // names `fix` can be seen counting toward it (B-110 raised the shipped fix's bound to 30).
  legs: { ...others, address: { ...fix, max_runs: 2, renamed_from: 'fix' }, triage: { from: ['triaged'], to: 'pr-open' }, park: { from: ['pr-open'], to: 'triaged', max_runs: 1 } },
};
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git()
    .add('T-1', { rank: 1 }, placed('reviewed', REVIEWED, [['fix', 'ready']]))
    // T-2 has run fix once already, in git, before W2 claims it.
    .add('T-2', { rank: 2 }, placed('reviewed', [...REVIEWED, ['fix', 'fixed'], ['review', 'reviewed']], [['fix', 'ready']]));
  await git.post();
  await cutover();
  await seedPosition('docs:T-1', placed('reviewed', REVIEWED, [['fix', 'ready']]));
  await seedPosition('docs:T-2', placed('reviewed', [...REVIEWED, ['fix', 'fixed'], ['review', 'reviewed']], [['fix', 'ready']]));
});

describe('S-BTN-37 a course changes under a claim (renames)', () => {
  it.each(['reviewed', 'pr-open', 'removed'])('settles a removed self-loop when fix is at %s (B-391)', async (from) => {
    const graph = (to: string | string[], departure = 'reviewed') => ({ ...roadmapPr, legs: { ...roadmapPr.legs,
      fix: { ...fix, from: [departure], to },
    } });
    git.registry = [course(4, 3, { course: graph(['reviewed', 'fixed']) })];
    expect(await git.post()).toMatchObject({ status: 200 });
    const runner = await register('vm-a', { concurrency: 1 });
    const { json: c } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-1' });
    expect(await advance('vm-a', runner.secret, c.claim_id, { leg: 'fix' })).toMatchObject({ status: 200 });
    const end = { end_reason: 'suspended:reviewed', reached: 'reviewed', finished_self_loop: true, ended_at_sha: 'a'.repeat(40) };

    const removed = from === 'removed';
    const changed = removed ? { ...roadmapPr, legs: { ...others, repair: fix } } : graph('fixed', from);
    git.registry = [course(5, removed ? 5 : 3, { course: changed })];
    git.add('T-3', { rank: 3 });
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows('SELECT version FROM courses WHERE id = ?', 'roadmap-pr')).toEqual([{ version: 5 }]);
    if (removed) {
      expect(await endClaim('vm-a', runner.secret, c.claim_id, end)).toMatchObject({ json: { rule_code: 'off-graph' } });
      expect(await endClaim('vm-a', runner.secret, c.claim_id, { end_reason: 'released:course-changed' })).toMatchObject({ status: 200 });
    } else {
      expect(await endClaim('vm-a', runner.secret, c.claim_id, end)).toMatchObject({ status: 200 });
    }
    expect(await rows('SELECT status, end_reason, failed_attempt, ended_at_sha FROM claims WHERE id = ?', c.claim_id)).toEqual([
      removed ? { status: 'released', end_reason: 'released:course-changed', failed_attempt: 0, ended_at_sha: null }
        : { status: 'completed', end_reason: 'suspended:reviewed', failed_attempt: 0, ended_at_sha: end.ended_at_sha },
    ]);
    expect(await rows('SELECT to_station, abandoned_at FROM claim_legs WHERE claim_id = ?', c.claim_id)).toEqual([
      { to_station: null, abandoned_at: T0 },
    ]);
    if (removed) expect((await beat('vm-a', runner.secret, { courses: [{ repository: 'docs', course: 'roadmap-pr', version: 5 }] })).status).toBe(200);
    expect(await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-3' })).toMatchObject({ status: 200 });
  });

  it('a renamed leg carries its claims, its runs and old names over', async () => {
    const w1 = await register('vm-a');
    const w2 = await register('vm-b');
    const c1 = (await claimItem('vm-a', w1.secret, { ticket_id: 'docs:T-1' })).json;
    const c2 = (await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-2' })).json;
    expect((await advance('vm-a', w1.secret, c1.claim_id, { leg: 'fix' })).status).toBe(200);

    // The course change merges: version 4, runners still needed at 3. The sync's stations name
    // the new leg.
    git.registry = [course(4, 3, { course: RENAMED })];
    git.place('T-1', placed('reviewed', REVIEWED, [['address', 'ready']]));
    git.place('T-2', placed('reviewed', [...REVIEWED, ['address', 'fixed'], ['review', 'reviewed']], [['address', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows('SELECT station, leg FROM claims WHERE id = ?', c1.claim_id)).toEqual([{ station: 'reviewed', leg: 'address' }]);
    expect((await beat('vm-a', w1.secret)).json.claim).toMatchObject({ station: 'reviewed', leg: 'address', git: { station: 'reviewed' } });

    // W1 finishes the leg it started as fix and goes on into review.
    expect((await advance('vm-a', w1.secret, c1.claim_id, { reached: 'fixed', leg: 'review' })).json).toMatchObject({ ok: true, station: 'fixed' });
    // W2's runner still says fix: it resolves to address, and the fix run in git counts — once more
    // is the second of address's two.
    expect((await advance('vm-b', w2.secret, c2.claim_id, { leg: 'fix' })).json).toMatchObject({ ok: true, station: 'reviewed' });
    expect(await rows('SELECT leg FROM claim_legs WHERE claim_id = ?', c2.claim_id)).toEqual([{ leg: 'address' }]);
    await advance('vm-b', w2.secret, c2.claim_id, { reached: 'fixed', leg: 'review' });
    expect((await advance('vm-b', w2.secret, c2.claim_id, { reached: 'reviewed', leg: 'address' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'max-runs' });

    // Runners on the old version keep claiming: min_runner_version did not move.
    git.add('T-3', { rank: 3 });
    await git.post();
    const w3 = await register('test');
    expect((await claimItem('test', w3.secret, { ticket_id: 'docs:T-3' })).status).toBe(200);
  });

  it.each([false, true])('a station rename carries a held claim and an unheld queue (unheld absent: %s)', async (absent) => {
    const w1 = await register('vm-a');
    const w2 = await register('vm-b');
    const held = await claimItem('vm-a', w1.secret, { ticket_id: 'docs:T-1' });
    expect(held.status).toBe(200);
    if (absent) {
      git.tickets.delete('T-2');
      delete git.stations['T-2'];
      expect(await git.post()).toMatchObject({ status: 200, deleted: 1 });
      expect(await rows('SELECT id FROM tickets WHERE id = ?', 'docs:T-2')).toEqual([]);
    }
    const { reviewed, ...stations } = roadmapPr.stations;
    const renamed = (station: string) => station === 'reviewed' ? 'checked' : station;
    const legs = Object.fromEntries(Object.entries(roadmapPr.legs).map(([id, leg]) => [id, {
      ...leg, from: leg.from.map(renamed), to: renamed(leg.to),
    }]));
    git.registry = [course(4, 3, { course: { ...roadmapPr, stations: { ...stations, checked: { ...reviewed, renamed_from: 'reviewed' } }, legs } })];
    delete git.stations['T-1'];
    delete git.stations['T-2'];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows('SELECT station, path_len, next_leg FROM ticket_stations ORDER BY ticket_id')).toEqual([
      { station: 'checked', path_len: 2, next_leg: 'fix' },
      { station: 'checked', path_len: 4, next_leg: 'fix' },
    ]);
    expect((await beat('vm-a', w1.secret)).json.claim).toMatchObject({ station: 'checked' });
    if (absent) {
      // The rename was applied while T-2 was absent. It survives the alias being removed
      // before a plain repost, which supplies neither a registry nor a position hint.
      git.registry = [course(5, 3, { course: { ...roadmapPr, stations: { ...stations, checked: reviewed }, legs } })];
      expect(await git.post()).toMatchObject({ status: 200 });
      expect(await rows('SELECT version FROM courses WHERE id = ?', 'roadmap-pr')).toEqual([{ version: 5 }]);
      const position = () => rows('SELECT station, path, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:T-2');
      const retained = await position();
      git.add('T-2', { rank: 2 });
      delete git.stations['T-2'];
      expect(await git.post({ registry: undefined })).toMatchObject({ status: 200 });
      expect(await position()).toEqual(retained);
      // The board dropped the ready offer on removal; a fresh reading can restore it.
      git.place('T-2', placed('checked', [...REVIEWED, ['fix', 'fixed'], ['review', 'checked']], [['fix', 'ready']]));
      expect(await git.refresh({ registry: undefined })).toMatchObject({ status: 200 });
    }
    expect(await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-2' })).toMatchObject({
      status: 200, json: { station: 'checked', legs: ['fix'] },
    });
  });

  it('a file that no longer has the claim’s station: the heartbeat says unknown', async () => {
    const w1 = await register('vm-a');
    const c1 = (await claimItem('vm-a', w1.secret, { ticket_id: 'docs:T-1' })).json;
    // A course whose reviewed station is gone (renamed with no renamed_from: a new station).
    const { reviewed, ...stations } = roadmapPr.stations;
    const legs = Object.fromEntries(Object.entries(roadmapPr.legs).map(([k, l]) => [k, {
      ...l, from: (l.from as string[]).map((s) => (s === 'reviewed' ? 'checked' : s)), to: l.to === 'reviewed' ? 'checked' : l.to,
    }]));
    git.registry = [course(5, 3, { course: { ...roadmapPr, stations: { ...stations, checked: reviewed }, legs } })];
    git.place('T-1', placed('checked', [['implement', 'pr-open'], ['review', 'checked']], [['fix', 'ready']]));
    git.place('T-2', placed('checked', [['implement', 'pr-open'], ['review', 'checked']], [['fix', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200 });
    expect((await beat('vm-a', w1.secret)).json.claim).toMatchObject({ station: 'reviewed', git: 'unknown' });
    expect((await advance('vm-a', w1.secret, c1.claim_id, { leg: 'fix' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'off-graph' });
    // A suspension there could never be confirmed under the new file: refused (round 3, 3-A-0).
    expect((await endClaim('vm-a', w1.secret, c1.claim_id, { end_reason: 'suspended:reviewed' })).json).toMatchObject({ code: 'not-eligible', rule_code: 'off-graph' });
    // The runner ends released:course-changed, naming the station it is at though the file
    // dropped it (round 2, 2-A-1).
    expect((await endClaim('vm-a', w1.secret, c1.claim_id, { end_reason: 'released:course-changed', reached: 'reviewed' })).status).toBe(200);
  });

  it('a removal raises min_runner_version: the claim there ends course-changed, old runners stop; a loop with no max_runs is refused', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'docs-owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const ADJUDICATED: [string, string][] = [...REVIEWED, ['adjudicate', 'adjudicated']];
    git.add('T-3', { rank: 3 }, placed('adjudicated', ADJUDICATED, [['merge', 'ready']], { bars: { merge: ['family:glm'] } }));
    git.add('T-4', { rank: 4 });
    git.place('T-1', placed('reviewed', REVIEWED, [['fix', 'ready']], { bars: { fix: ['family:glm'] } }));
    await git.post();
    await seedPosition('docs:T-3', placed('adjudicated', ADJUDICATED, [['merge', 'ready']]));
    await git.refresh();
    const w1 = await register('vm-a');
    const w2 = await register('vm-b', { labels: ['family:y'] }); // declares roadmap-pr at version 3

    // S-BTN-117: owner bars name the original leg literally, not its new name.
    expect((await keyCall(owner, '/v1/owner/docs/bars', { course: 'roadmap-pr', tag: 'family:y',
      legs: ['fix'], applies: 'claim+advance', reason: 'fix-only' })).status).toBe(200);
    git.registry = [course(4, 3, { course: RENAMED })];
    git.place('T-1', placed('reviewed', REVIEWED, [['address', 'ready']]));
    git.place('T-2', placed('reviewed', [...REVIEWED, ['address', 'fixed'], ['review', 'reviewed']], [['address', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows(`SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = 'docs:T-1'`)).toEqual([{ leg: 'address', state: 'ready', waiting_on: null }]);
    const barPath = '/v1/owner/docs/bars';
    const bar = { course: 'roadmap-pr', tag: 'family:y', applies: 'claim+advance', reason: 'address-only' };
    expect(await keyCall(owner, barPath, { ...bar, legs: ['fix'] })).toMatchObject({ status: 400, json: { code: 'invalid-params' } });
    const current = await keyCall(owner, barPath, { ...bar, legs: ['address'] });
    expect(current).toMatchObject({ status: 200, json: { id: expect.any(Number) } });
    expect(await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-1' })).toMatchObject({ json: { code: 'barred-tag' } });
    expect(await keyCall(owner, `${barPath}/${current.json.id}/lift`, {})).toMatchObject({ status: 200 });
    git.place('T-1', placed('reviewed', REVIEWED, [['address', 'ready']], { bars: { address: ['family:glm'] } }));
    await git.post();
    const c2 = (await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-1' })).json;
    expect(c2.claim_id).toBeTruthy();
    expect((await advance('vm-b', w2.secret, c2.claim_id, { leg: 'address' })).status).toBe(200);
    const c1 = (await claimItem('vm-a', w1.secret, { ticket_id: 'docs:T-3' })).json;
    expect(c1).toMatchObject({ station: 'adjudicated' });

    // The second change removes adjudicate and adjudicated, and raises min_runner_version to 5.
    const { adjudicate: _a, ...renamedLegs } = RENAMED.legs;
    const { adjudicated: _s, ...renamedStations } = RENAMED.stations;
    const REMOVED = { ...RENAMED, stations: renamedStations, legs: { ...renamedLegs, merge: { ...renamedLegs.merge, from: ['reviewed'] } } };
    git.registry = [course(5, 5, { course: REMOVED })];
    git.place('T-3', placed('reviewed', REVIEWED, [['merge', 'ready']], { bars: { merge: ['family:glm'] } }));
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows(`SELECT version, min_runner_version FROM courses WHERE repository_id = 'docs' AND id = 'roadmap-pr'`)).toEqual([{ version: 5, min_runner_version: 5 }]);
    expect(await rows(`SELECT course_id FROM course_refusals`)).toEqual([]);
    // W1's claim at adjudicated: its station is gone. It keeps its lease, the heartbeat says
    // unknown, and it ends course-changed — no failed attempt, nothing to confirm.
    expect((await beat('vm-a', w1.secret)).json.claim).toMatchObject({ station: 'adjudicated', git: 'unknown' });
    expect((await endClaim('vm-a', w1.secret, c1.claim_id, { end_reason: 'released:course-changed', reached: 'adjudicated' })).status).toBe(200);
    expect(await rows('SELECT status, end_reason, failed_attempt FROM claims WHERE id = ?', c1.claim_id)).toEqual([{ status: 'released', end_reason: 'released:course-changed', failed_attempt: 0 }]);
    // W2, still at version 3, is refused only now — while its held claim still advances.
    expect((await advance('vm-b', w2.secret, c2.claim_id, { reached: 'fixed', leg: 'review' })).status).toBe(200);
    await endClaim('vm-b', w2.secret, c2.claim_id, { end_reason: 'released:requested' });
    expect((await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-4' })).json).toMatchObject({ code: 'stale-skills' });

    // The third change adds a loop no leg bounds: refused, listed under Needs you, the second in force.
    const LOOP = { ...REMOVED, stations: { ...REMOVED.stations, parked: { label: 'Parked' } },
      legs: { ...REMOVED.legs, park: { from: ['reviewed'], to: 'parked' }, unpark: { from: ['parked'], to: 'reviewed' } } };
    git.registry = [course(6, 5, { course: LOOP })];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows(`SELECT version FROM courses WHERE repository_id = 'docs' AND id = 'roadmap-pr'`)).toEqual([{ version: 5 }]);
    const state = (await keyCall(admin, '/v1/admin/state')).json as Record<string, any>;
    const refusal = state.needs_you.conditions.find((c: { type: string }) => c.type === 'baton.course-refused');
    expect(refusal).toMatchObject({ ticket_id: null, detail: { course: 'roadmap-pr', version: 6 } });

    // A fourth leaves an end: `reopen` from `merged` back to `filed`, bounded, so only the
    // terminal rule (R-BTN-69, R3-1254) refuses it — a ticket at an end is done.
    const REOPEN = { ...REMOVED, legs: { ...REMOVED.legs, reopen: { from: ['merged'], to: 'filed', max_runs: 1 } } };
    git.registry = [course(7, 5, { course: REOPEN })];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows(`SELECT version FROM courses WHERE repository_id = 'docs' AND id = 'roadmap-pr'`)).toEqual([{ version: 5 }]);
    const after = (await keyCall(admin, '/v1/admin/state')).json as Record<string, any>;
    expect(after.needs_you.conditions.filter((c: { type: string }) => c.type === 'baton.course-refused')).toEqual([expect.objectContaining({ condition_id: refusal.condition_id, detail: { course: 'roadmap-pr', version: 7 } })]);
    git.registry = [course(8, 5, { course: REMOVED })];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await rows('SELECT outcome, closed_how FROM conditions WHERE id = ?', refusal.condition_id)).toEqual([{ outcome: 'closed', closed_how: 'cause-ended' }]);
  });
});
