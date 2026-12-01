import { field, sha } from './rest';

type Read = (path: string) => Promise<unknown>;
type Checks = (oid: string) => Promise<unknown[]>;

function conclusions(runs: unknown[], oid: string): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (const run of runs) {
    const name = field(run, 'name');
    const app = field(run, 'app', 'id');
    if (field(run, 'head_sha') !== oid || typeof name !== 'string' || name === '' || !Number.isSafeInteger(app)) continue;
    const key = JSON.stringify([app, name]);
    const value = field(run, 'conclusion');
    // Missing, pending, or ambiguous runs never supply evidence of failure or recovery.
    result.set(key, !result.has(key) && field(run, 'status') === 'completed' && typeof value === 'string' ? value : null);
  }
  return result;
}

const failed = (value: string | null | undefined) => value === 'failure' || value === 'timed_out';

export type BaseIncident = { branch: string; testedBase: string; currentBase: string; state: 'waiting' | 'recovered' };

/** Use the check runs on the synthetic merge commit, never the head's rollup or a run's log.
 * A matching failure means the base is a blocker too, not that the PR is innocent. */
export async function githubBaseIncident(read: Read, checks: Checks,
  pr: { head: string; merge: string; branch: string; current: string }): Promise<BaseIncident | null> {
  if (!sha(pr.head) || !sha(pr.merge) || !sha(pr.current)) return null;
  const commit = await read(`/git/commits/${pr.merge}`);
  const parents = field(commit, 'parents');
  if (field(commit, 'sha') !== pr.merge || !Array.isArray(parents) || parents.length !== 2 || field(parents[1], 'sha') !== pr.head) return null;
  const base = field(parents[0], 'sha');
  if (!sha(base)) return null;
  const runs = conclusions(await checks(pr.merge), pr.merge);
  const red = [...runs].filter(([, value]) => failed(value)).map(([key]) => key);
  if (!red.length) return null;
  const baseline = conclusions(await checks(base), base);
  // An unrelated PR failure should not hide behind an incident on the branch.
  if (!red.every((key) => failed(baseline.get(key)))) return null;
  const incident = { branch: pr.branch, testedBase: base, currentBase: pr.current };
  if (base === pr.current) return { ...incident, state: 'waiting' };
  const comparison = await read(`/compare/${base}...${pr.current}`);
  if (field(comparison, 'status') !== 'ahead') return null;
  const current = conclusions(await checks(pr.current), pr.current);
  return { ...incident, state: red.every((key) => current.get(key) === 'success') ? 'recovered' : 'waiting' };
}
