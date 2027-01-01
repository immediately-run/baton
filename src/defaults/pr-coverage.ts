// S-BTN-309: the course reads the forge; only bounded coverage goes back to Baton.
import { createHash } from 'node:crypto';
import { coverageCoordinate, COVERAGE_MAX_MS, COVERAGE_MAX_REPOS, COVERAGE_TYPE, type CoverageScope, type CoverageValue } from '../shared/coverage';
import { matchPatterns, prRefs, ticketOwns, type PrFact } from './course-pr';
import { forgeClient } from './forges';
import { targetOf, targetPr, type RegisteredTargets } from './forges/targets';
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
    const entry = path === home ? undefined : ask.forge_repositories?.find((r) => r.path.toLowerCase() === path);
    const identity: Parameters<ForgeClient['verifyRepository']>[0] | undefined =
      path === home && ask.forge_home.forge_repo_id ? { repo_id: ask.forge_home.forge_repo_id } : entry;
    return { path, target, identity };
  });
  const registration_revision = digestOf(targets.map(({ path, target, identity }) => {
    const coordinates = path === home ? ask.forge_home : target;
    return coverageCoordinate(path, coordinates?.forge ?? '', coordinates?.webBase ?? null, identity?.repo_id, identity?.owner_id);
  }));
  const mapping_revision = digestOf([ask.ticket.id, home, registration_revision, ask.scope ? [...ask.scope].sort() : null,
    [...new Set(matchPatterns(ask.branchPatterns))].sort(), [...new Set((ask.prRefs ?? []).map((r) => r.trim()))].sort(),
  ]);
  const scope: CoverageScope = { ticket: ask.ticket.id, repositories, mapping_revision, registration_revision };
  return { home, targets, scope };
}

export const mappedCoverageScope = (ask: CoverageAsk): CoverageScope => coverageMapping(ask).scope;

/** Use the admitted reader's own forge configuration, never a viewer's PR list or digest. */
export async function readMappedCoverage(ask: CoverageAsk, opts: ForgeOptions, observedAt: number, nonce: string) {
  const { home, targets, scope } = coverageMapping(ask);
  const { repositories, mapping_revision, registration_revision } = scope;
  const explicit = (ask.prRefs ?? []).map((text) => {
    if (/^#?\d+$/.test(text.trim())) return prRefs([text], home)[0];
    let url = text.trim().replace(/[?#].*$/, '');
    // Keep old links to PR tabs, but only on the target forge's PR URL shape.
    for (let i = 0; i < 8 && url.startsWith('http'); i++) {
      const pr = targetPr(ask, url);
      if (pr && repositories.includes(pr.repo.path.toLowerCase())) return { repository: pr.repo.path, number: String(pr.number) };
      url = url.slice(0, url.lastIndexOf('/'));
    }
    return null;
  });
  const reads = await Promise.all(targets.map(async ({ path, target, identity }) => {
    if (!target || explicit.includes(null) || (ask.scope && !ask.scope.includes(path))) return null;
    try {
      const client = forgeClient(target, opts);
      if (identity) await client.verifyRepository(identity);
      const refs = explicit.flatMap((ref) => ref?.repository?.toLowerCase() === path ? [ref.number] : []);
      const owns = mappedPrs({ ...ask, prRefs: [] }, home, path);
      const reading = await readMappedRepository(client, (pr) => refs.includes(String(pr.number)) || owns(pr), refs);
      const facts = reading.prs.map((pr) => {
        if (!pr.state || !pr.baseRefName || !sha(pr.headRefOid) || (pr.state === 'merged' && !sha(pr.mergeSha))) throw new Error('unread mapped PR');
        return { repository: path, number: pr.number, state: pr.state, base: pr.baseRefName, defaultBranch: reading.defaultBranch,
          head: pr.headRefName, headSha: pr.headRefOid, sameRepository: pr.sameRepository === true, mergeSha: pr.state === 'merged' ? pr.mergeSha : undefined };
      });
      return { path, defaultBranch: reading.defaultBranch, facts };
    } catch { return null; }
  }));
  const covered = reads.flatMap((r, i) => r ? [i] : []);
  const facts = reads.flatMap((r) => r?.facts ?? []);
  const { complete } = mappedMerges(facts, ask.repositories ?? [], home);
  const known_open = facts.some((f) => f.state === 'open');
  const result = covered.length !== repositories.length ? 'unknown' : known_open ? 'open' : complete ? 'merged' : 'incomplete';
  const value: CoverageValue = { mapping_revision, registration_revision, covered, known_open, result, digest: digestOf(reads), observed_at: observedAt };
  return { type: COVERAGE_TYPE, subject: { ticket: scope.ticket }, nonce, lapses_at: observedAt + COVERAGE_MAX_MS, value };
}
