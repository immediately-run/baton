import { expect, it } from 'vitest';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { beat, course, cutover, Git, INFERS, keyCall, placed, putRunnerGrant, register, requestId, rows, runnerCall, setAdminKeys } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const landing = 'landing:docs';

it.each([1, null])('S-BTN-448: admits approved create-pr tickets with landing capacity %s', async (capacity) => {
  const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, merge: {
    ...CREATE_PR_COURSE.legs.merge, requires: { capabilities: CREATE_PR_COURSE.legs.merge.requires.capabilities.map((need) =>
      need === 'landing:_home' ? landing : need) },
  } } };
  const git = new Git();
  git.registry = [course(1, 1, { id: 'create-pr', course: graph })];
  const approved = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]);
  for (const id of ['D1', 'D2']) git.add(id, { course_id: 'create-pr' }, approved);
  expect(await git.postWithHistory(['D1', 'D2'])).toMatchObject({ status: 200 });
  await cutover();
  if (capacity !== null) {
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/capacities', { capability: landing, capacity }, 'PUT')).status).toBe(200);
  }

  const start = async (cred: 'vm-a' | 'vm-b') => {
    const { secret } = await register(cred);
    await putRunnerGrant({ credential_id: cred, repository_id: 'docs', capabilities: ['agent-venue', landing], granted_by: 'admin:test', granted_at: 1 });
    expect(await beat(cred, secret, { ...INFERS, capabilities: [...INFERS.capabilities, landing], courses: [{ repository: 'docs', course: 'create-pr', version: 1 }],
      protocol: { leg_kinds: ['runner'], output_schemas: ['std:owner-question@1'] } })).toMatchObject({ status: 200 });
    return {
      claim: async (id: string) => {
        const res = await runnerCall('/v1/runner/claim', { cred, secret, body: { ticket_id: `docs:${id}`, request_id: requestId() } });
        return { status: res.status, json: await res.json() as { claim_id: number } };
      },
      release: (id: number) => runnerCall(`/v1/runner/claims/${id}/end`, { cred, secret, body: { status: 'released', end_reason: 'released:requested', reached: 'reviewed' } }),
    };
  };
  const a = await start('vm-a');
  const b = await start('vm-b');
  const first = await a.claim('D1');
  expect(first).toMatchObject({ status: 200 });
  let second = await b.claim('D2');
  if (capacity !== null) {
    expect(second).toMatchObject({ status: 409, json: { code: 'capacity-full', capability: landing } });
    expect(await rows("SELECT id FROM claims WHERE ticket_id = 'docs:D2'")).toEqual([]);
    expect(await rows('SELECT claim_id, capability FROM claim_seats')).toEqual([{ claim_id: first.json.claim_id, capability: landing }]);
  } else {
    expect(second).toMatchObject({ status: 200 });
    expect(await rows('SELECT claim_id FROM claim_seats')).toEqual([]);
  }
  expect((await a.release(first.json.claim_id)).status).toBe(200);
  if (capacity !== null) second = await b.claim('D2');
  expect(second).toMatchObject({ status: 200 });
  expect((await b.release(second.json.claim_id)).status).toBe(200);
  expect(await rows('SELECT claim_id FROM claim_seats')).toEqual([]);
});
