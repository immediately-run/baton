import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { appManifest, exchangeManifest } from '../../cli/githubApp.mjs';
import { secretSink } from '../../cli/secretSink.mjs';
import { send } from '../../src/client/send.mjs';
import { deliverySignature } from '../../src/core/webhook';
import { BatonApi, envAuth } from '../../src/runner/api';
import { hbBody } from '../helpers';

const exec = promisify(execFile);
const appId = 123;
const pem = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
const adminRead = { method: 'GET', path: '/v1/admin/repositories' };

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
    const configValue = { BATON_REPOSITORIES: JSON.stringify(['demo', 'other'].map((id) => ({ id, github: `example/${id}`, default_branch: 'main',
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
    const [appKey, currentFile, nextFile, preload, receipt] = ['app.pem', 'hook-old', 'hook-new', 'fake-github.mjs', 'receipt'].map((name) => join(dir, name));
    for (const [file, value] of [[appKey, pem()], [currentFile, current], [nextFile, next]]) await writeFile(file, value, { mode: 0o600 });
    const hook = `${origin}/v1/github/webhook`;
    await writeFile(preload, `
      import assert from 'node:assert/strict';
      import { createHmac } from 'node:crypto';
      import { writeFileSync } from 'node:fs';
      import { setTestClock } from ${JSON.stringify(pathToFileURL(resolve('src/shared/baton.mjs')).href)};
      const request = fetch;
      const hook = ${JSON.stringify(hook)};
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.startsWith(${JSON.stringify(origin)} + '/')) return request(input, init);
        assert.equal(url, 'https://api.github.com/app/hook/config');
        assert.match(init.headers.Authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
        if (init.method !== 'PATCH') return Response.json({ url: hook });
        assert.deepEqual(JSON.parse(init.body), { secret: ${JSON.stringify(next)} });
        for (const secret of ${JSON.stringify([current, next])}) {
          const signature = 'sha256=' + createHmac('sha256', secret).update('{}').digest('hex');
          assert.equal((await request(hook, { method: 'POST', body: '{}', headers: {
            'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': signature } })).status, 204);
        }
        writeFileSync(${JSON.stringify(receipt)}, 'patched');
        if (process.env.EXPIRE_OVERLAP === '1') setTestClock(() => Date.now() - 6 * 60_000);
        return Response.json({});
      };
    `);
    const rotate = (key = paths.nextAdmin, expire = false) => exec(process.execPath, ['--import', preload, 'cli/baton.mjs',
      'admin', '--dev', '-i', key, '--url', origin, 'webhook-secret', 'rotate', '--app-id', String(appId), '--app-key', appKey,
      '--current-file', currentFile, '--file', nextFile], { env: { ...env, EXPIRE_OVERLAP: expire ? '1' : '0' }, timeout: 15_000 });
    await expect(rotate(paths.admin)).rejects.toThrow('did not confirm administrator access');
    await expect(stat(receipt)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await rotate()).stdout.trim()).toBe('ok');
    expect(await readFile(receipt, 'utf8')).toBe('patched');
    expect(await ping(current)).toBe(204);
    expect(await ping(next)).toBe(204);
    await rotate(paths.nextAdmin, true);
    expect(await ping(current)).toBe(401);
    expect(await ping(next)).toBe(204);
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
