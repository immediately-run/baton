import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST } from '#host';
import { fetchCourse } from '../../src/defaults/course-tree';
import { stationsPr, type PrFact } from '../../src/defaults/course-pr';
import { openRequestPr, requestForge } from '../../src/defaults/forge';
import { readForgeFacts } from '../../src/defaults/forges/facts';
import { forgeClient } from '../../src/defaults/forges';
import { hostOf, slugOfUrl } from '../../src/defaults/forges/remote';
import { fromRemote } from '../../src/defaults/forges/targets';
import { homeOfCheckout } from '../../src/defaults/homes';
import { prClose } from '../../src/defaults/pr-close';
import { commitsOf } from '../../src/defaults/pr-markers';
import { dependencyGitState, reconcileAnswer, verifyNoDependencyWork, type PrExec } from '../../src/defaults/pr-verify';
import { makeLeg } from '../../src/defaults/stub-runtime';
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

  it.each(['draft', 'moved', 'ready'] as const)('S-BTN-377 hands off a routed draft after a green gate (%s)', async (state) => {
    const remote = join(dir, 'origin.git');
    const branch = 'claude/B-1-example';
    git('init', '-q', '--bare', '-b', 'main', remote);
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.test');
    git('config', 'commit.gpgsign', 'false');
    git('remote', 'add', 'origin', remote);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'exit 0' } }));
    git('add', 'package.json');
    git('commit', '-qm', 'Fixture');
    const oid = git('rev-parse', 'HEAD');
    git('push', '-q', 'origin', 'main', `HEAD:refs/heads/${branch}`);

    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const ghLog = join(dir, 'gh-called');
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\ntouch "$GH_LOG"\nexit 1\n', { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    vi.stubEnv('GH_LOG', ghLog);
    const details = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    let reread = false;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(gate);
      expect(url.pathname).toBe('/api/v3/repos/acme/app/pulls');
      expect(init?.method ?? 'GET').toBe('GET');
      reread ||= url.searchParams.has('head');
      return Response.json([{ number: 1, state: 'open', draft: !reread || state !== 'ready',
        head: { ref: branch, sha: reread && state === 'moved' ? 'b'.repeat(40) : oid, repo: { id: 1 } }, base: { repo: { id: 1 } } }]);
    }));
    const ctx = { checkout: dir, leg: 'run-tests', ticket: { id: 'B-1' }, claim: { station: 'pr-open', nonce: 'fixture' },
      snapshot: { sha: oid }, default_branch: 'main', forge_home: repository };
    const { standard, close } = makeLeg({ course: 'create-pr', leg: 'run-tests', reads: 'prs', spec: { tests: true },
      overridePath: '.baton/courses/create-pr/legs/run-tests.run.mjs', shipped: { instructions: null } });
    try {
      if (state === 'moved') {
        await expect(standard(ctx)).rejects.toMatchObject({ message: expect.stringContaining('the tested PR is no longer current') });
        expect(git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]).toBe(oid);
      } else {
        const result = await standard(ctx);
        expect(result).toMatchObject({ tests: 'green', tested: oid, next: state === 'draft' ? null : 'review' });
        if (state === 'draft') {
          expect(result).toMatchObject({ suspend: true, finished_self_loop: true,
            detail: `The gate passed. A person must mark the routed GitHub draft PR(s) ready for review: ${webBase}/pull/1` });
          expect(details).toHaveBeenCalledWith(expect.stringContaining(`${webBase}/pull/1`));
        } else {
          expect(result).not.toHaveProperty('detail');
        }
        const marker = await close(ctx, result);
        expect(git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]).toBe(marker);
        expect(git('show', '-s', '--format=%B', marker!)).toContain(`Baton-Tests: green\nBaton-Tested: ${oid}`);
        if (state === 'draft') {
          const commits = commitsOf((args) => git(...args), [marker!]);
          const outputs = 'outputs' in result ? result.outputs : undefined;
          const ticket = { id: 'B-1', course_id: 'create-pr', title: 'Fixture', requires: [], operator_only: false, expedite: false,
            depends_on: [], blocked_by: [], repos: [] };
          const fact: PrFact = { number: 1, head: branch, state: 'open', draft: true, commits, url: `${webBase}/pull/1`, pushedAt: 0, checks: [], reviews: [] };
          const place = (change: Partial<PrFact> = {}, base = oid, recorded = true) => stationsPr({
            tickets: [ticket], facts: [{ ...fact, ...change }], closed: new Set(), defaultHead: base,
            graph: { legs: { 'run-tests': {}, reconcile: {} } },
            baton: { legs: [{ ticket: ticket.id, leg: 'run-tests', claim_nonce: 'fixture', evidence: marker!, reached: 'pr-open',
              ...(recorded ? { outputs } : {}) }] },
          }).stations[ticket.id].next;
          const manualWait = [{ leg: 'run-tests', state: 'waiting', waiting_on: 'owner' }];
          const retest = [{ leg: 'run-tests', state: 'ready', waiting_on: null }];
          expect(place()).toEqual(manualWait);
          expect(place()).toEqual(manualWait);
          expect(place({ draft: false })).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
          expect(place({}, 'b'.repeat(40))).toEqual(retest);
          expect(place({ commits: [...commits, { sha: 'b'.repeat(40), parent: marker!, at: 1, empty: false, message: 'New work' }] })).toEqual(retest);
          expect(place({}, oid, false)).toEqual(retest);
          expect(place({ url: `${webBase}/pull/2` })).toEqual(retest);
        }
      }
      expect(reread).toBe(true);
      expect(existsSync(ghLog)).toBe(false);
    } finally {
      details.mockRestore();
    }
  });

  it('S-BTN-377 waits on a routed sibling-only draft while its recorded CI head is current', async () => {
    const branch = 'claude/B-1-example';
    const head = 'a'.repeat(40);
    const sibling = { forge: 'github', path: 'acme/lib', webBase: 'https://github.com/acme/lib' } as const;
    const url = `${sibling.webBase}/pull/1`;
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Fixture');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'B-1.mdx'), '---\nid: B-1\nrepos: [acme/lib]\n---\n');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      const request = new URL(String(input));
      expect(request.origin).toBe(gate);
      expect(init?.method ?? 'GET').toBe('GET');
      if (request.pathname === '/api/v3/repos/acme/app/pulls') return Response.json([]);
      if (request.pathname === `/api/v3/repos/acme/lib/commits/${head}/check-runs`) {
        return Response.json({ check_runs: [{ conclusion: 'success' }] });
      }
      expect(request.pathname).toBe('/api/v3/repos/acme/lib/pulls');
      return Response.json([{ number: 1, state: 'open', draft: true, head: { ref: branch, sha: head, repo: { id: 2 } }, base: { repo: { id: 2 } } }]);
    }));
    const ctx = { checkout: dir, leg: 'run-tests', ticket: { id: 'B-1', path: 'B-1.mdx' }, claim: { station: 'pr-open', nonce: 'fixture' },
      snapshot: { sha: base }, default_branch: 'main', forge_home: repository };
    const { standard, close } = makeLeg({ course: 'create-pr', leg: 'run-tests', reads: 'prs', spec: { tests: true },
      overridePath: '.baton/courses/create-pr/legs/run-tests.run.mjs', shipped: { instructions: null } });
    const result = await standard(ctx);
    expect(result).toMatchObject({ tests: 'ci', next: null, finished_self_loop: true, pr: url });
    expect(await close(ctx, result)).toBe(url);
    const outputs = 'outputs' in result ? result.outputs : undefined;
    const ticket = { id: 'B-1', course_id: 'create-pr', title: 'Fixture', requires: [], operator_only: false, expedite: false,
      depends_on: [], blocked_by: [], repos: [sibling.path] };
    const place = (change: Partial<PrFact> = {}) => stationsPr({ tickets: [ticket], repository: repository.path, closed: new Set(),
      facts: [{ number: 1, head: branch, headOid: head, state: 'open', draft: true, url, repository: sibling.path,
        pushedAt: 0, checks: ['success'], reviews: [], ...change }], graph: { legs: { 'run-tests': {} } },
      baton: { legs: [{ ticket: ticket.id, leg: 'run-tests', claim_nonce: 'fixture', evidence: url, outputs, reached: 'pr-open' }] },
    }).stations[ticket.id].next;
    expect(place()).toEqual([{ leg: 'run-tests', state: 'waiting', waiting_on: 'owner' }]);
    expect(place({ draft: false })).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    expect(place({ headOid: 'b'.repeat(40) })).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    expect(place({ checks: ['failure'] })).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
  });

  it('checks home and sibling branches at the git gate before accepting a dependency verdict', async () => {
    const remotes: string[] = [];
    const run: PrExec = (cmd, args) => {
      expect(cmd).toBe('git');
      if (args[0] === 'remote') return args.length === 1 ? 'origin' : `${gate}/acme/app.git`;
      if (args[0] === 'ls-remote') remotes.push(args.at(-1)!);
      return '';
    };
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input) => {
      const { origin, pathname } = new URL(String(input));
      urls.push(origin + pathname);
      return Response.json([]);
    }));
    const ask = { checkout: dir, ticket: { id: 'B-1' }, repositories: ['acme/sibling'], branchPatterns: ['work/{ticket}'] };
    await verifyNoDependencyWork(ask, dependencyGitState(dir, run), 0, run);
    expect(remotes).toEqual([`${gate}/acme/app.git`, `${gate}/acme/sibling.git`]);
    expect(urls).toEqual([`${api}/repos/acme/app/pulls`, `${api}/repos/acme/sibling/pulls`]);
    expect(fromRemote(remotes[1])?.webBase).toBe('https://github.com/acme/sibling');
  });

  it('reconciles from current-head review evidence through the REST gate (S-BTN-309)', async () => {
    const oid = 'a'.repeat(40);
    const ref = `${webBase}/pull/1#pullrequestreview-2`;
    let refName = 'work/B-1';
    let reviewedHead = oid;
    let permission = 'write';
    const run: PrExec = (cmd, args) => {
      expect(cmd).toBe('git');
      expect(args).toEqual(['remote', 'get-url', 'origin']);
      return `${gate}/acme/app.git`;
    };
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(gate);
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-gate-token');
      const route = url.pathname.replace(/^\/api\/v3\/repos\/acme\/app/, '');
      seen.push(route);
      switch (route) {
        case '/pulls/1': return Response.json({ number: 1, state: 'open', head: { ref: refName, sha: oid, repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } });
        case '': return Response.json({ default_branch: 'main' });
        case '/pulls/1/reviews': return Response.json([{ user: { login: 'reviewer' }, html_url: ref,
          state: 'APPROVED', commit_id: reviewedHead, submitted_at: '2026-12-05T00:00:00Z' }]);
        case '/collaborators/reviewer/permission': return Response.json({ permission });
        case '/issues/1/comments': return Response.json([]);
        default: throw new Error(`unexpected route: ${url.pathname}`);
      }
    }));
    const ask = { checkout: dir, ticket: { id: 'B-1' }, ticketText: null, from: 'pr-open', displaced: 'review',
      branchPatterns: ['work/{ticket}'], to: { reviewed: 'merge' }, branch: 'main' };
    const reconcile = () => reconcileAnswer(`at reviewed ${ref}`, ask, run);
    await expect(reconcile()).resolves.toMatchObject({ reached: 'reviewed', next: 'merge' });
    expect(seen).toEqual(['/pulls/1', '', '/pulls/1/reviews', '/collaborators/reviewer/permission', '/issues/1/comments']);
    permission = 'read';
    await expect(reconcile()).rejects.toThrow('not a qualifying verdict');
    permission = 'write';
    reviewedHead = 'b'.repeat(40);
    await expect(reconcile()).rejects.toThrow('not a qualifying verdict');
    refName = 'work/B-2';
    await expect(reconcile()).rejects.toThrow('not mapped to this ticket');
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
