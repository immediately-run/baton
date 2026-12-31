// R-BTN-181 / S-BTN-181, through the same HTTP and storage paths on both hosts.
import { beforeEach, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall, HOST } from '#host';
import graph from '../fixtures/courses/roadmap-pr/course.json';
import draft from '../../.baton/courses/standard-draft-ticket/course.json';
import { advance, claimItem, course, cutover, endClaim, Git, keyCall, ORIGIN, placed, putRunnerGrant, recommended, register, rows, setAdminKeys, setClock, setHumanKeys, SSH_KEYS, tick, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { sha256HexSync } from '../../src/core/policy';
import { WorkAttestations } from '../../src/core/attestations';
import { queueEvidence } from '../../src/core/recovery';
import { COOPERATIVE } from '../../src/core/policy';
import { DRAFT_TICKET_COURSE } from '../../src/defaults/courses';
import { syncMain, workHeadAttestations } from '../../src/defaults/sync';
import { closeTicket } from '../../src/defaults/ticket-state';
import { isEligible } from '../../src/shared/baton.mjs';
import { runnerProtocolCapabilities } from '../../src/shared/protocol.mjs';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const HEAD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const TYPE = 'std:approval@1';
const PATH = '/v1/repositories/docs/attestations';
const body = (nonce: string, head = HEAD) => ({ type: TYPE, subject: { ticket: 'W', head }, nonce,
  value: { paths: ['src/a.ts'], blobs: [HEAD], view: 'changes' } });
const observed = (head: string) => ({ attestations: [{ type: 'std:work-head@1', ticket: 'W', value: { head } }] });
const requires = (attestations: unknown[], trusted = false) => ({ ...graph, legs: { ...graph.legs,
  implement: { ...graph.legs.implement, trusted, requires: { attestations } } } });
let git: Git;
let human: TestKey;
let owner: TestKey;
let admin: TestKey;

beforeEach(async () => {
  await setClock(NOW);
  git = new Git();
  admin = await makeKey('ssh-ed25519', 'admin');
  human = await makeKey('ssh-ed25519', 'human');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  await setHumanKeys(human);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  await cutover();
});

it('allows authorized sync keys to supersede the same fact, but not a runner posting the board', async () => {
  const admin = await makeKey('ssh-ed25519', 'sync-test-admin');
  const one = await makeKey('ssh-ed25519', 'sync-one');
  const two = await makeKey('ssh-ed25519', 'sync-two');
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', sync_keys_add: [one, two].map((k) => ({
    public_key: k.publicKey, role: 'sync',
  })) })).toMatchObject({ status: 200 });
  git.add('W');
  expect(await git.post()).toMatchObject({ status: 200 });
  const machine = SSH_KEYS['vm-ed'];
  await putRunnerGrant({ credential_id: machine.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: NOW });
  const ref = 'https://github.com/org/repo/pull/42';
  const post = async (key: TestKey, head: string, parent: string, kind: string) => {
    const reading = await keyCall(key, '/v1/sync/observation?repository=docs', {});
    expect(reading.status).toBe(200);
    expect(reading.json.supported_features).toEqual(expect.arrayContaining(['recovery-candidate', 'pressure-returns']));
    expect(await keyCall(key, '/v1/sync/board?repository=docs', git.body(head, parent, {
      read_sha: head, observation: reading.json.observation,
      attestations: [...observed(head).attestations, { type: 'std:evidence@1', ticket: 'W', ref, value: { ref, kind } },
        { type: 'std:git.evidence@1', ticket: 'W', value: { claim: 42, evidence: ref, found: kind === 'merged-early' } }],
    }))).toMatchObject({ status: 200 });
  };
  await post(one, HEAD, git.head!, 'mention');
  await post(two, NEW, HEAD, 'merged-early');
  await post(machine, NEW, NEW, 'mention');
  const facts = await rows<{ id: number; writer_key: string; superseded_by: number | null; kind: string }>(
    "SELECT id, writer_key, superseded_by, json_extract(value_json, '$.kind') AS kind FROM attestations WHERE type = 'std:evidence@1' ORDER BY id");
  expect(facts).toEqual([
    { id: expect.any(Number), writer_key: one.fingerprint, superseded_by: facts[1]?.id, kind: 'mention' },
    { id: expect.any(Number), writer_key: two.fingerprint, superseded_by: null, kind: 'merged-early' },
  ]);
  expect(await rows('SELECT head FROM ticket_work_heads')).toEqual([]);
  expect(await rows<{ value_json: string }>("SELECT value_json FROM attestations WHERE type = 'std:git.evidence@1' AND superseded_by IS NULL"))
    .toMatchObject([{ value_json: JSON.stringify({ claim: 42, evidence: ref, found: true }) }]);
});

