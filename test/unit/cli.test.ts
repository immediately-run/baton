// cli.test.ts — `baton admin …` / `baton owner …` (R3-1240; BATON_SPEC §10.6, R-BTN-57/-58,
// R-BTN-66/-67): each command's one request (`plan`, pure), and a request signed with a real key
// file by `ssh-keygen -Y sign` that Baton's verifier accepts. Node only: it runs ssh-keygen.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as http from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { answerPlan, confirmAsk, createApiKey, duration, main, parseArgs, plan, policyDiff, pushersSpec, resolvePushers, send, workingTreeOf } from '../../cli/baton.mjs';
import { formatDecision, listOnce, plain, watch, WATCH_EVERY_MS } from '../../cli/decisions.mjs';
import { Git, ORIGIN, apiKeyCall, course, cutover, hbBody, keyCall, makeApiKey, setAdminKeys, setClock, setHumanKeys, sha256 } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { ACTIONS, listsSession, matchAction } from '../../src/core/actions';
import { checkHeartbeat } from '../../src/core/validate';
import { parseSyncArgs } from '../../src/defaults/sync';
import { runTestsBound } from '../../src/defaults/ticket-state';
import { parseRunArgs } from '../../src/runner/main';
import { parseReplayArgs, replayMain } from '../../src/runner/replay';
import { call as hostCall } from '#host';

const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOwner';
const key = (p: string) => p;

