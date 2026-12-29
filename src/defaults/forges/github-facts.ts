import { setTimeout as wait } from 'node:timers/promises';
import { checkPassed, verdictOf, type CodeRepoEntry, type PrFact } from '../course-pr';
import { countedChecks } from '../ignored-checks';
import { pushChangesWork } from '../push-work';
import type { BranchCommit } from '../pr-markers';
import { verificationCause } from '../verification-cause';
import { uneditedGithubComment, type GithubCommentText } from './github-comment';
import type { FactContext, FactRead, ForgeRepo } from './types';
import { isDraft, sameRepository, sha } from './rest';
import { backoffMs } from '../../shared/backoff.mjs';
import { GITHUB_SYNC_BATCH, PR_COMMENTS, PR_DETAIL, checkVariables, detailVariables, type GithubSyncQuery } from '../../shared/githubSyncQueries.mjs';

/** Time bound for one attempt, including reading the body. */
const FETCH_TIMEOUT_MS = 30_000;
const READ_BACKOFF = { first_s: 0.25, factor: 4, cap_s: 1 };
const MAX_READ_RETRIES = 2;
const TRANSIENT_STATUSES = new Set([500, 502, 503, 504]);
const isFetchTimeout = (e: unknown): boolean => {
  if (e instanceof Error && e.name === 'TimeoutError') return true;
  // Node fetch wraps Undici's connection timeout in a TypeError.
  const cause: unknown = e instanceof TypeError ? e.cause : undefined;
  return cause != null && typeof cause === 'object' && 'code' in cause && cause.code === 'UND_ERR_CONNECT_TIMEOUT';
};
/** The most pages of 100 one list may span; beyond it the sync fails rather than truncate. */
const MAX_PAGES = 50;
/** The most GitHub requests one sync run may make. An Actions `GITHUB_TOKEN` has 1,000 an
 * hour and the workflow runs at least four times an hour, so a run stays well inside a quarter;
 * one that would need more fails before it is spent rather than starve the next runs. */
const MAX_REQUESTS = 200;
/** GitHub user and installation tokens with a verified 5,000/hour quota can afford
 *  a larger REST scan. Do not spend more on Actions tokens or on an unknown quota. */
const MAX_HIGH_QUOTA_REQUESTS = 500;
class BudgetError extends Error {}
class GraphqlRefused extends Error {}
class TransientReadError extends Error {}
class GraphqlUnavailable extends Error {}
/** R-BTN-139's pre-filter: the `author_association` values that cannot push, dropped without a
 * read. Every other author is asked of the forge — a private org member reads as `CONTRIBUTOR` to
 * a token outside the org, so the association alone never makes an author trusted (B-119). */
const CANNOT_PUSH = new Set(['NONE', 'FIRST_TIMER', 'FIRST_TIME_CONTRIBUTOR', 'MANNEQUIN']);
/** R-BTN-139: the collaborator permissions that can push to the base. */
const PUSHERS = new Set(['admin', 'write']);
export const githubCanHavePushPermission = (association: unknown) => !CANNOT_PUSH.has(String(association));
export const githubPushPermission = (permission: unknown) => PUSHERS.has(String(permission));
type Connection = { host: string; rest: string; graphql: string; token: () => string; fetchImpl: typeof fetch; gitBase?: string | null };
type GithubActor = { login: string; id?: number };
type GithubCheck = { name?: string; status: string; conclusion?: string | null };
type GithubRef = { ref: string; repo?: { id?: number; node_id?: string } | null };
type GithubPr = {
  mergeable?: boolean | null;
  number: number; head: GithubRef & { sha: string }; base?: Partial<GithubRef>; state: string; merged_at: string | null;
  user?: GithubActor | null; author_association?: string; html_url?: string; merge_commit_sha?: string | null;
  title?: string; body?: string | null;
};
type GithubReviewState = PrFact['reviews'][number]['state'];
type GithubReview = {
  user?: GithubActor | null; author_association?: string; state: GithubReviewState; submitted_at?: string | null;
  html_url?: string; commit_id?: string;
};
type GithubComment = GithubCommentText & {
  user?: GithubActor | null; author_association?: string; html_url?: string;
};
type GithubCommit = {
  sha: string; commit: { committer: { date: string }; message: string; tree?: { sha: string } }; parents?: { sha: string }[];
};
type GithubConnection<T> = { nodes?: (T | null)[] | null; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } | null };
/** A GraphQL author (`BatonActor`): its type, login and numeric id, which is REST's `user.id`. */
type GraphActor = { __typename?: string; login?: string; databaseId?: number | null };
type GraphComment = { author?: GraphActor | null; authorAssociation?: string; body?: string | null; createdAt?: string; updatedAt?: string; url?: string };
type GraphComments = GithubConnection<GraphComment>;
/** One PR's node of `BatonPrDetail` (src/shared/githubSyncQueries.mjs, B-517). */
type GraphPr = {
  mergeable?: string;
  head?: GithubConnection<{ commit?: { oid?: string; checkSuites?: GithubConnection<{ checkRuns?: GithubConnection<{ status?: string; conclusion?: string | null }> | null }> | null } | null }> | null;
  commits?: GithubConnection<{ commit?: { oid: string; committedDate: string; message?: string | null; tree?: { oid: string } | null; parents?: GithubConnection<{ oid: string; tree?: { oid: string } | null }> | null } | null }> | null;
  reviews?: GithubConnection<{ author?: GraphActor | null; authorAssociation?: string; state: GithubReviewState; submittedAt?: string | null; url?: string; commit?: { oid: string } | null }> | null;
  comments?: GraphComments | null;
};
type ReviewRead = { login?: string; userId?: number; association?: string; state: GithubReviewState; at?: string | null; url?: string; headSha?: string };
type CommentRead = { login?: string; userId?: number; association?: string; at: string; body?: string | null; url?: string };
/** REST's login for a GraphQL author: GitHub's GraphQL names a bot `name`, REST `name[bot]`. */
const loginOf = (a: GraphActor | null | undefined): string | undefined =>
  typeof a?.login !== 'string' ? undefined : a.__typename === 'Bot' && !a.login.endsWith('[bot]') ? `${a.login}[bot]` : a.login;
