import { expect, it } from 'vitest';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { RUNNER_LEG_KIND } from '../../src/shared/runnerProtocol';
import { STD } from '../../src/shared/std.mjs';
import { advance, claimItem, claimRow, course, cutover, endClaim, Git, INFERS, placed, register, rows, seedPosition, setClock, tick, withCore } from '../helpers';

const START = Date.parse('2026-12-06T09:00:00Z');
const END = START + 10_000;
const { decide, ...rest } = CREATE_PR_COURSE.legs;
const ordinary = Object.fromEntries(Object.entries(rest).filter(([, leg]) => !('arrives' in leg) && !('reconciles' in leg)));
const first = { ...decide, max_runs: 1, expires: { after_s: 60, reached: 'adjudicated' } };

async function setup({ person = true, exhausted = false, second = false, loop = false } = {}) {
  await setClock(START);
  const git = new Git();
  git.registry = [course(3, 3, { id: 'create-pr', course: { ...CREATE_PR_COURSE, legs: {
    ...ordinary, decide: person ? first : { ...decide, from: ['reviewed', 'pr-open', 'adjudicated'] },
    ...(second ? { 'ask-again': first } : {}),
  } } })];
  const path: [string, string][] = [['implement', 'pr-open']];
  if (exhausted || loop) path.push(['fix', 'fixed']);
  if (exhausted) path.push(['decide', 'fixed']);
  const prior = placed(exhausted || loop ? 'fixed' : 'pr-open', path, [['fix', 'ready']]);
  git.add('P', { course_id: 'create-pr' }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  await seedPosition('docs:P', prior);
  const runner = await register('vm-a', {
    ...INFERS,
    protocol: { leg_kinds: [RUNNER_LEG_KIND], output_schemas: Object.keys(STD) },
    courses: [{ repository: 'docs', course: 'create-pr', version: 3 }],
  });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(claim).toMatchObject({ status: 200 });
  const id = claim.json.claim_id as number;
  const move = (body: Record<string, unknown>) => advance('vm-a', runner.secret, id, body);
  const end = (body: Record<string, unknown> = {}) => endClaim('vm-a', runner.secret, id, { end_reason: 'suspended:fixed', ...body });
  expect(await move({ leg: 'fix' })).toMatchObject({ status: 200 });
  if (!loop) expect(await move({ reached: 'fixed' })).toMatchObject({ status: 200, json: { station: 'fixed' } });
  await setClock(END);
  return { git, id, end, path };
}

const position = async () => (await rows('SELECT station, path_len, next_leg, next_source, person_expires_at FROM ticket_stations WHERE ticket_id = ?', 'docs:P'))[0];
const questions = () => withCore((core) => core.questions.queuedQuestions('docs'));
const notices = () => rows(`SELECT type, raised_at FROM conditions WHERE ticket_id = ? AND outcome = 'open'
  AND (type = 'baton.missing-next' OR type LIKE 'baton.selection-%')`, 'docs:P');

async function expectContinuation(next: string, next_source: string, reason: string) {
  const history = await rows<{ kind: string; claim_id: number; run_id: string; detail_json: string | null }>(
    'SELECT kind, leg, reached, next_leg, claim_id, run_id, detail_json FROM ticket_history WHERE ticket_id = ?', 'docs:P');
  const arrivals = history.filter((row) => row.kind === 'leg-finished');
  expect(arrivals).toEqual([expect.objectContaining({ leg: 'fix', reached: 'fixed' })]);
  expect(history.filter((row) => row.kind === 're-routed')).toEqual([expect.objectContaining({
    kind: 're-routed', reached: 'fixed', next_leg: next, claim_id: arrivals[0].claim_id, run_id: arrivals[0].run_id,
    detail_json: JSON.stringify({ next_source, reason }),
  })]);
}

it.each([
  [{}, 'arrival-without-next'],
  [{ verdict: { invalid: true } }, 'arrival-without-next'],
  [{ verdict: { attention: 'The runner legs are exhausted' } }, 'selection-attention'],
])('S-BTN-390 asks at end and takes the first eligible person leg: %j', async (body, reason) => {
  const { end, git, path } = await setup({ second: true });
  expect(await position()).toMatchObject({ station: 'fixed', next_leg: null });
  expect(await questions()).toEqual([]);
  expect(await end(body)).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ path_len: path.length + 1, next_leg: 'decide', next_source: 'baton', person_expires_at: END + 60_000 });
  const expected = [expect.objectContaining({ leg: 'decide', question_id: 'decide-1', text: { question: 'what next?' },
    // R-BTN-116: waive-tests is available only with its head-scoped question.
    options: [expect.objectContaining({ id: 'fix', reached: 'reviewed' }),
      expect.objectContaining({ id: 'retest', reached: 'fixed' }),
      expect.objectContaining({ id: 'accept', reached: 'adjudicated' })] })];
  expect(await questions()).toEqual(expected);
  expect(await notices()).toEqual([]);
  expect(await end(body)).toMatchObject({ status: 200 });
  await expectContinuation('decide', 'baton', reason);
  git.add('P', { course_id: 'create-pr', question: { id: 'from-git' } }, placed('fixed', [...path, ['fix', 'fixed']], [['decide', 'ready']]));
  await setClock(END + 20_000);
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await questions()).toEqual(expected);
  expect(await position()).toMatchObject({ person_expires_at: END + 60_000 });
});

it.each([false, true])('S-BTN-390 skips an exhausted person leg (another has runs left: %s)', async (second) => {
  const { end } = await setup({ exhausted: true, second });
  expect(await end({ verdict: { attention: 'No runner leg has runs left' } })).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ next_leg: second ? 'ask-again' : null });
  expect(await notices()).toEqual(second ? [] : [{ type: 'baton.selection-attention', raised_at: END }]);
});

it.each([false, true])('S-BTN-390 raises one notice in the end transaction and closes it on queue (attention: %s)', async (attention) => {
  const { end, git, path } = await setup({ person: false });
  expect(await end(attention ? { verdict: { attention: 'No runner leg has runs left' } } : {})).toMatchObject({ status: 200 });
  const expected = [{ type: attention ? 'baton.selection-attention' : 'baton.missing-next', raised_at: END }];
  expect(await position()).toMatchObject({ next_leg: null });
  expect(await notices()).toEqual(expected);
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(await notices()).toEqual(expected);
  git.place('P', placed('fixed', [...path, ['fix', 'fixed']], [['run-tests', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ next_leg: 'run-tests' });
  expect(await notices()).toEqual([]);
});

it('S-BTN-390 preserves an explicit runner continuation', async () => {
  const { end } = await setup();
  expect(await end({ next: 'run-tests' })).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ next_leg: 'run-tests', next_source: 'holder' });
  expect(await questions()).toEqual([]);
  await expectContinuation('run-tests', 'holder', 'end-next');
});

it('S-BTN-390 does not ask on a lease lapse', async () => {
  const { id } = await setup();
  await setClock(START + 899_999);
  await tick();
  await setClock(START + 900_000);
  await tick();
  expect(await claimRow(id)).toMatchObject({ status: 'reaped' });
  expect(await position()).toMatchObject({ next_leg: null });
  expect(await questions()).toEqual([]);
  expect(await notices()).toEqual([]);
});

it('S-BTN-390 does not ask on a completed self-loop end', async () => {
  const { end } = await setup({ loop: true });
  expect(await end({ finished_self_loop: true, ended_at_sha: 'a'.repeat(40) })).toMatchObject({ status: 200 });
  expect(await position()).toMatchObject({ next_leg: null });
  expect(await questions()).toEqual([]);
  expect(await notices()).toEqual([]);
});
