import { splitCourseFile } from '../../src/defaults/repo-source';
// S-BTN-309 work done outside Baton (BATON_SPEC §15): the sync finds, and core places.
import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { HOST, call as hostCall } from '#host';
import homeCreatePr from '../../.baton/courses/create-pr/course.json';
import { INFERS, ORIGIN, course, Git, cutover, rows, claimItem, claimRow, register, advance, endClaim, withCore, seedClaim, seedSyncJournal, setClock, seedRepositoryPolicyIn, setRepositoryRetry, evidenceFound, recommended, placed, syncCall, syncToken, observe, keyCall, putRunnerGrant, SSH_KEYS, tick } from '../helpers';
import { GitRepo } from '../lib/gitRepo';
import { makeKey } from '../lib/sshKeys';
import { CREATE_PR_COURSE, CREATE_SPEC_COURSE, REVIEW_PR_COURSE, stationsPr, stationsReviewPr, type PrFact } from '../../src/defaults/course-pr';
import { graphOf } from '../../src/core/graph';
import { validateCourse } from '../../src/core/course';
import { outsideWorkRecord } from '../../src/core/sync';
import { outsideAttestations, type OutsideRecord, type MentionCommit } from '../../src/defaults/outside-work';
import { reconcileAnswer, type PrExec } from '../../src/defaults/pr-verify';
import type { SourceTicket } from '../../src/defaults/tickets-markdown';
import { FIX_START, FIX_START_SCHEMA, noPushFixAnswer, reviewFixAnswer, reviewQuestionOutput } from '../../src/defaults/review-question';
import { postAttestationParts, syncAttestations } from '../../src/defaults/output-evidence';
import { MAX_SIGNED_BODY } from '../../src/core/auth';
import { syncMain } from '../../src/defaults/sync';
import { RUNNER_LEG_KIND } from '../../src/shared/runnerProtocol';
import { STD } from '../../src/shared/std.mjs';
import { seedCapabilityCapacity, seedExhaustedRetryDelay, seedRunnerFault, setAdminKeys } from '../helpers';
import { COOPERATIVE } from '../../src/core/policy';

const record: OutsideRecord = { sha: null, observed_at: 300, head_accepted_at: 100, runner_pushers: ['runner'], positions: {}, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} };
const currentProtocol = { leg_kinds: [RUNNER_LEG_KIND], output_schemas: Object.keys(STD) };
// Exercise the compatibility path for a graph that does not bind review output to a person leg.
const legacyReviewDecisions = {
  ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, decide: { ...CREATE_PR_COURSE.legs.decide,
    question_from: CREATE_PR_COURSE.legs.decide.question_from.filter((binding) => binding.leg !== 'review'),
  } },
};
const sha = (n: number) => String(n).padStart(40, 'a');
const pr = (number: number, extra: Partial<PrFact> = {}): PrFact => ({ number, head: 'feature', state: 'merged', pushedAt: 0, checks: [], reviews: [], repository: 'org/repo', url: `https://github.com/org/repo/pull/${number}`, pusher: true, mergedAt: 200, mergeSha: sha(number), ...extra });
const classify = (facts: PrFact[], overrides: { station?: string; graph?: object; record?: OutsideRecord; since?: number | null; repos?: string[]; commits?: MentionCommit[]; filing?: string } = {}) => outsideAttestations({
  tickets: [{ id: 'B-166', repos: overrides.repos ?? [], course: { prs: [] }, path: 'tickets/B-166.mdx' } as unknown as SourceTicket], facts, graph: graphOf(overrides.graph ?? CREATE_PR_COURSE),
  patterns: ['work/{ticket}'], repository: 'org/repo', record: { ...(overrides.record ?? record), ...(overrides.station ? { positions: { 'B-166': { station: overrides.station, changed_at: 100 } } } : {}) },
  commits: overrides.commits ?? [], mentionSince: overrides.since === undefined ? 100 : overrides.since, ticketDir: 'tickets', filingCommit: () => overrides.filing ?? null, ownPr: (p) => p.head === 'work/B-166',
});
const facts166 = [158, 159, 163, 164].map((n) => pr(n, { title: `Deliver B-166, part ${n}` }));
const placement = () => rows<{ station: string; next_leg: string | null }>('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:B-166');
const setup = async (graph = CREATE_PR_COURSE as object) => {
  const git = new Git();
  const { start, startLeg, legs } = graphOf(graph);
  git.registry = [course(3, 2, { course: graph })];
  expect(await git.add('B-166', {}, placed(start, [], [[startLeg, 'ready']])).post()).toMatchObject({ status: 200 });
  await cutover();
  return git;
};

const previewId = 'docs:B-166';
const previewScope = { read: ['docs'], answer: ['docs'] };
const previewTime = Date.parse('2026-12-01T10:00:00Z');
const retryAnswer = async (ticket = previewId) => ({ condition_id: (await rows<{ id: number }>(
  "SELECT id FROM conditions WHERE ticket_id = ? AND type = 'baton.retries' AND outcome = 'open'", ticket))[0].id, restart: 'retry' as const });

async function previewExhaustion(graph = CREATE_PR_COURSE as object, prepare?: (git: Git) => Promise<void>) {
  await setClock(previewTime);
  const git = await setup(graph);
  await prepare?.(git);
  await setRepositoryRetry('docs', { backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 });
  await seedExhaustedRetryDelay(120);
  const runner = await register('vm-a', { ...INFERS, protocol: currentProtocol, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const fail = async (ticket = previewId) => {
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: ticket });
    expect(claim, JSON.stringify(claim.json)).toMatchObject({ status: 200 });
    expect(await advance('vm-a', runner.secret, claim.json.claim_id, { leg: 'implement' })).toMatchObject({ status: 200 });
    expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'released:cannot-finish:transient' })).toMatchObject({ status: 200 });
  };
  await fail();
  return { git, runner, fail };
}

it.each(['displacement', 'run cap'])('projects ordered pending facts and %s exactly as an ordinary retry', async (mode) => {
  const graph = structuredClone(CREATE_PR_COURSE);
  graph.legs.reconcile.max_runs = 1;
  const { git } = await previewExhaustion(graph);
  const service = SSH_KEYS['vm-ed'];
  const revoked = SSH_KEYS['vm-p256'];
  const policy = (keys: string[]) => JSON.stringify({ ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations,
    'std:arrival@1': ['sync', ...keys.map(k => `service:${k}`)] } });
  const rotate = (keys: string[]) => withCore(core => {
    const previous = core.sql<{ version: number; hash: string }>("SELECT version, hash FROM repository_policies WHERE repository_id = 'docs' ORDER BY version DESC LIMIT 1")[0];
    seedRepositoryPolicyIn(core.store, { repository_id: 'docs', version: previous.version + 1, policy_json: policy(keys), hash: sha(previous.version),
      previous_hash: previous.hash, changed_by: 'fixture', at: core.now(), approver: null, preset: null });
  });
  await rotate([service.fingerprint, revoked.fingerprint]);
  const ref = pr(1).url!;
  const opened = { leg: 'opened-by-hand', reached: 'pr-open' };
  const merged = { leg: 'merged-by-hand', reached: 'merged' };
  const arrival = (key: typeof service, ref: string, value: typeof opened, nonce: string, lapses_at?: number) => keyCall(key, '/v1/repositories/docs/attestations',
    { type: 'std:arrival@1', subject: { ticket: 'B-166', ref }, value: { ...value, ref }, nonce, lapses_at });
  expect(await git.refresh({ attestations: [
    { type: 'std:arrival@1', ticket: 'B-166', ref, value: { ...opened, next: 'run-tests' } },
    { type: 'std:arrival@1', ticket: 'B-166', ref: pr(3).url, value: { ...opened, next: 'run-tests' } },
    ...classify(facts166).filter(a => a.type === 'std:evidence@1'),
  ] })).toMatchObject({ status: 200 });
  expect(await arrival(revoked, ref, merged, 'revoked')).toMatchObject({ status: 200 });
  const admitted = await arrival(service, ref, opened, 'admitted');
  expect(admitted).toMatchObject({ status: 200 });
  expect(await arrival(service, pr(2).url!, merged, 'expired', previewTime + 1)).toMatchObject({ status: 200 });
  await rotate([service.fingerprint]);
  if (mode === 'run cap') await withCore(core => core.history.record(previewId, { kind: 'leg-started', leg: 'reconcile', run: 1 }));
  await setClock(previewTime + 1);
  const answer = await retryAnswer();
  const snapshot = () => withCore(core => Object.fromEntries(['events', 'ticket_history', 'ticket_stations', 'ticket_overrides', 'conditions',
    'pending_fact_arrivals', 'ticket_evidence', 'attestations', 'reconcile_displaced', 'ticket_next_legs', 'claims', 'messages', 'state_version', 'board_head']
    .map(table => [table, core.sql(`SELECT * FROM ${table}`)])));
  const before = await snapshot();
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(await withCore(core => core.previewHold(previewId, answer, previewScope))).toEqual(prediction);
  expect(await snapshot()).toEqual(before);
  expect(prediction.hold).toMatchObject({ failed_leg: 'implement', age_ms: 1, event: expect.any(Number) });
  expect(prediction.projected.pending.map(p => [p.ref, p.decision.kind])).toEqual([
    [ref, 'inactive-service-attestation'], [ref, 'apply'], [ref, 'duplicate'],
    [pr(2).url, 'inactive-service-attestation'], [pr(3).url, 'refused'],
  ]);
  const next = mode === 'run cap' ? 'run-tests' : 'reconcile';
  expect(prediction.projected).toMatchObject({ station: 'pr-open', leg: next,
    fallback: mode === 'run cap' ? null : { station: 'pr-open', leg: 'run-tests' }, evidence: expect.any(Array) });
  expect(await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)))).toEqual({ ok: true });
  expect(await placement()).toEqual([{ station: prediction.projected.station, next_leg: prediction.projected.leg }]);
  expect(await withCore(core => core.outsideWork.evidence(previewId))).toEqual(prediction.projected.evidence);
  expect(await rows("SELECT detail_json->>'$.attestation_id' AS id FROM ticket_history WHERE kind = 'fact-arrival'")).toEqual([{ id: admitted.json.id }]);
});

