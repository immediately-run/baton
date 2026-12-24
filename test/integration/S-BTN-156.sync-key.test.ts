// S-BTN-156 a board posted by a sync key (B-88, BATON_SPEC §7.1, §11; R-BTN-93): a repository
// whose sync key is registered posts its board from a laptop — `baton repo sync --sync-key FILE`.
// Must hold: with no CI token and no BATON_SYNC_TOKEN — the laptop's run — `syncMain` signs with
// the flag's key, which is an ed25519 key ssh-keygen made on disk (not one of the harness's
// WebCrypto keys), and the local host reads that key as its sync credential and the board lands;
// an unregistered key is refused `unauthenticated` and a retired key is also unauthenticated, each
// before any board is posted; a key registered for another repository signs this checkout's sync
// and the board lands under that repository, never this checkout's (its credential names the
// repository it acts for, R-BTN-93), and the repository it serves lists the tickets. Node only: it
// writes a real repository, registers its sync key in the local host and runs git.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall } from '#host';
import { initMain, parseSyncArgs, syncMain, type SyncArgs } from '../../src/defaults/cli';
import { envAuth } from '../../src/runner/api';
import { apiKeyCall, keyCall, makeApiKey, ORIGIN, rows, setAdminKeys, setClock, setHumanKeys, syncToken, withCore } from '../helpers';
import { makeKey, sshsig } from '../lib/sshKeys';
import { COOPERATIVE } from '../../src/core/policy';
import { readRoster, ROSTER_STALE, ROSTER_TTL_MS } from '../../src/core/roster';
import { githubFake } from '../githubFake';
import { seedRetiredMirrorKey } from '../lib/retiredMirrorFixture';

// The harness's clock: the real one, less a minute. `syncMain` signs with the system clock (the
// stub runs under the real one), so the two must agree within the signature window — 5 minutes —
// and a minute is inside it. `later` moves the host on a step between runs, as S-BTN-104 and
// S-BTN-105 do, since an identical observation needs a fresh number.
const T0 = Date.now() - 60_000;
let minutes = 1;
const later = () => setClock(T0 + (minutes += 1) * 60_000);
/** The repository the checkout's origin names: `docs`, the local host's, so a board lands there. */
const SLUG = 'immediately-run/docs';

/** An ed25519 key ssh-keygen makes: its private file, the public line and the fingerprint a
 *  registration carries. Unlike the harness's WebCrypto keys, its private half is a file the CLI
 *  itself signs with — the laptop's case. */
function keyPair(dir: string, name: string): { file: string; publicKey: string; fingerprint: string } {
  const file = join(dir, name);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', file], { stdio: 'ignore' });
  const listing = execFileSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', file], { encoding: 'utf8' }).split(' ')[1];
  return { file, publicKey: execFileSync('cat', [`${file}.pub`], { encoding: 'utf8' }).trim().split(' ').slice(0, 2).join(' '), fingerprint: listing };
}

/** Register a sync key for `repository` in `role`: the registry's own route, the fingerprint made
 *  as production makes it (`baton admin repo add --sync-key`, R-BTN-93). */
async function addSyncKey(publicKey: string, repository: string, role: 'sync' = 'sync'): Promise<string> {
  return withCore((c) => c.registry.addSyncKey(repository, publicKey, role, 'admin:test', []));
}

/** A checkout with a tickets/ wiki and `.baton/` as `baton repo init` writes it, committed. */
function repoWithTickets(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-s108-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'relay@test');
  g('config', 'user.name', 'relay test');
  g('remote', 'add', 'origin', `https://github.com/${SLUG}.git`);
  mkdirSync(join(dir, 'tickets'), { recursive: true });
  writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
  return dir;
}

/** The head the board is posted over: the host's own, read before the sync replaces it. */
const headSha = async (): Promise<string> => {
  const res = await hostCall(new Request(`${ORIGIN}/v1/sync/head`, { headers: { Authorization: `Bearer ${await syncToken()}` } }));
  return ((await res.json()) as { sha: string | null }).sha ?? '';
};

/** Every repository's tickets, by qualified id. */
const boardOf = () => rows<{ id: string }>('SELECT id FROM tickets ORDER BY id');

let dir: string;
let scratch: string;
beforeEach(async () => {
  minutes = 1;
  await setClock(T0);
  dir = repoWithTickets();
  scratch = mkdtempSync(join(tmpdir(), 'baton-s108-keys-'));
  expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'init'], { stdio: 'ignore' });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
});

/** The laptop's environment for one sync: the recorded facts, the local host, and no CI token
 *  and no BATON_SYNC_TOKEN — only the flag's key can authenticate. `fn` gets the cache's args as
 *  the laptop's own command line parsed them. */
