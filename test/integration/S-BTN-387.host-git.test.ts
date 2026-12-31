import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { dependencyGitState, reconcileAnswer, verifyNoDependencyWork, verifyPrOpen, verifyPrsMerged, type PrExec } from '../../src/defaults/pr-verify';
import { reviewPrs } from '../../src/defaults/review-scope';
import { makeLeg, reconcileDestinations } from '../../src/defaults/stub-runtime';

it('S-BTN-309: reconciles a sourced graph without a course file in the home', () => {
  const to = { reviewed: 'merge', merged: null };
  const base = { sourced: true, workdir: '/nonexistent-home', fetchedCourse: undefined };
  const read = (sourceGraph: Parameters<typeof reconcileDestinations>[0]['sourceGraph']) =>
    reconcileDestinations({ ...base, sourceGraph }, 'absent', 'create-pr');
  expect(read({ legs: { reconcile: { reconciles: { to } } } })).toEqual(to);
  expect(read({ legs: new Map([['reconcile', { reconciles: to }]]) })).toEqual(to);
  expect(() => read(undefined)).toThrow('omits reconcile destinations');
});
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
    expect(await openRequestPr({ forge: 'github', host: hostOf(remote)!, repo: slugOfUrl(remote), title: 'Request', base: 'main', head }, process.env)).toBe(pr);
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

  it.each(['draft', 'moved', 'ready'] as const)('S-BTN-377 marks a routed draft ready through the gate after a green gate (%s)', async (state) => {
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
    let reread = false;
    let promoted = 0;
    const pull = (draft: boolean, sha: string) => ({ number: 1, state: 'open', draft, node_id: 'fixture-pr-node',
      head: { ref: branch, sha, repo: { id: 1 } }, base: { repo: { id: 1 } } });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(gate);
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-gate-token');
      if (url.pathname === '/api/graphql') {
        expect(init?.method).toBe('POST');
        const body = JSON.parse(String(init?.body)) as { query: string; variables: unknown };
        if (body.query === 'query { repository(owner: "acme", name: "app") { pullRequest(number: 1) { viewerCanUpdate } } }') {
          return Response.json({ data: { repository: { pullRequest: { viewerCanUpdate: true } } } });
        }
        if (body.query.includes('@skip(if: true)')) return Response.json({ data: { __typename: 'Mutation' } });
        expect(body.query).toMatch(/markPullRequestReadyForReview/);
        expect(body.variables).toEqual({ id: 'fixture-pr-node' });
        promoted++;
        return Response.json({ data: { markPullRequestReadyForReview: { pullRequest: { id: 'fixture-pr-node', isDraft: false } } } });
      }
      expect(init?.method ?? 'GET').toBe('GET');
      if (url.pathname === '/api/v3/repos/acme/app/pulls/1') return Response.json(pull(true, oid));
      expect(url.pathname).toBe('/api/v3/repos/acme/app/pulls');
      reread ||= url.searchParams.has('head');
      return Response.json([pull(!reread || state !== 'ready', reread && state === 'moved' ? 'b'.repeat(40) : oid)]);
    }));
    const ctx = { checkout: dir, leg: 'run-tests', ticket: { id: 'B-1' }, claim: { station: 'pr-open', nonce: 'fixture' },
      snapshot: { sha: oid }, default_branch: 'main', forge_home: repository };
    const { standard, close } = makeLeg({ course: 'create-pr', leg: 'run-tests', reads: 'prs', spec: { tests: true },
      overridePath: '.baton/courses/create-pr/legs/run-tests.run.mjs', shipped: { instructions: null } });
    if (state === 'moved') {
      await expect(standard(ctx)).rejects.toMatchObject({ message: expect.stringContaining('the tested PR is no longer current') });
      expect(git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]).toBe(oid);
    } else {
      const result = await standard(ctx);
      expect(result).toMatchObject({ tests: 'green', tested: oid, next: 'review' });
      expect(result).not.toHaveProperty('detail');
      const marker = await close(ctx, result);
      expect(git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0]).toBe(marker);
      expect(git('show', '-s', '--format=%B', marker!)).toContain(`Baton-Tests: green\nBaton-Tested: ${oid}`);
    }
    expect(promoted).toBe(state === 'draft' ? 1 : 0);
    expect(reread).toBe(true);
    expect(existsSync(ghLog)).toBe(false);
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

    // A legacy checkout whose origin is under the gate: the PR checks and the close fail naming
    // the variables, never falling back to gh.
    const fetched = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetched);
    const commands: string[] = [];
    const gateRun: PrExec = (cmd, args) => {
      commands.push(cmd);
      expect(cmd).toBe('git');
      if (args[0] === 'remote') return args.length === 1 ? 'origin' : `${gate}/acme/app.git`;
      if (args[0] === 'branch') return 'work/B-1';
      return '';
    };
    const ask = { checkout: dir, ticket: { id: 'B-1' }, branchPatterns: ['work/{ticket}'], repositories: ['acme/sib'] };
    const misconfigured = /BATON_GITHUB_GIT_URL.*BATON_GITHUB_API_URL.*BATON_GITHUB_TOKEN_FILE/;
    await expect(verifyPrOpen(ask, gateRun)).rejects.toThrow(misconfigured);
    await expect(verifyPrsMerged(ask, gateRun)).rejects.toThrow(misconfigured);
    await expect(prClose({ checkout: dir, ticket: { id: 'B-1' }, leg: 'review' }, { verdict: 'approve' }, gateRun)).rejects.toThrow(misconfigured);
    expect(fetched).not.toHaveBeenCalled();
    expect(commands.every((cmd) => cmd === 'git')).toBe(true);
  });

  it('fetches a sibling review delta under the git base, and from the forge when unrouted', async () => {
    const head = 'a'.repeat(40);
    const run: PrExec = (cmd, args) => {
      expect(cmd).toBe('git');
      expect(args).toEqual(['remote', 'get-url', 'origin']);
      return `${gate}/acme/app.git`;
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/repos/acme/app/pulls')) return Response.json([]);
      expect(url.pathname).toMatch(/\/repos\/acme\/sib\/pulls$/);
      return Response.json([{ number: 3, state: 'open', head: { ref: 'work/B-1', sha: head, repo: { id: 2 } }, base: { repo: { id: 2 } } }]);
    }));
    const ask = { checkout: dir, ticket: { id: 'B-1' }, branchPatterns: ['work/{ticket}'], repositories: ['acme/app', 'acme/sib'], forge_home: repository };
    const log = vi.fn();
    expect(await reviewPrs(ask, run, log)).toEqual([expect.objectContaining({ pr: 'https://github.com/acme/sib/pull/3', head, remote: `${gate}/acme/sib.git` })]);
    vi.stubEnv('BATON_GITHUB_GIT_URL', undefined);
    vi.stubEnv('BATON_GITHUB_API_URL', undefined);
    vi.stubEnv('BATON_GITHUB_TOKEN_FILE', undefined);
    vi.stubEnv('GITHUB_TOKEN', 'test-public-token');
    vi.stubEnv('GH_TOKEN', undefined);
    expect(await reviewPrs(ask, run, log)).toEqual([expect.objectContaining({ remote: 'https://github.com/acme/sib.git' })]);
    expect(log).not.toHaveBeenCalled();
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