it('projects the ordinary retry deadline before and at equality, then shows the spent allowance', async () => {
  const { git, fail } = await previewExhaustion();
  const answer = await retryAnswer();
  const preview = () => withCore(core => core.previewHold(previewId, answer, previewScope));
  const due = previewTime + 120_000;
  await setClock(due - 1);
  expect(await preview()).toMatchObject({ timer: { state: 'scheduled', at: due, due: false, unguarded: true, restrains_alarm: false } });
  await tick();
  await setClock(due);
  expect(await preview()).toMatchObject({ timer: { state: 'scheduled', at: due, due: true } });
  await tick();
  expect(await preview()).toMatchObject({ timer: { state: 'spent', due: false } });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  await fail();
  expect(await preview()).toMatchObject({ hold: { reason: 'attempts-exhausted' }, timer: { state: 'spent', due: false } });
});

it('separates a ready leg from an offer when another claim uses the only seat', async () => {
  const [capability] = CREATE_PR_COURSE.legs.implement.requires.capabilities;
  const { git, runner } = await previewExhaustion();
  await seedCapabilityCapacity(capability, 1);
  expect(await git.add('B-167').post()).toMatchObject({ status: 200 });
  const other = await register('vm-b', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-b', other.secret, { ticket_id: 'docs:B-167' });
  expect(claim).toMatchObject({ status: 200 });
  expect(await advance('vm-b', other.secret, claim.json.claim_id, { leg: 'implement' })).toMatchObject({ status: 200 });
  const answer = await retryAnswer();
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction.projected).toMatchObject({ ready: true, offer: 'unavailable', barriers: expect.arrayContaining(['capacity-full']) });
  expect(await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)))).toEqual({ ok: true });
  expect(await claimItem('vm-a', runner.secret, { ticket_id: previewId })).toMatchObject({ json: { code: 'capacity-full' } });
});

it.each([false, true])('projects closed intake after a retry (unweighed evidence: %s)', async (evidence) => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs,
    implement: { ...CREATE_PR_COURSE.legs.implement, max_queue: 1 } } };
  const { git, runner } = await previewExhaustion(graph);
  expect(await git.add('B-167').add('B-168').post({
    attestations: evidence ? classify(facts166).filter(a => a.type === 'std:evidence@1') : [],
  })).toMatchObject({ status: 200 });
  const intake = () => withCore(core => core.queues.intake('docs', 'roadmap-pr'));
  expect(await intake()).toBe('closed');
  const answer = await retryAnswer();
  const leg = evidence ? 'reconcile' : 'implement';
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction.projected).toMatchObject({ station: 'filed', leg, ready: true, offer: evidence ? 'available' : 'unavailable' });
  expect(prediction.projected.barriers.includes('intake')).toBe(!evidence);
  await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)));
  expect(await intake()).toBe('closed');
  expect(await placement()).toEqual([{ station: 'filed', next_leg: leg }]);
  expect(await recommended(runner.id)).toEqual(evidence ? [previewId] : []);
  if (evidence) expect(await claimItem('vm-a', runner.secret)).toMatchObject({ status: 200, json: { ticket_id: previewId, legs: [leg] } });
});

it('drops the timed retry intake exemption when the owner answers retry', async () => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs,
    implement: { ...CREATE_PR_COURSE.legs.implement, max_queue: 1 } } };
  const { git, runner } = await previewExhaustion(graph);
  expect(await git.add('B-167').add('B-168').post()).toMatchObject({ status: 200 });
  await setClock(previewTime + 120_000);
  await tick();
  expect(await recommended(runner.id)).toEqual([previewId]);
  const answer = await retryAnswer();
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction.projected).toMatchObject({ leg: 'implement', ready: true, offer: 'unavailable', barriers: expect.arrayContaining(['intake']) });
  await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)));
  expect(await recommended(runner.id)).toEqual([]);
});

it.each([false, true])('uses ordinary runner admission at the fault backoff boundary (expired: %s)', async (expired) => {
  const { git, runner } = await previewExhaustion();
  const until = previewTime + 300_000;
  await seedRunnerFault('vm-a', 'docs', previewTime, until);
  await setClock(expired ? until : until - 1);
  expect(await git.refresh()).toMatchObject({ status: 200 });
  const answer = await retryAnswer();
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction.projected).toMatchObject({ ready: true, offer: expired ? 'available' : 'unavailable' });
  expect(prediction.projected.barriers.includes('runner-backing-off')).toBe(!expired);
  await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)));
  expect((await recommended(runner.id)).includes(previewId)).toBe(expired);
  expect(await claimItem('vm-a', runner.secret, { ticket_id: previewId })).toMatchObject(expired
    ? { status: 200 } : { status: 409, json: { code: 'runner-backing-off', until } });
});

it.each(['wrong course', 'withdrawn'] as const)('does not witness an excluded parent (%s)', async (mode) => {
  const wrongCourse = mode === 'wrong course';
  const graph = structuredClone(CREATE_PR_COURSE);
  const selector = { select: 'parent', done: true, allow_empty: true,
    ...(wrongCourse ? { course: 'other-course' } : { skip_withdrawn: true }) };
  graph.legs.implement.requires = { ...graph.legs.implement.requires, tickets: [selector] } as typeof graph.legs.implement.requires;
  const { git, runner } = await previewExhaustion(graph, async git => {
    expect(await git.add('PARENT').post()).toMatchObject({ status: 200 });
    git.close('PARENT', wrongCourse ? 'done' : 'withdrawn');
    expect(await git.add('B-166', { parent: 'PARENT', ...(wrongCourse ? { depends_on: ['PARENT'] } : {}) }).post()).toMatchObject({ status: 200 });
  });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  const answer = await retryAnswer();
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction.prerequisites).toEqual({ checks: [{ target: 'docs:PARENT', leg: 'implement', selector: 'parent:0',
    predicate: selector, result: 'not-selected', why: null, witness: null }], unknown: wrongCourse });
  expect(prediction.projected.offer).toBe(wrongCourse ? 'unknown' : 'available');
  await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)));
  expect(await claimItem('vm-a', runner.secret, { ticket_id: previewId })).toMatchObject({ status: 200 });
});

it('answers an exhausted retry without lifting an independent owner hold', async () => {
  await previewExhaustion();
  const answer = await retryAnswer();
  await withCore(core => core.store.transaction(() => core.claims.setOverride('fixture', previewId, { hold: true })));
  const prediction = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(prediction).toMatchObject({ hold: { reason: 'owner' }, answer: { lifts_hold: false },
    projected: { leg: 'implement', offer: 'unavailable', barriers: expect.arrayContaining(['held']) } });
  expect(await withCore(core => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', previewId, answer)))).toEqual({ ok: true });
  expect(await rows('SELECT hold, hold_reason FROM ticket_overrides WHERE ticket_id = ?', previewId)).toEqual([{ hold: 1, hold_reason: 'owner' }]);
});

it('withholds a hidden target and reports only an accepted visible predicate witness', async () => {
  const { git } = await previewExhaustion();
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'ops-owner');
  await setAdminKeys(admin);
  const path = 'immediately-run/ops';
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: path, forge: 'github',
    remote: `ssh://git@github.com/${path}`, default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.publicKey] })).toMatchObject({ status: 200 });
  expect(await keyCall(owner, '/v1/owner/ops/dependency-consents', { repository: 'docs', confirm: true })).toMatchObject({ status: 200 });
  const target = new Git(await syncToken({ repository: path, job_workflow_ref: `${path}/.github/workflows/baton-sync.yml@refs/heads/main` }));
  expect(await target.add('SECRET').post()).toMatchObject({ status: 200 });
  expect(await target.close('SECRET', 'done').post()).toMatchObject({ status: 200 });
  expect(await git.add('B-166', { depends_at: [{ ticket: 'ops:SECRET', done: true, leg: 'implement' }] }).post()).toMatchObject({ status: 200 });
  const answer = await retryAnswer();
  const hidden = await withCore(core => core.previewHold(previewId, answer, previewScope));
  expect(hidden.prerequisites).toEqual({ checks: [], unknown: true });
  expect(JSON.stringify(hidden)).not.toContain('SECRET');
  const visible = await withCore(core => core.previewHold(previewId, answer, { ...previewScope, read: ['ops', 'docs'] }));
  expect(visible.prerequisites).toMatchObject({ checks: [{ target: 'ops:SECRET', leg: 'implement', predicate: { done: true }, result: 'met', witness: 'done' }], unknown: false });
});

it('B-421: a merged dependency-only proposal is not evidence of outside implementation', () => {
  const proposal = pr(1, { head: 'baton-ticket/depends-B-166-10000000-0000-4000-8000-000000000001', title: 'Declare the missing prerequisite' });
  const commits = [{ sha: proposal.mergeSha!, message: 'Declare prerequisite for B-166', paths: ['tickets/B-166.mdx'] }];
  expect(classify([proposal], { commits })).toEqual([]);
});

it('accepts machine-key boards but drops outside-work attestations on head advance and refresh', async () => {
  const git = await setup();
  const key = SSH_KEYS['vm-ed'];
  await putRunnerGrant({ credential_id: key.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: await withCore((c) => c.now()) });
  const attestations = [...classify([pr(1, { head: 'work/B-166', state: 'open', author: 'person' })]), ...classify(facts166)];
  expect(attestations.map((a) => a.type)).toContain('std:arrival@1');
  expect(attestations.map((a) => a.type)).toContain('std:evidence@1');
  const head = sha(8);
  for (const [parent, unchanged] of [[git.head, false], [head, true]] as const) {
    const observed = await keyCall(key, '/v1/sync/observation?repository=docs', {});
    expect(observed.status).toBe(200);
    const posted = await keyCall(key, '/v1/sync/board?repository=docs', git.body(head, parent, {
      read_sha: head, attestations, observation: observed.json.observation,
    }));
    expect(posted).toMatchObject({ status: 200, json: { ok: true, ...(unchanged ? { unchanged: true } : {}) } });
    expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
    expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toEqual([]);
  }
});

