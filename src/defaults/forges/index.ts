import { FORGE_SHAPES, hasPrs, PR_FORGES, type Forge, type PrForge } from '../../core/forges';
import { isForgePath, isWebBase } from '../../core/links';
import { sameRepo } from '../course-pr';
import { githubReviewConversation } from './github-review-conversation';
import { githubFactReader, graphqlEndpoint } from './github-facts';
import { forgeConnection, ForgeRouteError, publicHost, tokenOf } from './connection.mjs';
export { forgeApi, publicHost, tokenOf } from './connection.mjs';
import { draftPrefix, field, immutableId, isDraft, openRef, opened, prNumber, prState, rest, sameRepository, sha } from './rest';
import { readRestFacts, type RestFactShape } from './rest-facts';
import type { FactContext, ForgeClient, ForgeOptions, ForgeRegistration, ForgeRepo, OpenPr, OpenPrRef } from './types';

interface Adapter {
  prs: (path: string) => string;
  comments: (path: string, n: number) => string;
  openBody: (pr: OpenPr) => object;
  url: string;
  head: (raw: unknown) => ReturnType<typeof openRef>;
  openQuery: string;
  allQuery?: string;
  protectedRefusal: (detail: string) => boolean;
  restFacts?: RestFactShape;
  cli?: boolean;
  auth?: string;
  pageSizeKey?: string;
  /** The sync's evidence reads (R-BTN-10): whether a commit or a web URL's object exists. */
  attest?: Attest;
}
interface Attest {
  /** The REST path answering whether `sha` is a commit of `path`. */
  commit: (path: string, sha: string) => string;
  /** A web URL's repository path and the REST path answering whether its object exists, or
   *  null for a URL form this adapter does not read. */
  evidence: (url: URL) => { repo: string; api: string } | null;
}
/** GitHub's evidence forms (R-BTN-10): an issue or PR comment, a review, a review comment, a PR,
 *  an issue or a commit, each the REST object that answers 200 when it exists. */
function githubEvidence(url: URL): { repo: string; api: string } | null {
  const m = /^\/([^/]+)\/([^/]+)\/(pull|issues|commit)\/([^/]+)\/?$/.exec(url.pathname);
  if (!m) return null;
  const [, owner, name, kind, id] = m;
  const at = (api: string) => ({ repo: `${owner}/${name}`, api: `/repos/${owner}/${name}${api}` });
  const hash = url.hash.slice(1);
  if (kind === 'commit') return /^[0-9a-f]{7,40}$/.test(id) ? at(`/commits/${id}`) : null;
  if (!/^\d+$/.test(id)) return null;
  let f: RegExpExecArray | null;
  if ((f = /^issuecomment-(\d+)$/.exec(hash))) return at(`/issues/comments/${f[1]}`);
  if (kind === 'issues') return hash === '' ? at(`/issues/${id}`) : null;
  if ((f = /^pullrequestreview-(\d+)$/.exec(hash))) return at(`/pulls/${id}/reviews/${f[1]}`);
  if ((f = /^discussion_r(\d+)$/.exec(hash))) return at(`/pulls/comments/${f[1]}`);
  return hash === '' ? at(`/pulls/${id}`) : null;
}
const pulls = (path: string) => `/repos/${path}/pulls`;
const issues = (path: string, n: number) => `/repos/${path}/issues/${n}/comments`;
const pullHead = (p: unknown, branch = field(p, 'head', 'ref')) => ({ ...openRef(field(p, 'number'), branch, field(p, 'head', 'sha')), sameRepository: sameRepository(field(p, 'head', 'repo', 'id'), field(p, 'base', 'repo', 'id')) });
const pullBody = ({ title, head, base, body }: OpenPr) => ({ title, head, base, body });
const project = (path: string) => `/projects/${encodeURIComponent(path)}`;
const mergeRequests = (path: string) => `${project(path)}/merge_requests`;
const readyTitle = (p: unknown): string => {
  const title = field(p, 'title');
  return typeof title === 'string' ? title.replace(draftPrefix, '') : '';
};