it('binds approvals to exactly the observed head; replay, revocation and lapse do not reopen a gate', async () => {
  git.registry = [course(1, 1, { course: requires([{ type: TYPE, subject: 'work', head: true }], true) })];
  git.add('W');
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const claim = () => claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  const blocked = (why: string) => ({ status: 409, json: { code: 'blocked', rule: 1,
    blocks: [{ kind: 'attestation', leg: 'implement', binds: 'gate', why }] } });
  expect(await claim()).toMatchObject(blocked('missing'));
  expect(await keyCall(owner, PATH, body('owner'))).toMatchObject({ status: 403 });
  const first = await keyCall(human, PATH, body('first'));
  expect(first).toMatchObject({ status: 200 });
  expect(await keyCall(human, PATH, body('first'))).toMatchObject({ json: { id: first.json.id } });
  expect(await git.post(observed(NEW))).toMatchObject({ status: 200 });
  expect(await claim()).toMatchObject(blocked('other-subject'));
  const second = await keyCall(human, PATH, body('second', NEW));
  expect(second).toMatchObject({ status: 200 });
  expect(await keyCall(human, `${PATH}/${second.json.id}`, { confirm: true }, 'DELETE')).toMatchObject({ status: 200 });
  expect(await claim()).toMatchObject(blocked('revoked'));
  expect(await keyCall(human, PATH, { ...body('lapsed', NEW), lapses_at: NOW })).toMatchObject({ status: 200 });
  expect(await claim()).toMatchObject(blocked('lapsed'));
  expect(await keyCall(human, PATH, { ...body('soon-lapsed', NEW), lapses_at: NOW + 1000 })).toMatchObject({ status: 200 });
  await setClock(NOW + 1000);
  await tick();
  expect(await rows("SELECT why FROM ticket_blocks WHERE ticket_id = 'docs:W' AND kind = 'attestation'")).toEqual([{ why: 'lapsed' }]);
  expect(await keyCall(human, PATH, body('valid', NEW))).toMatchObject({ status: 200 });
  expect(await rows("SELECT 1 FROM ticket_blocks WHERE ticket_id = 'docs:W' AND kind = 'attestation'")).toEqual([]);
  expect(await claim()).toMatchObject({ status: 200 });
});

it('refuses unsafe policy and course changes in either order; an absent policy type blocks', async () => {
  const type = 'roadmap-pr:fact@1';
  const gate = { type, subject: 'work' };
  git.registry = [course(1, 1, { course: requires([gate], true) })];
  git.add('W');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows("SELECT why FROM ticket_blocks WHERE ticket_id = 'docs:W' AND kind = 'attestation'")).toEqual([{ why: 'writer-not-allowed' }]);
  const policy = (writer: 'runner' | 'owner') => ({ ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [type]: [writer] } });
  const put = (writer: 'runner' | 'owner') => keyCall(owner, '/v1/owner/docs/policy', { base_version: 1, policy: policy(writer) }, 'PUT');
  expect(await put('owner')).toMatchObject({ status: 400 });
  git.registry = [course(2, 1, { course: requires([]) })];
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await put('runner')).toMatchObject({ status: 200 });
  git.registry = [course(3, 1, { course: requires([gate], true) })];
  expect(await git.post()).toMatchObject({ status: 200, courses_refused: ['roadmap-pr'] });
  git.registry = [course(4, 1, { course: requires([{ ...gate, missing: 'allow' }], true) })];
  expect(await git.post()).toMatchObject({ status: 200, courses_refused: ['roadmap-pr'] });
});

