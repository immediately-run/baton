// pr-verify.ts — the `create-pr` implement stub's verification (B-81, BATON_SPEC §5.8 R-BTN-131,
// §2f R-BTN-74): the outcome the leg claims, read from the forge, not the agent's word for it.
// The stub returned `pr-open` for any agent that exited 0; one that committed nothing and opened
// no PR advanced its claim to a review of nothing (the first acceptance run, 2026-10-21), and no
// sync ever contradicted it in time. Here the stub asks the forge — with the agent's own
// credentials, `gh` in the checkout — for an open PR on a branch the course's branch patterns map
// to the ticket, in the checkout's repository or one the ticket's `repos:` names (B-29), and for
// the checkout's branch, when it feeds such a PR, being the head the PR shows: the review reads
// what is pushed. What cannot be verified fails the leg naming what was looked for; the stub
// reports, never retries (R-BTN-131). Pure over injected commands, so tests drive it with no
// forge; the stub binds `gh` and `git`. Course code in the CLI, never core (§2b).
import { setTimeout as wait } from 'node:timers/promises';
import { LegError } from '../runner/legClient.mjs';
import { isForgePath } from '../core/links';
import { cliDefaultBranch, forgeClient, githubPrState, githubRepoReads, listCli } from './forges';
import { field } from './forges/rest';
import { uneditedGithubComment, type GithubCommentText } from './forges/github-comment';
import { githubHeadInBase } from './forges/github-facts';
import { fromRemote, targetOf, type RegisteredTargets } from './forges/targets';
import { branchMatches, latestHeadVerdict, matchPatterns, prRefs, siblingCiOf, ticketOwns, verdictOf, type PrFact } from './course-pr';
import { mappedMerges } from './outside-work';
import type { ForgeRepo, OpenPrRef } from './forges/types';
import { parseFrontmatter, resolveTicketRepo, strList } from './tickets-markdown';
import { hostOf } from './forges/remote';
import { forgeConnection, gitRepoUrl, publicHost } from './forges/connection.mjs';
import { verificationCause } from './verification-cause';

type ReconcilePr = {
  number: number; head: { ref: string; sha: string; repo?: { id?: number; node_id?: string } | null };
  base: { ref: string; repo?: { id?: number; node_id?: string } | null }; state: string;
  merged_at: string | null; merge_commit_sha?: string;
};
type ReconcileReview = {
  user?: { login: string } | null; html_url?: string;
  state: PrFact['reviews'][number]['state']; commit_id?: string; submitted_at?: string | null;
};
type ReconcileComment = GithubCommentText & Pick<ReconcileReview, 'user' | 'html_url'>;

