import { beforeEach, expect, it } from 'vitest';
import { Git, SSH_KEYS, keyCall, payload, putRunnerGrant, rows, seedRepositoryPolicyIn, setAdminKeys, setClock, syncCall, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { COOPERATIVE } from '../../src/core/policy';
import { readRoster, requireRoster, ROSTER_STALE, ROSTER_TTL_MS } from '../../src/core/roster';
import { ROSTER_TYPE, type RosterValue } from '../../src/shared/roster';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const SHA = 'a'.repeat(40);
const identity = { host: 'github.com', id: '42' };
const roster = (members: string[], over: Partial<RosterValue> = {}) => ({
  type: ROSTER_TYPE, value: { host: identity.host, source: 'repo-writers', members, ...over },
});

let owner: TestKey;
let sync: TestKey;
let admin: TestKey;
let git: Git;
beforeEach(async () => {
  await setClock(NOW);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  sync = await makeKey('ssh-ed25519', 'sync');
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey],
    sync_keys_add: [{ public_key: sync.publicKey, role: 'sync' }] })).toMatchObject({ status: 200 });
  git = new Git();
});

async function post(key: TestKey, repo: string, roster_attestation: unknown, parent: string | null = null) {
  const o = await keyCall(key, `/v1/sync/observation?repository=${repo}`, {});
  expect(o.status, JSON.stringify(o.json)).toBe(200);
  return keyCall(key, `/v1/sync/board?repository=${repo}`, payload(SHA, parent, { items: [], ready: [] }, {
    observation: o.json.observation, roster_attestation,
  }));
}

it('takes the owner setting, refuses source/host mismatches and records only effective membership changes', async () => {
  const o = await keyCall(sync, '/v1/sync/observation', {});
  expect(o).toMatchObject({ status: 200, json: { roster_source: 'repo-writers' } });
  expect(await keyCall(sync, '/v1/sync/observation', { release: o.json.observation })).toMatchObject({ status: 200 });
  expect(await post(sync, 'docs', roster(['alice']))).toMatchObject({ status: 400 });
  expect(await post(sync, 'docs', roster(['42'], { host: 'other.example' }))).toMatchObject({ status: 400 });
  expect(await post(sync, 'docs', roster(['42'], { source: 'org-members' }))).toMatchObject({ status: 400 });
  expect(await post(sync, 'docs', roster(['42', '42']))).toMatchObject({ status: 200 });
  await withCore((c) => { expect(() => requireRoster(c, 'docs', identity)).not.toThrow(); });
  expect(await post(sync, 'docs', roster(['42']), SHA)).toMatchObject({ status: 200 });
  expect(await keyCall(owner, '/v1/owner/docs/settings', { roster: { source: 'org-members' } }, 'PUT')).toMatchObject({ status: 200 });
  await withCore((c) => { expect(readRoster(c, 'docs')).toEqual({ state: ROSTER_STALE }); });
  expect(await post(sync, 'docs', roster(['42']), SHA)).toMatchObject({ status: 400 });
  expect(await post(sync, 'docs', roster(['71'], { source: 'org-members' }), SHA)).toMatchObject({ status: 200 });
  await withCore((c) => {
    expect(() => requireRoster(c, 'docs', identity)).toThrow(/not on the arena roster/);
    expect(() => requireRoster(c, 'docs', { ...identity, id: '71' })).not.toThrow();
    expect(() => requireRoster(c, 'docs', { host: 'other.example', id: '71' })).toThrow(/not on the arena roster/);
  });
  const events = await rows<{ actor: string; detail_json: string }>("SELECT actor, json_remove(detail_json, '$.act') AS detail_json FROM events WHERE kind = 'admin' AND json_extract(detail_json, '$.act') = 'roster-changed' ORDER BY seq");
  expect(events.map((e) => [e.actor, JSON.parse(e.detail_json)])).toEqual([
    [sync.fingerprint, { type: ROSTER_TYPE, host: 'github.com', source: 'repo-writers', added: ['42'], dropped: [] }],
    [sync.fingerprint, { type: ROSTER_TYPE, host: 'github.com', source: 'org-members', added: ['71'], dropped: ['42'] }],
  ]);
});

it('accepts verified CI, refuses a board-only key and expires at exactly 24 hours', async () => {
  const runner = SSH_KEYS['vm-ed'];
  await putRunnerGrant({ credential_id: runner.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: NOW });
  expect(await post(runner, 'docs', roster(['12']))).toMatchObject({ status: 403 });
  expect((await syncCall('/v1/sync/board', git.body(SHA, null, { roster_attestation: roster(['42']) }))).status).toBe(200);
  await setClock(NOW + ROSTER_TTL_MS - 1);
  await withCore((c) => { expect(() => requireRoster(c, 'docs', identity)).not.toThrow(); });
  await setClock(NOW + ROSTER_TTL_MS);
  await withCore((c) => {
    expect(() => requireRoster(c, 'docs', identity)).toThrow(expect.objectContaining({ code: 'unavailable', message: ROSTER_STALE }));
  });
  expect(await keyCall(owner, '/v1/owner/docs/grants')).toMatchObject({ status: 200, json: { roster: { state: ROSTER_STALE } } });
  expect(await post(sync, 'docs', roster(['42']), SHA)).toMatchObject({ status: 200 });
  await withCore((c) => { expect(() => requireRoster(c, 'docs', identity)).not.toThrow(); });
});

it('uses owners on plain git unless a policy-admitted service posts the roster', async () => {
  const service = await makeKey('ssh-ed25519', 'git-host');
  expect(await keyCall(admin, '/v1/admin/probes', { public_key: service.publicKey, label: 'git host' })).toMatchObject({ status: 200 });
  await withCore(async (c) => {
    await c.registry.registerWithKeys({ id: 'plain', github: 'server/plain', forge: 'git', remote: 'ssh://git@git.example/plain.git', default_branch: 'main' }, 'admin:test', []);
    expect(() => requireRoster(c, 'plain', identity, true)).not.toThrow();
    expect(() => requireRoster(c, 'plain', identity)).toThrow(/not on the arena roster/);
  });
  const value = roster(['42'], { host: 'git.example' });
  const send = () => keyCall(service, '/v1/sync/roster?repository=plain', value);
  expect(await send()).toMatchObject({ status: 403 });
  await withCore((c) => seedRepositoryPolicyIn(c.store, { repository_id: 'plain', version: 2,
    policy_json: JSON.stringify({ ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [ROSTER_TYPE]: [`service:${service.fingerprint}`] } }),
    hash: 'fixture', previous_hash: '', changed_by: 'fixture', approver: null, preset: null, at: NOW }));
  const posted = await send();
  expect(posted.status, JSON.stringify(posted.json)).toBe(200);
  await withCore((c) => { expect(() => requireRoster(c, 'plain', { ...identity, host: 'git.example' })).not.toThrow(); });
});
