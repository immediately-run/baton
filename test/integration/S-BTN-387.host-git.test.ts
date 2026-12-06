import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST } from '#host';
import { fetchCourse } from '../../src/defaults/course-tree';
import { openRequestPr, requestForge } from '../../src/defaults/forge';
import { readForgeFacts } from '../../src/defaults/forges/facts';
import { forgeClient } from '../../src/defaults/forges';
import { hostOf, slugOfUrl } from '../../src/defaults/forges/remote';
import { fromRemote } from '../../src/defaults/forges/targets';
import { homeOfCheckout } from '../../src/defaults/homes';
import { prClose } from '../../src/defaults/pr-close';
import { repoOfUrl } from '../../src/runner/audit';
import { verifiedArtifactBase } from '../../src/runner/contracts';
import { homeScope } from '../../src/runner/home';
import { startObserved } from '../../src/runner/lifecycle';

describe.runIf(HOST === 'local')('host git routing', () => {
  const gate = 'https://192.0.2.10:8443';
  const api = `${gate}/api/v3`;
  const webBase = 'https://github.com/acme/app';
  const repository = { forge: 'github', path: 'acme/app', webBase } as const;
  let dir: string;

  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-host-git-'));
    const tokenFile = join(dir, 'token');
    writeFileSync(tokenFile, 'test-gate-token\n');
    vi.stubEnv('BATON_GITHUB_GIT_URL', gate);
    vi.stubEnv('BATON_GITHUB_API_URL', api);
    vi.stubEnv('BATON_GITHUB_TOKEN_FILE', tokenFile);
    vi.stubEnv('BATON_PR_AUTHOR', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { force: true, recursive: true });
  });

  it.each(['.git', ''])('reads a gate checkout (%j suffix) as the public repository in homes, sync, request and close', async (suffix) => {
    const remote = `${gate}/acme/app${suffix}`;
    git('init', '-q');
    git('remote', 'add', 'origin', remote);
    mkdirSync(join(dir, '.baton'));
    writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ baton_url: 'https://baton.example', repos: { project: 'acme/app' } }));
    expect(homeOfCheckout(dir).repository).toBe('project');
    expect(homeScope(dir)).toEqual(['acme/app']);
    expect(repoOfUrl(remote)).toBe('acme/app');
    expect(fromRemote(remote)).toEqual(repository);
    expect(fromRemote(`${webBase}.git`)).toEqual(repository);
    expect(fromRemote('https://192.0.2.10:9443/acme/app.git')).toBeNull();
    expect(fromRemote(`${gate}/nested/acme/app.git`)).toBeNull();

    const head = 'claude/B-1-example';
    const pr = `${webBase}/pull/1`;
    const comment = `${pr}#issuecomment-2`;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-gate-token');
      const url = new URL(String(input));
      expect(url.origin).toBe(gate);
      if (url.pathname.endsWith('/comments')) return Response.json({ html_url: comment });
      if (init?.method === 'POST') return Response.json({ html_url: pr });
      expect(url.pathname).toBe('/api/v3/repos/acme/app/pulls');
      return Response.json([{ number: 1, html_url: pr, head: { ref: head, sha: 'a'.repeat(40), repo: { id: 1 } }, base: { repo: { id: 1 } } }]);
    });
    vi.stubGlobal('fetch', fetchImpl);
    expect(await readForgeFacts(dir, () => {}, () => false)).toMatchObject([{ repository: 'acme/app', url: pr }]);
    expect(requestForge(undefined, remote)).toBe('github');
    expect(await openRequestPr({ forge: 'github', host: hostOf(remote)!, repo: slugOfUrl(remote), title: 'Request', base: 'main', head }, undefined)).toBe(pr);
    expect(await prClose({ checkout: dir, ticket: { id: 'B-1' }, leg: 'review' }, { verdict: 'approve' }, (cmd, args) => {
      expect(cmd).toBe('git');
      return args[0] === 'branch' ? head : git(...args);
    })).toBe(comment);
  });

  it('uses the git base for the course-source lookup', async () => {
    // Stop before any network call, but capture the actual ls-remote URL assembled by the CLI.
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), '#!/bin/sh\nif [ "$1" = ls-remote ]; then echo "$3" >&2; exit 1; fi\n', { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    await expect(fetchCourse({ provider: 'github', namespace: 'Acme', repository: 'App', course: 'sample', pinned: true, ref: 'a'.repeat(40) }, join(dir, 'cache')))
      .rejects.toThrow(`${gate}/acme/app.git`);
  });

  it.each([gate, `${gate}/path`, `http://${new URL(gate).host}`, `${gate}?`, `${gate}#`, 'https://user@192.0.2.10:8443'])('refuses misconfigured git base %s before REST or gh', async (value) => {
    vi.stubEnv('BATON_GITHUB_GIT_URL', value);
    if (value === gate) {
      vi.stubEnv('BATON_GITHUB_API_URL', undefined);
      vi.stubEnv('BATON_GITHUB_TOKEN_FILE', undefined);
      expect(fromRemote(`${gate}/acme/app.git`)).toEqual(repository);
    }
    const fetchImpl = vi.fn<typeof fetch>();
    const run = vi.fn();
    await expect(async () => forgeClient(repository, { fetchImpl, run, checkout: dir }).listOpenPrs())
      .rejects.toThrow(/BATON_GITHUB_GIT_URL.*BATON_GITHUB_API_URL.*BATON_GITHUB_TOKEN_FILE/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps credentialless artifact identity reads on the public REST origin', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe('https://api.github.com/repositories/1');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      return Response.json({ id: 1, owner: { id: 2 }, full_name: 'acme/app' });
    }));
    await expect(verifiedArtifactBase({ forge: 'github', host: 'github.com', web_base: webBase, repo_id: '1', owner_id: '2' })).resolves.toBe(webBase);
  });

  it('removes host routing variables at executor start without changing the host environment', async () => {
    const start = vi.fn(async () => ({ session_id: 'session' }));
    await startObserved({ start, stop: vi.fn() }, { brief: { kind: 'leg', session_id: 'session', checkout: dir, paths: [], wrapper: 'stub', env: {
      BATON_GITHUB_GIT_URL: gate, BATON_GITHUB_API_URL: api, BATON_GITHUB_TOKEN_FILE: 'host-only', BATON_LEG: 'implement',
    } } });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ brief: expect.objectContaining({ env: { BATON_LEG: 'implement' } }) }));
    expect(process.env.BATON_GITHUB_GIT_URL).toBe(gate);
  });
});