it.each(['merge', 'decide'])('gates on distinct approvals and records the write and approving review before %s', async (next) => {
  git.registry = [course(1, 1, { course: { ...graph, legs: { ...graph.legs,
    review: { ...graph.legs.review, reads_only: true, approves: 'reviewed', requires: { attestations: [
      { type: TYPE, subject: 'work', head: true, count: 2, distinct: 'view' },
    ] } },
    ...(next === 'decide' ? { decide: { kind: 'person', from: ['reviewed'], to: 'adjudicated', asks: 'owner' } } : {}),
  } } })];
  git.add('W');
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const claimed = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  expect(claimed.status).toBe(200);
  const step = (b: Record<string, unknown>) => advance('vm-a', runner.secret, claimed.json.claim_id, b);
  expect(await step({ leg: 'implement', head_sha: HEAD })).toMatchObject({ status: 200 });
  expect(await git.post(observed(NEW))).toMatchObject({ status: 200 });
  const other = await makeKey('ssh-ed25519', 'second-human');
  await setHumanKeys(human, other);
  expect(await keyCall(human, PATH, body('first', NEW))).toMatchObject({ status: 200 });
  expect(await keyCall(other, PATH, body('same-view', NEW))).toMatchObject({ status: 200 });
  const review = () => step({ leg: 'review', reached: 'pr-open', evidence: NEW, head_sha: NEW });
  expect(await review()).toMatchObject({ status: 409, json: { rule: 1,
    blocks: [{ kind: 'attestation', leg: 'review', why: 'failed-where' }] } });
  expect(await rows("SELECT id FROM attestations WHERE type = 'std:wrote@1'")).toEqual([]);
  const different = body('different-view', NEW);
  expect(await keyCall(other, PATH, { ...different, value: { ...different.value, view: 'patch' } })).toMatchObject({ status: 200 });
  const started = await review();
  expect(started).toMatchObject({ status: 200 });
  expect(await step({ reached: 'reviewed', ...(next === 'decide' ? { next } : { leg: next }) })).toMatchObject({ status: 200 });
  const records = () => rows(`SELECT type, writer_class, attested_key, json_extract(subject_json, '$.head') AS head,
    json_extract(value_json, '$.start') AS start FROM attestations WHERE writer_class = 'baton' ORDER BY id`);
  const before = await records();
  expect(before).toEqual([
    { type: 'std:wrote@1', writer_class: 'baton', attested_key: expect.any(String), head: NEW, start: HEAD },
    { type: 'std:review@1', writer_class: 'baton', attested_key: started.json.run_id, head: NEW, start: null },
  ]);
  if (next === 'decide') {
    expect(await rows('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:W'))
      .toEqual([{ station: 'reviewed', next_leg: 'decide' }]);
    expect(await endClaim('vm-a', runner.secret, claimed.json.claim_id, { end_reason: 'suspended:reviewed', reached: 'reviewed', next }))
      .toMatchObject({ status: 200 });
    expect(await records()).toEqual(before);
  }
});

it('supersedes by attested key (and across sync credentials) without consuming other subjects', async () => {
  await git.post();
  const result = await withCore((core) => core.store.transaction(() => {
    const records = new WorkAttestations(core.store, () => core.now());
    const fact = { type: 'std:review@1', subject: { ticket: 'docs:W', head: HEAD }, nonce: 'one', value: {} };
    const baton = { kind: 'baton', key: 'baton' };
    const a = records.add('docs', fact, baton, 'run-one').id;
    const b = records.add('docs', { ...fact, nonce: 'two' }, baton, 'run-two').id;
    const c = records.add('docs', { ...fact, nonce: 'three' }, baton, 'run-one').id;
    const s = records.add('docs', { ...fact, type: 'std:evidence@1' }, { kind: 'sync', key: 'sync-one' }).id;
    const t = records.add('docs', { ...fact, type: 'std:evidence@1' }, { kind: 'sync', key: 'sync-two' }).id;
    return { a, b, c, s, t };
  }));
  const { a, b, c, s, t } = result;
  expect(await rows('SELECT id, superseded_by FROM attestations ORDER BY id')).toEqual([
    { id: a, superseded_by: c }, { id: b, superseded_by: null }, { id: c, superseded_by: null },
    { id: s, superseded_by: t }, { id: t, superseded_by: null },
  ]);
});

