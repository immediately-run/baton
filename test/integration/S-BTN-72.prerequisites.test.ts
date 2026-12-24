import { beforeEach, expect, it, vi } from 'vitest';
import { course, cutover, Git, keyCall, observe, placed, rows, setAdminKeys, setClock, setHumanKeys, syncToken, withCore } from '../helpers';
import { grantedRunner, signed } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

import { observeLegReleases, observeReleaseNeeds } from '../../src/defaults/release-needs';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { graphOf } from '../../src/core/graph';
import { decide } from '../../src/runner/protocol';
const now = Date.parse('2026-10-16T12:00:00Z');
let owner: TestKey;

beforeEach(async () => {
  await setClock(now);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
});

const why = (ticket: string, query = '') => signed(owner, `/v1/repositories/docs/tickets/${ticket}/prerequisites${query}`);
const review = placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]);

it('S-BTN-72: a legacy block refuses a fresh claim but not the held advance', async () => {
  const git = new Git().add('P').add('A').add('B');
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover(now);
  const w = await grantedRunner(owner, 'docs', 'runner', []);
  const claim = await w.call('/v1/runner/claim', { request_id: 'held-before-block', ticket_id: 'docs:A' });
  expect(claim.status).toBe(200);
  const advance = (body: Record<string, unknown>) => w.call(`/v1/runner/claims/${claim.json.claim_id}/advance`, body);
  expect((await advance({ leg: 'implement' })).status).toBe(200);
  git.add('A', { blocked_by: ['P'] }).add('B', { blocked_by: ['P'] });
  expect(await git.post()).toMatchObject({ status: 200 });
  const other = await grantedRunner(owner, 'docs', 'other-runner', []);
  expect((await other.call('/v1/runner/claim', { request_id: 'legacy-block', ticket_id: 'docs:B' })).json).toMatchObject({ code: 'blocked' });
  expect((await advance({ leg: 'review', reached: 'pr-open' })).status).toBe(200);
});

it('S-BTN-72: replays a posted prerequisite that gates review but not implement', async () => {
  const git = new Git().add('P').add('B', { depends_at: [{ ticket: 'P', at: ['pr-open'], leg: 'review' }] });
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover(now);
  const w = await grantedRunner(owner, 'docs', 'runner', []);
  const claim = await w.call('/v1/runner/claim', { request_id: 'posted-only', ticket_id: 'docs:B' });
  expect(claim.status).toBe(200);
  const advance = (body: Record<string, unknown>) => w.call(`/v1/runner/claims/${claim.json.claim_id}/advance`, body);
  expect((await advance({ leg: 'implement' })).status).toBe(200);
  expect((await advance({ leg: 'review', reached: 'pr-open' })).json).toMatchObject({ code: 'blocked' });
  git.place('P', review);
  expect(await git.postWithHistory(['P'])).toMatchObject({ status: 200 });
  expect((await advance({ leg: 'review', reached: 'pr-open' })).status).toBe(200);
});

it('S-BTN-72 and S-BTN-74: binds only the named leg and reports met and unmet indexed rows', async () => {
  const base = course();
  const file = structuredClone(base.course);
  const configured = { ...file, legs: { ...file.legs, review: { ...file.legs.review, requires: {
    tickets: [{ select: 'parent', reached: ['pr-open'] }], capabilities: ['agent-venue'],
  } } } };
  const git = new Git().add('P').add('B', { parent: 'P', depends_at: [{ ticket: 'P', at: ['pr-open'], leg: 'review' }] }).add('NO-PARENT');
  git.registry = [{ ...base, course: configured }];
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover(now);
  const w = await grantedRunner(owner, 'docs', 'runner', []);
  const out = await w.call('/v1/repositories/docs/tickets/B/prerequisites?leg=review&runner=me');
  expect(out.status).toBe(200);
  expect(out.json.prerequisites).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'station', met: false, why: 'not-at' }),
    expect.objectContaining({ kind: 'capability', why: 'not-declared' }),
    expect.objectContaining({ ref: 'docs:P@at:pr-open', why: 'not-at' }),
    expect.objectContaining({ ref: 'docs:P@reached:pr-open', why: 'not-reached' }),
  ]));
  expect((await why('NO-PARENT', '?leg=review')).json.prerequisites).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'parent@reached:pr-open', why: 'no-parent' }),
  ]));
  expect((await why('B')).json.ready).toBe(true);
  const recommendations = await w.call('/v1/runner/recommendations');
  expect(recommendations.json.recommendations).toEqual(expect.arrayContaining([expect.objectContaining({ ticket_id: 'docs:B' })]));
  const claim = await w.call('/v1/runner/claim', { request_id: 'prereq-test', ticket_id: 'docs:B' });
  expect(claim.status).toBe(200);
  const advance = (body: Record<string, unknown>) => w.call(`/v1/runner/claims/${claim.json.claim_id}/advance`, body);
  expect((await advance({ leg: 'implement' })).status).toBe(200);
  expect((await advance({ leg: 'review', reached: 'pr-open' })).json).toMatchObject({ code: 'blocked' });

  git.place('P', review).place('B', review);
  expect(await git.postWithHistory(['P'])).toMatchObject({ status: 200 });
  expect((await why('B', '?leg=review')).json.prerequisites).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'docs:P@at:pr-open', met: true }),
    expect.objectContaining({ ref: 'docs:P@reached:pr-open', met: true }),
  ]));
  expect(await rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:B' AND kind = 'ticket'")).toEqual([]);
});

