// S-BTN-197 repository policy and S-BTN-185 human gates (R-BTN-188, R-BTN-189).
import { describe, it, expect, beforeEach, inject } from 'vitest';
import { call as hostCall } from '#host';
import {
  cutover, course, keyCall, ORIGIN, payload, rows, setAdminKeys, setClock, setHumanKeys, syncCall, withCore,
  seedRepositoryPolicyIn, SSH_KEYS,
} from '../helpers';
import { makeKey, sshsig, signedRequest, type TestKey } from '../lib/sshKeys';
import { canonicalJson, COOPERATIVE, PLAIN_GIT, PRESETS, legStateOf, sha256HexSync } from '../../src/core/policy';

const board = inject('board');
const T0 = Date.parse('2026-10-30T12:00:00Z');
let admin: TestKey;
let owner: TestKey;
let human: TestKey;
let breakGlass: TestKey;
let checkerKey: TestKey;
/** A signed call by an arbitrary key (the human one among them). */
async function as(key: TestKey, path: string, body?: unknown, method?: string, fidoFlags?: number) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const res = await hostCall(await signedRequest(key, ORIGIN + path, { created, method, fidoFlags, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, unknown> & {
    guarantees: Record<string, boolean>;
    versions: { version: number; changed: string[] }[];
  } };
}

/** The repository's current policy row, as the store holds it. */
async function policyRow(repository: string) {
  return (await rows<{ version: number; hash: string; previous_hash: string | null; changed_by: string; approver: string | null; preset: string | null; policy_json: string }>(
    'SELECT version, hash, previous_hash, changed_by, approver, preset, policy_json FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', repository))[0];
}

/** Read the repository policy as an authorized key. */
async function policyRead(repository: string, key: TestKey) {
  return as(key, `/v1/repositories/${repository}/policy`);
}

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  human = await makeKey('ssh-ed25519', 'human');
  breakGlass = await makeKey('ssh-ed25519', 'break-glass');
  checkerKey = await makeKey('ssh-ed25519', 'checker');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [] , owner_keys: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover(1, 'docs');
  await cutover(1, 'ops');
});