const openPr = (id: string, number = 1) => ({ number, head: `claude/${id}-work`, state: 'open' as const,
  pushedAt: NOW, reviews: [], checks: [], headSha: NEW });
const observeWork = (ids: string[], prs: ReturnType<typeof openPr>[]) => ({
  attestations: workHeadAttestations(ids.map((id) => ({ id }) as Parameters<typeof workHeadAttestations>[0][number]),
    prs, new Set(), ['claude/{ticket}-*'], HEAD, null),
});

it('S-BTN-289: projects only a unique PR head and reviews on that head for investigation', () => {
  const tickets = [{ id: 'W' }] as Parameters<typeof workHeadAttestations>[0];
  const readings = new Map();
  const pr = { ...openPr('W'), checks: ['success'], mergeability: 'conflict' as const,
    reviews: [{ author: 'reviewer', state: 'APPROVED' as const, submittedAt: NOW + 100, headSha: HEAD }] };
  workHeadAttestations(tickets, [pr], new Set(), ['claude/{ticket}-*'], HEAD, null, undefined, readings);
  expect(readings.get('W')).toEqual({ head: NEW, checks: 'green', merge: 'conflict', review: 'unknown' });
  readings.clear();
  workHeadAttestations(tickets, [pr, openPr('W', 2)], new Set(), ['claude/{ticket}-*'], HEAD, null, undefined, readings);
  expect(readings.size).toBe(0);
});

it('S-BTN-289: compares the current candidate only with a recorded final red', () => {
  const tickets = [{ id: 'W' }] as Parameters<typeof workHeadAttestations>[0];
  const tree = 'd'.repeat(40);
  const message = `Baton-Tests: red\nBaton-Tested: ${HEAD}\nBaton-Tested-Tree: ${tree}\nBaton-Claim: c`;
  const pr = { ...openPr('W'), repository: 'org/home', sameRepository: true,
    commits: [{ sha: NEW, at: NOW, empty: true, parent: HEAD, message }] };
  const gate = { ticket: 'W', leg: 'run-tests', reached: 'reviewed', evidence: NEW, claim_nonce: 'c' };
  const read = (compare: (head: string) => string, record = gate, supported: string[] | undefined = ['recovery-candidate']) => {
    const readings = new Map();
    workHeadAttestations(tickets, [pr], new Set(), ['claude/{ticket}-*'], HEAD, 'org/home', undefined, readings,
      { journals: new Map([['W', [record]]]), compare, supported });
    return readings.get('W').candidate;
  };
  expect(read(head => head === NEW ? tree : '')).toBe('unchanged');
  expect(read(() => HEAD, gate, [])).toBeUndefined(); // Older server rejects even candidate: unknown.
  expect(read(() => HEAD)).toBe('changed');
  expect(read(() => { throw new Error('conflict'); })).toBe('unknown');
  expect(read(() => HEAD, { ...gate, evidence: HEAD })).toBe('unknown');
  expect(read(() => HEAD, { ...gate, reached: 'pr-open' })).toBeUndefined();
  const descendant = 'e'.repeat(40);
  pr.headSha = descendant;
  expect(read(() => HEAD)).toBe('unknown'); // The forge moved after the history read.
  pr.commits.push({ sha: descendant, at: NOW + 1, empty: false, parent: NEW, message: 'prepare' });
  expect(read(head => head === descendant ? tree : '')).toBe('unchanged');
  expect(read(head => head === descendant ? HEAD : '')).toBe('changed');
  expect(read(() => { throw new Error('missing object'); })).toBe('unknown');
  pr.commits = [{ sha: descendant, at: NOW + 1, empty: false, parent: HEAD, message: 'unrelated' }];
  expect(read(() => HEAD)).toBe('unknown');
});

