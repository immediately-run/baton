import { expect, it } from 'vitest';
import { course, Git } from '../helpers';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';

const types = { lab: { description: 'A lab', values: '^bench$' } };
const file = (capability: string) => ({
  ...roadmapPr,
  legs: { ...roadmapPr.legs, review: { ...roadmapPr.legs.review, requires: { capabilities: [capability] } } },
});

it('S-BTN-73 accepts an arena-declared capability and names an undeclared capability at sync', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: file('lab:bench') })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });

  git.registry = [course(4, 3, { id: 'other', course: file('missing:bench') })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 400, message: expect.stringContaining('missing:bench') });
});

it('S-BTN-73 holds a course with a declaration that differs from the arena', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });
  git.registry = [course(4, 3, { id: 'other', course: { ...file('lab:bench'), capability_types: { lab: { ...types.lab, values: '.*' } } } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 400, message: expect.stringContaining('differs from the arena declaration') });
});