/** Runner-owned credentials and wire formats. Core never imports these clients. */
const ADAPTERS: Record<PrForge, Adapter> = {
  github: {
    prs: pulls, comments: issues, openBody: pullBody, url: 'html_url', head: (p) => pullHead(p), openQuery: 'state=open', cli: true,
    attest: { commit: (path, sha) => `/repos/${path}/commits/${sha}`, evidence: githubEvidence },
    protectedRefusal: (s) => /GH006/i.test(s) || (/GH013/i.test(s) && !/secret|push protection/i.test(s) && /pull request|update rule|required status check/i.test(s)),
  },
  gitlab: {
    prs: mergeRequests,
    comments: (path, n) => `${mergeRequests(path)}/${n}/notes`,
    openBody: ({ title, head, base, body }) => ({ title, source_branch: head, target_branch: base, description: body }),
    url: 'web_url', head: (p) => ({ ...openRef(field(p, 'iid'), field(p, 'source_branch'), field(p, 'sha')), sameRepository: sameRepository(field(p, 'source_project_id'), field(p, 'target_project_id')) }), openQuery: 'state=opened',
    protectedRefusal: (s) => /not allowed to push code to protected branches/i.test(s),
    restFacts: {
      state: (p) => { const s = field(p, 'state'); return s === 'merged' ? 'merged' : s === 'opened' ? 'open' : s === 'closed' ? 'closed' : null; },
      identity: (path) => project(path), ownerId: (p) => field(p, 'namespace', 'id'),
      commits: (path, n) => `${mergeRequests(path)}/${n}/commits`,
      commit: (c) => ({ oid: field(c, 'id'), date: field(c, 'committed_date'), message: field(c, 'message'), parent: field(c, 'parent_ids', 0) }),
      checks: (path, oid) => `${project(path)}/repository/commits/${oid}/statuses`,
      conclusion: (c) => status(field(c, 'status')), user: (note) => field(note, 'system') === true ? null : field(note, 'author'),
      author: (u) => field(u, 'username'), reviewDate: (n) => field(n, 'created_at'),
      permission: (path, id) => `${project(path)}/members/all/${id}`,
      canPush: (p, id) => { const level = field(p, 'access_level'); return field(p, 'id') === id && typeof level === 'number' && Number.isSafeInteger(level) && level >= 30; },
      scopeRefusal: (msg) => /insufficient_scope/i.test(msg),
      gitTrees: true,
    },
  },
  gitea: {
    prs: pulls, comments: issues,
    openBody: pullBody, url: 'html_url',
    // `label` is the source branch; `ref` may become the synthetic PR ref after deletion.
    head: (p) => ({ ...openRef(field(p, 'number'), field(p, 'head', 'label') || field(p, 'head', 'ref'), field(p, 'head', 'sha')), sameRepository: sameRepository(field(p, 'head', 'repo_id'), field(p, 'base', 'repo_id')) }),
    openQuery: 'state=open', allQuery: 'state=all', auth: 'token', pageSizeKey: 'limit',
    protectedRefusal: (s) => /not allowed to push to protected branch/i.test(s),
    restFacts: {
      listQuery: 'state=all',
      state: (p) => { const s = field(p, 'state'); return field(p, 'merged') === true || field(p, 'merged_at') ? 'merged' : s === 'open' || s === 'closed' ? s : null; },
      identity: (path) => `/repos/${path}`, ownerId: (p) => field(p, 'owner', 'id'),
      commits: (path, n) => `${pulls(path)}/${n}/commits`,
      commit: (c) => ({ oid: field(c, 'sha'), date: field(c, 'commit', 'committer', 'date'), message: field(c, 'commit', 'message'), parent: field(c, 'parents', 0, 'sha'), tree: field(c, 'commit', 'tree', 'sha') }),
      newestCommitFirst: true,
      treeOf: (path, oid) => `/repos/${path}/git/commits/${oid}`,
      checks: (path, oid) => `/repos/${path}/commits/${oid}/status`,
      checkItems: (p) => field(p, 'statuses') ?? (p && (field(p, 'total_count') === 0 || Object.keys(p).length === 0) ? [] : undefined),
      conclusion: (c) => status(field(c, 'status')),
      user: (c) => field(c, 'user'), author: (u) => field(u, 'login'), reviewDate: (c) => field(c, 'submitted_at') ?? field(c, 'created_at'),
      reviews: (path, n) => `${pulls(path)}/${n}/reviews`,
      unpagedComments: true,
      permission: (path, _id, login) => `/repos/${path}/collaborators/${encodeURIComponent(login)}/permission`,
      canPush: (p, id) => { const permission = field(p, 'permission'); return field(p, 'user', 'id') === id && typeof permission === 'string' && ['write', 'admin', 'owner'].includes(permission); },
      scopeRefusal: (msg) => /token.*scope|Only admins can query all permissions/i.test(msg),
    },
  },
};

