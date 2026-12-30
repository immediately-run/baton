import { expect, it } from 'vitest';
import { course, Git, keyCall, rows, setAdminKeys } from '../helpers';
import { makeKey } from '../lib/sshKeys';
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

it('S-BTN-73 accepts a course declaration that matches the arena and refuses one that differs', async () => {
  const git = new Git();
  // B-551 stage 1: a course may still declare a type, the arena's own declaration verbatim.
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });
  // A course defining the arena's type differently is refused, naming the type.
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } }),
    course(4, 3, { id: 'other', course: { ...file('lab:bench'), capability_types: { lab: { ...types.lab, values: '.*' } } } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 400, message: expect.stringContaining('differs from the arena declaration') });
  // So is one declaring a type the arena does not.
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } }),
    course(4, 3, { id: 'other', course: { ...file('lab:bench'), capability_types: { ...types, vpn: { description: 'A tunnel', values: '^corp$' } } } })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 400, message: expect.stringContaining('"vpn" differs from the arena declaration') });
});

it('S-BTN-73 keeps the in-force arena declaration when a registry change is refused', async () => {
  const git = new Git();
  git.registry = [course(3, 3, { course: file('lab:bench') }), course(3, 3, { id: 'other', course: file('lab:bench') })];
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });

  git.registry = [course(4, 3, { course: file('lab:other') }), course(4, 3, { id: 'other', course: file('lab:bench') })];
  expect(await git.post({ capability_types: { lab: { ...types.lab, values: '^other$' } } }))
    .toMatchObject({ status: 400, message: expect.stringContaining('lab:bench') });
  // The first file can be accepted with local types; the second has an invalid value.
  const first = { ...file('lab:other'), capability_types: { lab: { ...types.lab, values: '^other$' } } };
  git.registry[0] = course(4, 3, { course: first });
  git.registry[1] = course(4, 3, { id: 'other', course: { ...file('lab:other'), capability_types: types } });
  expect(await git.post({ capability_types: null }))
    .toMatchObject({ status: 400, message: expect.stringContaining("cannot change while other's course file is refused") });
  expect(await rows('SELECT capability_types FROM board_head WHERE repository_id = ?', 'docs'))
    .toEqual([{ capability_types: JSON.stringify(types) }]);
  expect(await rows('SELECT version FROM courses WHERE repository_id = ? ORDER BY id', 'docs'))
    .toEqual([{ version: 3 }, { version: 3 }]);
});

it('S-BTN-73 preserves the declaration on omission and serves null after an explicit clear', async () => {
  const git = new Git();
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  git.registry = [course(3, 3, { course: { ...file('lab:bench'), capability_types: types } })];
  const read = async () => {
    const res = await keyCall(admin, '/v1/repositories/docs/courses');
    expect(res.status).toBe(200);
    return res.json;
  };
  expect(await git.post({ capability_types: types })).toMatchObject({ status: 200 });
  expect(git.body('', null)).not.toHaveProperty('capability_types');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await read()).toMatchObject({ capability_types: types });

  expect(await git.refresh({ capability_types: null })).toMatchObject({ status: 200 });
  expect(await read()).toMatchObject({ capability_types: types });
  expect(await git.post({ capability_types: null })).toMatchObject({ status: 200 });
  expect(await read()).toMatchObject({ capability_types: null });
  expect(await rows('SELECT capability_types FROM board_head WHERE repository_id = ?', 'docs')).toEqual([{ capability_types: null }]);
});