it('S-BTN-82: every internal edge of a cycle stays blocked even when its predicate is met', async () => {
  const atFiled = (...tickets: string[]) => tickets.map((ticket) => ({ ticket, at: ['filed'] }));
  const git = new Git().add('A', { depends_at: atFiled('B', 'C') })
    .add('B', { depends_at: atFiled('A', 'C') }).add('C', { depends_at: atFiled('B', 'D') }).add('D');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows('SELECT ticket_id, ref FROM ticket_dependents WHERE cycle = 1 ORDER BY ticket_id, ref')).toEqual([
    { ticket_id: 'docs:A', ref: 'docs:B@at:filed' }, { ticket_id: 'docs:A', ref: 'docs:C@at:filed' },
    { ticket_id: 'docs:B', ref: 'docs:A@at:filed' }, { ticket_id: 'docs:B', ref: 'docs:C@at:filed' },
    { ticket_id: 'docs:C', ref: 'docs:B@at:filed' },
  ]);
  expect((await why('C')).json.prerequisites).toContainEqual(expect.objectContaining({ ref: 'docs:D@at:filed', met: true }));
  git.add('B').add('C', { depends_at: atFiled('D') });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows('SELECT ref FROM ticket_blocks WHERE kind = \'ticket\'')).toEqual([]);
});

it('S-BTN-72: a posted selector drops withdrawn targets as a group and keeps independent answers', async () => {
  const base = course();
  const file = structuredClone(base.course);
  const git = new Git().add('W').add('P')
    .add('B', { parent: 'P', depends_at: [{ ticket: 'W', closed: true, leg: 'review' }, { ticket: 'P', done: true, leg: 'review' }] })
    .add('EMPTY', { depends_at: [{ ticket: 'W', closed: true, leg: 'review' }] });
  git.registry = [{ ...base, course: { ...file, legs: { ...file.legs, review: { ...file.legs.review, requires: { tickets: [
    { select: 'parent', course: 'other-course', done: true, allow_empty: true },
    { select: 'posted', done: true, skip_withdrawn: true },
  ] } } } } }];
  expect(await git.post()).toMatchObject({ status: 200 });
  git.close('W', 'withdrawn').close('P', 'done');
  expect(await git.post()).toMatchObject({ status: 200 });
  const entries = (await why('B', '?leg=review')).json.prerequisites;
  expect(entries.filter((r: { ref: string }) => r.ref === 'docs:P@done')).toHaveLength(3);
  expect(entries).toContainEqual(expect.objectContaining({ ref: 'docs:W@done', met: true }));
  expect((await why('EMPTY', '?leg=review')).json.prerequisites).toContainEqual(expect.objectContaining({ ref: 'docs:W@done', why: 'empty-selection' }));
});

it('S-BTN-72: refuses a dependency bound to a leg missing from the accepted course', async () => {
  expect(await new Git().add('P').add('B', { depends_at: [{ ticket: 'P', done: true, leg: 'reveiw' }] }).post()).toMatchObject({
    status: 400, message: expect.stringContaining('reveiw is not a leg of roadmap-pr'),
  });
});

