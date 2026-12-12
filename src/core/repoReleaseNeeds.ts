import { atLeastAsVisible, hasConsent, type Sql } from './dependencies';
import type { GitHubReleaseTarget } from './githubRelease';
import { isForgePath } from './links';
import { releaseSpec, type OutsideNeed } from './validate';

export function releaseTarget(sql: Sql, dependent: string, target: string): GitHubReleaseTarget | null {
  const row = sql<{ path: string; id: string; web_base: string }>(
    `SELECT github AS path, forge_repo_id AS id, web_base FROM repositories
     WHERE id = ? AND retired_at IS NULL AND forge = 'github' AND forge_repo_id IS NOT NULL`, target)[0];
  if (!row || !isForgePath('github', row.path) || !/^https:\/\/github\.com\//i.test(row.web_base)) return null;
  if (dependent !== target && !atLeastAsVisible(sql, target, dependent) && !hasConsent(sql, target, dependent)) return null;
  return { path: row.path, id: row.id };
}

type TicketNeeds = { id: string; outside_needs?: OutsideNeed[] };
export type ReadRelease = (target: GitHubReleaseTarget, tag: string, signal: AbortSignal) => Promise<boolean>;

/** Do not trust a posted `met` for a registered release. Coalesce only within
 * this board observation, before snapshot hashing or persistence (S-BTN-72). */
export async function observeRepoReleases(tickets: readonly TicketNeeds[], closed: ReadonlySet<string>,
  targetOf: (name: string) => GitHubReleaseTarget | null, read: ReadRelease,
  outside: <T>(work: () => Promise<T>) => Promise<T>): Promise<void> {
  const needs = new Map<string, { name: string; version: string; target: GitHubReleaseTarget; occurrences: Extract<OutsideNeed, { kind: 'release' }>[] }>();
  for (const ticket of tickets) for (const need of ticket.outside_needs ?? []) {
    if (need.kind !== 'release') continue;
    const spec = releaseSpec(need.text);
    if (spec?.source !== 'repo') continue;
    need.met = false;
    if (closed.has(ticket.id)) continue;
    const entry = needs.get(need.text);
    if (entry) entry.occurrences.push(need);
    else {
      const target = targetOf(spec.name);
      if (target) needs.set(need.text, { ...spec, target, occurrences: [need] });
    }
  }
  if (!needs.size) return;
  const pending = needs.entries();
  const met = new Set<string>();
  await outside(() => Promise.all(Array.from({ length: Math.min(8, needs.size) }, async () => {
    for (const [text, { target, version }] of pending) {
      // Start the timeout when the lookup runs, not while it waits for a slot.
      if (await read(target, version, AbortSignal.timeout(10_000))) met.add(text);
    }
  })));
  for (const text of met) {
    const { name, target, occurrences } = needs.get(text)!;
    const current = targetOf(name);
    if (current?.id === target.id && current.path === target.path) {
      for (const need of occurrences) need.met = true;
    }
  }
}
