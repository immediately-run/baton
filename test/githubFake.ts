// GitHub REST fixtures. Keys omit the host and per_page; [body, next] supplies a Link.
//
// B-517: a POST to /graphql (or a GitHub Enterprise host's /api/graphql) is answered from the
// same routes, as GitHub's GraphQL would answer the shared documents — each slot of
// `BatonPrDetail` built from that PR's check-runs, commits, reviews and comments routes — so one
// fixture states a PR's facts for both readers, and a REST list of more than 100 items is a
// connection whose first page overflows. A query that is not one of src/shared's documents is a
// 400. `graphql: false` answers /graphql as a forge gate that admits none does (403), so the
// reader reads the same fixture over REST. A repository in `checksForbidden` answers as it does to
// a fine-grained token (B-226): GraphQL refuses each head's `checkSuites` (FORBIDDEN, with its path,
// the rest of the answer intact) and REST's check-runs is a 403.
import { GITHUB_SYNC_BATCH, PR_COMMENTS, PR_DETAIL, queryById } from '../src/shared/githubSyncQueries.mjs';
import { createHash } from 'node:crypto';

type Routes = Record<string, unknown>;
type User = { login: string; id?: number; type?: string };
type Commit = { sha: string; parents?: { sha: string }[]; commit: { committer: { date: string }; message?: string; tree?: { sha: string } } };
type Review = { user?: User | null; author_association?: string; state: string; submitted_at?: string; html_url?: string; commit_id?: string };
type Comment = { user?: User | null; author_association?: string; body?: string; created_at?: string; updated_at?: string; html_url?: string };
type Pr = { number: number; head: { sha: string }; mergeable?: boolean };
type Node = { head: { nodes: { commit: { oid: string; checkSuites: unknown } }[] }; [connection: string]: unknown };

const page = (r: unknown): [unknown, string | null] =>
  (Array.isArray(r) && r.length === 2 && typeof r[1] === 'string' && r[1].startsWith('/') ? (r as [unknown, string]) : [r, null]);

/** Every item of a REST list route; null when absent. A page with a `next` is followed as the
 *  REST reader follows it, at the same route with `page=<k>`. */
function items<T>(routes: Routes, path: string, pick: (b: unknown) => unknown = (b) => b): T[] | null {
  if (!(path in routes)) return null;
  const out: T[] = [];
  for (let k = 1, p = path; ; k++) {
    const [body, next] = page(routes[p]);
    const got = pick(body) as T[];
    if (!Array.isArray(got)) return null;
    out.push(...got);
    if (next == null) return out;
    p = `${path}${path.includes('?') ? '&' : '?'}page=${k + 1}`;
    if (!(p in routes)) return out;
  }
}

const first = <T>(list: T[]) => ({ pageInfo: { hasNextPage: list.length > 100 }, nodes: list.slice(0, 100) });
/** GraphQL's author for a REST user: a bot's login loses its `[bot]`, as GitHub's GraphQL gives it. */
const actor = (u: User | null | undefined) => (u == null ? null : u.type === 'Bot' || /\[bot\]$/.test(u.login)
  ? { __typename: 'Bot', login: String(u.login).replace(/\[bot\]$/, ''), databaseId: u.id ?? null }
  : { __typename: 'User', login: u.login, databaseId: u.id ?? null });
const commentPage = (comments: Comment[], after = 0) => ({
  pageInfo: { hasNextPage: comments.length > after + 100, endCursor: String(after + 100) },
  nodes: comments.slice(after, after + 100).map((c) => ({ author: actor(c.user), authorAssociation: c.author_association, body: c.body, createdAt: c.created_at, updatedAt: c.updated_at, url: c.html_url })),
});

/** The PR `n` of `repo` as the fixture's REST routes hold it — in a list or on its own. */
function prOf(routes: Routes, repo: string, n: number): Pr | null {
  for (const [path, route] of Object.entries(routes)) {
    if (!path.startsWith(`/repos/${repo}/pulls`)) continue;
    const [body] = page(route);
    const found = ((Array.isArray(body) ? body : [body]) as (Partial<Pr> | null)[]).find((p) => p?.number === n && p?.head?.sha) as Pr | undefined;
    if (found) return found;
  }
  return null;
}