it('S-BTN-74: consent withdrawal clears the indexed answer and reinstates the gate without a sync', async () => {
  const admin = await makeKey('ssh-ed25519', 'admin');
  const target = await makeKey('ssh-ed25519', 'ops-owner');
  await setAdminKeys(admin);
  const path = 'immediately-run/ops';
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: path, forge: 'github',
    remote: `ssh://git@github.com/${path}`, default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [target.publicKey] })).status).toBe(200);
  const ops = new Git(await syncToken({ repository: path, job_workflow_ref: `${path}/.github/workflows/baton-sync.yml@refs/heads/main` })).add('P');
  expect(await ops.post()).toMatchObject({ status: 200 });
  expect(await new Git().add('B', { depends_at: [{ ticket: 'ops:P', at: ['filed'], leg: 'implement' }] }).post()).toMatchObject({ status: 200 });
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  const consent = (verb: string) => keyCall(target, '/v1/owner/ops/dependency-consents', { repository: 'docs', [verb]: true });
  expect((await consent('confirm')).status).toBe(200);
  expect((await why('B')).json).toMatchObject({ ready: true, prerequisites: expect.arrayContaining([
    expect.objectContaining({ ref: 'ops:P@at:filed', met: true, station: 'filed' }),
  ]) });
  expect((await consent('withdraw')).status).toBe(200);
  expect((await why('B')).json).toMatchObject({ ready: false, prerequisites: expect.arrayContaining([
    expect.objectContaining({ ref: 'ops:P@at:filed', why: 'unknown-ticket', station: null }),
  ]) });
  expect((await runner.call('/v1/runner/claim', { request_id: 'without-consent', ticket_id: 'docs:B' })).json).toMatchObject({ code: 'blocked' });
});

it('S-BTN-74: explains owner bars on the requested leg, not the queued leg', async () => {
  expect(await new Git().add('B').post()).toMatchObject({ status: 200 });
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  expect((await runner.beat({ tags: ['family:a', 'family:b'] })).status).toBe(200);
  for (const [leg, tag] of [['implement', 'family:a'], ['review', 'family:b']]) {
    expect((await keyCall(owner, '/v1/owner/docs/bars', { course: 'roadmap-pr', tag, legs: [leg], applies: 'claim', reason: 'test' })).status).toBe(200);
  }
  for (const [leg, tag] of [['implement', 'family:a'], ['review', 'family:b']]) {
    expect((await why('B', `?leg=${leg}`)).json).toMatchObject({ ready: false, other: [
      { kind: 'bars', detail: expect.objectContaining({ tag }) },
    ] });
  }
});

it('S-BTN-82: keeps cycles and unknown tickets blocked, and retains the final path on closure', async () => {
  const git = new Git().add('A', { depends_at: [{ ticket: 'B', done: true }] })
    .add('B', { depends_at: [{ ticket: 'A', done: true }] })
    .add('P', {}, review).add('W')
    .add('D', { depends_at: [{ ticket: 'P', reached: ['pr-open'] }, { ticket: 'W', done: true },
      { ticket: 'W', withdrawn: true }, { ticket: 'W', closed: true }, { ticket: 'UNKNOWN', closed: true }] });
  expect(await git.postWithHistory(['P'])).toMatchObject({ status: 200 });
  expect(await rows("SELECT ref FROM ticket_blocks WHERE ticket_id IN ('docs:A', 'docs:B') ORDER BY ref")).toEqual([{ ref: 'docs:A@done' }, { ref: 'docs:B@done' }]);
  expect(await rows("SELECT seq FROM events WHERE json_extract(detail_json, '$.type') = 'baton.prerequisite-cycle'")).toHaveLength(1);
  git.close('P', 'done').close('W', 'withdrawn');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect((await why('D')).json.prerequisites).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'docs:P@reached:pr-open', met: true }),
    expect.objectContaining({ ref: 'docs:W@done', why: 'withdrawn' }),
    expect.objectContaining({ ref: 'docs:W@withdrawn', met: true }),
    expect.objectContaining({ ref: 'docs:W@closed', met: true }),
    expect.objectContaining({ ref: 'docs:UNKNOWN@closed', why: 'unknown-ticket' }),
  ]));
});

