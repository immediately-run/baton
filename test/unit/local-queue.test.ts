// local-queue.test.ts — the local host's one-at-a-time rule (BATON_SPEC §3, §3a R-BTN-55;
// S-BTN-31): every request and alarm tick queue behind the one running, which lets another in
// only at `outside`; the store's transactions roll back as transactionSync's do; the HTTP
// server answers as the Worker does; a local start refuses the test bindings.
import { describe, it, expect, inject, beforeEach, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimItem, cutover, hbBody, payload, register, rows, setClock, sha256, syncCall } from '../helpers';
import { current, reset } from '../hosts/local';
import { LocalHost } from '../../src/local/host';
import { RequestQueue } from '../../src/local/queue';
import { MAX_BODY, serve } from '../../src/local/server';
import { openStore } from '../../src/local/store';
import { accessIdentitiesFrom, adminKeysFrom, concreteHost, localConfig, main, SecretFileModeError } from '../../src/local/main';
import { RECOMMENDED_CLIENT, SECURITY_HEADERS, servedClientVersions, VERSIONS_HEADER } from '../../src/core/http';
import { clientVersionsValue } from '../../src/shared/versions.mjs';

const board = inject('board');
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('S-BTN-31: the local fixture starts only on use, shares concurrent startup, and resets between tests', async () => {
  const start = vi.spyOn(LocalHost.prototype, 'start');
  try {
    await reset();
    expect(start).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([current(), current()]);
    expect(first).toBe(second);
    expect(start).toHaveBeenCalledTimes(1);
    await reset();
    expect(start).toHaveBeenCalledTimes(1);
    expect(await current()).not.toBe(first);
    expect(start).toHaveBeenCalledTimes(2);
  } finally {
    start.mockRestore();
  }
});