it('B-437: keeps the owner wait through PR closure and journal turnover, then carries the answer into fix', async () => {
  const graph = legacyReviewDecisions;
  const git = await setup(graph);
  expect(await git.add('B-167').post()).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claimed = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  const id = claimed.json.claim_id;
  expect((await advance('vm-a', runner.secret, id, { leg: 'implement' })).status).toBe(200);
  expect((await advance('vm-a', runner.secret, id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
  const url = 'https://github.com/org/repo/pull/1#issuecomment-1';
  const question = { finding: 'The ticket leaves the scope open', question: 'Include the optional input?', options: ['Keep the current scope', 'Include the input'], recommended: 0 };
  const output = reviewQuestionOutput(`Owner-Question: ${JSON.stringify({ ...question, ordinary_blockers: 0 })}\nowner`, []);
  expect(output?.value).toEqual(question);
  const ended = await endClaim('vm-a', runner.secret, id, { reached: 'reviewed', end_reason: 'suspended:reviewed', next: 'fix',
    ended_at_sha: url, outputs: [output] });
  expect(ended.status, JSON.stringify(ended.json)).toBe(200);

  const commits: NonNullable<PrFact['commits']> = [{ sha: sha(1), at: 10, parent: null, empty: false, message: 'implementation' }];
  let prState: PrFact['state'] = 'open';
  const sync = async (evidence = evidenceFound(id, url, 'B-166')) => {
    const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { ...outsideWorkRecord(core, 'docs', null), sha: null } }));
    const placed = stationsPr({ tickets: [{ id: 'B-166', repos: [], depends_on: [], blocked_by: [] } as unknown as SourceTicket],
      branchPatterns: ['work/{ticket}'], facts: [pr(1, { state: prState, head: 'work/B-166', reviews: [], checks: ['success'], commits })],
      closed: new Set(), repository: 'org/repo', graph, baton }).stations['B-166'];
    expect(await git.place('B-166', placed).refresh(evidence)).toMatchObject({ status: 200 });
    return placed;
  };
  const placed = await sync();
  expect(placed).toMatchObject({ station: 'reviewed', next: [{ leg: 'fix', state: 'waiting' }],
    decisions: [{ id: 'review-question-1', question: question.question, asks: 'owner', options: [{ label: question.options[0], recommended: true }, { label: question.options[1] }] }] });
  const decision = placed.decisions![0];
  prState = 'closed';
  expect(await sync()).toEqual(placed);

  // Fill the bounded journal entirely with newer completions on another live ticket.
  const later = (await withCore((core) => core.now())) + 1000;
  const other = await seedClaim({ ticket_id: 'docs:B-167', runner_id: runner.id, request_id: 'journal-turnover', nonce: 'unrelated',
    snapshot_sha: '', claimed_at: later, status: 'released', ended_at: later });
  await seedSyncJournal('legs', other, 'docs:B-167', later, 2000);
  expect(await withCore((core) => core.claims.syncRecord('docs').legs.some((l) => l.ticket === 'B-166'))).toBe(false);
  prState = 'open';
  expect(await sync()).toEqual(placed);
  expect(await rows('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', 'docs:B-166')).toEqual([{ decision_id: decision.id }]);
  expect(await rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
  expect(await rows('SELECT 1 FROM claim_legs WHERE claim_id = ? AND leg = ? AND finished_at IS NOT NULL', id, 'review')).toHaveLength(1);
  prState = 'closed';
  expect(await sync()).toEqual(placed);
  await withCore((core) => core.claims.resolveDecision('owner', 'docs:B-166', { decision: decision.id, answer: decision.options![0].id }));
  expect(await rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
  await seedSyncJournal('answers', other, 'docs:B-167', later, 2000);
  const waitingForPr = await sync();
  expect(waitingForPr).toMatchObject({ station: 'reviewed', next: [{ leg: 'fix', state: 'waiting', waiting_on: 'pr' }] });
  expect(waitingForPr.decisions).toBeUndefined();
  expect(await rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
  expect(await rows('SELECT 1 FROM ticket_decisions WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);

  prState = 'open';
  expect(await sync()).toMatchObject({ station: 'reviewed', next: [{ leg: 'fix', state: 'ready' }] });
  const fix = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(fix.json.legs).toEqual(['fix']);
  expect(reviewFixAnswer(fix.json.decision_answers, fix.json.previous_attempts), JSON.stringify({ answers: fix.json.decision_answers, attempts: fix.json.previous_attempts })).toEqual({ decision: decision.id, option: question.options[0], answered_by: 'owner' });
  expect(await rows('SELECT 1 FROM ticket_decisions WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);

  const fixId = fix.json.claim_id;
  // The fix is newer than the churn. An answered owner question can return to review without a push.
  await setClock(later + 1000);
  expect(await advance('vm-a', runner.secret, fixId, { leg: 'fix' })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, fixId, { reached: 'fixed', end_reason: 'suspended:fixed', next: 'review',
    ended_at_sha: sha(1) })).toMatchObject({ status: 200 });
  expect(await withCore((core) => core.claims.syncRecord('docs').station_questions)).toBeUndefined();
  expect(await sync(evidenceFound(fixId, sha(1), 'B-166'))).toMatchObject({ station: 'fixed', next: [{ leg: 'review', state: 'ready' }] });
});

const startDependencyCheck = async (graph = CREATE_PR_COURSE as object, outputName = 'implement-dependency') => {
  const { start: station, startLeg: leg } = graphOf(graph);
  const git = await setup(graph);
  const place = placed(station, [], [[leg, 'ready']]);
  expect(await git.add('B-167', {}, place).add('B-168', {}, place).add('B-169').close('B-169', 'done').post()).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = () => claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  const start = async () => {
    const result = await claim();
    expect(result.json.legs).toEqual([leg]);
    expect(await advance('vm-a', runner.secret, result.json.claim_id, { leg })).toMatchObject({ status: 200 });
    return result.json;
  };
  const verdict = (id: number, ticket = 'B-167', evidence = 'Default branch does not export the parser') => endClaim('vm-a', runner.secret, id, {
    reached: station, end_reason: `suspended:${station}`, next: leg,
    outputs: [{ name: outputName, schema: 'std:ticket-dependency@1', value: { ticket, evidence } }],
  });
  const answer = (restart: string) => withCore((core) => core.store.transaction(() => core.claims.resolveCondition('owner:owner', 'docs:B-166', { restart })));
  return { git, runner, claim, start, verdict, answer };
};

it('B-442: a differently named leg may suspend on its declared dependency output', async () => {
  const graph = {
    start: 'planned', start_leg: 'build', end: ['shipped'], stations: { planned: {}, shipped: {} },
    legs: { build: { from: ['planned'], to: ['shipped'], suspend_output: { name: 'missing-input', schema: 'std:ticket-dependency@1' } } },
  };
  expect(validateCourse(graph)).toEqual([]);
  const { git, start, verdict, answer } = await startDependencyCheck(graph, 'missing-input');
  expect(await verdict((await start()).claim_id)).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'planned', next_leg: 'build' }]);
  expect(await answer('go-on')).toEqual({ ok: true });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await start()).toMatchObject({ legs: ['build'] });
});

it('B-442: a leg with the usual names cannot open the question without opting in', async () => {
  const graph = structuredClone(CREATE_PR_COURSE);
  const { suspend_output, ...implement } = graph.legs.implement;
  expect(suspend_output.schema).toBe('std:ticket-dependency@1');
  const { start, verdict } = await startDependencyCheck({ ...graph, legs: { ...graph.legs, implement } });
  expect(await verdict((await start()).claim_id)).toMatchObject({ status: 409, json: { rule_code: 'output-invalid' } });
  expect(await rows('SELECT id FROM conditions WHERE ticket_id = ? AND type = \'baton.dependency\'', 'docs:B-166')).toEqual([]);
});

it('B-442: waits at filed without spending a run, carries go on, and refuses the same dependency again', async () => {
  const { git, runner, claim, start, verdict, answer } = await startDependencyCheck();
  const first = await start();
  expect(await verdict(first.claim_id)).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await recommended(runner.id)).not.toContain('docs:B-166');
  expect((await claim()).status).not.toBe(200);
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect(await rows('SELECT end_reason, failed_attempt, ended_at_sha FROM claims WHERE id = ?', first.claim_id))
    .toEqual([{ end_reason: 'suspended:filed', failed_attempt: 0, ended_at_sha: '' }]);
  expect(await rows('SELECT leg FROM claim_legs WHERE claim_id = ? AND finished_at IS NOT NULL', first.claim_id)).toEqual([]);
  expect(await rows('SELECT 1 FROM suspension_samples WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
  const [condition] = await rows<{ id: number; ref: string; restarts_json: string }>("SELECT id, ref, restarts_json FROM conditions WHERE ticket_id = ? AND type = 'baton.dependency'", 'docs:B-166');
  expect(condition.ref).toBe('docs:B-167');
  expect(Object.keys(JSON.parse(condition.restarts_json))).toEqual(['depend', 'go-on', 'park']);

  expect(await answer('go-on')).toEqual({ ok: true });
  const next = await start();
  expect(next.decision_answers).toMatchObject([{ decision: `implement-dependency-${condition.id}`, answer: 'go-on', label: 'Go on without B-167', answered_by: 'owner' }]);
  expect(await verdict(next.claim_id, 'B-167', 'Different evidence does not make it a new dependency')).toMatchObject({ status: 409, json: { rule_code: 'output-invalid' } });
  expect(await verdict(next.claim_id, 'B-168')).toMatchObject({ status: 200 });
  expect(await answer('park')).toEqual({ ok: true });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect((await claim()).status).not.toBe(200);
  await withCore((core) => core.claims.setOverride('owner', 'docs:B-166', { hold: false }));
  expect(await start()).toMatchObject({ legs: ['implement'] });
});

it('B-442: refuses closed, unknown and cross-repository targets; depend requires a synced declaration', async () => {
  const { git, claim, start, verdict, answer } = await startDependencyCheck();
  const active = await start();
  for (const id of ['B-169', 'B-999', 'elsewhere:B-167', 'B-166']) {
    expect(await verdict(active.claim_id, id)).toMatchObject({ status: 409, json: { rule_code: 'output-invalid' } });
  }
  expect(await rows('SELECT id FROM conditions WHERE ticket_id = ? AND type = \'baton.dependency\'', 'docs:B-166')).toEqual([]);
  expect(await verdict(active.claim_id)).toMatchObject({ status: 200 });
  await expect(answer('depend')).rejects.toThrow('land and sync B-167');
  expect(await git.add('B-166', { depends_on: ['B-167'], depends_at: [{ ticket: 'B-167', done: true }] }).post()).toMatchObject({ status: 200 });
  expect(await answer('depend')).toEqual({ ok: true });
  expect((await claim()).status).not.toBe(200);
});

it.each(['end station', 'source closure'])('S-BTN-394: the target reaching %s lifts the dependency block', async (kind) => {
  const graph = { start: 'planned', start_leg: 'build', end: ['shipped'], stations: { planned: {}, shipped: {} },
    legs: { build: { from: ['planned'], to: ['shipped'], suspend_output: { name: 'missing-input', schema: 'std:ticket-dependency@1' } } } };
  const { git, runner, start, verdict } = await startDependencyCheck(graph, 'missing-input');
  expect(await verdict((await start()).claim_id)).toMatchObject({ status: 200 });
  if (kind === 'end station') {
    const target = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-167' });
    expect(await advance('vm-a', runner.secret, target.json.claim_id, { leg: 'build' })).toMatchObject({ status: 200 });
    expect(await endClaim('vm-a', runner.secret, target.json.claim_id, { end_reason: 'done', reached: 'shipped' })).toMatchObject({ status: 200 });
  } else git.close('B-167', 'done');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows("SELECT outcome, closed_how FROM conditions WHERE ticket_id = 'docs:B-166' AND type = 'baton.dependency'"))
    .toEqual([{ outcome: 'closed', closed_how: 'cause-ended' }]);
  expect(await start()).toMatchObject({ legs: ['build'] });
});

it('S-BTN-394: a target reaching an end by person-leg expiry unblocks its dependent without a sync', async () => {
  const at = Date.parse('2026-12-01T00:00:00Z');
  await setClock(at);
  const graph = { start: 'planned', start_leg: 'build', end: ['shipped'], stations: { planned: {}, built: {}, shipped: {} },
    legs: {
      build: { from: ['planned'], to: ['built'], suspend_output: { name: 'missing-input', schema: 'std:ticket-dependency@1' } },
      decide: { from: ['built'], to: ['shipped'], kind: 'person', asks: 'owner', expires: { after_s: 60, reached: 'shipped' } },
    } };
  const { git, runner, start, verdict, claim } = await startDependencyCheck(graph, 'missing-input');
  const target = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-167' });
  expect(await advance('vm-a', runner.secret, target.json.claim_id, { leg: 'build' })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, target.json.claim_id, { end_reason: 'suspended:built', reached: 'built', next: 'decide' })).toMatchObject({ status: 200 });
  git.place('B-167', placed('built', [['build', 'built']], [['decide', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await verdict((await start()).claim_id)).toMatchObject({ status: 200 });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect((await claim()).json.rule_code).toBe('blocked');
  await setClock(at + 60_000);
  await tick();
  expect(await rows("SELECT station FROM ticket_stations WHERE ticket_id = 'docs:B-167'")).toEqual([{ station: 'shipped' }]);
  expect(await rows("SELECT outcome, closed_how FROM conditions WHERE ticket_id = 'docs:B-166' AND type = 'baton.dependency'"))
    .toEqual([{ outcome: 'closed', closed_how: 'cause-ended' }]);
  expect(await start()).toMatchObject({ legs: ['build'] });
});

it.each(['fix', 'review', 'park', 'clean merge', 'push', 'red', 'sibling', 'red sibling', 'owner question'])(
  'B-449: places a completed fix using recorded branch and gate evidence (%s)', async (mode) => {
    const graph = mode === 'owner question' ? legacyReviewDecisions : mode === 'clean merge' ? CREATE_PR_COURSE : splitCourseFile(homeCreatePr).graph;
    const git = await setup(graph);
    const churn = mode === 'fix' || mode === 'review' || mode === 'park';
    if (churn) expect(await git.add('B-167').post()).toMatchObject({ status: 200 });
    const runner = await register('vm-a', { ...INFERS, protocol: currentProtocol, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
    const { json: { claim_id: id, nonce } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
    const url = 'https://github.com/org/repo/pull/1#issuecomment-1';
    const tests = mode === 'red' ? 'red' : 'green';
    const head = mode === 'push' || mode === 'clean merge' ? sha(3) : sha(2);
    const commits: NonNullable<PrFact['commits']> = [
      { sha: sha(1), at: 10, parent: null, empty: false, message: 'implementation' },
      { sha: sha(2), at: 20, parent: sha(1), empty: true, message: `tests\n\nBaton-Tests: ${tests}\nBaton-Tested: ${sha(1)}\nBaton-Claim: ${nonce}` },
    ];
    if (head === sha(3)) commits.push({ sha: head, at: 40, parent: sha(2), empty: false, message: mode });
    const facts = [pr(1, { state: 'open', head: 'work/B-166', checks: ['success'], commits,
      reviews: [{ author: 'runner', state: 'COMMENTED', submittedAt: 30, url, body: '<!-- baton:verdict changes -->\nBlocking findings: 2' }] })];
    const siblingCheck = mode === 'red sibling' ? 'failure' : mode === 'sibling' ? 'success' : null;
    if (siblingCheck) facts.push(pr(2, { state: 'open', head: 'work/B-166', repository: 'org/other', checks: [siblingCheck] }));
    expect(await advance('vm-a', runner.secret, id, { leg: 'implement' })).toMatchObject({ status: 200 });
    expect(await advance('vm-a', runner.secret, id, { reached: 'pr-open', leg: 'run-tests' })).toMatchObject({ status: 200 });
    expect(await advance('vm-a', runner.secret, id, { reached: 'pr-open', leg: 'review', evidence: sha(2) })).toMatchObject({ status: 200 });
    const ownerOutput = mode === 'owner question' ? reviewQuestionOutput('Owner-Question: {"finding":"Scope","question":"Include it?","options":["Yes","No"],"recommended":0,"ordinary_blockers":0}', []) : null;
    let fixId = id;
    const sync = async (evidence = evidenceFound(fixId, head, 'B-166')) => {
      const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { ...outsideWorkRecord(core, 'docs', null), sha: null } }));
      const placed = stationsPr({ tickets: [{ id: 'B-166', repos: siblingCheck ? ['org/other'] : [], depends_on: [], blocked_by: [] } as unknown as SourceTicket],
        branchPatterns: ['work/{ticket}'], facts, closed: new Set(), repository: 'org/repo', graph, baton }).stations['B-166'];
      expect(await git.place('B-166', placed).refresh(evidence)).toMatchObject({ status: 200 });
      return placed;
    };
    if (ownerOutput) {
      expect(await endClaim('vm-a', runner.secret, id, { reached: 'reviewed', end_reason: 'suspended:reviewed', next: 'fix',
        ended_at_sha: url, outputs: [ownerOutput] })).toMatchObject({ status: 200 });
      const owner = (await sync(evidenceFound(id, url, 'B-166'))).decisions![0];
      expect(owner.id).toBe('review-question-1');
      await withCore((core) => core.claims.resolveDecision('owner', 'docs:B-166', { decision: owner.id, answer: owner.options![0].id }));
      expect((await sync(evidenceFound(id, url, 'B-166'))).next_leg).toBe('fix');
      const fix = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
      fixId = fix.json.claim_id;
      expect(await advance('vm-a', runner.secret, fixId, { leg: 'fix' })).toMatchObject({ status: 200 });
    } else {
      expect(await advance('vm-a', runner.secret, id, { reached: 'reviewed', leg: 'fix', evidence: url })).toMatchObject({ status: 200 });
    }
    const outputs = mode === 'red' ? [] : [{ name: FIX_START, schema: FIX_START_SCHEMA, value: { repository: 'org/repo', sha: mode === 'push' ? head : sha(2) } }];
    expect(await endClaim('vm-a', runner.secret, fixId, { reached: 'fixed', end_reason: 'suspended:fixed', next: null, ended_at_sha: head, outputs })).toMatchObject({ status: 200 });
    const placed = await sync();
    expect(placed.station).toBe('fixed');
    if (['red', 'push', 'sibling', 'red sibling', 'owner question'].includes(mode)) {
      expect(placed.decisions).toBeUndefined();
      expect(placed.next_leg).toBe(mode === 'red sibling' ? 'fix' : 'review');
      return;
    }
    expect(placed.next).toEqual([]);
    const decision = placed.decisions![0];
    expect(decision).toMatchObject({ id: 'fix-question-1', question: 'The fix changed nothing. 2 blocking findings remain open.', asks: 'owner',
      options: [{ id: 'fix', recommended: true }, { id: 'review' }, { id: 'park', hold: 'parked' }] });
    const notices = () => rows("SELECT type FROM conditions WHERE ticket_id = ? AND type = 'baton.missing-next'", 'docs:B-166');
    expect(await notices()).toEqual([]);
    let other: number | undefined;
    const later = (await withCore((core) => core.now())) + 1;
    if (churn) {
      other = await seedClaim({ ticket_id: 'docs:B-167', runner_id: runner.id, request_id: 'journal-turnover', nonce: 'unrelated',
        snapshot_sha: '', claimed_at: later, status: 'released', ended_at: later });
      await seedSyncJournal('legs', other, 'docs:B-167', later, 2000);
      expect(await withCore((core) => core.claims.syncRecord('docs').legs.slice(0, 2000).map((l) => l.ticket))).toEqual(Array(2000).fill('B-167'));
    }
    expect(await sync()).toEqual(placed);
    expect(await rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
    if (other === undefined) return;
    await withCore((core) => core.claims.resolveDecision('owner', 'docs:B-166', { decision: decision.id, answer: mode }));
    const [{ answered_at }] = await rows<{ answered_at: number }>(
      'SELECT answered_at FROM decision_answers WHERE ticket_id = ? AND decision_id = ?', 'docs:B-166', decision.id);
    await seedSyncJournal('answers', other, 'docs:B-167', answered_at + 1, 2000);
    expect(await withCore((core) => core.claims.syncRecord('docs').answers.slice(0, 2000).map((a) => a.ticket))).toEqual(Array(2000).fill('B-167'));
    const answered = await sync();
    expect(answered.decisions).toBeUndefined();
    expect(answered.next_leg).toBe(mode === 'review' ? 'review' : mode === 'fix' ? 'fix' : null);
    if (mode === 'park') {
      expect(await rows('SELECT hold_reason FROM ticket_overrides WHERE ticket_id = ?', 'docs:B-166')).toEqual([{ hold_reason: 'parked' }]);
      expect(await notices()).toEqual([]);
      return;
    }
    const next = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
    expect(next.json.legs, JSON.stringify(next.json)).toEqual([mode === 'review' ? 'review' : 'fix']);
    if (mode === 'fix') {
      expect(noPushFixAnswer(next.json.decision_answers, next.json.previous_attempts)).toEqual({ decision: decision.id, option: 'fix', answered_by: 'owner' });
      expect(await advance('vm-a', runner.secret, next.json.claim_id, { leg: 'fix' })).toMatchObject({ status: 200 });
      expect(await endClaim('vm-a', runner.secret, next.json.claim_id, { reached: 'fixed', end_reason: 'suspended:fixed', next: null, ended_at_sha: head, finished_self_loop: true, outputs })).toMatchObject({ status: 200 });
      expect((await sync(evidenceFound(next.json.claim_id, head, 'B-166'))).decisions?.[0]?.id).toBe('fix-question-2');
    }
  });

it('validates the standard graphs and rejects a fact or reconcile as start or next', () => {
  for (const graph of [CREATE_PR_COURSE, CREATE_SPEC_COURSE, REVIEW_PR_COURSE]) expect(validateCourse(graph)).toEqual([]);
  expect(validateCourse({ ...CREATE_PR_COURSE, start_leg: 'opened-by-hand' })).not.toEqual([]);
  expect(validateCourse({ ...CREATE_PR_COURSE, start_leg: 'reconcile' })).not.toEqual([]);
  type MutableLeg = { to?: unknown; max_runs?: number };
  const graph = () => structuredClone(CREATE_PR_COURSE) as {
    legs: Record<string, MutableLeg> & { 'opened-by-hand': MutableLeg & { arrives: { next: string } } };
  };
  for (const mutate of [
    (ls: ReturnType<typeof graph>['legs']) => { ls['opened-by-hand'].to = ['pr-open', 'fixed']; },
    (ls: ReturnType<typeof graph>['legs']) => { ls['opened-by-hand'].arrives.next = 'reconcile'; },
    (ls: ReturnType<typeof graph>['legs']) => { ls['opened-by-hand'].arrives.next = 'reviewed-by-hand'; },
    (ls: ReturnType<typeof graph>['legs']) => { delete ls.reconcile.max_runs; },
    (ls: ReturnType<typeof graph>['legs']) => { ls.reconcile.to = 'merged'; },
    (ls: ReturnType<typeof graph>['legs']) => { ls['also-reconcile'] = ls.reconcile; },
  ]) {
    const bad = graph();
    mutate(bad.legs);
    expect(validateCourse(bad)).not.toEqual([]);
  }
});

it('finds four B-166 mentions without a mapped PR, only within a window or backfill', () => {
  expect(classify(facts166, { since: null })).toEqual([]);
  expect(classify(facts166, { since: 250 })).toEqual([]);
  expect(classify([pr(10, { title: 'B-166 B-1 B-2 B-3' }), pr(11, { title: 'B-16' }), ...facts166]).map((a) => a.value)).toEqual(facts166.map((p) => ({ ref: p.url, kind: 'mention' })));
});

it('S-BTN-45: closed intake offers reconciliation but never the unchanged filing it restores', async () => {
  const git = await setup({ ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs,
    implement: { ...CREATE_PR_COURSE.legs.implement, max_queue: 1 } } });
  expect(await git.add('B-167').add('B-168').post({ attestations: classify(facts166) })).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  expect(await recommended(runner.id)).toEqual(['docs:B-166']);
  const hold = (value: boolean) => withCore((c) => c.store.transaction(() => c.claims.setOverride('owner', 'docs:B-166', { hold: value })));
  await hold(true);
  expect(await recommended(runner.id)).toEqual([]);
  await hold(false);
  const claim = await claimItem('vm-a', runner.secret);
  expect(claim.json).toMatchObject({ ticket_id: 'docs:B-166', legs: ['reconcile'], displaced: 'implement' });
  const id = claim.json.claim_id;
  expect((await advance('vm-a', runner.secret, id, { leg: 'reconcile' })).status).toBe(200);
  expect(await endClaim('vm-a', runner.secret, id, { reached: 'filed', next: 'implement', end_reason: 'done' })).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect(await recommended(runner.id)).toEqual([]);
});

it.each(['unchanged verified no change', 'delivered abcdef0 tests passed'])('queues evidence at filed and settles %s', async (answer) => {
  const git = await setup();
  const attestations = classify(facts166);
  expect(await git.post({ attestations: [...attestations, attestations[0]] })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'reconcile' }]);
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(claim.json).toMatchObject({ displaced: 'implement', evidence: attestations.map((a) => a.value) });
  const id = claim.json.claim_id;
  expect((await advance('vm-a', runner.secret, id, { leg: 'reconcile' })).status).toBe(200);
  const run: PrExec = (_cmd, args) => args[0] === 'rev-parse' ? 'abcdef0'.padEnd(40, 'a') : '';
  const result = await reconcileAnswer(answer, { checkout: '.', ticket: { id: 'B-166' }, ticketText: null, from: 'filed', displaced: 'implement', to: CREATE_PR_COURSE.legs.reconcile.reconciles.to, branch: 'main' }, run);
  expect(await endClaim('vm-a', runner.secret, id, { ...result, end_reason: 'done' })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: result.reached, next_leg: result.next }]);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toEqual([]);
  expect((await claimRow(id)).confirmed_at).toBeNull();
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect((await claimRow(id)).confirmed_at).not.toBeNull();
  if (result.next === 'implement') expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' })).json).toMatchObject({ legs: ['implement'] });
  else expect(await rows(`SELECT leg, state FROM ticket_next_legs WHERE ticket_id = 'docs:B-166'`)).toMatchObject([{ leg: 'confirm', state: 'ready' }]);
});