it.each([
  ['@immediately-run/dibber@9.9.9', 'https://registry.npmjs.org/%40immediately-run%2Fdibber/9.9.9', { name: '@immediately-run/dibber', version: '9.9.9' }],
  ['go:example.com/Case/Module@v1.2.3', 'https://proxy.golang.org/example.com/!case/!module/@v/v1.2.3.info', { Version: 'v1.2.3' }],
] as const)('S-BTN-72: %s blocks and later offers a ticket at the same git head', async (text, url, metadata) => {
  const path = 'T.mdx';
  const [ticket] = ticketsMarkdown([{ path, text: `---\nid: T\nneeds: [release:${text}]\n---\n` }]).tickets;
  const needs = ticket.outside_needs!;
  const git = new Git().add('T', { outside_needs: needs });
  const read = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(Response.json(metadata));
  await observeReleaseNeeds(needs, read);
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  const offer = () => runner.call('/v1/runner/recommendations');
  const claim = (request_id: string) => runner.call('/v1/runner/claim', { request_id, ticket_id: 'docs:T' });
  expect((await why('T')).json).toMatchObject({ ready: false, prerequisites: expect.arrayContaining([
    expect.objectContaining({ kind: 'need', why: text, met: false }),
  ]) });
  expect((await signed(owner, '/v1/repositories/docs/tickets?state=blocked')).json).toMatchObject({ matched: 1 });
  expect((await offer()).json.recommendations).toEqual([]);
  expect((await claim('release-need-blocked')).json).toMatchObject({ code: 'blocked' });
  await observeReleaseNeeds(needs, read);
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect((await signed(owner, '/v1/repositories/docs/tickets?state=blocked')).json).toMatchObject({ matched: 0 });
  expect((await offer()).json.recommendations).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T' }));
  expect((await claim('release-need-met')).status).toBe(200);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
});

it('S-BTN-72: only Baton can meet a registered release, and only with visibility or consent', async () => {
  const admin = await makeKey('ssh-ed25519', 'release-admin');
  const publisher = await makeKey('ssh-ed25519', 'release-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', {
    id: 'release-target', github: 'example/private', forge: 'github', forge_repo_id: '412',
    remote: 'https://github.com/example/private.git', owner_keys: [publisher.publicKey],
    default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml',
  })).status).toBe(200);
  const observe = vi.fn(async () => true);
  await withCore((core) => { core.readRelease = observe; });
  const text = 'repo:release-target@v1.2.3';
  const git = new Git().add('T', { outside_needs: [{ kind: 'release', text, met: true }] });
  expect((await git.post()).status).toBe(200);
  expect((await why('T')).json.ready).toBe(false);
  expect(observe).not.toHaveBeenCalled();
  const consent = (body: object) => keyCall(publisher, '/v1/owner/release-target/dependency-consents', { repository: 'docs', ...body });
  expect((await consent({ confirm: true })).status).toBe(200);
  expect((await git.refresh()).status).toBe(200);
  expect(observe).toHaveBeenCalledExactlyOnceWith({ path: 'example/private', id: '412' }, 'v1.2.3', expect.anything());
  expect((await why('T')).json.ready).toBe(true);
  expect((await consent({ withdraw: true })).status).toBe(200);
  expect((await why('T')).json.ready).toBe(false);
  expect((await git.refresh()).status).toBe(200);
  expect(observe).toHaveBeenCalledTimes(1);
  git.add('LEG');
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'repo-release-runner', []);
  const claim = await runner.call('/v1/runner/claim', { request_id: 'post-a-repo-release', ticket_id: 'docs:LEG' });
  expect(claim.status).toBe(200);
  const path = `/v1/runner/claims/${claim.json.claim_id}`;
  expect((await runner.call(`${path}/advance`, { leg: 'implement' })).status).toBe(200);
  expect((await runner.call(`${path}/end`, { end_reason: 'suspended:filed', next: 'implement', needs: [{ kind: 'release', text }] })).status).toBe(200);
  expect((await git.refresh({ met_leg_releases: [text] })).status).toBe(400);
  expect((await why('LEG')).json.ready).toBe(false);
  expect((await consent({ confirm: true })).status).toBe(200);
  expect((await git.refresh()).status).toBe(200);
  expect(observe).toHaveBeenCalledTimes(2);
  expect((await why('LEG')).json.ready).toBe(true);
  git.add('T', { outside_needs: [{ kind: 'release', text: 'unknown:module@1.2.3', met: false }] });
  expect(await git.post()).toMatchObject({ status: 400, code: 'invalid-params' });
});

