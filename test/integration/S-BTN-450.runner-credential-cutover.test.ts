import { beforeEach, expect, inject, it } from 'vitest';
import { call as hostCall } from '#host';
import { apiKeyCall, beat, claimItem, claimRow, cutover, endClaim, hbBody, makeApiKey, ORIGIN, payload, register,
  rows, runnerCall, setAdminKeys, setClock, sha256, signedCall, SSH_KEYS, syncCall, tick, withCore } from '../helpers';
import { DAY_MS } from '../../src/core/validate';
import { seedCutoverCollectionStart } from '../lib/runnerCredentialCutoverFixture';

const T0 = Date.parse('2026-12-01T12:00:00Z');
const FREEZE = T0 + 31 * DAY_MS;
const FINISH = FREEZE + 30 * DAY_MS;
const path = '/v1/admin/runner-credential-cutover';
const seed = 'vm-ed';
let seedId: string;
let admin: Awaited<ReturnType<typeof makeApiKey>>;
let owner: Awaited<ReturnType<typeof makeApiKey>>;
const board = inject('board');
const courses = (...repos: string[]) => repos.map((repository) => ({ repository, course: 'roadmap-pr', version: 3 }));
const action = (action: string, fields = {}) => apiKeyCall(admin.key, path, { action, confirm: true, ...fields });
const provision = (legacy_id: string, hostname: string, public_key: string) => action('provision', { legacy_id, hostname, public_key });
const grantPath = (repo: string, key: string, verb: string) => `/v1/owner/${repo}/grants/${key}/${verb}`;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeApiKey();
  owner = await makeApiKey();
  await setAdminKeys(admin.line);
  await withCore((c) => seedCutoverCollectionStart(c.store, T0));
  seedId = (await rows<{ id: string }>('SELECT id FROM credentials WHERE hostname = ? AND created_by = ?', SSH_KEYS[seed].name, 'seed'))[0].id;
  expect((await apiKeyCall(admin.key, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.line] })).status).toBe(200);
  for (const id of ['other', 'disabled']) {
    expect((await apiKeyCall(admin.key, '/v1/admin/repositories', { id, github: `immediately-run/${id}`, default_branch: 'main',
      sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.line] })).status).toBe(200);
  }
});

it('freezes only eligible recent observations and provisions atomic, idempotent arena grants', async () => {
  const { secret } = await register('vm-a', { capabilities: ['authentication'], courses: courses('docs') });
  expect((await action('freeze')).status).toBe(409);
  await setClock(T0 + DAY_MS);
  expect((await beat('vm-a', secret, { capabilities: ['llm-call'], courses: courses('docs') })).status).toBe(200);
  await setClock(FREEZE - 1);
  expect((await beat('vm-a', secret, { capabilities: ['create-pr', 'human-operator'], courses: courses('other', 'disabled') })).status).toBe(200);
  const signed = await signedCall(seed, '/v1/runner/heartbeat', { body: hbBody('vm-a', {
    hostname: seed, capabilities: [], secret_hash: await sha256('seed-secret'), courses: courses('docs'),
  }) });
  expect(signed.res.status).toBe(200);
  await register('vm-b', { courses: courses('docs') });
  expect((await apiKeyCall(admin.key, '/v1/admin/keys/vm-b/revoke', { confirm: true })).status).toBe(200);
  expect((await apiKeyCall(owner.key, '/v1/owner/disabled/settings', { api_keys: false }, 'PUT')).status).toBe(200);
  await setClock(FREEZE);
  expect((await action('freeze')).status).toBe(200);
  expect((await beat('vm-a', secret, { courses: courses('disabled') })).status).toBe(403);
  const a = await makeApiKey();
  const b = await makeApiKey();
  expect((await provision('vm-b', 'revoked-successor', b.line)).status).toBe(409);
  expect((await provision('vm-a', 'a-successor', a.line)).status).toBe(200);
  expect((await provision(seedId, 'seed-successor', b.line)).status).toBe(200);
  const grants = () => rows(`SELECT repository_id, capabilities, accepted_at, max_claims, deliver_interactions FROM runner_grants
    WHERE credential_id = ? ORDER BY repository_id`, a.fingerprint);
  expect(await grants()).toEqual([
    { repository_id: 'docs', capabilities: '["llm-call"]', accepted_at: FREEZE, max_claims: 1, deliver_interactions: 0 },
    { repository_id: 'other', capabilities: '["create-pr"]', accepted_at: FREEZE, max_claims: 1, deliver_interactions: 0 },
  ]);
  expect(await rows('SELECT repository_id, capabilities, accepted_at FROM runner_grants WHERE credential_id = ?', b.fingerprint))
    .toEqual([{ repository_id: 'docs', capabilities: '[]', accepted_at: FREEZE }]);
  const own = await apiKeyCall(owner.key, '/v1/owner/other/runner-credential-cutover');
  expect(own.json.credentials).toEqual([expect.objectContaining({ id: 'vm-a', arenas: [expect.objectContaining({ repository_id: 'other' })] })]);
  expect((await apiKeyCall(owner.key, grantPath('other', a.fingerprint, 'revoke'), { confirm: true })).status).toBe(200);
  expect((await beat('vm-a', secret, { courses: courses('other') })).status).toBe(403);
  await setClock(FREEZE + DAY_MS);
  expect((await provision('vm-a', 'a-successor', a.line)).status).toBe(200);
  expect((await provision('vm-a', 'another-successor', (await makeApiKey()).line)).status).toBe(409);
  expect(await rows(`SELECT accepted_at, revoked_at FROM runner_grants WHERE credential_id = ? AND repository_id = 'other'`, a.fingerprint))
    .toEqual([{ accepted_at: FREEZE, revoked_at: FREEZE }]);
  expect(await rows(`SELECT outcome FROM conditions WHERE type = 'baton.migrated-runner-grant' AND ref = ? ORDER BY repository_id`, a.fingerprint))
    .toEqual([{ outcome: 'open' }, { outcome: 'closed' }]);
});

