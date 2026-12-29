// S-BTN-50 owner state exported (BATON_SPEC §15, §4.8 R-BTN-88; R3-1258): the tenant's
// administrator moves a Baton — freeze, seal, export, import. Must hold, for the sections that
// exist when this lands: refusals before the seal (frozen claims and owner writes,
// a fence-pending claim the seal names until an administrator's clear — accepted while
// frozen — lets it proceed); identical exports over exactly the owner state; the sealed source
// serving nothing but an administrator's read; the import restoring the state into an empty
// Baton, continuing the event sequence, the runners resuming unkeyed and re-heartbeating; a
// tampered import and a second one refused. The unit half (the digest, the section list, the
// pending rows) is test/unit/ownerState.test.ts.
import { describe, it, expect, beforeEach } from 'vitest';
import { adminSession, clearRepositoryDispatch, claimItem, course, cutover, endClaim, Git, keyCall, makeApiKey, placed, register, rows, seedInstanceSettings, seedPosition, seedRepositoryPolicyIn, setAdminKeys, setClock, setHumanKeys, sessionCall, tick, withCore } from '../helpers';
import { seedExpediteOverride, seedLegacyHeldPlacement, seedPreRepairHeldPositions } from '../lib/ownerStateFixture';
import { makeKey, sshsig, type TestKey } from '../lib/sshKeys';
import { rewindClearHeldPositionsMigration, rewindCourseFlowAndMetrics, rewindDibberVersionsMigration, rewindToLegacyArenaRetry } from '../lib/migrationRewind';
import { rewindRosterMigration } from '../lib/rosterFixture';
import { rewindRunnerDistrust } from '../lib/runnerDistrustFixture';
import { rewindServiceArrivalMigration } from '../lib/serviceArrivalFixture';
import { seedRetiredMirrorBacklog, seedRetiredMirrorKey, seedRetiredMirrorPolicy } from '../lib/retiredMirrorFixture';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { SECTIONS } from '../../src/core/ownerState';
import { DROP_PROTECTION_MIGRATION } from '../../src/core/deprecated';
import { canonicalJson, COOPERATIVE, sha256HexSync } from '../../src/core/policy';
import { DAY_MS } from '../../src/core/validate';
import { seedCutoverCollectionStart } from '../lib/runnerCredentialCutoverFixture';
import { ACTIONS } from '../../src/core/actions';
import { validate } from '../../src/shared/schema.mjs';

const T0 = Date.parse('2026-11-18T12:00:00Z');

let admin: TestKey;
let owner: TestKey;
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner-of-docs');
  await setAdminKeys(admin);
  await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] });
  git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']])).add('B', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await cutover(T0);
});

const adminPost = (path: string, body: unknown = {}) => keyCall(admin, path, body);
const withDigest = (backup: Record<string, unknown>) => ({ ...backup, digest: sha256HexSync(canonicalJson(backup)) });

/** Empty the instance for an import (§4.8): the harness fabricates a fresh Baton, as the move's
 *  target is one; the policy log's append-only triggers (R-BTN-188) go for the wipe alone. */