it('S-BTN-72: sync meets a leg-only release at the same git head without replacing other needs', async () => {
  const text = '@immediately-run/dibber@9.9.9';
  const git = new Git().add('T').add('SOURCE', { outside_needs: [{ kind: 'release', text, met: false }] });
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  const claim = await runner.call('/v1/runner/claim', { request_id: 'post-a-release', ticket_id: 'docs:T' });
  expect(claim.status).toBe(200);
  const path = `/v1/runner/claims/${claim.json.claim_id}`;
  const started = await runner.call(`${path}/advance`, { leg: 'implement' });
  expect(started.status).toBe(200);
  expect((await runner.call(`${path}/end`, { end_reason: 'suspended:filed', next: 'implement', needs: [{ kind: 'release', text }] })).status).toBe(200);
  const read = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ name: '@immediately-run/dibber', version: '9.9.8' }))
    .mockResolvedValueOnce(Response.json({ name: '@immediately-run/dibber', version: '9.9.9' }));
  for (const met of [false, true]) {
    const observation = await observe();
    expect(observation.status).toBe(200);
    const { leg_releases, observation: n } = observation.json as typeof observation.json & { leg_releases: string[] };
    expect(leg_releases).toEqual([text]);
    const found = await observeLegReleases(leg_releases, read);
    expect(found).toEqual(met ? [text] : []);
    expect((await git.refresh({ observation: n, ...(found.length ? { met_leg_releases: found } : {}) })).status).toBe(200);
    expect((await why('T')).json.ready).toBe(met);
  }
  expect(git.tickets.get('T')).not.toHaveProperty('outside_needs');
  expect((await why('SOURCE')).json.ready).toBe(false);
  expect((await signed(owner, '/v1/repositories/docs/tickets/T')).json).toMatchObject({ state: 'ready', outside_needs: [
    { kind: 'release', text, met: true, posted_by: { leg: 'implement', run_id: started.json.run_id } },
  ] });
  expect(read).toHaveBeenCalledWith('https://registry.npmjs.org/%40immediately-run%2Fdibber/9.9.9', expect.objectContaining({ redirect: 'error' }));
  expect((await runner.call('/v1/runner/claim', { request_id: 'release-ready', ticket_id: 'docs:T' })).status).toBe(200);
});

it('S-BTN-72: refuses stale need text after a reorder and clears an acknowledgement on change', async () => {
  const need = { kind: 'person', text: 'Approve the release' };
  const other = { kind: 'person', text: 'Verify the release' };
  const git = new Git().add('T', { outside_needs: [{ ...need, met: true }] });
  expect((await git.post()).status).toBe(400);
  git.add('T', { outside_needs: [need] });
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  const route = '/v1/owner/docs/tickets/T/needs/met';
  const ack = { index: 1, text: need.text };
  expect((await runner.call(route, ack)).status).not.toBe(200);
  expect((await why('T')).json.ready).toBe(false);
  expect((await runner.call('/v1/runner/claim', { request_id: 'person-need-blocked', ticket_id: 'docs:T' })).json).toMatchObject({ code: 'blocked' });
  expect((await keyCall(owner, route, { ...ack, index: 0 })).status).toBe(400);
  expect((await keyCall(owner, route, { index: 1 })).status).toBe(400);
  git.add('T', { outside_needs: [other, need] });
  expect((await git.post()).status).toBe(200);
  expect(await keyCall(owner, route, ack)).toMatchObject({ status: 409, json: { code: 'conflict' } });
  expect(await rows('SELECT idx FROM person_needs_met WHERE ticket_id = ?', 'docs:T')).toEqual([]);
  expect((await why('T')).json.ready).toBe(false);
  git.add('T', { outside_needs: [need] });
  expect((await git.post()).status).toBe(200);
  expect((await keyCall(owner, route, ack)).status).toBe(200);
  expect((await git.refresh()).status).toBe(200);
  expect((await why('T')).json.ready).toBe(true);
  expect((await runner.call('/v1/runner/recommendations')).json.recommendations).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T' }));
  git.add('T', { outside_needs: [other] });
  expect((await git.post()).status).toBe(200);
  git.add('T', { outside_needs: [need] });
  expect((await git.post()).status).toBe(200);
  expect((await why('T')).json.ready).toBe(false);
});

