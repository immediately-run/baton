// S-BTN-67 a person's leg (BATON_SPEC §15, §6.4 R-BTN-116; B-7): a queued `kind: person` leg;
// its question posted with options; a question posted for a ticket whose queued leg is an
// agent's; a runner asks; the owner answers in git under `cooperative`, and with
// `baton decision answer`; an answer naming an option the question lacks; a person leg with
// `expires`, unanswered, then answered after the instant. Must hold: stored with its question and
// listed under Needs you; the stray question dropped, `question-dropped`; refused (rule
// `person`); the leg arriving from its `std:decision@1` as a `fact-arrival`, the answer its
// output; `invalid-params` from the CLI, the sync's dropped `answer-invalid`; the expiry arriving
// at `reached` with `question-expired`, the late answer `arrival-unapplied`. Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { call as hostCall } from '#host';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import documentAnswer from '../../src/defaults/course-assets/build-app/schemas/document-answer@1.json';
import { answerPlan } from '../../cli/baton.mjs';
import { advance, claimItem, course, cutover, endClaim, Git, keyCall, ORIGIN, placed, putRunnerGrant, register, rows, setAdminKeys, setClock, setHumanKeys, SSH_KEYS, syncToken, tick, withCore } from '../helpers';
import { readLegInputs } from '../../src/runner/contracts';
import { STD, stdSchema } from '../../src/shared/std.mjs';
import { makeKey, signedRequest, sshsig, type TestKey } from '../lib/sshKeys';
import { rewindPendingAnswerIdMigration } from '../lib/pendingAnswerIdMigration';

const T0 = Date.parse('2026-11-04T09:00:00Z');
const REVIEWED: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
/** `decide` is the person leg — `kind: person`, `asks: owner`, and `expires` reaching `parked`
 *  after a minute. */
const PERSON = {
  ...roadmapPr,
  stations: { ...roadmapPr.stations, parked: { label: 'Parked' } },
  legs: {
    ...roadmapPr.legs,
    merge: { ...roadmapPr.legs.merge, from: ['reviewed', 'adjudicated', 'parked'] },
    decide: { from: ['reviewed'], to: ['adjudicated', 'parked'], kind: 'person', asks: 'owner', expires: { after_s: 60, reached: 'parked' } } as Record<string, unknown>,
  },
};
const QUESTION = { id: 'q-1', severity: 'high', options: [{ id: 'ship', reached: 'adjudicated' }, { id: 'hold', reached: 'parked' }] };
const decision = (local: string, option: string, ref: string) =>
  ({ type: 'std:decision@1', ticket: local, ref, value: { id: 'q-1', leg: 'decide', option, reached: option === 'ship' ? 'adjudicated' : 'parked' } });

let admin: TestKey;
let owner: TestKey;
let git: Git;

const station = (local: string) => rows<{ station: string; next_leg: string | null; next_source: string }>(
  'SELECT station, next_leg, next_source FROM ticket_stations WHERE ticket_id = ?', `docs:${local}`);
const kinds = async (local: string) => (await rows<{ kind: string }>('SELECT kind FROM ticket_history WHERE ticket_id = ? ORDER BY id', `docs:${local}`)).map((r) => r.kind);
const answerRow = (local: string, repository = 'docs') => rows<{ option: string | null; answered_by: string | null }>('SELECT option, answered_by FROM ticket_questions WHERE ticket_id = ?', `${repository}:${local}`);
const needsYou = async (local: string) => (await withCore((core) => core.questions.queuedQuestions())).find((x) => x.ticket_id === `docs:${local}`);
const atDecide = (local: string) => git.add(local, { question: QUESTION }, placed('reviewed', REVIEWED, [['decide', 'ready']]));
const answerBesideFix = (key: TestKey, local: string) => {
  const { path, body } = answerPlan(`docs:${local}`, 'adjudicated');
  return keyCall(key, path, { ...body, value: { ...body.value, leg: 'decide' } });
};

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  git = new Git();
  git.registry = [course(3, 3, { course: PERSON })];
  expect((await git.post()).status).toBe(200);
  await cutover();
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
});