export async function reconcileAnswer(out: string, ask: PrOpenAsk & {
  ticketText: string | null; from: string; displaced: string; to: Record<string, string | null>; branch: string;
}, run: PrExec) {
  const line = out.trim().split('\n').at(-1)?.trim() ?? '';
  if (/^unchanged\s+\S/.test(line)) return { end: 'done', reached: ask.from, next: ask.displaced };
  const home = originSlug(run, ask.checkout);
  const repos = [home, ...(ask.repositories ?? [])].filter((r): r is string => r != null && isForgePath('github', r)).map((r) => r.toLowerCase());
  const prs = parseFrontmatter(ask.ticketText ?? '')?.prs;
  const ticket = { id: bareId(ask.ticket), repos: ask.repositories ?? [], course: { prs: Array.isArray(prs) ? prs : [] } };
  const patterns = matchPatterns(ask.branchPatterns);
  const owns = (pr: ReconcilePr, repository: string) => ticketOwns(ticket,
    { number: pr.number, head: pr.head.ref, repository, sameRepository: githubHeadInBase(pr) }, patterns, home);
  const reads = (host: string, path: string) => githubRepoReads({ forge: 'github', path, webBase: `https://${host}/${path}` }, { run, checkout: ask.checkout });
  const readPr = async (ref: string, owned: boolean) => {
    const m = /^https:\/\/([\w.-]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:#(issuecomment|pullrequestreview)-(\d+))?$/.exec(ref);
    if (!m || !repos.includes(m[2].toLowerCase())) throw new LegError('error.contract-output', 'name a PR in the ticket repositories');
    const remote = run('git', ['remote', 'get-url', 'origin'], ask.checkout);
    const host = hostOf(remote);
    if (m[1] !== host) throw new LegError('error.contract-output', 'PR is not on the checkout forge');
    const api = reads(m[1], m[2]);
    const raw = await api.request(`pulls/${m[3]}`) as ReconcilePr;
    const pr = { state: githubPrState(raw)?.toUpperCase(), headRefName: raw.head.ref, headRefOid: raw.head.sha,
      baseRefName: raw.base.ref, mergeCommit: { oid: raw.merge_commit_sha } };
    if (pr.baseRefName !== field(await api.request(''), 'default_branch')) throw new LegError('error.contract-output', 'PR does not target the default branch');
    if (owned && !owns(raw, m[2])) throw new LegError('error.contract-output', 'PR is not mapped to this ticket');
    return { pr, m, api };
  };
  const delivered = /^delivered\s+(\S+)\s+(\S.*)$/.exec(line);
  if (delivered && ask.to.delivered === 'confirm') {
    const shas: string[] = [];
    for (const ref of delivered[1].split(',')) {
      if (/^[a-f0-9]{7,40}$/i.test(ref)) { shas.push(ref); continue; }
      const { pr, m } = await readPr(ref, false);
      if (m[4] || pr.state !== 'MERGED' || !pr.mergeCommit?.oid) throw new LegError('error.contract-output', 'delivered requires a merged PR or commit');
      if (m[2].toLowerCase() === home?.toLowerCase()) shas.push(String(pr.mergeCommit.oid)); // The sibling's forge already verified its merge.
    }
    const checked = shas.length ? verifyDelivered({ checkout: ask.checkout, branch: ask.branch, shas }, run) : [];
    return { end: 'done', reached: 'delivered', next: 'confirm', detail: deliveredDetail(checked.length ? checked : delivered[1].split(','), delivered[2]) };
  }
  const at = /^at\s+(\S+)\s+(\S+)/.exec(line);
  if (!at || !Object.hasOwn(ask.to, at[1]) || at[1] === 'delivered') throw new LegError('error.contract-output', 'expected unchanged <reason>, at <station> <ref>, or delivered <refs> <evidence>');
  const station = at[1];
  const { pr, m, api } = await readPr(at[2], true);
  if (station === 'merged' ? pr.state !== 'MERGED' : station !== 'concluded' && pr.state !== 'OPEN') throw new LegError('error.contract-output', `PR does not support ${station}`);
  if (station === 'concluded' && pr.state === 'OPEN') throw new LegError('error.contract-output', 'PR is still open');
  if (station === 'merged') {
    const mapped = (await Promise.all([...new Set(repos)].map(async (repository) => {
      const sibling = reads(m[1], repository);
      const defaultBranch = field(await sibling.request(''), 'default_branch');
      if (typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('cannot verify the default branch');
      return (await sibling.list('pulls?state=all') as ReconcilePr[]).filter((p) => owns(p, repository))
        .map((p) => ({ repository, state: p.merged_at ? 'merged' as const : p.state === 'open' ? 'open' as const : 'closed' as const,
          base: p.base.ref, defaultBranch, mergeSha: p.merge_commit_sha, number: p.number }));
    }))).flat();
    const { complete, merged } = mappedMerges(mapped, ticket.repos, home);
    if (m[4] || !complete || !merged.some((p) => p.repository === m[2].toLowerCase() && p.number === Number(m[3]))) {
      throw new LegError('error.contract-output', 'not all mapped repositories have merged PRs, or a mapped PR is still open');
    }
  }
  if (['reviewed', 'approved', 'changes-requested'].includes(station)) {
    if (m[4] !== 'pullrequestreview') throw new LegError('error.contract-output', 'name a review on the current PR head');
    const permissions = new Map<string, boolean>();
    const trusted = async (reviews: PrFact['reviews']) => {
      const out: PrFact['reviews'] = [];
      for (const r of reviews) {
        if (!verdictOf(r) || !/^[\w-]+$/.test(r.author)) continue;
        if (!permissions.has(r.author)) {
          const permission = field(await api.request(`collaborators/${r.author}/permission`), 'permission');
          permissions.set(r.author, typeof permission === 'string' && ['write', 'maintain', 'admin'].includes(permission));
        }
        if (permissions.get(r.author)) out.push(r);
      }
      return out;
    };
    const native = await trusted((await api.list(`pulls/${m[3]}/reviews`) as ReconcileReview[])
      .map((r) => ({ author: r.user?.login ?? '', state: r.state, headSha: r.commit_id, submittedAt: Date.parse(r.submitted_at ?? ''), url: r.html_url })));
    const named = native.find((r) => r.url === at[2] && r.headSha === pr.headRefOid);
    if (!named) throw new LegError('error.contract-output', 'review is not a qualifying verdict on the current PR head');
    // Even without a ref update timestamp, any unbound comment newer than a submitted
    // review of this exact SHA can supersede it. Never authorize from an unbound comment.
    const comments = await trusted((await api.list(`issues/${m[3]}/comments`) as ReconcileComment[])
      .flatMap((c) => uneditedGithubComment(c) ? [{ author: c.user?.login ?? '', state: 'COMMENTED' as const,
        body: c.body ?? undefined, submittedAt: Date.parse(c.created_at), url: c.html_url }] : [])
      .filter((r) => r.submittedAt >= named.submittedAt));
    const latest = latestHeadVerdict({ headSha: pr.headRefOid, reviews: [...native, ...comments] }, named.submittedAt - 1);
    if (latest?.url !== at[2] || verdictOf(latest) !== (station === 'changes-requested' ? 'changes' : 'approve')) {
      throw new LegError('error.contract-output', 'review is not the latest qualifying verdict on the current PR head');
    }
  }
  return { end: 'done', reached: station, next: ask.to[station] };
}

/** What the verification runs: `git` and `gh` in the checkout, answering trimmed stdout and
 * throwing on any non-zero exit — `course-markers`' `exec` shape, bound by the stub. */
export type PrExec = (cmd: 'git' | 'gh', args: string[], cwd: string) => string;

/** What `verifyPrOpen` is asked: where to look, and for whose PR. */
export interface PrOpenAsk extends RegisteredTargets {
  checkout: string;
  /** The claim's ticket, its id repository-qualified (`docs:B-1`, R-BTN-51). */
  ticket: { id: string; home?: string | null };
  /** The course's branch patterns (R-BTN-51): `branch_pattern` and `previous_branch_pattern`. */
  branchPatterns?: string[];
  /** The repositories the ticket's `repos:` names, already resolved (`ticketRepositories`). */
  repositories?: string[];
  prRefs?: string[];
  /** B-735: the checks that do not count (`ignoredChecks`). */
  ignoredChecks?: ReadonlySet<string>;
}

/** The bare ticket id the patterns map, as `course-markers`' marker writes it: `docs:B-1` → `B-1`. */
const bareId = (t: { id: string; home?: string | null }): string => {
  if (t.home && t.id.startsWith(`${t.home}:`)) return t.id.slice(t.home.length + 1);
  const colon = t.id.indexOf(':');
  return colon < 0 ? t.id : t.id.slice(colon + 1);
};

function unread(what: string, error: unknown): LegError {
  return new LegError(error instanceof LegError ? error.type : 'error.transient', `${what}: ${verificationCause(error)}`);
}

function readGit(run: PrExec, checkout: string, args: string[], what: string): string {
  try { return run('git', args, checkout); }
  catch (e) { throw unread(what, e); }
}

/** The repositories a ticket's `repos:` names (B-29), resolved as the markdown source resolves
 * them (R-BTN-74): `owner/name` stands; a short name through the `repos` map `.baton/baton.json`
 * carries. A name the map does not resolve is dropped — the sync fails it loudly when it reads
 * the file; this reads the checkout as the agent left it. */
export function ticketRepositories(text: string | null, reposMap?: Record<string, string>): string[] {
  const fm = text == null ? null : parseFrontmatter(text);
  return strList(fm?.repos).map((r) => resolveTicketRepo(r, reposMap)).filter((r): r is string => r !== null);
}

export function ticketPrRefs(text: string | null): string[] {
  return strList(text == null ? undefined : parseFrontmatter(text)?.prs);
}

export const owns = (ask: PrOpenAsk, home: string | null, repo: string | null, pr: OpenPrRef): boolean =>
  ticketOwns({ id: bareId(ask.ticket), repos: ask.repositories ?? [], course: { prs: ask.prRefs } },
    { number: pr.number, head: pr.headRefName, repository: repo ?? home ?? undefined, sameRepository: pr.sameRepository === true },
    matchPatterns(ask.branchPatterns), home);

export function dependencyGitState(checkout: string, run: PrExec) {
  const git = (args: string[]) => {
    try { return run('git', args, checkout); }
    catch (e) { throw unread(`cannot verify dependency verdict: could not read local git state (${args[0]})`, e); }
  };
  return {
    origin: git(['remote']).split('\n').includes('origin') ? git(['remote', 'get-url', 'origin']) : null,
    head: git(['rev-parse', 'HEAD']),
    branch: git(['branch', '--show-current']),
    heads: git(['for-each-ref', '--format=%(objectname)%09%(refname)', 'refs/heads']),
  };
}

/** Absence is a positive check: neither an unread repository nor a closed PR proves no work. */
export async function verifyNoDependencyWork(ask: PrOpenAsk, before: ReturnType<typeof dependencyGitState>, startedAt: number, run: PrExec) {
  const after = dependencyGitState(ask.checkout, run);
  const refuse = (why: string): never => { throw new LegError('error.contract-output', `cannot accept dependency verdict: ${why}`); };
  if (after.origin !== before.origin || after.branch !== before.branch || after.head !== before.head || after.heads !== before.heads) {
    refuse('local checkout HEAD, branch refs or origin changed');
  }
  const patterns = matchPatterns(ask.branchPatterns).map((p) => p.replace(/\{ticket\}/g, bareId(ask.ticket)));
  const mappedRef = (refs: string) => refs.split('\n').some((line) => {
    const ref = line.split('\t')[1];
    return ref?.startsWith('refs/heads/') && patterns.some((p) => branchMatches(p, ref.slice('refs/heads/'.length)));
  });
  if (mappedRef(after.heads)) refuse('a mapped local work branch exists');

  const legacyHome = !ask.forge_home && before.origin ? fromRemote(before.origin, true) : null;
  const home = ask.forge_home?.path ?? legacyHome?.path ?? null;
  const siblings = [...new Set((ask.repositories ?? []).map((r) => r.toLowerCase()))].filter((r) => r !== home?.toLowerCase());
  const explicit = prRefs(ask.prRefs ?? [], home);
  for (const repo of [null, ...siblings]) {
    const label = repo ?? home ?? 'origin';
    const target = ask.forge_home ? targetOf(ask, repo ?? undefined)
      : repo && legacyHome ? fromRemote(`${new URL(legacyHome.webBase).origin}/${repo}`, true) : legacyHome;
    const remote = repo ? (target ? gitRepoUrl(target.forge, new URL(target.webBase).host, target.path) : null) : before.origin;
    if ((!remote && (repo || ask.forge_home)) || (!target && ask.forge_home && ask.forge_home.forge !== 'git')) refuse(`cannot verify repository ${label}`);
    let remoteHeads: string;
    try {
      remoteHeads = remote ? run('git', ['ls-remote', '--heads', '--', remote], ask.checkout) : '';
    } catch (e) {
      throw unread(`cannot accept dependency verdict: could not read branches in ${label}`, e);
    }
    if (mappedRef(remoteHeads)) refuse(`a mapped remote work branch exists in ${label}`);
    if (!target) continue;
    let mappedPr: boolean;
    try {
      const client = forgeClient(target, { run, checkout: ask.checkout });
      const ref = explicit.find((r) => r.repository == null || r.repository.toLowerCase() === target.path.toLowerCase());
      if (ref) {
        await client.readPr(Number(ref.number));
        mappedPr = true;
      } else {
        // A PR opened and closed during the leg may no longer have a branch. Allow a minute
        // for runner/forge clock differences and the forge's timestamp rounding.
        const prs = await client.listPrsUpdatedSince(startedAt - 60_000);
        mappedPr = prs.some((pr) => owns(ask, home, repo, pr));
      }
    } catch (e) {
      throw unread(`cannot accept dependency verdict: could not read PRs in ${label}`, e);
    }
    if (mappedPr) refuse(`a mapped PR exists in ${label}`);
  }
}

/** The checkout's repository as its origin names it (`owner/name`), for the failure that names
 * where the stub looked; null when there is no origin to read. */
function originSlug(run: PrExec, checkout: string): string | null {
  try {
    const url = run('git', ['remote', 'get-url', 'origin'], checkout);
    return /[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\s*$/.exec(url)?.[1] ?? null;
  } catch {
    // B-93 (review round 2, should-fix 5): a checkout with no `origin` is the answer this asks
    // for — a ticket's PRs may sit in other repositories, and its home may have none — so the
    // failure is the null. The stub's `gitRun` now captures git's stderr
    // (`stdio: ['ignore', 'pipe', 'pipe']`, `src/defaults/cli.ts`), so the `error: No such remote
    // 'origin'` that used to print here reaches only the message this catch drops.
    return null;
  }
}

/** Use the routed REST client for legacy homes whenever the host set any route variable, so an
 * incomplete or malformed set fails naming the variables instead of falling back to `gh`. */
function routedPrTarget(ask: PrOpenAsk, run: PrExec, path: string | null) {
  if (ask.forge_home) return null;
  let url: string;
  try { url = run('git', ['remote', 'get-url', 'origin'], ask.checkout); } catch { return null; }
  const home = fromRemote(url, true);
  if (!home || !forgeConnection(home.forge, new URL(home.webBase).host, process.env).configured) return null;
  return path == null ? home : fromRemote(`${new URL(home.webBase).origin}/${path}`, true);
}

type PrListItem = OpenPrRef;

/** Whether git knows `oid` in the checkout (`cat-file -e`): a comparison over an object the
 * checkout never saw — a PR head someone else pushed — is skipped, never guessed. */
const known = (oid: string, run: PrExec, checkout: string): boolean => {
  try {
    run('git', ['cat-file', '-e', oid], checkout);
    return true;
  } catch (e) {
    if ((e as { status?: number } | null)?.status === 1) return false;
    throw unread('could not check whether git knows the PR head', e);
  }
};

/** `git merge-base --is-ancestor a b`: exit 1 is a
 * plain false, so a throw here is a failure to run git, not an answer. */
const ancestor = (a: string, b: string, run: PrExec, checkout: string): boolean => {
  try {
    run('git', ['merge-base', '--is-ancestor', a, b], checkout);
    return true;
  } catch (e) {
    if ((e as { status?: number } | null)?.status === 1) return false;
    throw unread('could not check git ancestry', e);
  }
};

/** Verify what the implement leg is about to claim (B-81), throwing the failure that names what
 * was looked for: an open PR on a matching branch must exist in one of the repositories the
 * ticket reads, and the checkout's branch, when it feeds one, must be a head the PR contains.
 * One repository's PRs are enough — a ticket's change may sit in any of them (B-29) — but a
 * forge nothing answers fails the leg: what cannot be verified is not reported. Reading the
 * forge over `gh` — the credentials the agent itself opened the PR with — this is course code's
 * own read of the forge, never core's (§2b). */
export async function verifyPrOpen(ask: PrOpenAsk, run: PrExec): Promise<void> {
  const id = bareId(ask.ticket);
  const patterns = matchPatterns(ask.branchPatterns).map((p) => p.replace(/\{ticket\}/g, id));
  const slug = ask.forge_home?.path ?? originSlug(run, ask.checkout);
  // A `repos:` entry naming the checkout's own repository is the home, read first below — not a
  // sibling read twice and named twice ("exists in immediately-run/baton or immediately-run/baton",
  // 2026-11-16's failures, B-256).
  const siblings = (ask.repositories ?? []).filter((r, i, all) => all.indexOf(r) === i && (slug == null || r.toLowerCase() !== slug.toLowerCase()));
  const label = (repo: string | null): string => repo ?? slug ?? 'the checkout’s repository';
  /** One repository's matching open PRs, or the error that says it could not be read (the
   * command's own message). */
  const of = async (repo: string | null): Promise<PrListItem[]> => {
    const target = targetOf(ask, repo ?? undefined) ?? routedPrTarget(ask, run, repo);
    const prs = target
      ? await forgeClient(target, { run, checkout: ask.checkout }).listOpenPrs()
      : ask.forge_home
        ? [] // Plain git, or outside the registry's effective code repositories.
        : listCli((args) => run('gh', args, ask.checkout), repo ?? undefined);
    return prs.filter((p) => owns(ask, slug, repo, p));
  };
  const found: { repo: string | null; prs: PrListItem[] | null; error: string | null }[] = [];
  for (const repo of [null, ...siblings]) {
    try { found.push({ repo, prs: await of(repo), error: null }); }
    catch (e) { found.push({ repo, prs: null, error: verificationCause(e) }); }
  }
  // The checkout's branch, when it feeds a matching home PR, is the head that PR shows — equal,
  // or behind a PR that moved past it; a head the PR does not contain is work the forge lacks
  // (B-81: the review reads what is pushed).
  const homePrs = (found[0].prs ?? []).filter((pr) => pr.sameRepository === true);
  if (homePrs.length) {
    const branch = readGit(run, ask.checkout, ['branch', '--show-current'], 'could not read the checkout branch to verify the open PR');
    const matching = branch === '' ? [] : homePrs.filter((pr) => pr.headRefName === branch);
    if (matching.length) {
      const head = readGit(run, ask.checkout, ['rev-parse', 'HEAD'], 'could not read the checkout HEAD to verify the open PR');
      for (const pr of matching) {
        if (head === pr.headRefOid) continue;
        if (!known(pr.headRefOid, run, ask.checkout)) continue; // never an object here: nothing to compare
        if (!ancestor(head, pr.headRefOid, run, ask.checkout)) {
          throw new LegError('error.contract-output', `the checkout’s branch ${branch} is at ${head.slice(0, 10)}, but its open PR #${String(pr.number)} is at ${pr.headRefOid.slice(0, 10)} — push the branch: the review reads what is pushed`);
        }
      }
    }
  }
  if (found.some((f) => (f.prs ?? []).length > 0)) return;
  const unread = found.filter((f) => f.error != null);
  const read = found.filter((f) => f.prs != null).map((f) => label(f.repo));
  if (unread.length > 0) {
    throw new LegError('error.transient', `cannot verify ${id}’s PR — ${read.length ? 'not all repositories the ticket reads could be read' : 'no repository the ticket reads could be read'}: ${unread.map((f) => `${label(f.repo)} (${f.error})`).join('; ')}`);
  }
  throw new LegError('error.contract-output', `the implement agent exited 0, but no open PR on a branch matching ${patterns.join(' or ')} for ticket ${id} exists in ${read.join(' or ')} — open one from a matching branch with its head pushed, or the leg fails here`);
}

/** One repository's read for `verifyPrsMerged`: the ticket's open and merged PRs there, or why
 * the forge did not answer. */
interface MergedRead {
  repo: string | null;
  open: PrListItem[] | null;
  merged: PrListItem[] | null;
  error: string | null;
  defaultBranch?: () => Promise<string>;
  remote?: string;
}

export class MultipleHomePrs extends LegError {
  constructor(readonly repository: string, readonly prs: readonly { number: number; headRefName: string; headRefOid: string; sameRepository?: boolean }[]) {
    super('error.blocked', 'cannot choose between several mapped open PRs in the home repository');
  }
}

export async function mappedHomePr(ask: PrOpenAsk, run: PrExec) {
  let target = targetOf(ask);
  if (!ask.forge_home) {
    let remote: string;
    try { remote = run('git', ['remote', 'get-url', 'origin'], ask.checkout); }
    catch { return undefined; }
    target = fromRemote(remote, true);
  }
  if (!target) return undefined; // Plain git: the course's branch patterns are the only mapping.
  const forge = forgeClient(target, { run, checkout: ask.checkout, ignoredChecks: ask.ignoredChecks });
  const prs = (await forge.listOpenPrs())
    .filter((pr) => owns(ask, target.path, null, pr));
  if (prs.length > 1) throw new MultipleHomePrs(target.path, prs);
  if (!prs.length) return null; // Forge answered: do not fall back to stale matching refs.
  if (prs[0].sameRepository !== true) throw new LegError('error.blocked', `mapped PR #${prs[0].number} does not have its head in the home repository`);
  const [pr] = prs;
  const { probeDraftReady } = forge;
  return { target, number: pr.number, branch: pr.headRefName, oid: pr.headRefOid, base: pr.baseRefName, defaultBranch: forge.defaultBranch,
    approvedHead: async (ref: string) => {
      const conversation = await forge.reviewConversation?.(pr.number, []);
      const recorded = conversation?.verdicts.find((v) => v.url === ref);
      return recorded && verdictOf(recorded) === 'approve' ? recorded.headSha : undefined;
    },
    headChecks: forge.headChecks,
    comment: (body: string) => forge.comment(pr.number, body),
    ci: async () => siblingCiOf([{ checks: await forge.headChecks(pr.headRefOid) }]),
    ...(pr.draft ? { ready: () => forge.ready(pr), probeDraftReady: probeDraftReady && (() => probeDraftReady(pr.number)) } : {}) };
}

/** S-BTN-309: preparation selected the only mapped home PR. A second PR, a new
 * selection, or an unread forge cannot prove that the fix pushed nothing. */
export async function homeFixUnchanged(ask: PrOpenAsk, run: PrExec, baseline: { number: number; start: string; oid: string }): Promise<boolean> {
  try {
    const pr = await mappedHomePr(ask, run);
    // The branch was already checked against the prepared SHA via Git. The forge
    // may still show the pre-preparation head while it catches up with that push.
    return pr?.number === baseline.number && (pr.oid === baseline.oid || pr.oid === baseline.start);
  } catch (e) {
    if (process.env.BATON_VERBOSE) process.stderr.write(`baton: ${ask.ticket.id}: cannot confirm unchanged home PR: ${verificationCause(e)}\n`);
    return false;
  }
}

async function mappedSiblingPrs(ask: PrOpenAsk, run: PrExec, verifyIdentity = false, onUnread?: (repo: string, error: unknown) => void) {
  const home = ask.forge_home?.path ?? originSlug(run, ask.checkout);
  const siblings = [...new Set((ask.repositories ?? []).map((repo) => repo.toLowerCase()))].filter((repo) => repo !== home?.toLowerCase());
  const mapped = [];
  for (const repo of siblings) {
    const target = ask.forge_home ? targetOf(ask, repo) : legacySibling(repo);
    if (!target) continue; // Outside the effective forge repository registry.
    const forge = forgeClient(target, { run, checkout: ask.checkout, ignoredChecks: ask.ignoredChecks });
    const entry = ask.forge_repositories?.find((r) => r.path.toLowerCase() === repo);
    if (verifyIdentity && entry) await forge.verifyRepository(entry);
    let prs;
    try { prs = await forge.listOpenPrs(); }
    catch (e) {
      if (!onUnread) throw e;
      onUnread(repo, e);
      continue;
    }
    for (const pr of prs) {
      if (owns(ask, home, repo, pr)) mapped.push({ forge, pr, repo });
    }
  }
  return mapped;

  function legacySibling(repo: string) {
    let remote: string;
    try { remote = run('git', ['remote', 'get-url', 'origin'], ask.checkout); }
    catch { return null; }
    const target = fromRemote(remote, true);
    return target ? fromRemote(`${new URL(target.webBase).origin}/${repo}`, true) : null;
  }
}

/** S-BTN-309: only a complete reading can support a no-push owner question. */
export async function readSiblingHeads(ask: PrOpenAsk, run: PrExec): Promise<Map<string, string> | undefined> {
  try {
    const heads = new Map<string, string>();
    for (const { repo, pr } of await mappedSiblingPrs(ask, run, true)) {
      if (!/^[0-9a-f]{40}$/.test(pr.headRefOid)) throw new Error(`${repo} PR #${pr.number} has no readable head`);
      heads.set(`${repo}#${pr.number}`, pr.headRefOid);
    }
    return heads;
  } catch (e) {
    if (process.env.BATON_VERBOSE) process.stderr.write(`baton: ${ask.ticket.id}: cannot compare sibling PR heads: ${verificationCause(e)}\n`);
    return undefined;
  }
}

/** S-BTN-385: a sibling fix must move an already mapped PR, not open a different one. */
export async function redSiblingPushCheck(ask: PrOpenAsk, run: PrExec): Promise<() => Promise<boolean>> {
  const before = (await mappedSiblingPrs(ask, run, true)).filter(({ pr }) =>
    pr.sameRepository === true && /^[0-9a-f]{40}$/.test(pr.headRefOid));
  const red = (await Promise.all(before.map(async (mapped) =>
    siblingCiOf([{ checks: await mapped.forge.headChecks(mapped.pr.headRefOid) }]) === 'red' ? mapped : null)))
    .filter((mapped) => mapped !== null);
  return async () => {
    if (!red.length) return false;
    const after = await mappedSiblingPrs(ask, run, true);
    return red.some(({ repo, pr }) => after.some((next) => next.repo === repo && next.pr.number === pr.number
      && next.pr.sameRepository === true && next.pr.headRefName === pr.headRefName
      && /^[0-9a-f]{40}$/.test(next.pr.headRefOid) && next.pr.headRefOid !== pr.headRefOid));
  };
}

type SiblingPrs = Awaited<ReturnType<typeof mappedSiblingPrs>>;

async function mappedSiblingCi(mapped: SiblingPrs) {
  return siblingCiOf(await Promise.all(mapped.map(async ({ forge, pr }) => ({ checks: await forge.headChecks(pr.headRefOid) }))));
}

export async function liveSiblingCi(ask: PrOpenAsk, run: PrExec) {
  return mappedSiblingCi(await mappedSiblingPrs(ask, run));
}

export async function checkDraftReadiness(ask: PrOpenAsk, run: PrExec, homeProbe?: () => Promise<unknown>) {
  const probe = async (label: string, read?: () => Promise<unknown>) => {
    try { await read?.(); }
    catch (e) { throw new LegError('error.transient', `cannot mark ${label} ready on this host; no tests ran: ${verificationCause(e)}`); }
  };
  await probe('the home draft', homeProbe);
  // An unread sibling is not a known blocked draft. Green still requires a complete
  // reading in readyDrafts; red must be able to record its verdict without one.
  for (const { forge, pr, repo } of await mappedSiblingPrs(ask, run, false, (repo, e) => {
    if (process.env.BATON_VERBOSE) process.stderr.write(`baton: ${ask.ticket.id}: cannot read ${repo} draft status: ${verificationCause(e)}\n`);
  })) {
    const { probeDraftReady } = forge;
    if (pr.draft && probeDraftReady) await probe(`${repo}#${pr.number}`, () => probeDraftReady(pr.number));
  }
}

/** Promote drafts only after both parts of the gate pass. Return true for a draft handoff
 * involving sibling CI, so sync re-places the ticket from the marker and forge readings. */
export async function readyDrafts(ask: PrOpenAsk, run: PrExec, homeGate?: {
  verify: () => void; ready?: () => Promise<void>;
}): Promise<boolean> {
  const mapped = await mappedSiblingPrs(ask, run);
  const drafts = mapped.filter(({ pr }) => pr.draft);
  if (!drafts.length && !homeGate?.ready) return false;
  // A sibling that is already ready still gates promotion of the remaining drafts.
  if (await mappedSiblingCi(mapped) !== 'green') return true;
  homeGate?.verify();
  await homeGate?.ready?.();
  for (const { forge, pr, repo } of drafts) {
    try {
      const entry = ask.forge_repositories?.find((r) => r.path.toLowerCase() === repo);
      if (entry) await forge.verifyRepository(entry);
      await forge.ready(pr);
    }
    catch (e) { throw new LegError('error.transient', `could not mark ${repo}#${pr.number} ready: ${verificationCause(e)}`); }
  }
  return mapped.length > 0;
}

interface HomeDelivery {
  number: number; branch: string; head: string; base: string; merge: string; target: ForgeRepo; signal?: AbortSignal;
  origin: string;
  reads?: { git(args: string[]): Promise<string>; gh(args: string[]): Promise<string> };
}

/** S-BTN-231: only the stub's own successful push warrants waiting for the
 * corresponding forge update. Keep all writes outside the retry boundary. */
async function readDelivery(read: () => Promise<MergedRead>, landed?: HomeDelivery,
  pause: (ms: number, signal?: AbortSignal) => Promise<void> = (ms, signal) => wait(ms, undefined, { signal })) {
  if (!landed) return read();
  const same = (p: PrListItem) => p.number === landed.number && p.headRefName === landed.branch
    && p.headRefOid === landed.head && p.baseRefName === landed.base && p.sameRepository === true;
  for (const delay of [0, 2000, 5000, 10000, 20000]) {
    landed.signal?.throwIfAborted();
    if (delay) await pause(delay, landed.signal);
    landed.signal?.throwIfAborted();
    const result = await read();
    landed.signal?.throwIfAborted();
    if (result.open?.length === 1 && same(result.open[0])) continue;
    if (result.open?.length || result.merged?.some((p) => same(p) && p.mergeSha === landed.merge)) return result;
    throw new LegError('error.blocked', `the forge did not confirm the tested merge ${landed.merge} for #${landed.number}`);
  }
  throw new LegError('error.blocked', `the forge still reports PR #${landed.number} open after pushing ${landed.merge}`);
}

/** Verify what the merge leg is about to claim (R-BTN-131: a stub whose leg claims a PR verifies
 * it on the forge before it reports a position): every PR of the ticket — on a branch the
 * course's patterns map to it, in the checkout's repository and each one its `repos:` names — is
 * merged, none still open, at least one merged. The stub returned `merged` for any merge agent
 * that exited 0; on 2026-11-23 B-259's agent rightly refused to merge PR #357 over red CI, said
 * so and exited 0, and the leg reported `merged` with the PR open. A PR still open, no merged PR,
 * or a repository the forge does not answer for fails the leg, naming it; a PR closed unmerged
 * counts as none, as the station function reads it. Returns the merged PRs, `#n` or
 * `owner/name#n`. */
export async function verifyPrsMerged(ask: PrOpenAsk, run: PrExec, landed?: HomeDelivery,
  pause?: (ms: number, signal?: AbortSignal) => Promise<void>): Promise<string[]> {
  const signal = landed?.signal;
  signal?.throwIfAborted();
  if (landed) ask = { ...ask, forge_home: landed.target };
  const git = async (args: string[], what: string, ancestry = false) => {
    signal?.throwIfAborted();
    try {
      const result = landed?.reads ? await landed.reads.git(args) : run('git', args, ask.checkout);
      signal?.throwIfAborted();
      return args[0] === 'remote' ? result.replace(/\n$/, '') : result.trim();
    } catch (e) {
      signal?.throwIfAborted();
      if (ancestry && (e as { status?: number } | null)?.status === 1) return null;
      throw unread(what, e);
    }
  };
  const fetchImpl: typeof fetch = (url, init) => {
    signal?.throwIfAborted();
    return fetch(url, { ...init, signal: signal && init?.signal ? AbortSignal.any([signal, init.signal]) : signal ?? init?.signal });
  };
  const id = bareId(ask.ticket);
  const patterns = matchPatterns(ask.branchPatterns).map((p) => p.replace(/\{ticket\}/g, id));
  const slug = ask.forge_home?.path ?? originSlug(run, ask.checkout);
  const siblings = (ask.repositories ?? []).filter((r, i, all) => all.indexOf(r) === i && (slug == null || r.toLowerCase() !== slug.toLowerCase()));
  const label = (repo: string | null): string => repo ?? slug ?? 'the checkout’s repository';
  const found: MergedRead[] = [];
  for (const repo of [null, ...siblings]) {
    signal?.throwIfAborted();
    try {
      const target = targetOf(ask, repo ?? undefined) ?? routedPrTarget(ask, run, repo);
      const eligible = (prs: PrListItem[]) => prs.filter((pr) => owns(ask, slug, repo, pr));
      const client = target ? forgeClient(target, { run, readCli: landed?.reads?.gh, checkout: ask.checkout, fetchImpl }) : null;
      const read = async (): Promise<MergedRead> => {
        if (!(target || ask.forge_home)) {
          const cli = (args: string[]) => run('gh', args, ask.checkout);
          const list = (state: string) => eligible(listCli(cli, repo ?? undefined, state));
          const remote = repo ? gitRepoUrl('github', hostOf(run('git', ['remote', 'get-url', 'origin'], ask.checkout)) ?? publicHost('github'), repo) : 'origin';
          return { repo, open: list('open'), merged: list('merged'), error: null, remote, defaultBranch: async () => cliDefaultBranch(cli, repo ?? undefined) };
        }
        const prs = eligible(client ? await client.listPrs() : []);
        return { repo, open: prs.filter((p) => p.state === 'open'), merged: prs.filter((p) => p.state === 'merged'),
          error: null, defaultBranch: client?.defaultBranch, remote: repo && target ? gitRepoUrl(target.forge, new URL(target.webBase).host, target.path) : 'origin' };
      };
      found.push(await readDelivery(read, repo == null ? landed : undefined, pause));
    } catch (e) {
      signal?.throwIfAborted();
      if (e instanceof LegError) throw e;
      found.push({ repo, open: null, merged: null, error: verificationCause(e) });
    }
  }
  signal?.throwIfAborted();
  const name = (f: MergedRead, p: PrListItem): string => `${f.repo ? f.repo : ''}#${String(p.number)} (${String(p.headRefName)})`;
  const failedReads = found.filter((f) => f.error != null);
  if (failedReads.length > 0) {
    throw new LegError('error.transient', `cannot verify ${id}’s PRs merged — ${failedReads.map((f) => `${label(f.repo)} (${f.error})`).join('; ')} could not be read: the leg reports merged only when the forge shows every PR merged`);
  }
  const open = found.flatMap((f) => (f.open ?? []).map((p) => name(f, p)));
  if (open.length > 0) {
    throw new LegError('error.blocked', `the merge agent exited 0, but ${id} has ${open.length === 1 ? 'a PR' : 'PRs'} still open — not merged: ${open.join(', ')}; the leg reports merged only when every PR of the ticket is`);
  }
  const claimed = found.filter((f) => f.merged?.length);
  if (claimed.length === 0) {
    throw new LegError('error.blocked', `the merge agent exited 0, but no merged PR on a branch matching ${patterns.join(' or ')} for ticket ${id} exists in ${found.map((f) => label(f.repo)).join(' or ')} — the leg reports merged only when the forge shows one`);
  }
  const facts = (await Promise.all(claimed.map(async (f) => {
    let defaultBranch: string;
    try { defaultBranch = await f.defaultBranch!(); }
    catch (e) { signal?.throwIfAborted(); throw unread(`could not read the default branch in ${label(f.repo)} to verify the merge`, e); }
    return f.merged!.map((p) => ({ state: 'merged' as const, repository: f.repo ?? slug ?? undefined, base: p.baseRefName,
      defaultBranch, mergeSha: p.mergeSha, label: `${f.repo ?? ''}#${p.number}`, remote: f.remote! }));
  }))).flat();
  const { merged, complete } = mappedMerges(facts, ask.repositories ?? [], slug);
  signal?.throwIfAborted();
  if (!complete || merged.length !== facts.length) {
    throw new LegError('error.blocked', `the forge did not verify every mapped PR of ${id} merged into its repository's default branch`);
  }
  const checked = new Map<string, string>();
  for (const pr of merged) {
    const ref = `refs/heads/${pr.defaultBranch}`;
    const key = `${pr.remote}\0${ref}`;
    if (!checked.has(key)) {
      await git(['check-ref-format', ref], `could not validate the default branch ref for ${pr.label}`);
      if (landed && pr.remote === 'origin' && await git(['remote', 'get-url', '--all', 'origin'], 'could not check home origin') !== landed.origin) {
        throw new LegError('error.blocked', 'the home fetch target changed after landing');
      }
      const remote = landed && pr.remote === 'origin' ? landed.origin : pr.remote;
      await git(['fetch', '-q', '--no-tags', '--', remote, ref], `could not fetch the default branch for ${pr.label}`);
      checked.set(key, (await git(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], `could not read FETCH_HEAD for ${pr.label}`))!);
    }
    const tip = checked.get(key)!;
    if (!/^[0-9a-f]{40}$/.test(tip) || !/^[0-9a-f]{40}$/.test(pr.mergeSha ?? '')
        || await git(['merge-base', '--is-ancestor', pr.mergeSha!, tip], 'could not check git ancestry', true) == null) {
      throw new LegError('error.blocked', `the merge commit of ${pr.label} is not on ${pr.repository ?? 'the checkout repository'}'s default branch ${pr.defaultBranch}`);
    }
  }
  signal?.throwIfAborted();
  return merged.map((p) => p.label);
}

/** B-257: an implement agent's answer that the ticket is already delivered — the commits it
 *  names, which the stub checks are on the default branch, and the evidence it gives (what it
 *  ran), which is shown to the person who confirms and never trusted on its own. */
export interface DeliveredAnswer {
  /** The commits, as the agent wrote them (7 to 40 hex digits), in order, distinct. */
  shas: string[];
  /** The rest of the line: what the agent ran to find it delivered. */
  evidence: string;
  /** The line it was read from, trimmed. */
  line: string;
}

/** A `delivered` line: the word, one or more abbreviated or full commit ids with commas between,
 *  and the evidence. */
const DELIVERED_LINE = /^delivered\s+([0-9a-f]{7,40}(?:,[0-9a-f]{7,40})*)(?:\s+(.*))?$/;

/**
 * The `delivered` answer in `out`, or null when the agent gave none: backwards from its last
 * non-blank line, the first that opens with the word `delivered` followed by commit ids — read as
 * `answer.ts` reads a verdict, so a summary after the line loses nothing, and the word in prose
 * (`delivered the feature in #12`) is never an answer. A line naming commits and no evidence is
 * refused: the person who confirms reads what the agent ran.
 */
export function findDelivered(out: string): DeliveredAnswer | null {
  const lines = out.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = DELIVERED_LINE.exec(lines[i]);
    if (m == null) continue;
    const evidence = (m[2] ?? '').trim();
    if (evidence === '') throw new LegError('error.contract-output', `the implement agent answered ${JSON.stringify(lines[i])} with no evidence — the line is \`delivered <sha> <what you ran to find it delivered>\``);
    return { shas: [...new Set(m[1].split(','))], evidence, line: lines[i] };
  }
  return null;
}

/** What `verifyDelivered` is asked: the checkout, the commits the agent named, and the
 *  repository's default branch — the claim's, which the stub resolves as the close does
 *  (`ticketsBranch`: `BATON_DEFAULT_BRANCH`, else the checkout's `origin/HEAD`, else `main`). */
export interface DeliveredAsk {
  checkout: string;
  shas: string[];
  branch: string;
}

/**
 * B-257: each commit the agent named, resolved to its full sha and checked to be on the default
 * branch as `origin` has it now — fetched first, so a commit only in the agent's checkout, on
 * another branch or unpushed is refused, naming it. Returns the full shas in the agent's order.
 * The agent's word that the work is done is not checked here and never closes the ticket: a
 * person confirms it (the course's `confirm` leg).
 */
export function verifyDelivered(ask: DeliveredAsk, run: PrExec): string[] {
  if (ask.shas.length === 0) throw new LegError('error.contract-output', 'the implement agent answered delivered naming no commit');
  const branch = ask.branch;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes('..')) throw new LegError('error.contract-output', `cannot verify the delivered answer — ${JSON.stringify(branch)} is no branch name`);
  const tracking = `refs/remotes/origin/${branch}`;
  try {
    run('git', ['fetch', '-q', 'origin', `+refs/heads/${branch}:${tracking}`], ask.checkout);
  } catch (e) {
    throw unread(`cannot verify the delivered answer — fetching ${branch} from origin failed`, e);
  }
  return resolveDelivered(ask.shas, tracking, ask.checkout, run);
}

