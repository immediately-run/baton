import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { appManifest, exchangeManifest } from '../../cli/githubApp.mjs';
import { hashPrefix, secretSink } from '../../cli/secretSink.mjs';
import { send } from '../../src/client/send.mjs';
import { deliverySignature, verifyDelivery, webhookRotation } from '../../src/core/webhook';
import { LocalHost } from '../../src/local/host';
import { openStore } from '../../src/local/store';
import { BatonApi, envAuth } from '../../src/runner/api';
import { hbBody } from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';

const exec = promisify(execFile);
const appId = 123;
const pem = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
const adminRead = { method: 'GET', path: '/v1/admin/repositories' };

it('S-BTN-460 prints the consent route but not the owner seed for a seeded owner change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'baton-owner-warning-'));
  const key = join(dir, 'owner');
  const seed = join(dir, 'seed.json');
  const sinkDir = join(dir, 'secrets');
  const unconsented = [{ dependent: 'demo', target: 'other', tickets: { count: 1, ids: ['demo:A'] } }];
  const server = createHttpServer();
  try {
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    const publicKey = (await readFile(`${key}.pub`, 'utf8')).trim();
    await writeFile(seed, '{}', { mode: 0o600 });
    server.on('request', (req, res) => {
      res.writeHead(req.method === 'POST' && req.url === '/v1/owner/demo/owners' ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, owner_keys: [publicKey], unconsented }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test port not allocated');
    const { stdout, stderr } = await exec(process.execPath, ['cli/baton.mjs', 'owner', '--dev', '-i', key, '--url',
      `http://127.0.0.1:${address.port}`, 'owners', 'demo', '--add', `${key}.pub`, '--seed-file', seed], {
      env: { ...process.env, BATON_SECRET_DIR: sinkDir, BATON_HOME: '', HOME: dir }, timeout: 15_000,
    });
    expect(stderr).toContain('1 dependent ticket(s)');
    expect(stderr).toContain('POST /v1/owner/other/dependency-consents {repository: "demo", confirm: true}');
    expect(JSON.parse(stdout)).toEqual({ ok: true, unconsented });
    expect(JSON.parse(await readFile(seed, 'utf8'))).toEqual({ demo: [publicKey] });
  } finally {
    if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    await rm(dir, { recursive: true, force: true });
  }
});

it('S-BTN-339 rotates local administrator, runner, webhook and seeded owner keys without logging values', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'baton-rotation-'));
  const sinkDir = join(dir, 'secrets');
  const env = { ...process.env, BATON_SECRET_DIR: sinkDir, BATON_HOME: '', HOME: dir, GITHUB_TOKEN: 'synthetic-sync-token' };
  const sink = secretSink(env);
  const paths = Object.fromEntries(['admin', 'nextAdmin', 'owner', 'nextOwner', 'runner', 'nextRunner', 'sync'].map((name) => [name, join(dir, name)]));
  const run = async (...args: string[]) => (await exec(process.execPath, ['cli/baton.mjs', ...args], { env, timeout: 15_000 })).stdout;
  const portServer = createServer().listen(0, '127.0.0.1');
  await once(portServer, 'listening');
  const address = portServer.address();
  if (!address || typeof address === 'string') throw new Error('test port not allocated');
  const { port } = address;
  await new Promise<void>((resolve) => portServer.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const config = join(dir, 'config.json');
  const seed = join(dir, 'owner-seed.json');
  type Server = ReturnType<typeof spawn>;
  let server: Server | undefined;
  const start = async (database: string) => {
    server = spawn(process.execPath, ['scripts/start-local.mjs', '--db', join(dir, database), '--port', String(port), '--config', config, '--secret-dir', sinkDir], { stdio: ['ignore', 'pipe', 'pipe'] });
    const proc = server;
    await new Promise<void>((resolve, reject) => {
      let output = '';
      proc.stderr!.on('data', (data) => { output += data; });
      proc.once('exit', (code) => reject(new Error(`local server exited: ${code} ${output}`)));
      proc.stdout!.on('data', (data) => { if (data.toString().includes('baton: serving')) resolve(); });
    });
  };
  const stop = async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const closed = once(server, 'exit');
    server.kill('SIGTERM');
    await closed;
    server = undefined;
  };
  const pub = async (name: string) => (await readFile(`${paths[name]}.pub`, 'utf8')).trim();
  const ping = async (secret: string) => fetch(`${origin}/v1/github/webhook`, { method: 'POST', body: '{}', headers: {
    'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': await deliverySignature(secret, new TextEncoder().encode('{}')),
  } }).then(({ status }) => status);
  try {
    for (const path of Object.values(paths)) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path]);
    const ownerLine = await pub('owner');
    const configValue = { BATON_REPOSITORIES: JSON.stringify(['demo', 'other'].map((id, index) => ({ id, github: `example/${id}`, default_branch: 'main',
      forge_repo_id: String(index + 1),
      sync_workflow: '.github/workflows/sync.yml', ci_identity: { kind: 'github-actions' }, owner_keys: [ownerLine] }))) };
    await writeFile(config, JSON.stringify(configValue), { mode: 0o600 });
    await writeFile(seed, '{}', { mode: 0o600 });
    await run('admin', '--dev', '-i', paths.admin, '--url', origin, 'keys', 'set', '--file', `${paths.admin}.pub`);
    const adminFile = join(sinkDir, 'BATON_ADMIN_KEYS');
    const original = await readFile(adminFile, 'utf8');
    const truncated = join(dir, 'truncated.pub');
    const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519')]);
    await writeFile(truncated, `ssh-ed25519 ${blob.toString('base64')}\n`);
    await expect(run('admin', '--dev', '-i', paths.admin, '--url', origin, 'keys', 'set', '--file', truncated)).rejects.toThrow('invalid SSH or Baton API public key');
    expect(await readFile(adminFile, 'utf8')).toBe(original);
    const current = 'synthetic-webhook-old';
    const next = 'synthetic-webhook-new';
    await sink.exclusive(() => sink.write({ BATON_GITHUB_WEBHOOK_SECRET: current }));
    await start('active.db');
    const forge = join(dir, 'forge.json');
    await writeFile(forge, JSON.stringify({ demo: { forge: 'github', webhook: 'synthetic-forge-token' } }), { mode: 0o600 });
    await run('admin', '--dev', '-i', paths.admin, '--url', origin, 'forge-secrets', 'set', '--file', forge);
    const inventory = await run('secrets', 'list');
    expect(inventory).toMatch(/BATON_ADMIN_KEYS\t[^\n]+\tfile\t[a-f0-9]{16}\t\d{4}-/);
    expect(inventory).toContain('BATON_FORGE_SECRETS');
    expect(inventory).not.toContain('synthetic-');
    expect((await stat(join(sinkDir, 'BATON_FORGE_SECRETS'))).mode & 0o777).toBe(0o600);
    const host = await run('secrets', 'list', '--host', '--admin-keys', paths.admin, '--owner-key', paths.owner, '--runner-key', paths.runner, '--sync-key', paths.sync);
    for (const name of ['BATON_ADMIN_KEY', 'BATON_OWNER_KEY', 'BATON_KEY_FILE', 'BATON_SYNC_KEY', 'GITHUB_TOKEN']) expect(host).toContain(name);
    expect(host).not.toContain('synthetic-sync-token');
    await run('admin', '--dev', '-i', paths.admin, '--url', origin, 'keys', 'rotate', '--file', `${paths.admin}.pub`, '--new-key', paths.nextAdmin);
    expect((await send(origin, adminRead, paths.nextAdmin)).status).toBe(200);
    expect((await send(origin, adminRead, paths.admin)).status).toBe(401);
    const owner = (key: string, ...args: string[]) => run('owner', '--dev', '-i', key, '--url', origin, ...args);
    const before = JSON.parse(await owner(paths.owner, 'grant', 'demo', '--key', `${paths.runner}.pub`, '--hostname', 'demo-runner', '--label', 'work', '--capabilities', 'llm-call', '--max-claims', '2', '--deliver-interactions'));
    const link = join(dir, 'runner-active');
    await symlink(paths.runner, link);
    const runner = new BatonApi({ url: origin, transport: fetch, auth: envAuth({ BATON_KEY_FILE: link }) });
    const runnerSecret = 'synthetic-runner-session-secret';
    const heartbeat = hbBody('vm-a', { hostname: 'demo-runner', courses: [],
      secret_hash: createHash('sha256').update(runnerSecret).digest('hex') });
    await runner.heartbeat(heartbeat);
    runner.setSecret(runnerSecret);
    const replace = ['grant', 'demo', '--replace', before.fingerprint, '--key', `${paths.nextRunner}.pub`, '--runner-key-file', link, '--new-runner-key'];
    await expect(owner(paths.owner, ...replace, paths.runner)).rejects.toThrow('matching --key');
    await runner.heartbeat(heartbeat);
    const rotated = JSON.parse(await owner(paths.owner, ...replace, paths.nextRunner));
    await runner.heartbeat(heartbeat);
    const refused = await send(origin, { method: 'POST', path: '/v1/runner/heartbeat', body: heartbeat, runnerSecret }, paths.runner);
    expect([401, 403]).toContain(refused.status);
    expect(rotated.after).toEqual(before.after);
    expect(rotated.fingerprint).not.toBe(before.fingerprint);
    const grants = { method: 'GET', path: '/v1/owner/demo/grants' };
    expect((await send(origin, grants, paths.owner)).json).toMatchObject({ grants: [expect.objectContaining({ credential_id: rotated.fingerprint })] });
    await owner(paths.owner, 'owners', 'demo', '--add', `${paths.nextOwner}.pub`, '--seed-file', seed);
    const oldOwner = execFileSync('ssh-keygen', ['-lf', `${paths.owner}.pub`], { encoding: 'utf8' }).split(' ')[1];
    await owner(paths.nextOwner, 'owners', 'demo', '--remove', oldOwner, '--yes', '--seed-file', seed);
    const stale = join(dir, 'stale.json');
    await writeFile(stale, '{}', { mode: 0o600 });
    const otherGrants = { method: 'GET', path: '/v1/owner/other/grants' };
    await expect(owner(paths.owner, 'owners', 'other', '--add', `${paths.nextOwner}.pub`, '--seed-file', stale)).rejects.toThrow('--seed-file is stale');
    expect((await send(origin, otherGrants, paths.nextOwner)).status).toBe(403);
    await owner(paths.owner, 'owners', 'other', '--add', `${paths.nextOwner}.pub`, '--seed-file', seed);
    await owner(paths.nextOwner, 'owners', 'other', '--remove', oldOwner, '--yes', '--seed-file', seed);
    expect(JSON.parse(await readFile(join(sinkDir, 'BATON_OWNER_SEED'), 'utf8')).demo).toEqual([(await pub('nextOwner')).split(' ').slice(0, 2).join(' ')]);
    const later = 'synthetic-webhook-later';
    const [appKey, currentFile, nextFile, laterFile, preload, receipt] = ['app.pem', 'hook-old', 'hook-new', 'hook-later', 'fake-github.mjs', 'receipt'].map((name) => join(dir, name));
    for (const [file, value] of [[appKey, pem()], [currentFile, current], [nextFile, next], [laterFile, later]]) await writeFile(file, value, { mode: 0o600 });
    const hook = `${origin}/v1/github/webhook`;
    await writeFile(preload, `
      import assert from 'node:assert/strict';
      import { createHmac } from 'node:crypto';
      import { existsSync, readFileSync, writeFileSync } from 'node:fs';
      const request = fetch;
      // Only the CLI is ahead. The verifier runs in a separate process.
      const localNow = Date.now;
      Date.now = () => localNow() + 30_000;
      const hook = ${JSON.stringify(hook)};
      const receipt = ${JSON.stringify(receipt)};
      const secrets = ${JSON.stringify([current, next, later])};
      let probes = 0;
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url === hook && ++probes === 2 && process.env.INTERRUPT_STAGING === '1') throw new Error('simulated lost staging probe');
        if (url.startsWith(${JSON.stringify(origin)} + '/')) return request(input, init);
        assert.equal(url, 'https://api.github.com/app/hook/config');
        assert.match(init.headers.Authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
        if (init.method !== 'PATCH') return Response.json({ url: hook });
        const active = existsSync(receipt) ? Number(readFileSync(receipt, 'utf8')) : 0;
        const replacement = secrets.indexOf(JSON.parse(init.body).secret);
        assert.ok(replacement > 0);
        for (const secret of [secrets[active], secrets[replacement]]) {
          const signature = 'sha256=' + createHmac('sha256', secret).update('{}').digest('hex');
          assert.equal((await request(hook, { method: 'POST', body: '{}', headers: {
            'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': signature } })).status, 204);
        }
        writeFileSync(receipt, String(replacement));
        if (process.env.INTERRUPT_CUTOVER === '1') throw new Error('simulated lost response after update');
        return Response.json({});
      };
    `);
    const rotate = ({ key = paths.nextAdmin, from = currentFile, to = nextFile, interrupt = false, interruptStaging = false } = {}) => exec(process.execPath, ['--import', preload, 'cli/baton.mjs',
      'admin', '--dev', '-i', key, '--url', origin, 'webhook-secret', 'rotate', '--app-id', String(appId), '--app-key', appKey,
      '--current-file', from, '--file', to], { env: { ...env, INTERRUPT_CUTOVER: interrupt ? '1' : '0', INTERRUPT_STAGING: interruptStaging ? '1' : '0' }, timeout: 15_000 });
    await expect(rotate({ key: paths.admin })).rejects.toThrow('did not confirm administrator access');
    await expect(stat(receipt)).rejects.toMatchObject({ code: 'ENOENT' });
    const beforeStage = Date.now();
    await expect(rotate({ interruptStaging: true })).rejects.toThrow('this attempt did not change GitHub, but staging may remain');
    const afterStage = Date.now();
    await expect(stat(receipt)).rejects.toMatchObject({ code: 'ENOENT' });
    const binding = join(sinkDir, 'BATON_GITHUB_WEBHOOK_SECRET');
    const staged = await readFile(binding, 'utf8');
    const stage = webhookRotation(staged);
    if (!stage || stage === 'invalid' || stage.until !== null) throw new Error('expected a staged rotation');
    expect(stage.pendingUntil).toBeGreaterThanOrEqual(beforeStage + 86_400_000);
    expect(stage.pendingUntil).toBeLessThanOrEqual(afterStage + 86_400_000);
    await expect(rotate({ interrupt: true })).rejects.toThrow('webhook cutover not confirmed');
    expect(await readFile(receipt, 'utf8')).toBe('1');
    expect(await readFile(binding, 'utf8')).toBe(staged);
    await expect(rotate({ to: laterFile })).rejects.toThrow('did not verify the webhook key');
    await expect(rotate({ from: nextFile, to: laterFile })).rejects.toThrow('did not confirm the current webhook verifier');
    expect(await readFile(binding, 'utf8')).toBe(staged);
    expect(await ping(current)).toBe(204);
    expect(await ping(next)).toBe(204);
    // Retry near the original cutoff: successful finalization must not extend old-key validity.
    const nearCutoff = Date.now() + 120_000;
    await sink.exclusive(() => sink.write({ BATON_GITHUB_WEBHOOK_SECRET: staged.replace(`"pendingUntil":${stage.pendingUntil}`, `"pendingUntil":${nearCutoff}`) }));
    expect((await rotate()).stdout.trim()).toBe('ok');
    const overlap = await readFile(binding, 'utf8');
    expect(webhookRotation(overlap)).toMatchObject({ until: nearCutoff });
    await expect(rotate({ to: laterFile })).rejects.toThrow('webhook overlap is still active');
    await expect(rotate({ from: nextFile, to: laterFile })).rejects.toThrow('webhook overlap is still active');
    expect(await readFile(binding, 'utf8')).toBe(overlap);
    expect(await readFile(receipt, 'utf8')).toBe('1');
    expect(await ping(current)).toBe(204);
    expect(await ping(next)).toBe(204);
    expect(await ping(later)).toBe(401);
    // Move the deadline into the past without waiting five minutes on the test host.
    const expired = overlap.replace(/"until":\d+/, '"until":0');
    expect(expired).not.toBe(overlap);
    await sink.exclusive(() => sink.write({ BATON_GITHUB_WEBHOOK_SECRET: expired }));
    expect(await ping(current)).toBe(401);
    expect(await ping(next)).toBe(204);
    const beforeFinalRotation = Date.now();
    expect((await rotate({ from: nextFile, to: laterFile })).stdout.trim()).toBe('ok');
    const afterFinalRotation = Date.now();
    const finalized = webhookRotation(await readFile(binding, 'utf8'));
    if (!finalized || finalized === 'invalid' || finalized.until === null) throw new Error('expected a finalized rotation');
    expect(finalized.until).toBeGreaterThanOrEqual(beforeFinalRotation + 300_000);
    expect(finalized.until).toBeLessThanOrEqual(afterFinalRotation + 300_000);
    expect(await readFile(receipt, 'utf8')).toBe('2');
    expect(await ping(next)).toBe(204);
    expect(await ping(later)).toBe(204);
    await stop();
    await start('rebuilt.db');
    expect((await send(origin, grants, paths.nextOwner)).status).toBe(200);
    expect((await send(origin, grants, paths.owner)).status).toBe(401);
    expect((await send(origin, otherGrants, paths.nextOwner)).status).toBe(200);
    expect((await send(origin, otherGrants, paths.owner)).status).toBe(401);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