it('a queued person leg waits unheld: its question is stored and listed, a stray one dropped, and a runner is refused (rule person)', async () => {
  atDecide('P');
  git.add('A', { question: QUESTION }, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  expect((await git.postWithHistory(['P', 'A'])).status).toBe(200);
  // Stored with its question and listed under Needs you, with the leg's `asks` and options.
  expect(await needsYou('P')).toMatchObject({ leg: 'decide', asks: 'owner', question_id: 'q-1', options: QUESTION.options });
  expect((await rows('SELECT question_id FROM ticket_questions WHERE ticket_id = ?', 'docs:P'))).toEqual([{ question_id: 'q-1' }]);
  // The stray question — a ticket whose queued leg is an agent's — is dropped and logged.
  expect((await rows('SELECT * FROM ticket_questions WHERE ticket_id = ?', 'docs:A'))).toEqual([]);
  expect((await rows('SELECT 1 FROM events WHERE kind = ? AND ticket_id = ?', 'question-dropped', 'docs:A')).length).toBe(1);
  // A runner asks: refused, rule `person` (G-BTN-90's person clause).
  const w = await register('vm-a', { courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const asked = await claimItem('vm-a', w.secret, { ticket_id: 'docs:P' });
  expect(asked.status).toBe(409);
  expect(asked.json).toMatchObject({ code: 'not-eligible', rule: 'person', rule_code: 'person' });
});

it('S-BTN-170: admin state keeps unposted person questions and sorted requirements beside ordinary work', async () => {
  git.add('PERSON', {}, placed('reviewed', REVIEWED, [['decide', 'ready']]));
  git.add('WORK', { title: 'Ship "α" — ready', requires: ['key:two', 'key:one'] });
  expect((await git.postWithHistory(['PERSON'])).status).toBe(200);
  const state = await keyCall(admin, '/v1/admin/state');
  expect(state.status).toBe(200);
  expect(state.json.needs_you.questions).toMatchObject([{ ticket_id: 'docs:PERSON', leg: 'decide', question_id: null }]);
  const board = await keyCall(admin, '/v1/repositories/docs/board');
  expect(board.status).toBe(200);
  expect(board.json.ready).toEqual(state.json.ready);
  expect(board.json.ready).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'docs:PERSON', requires: [] }),
    expect.objectContaining({ id: 'docs:WORK', title: 'Ship "α" — ready', requires: ['key:one', 'key:two'] }),
  ]));
});

it('the owner answers in git: the sync attests the answer, the leg arrives from its std:decision@1 as a fact-arrival', async () => {
  atDecide('G');
  expect((await git.postWithHistory(['G'])).status).toBe(200);
  // Under `cooperative` the answer the ticket shows (`answer:` in git) is the sync's attestation;
  // its `ref` is the commit that wrote it (R-BTN-39's idempotence).
  expect((await git.post({ attestations: [decision('G', 'ship', 'f'.padEnd(40, '1'))] })).status).toBe(200);
  expect(await station('G')).toEqual([{ station: 'adjudicated', next_leg: 'merge', next_source: 'baton' }]);
  expect(await kinds('G')).toContain('fact-arrival');
  expect(await answerRow('G')).toEqual([{ option: 'ship', answered_by: 'sync' }]);
  // The same answer attested again on a later run moves nothing.
  expect((await git.post({ attestations: [decision('G', 'ship', 'f'.padEnd(40, '1'))] })).status).toBe(200);
  expect((await kinds('G')).filter((k) => k === 'fact-arrival')).toHaveLength(1);
});

