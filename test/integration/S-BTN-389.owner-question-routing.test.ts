// S-BTN-389 (R-BTN-116): the finishing advance queues a person and builds the question atomically.
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { CREATE_PR_COURSE, stationsPr, type PrFact } from '../../src/defaults/course-pr';
import { validateCourse } from '../../src/core/course';
import { outsideWorkRecord } from '../../src/core/sync';
import { prClose } from '../../src/defaults/pr-close';
import { resumedReview, reviewNeedWait, reviewQuestionRecord } from '../../src/defaults/review-question';
import { graphOf } from '../../src/core/graph';
import { decide } from '../../src/runner/protocol';
import { RUNNER_LEG_KIND } from '../../src/shared/runnerProtocol';
import { STD } from '../../src/shared/std.mjs';
import { answerPlan } from '../../cli/baton.mjs';
import { advance, claimItem, course, cutover, endClaim, Git, INFERS, keyCall, placed, recommended, register, rows, seedPosition, setAdminKeys, setClock, SYNC_REPO_PATH, tick, ticket, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';

const ordinaryLegs = Object.fromEntries(Object.entries(CREATE_PR_COURSE.legs).filter(([, leg]) => !('arrives' in leg) && !('reconciles' in leg)));
const PATH: [string, string][] = [['implement', 'pr-open']];
const T0 = Date.parse('2026-12-06T09:00:00Z');
const reviewQuestion = { name: 'review-question', schema: 'std:review-question@1', value: {
  finding: 'Which public names should stay?', question: 'Choose a name', options: ['Keep both', 'Keep the old name'], recommended: 1,
} };
const gateQuestion = { name: 'gate-question', schema: 'std:head-question@1', value: {
  question: 'Waive tests for these two PR heads?', heads: [`org/home#1@${'a'.repeat(40)}`, `org/home#2@${'b'.repeat(40)}`],
} };
const mergeQuestion = { name: 'merge-question', schema: 'std:owner-question@1', value: { question: 'The merge needs an owner' } };
let git: Git;
let admin: TestKey;
let owner: TestKey;
let runner: Awaited<ReturnType<typeof register>>;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  git = new Git();
  git.registry = [course(3, 3, { id: 'create-pr', course: { ...CREATE_PR_COURSE, legs: {
    ...ordinaryLegs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 1,
      outputs: { ...CREATE_PR_COURSE.legs.review.outputs, 'merge-question': { schema: mergeQuestion.schema, required: false },
        'gate-question': { schema: reviewQuestion.schema, required: false } } },
    fix: { ...CREATE_PR_COURSE.legs.fix, outputs: { 'gate-question': { schema: gateQuestion.schema, required: false } } },
    'run-tests': { ...CREATE_PR_COURSE.legs['run-tests'], outputs: { ...CREATE_PR_COURSE.legs['run-tests'].outputs,
      other: { schema: gateQuestion.schema, required: false } } },
  } } })];
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  runner = await register('vm-a', {
    ...INFERS,
    courses: [{ repository: 'docs', course: 'create-pr', version: 3 }],
    protocol: { leg_kinds: [RUNNER_LEG_KIND], output_schemas: Object.keys(STD) },
  });
});

const position = async () => (await rows('SELECT station, next_leg, next_source FROM ticket_stations WHERE ticket_id = ?', 'docs:P'))[0];
const heldPosition = async () => (await rows('SELECT route_station, route_leg, override_kind FROM ticket_overrides WHERE ticket_id = ?', 'docs:P'))[0];
const question = async () => (await withCore((core) => core.questions.queuedQuestions('docs')))[0];
async function start(leg: string, station = 'pr-open', path = PATH) {
  const prior = placed(station, path, [[leg, 'ready']]);
  git.add('P', { course_id: 'create-pr' }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  // The earlier legs are fixture history, not an arrival supplied by the snapshot.
  if (path.length) await seedPosition('docs:P', prior);
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(claim, JSON.stringify(claim.json)).toMatchObject({ status: 200 });
  const began = await move(claim.json.claim_id, { leg });
  expect(began, JSON.stringify(began.json)).toMatchObject({ status: 200 });
  return claim.json.claim_id as number;
}
const move = (claim: number, body: Record<string, unknown>) => advance('vm-a', runner.secret, claim, body);
const end = (claim: number, reached: string) => endClaim('vm-a', runner.secret, claim, { end_reason: `suspended:${reached}`, reached, next: 'decide' });
function answer(option: string) {
  const p = answerPlan('docs:P', option);
  return keyCall(owner, p.path, p.body);
}

async function postStandardPlacement(facts: PrFact[] = [], maxRuns = CREATE_PR_COURSE.legs.review.max_runs) {
  const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { sha: git.head!, ...outsideWorkRecord(core, 'docs', git.head) } }));
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: maxRuns } } };
  const result = stationsPr({ tickets: [ticket('P', { repos: ['org/code'] })], facts, closed: new Set(),
    repository: 'org/home', graph, baton });
  git.place('P', result.stations.P);
  expect(await git.refresh()).toMatchObject({ status: 200 });
  return result.stations.P;
}