it('S-BTN-339 expires the old verifier at the staged cutoff and raises one condition until repaired', async () => {
  const origin = 'http://127.0.0.1';
  const current = 'synthetic-old';
  const alternate = 'synthetic-replacement';
  const cutoff = Date.parse('2026-12-07T12:00:00Z');
  const staged = (pendingUntil?: number) => `baton-rotation-v1:${JSON.stringify({ current, alternate, until: null, pendingUntil })}`;
  const ping = async (secret: string) => new Request(`${origin}/v1/github/webhook`, {
    method: 'POST', body: '{}', headers: { 'X-GitHub-Event': 'ping',
      'X-Hub-Signature-256': await deliverySignature(secret, new TextEncoder().encode('{}')) },
  });
  let binding = current;
  const { store, db } = openStore(':memory:');
  const admin = await makeKey('ssh-ed25519', 'rotation-admin');
  const host = new LocalHost({ store, alarm: 'manual', webhookSecret: () => binding,
    adminKeys: { list: () => [admin.publicKey] }, config: {
    BATON_ORIGIN: origin, OIDC_ISSUER: '', OIDC_JWKS_URL: '', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', OWNER_EMAILS: '',
    BATON_REPOSITORIES: JSON.stringify([{ id: 'ops', github: 'example/ops', forge: 'github', default_branch: 'main',
      sync_workflow: '.github/workflows/sync.yml' }]),
  } });
  const conditions = () => host.core.conditions.openEntries().filter((c) => c.type === 'baton.webhook-rotation-expired');
  try {
    await host.start();
    expect((await host.handle(await signedRequest(admin, `${origin}${adminRead.path}`, {}))).status).toBe(200);
    let now = cutoff - 1;
    host.core.now = () => now;
    binding = staged(cutoff);
    await expect(verifyDelivery(await ping(current), binding, now)).resolves.toMatchObject({ body: expect.any(Uint8Array) });
    await expect(verifyDelivery(await ping(alternate), binding, now)).resolves.toMatchObject({ body: expect.any(Uint8Array) });
    await host.tick();
    expect(conditions()).toEqual([]);
    now = cutoff;
    await expect(verifyDelivery(await ping(current), binding, now)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(verifyDelivery(await ping(alternate), binding, now)).resolves.toMatchObject({ body: expect.any(Uint8Array) });
    await expect(verifyDelivery(await ping(current), staged(), now)).rejects.toMatchObject({ code: 'unauthenticated' });
    await host.tick();
    await host.tick();
    expect(conditions()).toEqual([expect.objectContaining({ disposition: 'notify', raised_at: cutoff })]);
    binding = alternate;
    await host.tick();
    expect(conditions()).toEqual([]);
  } finally {
    await host.stop();
    db.close();
  }
});

it('S-BTN-339 inventories the legacy local-home admin file, host keys and sync token from outside a checkout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'baton-legacy-inventory-'));
  try {
    const paths = ['admin', 'owner', 'sync', 'runner'].map((role) => join(dir, `baton_${role}`));
    for (const path of paths) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path]);
    const [admin, owner, sync, runner] = paths;
    const token = 'synthetic-local-home-sync-token';
    const env = { ...process.env, BATON_SECRET_DIR: '', BATON_WRANGLER_CONFIG: '', GITHUB_TOKEN: token, BATON_KEY_FILE: runner };
    const list = async (...args: string[]) => (await exec(process.execPath, [resolve('cli/baton.mjs'), 'secrets', 'list', ...args], { cwd: dir, env })).stdout;
    const deployment = await list('--admin-keys', `${admin}.pub`);
    expect(deployment).toMatch(/BATON_ADMIN_KEYS\t[^\n]+\tfile\t[a-f0-9]{16}\tunknown/);
    const host = await list('--host', '--admin-keys', `${admin}.pub`, '--owner-key', `${owner}.pub`, '--sync-key', sync);
    for (const name of ['BATON_ADMIN_KEY', 'BATON_OWNER_KEY', 'BATON_SYNC_KEY', 'BATON_KEY_FILE']) {
      expect(host).toMatch(new RegExp(`${name}\\t[^\\n]+\\tfile\\tSHA256:`));
    }
    expect(host).toMatch(/GITHUB_TOKEN\t[^\n]+\tenvironment\t[a-f0-9]{16}\tunknown/);
    for (const path of paths) expect(deployment + host).not.toContain((await readFile(`${path}.pub`, 'utf8')).split(' ')[1]);
    expect(deployment + host).not.toContain(token);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('S-BTN-339 validates GitHub manifest exchange before a sink write', async () => {
  const manifest = appManifest('https://baton.example', 'http://127.0.0.1:1234/callback', 'Test App');
  const key = pem();
  const app = { id: appId, slug: 'test-app', public: false, owner: { login: 'example' }, events: manifest.default_events,
    permissions: manifest.default_permissions, pem: key, webhook_secret: 'synthetic-secret' };
  const request: typeof fetch = async (url) => Response.json(String(url).endsWith('/conversions') ? app : { url: manifest.hook_attributes.url });
  expect((await exchangeManifest('fake', 'example', manifest, request)).install).toBe('https://github.com/apps/test-app/installations/new');
  await expect(exchangeManifest('fake', 'another-org', manifest, request)).rejects.toThrow('inspect or delete');
});

it('S-BTN-339 inventories only the selected runner credential without printing its value', async () => {
  const key = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
  const token = 'synthetic-legacy-runner-token';
  const list = async (env: NodeJS.ProcessEnv) => (await exec(process.execPath,
    ['cli/baton.mjs', 'secrets', 'list', '--host'], { env })).stdout;
  const legacy = await list({ BATON_TOKEN: token });
  expect(legacy).toContain(`BATON_TOKEN\trunner\tenvironment\t${hashPrefix(token)}\tunknown`);
  const bearer = await list({ BATON_KEY: ` ${key}\n`, BATON_TOKEN: token });
  expect(bearer).toContain(`BATON_KEY\trunner\tenvironment\t${hashPrefix(key)}\tunknown`);
  expect(bearer).not.toContain('BATON_TOKEN');
  const file = await list({ BATON_KEY_FILE: '/not-readable-by-inventory', BATON_KEY: key, BATON_TOKEN: token });
  expect(file).toContain('BATON_KEY_FILE\trunner\tfile\tunknown');
  expect(file).not.toContain('\nBATON_KEY\t');
  expect(file).not.toContain('BATON_TOKEN');
  expect(legacy + bearer + file).not.toContain(token);
  expect(legacy + bearer + file).not.toContain(key);
});