/** GitHub's GraphQL endpoint beside a REST base: `https://api.github.com` → `…/graphql`,
 *  a GitHub Enterprise Server's `https://host/api/v3` → `https://host/api/graphql`. */
export const graphqlEndpoint = (rest: string): string => (/\/api\/v3\/?$/.test(rest) ? rest.replace(/\/api\/v3\/?$/, '/api/graphql') : `${rest.replace(/\/$/, '')}/graphql`);

/** Whether a PR's head and base are the same repository, by GitHub's immutable ids. */
export const githubHeadInBase = (pr: { head?: { repo?: { id?: unknown; node_id?: unknown } | null }; base?: { repo?: { id?: unknown; node_id?: unknown } | null } }): boolean => sameRepository(pr.head?.repo?.id, pr.base?.repo?.id) ||
  (typeof pr.head?.repo?.node_id === 'string' && pr.head.repo.node_id !== '' && pr.head.repo.node_id === pr.base?.repo?.node_id);

/** The GitHub fact reader, with one budget and permission cache per sync. */
export function githubFactReader({ log, owns, pushers: listedPushers, ...obs }: FactContext) {
  // B-182: the request budget is per host (R-BTN-96) — a second forge's reading never spends the
  // first's token down, and one host's overflow refuses before its budget is spent.
  const requests = new Map<string, number>();
  const highQuota = new Map<string, boolean>();
  /** One request of its host's budget, past it the sync refuses. */
  const spend = (host: string): void => {
    const n = (requests.get(host) ?? 0) + 1;
    requests.set(host, n);
    const cap = highQuota.get(host) ? MAX_HIGH_QUOTA_REQUESTS : MAX_REQUESTS;
    if (n > cap) throw new BudgetError(`GitHub (${host}): this sync would need more than ${cap} requests — refusing before the token's hourly budget is spent`);
  };
  /** One budgeted JSON read with bounded retries (S-BTN-451). Keep fault diagnostics to the
   *  request and reason, never the malformed body, which can contain forge data or secrets. */
  const readJson = async <T>(conn: Connection, url: string, what: string, init: RequestInit): Promise<{ res: Response; data: T; token: string }> => {
    let retry: TransientReadError | undefined;
    for (let attempt = 0; ; attempt++) {
      if (retry) await wait(backoffMs(READ_BACKOFF, attempt, Math.random()));
      spend(conn.host);
      const headers = new Headers(init.headers);
      headers.set('User-Agent', 'baton-sync');
      if (retry) log(`baton: ${retry.message} — retry ${attempt}/${MAX_READ_RETRIES}`);
      const token = conn.token(); // R-BTN-369: resolve the routed token for each wire request.
      headers.set('Authorization', `Bearer ${token}`);
      const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
      try {
        const res = await conn.fetchImpl(url, { ...init, headers, redirect: 'error', signal });
        if (!res.ok) {
          const transient = TRANSIENT_STATUSES.has(res.status);
          // On a retryable 5xx, Retry-After alone can signal an outage, not a rate limit.
          const limited = res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0'
            || (!transient && res.headers.has('retry-after'));
          await res.body?.cancel().catch(() => {});
          if (!limited && transient) throw new TransientReadError(`GitHub ${what}: ${res.status}`);
          throw Object.assign(new Error(`GitHub ${what}: ${res.status}${limited ? ' (rate limited)' : ''}`), { status: res.status, limited });
        }
        if (init.method === 'GET' && res.headers.get('x-ratelimit-resource') === 'core') {
          const current = Number(res.headers.get('x-ratelimit-limit')) >= 5000;
          highQuota.set(conn.host, current && highQuota.get(conn.host) !== false);
        }
        try {
          return { res, data: (await res.json()) as T, token };
        } catch (e) {
          signal.throwIfAborted();
          if (e instanceof SyntaxError || e instanceof TypeError) throw new TransientReadError(`GitHub ${what}: ${res.status} unreadable JSON`);
          throw e;
        }
      } catch (e) {
        const failure = (e === signal.reason && signal.aborted) || isFetchTimeout(e)
          ? new TransientReadError(`GitHub ${what}: timeout`) : e;
        if (!(failure instanceof TransientReadError) || attempt >= MAX_READ_RETRIES) throw failure;
        retry = failure;
      }
    }
  };
  const get = <T>(conn: Connection, url: string) => readJson<T>(conn, url, url, {
    method: 'GET', headers: { Accept: 'application/vnd.github+json' },
  });
  const getData = async <T>(conn: Connection, url: string): Promise<T> => (await get<T>(conn, url)).data;
  /** Hosts whose /graphql refused the sync (S-BTN-396): use REST for the rest of the run. */
  const restOnly = new Set<string>();
  /** One read of the shared documents (B-517). Only a document
   *  from src/shared/githubSyncQueries.mjs is sent, with its variables checked against their
   *  bounds first. An answer carrying \`errors\` fails the sync, as a failed REST read does —
   *  except errors that are all a refusal of a head's check suites (\`checksRefused\`, B-226): a
   *  fine-grained token holds no Checks, so GitHub answers the rest and refuses those. */
  const graphql = async <T>(conn: Connection, query: GithubSyncQuery, variables: Record<string, unknown>): Promise<{ data?: T | null; checksRefused: boolean }> => {
    const body = JSON.stringify({ query: query.document, variables: checkVariables(query, variables) });
    const what = `${conn.graphql} ${query.name} (${String(variables.owner)}/${String(variables.name)})`;
    let answer: { data?: T | null; errors?: { message?: string; type?: string; path?: (string | number)[] }[] };
    let token: string;
    try {
      ({ data: answer, token } = await readJson<typeof answer>(conn, conn.graphql, what, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }));
    } catch (e) {
      if (e instanceof TransientReadError) {
        log(`baton: ${e.message} — retries exhausted; reading affected PR detail over REST (R-BTN-96)`);
        throw new GraphqlUnavailable(e.message);
      }
      const { status, limited } = e as { status: number; limited: boolean };
      const refused = (status >= 400 && status < 500 && status !== 429) || status === 501;
      if (!refused || limited) throw e;
      restOnly.add(conn.host);
      log(`baton: ${conn.host}: its /graphql refused the sync (${status}) — PR detail is read over REST (R-BTN-96)`);
      throw new GraphqlRefused((e as Error).message);
    }
    const errors = answer.errors ?? [];
    const checksRefused = errors.length > 0 && answer.data != null && errors.every((e) => e.type === 'FORBIDDEN' && (e.path ?? []).includes('checkSuites'));
    if (errors.length && !checksRefused) {
      const detail = errors.map((e) => `${e.message ?? '?'}${e.path?.length ? ` (at ${e.path.join('.')})` : ''}`).join('; ');
      throw new Error(`GitHub GraphQL ${query.name} (${String(variables.owner)}/${String(variables.name)}): ${verificationCause(detail, [token])}`);
    }
    return { data: answer.data, checksRefused };
  };
  /** B-226: the repositories whose check runs this token may not read — a fine-grained token on a
   *  private repository, which GitHub offers no Checks permission. Their heads' checks are the
   *  head commit's Actions workflow runs (Actions: read), said once a repository. */
  const checksFromActions = new Set<string>();
  /** The head's checks as its workflow runs give them: a run's conclusion once it has completed,
   *  null while it runs — the same "finished or not" the check runs answer. Refused too (no
   *  Actions: read), the sync fails naming both permissions. */
  const actionChecks = async (conn: Connection, repo: string, sha: string): Promise<(string | null)[]> => {
    try {
      const runs = await all<GithubCheck>(conn, `/repos/${repo}/actions/runs?head_sha=${sha}`, (b) => (b as { workflow_runs: GithubCheck[] }).workflow_runs);
      return runs.map((r) => (r.status === 'completed' && r.conclusion ? String(r.conclusion) : null));
    } catch (e) {
      const { status, limited } = e as { status?: number; limited?: boolean };
      if (status === 403 && !limited) throw new Error(`${(e as Error).message} — ${repo}: this token can read neither the head's check runs (Checks, which a fine-grained token cannot hold) nor its workflow runs (give it Actions: read)`);
      throw e;
    }
  };
  /** Every item of a paged list; `pick` takes a page's items from its body. */
  const all = async <T>(conn: Connection, path: string, pick: (body: unknown) => T[] = (b) => b as T[]): Promise<T[]> => {
    const out: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { items, more } = await listPage(conn, path, pick, page);
      out.push(...items);
      if (!more) return out;
    }
    throw new Error(`GitHub ${path}: more than ${MAX_PAGES * 100} items — the sync will not post a truncated reading`);
  };
  async function listPage<T>(conn: Connection, path: string, pick: (body: unknown) => T[], page: number) {
    const url = `${conn.rest}${path}${path.includes('?') ? '&' : '?'}per_page=100`;
    const { res, data } = await get(conn, page === 1 ? url : `${url}&page=${page}`);
    const items = pick(data);
    if (!Array.isArray(items) || items.length > 100) throw new Error(`GitHub ${path}: malformed page`);
    // GitHub may link to its numeric repository alias. Keep the original route and query.
    return { items, more: /<[^>]+>;\s*rel="next"/.test(res.headers.get('link') ?? '') };
  }
  /** R-BTN-139, B-182: whether `login` counts on `conn`'s host — one of two independent ways.
   *  An immutable forge user id in the owners' `pushers` for that host counts on its own
   *  (`idOf` below reads it), whatever `author_association` says and without a collaborator
   *  read. The other way is someone the forge reports can push to the repository (the
   *  collaborator permission, read once per author per repository per run); a 404 is no
   *  collaborator, which leaves only the listed-id way. A 403 that is no rate limit is a token
   *  without the scope: it degrades, failing closed — no verdict of that repository counts,
   *  said once. Any other failure aborts the run, which posts nothing. */
  const pushers = new Map<string, Promise<boolean>>();
  const unreadable = new Set<string>();
  const pusherIds = new Map<string, Set<string>>();
  for (const p of listedPushers) {
    const set = pusherIds.get(p.host) ?? new Set<string>();
    set.add(p.id);
    pusherIds.set(p.host, set);
  }
  /** The author's immutable id on `conn`'s host, or null when none is at hand — the fact's own
   *  when it carries one, else one user read
   *  (`GET /users/{login}`), budgeted and cached per author per run, answered only while that
   *  host lists some pusher id to match against — a host that lists none never looks an author
   *  up, so every existing deployment reads byte for byte as before. A failed read answers
   *  null: the listed way fails closed. */
  const ids = new Map<string, Promise<string | null>>();
  const idOf = async (conn: Connection, login: string, carried?: unknown): Promise<string | null> => {
    if (!(pusherIds.get(conn.host)?.size)) return null;
    if (typeof carried === 'number' || typeof carried === 'string') return String(carried);
    const key = `${conn.host}\u0000${login}`;
    if (!ids.has(key)) {
      ids.set(key, getData<{ id?: unknown }>(conn, `${conn.rest}/users/${encodeURIComponent(login)}`)
        .then((b) => b.id == null ? null : String(b.id))
        .catch((e) => {
          if (e instanceof BudgetError) throw e;
          return null;
        }));
    }
    return ids.get(key)!;
  };
  const canPush = (conn: Connection, repo: string, login: string): Promise<boolean> => {
    const key = `${conn.host}\u0000${repo.toLowerCase()}\u0000${login}`;
    if (!pushers.has(key)) {
      pushers.set(key, getData<{ permission?: unknown; user?: { id?: unknown } }>(conn, `${conn.rest}/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)
        .then((body) => {
          const listed = body.user?.id != null && (pusherIds.get(conn.host) ?? new Set()).has(String(body.user.id));
          return listed || githubPushPermission(body.permission);
        })
        .catch((e) => {
          const { status, limited } = e as { status?: number; limited?: boolean };
          if (status === 404) return false;
          if (status === 403 && !limited) {
            if (!unreadable.has(repo.toLowerCase())) log(`baton: ${repo}: this token cannot read collaborator permissions (403) — no verdict there counts (R-BTN-139, fail closed)`);
            unreadable.add(repo.toLowerCase());
            return false;
          }
          throw e;
        }));
    }
    return pushers.get(key)!;
  };
  /** The facts whose author is trusted, in their order (R-BTN-139) — a listed immutable id
   *  first, one of the two ways on its own, then the forge's own report, which
   *  `author_association` pre-filters. An author GitHub no longer names (a deleted account)
   *  cannot be asked, so does not count. */
  const trustedOnly = async <T extends { login?: string | null; userId?: unknown; association?: string }>(conn: Connection, repo: string, facts: T[]): Promise<T[]> => {
    const out: T[] = [];
    for (const f of facts) {
      if (f.login == null) continue;
      const id = await idOf(conn, f.login, f.userId);
      if (id != null && (pusherIds.get(conn.host) ?? new Set()).has(id)) out.push(f);
      else if (githubCanHavePushPermission(f.association) && (await canPush(conn, repo, f.login))) out.push(f);
    }
    return out;
  };
  type ForgeConnection = { api: () => string; token: () => string; routed: boolean; git?: () => string | null };
  return { facts, headChecks: (target: ForgeRepo, oid: string, link: ForgeConnection, fetchImpl = fetch) =>
    checksOf(connection(target, link, fetchImpl), target.path, oid) };

  function connection(target: ForgeRepo, link: ForgeConnection, fetchImpl: typeof fetch): Connection {
    const rest = link.api();
    return { rest, graphql: graphqlEndpoint(rest), host: new URL(target.webBase).host, token: link.token, fetchImpl, gitBase: link.git?.() };
  }

  async function facts(target: ForgeRepo, read: FactRead, link: ForgeConnection, fetchImpl = fetch): Promise<PrFact[]> {
    const conn = connection(target, link, fetchImpl);
    const out = await repoFacts(conn, target.path, read.tickets, read.entry, link.routed);
    log(`baton: read ${out.length} PRs of ${target.path} (${[...requests].map(([host, n]) => `${n} requests of ${host}`).join(', ')})`);
    return out;
  }

  async function repoFacts(conn: Connection, repo: string, tickets: string[], entry: CodeRepoEntry | undefined, routed: boolean): Promise<PrFact[]> {
    // B-182 (R-BTN-138): the ids decide at every read. The forge's own ids for the repository
    // are compared with the entry's; a mismatch — a path re-created by someone else — fails the
    // sync naming the entry, so the re-created path never gains reach.
    let defaultBranch: string | undefined;
    if (entry != null) {
      const res = await getData<{ id?: unknown; owner?: { id?: unknown }; default_branch?: string }>(conn, `${conn.rest}/repos/${repo}`);
      defaultBranch = res.default_branch;
      const seen = `${String(res.id ?? '?')}/${String(res.owner?.id ?? '?')}`;
      if (String(res.id ?? '') !== entry.repo_id || String(res.owner?.id ?? '') !== entry.owner_id) {
        throw new Error(`GitHub (${entry.host}) reports ids ${seen} for ${repo}, but its code_repos entry holds ${entry.repo_id}/${entry.owner_id} — the path was re-created or moved; the sync fails rather than read the wrong repository (R-BTN-138: the ids decide)`);
      }
    }
    const listed = await list(conn, repo, tickets);
    if (obs.outside && !entry && listed.some((pr) => pr.base?.ref != null)) {
      defaultBranch = (await getData<{ default_branch?: string }>(conn, `${conn.rest}/repos/${repo}`)).default_branch;
    }
    // Only a PR a live ticket owns needs its detail read; any other PR places no ticket and is
    // recorded from the list alone, so the requests a run makes grow with the live tickets, not
    // with the repository's history. A closed PR can still hold a recorded review round or
    // the conclusion of a `review-pr` ticket.
    const owned = listed.filter((pr) => owns({ number: pr.number, head: pr.head.ref, repository: repo, sameRepository: githubHeadInBase(pr), url: pr.html_url }));
    const detail = new Map<number, Omit<PrFact, 'number' | 'head' | 'state' | 'repository'>>();
    // B-517: the owned PRs' detail, GITHUB_SYNC_BATCH to a request of the shared document, where
    // REST takes five or six requests a PR. A host whose /graphql refuses is read over REST.
    for (let i = 0; i < owned.length; i += GITHUB_SYNC_BATCH) {
      const batch = owned.slice(i, i + GITHUB_SYNC_BATCH);
      const nodes = await detailNodes(conn, repo, batch);
      for (const [k, pr] of batch.entries()) {
        if (nodes && !restOnly.has(conn.host)) {
          try {
            detail.set(pr.number, await graphDetailOf(conn, repo, pr, nodes[k]));
            continue;
          } catch (e) {
            if (!(e instanceof GraphqlRefused || e instanceof GraphqlUnavailable)) throw e;
          }
        }
        detail.set(pr.number, await detailOf(conn, repo, pr));
      }
    }
    return Promise.all(listed.map(async (pr) => {
      const state: PrFact['state'] = pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
      const fact: PrFact = { number: pr.number, head: pr.head.ref, state, ...(detail.get(pr.number) ?? { pushedAt: 0, checks: [], reviews: [] }), sameRepository: githubHeadInBase(pr), repository: repo, ...(typeof pr.html_url === 'string' ? { url: pr.html_url } : {}) };
      if (state === 'open' && typeof pr.mergeable === 'boolean' && !fact.mergeability) {
        fact.mergeability = pr.mergeable ? 'clean' : 'conflict';
      }
      if (isDraft('github', pr)) fact.draft = true;
      if (obs.outside) {
        const mergedAt = Date.parse(pr.merged_at ?? '');
        const mention = obs.mentionSince != null && mergedAt > obs.mentionSince && mergedAt <= obs.outside.observed_at;
        const same = pr.head.repo != null && githubHeadInBase(pr);
        const trusted = same && pr.base?.ref != null && pr.base.ref === defaultBranch && (detail.has(pr.number) || mention)
          && (await trustedOnly(conn, repo, [{ login: pr.user?.login, userId: pr.user?.id, association: pr.author_association }])).length > 0;
        Object.assign(fact, { pusher: trusted, author: pr.user?.login, headSha: pr.head.sha, base: pr.base?.ref, defaultBranch, mergeSha: trusted ? pr.merge_commit_sha : undefined,
          mergedAt, title: pr.title, body: pr.body });
        if (state === 'open' && trusted && obs.outside.runner_pushers?.length && fact.reviews.some((v) => verdictOf(v))) {
          const ref = `refs/heads/${pr.head.ref}`;
          const [event] = await getData<{ ref: string; before: string; after: string; timestamp: string; activity_type: string; actor?: GithubActor | null }[]>(
            conn, `${conn.rest}/repos/${repo}/activity?ref=${encodeURIComponent(ref)}&direction=desc&per_page=1`);
          const actor = event?.actor?.login;
          const at = Date.parse(event?.timestamp ?? '');
          if (event?.ref === ref && event.after === fact.headSha && ['push', 'force_push', 'branch_creation', 'pr_merge', 'merge_queue_merge'].includes(event.activity_type)
            && typeof actor === 'string' && /^[\w-]+(?:\[bot\])?$/.test(actor) && at <= obs.outside.observed_at) {
            const changes = fact.reviews.some((v) => verdictOf(v) === 'changes' && v.submittedAt < at);
            const hand = !obs.outside.runner_pushers.some((r) => r.toLowerCase() === actor.toLowerCase());
            // The routed REST token is not a Git credential. Use host Git authentication, under
            // the host's git base when it set one (R-BTN-369).
            fact.headPush = { actor, at, changesWork: changes && hand
              && pushChangesWork({ host: conn.host, token: routed ? undefined : conn.token(), gitBase: conn.gitBase ?? undefined }, repo, defaultBranch!, event.before, event.after) };
          }
        }
      }
      return fact;
    }));
  }

  /** A batch's nodes of \`BatonPrDetail\`, in order, or null to read this batch over REST. */
  async function detailNodes(conn: Connection, repo: string, batch: GithubPr[]): Promise<(GraphPr | null)[] | null> {
    if (restOnly.has(conn.host)) return null;
    const [owner, name] = repo.split('/');
    let answer: { data?: { repository?: Record<string, GraphPr | null> | null } | null; checksRefused: boolean };
    try {
      answer = await graphql(conn, PR_DETAIL, detailVariables(owner, name, batch.map((pr) => pr.number)));
    } catch (e) {
      if (!(e instanceof GraphqlRefused || e instanceof GraphqlUnavailable)) throw e;
      return null;
    }
    const key = `${conn.host}/${repo.toLowerCase()}`;
    if (answer.checksRefused && !checksFromActions.has(key)) {
      checksFromActions.add(key);
      log(`baton: ${repo}: this token cannot read check runs (a fine-grained token holds no Checks) — its PRs' checks are their heads' workflow runs (B-226)`);
    }
    const found = answer.data?.repository;
    if (found == null) throw new Error(`GitHub GraphQL (${repo}): no repository, though its PR list was read`);
    return batch.map((pr, k) => {
      const node = found[`p${k}`];
      if (node == null) throw new Error(`GitHub GraphQL (${repo}): no pull request #${pr.number}, though the list has it`);
      return node;
    });
  }

  /** Every node of a connection whose first page \`first\` holds, the rest read with \`next\`. */
  async function pages<T>(first: GithubConnection<T>, what: string, next: (after: string) => Promise<GithubConnection<T> | null | undefined>): Promise<T[]> {
    const out: T[] = [];
    let page: GithubConnection<T> | null | undefined = first;
    for (let n = 1; ; n++) {
      if (page == null || !Array.isArray(page.nodes) || page.nodes.length > 100) throw new Error(`GitHub GraphQL ${what}: malformed page`);
      out.push(...page.nodes.filter((x): x is T => x != null));
      if (!page.pageInfo?.hasNextPage) return out;
      if (n === MAX_PAGES || !page.pageInfo.endCursor) throw new Error(`GitHub GraphQL ${what}: more than ${MAX_PAGES * 100} items — the sync will not post a truncated reading`);
      page = await next(page.pageInfo.endCursor);
    }
  }

  /** One PR's facts from its \`BatonPrDetail\` node, mapped exactly as \`detailOf\` maps the REST
   *  lists (B-517: the same facts, whichever reader read them). A connection whose first page
   *  overflows, or a head the list and the node disagree on, is read over REST. */
  async function graphDetailOf(conn: Connection, repo: string, pr: GithubPr, node: GraphPr | null): Promise<Omit<PrFact, 'number' | 'head' | 'state' | 'repository'>> {
    if (node == null) throw new Error(`GitHub GraphQL (${repo}): no pull request #${pr.number}`);
    // Page first: a refusal or exhausted retries restart this PR before any other detail reads.
    const [owner, name] = repo.split('/');
    const commentNodes = await pages<GraphComment>(node.comments ?? { nodes: [] }, `${repo}#${pr.number} comments`, async (after) =>
      (await graphql<{ repository?: { pullRequest?: { comments?: GraphComments | null } | null } | null }>(conn, PR_COMMENTS, { owner, name, number: pr.number, after })).data?.repository?.pullRequest?.comments);
    const head = node.head?.nodes?.[0]?.commit;
    const suites = head?.checkSuites;
    const overflow = !!suites?.pageInfo?.hasNextPage || (suites?.nodes ?? []).some((cs) => cs?.checkRuns?.pageInfo?.hasNextPage);
    // A run not yet completed has no conclusion: null, as the REST list gives it.
    const listed = (suites?.nodes ?? []).flatMap((cs) => cs?.checkRuns?.nodes ?? []).map((c) => (c?.status === 'COMPLETED' && c.conclusion ? c.conclusion.toLowerCase() : null));
    // B-735: the shared document reads no names, and a forge gate admits it by its hash, so the
    // REST list says which check it is. Only a check that holds or fails the PR is worth the read.
    const named = !!obs.ignoredChecks?.size && !listed.every(checkPassed);
    const checks = pr.state !== 'open' ? []
      : checksFromActions.has(`${conn.host}/${repo.toLowerCase()}`) || head?.oid !== pr.head.sha || overflow || named
      ? await checksOf(conn, repo, pr.head.sha)
      : listed;
    let commits: BranchCommit[];
    if (node.commits == null || node.commits.pageInfo?.hasNextPage) commits = await restCommits(conn, repo, pr);
    else {
      const nodes = (node.commits.nodes ?? []).flatMap((c) => (c?.commit ? [c.commit] : []));
      const treeOf = new Map<string | null, string | undefined>(nodes.map((c) => [c.oid, c.tree?.oid]));
      commits = nodes.map((c) => {
        const first = c.parents?.nodes?.[0];
        const parent = first?.oid ?? null;
        const tree = c.tree?.oid;
        // REST reads a parent outside the PR (\`git/commits\`); the node carries its tree.
        if (tree && sha(parent) && !treeOf.has(parent)) treeOf.set(parent, first?.tree?.oid);
        return { sha: c.oid, at: Date.parse(c.committedDate), parent, tree, empty: tree != null && parent != null && tree === treeOf.get(parent), message: c.message ?? '' };
      });
    }
    const reviewFacts = node.reviews == null || node.reviews.pageInfo?.hasNextPage
      ? await restReviews(conn, repo, pr)
      : (node.reviews.nodes ?? []).flatMap((r) => (r ? [{ login: loginOf(r.author), userId: r.author?.databaseId ?? undefined, association: r.authorAssociation, state: r.state, at: r.submittedAt, url: r.url, headSha: r.commit?.oid }] : []));
    const commentFacts = commentNodes.flatMap((c) => {
      const text = { body: c.body, created_at: c.createdAt, updated_at: c.updatedAt };
      return uneditedGithubComment(text) ? [{ login: loginOf(c.author), userId: c.author?.databaseId ?? undefined, association: c.authorAssociation, at: text.created_at, body: text.body, url: c.url }] : [];
    });
    const facts = await factsOf(conn, repo, commits, checks, reviewFacts, commentFacts);
    if (head?.oid === pr.head.sha && (node.mergeable === 'CONFLICTING' || node.mergeable === 'MERGEABLE')) {
      facts.mergeability = node.mergeable === 'CONFLICTING' ? 'conflict' : 'clean';
    }
    return facts;
  }

  /** B-226: fall back only when a check read is forbidden, not on a rate limit or an outage. */
  async function checksOf(conn: Connection, repo: string, oid: string): Promise<(string | null)[]> {
    const key = `${conn.host}/${repo.toLowerCase()}`;
    if (!checksFromActions.has(key)) {
      try {
        const runs = await all<GithubCheck>(conn, `/repos/${repo}/commits/${oid}/check-runs`, (b) => (b as { check_runs: GithubCheck[] }).check_runs);
        return countedChecks(runs, obs.ignoredChecks, (c) => c.name).map((c) => c.conclusion ?? null);
      } catch (e) {
        const { status, limited } = e as { status?: number; limited?: boolean };
        if (status !== 403 || limited) throw e;
        checksFromActions.add(key);
        log(`baton: ${repo}: this token cannot read check runs (a fine-grained token holds no Checks) — its PRs' checks are their heads' workflow runs (B-226)`);
      }
    }
    return actionChecks(conn, repo, oid);
  }

  /** One PR's facts over REST: its head's check runs, commits, reviews and comments. */
  async function detailOf(conn: Connection, repo: string, pr: GithubPr): Promise<Omit<PrFact, 'number' | 'head' | 'state' | 'repository'>> {
    const checks = pr.state !== 'open' ? [] : await checksOf(conn, repo, pr.head.sha);
    const commits = await restCommits(conn, repo, pr);
    const reviews = await restReviews(conn, repo, pr);
    const comments = (await all<GithubComment>(conn, `/repos/${repo}/issues/${pr.number}/comments`))
      .flatMap((c) => uneditedGithubComment(c) ? [{ login: c.user?.login, userId: c.user?.id, association: c.author_association, at: c.created_at, body: c.body, url: c.html_url }] : []);
    return factsOf(conn, repo, commits, checks, reviews, comments);
  }

  /** A PR's commits over REST. A push is read from its commits' own dates, never `updated_at`,
   *  which a comment moves. B-110: the commits themselves too — sha, first parent, whether the
   *  tree changed, message — for the run-tests gate's markers, which the station function counts
   *  only as the evidence Baton recorded (a counted marker is no push; anything else is). */
  async function restCommits(conn: Connection, repo: string, pr: GithubPr): Promise<BranchCommit[]> {
    const nodes = await all<GithubCommit>(conn, `/repos/${repo}/pulls/${pr.number}/commits`);
    // GitHub caps this endpoint at 250 commits even if the PR has more.
    if (nodes.length >= 250) {
      const { commits: count } = await getData<{ commits?: number }>(conn, `${conn.rest}/repos/${repo}/pulls/${pr.number}`);
      if (nodes.length !== count) throw new Error(`GitHub ${repo}#${pr.number}: truncated PR commits; refusing a partial reading`);
    }
    const treeOf = new Map(nodes.map((c) => [c.sha, c.commit.tree?.sha]));
    const commits: BranchCommit[] = [];
    for (const c of nodes) {
      const parent = c.parents?.[0]?.sha ?? null;
      const tree = c.commit.tree?.sha;
      if (tree && sha(parent) && !treeOf.has(parent)) {
        const data = await getData<{ tree?: { sha: string } }>(conn, `${conn.rest}/repos/${repo}/git/commits/${parent}`);
        treeOf.set(parent, data.tree?.sha);
      }
      commits.push({ sha: c.sha, at: Date.parse(c.commit.committer.date), parent, tree,
        empty: tree != null && parent != null && tree === treeOf.get(parent), message: c.commit.message ?? '' });
    }
    return commits;
  }

  /** A PR's reviews over REST, as the facts \`factsOf\` filters. */
  async function restReviews(conn: Connection, repo: string, pr: GithubPr): Promise<ReviewRead[]> {
    return (await all<GithubReview>(conn, `/repos/${repo}/pulls/${pr.number}/reviews`))
      .map((r) => ({ login: r.user?.login, userId: r.user?.id, association: r.author_association, state: r.state, at: r.submitted_at, url: r.html_url, headSha: r.commit_id }));
  }

  /** The detail facts from what either reader read: only a pusher's reviews and unedited comments
   *  count (R-BTN-139) — native review state counts; the review body never does. */
  async function factsOf(conn: Connection, repo: string, commits: BranchCommit[], checks: (string | null)[], reviewReads: ReviewRead[], commentReads: CommentRead[]): Promise<Omit<PrFact, 'number' | 'head' | 'state' | 'repository'>> {
    const pushes = commits.map((c) => c.at);
    const reviews = (await trustedOnly(conn, repo, reviewReads))
      .map((r) => ({ author: r.login ?? '?', state: r.state, submittedAt: Date.parse(r.at ?? ''), body: '', ...(obs.outside ? { url: r.url, headSha: r.headSha } : {}) }));
    const comments = (await trustedOnly(conn, repo, commentReads))
      .map((c) => ({ author: c.login ?? '?', state: 'COMMENTED' as const, submittedAt: Date.parse(c.at), body: c.body ?? '', ...(obs.outside ? { url: c.url } : {}) }));
    return { pushedAt: Math.max(0, ...pushes), pushes, checks, reviews: [...reviews, ...comments], commits };
  }

  /** A repository's PRs. A named repository whose list GitHub refuses (403) or does not find
   *  (404) fails the whole sync — no partial reading — naming the tickets whose `repos:` name it;
   *  any other failure, as a timeout, a 5xx, a rate limit or the budget, is passed through as it is. */
  async function list(conn: Connection, repo: string, tickets: string[]): Promise<GithubPr[]> {
    try {
      const author = process.env.BATON_PR_AUTHOR;
      if (author && !obs.outside) return await byAuthor(conn, repo, author);
      return await all<GithubPr>(conn, `/repos/${repo}/pulls?state=all`);
    } catch (e) {
      const { status, limited } = e as { status?: number; limited?: boolean };
      if (!tickets.length || limited || (status !== 403 && status !== 404)) throw e;
      throw new Error(`${(e as Error).message} — ${repo} is named in repos: by ${tickets.join(', ')}; the sync's token cannot read it, or it does not exist`);
    }
  }

  /** `BATON_PR_AUTHOR`: only that login's PRs, for a repository whose full PR list is longer than
   *  the sync reads (MAX_PAGES). The leg agents open PRs as the operator, so a PR a ticket owns is
   *  among them. Search returns issue stubs; read the PR itself for head/base ids and merge state. */
  async function byAuthor(conn: Connection, repo: string, author: string): Promise<GithubPr[]> {
    if (!/^[\w-]+(?:\[bot\])?$/.test(author)) throw new Error('invalid BATON_PR_AUTHOR login');
    const q = encodeURIComponent(`repo:${repo} is:pr author:${author}`);
    let total = 0;
    const hits = await all<{ number: number }>(conn, `/search/issues?q=${q}&sort=created&order=desc`, (body) => {
      const result = body as { total_count: number; incomplete_results: boolean; items: { number: number }[] };
      total = result.total_count;
      if (!Number.isSafeInteger(total) || result.incomplete_results || total > 1000) throw new Error(`GitHub search (${repo}, author ${author}): incomplete or over 1000 PRs — refusing a truncated reading`);
      return result.items;
    });
    if (new Set(hits.map((hit) => hit.number)).size !== total || hits.length !== total) throw new Error(`GitHub search (${repo}): inconsistent PR count`);
    const remaining = new Set(hits.map(({ number }) => number));
    for (const number of remaining) {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('GitHub search returned an invalid PR number');
    }
    const found = new Map<number, GithubPr>();
    // Search does not carry a head branch. Join larger result sets against list pages before
    // paying for individual PRs. The probe is capped independently of repository history.
    const probePages = Math.min(MAX_PAGES, Math.floor(hits.length / 10));
    for (let page = 1; remaining.size > 1 && page <= probePages; page++) {
      const { items, more } = await listPage(conn, `/repos/${repo}/pulls?state=all`, (b) => b as GithubPr[], page);
      for (const pr of items) if (remaining.delete(pr.number)) found.set(pr.number, pr);
      if (!more) break;
    }
    for (const number of remaining) {
      const pr = await getData<GithubPr>(conn, `${conn.rest}/repos/${repo}/pulls/${number}`);
      if (pr.number !== number) throw new Error('GitHub search result did not match the returned PR');
      found.set(number, pr);
    }
    return hits.map(({ number }) => found.get(number)!);
  }
}