it('validates the shipped uncapped person leg', () => {
  expect(CREATE_PR_COURSE.legs.decide).not.toHaveProperty('max_runs');
  expect(validateCourse(CREATE_PR_COURSE)).toEqual([]);
});

it('waits after an owner-only changes verdict without offering fix or spending another attempt', async () => {
  const claim = await start('review');
  const stdout = `Owner-Question: ${JSON.stringify({ ...reviewQuestion.value, ordinary_blockers: 0 })}\nBlocking findings: 1\nchanges`;
  const record = reviewQuestionRecord(stdout, [], false)!;
  expect(record).toEqual(reviewQuestion.value);
  const heads = [{ pr: 'https://github.com/org/code/pull/12', head: 'a'.repeat(40) },
    { pr: 'https://github.com/org/other/pull/25', head: 'b'.repeat(40) }];
  const target = heads[1].pr;
  const targets = {
    forge_home: { forge: 'github' as const, path: 'org/home', webBase: 'https://github.com/org/home' },
    forge_repositories: ['org/code', 'org/other'].map((path, i) => ({
      path, forge: 'github' as const, host: 'github.com', web_base: `https://github.com/${path}`, repo_id: String(i + 1), owner_id: '1',
    })),
  };
  for (const invalid of ['https://github.com/org/other/pull/26', 'https://example.com/Org/Other/pull/25', 'https://github.com/Org/Other/pulls/25']) {
    expect(() => reviewNeedWait(record, 'pr-open', heads, 1, undefined, invalid, targets))
      .toThrow('must name a PR from the live review heads');
  }
  const wait = reviewNeedWait(record, 'pr-open', heads, 1, undefined, 'https://github.com/Org/Other/pull/25', targets)!;
  const need = wait.needs[0];
  expect(need).toMatchObject({ kind: 'person', text: expect.stringContaining(record.question) });
  expect(decide(wait, graphOf(CREATE_PR_COURSE), 'review', 'pr-open')).toEqual({ kind: 'suspend', reached: 'pr-open',
    next: 'review', needs: wait.needs, detail: wait.detail });
  expect(await endClaim('vm-a', runner.secret, claim, { end_reason: 'suspended:pr-open', reached: wait.reached,
    next: wait.next, needs: wait.needs, detail: wait.detail })).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  const show = () => keyCall(owner, '/v1/repositories/docs/tickets/P', undefined, 'GET');
  expect((await show()).json).toMatchObject({ state: 'blocked', position: { station: 'pr-open', next_leg: 'review' },
    outside_needs: [{ ...need, index: 1, met: false, posted_by: { leg: 'review' } }] });
  expect((await keyCall(owner, '/v1/repositories/docs/conditions?person=1&type=baton.person-need', undefined, 'GET')).json.conditions)
    .toMatchObject([{ type: 'baton.person-need', ticket_id: 'docs:P', detail: { index: 1, text: need.text } }]);
  expect(await recommended(runner.id)).not.toContain('docs:P');
  expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' })).status).not.toBe(200);
  expect(await rows('SELECT failed_attempt FROM claims WHERE ticket_id = ?', 'docs:P')).toEqual([{ failed_attempt: 0 }]);
  expect(await rows('SELECT leg, finished_at FROM claim_legs WHERE claim_id = ?', claim)).toEqual([{ leg: 'review', finished_at: null }]);
  expect(await keyCall(owner, '/v1/owner/docs/tickets/P/needs/met', { index: 1, text: need.text })).toMatchObject({ status: 200 });
  const resumed = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(resumed).toMatchObject({ status: 200, json: { legs: ['review'], met_person_needs: [{ text: need.text, posted_by: { leg: 'review' } }] } });
  const { previous_attempts, met_person_needs } = resumed.json;
  expect(resumedReview('pr-open', heads, previous_attempts, undefined)).toBeNull();
  const moved = [{ ...heads[0], head: 'c'.repeat(40) }, heads[1]];
  expect(resumedReview('pr-open', moved, previous_attempts, met_person_needs)).toBeNull();
  expect(reviewNeedWait(record, 'pr-open', moved, 1, met_person_needs)).toBeNull();
  const verdict = resumedReview('pr-open', heads.toReversed(), previous_attempts, met_person_needs);
  expect(verdict).toEqual({ count: 1, pr: target });
  expect(await move(resumed.json.claim_id, { leg: 'review' })).toMatchObject({ status: 200, json: { run: 1 } });
  const close = () => prClose({ checkout: '.', ticket: { id: 'P' }, leg: 'review', ...targets },
    { verdict: 'changes', pr: verdict?.pr, reviewedHeads: heads, openBlockers: verdict?.count }, (cmd, args) => {
      expect(cmd).toBe('gh'); // No checkout branch to infer a target from.
      expect(args).toContain('repos/org/other/issues/25/comments');
      return JSON.stringify({ html_url: `${target}#issuecomment-1` });
    });
  for (const name of ['BATON_GITHUB_API_URL', 'BATON_GITHUB_TOKEN_FILE', 'BATON_GITHUB_GIT_URL', 'GH_TOKEN', 'GITHUB_TOKEN']) vi.stubEnv(name, undefined);
  const evidence = await close().finally(() => vi.unstubAllEnvs());
  expect(evidence).toBe(`${target}#issuecomment-1`);
  const completed = await endClaim('vm-a', runner.secret, resumed.json.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed',
    next: 'fix', ended_at_sha: evidence });
  expect(completed, JSON.stringify(completed.json)).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
});