async function onLaptop<T>(
  key: string,
  fn: (transport: (req: Request) => Promise<Response>, args: Omit<SyncArgs, 'log'>) => Promise<T>,
): Promise<T> {
  const facts = join(dir, '.baton', 'facts.json');
  writeFileSync(facts, '[]');
  const saved = { url: process.env.ACTIONS_ID_TOKEN_REQUEST_URL, token: process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, sync: process.env.BATON_SYNC_KEY, bearer: process.env.BATON_SYNC_TOKEN };
  delete process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  delete process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete process.env.BATON_SYNC_TOKEN;
  delete process.env.BATON_SYNC_KEY;
  try {
    // The laptop's command line, parsed as the CLI parses it: the checkout, the local host, the
    // recorded facts and the one flag, and no other credential in the environment.
    const args = parseSyncArgs(['--root', dir, '--url', ORIGIN, '--facts', facts, '--sync-key', key], process.env);
    expect(args).toMatchObject({ root: dir, url: ORIGIN, factsFile: facts, syncKey: key });
    return await fn((req) => hostCall(req), args);
  } finally {
    for (const [k, v] of [['ACTIONS_ID_TOKEN_REQUEST_URL', saved.url], ['ACTIONS_ID_TOKEN_REQUEST_TOKEN', saved.token], ['BATON_SYNC_KEY', saved.sync], ['BATON_SYNC_TOKEN', saved.bearer]] as const) {
      if (v !== undefined) process.env[k] = v;
    }
  }
}

/** One sync from the checkout, signed by `key` alone: its exit code. */
function signedSync(key: string): Promise<number> {
  return onLaptop(key, (transport, args) => syncMain({ ...args, transport, log: () => {} }));
}

/** The first signed call, as the host answered it — the refusal's status and §11 body. */
function firstSignedCall(key: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return onLaptop(key, async (transport) => {
    // The CLI's own signer (the runner's helper, B-88): what `--sync-key` signs with.
    const auth = envAuth({ BATON_KEY_FILE: key });
    const url = `${ORIGIN}/v1/sync/observation`;
    const res = await transport(new Request(url, { method: 'POST', headers: { ...auth('POST', url, '{}', null), 'Content-Type': 'application/json' }, body: '{}' }));
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  });
}