it('S-BTN-433: a document answer must meet its refinement before the person leg arrives', async () => {
  const schema = 'roadmap-pr:document-answer@1';
  git.registry = [course(4, 3, { course: { ...PERSON, stations: { ...PERSON.stations,
    adjudicated: { label: 'Adjudicated', entry: [{ output: 'answer', schema }] },
  } }, schemas: [{ id: schema, schema: documentAnswer, digest: 'c'.repeat(64) }] })];
  atDecide('DOC');
  expect((await git.postWithHistory(['DOC'])).status).toBe(200);
  expect(await needsYou('DOC')).toMatchObject({ course: 'roadmap-pr', leg: 'decide', asks: 'owner', waiting_since: T0 });
  const incomplete = decision('DOC', 'ship', 'a'.repeat(40));
  expect((await git.post({ attestations: [incomplete] })).status).toBe(200);
  expect(await station('DOC')).toMatchObject([{ station: 'reviewed', next_leg: 'decide' }]);
  expect(await rows(`SELECT json_extract(detail_json, '$.rule_code') AS code FROM events WHERE ticket_id = ? AND kind = 'answer-invalid'`, 'docs:DOC'))
    .toEqual([{ code: 'output-invalid' }]);
  const ref = `product/plan.md#sha256:${'b'.repeat(64)}`;
  const complete = { ...incomplete, ref: 'b'.repeat(40), value: { ...incomplete.value, ref } };
  expect((await git.post({ attestations: [complete] })).status).toBe(200);
  expect(await station('DOC')).toMatchObject([{ station: 'adjudicated' }]);
  expect(await rows(`SELECT schema, json_extract(value_json, '$.ref') AS ref FROM leg_outputs WHERE ticket_id = ? AND name = 'answer'`, 'docs:DOC'))
    .toEqual([{ schema, ref }]);
});

it('drops an otherwise eligible git decision and outside-work evidence from a machine-key board (S-BTN-309)', async () => {
  atDecide('G');
  expect((await git.postWithHistory(['G'])).status).toBe(200);
  const key = SSH_KEYS['vm-ed'];
  await putRunnerGrant({ credential_id: key.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: T0 });
  const observed = await keyCall(key, '/v1/sync/observation?repository=docs', {});
  expect(observed.status).toBe(200);
  const ref = 'f'.padEnd(40, '1');
  const posted = await keyCall(key, '/v1/sync/board?repository=docs', git.body(ref, git.head, {
    observation: observed.json.observation, attestations: [
      decision('G', 'ship', ref), { type: 'std:evidence@1', ticket: 'G', ref, value: { kind: 'mention' } },
    ],
  }));
  expect(posted).toMatchObject({ status: 200 });
  expect(await station('G')).toMatchObject([{ station: 'reviewed', next_leg: 'decide' }]);
  expect(await answerRow('G')).toEqual([{ option: null, answered_by: null }]);
  expect(await kinds('G')).not.toContain('fact-arrival');
  expect(await withCore((core) => core.outsideWork.evidence('docs:G'))).toEqual([]);
});

it('the owner answers with baton decision answer: the same arrival through the attestations route', async () => {
  atDecide('C');
  expect((await git.postWithHistory(['C'])).status).toBe(200);
  // The CLI's own planning: `baton decision answer docs:C ship` posts exactly this, signed.
  const p = answerPlan('docs:C', 'ship');
  expect(p).toEqual({ method: 'POST', path: '/v1/repositories/docs/attestations', body: { type: 'std:decision@1', subject: { ticket: 'C' }, value: { option: 'ship' } } });
  const res = await keyCall(owner, p.path, p.body);
  expect(res.status).toBe(200);
  expect(res.json).toMatchObject({ ok: true, reached: 'adjudicated', option: 'ship' });
  expect(await station('C')).toEqual([{ station: 'adjudicated', next_leg: 'merge', next_source: 'baton' }]);
  expect(await answerRow('C')).toEqual([{ option: 'ship', answered_by: `owner:${owner.fingerprint}` }]);
});

