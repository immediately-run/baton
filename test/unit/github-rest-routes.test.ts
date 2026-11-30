import { expect, it, vi } from 'vitest';
import { forgeClient, forgeReader } from '../../src/defaults/forges';
import routes from '../../src/defaults/forges/github-rest-routes.json';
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
  const comment = { user: { login: 'reviewer' }, author_association: 'MEMBER', body: '<!-- baton:verdict approve -->', created_at: date,
    html_url: `${pull.html_url}#issuecomment-41` };
  const observe = (method: string, path: string) => {
    const wire = `${method} ${path}`;
    const match = routes.filter((route) => {
      const specific = route.replace('{owner}/{repo}', 'unit/project').replace('{login}', '(author|reviewer)')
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
  const fetchImpl: typeof fetch = async (input, init) => respond(init?.method ?? 'GET', new URL(String(input)));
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
  expect(await client.witness(oid, 'output')).toBe(true);
  expect(await client.defaultBranch()).toBe('main');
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
});