async function wipe() {
  await rows('DROP TRIGGER IF EXISTS repository_policies_no_update');
  await rows('DROP TRIGGER IF EXISTS repository_policies_no_delete');
  for (let pass = 0; pass < 20; pass++) {
    const tables = (await rows<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_baton_%' AND name NOT LIKE '_cf_%' AND name != 'state_version'`)).map((t) => t.name);
    let stuck = 0;
    for (const t of tables) {
      try {
        await rows(`DELETE FROM "${t}"`);
      } catch {
        stuck++; // a foreign key waits for its parent — the next pass takes it
      }
    }
    if (!stuck) return;
  }
  throw new Error('the wipe could not empty the instance');
}

describe('S-BTN-50 owner state exported (R3-1258)', () => {
  it('S-BTN-100: registers owner-state transfer without giving owners or sessions access', async () => {
    const exportPath = '/v1/admin/export';
    const importPath = '/v1/admin/import';
    const session = await adminSession(admin);
    expect((await keyCall(owner, exportPath)).status).toBe(403);
    expect((await keyCall(owner, importPath, {})).status).toBe(403);
    for (const [path, body] of [[exportPath, undefined], [importPath, {}]] as const) {
      expect((await sessionCall(session, path, body)).status).toBe(401);
    }
    const discovery = (await keyCall(admin, '/v1/actions')).json.actions;
    expect(discovery.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining(['admin.export', 'admin.import']));

    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, exportPath);
    expect(exported.status).toBe(200);
    expect(validate(exported.json, 'export', () => ACTIONS.find(({ id }) => id === 'admin.export')?.output ?? null)).toEqual([]);
    expect(validate(exported.json, 'import', () => ACTIONS.find(({ id }) => id === 'admin.import')!.input)).toEqual([]);
  });

  it('restores open migrated-grant notices but not completed reviews (S-BTN-450)', async () => {
    const path = '/v1/admin/runner-credential-cutover';
    const action = (action: string, fields = {}) => adminPost(path, { action, confirm: true, ...fields });
    expect((await adminPost('/v1/admin/repositories', { id: 'other', github: 'immediately-run/other', default_branch: 'main',
      sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.publicKey] })).status).toBe(200);
    await withCore((core) => seedCutoverCollectionStart(core.store, T0 - 30 * DAY_MS));
    await register('vm-a', { courses: ['docs', 'other'].map((repository) => ({ repository, course: 'roadmap-pr', version: 3 })) });
    expect((await action('freeze')).status).toBe(200);
    const key = await makeApiKey();
    const provision = { legacy_id: 'vm-a', hostname: 'successor', public_key: key.line };
    expect((await action('provision', provision)).status).toBe(200);
    const confirm = (repo: string) => keyCall(owner, `/v1/owner/${repo}/grants/${key.fingerprint}/confirm-migration`, { confirm: true });
    expect((await confirm('other')).status).toBe(200);
    const notices = () => rows(`SELECT repository_id, outcome FROM conditions
      WHERE type = 'baton.migrated-runner-grant' AND ref = ? ORDER BY repository_id`, key.fingerprint);
    expect(await notices()).toEqual([{ repository_id: 'docs', outcome: 'open' }, { repository_id: 'other', outcome: 'closed' }]);

    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const backup = await keyCall(admin, '/v1/admin/export');
    expect(backup.status).toBe(200);
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', backup.json)).status).toBe(200);
    expect(await notices()).toEqual([{ repository_id: 'docs', outcome: 'open' }]);
    expect((await action('provision', provision)).status).toBe(200);
    expect(await notices()).toEqual([{ repository_id: 'docs', outcome: 'open' }]);
    expect((await confirm('docs')).status).toBe(200);
    expect(await notices()).toEqual([{ repository_id: 'docs', outcome: 'closed' }]);
  });

  it('imports a legacy grant without restoring its trust metadata', async () => {
    const runner = await makeKey('ssh-ed25519', 'legacy-grant');
    expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: runner.publicKey, hostname: 'legacy', capabilities: ['agent-venue'] })).status).toBe(200);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.status).toBe(200);
    const { digest: _digest, ...older } = exported.json;
    const grant = older.sections.runner_grants.find((row: { credential_id: string }) => row.credential_id === runner.fingerprint);
    expect(grant).not.toHaveProperty('role');
    const [{ n: predecessor }] = await rows<{ n: number }>('SELECT MAX(id) AS n FROM _baton_migrations WHERE id < ?', DROP_PROTECTION_MIGRATION);
    older.schema_version = predecessor;
    Object.assign(grant, { role: 'protection-checker', trust_domain: 'legacy', trust_set_by: 'server', trust_level: 'trusted', model_family: 'legacy' });
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', withDigest(older))).status).toBe(200);
    expect(await rows('SELECT role, trust_domain, trust_set_by, model_family FROM runner_grants WHERE credential_id = ?', runner.fingerprint))
      .toEqual([{ role: null, trust_domain: null, trust_set_by: null, model_family: null }]);
  });

  it.each([212, 213, 215, 217, 218, 219, 220])('imports owner schema %i without receipts or queue measurements', async (version) => {
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const { digest: _digest, ...older } = (await keyCall(admin, '/v1/admin/export')).json;
    expect(older.sections).not.toHaveProperty('runner_receipts');
    expect(older.sections).not.toHaveProperty('queue_hours');
    if (version < 220) for (const settings of older.sections.instance_settings) delete settings.recommended_dibber;
    older.schema_version = version;
    if (version < 217) for (const station of older.sections.ticket_stations) delete station.admitted;
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', withDigest(older))).status).toBe(200);
    expect(await rows('SELECT claim_id FROM runner_receipts')).toEqual([]);
    expect(await rows('SELECT hour FROM queue_hours')).toEqual([]);
  });

  it('still imports a pre-cutover export after the roster and Dibber migrations', async () => {
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.status).toBe(200);
    const { digest: _digest, ...older } = exported.json;
    older.schema_version = DROP_PROTECTION_MIGRATION;
    for (const section of Object.keys(older.sections)) {
      if (section.startsWith('runner_cutover') || section === 'roster_attestations') delete older.sections[section];
    }
    for (const repo of older.sections.repositories) delete repo.roster_source;
    for (const settings of older.sections.instance_settings) delete settings.recommended_dibber;

    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', withDigest(older))).status).toBe(200);
    expect(await rows('SELECT collect_at FROM runner_cutover')).toEqual([{ collect_at: T0 + 60_000 }]);
    expect(await rows("SELECT roster_source FROM repositories WHERE id = 'docs'")).toEqual([{ roster_source: 'repo-writers' }]);
    expect(await rows('SELECT recommended_dibber FROM instance_settings')).toEqual([{ recommended_dibber: null }]);
  });

  it('imports an export from before the service arrival queue migration', async () => {
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    await withCore((c) => rewindDibberVersionsMigration(c.store));
    await withCore((c) => c.store.transaction(() => {
      rewindClearHeldPositionsMigration(c.store);
      rewindCourseFlowAndMetrics(c.store);
      rewindServiceArrivalMigration(c.store);
    }));
    const backup = await keyCall(admin, '/v1/admin/export');
    expect(backup.status).toBe(200);
    expect(backup.json.schema_version).toBe(213);
    await withCore((c) => c.migrate());
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', backup.json)).status).toBe(200);
  });

  it('moves a historical policy intact without restoring mirror authority', async () => {
    const retired = await makeKey('ssh-ed25519', 'retired-mirror');
    const write = await keyCall(admin, '/v1/admin/repositories', {
      id: 'docs', sync_keys_add: [{ public_key: retired.publicKey, role: 'mirror' }],
    });
    expect(write.json.code).toBe('invalid-params');
    const legacyKey = await seedRetiredMirrorKey(retired, T0);
    await seedRetiredMirrorBacklog();
    const { policyJson, hash } = await seedRetiredMirrorPolicy();

    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const { digest: _digest, ...backup } = (await keyCall(admin, '/v1/admin/export')).json;
    const repo = backup.sections.repositories.find((r: { id: string }) => r.id === 'docs');
    expect(repo).not.toHaveProperty('mirror_workflow');
    expect(repo).not.toHaveProperty('mirror_pusher');
    expect(repo).not.toHaveProperty('mirror_acked_seq');
    expect(backup.sections.sync_keys).not.toContainEqual(legacyKey);
    expect(backup.sections.repository_policies).toContainEqual(expect.objectContaining({ repository_id: 'docs', hash, policy_json: policyJson }));

    // Include the retired fields as an export of the same schema from an older Baton would.
    Object.assign(repo, { mirror_workflow: '.github/workflows/old.yml', mirror_pusher: 'mirror-bot', mirror_acked_seq: 42 });
    backup.sections.sync_keys.push(legacyKey);
    await wipe();
    await setClock(T0 + 60_000);
    expect(await adminPost('/v1/admin/import', withDigest(backup))).toMatchObject({ status: 200 });
    expect(await rows("SELECT mirror_workflow, mirror_pusher, mirror_acked_seq FROM repositories WHERE id = 'docs'"))
      .toEqual([{ mirror_workflow: null, mirror_pusher: null, mirror_acked_seq: 0 }]);
    expect(await rows('SELECT role FROM sync_keys WHERE fingerprint = ?', retired.fingerprint)).toEqual([]);
    expect(await rows("SELECT policy_json, hash FROM repository_policies WHERE repository_id = 'docs'")).toEqual([{ policy_json: policyJson, hash }]);
    const read = await keyCall(owner, '/v1/repositories/docs/policy');
    expect(read.json).toMatchObject({ hash });
    expect(read.json.policy).not.toHaveProperty('refs');
  });

  it('refuses an export with the pre-B-568 arena retry format', async () => {
    const legacy = { backoff_ms: [60_000, 180_000, 240_000, 300_000], max_failed: 5 };
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    await withCore((c) => rewindDibberVersionsMigration(c.store));
    await withCore((c) => rewindToLegacyArenaRetry(c.store, 'docs', legacy));
    await withCore((c) => rewindServiceArrivalMigration(c.store));
    await withCore((c) => rewindRunnerDistrust(c.store));
    await withCore((c) => rewindRosterMigration(c.store));

    const older = await keyCall(admin, '/v1/admin/export');
    expect(older.status).toBe(200);
    // The rewind helpers restore the retry/trust schema, not unrelated later tables.
    const { digest: _digest, ...historical } = older.json;
    historical.schema_version = 194;
    expect(older.json.sections.repositories).toContainEqual(expect.objectContaining({ id: 'docs', retry: JSON.stringify(legacy) }));

    await withCore((c) => c.migrate());
    const current = await keyCall(admin, '/v1/admin/export');
    expect(current.status).toBe(200);
    await wipe();
    await setClock(T0 + 60_000);

    const refused = await adminPost('/v1/admin/import', withDigest(historical));
    expect(refused.json).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('schema_version 194') });
    expect(await rows('SELECT id FROM repositories')).toEqual([]);
    expect((await adminPost('/v1/admin/import', current.json)).status).toBe(200);
    expect(await withCore((c) => c.admin.retry('docs'))).toEqual({ backoff: { first_s: 60, factor: 3, cap_s: 300 }, max_failed: 5 });
  });

  it('S-BTN-56: round-trips after disabling dispatch and refuses an older mismatched bundle', async () => {
    const trigger = { kind: 'github-app', workflow: '.github/workflows/unblocked.yml' };
    const triggerRows = () => rows("SELECT unblocked_trigger FROM repositories WHERE id = 'docs'");
    expect((await keyCall(owner, '/v1/owner/docs/settings', { unblocked_trigger: trigger }, 'PUT')).status).toBe(200);
    expect((await adminPost('/v1/admin/repositories', { id: 'docs', dispatch: { kind: 'github-app' } })).status).toBe(200);
    expect(await triggerRows()).toEqual([{ unblocked_trigger: JSON.stringify(trigger) }]);
    expect((await adminPost('/v1/admin/repositories', { id: 'docs', dispatch: null })).status).toBe(200);
    expect(await triggerRows()).toEqual([{ unblocked_trigger: null }]);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.status).toBe(200);
    expect(exported.json.sections.repositories).toContainEqual(expect.objectContaining({ id: 'docs', dispatch: null, unblocked_trigger: null }));

    await wipe();
    await setClock(T0 + 60_000);
    const { digest: _digest, ...older } = structuredClone(exported.json);
    older.sections.repositories.find((r: { id: string }) => r.id === 'docs').unblocked_trigger = JSON.stringify(trigger);
    const refused = await adminPost('/v1/admin/import', withDigest(older));
    expect(refused.json).toMatchObject({ code: 'invalid-params', message: expect.stringMatching(/unblocked_trigger.*own dispatch target/) });
    expect(await rows('SELECT id FROM repositories')).toEqual([]);
    expect((await adminPost('/v1/admin/import', exported.json)).status).toBe(200);
    expect(await triggerRows()).toEqual([{ unblocked_trigger: null }]);
  });

  it.each([false, true])('S-BTN-56: round-trips a stored trigger (legacy mismatch: %s)', async (mismatch) => {
    const trigger = { kind: 'github-app', workflow: '.github/workflows/unblocked.yml' };
    const stored = JSON.stringify(trigger);
    const triggerRows = () => rows("SELECT unblocked_trigger FROM repositories WHERE id = 'docs'");
    expect((await keyCall(owner, '/v1/owner/docs/settings', { unblocked_trigger: trigger }, 'PUT')).status).toBe(200);
    // The pre-upgrade registry edit left the trigger behind when dispatch was disabled.
    if (mismatch) await clearRepositoryDispatch('docs');
    expect(await triggerRows()).toEqual([{ unblocked_trigger: stored }]);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);

    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.status).toBe(200);
    const expected = { unblocked_trigger: mismatch ? null : stored };
    expect(exported.json.sections.repositories).toContainEqual(expect.objectContaining({ id: 'docs', ...expected }));
    expect(await triggerRows()).toEqual([{ unblocked_trigger: stored }]);
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', exported.json)).status).toBe(200);
    expect(await triggerRows()).toEqual([expected]);
  });

  it('S-BTN-56: replacing a GitLab project clears the trigger for the old project', async () => {
    const sync = await makeKey('ssh-ed25519', 'lab-sync');
    const labOwner = await makeKey('ssh-ed25519', 'lab-owner');
    const original = { kind: 'gitlab-trigger', project_id: 1, ref: 'main' };
    const replacement = { ...original, project_id: 2 };
    expect((await adminPost('/v1/admin/repositories', {
      id: 'lab', github: 'team/lab', forge: 'gitlab', remote: 'https://gitlab.test/team/lab.git',
      web_base: 'https://gitlab.test/team/lab', default_branch: 'main', dispatch: original,
      owner_keys: [labOwner.publicKey], sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
    })).status).toBe(200);
    expect((await keyCall(labOwner, '/v1/owner/lab/settings', { unblocked_trigger: original }, 'PUT')).status).toBe(200);
    expect((await adminPost('/v1/admin/repositories', { id: 'lab', dispatch: replacement })).status).toBe(200);
    expect(await rows("SELECT dispatch, unblocked_trigger FROM repositories WHERE id = 'lab'"))
      .toEqual([{ dispatch: JSON.stringify(replacement), unblocked_trigger: null }]);
  });

  it.each([
    { kind: 'custom', unsatisfiable: false },
    { kind: 'markdown', unsatisfiable: false },
    { kind: 'markdown', unsatisfiable: true },
  ] as const)('S-BTN-190: projects a restored $kind policy (unsatisfiable approvers: $unsatisfiable)', async ({ kind, unsatisfiable }) => {
    const source = kind === 'custom' ? { kind, versions: 'current' } : { kind };
    expect(await git.post({ source })).toMatchObject({ status: 200 });
    const { floors: _floors, ...cooperative } = COOPERATIVE;
    const policy_json = canonicalJson({ ...cooperative, outbox: {},
      ...(unsatisfiable ? { human_key: 'hardware', approvers: { ...COOPERATIVE.approvers, members: ['human'] } } : {}),
      inputs: { answers: 'git' } });
    const hash = sha256HexSync(policy_json);
    const [{ hash: previous_hash }] = await rows<{ hash: string }>('SELECT hash FROM repository_policies WHERE repository_id = ? AND version = 1', 'docs');
    await withCore((core) => seedRepositoryPolicyIn(core.store, { repository_id: 'docs', version: 2, policy_json,
      hash, previous_hash, changed_by: 'server', approver: null, preset: 'cooperative', at: T0 }));
    const migrate = () => withCore((core) => core.policies.migrateLegacyPolicies());
    const projections = () => rows<{ refusal: string | null }>('SELECT refusal FROM policy_projections WHERE repository_id = ?', 'docs');
    const expected = unsatisfiable ? expect.stringMatching(/approvers\.members.*no live credential/) :
      kind === 'custom' ? expect.stringMatching(/outbox\.source.*needs a deliverer/) : null;
    await migrate();
    expect(await projections()).toEqual([{ refusal: expected }]);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.status).toBe(200);

    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', exported.json)).status).toBe(200);
    await migrate(); // A restart before the first post still has no authoritative source kind.
    expect(await projections()).toEqual(unsatisfiable ? [{ refusal: expected }] : []);
    git.head = null;
    expect(await git.post(unsatisfiable ? {} : { source })).toMatchObject({ status: 200 });
    expect(await rows('SELECT local_id FROM tickets WHERE repository_id = ? ORDER BY local_id', 'docs')).toEqual([{ local_id: 'A' }, { local_id: 'B' }]);
    expect(await projections()).toEqual([{ refusal: expected }]);
    const after = await keyCall(owner, '/v1/repositories/docs/policy');
    expect(after.status).toBe(200);
    if (expected !== null) expect(after.json.hash).toBe(hash);
    else expect(after.json.policy.outbox.source).toEqual({ deliverers: [] });
  });

  it('preserves protected policy versions, floors and registered human keys on a move', async () => {
    const root = await makeKey('ssh-ed25519', 'test-break-glass');
    const human = await makeKey('ssh-ed25519', 'test-human');
    await setHumanKeys(root);
    const blob = await sshsig(root, new TextEncoder().encode(human.publicKey.trim()), 'baton-human-keys@1');
    expect((await keyCall(root, '/v1/human-keys', { public_key: human.publicKey, signature: btoa(String.fromCharCode(...blob)) })).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/owners', { public_key: human.publicKey })).status).toBe(200);
    const path = '/v1/repositories/docs/policy';
    expect((await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1, preset: 'protected' }, 'PUT')).status).toBe(200);
    expect((await keyCall(human, '/v1/owner/docs/policy/floors', { name: 'protected', guarantees: ['independent-review'] })).status).toBe(200);
    const before = (await keyCall(owner, path)).json;
    const versions = await rows('SELECT * FROM repository_policies ORDER BY repository_id, version');
    const keys = await rows('SELECT * FROM human_keys ORDER BY fingerprint');
    expect(keys).toHaveLength(1);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = (await keyCall(admin, '/v1/admin/export')).json;
    await wipe();
    await setClock(T0 + 60_000);
    const { digest: _digest, ...backup } = exported;
    const versionsWithoutFirst = versions.filter((r) => r.repository_id !== 'docs' || r.version !== 1);
    for (const [policies, message] of [
      [versions.filter((r) => r.repository_id !== 'docs'), 'no policy'],
      [versionsWithoutFirst, 'versions must chain'],
      [versions.map((r) => r.repository_id === 'docs' && r.version === 2 ? { ...r, previous_hash: null } : r), 'versions must chain'],
      [versions.map((r) => r.repository_id === 'docs' && r.version === 2 ? { ...r, hash: '0'.repeat(64) } : r), 'does not match'],
    ] as const) {
      const incomplete = { ...backup, sections: { ...backup.sections, repository_policies: policies } };
      const response = await adminPost('/v1/admin/import', withDigest(incomplete));
      expect(response.json.code).toBe('invalid-params');
      expect(JSON.stringify(response.json)).toContain(message);
      expect(await rows('SELECT id FROM repositories')).toEqual([]);
    }
    const badFloor = { ...backup, sections: { ...backup.sections, policy_floors: [
      { ...backup.sections.policy_floors[0], guarantees: '["human-gates-hardware"]' },
    ] } };
    expect((await adminPost('/v1/admin/import', withDigest(badFloor))).json.code).toBe('floor-violated');
    for (const table of ['repositories', 'repository_policies', 'policy_floors', 'human_keys']) {
      expect(await rows(`SELECT * FROM ${table}`)).toEqual([]);
    }

    // The destination must not assign the imported human key its administrator role too.
    await setAdminKeys(admin, human);
    expect((await adminPost('/v1/admin/import', exported)).json.code).toBe('invalid-params');
    expect(await rows('SELECT id FROM repositories')).toEqual([]);
    await setAdminKeys(admin);
    expect((await adminPost('/v1/admin/import', exported)).status).toBe(200);
    const after = await keyCall(owner, path);
    expect(after.status).toBe(200);
    expect({ version: after.json.version, hash: after.json.hash, floors: after.json.floors, keys: (await rows('SELECT * FROM human_keys')).length })
      .toEqual({ version: 2, hash: before.hash, floors: before.floors, keys: 1 });
    expect(await rows('SELECT * FROM repository_policies ORDER BY repository_id, version')).toEqual(versions);
    expect(await rows('SELECT * FROM human_keys ORDER BY fingerprint')).toEqual(keys);
  });

  it('imports a legacy outbox.forge-check policy without rewriting its audit row', async () => {
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const { digest: _digest, ...backup } = (await keyCall(admin, '/v1/admin/export')).json;
    const policies = backup.sections.repository_policies;
    const row = policies.find((r: { repository_id: string }) => r.repository_id === 'docs');
    const policy = JSON.parse(row.policy_json);
    row.policy_json = canonicalJson({ ...policy, outbox: { ...policy.outbox, 'forge-check': { deliverers: [], trust: 'any' } } });
    row.hash = sha256HexSync(row.policy_json);
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', withDigest(backup))).status).toBe(200);
    const read = await keyCall(owner, '/v1/repositories/docs/policy');
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ version: row.version, hash: row.hash });
    expect(read.json.policy).toEqual(policy);
    expect(await rows('SELECT * FROM repository_policies WHERE repository_id = ?', 'docs')).toEqual([row]);
  });

  it.each([
    'first post', 'refresh', 'new head', 'accepted force post after a hold',
    'accepted force post over a pre-upgrade held placement', 'accepted force post after refreshing a pre-upgrade held placement',
    'valid refresh after an unknown station',
  ])('restores a person-leg arrival across two moves on a stale placement at %s', async (when) => {
    const preUpgrade = when === 'accepted force post over a pre-upgrade held placement';
    const refreshLegacy = when === 'accepted force post after refreshing a pre-upgrade held placement';
    const force = preUpgrade || refreshLegacy || when === 'accepted force post after a hold';
    const person = {
      ...roadmapPr,
      legs: { ...roadmapPr.legs, decide: { from: ['reviewed'], to: ['adjudicated'], kind: 'person', asks: 'owner',
        options: [{ id: 'ship', reached: 'adjudicated', grants: ['review'] }],
      } },
    };
    const registry = [course(4, 4, { course: person })];
    const question = { id: 'q-1' };
    const stale = placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['decide', 'ready']]);
    git.registry = registry;
    git.add('A', { question }, stale);
    expect((await git.postWithHistory(['A'])).status).toBe(200);
    expect((await keyCall(owner, '/v1/repositories/docs/attestations', {
      type: 'std:decision@1', subject: { ticket: 'A' }, value: { option: 'ship' },
    })).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const backup = (await keyCall(admin, '/v1/admin/export')).json;
    expect(backup.sections.ticket_stations).toContainEqual(expect.objectContaining({ ticket_id: 'docs:A', station: 'adjudicated', next_source: 'baton' }));
    expect(backup.sections.run_restarts).toMatchObject([{ ticket_id: 'docs:A', leg: 'review', cause: 'grant', path_len: 2 }]);
    expect(backup.sections).not.toHaveProperty('ticket_history');
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', backup)).status).toBe(200);
    expect(await rows('SELECT * FROM ticket_stations')).toEqual([]);
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const secondBackup = (await keyCall(admin, '/v1/admin/export')).json;
    expect(secondBackup.sections.ticket_stations).toEqual(backup.sections.ticket_stations);
    expect(secondBackup.sections.run_restarts).toEqual(backup.sections.run_restarts);
    await wipe();
    await setClock(T0 + 120_000);
    expect((await adminPost('/v1/admin/import', secondBackup)).status).toBe(200);
    const target = new Git().add('A', { question }, stale);
    target.registry = registry;
    if (when === 'first post') {
      expect((await target.post()).status).toBe(200);
    } else {
      expect((await target.post({ stations: {} })).status).toBe(200);
    }
    const runner = await register('vm-a', { courses: [{ repository: 'docs', course: 'roadmap-pr', version: 4 }] });
    if (force) {
      expect(await target.post({ force: true })).toMatchObject({ status: 409, code: 'snapshot-rejected' });
      if (refreshLegacy) {
        const [held] = await rows<{ sha: string; observation: number }>(
          'SELECT sha, observation FROM held_snapshots WHERE repository_id = ?', 'docs');
        // Unlike the person leg, this stale runner leg would be offered if it survived.
        await seedLegacyHeldPlacement('docs:A', held, stale, 'fix');
        expect(await target.post({ force: true })).toMatchObject({ status: 409, code: 'snapshot-rejected' });
      }
    } else if (when === 'valid refresh after an unknown station') {
      expect((await target.refresh({ stations: { A: { ...stale, station: 'unknown-station' } } })).status).toBe(200);
      expect(await rows("SELECT json_extract(detail_json, '$.why') AS why FROM events WHERE ticket_id = ? AND kind = 'off-graph'", 'docs:A'))
        .toContainEqual({ why: 'unknown station unknown-station' });
    }
    if (when !== 'first post') {
      const unplaced = await claimItem('vm-a', runner.secret);
      expect(unplaced.json.code).toBe('no-eligible-ticket');
      expect(await rows('SELECT * FROM ticket_stations WHERE ticket_id = ?', 'docs:A')).toEqual([]);
      expect(await rows('SELECT leg FROM ticket_next_legs WHERE ticket_id = ?', 'docs:A')).toEqual([]);
      expect(await rows('SELECT kind FROM pending_owner_state WHERE ticket_id = ?', 'docs:A')).toEqual([{ kind: 'station' }]);
      if (force) {
        const [held] = await rows<{ sha: string; observation: number }>(
          'SELECT sha, observation FROM held_snapshots WHERE repository_id = ? ORDER BY observation DESC', 'docs');
        if (preUpgrade) await seedLegacyHeldPlacement('docs:A', held, stale, 'decide');
        expect((await adminPost('/v1/admin/board/accept', { repository: 'docs', sha: held.sha })).status).toBe(200);
        expect(await target.post({ force: true })).toMatchObject({ status: 200 });
      } else {
        const placedPost = when === 'new head' ? await target.post() : await target.refresh();
        expect(placedPost.status).toBe(200);
      }
    }
    expect(await rows('SELECT station, next_source FROM ticket_stations WHERE ticket_id = ?', 'docs:A'))
      .toEqual([{ station: 'adjudicated', next_source: 'baton' }]);
    expect(await rows('SELECT leg FROM ticket_next_legs WHERE ticket_id = ?', 'docs:A')).toEqual([{ leg: 'merge' }]);
    expect(await rows('SELECT * FROM pending_owner_state')).toEqual([]);
    const claim = await claimItem('vm-a', runner.secret);
    expect(claim.status, JSON.stringify(claim.json)).toBe(200);
    expect(claim.json).toMatchObject({ ticket_id: 'docs:A', station: 'adjudicated', legs: ['merge'] });
  });

  it('preserves the SQL NULL session-host reset and refuses JSON null text', async () => {
    const setHosts = (session_hosts: string[] | null) => keyCall(admin, '/v1/admin/settings', { session_hosts }, 'PUT');
    expect((await setHosts(['example.test'])).status).toBe(200);
    expect((await setHosts(null)).status).toBe(200);
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = (await keyCall(admin, '/v1/admin/export')).json;
    const { digest: _digest, ...backup } = exported;
    expect(backup.sections.instance_settings[0].session_hosts).toBeNull();
    await wipe();
    await setClock(T0 + 60_000);
    const invalid = { ...backup, sections: { ...backup.sections, instance_settings: [
      { ...backup.sections.instance_settings[0], session_hosts: 'null' },
    ] } };
    expect((await adminPost('/v1/admin/import', withDigest(invalid))).json.code).toBe('invalid-params');
    expect((await adminPost('/v1/admin/import', exported)).status).toBe(200);
    expect(await rows('SELECT session_hosts FROM instance_settings')).toEqual([{ session_hosts: null }]);
    const state = await keyCall(admin, '/v1/admin/state');
    expect(state.json.instance.session_hosts).toEqual(['claude.ai']);
  });

  it('R-BTN-83: refuses malformed held positions and applies a matching one after a delayed placement', async () => {
    await seedExpediteOverride('docs:A', T0);
    await seedPosition('docs:A', placed('filed', [], [['implement', 'ready']]));
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const { digest: _digest, ...backup } = (await keyCall(admin, '/v1/admin/export')).json;
    const exportedRow = backup.sections.ticket_overrides.find((r: { ticket_id: string }) => r.ticket_id === 'docs:A');
    expect(exportedRow).toMatchObject({ route_station: null, route_leg: null, override_kind: null });
    await wipe();
    await setClock(T0 + 60_000);
    const withHeld = (held: Record<string, unknown>) => withDigest({ ...backup, sections: { ...backup.sections,
      ticket_overrides: backup.sections.ticket_overrides.map((r: { ticket_id: string }) => r.ticket_id === 'docs:A' ? { ...r, ...held } : r) } });
    for (const [held, why] of [
      [{ override_kind: 'route', route_station: 'filed', route_leg: 'implement' }, /override_kind "route"/],
      [{ override_kind: 'baton', route_station: null, route_leg: null }, /all set or all null/],
      [{ override_kind: null, route_station: 'filed', route_leg: 'implement' }, /all set or all null/],
      [{ override_kind: 'owner', route_station: 'Filed!', route_leg: 'implement' }, /route_station/],
      [{ override_kind: 'owner', route_station: 'filed', route_leg: 42 }, /route_leg/],
    ] as const) {
      const refused = await adminPost('/v1/admin/import', withHeld(held));
      expect(refused.json).toMatchObject({ code: 'invalid-params', message: expect.stringMatching(why) });
      expect(await rows('SELECT id FROM repositories')).toEqual([]);
    }
    expect((await adminPost('/v1/admin/import', withHeld({ override_kind: 'owner', route_station: 'filed', route_leg: 'implement' }))).status).toBe(200);
    git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']]));
    expect((await git.post({ stations: {} })).status).toBe(200);
    expect(await rows('SELECT expedite, override_kind FROM ticket_overrides WHERE ticket_id = ?', 'docs:A'))
      .toEqual([{ expedite: 1, override_kind: null }]);
    expect((await keyCall(owner, '/v1/owner/docs/overrides/A', { hold: true })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    expect(await rows('SELECT expedite, route_station, route_leg, override_kind FROM ticket_overrides WHERE ticket_id = ?', 'docs:A'))
      .toEqual([{ expedite: 1, route_station: 'filed', route_leg: 'implement', override_kind: 'owner' }]);
    expect(await rows('SELECT hold FROM ticket_overrides WHERE ticket_id = ?', 'docs:A')).toEqual([{ hold: 1 }]);
  });

  it('repairs pre-upgrade held pairs without losing a pending placement or independent overrides', async () => {
    const filed = placed('filed', [], [['implement', 'ready']]);
    git.add('C', {}, filed);
    expect((await git.post()).status).toBe(200);
    await seedPosition('docs:A', filed);
    await seedExpediteOverride('docs:B', T0);
    expect((await keyCall(owner, '/v1/owner/docs/overrides/B', { hold: true })).status).toBe(200);
    await seedPreRepairHeldPositions();
    const overrides = () => rows(`SELECT ticket_id, expedite, hold, route_station, route_leg, override_kind
      FROM ticket_overrides WHERE ticket_id IN ('docs:A', 'docs:B', 'docs:C') ORDER BY ticket_id`);
    expect(await overrides()).toEqual([
      { ticket_id: 'docs:A', expedite: 0, hold: 0, route_station: 'filed', route_leg: 'implement', override_kind: 'owner' },
      { ticket_id: 'docs:B', expedite: 1, hold: 1, route_station: 'pr-open', route_leg: 'review', override_kind: 'baton' },
      { ticket_id: 'docs:C', expedite: 0, hold: 0, route_station: 'pr-open', route_leg: 'review', override_kind: 'baton' },
    ]);
    await withCore((c) => c.migrate());
    const independent = { ticket_id: 'docs:B', expedite: 1, hold: 1, route_station: null, route_leg: null, override_kind: null };
    expect(await overrides()).toEqual([independent]);
    expect((await git.refresh()).status).toBe(200);
    expect(await rows('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:A'))
      .toEqual([{ station: 'filed', next_leg: 'implement' }]);
    expect(await overrides()).toEqual([
      { ticket_id: 'docs:A', expedite: 0, hold: 0, route_station: 'filed', route_leg: 'implement', override_kind: 'owner' },
      independent,
    ]);
  });

  it.each([
    [212, 'before placement'], [215, 'after placement'],
  ] as const)('clears an imported mismatch from schema %i in exports %s', async (schema, when) => {
    await seedExpediteOverride('docs:A', T0);
    await seedPosition('docs:A', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const { digest: _digest, ...backup } = (await keyCall(admin, '/v1/admin/export')).json;
    Object.assign(backup.sections.ticket_overrides[0], { route_station: 'filed', route_leg: 'implement', override_kind: 'baton' });
    backup.schema_version = schema;
    await wipe();
    await setClock(T0 + 60_000);
    expect((await adminPost('/v1/admin/import', withDigest(backup))).status).toBe(200);
    const cleared = { expedite: 1, route_station: null, route_leg: null, override_kind: null };
    if (when === 'after placement') {
      git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']]));
      expect((await git.post()).status).toBe(200);
      expect(await rows('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:A'))
        .toEqual([{ station: 'pr-open', next_leg: 'review' }]);
      expect(await rows('SELECT expedite, route_station, route_leg, override_kind FROM ticket_overrides WHERE ticket_id = ?', 'docs:A'))
        .toEqual([cleared]);
    }
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const exported = await keyCall(admin, '/v1/admin/export');
    expect(exported.json.sections.ticket_stations).toContainEqual(expect.objectContaining({ ticket_id: 'docs:A', station: 'pr-open', next_leg: 'review' }));
    expect(exported.status).toBe(200);
    expect(exported.json.sections.ticket_overrides).toEqual([expect.objectContaining({ ticket_id: 'docs:A', ...cleared })]);
  });

  it('a fence-pending claim holds the seal; the clear is accepted while frozen, and the seal then proceeds', async () => {
    const w = await register('vm-a');
    const c = (await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' })).json;
    // The freeze goes in first: claims and owner writes refuse through it, the administrator acts.
    expect((await adminPost('/v1/admin/freeze')).status).toBe(200);
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:B' })).json.code).toBe('frozen');
    // A force-reap fences the claim; the fence holds the seal.
    await sessionCall(await adminSession(admin), `/v1/ui/claims/${c.claim_id}/reap`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    const fenced = await adminPost('/v1/admin/seal');
    expect(fenced.status).toBe(409);
    expect(fenced.json.claims[0]).toMatchObject({ ticket_id: 'docs:A', fence_pending: true });
    // The administrator's fence clear is accepted WHILE FROZEN (§4.8: the freeze refuses new
    // claims and owner writes, never the administrator's own acts).
    const confirm = await sessionCall(await adminSession(admin), `/v1/ui/claims/${c.claim_id}/fence-clear`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    expect([confirm.status, await confirm.clone().text().then((t) => t.slice(0, 40))].join(' ')[0]).toBe('2');
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
  });

  it('the export is identical over exactly the owner state; the source serves nothing but an administrator\'s read; a tampered and a second import are refused', async () => {
    expect((await keyCall(admin, '/v1/admin/capacities', { capability: 'device:test', capacity: 2 }, 'PUT')).status).toBe(200);
    expect((await keyCall(admin, '/v1/admin/settings', { link_hosts: ['example.test'], session_hosts: [] }, 'PUT')).status).toBe(200);
    // Owner state worth keeping: a grant with a role and a domain, a bar, a hold, a reading.
    const granted = await makeKey('ssh-ed25519', 'granted');
    expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: granted.publicKey, hostname: 'g-1', capabilities: ['agent-venue'] })).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/bars', { course: '*', tag: 'family:glm', legs: [], applies: 'claim', reason: 'glm-down' })).status).toBe(200);
    expect((await sessionCall(await adminSession(admin), '/v1/ui/overrides/docs:A', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hold: true }) })).status).toBe(200);
    expect((await keyCall(admin, '/v1/admin/resources', { name: 'corp-vpn', scope: 'account', detail_schema: { type: 'object' } })).status).toBe(200);
    const inst = await keyCall(admin, '/v1/admin/instances', { name: 'vpn-1', serves: ['corp-vpn'], repositories: ['docs'] });
    expect(inst.status).toBe(200);
    const reading = await keyCall(admin, '/v1/admin/readings', { readings: [{ instance: 'vpn-1', kind: 'state', available: true, valid_for_s: 3600 }] });
    expect(reading.status).toBe(200);
    const human = await makeKey('ssh-ed25519', 'audit-writer');
    await setHumanKeys(human);
    const head = 'a'.repeat(40);
    const work = await keyCall(human, '/v1/repositories/docs/attestations', {
      type: 'std:approval@1', subject: { ticket: 'A', head }, nonce: 'audit',
      value: { view: 'changes', paths: ['src/a.ts'], blobs: [head] },
    });
    expect(work.status).toBe(200);
    const w = await register('vm-a');
    expect((await adminPost('/v1/admin/seal')).status).toBe(200);
    const first = (await keyCall(admin, '/v1/admin/export')).json;
    const exportedRepo = first.sections.repositories.find((r: { id: string }) => r.id === 'docs');
    expect(exportedRepo).not.toHaveProperty('sync_wanted_at');
    expect(exportedRepo).not.toHaveProperty('sync_wanted_after');
    const second = (await keyCall(admin, '/v1/admin/export?with_history=1')).json;
    expect(second).not.toEqual(first); // --with-history adds the history sections
    const again = (await keyCall(admin, '/v1/admin/export')).json;
    expect(again).toEqual(first);
    expect(Object.keys(first.sections).sort()).toEqual([...SECTIONS.map((s) => s.table), 'attestations', 'roster_attestations'].sort());
    expect(first.sections.attestations).toMatchObject([{ id: work.json.id, type: 'std:approval@1' }]);
    // The sealed source: everything but an administrator's read is refused `sealed` — the sync's
    // board post and a runner's first heartbeat alike.
    const posted = await git.post();
    expect(posted.status).toBe(503);
    expect((posted as { code?: string }).code).toBe('sealed');
    await expect(register('vm-b')).rejects.toThrow(/sealed/);
    void w;

    // The import on the target (an empty Baton, fabricated by the wipe).
    await wipe();
    await setClock(T0 + 5 * 60_000);
    await seedInstanceSettings({ id: 1, link_hosts: '[]' });
    expect((await adminPost('/v1/admin/import', { ...first, digest: '0'.repeat(64) })).json.code).toBe('invalid-params');
    const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
      : v && typeof v === 'object' ? `{${Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([k, val]) => `${JSON.stringify(k)}:${canonical(val)}`).join(',')}}` : JSON.stringify(v);
    for (const overrides of [
      { dispatch: JSON.stringify({ kind: 'github-app', token: 'not-runtime-config' }) },
      { unblocked_trigger: JSON.stringify({ kind: 'gitlab-trigger', project_id: 99, ref: 'main' }) },
    ]) {
      const { digest: _digest, ...changed } = structuredClone(first);
      Object.assign(changed.sections.repositories.find((r: { id: string }) => r.id === 'docs'), overrides);
      const refused = await adminPost('/v1/admin/import', { ...changed, digest: sha256HexSync(canonical(changed)) });
      expect(refused.json).toMatchObject({ code: 'invalid-params', message: expect.stringMatching(/dispatch|unblocked_trigger/) });
      expect(await rows('SELECT id FROM repositories')).toEqual([]);
    }
    expect((await adminPost('/v1/admin/import', first)).status).toBe(200);
    expect(await rows('SELECT id FROM attestations')).toEqual([]);
    expect(await rows('SELECT repository_id FROM roster_attestations')).toEqual([]);
    expect(await rows(`SELECT sync_wanted_at, sync_wanted_after FROM repositories WHERE id = 'docs'`)).toEqual([{ sync_wanted_at: null, sync_wanted_after: null }]);
    expect((await adminPost('/v1/admin/import', first)).json.code).toBe('conflict');
    // The state stands: the grant with its expanded capabilities, the bar, the reading, the repository.
    expect((await rows<{ capabilities: string }>('SELECT capabilities FROM runner_grants')).map((r) => JSON.parse(r.capabilities) as string[])).toContainEqual(expect.arrayContaining(['create-pr', 'llm-call']));
    expect((await rows<{ reason: string }>('SELECT reason FROM owner_bars')).map((r) => r.reason)).toContainEqual('glm-down');
    expect((await rows<{ instance: string; available: number }>('SELECT instance, available FROM instance_readings')).map((r) => [r.instance, r.available])).toContainEqual(['vpn-1', 1]);
    expect((await rows<{ id: string }>('SELECT id FROM repositories')).map((r) => r.id).sort()).toEqual(['baton', 'docs']);
    expect(await rows('SELECT * FROM capability_capacity')).toEqual(first.sections.capability_capacity);
    expect(await rows('SELECT * FROM instance_settings')).toEqual(first.sections.instance_settings);
    // The hold waits for the ticket's first snapshot, then applies.
    expect((await rows('SELECT 1 FROM ticket_overrides')).length).toBe(0);
    git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']]));
    expect((await git.post()).status).toBe(200);
    expect((await rows<{ hold: number }>('SELECT hold FROM ticket_overrides WHERE ticket_id = ?', 'docs:A'))[0].hold).toBe(1);
    // The event sequence continues from the export's floor.
    expect((await rows<{ n: number }>('SELECT MAX(seq) AS n FROM events'))[0].n).toBeGreaterThanOrEqual(first.events_seq);
    // The runner resumes unkeyed and re-heartbeats with its secret.
    expect((await rows<{ last_seen_at: number }>('SELECT last_seen_at FROM runners')).every((r) => r.last_seen_at === 0)).toBe(true);
    const beat = await import('../helpers').then((h) => h.beat('vm-a', w.secret));
    expect(beat.status).toBe(200);
    expect(beat.json.runner_id).toBe(w.id);
    // The day's usage is the target's own (R-BTN-2): the counters were never imported.
    expect((await withCore((c) => c.capacity.usage())).requests).toBeLessThan(10);
  });

  it('an API-key administrator drives the move the same way', async () => {
    const key = await makeApiKey('an administrator\'s API key');
    await setAdminKeys(key.line);
    // Freeze first (§4.8).
    expect((await import('../helpers').then((h) => h.apiKeyCall(key.key, '/v1/admin/freeze', {}))).status).toBe(200);
    expect((await import('../helpers').then((h) => h.apiKeyCall(key.key, '/v1/admin/seal', {}))).status).toBe(200);
    expect((await import('../helpers').then((h) => h.apiKeyCall(key.key, '/v1/admin/state'))).status).toBe(200);
  });
});