it.each(['pr-open', 'reviewed'])('records a hand merge from %s without a test gate', async (station) => {
  const git = await setup();
  const opened = classify([pr(1, { head: 'work/B-166', state: 'open', author: 'person' })]);
  expect(await git.post({ attestations: opened })).toMatchObject({ status: 200 });
  if (station === 'reviewed') {
    const verdict = { type: 'std:arrival@1', ticket: 'B-166', ref: 'https://github.com/org/repo/pull/1#pullrequestreview-2', value: { leg: 'reviewed-by-hand', reached: 'reviewed', next: 'run-tests' } };
    expect(await git.post({ attestations: [verdict] })).toMatchObject({ status: 200 });
  }
  expect(await placement()).toMatchObject([{ station }]);
  const merge = pr(1, { head: 'work/B-166' });
  const attestations = classify([merge], { station });
  const narrowed = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, 'merged-by-hand': { ...CREATE_PR_COURSE.legs['merged-by-hand'], from: ['reviewed'] } } };
  if (station === 'pr-open') expect(classify([merge], { station, graph: narrowed }).map((a) => a.value)).toEqual([{ ref: merge.mergeSha, kind: 'merged-early' }]);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'merged', next_leg: null }]);
  expect(await rows('SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = ? AND leg = ?', 'docs:B-166', 'fact-arrival', 'merged-by-hand')).toHaveLength(1);
});