describe('S-BTN-156 a board posted by a sync key', () => {
  it('S-BTN-181: a real sync publishes only from the registered forge repository', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const key = keyPair(scratch, 'roster-sync');
    await addSyncKey(key.publicKey, 'docs');
    const log: string[] = [];
    const sync = () => onLaptop(key.file, (transport, args) => syncMain({ ...args, transport, log: (line) => log.push(line) }));
    const roster = () => rows("SELECT json_extract(value_json, '$.members') AS members, at FROM roster_attestations WHERE repository_id = 'docs'");
    let repoId = 13;
    let userId = 42;
    const forge = vi.fn(async (url: string) => {
      const { pathname } = new URL(url);
      if (pathname === `/repos/${SLUG}`) return Response.json({ id: repoId, owner: { id: 7, login: 'immediately-run' } });
      if (pathname === `/repos/${SLUG}/collaborators`) return Response.json([{ id: userId, permissions: { push: true } }]);
      throw new Error('unexpected forge read');
    });
    vi.stubEnv('GITHUB_TOKEN', 'fixture');
    vi.stubGlobal('fetch', forge);
    try {
      expect(await sync()).toBe(0);
      expect(log.join('\n')).toContain('missing registered forge repository ID');
      expect(forge).not.toHaveBeenCalled();
      expect(await roster()).toEqual([]);
      expect(await headSha()).not.toBe('');
      // The next sync of the same head must publish after the administrator verifies the ID.
      expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', forge_repo_id: '13' })).toMatchObject({ status: 200 });
      expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', forge_repo_id: '91' })).toMatchObject({ status: 400 });
      log.length = 0;
      expect(await sync()).toBe(0);
      expect(await roster()).toEqual([{ members: '["42"]', at: T0 }]);
      await later();
      repoId = 91;
      userId = 99;
      forge.mockClear();
      expect(await sync()).toBe(0);
      expect(log.join('\n')).toContain('forge repository ID mismatch');
      expect(log.join('\n')).toContain('posting the board without a roster refresh');
      expect(forge.mock.calls.map(([url]) => url)).toEqual([`https://api.github.com/repos/${SLUG}`]);
      expect(await roster()).toEqual([{ members: '["42"]', at: T0 }]);
      await setClock(T0 + ROSTER_TTL_MS);
      await withCore((c) => { expect(readRoster(c, 'docs')).toEqual({ state: ROSTER_STALE }); });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('an owner adds a key that posts a board, then revokes it with confirmation', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const key = keyPair(scratch, 'owned-sync');
    const path = '/v1/owner/docs/sync-keys';
    expect(await keyCall(owner, path, { public_key: key.publicKey, role: 'sync' })).toMatchObject({ status: 200, json: { fingerprint: key.fingerprint } });
    expect(await signedSync(key.file)).toBe(0);
    expect(await boardOf()).toEqual([{ id: 'docs:T-1' }]);
    const revoke = `${path}/${encodeURIComponent(key.fingerprint)}/revoke`;
    expect((await keyCall(owner, revoke, {})).json.code).toBe('confirm-required');
    expect((await firstSignedCall(key.file)).status).toBe(200);
    expect((await keyCall(owner, revoke, { confirm: true })).status).toBe(200);
    expect((await firstSignedCall(key.file)).json.code).toBe('unauthenticated');
  });

  it('refuses other arenas, conflicting roles, and non-signing or break-glass principals', async () => {
    const [admin, owner, other, root] = await Promise.all(['admin', 'owner', 'other', 'break-glass'].map((name) => makeKey('ssh-ed25519', name)));
    const api = await makeApiKey();
    await setAdminKeys(admin);
    await setHumanKeys(root);
    for (const [id, keys] of [['docs', [owner.publicKey, api.line]], ['baton', [other.publicKey]]] as const) {
      expect((await keyCall(admin, '/v1/admin/repositories', { id, owner_keys_add: keys })).status).toBe(200);
    }
    const key = keyPair(scratch, 'scoped-sync');
    const body = { public_key: key.publicKey, role: 'sync' };
    const path = '/v1/owner/docs/sync-keys';
    const revoke = `${path}/${encodeURIComponent(key.fingerprint)}/revoke`;
    expect((await keyCall(other, path, body)).json.code).toBe('forbidden');
    expect((await keyCall(root, path, body)).json.code).toBe('unauthenticated');
    expect((await keyCall(owner, path, { ...body, role: 'runner' })).json.code).toBe('invalid-params');
    expect((await keyCall(owner, path, { ...body, role: 'mirror' })).json.code).toBe('invalid-params');
    for (const held of [owner, admin]) {
      expect((await keyCall(owner, path, { ...body, public_key: held.publicKey })).json.code).toBe('conflict');
    }
    expect((await keyCall(owner, path, body)).status).toBe(200);
    expect((await keyCall(other, path, body)).json.code).toBe('forbidden');
    expect((await keyCall(other, `/v1/owner/baton/sync-keys/${encodeURIComponent(key.fingerprint)}/revoke`, { confirm: true })).json.code).toBe('not-found');
    expect((await apiKeyCall(api.key, revoke, { confirm: true })).json.code).toBe('forbidden');
    expect((await apiKeyCall('bmcp_unregistered', revoke, { confirm: true })).json.code).toBe('unauthenticated');
    expect((await firstSignedCall(key.file)).status).toBe(200);
  });

  it('keeps standalone human-only and host break-glass keys out of the sync role', async () => {
    const [admin, owner, root, human] = await Promise.all(['admin', 'owner', 'break-glass', 'human'].map((name) => makeKey('ssh-ed25519', name)));
    await setAdminKeys(admin);
    await setHumanKeys(root);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const signature = await sshsig(root, new TextEncoder().encode(human.publicKey.trim()), 'baton-human-keys@1');
    expect((await keyCall(root, '/v1/human-keys', { public_key: human.publicKey, signature: btoa(String.fromCharCode(...signature)) })).status).toBe(200);

    for (const key of [root, human]) {
      const credential = { public_key: key.publicKey, role: 'sync' };
      expect((await keyCall(owner, '/v1/owner/docs/sync-keys', credential)).json.code).toBe('conflict');
      expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', sync_keys_add: [credential] })).json.code).toBe('conflict');
      expect(await withCore((c) => c.registry.syncKey(key.fingerprint))).toBeNull();
    }
  });

  it('uses the membership approver list for both add and revoke', async () => {
    const [admin, owner, approver] = await Promise.all(['admin', 'owner', 'approver'].map((name) => makeKey('ssh-ed25519', name)));
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey, approver.publicKey] })).status).toBe(200);
    const version = await withCore((c) => c.policies.current('docs')?.version ?? 0);
    const policy = { ...COOPERATIVE, approvers: { ...COOPERATIVE.approvers, members: [`key:${approver.fingerprint}`] } };
    expect((await keyCall(owner, '/v1/owner/docs/policy', { base_version: version, policy }, 'PUT')).status).toBe(200);
    const key = keyPair(scratch, 'approved-sync');
    const path = '/v1/owner/docs/sync-keys';
    const add = { public_key: key.publicKey, role: 'sync' };
    const revoke = `${path}/${encodeURIComponent(key.fingerprint)}/revoke`;
    expect((await keyCall(owner, path, add)).json.code).toBe('forbidden');
    expect((await keyCall(approver, path, add)).status).toBe(200);
    expect((await keyCall(owner, revoke, { confirm: true })).json.code).toBe('forbidden');
    expect((await keyCall(approver, revoke, { confirm: true })).status).toBe(200);
  });

  it('a registered sync key posts the board from a laptop, one flag, no CI and no bearer', async () => {
    const key = keyPair(scratch, 'sync');
    // The registration's own fingerprint is the one ssh-keygen gives the file the CLI signs with:
    // one key, so `repo add --sync-key <the .pub>` registers exactly the key `--sync-key <file>`
    // signs with.
    expect(await addSyncKey(key.publicKey, 'docs')).toBe(key.fingerprint);
    await later();
    const before = await headSha();
    const code = await signedSync(key.file);
    expect(code).toBe(0);
    // The board landed, under the repository the checkout's origin names.
    expect(await boardOf()).toEqual([{ id: `${SLUG.split('/')[1]}:T-1` }]);
    // And the head moved: the board is a reading after the observation the signed run took.
    expect(before).not.toBe(await headSha());
  });

  it('another repository’s key signs this checkout’s sync, and the board lands under that repository', async () => {
    await later();
    const key = keyPair(scratch, 'elsewhere');
    // The key serves `baton`; this checkout is `docs`.
    expect(await addSyncKey(key.publicKey, 'baton')).toBe(key.fingerprint);
    process.env.GITHUB_TOKEN = 't';
    vi.stubGlobal('fetch', githubFake({ '/repos/immediately-run/baton/pulls?state=all': [] }));
    try {
      expect(await signedSync(key.file)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.GITHUB_TOKEN;
    }
    // The sync's credential names the repository it acts for (R-BTN-93): the key says `baton`, so
    // this checkout's tickets land on `baton`'s board and exit 0, with no warning — a key is not
    // checked against the checkout's origin. OIDC cannot do this (the workflow's token names its
    // own repository); it is the design, and the case pins it.
    expect(await boardOf()).toEqual([{ id: 'baton:T-1' }]);
  });

  it('an API-key file passed as --sync-key is refused by name, before any call is made', async () => {
    // R-BTN-159's API key is a runner's credential, and `verifySyncCredential` denies it on the
    // sync's routes: the operator hears why the file is wrong instead of a bearer the server
    // rejects. The file exists and reads as a key to nothing else, so the refusal is by name.
    await later();
    const file = join(scratch, 'apikey');
    writeFileSync(file, `bak_${'0'.repeat(16)}_${'a'.repeat(64)}\n`);
    // The real sync, on the local host: no `transport` of the test's, no call made at all.
    let calls = 0;
    const facts = join(dir, '.baton', 'facts.json');
    writeFileSync(facts, '[]');
    const saved = { url: process.env.ACTIONS_ID_TOKEN_REQUEST_URL, token: process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, sync: process.env.BATON_SYNC_KEY, bearer: process.env.BATON_SYNC_TOKEN };
    delete process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
    delete process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    delete process.env.BATON_SYNC_TOKEN;
    delete process.env.BATON_SYNC_KEY;
    try {
      const args = parseSyncArgs(['--root', dir, '--url', ORIGIN, '--facts', facts, '--sync-key', file], process.env);
      await expect(syncMain({ ...args, transport: (req) => (calls++, hostCall(req)), log: () => {} }))
        .rejects.toThrow(/--sync-key .*apikey: an API key is a runner's credential, not a sync key/);
    } finally {
      for (const [k, v] of [['ACTIONS_ID_TOKEN_REQUEST_URL', saved.url], ['ACTIONS_ID_TOKEN_REQUEST_TOKEN', saved.token], ['BATON_SYNC_KEY', saved.sync], ['BATON_SYNC_TOKEN', saved.bearer]] as const) {
        if (v !== undefined) process.env[k] = v;
      }
    }
    // Nothing was posted, under any credential.
    expect(calls).toBe(0);
    expect(await boardOf()).toEqual([]);
  });

  it('an unregistered key is refused, and no board lands', async () => {
    await later();
    const key = keyPair(scratch, 'stranger');
    const refused = await firstSignedCall(key.file);
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe('unauthenticated');
    expect(await signedSync(key.file)).toBe(1);
    expect(await boardOf()).toEqual([]);
  });

  it('a stored retired key cannot authenticate as a sync key', async () => {
    await later();
    const key = keyPair(scratch, 'mirror');
    await seedRetiredMirrorKey(key, 0);
    const refused = await firstSignedCall(key.file);
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe('unauthenticated');
    expect(await signedSync(key.file)).toBe(1);
    expect(await boardOf()).toEqual([]);
  });
});
