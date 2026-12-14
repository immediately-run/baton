// S-BTN-190 guarantees and floors; B-189 retires protection reports and two legacy floors.
import { describe, it, expect, beforeEach, inject } from 'vitest';
import { canonicalJson, hashOfDocument, PROTECTED, COOPERATIVE, PLAIN_GIT, sha256HexSync, retireRunnerDistrust } from '../../src/core/policy';
import { call as hostCall } from '#host';
import {
  claimRow, cutover, keyCall, ORIGIN, payload, rows, setAdminKeys, setClock, setHumanKeys, syncCall, syncToken, tick,
  withCore, seedPolicyFloor, seedRepositoryPolicyIn,
} from '../helpers';
import { makeKey, sshsig, signedRequest, type TestKey } from '../lib/sshKeys';
import { seedBoardSource, seedLegacyProtectionCondition } from '../lib/runnerDistrustFixture';

const board = inject('board');
const T0 = Date.parse('2026-10-30T12:00:00Z');
let admin: TestKey;
let owner: TestKey;
let human: TestKey;
let breakGlass: TestKey;
let runnerKey: TestKey;
async function as(key: TestKey, path: string, body?: unknown, method?: string) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const res = await hostCall(await signedRequest(key, ORIGIN + path, { created, method, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

/** The runner's heartbeat. */
async function runnerBeat(secret: string | null, over: Record<string, unknown> = {}) {
  return runnerBeatAs('runner', 'runner-secret', over);
}

/** The runner sessions that already established their secret. */
const runnerSessions = new Set<string>();

/** A runner heartbeat under `session` (a fresh runner of the same credential), establishing
 *  its own secret on the first beat. */
async function runnerBeatAs(session: string, secret: string, over: Record<string, unknown> = {}) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const known = runnerSessions.has(session);
  const res = await hostCall(await signedRequest(runnerKey, ORIGIN + '/v1/runner/heartbeat', {
    created, ...(known ? { headers: { 'X-Runner-Secret': secret } } : {}),
    body: JSON.stringify({ hostname: 'runner-host', session_name: session, harness: 'opencode', kind: 'vm', billing: {}, capabilities: ['agent-venue'], lease_timeout_s: 900, ...(known ? {} : { secret_hash: await sha256Of(secret) }), courses: [{ repository: 'ops', course: 'roadmap-pr', version: 3 }], ...over }),
  }));
  if (res.status === 200) runnerSessions.add(session);
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

async function sha256Of(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The ops policy row's current version and document. */
async function current() {
  const row = (await rows<{ version: number; policy_json: string }>('SELECT version, policy_json FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'ops'))[0];
  return { version: row.version, doc: JSON.parse(row.policy_json) };
}

/** Set `ops` to protected with signed authorship and custody-only human keys. */
async function applyProtected() {
  // The human key registers with the tenant (break-glass signs the first one, R-BTN-185), then
  // becomes an owner marked `human_only`.
  const blob = await sshsig(breakGlass, new TextEncoder().encode(human.publicKey.trim()), 'baton-human-keys@1');
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const registered = await hostCall(await signedRequest(breakGlass, ORIGIN + '/v1/human-keys', {
    created, method: 'POST', body: JSON.stringify({ public_key: human.publicKey, signature: btoa(String.fromCharCode(...blob)) }),
  }));
  expect(registered.status).toBe(200);
  await as(owner, '/v1/owner/ops/owners', { public_key: human.publicKey });
  const { version } = await current();
  const out = await as(human, '/v1/owner/ops/policy', { base_version: version, policy: { ...PROTECTED, human_identity: '42' } }, 'PUT');
  expect(out.status).toBe(200);
  return out;
}

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  human = await makeKey('ssh-ed25519', 'human');
  breakGlass = await makeKey('ssh-ed25519', 'break-glass');
  runnerKey = await makeKey('ssh-ed25519', 'runner');
  await setAdminKeys(admin);
  await setHumanKeys(breakGlass);
  runnerSessions.clear();
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [], owner_keys: [owner.publicKey] })).status).toBe(200);
  const ops = await syncTokenFor('immediately-run/ops');
  await syncCall('/v1/sync/board', payload('f'.repeat(40), null, board.states.A), ops);
  await cutover(1, 'ops');
  await registerRunner();
});