it('S-BTN-309: ticket factory reads the reservation and sends exactly that id once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-factory-'));
  const file = join(dir, 'owner.key');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    createApiKey(file);
    const reservation_id = 'e'.repeat(32);
    const run = () => main(['ticket', 'factory', 'docs:T-1', '-i', file, '--dev', '--url', ORIGIN]);
    fetch.mockResolvedValueOnce(Response.json({ detail: {} }));
    expect(await run()).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockClear();
    fetch.mockResolvedValueOnce(Response.json({ detail: { reservation_id } }))
      .mockResolvedValueOnce(Response.json({ code: 'conflict' }, { status: 409 }));
    expect(await run()).toBe(1);
    const path = `${ORIGIN}/v1/repositories/docs/tickets/T-1`;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(1, path, expect.objectContaining({ method: 'GET' }));
    expect(fetch).toHaveBeenNthCalledWith(2, `${path}/overrides`, expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ execution: 'factory', reservation_id });
  } finally {
    fetch.mockRestore();
    out.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('S-BTN-220: ticket show prints the landing role with its limit and does not label unclassified accounts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-ticket-show-'));
  const file = join(dir, 'reader.key');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    createApiKey(file);
    for (const [role, suffix] of [
      [{ landing_role: 'human_owner' }, ' — human owner account. Landing account only; not proof of authorship, who drove a session, or authority.'],
      [{ landing_role: 'owner_agent' }, " — owner's agent account. Landing account only; not proof of authorship, who drove a session, or authority."],
      [{}, ''],
      [{ human: true }, ''],
    ] as const) {
      out.mockClear();
      fetch.mockResolvedValueOnce(Response.json({ last_written_by: { pusher: 'example', commit: 'abcdef012345', ...role } }));
      expect(await main(['ticket', 'show', 'docs:T-1', '-i', file, '--url', ORIGIN])).toBe(0);
      expect(fetch).toHaveBeenLastCalledWith(`${ORIGIN}/v1/repositories/docs/tickets/T-1`, expect.objectContaining({ method: 'GET' }));
      expect(out.mock.calls[0]?.[0]).toBe(`last written by example at abcdef01${suffix}\n`);
    }
  } finally {
    fetch.mockRestore();
    out.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('plans signed owner sync-key commands with explicit destructive confirmation', () => {
  expect(plan('owner', ['sync-key', 'add', 'docs', PUB, '--role', 'sync'], key)).toMatchObject({
    method: 'POST', path: '/v1/owner/docs/sync-keys', body: { public_key: PUB, role: 'sync' },
  });
  expect(() => plan('owner', ['sync-key', 'add', 'docs', PUB, '--role', 'mirror'], key)).toThrow('--role must be sync');
  expect(plan('owner', ['sync-key', 'revoke', 'docs', 'SHA256:a/b+', '--yes'])).toMatchObject({
    method: 'POST', path: '/v1/owner/docs/sync-keys/SHA256%3Aa%2Fb%2B/revoke', body: { confirm: true }, confirm: { yes: true },
  });
  expect(plan('owner', ['sync-key', 'revoke', 'docs', 'SHA256:abc'])).toMatchObject({ confirm: { yes: false } });
  expect(() => plan('owner', ['sync-key', 'add', 'docs', PUB])).toThrow('--role');
});

describe('S-BTN-217: the owner CLI resolves pusher logins without storing them (B-573)', () => {
  it('resolves a mixed list on GitHub, GitLab and Gitea with the right token and host', async () => {
    const readSettings = vi.fn(async () => ({
      web_base: 'https://github.com/acme/docs', forge: 'github',
      code_repos: [{ host: 'tea.example.test:8443', forge: 'gitea' }],
    }));
    const replies = new Map([
      ['https://api.github.com/users/deploy%5Bbot%5D', ['gh-test', { login: 'deploy[bot]', id: 11 }]],
      ['https://gitlab.com/api/v4/users?username=alice', ['gl-test', [{ username: 'alice-other', id: 1 }, { username: 'Alice', id: 22 }]]],
      ['https://tea.example.test:8443/api/v1/users/bob', ['tea-test', { login: 'bob', id: '33' }]],
    ] as const);
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const [token, body] = replies.get(url as Parameters<typeof replies.get>[0])!;
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${token}`);
      return Response.json(body);
    });
    const entries = pushersSpec('7@offline.test,deploy[bot],alice@GitLab.com,bob@tea.example.test:8443');
    await expect(resolvePushers(entries, { readSettings, fetchImpl, env: {
      GITHUB_TOKEN: 'gh-test', GITLAB_TOKEN: 'gl-test', GITEA_TOKEN: 'public-tea-test',
      BATON_GITEA_API_URL: 'https://gate.example.test/gitea/api/v1', BATON_GITEA_TOKEN_FILE: '/unused-for-custom-host',
      BATON_GITEA_PUSHER_ORIGIN: 'https://tea.example.test:8443', BATON_GITEA_PUSHER_TOKEN: 'tea-test',
    } })).resolves.toEqual({
      previews: ['deploy[bot] → 11 on github.com', 'alice → 22 on gitlab.com', 'bob → 33 on tea.example.test:8443'],
      pushers: [{ host: 'offline.test', id: '7' }, { id: '11' }, { host: 'gitlab.com', id: '22' }, { host: 'tea.example.test:8443', id: '33' }],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(readSettings).toHaveBeenCalledTimes(1);
  });

  it('does not send a public token or a token for another port to a registered installation', async () => {
    const readSettings = vi.fn(async () => ({ forge: 'github', web_base: 'https://git.example.test:8443/acme/docs' }));
    const fetchImpl = vi.fn();
    const env = {
      GITHUB_TOKEN: 'public-test',
      BATON_GITHUB_API_URL: 'https://gate.example.test/github/api/v3', BATON_GITHUB_TOKEN_FILE: '/unused-for-custom-host',
      BATON_GITHUB_PUSHER_ORIGIN: 'https://git.example.test', BATON_GITHUB_PUSHER_TOKEN: 'custom-test',
    };
    for (const entry of ['alice', 'alice@git.example.test:8443']) {
      await expect(resolvePushers(pushersSpec(entry), { readSettings, fetchImpl, env }))
        .rejects.toThrow(`${entry}: set BATON_GITHUB_PUSHER_ORIGIN=https://git.example.test:8443 and BATON_GITHUB_PUSHER_TOKEN to look up users on git.example.test:8443 — use id[@host]`);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('S-BTN-386: routes pusher reads, reloads the token and refuses incomplete settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-routed-pushers-'));
    const file = join(dir, 'token');
    const api = 'https://gate.example.test/github/api/v3';
    const readSettings = async () => ({ forge: 'github', web_base: 'https://github.com/acme/docs' });
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ login: 'alice', id: 11 }));
    const entries = pushersSpec('alice');
    const legacy = { GITHUB_TOKEN: 'legacy-test' };
    try {
      for (const route of [{ BATON_GITHUB_API_URL: api }, { BATON_GITHUB_TOKEN_FILE: file }]) {
        await expect(resolvePushers(entries, { readSettings, fetchImpl, env: { ...legacy, ...route } }))
          .rejects.toThrow('BATON_GITHUB_API_URL and BATON_GITHUB_TOKEN_FILE must be set together');
      }
      expect(fetchImpl).not.toHaveBeenCalled();
      const route = { BATON_GITHUB_API_URL: api, BATON_GITHUB_TOKEN_FILE: file };
      for (const [token, env] of [['first-test', { ...legacy, ...route }], ['rotated-test', route]] as const) {
        writeFileSync(file, `${token}\n`);
        await expect(resolvePushers(entries, { readSettings, fetchImpl, env })).resolves.toMatchObject({ pushers: [{ id: '11' }] });
        expect(fetchImpl).toHaveBeenLastCalledWith(`${api}/users/alice`, expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `Bearer ${token}` }), redirect: 'error',
        }));
      }
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(['alice@@github.com', 'a/b@github.com', 'alice@bad..host', 'alice@github.com:0', 'alice[team]', ''])('rejects malformed entry %j during planning', (entry) => {
    expect(() => plan('owner', ['settings', 'docs', '--pushers', `7,${entry}`]))
      .toThrow(`login[@host] or id[@host], not ${JSON.stringify(entry)}`);
  });

  it('names missing tokens and unknown users, and offers the offline ID form', async () => {
    const readSettings = vi.fn(async () => null);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }));
    const entries = pushersSpec('missing@github.com');
    await expect(resolvePushers(entries, { readSettings, fetchImpl, env: {} }))
      .rejects.toThrow('missing@github.com: no GITHUB_TOKEN to look up users on github.com — use id[@host]');
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(resolvePushers(entries, { readSettings, fetchImpl, env: { GITHUB_TOKEN: 'gh-test' } }))
      .rejects.toThrow('missing@github.com: github.com answered HTTP 404 — use id[@host]');
    await expect(resolvePushers(pushersSpec('alice@unregistered.test'), { readSettings, fetchImpl, env: { GITHUB_TOKEN: 'gh-test' } }))
      .rejects.toThrow('alice@unregistered.test: no forge registered');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('previews before sending, refuses an unconfirmed write, and shows current logins only on readback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-cli-pushers-'));
    const file = join(dir, 'owner.key');
    const reverseApi = 'https://gate.example.test/github/api/v3';
    createApiKey(file);
    const events: unknown[] = [];
    const settings = { forge: 'gitea', web_base: 'https://gitea.test/acme/docs', pushers: JSON.stringify([
      { host: 'github.com', id: '11' }, { host: 'gitlab.com', id: '22' }, { host: 'gitea.test', id: '33' }, { host: 'gitea.test', id: '44' },
      { host: 'enterprise.test', id: '55' },
    ]), code_repos: [{ host: 'enterprise.test', forge: 'github' }] };
    vi.stubEnv('XDG_CONFIG_HOME', dir);
    vi.stubEnv('BATON_HOME', undefined);
    vi.stubEnv('GITHUB_TOKEN', 'gh-test');
    vi.stubEnv('GITLAB_TOKEN', 'gl-test');
    for (const forge of ['GITHUB', 'GITLAB', 'GITEA']) {
      vi.stubEnv(`BATON_${forge}_API_URL`, undefined);
      vi.stubEnv(`BATON_${forge}_TOKEN_FILE`, undefined);
    }
    vi.stubEnv('BATON_GITEA_PUSHER_ORIGIN', 'https://gitea.test');
    vi.stubEnv('BATON_GITEA_PUSHER_TOKEN', 'tea-test');
    vi.stubEnv('BATON_GITHUB_PUSHER_ORIGIN', undefined);
    vi.stubEnv('BATON_GITHUB_PUSHER_TOKEN', undefined);
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url === 'https://api.github.com/users/alice') return Response.json({ login: 'alice', id: 11 });
      if (url === 'https://api.github.com/users/missing') return new Response(null, { status: 404 });
      if (url === `${reverseApi}/user/11`) return Response.json({ login: 'alice-renamed', id: 11 });
      if (url === 'https://gitlab.com/api/v4/users/22') return Response.json({ username: 'bob-renamed', id: 22 });
      if (url === 'https://gitea.test/api/v1/users/search?uid=33') return Response.json({ data: [{ login: 'carol', id: 33 }] });
      if (url === 'https://gitea.test/api/v1/users/search?uid=44') return Response.json({ data: [{ login: 'other', id: 45 }] });
      if (url === `${ORIGIN}/v1/owner/docs/grants`) return Response.json({ settings });
      expect(url).toBe(`${ORIGIN}/v1/owner/docs/settings`);
      expect(init.method).toBe('PUT');
      events.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true });
    });
    vi.stubGlobal('fetch', fetchImpl);
    const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => { events.push(String(chunk)); return true; });
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const run = (...args: string[]) => main(['owner', ...args, '-i', file, '--dev', '--url', ORIGIN]);
    try {
      await expect(run('settings', 'docs', '--pushers', 'alice@github.com,missing@github.com', '--yes')).rejects.toThrow('missing@github.com');
      expect(events).toEqual([]);
      await expect(run('settings', 'docs', '--pushers', 'alice@github.com')).resolves.toBe(1);
      expect(events).toEqual(['alice → 11 on github.com\n', expect.stringContaining('not confirmed')]);
      events.length = 0;
      await expect(run('settings', 'docs', '--pushers', 'alice@github.com,22@gitlab.com', '--yes')).resolves.toBe(0);
      expect(events).toEqual(['alice → 11 on github.com\n', { pushers: [{ host: 'github.com', id: '11' }, { host: 'gitlab.com', id: '22' }] }]);
      events.length = 0;
      fetchImpl.mockClear();
      const reverseToken = join(dir, 'forge-token');
      writeFileSync(reverseToken, 'reverse-test\n');
      vi.stubEnv('BATON_GITHUB_API_URL', reverseApi);
      vi.stubEnv('BATON_GITHUB_TOKEN_FILE', reverseToken);
      await expect(run('grants', 'docs')).resolves.toBe(0);
      expect(events).toEqual(['pusher: 11 (alice-renamed) on github.com\n', 'pusher: 22 (bob-renamed) on gitlab.com\n', 'pusher: 33 (carol) on gitea.test\n', 'pusher: 44 on gitea.test\n', 'pusher: 55 on enterprise.test\n']);
      expect(fetchImpl.mock.calls.map(([url]) => url)).not.toContain('https://enterprise.test/api/v3/user/55');
      expect(fetchImpl).toHaveBeenCalledWith(`${reverseApi}/user/11`, expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer reverse-test' }), redirect: 'error',
      }));
      expect(fetchImpl).toHaveBeenCalledTimes(5);
      expect(stdout).toHaveBeenLastCalledWith(`${JSON.stringify({ settings })}\n`);
    } finally {
      if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
      else Reflect.deleteProperty(process.stdin, 'isTTY');
      stdout.mockRestore();
      stderr.mockRestore();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it.each(['owner', 'admin'])('%s grant sends only named changes', (role) => {
  const command = ['grant', 'docs', '--key', PUB];
  const scope = role === 'admin' ? { repository: 'docs' } : {};
  expect(plan(role, command, key).body).toEqual({ ...scope, public_key: PUB });
  expect(plan(role, [...command, '--label', ''], key).body).toEqual({ ...scope, public_key: PUB, label: '' });
  expect(plan(role, [...command, '--add-capabilities', 'inference:*', '--remove-capabilities', 'human-operator', '--no-deliver-interactions'], key).body)
    .toEqual({ ...scope, public_key: PUB, add_capabilities: ['inference:*'], remove_capabilities: ['human-operator'], deliver_interactions: false });
  expect(() => plan(role, [...command, '--capabilities', 'llm-call', '--add-capabilities', 'inference:*'], key)).toThrow('choose --capabilities');
});

it('S-BTN-69: durably prepares private registration output before sending and never clobbers it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'baton-register-cli-'));
  const out = join(root, 'key');
  let requests = 0;
  let reserved = 0;
  let prepared = '';
  let body = '';
  const server = http.createServer(async (req, res) => {
    requests++;
    reserved = statSync(out).mode & 0o777;
    prepared = readFileSync(out, 'utf8');
    for await (const chunk of req) body += chunk;
    res.end(JSON.stringify({ credential_id: prepared.slice(0, 20) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const args = (file: string) => ['runner', 'register', '--key', 'api', '--name', 'runner', '--url', url,
    '--token', `brt_${'a'.repeat(16)}_${'b'.repeat(64)}`, '--out', file];
  const register = (file: string) => main(args(file));
  try {
    await expect(register(join(root, 'missing', 'key'))).rejects.toThrow('ENOENT');
    expect(requests).toBe(0);
    const inject = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
      const write = fs.writeFileSync;
      fs.writeFileSync = (fd, data, ...rest) => {
        if (typeof fd === 'number' && typeof data === 'string' && data.startsWith('bak_')) throw new Error('ENOSPC: injected key write failure');
        return write(fd, data, ...rest);
      };
      syncBuiltinESMExports();`;
    const current = join(root, 'current');
    const currentKey = `bak_${'1'.repeat(16)}_${'2'.repeat(64)}`;
    writeFileSync(current, currentKey, { mode: 0o600 });
    const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(inject)}`,
      'cli/baton.mjs', ...args(out), '--identity', current], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    expect(stderr).toContain('ENOSPC: injected key write failure');
    expect(code).toBe(2);
    expect(requests).toBe(0);
    expect(() => statSync(out)).toThrow('ENOENT');
    expect(readFileSync(current, 'utf8')).toBe(currentKey);
    expect(await register(out)).toBe(0);
    expect(requests).toBe(1);
    expect(reserved).toBe(0o600);
    expect(prepared).toMatch(/^bak_[0-9a-f]{16}_[0-9a-f]{64}$/);
    expect(JSON.parse(body)).toEqual({ name: 'runner', public_key: `${prepared.slice(0, 20)} sha256:${createHash('sha256').update(prepared).digest('hex')}` });
    expect(readFileSync(out, 'utf8')).toBe(prepared);
    await expect(register(out)).rejects.toThrow('EEXIST');
    expect(requests).toBe(1);
    expect(readFileSync(out, 'utf8')).toBe(prepared);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

/** A stdin for the confirm prompts' tests: a TTY that answers `line` once asked. */
import { EventEmitter } from 'node:events';
const fakeIn = (line?: string) => {
  const input = new EventEmitter() as EventEmitter & { isTTY: boolean };
  input.isTTY = true;
  if (line !== undefined) process.nextTick(() => input.emit('data', `${line}\n`));
  return input;
};

describe('plan: one request per command', () => {
  it('S-BTN-72: acknowledges a person need through the scoped owner route', () => {
    const text = 'Approve the release';
    const p = plan('owner', ['need', 'met', 'docs', 'B-1', '2', text]);
    expect(p).toEqual({ method: 'POST', path: '/v1/owner/docs/tickets/B-1/needs/met', body: { index: 2, text } });
    expect(matchAction(p.method, p.stopLookup ? p.path.replace('{to_runner_id}', '7') : p.path, p.body)?.action).toMatchObject({
      id: 'owner.need-met', callers: [{ principal: 'owner', scope: 'repository' }, { principal: 'human', scope: 'instance' }],
    });
    expect(() => plan('owner', ['need', 'met', 'docs', 'B-1', '0', text])).toThrow('positive integer');
    expect(() => plan('owner', ['need', 'met', 'docs', 'B-1', '2'])).toThrow('exact need text');
    expect(() => plan('owner', ['need', 'met', 'docs', 'B-1', '2', '--'])).toThrow('exact need text');
    expect(() => plan('owner', ['need', 'met', 'docs', 'B-1', '2', '--', '--approve', 'release'])).toThrow('one exact need text');
  });
  it('S-BTN-323: every operator CLI write selects its key route and body', () => {
    const commands = [
      ...['reap', 'fence-clear', 'confirm', 'release'].map((verb, i) => [
        `claim.${['force-reap', 'fence-clear', 'confirm', 'release'][i]}`, 'admin', 'claim', verb, '1', '--yes',
      ]),
      ['adoption.confirm', 'admin', 'adoption', 'confirm', 'docs:A', '--yes'],
      ['repo.cutover', 'admin', 'repo', 'cutover', 'docs', '--yes'],
      ['scope.resolve', 'scope', 'resolve', '1'],
      ['repo.accept-post', 'admin', 'repo', 'accept-post', 'docs', 'a'.repeat(40)],
      ['repo.resync', 'repo', 'resync', 'docs'],
      ['ticket.resolve', 'ticket', 'resolve', 'docs:R3-1', 'retry'],
      ['owner.resolve-all', 'repo', 'resolve', 'docs', 'retry', '--yes'],
      ['runner.status-request', 'runner', 'status', '7'],
      ['runner.wind-down', 'runner', 'wind-down', '7'],
      ['leg.stop', 'leg', 'stop', 'docs:A', '--yes'],
      ['ticket.hold', 'ticket', 'hold', 'docs:A'],
      ['ticket.external', 'ticket', 'external', 'docs:A', '--yes'],
      ['ticket.factory', 'ticket', 'factory', 'docs:A'],
      ['ticket.unhold', 'ticket', 'unhold', 'docs:A'],
      ['ticket.expedite', 'ticket', 'expedite', 'docs:A', '--clear'],
    ];
    const ids = ACTIONS.filter((a) => listsSession(a) && a.effect !== 'read' && !a.sessionOnly).map((a) => a.id);
    expect([...new Set(commands.map(([id]) => id))].sort()).toEqual(ids.sort());
    for (const [id, role, ...args] of commands) {
      const p = plan(role, [...args, '--json']);
      const hit = matchAction(p.method, p.stopLookup ? p.path.replace('{to_runner_id}', '7') : p.path, p.body);
      expect(hit?.action.id).toBe(id);
      if (hit?.action.effect === 'destructive') expect(p).toMatchObject({ body: { confirm: true }, confirm: { yes: true } });
    }
    expect(plan('leg', ['stop', 'docs:A'])).toMatchObject({ stopLookup: '/v1/repositories/docs/tickets/A', confirm: { yes: false } });
    expect(plan('ticket', ['hold', 'docs:A', '--stop-holder', '--yes'])).toMatchObject({
      path: '/v1/repositories/docs/tickets/A/overrides', body: { hold: true, stop_holder: true, confirm: true }, confirm: { yes: true },
    });
    expect(() => plan('leg', ['stop', 'docs:A', '--admin'])).toThrow('not a flag');
    expect(() => plan('ticket', ['hold', 'docs:A', '--admin'])).toThrow('not a flag');
    expect(() => plan('repo', ['resync', 'docs', '--force'])).toThrow('not a flag');
    expect(() => plan('runner', ['status', 'NaN'])).toThrow('positive integer');
    expect(() => plan('scope', ['resolve', 'docs'])).toThrow('positive integer');
  });

  it('admin commands', () => {
    const add = ['repo', 'add', 'immediately-run/ops', '--id', 'ops', '--owner-key', PUB, '--weight', '2'];
    expect(plan('admin', add, key)).toEqual({
      method: 'POST', path: '/v1/admin/repositories',
      body: { id: 'ops', github: 'immediately-run/ops', default_branch: 'main', weight: 2, owner_keys: [PUB] },
    });
    expect(() => plan('admin', [...add, '--cut-over'], key)).toThrow('not a flag');
    // §12.2: retire is destructive — the plan carries the ask, and --yes answers it beforehand.
    expect(plan('admin', ['repo', 'retire', 'ops'], key)).toEqual({
      method: 'POST', path: '/v1/admin/repositories', body: { id: 'ops', retire: true, confirm: true },
      confirm: { question: 'retire ops? everything scoped to it ends — sessions, keys, grants, claims — and its id stays reserved until purged', yes: false },
    });
    expect(plan('admin', ['repo', 'retire', 'ops', '--yes'], key).confirm?.yes).toBe(true);
    expect(plan('admin', ['grant', 'docs', '--key', PUB, '--hostname', 'h', '--capabilities', 'human-operator'], key).body)
      .toEqual({ repository: 'docs', public_key: PUB, hostname: 'h', capabilities: ['human-operator'] });
    expect(plan('admin', ['revoke', 'SHA256:a/b'], key).path).toBe('/v1/admin/keys/SHA256%3Aa%2Fb/revoke');
    expect(plan('admin', ['open'], key)).toEqual({ method: 'POST', path: '/v1/admin/login-links', body: {} });
    // B-118: the dashboard's state is one signed GET, and takes nothing more.
    expect(plan('admin', ['state'], key)).toEqual({ method: 'GET', path: '/v1/admin/state' });
    // B-168 (R-BTN-76): a resource has two scopes; `runner` and `host` are retired, and a
    // retired flag is not quietly dropped (B-105's finding).
    expect(plan('admin', ['resource', 'add', 'anthropic-capacity', '--scope', 'account', '--schema', '{"type":"object"}'], key).body)
      .toEqual({ name: 'anthropic-capacity', scope: 'account', detail_schema: { type: 'object' } });
    expect(plan('admin', ['resource', 'add', 'disk:fs-1', '--scope', 'service', '--schema', '{"type":"object"}'], key).body?.scope).toBe('service');
    expect(() => plan('admin', ['resource', 'add', 'x', '--scope', 'runner', '--schema', '{"type":"object"}'], key)).toThrow('retired');
    expect(() => plan('admin', ['resource', 'add', 'x', '--scope', 'sometimes', '--schema', '{"type":"object"}'], key)).toThrow('account or service');
    expect(() => plan('admin', ['resource', 'add', 'x', '--scope', 'account', '--schema', '{"type":"object"}', '--atoms-from', 'any'], key)).toThrow('not a flag');
    // R-BTN-178 (B-551): setting a capacity plans a single write, with no preflight read or prompt.
    expect(plan('admin', ['capacity', 'set', 'capability:rdp-lab', '1'], key)).toEqual({
      method: 'PUT', path: '/v1/admin/capacities', body: { capability: 'capability:rdp-lab', capacity: 1 },
    });
    expect(plan('admin', ['capacity', 'set', 'capability:rdp-lab', '2', '--yes'], key).body).toEqual({ capability: 'capability:rdp-lab', capacity: 2 });
    expect(plan('admin', ['capacity', 'set', 'capability:rdp-lab', '--clear'], key).body).toEqual({ capability: 'capability:rdp-lab', capacity: null });
    expect(plan('admin', ['capacity', 'list'], key)).toEqual({ method: 'GET', path: '/v1/admin/capacities' });
    expect(() => plan('admin', ['capacity', 'set', 'capability:rdp-lab'], key)).toThrow('the capacity (1-64), or --clear');
    expect(() => plan('admin', ['capacity', 'set', 'capability:rdp-lab', '65'], key)).toThrow('an integer 1 to 64');
    expect(() => plan('admin', ['capacity', 'set', 'capability:rdp-lab', '2', '--clear'], key)).toThrow('--clear');
    expect(() => plan('admin', ['capacity', 'raise', 'capability:rdp-lab', '2'], key)).toThrow('baton admin repos');
    // B-4 (R-BTN-113, §13.1): the instance settings — each flag replaces its own whole, `none`
    // clears one to what stands without it.
    expect(plan('admin', ['settings', 'set', '--session-hosts', 'claude.ai,sessions.example', '--link-hosts', 'links.example'], key)).toEqual({
      method: 'PUT', path: '/v1/admin/settings',
      body: { session_hosts: ['claude.ai', 'sessions.example'], link_hosts: ['links.example'] },
    });
    expect(plan('admin', ['settings', 'set', '--session-hosts', 'none'], key).body).toEqual({ session_hosts: null });
    // Older servers still accept the legacy option; new servers reject it atomically (S-BTN-393).
    expect(plan('admin', ['settings', 'set', '--check-app-id', '123456'], key).body).toEqual({ check_app_id: '123456' });
    expect(plan('admin', ['settings', 'set', '--check-app-id', 'none'], key).body).toEqual({ check_app_id: null });
    expect(() => plan('admin', ['settings', 'set'], key)).toThrow('at least one setting');
    expect(() => plan('admin', ['settings', 'set', '--sessions-hosts', 'a'], key)).toThrow('not a flag');
    expect(() => plan('admin', ['state', 'docs'], key)).toThrow('takes no further argument');
    expect(() => plan('admin', ['state', '--repository', 'docs'], key)).toThrow('not a flag');
    expect(() => plan('admin', ['repo', 'add', 'x/y'], key)).toThrow('--owner-key is required');
  });

  it('S-BTN-255: confirms sync-key removal without changing the admin repo set flags', async () => {
    const args = ['repo', 'set', 'ops', '--remove-sync-key', 'SHA256:fixture'];
    const request = plan('admin', args, key);
    expect(request).toMatchObject({
      body: { id: 'ops', sync_keys_remove: ['SHA256:fixture'], confirm: true },
      confirm: { question: 'revoke sync keys SHA256:fixture on ops?', yes: false, terminalOnly: true },
    });
    expect(() => plan('admin', [...args, '--yes'], key)).toThrow('not a flag');
    expect(plan('admin', ['repo', 'set', 'ops', '--weight', '2'], key)).toEqual({
      method: 'POST', path: '/v1/admin/repositories', body: { id: 'ops', weight: 2 },
    });
    const lines: string[] = [];
    const confirmation = request.confirm!;
    expect(await confirmAsk(confirmation.question, confirmation.yes, { write: (line) => lines.push(line) }, {
      isTTY: false, once: () => { throw new Error('must not prompt on a pipe'); },
    }, true)).toBe(false);
    expect(lines).toEqual(['baton: not confirmed — answer the prompt on a terminal\n']);
  });

  it('S-BTN-431: purge sends only the id and confirmation, with a prompt unless --yes is passed', () => {
    expect(plan('admin', ['repo', 'purge', 'ops'])).toEqual({
      method: 'POST', path: '/v1/admin/repositories/purge', body: { id: 'ops', confirm: true },
      confirm: { question: expect.stringContaining('permanently deletes'), yes: false },
    });
    expect(plan('admin', ['repo', 'purge', 'ops', '--yes']).confirm?.yes).toBe(true);
    expect(() => plan('admin', ['repo', 'purge'])).toThrow('repository id');
  });

  it('retire\'s confirm (§12.2): the ask decides — --yes, a terminal, or a pipe\'s refusal', async () => {
    const lines: string[] = [];
    const out = { write: (s: string) => lines.push(s) };
    // --yes answers beforehand.
    expect(await confirmAsk('retire ops?', true, out, fakeIn())).toBe(true);
    // A terminal's y confirms; anything else does not.
    expect(await confirmAsk('retire ops?', false, out, fakeIn('y'))).toBe(true);
    expect(await confirmAsk('retire ops?', false, out, fakeIn('n'))).toBe(false);
    // No terminal: refused rather than a prompt on a pipe.
    const pipe = fakeIn('y'); pipe.isTTY = false;
    expect(await confirmAsk('retire ops?', false, out, pipe)).toBe(false);
    expect(lines.at(-1)).toContain('not confirmed');
  });

  it('S-BTN-311: destructive credential commands plan a prompt or accept --yes', () => {
    const home = { repository: 'docs', names: [] };
    for (const [role, args] of [
      ['admin', ['revoke', 'SHA256:x']],
      ['owner', ['revoke', 'SHA256:x']],
      ['owner', ['owners', '--remove', 'SHA256:x']],
    ] as const) {
      expect(plan(role, [...args], key, undefined, home)).toMatchObject({ body: { confirm: true }, confirm: { yes: false } });
      expect(plan(role, [...args, '--yes'], key, undefined, home)).toMatchObject({ body: { confirm: true }, confirm: { yes: true } });
    }
  });

  it('owner commands, the required bars in their groups', () => {
    expect(plan('owner', ['grant', 'docs', '--key', PUB, '--capabilities', 'agent-venue'], key))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/grants', body: { public_key: PUB, capabilities: ['agent-venue'] } });
    expect(plan('owner', ['owners', 'docs', '--remove', 'SHA256:x'], key).body).toEqual({ fingerprint: 'SHA256:x', remove: true, confirm: true });
    expect(plan('owner', ['bar', 'docs', '--course', '*', '--tag', 'account:go_plus', '--applies', 'claim', '--starts-at', '2026-10-16T13:00:00Z', '--reason', 'go-quota', '--release-holders'], key).body)
      .toEqual({ course: '*', tag: 'account:go_plus', applies: 'claim', starts_at: Date.parse('2026-10-16T13:00:00Z'), release_holders: true, reason: 'go-quota' });
    expect(plan('owner', ['bar', 'lift', 'docs', '7'], key).path).toBe('/v1/owner/docs/bars/7/lift');
    expect(plan('owner', ['settings', 'docs', '--required-bar', '*', '--course', 'roadmap-pr', '--except', 'implement,review', '--tag-prefix', 'family:',
      '--required-bar', 'merge', '--course', 'roadmap-pr', '--tag-prefix', 'account:', '--retry-first-s', '3600', '--retry-factor', '4', '--retry-cap-s', '14400', '--max-failed', '3'], key)).toEqual({
      method: 'PUT', path: '/v1/owner/docs/settings', body: {
        required_bars: [{ course: 'roadmap-pr', leg: '*', except: ['implement', 'review'], tag_prefix: 'family:' }, { course: 'roadmap-pr', leg: 'merge', tag_prefix: 'account:' }],
        retry: { backoff: { first_s: 3600, factor: 4, cap_s: 14400 }, max_failed: 3 },
      } });
    expect(plan('owner', ['settings', 'docs', '--no-required-bars', '--retry', 'default', '--unblocked-workflow', 'none'], key).body)
      .toEqual({ required_bars: [], retry: null, unblocked_trigger: null });
    expect(plan('owner', ['settings', 'docs', '--unblocked-workflow', '.github/workflows/unblocked.yml'], key).body)
      .toEqual({ unblocked_trigger: { kind: 'github-app', workflow: '.github/workflows/unblocked.yml' } });
    expect(() => plan('owner', ['settings', 'docs', '--no-required-bars', '--required-bar', '*', '--course', 'c', '--tag-prefix', 'p'], key)).toThrow('clears them');
    // B-168: required_independence is gone with the restructure's part 4 (the course file's
    // `no_chain_from` is the one statement of it, R-BTN-106), so the flag is no longer one.
    expect(() => plan('owner', ['settings', 'docs', '--independence', 'none'], key)).toThrow('not a flag');
    expect(() => plan('owner', ['settings', 'docs'], key)).toThrow('at least one setting');
    // R-BTN-80: remind_after_s in seconds, from a duration.
    expect(plan('owner', ['settings', 'docs', '--remind-after-s', '6h'], key).body).toEqual({ remind_after_s: 21_600 });
    // B-182 (R-BTN-140/R-BTN-139): the reach lists. Entries parse to `{path, forge?, host?,
    // repo_id?, owner_id?}` — a well-known host implies its forge — and ids are resolved before
    // the PUT goes out, so the plan carries the resolver's marker.
    expect(plan('owner', ['settings', 'docs', '--code-repos', 'acme/monorepo@github.com,o/tool@gitlab.example.com'], key))
      .toEqual({ method: 'PUT', path: '/v1/owner/docs/settings', body: { code_repos: [{ path: 'acme/monorepo', forge: 'github', host: 'github.com' }, { path: 'o/tool', host: 'gitlab.example.com' }] }, resolveCodeRepos: { repository: 'docs', offline: null } });
    expect(plan('owner', ['settings', 'docs', '--code-repos', 'github:acme/monorepo@github.acme.example.com', '--forge-ids', '7,3'], key))
      .toEqual({ method: 'PUT', path: '/v1/owner/docs/settings', body: { code_repos: [{ path: 'acme/monorepo', forge: 'github', host: 'github.acme.example.com', repo_id: '7', owner_id: '3' }] } });
    expect(plan('owner', ['settings', 'docs', '--code-repos', 'none'], key).body).toEqual({ code_repos: [] });
    expect(plan('owner', ['settings', 'docs', '--pushers', '1234,5678@gitlab.example.com'], key).body)
      .toEqual({ pushers: [{ id: '1234' }, { host: 'gitlab.example.com', id: '5678' }] });
    expect(plan('owner', ['settings', 'docs', '--pushers', 'none'], key).body).toEqual({ pushers: null });
    expect(() => plan('owner', ['settings', 'docs', '--pushers', 'alice@bad/host'], key)).toThrow('alice@bad/host');
    expect(() => plan('owner', ['settings', 'docs', '--forge-ids', '7,3'], key)).toThrow('at least one setting');
    expect(() => plan('owner', ['settings', 'docs', '--code-repos', 'a/b', '--forge-ids', 'seven,3'], key)).toThrow('decimal');
  });

  it('S-BTN-5: arena backoff, re-arm and reading duration knobs state their units', () => {
    const args = ['--retry-first-s', '60', '--retry-factor', '3', '--retry-cap-s', '300', '--max-failed', '3',
      '--runner-fault-tickets', '3', '--runner-fault-window-s', '15m', '--remind-after-s', '1h', '--exhausted-retry-s', '1d'];
    const body = plan('owner', ['settings', 'docs', ...args], key).body as { retry: { backoff: object }; runner_faults: object };
    const { readings: [reading] } = plan('admin', ['resource', 'set', 'acct:one', '--available', '--valid-for-s', '1h'], key).body as { readings: object[] };
    const durations = [...Object.keys(body.retry.backoff).filter((k) => k !== 'factor'), ...Object.keys(body.runner_faults).filter((k) => k !== 'tickets'),
      ...Object.keys(body).filter((k) => !['retry', 'runner_faults'].includes(k)), ...Object.keys(reading).filter((k) => !['instance', 'available'].includes(k))];
    expect(durations.sort()).toEqual(['cap_s', 'exhausted_retry_s', 'first_s', 'remind_after_s', 'valid_for_s', 'window_s']);
    for (const flag of ['--retry-first-s', '--retry-cap-s', '--runner-fault-window-s', '--remind-after-s', '--exhausted-retry-s', '--valid-for-s']) {
      expect(flag).toMatch(/-s$/);
      expect(() => flag === '--valid-for-s' ? plan('admin', ['resource', 'set', 'acct:one', '--available', flag.slice(0, -2), '1h'], key)
        : plan('owner', ['settings', 'docs', ...args.map((arg) => arg === flag ? flag.slice(0, -2) : arg)], key)).toThrow('not a flag');
    }
  });

  it('S-BTN-69: registration token duration flags and fields state their units', () => {
    const args = ['token', 'create', '--repo', 'docs', '--role', 'runner'];
    expect(plan('owner', [...args, '--ttl-s', '1h', '--grant-ttl-s', '1d'], key).body)
      .toEqual({ role: 'runner', capabilities: [], ttl_s: 3600, grant_ttl_s: 86_400 });
    for (const flag of ['--ttl', '--grant-ttl']) expect(() => plan('owner', [...args, flag, '1h'], key)).toThrow('not a flag');
  });

  it('S-BTN-368: the soak duration flag and query state their units', () => {
    expect(plan('report', ['soak', 'docs', '--max-stale-s', '10800'], key)).toEqual({
      method: 'GET', path: '/v1/repositories/docs/report/soak?max-stale-s=10800',
    });
    expect(() => plan('report', ['soak', 'docs', '--max-stale-hours', '3'], key)).toThrow('not a flag');
  });

  it('S-BTN-41: the runner heartbeat duration flag states its units', () => {
    expect(parseRunArgs(['--beat-every-ms', '125'], {}).beatEvery).toBe(125);
    expect(() => parseRunArgs(['--beat-every', '125'], {})).toThrow('not a flag');
  });

  it('S-BTN-4: the runner declares its lease duration in seconds', () => {
    expect(checkHeartbeat(hbBody('vm-a', { lease_timeout_s: 1200 }), []).lease_timeout_s).toBe(1200);
  });

  it('S-BTN-157: the canonical sync retry flag names seconds', () => {
    expect(parseSyncArgs(['--busy-retry-s', '45'], {}).busyRetryS).toBe(45);
    // Keep accepting the old workflow spelling during the transition.
    expect(parseSyncArgs(['--busy-retry', '45'], {}).busyRetryS).toBe(45);
  });

  it('S-BTN-48: replay help and parsing agree on the timeout in seconds', async () => {
    const help: string[] = [];
    expect(await replayMain(['--help'], { log: (line) => help.push(line), env: {} })).toBe(0);
    expect(help.join('\n')).toContain('--timeout-s <seconds>');
    const args = ['docs:T-1', 'implement', '-i', 'unused-fixture'];
    expect(parseReplayArgs([...args, '--timeout-s', '75'], {}).timeoutS).toBe(75);
    expect(() => parseReplayArgs([...args, '--timeout', '75'], {})).toThrow('not a flag');
  });

  it('S-BTN-372: the host raises the test gate bound in seconds', () => {
    expect(runTestsBound({ BATON_RUN_TESTS_TIMEOUT_S: '3600' })).toEqual({ ms: 3_600_000, source: 'host' });
    expect(runTestsBound({ BATON_RUN_TESTS_TIMEOUT: '3600' }).source).toBe('leg');
  });

  it('refuses reset options combined with explicit settings', () => {
    expect(() => plan('owner', ['settings', 'docs', '--retry', 'default', '--retry-first-s', '60', '--retry-cap-s', '300', '--retry-factor', '3', '--max-failed', '3'], key))
      .toThrow('cannot be combined');
    expect(() => plan('owner', ['settings', 'docs', '--runner-fault-tickets', 'default', '--runner-fault-window-s', '15m'], key))
      .toThrow('cannot be combined');
  });

  it('a forge host with a port is a host: FORGE_HOST\'s port quantifier is {0,4} (B-121 round 1)', async () => {
    // The B-121 edit corrupted the pre-existing pattern's `{0,4}` into `{0-4}` — literal
    // characters to a JS regex, refusing every port-ful host at codeRepos.ts's and
    // checkPushers's doors. No test had a port, which is how it slipped through.
    const { FORGE_HOST } = await import('../../src/core/validate');
    expect(FORGE_HOST.test('github.com:443')).toBe(true);
    expect(FORGE_HOST.test('gitlab.example.com:8443')).toBe(true);
    // The quantifier's own bounds stand: a port of six digits or a zero is not one.
    expect(FORGE_HOST.test('github.com:999999')).toBe(false);
    expect(FORGE_HOST.test('github.com:0')).toBe(false);
    expect(FORGE_HOST.test('github.com')).toBe(true);
    // The CLI hands a port-ful host to the settings PUT as it spells it.
    expect(plan('owner', ['settings', 'docs', '--code-repos', 'a/b@github.com:443', '--forge-ids', '7,3'], key).body)
      .toEqual({ code_repos: [{ path: 'a/b', host: 'github.com:443', repo_id: '7', owner_id: '3' }] });
  });

  it('B-182: --code-repos ids are read from each entry\'s own forge with that host\'s token', async () => {
    const { codeReposSpec, pushersSpec, resolveCodeRepos } = await import('../../cli/baton.mjs');
    expect(pushersSpec('9')).toEqual([{ id: '9' }]);
    // github.com answers at api.github.com; the token is GITHUB_TOKEN; the ids land on the entry.
    const urls: string[] = [];
    const fetchImpl = (async (url: string, init?: { headers?: Record<string, string> }) => {
      urls.push(url);
      expect(init?.headers?.Authorization).toBe('Bearer gh-token');
      return new Response(JSON.stringify({ id: 7001, owner: { id: 31 } }), { status: 200 });
    }) as typeof fetch;
    const entries = codeReposSpec('github:acme/monorepo@github.com').entries;
    expect(await resolveCodeRepos('http://baton.test', 'unused.key', entries, { repository: 'docs', fetchImpl, env: { GITHUB_TOKEN: 'gh-token' } as unknown as NodeJS.ProcessEnv }))
      .toEqual([{ path: 'acme/monorepo', forge: 'github', host: 'github.com', repo_id: '7001', owner_id: '31' }]);
    expect(urls).toEqual(['https://api.github.com/repos/acme/monorepo']);
    // An Enterprise host serves /api/v3; gitlab its own api and GITLAB_TOKEN, the ids where it
    // keeps them (namespace).
    urls.length = 0;
    const lab = codeReposSpec('gitlab:group/tool@gitlab.example.com').entries;
    const fetchLab = (async (url: string, init?: { headers?: Record<string, string> }) => {
      urls.push(url);
      expect(init?.headers?.Authorization).toBe('Bearer gl-token');
      return new Response(JSON.stringify({ id: 42, namespace: { id: 7 } }), { status: 200 });
    }) as typeof fetch;
    expect(await resolveCodeRepos('http://baton.test', 'unused.key', lab, { repository: 'docs', fetchImpl: fetchLab, env: { GITLAB_TOKEN: 'gl-token' } as unknown as NodeJS.ProcessEnv }))
      .toEqual([{ path: 'group/tool', forge: 'gitlab', host: 'gitlab.example.com', repo_id: '42', owner_id: '7' }]);
    expect(urls).toEqual(['https://gitlab.example.com/api/v4/projects/group%2Ftool']);
    // No token for the host's forge: the command says which variable, and fetches nothing.
    await expect(resolveCodeRepos('http://baton.test', 'unused.key', codeReposSpec('gitea:o/r@gitea.example.com').entries, { repository: 'docs', fetchImpl, env: {} as unknown as NodeJS.ProcessEnv }))
      .rejects.toThrow('no GITEA_TOKEN');
  });

  it('owner resolve and ticket history (R-BTN-78, R-BTN-81)', () => {
    expect(plan('ticket', ['resolve', 'docs:R3-1', 'retry'], key))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/tickets/docs%3AR3-1/resolve', body: { restart: 'retry' } });
    expect(plan('ticket', ['resolve', 'docs:R3-1', 'grant'], key))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/tickets/docs%3AR3-1/resolve', body: { restart: 'grant' } });
    expect(plan('repo', ['resolve', 'docs', '--station', 'filed', '--since', '2026-11-27T00:00:00Z', '--dry-run', 'park'], key))
      .toEqual({ method: 'POST', path: '/v1/repositories/docs/resolve', body: { decision: 'baton.retries', answer: 'park', station: 'filed', since: '2026-11-27T00:00:00Z', dry_run: true } });
    expect(plan('owner', ['resolve', 'docs', 'docs:R3-1', 'baton:stalled', 'park'], key).path).toBe('/v1/owner/docs/tickets/docs%3AR3-1/resolve');
    expect(() => plan('owner', ['resolve', 'docs', 'R3-1', 'baton.retries'], key)).toThrow("one of the decision's options is required");
    expect(() => plan('owner', ['resolve', 'docs', 'R3-1', 'baton.retries', 'retry', 'extra'], key)).toThrow('no further argument');
    expect(plan('ticket', ['history', 'docs:R3-1'], key)).toEqual({ method: 'GET', path: '/v1/repositories/docs/tickets/R3-1/history' });
    expect(plan('ticket', ['history', 'docs:R3-1', '--before', '40', '--limit', '20'], key).path).toBe('/v1/repositories/docs/tickets/R3-1/history?before=40&limit=20');
    expect(plan('ticket', ['history', 'docs:R3-1', '--stream', 'overrides'], key).path).toBe('/v1/repositories/docs/tickets/R3-1/history?stream=overrides');
    expect(() => plan('ticket', ['history', 'docs:R3-1', '--stream', 'other'], key)).toThrow('--stream');
    expect(() => plan('ticket', ['history', 'R3-1'], key)).toThrow('<repository>:<id>');
    // B-126 (R-BTN-194): the ticket itself, provenance first.
    expect(plan('ticket', ['show', 'docs:R3-1'], key)).toEqual({ method: 'GET', path: '/v1/repositories/docs/tickets/R3-1' });
    expect(() => plan('ticket', ['show', 'R3-1'], key)).toThrow('<repository>:<id>');
    expect(() => plan('ticket', ['show', 'docs:R3-1', 'extra'], key)).toThrow('no further argument');
  });

  it('owner identity is no command (B-126 descoped, the owner 2026-11-13: no control-changed notice to quieten)', () => {
    expect(() => plan('owner', ['identity', 'add', 'docs', '707'], key)).toThrow('baton owner grants|');
  });

  it('owner courier commands (R-BTN-80)', () => {
    expect(plan('owner', ['courier', 'add', 'docs', '--key', PUB, '--asks', 'owner,legal'], key))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/couriers', body: { public_key: PUB, asks: ['owner', 'legal'] } });
    expect(plan('owner', ['courier', 'revoke', 'docs', 'SHA256:abc'], key))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/couriers', body: { fingerprint: 'SHA256:abc', revoke: true } });
    expect(() => plan('owner', ['courier', 'add', 'docs', '--key', PUB], key)).toThrow('--asks is required');
    expect(() => plan('owner', ['courier', 'revoke', 'docs'], key)).toThrow('the key fingerprint is required');
    expect(() => plan('owner', ['courier', 'add', 'docs', '--key', PUB, '--asks', 'owner', '--severity', 'high'], key)).toThrow('not a flag');
    expect(() => plan('owner', ['bar', 'docs', '--course', '*', '--tag', 't', '--applies', 'claim', '--starts-at', 'soon', '--reason', 'r'], key)).toThrow('not a date');
  });

  it('repo add and set take §11’s whole forms; an unknown or misspelled flag is refused (round 3)', () => {
    expect(plan('admin', ['repo', 'add', 'immediately-run/Docs', '--owner-key', `${PUB},${PUB}2`], key).body).toMatchObject({ id: 'docs', github: 'immediately-run/Docs', owner_keys: [PUB, `${PUB}2`] });
    expect(plan('admin', ['repo', 'add', 'group/sub/proj', '--forge', 'gitlab', '--web-base', 'https://gitlab.example.com/group/sub/proj', '--remote', 'https://gitlab.example.com/group/sub/proj.git',
      '--ci-identity', 'gitlab:https://gitlab.example.com', '--sync-key', PUB, '--owner-key', PUB], key).body).toEqual({
      id: 'proj', github: 'group/sub/proj', default_branch: 'main', forge: 'gitlab', remote: 'https://gitlab.example.com/group/sub/proj.git', web_base: 'https://gitlab.example.com/group/sub/proj',
      ci_identity: { kind: 'gitlab-ci', issuer: 'https://gitlab.example.com' }, sync_keys: [{ public_key: PUB, role: 'sync' }], owner_keys: [PUB],
    });
    expect(plan('admin', ['repo', 'add', 'o/r', '--sync-key', PUB, '--owner-key', PUB], key).body?.sync_keys).toEqual([{ public_key: PUB, role: 'sync' }]);
    expect(plan('admin', ['repo', 'set', 'docs', '--remote', 'git@github.com:o/r.git', '--sync-workflow', 'none', '--ci-identity', 'none', '--add-owner-key', PUB,
      '--add-sync-key', PUB, '--remove-sync-key', 'SHA256:x'], key).body).toEqual({
      id: 'docs', remote: 'git@github.com:o/r.git', sync_workflow: null, ci_identity: null, owner_keys_add: [PUB], sync_keys_add: [{ public_key: PUB, role: 'sync' }], sync_keys_remove: ['SHA256:x'], confirm: true,
    });
    expect(() => plan('admin', ['repo', 'set', 'docs'], key)).toThrow('at least one change');
    expect(() => plan('admin', ['repo', 'set', 'docs', '--remot', 'x'], key)).toThrow('--remot: not a flag');
    expect(() => plan('owner', ['grant', 'docs', '--key', PUB, '--capabilites', 'agent-venue'], key)).toThrow('--capabilites: not a flag');
    expect(() => plan('admin', ['open', '--force', 'yes'], key)).toThrow('not a flag');
    // Adjudicated: one dash, a typographic dash and a stray positional are refused too.
    expect(() => plan('admin', ['grant', 'docs', '--key', PUB, '-capabilities', 'a,b'], key)).toThrow('-capabilities: not a flag');
    expect(() => plan('admin', ['repo', 'set', 'docs', '--weight', '2', '\u2014tiers', 'a,b'], key)).toThrow('not a flag');
    expect(() => plan('admin', ['repo', 'add', 'o/Docs', '--owner-key', PUB, '-cut-over'], key)).toThrow('not a flag');
    expect(() => plan('owner', ['grant', 'docs', 'extra', '--key', PUB], key)).toThrow('extra: this command takes no further argument');
    expect(() => plan('admin', ['repo', 'set', 'docs', 'stray', '--weight', '2'], key)).toThrow('stray: this command takes no further argument');
    expect(() => plan('admin', ['repo', 'add', 'o/r', '--owner-key', PUB, '--ci-identity', 'circle'], key)).toThrow('--ci-identity');
  });

  it('resources, instances, a reading by hand, and the blocks queries (R3-1251)', () => {
    expect(plan('admin', ['resource', 'add', 'llm:x', '--scope', 'account', '--schema', 'schema.json'], key, () => '{"type":"object"}')).toEqual({
      method: 'POST', path: '/v1/admin/resources', body: { name: 'llm:x', scope: 'account', detail_schema: { type: 'object' } } });
    expect(plan('admin', ['instance', 'add', 'opencode-go:go_plus', '--serves', 'llm:x,llm:y', '--repositories', 'docs'], key)).toEqual({
      method: 'POST', path: '/v1/admin/instances', body: { name: 'opencode-go:go_plus', serves: ['llm:x', 'llm:y'], repositories: ['docs'] } });
    expect(plan('admin', ['resource', 'set', 'opencode-go:go_plus', '--unavailable', '--until', '2026-10-17T12:00:00Z', '--valid-for-s', '2h', '--detail', '{"used":3}'], key)).toEqual({
      method: 'POST', path: '/v1/admin/readings',
      body: { readings: [{ instance: 'opencode-go:go_plus', available: false, until: Date.parse('2026-10-17T12:00:00Z'), valid_for_s: 7200, detail: { used: 3 } }] } });
    expect(() => plan('admin', ['resource', 'set', 'i', '--available', '--unavailable'], key)).toThrow(/one of --available or --unavailable/);
    expect(() => plan('admin', ['resource', 'set', 'i', '--available', '--until', '2026-10-17T12:00:00Z'], key)).toThrow(/--unavailable/);
    expect(plan('blocked', ['docs:R3-1205'])).toEqual({ method: 'GET', path: '/v1/repositories/docs/tickets/R3-1205/blocks' });
    expect(plan('blocked', ['--repository', 'docs', '--on', 'decision:*'])).toEqual({ method: 'GET', path: '/v1/repositories/docs/blocked?on=decision%3A*' });
    expect(() => plan('blocked', ['R3-1205'])).toThrow(/<repository>:<id>/);
    expect(() => plan('blocked', ['--on', 'ticket:x'])).toThrow(/--repository/);
  });

  it('the reads (B-90): the registry, a repository’s grants, its board — one GET each', () => {
    expect(plan('admin', ['repos'])).toEqual({ method: 'GET', path: '/v1/admin/repositories' });
    expect(plan('owner', ['grants', 'docs'])).toEqual({ method: 'GET', path: '/v1/owner/docs/grants' });
    expect(plan('board', ['docs'])).toEqual({ method: 'GET', path: '/v1/repositories/docs/board' });
    // A read takes no body and no flags it does not name; a missing repository is named.
    expect(() => plan('admin', ['repos', 'extra'])).toThrow('no further argument');
    expect(() => plan('owner', ['grants'])).toThrow('the repository id is required');
    expect(() => plan('board', [])).toThrow('the repository id is required');
    expect(() => plan('board', ['docs', '--watch'])).toThrow('not a flag of this command');
    // The writes it sits beside keep their routes.
    expect(plan('admin', ['repo', 'retire', 'ops']).method).toBe('POST');
    expect(plan('owner', ['grant', 'docs', '--key', PUB, '--capabilities', 'create-pr'], key).method).toBe('POST');
  });

  it('parseArgs and duration', () => {
    expect(parseArgs(['a', '--x', '1', '--flag'], ['flag'])).toEqual({ flags: { x: '1', flag: true }, positional: ['a'], groups: [] });
    expect(() => parseArgs(['--x'])).toThrow('needs a value');
    expect(duration('30m')).toBe(1_800_000);
    expect(() => duration('1w')).toThrow();
  });
});

describe('S-BTN-126: owner API key supplied by a proxy', () => {
  const placeholder = 'proxy-placeholder_123';
  beforeEach(() => {
    vi.stubEnv('BATON_OWNER_KEY', placeholder);
    vi.stubEnv('BATON_KEY_FILE', undefined);
    vi.stubEnv('BATON_URL', ORIGIN);
    vi.stubEnv('BATON_HOME', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('uses the placeholder for reads and writes; the substituted key determines permission', async () => {
    vi.stubEnv('BATON_KEY_FILE', 'unused-when-proxy-selected');
    const admin = await makeApiKey();
    const owner = await makeApiKey();
    await setAdminKeys(admin.line);
    expect(await apiKeyCall(admin.key, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.line] })).toMatchObject({ status: 200 });
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const proxy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const request = new Request(url, init);
      expect(request.redirect).toBe('error');
      expect(request.headers.get('authorization')).toBe(`Bearer ${placeholder}`);
      expect(request.headers.has('signature')).toBe(false);
      request.headers.set('authorization', `Bearer ${owner.key}`);
      return hostCall(request);
    });
    expect(await main(['owner', '--proxy-bearer', '--dev', 'grants', 'docs'])).toBe(0);
    expect(await main(['owner', '--dev', 'settings', 'docs', '--remind-after-s', '24h', '--proxy-bearer'])).toBe(0);
    expect(await main(['board', 'docs', '--dev', '--proxy-bearer'])).toBe(0);
    expect(await main(['owner', '--dev', '--proxy-bearer', 'grants', 'baton'])).toBe(1);
    expect(proxy).toHaveBeenCalledTimes(4);
    expect(out.mock.calls.flat().join('')).not.toContain(placeholder);
  });

  it('keeps policy dispatch, custom origins and redirect refusal on the shared transport', async () => {
    vi.stubEnv('BATON_URL', 'https://baton.example');
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.redirect('https://elsewhere.example'));
    await expect(main(['owner', '--dev', '--proxy-bearer', 'policy', 'show', 'docs'])).rejects.toThrow(/redirect/);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://baton.example/v1/repositories/docs/policy',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${placeholder}` }), redirect: 'error' }));
  });

  it('requires explicit selection, a single identity and a valid proxy destination', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network call'));
    const args = ['owner', '--dev', 'grants', 'docs'];
    await expect(main(args)).rejects.toThrow(/-i KEY/);
    await expect(main([...args, '--proxy-bearer', '-i', 'unused'])).rejects.toThrow(/choose either/);
    await expect(main(['board', 'docs', '--dev', '--proxy-bearer', '--runner-state', 'unused.sqlite'])).rejects.toThrow(/--runner-state requires the runner’s key file/);
    await expect(main(['owner', '--dev', '--proxy-bearer', 'sign', '--', 'file'])).rejects.toThrow(/SSH key/);
    await expect(main([...args, '--url', 'https://other.example', '--proxy-bearer'])).rejects.toThrow(/HTTPS origin/);
    for (const url of ['http://localhost', 'https://baton.example:444']) {
      vi.stubEnv('BATON_URL', url);
      await expect(main([...args, '--url', url, '--proxy-bearer'])).rejects.toThrow(/HTTPS origin/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses missing, unsafe and literal credentials without printing them or falling back', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network call'));
    for (const value of [undefined, '', 'secret\r\nInjected:value', 'secret token', (await makeApiKey()).key]) {
      vi.stubEnv('BATON_OWNER_KEY', value);
      await expect(main(['owner', '--dev', '--proxy-bearer', 'grants', 'docs'])).rejects.toThrow(
        /^--proxy-bearer requires a BATON_OWNER_KEY HTTP secret placeholder; keep the actual API key in the proxy$/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('send: signed with a key file, verified by Baton', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-cli-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('S-BTN-43: ticket show prints whole-ticket done waits, not start-leg dependencies', async () => {
    const identity = join(dir, 'admin.key');
    await setAdminKeys(createApiKey(identity, 'admin'));
    const git = new Git().add('P').add('Q')
      .add('A', { depends_at: [{ ticket: 'P', done: true }, { ticket: 'Q', done: true, leg: 'implement' }] })
      .add('B', { depends_at: [{ ticket: 'Q', done: true, leg: 'implement' }] });
    expect(await git.post()).toMatchObject({ status: 200 });
    const transport = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => hostCall(new Request(url, init)));
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const show = async (id: string) => {
        output.mockClear();
        expect(await main(['ticket', 'show', `docs:${id}`, '-i', identity, '--url', ORIGIN])).toBe(0);
        return output.mock.calls.map(([line]) => String(line).trimEnd());
      };
      const waiting = await show('A');
      expect(waiting.filter((line) => line.startsWith('waits for')))
        .toEqual(['waits for P to be done before any leg can start']);
      expect(JSON.parse(waiting.at(-1)!)).toMatchObject({ waits_for: ['P'] });
      const scoped = await show('B');
      expect(scoped.some((line) => line.startsWith('waits for'))).toBe(false);
      expect(JSON.parse(scoped.at(-1)!)).not.toHaveProperty('waits_for');
    } finally {
      output.mockRestore();
      transport.mockRestore();
    }
  });

  it('S-BTN-125: the CLI sends a bearer only over HTTPS or loopback HTTP', async () => {
    const file = join(dir, 'admin.key');
    const fixture = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    writeFileSync(file, fixture);
    const request = { method: 'GET', path: '/v1/test' };
    const transport = vi.fn(async (_url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${fixture}`);
      expect(init.redirect).toBe('error');
      return Response.json({ ok: true });
    });
    const refusal = /bearer credentials require HTTPS or loopback HTTP/;
    for (const origin of ['http://192.0.2.1', 'http://[2001:db8::1]', 'http://localhost.example.test']) {
      await expect(send(origin, request, file, transport)).rejects.toThrow(refusal);
    }
    await expect(send('https://baton.example.test', { ...request, path: 'http://example.test/v1/test' }, file, transport)).rejects.toThrow(refusal);
    await expect(send('http://example.test', { ...request, headers: { authorization: 'Bearer fixture' } }, '', transport)).rejects.toThrow(refusal);
    expect(transport).not.toHaveBeenCalled();
    for (const origin of ['https://baton.example.test', 'http://localhost', 'http://127.0.0.2', 'http://[::1]']) {
      await expect(send(origin, request, file, transport)).resolves.toMatchObject({ status: 200 });
    }
  });

  it('S-BTN-74: baton leg why prints the indexed answer for the requested leg', async () => {
    const identity = join(dir, 'admin.key');
    await setAdminKeys(createApiKey(identity, 'admin'));
    expect(await new Git().add('B', { depends_at: [{ ticket: 'P', done: true, leg: 'review' }] }).add('P').post()).toMatchObject({ status: 200 });
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => hostCall(new Request(url, init)));
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(await main(['leg', 'why', 'docs:B', 'review', '-i', identity, '--url', ORIGIN])).toBe(0);
      expect(JSON.parse(String(output.mock.calls.at(-1)?.[0]))).toMatchObject({ leg: 'review', ready: false,
        prerequisites: expect.arrayContaining([expect.objectContaining({ ref: 'docs:P@done', why: 'not-done' })]) });
    } finally {
      output.mockRestore();
      fetch.mockRestore();
    }
  });

  it('S-BTN-44 / S-BTN-15: leg why keeps the fleet default and explains the runner’s capability and course refusals', async () => {
    await setClock(Date.now());
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
    expect(await new Git().add('B', { requires: ['real-iphone'] }).add('C').post({ registry: [course(4)] })).toMatchObject({ status: 200 });
    await cutover();
    const identity = join(dir, 'runner');
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', identity]).status).toBe(0);
    expect(await keyCall(owner, '/v1/owner/docs/grants', { public_key: readFileSync(`${identity}.pub`, 'utf8').trim(),
      hostname: 'vm-a', capabilities: ['agent-venue'] })).toMatchObject({ status: 200 });
    const state = join(dir, 'runner.json');
    const secret = 'fixture-runner-secret';
    writeFileSync(state, JSON.stringify({ secret }), { mode: 0o600 });
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => hostCall(new Request(url, init)));
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const heartbeat = (extra: object, runnerSecret?: string) => send(ORIGIN, { method: 'POST', path: '/v1/runner/heartbeat', runnerSecret,
        body: hbBody('vm-a', { capabilities: ['agent-venue'], ...extra }) }, identity);
      expect(await heartbeat({ secret_hash: await sha256(secret) })).toMatchObject({ status: 200 });
      const why = async (ticket: string, ...args: string[]) => {
        expect(await main(['leg', 'why', ticket, 'implement', '-i', identity, '--url', ORIGIN, ...args])).toBe(0);
        return JSON.parse(String(output.mock.calls.at(-1)?.[0]));
      };
      const claim = (ticket_id: string, request_id: string) => send(ORIGIN, { method: 'POST', path: '/v1/runner/claim', runnerSecret: secret,
        body: { request_id, ticket_id } }, identity);
      const iphone = (answer: { prerequisites: { ref: string }[] }) => answer.prerequisites.find((p) => p.ref === 'real-iphone');
      expect(iphone(await why('docs:B'))).toMatchObject({ why: 'no-live-runner', reason: 'no-live-runner' });
      for (const [legacy, reason] of [['not-declared', 'missing-capability'], ['not-granted', 'capability-not-granted']]) {
        if (legacy === 'not-granted') expect(await heartbeat({ capabilities: ['agent-venue', 'real-iphone'] }, secret)).toMatchObject({ status: 200 });
        expect(iphone(await why('docs:B', '--runner-state', state))).toMatchObject({ why: legacy, reason });
        expect(await claim('docs:B', `why-${legacy}`)).toMatchObject({ status: 409, json: { rule_code: 'missing-capability', reason } });
      }
      const stale = { class: 'incompatible', reason: 'stale-skills' };
      expect(await why('docs:C')).toMatchObject({ ready: true, other: [] });
      expect(await why('docs:C', '--runner-state', state)).toMatchObject({ ready: false,
        other: [{ kind: 'stale-skills', detail: { version: 3, min_runner_version: 4 }, ...stale }] });
      expect(await claim('docs:C', 'why-stale')).toMatchObject({ status: 409, json: { code: 'stale-skills', rule: 9, ...stale } });
      expect(await heartbeat({ courses: [] }, secret)).toMatchObject({ status: 200 });
      expect(await why('docs:C', '--runner-state', state)).toMatchObject({ ready: false,
        other: [{ kind: 'stale-skills', detail: { version: null, min_runner_version: 4 }, ...stale }] });
      expect(await claim('docs:C', 'why-undeclared')).toMatchObject({ status: 409, json: { code: 'stale-skills', rule: 9, ...stale } });
      expect(await heartbeat({ courses: [{ repository: 'docs', course: 'roadmap-pr', version: 4 }] }, secret)).toMatchObject({ status: 200 });
      expect(await why('docs:C', '--runner-state', state)).toMatchObject({ ready: true, other: [] });
      expect(await claim('docs:C', 'why-current')).toMatchObject({ status: 200 });
    } finally {
      output.mockRestore();
      fetch.mockRestore();
    }
  });

  it('an administrator’s key file signs a request Baton accepts; another key is unauthenticated', async () => {
    const file = join(dir, 'admin');
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]).status).toBe(0);
    const other = join(dir, 'other');
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', other]);
    // ssh-keygen signs at the wall clock: Baton's clock is set to it.
    await setClock(Date.now());
    await setAdminKeys({ publicKey: readFileSync(`${file}.pub`, 'utf8').trim() } as TestKey);
    const fetchImpl = (url: string, init: RequestInit) => hostCall(new Request(url, init));
    const ok = await send(ORIGIN, plan('admin', ['open']), file, fetchImpl);
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ url: expect.stringMatching(/\/login#[0-9a-f]{64}$/) });
    expect(await send(ORIGIN, plan('admin', ['open']), other, fetchImpl)).toMatchObject({ status: 401, json: { code: 'unauthenticated' } });
  });

  it('S-BTN-185: a non-FIDO human ownership approval displays the exact request without a code prompt', async () => {
    const file = join(dir, 'human');
    const added = join(dir, 'new-owner.pub');
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]).status).toBe(0);
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'new-owner')]).status).toBe(0);
    await setClock(Date.now());
    const human = readFileSync(`${file}.pub`, 'utf8').trim();
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setHumanKeys(human);
    await setAdminKeys(admin);
    expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [human] })).toMatchObject({ status: 200 });
    const stderr: string[] = [];
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => { stderr.push(String(chunk)); return true; });
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'POST') {
        const headers = new Headers(init.headers);
        expect(stderr.join('')).toContain(`"@method": POST\n"@authority": ${new URL(ORIGIN).host}\n"@path": /v1/owner/docs/owners`);
        expect(stderr.join('')).toContain(`"content-digest": ${headers.get('Content-Digest')}`);
        expect(stderr.join('')).toContain(`Request body:\n${JSON.stringify(JSON.parse(String(init.body)), null, 2)}`);
        expect(stderr.join('')).not.toContain(' to sign:');
      }
      return hostCall(new Request(url, init));
    });
    try {
      expect(await main(['owner', 'owners', 'docs', '--add', added, '--dev', '-i', file, '--url', ORIGIN]), stderr.join('')).toBe(0);
      expect(fetch).toHaveBeenCalledWith(`${ORIGIN}/v1/owner/docs/owners`, expect.objectContaining({ method: 'POST' }));
    } finally {
      fetch.mockRestore();
      out.mockRestore();
      err.mockRestore();
    }
  });

  it('baton key create makes an API key whose file -i sends as a bearer Baton accepts (R-BTN-159)', async () => {
    const file = join(dir, 'admin.key');
    const line = createApiKey(file, 'admin');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(`${file}.pub`, 'utf8').trim()).toBe(line);
    expect(line).toMatch(/^bak_[0-9a-f]{16} sha256:[0-9a-f]{64} admin$/);
    // Never over an existing key.
    expect(() => createApiKey(file)).toThrow('already exists');
    await setClock(Date.now());
    await setAdminKeys(line);
    const fetchImpl = (url: string, init: RequestInit) => hostCall(new Request(url, init));
    const ok = await send(ORIGIN, plan('admin', ['open']), file, fetchImpl);
    expect(ok.status).toBe(200);
    // The owner-key flag reads the public line from its file, as it reads an SSH public key.
    expect(plan('admin', ['repo', 'add', 'o/r', '--owner-key', `${file}.pub`]).body?.owner_keys).toEqual([line]);
  });

  it('S-BTN-126: send attaches a bearer only over HTTPS or loopback HTTP', async () => {
    const file = join(dir, 'transport.key');
    createApiKey(file);
    const request = { method: 'GET', path: '/v1/actions' };
    const transport = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    await expect(send('http://baton.example.test', request, file, transport)).rejects.toThrow('Baton bearer credentials require HTTPS');
    expect(transport).not.toHaveBeenCalled();
    for (const origin of ['https://baton.example.test', 'http://localhost:8787', 'http://127.0.0.1:8787', 'http://[::1]:8787']) {
      await expect(send(origin, request, file, transport)).resolves.toMatchObject({ status: 200 });
      expect(transport).toHaveBeenLastCalledWith(`${origin}${request.path}`, expect.objectContaining({
        headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer bak_/) }),
      }));
    }
  });

  it('S-BTN-100: baton help with an API key prints the server’s action list', async () => {
    const file = join(dir, 'help.key');
    await setAdminKeys(createApiKey(file, 'help'));
    const batonFetch = vi.fn((url, init) => hostCall(new Request(url, init)));
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) =>
      String(url).startsWith('https://registry.npmjs.org/') ? Promise.resolve(new Response('{}')) : batonFetch(url, init));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await expect(main(['help', '-i', join(dir, 'missing'), '--url', ORIGIN])).rejects.toThrow('released CLI only');
      await expect(main(['help', '--identity', '--dev', '--url', ORIGIN])).rejects.toThrow('released CLI only');
      expect(batonFetch).not.toHaveBeenCalled();
      expect(await main(['help', '-i', file, '--url', ORIGIN, '--dev'])).toBe(0);
      expect(batonFetch).toHaveBeenCalledTimes(1);
      expect(write.mock.calls.map(([text]) => String(text)).join('')).toContain('admin.repo.list');
      expect(write.mock.calls.map(([text]) => String(text)).join('')).not.toContain('owner.grant.list');
      write.mockClear();
      expect(await main(['help', '--json', '--dev', '-i', file, '--url', ORIGIN])).toBe(0);
      expect(JSON.parse(String(write.mock.calls[0][0])).actions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'admin.repo.list' })]));
      fetch.mockClear();
      write.mockClear();
      expect(await main(['help'])).toBe(0);
      expect(await main(['help', 'ticket'])).toBe(0);
      expect(write.mock.calls.map(([text]) => String(text)).join('')).toContain('baton ticket history TICKET | show TICKET');
      write.mockClear();
      expect(await main(['help', '--json'])).toBe(0);
      expect(JSON.parse(String(write.mock.calls[0][0])).topics).toHaveProperty('ticket');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
      fetch.mockRestore();
    }
  });
});

describe('a redirect or a non-JSON answer is a refusal, never success (B-80)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-cli-b80-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('send refuses a redirect without following it, and the command exits non-zero naming it', async () => {
    const file = join(dir, 'admin.key');
    createApiKey(file);
    const calls: string[] = [];
    const fetchImpl = async (url: string | URL, init: RequestInit) => {
      calls.push(`${init.method} ${String(url)} redirect=${init.redirect}`);
      return new Response(null, { status: 302, headers: { location: 'https://login.example.com/' } });
    };
    // send: the 3xx is an error naming the redirect — one request made, none to the login page.
    await expect(send(ORIGIN, plan('admin', ['open']), file, fetchImpl as typeof fetch)).rejects.toThrow(/a redirect answered .*\/v1\/admin\/login-links/);
    expect(calls).toEqual([`POST ${ORIGIN}/v1/admin/login-links redirect=error`]);
    // The command: main() refuses the same way, so the CLI never exits 0 on it. --dev: this
    // suite runs the CLI from this checkout, so it takes the B-138 override like any
    // development use (the guard's own test below runs it without).
    const was = globalThis.fetch;
    globalThis.fetch = fetchImpl as typeof fetch;
    try {
      await expect(main(['admin', 'open', '--dev', '-i', file, '--url', ORIGIN])).rejects.toThrow('a redirect answered');
    } finally {
      globalThis.fetch = was;
    }
  });

  it('a 2xx that is not JSON fails the command printing what it got; a JSON one keeps today’s behaviour', async () => {
    const file = join(dir, 'admin.key');
    createApiKey(file);
    const errs: string[] = [];
    const outs: string[] = [];
    const errWrite = process.stderr.write;
    const outWrite = process.stdout.write;
    process.stderr.write = ((chunk: any) => { errs.push(String(chunk)); return true; }) as typeof process.stderr.write;
    process.stdout.write = ((chunk: any) => { outs.push(String(chunk)); return true; }) as typeof process.stdout.write;
    const was = globalThis.fetch;
    try {
      // A login page's 200: non-zero, and what arrived is printed.
      globalThis.fetch = (async () => new Response('<!DOCTYPE html><html><body>sign in</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch;
      await expect(main(['admin', 'open', '--dev', '-i', file, '--url', ORIGIN])).resolves.toBe(1);
      expect(errs.join('')).toContain('answered no JSON');
      expect(errs.join('')).toContain('sign in');
      // An empty 2xx body fails the same way, named as empty.
      globalThis.fetch = (async () => new Response(null)) as typeof fetch;
      await expect(main(['admin', 'open', '--dev', '-i', file, '--url', ORIGIN])).resolves.toBe(1);
      expect(errs.join('')).toContain('(an empty body)');
      // A JSON 2xx keeps today's behaviour: printed, exit 0, nothing on stderr.
      errs.length = 0;
      globalThis.fetch = (async () => new Response(JSON.stringify({ url: 'https://baton.example.com/login#feedface' }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
      await expect(main(['admin', 'open', '--dev', '-i', file, '--url', ORIGIN])).resolves.toBe(0);
      expect(outs).toEqual(['https://baton.example.com/login#feedface\n']);
      expect(errs).toEqual([]);
    } finally {
      process.stderr.write = errWrite;
      process.stdout.write = outWrite;
      globalThis.fetch = was;
    }
  });

  it('baton admin against a URL that redirects exits non-zero and says why (B-80’s exit criterion)', async () => {
    const file = join(dir, 'admin.key');
    createApiKey(file);
    let answer: (res: http.ServerResponse) => void = () => { throw new Error('no answer set'); };
    const server = http.createServer((_req, res) => answer(res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    // spawn, not spawnSync: the server answers from this same event loop (B-80). --dev: the
    // spawned CLI runs from this checkout, so it passes the B-138 guard like any development use.
    const run = () => new Promise<{ status: number | null; stderr: string }>((resolve) => {
      const p = spawn('node', [join(import.meta.dirname, '../../cli/baton.mjs'), 'admin', 'open', '--dev', '-i', file, '--url', url]);
      let stderr = '';
      p.stdout.on('data', () => {});   // drained: the child must never block on a full pipe
      p.stderr.on('data', (d) => { stderr += d; });
      p.on('error', (e) => resolve({ status: null, stderr: `${e.message}\n${stderr}` }));
      p.on('close', (status) => resolve({ status, stderr }));
    });
    try {
      // A 302 to an Access-style login page: refused, never followed, and the command says why.
      answer = (res) => { res.writeHead(302, { location: 'https://login.example.com/' }); res.end(); };
      const redirected = await run();
      expect(redirected.status).not.toBe(0);
      expect(redirected.stderr).toContain('a redirect answered');
      // The login page that 302 used to lead to, answering 200 HTML: not success either.
      answer = (res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><body>sign in</body></html>'); };
      const page = await run();
      expect(page.status).not.toBe(0);
      expect(page.stderr).toContain('sign in');
    } finally {
      server.close();
    }
  }, 30_000);
});

// B-138: an owner or administrator key never signs with a working-tree CLI. The docs name
// `npx --yes @immediately-run/baton@<version>` only, and the CLI enforces it: from a git
// checkout (this suite's own) an owner or administrator command with `-i` exits 2, naming the
// pinned command for the same argv, unless `--dev` overrides — the development this checkout
// itself is. The other roles (the reads, `run`, the repository commands) still run from a
// checkout: they are the leg's own path, signed with a runner's key.
describe('an owner or administrator key never runs a working-tree CLI (B-138)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-cli-b138-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('workingTreeOf: this checkout for cli/ and a dist/ inside it, null for a released copy', () => {
    // This suite runs from the checkout: cli/baton.mjs sits in the working tree at its root.
    const root = workingTreeOf(join(import.meta.dirname, '..', '..', 'cli', 'baton.mjs'));
    expect(root).toBe(realpathSync(join(import.meta.dirname, '..', '..')));
    // A dist/ built inside the checkout is as pushable as its cli/: the same working tree.
    expect(workingTreeOf(join(root!, 'dist', 'baton.mjs'))).toBe(root);
    // A released copy — an npm-style install — has no .git at or above it.
    const released = join(dir, 'node_modules', '@immediately-run', 'baton', 'dist', 'baton.mjs');
    mkdirSync(dirname(released), { recursive: true });
    writeFileSync(released, '');
    expect(workingTreeOf(released)).toBeNull();
    // Round 1, the dotfiles pattern: a $HOME that is itself a git repository does not make a
    // released copy under it working-tree code — npm's node_modules boundary sits between the
    // .git and the file, and no branch of the outer tree owns what npm laid down.
    spawnSync('git', ['init', '-q', dir]);
    expect(workingTreeOf(released)).toBeNull();
  });

  it('the CLI run from this checkout with -i exits 2, naming the pinned command; --dev overrides', () => {
    const file = join(dir, 'owner.key');
    createApiKey(file);
    const cli = join(import.meta.dirname, '..', '..', 'cli', 'baton.mjs');
    const fetchOffline = `const fetchReal = globalThis.fetch;
      globalThis.fetch = (url, init) => new URL(url).hostname === 'registry.npmjs.org'
        ? Promise.reject(new Error('offline')) : fetchReal(url, init);`;
    const run = (...args: string[]) => spawnSync('node', [
      '--import', `data:text/javascript,${encodeURIComponent(fetchOffline)}`, cli, ...args,
    ], { encoding: 'utf8' });
    // The owner path: refused before anything else, with the pinned command for the same argv.
    const refused = run('owner', 'grants', 'baton', '-i', file, '--url', 'http://127.0.0.1:1');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain(`npx --yes '@immediately-run/baton@<version>' owner grants baton -i ${file}`);
    expect(refused.stderr).toContain('npm view @immediately-run/baton version');
    expect(refused.stderr).toContain('working tree');
    // Round 1: the suggested command survives a copy-paste — a key path with a space in it
    // arrives shell-quoted, not as two arguments.
    const spaced = join(dir, 'my keys');
    mkdirSync(spaced);
    const spacedKey = join(spaced, 'owner.key');
    createApiKey(spacedKey);
    const quoted = run('owner', 'grants', 'baton', '-i', spacedKey, '--url', 'http://127.0.0.1:1');
    expect(quoted.status).toBe(2);
    expect(quoted.stderr).toContain(`-i '${spacedKey}'`);
    // The administrator path refuses the same way.
    const admin = run('admin', 'state', '-i', file, '--url', 'http://127.0.0.1:1');
    expect(admin.status).toBe(2);
    expect(admin.stderr).toContain('B-138');
    // --dev overrides: the failure past the guard is the request's own (nothing listens there).
    const dev = spawnSync('node', [cli, 'owner', 'grants', 'baton', '--dev', '-i', file, '--url', 'http://127.0.0.1:1'], { encoding: 'utf8' });
    expect(dev.status).toBe(2);
    expect(dev.stderr).not.toContain('working tree');
    for (const [command, flag] of [
      [['token', 'revoke', 'baton', 'a'.repeat(16)], '--confirm'],
      [['settings', 'baton'], '--api-keys'],
      [['settings', 'baton'], '--no-api-keys'],
    ] as const) {
      const afterBoolean = spawnSync('node', [cli, 'owner', ...command, flag, '--dev', '-i', file, '--url', 'http://127.0.0.1:1'], { encoding: 'utf8' });
      expect(afterBoolean.stderr).not.toContain('working tree');
    }
    // Round 1: a --dev that sits in a *value* position is that value, not the override —
    // `--capabilities --dev` names the capability string "--dev", and the guard still refuses.
    const asValue = run('owner', 'grant', 'baton', '--capabilities', '--dev', '-i', file, '--url', 'http://127.0.0.1:1');
    expect(asValue.status).toBe(2);
    expect(asValue.stderr).toContain('working tree');
    // The other roles still run from a checkout: a read signed with any granted key is the
    // leg's own path, so it passes the guard (and fails on its request, as here).
    const board = spawnSync('node', [cli, 'board', 'baton', '-i', file, '--url', 'http://127.0.0.1:1'], { encoding: 'utf8' });
    expect(board.status).not.toBe(0);
    expect(board.stderr).not.toContain('working tree');
  }, 30_000);

  it('S-BTN-428: workingTreeRefusal pins the newest published version not above the checkout', async () => {
    const registry = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      'dist-tags': { latest: '999.0.0' },
      versions: { '0.1.8': {}, '0.1.4': {}, '999.0.0': {}, 'not-semver': {} },
    }));
    try {
      const refusal = main(['admin', '-i', 'unused key', 'repos']);
      await expect(refusal).rejects.toThrow('0.1.8 is the newest published version');
      await expect(refusal).rejects.toThrow('outside the Baton checkout: npx can select the local package here');
      await expect(refusal).rejects.toThrow("npx --yes @immediately-run/baton@0.1.8 admin -i 'unused key' repos");
      expect(registry).toHaveBeenCalledExactlyOnceWith('https://registry.npmjs.org/%40immediately-run%2Fbaton', {
        headers: { Accept: 'application/vnd.npm.install-v1+json' }, redirect: 'error', signal: expect.any(AbortSignal),
      });
    } finally {
      registry.mockRestore();
    }
  });

  // S-BTN-97 (command tree): these operator writes keep their released-CLI requirement.
  it.each([
    { noun: 'scope', verb: 'resolve', args: ['1'] },
    { noun: 'repo', verb: 'resync', args: ['baton'] },
    { noun: 'repo', verb: 'resolve', args: ['baton', 'retry', '--dry-run'] },
  ])('$noun $verb requires a released CLI without --dev', ({ noun, verb, args }) => {
    const cli = join(import.meta.dirname, '..', '..', 'cli', 'baton.mjs');
    const refused = spawnSync(process.execPath, [cli, noun, '--url', 'http://127.0.0.1:1', verb, ...args], { encoding: 'utf8' });
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/working tree.*\(B-138\)/);
  });

  it('main() refuses in-process the same way; --dev reaches the request', async () => {
    const file = join(dir, 'owner.key');
    createApiKey(file);
    const registry = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ versions: { '999.0.0': {} } }));
    try {
      await expect(main(['owner', 'grants', 'baton', '-i', file, '--url', ORIGIN])).rejects.toThrow(/working tree/);
      await expect(main(['board', 'baton', '--proxy-bearer'])).rejects.toThrow(/working tree/);
      await expect(main(['admin', 'open', '-i', file, '--url', ORIGIN])).rejects.toThrow("npx --yes '@immediately-run/baton@<version>'");
      // A value-position --dev is not the override in-process either.
      await expect(main(['owner', 'grant', 'baton', '--capabilities', '--dev', '-i', file, '--url', ORIGIN])).rejects.toThrow(/working tree/);
      // `owner sign`'s message (-m) and its paths after `--` are values too (B-127's command).
      await expect(main(['owner', '-i', file, 'sign', '-m', '--dev', '--', 'a'])).rejects.toThrow(/working tree/);
      await expect(main(['owner', '-i', file, 'sign', '-m', 'msg', '--', '--dev'])).rejects.toThrow(/working tree/);
    } finally {
      registry.mockRestore();
    }
    // --dev: the guard passes and the request itself goes out.
    const was = globalThis.fetch;
    const outWrite = process.stdout.write;
    process.stdout.write = ((chunk: any) => true) as typeof process.stdout.write;
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
    try {
      await expect(main(['owner', 'grants', 'baton', '--dev', '-i', file, '--url', ORIGIN])).resolves.toBe(0);
    } finally {
      globalThis.fetch = was;
      process.stdout.write = outWrite;
    }
  });

  it('S-BTN-72: sends literal need text unchanged through the owner CLI', async () => {
    const file = join(dir, 'owner.key');
    createApiKey(file);
    const args = ['-i', file, '--url', ORIGIN, 'need', 'met', 'docs', 'B-1', '2', '--'];
    const sent = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await expect(main(['owner', ...args, '--dev'])).rejects.toThrow(/working tree/);
      expect(sent).toHaveBeenCalledExactlyOnceWith('https://registry.npmjs.org/%40immediately-run%2Fbaton', expect.anything());
      sent.mockClear();
      for (const text of ['--json', '--approve release  ', '--url', '--home', '-i', '--dev', '--proxy-bearer', '--']) {
        await expect(main(['owner', '--dev', ...args, text])).resolves.toBe(0);
        expect(sent).toHaveBeenLastCalledWith(`${ORIGIN}/v1/owner/docs/tickets/B-1/needs/met`, expect.objectContaining({
          method: 'POST', body: JSON.stringify({ index: 2, text }),
        }));
      }
    } finally {
      sent.mockRestore();
      out.mockRestore();
    }
  });
});

describe('baton test-course: the command (R3-1248)', () => {
  it('exits 0 on a sound course and 1 naming each violation, needing no Baton or key', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-cli-kit-'));
    try {
      const course = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/courses/roadmap-pr/course.json'), 'utf8'));
      const dir = join(root, '.baton/courses/roadmap-pr');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'course.json'), JSON.stringify(course));
      const run = (...more: string[]) => spawnSync('node', [join(import.meta.dirname, '../../cli/baton.mjs'), 'test-course', root, 'roadmap-pr', ...more], { encoding: 'utf8', env: { ...process.env, BATON_URL: 'http://127.0.0.1:1' } });
      // no base resolves: an error naming --base, never a silent skip of the removal rule (round 1, 1-A-3)
      const nobase = run();
      expect([nobase.status, nobase.stderr]).toEqual([2, expect.stringContaining('pass --base REF')]);
      expect(run('--base', 'HAED').stderr).toContain('--base HAED: not a commit');
      const run2 = () => run('--base', 'none');
      const ok = run2();
      expect([ok.status, ok.stdout]).toEqual([0, expect.stringContaining('✓ no violations')]);
      expect(ok.stdout).toContain('with --base none (the removal rule is not checked)');
      expect(ok.stdout).toContain('no --board (live tickets not replayed)');
      mkdirSync(join(dir, 'legs'));
      writeFileSync(join(dir, 'legs/deploy.mjs'), '');
      const bad = run2();
      expect(bad.status).toBe(1);
      expect(bad.stdout).toContain('✗ legs-scripts: legs/deploy.mjs is no leg of the course');
      const usage = spawnSync('node', [join(import.meta.dirname, '../../cli/baton.mjs'), 'test-course', root], { encoding: 'utf8' });
      expect([usage.status, usage.stderr]).toEqual([2, expect.stringContaining('usage: baton test-course')]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('baton decision list: the CLI courier (R-BTN-80)', () => {
  const notice = (id: string, title: string, url?: string) => ({ notice_id: id, kind: 'decision', repository: 'docs', ticket: `docs:${id}`, title,
    decision: { id: `${id}-1`, asks: 'owner', ...(url ? { url } : {}) }, unblocks: [`docs:${id}`], created_at: 1 });

  it('prints control characters as U+FFFD, never as terminal instructions', () => {
    expect(plain('a\u001b]0;pwned\u0007b\nc\u2028d\u009be')).toBe('a\uFFFD]0;pwned\uFFFDb\uFFFDc\uFFFDd\uFFFDe');
    expect(formatDecision({ ticket: 'docs:E', title: 'Ship \u001b[31mit', decision: { id: 'E-1', asks: 'owner' } }))
      .toBe('docs:E — Ship \uFFFD[31mit\n  decision E-1 (asks owner)');
  });

  it('claims, prints each, then marks it sent; an answered one is no error; another refusal is', async () => {
    const calls: [string, string, unknown][] = [];
    const out: string[] = [];
    const replies: Record<string, { status: number; json: Record<string, unknown> }> = {
      'POST /v1/courier/notices/claim': { status: 200, json: { notices: [notice('A', 'First', 'https://github.com/o/r/pull/1'), notice('B', 'Second')] } },
      'POST /v1/courier/notices/A': { status: 200, json: { ok: true } },
      'POST /v1/courier/notices/B': { status: 409, json: { ok: false, code: 'closed', message: 'answered' } },
    };
    const request = async (method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      // Each notice is written before it is marked.
      if (path.endsWith('/A') && calls.length === 2) expect(out).toHaveLength(1);
      return replies[`${method} ${path}`];
    };
    expect(await listOnce(request, (t: string) => out.push(t))).toBe(2);
    expect(out).toEqual(['docs:A — First\n  decision A-1 (asks owner)\n  https://github.com/o/r/pull/1', 'docs:B — Second\n  decision B-1 (asks owner)']);
    expect(calls.map(([m, p, b]) => [m, p, b])).toEqual([
      ['POST', '/v1/courier/notices/claim', {}],
      ['POST', '/v1/courier/notices/A', { state: 'sent', channel: 'cli' }],
      ['POST', '/v1/courier/notices/B', { state: 'sent', channel: 'cli' }],
    ]);
    replies['POST /v1/courier/notices/B'] = { status: 403, json: { ok: false, code: 'forbidden', message: 'another courier' } };
    await expect(listOnce(request, () => {})).rejects.toThrow('marking B sent: 403 forbidden');
    replies['POST /v1/courier/notices/claim'] = { status: 401, json: { ok: false, code: 'unauthenticated', message: 'revoked' } };
    await expect(listOnce(request, () => {})).rejects.toThrow('401 unauthenticated revoked');
  });

  it('--all reads the open decisions once and claims nothing', async () => {
    const out: string[] = [];
    const paths: string[] = [];
    const request = async (method: string, path: string) => {
      paths.push(`${method} ${path}`);
      return { status: 200, json: { decisions: [{ ...notice('E', 'Open'), notice_state: null }] } };
    };
    expect(await listOnce(request, (t: string) => out.push(t), { all: true })).toBe(1);
    expect(paths).toEqual(['GET /v1/courier/decisions']);
    expect(out).toEqual(['docs:E — Open\n  decision E-1 (asks owner)\n  notice: none']);
  });

  it('B-133: a posted decision’s options print their computed actions beside the packet’s question', () => {
    // What the answer DOES — computed by Baton — is printed for each option, so the owner reads
    // the action and the exact answer command, never only the agent’s summary.
    expect(formatDecision({
      ticket: 'docs:E', title: 'Three failed rounds', repository: 'docs',
      decision: { id: 'review-rounds-3', asks: 'owner', question: 'Merge after three failed rounds?', options: [
        { id: 'merge', action: 'records this answer, closes the decision and its notices, and unblocks the ticket' },
        { id: 'round', action: 'records this answer, closes the decision and its notices, and unblocks the ticket, granting the leg ‘review’ 1 more run beyond the course’s max_runs' },
      ] },
      unblocks: ['docs:E'],
    })).toBe([
      'docs:E — Three failed rounds',
      '  decision review-rounds-3 (asks owner)',
      '  Merge after three failed rounds?',
      '  (merge) records this answer, closes the decision and its notices, and unblocks the ticket',
      '  (round) records this answer, closes the decision and its notices, and unblocks the ticket, granting the leg ‘review’ 1 more run beyond the course’s max_runs',
      '  answer: baton owner resolve docs docs:E review-rounds-3 merge|round',
    ].join('\n'));
  });

  it('--watch asks once a minute until stopped', async () => {
    const stop = new AbortController();
    const waits: number[] = [];
    let passes = 0;
    const warned: string[] = [];
    const request = async () => {
      passes++;
      // The second pass finds Baton unreachable: reported, and the watch goes on.
      if (passes === 2) throw new Error('fetch failed');
      return { status: 200, json: { notices: [] } };
    };
    const sleep = async (ms: number) => {
      waits.push(ms);
      if (waits.length === 3) stop.abort();
    };
    await watch(request, () => {}, { signal: stop.signal, sleep, warn: (t: string) => warned.push(t) });
    expect(passes).toBe(3);
    expect(warned).toEqual(['baton decision list: fetch failed; trying again in a minute']);
    expect(waits).toEqual([WATCH_EVERY_MS, WATCH_EVERY_MS, WATCH_EVERY_MS]);
    expect(WATCH_EVERY_MS).toBe(60_000);
  });
});

describe('baton owner policy: the CLI of §12.8 (B-145)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-cli-policy-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const READ = {
    repository: 'ops', version: 4, hash: 'a'.repeat(64),
    policy: { human_key: 'any', floors: ['independent-review'], approvers: { members: ['owner'], trust: ['owner'], policy: ['owner'] } },
    guarantees: {}, floors: [], at: 1,
  };

  it('policyDiff lists the knobs a file would change, key order aside', () => {
    expect(policyDiff(READ.policy, { ...READ.policy, human_key: 'hardware' })).toEqual(['human_key']);
    expect(policyDiff(READ.policy, { human_key: 'any', floors: ['independent-review'], approvers: { policy: ['owner'], members: ['owner'], trust: ['owner'] } })).toEqual([]);
    expect(policyDiff({ ...READ.policy, outbox: { 'forge-check': { deliverers: ['courier'], trust: 'any' } } }, READ.policy)).toEqual([]);
  });

  it('show, set, apply, log and the floor commands each make their one request (set on the version --base names)', async () => {
    const file = join(dir, 'owner.key');
    createApiKey(file);
    const policyFile = join(dir, 'policy.json');
    writeFileSync(policyFile, JSON.stringify({ ...READ.policy, human_key: 'hardware' }));
    const requests: { method: string; path: string; body: unknown }[] = [];
    const was = globalThis.fetch;
    const outs: string[] = [];
    const outWrite = process.stdout.write;
    process.stdout.write = ((chunk: any) => { outs.push(String(chunk)); return true; }) as typeof process.stdout.write;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      const body = init?.body == null ? undefined : JSON.parse(String(init.body));
      requests.push({ method: (init?.method ?? 'GET') as string, path: new URL(u).pathname + new URL(u).search, body });
      if (u.endsWith('/policy') && (init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify(READ), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      // --dev: this suite runs the CLI from this checkout — the B-138 override a development
      // use takes (the guard's own test below runs the same command without it).
      const run = (args: string[]) => main(['owner', 'policy', ...args, '-i', file, '--dev', '--url', ORIGIN]);
      await expect(run(['show', 'ops'])).resolves.toBe(0);
      await expect(run(['diff', 'ops', policyFile])).resolves.toBe(0);
      await expect(run(['log', 'ops', '--after', '2'])).resolves.toBe(0);
      await expect(run(['set', 'ops', policyFile, '--base', '4'])).resolves.toBe(0);
      await expect(run(['apply', 'ops', 'protected', '--base', '5'])).resolves.toBe(0);
      await expect(main(['owner', '-i', file, 'policy', 'apply', 'ops', 'protected', '--base', '5', '--dry-run', '--dev', '--url', ORIGIN])).resolves.toBe(0);
      await expect(run(['floor', 'add', 'ops', 'control-paths-human', '--base', '4'])).resolves.toBe(0);
      await expect(run(['floor', 'remove', 'ops', 'independent-review', '--base', '4', '--yes'])).resolves.toBe(0);
      // Round 1, findings 9 and 10: `set` without --base refuses rather than fetch-and-overwrite
      // (the compare-and-set builds on the version the operator read), and `baton owner -i KEY
      // policy show REPO` — the documented form — reaches the policy commands.
      await expect(run(['set', 'ops', policyFile])).rejects.toThrow(/--base/);
      for (const flag of ['--base', '-i', '--identity', '--url', '--home']) {
        await expect(run(['apply', 'ops', 'protected', flag, '--dry-run', '--base', '5'])).rejects.toThrow(`${flag} needs a value`);
      }
      await expect(main(['owner', '-i', file, 'policy', 'show', 'ops', '--dev', '--url', ORIGIN])).resolves.toBe(0);
    } finally {
      globalThis.fetch = was;
      process.stdout.write = outWrite;
    }
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /v1/repositories/ops/policy',
      'GET /v1/repositories/ops/policy',
      'GET /v1/owner/ops/policy/log?after=2',
      'PUT /v1/owner/ops/policy',
      'PUT /v1/owner/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/ops/policy',
    ]);
    // The compare-and-set builds on the version the operator named, never one the CLI fetched.
    expect(requests[3].body).toEqual({ base_version: 4, policy: { ...READ.policy, human_key: 'hardware' } });
    expect(requests[4].body).toEqual({ base_version: 5, preset: 'protected' });
    expect(requests[5].body).toEqual({ base_version: 5, preset: 'protected', dry_run: true });
    expect(requests[7].body).toEqual({ base_version: 4, policy: { ...READ.policy, floors: ['independent-review', 'control-paths-human'] } });
    expect(requests[9].body).toEqual({ base_version: 4, policy: { ...READ.policy, floors: [] } });
    // diff printed the one knob; show printed the read it verified the fields of.
    expect(outs.join('')).toContain('human_key');
  });

  it('B-121 round 1: with a home in force, the five shapes that take a second positional read the home — and the origin it names', async () => {
    // Round 1's finding: diff|set|apply|floor add|floor remove misindexed when the repository
    // was omitted (`policy diff f.json` planned GET /v1/owner/f.json/policy, the filename as
    // the repository). One home, ops, at the ORIGIN every request here calls — the default in
    // force, so the omitted --url is the home's origin too.
    const cfg = mkdtempSync(join(tmpdir(), 'baton-cli-policy-cfg-'));
    mkdirSync(join(cfg, 'baton'), { recursive: true });
    writeFileSync(join(cfg, 'baton', 'homes.json'), JSON.stringify({ default: 'ops', homes: { ops: { origin: ORIGIN, repository: 'ops' } } }));
    const savedXdg = process.env.XDG_CONFIG_HOME;
    const savedHome = process.env.BATON_HOME;
    const savedUrl = process.env.BATON_URL;
    process.env.XDG_CONFIG_HOME = cfg;
    delete process.env.BATON_HOME;
    delete process.env.BATON_URL;
    const file = join(dir, 'owner.key');
    createApiKey(file);
    const policyFile = join(dir, 'policy.json');
    writeFileSync(policyFile, JSON.stringify({ ...READ.policy, human_key: 'hardware' }));
    const requests: { method: string; path: string; body: unknown }[] = [];
    const was = globalThis.fetch;
    const outWrite = process.stdout.write;
    process.stdout.write = (() => true) as typeof process.stdout.write;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      const body = init?.body == null ? undefined : JSON.parse(String(init.body));
      requests.push({ method: (init?.method ?? 'GET') as string, path: new URL(u).pathname, body });
      if (u.endsWith('/policy') && (init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify(READ), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      // No --url: the home in force's origin is the one called (B-121 §3).
      const run = (args: string[]) => main(['owner', 'policy', ...args, '-i', file, '--dev']);
      await expect(run(['diff', policyFile])).resolves.toBe(0);
      await expect(run(['set', policyFile, '--base', '4'])).resolves.toBe(0);
      await expect(run(['apply', 'protected', '--base', '5'])).resolves.toBe(0);
      await expect(run(['floor', 'add', 'control-paths-human', '--base', '4'])).resolves.toBe(0);
      await expect(run(['floor', 'remove', 'independent-review', '--base', '4', '--yes'])).resolves.toBe(0);
      // A named repository (two positionals) still wins over the home.
      await expect(run(['diff', 'docs', policyFile])).resolves.toBe(0);
    } finally {
      globalThis.fetch = was;
      process.stdout.write = outWrite;
      for (const [n, v] of [['XDG_CONFIG_HOME', savedXdg], ['BATON_HOME', savedHome], ['BATON_URL', savedUrl]] as const) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(cfg, { recursive: true, force: true });
    }
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /v1/repositories/ops/policy',
      'PUT /v1/owner/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/ops/policy',
      'PUT /v1/owner/ops/policy',
      'GET /v1/repositories/docs/policy',
    ]);
    // The one-positional `set` carried the file's policy, not a repository-shaped confusion.
    expect(requests[1].body).toEqual({ base_version: 4, policy: { ...READ.policy, human_key: 'hardware' } });
  });
});

describe('baton owner sign / verify-config (B-127 item 6, round 1: the command shipped untested)', () => {
  let dir: string;
  let keyFile: string;
  let ownerPub: string;
  let ownerFp: string;
  const g = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const add = (path: string) => g('add', path);
  const head = (): string => String(g('rev-parse', 'HEAD').stdout).trim();
  const commit = (...a: string[]): string => {
    g('commit', ...a);
    return head();
  };
  /** `main` with stdout captured, as the policy test runs it. --dev: this suite runs the CLI
   *  from this checkout — the B-138 override a development checkout passes. */
  let outs: string[] = [];
  let outWrite: typeof process.stdout.write;
  const run = (args: string[]) => main(['owner', '--dev', '-i', keyFile, ...args]);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-owner-sign-'));
    keyFile = join(dir, 'owner');
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile, '-C', 'owner@test'], { stdio: 'ignore' });
    ownerPub = readFileSync(`${keyFile}.pub`, 'utf8').trim();
    ownerFp = /(\bSHA256:[A-Za-z0-9+/]{43}\b)/.exec(spawnSync('ssh-keygen', ['-lf', `${keyFile}.pub`], { encoding: 'utf8' }).stdout)![1];
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 'owner@test');
    g('config', 'user.name', 'owner test');
    mkdirSync(join(dir, '.baton'), { recursive: true });
    writeFileSync(join(dir, '.baton', 'baton.json'), '{}\n');
    outs = [];
    outWrite = process.stdout.write;
    process.stdout.write = ((chunk: any) => { outs.push(String(chunk)); return true; }) as typeof process.stdout.write;
  });
  afterEach(() => {
    process.stdout.write = outWrite;
    rmSync(dir, { recursive: true, force: true });
  });

  it('signs the named paths with the key, and the walk counts the commit it made', async () => {
    add('.baton/baton.json');
    const sha = commit('-m', 'the settings, unsigned');
    // The ceremony's shape: the state changes, and the owner signs that change.
    writeFileSync(join(dir, '.baton', 'baton.json'), '{"agent_command":"node ./agent.mjs"}\n');
    add('.baton/baton.json');
    await expect(run(['sign', '-m', 'the agent the fleet runs', '--repo', dir, '--', '.baton/baton.json'])).resolves.toBe(0);
    const signed = head();
    expect(signed).not.toBe(sha);
    // The commit the command made is exactly what require_signed_control counts (the unit
    // walk's verifier, the same one the sync and the runners run).
    const { signedControlOf } = await import('../../src/defaults/signed-control');
    const { nodeKeygen } = await import('../../src/shared/commitSign.mjs');
    const gitOf = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).stdout;
    expect(signedControlOf(signed, [{ public_key: ownerPub, fingerprint: ownerFp }], gitOf, nodeKeygen)!.groups.agent_command)
      .toMatchObject({ read: signed, key: ownerFp });
  }, 60_000);

  it('refuses: no path, an unknown flag, a missing value, and a flag-shaped -m/--repo value', async () => {
    await expect(run(['sign', '-m', 'x', '--repo', dir])).rejects.toThrow(/names no path/);
    await expect(run(['sign', '--nope', '--repo', dir, '--', '.baton/baton.json'])).rejects.toThrow(/not a flag of `baton owner sign`/);
    await expect(run(['sign', '-m', '--repo', dir, '--', '.baton/baton.json'])).rejects.toThrow(/-m needs a plain value/);
    // Round 1's token filter: `-m --url` used to lose the value token to the `-i`/`--url`
    // filter and misparse into a confusing refusal; the flag-shaped value is now refused
    // by name, before the filter runs.
    await expect(run(['sign', '-m', '--url', '--repo', dir, '--', '.baton/baton.json'])).rejects.toThrow(/-m needs a plain value/);
    await expect(run(['sign', '-m', 'x', '--repo', '-i', '--', '.baton/baton.json'])).rejects.toThrow(/--repo needs a plain value/);
  });

  it('verify-config reads the keys with the owner key and walks the checkout it names — and the checkout it stands in', async () => {
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'settings.json'), '{"hooks":{}}\n');
    add('.claude/settings.json');
    commit('-m', 'an unsigned agent config');
    const was = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      calls.push(new URL(u).pathname);
      return new Response(JSON.stringify({ keys: [{ public_key: ownerPub, fingerprint: ownerFp }] }), { status: 200 });
    }) as typeof fetch;
    const cwd = process.cwd();
    try {
      // The --checkout form…
      await expect(run(['--url', ORIGIN, 'verify-config', 'docs', '--checkout', dir])).resolves.toBe(1);
      expect(calls).toEqual(['/v1/owner/docs/signing-keys']);
      expect(outs.join('')).toContain('.claude/settings.json was last changed by unsigned commit');
      // …and the no---checkout form the usage line itself documents (round 1: it always hit
      // the usage error), which walks the directory it stands in.
      process.chdir(dir);
      await expect(run(['--url', ORIGIN, 'verify-config', 'docs'])).resolves.toBe(1);
      expect(outs.join('').match(/refusing to open a privileged session/g)).toHaveLength(2);
    } finally {
      globalThis.fetch = was;
      process.chdir(cwd);
    }
  }, 60_000);

  it('B-121 round 1: --home rides between owner and the word, and verify-config\'s REPOSITORY is optional in the home in force', async () => {
    // Round 1: the clean/flagsOf strip knew only -i/--url, so `owner --home X verify-config …`
    // never dispatched (the flag's value sat where the subcommand is looked for), and the
    // REPOSITORY position never became optional. One home, docs, at ORIGIN — the default.
    const cfg = mkdtempSync(join(tmpdir(), 'baton-owner-sign-cfg-'));
    mkdirSync(join(cfg, 'baton'), { recursive: true });
    writeFileSync(join(cfg, 'baton', 'homes.json'), JSON.stringify({ default: 'docs', homes: { docs: { origin: ORIGIN, repository: 'docs' }, fieldhouse: { origin: ORIGIN, repository: 'fieldhouse' } } }));
    const saved: Record<string, string | undefined> = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, BATON_HOME: process.env.BATON_HOME, BATON_URL: process.env.BATON_URL };
    process.env.XDG_CONFIG_HOME = cfg;
    delete process.env.BATON_HOME;
    delete process.env.BATON_URL;
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'settings.json'), '{"hooks":{}}\n');
    add('.claude/settings.json');
    commit('-m', 'an unsigned agent config');
    const calls: string[] = [];
    const was = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      calls.push(new URL(u).origin + new URL(u).pathname);
      return new Response(JSON.stringify({ keys: [{ public_key: ownerPub, fingerprint: ownerFp }] }), { status: 200 });
    }) as typeof fetch;
    try {
      // --home riding, the repository still named: the named REPOSITORY wins over the home,
      // and the origin called is the home in force's (no --url given).
      await expect(run(['--home', 'fieldhouse', 'verify-config', 'docs', '--checkout', dir])).resolves.toBe(1);
      expect(calls).toEqual([`${ORIGIN}/v1/owner/docs/signing-keys`]);
      // The REPOSITORY omitted: the home in force's repository, its origin called.
      calls.length = 0;
      await expect(run(['verify-config', '--checkout', dir])).resolves.toBe(1);
      expect(calls).toEqual([`${ORIGIN}/v1/owner/docs/signing-keys`]);
      // --home riding before sign dispatches it (a local git command; the home names nothing
      // to it) — round 1 left this on the generic owner usage error.
      await expect(run(['--home', 'fieldhouse', 'sign', '-m', 'x', '--repo', dir])).rejects.toThrow(/names no path/);
    } finally {
      globalThis.fetch = was;
      for (const [n, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(cfg, { recursive: true, force: true });
    }
    expect(outs.join('').match(/was last changed by unsigned commit/g)).toHaveLength(2);
  }, 60_000);
});