function status(v: unknown): string | null {
  if (v === 'success' || v === 'skipped' || v === 'neutral') return v;
  if (v === 'failed' || v === 'failure' || v === 'error' || v === 'canceled' || v === 'cancelled') return 'failure';
  return null;
}

export const protectedRefusal = (forge: PrForge, detail: string): boolean => ADAPTERS[forge].protectedRefusal(detail);
export const legacyProtectedRefusal = (detail: string): boolean => PR_FORGES.some((f) => protectedRefusal(f, detail));
export const inferForge = (host: string | null): PrForge | null => PR_FORGES.find((f) => publicHost(f) === host) ?? null;
/** The REST object a forge's adapter reads for an evidence URL, or null for a form it does not read. */
export const evidenceApiPath = (forge: PrForge, url: URL): { repo: string; api: string } | null => ADAPTERS[forge].attest?.evidence(url) ?? null;

export function prRepo(r: ForgeRegistration): ForgeRepo | null {
  if (!hasPrs(r.forge)) return null;
  if (!r.webBase || !isWebBase(r.forge, r.webBase, r.path)) throw new Error(`invalid registered web base for ${r.path}`);
  return { ...r, forge: r.forge, webBase: r.webBase };
}

/** Another repository on the home's forge, for an arena that registers no code repositories. */
export const siblingOf = (home: ForgeRepo, path: string): ForgeRepo => ({ ...home, path, webBase: `${new URL(home.webBase).origin}/${path}` });

export function registration(value: unknown): ForgeRegistration | undefined {
  const r = value as ForgeRegistration | null;
  if (r && typeof r.path === 'string' && Object.hasOwn(FORGE_SHAPES, r.forge)
      && isForgePath(r.forge as Forge, r.path) && (r.webBase === null || typeof r.webBase === 'string')) return r;
  return undefined;
}

export function forgeReader(facts: FactContext) {
  const github = githubFactReader(facts);
  const counts = new Map<string, number>();
  const permissions = new Map<string, Promise<boolean>>();
  const degraded = new Set<string>();
  return (repo: ForgeRepo, opts?: ForgeOptions) => forgeClient(repo, opts, {
    facts, github, permissions, degraded,
    spend() {
      const host = new URL(repo.webBase).host;
      const count = (counts.get(host) ?? 0) + 1;
      counts.set(host, count);
      if (count > 200) throw new Error(`${host}: exceeded its request budget`);
    },
  });
}

export function forgeTransport(repo: ForgeRepo, opts: ForgeOptions, spend?: () => void) {
  const adapter = ADAPTERS[repo.forge];
  const env = opts.env ?? process.env;
  const given = (adapter.cli ? env.GH_TOKEN : undefined) || env[tokenOf(repo.forge)];
  const { host, origin } = new URL(repo.webBase);
  const connection = forgeConnection(repo.forge, host, env, () => {
    if (!given) throw new Error(`no ${tokenOf(repo.forge)} to read or write ${repo.path}`);
    return given;
  });
  let requests = 0;
  const api = rest(connection, repo.forge, opts.fetchImpl ?? fetch, adapter.auth, () => {
    if (spend) spend();
    else if (++requests > 200) throw new Error(`${repo.forge} exceeded its request budget for ${repo.path}`);
  });
  const cli = adapter.cli && !connection.configured && !given && opts.run && opts.checkout
    ? (args: string[]) => opts.run!('gh', args, opts.checkout!).trim() : null;
  const cliApi = cli ? (endpoint: string, payload?: object) => githubCliRequest(cli, endpoint, host, payload) : null;
  return { api, cli, cliApi, connection, given, host, origin };
}