it('answers a visit with no question and supplies a valid decision to the next runner leg', async () => {
  git.registry = [course(4, 3, { course: { ...PERSON, legs: { ...PERSON.legs,
    merge: { ...PERSON.legs.merge, inputs: { answer: { from: 'decide.answer' } } },
  } } })];
  git.add('C', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect((await git.postWithHistory(['C'])).status).toBe(200);
  const { secret } = await register('vm-a', { courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-a', secret, { ticket_id: 'docs:C' });
  expect(claim.status).toBe(200);
  expect((await advance('vm-a', secret, claim.json.claim_id, { leg: 'review' })).status).toBe(200);
  expect((await advance('vm-a', secret, claim.json.claim_id, { reached: 'reviewed', next: 'decide' })).status).toBe(200);
  expect((await endClaim('vm-a', secret, claim.json.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'decide' })).status).toBe(200);
  git.place('C', placed('reviewed', REVIEWED, [['decide', 'ready']]));
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
  expect(await needsYou('C')).toMatchObject({ leg: 'decide', question_id: null });

  const p = answerPlan('docs:C', 'adjudicated');
  expect((await keyCall(owner, p.path, p.body)).json).toMatchObject({ ok: true, reached: 'adjudicated' });
  git.place('C', placed('adjudicated', [...REVIEWED, ['decide', 'adjudicated']], [['merge', 'ready']]));
  expect((await git.post()).status).toBe(200);
  const next = await claimItem('vm-a', secret, { ticket_id: 'docs:C' });
  expect(next, JSON.stringify(next.json)).toMatchObject({ status: 200 });
  const started = await advance('vm-a', secret, next.json.claim_id, { leg: 'merge' });
  expect(started, JSON.stringify(started.json)).toMatchObject({ status: 200 });
  const checked = await readLegInputs('.', { schema: stdSchema }, started.json.inputs, { git: [], web: [], buckets: [] });
  expect(checked).toMatchObject([{ name: 'answer', from_leg: 'decide', schema: 'std:decision@1', value: {
    id: 'decide-1', leg: 'decide', option: 'adjudicated', reached: 'adjudicated', answered_by: `owner:${owner.fingerprint}`,
  } }]);
});

it.each([
  { case: 'keeps a supplied id', given: { id: 'my-own-id' }, expected: 'my-own-id', legacy: false },
  { case: 'defaults an omitted id', given: {}, expected: 'decide-1', legacy: false },
  { case: 'defaults the id of a pre-migration answer', given: {}, expected: 'decide-1', legacy: true },
])('$case when a claim defers an answer', async ({ given, expected, legacy }) => {
  git.add('D', {}, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  expect((await git.postWithHistory(['D'])).status).toBe(200);
  const { secret } = await register('vm-a', { courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = await claimItem('vm-a', secret, { ticket_id: 'docs:D' });
  expect(claim).toMatchObject({ status: 200 });

  const p = answerPlan('docs:D', 'adjudicated');
  expect(await keyCall(owner, p.path, { ...p.body, value: { ...p.body.value, leg: 'decide', ...given } }))
    .toMatchObject({ status: 200, json: { reached: 'adjudicated', deferred: true } });
  if (legacy) {
    await withCore((core) => {
      rewindPendingAnswerIdMigration(core.store);
      core.migrate();
    });
  }
  const output = () => rows(`SELECT json_extract(value_json, '$.id') AS id FROM leg_outputs WHERE ticket_id = ? AND name = 'answer'`, 'docs:D');
  await tick();
  expect(await output()).toEqual([]);

  expect(await endClaim('vm-a', secret, claim.json.claim_id, { end_reason: 'released:requested' })).toMatchObject({ status: 200 });
  await tick();
  expect(await output()).toEqual([{ id: expected }]);
});

it('rejects a plain std:decision@1 schema violation without writing decision state', async () => {
  git.add('I', {}, placed('reviewed', REVIEWED, [['decide', 'ready']]));
  expect((await git.postWithHistory(['I'])).status).toBe(200);
  const before = await station('I');
  const history = await kinds('I');
  const p = answerPlan('docs:I', 'adjudicated');
  // The direct request accepts a non-empty id; only the output schema limits its length here.
  const res = await keyCall(owner, p.path, { ...p.body, value: { ...p.body.value, id: 'q'.repeat(257) } });
  expect(res).toMatchObject({ status: 400, json: { code: 'invalid-params', message: expect.stringContaining('answer fails std:decision@1: /id') } });
  expect(await station('I')).toEqual(before);
  expect(await kinds('I')).toEqual(history);
  expect(await answerRow('I')).toEqual([]);
  expect(await rows('SELECT 1 FROM leg_outputs WHERE ticket_id = ?', 'docs:I')).toEqual([]);
});

const entryRefinement = 'roadmap-pr:entry-answer@1';
const decisionSchema = STD['std:decision@1'];
it.each([
  { reason: 'another output', output: 'document', schema: 'std:url@1', status: 409, code: 'not-eligible',
    message: 'entry must take answer' },
  { reason: 'an unrelated schema', output: 'answer', schema: 'std:url@1', status: 409, code: 'not-eligible',
    message: 'entry must take answer' },
  { reason: 'an unbounded refinement', output: 'answer', schema: entryRefinement,
    reached: { type: 'string' }, status: 409, code: 'not-eligible', message: 'a string without maxLength' },
  { reason: 'a bounded refinement that requires a different destination', output: 'answer', schema: entryRefinement,
    reached: { type: 'string', const: 'parked' }, status: 400, code: 'invalid-params', message: `answer fails ${entryRefinement}: /reached` },
])('refuses a direct answer for $reason with $code', async ({ output, schema, reached, status, code, message }) => {
  git.registry = [course(4, 3, { course: { ...PERSON, stations: { ...PERSON.stations,
    adjudicated: { label: 'Adjudicated', entry: [{ output, schema }] },
  } }, ...(reached ? { schemas: [{ id: schema, schema: {
    ...decisionSchema, 'x-baton-base': 'std:decision@1',
    properties: Object.assign({}, decisionSchema.properties, { reached }),
  }, digest: 'c'.repeat(64) }] } : {}) })];
  atDecide('P');
  expect((await git.postWithHistory(['P'])).status).toBe(200);
  const before = await station('P');
  const history = await kinds('P');
  const { path, body } = answerPlan('docs:P', 'ship');
  expect(await keyCall(owner, path, body)).toMatchObject({
    status, json: { code, message: expect.stringContaining(message),
      ...(code === 'not-eligible' ? { rule: 'entry', rule_code: 'output-invalid' } : {}) },
  });
  expect(await station('P')).toEqual(before);
  expect(await kinds('P')).toEqual(history);
  expect(await answerRow('P')).toEqual([{ option: null, answered_by: null }]);
  expect(await rows('SELECT 1 FROM leg_outputs WHERE ticket_id = ?', 'docs:P')).toEqual([]);
});

it('with attestation-only answers a configured key can answer without owning the repository, but the sync and ordinary owner cannot', async () => {
  atDecide('P');
  expect((await git.postWithHistory(['P'])).status).toBe(200);
  const human = await makeKey('ssh-ed25519', 'human');
  await setHumanKeys(human);
  const candidate = await attestationOnly();
  const preview = await keyCall(owner, '/v1/owner/docs/policy', { ...candidate, dry_run: true }, 'PUT');
  expect(preview.status).toBe(200);
  expect(preview.json.stops).toEqual({ legs: [], tickets: [] });
  expect((await keyCall(owner, '/v1/owner/docs/policy', candidate, 'PUT')).status).toBe(200);

  expect((await git.post({ attestations: [decision('P', 'ship', 'f'.padEnd(40, '1'))] })).status).toBe(200);
  expect(await station('P')).toEqual([{ station: 'reviewed', next_leg: 'decide', next_source: 'baton' }]);
  const p = answerPlan('docs:P', 'ship');
  expect((await keyCall(owner, p.path, p.body)).json.code).toBe('forbidden');
  expect((await keyCall(human, p.path, p.body)).json).toMatchObject({ ok: true, reached: 'adjudicated' });
  expect(await answerRow('P')).toEqual([{ option: 'ship', answered_by: `human:${human.fingerprint}` }]);
});

async function attestationOnly(repository = 'docs') {
  const { json: { version, policy } } = await keyCall(owner, `/v1/repositories/${repository}/policy`, undefined, 'GET');
  return { base_version: version, policy: { ...policy, attestations: { ...policy.attestations, 'std:decision@1': ['human'] } } };
}

it('S-BTN-197: preview identifies person legs that lose both answer paths, even beside a runner leg', async () => {
  const breakGlass = await makeKey('ssh-ed25519', 'break-glass');
  await setHumanKeys(breakGlass);
  atDecide('P');
  git.add('A', {}, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  git.add('B', {}, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  git.add('U', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  expect((await git.postWithHistory(['P', 'A', 'B', 'U'])).status).toBe(200);
  expect(await needsYou('A')).toBeUndefined();
  const path = '/v1/owner/docs/policy';
  const candidate = await attestationOnly();
  candidate.policy.human_key = 'hardware';
  const preview = await keyCall(owner, path, { ...candidate, dry_run: true }, 'PUT');
  expect(preview.status).toBe(200);
  expect(preview.json.changed).toEqual(['human_key', 'attestations']);
  expect(preview.json.stops).toEqual({
    legs: [{ ticket_id: 'docs:A', leg: 'decide' }, { ticket_id: 'docs:B', leg: 'decide' }, { ticket_id: 'docs:P', leg: 'decide' }],
    tickets: ['docs:A', 'docs:B', 'docs:P'],
  });
  // A preview has not disabled the old answer path.
  expect((await answerBesideFix(owner, 'B')).json).toMatchObject({ ok: true, reached: 'adjudicated' });
  const after = await keyCall(owner, path, candidate, 'PUT');
  expect(after.status).toBe(200);
  const p = answerPlan('docs:P', 'ship');
  expect((await keyCall(owner, p.path, p.body)).json.code).toBe('forbidden');
  expect((await answerBesideFix(owner, 'A')).json.code).toBe('forbidden');
  expect((await answerBesideFix(breakGlass, 'A')).json.code).toBe('forbidden');
  const syncAnswer = decision('A', 'ship', 'f'.padEnd(40, '3'));
  syncAnswer.value.option = 'adjudicated'; // With no posted question, the station is the option.
  expect((await git.post({ attestations: [decision('P', 'ship', 'f'.padEnd(40, '2')), syncAnswer] })).status).toBe(200);
  expect(await station('A')).toMatchObject([{ station: 'reviewed', next_leg: 'fix' }]);
  expect(await station('P')).toMatchObject([{ station: 'reviewed', next_leg: 'decide' }]);
  const same = await keyCall(owner, path, { ...candidate, base_version: after.json.version, dry_run: true }, 'PUT');
  expect(same.status).toBe(200);
  expect(same.json.stops).toEqual({ legs: [], tickets: [] });
});

async function queueTwoRepositories() {
  const workflow = '.github/workflows/baton-sync.yml';
  const github = 'immediately-run/ops';
  expect((await keyCall(admin, '/v1/admin/repositories', {
    id: 'ops', github, default_branch: 'main', sync_workflow: workflow, owner_keys: [owner.publicKey],
  })).status).toBe(200);
  const ops = new Git(await syncToken({ repository: github, job_workflow_ref: `${github}/${workflow}@refs/heads/main` }));
  ops.registry = git.registry;
  atDecide('P');
  ops.add('P', { question: QUESTION }, placed('reviewed', REVIEWED, [['decide', 'ready']]));
  expect((await git.postWithHistory(['P'])).status).toBe(200);
  expect((await ops.postWithHistory(['P'], {}, 'ops')).status).toBe(200);
  await cutover(T0, 'ops');
}

it('S-BTN-438: a registered human answers as human only on the repository it owns', async () => {
  await queueTwoRepositories();
  const breakGlass = await makeKey('ssh-ed25519', 'break-glass');
  const human = await makeKey('ssh-ed25519', 'human');
  await setHumanKeys(breakGlass);
  const signature = await sshsig(breakGlass, new TextEncoder().encode(human.publicKey.trim()), 'baton-human-keys@1');
  const enrolled = await hostCall(await signedRequest(breakGlass, ORIGIN + '/v1/human-keys', {
    created: T0 / 1000, method: 'POST', body: JSON.stringify({ public_key: human.publicKey, signature: btoa(String.fromCharCode(...signature)) }),
  }));
  expect(enrolled.status).toBe(200);
  await setHumanKeys();
  expect((await keyCall(owner, '/v1/owner/docs/owners', { public_key: human.publicKey })).status).toBe(200);
  for (const repository of ['docs', 'ops']) {
    const path = `/v1/owner/${repository}/policy`;
    const candidate = await attestationOnly(repository);
    const preview = await keyCall(owner, path, { ...candidate, dry_run: true }, 'PUT');
    expect(preview.status).toBe(200);
    expect(preview.json.stops).toEqual(repository === 'docs' ? { legs: [], tickets: [] }
      : { legs: [{ ticket_id: 'ops:P', leg: 'decide' }], tickets: ['ops:P'] });
    // Keep ops on the more permissive cooperative policy: even there the key must own ops.
    if (repository === 'docs') expect((await keyCall(owner, path, candidate, 'PUT')).status).toBe(200);
  }
  const p = answerPlan('docs:P', 'ship');
  expect((await keyCall(human, p.path)).json).toMatchObject({ writable_types: ['std:decision@1'] });
  expect((await keyCall(human, '/v1/repositories/docs/needs-you')).json.questions).toContainEqual(
    expect.objectContaining({ ticket_id: 'docs:P', answerable: true, human_only: true }));
  expect((await keyCall(human, p.path, p.body)).json).toMatchObject({ ok: true, reached: 'adjudicated' });
  expect(await answerRow('P')).toEqual([{ option: 'ship', answered_by: `human:${human.fingerprint}` }]);
  const other = answerPlan('ops:P', 'ship');
  const refused = await keyCall(human, other.path, other.body);
  expect(refused).toMatchObject({ status: 403, json: { code: 'forbidden', message: expect.stringContaining('R-BTN-181') } });
  expect(await answerRow('P', 'ops')).toEqual([{ option: null, answered_by: null }]);
});

it('S-BTN-438: a signed break-glass line can answer on either repository without ownership', async () => {
  await queueTwoRepositories();
  const breakGlass = await makeKey('ssh-ed25519', 'break-glass');
  await setHumanKeys(breakGlass);
  for (const repository of ['docs', 'ops']) {
    const path = `/v1/owner/${repository}/policy`;
    expect((await keyCall(owner, path, await attestationOnly(repository), 'PUT')).status).toBe(200);
    const p = answerPlan(`${repository}:P`, 'ship');
    expect((await keyCall(breakGlass, p.path, p.body)).json).toMatchObject({ ok: true, reached: 'adjudicated' });
    expect(await answerRow('P', repository)).toEqual([{ option: 'ship', answered_by: `human:${breakGlass.fingerprint}` }]);
  }
});

it('an answer naming an option the question lacks: invalid-params from the CLI, dropped answer-invalid from the sync', async () => {
  atDecide('I');
  expect((await git.postWithHistory(['I'])).status).toBe(200);
  const cli = await keyCall(owner, '/v1/repositories/docs/attestations',
    { type: 'std:decision@1', subject: { ticket: 'I' }, value: { option: 'neither' } });
  expect(cli.status).toBe(400);
  expect(cli.json).toMatchObject({ code: 'invalid-params' });
  expect((await git.post({ attestations: [decision('I', 'neither', 'f'.padEnd(40, '2'))] })).status).toBe(200);
  expect((await rows('SELECT 1 FROM events WHERE kind = ? AND ticket_id = ?', 'answer-invalid', 'docs:I')).length).toBe(1);
  expect(await station('I')).toEqual([{ station: 'reviewed', next_leg: 'decide', next_source: 'baton' }]);
});

it('a person leg with expires: unanswered it arrives at reached with question-expired; answered after the instant, arrival-unapplied', async () => {
  atDecide('E');
  expect((await git.postWithHistory(['E'])).status).toBe(200);
  expect((await rows<{ person_expires_at: number }>('SELECT person_expires_at FROM ticket_stations WHERE ticket_id = ?', 'docs:E'))).toEqual([{ person_expires_at: T0 + 60_000 }]);
  await setClock(T0 + 61_000);
  await tick();
  expect(await station('E')).toEqual([{ station: 'parked', next_leg: 'merge', next_source: 'baton' }]);
  expect(await kinds('E')).toContain('question-expired');
  // The late answer — attested after the expiry applied — is unapplied (R-BTN-39).
  expect((await git.post({ attestations: [decision('E', 'ship', 'f'.padEnd(40, '3'))] })).status).toBe(200);
  expect(await kinds('E')).toContain('arrival-unapplied');
  expect(await station('E')).toEqual([{ station: 'parked', next_leg: 'merge', next_source: 'baton' }]);
});