// B-7 (R-BTN-116, R-BTN-127): `baton decision answer` — a person's answer to the ticket's queued
// person leg, one `std:decision@1` through the attestations route, signed with an owner key of
// the repository or a human-only key. The planning is pure (the request above), `--ref` optional.
describe('baton decision answer (R-BTN-116, R-BTN-127)', () => {
  it('plans one POST per ticket and option, with the ref when given', () => {
    expect(answerPlan('docs:B-7', 'ship')).toEqual({
      method: 'POST', path: '/v1/repositories/docs/attestations',
      body: { type: 'std:decision@1', subject: { ticket: 'B-7' }, value: { option: 'ship' } },
    });
    expect(answerPlan('docs:B-7', 'hold', 'f'.padEnd(40, '1')).body.value).toEqual({ option: 'hold', ref: 'f'.padEnd(40, '1') });
  });

  it('refuses a ticket that is not <repository>:<id>', () => {
    expect(() => answerPlan('B-7', 'ship')).toThrow('the ticket is <repository>:<id>');
  });
});

// B-254 (R-BTN-197): the client versions the CLI and Baton state about each other. The CLI's
// every request says its version (`Baton-Client`, `+dev` from this working tree), the first
// answer above it draws the warning once per command, and `admin settings set` gains the
// recommendation flag. The server half is S-BTN-227 on both hosts.
import { CLIENT_VERSION_MAX, clientVersionOf, compareVersions, parseClientVersions } from '../../src/shared/versions.mjs';
import { clientVersion } from '../../cli/baton.mjs';