/** GitHub-specific reconciliation reads use the same credentials and paging as the forge client. */
export function githubRepoReads(repo: ForgeRepo, opts: ForgeOptions) {
  const { api, cli, cliApi, host } = forgeTransport(repo, opts);
  const endpoint = (suffix: string) => `/repos/${repo.path}${suffix ? `/${suffix}` : ''}`;
  return {
    request: async (suffix: string): Promise<unknown> => cliApi ? cliApi(endpoint(suffix)) : api.request(endpoint(suffix)),
    list: async (suffix: string): Promise<unknown[]> => {
      const path = endpoint(suffix);
      if (!cli) return api.list(path);
      const pages: unknown = JSON.parse(cli(['api', '--hostname', host, '--paginate', '--slurp', `${path.slice(1)}${path.includes('?') ? '&' : '?'}per_page=100`]));
      if (!Array.isArray(pages) || pages.some((p) => !Array.isArray(p))) throw new Error('forge did not return a complete PR reading');
      return pages.flat();
    },
  };
}

/** A commit association locates a candidate, but says nothing about whether it landed. */
export function mergeLookup(repo: ForgeRepo, opts: ForgeOptions) {
  const { api, cliApi } = forgeTransport(repo, opts);
  const adapter = ADAPTERS[repo.forge];
  const request = async (endpoint: string) => cliApi ? cliApi(endpoint) : api.request(endpoint);
  const list = async (endpoint: string) => cliApi ? githubCliList(cliApi, endpoint) : api.list(endpoint, adapter.pageSizeKey);
  const missing = (e: unknown) => (e as { status?: number }).status === 404 || (cliApi && /HTTP 404\b/.test(String(e)));
  return {
    async candidates(oid: string): Promise<number[]> {
      if (!sha(oid)) throw new Error('invalid commit SHA');
      const base = `/repos/${repo.path}/commits/${oid}`;
      const raw = repo.forge === 'github' ? await list(`${base}/pulls`)
        : repo.forge === 'gitlab' ? await list(`${project(repo.path)}/repository/commits/${oid}/merge_requests`)
          : await request(`${base}/pull`).then((p) => [p], (e) => { if (missing(e)) return []; throw e; });
      return raw.map((p) => {
        const n = field(p, repo.forge === 'gitlab' ? 'iid' : 'number');
        if (!prNumber(n)) throw new Error('forge answered an invalid associated PR number');
        return n;
      });
    },
    async read(number: number) {
      if (!prNumber(number)) throw new Error('invalid PR number');
      const p = await request(`${adapter.prs(repo.path)}/${number}`).catch((e) => { if (missing(e)) return null; throw e; });
      if (p === null) return null;
      const head = adapter.head(p);
      if (head.number !== number) throw new Error('forge answered for a different PR');
      const state = adapter.restFacts?.state(p) ?? githubPrState(p);
      if (!state) throw new Error('forge did not answer a PR state');
      const base = repo.forge === 'gitlab' ? field(p, 'target_branch') : field(p, 'base', 'ref');
      const merge = repo.forge === 'github' ? field(p, 'merge_commit_sha') : field(p, 'merge_commit_sha') ?? field(p, 'merge_commit_id') ?? field(p, 'squash_commit_sha');
      if (typeof base !== 'string' || (state === 'merged' && !sha(merge))) throw new Error('forge returned incomplete PR landing metadata');
      return { ...head, state, ...mergeRefs(base, merge), url: `${repo.webBase}${FORGE_SHAPES[repo.forge].pr}${number}` };
    },
  };
}

