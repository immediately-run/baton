import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { forgeClient, forgeReader } from '../../src/defaults/forges';
import { BUILT_INS } from '../../src/defaults/courses';
import { writeStub } from '../../src/defaults/stubs';
import { builtinExecutor } from '../../src/runner/executor';
import { startObserved } from '../../src/runner/lifecycle';
import routes from '../../src/defaults/forges/github-rest-routes.json';
import { GITHUB_SYNC_QUERIES } from '../../src/shared/githubSyncQueries.mjs';
import type { ForgeExec, ForgeRepo } from '../../src/defaults/forges/types';

// S-BTN-106, S-BTN-216, S-BTN-309: record requests at both transports, not at path builders.
it('matches the forge gate route manifest to the GitHub fact reader and standard stub requests', async () => {
  const actual = new Set<string>();
  const repo: ForgeRepo = { forge: 'github', path: 'unit/project', webBase: 'https://github.com/unit/project' };
  const base = '/repos/unit/project';
  const branch = 'work/A-1';
  const oid = 'a'.repeat(40), parent = 'b'.repeat(40), tree = 'c'.repeat(40);
  const date = '2026-11-01T00:00:00Z';
  const pull = { number: 7, state: 'open', html_url: `${repo.webBase}/pull/7`, user: { id: 8, login: 'author' },
    head: { ref: branch, repo: { id: 1 }, sha: oid }, base: { ref: 'main', repo: { id: 1 } } };
  const merged = { ...pull, state: 'closed', merged_at: date, merge_commit_sha: tree };
  const comment = { user: { login: 'reviewer' }, author_association: 'MEMBER', body: '<!-- baton:verdict approve -->', created_at: date, updated_at: date,
    html_url: `${pull.html_url}#issuecomment-41` };
  const observe = (method: string, path: string) => {
    const wire = `${method} ${path}`;
    const match = routes.filter((route) => {
      const specific = route.replace('{owner}/{repo}', '(unit|pull)/project').replace('{login}', '(author|reviewer)')
        .replace('{sha}', '[a-f0-9]{40}').replace(/\{id\}|\{number\}/g, '\\d+');
      return new RegExp(`^${specific}$`).test(wire);
    });
    expect(match, wire).toHaveLength(1);
    actual.add(match[0]);
  };
  const respond = (method: string, url: URL): Response => {
    const path = url.pathname;
    observe(method, path);
    if (method === 'POST') return Response.json(path.endsWith('/pulls') ? pull : comment);
    if (path === base) return Response.json({ default_branch: 'main' });
    if (path === `${base}/pulls`) return Response.json([pull]);
    if (path === '/search/issues') return Response.json({ total_count: 1, incomplete_results: false, items: [{ number: 7 }] });
    if (path === '/users/reviewer') return Response.json({ id: 99 });
    if (path.endsWith('/permission')) return Response.json({ permission: 'write' });
    if (path.endsWith('/check-runs')) return Response.json({}, { status: 403 });
    if (path.endsWith('/actions/runs')) return Response.json({ workflow_runs: [{ status: 'completed', conclusion: 'success' }] });
    if (path.endsWith('/activity') || path.endsWith('/reviews')) return Response.json([]);
    if (path.endsWith('/pulls/7/commits')) return Response.json([{ sha: oid, parents: [{ sha: parent }], commit: { tree: { sha: tree }, committer: { date } } }]);
    if (path.endsWith(`/git/commits/${parent}`)) return Response.json({ tree: { sha: tree } });
    if (path.endsWith('/issues/7/comments')) return Response.json([comment]);
    return Response.json(pull);
  };
  const env = { GITHUB_TOKEN: 'fixture' };
  // B-517: /graphql is no REST route. The gate answers it as today's does (403, R-FH-92), so the
  // reader reads the same facts over REST, through the routes above; what it sent there is kept.
  const graphql: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/graphql') {
      graphql.push(JSON.parse(String(init?.body)).query);
      return Response.json({ message: 'R-FH-92 graphql' }, { status: 403 });
    }
    return respond(init?.method ?? 'GET', url);
  };
  const run: ForgeExec = (cmd, args) => {
    expect([cmd, ...args.slice(0, 3)]).toEqual(['gh', 'api', '--hostname', 'github.com']);
    const endpoint = args.find((arg) => arg.startsWith(`repos/${repo.path}`));
    expect(endpoint).toBeDefined();
    const url = new URL(`https://api.github.com/${endpoint}`);
    const method = args.includes('-X') ? 'POST' : 'GET';
    observe(method, url.pathname);
    if (url.pathname === base) return JSON.stringify({ default_branch: 'main' });
    if (url.pathname.endsWith('/pulls')) return JSON.stringify(method === 'POST' ? pull : [pull]);
    return JSON.stringify(comment);
  };
  const client = forgeClient(repo, { env: {}, run, checkout: '.' });
  expect(await client.openPr({ head: branch, base: 'main', title: 'A-1' })).toBe(pull.html_url);
  expect(await client.listOpenPrs(branch)).toMatchObject([{ headRefOid: oid, sameRepository: true }]);
  expect(await client.comment(7, comment.body)).toBe(comment.html_url);
  expect(await client.defaultBranch()).toBe('main');
  // Exercise the standalone entry points as a runner would. The fake gh records even a
  // command that it cannot answer, so a newly added route cannot silently pass this test.
  const checkout = mkdtempSync(join(tmpdir(), 'baton-rest-routes-'));
  try {
    const graphTo = (station: string) => ({ legs: { reconcile: { reconciles: { to: { [station]: null } } } } });
    for (const [course, station] of [['review-pr', 'approved'], ['create-pr', 'merged']]) {
      const graph = `.baton/courses/${course}/course.json`;
      mkdirSync(join(checkout, graph, '..'), { recursive: true });
      writeFileSync(join(checkout, graph), JSON.stringify(graphTo(station)));
    }
    const reviewUrl = `${pull.html_url}#pullrequestreview-43`;
    writeFileSync(join(checkout, '.baton/baton.json'), JSON.stringify({
      courses: ['review-pr', 'create-pr'].map((id) => ({ id, branch_pattern: 'work/{ticket}' })),
      agent_command: `node -e 'console.log(process.env.ROUTE_FIXTURE_MERGED === "1" ? "at merged ${pull.html_url}" : "at approved ${reviewUrl}")'`,
    }));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', branch);
    git('remote', 'add', 'origin', `${repo.webBase}.git`);
    git('add', '.baton');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture');
    const journal = join(checkout, 'requests');
    writeFileSync(join(checkout, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const endpoint = args.find(arg => arg.startsWith('repos/'));
const path = endpoint && new URL('https://api.github.com/' + endpoint).pathname;
const method = args[args.indexOf('-X') + 1];
const merge = process.env.ROUTE_FIXTURE_MERGED === '1';
fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify([args[0], args.includes('-X') ? method : 'GET', path, merge, args]) + '\\n');
const responses = ${JSON.stringify({
      [base]: { default_branch: 'main' }, [`${base}/pulls`]: [pull], [`${base}/pulls/7`]: pull,
      [`${base}/pulls/7/reviews`]: [[{ user: { login: 'reviewer' }, html_url: reviewUrl, commit_id: oid, state: 'APPROVED', submitted_at: date }]],
      [`${base}/issues/7/comments`]: [[]], [`${base}/collaborators/reviewer/permission`]: { permission: 'write' },
      '/repos/pull/project/issues/7/comments': { html_url: 'https://github.com/pull/project/pull/7#issuecomment-41' },
    })};
if (args[0] !== 'api' || !Object.hasOwn(responses, path)) process.exit(1);
if (merge && path === '${base}/pulls/7') {
  console.log(JSON.stringify(${JSON.stringify(merged)}));
  process.exit(0);
}
if (merge && path === '${base}/pulls') {
  if (!args.includes('--paginate') || !args.includes('--slurp')) process.exit(1);
  console.log(JSON.stringify(${JSON.stringify([[{ ...pull, number: 8, head: { ...pull.head, ref: 'other' } }], [merged]])}));
  process.exit(0);
}
console.log(JSON.stringify(method === 'POST' && path === '${base}/issues/7/comments' ? ${JSON.stringify(comment)} : responses[path]));
`, { mode: 0o755 });
    // The runner passes a sourced course's graph in the context when it fetched no course tree.
    execFileSync(process.execPath, ['--input-type=module', '-e', `
import assert from 'node:assert/strict';
import { close } from ${JSON.stringify(resolve('.baton/courses/create-pr/legs/review.mjs'))};
import { run as reconcileReview } from ${JSON.stringify(resolve('.baton/courses/standard-review-pr/legs/reconcile.mjs'))};
import { run as reconcileMerge } from ${JSON.stringify(resolve('.baton/courses/standard-create-pr/legs/reconcile.mjs'))};
const ctx = ${JSON.stringify({ checkout, ticket: { id: 'A-1' }, leg: 'review', snapshot: { sha: git('rev-parse', 'HEAD') },
      claim: { station: 'requested' }, sourced_course: true, default_branch: 'main' })};
assert.equal(await close(ctx, { verdict: 'approve' }), ${JSON.stringify(comment.html_url)});
assert.equal(await close(ctx, { verdict: 'approve', pr: 'https://github.com/pull/project/pull/7' }), 'https://github.com/pull/project/pull/7#issuecomment-41');
assert.equal((await reconcileReview({ ...ctx, leg: 'reconcile', graph: ${JSON.stringify(graphTo('approved'))} })).reached, 'approved');
process.env.ROUTE_FIXTURE_MERGED = '1';
assert.equal((await reconcileMerge({ ...ctx, leg: 'reconcile', graph: ${JSON.stringify(graphTo('merged'))} })).reached, 'merged');
`], { cwd: checkout, env: { ...process.env, PATH: `${checkout}:${process.env.PATH}`, BATON_AGENT_WRAPPER: '', ROUTE_FIXTURE_MERGED: '0', GH_TOKEN: '', GITHUB_TOKEN: '' } });
    const mergeLists: string[][] = [];
    for (const line of readFileSync(journal, 'utf8').trim().split('\n')) {
      const [cmd, method, path, merge, args] = JSON.parse(line);
      expect(cmd).toBe('api');
      observe(method, path);
      if (merge && path === `${base}/pulls`) mergeLists.push(args);
    }
    expect(mergeLists).toEqual([['api', '--hostname', 'github.com', '--paginate', '--slurp', 'repos/unit/project/pulls?state=all&per_page=100']]);

    // S-BTN-386: a builtin session with only a token file can reconcile, including a mapped
    // merge on a later page. The fake gh's journal must not receive another command.
    const before = readFileSync(journal, 'utf8');
    const tokenFile = join(checkout, 'token');
    writeFileSync(tokenFile, 'fixture-session-token\n');
    const reconcileStub = join(checkout, 'reconcile.mjs');
    await writeStub(BUILT_INS.find(({ id }) => id === 'create-pr')!, 'reconcile', reconcileStub);
    vi.stubEnv('BATON_GITHUB_API_URL', 'https://gate.example/api/v3');
    vi.stubEnv('BATON_GITHUB_TOKEN_FILE', tokenFile);
    const executor = builtinExecutor();
    const handle = await startObserved(executor, { brief: {
      kind: 'leg', session_id: 'routed-reconcile', checkout, paths: [], wrapper: reconcileStub,
      env: { PATH: `${checkout}:${process.env.PATH}`, BATON_AGENT_WRAPPER: '', ROUTE_FIXTURE_MERGED: '1' },
    } });
    try {
      const result = await executor.exec(handle, ['node', '--input-type=module', '-e', `
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { run } from ${JSON.stringify(reconcileStub)};
assert.equal(process.env.GH_TOKEN, undefined);
assert.equal(process.env.GITHUB_TOKEN, undefined);
const calls = [];
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  assert.equal(url.origin, 'https://gate.example');
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-' + (url.searchParams.get('page') === '2' ? 'rotated-token' : 'session-token'));
  calls.push(url.pathname + (url.searchParams.get('page') ?? ''));
  switch (url.pathname) {
    case '/api/v3${base}/pulls/7': return Response.json(${JSON.stringify(merged)});
    case '/api/v3${base}': return Response.json({ default_branch: 'main' });
    case '/api/v3${base}/pulls':
      if (url.searchParams.get('page') === '1') {
        writeFileSync(process.env.BATON_GITHUB_TOKEN_FILE, 'fixture-rotated-token');
        return Response.json([], { headers: { link: '<https://other.example/ignored>; rel="next"' } });
      }
      return Response.json([${JSON.stringify(merged)}]);
    default: throw new Error('unexpected path: ' + url.pathname);
  }
};
assert.equal((await run(${JSON.stringify({ checkout, ticket: { id: 'A-1' }, leg: 'reconcile', snapshot: { sha: git('rev-parse', 'HEAD') },
      claim: { station: 'pr-open' }, default_branch: 'main' })})).reached, 'merged');
assert.deepEqual(calls, ${JSON.stringify([`/api/v3${base}/pulls/7`, `/api/v3${base}`, `/api/v3${base}`, `/api/v3${base}/pulls1`, `/api/v3${base}/pulls2`])});
`], { cwd: checkout }).result;
      expect(result.status, result.stderr).toBe(0);
    } finally {
      await executor.stop(handle, 'test-ended');
      vi.unstubAllEnvs();
    }
    expect(readFileSync(journal, 'utf8')).toBe(before);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
  const evidence = forgeClient(repo, { env, fetchImpl });
  for (const ref of [oid, pull.html_url, `${repo.webBase}/issues/7`, comment.html_url, `${pull.html_url}#discussion_r42`, `${pull.html_url}#pullrequestreview-43`]) {
    expect(await evidence.evidence(ref)?.()).toBe(200);
  }
  // The fact reader uses the sync's fetch seam. Outside-work scans bypass author search.
  vi.stubGlobal('fetch', fetchImpl);
  vi.stubEnv('BATON_PR_AUTHOR', 'author');
  try {
    const context = { log: () => {}, owns: () => true, pushers: [{ host: 'github.com', id: '19' }] };
    const read = { tickets: ['A-1'] };
    expect(await forgeReader(context)(repo, { env }).facts(read)).toMatchObject([{ checks: ['success'], commits: [{ empty: true }] }]);
    const outside = { sha: null, observed_at: Date.parse(date), head_accepted_at: null, runner_pushers: ['runner'], positions: {}, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} };
    await forgeReader({ ...context, outside })(repo, { env }).facts(read);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
  expect([...actual].sort()).toEqual(routes.slice().sort());
  // Each sync tried /graphql once, with a shared document, and nothing else.
  expect(graphql.length).toBeGreaterThan(0);
  for (const query of graphql) expect(GITHUB_SYNC_QUERIES.map((q) => q.document)).toContain(query);
});