it('posts a separate review need even if the owner acknowledged identical source text', async () => {
  const original = reviewNeedWait(reviewQuestion.value, 'pr-open', [], 1, undefined)!.needs[0];
  const prior = placed('pr-open', PATH, [['review', 'ready']]);
  git.add('P', { course_id: 'create-pr', outside_needs: [original] }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  await seedPosition('docs:P', prior);
  const met = (index: number, text: string) => keyCall(owner, '/v1/owner/docs/tickets/P/needs/met', { index, text });
  expect(await met(1, original.text)).toMatchObject({ status: 200 });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(claim).toMatchObject({ status: 200, json: { met_person_needs: [{ text: original.text }] } });
  expect(claim.json.met_person_needs[0]).not.toHaveProperty('posted_by');
  const wait = reviewNeedWait(reviewQuestion.value, 'pr-open', [], 1, claim.json.met_person_needs)!;
  expect(wait.needs[0].text).not.toBe(original.text);
  expect(await move(claim.json.claim_id, { leg: 'review' })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'suspended:pr-open', reached: wait.reached,
    next: wait.next, needs: wait.needs })).toMatchObject({ status: 200 });
  expect((await keyCall(owner, '/v1/repositories/docs/tickets/P', undefined, 'GET')).json).toMatchObject({ state: 'blocked',
    outside_needs: [{ ...original, index: 1, met: true }, { ...wait.needs[0], index: 2, met: false, posted_by: { leg: 'review' } }] });
  expect(await met(2, wait.needs[0].text)).toMatchObject({ status: 200 });
});

