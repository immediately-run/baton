import { expect, it } from 'vitest';
import roadmap from '../fixtures/courses/roadmap-pr/course.json';
import { adminSession, beat, claimItem, course, cutover, Git, placed, register, rows, seedStandardSchema, sessionCall, setAdminKeys, setClock, tick, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { BatonRefusal } from '../../src/runner/api';
import { idleReason } from '../../src/runner/idle';

const start = Date.parse('2026-12-10T12:00:00Z');
const schema = 'std:owner-question@1';
const ticket = 'docs:ASK';
const reason = 'runner-protocol';
const runnerProtocol = (output_schemas: string[]) => ({ leg_kinds: ['runner'], output_schemas });

it('names the missing schema for the queued leg, reports the runner, and leaves the ticket ready', async () => {
  await setClock(start);
  await seedStandardSchema(schema, { type: 'string' }, start);
  const git = new Git().add('ASK', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  git.registry = [course(3, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
    review: { ...roadmap.legs.review, outputs: { question: { schema } } },
  } } })];
  expect((await git.postWithHistory(['ASK'])).status).toBe(200);
  await cutover(start);
  await setClock(start + 15 * 60_000);

  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const cookie = await adminSession(admin);
  const runner = await register('vm-a', { protocol: runnerProtocol([]) });
  const ask = (body?: Record<string, unknown>) => claimItem('vm-a', runner.secret, body);
  const named = await ask({ ticket_id: ticket });
  expect(named.json).toMatchObject({ code: 'not-eligible', class: 'incompatible', reason, missing_protocol: [schema] });
  expect(named.json.message).toContain(schema);
  expect((await ask({ prefer: [{ ticket_id: ticket, leg: 'review' }] })).json.refusals).toMatchObject([
    { ticket_id: ticket, code: 'not-eligible', reason, missing_protocol: [schema] },
  ]);
  const idle = (await ask()).json;
  expect(idle.code).toBe('no-eligible-ticket');
  expect(idleReason(new BatonRefusal(idle.code, undefined, idle.message, 409, undefined, idle.detail))).toContain(schema);

  const ready = await sessionCall(cookie, '/v1/repositories/docs/tickets?state=ready');
  expect(await ready.json()).toMatchObject({ tickets: [{ ticket_id: ticket, eligible_runners: [], failed_rule: reason }] });

  expect(await rows('SELECT state FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', ticket, 'review')).toEqual([{ state: 'ready' }]);
  expect(await rows('SELECT id FROM claims WHERE ticket_id = ?', ticket)).toEqual([]);
  expect(await rows('SELECT hold FROM ticket_overrides WHERE ticket_id = ? AND hold = 1', ticket)).toEqual([]);
  await tick();
  const health = await sessionCall(cookie, '/v1/repositories/docs/queue-health');
  expect(await health.json()).toMatchObject({ by_runner: [{ runner: { runner_id: runner.id },
    refusals: [{ ticket_id: ticket, leg: 'review', code: reason, count: 3 }],
  }] });

  // A legacy heartbeat must not pick up a new schema from the server's registry.
  const legacy = await register('vm-b');
  expect((await claimItem('vm-b', legacy.secret, { ticket_id: ticket })).json.missing_protocol).toEqual([schema]);
  // A change in the declaration invalidates the untargeted idle refusal immediately.
  expect((await beat('vm-a', runner.secret, { protocol: runnerProtocol([schema]) })).status).toBe(200);
  expect(await ask()).toMatchObject({ status: 200, json: { ticket_id: ticket, legs: ['review'] } });
});

it('refuses a CLI declaring no runner leg kind; malformed declarations do not replace it', async () => {
  await setClock(start);
  expect((await new Git().add('PLAIN').post()).status).toBe(200);
  await cutover(start);
  const runner = await register('vm-a', { protocol: { leg_kinds: [], output_schemas: [] } });
  expect((await beat('vm-a', runner.secret, { protocol: runnerProtocol(['not-a-schema']) })).json.code).toBe('invalid-params');
  expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:PLAIN' })).json).toMatchObject({
    code: 'not-eligible', reason, missing_protocol: ['leg kind runner'],
  });
  expect(await withCore((c) => c.claims.eligibility(['docs:PLAIN'], [runner.id]).get('docs:PLAIN'))).toEqual({
    eligible: [], failed_rule: reason, protocolRefusals: [{ runnerId: runner.id, missing: ['leg kind runner'] }],
  });
});

it('matches nested output dependencies and names the incompatible runner before either runner asks', async () => {
  await setClock(start);
  const field = 'std:test-question-field@1';
  const refinement = 'roadmap-pr:question@1';
  const output = 'roadmap-pr:output@1';
  await seedStandardSchema(schema, { type: 'object' }, start);
  await seedStandardSchema(field, { type: 'string' }, start);
  const git = new Git().add('ASK', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  git.registry = [course(3, 3, {
    course: { ...roadmap, legs: { ...roadmap.legs, review: { ...roadmap.legs.review, outputs: { question: { schema: output } } } } },
    schemas: [
      { id: output, digest: 'a'.repeat(64), schema: { $ref: refinement } },
      { id: refinement, digest: 'b'.repeat(64), schema: { type: 'object', 'x-baton-base': schema, properties: { question: { $ref: field } } } },
    ],
  })];
  expect((await git.postWithHistory(['ASK'])).status).toBe(200);
  await cutover(start);
  const old = await register('vm-a', { protocol: runnerProtocol([]) });
  const current = await register('vm-b', { protocol: runnerProtocol([schema, field]) });
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const cookie = await adminSession(admin);
  const ready = async () => (await sessionCall(cookie, '/v1/repositories/docs/tickets?state=ready')).json();
  const expected = { tickets: [{ ticket_id: ticket, eligible_runners: [{ runner_id: current.id }], failed_rule: null,
    protocol_refusals: [{ runner_id: old.id, hostname: 'vm-a', missing_protocol: [schema, field] }],
  }] };
  expect(await ready()).toMatchObject(expected);
  expect((await claimItem('vm-a', old.secret, { ticket_id: ticket })).json).toMatchObject({
    code: 'not-eligible', reason, missing_protocol: [schema, field],
  });
  expect(await ready()).toMatchObject(expected);
  expect(await claimItem('vm-b', current.secret, { ticket_id: ticket })).toMatchObject({ status: 200, json: { ticket_id: ticket } });
});
