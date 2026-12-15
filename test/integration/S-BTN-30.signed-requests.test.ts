// S-BTN-30 signed requests (BATON_SPEC §15, §11.1 R-BTN-13 as amended; G-BTN-55; R3-1239): a
// runner's request is an RFC 9421 signature whose value is an SSHSIG in the `baton-request`
// namespace, by a registered key of one of the four types. Must hold: a replay within 5 minutes,
// one signed 6 minutes ago and one by a revoked key are refused `unauthenticated`; a request
// signed for the local host and replayed to this one is refused (`@authority`); a commit
// signature presented as a request's is refused (namespace); fresh signed requests by every key
// type pass, with and without a body. Runs on both hosts.
//
// The probe clause is amended by R-BTN-101 (§6.3): a probe reports on any registered instance, so
// a reading outside the instances it was registered with is accepted; a key in another role is
// refused at the probe's route.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  HOST, ORIGIN, call, hbBody, keyCall, register, setAdminKeys, rows, setClock, sha256, signedCall, SSH_KEYS,
  withCore, revokeCredential, seedCredentialIn, seedRunnerGrant,
} from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';
import { runnerAuth } from '../lib/runnerAuth';
import { call as hostCall, config } from '#host';

const T0 = Date.parse('2026-10-15T12:00:00Z');
const NAMES = ['vm-ed', 'vm-p256', 'vm-sk-ed', 'vm-sk-p256'] as const;
const HOLDER = '/v1/runner/branch-holder?repo=immediately-run/docs&branch=main';
const code = async (res: Response) => ((await res.json()) as { code: string }).code;

/** A heartbeat body for test key `name`'s host. */
const keyBeat = async (name: string, secret: string) =>
  hbBody('vm-a', { hostname: name, session_name: `s-${name}`, secret_hash: await sha256(secret) });

beforeEach(async () => {
  await setClock(T0);
});

