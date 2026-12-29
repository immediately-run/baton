// S-BTN-55 the sync key (BATON_SPEC §15, §3.2 R-BTN-93; G-BTN-82; R3-1262): a repository's sync
// may sign with a sync key — one repository, one role — instead of a CI identity token.
// Must hold: the sync key's post is accepted; registering a key that already serves a repository is
// `conflict`; a machine key without a repository selector cannot post;
// a revoked key's post and a replay are
// `unauthenticated`; a runner key cannot become a sync key. Runs on both hosts.
import { runnerAuth } from '../lib/runnerAuth';
import { describe, it, expect, beforeEach } from 'vitest';
import { HOST, ORIGIN, payload, putRunnerGrant, rows, setClock, SSH_KEYS, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { config, call as hostCall } from '#host';
import { matchAction } from '../../src/core/actions';
import { validate } from '../../src/shared/schema.mjs';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const PLAIN = { id: 'plain', github: 'server/plain', forge: 'git', remote: 'ssh://git@git.example/plain.git', default_branch: 'main' };
const code = async (res: Response) => ((await res.json()) as { code: string }).code;

let sync: TestKey;

/** A request to a sync route, signed by `key`, at the core's clock. */
const signed = (key: TestKey, path: string, body?: unknown, o: { nonce?: string } = {}) =>
  signedRequest(key, ORIGIN + path, { created: T0 / 1000, body: body === undefined ? undefined : JSON.stringify(body), nonce: o.nonce });

beforeEach(async () => {
  await setClock(T0);
  sync = await makeKey('ssh-ed25519', 'plain-sync');
  await withCore(async (c) => {
    await c.registry.registerWithKeys({ ...PLAIN, sync_keys: [{ public_key: sync.publicKey, role: 'sync' }] }, 'admin:test', []);
  });
});

/** An observation number for `plain`, taken with its sync key. */
async function observe(): Promise<number> {
  const res = await hostCall(await signed(sync, '/v1/sync/observation', {}));
  expect(res.status).toBe(200);
  return ((await res.json()) as { observation: number }).observation;
}

describe(`S-BTN-55 the sync key (${HOST})`, () => {
  it('S-BTN-100: the registered sync handlers use the credential arena and return their declared shapes', async () => {
    const call = async (id: string, route: string, body?: unknown, query = '') => {
      const action = matchAction(body === undefined ? 'GET' : 'POST', route)?.action;
      expect(action?.id).toBe(id);
      expect(action?.callers).toEqual([{ principal: 'sync', scope: 'repository' }]);
      expect(action?.delegated).toBe(false);
      expect(action?.output).toBeDefined();
      const res = await hostCall(await signed(sync, route + query, body));
      const answer = await res.json();
      expect(res.status, JSON.stringify(answer)).toBe(200);
      expect(validate(answer, id, () => action?.output ?? null)).toEqual([]);
      return answer as Record<string, unknown>;
    };
    expect(await call('sync.doctor', '/v1/sync/doctor', undefined, '?repository=docs')).toMatchObject({ repository: 'plain' });
    expect(await call('sync.head', '/v1/sync/head')).toEqual({ sha: null, unconfirmed: [] });
    await call('sync.want', '/v1/sync/want', {});
    expect(await call('sync.wanted', '/v1/sync/wanted')).toMatchObject({ wanted: true, head_sha: null });
    expect(await call('sync.dependencies', '/v1/sync/dependencies', { ids: [] })).toEqual({ dependencies: [] });
    const { observation } = await call('sync.observation', '/v1/sync/observation', { outside_work: true });
    expect(typeof observation).toBe('number');
    expect(await call('sync.observation', '/v1/sync/observation', { release: observation })).toEqual({ released: observation });
    await call('sync.board', '/v1/sync/board', payload('b'.repeat(40), null, { items: [], ready: [] }, { observation: await observe() }));
    expect(await call('sync.head', '/v1/sync/head')).toMatchObject({ sha: 'b'.repeat(40) });
  });

  it('S-BTN-100: a machine sync is refused on an arena outside its grant', async () => {
    const key = SSH_KEYS['vm-ed'];
    await putRunnerGrant({ credential_id: key.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: T0 });
    const granted = await hostCall(await signed(key, '/v1/sync/doctor?repository=docs'));
    expect(granted.status).toBe(200);
    expect(await granted.json()).toMatchObject({ repository: 'docs' });
    const refused = await hostCall(await signed(key, '/v1/sync/doctor?repository=plain'));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'forbidden', message: 'the key is not granted on plain (R-BTN-58)' });
  });

  it('a post signed by the repository’s sync key is accepted, for that repository alone', async () => {
    const observation = await observe();
    const res = await hostCall(await signed(sync, '/v1/sync/board', payload('a'.repeat(40), null, { items: [], ready: [] }, { observation })));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await rows(`SELECT repository_id, sha FROM board_head WHERE repository_id IN ('plain', 'docs') ORDER BY repository_id`)).toEqual([
      { repository_id: 'docs', sha: null }, { repository_id: 'plain', sha: 'a'.repeat(40) }]);
    expect(await rows('SELECT posted_by FROM board_snapshots WHERE repository_id = ?', 'plain')).toEqual([{ posted_by: sync.fingerprint }]);
  });

  it('a key that already serves a repository, a runner key and an administrator key cannot be added: conflict', async () => {
    const docsKey = await makeKey('ssh-ed25519', 'docs-sync');
    await withCore(async (c) => {
      await c.registry.addSyncKey('docs', docsKey.publicKey, 'sync', 'admin:test', []);
      for (const [key, admins] of [[docsKey.publicKey, []], [SSH_KEYS['vm-ed'].publicKey, []], [(await makeKey('ssh-ed25519', 'a')).publicKey, null]] as const) {
        const admin = admins ?? [key];
        await expect(c.registry.addSyncKey('plain', key, 'sync', 'admin:test', [...admin])).rejects.toMatchObject({ code: 'conflict' });
      }
    });
  });

  it('a runner key without a repository selector cannot post', async () => {
    const runner = await hostCall(await signed(SSH_KEYS['vm-ed'], '/v1/sync/observation', {}));
    expect([runner.status, await code(runner)]).toEqual([403, 'forbidden']);
  });

  it('an administrator key at /v1/sync/* is forbidden, not unauthenticated (round 1, 1-A-9)', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    await withCore((c) => {
      (c as unknown as { ports: { adminKeys: { list: () => string[] } } }).ports.adminKeys = { list: () => [admin.publicKey] };
    });
    const res = await hostCall(await signed(admin, '/v1/sync/head'));
    expect([res.status, await code(res)]).toEqual([403, 'forbidden']);
    // A sync key later added to BATON_ADMIN_KEYS acts as a sync no more (round 3, 3-A-2).
    await withCore((c) => {
      (c as unknown as { ports: { adminKeys: { list: () => string[] } } }).ports.adminKeys = { list: () => [sync.publicKey] };
    });
    const both = await hostCall(await signed(sync, '/v1/sync/head'));
    expect([both.status, await code(both)]).toEqual([403, 'forbidden']);
  });

  it('a revoked key’s post and a replay are unauthenticated', async () => {
    const first = await signed(sync, '/v1/sync/head', undefined, { nonce: 'replayed-nonce-0123456789' });
    expect((await hostCall(first.clone())).status).toBe(200);
    const again = await hostCall(first);
    expect([again.status, await code(again)]).toEqual([401, 'unauthenticated']);
    await rows(`UPDATE sync_keys SET revoked_at = ? WHERE repository_id = 'plain' AND role = 'sync'`, T0);
    const revoked = await hostCall(await signed(sync, '/v1/sync/head'));
    expect([revoked.status, await code(revoked)]).toEqual([401, 'unauthenticated']);
  });

  it('a sync key is never a runner’s: BATON_KEYS refuses it, and the runner API does not know it', async () => {
    await withCore(async (c) => {
      const w = runnerAuth({ store: c.store, config: { ...config, BATON_KEYS: JSON.stringify([{ key: sync.publicKey, name: 'x', allowed_capabilities: [] }]) }, now: () => T0 });
      await expect(w.seedKeys()).rejects.toThrow(/sync key/);
    });
    const res = await hostCall(await signedRequest(sync, `${ORIGIN}/v1/runner/branch-holder?repo=server/plain&branch=main`, { created: T0 / 1000 }));
    expect(res.status).toBe(401);
  });
});