export function forgeClient(repo: ForgeRepo, opts: ForgeOptions = {}, reader?: {
  facts: FactContext; github: ReturnType<typeof githubFactReader>; spend: () => void;
  permissions: Map<string, Promise<boolean>>; degraded: Set<string>;
}): ForgeClient {
  const adapter = ADAPTERS[repo.forge];
  const { api, cli, cliApi, connection, given, host, origin } = forgeTransport(repo, opts, reader?.spend);
  const path = repo.path;
  const pulls = adapter.prs(path);
  const all = (endpoint: string) => api.list(endpoint, adapter.pageSizeKey);
  const openHead = (p: unknown): OpenPrRef => {
    const base = repo.forge === 'gitlab' ? field(p, 'target_branch') : field(p, 'base', 'ref');
    return { ...adapter.head(p), ...mergeRefs(base, undefined), ...(isDraft(repo.forge, p) ? { draft: true } : {}) };
  };
  const listOpenPrs = async (head?: string) => {
    const filter = repo.forge === 'github' && head != null ? `&head=${encodeURIComponent(`${path.split('/')[0]}:${head}`)}` : '';
    const prs = cliApi ? githubCliList(cliApi, `${pulls}?${adapter.openQuery}${filter}`)
      : await all(`${pulls}?${adapter.openQuery}${filter}`);
    return prs.map(openHead).filter((pr) => head == null || pr.headRefName === head);
  };
  const recentQuery = {
    github: 'state=all&sort=updated&direction=desc',
    gitlab: 'scope=all&order_by=updated_at&sort=desc', // Omitting state includes all states.
    gitea: 'state=all&sort=recentupdate',
  }[repo.forge];
  return {
    ...(repo.forge === 'github' ? { reviewConversation: (number: number, pusherIds: string[]) => {
      if (!prNumber(number)) throw new Error('invalid PR number');
      return githubReviewConversation(path, number, pusherIds, (endpoint) => cliApi ? githubCliList(cliApi, endpoint) : all(endpoint),
        async (endpoint) => cliApi ? cliApi(endpoint) : api.request(endpoint));
    } } : {}),
    async openPr(pr) {
      const payload = adapter.openBody(pr);
      const url = field(cliApi ? cliApi(pulls, payload) : await api.request(pulls, payload), adapter.url);
      return opened(repo, url);
    },
    listOpenPrs,
    async verifyRepository(entry) {
      const endpoint = adapter.restFacts?.identity(path) ?? `/repos/${path}`;
      const raw = cliApi ? cliApi(endpoint) : await api.request(endpoint);
      const owner = adapter.restFacts ? adapter.restFacts.ownerId(raw) : field(raw, 'owner', 'id');
      if (String(field(raw, 'id')) !== entry.repo_id || String(owner) !== entry.owner_id) {
        throw new Error(`${path}: forge ids differ from code_repos (R-BTN-138)`);
      }
    },
    async headChecks(oid) {
      if (!sha(oid)) throw new Error('invalid check head');
      const shape = adapter.restFacts;
      if (shape) return (await api.list(shape.checks(path, oid), adapter.pageSizeKey, shape.checkItems)).map(shape.conclusion);
      if (reader) return reader.github.headChecks(repo, oid, connection, opts.fetchImpl);
      const list = (endpoint: string, key: string) => {
        const unpack = (body: unknown) => field(body, key);
        return cliApi ? githubCliList((url) => unpack(cliApi(url)), endpoint) : api.list(endpoint, undefined, unpack);
      };
      try {
        return (await list(`/repos/${path}/commits/${oid}/check-runs`, 'check_runs')).map(checkConclusion);
      } catch (e) {
        // As in the sync, fine-grained GitHub tokens may read Actions but not Checks.
        const message = (e as Error).message;
        const denied = cliApi ? /HTTP 403\b/.test(message) && !/rate limit|retry-after/i.test(message)
          : (e as { status?: number; limited?: boolean }).status === 403 && !(e as { limited?: boolean }).limited;
        if (!denied) throw e;
        return (await list(`/repos/${path}/actions/runs?head_sha=${oid}`, 'workflow_runs'))
          .map((run) => field(run, 'status') === 'completed' ? checkConclusion(run) : null);
      }
    },
    async ready(pr) {
      if (!prNumber(pr.number)) throw new Error('invalid PR number');
      const endpoint = `${pulls}/${pr.number}`;
      const current = (await listOpenPrs(pr.sameRepository ? pr.headRefName : undefined)).find((p) => p.number === pr.number && p.headRefName === pr.headRefName);
      if (!current || current.sameRepository !== pr.sameRepository || current.headRefOid !== pr.headRefOid) throw new Error('the tested PR is no longer current');
      if (!current.draft) return;
      if (repo.forge === 'github') {
        if (connection.configured) {
          const raw = await api.request(endpoint);
          const head = openHead(raw);
          if (head.number !== pr.number || head.headRefOid !== pr.headRefOid || head.headRefName !== pr.headRefName
              || head.sameRepository !== pr.sameRepository || githubPrState(raw) !== 'open') throw new Error('the tested PR is no longer current');
          if (!head.draft) return;
          const id = field(raw, 'node_id');
          if (typeof id !== 'string' || !id) throw new Error('the forge answered no GitHub PR node id');
          // GitHub only offers this write over GraphQL. Use the same origin and endpoint
          // convention as the sync, never gh or a credential intended for another origin.
          const route = '/graphql';
          const graphql = rest({ api: () => graphqlEndpoint(connection.api()).slice(0, -route.length), token: connection.token }, repo.forge, opts.fetchImpl ?? fetch);
          let result: unknown;
          try {
            result = await graphql.request(route, {
              query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { id isDraft } } }',
              variables: { id },
            });
          } catch (e) {
            const { status, limited } = e as { status?: number; limited?: boolean };
            if (connection.routed && !limited && (status === 404 || status === 405 || status === 501)) {
              throw new Error(`the configured GitHub route does not support GraphQL draft readiness (HTTP ${status}); the gate cannot promote the draft`);
            }
            throw e;
          }
          const updated = field(result, 'data', 'markPullRequestReadyForReview', 'pullRequest');
          if (field(result, 'errors') !== undefined || field(updated, 'id') !== id || field(updated, 'isDraft') !== false) {
            throw new Error('GitHub did not confirm marking the draft ready');
          }
          return;
        }
        if (!opts.run || !opts.checkout) throw new Error('no GitHub CLI to mark the draft ready');
        opts.run('gh', ['pr', 'ready', `${repo.webBase}/pull/${pr.number}`], opts.checkout);
      } else {
        const raw = await api.request(endpoint);
        const head = openHead(raw);
        if (head.headRefOid !== pr.headRefOid || head.headRefName !== pr.headRefName || head.sameRepository !== pr.sameRepository || adapter.restFacts?.state(raw) !== 'open') {
          throw new Error('the tested PR is no longer current');
        }
        if (!head.draft) return;
        const title = readyTitle(raw);
        if (!title) throw new Error('the forge answered no ready title');
        await api.request(endpoint, { title }, repo.forge === 'gitlab' ? 'PUT' : 'PATCH');
      }
    },
    async listPrs(head) {
      const query = adapter.allQuery ?? (adapter.cli ? 'state=all' : '');
      const filter = repo.forge === 'github' && head != null ? `&head=${encodeURIComponent(`${path.split('/')[0]}:${head}`)}` : '';
      const endpoint = `${pulls}${query ? `?${query}${filter}` : ''}`;
      const prs = cliApi ? githubCliList(cliApi, endpoint) : await all(endpoint);
      return prs.map((p) => ({ ...adapter.head(p),
        state: adapter.restFacts?.state(p) ?? githubPrState(p),
        ...mergeRefs(repo.forge === 'gitlab' ? field(p, 'target_branch') : field(p, 'base', 'ref'),
          field(p, 'merge_commit_sha') ?? field(p, 'merge_commit_id') ?? field(p, 'squash_commit_sha')) })).filter((pr) => head == null || pr.headRefName === head);
    },
    async listPrsUpdatedSince(since) {
      // These list endpoints order newest first. Stop at the first page that crosses the
      // cutoff; an exhausted page budget before that is still an incomplete reading. The order
      // is the forge's, not strictly `updated_at`'s: GitHub's sort and the field it answers
      // disagree by minutes (#830 at 03:13:56 listed after #829 at 03:11:25), so an inversion is
      // read, not refused; the caller's minute of slack covers the cutoff.
      const recent: OpenPrRef[] = [];
      let previous = Infinity;
      const stopAfter = (page: unknown[]): boolean => {
        for (const raw of page) {
          const value = field(raw, 'updated_at');
          const updated = typeof value === 'string' ? Date.parse(value) : NaN;
          if (!Number.isFinite(updated)) throw new Error('forge answered an invalid PR update time');
          previous = updated;
          if (updated >= since) recent.push(adapter.head(raw));
        }
        return previous < since;
      };
      const endpoint = `${pulls}?${recentQuery}`;
      if (cliApi) githubCliList(cliApi, endpoint, stopAfter);
      else await api.list(endpoint, adapter.pageSizeKey, undefined, stopAfter);
      return recent;
    },
    async readPr(number) {
      if (!prNumber(number)) throw new Error('invalid PR number');
      const endpoint = `${pulls}/${number}`;
      const raw = cliApi ? cliApi(endpoint) : await api.request(endpoint);
      const pr = adapter.head(raw);
      if (pr.number !== number) throw new Error('forge answered for a different PR');
      return { ...pr, state: adapter.restFacts?.state(raw) ?? githubPrState(raw) };
    },
    async defaultBranch() {
      if (cli) return cliDefaultBranch(cli, path, host);
      const branch = field(await api.request(adapter.restFacts?.identity(path) ?? `/repos/${path}`), 'default_branch');
      if (typeof branch !== 'string' || !branch) throw new Error('forge answered no default branch');
      return branch;
    },
    async comment(number, body) {
      if (!prNumber(number)) throw new Error('invalid PR number');
      const prUrl = `${repo.webBase}${FORGE_SHAPES[repo.forge].pr}${number}`;
      const endpoint = adapter.comments(path, number);
      const response = cliApi ? cliApi(endpoint, { body }) : await api.request(endpoint, { body });
      const html = field(response, 'html_url');
      if (typeof html === 'string') return commentUrl(prUrl, html);
      const id = field(response, 'id');
      if (!immutableId(id)) throw new Error(`${repo.forge} answered no comment id`);
      return `${prUrl}#${adapter.restFacts?.reviews ? 'issuecomment-' : 'note_'}${id}`;
    },
    async facts(read) {
      if (!reader) throw new Error('no fact context');
      if (!adapter.restFacts) return reader.github.facts(repo, read, connection, opts.fetchImpl);
      const shape = adapter.restFacts;
      const canPush = (id: unknown, login: string): Promise<boolean> => {
        if (!immutableId(id)) return Promise.resolve(false);
        const key = `${repo.webBase.toLowerCase()}\0${id}`;
        if (!reader.permissions.has(key)) reader.permissions.set(key, (async () => {
          const res = await api.response(shape.permission(path, id, login));
          if (res.ok) return shape.canPush(await res.json(), id);
          if (res.status === 404) return false;
          if (res.status === 403 && !res.headers.has('retry-after') && res.headers.get('x-ratelimit-remaining') !== '0') {
            const msg = await res.text();
            if (shape.scopeRefusal(msg) || /insufficient_scope/i.test(res.headers.get('www-authenticate') ?? '')) {
              if (!reader.degraded.has(repo.webBase)) reader.facts.log(`baton.pushers-degraded: ${repo.path}: token cannot read push permissions; only listed pushers count`);
              reader.degraded.add(repo.webBase);
              return false;
            }
          }
          throw new Error(`${repo.path}: push permission read failed (${res.status})`);
        })());
        return reader.permissions.get(key)!;
      };
      return readRestFacts(repo, read, reader.facts, adapter, api, adapter.pageSizeKey, canPush);
    },
    evidence(ref) {
      const attest = adapter.attest;
      if (!attest || (!given && !connection.configured)) return null;
      let at: string;
      if (SHA.test(ref)) at = attest.commit(path, ref);
      else {
        let url: URL;
        try { url = new URL(ref); } catch { return null; }
        const read = url.protocol === 'https:' && url.origin === origin ? attest.evidence(url) : null;
        if (!read || read.repo.toLowerCase() !== path.toLowerCase()) return null;
        at = read.api;
      }
      return async () => {
        try {
          return (await api.response(at)).status;
        } catch (e) {
          if (e instanceof ForgeRouteError) throw e;
          return null;
        }
      };
    },
    protectedRefusal: adapter.protectedRefusal,
  };
}