it('takes the first matching output, refuses a run verdict while queued, and delivers fix-2 as the next input', async () => {
  const claim = await start('review');
  expect(await move(claim, { reached: 'reviewed', next: 'decide', outputs: [mergeQuestion, reviewQuestion] })).toMatchObject({ status: 200, json: { station: 'reviewed' } });
  expect(await position()).toEqual({ station: 'reviewed', next_leg: 'decide', next_source: 'baton' });
  const held = { route_station: 'reviewed', route_leg: 'decide', override_kind: 'baton' };
  expect(await heldPosition()).toEqual(held);
  expect((await keyCall(owner, '/v1/repositories/docs/tickets/P/history', undefined, 'GET')).json.rows).toContainEqual(
    expect.objectContaining({ kind: 'leg-finished', reached: 'reviewed', next_leg: 'decide', detail: { override_kind: 'baton' } }));
  const expected = { question_id: 'decide-1', source: 'output', text: { finding: reviewQuestion.value.finding, question: reviewQuestion.value.question }, options: [
    { id: 'fix-1', reached: 'reviewed', label: 'Keep both', recommended: false }, { id: 'fix-2', reached: 'reviewed', label: 'Keep the old name', recommended: true },
    { id: 'retest', reached: 'fixed' }, { id: 'accept', reached: 'adjudicated' },
  ] };
  expect(await question()).toMatchObject(expected);
  expect((await keyCall(owner, '/v1/repositories/docs/needs-you', undefined, 'GET')).json.questions[0]).toMatchObject(expected);
  expect(await move(claim, { leg: 'fix', verdict: { kind: 'run', leg: 'fix' } })).toMatchObject({ status: 409, json: { rule_code: 'not-selected' } });
  expect(await end(claim, 'reviewed')).toMatchObject({ status: 200 });
  expect(await recommended(runner.id)).not.toContain('docs:P');
  git.add('P', { course_id: 'create-pr', question: { id: 'source-question' } }, placed('reviewed', [...PATH, ['review', 'reviewed']], [['fix', 'ready']]));
  expect(await git.post({ attestations: [{ type: 'std:decision@1', ticket: 'P', ref: 'a'.repeat(40), value: {
    id: 'decide-1', leg: 'decide', option: 'fix-2', reached: 'reviewed',
  } }] })).toMatchObject({ status: 200 });
  expect(await question()).toMatchObject(expected);
  expect(await rows("SELECT 1 FROM events WHERE ticket_id = ? AND kind = 'question-dropped'", 'docs:P')).toHaveLength(1);
  expect(await heldPosition()).toEqual(held);
  expect(await answer('fix-2')).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ station: 'reviewed', next_leg: null });
  expect(await heldPosition()).toEqual({ route_station: null, route_leg: null, override_kind: null });
  await postStandardPlacement();
  expect(await position()).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
  const fix = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(fix).toMatchObject({ status: 200 });
  expect(await move(fix.json.claim_id, { leg: 'fix' })).toMatchObject({ status: 200, json: { inputs: expect.arrayContaining([
    expect.objectContaining({ name: 'answer', value: expect.objectContaining({ option: 'fix-2', ref: 'question:review-question:1' }) }),
  ]) } });
  expect(await move(fix.json.claim_id, { reached: 'fixed', leg: 'review' })).toMatchObject({ status: 200, json: { run: 1 } });
});