describe('the client versions the CLI states and answers (R-BTN-197, B-254)', () => {
  it('semver precedence: +dev takes no part, prereleases rank below releases, identifiers numerically', () => {
    expect(compareVersions('0.1.4+dev', '0.1.4')).toBe(0);
    expect(compareVersions('0.1.3', '0.1.4')).toBeLessThan(0);
    expect(compareVersions('0.1.4', '0.1.3')).toBeGreaterThan(0);
    expect(compareVersions('0.1.5', '0.1.4-rc.1')).toBeGreaterThan(0);
    expect(compareVersions('0.1.4-rc.2', '0.1.4-rc.10')).toBeLessThan(0);
    expect(compareVersions('0.1.4-rc.2', '0.1.4-rc.2')).toBe(0);
    expect(compareVersions('0.1.4-rc.1', '0.1.4-rc.1+b1')).toBe(0);
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(clientVersionOf('baton/0.1.4+dev')).toBe('0.1.4+dev');
    expect(clientVersionOf('baton/0.1.4')).toBe('0.1.4');
    expect(clientVersionOf('other/1.0.0')).toBeNull();
    expect(clientVersionOf(undefined)).toBeNull();
    // R-BTN-33: a short validated string — a claim past the bound is no statement at all.
    expect(clientVersionOf(`baton/0.1.4-${'a'.repeat(CLIENT_VERSION_MAX)}`)).toBeNull();
    expect(clientVersionOf(`baton/0.1.4-${'a'.repeat(CLIENT_VERSION_MAX - '0.1.4-'.length)}`)).toBe(`0.1.4-${'a'.repeat(CLIENT_VERSION_MAX - '0.1.4-'.length)}`);
    expect(parseClientVersions('min=0.1.4, recommended=0.1.5')).toEqual({ min: '0.1.4', recommended: '0.1.5' });
    expect(parseClientVersions('an intermediary wrote this')).toBeNull();
  });

  it('clientVersion names the package version, +dev from this checkout (B-138\'s guard)', () => {
    expect(clientVersion()).toMatch(/^baton\/\d+\.\d+\.\d+\+dev\.[0-9a-f]{12}$/);
  });

  it('send carries Baton-Client and warns once below the recommendation, the command still running', async () => {
    vi.resetModules();
    const fresh = await import('../../cli/baton.mjs');
    const wrote: string[] = [];
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((c) => { wrote.push(String(c)); return true; });
    try {
      const file = join(tmpdir(), `baton-key-${process.pid}-${Date.now()}`);
      createApiKey(file, 'admin');
      let named: unknown;
      // The stand-in answers with the versions the test names, not ones tied to the checkout's
      // package version: the release commit that bumps it (the very release RECOMMENDED_CLIENT
      // names) must leave this test deciding for itself which client is old.
      const answering = (recommended: string) => (_url: string, init: RequestInit) => {
        named = (init.headers as Record<string, string>)['Baton-Client'];
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), {
          status: 200, headers: { 'Content-Type': 'application/json', 'Baton-Client-Versions': `min=0.1.4, recommended=${recommended}` },
        }));
      };
      // A command's own request names the checkout's version (B-138's `+dev` here) — whatever
      // the package says, an answer at or below it says nothing.
      const out = await fresh.send(ORIGIN, { method: 'GET', path: '/v1/admin/state' }, file, answering('0.1.4') as typeof fetch);
      expect([out.status, out.json]).toEqual([200, { ok: true }]);
      expect(String(named)).toMatch(/^baton\/\d+\.\d+\.\d+/);
      expect(wrote).toEqual([]);
      // A client the test names through send's own seam — a CLI this code never shipped as —
      // below the recommendation: the warning prints once, and the command's answer is untouched.
      await fresh.send(ORIGIN, { method: 'GET', path: '/v1/admin/state' }, file, answering('0.1.5') as typeof fetch, 'baton/0.1.3');
      expect(wrote.filter((w) => w.includes('this CLI is baton/0.1.3') && w.includes('recommends 0.1.5 and refuses below 0.1.4'))).toHaveLength(1);
      // The next answer of the same command says nothing more.
      await fresh.send(ORIGIN, { method: 'GET', path: '/v1/admin/state' }, file, answering('0.1.5') as typeof fetch, 'baton/0.1.3');
      expect(wrote.filter((w) => w.includes('this CLI is baton/'))).toHaveLength(1);
    } finally {
      err.mockRestore();
    }
  });

  it('admin settings set --recommended-client plans the field, none clearing to the code\'s default', () => {
    expect(plan('admin', ['settings', 'set', '--recommended-client', '0.1.6'])).toEqual({
      method: 'PUT', path: '/v1/admin/settings', body: { recommended_client: '0.1.6' },
    });
    expect(plan('admin', ['settings', 'set', '--recommended-client', 'none']).body).toEqual({ recommended_client: null });
    expect(plan('admin', ['settings', 'set', '--session-hosts', 'claude.ai', '--recommended-client', '0.1.6']).body)
      .toEqual({ session_hosts: ['claude.ai'], recommended_client: '0.1.6' });
    expect(() => plan('admin', ['settings', 'set'])).toThrow(/--recommended-client/);
  });

  it('S-BTN-441: admin settings set --recommended-dibber plans the recommendation', () => {
    expect(plan('admin', ['settings', 'set', '--recommended-dibber', '0.8.0'])).toEqual({
      method: 'PUT', path: '/v1/admin/settings', body: { recommended_dibber: '0.8.0' },
    });
    expect(() => plan('admin', ['settings', 'set'])).toThrow(/--recommended-dibber/);
  });
});