it('S-BTN-289: accepts only bounded observations and discards old or mismatched PR evidence', async () => {
  const recovery = { head: NEW, checks: 'red', merge: 'clean', review: 'unknown', candidate: 'changed' };
  git.add('W', { recovery });
  expect((await git.post(observed(NEW))).status).toBe(200);
  await withCore(c => c.claims.setOverride('owner', 'docs:W', { hold: true }));
  const reading = (now: number) => withCore(c => queueEvidence(c.store, 'docs', 'roadmap-pr', 'implement', now)
    .groups[0].examples[0].evidence?.forge);
  expect(await reading(NOW)).toEqual(recovery);
  expect(await withCore(c => queueEvidence(c.store, 'docs', 'roadmap-pr', 'implement', NOW)
    .groups[0].examples[0].evidence?.remedy)).toBe('owner');
  expect(await reading(NOW + 1_800_001)).toBeNull();
  expect((await git.post(observed(HEAD))).status).toBe(200);
  expect(await reading(NOW)).toBeNull();
  git.tickets.get('W')!.recovery = { ...recovery, log: 'raw report' };
  expect((await git.post(observed(NEW))).status).toBe(400);
  git.tickets.get('W')!.recovery = { ...recovery, candidate: 'retry' };
  expect((await git.post(observed(NEW))).status).toBe(400);
});

it('posts the entire work-head set on a board with more than 100 open PRs', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => `W-${i}`);
  for (const id of ids) git.add(id);
  expect(await git.post(observeWork(ids, ids.map((id, i) => openPr(id, i + 1))))).toMatchObject({ status: 200 });
  expect(await rows('SELECT count(*) AS n FROM ticket_work_heads WHERE head = ? AND is_base = 0', NEW)).toEqual([{ n: 101 }]);
});

it('settles a first write when the observer sees the PR after the holder finishes', async () => {
  git.add('W');
  expect(await git.post(observeWork(['W'], []))).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  expect(await advance('vm-a', runner.secret, claim.json.claim_id, { leg: 'implement', head_sha: HEAD })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'done', reached: 'pr-open', ended_at_sha: NEW })).toMatchObject({ status: 200 });
  expect(await rows("SELECT id FROM attestations WHERE type = 'std:wrote@1'")).toEqual([]);
  expect(await git.post(observeWork(['W'], [openPr('W')]))).toMatchObject({ status: 200 });
  expect(await rows("SELECT json_extract(value_json, '$.start') AS start FROM attestations WHERE type = 'std:wrote@1'")).toEqual([{ start: HEAD }]);
});

