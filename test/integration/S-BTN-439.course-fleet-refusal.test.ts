import { beforeEach, expect, it } from 'vitest';
import { plan } from '../../cli/baton.mjs';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { course, cutover, Git, keyCall, recommended, rows, setAdminKeys, setClock } from '../helpers';
import { grantedRunner, signed } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-12-14T09:00:00Z');
const inference = { description: 'A class of model', values: '^[a-z-]+$', from: 'executor' };
const need = 'inference:codegen';
const next = { ...roadmapPr, legs: { ...roadmapPr.legs,
  implement: { ...roadmapPr.legs.implement, requires: { capabilities: [need] } } } };
const courses = '/v1/repositories/docs/courses';
let git: Git;
let owner: TestKey;

beforeEach(async () => {
  await setClock(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  git = new Git();
  git.registry = [course(3, 3)];
  git.add('T-1');
  expect(await git.post({ capability_types: {} })).toMatchObject({ status: 200 });
  await cutover();
  git.registry = [course(4, 3, { course: next })];
});

const post = () => git.post({ capability_types: { inference } });
const held = async () => (await signed(owner, courses)).json.courses[0];
const notices = () => rows(`SELECT severity, outcome FROM conditions WHERE type = 'baton.course-refused' AND repository_id = 'docs'`);

async function inferenceRunner(name: string) {
  const runner = await grantedRunner(owner, 'docs', name, ['agent-venue']);
  expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: runner.key.publicKey, hostname: runner.hostname,
    capabilities: ['agent-venue', 'inference:*'] })).status).toBe(200);
  return runner;
}

it('S-BTN-439 retains the old course when no live, granted executor provides the new need', async () => {
  const expired = await inferenceRunner('expired');
  expect((await expired.beat({ executor: { provides: [need] } })).status).toBe(200);
  await setClock(T0 + 86_400_000);
  const declares = await inferenceRunner('declares');
  expect((await declares.beat({ capabilities: [need] })).status).toBe(200);
  const ungranted = await grantedRunner(owner, 'docs', 'ungranted', ['agent-venue']);
  expect((await ungranted.beat({ executor: { provides: [need] } })).status).toBe(200);

  expect(await recommended(declares.id)).toContain('docs:T-1');
  expect(await post()).toMatchObject({ status: 200, courses_refused: ['roadmap-pr'] });
  expect(await held()).toMatchObject({ version: 3, refused: { version: 4, snapshot_sha: git.head,
    violations: [{ rule: 'fleet-capability', path: 'legs.implement.requires.capabilities', message: expect.stringContaining(need) }] } });
  expect(await notices()).toEqual([{ severity: 'high', outcome: 'open' }]);
  expect(await recommended(declares.id)).toContain('docs:T-1');
});

it('S-BTN-439 applies the change when a live executor provides the granted capability', async () => {
  await grantedRunner(owner, 'docs', 'old', ['agent-venue']);
  const ready = await inferenceRunner('ready');
  expect((await ready.beat({ executor: { provides: [need] } })).status).toBe(200);
  expect(await post()).toMatchObject({ status: 200 });
  expect(await held()).toMatchObject({ version: 4, refused: null });
  expect(await recommended(ready.id)).toContain('docs:T-1');
  expect(await notices()).toEqual([]);
});

it('S-BTN-439 applies the change with no live runner', async () => {
  expect(await post()).toMatchObject({ status: 200 });
  expect(await held()).toMatchObject({ version: 4, refused: null });
  expect(await notices()).toEqual([]);
});

it('S-BTN-439 applies only the exact refused revision with a signed owner command', async () => {
  const runner = await grantedRunner(owner, 'docs', 'old', ['agent-venue']);
  expect(await post()).toMatchObject({ status: 200, courses_refused: ['roadmap-pr'] });
  const { path, body } = plan('owner', ['course', 'apply', 'docs', 'roadmap-pr', '4', git.head!]);
  expect(await signed(runner.key, path, { body })).toMatchObject({ status: 401 });
  expect(await signed(owner, path, { body: { ...body, sha: 'a'.repeat(40) } })).toMatchObject({ status: 409 });
  expect(await signed(owner, path, { body })).toMatchObject({ status: 200, json: { version: 4, sha: git.head } });
  expect(await held()).toMatchObject({ version: 4, refused: null });
  expect(await notices()).toEqual([{ severity: 'high', outcome: 'closed' }]);
  expect(await recommended(runner.id)).not.toContain('docs:T-1');
  expect(await signed(owner, path, { body })).toMatchObject({ status: 409 });
});
