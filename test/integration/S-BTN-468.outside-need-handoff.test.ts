import { expect, it } from 'vitest';
import homeCourse from '../../.baton/courses/create-pr/course.json';
import { splitCourseFile } from '../../src/defaults/repo-source';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { validateCourse } from '../../src/core/course';
import { advance, claimItem, course, cutover, endClaim, Git, INFERS, placed, recommended, register, rows, withCore } from '../helpers';

it.each(['declared', 'refuse'])('S-BTN-468: an unattended implement hands off a proposed need: %s', async (option) => {
  const { graph } = splitCourseFile(homeCourse);
  const { version } = homeCourse;
  expect(validateCourse(graph)).toEqual([]);
  const ticket = 'docs:P';
  const entry = 'person:Sign the form';
  const message = `needs: ${entry} | A signed form is required`;
  const prior = placed('filed', [], [['implement', 'ready']]);
  const git = new Git().add('P', { course_id: 'create-pr' }, prior);
  git.registry = [course(version, 1, { id: 'create-pr', course: graph })];
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  const runner = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'create-pr', version }] });
  const claim = () => claimItem('vm-a', runner.secret, { ticket_id: ticket });
  const start = await claim();
  expect(start, JSON.stringify(start.json)).toMatchObject({ status: 200 });
  const id = start.json.claim_id;
  const started = await advance('vm-a', runner.secret, id, { leg: 'implement' });
  expect(started).toMatchObject({ status: 200, json: { run_id: expect.any(String) } });
  expect(await endClaim('vm-a', runner.secret, id, { end_reason: 'released:cannot-finish:spec', reached: 'filed', next: 'implement',
    error: { type: 'error.needs-person', message } })).toMatchObject({ status: 200 });
  expect(await rows('SELECT station, status, failed_attempt FROM claims WHERE id = ?', id)).toEqual([{ station: 'filed', status: 'released', failed_attempt: 0 }]);
  const queue = () => rows('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', ticket);
  const questions = () => withCore((core) => core.questions.queuedQuestions('docs'));
  const waiting = [{ leg: 'declare-need', asks: 'owner', text: { question: message }, options: [
    expect.objectContaining({ id: 'declared', reached: 'filed' }), expect.objectContaining({ id: 'refuse', reached: 'filed' }),
  ] }];
  expect(await queue()).toEqual([{ station: 'filed', next_leg: 'declare-need' }]);
  expect(await questions()).toMatchObject(waiting);
  expect(await recommended(runner.id)).not.toContain(ticket);

  const outside_needs = option === 'declared' ? ticketsMarkdown([{ path: 'P.mdx', text: `---\nid: P\nneeds: ["${entry}"]\n---\n` }]).tickets[0].outside_needs : undefined;
  git.add('P', { course_id: 'create-pr', ...(outside_needs ? { outside_needs } : {}) }, prior);
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await questions()).toMatchObject(waiting);
  expect(await withCore((core) => core.questions.answer('docs', ticket, { option }, 'owner'))).toMatchObject({ ok: true, reached: 'filed' });
  expect(await questions()).toEqual([]);
  expect(await queue()).toEqual([{ station: 'filed', next_leg: 'implement' }]);
  if (option === 'declared') {
    expect(await recommended(runner.id)).not.toContain(ticket);
    expect((await claim()).json).toMatchObject({ code: 'blocked' });
  } else {
    expect(await recommended(runner.id)).toContain(ticket);
    const resumed = await claim();
    expect(resumed).toMatchObject({ status: 200, json: { previous_attempts: [expect.objectContaining({ detail: message,
      legs: [expect.objectContaining({ leg: 'implement', run_id: started.json.run_id })] })] } });
    expect(await advance('vm-a', runner.secret, resumed.json.claim_id, { leg: 'implement' })).toMatchObject({ status: 200, json: {
      inputs: [expect.objectContaining({ from_leg: 'declare-need', value: expect.objectContaining({ option: 'refuse', ref: `end:${started.json.run_id}` }) })],
    } });
  }
});