it.runIf(HOST === 'local').each(['live', 'done', 'archived'])('observes a real plain Git marker close behind the default tip (ticket %s)', async (status) => {
  const dir = mkdtempSync(join(tmpdir(), 's181-'));
  const root = join(dir, 'checkout');
  const remote = join(dir, 'repo.git');
  const run = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  try {
    mkdirSync(root);
    run('init', '-q', '--bare', '-b', 'main', remote);
    run('init', '-q', '-b', 'main');
    run('config', 'user.email', 's181@example.test');
    run('config', 'user.name', 'S-BTN-181');
    run('remote', 'add', 'origin', remote);
    const courseDir = join(root, '.baton/courses/draft-ticket');
    mkdirSync(courseDir, { recursive: true });
    writeFileSync(join(courseDir, 'course.json'), JSON.stringify(draft));
    writeFileSync(join(root, '.baton/baton.json'), JSON.stringify({ courses: [{ id: 'draft-ticket', version: 1, min_runner_version: 1 }], default_course: 'draft-ticket' }));
    mkdirSync(join(root, 'tickets'));
    const path = 'tickets/draft-the-ticket.md';
    writeFileSync(join(root, path), '---\nid: "W"\ntitle: Draft the ticket\norder: 1\n---\n\n## research\n');
    run('add', '.');
    run('commit', '-qm', 'ticket');
    run('push', '-q', 'origin', 'main');
    const start = run('rev-parse', 'HEAD');
    const observer = await makeKey('ssh-ed25519', 'marker-sync');
    expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', sync_keys_add: [{ public_key: observer.publicKey, role: 'sync' }] })).toMatchObject({ status: 200 });
    let minutes = 0;
    const sync = async () => {
      const now = NOW + (++minutes * 11) * 60_000;
      await setClock(now);
      const log: string[] = [];
      const result = await syncMain({ root, latest: 'main', url: ORIGIN, auth: () => ({}), transport: async (req) => {
        const res = await hostCall(await signedRequest(observer, req.url, { method: req.method, created: now / 1000,
          body: req.body ? await req.text() : undefined, headers: Object.fromEntries(req.headers) }));
        if (!res.ok) log.push(await res.clone().text());
        return res;
      }, log: (line) => log.push(line) });
      expect(result, log.join('\n')).toBe(0);
    };
    await sync();
    const runner = await register('vm-a', {
      capabilities: ['agent-venue', ...runnerProtocolCapabilities()],
      courses: [{ repository: 'docs', course: 'draft-ticket', version: 1 }],
    });
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
    expect(claim).toMatchObject({ status: 200 });
    expect(await advance('vm-a', runner.secret, claim.json.claim_id, { leg: 'research', head_sha: start })).toMatchObject({ status: 200 });
    const [{ nonce }] = await rows<{ nonce: string }>('SELECT nonce FROM claims WHERE id = ?', claim.json.claim_id);
    const close = await closeTicket({ checkout: root, ticket: { id: 'W', path }, default_branch: 'main', leg: 'research',
      claim: { nonce } }, { reached: 'researched', next: 'draft' });
    expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'suspended:researched', reached: 'researched', next: 'draft', ended_at_sha: close })).toMatchObject({ status: 200 });
    const writes = () => rows("SELECT value_json FROM attestations WHERE type = 'std:wrote@1'");
    expect(await writes()).toEqual([]);
    // Let another push move the tip; the close is still in the default-branch history.
    run('checkout', '-q', '--detach', close);
    const done = status !== 'live';
    if (done) {
      let donePath = path;
      if (status === 'archived') {
        donePath = 'tickets/archive/W.mdx';
        mkdirSync(join(root, 'tickets/archive'));
        run('mv', path, donePath);
      }
      const file = join(root, donePath);
      writeFileSync(file, readFileSync(file, 'utf8').replace('order: 1\n', 'order: 1\nstatus: done\n'));
      run('add', donePath);
      run('commit', '-qm', 'close ticket before next sync');
    } else run('commit', '--allow-empty', '-qm', 'unrelated push');
    const tip = run('rev-parse', 'HEAD');
    run('push', '-q', 'origin', 'HEAD:main');
    await sync();
    expect(await writes()).toEqual([{ value_json: JSON.stringify({ start, head: close, runner_key: 'vm-a' }) }]);
    expect(await rows('SELECT head, is_base FROM ticket_work_heads WHERE ticket_id = ?', 'docs:W')).toEqual(done ? [] : [{ head: tip, is_base: 1 }]);
    if (done) {
      expect(await rows('SELECT 1 FROM tickets WHERE id = ?', 'docs:W')).toEqual([]);
      expect((await keyCall(admin, '/v1/admin/freeze', {})).status).toBe(200);
      expect((await keyCall(admin, '/v1/admin/seal', {})).status).toBe(200);
      expect((await keyCall(admin, '/v1/admin/export')).json.sections.attestations).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'std:wrote@1', ticket_id: 'docs:W', value_json: JSON.stringify({ start, head: close, runner_key: 'vm-a' }) }),
      ]));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['live', 'closed on new head', 'closed on refresh'])('settles only an exact ticket-bound close from an authenticated observer (%s)', async (snapshot) => {
  git.registry = [course(1, 1, { id: 'draft-ticket', course: DRAFT_TICKET_COURSE })];
  for (const id of ['W', 'OTHER']) git.add(id, { course_id: 'draft-ticket' }, placed('requested', [], [['research', 'ready']]));
  expect(await git.post(observeWork(['W', 'OTHER'], []))).toMatchObject({ status: 200 });
  const runner = await register('vm-a', { courses: [{ repository: 'docs', course: 'draft-ticket', version: 1 }] });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  expect(claim).toMatchObject({ status: 200 });
  expect(await advance('vm-a', runner.secret, claim.json.claim_id, { leg: 'research', head_sha: HEAD })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'suspended:researched', reached: 'researched', next: 'draft', ended_at_sha: NEW })).toMatchObject({ status: 200 });
  const closesFor = (ticket: string) => ({ attestations: [
    { type: 'std:work-head@1', ticket: 'W', value: { head: NEW, base: true, ...(ticket === 'W' ? { closes: [NEW] } : {}) } },
    { type: 'std:work-head@1', ticket: 'OTHER', value: { head: NEW, base: true, ...(ticket === 'OTHER' ? { closes: [NEW] } : {}) } },
  ] });
  expect(await git.post(closesFor('OTHER'))).toMatchObject({ status: 200 });
  const writes = () => rows("SELECT ticket_id, subject_json FROM attestations WHERE type = 'std:wrote@1'");
  expect(await writes()).toEqual([]);
  const done = snapshot !== 'live';
  if (done) git.close('W', 'done');
  const matched = closesFor('W');
  if (done) matched.attestations = matched.attestations.filter((fact) => fact.ticket === 'W');
  const settled = snapshot === 'closed on refresh' ? await git.refresh({ ...matched, read_sha: git.head }) : await git.post(matched);
  expect(settled).toMatchObject({ status: 200 });
  if (done) expect(await rows('SELECT head FROM ticket_work_heads WHERE ticket_id = ?', 'docs:W')).toEqual([]);
  expect(await writes()).toEqual([{ ticket_id: 'docs:W', subject_json: JSON.stringify({ ticket: 'docs:W', head: NEW }) }]);
});

