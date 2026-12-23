import { expect, it } from 'vitest';
import createPrV7 from '../fixtures/courses/create-pr-v7/course.json';
import { plan, printTicketOrder } from '../../cli/baton.mjs';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { graphOf } from '../../src/core/graph';
import { splitCourseFile } from '../../src/defaults/repo-source';
import { RUNNER_LEG_KIND } from '../../src/shared/runnerProtocol';
import { course, cutover, Git, keyCall, placed, seedPosition, setAdminKeys, setClock } from '../helpers';
import { grantedRunner } from '../lib/fleet';
import { makeKey } from '../lib/sshKeys';

it('S-BTN-467: a ready v7 merge outranks implement after the course declares its outside reports', async () => {
  const { graph: old } = splitCourseFile(createPrV7);
  expect(createPrV7.version).toBe(7);
  // Keep the shipped v7 graph and use the new source's declarations, not a regenerated bundle.
  const current = { ...old, legs: { ...old.legs,
    'run-tests': { ...old.legs['run-tests'], reported_outcomes: CREATE_PR_COURSE.legs['run-tests'].reported_outcomes },
    fix: { ...old.legs.fix, reported_outcomes: CREATE_PR_COURSE.legs.fix.reported_outcomes },
  } };
  const { toEnd } = graphOf(current);
  expect(['filed', 'pr-open', 'fixed', 'reviewed', 'adjudicated', 'delivered'].map((s) => toEnd.get(s))).toEqual([3, 2, 2, 1, 1, 1]);

  const now = Date.parse('2026-12-15T12:00:00Z');
  await setClock(now);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  const finish = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]);
  const git = new Git()
    .add('Fresh', { course_id: 'create-pr', rank: 1 })
    .add('Finish', { course_id: 'create-pr', rank: 100 }, finish);
  git.registry = [course(7, 3, { id: 'create-pr', course: old })];
  const initial = await git.post();
  expect(initial.status, JSON.stringify(initial)).toBe(200);
  await cutover(now);
  await seedPosition('docs:Finish', finish);
  const capabilities = [...new Set([...createPrV7.legs.implement.requires.capabilities, ...createPrV7.legs.merge.requires.capabilities])];
  const runner = await grantedRunner(owner, 'docs', 'runner', capabilities);
  expect((await runner.beat({ courses: [{ repository: 'docs', course: 'create-pr', version: 7 }],
    protocol: { leg_kinds: [RUNNER_LEG_KIND], output_schemas: [createPrV7.legs.merge.outputs['merge-question'].schema] },
  })).status).toBe(200);

  expect((await runner.call('/v1/runner/recommendations?all=1')).json.recommendations).toMatchObject([
    { ticket_id: 'docs:Finish', legs: ['merge'], order: { to_end: 1, rank: 100 } },
    { ticket_id: 'docs:Fresh', legs: ['implement'], order: { to_end: 2, rank: 1 } },
  ]);

  git.registry = [course(7, 3, { id: 'create-pr', course: current })];
  // The graph changes, but the board does not repost either ticket's placement or queue.
  await setClock(now + 1000);
  const updated = await git.post({ stations: {} });
  expect(updated.status, JSON.stringify(updated)).toBe(200);
  expect((await runner.call('/v1/runner/recommendations?all=1')).json.recommendations,
    JSON.stringify((await runner.call('/v1/repositories/docs/tickets/Finish')).json)).toMatchObject([
    { ticket_id: 'docs:Finish', legs: ['merge'], order: { to_end: 1, rank: 100, ready_since: now } },
    { ticket_id: 'docs:Fresh', legs: ['implement'], order: { to_end: 3, rank: 1, ready_since: now } },
  ]);
  const lines: string[] = [];
  expect(await printTicketOrder(plan('tickets', ['order', '--ready']), ({ path }: { path: string }) => runner.call(path), (line: string) => { lines.push(line); return true; })).toBe(0);
  expect(lines.map((line) => [line.split('\t')[0], ...line.split('\t').slice(3, 5)])).toEqual([
    ['ticket', 'to_end', 'rank'], ['docs:Finish', '1', '100'], ['docs:Fresh', '3', '1'],
  ]);
});
