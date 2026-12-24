import { expect, it } from 'vitest';
import roadmap from '../fixtures/courses/roadmap-pr/course.json';
import { course, cutover, Git, hbBody, keyCall, setAdminKeys, setClock, tick } from '../helpers';
import { grantedRunner, signed, type FleetRunner } from '../lib/fleet';
import { makeKey } from '../lib/sshKeys';

const START = Date.parse('2026-11-25T12:00:00Z');
const MIN = 60_000;
const BUILD = '0.1.15+dev.012345abcdef';
const REQUIRED = 'runner:std:review-question.1';
const DECLARED = 'runner:ctx:claim-offered-leg.1';
const base = '/v1/repositories/docs';

async function reportBuild(w: FleetRunner, capabilities: string[]) {
  const beat = await signed(w.key, '/v1/runner/heartbeat', {
    secret: w.secret, client: `baton/${BUILD}`, body: hbBody('vm-a', {
      hostname: w.hostname, session_name: w.hostname.slice(0, -5), capabilities,
      courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }],
    }),
  });
  expect(beat.status, JSON.stringify(beat.json)).toBe(200);
}

it('S-BTN-467: explains the protocol block and aged work with only live arena runners, and marks lagging builds', async () => {
  await setClock(START);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  const added = await keyCall(admin, '/v1/admin/repositories', { id: 'other', github: 'immediately-run/other',
    default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.publicKey] });
  expect(added.status, JSON.stringify(added.json)).toBe(200);
  const git = new Git().add('SKEW');
  git.registry = [course(3, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
    implement: { ...roadmap.legs.implement, requires: { capabilities: [REQUIRED] } },
  } } })];
  const post = await git.post();
  expect(post.status).toBe(200);
  await cutover(START);
  const read = async (path: string) => {
    const reply = await keyCall(owner, `${base}/${path}`);
    expect(reply.status).toBe(200);
    return reply.json;
  };
  const block = async () => (await read('tickets/SKEW/blocks')).blocks.find((b: { ref: string }) => b.ref === REQUIRED);
  expect((await block()).why).toMatch(/std:review-question@1.*bring a build that supports it online/);
  await grantedRunner(owner, 'docs', 'lapsed', []);
  await setClock(START + 15 * MIN);
  const old = await grantedRunner(owner, 'docs', 'old', []);
  await reportBuild(old, [DECLARED]);
  await grantedRunner(owner, 'other', 'outside', []);
  await tick();
  const why = (await block()).why;
  expect(why).toContain('std:review-question@1');
  expect(why).toContain(`old-host / old (${BUILD})`);
  expect(why).not.toMatch(/outside|lapsed/);
  expect(why).toContain('upgrade');
  expect(await read('queue-health')).toMatchObject({ legs: [{ ticket_id: 'docs:SKEW', leg: 'implement', protocol_blocks: [why] }] });
  expect(await read('conditions?type=baton.queue-health')).toMatchObject({ conditions: [{ outcome: 'open' }] });
  const protocol = { client_version: BUILD, protocol_capabilities: ['ctx:claim.offered_leg@1'], missing_protocol: ['std:review-question@1'] };
  expect(await read('runners')).toMatchObject({ runners: expect.arrayContaining([expect.objectContaining({ runner_id: old.id, ...protocol })]) });
  const state = await keyCall(admin, '/v1/admin/state');
  expect(state.status).toBe(200);
  expect(state.json.runners.find((r: { id: number }) => r.id === old.id)).toMatchObject(protocol);

  await setClock(START + 24 * 60 * MIN);
  const late = await grantedRunner(owner, 'docs', 'late', []);
  await reportBuild(late, []);
  await tick();
  const notice = () => read('conditions?type=baton.capability-missing');
  const { condition_id, raised_at } = (await notice()).conditions[0];
  const openNotice = { condition_id, raised_at, outcome: 'open' };
  expect(await notice()).toMatchObject({ conditions: [{ ...openNotice, detail: { capability: REQUIRED, reason: (await block()).why } }] });
  expect((await block()).why).toContain(`late-host / late (${BUILD})`);

  // Reads use the current lease even before the next alarm reaps the runner.
  await setClock(START + (24 * 60 + 15) * MIN);
  const currentWhy = (await block()).why;
  expect(currentWhy).toMatch(/std:review-question@1.*bring a build that supports it online/);
  expect(currentWhy).not.toContain('late-host');
  const current = { ...openNotice, detail: { capability: REQUIRED, reason: currentWhy } };
  expect(await notice()).toMatchObject({ conditions: [current] });
  expect(await read(`conditions/${condition_id}`)).toMatchObject(current);
  expect(await read('needs-you')).toMatchObject({ conditions: expect.arrayContaining([expect.objectContaining(current)]) });
  const currentState = await keyCall(admin, '/v1/admin/state');
  expect(currentState.status).toBe(200);
  expect(currentState.json.needs_you.conditions).toEqual(expect.arrayContaining([expect.objectContaining({ condition_id, detail: current.detail })]));

  const stillOld = await grantedRunner(owner, 'docs', 'still-old', []);
  const upgraded = await grantedRunner(owner, 'docs', 'upgraded', []);
  await reportBuild(upgraded, [REQUIRED]);
  expect(await block()).toBeUndefined();
  expect(await notice()).toMatchObject({ conditions: [{ outcome: 'closed' }] });
  const latest = (await read('runners')).runners;
  expect(latest.find((r: { runner_id: number }) => r.runner_id === upgraded.id)).toMatchObject({ protocol_capabilities: ['std:review-question@1'], missing_protocol: [] });
  expect(latest.find((r: { runner_id: number }) => r.runner_id === stillOld.id)).toMatchObject({ missing_protocol: ['std:review-question@1'] });
});