it('advertises policy-admitted work types to an owner key without changing person-answer authority', async () => {
  const type = 'roadmap-pr:fact@1';
  const schema = { type: 'object' };
  git.registry = [course(1, 1, { schemas: [{ id: type, digest: sha256HexSync(JSON.stringify(schema)), schema }] })];
  git.add('W');
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const policy = { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [type]: ['owner'] } };
  expect(await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1, policy }, 'PUT')).toMatchObject({ status: 200 });
  expect(await keyCall(owner, PATH, undefined, 'GET')).toMatchObject({ json: { writable_types: ['std:decision@1', type], writable_why: null } });
  expect(await keyCall(admin, PATH, undefined, 'GET')).toMatchObject({ json: { writable_types: [] } });
  expect(await keyCall(owner, PATH, { ...body('permitted'), type })).toMatchObject({ status: 200 });
});

it('reserves the run before authorizing it and rejects previous-run evidence after a release', async () => {
  git.registry = [course(1, 1, { course: requires([{ type: TYPE, subject: 'work', head: true, run: 'this' }]) })];
  git.add('W');
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const ticketPath = '/v1/repositories/docs/tickets/W';
  const first = (await keyCall(owner, ticketPath, undefined, 'GET')).json.work_run_reservations[0].run_id;
  const approval = body('run');
  expect(await keyCall(human, PATH, { ...approval, subject: { ...approval.subject, run: first } })).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const claim = () => claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  const held = await claim();
  expect(held.status).toBe(200);
  expect(await advance('vm-a', runner.secret, held.json.claim_id, { leg: 'implement' })).toMatchObject({ status: 200, json: { run_id: first } });
  expect(await endClaim('vm-a', runner.secret, held.json.claim_id, { end_reason: 'released:requested' })).toMatchObject({ status: 200 });
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const next = (await keyCall(owner, ticketPath, undefined, 'GET')).json.work_run_reservations[0].run_id;
  expect(next).not.toBe(first);
  expect(await claim()).toMatchObject({ status: 409, json: { blocks: [{ why: 'other-subject' }] } });
});