describe('S-BTN-197 the repository policy', () => {
  it('S-BTN-197 refuses the retired policy knobs and names the new hardware preset', async () => {
    const path = '/v1/owner/docs/policy';
    const { policy_json, version } = await policyRow('docs');
    const policy = JSON.parse(policy_json);
    for (const [name, doc] of [
      ['authorship', { ...policy, authorship: 'any' }],
      ['leg_state', { ...policy, leg_state: 'branch' }],
      ['inputs.answers', { ...policy, inputs: { ...policy.inputs, answers: 'git' } }],
      ['merge.reviews.distinct', { ...policy, merge: { ...policy.merge, reviews: { count: 0, distinct: [] } } }],
      ['outbox.source.deliverers', { ...policy, outbox: { ...policy.outbox, source: { deliverers: ['courier'] } } }],
    ] as const) {
      expect((await as(owner, path, { base_version: version, policy: doc }, 'PUT')).json).toMatchObject({
        code: 'invalid-params', message: expect.stringContaining(name),
      });
    }
    expect((await as(owner, path, { base_version: version, preset: 'protected-signed' }, 'PUT')).json).toMatchObject({
      code: 'invalid-params', message: expect.stringContaining('protected-hardware'),
    });
    expect(await policyRow('docs')).toMatchObject({ version, policy_json });
  });

  // S-BTN-197 (policy dry run, B-155).
  it('previews protected with the same preconditions as apply, but writes nothing', async () => {
    const path = '/v1/owner/ops/policy';
    const proposed = { base_version: 1, preset: 'protected' };
    const preview = { ...proposed, dry_run: true };
    expect((await as(owner, path, preview, 'PUT')).json.code).toBe('unsatisfiable-approvers');
    await addHumanOwner('ops');
    const snapshot = () => Promise.all([rows('SELECT * FROM repository_policies'), rows('SELECT * FROM events'), rows('SELECT * FROM couriers')]);
    const before = await snapshot();
    expect((await as(owner, path, { ...preview, dry_run: 'true' }, 'PUT')).json.code).toBe('invalid-params');
    expect((await as(owner, path, { ...preview, base_version: 2 }, 'PUT')).json.code).toBe('conflict');
    const dry = await as(owner, path, preview, 'PUT');
    expect(dry.status).toBe(200);
    expect(dry.json.trust_cleared).toEqual([]);
    expect(dry.json.stops).toEqual({ legs: [], tickets: [] });
    expect(dry.json.not_evaluated).toContain('trusted-merge');
    expect(await snapshot()).toEqual(before);

    const applied = await as(owner, path, proposed, 'PUT');
    expect(applied.status).toBe(200);
    expect(dry.json).toMatchObject({ changed: applied.json.changed, guarantees: applied.json.guarantees });
    expect((await as(owner, path, { ...preview, base_version: 2 }, 'PUT')).json.code).toBe('forbidden');
  });

  it('a new repository gets version 1, the cooperative column, in the same transaction', async () => {
    const row = await policyRow('ops');
    expect(row.version).toBe(1);
    expect(row.preset).toBe('cooperative');
    expect(row.changed_by).toBe('server');
    expect(JSON.parse(row.policy_json)).toEqual(COOPERATIVE);
    expect(row.previous_hash).toBeNull();
  });

  it('S-BTN-197 preserves a set human identity and named arrival service when applying cooperative', async () => {
    const path = '/v1/owner/ops/policy';
    const service = await makeKey('ssh-ed25519', 'arrival-service');
    const arrivals = ['runner', 'sync', `service:${service.fingerprint}`];
    const policy = { ...COOPERATIVE, human_identity: '12345', merge: { ...COOPERATIVE.merge, checks: 'required' },
      attestations: { ...COOPERATIVE.attestations, 'std:arrival@1': arrivals } };
    expect((await as(owner, path, { base_version: 1, policy }, 'PUT')).status).toBe(200);
    const apply = { base_version: 2, preset: 'cooperative' };
    const preview = await as(owner, path, { ...apply, dry_run: true }, 'PUT');
    expect(preview.status).toBe(200);
    expect(preview.json.changed).toContain('merge.checks');
    expect(preview.json.changed).not.toContain('human_identity');
    const applied = await as(owner, path, apply, 'PUT');
    expect(applied.status).toBe(200);
    expect(applied.json.changed).toEqual(preview.json.changed);
    // R-BTN-372 (B-328): the preset's writers, `session` among them, beside the named service.
    expect((await policyRead('ops', owner)).json.policy).toMatchObject({ human_identity: '12345', merge: COOPERATIVE.merge,
      attestations: { 'std:arrival@1': ['runner', 'sync', 'session', `service:${service.fingerprint}`] } });
  });

  it.each(['protected', 'protected-hardware'] as const)('preserves named arrival service writers when applying %s', async (preset) => {
    await addHumanOwner('ops');
    if (preset === 'protected-hardware') {
      const { hardware, enroll } = await hardwareEnrollment();
      expect((await enroll(breakGlass)).status).toBe(200);
      expect((await as(owner, '/v1/owner/ops/owners', { public_key: hardware.publicKey })).status).toBe(200);
    }
    const service = await makeKey('ssh-ed25519', 'fact-reader');
    const writer = `service:${service.fingerprint}`;
    const path = '/v1/owner/ops/policy';
    const policy = { ...COOPERATIVE, human_identity: '12345', attestations: {
      ...COOPERATIVE.attestations, 'std:arrival@1': ['runner', 'sync', writer], 'std:checks@1': [writer],
    } };
    expect((await as(owner, path, { base_version: 1, policy }, 'PUT')).status).toBe(200);
    const before = await policyRow('ops');
    const apply = { base_version: 2, preset };
    const preview = await as(owner, path, { ...apply, dry_run: true }, 'PUT');
    expect(preview.status).toBe(200);
    expect(await policyRow('ops')).toEqual(before);
    const applied = await as(owner, path, apply, 'PUT');
    expect(applied.status).toBe(200);
    expect(applied.json.changed).toEqual(preview.json.changed);
    const stored = JSON.parse((await policyRow('ops')).policy_json);
    expect(stored.attestations['std:arrival@1']).toEqual(['runner', writer]);
    expect(stored.attestations['std:checks@1']).toBeUndefined();
    expect(stored.merge.reviews).toEqual({ count: 2 });
  });

  it.each([
    ['refs.default_branch', { refs: { default_branch: ['human'] } }],
    ['grants.default_trust', { grants: { default_trust: 'trusted' } }],
    ['approvers.roles', { approvers: { ...COOPERATIVE.approvers, roles: ['owner'] } }],
    ['approvers.trust', { approvers: { ...COOPERATIVE.approvers, trust: ['owner'] } }],
    ['inputs.board', { inputs: { board: ['sync-key'] } }],
    ['outbox.git', { outbox: { ...COOPERATIVE.outbox, git: {} } }],
    ['outbox.forge-check', { outbox: { ...COOPERATIVE.outbox, 'forge-check': {} } }],
    ['merge.reviews.distinct', { merge: { ...COOPERATIVE.merge, reviews: { count: 2, distinct: ['trust_domain'] } } }],
    ['trusted-runner', { paths: { ...COOPERATIVE.paths, control: 'trusted-runner' } }],
    ['tickets.created', { merge: { ...COOPERATIVE.merge, trusted: true } }],
  ])('refuses a new policy naming %s', async (field, patch) => {
    const rejected = await as(owner, '/v1/owner/ops/policy', { base_version: 1, policy: { ...COOPERATIVE, ...patch } }, 'PUT');
    expect(rejected.status).toBe(400);
    expect(rejected.json).toMatchObject({ code: 'invalid-params', message: expect.stringContaining(field) });
    expect((await policyRow('ops')).version).toBe(1);
  });

  it('projects legacy review distinctness without changing the stored version or hash and accepts a count-only PUT', async () => {
    const path = '/v1/owner/ops/policy';
    const previous = await policyRow('ops');
    const policy = { ...COOPERATIVE, merge: { ...COOPERATIVE.merge, reviews: { count: 2 } } };
    const policy_json = canonicalJson({ ...policy, merge: { ...policy.merge, reviews: { count: 2, distinct: ['trust_domain', 'model_family'] } } });
    await withCore((core) => seedRepositoryPolicyIn(core.store, {
      repository_id: 'ops', version: 2, policy_json, hash: sha256HexSync(policy_json), previous_hash: previous.hash,
      changed_by: 'server', approver: null, preset: null, at: T0,
    }));
    const legacy = await policyRow('ops');
    const read = await policyRead('ops', owner);
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ version: 2, hash: legacy.hash });
    expect(read.json.policy).toEqual(policy);
    expect(await policyRow('ops')).toEqual(legacy);
    const applied = await as(owner, path, { base_version: 2, policy }, 'PUT');
    expect(applied.status).toBe(200);
    expect(applied.json.changed).toEqual([]);
    expect(await policyRow('ops')).toMatchObject({ version: 3, previous_hash: legacy.hash, policy_json: canonicalJson(policy) });
    expect(await rows('SELECT policy_json, hash FROM repository_policies WHERE repository_id = ? AND version = ?', 'ops', 2))
      .toEqual([{ policy_json, hash: legacy.hash }]);
  });

  it.each(Object.entries(PRESETS))('reads a stored %s without outbox.forge-check, retaining its hash and guarantees', async (name, policy) => {
    const seedVersion = async (doc: unknown) => {
      const previous = await policyRow('ops');
      const policy_json = canonicalJson(doc);
      await withCore((core) => seedRepositoryPolicyIn(core.store, {
        repository_id: 'ops', version: previous.version + 1,
        policy_json, hash: sha256HexSync(policy_json), previous_hash: previous.hash,
        changed_by: 'server', approver: null, preset: name, at: T0,
      }));
    };
    await seedVersion(policy);
    const expected = await policyRead('ops', owner);
    expect(expected.status).toBe(200);
    await seedVersion({ ...policy, outbox: { ...policy.outbox, 'forge-check': {
      deliverers: name === 'plain-git' ? [] : ['courier'],
      trust: name.startsWith('protected') ? 'trusted' : 'any',
    } } });
    const legacy = await policyRow('ops');
    const read = await policyRead('ops', owner);
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ version: 3, hash: legacy.hash, guarantees: expected.json.guarantees });
    expect(read.json.policy).toEqual(policy);
    expect(await policyRow('ops')).toEqual(legacy);
    const log = await as(owner, '/v1/owner/ops/policy/log');
    expect(log.status).toBe(200);
    expect(log.json.versions.at(-1)).toMatchObject({ version: 3, hash: legacy.hash, changed: [] });
    if (name === 'cooperative') {
      const applied = await as(owner, '/v1/owner/ops/policy', { base_version: 3, policy: read.json.policy }, 'PUT');
      expect(applied.status).toBe(200);
      expect(applied.json.changed).toEqual([]);
      expect(await policyRow('ops')).toMatchObject({ version: 4, previous_hash: legacy.hash, policy_json: canonicalJson(policy) });
    }
  });

  it('a new git repository gets the plain-git values, and protected applied to it folds them in', async () => {
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'plain', github: 'server/plain', forge: 'git', remote: 'ssh://git@git.example/plain.git', default_branch: 'main', sync_keys: [{ public_key: checkerKey.publicKey, role: 'sync' }], owner_keys: [owner.publicKey] })).status).toBe(200);
    const seeded = await policyRow('plain');
    expect(seeded.preset).toBe('plain-git');
    expect(JSON.parse(seeded.policy_json)).toEqual(PLAIN_GIT);
    // The human-only lists need a live human key before `protected` lands (unsatisfiable-approvers).
    expect((await as(owner, '/v1/owner/plain/policy', { base_version: 1, preset: 'protected' }, 'PUT')).json.code).toBe('unsatisfiable-approvers');
    await addHumanOwner('plain');
    const applied = await as(owner, '/v1/owner/plain/policy', { base_version: 1, preset: 'protected' }, 'PUT');
    expect(applied.status).toBe(200);
    const doc = JSON.parse((await policyRow('plain')).policy_json);
    // B-182 (R-BTN-190): where leg state lives is not a preset's to write — the seeded and the
    // applied documents carry no `leg_state`, and the claim answer follows the PRs: `branch` on a
    // git home for a course that reads no PR facts, `forge` for one that reads them.
    expect(doc.leg_state).toBeUndefined();
    expect(legStateOf('git')).toBe('branch');
    expect(legStateOf('git', true)).toBe('forge');
    expect(doc.approvers.policy).toEqual(['human']);
    // The stored document never names a preset: no `preset` field, no preset's name as a value
    // (the `paths.protected` knob's own name aside), and only the change log's column has one.
    expect(Object.keys(doc)).not.toContain('preset');
    expect(JSON.stringify(doc)).not.toContain('"plain-git"');
    expect(JSON.stringify(doc)).not.toContain('"cooperative"');
    expect((await rows<{ preset: string | null }>('SELECT preset FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'plain'))[0].preset).toBe('protected');
  });

  it('S-BTN-185: enrolls a pinned authenticator and approves with touch and verification', async () => {
    await addHumanOwner('ops');
    const path = '/v1/owner/ops/policy';
    const { hardware, msg, b64, attestation, enroll } = await hardwareEnrollment();
    expect((await enroll(breakGlass, { attestation: { ...attestation, attester: b64(new Uint8Array(65)) } })).json.code).toBe('invalid-params');
    expect((await enroll(breakGlass, { attestation: { ...attestation, signature: b64(new Uint8Array(64)) } })).json.code).toBe('invalid-params');
    expect((await enroll(human)).status).toBe(403);
    expect((await enroll(breakGlass, { proof: b64(await sshsig(hardware, msg, 'baton-hardware-enrollment@1')) })).status).toBe(401);
    expect((await enroll(breakGlass)).status).toBe(200);
    expect((await as(owner, '/v1/owner/ops/owners', { public_key: hardware.publicKey })).status).toBe(200);
    const policy = { ...COOPERATIVE, human_key: 'hardware', approvers: { members: ['human'], policy: ['human'] } };
    const strands = { ...policy, approvers: { ...policy.approvers, policy: [`key:${human.fingerprint}`] } };
    expect((await as(owner, path, { base_version: 1, policy: strands }, 'PUT')).json).toMatchObject({ code: 'unsatisfiable-approvers', list: 'approvers.policy' });
    expect((await as(owner, path, { base_version: 1, policy }, 'PUT')).status).toBe(200);
    expect((await as(human, path, { base_version: 2, policy }, 'PUT')).status).toBe(403);
    expect((await as(hardware, path, { base_version: 2, policy }, 'PUT', 1)).status).toBe(401);
    expect((await as(hardware, path, { base_version: 2, policy }, 'PUT', 4)).status).toBe(401);
    const approved = await as(hardware, path, { base_version: 2, policy }, 'PUT', 5);
    expect(approved.status).toBe(200);
    expect(approved.json.guarantees['human-gates-hardware']).toBe(true);
    expect(await policyRow('ops')).toMatchObject({ version: 3, approver: 'human', changed_by: `owner:${hardware.fingerprint}` });

    // Keep the repository hardware minimum, but let its other owners govern after revocation.
    expect((await as(hardware, path, { base_version: 3, policy: { ...COOPERATIVE, human_key: 'hardware' } }, 'PUT', 5)).status).toBe(200);
    expect((await as(human, '/v1/human-keys', { fingerprint: hardware.fingerprint, revoke: true, confirm: true })).status).toBe(200);
    const eligibleInOps = () => withCore((c) => c.policies.humanKeyAllowed(hardware.fingerprint, c.policies.current('ops')!.policy.human_key));
    expect(await eligibleInOps()).toBe(false);
    expect((await enroll(human, { attestation: undefined, proof: undefined })).json).toMatchObject({ code: 'forbidden' });
    expect(await eligibleInOps()).toBe(false);
    expect((await enroll(breakGlass)).status).toBe(200);
    expect(await eligibleInOps()).toBe(true);
  });

  it('S-BTN-192: recovers a persisted hardware human gate without changing the minimum', async () => {
    await addHumanOwner('ops');
    const { hardware, enroll } = await hardwareEnrollment();
    const policy = { ...COOPERATIVE, human_key: 'hardware', approvers: { members: ['human'], policy: ['human'] } };
    const path = '/v1/owner/ops/policy';
    const owners = '/v1/owner/ops/owners';
    const replacement = { public_key: hardware.publicKey };
    // Simulate legacy state. A normal policy write would refuse to install these lists.
    const policy_json = canonicalJson(policy);
    const previous = await policyRow('ops');
    await withCore((c) => seedRepositoryPolicyIn(c.store, {
      repository_id: 'ops', version: 2, policy_json, hash: sha256HexSync(policy_json), previous_hash: previous.hash,
      changed_by: 'server', approver: null, preset: null, at: T0,
    }));
    const locked = await policyRow('ops');
    const update = { base_version: 2, policy: { ...policy, paths: { ...policy.paths, protected: ['spec/**'] } } };
    for (const key of [owner, human, breakGlass]) {
      expect((await as(key, path, update, 'PUT')).json.code).toBe('forbidden');
      expect((await as(key, owners, replacement)).json.code).toBe('forbidden');
    }

    // Even an sk-* key on a host line cannot approve until its attestation is verified.
    await setHumanKeys(breakGlass, hardware);
    expect((await as(hardware, owners, replacement, 'POST', 5)).json.code).toBe('forbidden');
    await setHumanKeys(breakGlass);
    expect((await enroll(breakGlass)).status).toBe(200);
    // Enrollment alone does not make the key an owner-route credential.
    expect((await as(hardware, owners, replacement, 'POST', 5)).json.code).toBe('unauthenticated');

    await setHumanKeys(breakGlass, hardware);
    expect((await as(breakGlass, owners, replacement)).json.code).toBe('forbidden');
    expect((await as(hardware, owners, replacement, 'POST', 1)).status).toBe(401);
    expect((await as(hardware, owners, replacement, 'POST', 5)).status).toBe(200);
    await setHumanKeys(breakGlass);
    expect(await policyRow('ops')).toEqual(locked);

    // The new owner now approves normally, without relying on the temporary host line.
    const approved = await as(hardware, path, update, 'PUT', 5);
    expect(approved.status).toBe(200);
    expect(approved.json.changed).toEqual(['paths.protected']);
    expect(approved.json.guarantees['human-gates-hardware']).toBe(true);
    expect(await policyRow('ops')).toMatchObject({
      version: 3, policy_json: canonicalJson(update.policy), previous_hash: locked.hash,
      approver: 'human', changed_by: `owner:${hardware.fingerprint}`,
    });
  });

  it('protected applied without a human_only key is refused; with one, guarantees use policy and arena facts, not reports', async () => {
    // No human key yet: the preset's human-only approver lists would open a gate no live
    // credential can satisfy (R-BTN-188).
    const refused = await as(owner, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected' }, 'PUT');
    expect(refused.status).toBe(409);
    expect(refused.json.code).toBe('unsatisfiable-approvers');
    expect(refused.json.list).toBe('approvers.members');
    // Round 1, finding 2: break-glass configured alone still refuses — R-BTN-188's no-gate rule
    // needs a `human_only` key among the repository's OWNERS, and the host's root of trust acts,
    // it does not count as one.
    await setHumanKeys(breakGlass);
    expect((await as(owner, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected' }, 'PUT')).json.code).toBe('unsatisfiable-approvers');
    await addHumanOwner('ops');
    // `protected-hardware` (human_key: hardware) is refused while no owner's key meets hardware —
    // no FIDO attestation exists before B-136 (finding 2's other half).
    expect((await as(owner, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected-hardware' }, 'PUT')).json.code).toBe('unsatisfiable-approvers');
    const applied = await as(human, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected' }, 'PUT');
    expect(applied.status).toBe(200);
    expect(applied.json.changed).toContain('approvers.policy');
    expect(applied.json.guarantees).toEqual({
      'control-paths-human': true, 'tickets-approved': false, 'independent-review': true,
      'board-from-trusted': true, 'human-gates': true, 'human-gates-hardware': false,
    });

    const read = await policyRead('ops', owner);
    expect(read.status).toBe(200);
    expect(read.json).toEqual({
      repository: 'ops', arena: 'ops', version: 2, hash: applied.json.hash,
      policy: JSON.parse((await policyRow('ops')).policy_json),
      guarantees: applied.json.guarantees, floors: [], legacy_floors: [], at: T0, valid_until: T0,
    });

  });

  it('policy changes under approvers.policy: [human]: the owner key forbidden both ways, the human key accepted and logged', async () => {
    await addHumanOwner('ops');
    expect((await as(owner, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected' }, 'PUT')).status).toBe(200);
    // Round 1, finding 4: an administrator's owner_keys_add and sync_keys_add are
    // `approvers.members` actions too — a human-only list is a human gate for administrators
    // (R-BTN-188, ticket item 12), and an administrator key opens no human gate.
    const extra = await makeKey('ssh-ed25519', 'extra-owner');
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', owner_keys_add: [extra.publicKey] })).json.code).toBe('forbidden');
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', sync_keys_add: [{ public_key: extra.publicKey, role: 'sync' }] })).json.code).toBe('forbidden');
    // Round 1, finding 13: loosening an R-BTN-66 setting needs approvers.policy (R-BTN-186
    // names `retry` flatly); the human key's change is accepted.
    expect((await as(owner, '/v1/owner/ops/settings', { retry: { backoff: { first_s: 3600, factor: 1, cap_s: 3600 }, max_failed: 3 } }, 'PUT')).json.code).toBe('forbidden');
    expect((await as(human, '/v1/owner/ops/settings', { retry: { backoff: { first_s: 3600, factor: 1, cap_s: 3600 }, max_failed: 3 } }, 'PUT')).status).toBe(200);
    expect((await as(owner, '/v1/owner/ops/settings', { api_keys: false }, 'PUT')).status).toBe(200);
    expect((await as(owner, '/v1/owner/ops/settings', { api_keys: true }, 'PUT')).json.code).toBe('forbidden');
    expect((await as(human, '/v1/owner/ops/settings', { api_keys: true }, 'PUT')).status).toBe(200);
    // Round 1, finding 3: revoking the last human owner under `protected` would leave every
    // human list with no live credential (R-BTN-188: naming the list) — the replacement is
    // added first, then the old key revoked.
    expect((await as(human, '/v1/human-keys', { fingerprint: human.fingerprint, revoke: true, confirm: true })).json.code).toBe('unsatisfiable-approvers');
    const base = (await policyRow('ops')).version;
    const current = JSON.parse((await policyRow('ops')).policy_json);
    const raised = { ...current, merge: { ...current.merge, reviews: { count: 3 } } };
    const lowered = { ...current, merge: { ...current.merge, reviews: { count: 1 } } };
    expect((await as(owner, '/v1/owner/ops/policy', { base_version: base, policy: raised }, 'PUT')).json.code).toBe('forbidden');
    expect((await as(owner, '/v1/owner/ops/policy', { base_version: base, policy: lowered }, 'PUT')).json.code).toBe('forbidden');
    const set = await as(human, '/v1/owner/ops/policy', { base_version: base, policy: raised }, 'PUT');
    expect(set.status).toBe(200);
    expect(set.json.changed).toEqual(['merge.reviews']);
    const events = await rows<{ detail_json: string }>(`SELECT detail_json FROM events WHERE kind = 'admin' AND json_extract(detail_json, '$.act') = 'policy-changed' AND json_extract(detail_json, '$.repository') = 'ops'`);
    expect(events.length).toBeGreaterThan(0);
    const detail = JSON.parse(events[events.length - 1].detail_json);
    expect(detail.from).toBe(base);
    expect(detail.to).toBe(base + 1);
    expect(detail.changed).toEqual(['merge.reviews']);
    // The log route lists the versions with their changes.
    const log = await as(owner, '/v1/owner/ops/policy/log');
    expect(log.status).toBe(200);
    expect(log.json.versions.at(-1)?.changed).toEqual(['merge.reviews']);
    const after = await as(owner, '/v1/owner/ops/policy/log?after=' + base);
    expect(after.json.versions.map((v: { version: number }) => v.version)).toEqual([base + 1]);
  });

  it('two owners setting from one base_version: the second is a conflict', async () => {
    await addHumanOwner('ops');
    const other = await makeKey('ssh-ed25519', 'other-human');
    await registerHuman(other, human);
    expect((await as(owner, '/v1/owner/ops/owners', { public_key: other.publicKey })).status).toBe(200);
    const a = await as(human, '/v1/owner/ops/policy', { base_version: 1, preset: 'protected' }, 'PUT');
    expect(a.status).toBe(200);
    const current = JSON.parse((await policyRow('ops')).policy_json);
    const first = await as(other, '/v1/owner/ops/policy', { base_version: 2, policy: { ...current, paths: { ...current.paths, protected: ['spec/**'] } } }, 'PUT');
    expect(first.status).toBe(200);
    const second = await as(human, '/v1/owner/ops/policy', { base_version: 2, policy: current }, 'PUT');
    expect(second.status).toBe(409);
    expect(second.json.code).toBe('conflict');
  });

  it('claims keep leg_state but no longer carry policy hashes (S-BTN-190)', async () => {
    const current = await policyRow('docs');
    expect((await as(owner, '/v1/owner/docs/policy', { base_version: current.version, policy: { ...JSON.parse(current.policy_json), leg_state: 'branch' } }, 'PUT')).status).toBe(400);
    const w = await makeKey('ssh-ed25519', 'w');
    expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: w.publicKey, hostname: 'w-host', capabilities: ['agent-venue'] })).status).toBe(200);
    const secret = 'secret-w';
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    const hb = await hostCall(await signedRequest(w, ORIGIN + '/v1/runner/heartbeat', {
      created, body: JSON.stringify({ hostname: 'w-host', session_name: 'w', harness: 'opencode', kind: 'vm', billing: {}, capabilities: ['agent-venue'], lease_timeout_s: 900, secret_hash: await sha256Of(secret), courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] }),
    }));
    expect(hb.status).toBe(200);
    const hbJson = (await hb.json()) as Record<string, unknown>;
    expect(hbJson).not.toHaveProperty('policies');
    const claim = await hostCall(await signedRequest(w, ORIGIN + '/v1/runner/claim', {
      created, method: 'POST', headers: { 'X-Runner-Secret': secret }, body: JSON.stringify({ request_id: 'req-s189-1' }),
    }));
    const claimJson = (await claim.json()) as Record<string, unknown>;
    expect(claim.status).toBe(200);
    for (const field of ['policy_hash', 'guarantees_hash', 'floors_hash', 'check']) {
      expect(claimJson).not.toHaveProperty(field);
    }
    expect(claimJson.leg_state).toBe('forge');
  });

  it('a service: writer that gained a role holds the course at its previous version — the check runs again at every snapshot', async () => {
    // A neutral service key the policy names for std:checks@1 (the trusted executor's, B-136).
    const service = await makeKey('ssh-ed25519', 'service');
    const row = await policyRow('docs');
    const doc = JSON.parse(row.policy_json);
    const withService = { ...doc, attestations: { ...doc.attestations, 'std:checks@1': [`service:${service.fingerprint}`] } };
    expect((await as(owner, '/v1/owner/docs/policy', { base_version: row.version, policy: withService }, 'PUT')).status).toBe(200);
    // The key becomes a runner (a grant is an approvers.members action): the policy document did
    // not change, but its service: writer is no longer neutral — and the next snapshot holds the
    // course at its previous version, naming the drift (R-BTN-181, B-145 item 2).
    expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: service.publicKey, hostname: 'service-host', capabilities: ['agent-venue'] })).status).toBe(200);
    const posted = await syncCall('/v1/sync/board', payload('e'.repeat(40), board.shas.A, board.states.A, { registry: [course(4)] }));
    const postedJson = (await (posted as Response).json()) as Record<string, unknown>;
    expect(postedJson.courses_refused).toEqual(['roadmap-pr']);
    expect((await rows<{ version: number }>('SELECT version FROM courses WHERE repository_id = ? AND id = ?', 'docs', 'roadmap-pr'))[0].version).toBe(3);
  });

  it('version 1 of the log changes nothing — a git repository’s plain-git seed is not a change from cooperative', async () => {
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'plain2', github: 'server/plain2', forge: 'git', remote: 'ssh://git@git.example/plain2.git', default_branch: 'main', sync_keys: [{ public_key: checkerKey.publicKey, role: 'sync' }], owner_keys: [owner.publicKey] })).status).toBe(200);
    const log = await as(owner, '/v1/owner/plain2/policy/log');
    expect(log.status).toBe(200);
    expect(log.json.versions).toHaveLength(1);
    expect(log.json.versions[0].changed).toEqual([]);
  });
});

