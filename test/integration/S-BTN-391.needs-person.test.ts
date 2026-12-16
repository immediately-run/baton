// S-BTN-391 (R-BTN-195): an interrupt queues a person instead of charging a retry.
import { expect, it } from 'vitest';
import { validateCourse } from '../../src/core/course';
import { advance, claimItem, course, cutover, endClaim, Git, placed, recommended, register, rows, seedPosition, withCore } from '../helpers';

const graph = {
  start: 'filed', start_leg: 'implement', end: ['done'],
  stations: { filed: {}, fixed: {}, done: {} },
  legs: {
    implement: { from: ['filed'], to: 'fixed' },
    fix: { from: ['fixed'], to: 'done', needs_person: 'decide' },
    decide: { kind: 'person', from: ['fixed'], to: 'done', asks: 'owner', options: [{ id: 'accept', reached: 'done' }] },
  },
};

it('validates needs_person only on runner legs and only naming a person leg in the course', () => {
  expect(validateCourse(graph)).toEqual([]);
  for (const [leg, value] of [['fix', 'absent'], ['fix', 'implement'], ['fix', true], ['decide', 'decide']] as const) {
    const changed = { ...graph.legs[leg], needs_person: value };
    expect(validateCourse({ ...graph, legs: { ...graph.legs, [leg]: changed } })).toContainEqual(expect.objectContaining({ path: `legs.${leg}.needs_person` }));
  }
});

it.each(['routed', 'undeclared', 'wrong departure'] as const)('handles a needs-person end: %s', async (scenario) => {
  const git = new Git();
  const wrongDeparture = scenario === 'wrong departure';
  const station = wrongDeparture ? 'filed' : 'fixed';
  const path: [string, string][] = wrongDeparture ? [] : [['implement', 'fixed']];
  const legs = { ...graph.legs,
    ...(scenario === 'undeclared' ? { fix: { from: ['fixed'], to: 'done' } } : {}),
    ...(wrongDeparture ? { implement: { ...graph.legs.implement, needs_person: 'decide' } } : {}),
  };
  const leg = wrongDeparture ? 'implement' : 'fix';
  const prior = placed(station, path, [[leg, 'ready']]);
  git.registry = [course(1, 1, { id: 'create-pr', course: { ...graph, legs } })];
  git.add('P', { course_id: 'create-pr' }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  if (path.length) await seedPosition('docs:P', prior);
  const runner = await register('vm-a', { courses: [{ repository: 'docs', course: 'create-pr', version: 1 }] });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:P' });
  expect(claim, JSON.stringify(claim.json)).toMatchObject({ status: 200 });
  const id = claim.json.claim_id;
  const began = await advance('vm-a', runner.secret, id, { leg });
  expect(began).toMatchObject({ status: 200 });
  const message = 'Which outcome should we use? ' + 'Context for the owner. '.repeat(12);
  const reason = 'released:cannot-finish:spec';
  const body = { end_reason: reason, reached: station, next: leg, detail: 'Not the question', error: { type: 'error.needs-person', message } };
  expect(await endClaim('vm-a', runner.secret, id, body)).toMatchObject({ status: 200 });
  const claimRow = (await rows('SELECT station, status, end_reason, end_detail, failed_attempt FROM claims WHERE id = ?', id))[0];
  const queue = () => rows('SELECT station, path_len, next_leg, next_source FROM ticket_stations WHERE ticket_id = ?', 'docs:P');
  const holds = await rows('SELECT hold_reason FROM ticket_overrides WHERE ticket_id = ? AND hold = 1', 'docs:P');
  const needsYou = () => withCore((core) => core.questions.queuedQuestions('docs'));
  expect(claimRow).toMatchObject({ station, status: 'released', end_reason: reason });
  if (scenario !== 'routed') {
    expect(holds).toEqual([{ hold_reason: 'non-retryable:spec' }]);
    expect(await needsYou()).toEqual([]);
    return;
  }

  expect(claimRow).toMatchObject({ failed_attempt: 0, end_detail: message.slice(0, 200) });
  expect(holds).toEqual([]);
  expect(await queue()).toEqual([{ station, path_len: path.length, next_leg: 'decide', next_source: 'baton' }]);
  const expected = { question_id: 'decide-1', source: 'needs-person', text: { question: message.slice(0, 200) },
    options: [expect.objectContaining({ id: 'accept', reached: 'done' })] };
  expect(await needsYou()).toMatchObject([expected]);
  expect(await rows('SELECT run_id FROM ticket_questions WHERE ticket_id = ?', 'docs:P')).toEqual([{ run_id: began.json.run_id }]);
  expect(await recommended(runner.id)).not.toContain('docs:P');

  // Neither an identical end nor a sync posting its own question can replace this visit.
  expect(await endClaim('vm-a', runner.secret, id, body)).toMatchObject({ status: 200 });
  git.add('P', { course_id: 'create-pr', question: { id: 'posted-question' } }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await needsYou()).toMatchObject([expected]);
});