describe('the request queue', () => {
  it('runs one at a time, in arrival order', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const job = (name: string, ms: number) => q.run(async () => {
      log.push(`${name}+`);
      await later(ms);
      log.push(`${name}-`);
    });
    await Promise.all([job('a', 20), job('b', 1), job('c', 1)]);
    expect(log).toEqual(['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
  });

  it('lets the next one in only while the holder awaits outside, and queues the holder again after', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const a = q.run(async () => {
      log.push('a+');
      await q.outside(async () => {
        await later(20);
        log.push('a: signature checked');
      });
      log.push('a-');
    });
    const b = q.run(async () => {
      log.push('b+');
      await later(5);
      log.push('b-');
    });
    await Promise.all([a, b]);
    expect(log).toEqual(['a+', 'b+', 'b-', 'a: signature checked', 'a-']);
  });

  it('overlapping outside calls by one holder release once and come back once; later runs still run', async () => {
    const q = new RequestQueue();
    const log: string[] = [];
    const a = q.run(async () => {
      log.push('a+');
      await Promise.all([q.outside(() => later(10)), q.outside(() => later(20))]);
      log.push('a-');
    });
    const b = q.run(async () => {
      log.push('b');
    });
    await Promise.all([a, b]);
    expect(log).toEqual(['a+', 'b', 'a-']);
    expect(await q.run(() => 'next')).toBe('next');
  });

  it('refuses outside from code that does not hold the queue, so nothing runs beside the holder', async () => {
    const q = new RequestQueue();
    await expect(q.outside(async () => 1)).rejects.toThrow(/does not hold/);
    const log: string[] = [];
    let stray: Promise<unknown> | null = null;
    const b = q.run(async () => {
      log.push('b+');
      stray = q.outside(async () => 0).catch((e) => e);
      await later(10);
      log.push('b-');
    });
    await b;
    // b's own call is allowed; once b has settled, a late one is refused and takes no slot.
    await stray;
    await expect(q.run(() => q.outside(async () => 'inner'))).resolves.toBe('inner');
    let late: () => Promise<unknown> = async () => null;
    await q.run(() => {
      late = () => q.outside(async () => 'late');
    });
    await expect(late()).rejects.toThrow(/does not hold/);
    expect(log).toEqual(['b+', 'b-']);
    expect(await q.run(() => 'next')).toBe('next');
  });

  it('releases the queue when the holder throws', async () => {
    const q = new RequestQueue();
    await expect(q.run(() => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await q.run(() => 'next')).toBe('next');
  });
});

describe('the local host', () => {
  beforeEach(async () => {
    await setClock(Date.parse('2026-10-13T12:00:00Z'));
    await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
    await cutover();
  });

  it('two concurrent claims for one ticket: one succeeds (S-BTN-1, through the queue)', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const both = await Promise.all([claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9002' }), claimItem('vm-b', b.secret, { ticket_id: 'docs:R3-9002' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await rows(`SELECT count(*) AS n FROM claims WHERE ticket_id = 'docs:R3-9002'`)).toEqual([{ n: 1 }]);
  });

  it('an alarm tick waits for the request in progress', async () => {
    const host = await current();
    const log: string[] = [];
    const held = host.queue.run(async () => {
      log.push('request+');
      await later(20);
      log.push('request-');
    });
    const tick = host.tick().then(() => log.push('alarm'));
    await Promise.all([held, tick]);
    expect(log).toEqual(['request+', 'request-', 'alarm']);
  });

  it('serves the same routes over HTTP, with the security headers', async () => {
    const host = await current();
    const origin = 'http://127.0.0.1';
    const server = serve(host, 'https://baton.immediately.run');
    // B-254 (R-BTN-197): this run's test bindings serve min 0.1.4, so an HTTP client names its
    // version as every served client must; the front's own answer to one that does not is
    // S-BTN-227's.
    const client = { 'Baton-Client': `baton/${RECOMMENDED_CLIENT}` };
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (server.address() as AddressInfo).port;
      const authority = 'BATON.IMMEDIATELY.RUN:443';
      const http = (path: string, { method = 'GET', headers = {}, body }: {
        method?: string; headers?: Record<string, string>; body?: string;
      } = {}) => new Promise<Response>((resolve, reject) => {
        const req = request(`${origin}:${port}${path}`, { method, headers: {
          Host: authority, ...headers, ...(body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(body)) }),
        } }, async (res) => {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of res) chunks.push(chunk);
            resolve(new Response(Buffer.concat(chunks).toString(), { status: res.statusCode, headers: new Headers(res.headers as Record<string, string>) }));
          } catch (e) { reject(e); }
        });
        req.on('error', reject);
        req.end(body);
      });
      const handle = vi.spyOn(host, 'handle');
      const store = host['opts'].store;
      const sql = [vi.spyOn(store, 'exec'), vi.spyOn(store, 'script'), vi.spyOn(store, 'transaction')];
      try {
        const wrongHost = await http('/v1/runner/heartbeat', {
          method: 'POST', body: '{}', headers: {
            ...client, Host: 'foreign.example', 'X-Forwarded-Host': authority, Forwarded: `host="${authority}"`,
          },
        });
        expect(wrongHost.status).toBe(404);
        expect(wrongHost.headers.get(VERSIONS_HEADER)).toBe(clientVersionsValue(servedClientVersions(inject('localConfig'))));
        expect(await wrongHost.json()).toMatchObject({ code: 'not-found' });
        expect(handle).not.toHaveBeenCalled();
        for (const access of sql) expect(access).not.toHaveBeenCalled();
      } finally {
        handle.mockRestore();
        for (const access of sql) access.mockRestore();
      }
      const refused = await http('/v1/runner/heartbeat', { method: 'POST', headers: client, body: '{}' });
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: 'unauthenticated' });
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(refused.headers.get(k)).toBe(v);
      const secret = 'secret-http';
      const ok = await http('/v1/runner/heartbeat', {
        method: 'POST',
        headers: { ...client, Authorization: 'Bearer tok-vm-a', 'Content-Type': 'application/json' },
        body: JSON.stringify(hbBody('vm-a', { secret_hash: await sha256(secret) })),
      });
      expect(ok.status).toBe(200);
      // A target that looks like another authority stays a path, as on the Worker.
      const odd = await http('//x/v1/sync/head', { headers: client });
      expect([odd.status, ((await odd.json()) as { code: string }).code]).toEqual([404, 'not-found']);
      // A body over the limit is refused with the §11 envelope and the security headers.
      const big = await http('/v1/runner/heartbeat', { method: 'POST', headers: client, body: 'x'.repeat(MAX_BODY + 1) }).catch(() => null);
      expect(big).not.toBeNull();
      if (big) {
        expect(big.status).toBe(400);
        expect(await big.json()).toEqual({ ok: false, code: 'invalid-params', message: `the body is larger than ${MAX_BODY} bytes`,
          class: 'invalid', reason: 'invalid-params' });
        expect(big.headers.get(VERSIONS_HEADER)).toBe(clientVersionsValue(servedClientVersions(inject('localConfig'))));
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(big.headers.get(k)).toBe(v);
      }
      expect(await ok.json()).toMatchObject({ runner_id: 1, mode: { docs: 'cut-over' } });
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe('the local store', () => {
  it('reads an integer past 2^53 as the nearest number, as the Durable Object does, never a throw', () => {
    const { store } = openStore(':memory:');
    expect(store.exec('SELECT 9007199254740993 AS v').one()).toEqual({ v: 9007199254740992 });
    expect(store.exec('SELECT ? AS v, ? AS w', 2 ** 60, 7).one()).toEqual({ v: 2 ** 60, w: 7 });
  });

  it('holds a database file exclusively: a second open fails clearly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-store-'));
    const file = join(dir, 'baton.db');
    try {
      const first = openStore(file);
      first.store.script('CREATE TABLE t (x INTEGER)');
      expect(() => openStore(file)).toThrow(/in use by another Baton/);
      first.db.close();
      expect(() => openStore(file).db.close()).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls a failed transaction back, nested ones included, as transactionSync does', () => {
    const { store } = openStore(':memory:');
    store.script('CREATE TABLE t (x INTEGER); CREATE TABLE u (y INTEGER)');
    store.transaction(() => {
      store.exec('INSERT INTO t VALUES (1)');
      expect(() => store.transaction(() => {
        store.exec('INSERT INTO t VALUES (2)');
        throw new Error('inner');
      })).toThrow('inner');
    });
    expect(store.exec('SELECT x FROM t').toArray()).toEqual([{ x: 1 }]);
    expect(() => store.exec('SELECT x FROM t').one()).not.toThrow();
    expect(() => store.exec('SELECT x FROM u').one()).toThrow();
  });
});