it('drains old work, requires a heartbeat and owner review, and rejects both retired paths', async () => {
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover();
  const old = await register('vm-a', { courses: courses('other') });
  await setClock(FREEZE - 1);
  const mixed = { courses: courses('docs', 'disabled') };
  expect((await beat('vm-a', old.secret, mixed)).status).toBe(200);
  expect((await apiKeyCall(owner.key, '/v1/owner/disabled/settings', { api_keys: false }, 'PUT')).status).toBe(200);
  const claimed = await claimItem('vm-a', old.secret);
  expect(claimed.status).toBe(200);
  const id = claimed.json.claim_id;
  const deniedOnly = { courses: courses('disabled') };
  expect((await beat('vm-a', old.secret, deniedOnly)).status).toBe(200);
  const seedInitial = hbBody('vm-a', { hostname: seed, session_name: 'seed', capabilities: [], secret_hash: await sha256('seed-secret') });
  expect((await signedCall(seed, '/v1/runner/heartbeat', { body: seedInitial })).res.status).toBe(200);
  await setClock(FREEZE);
  expect((await action('freeze')).status).toBe(200);
  const successor = await makeApiKey();
  await setClock(FREEZE + 10_000);
  const overlap = await beat('vm-a', old.secret, mixed);
  expect(overlap).toMatchObject({ status: 200, json: { claim: { id }, home_paths: { docs: expect.any(String) } } });
  expect(overlap.json.home_paths).not.toHaveProperty('disabled');
  expect(await rows('SELECT repository_id FROM runner_courses WHERE runner_id = ?', old.id)).toEqual([{ repository_id: 'docs' }]);
  await setClock(FREEZE + 20_000);
  expect((await beat('vm-a', 'wrong-secret', deniedOnly)).status).toBe(403);
  const draining = await beat('vm-a', old.secret, deniedOnly);
  expect(draining).toMatchObject({ status: 200, json: { claim: { id } } });
  expect(draining.json.home_paths).toEqual({});
  expect(await rows('SELECT repository_id FROM runner_courses WHERE runner_id = ?', old.id)).toEqual([]);
  await setClock(FREEZE + 910_000);
  await tick();
  expect(await claimRow(id)).toMatchObject({ status: 'active' });
  expect((await endClaim('vm-a', old.secret, id, { status: 'released', end_reason: 'released:requested' })).status).toBe(200);
  expect(await claimRow(id)).toMatchObject({ status: 'released', fence_pending: 0 });
  expect((await beat('vm-a', old.secret, deniedOnly)).status).toBe(403);
  expect((await action('finish')).status).toBe(409);
  expect((await action('retire', { legacy_id: seedId, repository: 'docs' })).status).toBe(200);
  expect((await action('retire', { legacy_id: 'vm-a', repository: 'disabled' })).status).toBe(200);
  for (const key of (await apiKeyCall(admin.key, path)).json.credentials) {
    if (!key.arenas.length) expect((await action('retire', { legacy_id: key.id })).status).toBe(200);
  }
  await setClock(FINISH - DAY_MS);
  expect((await provision('vm-a', 'successor', successor.line)).status).toBe(200);
  expect(await rows('SELECT repository_id FROM runner_grants WHERE credential_id = ?', successor.fingerprint)).toEqual([{ repository_id: 'docs' }]);
  expect((await apiKeyCall(owner.key, '/v1/owner/other/runner-credential-cutover')).json.credentials).toEqual([
    expect.objectContaining({ id: 'vm-a', successor_id: null, arenas: [], retirement_only_arenas: [{ repository_id: 'other', retired_at: null }] }),
  ]);
  await setClock(FINISH);
  expect((await action('finish')).json.message).toMatch(/vm-a on other: explicit retirement outstanding/);
  expect((await action('retire', { legacy_id: 'vm-a', repository: 'other' })).status).toBe(200);
  expect((await action('finish')).json.message).toMatch(/waiting-for-heartbeat/);
  const successorBeat = hbBody('vm-a', { hostname: 'successor', session_name: 'new', secret_hash: await sha256('successor-secret') });
  expect((await apiKeyCall(successor.key, '/v1/runner/heartbeat', successorBeat)).status).toBe(200);
  const call = (path: string, body: unknown) => hostCall(new Request(ORIGIN + path, { method: 'POST', headers: {
    Authorization: `Bearer ${successor.key}`, 'Content-Type': 'application/json', 'X-Runner-Secret': 'successor-secret',
  }, body: JSON.stringify(body) }));
  expect((await action('finish')).json.message).toMatch(/owner review outstanding/);
  expect((await apiKeyCall(owner.key, grantPath('docs', successor.fingerprint, 'confirm-migration'), { confirm: true })).status).toBe(200);
  expect((await call('/v1/runner/claim', { request_id: 'successor-claim' })).status).toBe(200);
  expect((await action('finish')).status).toBe(200);
  expect((await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a') })).status).toBe(401);
  expect((await signedCall(seed, '/v1/runner/heartbeat', { body: seedInitial })).res.status).toBe(401);
  await withCore((c) => c.runners.seedKeys());
  expect((await signedCall(seed, '/v1/runner/heartbeat', { body: seedInitial })).res.status).toBe(401);
  expect((await call('/v1/runner/heartbeat', successorBeat)).status).toBe(200);
});