// ── the scenario's own helpers ───────────────────────────────────────────────────────────

async function sha256Of(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hardwareEnrollment() {
  const hardware = await makeKey('sk-ecdsa-sha2-nistp256@openssh.com', 'hardware');
  const msg = new TextEncoder().encode(hardware.publicKey);
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const attester = SSH_KEYS['vm-p256'].privateJwk;
  const { x, y } = hardware.privateJwk;
  const pin = Uint8Array.of(4, ...decode(attester.x!), ...decode(attester.y!));
  const rp = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ssh:')));
  const auth = Uint8Array.of(...rp, 0xc5, 0, 0, 0, 0, ...new Uint8Array(16), 0, 1, 0x42,
    0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 0x20, ...decode(x!), 0x22, 0x58, 0x20, ...decode(y!),
    ...decode('oWtjcmVkUHJvdGVjdAM=')); // {"credProtect": 3}
  const hash = crypto.getRandomValues(new Uint8Array(32));
  const signingKey = await crypto.subtle.importKey('jwk', attester, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, Uint8Array.of(...auth, ...hash)));
  const attestation = { attester: b64(pin), authenticator_data: b64(auth), client_data_hash: b64(hash), signature: b64(sig) };
  const proof = b64(await sshsig(hardware, msg, 'baton-hardware-enrollment@1', 'sha512', { flags: 5 }));
  const enroll = async (by: TestKey, overrides: Record<string, unknown> = {}) => as(by, '/v1/human-keys', {
    public_key: hardware.publicKey, signature: b64(await sshsig(by, msg, 'baton-human-keys@1')), attestation, proof, ...overrides,
  });
  return { hardware, msg, b64, attestation, enroll };
}