function checkConclusion(check: unknown): string | null {
  const value = field(check, 'conclusion');
  return typeof value === 'string' ? value : null;
}

const SHA = /^[0-9a-f]{40}$/;

/** R-BTN-10: the forge reads the sync's `std:git.evidence@1` check makes, each through the adapter
 *  of the forge the evidence is on — a commit at the registered home's forge, a URL at the forge
 *  whose host it names (an adapter's public host, or a registered repository's). Null for
 *  evidence no adapter may be asked about (no credential, an unknown host, a form it does not
 *  read), so a credential is never sent anywhere but a known host's API. With `repo`, a commit is
 *  read at that registered repository instead of the home; on an arena that registers none, at
 *  that path on the home's forge, only under the home's owner (R-BTN-140). */
export function evidenceReader(home: ForgeRepo | null, known: readonly ForgeRepo[], opts: ForgeOptions = {}): (evidence: string, repo?: string) => (() => Promise<number | null>) | null {
  const hosts = new Map<string, PrForge>();
  for (const f of PR_FORGES) if (ADAPTERS[f].attest) hosts.set(publicHost(f), f);
  for (const r of [...(home ? [home] : []), ...known]) if (ADAPTERS[r.forge].attest) hosts.set(new URL(r.webBase).host, r.forge);
  const clients = new Map<string, ForgeClient>();
  const client = (r: ForgeRepo): ForgeClient => {
    const key = `${r.forge}\0${r.webBase.toLowerCase()}`;
    if (!clients.has(key)) clients.set(key, forgeClient(r, opts));
    return clients.get(key)!;
  };
  const ownerOf = (path: string) => path.slice(0, path.lastIndexOf('/')).toLowerCase();
  const named = (path: string) => known.find((r) => sameRepo(r.path, path))
    ?? (home && !known.length && ownerOf(path) === ownerOf(home.path) ? siblingOf(home, path) : null);
  return (evidence, repo) => {
    if (SHA.test(evidence)) {
      const at = repo === undefined ? home : named(repo);
      return at ? client(at).evidence(evidence) : null;
    }
    let url: URL;
    try { url = new URL(evidence); } catch { return null; }
    const forge = url.protocol === 'https:' ? hosts.get(url.host) : undefined;
    const at = forge ? ADAPTERS[forge].attest!.evidence(url) : null;
    if (!forge || !at || !isForgePath(forge, at.repo)) return null;
    return client({ forge, path: at.repo, webBase: `${url.origin}/${at.repo}` }).evidence(evidence);
  };
}