it('defers a fact under an owner hold and applies it on lift', async () => {
  const git = await setup();
  const hold = (value: boolean) => withCore((c) => c.store.transaction(() => c.claims.setOverride('owner', 'docs:B-166', { hold: value })));
  await hold(true);
  const attestations = classify([pr(1, { head: 'work/B-166' })]);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  await hold(false);
  expect(await placement()).toEqual([{ station: 'merged', next_leg: null }]);
});

it('drops an arrival under a claim, then applies a fresh attestation after release', async () => {
  const git = await setup();
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(claim.status).toBe(200);
  const attestations = classify([pr(1, { head: 'work/B-166' })]);
  for (let i = 0; i < 2; i++) expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect(await rows("SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'arrival-unapplied'", 'docs:B-166')).toHaveLength(1);
  expect((await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'merged', next_leg: null }]);
});

it('does not take a hand verdict superseded by a runner on the same head', () => {
  const head = sha(2);
  const review = { author: 'reviewer', state: 'APPROVED' as const, headSha: head, submittedAt: 200, url: `${pr(1).url}#pullrequestreview-2` };
  const fact = pr(1, { head: 'work/B-166', headSha: head, state: 'open', author: 'author', pushedAt: 120,
    headPush: { at: 120, actor: 'author', changesWork: true }, reviews: [review] });
  expect(classify([fact], { station: 'pr-open' }).map((a) => a.value)).toMatchObject([{ leg: 'reviewed-by-hand', next: 'run-tests' }]);
  fact.reviews.push({ ...review, author: 'runner', state: 'CHANGES_REQUESTED', submittedAt: 210, url: `${pr(1).url}#pullrequestreview-3` });
  expect(classify([fact], { station: 'pr-open' })).toEqual([]);
});