describe(`S-BTN-30 signed requests (${HOST})`, () => {
  it.each(NAMES)('a fresh request signed by %s passes, with a body and without one', async (name) => {
    const secret = `secret-${name}`;
    const first = await signedCall(name, '/v1/runner/heartbeat', { body: await keyBeat(name, secret) });
    expect(first.res.status, JSON.stringify(await first.res.clone().json())).toBe(200);
    // Without a body: the digest is the empty string's.
    const mode = await signedCall(name, '/v1/runner/mode?repository=docs', { secret });
    expect(mode.res.status).toBe(200);
    const holder = await signedCall(name, HOLDER);
    expect(holder.res.status).toBe(200);
    // The runner is registered under the key's fingerprint, by the one name the key holds.
    expect(await rows('SELECT hostname, credential_id FROM runners')).toEqual([{ hostname: name, credential_id: SSH_KEYS[name].fingerprint }]);
  });

  it('B-69: accepts X-Runner-Secret, not X-Worker-Secret, on heartbeats and reads', async () => {
    const name = 'vm-ed';
    const secret = 'runner-secret';
    const body = await keyBeat(name, secret);
    const heartbeat = '/v1/runner/heartbeat';
    await seedRunnerGrant({ credential_id: SSH_KEYS[name].fingerprint, repository_id: 'docs', capabilities: '["agent-venue"]', granted_by: 'test', granted_at: T0 });
    expect((await signedCall(name, heartbeat, { body })).res.status).toBe(200);
    for (const [path, options] of [[heartbeat, { body }], ['/v1/repositories/docs/board', {}]] as const) {
      expect((await signedCall(name, path, { ...options, secret })).res.status).toBe(200);
      for (const current of [undefined, secret]) {
        const { res } = await signedCall(name, path, { ...options, secret: current, headers: { 'X-Worker-Secret': secret } });
        expect(res.status).toBe(401);
        expect(await res.json()).toMatchObject({ code: 'unauthenticated', message: expect.stringContaining('X-Runner-Secret') });
      }
    }
  });

  it('the seed stored each key by its fingerprint, the public key and nothing else', async () => {
    const got = await rows<{ id: string; kind: string; hostname: string; public_key: string }>(
      `SELECT id, kind, hostname, public_key FROM credentials WHERE kind = 'runner' ORDER BY hostname`);
    expect(got.map((r) => r.hostname)).toEqual([...NAMES].sort());
    for (const r of got) {
      expect(r.id).toBe(SSH_KEYS[r.hostname].fingerprint);
      // The comment (a label for people) is not kept.
      expect(r.public_key).toBe(SSH_KEYS[r.hostname].publicKey.split(' ').slice(0, 2).join(' '));
    }
  });

  it('a request replayed within 5 minutes is refused', async () => {
    const { res, replay } = await signedCall('vm-ed', HOLDER);
    expect(res.status).toBe(200);
    await setClock(T0 + 4 * 60_000);
    const again = await hostCall(replay);
    expect(again.status).toBe(401);
    expect(await code(again)).toBe('unauthenticated');
  });

  it('a request signed 6 minutes ago, or 6 minutes ahead, is refused; 4 minutes either way passes', async () => {
    for (const [offset, want] of [[-360, 401], [360, 401], [-240, 200], [240, 200]] as const) {
      const { res } = await signedCall('vm-p256', HOLDER, { created: T0 / 1000 + offset });
      expect([offset, res.status]).toEqual([offset, want]);
    }
  });

  it('a request by a revoked key is refused, and its runner stops at its next call', async () => {
    const secret = 'secret-revoked';
    expect((await signedCall('vm-sk-ed', '/v1/runner/heartbeat', { body: await keyBeat('vm-sk-ed', secret) })).res.status).toBe(200);
    await revokeCredential(SSH_KEYS['vm-sk-ed'].fingerprint, T0);
    const { res } = await signedCall('vm-sk-ed', '/v1/runner/heartbeat', { secret, body: hbBody('vm-a', { hostname: 'vm-sk-ed', session_name: 's-vm-sk-ed' }) });
    expect(res.status).toBe(401);
    expect(await code(res)).toBe('unauthenticated');
  });

  it('a request signed for the local host and replayed here is refused (@authority)', async () => {
    // The local Baton a runner signed for, and this one: the same path, body and fresh clock.
    const { res } = await signedCall('vm-ed', HOLDER, { authority: '127.0.0.1:8787' });
    expect(res.status).toBe(401);
    expect(await code(res)).toBe('unauthenticated');
    // Sent to another host than this Baton's, it never reaches the core.
    const elsewhere = await signedRequest(SSH_KEYS['vm-ed'], `http://127.0.0.1:8787${HOLDER}`, { created: T0 / 1000 });
    const moved = await call(HOLDER, { headers: elsewhere.headers });
    expect(moved.status).toBe(401);
  });

  it('a commit signature presented as a request signature is refused (namespace)', async () => {
    const { res } = await signedCall('vm-p256', HOLDER, { namespace: 'git' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'unauthenticated', message: expect.stringMatching(/namespace/) });
  });

  it('a heartbeat under another name than the key registered is refused', async () => {
    const { res } = await signedCall('vm-ed', '/v1/runner/heartbeat', { body: await keyBeat('vm-p256', 'x') });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('forbidden');
  });

  it('an unsigned request, a half-signed one and a bearer token under a signature are refused', async () => {
    expect((await call(HOLDER)).status).toBe(401);
    const signed = await signedRequest(SSH_KEYS['vm-ed'], ORIGIN + HOLDER, { created: T0 / 1000 });
    const half = new Headers(signed.headers);
    half.delete('Signature');
    expect((await call(HOLDER, { headers: half })).status).toBe(401);
    // A signature header with a bearer token is judged as a signature: a broken one is refused.
    const mixed = new Headers(signed.headers);
    mixed.set('Signature', 'sig1=:AAAA:');
    mixed.set('Authorization', 'Bearer tok-vm-a');
    expect((await call(HOLDER, { headers: mixed })).status).toBe(401);
  });

  it('the same signed request sent twice at once passes once (round 1, 1-B-2)', async () => {
    const created = T0 / 1000;
    const a = await signedRequest(SSH_KEYS['vm-ed'], ORIGIN + HOLDER, { created, nonce: 'concurrent-nonce-0123456789' });
    const res = await Promise.all([hostCall(a.clone()), hostCall(a.clone()), hostCall(a)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 401, 401]);
  });

  it('a request that fails verification does not use up its nonce', async () => {
    const created = T0 / 1000;
    const nonce = 'unburnt-nonce-0123456789ab';
    // Signed in another namespace: refused, after the front, before the nonce is written.
    expect((await signedCall('vm-p256', HOLDER, { created, nonce, namespace: 'git' })).res.status).toBe(401);
    expect((await signedCall('vm-p256', HOLDER, { created, nonce })).res.status).toBe(200);
  });

  it('a session registered under a bearer token continues under its machine’s key (round 1, 1-A-3)', async () => {
    const { id, secret } = await register('vm-a');
    const key = await makeKey('ecdsa-sha2-nistp256', 'vm-a');
    await withCore(async (c) => {
      const w = runnerAuth({ store: c.store, config: { ...config, BATON_KEYS: JSON.stringify([{ key: key.publicKey, name: 'vm-a', allowed_capabilities: ['agent-venue'] }]) }, now: () => T0 });
      await w.seedKeys();
    });
    const beat = (k: typeof key, body: unknown) => signedRequest(k, `${ORIGIN}/v1/runner/heartbeat`, { created: T0 / 1000, headers: { 'X-Runner-Secret': secret }, body: JSON.stringify(body) });
    const res = await hostCall(await beat(key, hbBody('vm-a')));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await rows('SELECT id, credential_id FROM runners')).toEqual([{ id, credential_id: key.fingerprint }]);
    // Under the key now; the token's call is no longer this session's.
    expect((await call('/v1/runner/mode?repository=docs', { headers: { Authorization: 'Bearer tok-vm-a', 'X-Runner-Secret': secret } })).status).toBe(401);
  });

  it('a session under a key the seed revoked continues under its new key; nothing moves it back, and a token never takes it (round 2, 2-A-3)', async () => {
    const seed = (k: Awaited<ReturnType<typeof makeKey>>) => withCore(async (c) => {
      await runnerAuth({ store: c.store, config: { ...config, BATON_KEYS: JSON.stringify([{ key: k.publicKey, name: 'vm-a', allowed_capabilities: ['agent-venue'] }]) }, now: () => T0 }).seedKeys();
    });
    const beat = async (k: Awaited<ReturnType<typeof makeKey>>, secret: string, body: unknown) =>
      hostCall(await signedRequest(k, `${ORIGIN}/v1/runner/heartbeat`, { created: T0 / 1000, headers: secret ? { 'X-Runner-Secret': secret } : {}, body: JSON.stringify(body) }));
    const old = await makeKey('ssh-ed25519', 'vm-a');
    await seed(old);
    const secret = 'secret-rotated';
    expect((await beat(old, '', hbBody('vm-a', { secret_hash: await sha256(secret) }))).status).toBe(200);
    // The machine's key is replaced: the old one is revoked by the seed.
    const fresh = await makeKey('sk-ecdsa-sha2-nistp256@openssh.com', 'vm-a');
    await seed(fresh);
    const moved = await beat(fresh, secret, hbBody('vm-a'));
    expect(moved.status, JSON.stringify(await moved.clone().json())).toBe(200);
    expect(await rows('SELECT credential_id FROM runners')).toEqual([{ credential_id: fresh.fingerprint }]);
    // The old key is refused outright; the bearer token for that name may not take the session.
    expect((await beat(old, secret, hbBody('vm-a'))).status).toBe(401);
    const back = await call('/v1/runner/heartbeat', { method: 'POST', headers: { Authorization: 'Bearer tok-vm-a', 'X-Runner-Secret': secret, 'Content-Type': 'application/json' }, body: JSON.stringify(hbBody('vm-a')) });
    expect(back.status).toBe(403);
    expect(await rows('SELECT credential_id FROM runners')).toEqual([{ credential_id: fresh.fingerprint }]);
  });

  it('a session never moves between two bearer tokens, even for one name (round 2, 2-A-3)', async () => {
    const { secret } = await register('vm-a');
    await withCore((c) => {
      seedCredentialIn(c.store, { id: 'vm-a-2', hostname: 'vm-a', allowed_capabilities: '["agent-venue"]' });
      return expect(c.runners.heartbeat('vm-a-2', secret, hbBody('vm-a'))).rejects.toMatchObject({ code: 'forbidden' });
    });
    expect(await rows('SELECT credential_id FROM runners')).toEqual([{ credential_id: 'vm-a' }]);
  });

  it('a probe reading for an instance outside its registered list is accepted (R-BTN-101); another role’s key is forbidden', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const probe = await makeKey('ecdsa-sha2-nistp256', 'probe');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/resources', { name: 'github-api', scope: 'service', detail_schema: { type: 'object' } })).status).toBe(200);
    expect((await keyCall(admin, '/v1/admin/probes', { public_key: probe.publicKey, label: 'p', instances: ['neon:main'] })).status).toBe(200);
    const post = async (key: typeof probe, body: unknown) => {
      const created = Math.floor((await withCore((c) => c.now())) / 1000);
      return hostCall(await signedRequest(key, `${ORIGIN}/v1/probe/readings`, { created, body: JSON.stringify(body) }));
    };
    const res = await post(probe, { readings: [{ instance: 'github-api', available: false }, { instance: 'nowhere', available: true }] });
    expect(await res.json()).toEqual({ ok: true, refused: [{ instance: 'nowhere', code: 'not-found' }] });
    expect(await rows('SELECT state FROM instance_states WHERE instance = ?', 'github-api')).toEqual([{ state: 'unavailable' }]);
    // Unsigned, or signed by a key Baton keeps for no instrument: refused before any reading is read.
    expect(await code(await call('/v1/probe/readings', { method: 'POST', body: '{}' }))).toBe('unauthenticated');
    expect(await code(await post(admin, { readings: [{ instance: 'github-api', available: true }] }))).toBe('unauthenticated');
    // A runner key is a key in another role (R-BTN-57).
    expect(await code(await post(SSH_KEYS['vm-ed'], { readings: [{ instance: 'github-api', available: true }] }))).toBe('forbidden');
  });
  it('an admin request signed by a key not in BATON_ADMIN_KEYS is refused unauthenticated (R3-1240)', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const other = await makeKey('ssh-ed25519', 'other');
    await setAdminKeys(admin);
    expect((await keyCall(other, '/v1/admin/login-links', {})).json).toMatchObject({ code: 'unauthenticated' });
    expect((await keyCall(admin, '/v1/admin/login-links', {})).status).toBe(200);
    // The key leaves the secret: refused at its next request.
    await setAdminKeys(other);
    expect((await keyCall(admin, '/v1/admin/login-links', {})).json).toMatchObject({ code: 'unauthenticated' });
  });
});