/** REST transport for the GitHub CLI's own stored credentials. Never resolve a PR through a subcommand. */
export function githubCliRequest(run: (args: string[]) => string, endpoint: string, host?: string, payload?: object): unknown {
  const args = ['api', ...(host ? ['--hostname', host] : []), endpoint.slice(1)];
  if (payload) args.push('-X', 'POST', ...Object.entries(payload).flatMap(([k, v]) => ['-f', `${k}=${String(v ?? '')}`]));
  return JSON.parse(run(args));
}

function githubCliList(request: (endpoint: string) => unknown, endpoint: string, stopAfter?: (page: unknown[]) => boolean): unknown[] {
  const out: unknown[] = [];
  for (let page = 1; page <= 50; page++) {
    const got = request(`${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (!Array.isArray(got) || got.length > 100) throw new Error('GitHub answered a malformed PR page');
    out.push(...got);
    if (stopAfter?.(got) || got.length < 100) return out;
  }
  throw new Error('GitHub exceeded the bounded PR list; refusing a partial reading');
}

export const githubPrState = (p: unknown) => field(p, 'merged_at') ? 'merged' as const : prState(field(p, 'state'));

/** Compatibility for a detached test or older runner without registered repository coordinates. */
export function listCli(run: (args: string[]) => string, repository = '{owner}/{repo}', state = 'open', host?: string) {
  return githubCliList((endpoint) => githubCliRequest(run, endpoint, host), `${pulls(repository)}?state=${state === 'merged' ? 'all' : state}`)
    .map((p) => ({ ...pullHead(p), state: githubPrState(p), ...mergeRefs(field(p, 'base', 'ref'), field(p, 'merge_commit_sha')) }))
    .filter((p) => state !== 'merged' || p.state === 'merged');
}

function mergeRefs(base: unknown, oid: unknown) {
  return { ...(typeof base === 'string' && base ? { baseRefName: base } : {}), ...(sha(oid) ? { mergeSha: oid } : {}) };
}

export function cliDefaultBranch(run: (args: string[]) => string, repository = '{owner}/{repo}', host?: string): string {
  const branch = field(githubCliRequest(run, `/repos/${repository}`, host), 'default_branch');
  if (typeof branch !== 'string' || !branch) throw new Error('forge answered no default branch');
  return branch;
}

function commentUrl(prUrl: string, url: string): string {
  if (url.length > 1000 || url.split('#')[0] !== prUrl || !/^#[A-Za-z0-9_-]+$/.test(new URL(url).hash)) throw new Error('forge answered no comment URL on the requested PR');
  return url;
}