/** Check the delivery evidence against a fetched ref, or the transaction's detached HEAD. */
export function resolveDelivered(shas: string[], ref: string, checkout: string, run: PrExec): string[] {
  return shas.map((sha) => {
    if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new LegError('error.contract-output', 'invalid delivered commit id');
    let full: string;
    try {
      full = run('git', ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], checkout).trim();
    } catch (e) {
      if ((e as { status?: number } | null)?.status !== 1) throw unread(`could not resolve delivered commit ${sha}`, e);
      throw new LegError('error.contract-output', `the implement agent answered delivered at ${sha}, which names no commit this checkout knows — refused: ${verificationCause(e)}`);
    }
    if (!/^[0-9a-f]{40}$/.test(full) || !full.startsWith(sha)) throw new LegError('error.contract-output', `the implement agent answered delivered at ${sha}, which names no commit this checkout knows — refused`);
    if (!ancestor(full, ref, run, checkout)) {
      const branch = ref.replace(/^refs\/remotes\/origin\//, '');
      throw new LegError('error.contract-output', `the implement agent answered delivered at ${sha}, which is not on ${branch} — refused: the commit a delivered answer names is on the default branch`);
    }
    return full;
  });
}

/** The end's `detail` for a delivered answer (§10.4 free text, at most 200 characters): the
 *  commits, shortened, and the agent's evidence with every character free text refuses blanked. */
export function deliveredDetail(shas: string[], evidence: string): string {
  const head = `delivered at ${shas.map((s) => s.slice(0, 10)).join(', ')}`;
  if (head.length > 198) throw new LegError('error.contract-output', 'too many delivered commits to record in the end detail');
  const said = evidence.replace(/[\u0000-\u001f\u007f-\u009f<>{}]/g, ' ').replace(/\s+/g, ' ').trim();
  const text = said === '' ? head : `${head}: ${said}`;
  return text.length <= 200 ? text : `${text.slice(0, 199)}…`;
}