it.each([1, 2])('retest schedules a fresh CI-waited review without another gate (limit %i)', async (maxRuns) => {
  git.registry = [course(3, 3, { id: 'create-pr', course: { ...CREATE_PR_COURSE, legs: { ...ordinaryLegs,
    review: { ...CREATE_PR_COURSE.legs.review, max_runs: maxRuns },
  } } })];
  const url = 'https://github.com/org/code/pull/12#issuecomment-34';
  const facts: PrFact[] = [{ number: 12, repository: 'org/code', head: 'claude/P-test', state: 'open', pushedAt: T0,
    checks: ['success'], reviews: [{ url, author: 'reviewer', state: 'CHANGES_REQUESTED', submittedAt: T0 }] }];
  const claim = await start('review');
  expect(await move(claim, { reached: 'reviewed', next: 'decide', evidence: url, outputs: [reviewQuestion] })).toMatchObject({ status: 200 });
  expect(await end(claim, 'reviewed')).toMatchObject({ status: 200 });
  expect(await answer('retest')).toMatchObject({ status: 200, json: { reached: 'fixed', deferred: true } });
  expect(await position()).toMatchObject({ next_leg: 'decide' });
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
  await tick();
  expect(await postStandardPlacement([{ ...facts[0], checks: [null] }], maxRuns)).toMatchObject({ station: 'fixed', next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
  expect(await rows('SELECT leg, cause, path_len FROM run_restarts WHERE ticket_id = ?', 'docs:P')).toEqual([{ leg: 'review', cause: 'grant', path_len: 2 }]);
  expect(await postStandardPlacement(facts, maxRuns)).toMatchObject({ station: 'fixed', next_leg: 'review' });
  await tick();
  expect(await position()).toMatchObject({ station: 'fixed', next_leg: 'review' });
  const review = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(review, JSON.stringify(review.json)).toMatchObject({ status: 200 });
  expect(await move(review.json.claim_id, { leg: 'review' })).toMatchObject({ status: 200, json: { run: 1 } });
  for (let run = 2; run <= maxRuns; run++) {
    expect(await move(review.json.claim_id, { reached: 'reviewed', leg: 'review' })).toMatchObject({ status: 200, json: { run } });
  }
  expect(await move(review.json.claim_id, { reached: 'reviewed', leg: 'review' })).toMatchObject({ status: 409, json: { rule_code: 'max-runs' } });
  const soak = await withCore((core) => core.soak.of('docs', { from: T0, to: T0 + 60_000, max_idle_share: 1, max_stale_s: 3600 }));
  expect(soak.total.course.deviations).not.toContainEqual(expect.objectContaining({ code: 'max-runs' }));
});

it.each([
  { leg: 'run-tests', station: 'pr-open', path: PATH, output: gateQuestion, next: 'review', choice: 'retest' },
  { leg: 'merge', station: 'adjudicated', path: [...PATH, ['review', 'reviewed'], ['adjudicate', 'adjudicated']] as [string, string][], output: mergeQuestion, next: 'run-tests', choice: 'accept' },
])('uses course options for a text-only $output.name', async ({ leg, station, path, output, choice, next }) => {
  const claim = await start(leg, station, path);
  expect(await move(claim, { reached: station, next: 'decide', outputs: [output] })).toMatchObject({ status: 200 });
  expect(await question()).toMatchObject({ source: 'output', text: { question: output.value.question }, options: [{ id: 'fix' }, { id: 'retest' }, { id: 'accept' }, ...(leg === 'run-tests' ? [{ id: 'waive-tests' }] : [])] });
  expect(await end(claim, station)).toMatchObject({ status: 200 });
  expect(await answer(choice)).toMatchObject({ status: 200, json: { deferred: true } });
  expect(await position()).toMatchObject({ next_leg: 'decide' });
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
  await tick();
  await postStandardPlacement();
  expect(await position()).toMatchObject({ next_leg: next });
});

it.each([
  { firstChecks: [null] },
  { firstChecks: ['failure'] },
])('S-BTN-230: sync routes an accepted change by sibling CI before the pre-merge gate (first checks: $firstChecks) (B-427)', async ({ firstChecks }) => {
  const gate = await start('run-tests');
  expect(await move(gate, { reached: 'pr-open', next: 'decide', outputs: [gateQuestion] })).toMatchObject({ status: 200 });
  expect(await end(gate, 'pr-open')).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await answer('accept')).toMatchObject({ status: 200, json: { reached: 'adjudicated' } });

  const sibling: PrFact = { number: 7, repository: 'org/code', head: 'claude/P-code', state: 'open', pushedAt: T0, checks: ['success'], reviews: [] };
  const facts: PrFact[] = [1, 2].map((number) => ({ ...sibling, number, repository: 'org/home', head: `claude/P-${number}` }));
  const sync = (checks: PrFact['checks']) => postStandardPlacement([...facts, { ...sibling, checks }]);
  await sync(['success']);
  const savedPath = async () => (await rows<{ path: string }>('SELECT path FROM ticket_stations WHERE ticket_id = ?', 'docs:P'))[0].path;
  const path = await savedPath();
  // `accept` never queues `merge` directly: the pre-merge gate runs first, once sibling CI allows.
  expect(await position()).toMatchObject({ station: 'adjudicated', next_leg: 'run-tests' });

  for (const checks of [firstChecks, [], ['failure', null], [null], ['success']]) {
    const red = checks.includes('failure');
    const waiting = !red && (checks.length === 0 || checks.includes(null));
    const leg = red ? 'fix' : waiting ? 'merge' : 'run-tests';
    await sync(checks);
    expect(await position()).toMatchObject({ station: 'adjudicated', next_leg: leg });
    expect(await rows('SELECT state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', 'docs:P', leg))
      .toEqual([{ state: waiting ? 'waiting' : 'ready', waiting_on: waiting ? 'ci' : null }]);
    expect(await savedPath()).toBe(path);
  }
});

it.each([
  [{ ...gateQuestion, name: 'other' }],
  [{ name: 'gate-question', schema: gateQuestion.schema, uri: `git:${SYNC_REPO_PATH}@${'a'.repeat(40)}:question.json` }],
])('keeps the course options without a matching inline output (%j)', async (output) => {
  const claim = await start('run-tests');
  expect(await move(claim, { reached: 'pr-open', next: 'decide', outputs: [output] })).toMatchObject({ status: 200 });
  expect(await question()).toMatchObject({ source: null, question_id: null, options: [{ id: 'fix' }, { id: 'retest' }, { id: 'accept' }] });
});

it('does not build a gate question from a fix arrival or offer its scoped option', async () => {
  const claim = await start('fix', 'reviewed', [...PATH, ['review', 'reviewed']]);
  expect(await move(claim, { reached: 'fixed', next: 'decide', outputs: [gateQuestion] })).toMatchObject({ status: 200 });
  expect(await question()).toMatchObject({ source: null, question_id: null, options: [{ id: 'fix' }, { id: 'retest' }, { id: 'accept' }] });
  expect(await end(claim, 'fixed')).toMatchObject({ status: 200 });
  expect(await answer('waive-tests')).toMatchObject({ status: 400 });
});

it('records the scoped answer with a digest of the question’s heads', async () => {
  const claim = await start('run-tests');
  expect(await move(claim, { reached: 'pr-open', next: 'decide', outputs: [gateQuestion] })).toMatchObject({ status: 200 });
  expect(await end(claim, 'pr-open')).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
  expect(await answer('waive-tests')).toMatchObject({ status: 200, json: { reached: 'fixed' } });
  const stored = await rows("SELECT value_json FROM leg_outputs WHERE ticket_id = ? AND leg = 'decide'", 'docs:P');
  const digest = createHash('sha256').update(JSON.stringify(gateQuestion.value.heads)).digest('hex');
  expect(stored.map((row) => JSON.parse(row.value_json as string))).toMatchObject([{ option: 'waive-tests', ref: `question:gate-question:1:${digest}` }]);
});

it('keeps the shipped course arrival and its owner answer through a lagging snapshot', async () => {
  git.registry = [course(3, 3, { id: 'create-pr', course: CREATE_PR_COURSE })];
  const claim = await start('implement', 'filed', []);
  expect(await move(claim, { reached: 'pr-open', leg: 'run-tests' })).toMatchObject({ status: 200 });
  expect(await move(claim, { reached: 'pr-open', next: 'decide', outputs: [gateQuestion] })).toMatchObject({ status: 200 });
  expect(await end(claim, 'pr-open')).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
  expect(await position()).toEqual({ station: 'pr-open', next_leg: 'decide', next_source: 'baton' });
  expect(await heldPosition()).toEqual({ route_station: 'pr-open', route_leg: 'decide', override_kind: 'baton' });
  expect(await keyCall(owner, '/v1/owner/docs/overrides/P', { expedite: true })).toMatchObject({ status: 200 });
  expect(await answer('retest')).toMatchObject({ status: 200, json: { reached: 'fixed' } });
  expect(await heldPosition()).toEqual({ route_station: null, route_leg: null, override_kind: null });
  expect(await rows('SELECT expedite FROM ticket_overrides WHERE ticket_id = ?', 'docs:P')).toEqual([{ expedite: 1 }]);
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await position()).toEqual({ station: 'fixed', next_leg: null, next_source: 'baton' });
  await postStandardPlacement();
  expect(await position()).toEqual({ station: 'fixed', next_leg: 'review', next_source: 'baton' });
});

