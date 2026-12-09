import { expect, it } from 'vitest';
import { course, Git, rows } from '../helpers';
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

it('S-BTN-73 refuses even a matching declaration in a course file', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 400, message: expect.stringContaining('unknown key "capability_types"') });
});

it('S-BTN-73 keeps the in-force arena declaration when a registry change is refused', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: file('lab:bench') }), course(3, 3, { id: 'other', course: file('lab:bench') })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });

  git.registry = [course(4, 3, { course: file('lab:other') }), course(4, 3, { id: 'other', course: file('lab:bench') })];
  expect(await git.post({ capability_types: { lab: { ...types.lab, values: '^other$' } } }))
    .toMatchObject({ status: 400, message: expect.stringContaining('lab:bench') });
  expect(await rows('SELECT capability_types FROM board_head WHERE repository_id = ?', 'docs'))
    .toEqual([{ capability_types: JSON.stringify(types) }]);
  expect(await rows('SELECT version FROM courses WHERE repository_id = ? ORDER BY id', 'docs'))
    .toEqual([{ version: 3 }, { version: 3 }]);
});