/** Register `key` as a human-only key, signed by `by` (a live human_only key: the break-glass
 *  one signs the first, any human key the later ones — R-BTN-185). */
async function registerHuman(key: TestKey, by: TestKey) {
  const blob = await sshsig(by, new TextEncoder().encode(key.publicKey.trim()), 'baton-human-keys@1');
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const res = await hostCall(await signedRequest(by, ORIGIN + '/v1/human-keys', {
    created, method: 'POST', body: JSON.stringify({ public_key: key.publicKey, signature: btoa(String.fromCharCode(...blob)) }),
  }));
  expect(res.status).toBe(200);
}

/** Register the scenario's human key (by break-glass) and add it as an owner, marked
 *  `human_only` — registering a human key with the tenant owns nothing until an
 *  `approvers.members` action adds it. The host's BATON_HUMAN_KEYS comes with the first human
 *  key (a tenant's first is a line of it, R-BTN-185): the scenario configures it here, after
 *  showing what a repository without one refuses. */
async function addHumanOwner(repository: string) {
  await setHumanKeys(breakGlass);
  await registerHuman(human, breakGlass);
  expect((await rows<{ n: number }>('SELECT count(*) AS n FROM repository_owners WHERE fingerprint = ? AND human_only = 0', human.fingerprint))[0].n).toBe(0);
  expect((await as(owner, `/v1/owner/${repository}/owners`, { public_key: human.publicKey })).status).toBe(200);
  expect((await rows<{ human_only: number }>('SELECT human_only FROM repository_owners WHERE fingerprint = ?', human.fingerprint))[0].human_only).toBe(1);
}
