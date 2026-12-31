// S-BTN-309: the course reads the forge; only bounded coverage goes back to Baton.
import { createHash } from 'node:crypto';
import { COVERAGE_MAX_MS, COVERAGE_MAX_REPOS, COVERAGE_TYPE, type CoverageScope, type CoverageValue } from '../shared/coverage';
import { matchPatterns, prRefs, ticketOwns, type PrFact } from './course-pr';
import { forgeClient } from './forges';
import { targetOf, type RegisteredTargets } from './forges/targets';
import type { ForgeClient, ForgeOptions, OpenPrRef } from './forges/types';

const repoName = (name: string) => name.toLowerCase().replace(/\.git$/, '');
const sha = (s: string | undefined) => /^[a-f0-9]{40}$/.test(s ?? '');
const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Closed unmerged PRs do not add a repository requirement on their own. */
export function mappedMerges<T extends Pick<PrFact, 'state' | 'repository' | 'base' | 'defaultBranch' | 'mergeSha'>>(facts: T[], repos: string[], home: string | null) {
  const merged = facts.filter((f) => f.state === 'merged' && f.mergeSha && (f.defaultBranch == null || f.base === f.defaultBranch));
  const mergedRepos = new Set(merged.map((f) => repoName(f.repository ?? home ?? '')));
  const expected = new Set([...facts.filter((f) => f.state !== 'closed').map((f) => f.repository ?? home ?? ''), ...repos].map(repoName));
  return { merged, complete: merged.length > 0 && !facts.some((f) => f.state === 'open') && [...expected].every((r) => mergedRepos.has(r)) };
}

export interface PrMapping {
  ticket: { id: string; home?: string | null };
  branchPatterns?: string[];
  repositories?: string[];
  prRefs?: string[];
}

export const bareId = (ticket: PrMapping['ticket']): string => ticket.id.slice(ticket.id.indexOf(':') + 1);

export function mappedPrs(ask: PrMapping, home: string | null, repo: string | null) {
  const ticket = { id: bareId(ask.ticket), repos: ask.repositories ?? [], course: { prs: ask.prRefs } };
  const patterns = matchPatterns(ask.branchPatterns);
  return (pr: OpenPrRef) => ticketOwns(ticket, { number: pr.number, head: pr.headRefName,
    repository: repo ?? home ?? undefined, sameRepository: pr.sameRepository === true }, patterns, home);
}

type RepoRead = Pick<ForgeClient, 'defaultBranch' | 'listPrs'>;

export async function readMappedRepository(client: RepoRead, owns: (pr: OpenPrRef) => boolean, explicit: readonly string[] = []) {
  const defaultBranch = await client.defaultBranch();
  const prs = await client.listPrs();
  // A repeated number can mean the list moved between pages. Missing explicit refs
  // are not evidence of absence (e.g. the reader could not see a private PR).
  if (new Set(prs.map((pr) => pr.number)).size !== prs.length || explicit.some((n) => !prs.some((pr) => String(pr.number) === n))) {
    throw new Error('inconsistent mapped PR list');
  }
  return { defaultBranch, prs: prs.filter(owns).sort((a, b) => a.number - b.number) };
}

type CoverageAsk = PrMapping & RegisteredTargets & { forge_home: NonNullable<RegisteredTargets['forge_home']> };

function coverageMapping(ask: CoverageAsk) {
  const home = ask.forge_home.path.toLowerCase();
  const repositories = [...new Set([home, ...(ask.repositories ?? []).map((r) => r.toLowerCase())])].sort();
  if (!ask.ticket.id.includes(':') || repositories.length > COVERAGE_MAX_REPOS) throw new Error('unbounded coverage scope');
  const targets = repositories.map((path) => {
    const target = targetOf(ask, path);
    const entry = ask.forge_repositories?.find((r) => r.path.toLowerCase() === path);
    return { path, target, entry };
  });
  const mapping_revision = digestOf([ask.ticket.id, home, ask.scope ? [...ask.scope].sort() : null,
    [...new Set(matchPatterns(ask.branchPatterns))].sort(), [...new Set((ask.prRefs ?? []).map((r) => r.trim()))].sort(),
    targets.map(({ path, target, entry }) => [path, target?.forge, target?.webBase, entry?.repo_id ?? target?.forge_repo_id, entry?.owner_id])]);
  const scope: CoverageScope = { ticket: ask.ticket.id, repositories, mapping_revision };
  return { home, targets, scope };
}

export const mappedCoverageScope = (ask: CoverageAsk): CoverageScope => coverageMapping(ask).scope;

/** Use the admitted reader's own forge configuration, never a viewer's PR list or digest. */
export async function readMappedCoverage(ask: CoverageAsk, opts: ForgeOptions, observedAt: number, nonce: string) {
  const { home, targets, scope } = coverageMapping(ask);
  const { repositories, mapping_revision } = scope;
  const explicit = (ask.prRefs ?? []).map((text) => {
    const ref = prRefs([text], home)[0];
    const target = targets.find((r) => r.path === ref?.repository?.toLowerCase())?.target;
    if (!target || (!/^#?\d+$/.test(text.trim()) && new URL(text.trim()).origin !== new URL(target.webBase).origin)) return null;
    return ref;
  });
  const reads = await Promise.all(targets.map(async ({ path, target, entry }) => {
    if (!target || explicit.includes(null) || (ask.scope && !ask.scope.includes(path))) return null;
    try {
      const client = forgeClient(target, opts);
      if (entry) await client.verifyRepository(entry);
      const reading = await readMappedRepository(client, mappedPrs(ask, home, path),
        explicit.flatMap((ref) => ref?.repository?.toLowerCase() === path ? [ref.number] : []));
      const facts = reading.prs.map((pr) => {
        if (!pr.state || !pr.baseRefName || !sha(pr.headRefOid) || (pr.state === 'merged' && !sha(pr.mergeSha))) throw new Error('unread mapped PR');
        return { repository: path, number: pr.number, state: pr.state, base: pr.baseRefName, defaultBranch: reading.defaultBranch,
          head: pr.headRefName, headSha: pr.headRefOid, sameRepository: pr.sameRepository === true, mergeSha: pr.state === 'merged' ? pr.mergeSha : undefined };
      });
      return { path, defaultBranch: reading.defaultBranch, facts };
    } catch { return null; }
  }));
  const covered = reads.flatMap((r) => r ? [r.path] : []);
  const facts = reads.flatMap((r) => r?.facts ?? []);
  const { complete, merged } = mappedMerges(facts, ask.repositories ?? [], home);
  const result = covered.length !== repositories.length ? 'unknown' : facts.some((f) => f.state === 'open') ? 'open'
    : complete && merged.length === facts.filter((f) => f.state === 'merged').length ? 'merged' : 'incomplete';
  const value: CoverageValue = { mapping_revision, repositories, covered, result, digest: digestOf(reads), observed_at: observedAt };
  return { type: COVERAGE_TYPE, subject: { ticket: scope.ticket }, nonce, lapses_at: observedAt + COVERAGE_MAX_MS, value };
}