/** A board refresh for ops, so a released ticket is claimable again. */
async function refreshOps() {
  await syncCall('/v1/sync/board', payload('f'.repeat(40), 'f'.repeat(40), board.states.A), await syncTokenFor('immediately-run/ops'));
}

/** An OIDC token for `ops`' own sync workflow, posting its board. */
function syncTokenFor(repository: string) {
  return syncToken({ repository, job_workflow_ref: `${repository}/.github/workflows/baton-sync.yml@refs/heads/main` });
}

/** Grant and register the untrusted runner, and give it a claim to lose. */
async function registerRunner() {
  expect((await keyCall(owner, '/v1/owner/ops/grants', { public_key: runnerKey.publicKey, hostname: 'runner-host', capabilities: ['agent-venue'] })).status).toBe(200);
  const first = await runnerBeatAs('runner', 'runner-secret');
  expect(first.status).toBe(200);
  return first.json.runner_id as number;
}

describe('S-BTN-190 guarantees and floors', () => {
  it.each([
    ['cooperative', null, 'git', null],
    ['plain-git', null, 'git', null],
    ['protected', null, 'attestation', null],
    ['protected-signed', null, 'attestation', 'approvers.members'],
    ['protected', 'control-paths-human', 'human', 'remove_by: human'],
    ['protected', 'independent-review', 'owner', 'remove_by: owner'],
    ['protected', 'human-gates-hardware', 'human', 'would not hold'],
    ['protected', 'human-gates', 'human', 'remove_by: human'],
    ['protected-signed', 'signed-authorship', 'owner', 'has no successor'],
  ] as const)('projects or refuses %s with floor %s (%s)', async (preset, floor, mode, refusal) => {
    const protectedPreset = preset.startsWith('protected');
    if (protectedPreset) await applyProtected();
    expect((await syncCall('/v1/sync/board', payload('e'.repeat(40), 'f'.repeat(40), board.states.A, { source: { kind: 'markdown' } }), await syncTokenFor('immediately-run/ops'))).status).toBe(200);
    const template = protectedPreset ? PROTECTED : preset === 'plain-git' ? PLAIN_GIT : COOPERATIVE;
    const doc = {
      ...template, floors: undefined, outbox: {},
      human_key: preset === 'protected-signed' ? 'hardware' : 'any',
      leg_state: 'branch', authorship: preset === 'protected-signed' ? 'signed' : 'any',
      inputs: { answers: protectedPreset || mode === 'attestation' ? 'attestation' : 'git' },
      merge: { ...template.merge, reviews: { ...template.merge.reviews, distinct: protectedPreset ? ['trust_domain', 'model_family'] : [] } },
    };
    const version = (await current()).version + 1;
    const raw = JSON.parse(JSON.stringify(doc));
    const json = canonicalJson(raw);
    const hash = sha256HexSync(json);
    const [{ hash: previous }] = await rows<{ hash: string }>('SELECT hash FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'ops');
    await withCore((core) => seedRepositoryPolicyIn(core.store, { repository_id: 'ops', version, policy_json: json,
      hash, previous_hash: previous, changed_by: 'server', approver: null, preset, at: T0 }));
    if (floor) await seedPolicyFloor({ repository_id: 'ops', name: 'fixture', guarantees: JSON.stringify([floor]),
      remove_by: mode, added_by: human.fingerprint, added_at: T0 });
    const ledger = () => rows('SELECT * FROM repository_policies WHERE repository_id = ? ORDER BY version', 'ops');
    const before = await ledger();
    await withCore((core) => core.policies.migrateLegacyPolicies());
    await withCore((core) => core.policies.migrateLegacyPolicies());
    expect(await ledger()).toEqual(before);
    const history = await as(owner, '/v1/owner/ops/policy/log');
    expect(history.json.versions.at(-1)).toMatchObject({ version, hash, previous_hash: previous,
      changed: expect.arrayContaining(['authorship', 'leg_state', 'inputs.answers', 'merge.reviews']) });
    const read = (await as(owner, '/v1/repositories/ops/policy')).json;
    const [audit] = await rows<{ detail_json: string }>(`SELECT detail_json FROM events WHERE repository_id = ? AND json_extract(detail_json, '$.version') = ?
      AND json_extract(detail_json, '$.act') IN ('policy-projected', 'policy-projection-refused')`, 'ops', version);
    const detail = JSON.parse(audit.detail_json);
    if (refusal) {
      expect(detail).toMatchObject({ act: 'policy-projection-refused', reason: expect.stringContaining(refusal) });
      if (floor) expect(detail.reason).toContain('fixture');
      expect(read.hash).toBe(hash);
      expect(read.floors).toEqual([]);
      expect(read.legacy_floors).toEqual(floor ? [expect.objectContaining({ name: 'fixture', guarantees: [floor], remove_by: mode })] : []);
      return;
    }
    expect(detail).toMatchObject({ act: 'policy-projected', old_hash: hash, effective_hash: read.hash });
    expect(read.hash).not.toBe(hash);
    expect(read.policy).not.toHaveProperty('authorship');
    expect(read.policy).not.toHaveProperty('leg_state');
    expect(read.policy).not.toHaveProperty('inputs');
    expect(read.policy.merge.reviews).not.toHaveProperty('distinct');
    expect(read.policy.outbox.source).toEqual({ deliverers: [] });
    expect(read.policy.attestations['std:decision@1']).toEqual(protectedPreset ? ['human'] : ['human', 'owner', 'sync']);
    expect(read.policy.floors).toEqual([]);
    const change = await as(protectedPreset ? human : owner, '/v1/owner/ops/policy', { base_version: version, policy: read.policy }, 'PUT');
    expect(change.status).toBe(200);
    expect((await ledger()).at(-1)).toMatchObject({ previous_hash: hash });
  });

  it.each(['authorship', 'leg_state', 'inputs.answers', 'merge.reviews.distinct'] as const)('projects a policy with only %s retired', async (knob) => {
    await applyProtected();
    expect((await syncCall('/v1/sync/board', payload('e'.repeat(40), 'f'.repeat(40), board.states.A, { source: { kind: 'markdown' } }), await syncTokenFor('immediately-run/ops'))).status).toBe(200);
    const policy = { ...PROTECTED, human_identity: '42' };
    const overrides = {
      authorship: { authorship: 'signed' },
      leg_state: { leg_state: 'branch' },
      'inputs.answers': { inputs: { answers: 'attestation' }, attestations: {
        ...policy.attestations, 'std:decision@1': ['human', 'owner', 'sync'],
      } },
      'merge.reviews.distinct': { merge: { ...policy.merge, reviews: { ...policy.merge.reviews, distinct: ['trust_domain', 'model_family'] } } },
    };
    const policy_json = canonicalJson({ ...policy, ...overrides[knob] });
    const hash = sha256HexSync(policy_json);
    const ledger = () => rows<{ version: number; hash: string }>('SELECT * FROM repository_policies WHERE repository_id = ? ORDER BY version', 'ops');
    const previous = (await ledger()).at(-1)!;
    const version = previous.version + 1;
    await withCore((core) => seedRepositoryPolicyIn(core.store, { repository_id: 'ops', version, policy_json,
      hash, previous_hash: previous.hash, changed_by: 'server', approver: null, preset: null, at: T0 }));
    const before = await ledger();

    await withCore((core) => core.policies.migrateLegacyPolicies());

    expect(await ledger()).toEqual(before);
    const read = (await as(owner, '/v1/repositories/ops/policy')).json;
    expect(read).toMatchObject({ version, hash: hashOfDocument(policy), policy, guarantees: {
      'control-paths-human': true, 'tickets-approved': true, 'independent-review': true, 'board-from-trusted': true,
    } });
    expect(read.policy).not.toHaveProperty(knob);
    const [audit] = await rows<{ detail_json: string }>(`SELECT detail_json FROM events WHERE repository_id = ? AND json_extract(detail_json, '$.version') = ?
      AND json_extract(detail_json, '$.act') = 'policy-projected'`, 'ops', version);
    expect(JSON.parse(audit.detail_json)).toMatchObject({ old_hash: hash, effective_hash: read.hash,
      no_successor: knob === 'authorship' ? ['signed-authorship'] : [] });
  });

  it('sets policy.floors and shortens it in a separate version without breaking the prior guarantee', async () => {
    await applyProtected();
    const path = '/v1/owner/ops/policy';
    const { version, doc } = await current();
    const put = (base_version: number, policy: unknown, key = human) => as(key, path, { base_version, policy }, 'PUT');
    const guarantee = 'independent-review';
    expect((await put(version, { ...doc, floors: ['signed-authorship'] })).json).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('signed-authorship') });
    const broken = { ...doc, merge: { ...doc.merge, reviews: { count: 1 } } };
    expect((await put(version, { ...broken, floors: [guarantee] })).json.code).toBe('invalid-params');
    expect((await put(version, { ...doc, floors: [guarantee] })).status).toBe(200);
    expect((await as(owner, '/v1/repositories/ops/policy')).json.floors).toEqual([guarantee]);
    expect((await as(human, path, { base_version: version + 1, preset: 'protected' }, 'PUT')).status).toBe(200);
    expect((await current()).doc.floors).toEqual([guarantee]);
    expect((await put(version + 2, broken)).json).toMatchObject({ code: 'floor-violated', guarantee });
    expect((await put(version + 2, doc, owner)).json.code).toBe('forbidden');
    expect((await put(version + 2, doc)).status).toBe(200);
    expect((await put(version + 3, broken)).status).toBe(200);
  });

  it('a change in ticket source breaks a document floor, releases a running claim, and blocks offers and claims', async () => {
    await applyProtected();
    const post = async (sha: string, parent: string, source: unknown) => syncCall('/v1/sync/board', payload(sha.repeat(40), parent.repeat(40), board.states.A, { source }), await syncTokenFor('immediately-run/ops'));
    expect((await post('e', 'f', { kind: 'markdown' })).status).toBe(200);
    const { version, doc } = await current();
    expect((await as(human, '/v1/owner/ops/policy', { base_version: version, policy: {
      ...doc, floors: ['tickets-approved'], outbox: { ...doc.outbox, source: { deliverers: ['runner'] } },
    } }, 'PUT')).status).toBe(200);
    const held = await claimAsRunner();
    expect(held.json.ticket_id).toBe('ops:R3-9001');
    expect((await post('d', 'e', { kind: 'custom', versions: 'pinned' })).status).toBe(200);
    expect(await rows('SELECT end_reason FROM claims WHERE id = ?', held.json.claim_id)).toEqual([{ end_reason: 'released:floor' }]);
    expect((await as(owner, '/v1/repositories/ops/policy')).json.guarantees['tickets-approved']).toBe(false);
    expect((await claimAsRunner()).json.rule_code).toBe('floor-broken');
  });

  it('a floor refuses a change that would break a guarantee it names; both bad floors refused; removal needs its remove_by', async () => {
    // A floor naming a broken guarantee is refused at once: under the cooperative policy
    // `independent-review` does not hold (the owner is the approver in force).
    const brokenEarly = await as(owner, '/v1/owner/ops/policy/floors', { name: 'early', guarantees: ['independent-review'] });
    expect(brokenEarly.status).toBe(409);
    expect(brokenEarly.json.code).toBe('floor-violated');
    await applyProtected();
    for (const guarantee of ['human-gates-hardware']) {
      const rejected = await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'hardware', guarantees: [guarantee] });
      expect(rejected.status).toBe(409);
      expect(rejected.json).toMatchObject({ code: 'floor-violated', guarantee });
    }
    const floor = await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'fieldhouse', guarantees: ['independent-review'] });
    expect(floor.status).toBe(200);
    const { version, doc } = await current();
    const policy = { ...doc, merge: { ...doc.merge, reviews: { ...doc.merge.reviews, count: 1 } } };
    const refused = await as(breakGlass, '/v1/owner/ops/policy', { base_version: version, policy }, 'PUT');
    expect(refused.json).toMatchObject({ code: 'floor-violated', floor: 'fieldhouse', guarantee: 'independent-review' });
    const again = await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'fieldhouse', guarantees: ['independent-review'] });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('conflict');
    // Removal: an owner key is refused; the configured key can recover without owning ops.
    const byOwner = await as(owner, '/v1/owner/ops/policy/floors', { name: 'fieldhouse', remove: true, confirm: true });
    expect(byOwner.status).toBe(403);
    const byHuman = await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'fieldhouse', remove: true, confirm: true });
    expect(byHuman.status).toBe(200);
    expect((await rows('SELECT count(*) AS n FROM policy_floors WHERE repository_id = ? AND name = ?', 'ops', 'fieldhouse'))[0].n).toBe(0);
  });

  it.each(['human-gates-hardware'])('keeps a persisted %s floor enforced until a current human approver removes it', async (guarantee) => {
    await applyProtected();
    // Persist the legacy floor directly: the current API correctly cannot create it.
    await seedPolicyFloor({ repository_id: 'ops', name: 'legacy', guarantees: JSON.stringify([guarantee]), remove_by: 'human', added_by: human.fingerprint, added_at: T0 });
    const read = await as(owner, '/v1/repositories/ops/policy');
    expect(read.json.guarantees[guarantee]).toBe(false);
    expect((await claimAsRunner()).json.rule_code).toBe('floor-broken');

    const remove = { name: 'legacy', remove: true, confirm: true };
    expect((await as(owner, '/v1/owner/ops/policy/floors', remove)).status).toBe(403);
    expect((await as(human, '/v1/owner/ops/policy/floors', remove)).status).toBe(200);
    expect((await claimAsRunner()).json.ticket_id).toBe('ops:R3-9001');
  });

  it('does not bypass an untransitioned hardware policy or its persisted floor', async () => {
    await applyProtected();
    const { doc, version } = await current();
    // Simulate a pre-upgrade version and floor; neither can be installed on the new binary.
    const hardware = { ...doc, human_key: 'hardware' };
    await withCore((core) => seedRepositoryPolicyIn(core.store, { repository_id: 'ops', version: version + 1, policy_json: JSON.stringify(hardware), hash: hashOfDocument(hardware), previous_hash: hashOfDocument(doc), changed_by: breakGlass.fingerprint, approver: 'human', preset: null, at: T0 }));
    await seedPolicyFloor({ repository_id: 'ops', name: 'legacy', guarantees: JSON.stringify(['human-gates-hardware']), remove_by: 'human', added_by: breakGlass.fingerprint, added_at: T0 });
    expect((await claimAsRunner()).json.rule_code).toBe('floor-broken');
    expect((await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'legacy', remove: true, confirm: true })).status).toBe(403);
    expect((await as(breakGlass, '/v1/owner/ops/policy', { base_version: version + 1, policy: doc }, 'PUT')).status).toBe(403);
    expect((await current()).doc.human_key).toBe('hardware');
  });

  it('releases a claim when the board source no longer satisfies a floor', async () => {
    await applyProtected();
    await withCore((core) => seedBoardSource(core.store, 'ops', 'markdown'));
    expect((await as(breakGlass, '/v1/owner/ops/policy/floors', { name: 'approval', guarantees: ['tickets-approved'] })).status).toBe(200);
    const held = await claimAsRunner();
    expect(held.json.ticket_id).toBe('ops:R3-9001');
    await withCore((core) => seedBoardSource(core.store, 'ops', 'external'));
    await tick();
    expect(await claimRow(held.json.claim_id)).toMatchObject({ status: 'released', end_reason: 'released:floor' });
    expect((await claimAsRunner()).json.rule_code).toBe('floor-broken');
  });

  it('retires the old floors with one new version and closes the old condition', async () => {
    await applyProtected();
    const { version, doc } = await current();
    const legacy = { ...doc, refs: { default_branch: ['human'] }, inputs: { board: ['sync-key'] }, tickets: { created: 'filed' },
      floors: ['trusted-domain-separate', 'human-gates'] };
    const hash = hashOfDocument(legacy);
    const historical = { repository_id: 'ops', version: version + 1, policy_json: canonicalJson(legacy), hash, previous_hash: hashOfDocument(doc), changed_by: 'server', approver: null, preset: null, at: T0 };
    await withCore((core) => seedRepositoryPolicyIn(core.store, historical));
    await seedPolicyFloor({ repository_id: 'ops', name: 'legacy', guarantees: '["no-runner-lands","human-gates"]', remove_by: 'human', added_by: human.fingerprint, added_at: T0 });
    await withCore((core) => core.store.transaction(() => {
      seedLegacyProtectionCondition(core.store, 'ops', T0 - 1);
      retireRunnerDistrust(core.store, core.now());
    }));
    expect((await rows('SELECT * FROM repository_policies WHERE repository_id = ? AND version = ?', 'ops', version + 1))[0]).toMatchObject(historical);
    const migrated = await current();
    expect(migrated.version).toBe(version + 2);
    expect(migrated.doc.tickets.created).toBe('filed');
    expect(migrated.doc.floors).toEqual(['human-gates']);
    expect(migrated.doc).not.toHaveProperty('refs');
    expect(await rows('SELECT previous_hash FROM repository_policies WHERE repository_id = ? AND version = ?', 'ops', migrated.version)).toEqual([{ previous_hash: hash }]);
    expect(await rows('SELECT guarantees FROM policy_floors WHERE repository_id = ?', 'ops')).toEqual([{ guarantees: '["human-gates"]' }]);
    expect(await rows('SELECT closed_at FROM policy_conditions WHERE repository_id = ?', 'ops')).toEqual([{ closed_at: T0 }]);
    const audit = (await rows<{ detail_json: string }>("SELECT detail_json FROM events WHERE repository_id = 'ops' AND kind = 'admin'")).map((e) => JSON.parse(e.detail_json));
    expect(audit).toContainEqual(expect.objectContaining({ act: 'runner-distrust-retired', old_hash: hash, effective_hash: hashOfDocument(migrated.doc), retained: 'merge.trusted with tickets.created: filed' }));
    const bad = await as(human, '/v1/owner/ops/policy/floors', { name: 'again', guarantees: ['no-runner-lands'] });
    expect(bad.json.code).toBe('invalid-params');
  });

  it.each(['named', 'document'])('refuses retirement with a successorless %s floor', async (location) => {
    const [{ version, hash }] = await rows<{ version: number; hash: string }>(
      'SELECT version, hash FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'ops');
    const names = ['no-runner-lands', 'signed-authorship'];
    const doc = { ...COOPERATIVE, floors: location === 'document' ? names : [] };
    const policy_json = canonicalJson(doc);
    await withCore((core) => seedRepositoryPolicyIn(core.store, { repository_id: 'ops', version: version + 1,
      policy_json, hash: sha256HexSync(policy_json), previous_hash: hash, changed_by: 'server',
      approver: null, preset: null, at: T0 }));
    await seedPolicyFloor({ repository_id: 'ops', name: 'legacy',
      guarantees: JSON.stringify(location === 'named' ? names : ['trusted-domain-separate']),
      remove_by: 'human', added_by: human.fingerprint, added_at: T0 });
    const ledger = () => rows('SELECT * FROM repository_policies WHERE repository_id = ? ORDER BY version', 'ops');
    const floors = () => rows('SELECT * FROM policy_floors WHERE repository_id = ? ORDER BY name', 'ops');
    const before = { ledger: await ledger(), floors: await floors() };

    const field = location === 'named' ? 'floor legacy' : 'policy.floors';
    await expect(withCore((core) => core.store.transaction(() => retireRunnerDistrust(core.store, core.now()))))
      .rejects.toThrow(`ops ${field}: signed-authorship has no successor`);

    expect(await ledger()).toEqual(before.ledger);
    expect(await floors()).toEqual(before.floors);
  });

  it('ignores legacy protection payloads and refuses them after 30 days without a sighting', async () => {
    const old = { protection: [{ repository: 'ops', matched: false, reading_hash: 'test-reading' }] };
    const migration = (await rows<{ applied_at: number }>('SELECT applied_at FROM _baton_migrations WHERE id = 204'))[0];
    const start = Math.max(T0, migration.applied_at);
    await setClock(start);
    const beat = await runnerBeatAs('runner', 'runner-secret', old);
    expect(beat.status).toBe(200);
    expect(beat.json).not.toHaveProperty('protection_refused');
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'protection_reports'")).toEqual([]);
    expect(await rows("SELECT * FROM policy_conditions WHERE type = 'baton.unprotected'")).toEqual([]);
    await setClock(start + 29 * 86_400_000);
    expect((await runnerBeatAs('runner', 'runner-secret', old)).status).toBe(200);
    await setClock(start + 59 * 86_400_000);
    expect((await runnerBeatAs('runner', 'runner-secret', old)).json).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('protection') });
    expect((await runnerBeatAs('runner', 'runner-secret')).status).toBe(200);
  });

  it('returns the same unsigned policy to authorized readers', async () => {
    await applyProtected();
    const path = '/v1/repositories/ops/policy';
    const read = await as(owner, path);
    expect(read.status).toBe(200);
    expect(await as(runnerKey, path)).toEqual(read);
    expect(Object.keys(read.json).sort()).toEqual([
      'arena', 'at', 'floors', 'guarantees', 'hash', 'legacy_floors', 'policy', 'repository', 'valid_until', 'version',
    ]);
    // Published CLI 0.1.3/0.1.4 call this unconditionally after printing the JSON.
    expect(new Date(read.json.valid_until).toISOString()).toBe(new Date(T0).toISOString());
    expect(read.json.valid_until).toBe(read.json.at);
  });

  it('ignores a legacy runner policy pin without gating claims or opening a condition', async () => {
    await applyProtected();
    const beat = await runnerBeat('runner-secret', { policy_pins: [{ repository: 'ops', hash: 'e'.repeat(64) }] });
    expect(beat.status).toBe(200);
    expect(beat.json).not.toHaveProperty('policies');
    expect(await rows(`SELECT * FROM policy_conditions WHERE type = 'baton.policy-unpinned'`)).toEqual([]);
    await refreshOps();
    const claim = await claimAsRunner();
    expect(claim.status).toBe(200);
    expect(claim.json.ticket_id).toBe('ops:R3-9001');
  });
});

/** The runner claims whatever ops offers. */
async function claimAsRunner() {
  return claimAs('runner', 'runner-secret');
}

/** A runner session claims whatever ops offers. */
async function claimAs(session: string, secret: string) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const res = await hostCall(await signedRequest(runnerKey, ORIGIN + '/v1/runner/claim', {
    created, method: 'POST', headers: { 'X-Runner-Secret': secret }, body: JSON.stringify({ request_id: `req-${session}-${Math.random().toString(16).slice(2)}`, ...(session === 'runner' ? {} : {}) }),
  }));
  void session;
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