describe('a local start', () => {
  it('needs --origin where the address clients use cannot be derived', async () => {
    await expect(main(['--db', ':memory:', '--port', '0'])).rejects.toThrow(/--origin is required/);
    expect(['127.0.0.1', '::1', 'localhost', '10.0.0.2'].map(concreteHost)).toEqual([true, true, true, true]);
    expect(concreteHost('fe80::1%eth0')).toBe(false);
  });

  it('S-BTN-125: a non-loopback bind requires an explicit HTTPS origin before opening the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-bind-'));
    const db = join(dir, 'database');
    try {
      for (const host of ['0.0.0.0', '0', '::', '::0', '0:0::0', '[::1]', 'example.test', '127.1', '10.0.0.2', '2001:db8::1']) {
        const args = ['--db', db, '--host', host];
        await expect(main(args)).rejects.toThrow(/HTTPS --origin is required/);
        await expect(main([...args, '--origin', 'http://localhost:8787'])).rejects.toThrow(/HTTPS --origin is required/);
      }
      // Stop after argument validation, without opening a socket or database.
      const args = ['--db', db, '--config', join(dir, 'missing')];
      await expect(main([...args, '--host', '0.0.0.0', '--origin', 'https://baton.example.test'])).rejects.toThrow('ENOENT');
      for (const host of ['localhost', '127.0.0.2', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']) {
        await expect(main([...args, '--host', host])).rejects.toThrow('ENOENT');
      }
      expect(existsSync(db)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an --origin that is not an origin', async () => {
    for (const origin of ['baton.local', 'http://x/base', 'ftp//x']) {
      await expect(main(['--db', ':memory:', '--origin', origin])).rejects.toThrow(/must be an origin/);
    }
  });

  it.each(['--forge-secrets', '--github-app-key'])('S-BTN-56: refuses unsafe %s files before opening the database', async (option) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-forge-fixture-'));
    const secret = join(dir, 'fixture');
    const db = join(dir, 'database');
    try {
      writeFileSync(secret, 'test fixture');
      for (const mode of [0o640, 0o604, 0o620, 0o602]) {
        chmodSync(secret, mode);
        await expect(main(['--db', db, option, secret])).rejects.toThrow(SecretFileModeError);
      }
      chmodSync(secret, 0o600);
      chmodSync(dir, 0o720);
      await expect(main(['--db', db, option, secret])).rejects.toThrow(/secret directory/);
      expect(existsSync(db)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a malformed --cursor-key before opening the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-cursor-fixture-'));
    const secret = join(dir, 'cursor');
    const db = join(dir, 'database');
    try {
      writeFileSync(secret, 'invalid-key-fixture\n', { mode: 0o600 });
      await expect(main(['--db', db, '--cursor-key', secret])).rejects.toThrow(/^CursorKey must be 64 lowercase hex characters$/);
      expect(existsSync(db)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts the retired --signing-key option at argument parsing (B-160, S-BTN-31)', async () => {
    await expect(main(['--db', ':memory:', '--signing-key', '/unused/key.jwk', '--port', '0']))
      .rejects.toThrow(/--origin is required/);
  });

  it('refuses the test bindings and non-string values', () => {
    expect(() => localConfig({ BATON_TEST_BINDINGS: 'true' }, 'http://127.0.0.1:8787')).toThrow(/test bindings/);
    expect(() => localConfig({ TEST_OIDC_JWKS: '{}' }, 'http://127.0.0.1:8787')).toThrow(/test bindings/);
    expect(() => localConfig({ TOKEN_HASHES: {} }, 'http://127.0.0.1:8787')).toThrow(/string/);
    const c = localConfig({ OWNER_EMAILS: 'a@example.com', BATON_HUMAN_KEY: 'hardware' }, 'http://127.0.0.1:8787');
    expect(c.BATON_HUMAN_KEY).toBe('hardware');
    expect(c).toMatchObject({ BATON_ORIGIN: 'http://127.0.0.1:8787', OWNER_EMAILS: 'a@example.com' });
    expect(c.BATON_TEST_BINDINGS).toBeUndefined();
  });
});

describe('--admin-keys (R-BTN-57; round 3, 3-A-4)', () => {
  it('is read on every call: a key taken out of the file is no administrator at the next request', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-admin-keys-'));
    try {
      const file = join(dir, 'admins');
      const a = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq4c1kq3OcHmu0dQ1xI8j1bnvJmK2xLqPq0T8cQ3pLs a';
      writeFileSync(file, `${a}\n`);
      const keys = adminKeysFrom(file);
      expect(keys.list()).toHaveLength(1);
      writeFileSync(file, '');
      expect(keys.list()).toEqual([]);
      rmSync(file);
      expect(keys.list()).toEqual([]); // unreadable: no administrator
      expect(adminKeysFrom(undefined).list()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('S-BTN-308: re-reads the local Access binding file and refuses an unreadable one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-access-identities-'));
  try {
    const path = join(dir, 'identities');
    const line = 'admin@example.com bak_0123456789abcdef';
    const bindings = accessIdentitiesFrom(path);
    writeFileSync(path, line);
    expect(bindings.read()).toBe(line);
    writeFileSync(path, '');
    expect(bindings.read()).toBe('');
    rmSync(path);
    expect(() => bindings.read()).toThrow(/could not be read/);
    expect(accessIdentitiesFrom(undefined).read()).toBe('');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