it('keeps a partial merge as evidence without suppressing the current-head verdict or reverting it to an older push', () => {
  const headSha = sha(6);
  const open = pr(1, { head: 'work/B-166', state: 'open', headSha, author: 'author', headPush: { at: 160, actor: 'fixer', changesWork: true },
    reviews: [{ author: 'reviewer', state: 'CHANGES_REQUESTED', submittedAt: 150, headSha: sha(2) }] });
  const merged = pr(2, { head: 'work/B-166', repository: 'org/sibling' });
  const options = { station: 'pr-open', repos: ['org/sibling'] };
  expect(classify([open, merged], options).map((a) => a.value)).toMatchObject([{ kind: 'merged-early' }, { leg: 'fixed-by-hand' }]);
  open.reviews.push({ author: 'reviewer', state: 'APPROVED', submittedAt: 200, headSha, url: `${open.url}#pullrequestreview-2` });
  expect(classify([open, merged], options).map((a) => a.value)).toMatchObject([{ kind: 'merged-early' }, { leg: 'reviewed-by-hand' }]);
  expect(classify([open], { graph: CREATE_SPEC_COURSE, station: 'reviewed' }).map((a) => a.value))
    .toMatchObject([{ leg: 'pushed-by-hand', reached: 'spec-open', next: 'review' }]);
});

it.each(['verdict', 'continuation'])('applies a hand push even when the newer verdict has an exhausted %s', async (exhausted) => {
  const graph = structuredClone(CREATE_PR_COURSE);
  if (exhausted === 'continuation') graph.legs['run-tests'].max_runs = 1;
  const git = await setup(graph);
  const open = pr(1, { head: 'work/B-166', state: 'open', author: 'author' });
  expect(await git.post({ attestations: classify([open]) })).toMatchObject({ status: 200 });
  const count = exhausted === 'verdict' ? 3 : 1;
  for (let i = 1; i <= count; i++) {
    const ref = `${open.url}#pullrequestreview-${i}`;
    expect(await git.refresh({ attestations: [{ type: 'std:arrival@1', ticket: 'B-166', ref,
      value: { leg: 'reviewed-by-hand', reached: 'reviewed', next: 'run-tests' } }] })).toMatchObject({ status: 200 });
  }
  if (exhausted === 'continuation') {
    const runner = await register('vm-a', { ...INFERS, protocol: currentProtocol, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
    expect(claim, JSON.stringify(claim.json)).toMatchObject({ status: 200 });
    const id = claim.json.claim_id;
    // B-427: approval's continuation is the pre-merge gate; a red one spends its only run.
    expect(await advance('vm-a', runner.secret, id, { leg: 'run-tests' })).toMatchObject({ status: 200 });
    expect(await endClaim('vm-a', runner.secret, id, { reached: 'reviewed', end_reason: 'suspended:reviewed', next: 'fix',
      ended_at_sha: sha(2), finished_self_loop: true })).toMatchObject({ status: 200 });
    expect(await git.refresh(evidenceFound(id, sha(2), 'B-166'))).toMatchObject({ status: 200 });
  }
  const baton = await withCore((core) => outsideWorkRecord(core, 'docs', git.head));
  const at = baton.observed_at;
  const headSha = sha(8);
  const approval = `${open.url}#pullrequestreview-5`;
  const attestations = classify([{ ...open, headSha, headPush: { at: at + 2, actor: 'fixer', changesWork: true }, reviews: [
    { author: 'reviewer', state: 'CHANGES_REQUESTED', submittedAt: at + 1, headSha: sha(4) },
    { author: 'reviewer', state: 'APPROVED', submittedAt: at + 3, headSha, url: approval },
  ] }], { graph, record: { ...baton, sha: git.head, runner_pushers: ['runner'] } });
  expect(attestations.map((a) => a.ref)).toEqual([approval, headSha]);
  expect(await git.refresh({ attestations })).toMatchObject({ status: 200 });
  if (exhausted === 'verdict') {
    expect(await placement()).toEqual([{ station: 'fixed', next_leg: 'reconcile' }]);
    expect(await withCore((core) => core.outsideWork.displaced('docs:B-166'))).toEqual({ station: 'fixed', leg: 'review' });
    expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toContainEqual({ ref: approval, kind: 'fact' });
  } else {
    expect(await placement()).toEqual([{ station: 'fixed', next_leg: 'review' }]);
    expect(await rows("SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'arrival-unapplied' AND json_extract(detail_json, '$.ref') = ?", 'docs:B-166', approval)).toHaveLength(1);
  }
});

it('posts merged-early to a narrowed course and queues its reconcile leg', async () => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, 'merged-by-hand': { ...CREATE_PR_COURSE.legs['merged-by-hand'], from: ['reviewed'] } } };
  const git = await setup(graph);
  const opened = classify([pr(1, { head: 'work/B-166', state: 'open', author: 'person' })], { graph });
  expect(await git.post({ attestations: opened })).toMatchObject({ status: 200 });
  const attestations = classify([pr(1, { head: 'work/B-166' })], { station: 'pr-open', graph });
  expect(attestations.map((a) => a.value)).toEqual([{ ref: sha(1), kind: 'merged-early' }]);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'pr-open', next_leg: 'reconcile' }]);
});

it.each([[3, 1], [1, 3]])('restores the displaced leg at the first exhausted limit (runs %i, retries %i)', async (max_runs, max_failed) => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, reconcile: { ...CREATE_PR_COURSE.legs.reconcile, max_runs } } };
  const git = await setup(graph);
  await setRepositoryRetry('docs', { backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed });
  const attestations = classify(facts166);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(claim.json).toMatchObject({ displaced: 'implement' });
  expect((await advance('vm-a', runner.secret, claim.json.claim_id, { leg: 'reconcile' })).status).toBe(200);
  expect((await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'released:cannot-finish:transient' })).status).toBe(200);
  expect(await git.refresh({ attestations })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' })).status).toBe(200);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(4);
});

it('restores and offers the displaced leg after repeated pre-start reconcile failures', async () => {
  const git = await setup();
  await setRepositoryRetry('docs', { backoff: { first_s: 1, factor: 1, cap_s: 1 }, max_failed: 2 });
  const attestations = classify(facts166);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const now = await withCore((core) => core.now());
  for (let i = 0; i < 2; i++) {
    await setClock(now + i * 2000);
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
    expect(claim.json).toMatchObject({ displaced: 'implement', legs: ['reconcile'] });
    expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'released:cannot-finish:transient' })).toMatchObject({ status: 200 });
    expect(await git.refresh({ attestations })).toMatchObject({ status: 200 });
  }
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' })).json.legs).toEqual(['implement']);
});

it.each(['closed', 'closed after approval', 'rounds spent'] as const)('queues conclude from the new review-pr station function when %s', async (when) => {
  const graph = REVIEW_PR_COURSE;
  const git = new Git();
  git.registry = [course(3, 2, { course: graph })];
  const ticket = { id: 'B-166', repos: [], course: { prs: ['https://github.com/org/repo/pull/1'] }, depends_on: [], blocked_by: [] } as unknown as SourceTicket;
  const stations = (extra: Partial<PrFact>) => stationsReviewPr({ tickets: [ticket], facts: [pr(1, extra)], closed: new Set(), repository: 'org/repo', graph }).stations['B-166'];
  expect(await git.add('B-166', {}, stations({ state: 'open' })).post()).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'requested', next_leg: 'review' }]);
  const trigger = when === 'closed' ? { state: 'closed' as const } : when === 'closed after approval' ? {
    state: 'closed' as const, reviews: [{ author: 'reviewer', state: 'APPROVED' as const, submittedAt: 20 }],
  } : { state: 'open' as const, pushes: [15, 25, 35],
    reviews: [10, 20, 30].map((submittedAt) => ({ author: 'reviewer', state: 'CHANGES_REQUESTED' as const, submittedAt })) };
  expect(await git.place('B-166', stations(trigger)).post()).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'requested', next_leg: 'conclude' }]);
});

it.each([false, true])('waits at recorded fixed when the review budget is spent (B-419, cross-repository replacement: %s)', async (replacement) => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 1 } } };
  const git = await setup(graph);
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const { json: { claim_id: id } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  const url = `https://github.com/org/${replacement ? 'old' : 'repo'}/pull/1#issuecomment-1`;
  expect((await advance('vm-a', runner.secret, id, { leg: 'implement' })).status).toBe(200);
  expect((await advance('vm-a', runner.secret, id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
  expect((await advance('vm-a', runner.secret, id, { reached: 'reviewed', leg: 'fix', evidence: url })).status).toBe(200);
  expect((await endClaim('vm-a', runner.secret, id, { reached: 'fixed', end_reason: 'suspended:fixed', next: 'review',
    ended_at_sha: sha(2) })).status).toBe(200);
  const facts = [pr(1, { state: 'open', head: 'work/B-166', checks: ['success'],
    reviews: replacement ? [] : [{ author: 'runner', state: 'CHANGES_REQUESTED', submittedAt: 20, url }], commits: [
      { sha: sha(1), at: 10, parent: null, empty: false, message: 'implementation' },
      { sha: sha(2), at: 30, parent: sha(1), empty: false, message: 'fix' },
    ] })];
  if (replacement) {
    facts[0].number = 2;
    // The ticket no longer names org/old, so the forge read contains only its replacement.
    facts[0].repository = 'org/new';
  }
  const sync = async () => {
    const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { ...outsideWorkRecord(core, 'docs', null), sha: null } }));
    const placed = stationsPr({ tickets: [{ id: 'B-166', repos: replacement ? ['org/new'] : [], depends_on: [], blocked_by: [] } as unknown as SourceTicket],
      branchPatterns: ['work/{ticket}'], facts, closed: new Set(), repository: 'org/repo', graph, baton }).stations['B-166'];
    expect(await git.place('B-166', placed).refresh()).toMatchObject({ status: 200 });
  };
  await sync();
  expect(await placement()).toEqual([{ station: 'fixed', next_leg: 'adjudicate' }]);
  expect(await rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', 'docs:B-166')).toEqual([]);
  await sync();
  expect(await rows('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', 'docs:B-166')).toEqual([{ decision_id: 'review-rounds-1' }]);
  await withCore((core) => core.claims.resolveDecision('owner', 'docs:B-166', { decision: 'review-rounds-1', answer: 'round' }));
  await sync();
  expect(await placement()).toEqual([{ station: 'fixed', next_leg: 'review' }]);
});

