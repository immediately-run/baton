// S-BTN-18 Baton owns the position (BATON_SPEC §15, R-BTN-10, R-BTN-35, R-BTN-39): a completed
// end is confirmed by its evidence, never by where git puts the ticket. A suspension that named no
// evidence is confirmed by the next accepted snapshot; one that named a commit or a URL is listed
// by the observation and confirmed only by a post carrying the sync's `std:git.evidence@1` for that
// claim and that evidence with `found: true` — until then unconfirmed, unoffered and flagged at
// 6 h. On bering, 2026-11-23–24, 47 review suspensions waited on a git path that no longer carries
// positions. Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { adminSession, advance, claimItem, claimRow, course, cutover, endClaim, evidenceFound, Git, INFERS, observe, placed, recommended, register, rows, setAdminKeys, setClock, stateView, syncCall, tick } from '../helpers';
import { readSession } from '../lib/needsYouFixture';
import { makeKey } from '../lib/sshKeys';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const H = 3_600_000;
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git().add('T-1');
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  const w = await register('mac', { lease_timeout_s: 86_400 });
  const c = await claimItem('mac', w.secret, { ticket_id: 'docs:T-1' });
  expect(c.status).toBe(200);
  expect((await advance('mac', w.secret, c.json.claim_id, { leg: 'implement' })).status).toBe(200);
  expect((await endClaim('mac', w.secret, c.json.claim_id, { end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review' })).status).toBe(200);
  git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
});

describe('S-BTN-18 Baton owns the position', () => {
  it('starts despite a posted path, and preserves the recorded visit across board removal', async () => {
    git.add('T-2', {}, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200 });
    const position = () => rows(`SELECT station, path, next_leg, next_source FROM ticket_stations WHERE ticket_id = 'docs:T-2'`);
    expect(await position()).toEqual([{ station: 'filed', path: '[]', next_leg: 'implement', next_source: 'baton' }]);
    const w = await register('vm-a');
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:T-2' });
    expect(c.status).toBe(200);
    expect((await advance('vm-a', w.secret, c.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review' })).status).toBe(200);
    const recorded = [{ station: 'pr-open', path: '[{"leg":"implement","reached":"pr-open"}]', next_leg: 'review', next_source: 'baton' }];
    expect(await position()).toEqual(recorded);
    expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
    git.tickets.delete('T-2');
    delete git.stations['T-2'];
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await position()).toEqual(recorded);
    git.add('T-2');
    expect(await git.post()).toMatchObject({ status: 200 });
    expect(await position()).toEqual(recorded);
  });

  it('records an arrival before confirmation and preserves it when a lagging snapshot shows the evidence', async () => {
    git.registry = [course(3, 3, { course: CREATE_PR_COURSE })];
    git.add('T-2');
    expect(await git.post()).toMatchObject({ status: 200 });
    const w = await register('vm-a', INFERS);
    const { json: c } = await claimItem('vm-a', w.secret, { ticket_id: 'docs:T-2' });
    expect((await advance('vm-a', w.secret, c.claim_id, { leg: 'implement' })).status).toBe(200);
    const url = 'https://github.com/o/r/pull/7';
    expect((await endClaim('vm-a', w.secret, c.claim_id, {
      end_reason: 'suspended:pr-open', reached: 'pr-open', ended_at_sha: url,
    })).status).toBe(200);
    const position = () => rows(`SELECT station, path FROM ticket_stations WHERE ticket_id = 'docs:T-2'`);
    const arrival = [{ station: 'pr-open', path: JSON.stringify([{ leg: 'implement', reached: 'pr-open' }]) }];
    expect(await position()).toEqual(arrival);

    const evidence = evidenceFound(c.claim_id, url, 'T-2');
    const held = await syncCall('/v1/sync/board', git.body('e'.repeat(40), git.head, { force: true, ...evidence }));
    expect(held.status).toBe(409);
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    expect(await position()).toEqual(arrival);
    // Both posts still say `filed`; only the accepted one can confirm.
    expect(await git.refresh(evidence)).toMatchObject({ status: 200, confirmed: 1 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBe(T0);
    expect(await position()).toEqual(arrival);
  });

  it('a suspension that named no commit is confirmed by the next accepted snapshot, though git shows no path for it, and the ticket is offered again', async () => {
    const w1 = await register('vm-a', { lease_timeout_s: 86_400 });
    const w2 = await register('vm-b', { lease_timeout_s: 86_400 });
    const { json: c } = await claimItem('vm-a', w1.secret);
    await advance('vm-a', w1.secret, c.claim_id, { leg: 'review' });
    // A review leg pushes nothing: its end names no ended_at_sha.
    expect((await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'fix' })).status).toBe(200);
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    // Git carries no position (R-BTN-39): it still shows pr-open, yet the end is confirmed.
    expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBe(T0);
    expect(await recommended(w2.id)).toEqual(['docs:T-1']);
    expect((await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-1' })).json).toMatchObject({ claim_id: expect.any(Number), station: 'reviewed', legs: ['fix'] });
  });

  it('a suspension that named evidence is listed by the observation and confirmed only by the sync attesting that evidence found; never by a git path, the clock, found: false or another claim’s word', async () => {
    const w1 = await register('vm-a', { lease_timeout_s: 86_400 });
    const w2 = await register('vm-b', { lease_timeout_s: 86_400 });
    const { json: c } = await claimItem('vm-a', w1.secret);
    expect(c).toMatchObject({ station: 'pr-open', legs: ['review'] });
    await advance('vm-a', w1.secret, c.claim_id, { leg: 'review' });
    // The review leg names its verdict comment (R-BTN-8): on bering, 2026-11-24, 44 review
    // suspensions named theirs and waited on a git path that no longer carries positions.
    const url = 'https://github.com/o/r/pull/7#issuecomment-123';
    await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'fix', ended_at_sha: url });
    const evidence = (claim: number, named: string, found: boolean, ticket = 'T-1') => ({ attestations: [{ type: 'std:git.evidence@1', ticket, ref: String(claim), value: { claim, evidence: named, found } }] });
    const postWith = async (extra: Record<string, unknown>) => {
      const o = await observe();
      return { listed: (o.json as { unconfirmed?: unknown }).unconfirmed, post: await git.refresh({ observation: o.json.observation, ...extra }) };
    };
    // The observation lists the end with what it named; a post without the sync's word confirms nothing.
    const first = await postWith({});
    expect(first.listed).toEqual([{ ticket: 'T-1', claim: c.claim_id, evidence: url }]);
    expect(first.post).toMatchObject({ status: 200, confirmed: 0 });
    // Git placing the ticket where the claim left it is not evidence (R-BTN-39: the position is Baton's).
    git.place('T-1', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready']]));
    expect((await postWith({})).post).toMatchObject({ status: 200, confirmed: 0 });
    // Not found, another evidence, another claim or another ticket: still unconfirmed and unoffered.
    expect((await postWith(evidence(c.claim_id, url, false))).post).toMatchObject({ status: 200, confirmed: 0 });
    expect((await postWith(evidence(c.claim_id, 'https://github.com/o/r/pull/7#issuecomment-999', true))).post).toMatchObject({ status: 200, confirmed: 0 });
    expect((await postWith(evidence(c.claim_id + 1, url, true))).post).toMatchObject({ status: 200, confirmed: 0 });
    expect((await postWith(evidence(c.claim_id, url, true, 'T-2'))).post).toMatchObject({ status: 200, confirmed: 0 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    expect(await recommended(w2.id)).toEqual([]);
    expect((await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-1' })).json).toMatchObject({ code: 'not-eligible', rule: 3 });
    // A posted rewind is not an authoritative undo under R-BTN-39. Even alongside
    // found:false, it changes neither Baton's position nor the notification deadline.
    const conditions = () => rows(`SELECT ticket_id, disposition, outcome, raised_at, closed_at
      FROM conditions WHERE type = 'baton.unconfirmed' AND claim_id = ?`, c.claim_id);
    git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await postWith(evidence(c.claim_id, url, false))).post).toMatchObject({ status: 200, confirmed: 0 });
    expect(await rows(`SELECT station FROM ticket_stations WHERE ticket_id = 'docs:T-1'`)).toEqual([{ station: 'reviewed' }]);
    expect(await conditions()).toEqual([]);
    // A notify condition is raised once at 6 h, without confirming the end.
    await setClock(T0 + 6 * H - 1);
    await tick();
    expect(await conditions()).toEqual([]);
    await setClock(T0 + 6 * H);
    await tick();
    await tick();
    expect(await conditions()).toEqual([{ ticket_id: 'docs:T-1', disposition: 'notify', outcome: 'open', raised_at: T0 + 6 * H, closed_at: null }]);
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    const state = await stateView();
    expect(state.needs_you.conditions).toContainEqual(expect.objectContaining({ type: 'baton.unconfirmed', detail: { claim: c.claim_id } }));
    // The sync attests the very evidence found: confirmed, no longer listed, and offered again.
    expect((await postWith(evidence(c.claim_id, url, true))).post).toMatchObject({ status: 200, confirmed: 1 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBe(T0 + 6 * H);
    expect((await postWith({})).listed).toEqual([]);
    expect(await conditions()).toEqual([{ ticket_id: 'docs:T-1', disposition: 'notify', outcome: 'closed', raised_at: T0 + 6 * H, closed_at: T0 + 6 * H }]);
    expect(await recommended(w2.id)).toEqual(['docs:T-1']);
  });

  it('a malformed std:git.evidence@1 refuses the post', async () => {
    const bad = { attestations: [{ type: 'std:git.evidence@1', ticket: 'T-1', value: { claim: 1, evidence: 'x', found: 'yes' } }] };
    expect(await git.refresh(bad)).toMatchObject({ status: 400, code: 'invalid-params' });
  });

  it('warns on the first old-sync refresh that was asked for evidence, without using declarations to confirm', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const cookie = await adminSession(admin);
    const client = async () => (await readSession(cookie, '/v1/repositories/docs/sync')).json.sync_client;
    const source = { kind: 'markdown', cli: '0.1.4' };
    // Seed the identical refresh with no unconfirmed ends. A declaration is not needed yet.
    expect(await git.refresh({ source })).toMatchObject({ status: 200 });
    expect(await client()).toMatchObject({ version: '0.1.4', recommended: '0.1.5', behind: true, missing_evidence: false });

    const w = await register('vm-a', { lease_timeout_s: 86_400 });
    const { json: c } = await claimItem('vm-a', w.secret);
    await advance('vm-a', w.secret, c.claim_id, { leg: 'review' });
    const url = 'https://github.com/o/r/pull/7#issuecomment-123';
    await endClaim('vm-a', w.secret, c.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'fix', ended_at_sha: url });
    const { json: observation } = await observe();
    expect(observation).toMatchObject({ required_features: ['evidence'], unconfirmed: [{ claim: c.claim_id }] });
    expect(await git.refresh({ source, observation: observation.observation })).toMatchObject({ status: 200, confirmed: 0 });
    expect(await client()).toMatchObject({ version: '0.1.4', missing_evidence: true });

    expect(await git.refresh({ source, sync_features: [] })).toMatchObject({ status: 200, confirmed: 0 });
    expect(await client()).toMatchObject({ version: '0.1.4', missing_evidence: true });
    expect(await git.refresh({ source, sync_features: ['evidence'] })).toMatchObject({ status: 200, confirmed: 0 });
    expect(await client()).toMatchObject({ version: '0.1.4', missing_evidence: false });
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
  });
});