it('matches a destination attestation against that advance’s output, rolling back a mismatching output', async () => {
  const schema = 'std:url@1';
  git.registry = [course(1, 1, { course: {
    start: 'filed', start_leg: 'plan', end: ['done'], stations: { filed: {}, planned: {}, done: {} },
    legs: {
      plan: { from: ['filed'], to: 'planned', outputs: { plan: { schema } } },
      apply: { from: ['planned'], to: 'done', inputs: { plan: { from: 'plan.plan' } }, requires: { attestations: [
        { type: TYPE, subject: 'work', head: true, where: [{ path: 'view', op: 'eq', leg_input: 'plan.url' }] },
      ] } },
    },
  } })];
  git.add('W', {}, placed('filed', [], [['plan', 'ready']]));
  expect(await git.post(observed(HEAD))).toMatchObject({ status: 200 });
  const approval = body('planned');
  expect(await keyCall(human, PATH, { ...approval, value: { ...approval.value, view: 'https://example.test/plan' } })).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const held = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' });
  const step = (b: Record<string, unknown>) => advance('vm-a', runner.secret, held.json.claim_id, b);
  expect(await step({ leg: 'plan' })).toMatchObject({ status: 200 });
  const apply = (url: string) => step({ leg: 'apply', reached: 'planned', outputs: [{ name: 'plan', schema, value: { url } }] });
  expect(await apply('https://example.test/different')).toMatchObject({ status: 409, json: { blocks: [{ why: 'failed-where' }] } });
  expect(await rows('SELECT name FROM leg_outputs')).toEqual([]);
  expect(await apply('https://example.test/plan')).toMatchObject({ status: 200, json: { inputs: [{ value: { url: 'https://example.test/plan' } }] } });
});

it('audits a named claim against stored attestation advice', async () => {
  git.registry = [course(1, 1, { course: requires([{ type: TYPE, subject: 'work', binds: 'advice', missing: 'block' }]) })];
  git.add('W');
  expect(await git.post()).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  expect(await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' })).toMatchObject({ status: 200 });
  expect(await rows("SELECT json_extract(detail_json, '$.overridden[0].advice') AS advice FROM events WHERE kind = 'advice-overridden'")).toEqual([{ advice: 'attestation' }]);
});

it('uses the same stored gate for claim, queue and shared eligibility after revoking the named check key', async () => {
  const type = 'std:checks@1';
  const checkKey = SSH_KEYS['vm-ed'];
  expect(await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [type]: [`service:${checkKey.fingerprint}`] } },
  }, 'PUT')).toMatchObject({ status: 200 });
  git.registry = [course(1, 1, { course: requires([{ type, subject: 'work' }]) })];
  git.add('W');
  expect(await git.post()).toMatchObject({ status: 200 });
  const runner = await register('vm-a');
  const posted = await keyCall(checkKey, PATH, { type, subject: { ticket: 'W' }, nonce: 'checked', value: { commands: ['npm test'] } });
  expect(posted).toMatchObject({ status: 200 });
  const listed = await keyCall(owner, `${PATH}?live=1&type=${type}`, undefined, 'GET');
  expect(listed.json.attestations).toMatchObject([{ id: posted.json.id, writer: { class: 'service', credential: checkKey.fingerprint } }]);
  expect(await recommended(runner.id)).toContain('docs:W');
  expect(await keyCall(admin, `/v1/admin/keys/${encodeURIComponent(checkKey.fingerprint)}/revoke`, { confirm: true })).toMatchObject({ status: 200 });
  const blocks = await rows<{ kind: 'attestation'; ref: string; leg: string; binds: 'gate'; why: string; since: number }>(
    "SELECT kind, ref, leg, binds, why, since FROM ticket_blocks WHERE ticket_id = 'docs:W' AND kind = 'attestation'");
  expect(blocks).toMatchObject([{ why: 'revoked' }]);
  expect(await claimItem('vm-a', runner.secret, { ticket_id: 'docs:W' })).toMatchObject({ status: 409, json: { blocks } });
  expect(await recommended(runner.id)).not.toContain('docs:W');
  expect(isEligible({ declared: [] }, { id: 'docs:W', repository: 'docs', course: 'roadmap-pr' }, { now: NOW, leg: 'implement', blocks })).toMatchObject({ ok: false, rule: 1, blocks });
});