/** One PR's `BatonPrDetail` node from its REST routes in `repo`; null when the fixture has no such PR. */
function prNode(routes: Routes, repo: string, n: number): Node | null {
  const pr = prOf(routes, repo, n);
  if (pr == null) return null;
  const runs = items<{ conclusion?: string | null }>(routes, `/repos/${repo}/commits/${pr.head.sha}/check-runs`, (b) => (b as { check_runs: unknown }).check_runs) ?? [];
  const commits = items<Commit>(routes, `/repos/${repo}/pulls/${n}/commits`) ?? [];
  const reviews = items<Review>(routes, `/repos/${repo}/pulls/${n}/reviews`) ?? [];
  const comments = items<Comment>(routes, `/repos/${repo}/issues/${n}/comments`) ?? [];
  const treeOf = (sha: string): string | null => commits.find((x) => x.sha === sha)?.commit.tree?.sha
    ?? (page(routes[`/repos/${repo}/git/commits/${sha}`])[0] as { tree?: { sha: string } } | undefined)?.tree?.sha ?? null;
  return {
    mergeable: pr.mergeable == null ? 'UNKNOWN' : pr.mergeable ? 'MERGEABLE' : 'CONFLICTING',
    // One check suite holding every run; a list of more than 100 runs overflows its first page.
    head: { nodes: [{ commit: { oid: pr.head.sha, checkSuites: { pageInfo: { hasNextPage: false }, nodes: runs.length ? [{ checkRuns: first(runs.map((c) => (c.conclusion == null ? { status: 'IN_PROGRESS', conclusion: null } : { status: 'COMPLETED', conclusion: String(c.conclusion).toUpperCase() }))) }] : [] } } }] },
    commits: first(commits.map((c) => ({
      commit: {
        oid: c.sha, committedDate: c.commit.committer.date, message: c.commit.message, tree: c.commit.tree ? { oid: c.commit.tree.sha } : null,
        parents: { nodes: (c.parents ?? []).slice(0, 1).map((p: { sha: string }) => ({ oid: p.sha, tree: treeOf(p.sha) ? { oid: treeOf(p.sha) } : null })) },
      },
    }))),
    reviews: first(reviews.map((r) => ({ author: actor(r.user), authorAssociation: r.author_association, state: r.state, submittedAt: r.submitted_at ?? null, url: r.html_url, commit: r.commit_id ? { oid: r.commit_id } : null }))),
    comments: commentPage(comments),
  };
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export function githubFake(routes: Routes, calls: string[] = [], { checksForbidden = [] as string[], graphql = true } = {}) {
  const forbidden = (repo: string) => checksForbidden.some((r) => r.toLowerCase() === repo.toLowerCase());
  return async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname === '/graphql' || u.pathname === '/api/graphql') {
      if (!graphql) {
        calls.push('graphql refused');
        return Response.json({ message: 'R-FH-92 graphql: the gate serves no GraphQL' }, { status: 403 });
      }
      const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string | number | boolean> };
      const doc = queryById(sha256(query));
      if (init?.method !== 'POST' || doc == null) return Response.json({ message: 'not one of the shared documents' }, { status: 400 });
      const repo = `${variables.owner}/${variables.name}`;
      if (doc === PR_COMMENTS) {
        calls.push(`graphql ${repo} comments ${variables.number} after ${variables.after}`);
        const comments = items<Comment>(routes, `/repos/${repo}/issues/${variables.number}/comments`) ?? [];
        return Response.json({ data: { repository: { pullRequest: { comments: commentPage(comments, Number(variables.after)) } } } });
      }
      const slots = [...Array(GITHUB_SYNC_BATCH).keys()].filter((k) => variables[`i${k}`]);
      calls.push(`graphql ${repo} ${slots.map((k) => variables[`n${k}`]).join(',')}`);
      if (doc !== PR_DETAIL) throw new Error('unreachable');
      if (!Object.keys(routes).some((p) => p.startsWith(`/repos/${repo}/pulls`))) return Response.json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a Repository with the name '${repo}'.` }] });
      const repository = Object.fromEntries(slots.map((k) => [`p${k}`, prNode(routes, repo, Number(variables[`n${k}`]))]));
      if (!forbidden(repo)) return Response.json({ data: { repository } });
      for (const node of Object.values(repository)) if (node) node.head.nodes[0].commit.checkSuites = null;
      return Response.json({
        data: { repository },
        errors: Object.keys(repository).map((alias) => ({ type: 'FORBIDDEN', path: ['repository', alias, 'head', 'nodes', 0, 'commit', 'checkSuites'], message: 'Resource not accessible by personal access token' })),
      });
    }
    const prefix = u.pathname.startsWith('/api/v3/') ? '/api/v3' : '';
    u.searchParams.delete('per_page');
    if (u.searchParams.get('page') === '1') u.searchParams.delete('page');
    const key = `${u.pathname.slice(prefix.length)}${u.search}`;
    calls.push(key);
    if (init?.method && init.method !== 'GET') return new Response('{}', { status: 405 });
    const check = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/check-runs$/.exec(key);
    if (check && forbidden(check[1])) return Response.json({}, { status: 403 });
    if (!(key in routes)) {
      const detail = /^\/repos\/([^/]+\/[^/]+)\/(?:pulls\/(\d+)\/(?:commits|reviews)|issues\/(\d+)\/comments)$/.exec(key);
      const repo = (check ?? detail)?.[1];
      // Older fixtures omit empty detail lists. Only supply those for a PR in the fixture.
      const listed = Object.entries(routes).filter(([p]) => p.startsWith(`/repos/${repo}/pulls?state=`))
        .flatMap(([, route]) => { const [list] = page(route); return Array.isArray(list) ? list as Partial<Pr>[] : []; });
      if (check && listed.some((p) => p.head?.sha === check[2])) return Response.json({ check_runs: [] });
      if (detail && listed.some((p) => p.number === Number(detail[2] ?? detail[3]))) return Response.json([]);
      return Response.json({}, { status: 404 });
    }
    const [body, next] = page(routes[key]);
    return new Response(JSON.stringify(body), { headers: next ? { link: `<${u.origin}${prefix}${next}>; rel="next"` } : {} });
  };
}