it('S-BTN-72: implement posts a person need, suspends without a retry and is ready as soon as the owner meets it', async () => {
  const git = new Git().add('T').add('OTHER');
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'runner', []);
  const claim = await runner.call('/v1/runner/claim', { request_id: 'post-a-need', ticket_id: 'docs:T' });
  expect(claim.status).toBe(200);
  const path = `/v1/runner/claims/${claim.json.claim_id}`;
  const started = await runner.call(`${path}/advance`, { leg: 'implement' });
  expect(started.status).toBe(200);
  const need = { kind: 'person', text: 'Sign the release form' };
  const result = decide({ suspend: true, reached: 'filed', next: 'implement', needs: [need] }, graphOf(course().course), 'implement', 'filed');
  expect(result).toMatchObject({ kind: 'suspend', needs: [need] });
  const end = { end_reason: 'suspended:filed', reached: 'filed', next: 'implement', needs: 'needs' in result ? result.needs : undefined };
  for (const needs of [[{ ...need, met: true }], [{ ...need, text: 'x'.repeat(129) }], [{ kind: 'release', text: 'pkg@1.2.3', met: true }]]) {
    expect((await runner.call(`${path}/end`, { ...end, needs })).status).toBe(400);
  }
  expect((await runner.call(`${path}/end`, { ...end, next: 'review' })).status).not.toBe(200);
  expect((await runner.call(`${path}/end`, end)).status).toBe(200);
  expect((await runner.call(`${path}/end`, end)).status).toBe(200);
  const show = () => signed(owner, '/v1/repositories/docs/tickets/T');
  const conditions = () => signed(owner, '/v1/repositories/docs/conditions?person=1&type=baton.person-need');
  expect((await show()).json).toMatchObject({ state: 'blocked', position: { station: 'filed', next_leg: 'implement' }, outside_needs: [
    { ...need, index: 1, met: false, posted_by: { leg: 'implement', run_id: started.json.run_id } },
  ] });
  expect(await rows('SELECT end_reason, failed_attempt, confirmed_at FROM claims WHERE id = ?', claim.json.claim_id)).toEqual([
    { end_reason: 'suspended:filed', failed_attempt: 0, confirmed_at: now },
  ]);
  expect((await conditions()).json.conditions).toMatchObject([
    { type: 'baton.person-need', ticket_id: 'docs:T', disposition: 'notify', detail: { index: 1, text: need.text } },
  ]);
  expect((await why('OTHER')).json.ready).toBe(true);
  const ack = '/v1/owner/docs/tickets/T/needs/met';
  expect((await runner.call(ack, { index: 1, text: need.text })).status).not.toBe(200);
  expect((await keyCall(owner, ack, { index: 1, text: need.text })).status).toBe(200);
  expect((await why('T')).json.ready).toBe(true);
  expect((await conditions()).json.conditions).toEqual([]);
  git.add('T', { title: 'Edited without a needs declaration' });
  expect((await git.post()).status).toBe(200);
  expect((await show()).json.outside_needs).toMatchObject([{ ...need, met: true }]);
  git.add('T', { outside_needs: [{ kind: 'release', text: 'pkg@1.2.3', met: false }] });
  expect((await git.post()).status).toBe(200);
  expect((await show()).json.outside_needs).toEqual([{ kind: 'release', text: 'pkg@1.2.3', met: false, index: 1, ref: '1: release:pkg@1.2.3' }]);
});

it('S-BTN-72: attestation-only policy refuses ordinary owners and admits signed human answers', async () => {
  const text = 'Approve the release';
  const git = new Git().add('T', { outside_needs: [{ kind: 'person', text }] });
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const human = await makeKey('ssh-ed25519', 'break-glass');
  await setHumanKeys(human);
  const { json: { version, policy } } = await keyCall(owner, '/v1/repositories/docs/policy', undefined, 'GET');
  expect((await keyCall(owner, '/v1/owner/docs/policy', {
    base_version: version, policy: { ...policy, attestations: { ...policy.attestations, 'std:decision@1': ['human'] } },
  }, 'PUT')).status).toBe(200);
  const route = '/v1/owner/docs/tickets/T/needs/met';
  const ack = { index: 1, text };
  expect(await keyCall(owner, route, ack)).toMatchObject({ status: 403, json: { code: 'forbidden' } });
  expect((await why('T')).json.ready).toBe(false);
  expect((await keyCall(human, route, ack)).status).toBe(200);
  expect((await why('T')).json.ready).toBe(true);
});