it('replaces an offered review when replacement PR CI turns red at recorded reviewed (B-419)', async () => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 2 } } };
  const git = await setup(graph);
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const { json: { claim_id: id } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  const approved = 'https://github.com/org/retained/pull/1#issuecomment-1';
  const refused = 'https://github.com/org/old/pull/2#issuecomment-2';
  expect((await advance('vm-a', runner.secret, id, { leg: 'implement' })).status).toBe(200);
  expect((await advance('vm-a', runner.secret, id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
  expect((await advance('vm-a', runner.secret, id, { reached: 'reviewed', leg: 'review', evidence: approved })).status).toBe(200);
  expect((await endClaim('vm-a', runner.secret, id, { reached: 'reviewed', end_reason: 'suspended:reviewed', next: 'fix', ended_at_sha: refused,
    finished_self_loop: true })).status).toBe(200);
  expect(await git.refresh(evidenceFound(id, refused, 'B-166'))).toMatchObject({ status: 200 });

  const retained = pr(1, { state: 'open', head: 'work/B-166', repository: 'org/retained', checks: ['success'],
    reviews: [{ author: 'runner', state: 'APPROVED', submittedAt: 20, url: approved }] });
  const replacement = pr(3, { state: 'open', head: 'work/B-166', repository: 'org/new', pushedAt: 30 });
  const sync = async (checks: string[]) => {
    const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { ...outsideWorkRecord(core, 'docs', null), sha: null } }));
    const placed = stationsPr({ tickets: [{ id: 'B-166', repos: ['org/retained', 'org/new'], depends_on: [], blocked_by: [] } as unknown as SourceTicket],
      branchPatterns: ['work/{ticket}'], facts: [retained, { ...replacement, checks }], closed: new Set(), repository: 'org/repo', graph, baton }).stations['B-166'];
    expect(await git.place('B-166', placed).refresh()).toMatchObject({ status: 200 });
  };
  const next = () => rows('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ?', 'docs:B-166');
  const offerable = () => rows('SELECT leg FROM ready_tickets WHERE ticket_id = ?', 'docs:B-166');
  await sync(['success']);
  expect(await placement()).toEqual([{ station: 'reviewed', next_leg: 'adjudicate' }]);
  expect(await offerable()).toEqual([]);
  await withCore((core) => core.claims.resolveDecision('owner', 'docs:B-166', { decision: 'review-rounds-2', answer: 'round' }));
  await sync(['success']);
  expect(await next()).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  expect(await offerable()).toEqual([{ leg: 'review' }]);

  await sync(['failure']);
  expect(await placement()).toEqual([{ station: 'reviewed', next_leg: 'fix' }]);
  expect(await next()).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
  expect(await offerable()).toEqual([{ leg: 'fix' }]);
  await sync([]);
  expect(await next()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  expect(await offerable()).toEqual([]);
  await sync(['success']);
  expect(await next()).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  expect(await offerable()).toEqual([{ leg: 'review' }]);
});

it('accepts and keeps the entire outside-work window above the old 100-attestation limit', async () => {
  const git = await setup();
  const attestations = classify(Array.from({ length: 120 }, (_, i) => pr(i + 1, { title: 'Deliver B-166' })));
  expect(attestations).toHaveLength(120);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(120);
});

it.each(['oversized list', 'oversized envelope'])('accepts a signed outside-work window with an %s only with its complete board', async (size) => {
  const git = await setup();
  const syncKey = await makeKey('ssh-ed25519', 'docs-sync');
  await withCore((core) => core.registry.addSyncKey('docs', syncKey.publicKey, 'sync', 'admin:test', []));
  const limit = MAX_SIGNED_BODY;
  const reading = classify(Array.from({ length: 7200 }, (_, i) => pr(i + 1, { title: 'Deliver B-166',
    url: `https://github.com/org/repo/pull/${String(i).padStart(4, '0')}#\u00e9` })));
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const fit = Math.floor((limit - 1) / (bytes(reading[0]) + 1));
  const attestations = reading.slice(0, size === 'oversized list' ? fit + 500 : fit);
  expect(bytes(attestations) > limit).toBe(size === 'oversized list');
  const shaBefore = git.head;
  const reservation = await keyCall(syncKey, '/v1/sync/observation', {});
  expect(reservation.status).toBe(200);
  const { observation } = reservation.json;
  const headAfter = sha(8);
  const board = git.body(headAfter, shaBefore, { observation, attestations });
  expect(bytes(board)).toBeGreaterThan(limit);
  let staged = 0;
  const post = async (part: Record<string, unknown>) => {
    expect(bytes(part)).toBeLessThanOrEqual(limit);
    const res = await keyCall(syncKey, '/v1/sync/board', part);
    if ('attestation_part' in part) {
      staged++;
      expect(res.status).toBe(200);
      expect((await keyCall(syncKey, '/v1/sync/head')).json).toMatchObject({ sha: shaBefore });
      expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toEqual([]);
    }
    return { ok: res.status === 200, status: res.status };
  };
  expect(await postAttestationParts(board, post, limit)).toEqual({ ok: true, status: 200 });
  expect(staged).toBeGreaterThan(0);
  expect((await keyCall(syncKey, '/v1/sync/head')).json).toMatchObject({ sha: headAfter });
  expect(await rows('SELECT count(*) AS n FROM ticket_evidence WHERE ticket_id = ?', 'docs:B-166')).toEqual([{ n: attestations.length }]);
});

it.skipIf(HOST !== 'local')('posts a CI bearer board larger than the signed body limit without attestation parts', async () => {
  const repo = new GitRepo('baton-309-ci-');
  try {
    repo.write('.baton/baton.json', JSON.stringify({ courses: [{ id: 'create-pr', version: 3 }] }));
    repo.write('.baton/courses/create-pr/course.json', JSON.stringify(CREATE_PR_COURSE));
    repo.write('.baton/tickets.mjs', `export default { tickets: () => ({ closed: [], tickets: Array.from({ length: 800 }, (_, n) => ({
      id: 'B-' + n, path: 'tickets/B-' + n + '.mdx', course_id: 'create-pr', title: '\\u754c'.repeat(480),
      requires: [], depends_on: [], blocked_by: [], repos: [], operator_only: false, expedite: false, rank: n,
    })) }) };`);
    repo.write('facts.json', '[]');
    const head = repo.commit();
    const token = await syncToken();
    const posts: number[] = [];
    const logs: string[] = [];
    const code = await syncMain({ root: repo.dir, url: ORIGIN, factsFile: join(repo.dir, 'facts.json'), token, log: (line) => logs.push(line),
      transport: async (req) => {
        if (new URL(req.url).pathname === '/v1/sync/board') {
          const text = await req.clone().text();
          const board = JSON.parse(text);
          expect(board).not.toHaveProperty('attestation_part');
          expect(board).not.toHaveProperty('attestation_parts');
          expect(board.attestations.map((a: { type: string }) => a.type)).toEqual(Array(800).fill('std:work-head@1'));
          posts.push(Buffer.byteLength(text));
        }
        const res = await hostCall(req);
        if (!res.ok) logs.push(await res.clone().text());
        return res;
      } });
    expect(code, logs.join('\n')).toBe(0);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toBeGreaterThan(MAX_SIGNED_BODY);
    expect(await (await syncCall('/v1/sync/head')).json()).toMatchObject({ sha: head });
  } finally {
    repo.dispose();
  }
});

it('discards staged attestations when the final board omits a part, then accepts a fresh reading', async () => {
  const git = await setup();
  const attestations = classify(facts166);
  const { json: { observation } } = await observe();
  const stage = { observation, attestation_part: 1, attestations };
  expect((await syncCall('/v1/sync/board', stage)).status).toBe(200);
  expect((await syncCall('/v1/sync/board', stage)).status).toBe(200);
  expect(await git.refresh({ observation })).toMatchObject({ status: 400 });
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toEqual([]);
  expect(await git.refresh({ attestations })).toMatchObject({ status: 200 });
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(attestations.length);
});