it('keeps a Baton-queued person leg through repeated syncs without question_from', async () => {
  const { question_from: _bindings, ...decide } = CREATE_PR_COURSE.legs.decide;
  git.registry = [course(3, 3, { id: 'create-pr', course: { ...CREATE_PR_COURSE, legs: { ...ordinaryLegs, decide } } })];
  const claim = await start('review');
  expect(await move(claim, { reached: 'reviewed', next: 'decide' })).toMatchObject({ status: 200 });
  expect(await end(claim, 'reviewed')).toMatchObject({ status: 200 });
  git.place('P', placed('reviewed', [...PATH, ['review', 'reviewed']], [['fix', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await position()).toEqual({ station: 'reviewed', next_leg: 'decide', next_source: 'baton' });
  expect(await question()).toMatchObject({ leg: 'decide', source: null });
  expect(await recommended(runner.id)).not.toContain('docs:P');
  expect(await keyCall(admin, '/v1/admin/freeze', {})).toMatchObject({ status: 200 });
  const seal = await keyCall(admin, '/v1/admin/seal', {});
  expect(seal.status, JSON.stringify(seal.json)).toBe(200);
  const exported = await keyCall(admin, '/v1/admin/export');
  expect(exported.status).toBe(200);
  expect(exported.json.sections.ticket_overrides).toContainEqual(expect.objectContaining({
    ticket_id: 'docs:P', route_station: 'reviewed', route_leg: 'decide', override_kind: 'baton',
  }));
});
