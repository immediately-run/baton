// forge.test.ts — the request command's forge adapters (B-174, BATON_SPEC §5.8 R-BTN-131,
// §12.8 R-BTN-180): which refusals say "protected", each forge recognised by its own words;
// which adapter decides (the one --forge names, else github on github.com); and the one call
// that opens the request's PR with the caller's forge credential. Pure: the refusals are git's
// recorded stderr, the PR answers an injected fetch — the pushed branches and real git are
// request-protected.test.ts's, through the command itself.
import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forgeApi, hostOf, NAMED_FORGES, openRequestPr, protectedRefusal, requestForge, tokenOf } from '../../src/defaults/forge';
import { forgeClient, forgeReader } from '../../src/defaults/forges';
import { FORGE_SHAPES } from '../../src/core/forges';
import { ticketRepositories } from '../../src/defaults/pr-verify';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { gateOfBranch, readHomePrCommits, verifiedMarkers } from '../../src/defaults/pr-markers';

describe('S-BTN-386: host-routed REST', () => {
  const repo = { forge: 'github', path: 'o/r', webBase: 'https://github.com/o/r' } as const;
  const base = 'https://gate.example/api/v3';
  const prUrl = `${repo.webBase}/pull/3`;

  it('keeps pages at the routed origin, rotates credentials and budgets by forge host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-forge-route-'));
    const file = join(dir, 'reader-token');
    const env = { BATON_GITHUB_API_URL: `${base}/`, BATON_GITHUB_TOKEN_FILE: file, GITHUB_TOKEN: 'fallback', GH_TOKEN: 'not-this-one' };
    let calls = 0;
    const run = vi.fn(() => { throw new Error('unexpected gh'); });
    const fetchImpl: typeof fetch = async (input, init) => {
      calls++;
      const url = new URL(String(input));
      expect(init?.redirect).toBe('error');
      expect(`${url.origin}${url.pathname}`).toBe(`${base}/repos/o/r/pulls`);
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${calls === 1 ? 'reader-first' : 'reader-second'}`);
      if (init?.method === 'POST') return Response.json({ html_url: prUrl });
      if (calls === 1) writeFileSync(file, 'reader-second');
      if (calls === 2) expect(url.searchParams.get('page')).toBe('2');
      return Response.json(calls === 2 ? [{ number: 3, head: { ref: 'branch' }, html_url: prUrl }] : [], { headers: {
        'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000',
        ...(calls === 1 ? { link: '<https://elsewhere.example/surprise>; rel="next"' } : {}),
      } });
    };
    try {
      writeFileSync(file, 'reader-first\n');
      const connect = forgeReader({ log: () => {}, owns: () => false, pushers: [] });
      const client = connect(repo, { env, fetchImpl, run, checkout: dir });
      await expect(client.facts({ tickets: [] })).resolves.toMatchObject([{ url: prUrl }]);
      for (let i = 0; i < 498; i++) await client.facts({ tickets: [] });
      await expect(client.facts({ tickets: [] })).rejects.toThrow('GitHub (github.com): this sync would need more than 500 requests');
      expect(calls).toBe(500);
      await expect(openRequestPr({ forge: 'github', host: 'github.com', repo: 'o/r', title: 'T', head: 'branch', base: 'main' }, env, fetchImpl)).resolves.toBe(prUrl);
      expect(run).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid settings and tokens without fetching or falling back to gh', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-forge-route-'));
    const file = join(dir, 'token');
    const env = { BATON_GITHUB_API_URL: base, BATON_GITHUB_TOKEN_FILE: file, GITHUB_TOKEN: 'fallback', GH_TOKEN: 'other-fallback' };
    const fetchImpl = vi.fn<typeof fetch>();
    const run = vi.fn(() => 'main');
    const client = (env: NodeJS.ProcessEnv) => forgeClient(repo, { env, fetchImpl, run, checkout: dir });
    try {
      await expect(client({ BATON_GITHUB_API_URL: base }).defaultBranch()).rejects.toThrow('BATON_GITHUB_API_URL and BATON_GITHUB_TOKEN_FILE');
      await expect(client({ ...env, BATON_GITHUB_API_URL: undefined }).defaultBranch()).rejects.toThrow('BATON_GITHUB_API_URL and BATON_GITHUB_TOKEN_FILE');
      for (const url of ['http://gate.example', 'https://user@gate.example', `${base}?`, `${base}#`]) {
        await expect(client({ ...env, BATON_GITHUB_API_URL: url }).defaultBranch()).rejects.toThrow('BATON_GITHUB_API_URL');
      }
      const c = client(env);
      await expect(c.defaultBranch()).rejects.toThrow('BATON_GITHUB_TOKEN_FILE');
      for (const content of ['', 'first\nprivate-second-line', 'with space', 'a'.repeat(257), 'line\r\n', '\u03bb']) {
        writeFileSync(file, content);
        await expect(c.defaultBranch()).rejects.toThrow(/^BATON_GITHUB_TOKEN_FILE must name a readable file with one line of 1 to 256 printable ASCII characters without spaces$/);
      }
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      await expect(c.evidence('a'.repeat(40))!()).rejects.toThrow('BATON_GITHUB_TOKEN_FILE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('S-BTN-309: distinguishes a hand fix from a base-only merge with a routed REST reader', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-routed-hand-fix-'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    try {
      git('init', '-b', 'main');
      git('commit', '--allow-empty', '-m', 'initial');
      git('branch', 'work');
      writeFileSync(join(dir, 'base'), 'base change');
      git('add', 'base'); git('commit', '-m', 'base change');
      git('switch', 'work');
      writeFileSync(join(dir, 'work'), 'first draft');
      git('add', 'work'); git('commit', '-m', 'first draft');
      const before = git('rev-parse', 'HEAD');
      git('merge', '--no-ff', 'main', '-m', 'base only');
      const merged = git('rev-parse', 'HEAD');
      writeFileSync(join(dir, 'work'), 'fixed'); git('commit', '-am', 'fix');
      const fixed = git('rev-parse', 'HEAD');
      const tokenFile = join(dir, 'token');
      writeFileSync(tokenFile, 'fixture-reader');
      vi.stubEnv('GIT_CONFIG_COUNT', '1');
      vi.stubEnv('GIT_CONFIG_KEY_0', `url.${dir}.insteadOf`);
      vi.stubEnv('GIT_CONFIG_VALUE_0', `${repo.webBase}.git`);
      const at = '2026-10-04T00:00:00Z';
      const reviewAt = '2026-10-03T00:00:00Z';
      for (const [after, changesWork] of [[merged, false], [fixed, true]] as const) {
        const fetchImpl: typeof fetch = async (input, init) => {
          if (String(input) === 'https://gate.example/api/graphql') {
            expect(init?.method).toBe('POST');
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-reader');
            return new Response(null, { status: 405 });
          }
          expect(String(input)).toMatch(/^https:\/\/gate\.example\/api\/v3\//);
          expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-reader');
          switch (new URL(String(input)).pathname.slice('/api/v3/repos/o/r'.length)) {
            case '': return Response.json({ default_branch: 'main' });
            case '/pulls': return Response.json([{ number: 3, state: 'open', html_url: prUrl, user: { login: 'author' },
              head: { ref: 'work', sha: after, repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]);
            case `/commits/${after}/check-runs`: return Response.json({ check_runs: [] });
            case '/pulls/3/commits': case '/issues/3/comments': return Response.json([]);
            case '/collaborators/reviewer/permission': case '/collaborators/author/permission': return Response.json({ permission: 'write' });
            case '/pulls/3/reviews': return Response.json([{ state: 'CHANGES_REQUESTED', user: { login: 'reviewer' },
              commit_id: before, submitted_at: reviewAt }]);
            case '/activity': return Response.json([{ ref: 'refs/heads/work', before, after, timestamp: at, activity_type: 'push', actor: { login: 'author' } }]);
            default: throw new Error(`unexpected route: ${String(input)}`);
          }
        };
        const client = forgeReader({ log: () => {}, owns: () => true, pushers: [], outside: { sha: null, observed_at: Date.parse(at),
          head_accepted_at: null, runner_pushers: ['runner'], positions: {}, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} } })(repo,
          { fetchImpl, env: { BATON_GITHUB_API_URL: base, BATON_GITHUB_TOKEN_FILE: tokenFile } });
        await expect(client.facts({ tickets: [] })).resolves.toMatchObject([{ headPush: { actor: 'author', changesWork } }]);
      }
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves Enterprise REST alone and resolves CLI repository IDs from the session environment', async () => {
    const { resolveCodeRepos } = await import('../../cli/baton.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'baton-forge-route-'));
    const file = join(dir, 'token');
    const env = { BATON_GITHUB_API_URL: base, BATON_GITHUB_TOKEN_FILE: file, GITHUB_TOKEN: 'enterprise' };
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ id: 8, owner: { id: 9 }, default_branch: 'main' }));
    try {
      const enterprise = forgeClient({ ...repo, webBase: 'https://enterprise.example/o/r' }, { env, fetchImpl });
      await expect(enterprise.defaultBranch()).resolves.toBe('main');
      expect(fetchImpl).toHaveBeenLastCalledWith('https://enterprise.example/api/v3/repos/o/r', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer enterprise' }) }));
      writeFileSync(file, 'session-token');
      vi.stubEnv('BATON_GITHUB_API_URL', base);
      vi.stubEnv('BATON_GITHUB_TOKEN_FILE', file);
      await expect(resolveCodeRepos('https://baton.example', 'unused', [{ forge: 'github', host: 'github.com', path: 'o/r' }], { fetchImpl }))
        .resolves.toMatchObject([{ repo_id: '8', owner_id: '9' }]);
      expect(fetchImpl).toHaveBeenLastCalledWith(`${base}/repos/o/r`, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer session-token' }) }));
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** git's stderr from a refused push, as each forge writes it over the `remote:` lines. */
const REFUSALS = {
  gh006: [
    'remote: error: GH006: Protected branch update failed for refs/heads/main.',
    'remote: error: Cannot push to this protected branch',
    "To github.com:immediately-run/baton",
    ' ! [remote rejected] HEAD -> main (protected branch hook declined)',
    "error: failed to push some refs to 'github.com:immediately-run/baton'",
  ].join('\n'),
  gh013PullRequest: [
    'remote: error: GH013: Rule violation found for refs/heads/main.',
    'remote: error: Changes must be made through a pull request.',
    ' ! [remote rejected] HEAD -> main (push declined due to repository ruleset violation)',
    "error: failed to push some refs to 'github.com:immediately-run/baton'",
  ].join('\n'),
  gh013Checks: [
    'remote: error: GH013: Rule violation found for refs/heads/main.',
    'remote: error: - Required status check "ci" is expected to pass.',
    ' ! [remote rejected] HEAD -> main (push declined due to repository ruleset violation)',
  ].join('\n'),
  gh013Secrets: [
    'remote: error: GH013: Rule violation found for refs/heads/main.',
    'remote: error: - Push cannot contain secrets.',
    'remote: error: GitHub found 2 potential secrets in your changes.',
    ' ! [remote rejected] HEAD -> main (push declined due to repository ruleset violation)',
  ].join('\n'),
  gh013OtherRule: [
    'remote: error: GH013: Rule violation found for refs/heads/main.',
    'remote: error: - This rule requires commit signatures.',
    ' ! [remote rejected] HEAD -> main (push declined due to repository ruleset violation)',
  ].join('\n'),
  gitlab: [
    'remote: GitLab: You are not allowed to push code to protected branches on this project.',
    'To gitlab.com:immediately-run/baton',
    ' ! [remote rejected] HEAD -> main (pre-receive hook declined)',
  ].join('\n'),
  gitea: ['remote: Gitea: Not allowed to push to protected branch', ' ! [remote rejected] HEAD -> main (protected branch hook declined)'].join('\n'),
  hook: ['remote: error: this repository wants no tickets by push', ' ! [remote rejected] HEAD -> main (pre-receive hook declined)'].join('\n'),
  permission: ["git@github.com: permission denied (publickey).", 'fatal: Could not read from remote repository.'].join('\n'),
} as const;

describe('the protected-branch matchers (R-BTN-131): each forge by its own words', () => {
  it('GitHub: GH006, and GH013 naming an update rule — never secret push protection, nor any other rule', () => {
    expect(protectedRefusal('github', REFUSALS.gh006)).toBe(true);
    expect(protectedRefusal('github', REFUSALS.gh013PullRequest)).toBe(true);
    expect(protectedRefusal('github', REFUSALS.gh013Checks)).toBe(true);
    // A GH013 about content, not about how the branch updates: a PR does not answer it.
    expect(protectedRefusal('github', REFUSALS.gh013Secrets)).toBe(false);
    // A GH013 naming a rule of neither kind (round 1): not protection, whatever the rule is.
    expect(protectedRefusal('github', REFUSALS.gh013OtherRule)).toBe(false);
    expect(protectedRefusal('github', REFUSALS.hook)).toBe(false);
    expect(protectedRefusal('github', REFUSALS.permission)).toBe(false);
  });

  it('GitLab and Gitea: their own protected-branch messages, and no other refusal', () => {
    expect(protectedRefusal('gitlab', REFUSALS.gitlab)).toBe(true);
    expect(protectedRefusal('gitea', REFUSALS.gitea)).toBe(true);
    // Not each other's, and not GitHub's: a forge's words are read by its own adapter alone.
    expect(protectedRefusal('gitlab', REFUSALS.gitea)).toBe(false);
    expect(protectedRefusal('gitea', REFUSALS.gitlab)).toBe(false);
    expect(protectedRefusal('gitlab', REFUSALS.gh006)).toBe(false);
    expect(protectedRefusal('gitlab', REFUSALS.hook)).toBe(false);
    expect(protectedRefusal('gitea', REFUSALS.hook)).toBe(false);
  });
});

describe('the adapter that decides (R-BTN-131): --forge names it, else github on github.com', () => {
  it('the origin host, of every remote form a checkout names', () => {
    expect(hostOf('https://github.com/immediately-run/baton')).toBe('github.com');
    expect(hostOf('https://gitlab.com/group/sub/baton.git')).toBe('gitlab.com');
    expect(hostOf('ssh://git@github.company.com:22/immediately-run/baton')).toBe('github.company.com');
    expect(hostOf('git@github.com:immediately-run/baton')).toBe('github.com');
    expect(hostOf('GIT@Gitea.com:immediately-run/baton')).toBe('gitea.com');
    // The user-less scp form (round 1): its colon parses as a scheme with no hostname, and the
    // host must still be read — a github.com origin engages the adapter with no --forge.
    expect(hostOf('github.com:immediately-run/baton')).toBe('github.com');
    // An https URL's explicit port rides along — it serves the forge's API as the repository —
    // an ssh URL's names the ssh channel, never the API's origin.
    expect(hostOf('https://git.example:8443/o/n')).toBe('git.example:8443');
    expect(hostOf('ssh://git@git.example:2222/o/n')).toBe('git.example');
    // A local path or file:// remote is no forge's.
    expect(hostOf('/srv/git/baton.git')).toBeNull();
    expect(hostOf('file:///srv/git/baton.git')).toBeNull();
  });

  it('github where origin is on github.com; nothing for any other host or a local path', () => {
    expect(requestForge(undefined, 'https://github.com/immediately-run/baton')).toBe('github');
    expect(requestForge(undefined, 'git@github.com:immediately-run/baton')).toBe('github');
    expect(requestForge(undefined, 'github.com:immediately-run/baton')).toBe('github');
    expect(requestForge(undefined, 'https://gitlab.com/immediately-run/baton')).toBeNull();
    expect(requestForge(undefined, 'https://gitea.com/immediately-run/baton')).toBeNull();
    expect(requestForge(undefined, '/srv/git/baton.git')).toBeNull();
    expect(requestForge(undefined, null)).toBeNull();
  });

  it('--forge names the adapter, git among the names names none', () => {
    expect(requestForge('github', '/srv/git/baton.git')).toBe('github');
    expect(requestForge('gitlab', 'https://github.com/immediately-run/baton')).toBe('gitlab');
    expect(requestForge('gitea', null)).toBe('gitea');
    expect(requestForge('git', 'https://github.com/immediately-run/baton')).toBeNull();
    expect([...NAMED_FORGES]).toEqual(['github', 'gitlab', 'gitea', 'git']);
  });
});

describe('opening the request’s PR with the caller’s forge credential', () => {
  /** One recorded answer: what the call saw, and what it answers. */
  const answer = (status: number, body: unknown): { seen: Request[]; fetchImpl: typeof fetch } => {
    const seen: Request[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push(new Request(String(input), init));
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    };
    return { seen, fetchImpl };
  };

  it('each forge at its own endpoint, the credential as a bearer, and the URL it answers', async () => {
    for (const [forge, url, body, wants] of [
      ['github', 'https://api.github.com/repos/immediately-run/baton/pulls', { title: 'T', head: 'baton-request/B-1', base: 'main' }, 'html_url'],
      ['gitlab', 'https://gitlab.com/api/v4/projects/immediately-run%2Fbaton/merge_requests', { title: 'T', source_branch: 'baton-request/B-1', target_branch: 'main' }, 'web_url'],
      ['gitea', 'https://gitea.com/api/v1/repos/immediately-run/baton/pulls', { title: 'T', head: 'baton-request/B-1', base: 'main' }, 'html_url'],
    ] as const) {
      const prUrl = `https://${forge}.com/immediately-run/baton/${forge === 'gitlab' ? '-/merge_requests' : forge === 'gitea' ? 'pulls' : 'pull'}/7`;
      const { seen, fetchImpl } = answer(201, { [wants]: prUrl });
      const got = await openRequestPr({ forge, host: forge === 'github' ? 'github.com' : `${forge}.com`, repo: 'immediately-run/baton', head: 'baton-request/B-1', base: 'main', title: 'T' }, { [tokenOf(forge)]: 'tok' }, fetchImpl);
      expect(got).toBe(prUrl);
      expect(seen[0].method).toBe('POST');
      expect(seen[0].url).toBe(url);
      expect(seen[0].headers.get('authorization')).toBe(forge === 'gitea' ? 'token tok' : 'Bearer tok');
      expect(JSON.parse(await seen[0].text())).toEqual(body);
    }
  });

  it('a GitHub Enterprise host serves its API under its own name; each forge names its token', () => {
    expect(forgeApi('github', 'github.company.com')).toBe('https://github.company.com/api/v3');
    expect(forgeApi('gitlab', 'gitlab.company.com')).toBe('https://gitlab.company.com/api/v4');
    expect(forgeApi('gitea', 'gitea.company.com')).toBe('https://gitea.company.com/api/v1');
    // An explicit port rides along (round 1): a self-hosted forge on a non-default port gets
    // its API call sent to the origin that serves it.
    expect(forgeApi('gitea', 'git.example:8443')).toBe('https://git.example:8443/api/v1');
    expect(tokenOf('github')).toBe('GITHUB_TOKEN');
    expect(tokenOf('gitlab')).toBe('GITLAB_TOKEN');
    expect(tokenOf('gitea')).toBe('GITEA_TOKEN');
  });

  it('a forge that is not reached at all says so, naming the branch that is pushed (round 1)', async () => {
    const unreachable: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(
      openRequestPr({ forge: 'github', host: 'github.com', repo: 'immediately-run/baton', head: 'baton-request/B-3', base: 'main', title: 'T' }, { GITHUB_TOKEN: 'tok' }, unreachable),
    ).rejects.toThrow('github (github.com) could not open the PR from baton-request/B-3: github was not reached: fetch failed — the request is pushed on baton-request/B-3; open the PR yourself');
  });

  it('a refusal is one line naming the forge, its answer, and the branch that is pushed', async () => {
    const { fetchImpl } = answer(403, { message: 'Resource not accessible by integration' });
    await expect(
      openRequestPr({ forge: 'github', host: 'github.com', repo: 'immediately-run/baton', head: 'baton-request/B-2', base: 'main', title: 'T' }, { GITHUB_TOKEN: 'tok' }, fetchImpl),
    ).rejects.toThrow('github (github.com) could not open the PR from baton-request/B-2: github answered 403 at /repos/immediately-run/baton/pulls: Resource not accessible by integration — the request is pushed on baton-request/B-2; open the PR yourself');
  });
});

// S-BTN-231, S-BTN-106: each wire format serves the same course contract.
it.each(['github', 'gitlab', 'gitea'] as const)('%s client opens, lists, comments, reads facts, recognizes protection, and reads evidence where its adapter does', async (forge) => {
  const path = forge === 'gitlab' ? 'o/group/r' : 'o/r';
  const host = `${forge}.example`;
  const base = `https://${host}/${path}`;
  const page = `${base}${FORGE_SHAPES[forge].pr}9`;
  const branch = 'claude/B-273-test';
  const sha = 'a'.repeat(40);
  const gl = forge === 'gitlab';
  const pr = gl ? { iid: 9, source_branch: branch, sha, source_project_id: 17, target_project_id: 17, state: 'opened', web_url: page }
    : { number: 9, head: { ref: branch, sha, repo: { id: 17 }, repo_id: 17 }, base: { repo: { id: 17 }, repo_id: 17 }, state: 'open', html_url: page };
  const end = gl ? '/merge_requests' : '/pulls';
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.host).toBe(host);
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe(forge === 'gitea' ? 'token fake' : 'Bearer fake');
    if (url.pathname.endsWith(end)) return Response.json(init?.method === 'POST' ? pr : [pr]);
    if (url.pathname.endsWith(`/repos/${path}/commits/${sha}`) && init?.method !== 'POST') return new Response(null, { status: 200 });
    if (init?.method === 'POST') return Response.json(gl ? { id: 1_000_000_000 } : { html_url: `${page}#issuecomment-2` });
    throw new Error(`unexpected request ${url}`);
  });
  // GitHub's existing reader takes fetch from the sync runtime.
  vi.stubGlobal('fetch', fetchImpl);
  try {
    const connect = forgeReader({ log: () => {}, owns: () => false, pushers: [] });
    const client = connect({ forge, path, webBase: base }, { env: { [tokenOf(forge)]: 'fake' }, fetchImpl });
    expect(await client.openPr({ head: branch, base: 'main', title: 'Test' })).toBe(page);
    expect(await client.listOpenPrs()).toEqual([{ number: 9, headRefName: branch, headRefOid: sha, sameRepository: true }]);
    expect(await client.comment(9, 'baton: verdict')).toBe(`${page}${gl ? '#note_1000000000' : '#issuecomment-2'}`);
    expect(await client.facts({ tickets: [] })).toEqual([{ number: 9, head: branch, repository: path, state: 'open', url: page, sameRepository: true, ...(forge === 'github' ? {} : { headOid: sha }), pushedAt: 0, checks: [], reviews: [] }]);
    expect(client.protectedRefusal(gl ? 'not allowed to push code to protected branches' : forge === 'gitea' ? 'not allowed to push to protected branch' : 'GH006')).toBe(true);
    expect(client.protectedRefusal('access denied')).toBe(false);
    // R-BTN-82 / R-BTN-10: the attestations' reads are the adapter's — GitHub's alone today.
    const attests = forge === 'github';
    const read = client.evidence(sha);
    expect(read != null).toBe(attests);
    if (read) expect(await read()).toBe(200);
    expect(client.evidence(`${page}#issuecomment-2`) != null).toBe(attests);
    expect(client.evidence(`https://elsewhere.example/${path}/pull/9`)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(attests ? 5 : 4);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('S-BTN-106: sync and verification both resolve a literal subgroup', () => {
  const text = '---\nid: B-1\nrepos: [o/group/r, alias]\n---\n';
  const repos = { alias: 'o/r' };
  expect(ticketRepositories(text, repos)).toEqual(['o/group/r', 'o/r']);
  expect(ticketsMarkdown([{ path: 'B-1.md', text }], { repos }).tickets[0].repos).toEqual(['o/group/r', 'o/r']);
});

it.each(['gitlab', 'gitea'] as const)('S-BTN-471: %s reads the checks of open PRs alone', async (forge) => {
  const gl = forge === 'gitlab', path = 'o/r', base = `https://${forge}.example/${path}`;
  const head = (n: number) => String(n).repeat(40);
  const pr = (n: number, state: string, merged: boolean) => gl
    ? { iid: n, source_branch: `claude/B-1-${n}`, sha: head(n), source_project_id: 17, target_project_id: 17, state: merged ? 'merged' : state === 'open' ? 'opened' : state, web_url: `${base}/-/merge_requests/${n}` }
    : { number: n, head: { ref: `claude/B-1-${n}`, sha: head(n), repo_id: 17 }, base: { repo_id: 17 }, state, merged, html_url: `${base}/pulls/${n}` };
  const checked: string[] = [];
  const client = forgeReader({ log: () => {}, owns: () => true, pushers: [] })({ forge, path, webBase: base }, {
    env: { [tokenOf(forge)]: 'fake' },
    fetchImpl: async (url) => {
      const endpoint = new URL(String(url)).pathname;
      if (/\/(merge_requests|pulls)$/.test(endpoint)) return Response.json([pr(1, 'open', false), pr(2, 'closed', true), pr(3, 'closed', false)]);
      if (/\/status(es)?$/.test(endpoint)) {
        checked.push(endpoint);
        return Response.json(gl ? [{ status: 'success' }] : [{ status: 'success', state: 'success' }]);
      }
      return Response.json([]);
    },
  });
  const facts = await client.facts({ tickets: ['B-1'] });
  expect(facts.map((f) => [f.state, f.checks.length])).toEqual([['open', 1], ['merged', 0], ['closed', 0]]);
  expect(checked).toHaveLength(1);
  expect(checked[0]).toContain(head(1));
});

it('S-BTN-230: a GitLab MR leaves marker trees to git, bound to the observed head', async () => {
  const content = 'a'.repeat(40), marker = 'b'.repeat(40), tree = 'c'.repeat(40), parent = 'd'.repeat(40);
  const branch = 'claude/B-1-patch', path = 'o/group/r';
  const date = '2026-11-22T20:00:00Z';
  const body = `gate\n\nBaton-Tests: green\nBaton-Tested: ${content}\nBaton-Claim: n1`;
  const client = forgeReader({ log: () => {}, owns: () => true, pushers: [] })({ forge: 'gitlab', path, webBase: `https://lab.example/${path}` }, {
    env: { GITLAB_TOKEN: 'fake' },
    fetchImpl: async (url) => {
      const endpoint = new URL(String(url)).pathname;
      if (endpoint.endsWith('/merge_requests')) return Response.json([{ iid: 1, state: 'opened', source_project_id: 17, target_project_id: 17, source_branch: branch, sha: marker, web_url: `https://lab.example/${path}/-/merge_requests/1` }]);
      if (endpoint.endsWith('/1/commits')) return Response.json([{ id: marker, parent_ids: [content], message: body, committed_date: date }]);
      if (endpoint.endsWith('/notes') || endpoint.endsWith('/statuses')) return Response.json([]);
      throw new Error(`unexpected endpoint ${endpoint}`);
    },
  });
  const [fact] = await client.facts({ tickets: ['B-1'] });
  expect(fact.commits).toBeUndefined();
  const git = (args: string[]) => {
    if (args[0] === 'fetch') expect(args.at(-1)).toBe(`refs/heads/${branch}`);
    else if (args[0] === 'rev-parse') return marker;
    else if (args[0] === 'log') return `${marker}\x1f${content}\x1f${tree}\x1f20\x1f${body}\x1e${content}\x1f${parent}\x1f${tree}\x1f10\x1fwork\x1e`;
    return '';
  };
  const commits = readHomePrCommits(git, fact.head, fact.headOid);
  const counted = verifiedMarkers(commits, 'B-1', [{ ticket: 'B-1', leg: 'run-tests', claim_nonce: 'n1', evidence: marker }]);
  expect(gateOfBranch(commits, counted)).toBe('green');
  expect(() => readHomePrCommits(git, fact.head, content)).toThrow('the branch moved');
});

it('S-BTN-230: Gitea home PR gate follows Git history even when commits share a timestamp', async () => {
  const [base, first, second, marker, tree, olderTree] = [...'abcdef'].map((c) => c.repeat(40));
  const date = '2026-11-22T20:00:00Z';
  const body = `gate\n\nBaton-Tests: green\nBaton-Tested: ${second}\nBaton-Claim: n1`;
  const commit = (sha: string, parent: string, tree: string, message: string) => ({ sha, parents: [{ sha: parent }], commit: { committer: { date }, tree: { sha: tree }, message } });
  const client = forgeReader({ log: () => {}, owns: () => true, pushers: [] })({ forge: 'gitea', path: 'o/r', webBase: 'https://tea.example/o/r' }, {
    env: { GITEA_TOKEN: 'fake' },
    fetchImpl: async (url) => {
      const endpoint = new URL(String(url)).pathname;
      if (endpoint.endsWith('/pulls')) return Response.json([{ number: 1, state: 'open', head: { ref: 'claude/B-1-patch', sha: marker, repo_id: 17 }, base: { repo_id: 17 }, html_url: 'https://tea.example/o/r/pulls/1' }]);
      if (endpoint.endsWith('/1/commits')) return Response.json([commit(marker, second, tree, body), commit(second, first, tree, 'second'), commit(first, base, olderTree, 'first')]);
      if (endpoint.endsWith('/status')) return Response.json({ statuses: [] });
      if (endpoint.endsWith('/reviews') || endpoint.endsWith('/comments')) return Response.json([]);
      throw new Error(`unexpected endpoint ${endpoint}`);
    },
  });
  const [{ commits }] = await client.facts({ tickets: ['B-1'] });
  expect(commits?.map((c) => c.sha)).toEqual([first, second, marker]);
  const counted = verifiedMarkers(commits!, 'B-1', [{ ticket: 'B-1', leg: 'run-tests', claim_nonce: 'n1', evidence: marker }]);
  expect(gateOfBranch(commits!, counted)).toBe('green');
});