it('posts both outside-work and confirmation attestations in the same board', async () => {
  const git = await setup();
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const { json: { claim_id: claim } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(await advance('vm-a', runner.secret, claim, { leg: 'implement' })).toMatchObject({ status: 200 });
  const ref = sha(3);
  expect(await endClaim('vm-a', runner.secret, claim, { reached: 'pr-open', next: 'run-tests', end_reason: 'suspended:pr-open', ended_at_sha: ref })).toMatchObject({ status: 200 });
  const outside = classify(facts166);
  const { attestations: confirmation } = evidenceFound(claim, ref, 'B-166');
  const attestations = syncAttestations(outside, confirmation, [], 1);
  expect(await git.refresh({ attestations })).toMatchObject({ status: 200, confirmed: 1 });
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(outside.length);
});

it('checks merge ownership once across tickets, only for candidate commit mentions', () => {
  const tickets = ['B-1', 'B-2'].map(id => ({ id, repos: [], course: { prs: [] } } as unknown as SourceTicket));
  // The PR belongs to another ticket. Its merge cannot count as outside work for either one.
  const facts = [pr(1, { head: 'work/B-3' }), pr(2), pr(3)];
  const ownPr = vi.fn((p: PrFact) => p.head === 'work/B-3');
  const read = (commits: MentionCommit[]) => outsideAttestations({
    tickets, facts, graph: graphOf(CREATE_PR_COURSE), patterns: ['work/{ticket}'],
    repository: 'org/repo', record, commits, mentionSince: null,
    ticketDir: 'tickets', filingCommit: () => null, ownPr,
  });
  expect(read([])).toEqual([]);
  expect(ownPr).not.toHaveBeenCalled();
  const commits = [1, 2].map(n => ({ sha: sha(n), message: 'B-1 and B-2', paths: ['src/change.ts'] }));
  expect(read(commits).map(a => [a.ticket, a.ref])).toEqual([['B-1', sha(2)], ['B-2', sha(2)]]);
  expect(ownPr.mock.calls.map(([p]) => p.number)).toEqual([1, 2]);
});

it('only posts first-parent commit mentions that survive each exclusion', () => {
  const commits = ['tickets/B-166.mdx', '.baton/baton.json', 'filed', 'claim', 'merged', 'many', 'substring', 'actual'].map((path, i) => ({
    sha: sha(i + 1), paths: [path], message: path === 'many' ? 'B-166 B-1 B-2 B-3' : path === 'substring' ? 'B-1660' : 'B-166',
  }));
  const options = { commits, record: { ...record, claim_shas: { 'B-166': [sha(4)] } }, filing: sha(3) };
  const own = pr(5, { head: 'work/B-166' });
  expect(classify([own], options).filter((a) => a.type === 'std:evidence@1').map((a) => a.ref)).toEqual([sha(8)]);
  expect(classify([own], { ...options, station: 'merged' })).toEqual([]);
});

it('leaves outside evidence waiting behind a person leg', async () => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, reconcile: { ...CREATE_PR_COURSE.legs.reconcile,
    from: [...CREATE_PR_COURSE.legs.reconcile.from, 'delivered'] } } };
  const git = await setup(graph);
  // Queue a person leg via the real reconcile end; additional evidence cannot displace it.
  const attestations = classify(facts166);
  expect(await git.post({ attestations })).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const { json: { claim_id: id } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect((await advance('vm-a', runner.secret, id, { leg: 'reconcile' })).status).toBe(200);
  expect((await endClaim('vm-a', runner.secret, id, { reached: 'delivered', next: 'confirm', end_reason: 'done' })).status).toBe(200);
  expect(await git.refresh({ attestations: classify([pr(9, { title: 'Deliver B-166' })], { station: 'delivered' }) })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'delivered', next_leg: 'confirm' }]);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(1);
});

it('leaves outside evidence waiting behind a suspended leg', async () => {
  const git = await setup();
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const { json: { claim_id: id } } = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect((await advance('vm-a', runner.secret, id, { leg: 'implement' })).status).toBe(200);
  expect((await endClaim('vm-a', runner.secret, id, { reached: 'filed', next: 'implement', end_reason: 'suspended:filed' })).status).toBe(200);
  expect(await git.refresh({ attestations: classify(facts166) })).toMatchObject({ status: 200 });
  expect((await claimRow(id)).confirmed_at).not.toBeNull();
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(4);
});

it('keeps a policy-refused hand merge as evidence, including under a pre-evidence policy', async () => {
  const git = await setup();
  const [previous] = await rows<{ version: number; policy_json: string; hash: string; changed_by: string; at: number }>(
    'SELECT version, policy_json, hash, changed_by, at FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'docs');
  const policy = JSON.parse(previous.policy_json) as { attestations: Record<string, unknown> };
  delete policy.attestations['std:arrival@1'];
  delete policy.attestations['std:evidence@1'];
  await withCore((core) => seedRepositoryPolicyIn(core.store, {
    repository_id: 'docs', version: previous.version + 1, policy_json: JSON.stringify(policy), hash: 'a'.repeat(64), previous_hash: previous.hash,
    changed_by: previous.changed_by, at: previous.at, approver: null, preset: null,
  }));
  const attestations = classify([pr(1, { head: 'work/B-166' })]);
  expect(await git.post({ attestations: [...attestations, ...classify(facts166)] })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'filed', next_leg: 'reconcile' }]);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toContainEqual({ ref: sha(1), kind: 'merged-early' });
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toHaveLength(5);
});

it('stores a new fact ref as evidence when the fact leg has no runs left', async () => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs,
    'reviewed-by-hand': { ...CREATE_PR_COURSE.legs['reviewed-by-hand'], max_runs: 1 } } };
  const git = await setup(graph);
  expect(await git.post({ attestations: classify([pr(1, { head: 'work/B-166', state: 'open', author: 'person' })]) })).toMatchObject({ status: 200 });
  const review = (n: number) => ({ type: 'std:arrival@1', ticket: 'B-166', ref: `https://github.com/org/repo/pull/1#pullrequestreview-${n}`,
    value: { leg: 'reviewed-by-hand', reached: 'reviewed', next: 'run-tests' } });
  expect(await git.post({ attestations: [review(2), review(3)] })).toMatchObject({ status: 200 });
  expect(await placement()).toEqual([{ station: 'reviewed', next_leg: 'reconcile' }]);
  expect(await withCore((core) => core.outsideWork.evidence('docs:B-166'))).toEqual([{ ref: review(3).ref, kind: 'fact' }]);
});

function reconciliationCliFixture() {
  vi.stubEnv('GH_TOKEN', undefined);
  vi.stubEnv('GITHUB_TOKEN', undefined);
  vi.stubEnv('BATON_GITHUB_API_URL', undefined);
  vi.stubEnv('BATON_GITHUB_TOKEN_FILE', undefined);
  vi.stubEnv('BATON_GITHUB_GIT_URL', undefined);
  return () => { vi.unstubAllEnvs(); };
}

it('checks all mapped repositories before accepting at merged', async ({ onTestFinished }) => {
  onTestFinished(reconciliationCliFixture());
  const ask = { checkout: '.', ticket: { id: 'B-166' }, ticketText: null, from: 'filed', displaced: 'implement',
    repositories: ['org/sibling'], branchPatterns: ['work/{ticket}'], to: { merged: null }, branch: 'main' };
  const mapped = (state: 'closed' | 'open', merged: boolean, headRepo = 11) => ({ number: 1, head: { ref: 'work/B-166', repo: { id: headRepo } }, base: { ref: 'main', repo: { id: 11 } }, state,
    merged_at: merged ? '2026-11-20' : null, merge_commit_sha: merged ? sha(4) : null });
  let sibling: unknown[] = [mapped('open', false)];
  const run: PrExec = (cmd, args) => {
    if (cmd === 'git') return 'https://github.com/org/repo.git';
    if (args[3]?.endsWith('/pulls/1')) return JSON.stringify(mapped('closed', true));
    if (args.at(-1)?.includes('?state=all')) return JSON.stringify([args.at(-1)?.includes('/sibling/') ? sibling : [mapped('closed', true)]]);
    return JSON.stringify({ default_branch: 'main' });
  };
  const answer = `at merged ${pr(1).url}`;
  await expect(reconcileAnswer(answer, ask, run)).rejects.toThrow(/not all mapped repositories/);
  sibling = [];
  await expect(reconcileAnswer(answer, ask, run)).rejects.toThrow(/not all mapped repositories/);
  sibling = [mapped('closed', true, 12)];
  await expect(reconcileAnswer(answer, ask, run)).rejects.toThrow(/not all mapped repositories/);
  await expect(reconcileAnswer(answer, { ...ask, ticketText: '---\nprs: [https://github.com/org/sibling/pull/1]\n---\n' }, run)).resolves.toMatchObject({ reached: 'merged' });
  sibling = [mapped('closed', true)];
  await expect(reconcileAnswer(answer, ask, run)).resolves.toMatchObject({ reached: 'merged', next: null });
});

it('rejects a superseded reconcile verdict even when it names the current head', async ({ onTestFinished }) => {
  onTestFinished(reconciliationCliFixture());
  const ask = { checkout: '.', ticket: { id: 'B-166' }, ticketText: null, from: 'pr-open', displaced: 'review',
    branchPatterns: ['work/{ticket}'], to: { reviewed: 'merge' }, branch: 'main' };
  const review = (id: number, state: string) => ({ user: { login: 'reviewer' }, state, submitted_at: `2026-11-${id}T00:00:00Z`,
    html_url: `${pr(1).url}#pullrequestreview-${id}`, commit_id: sha(1) });
  const reviews = [review(20, 'APPROVED')];
  const text = '<!-- baton:verdict changes -->';
  const created_at = '2026-11-21T00:00:00Z';
  const comment = { user: { login: 'reviewer' }, body: text, created_at };
  const comments = [comment, { ...comment, updated_at: '2026-11-22T00:00:00Z' }];
  const textReview = { ...review(21, 'COMMENTED'), body: text };
  const run: PrExec = (cmd, args) => {
    if (cmd === 'git') return 'https://github.com/org/repo.git';
    if (args[3]?.endsWith('/pulls/1')) return JSON.stringify({ number: 1, state: 'open', head: { ref: 'work/B-166', sha: sha(1), repo: { id: 11 } }, base: { ref: 'main', repo: { id: 11 } } });
    const path = args.at(-1)!;
    if (path.includes('/reviews?')) return JSON.stringify([reviews]);
    if (path.includes('/comments?')) return JSON.stringify([comments]);
    if (path.includes('/permission')) return '{"permission":"write"}';
    return '{"default_branch":"main"}';
  };
  const answer = `at reviewed ${reviews[0].html_url}`;
  reviews.push(textReview);
  await expect(reconcileAnswer(answer, ask, run)).resolves.toMatchObject({ reached: 'reviewed', next: 'merge' });
  comments.push({ ...comment, updated_at: created_at });
  await expect(reconcileAnswer(answer, ask, run)).rejects.toThrow(/not the latest qualifying verdict/);
  comments.pop();
  reviews.push(review(21, 'CHANGES_REQUESTED'));
  await expect(reconcileAnswer(answer, ask, run)).rejects.toThrow(/not the latest qualifying verdict/);
});
