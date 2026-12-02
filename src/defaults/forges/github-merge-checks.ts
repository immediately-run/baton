import { createHash } from 'node:crypto';
import { field, immutableId, sha } from './rest';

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

export type BaseProof = { branch: string; testedBase: string; checks: string[] };
export type BaseIncident = BaseProof & { currentBase: string; state: 'waiting' | 'recovered' };

// Leave space for headers under GitHub's 65,536-character comment limit; bound the
// aggregate separately so a sync never decodes an unbounded commit from comments.
const CHUNK_CHARS = 61_440;
export const MAX_COMMIT_BYTES = 1024 * 1024;
const MAX_CHUNKS = Math.ceil(Math.ceil(MAX_COMMIT_BYTES * 4 / 3) / CHUNK_CHARS);
type Candidate = { oid: string; object?: string };

// Recompute the Git object id before using any parents carried by a PR comment. The check
// conclusions still come from the forge, not the comment.
function carriedBase(candidate: Candidate, head: string): string | undefined {
  if (!candidate.object) return;
  const raw = Buffer.from(candidate.object, 'base64url');
  if (raw.length > MAX_COMMIT_BYTES || createHash('sha1').update(`commit ${raw.length}\0`).update(raw).digest('hex') !== candidate.oid) return;
  const headers = /^tree [0-9a-f]{40}\nparent ([0-9a-f]{40})\nparent ([0-9a-f]{40})\nauthor /.exec(raw.toString('utf8'));
  if (headers?.[2] === head) return headers[1];
}

export function baseCandidateComments(branch: string, head: string, oid: string, raw?: Buffer): string[] {
  const key = `${encodeURIComponent(branch)} ${head} ${oid}`;
  const locator = `<!-- baton:base-candidate ${key} -->`;
  const object = raw?.toString('base64url');
  if (!object || !carriedBase({ oid, object }, head)) return [locator];
  if (locator.length + object.length + 1 <= 65_536) return [`<!-- baton:base-candidate ${key} ${object} -->`];
  const total = Math.ceil(object.length / CHUNK_CHARS);
  const parts = Array.from({ length: total }, (_, i) =>
    `<!-- baton:base-candidate-part ${key} ${i + 1} ${object.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS)} -->`);
  // Publish the locator only after all of its deterministic parts have been posted.
  return parts.every((part) => part.length <= 65_536)
    ? [...parts, `<!-- baton:base-candidate ${key} parts:${total} -->`] : [locator];
}

export function* baseCandidatesFromComments(bodies: (string | undefined)[], branch: string, head: string): Generator<Candidate> {
  const prefix = `<!-- baton:base-candidate ${encodeURIComponent(branch)} ${head} `;
  for (const body of bodies) {
    if (!body?.startsWith(prefix) || body.length > 65_536) continue;
    const locator = /^([0-9a-f]{40})(?: ([A-Za-z0-9_-]+)| parts:(\d{1,2}))? -->$/.exec(body.slice(prefix.length));
    if (!locator) continue;
    const [, oid, inline, count] = locator;
    if (inline) {
      yield carriedBase({ oid, object: inline }, head) ? { oid, object: inline } : { oid };
      continue;
    }
    const total = Number(count);
    if (!total || total > MAX_CHUNKS) {
      yield { oid };
      continue;
    }
    const partPrefix = `<!-- baton:base-candidate-part ${encodeURIComponent(branch)} ${head} ${oid} `;
    const chunks = new Map<number, string>();
    for (const part of bodies) {
      if (!part?.startsWith(partPrefix) || part.length > 65_536) continue;
      const m = /^(\d{1,2}) ([A-Za-z0-9_-]+) -->$/.exec(part.slice(partPrefix.length));
      if (!m) continue;
      const i = Number(m[1]), chunk = m[2];
      if (i < 1 || i > total || chunk.length > CHUNK_CHARS || (i < total && chunk.length !== CHUNK_CHARS)) continue;
      if (!chunks.has(i)) chunks.set(i, chunk);
      if (chunks.size === total) break;
    }
    const object = chunks.size === total ? Array.from({ length: total }, (_, j) => chunks.get(j + 1)).join('') : undefined;
    yield carriedBase({ oid, object }, head) ? { oid, object } : { oid };
  }
}

export function baseProof(value: unknown): BaseProof | undefined {
  const branch = field(value, 'branch'), testedBase = field(value, 'testedBase'), checks = field(value, 'checks');
  if (typeof branch === 'string' && sha(testedBase) && Array.isArray(checks) && checks.length && checks.every((key) => typeof key === 'string')) {
    return { branch, testedBase, checks };
  }
}

export async function baseRecovery(read: Read, checks: Checks, proof: BaseProof, current: string): Promise<BaseIncident> {
  const result = { ...proof, currentBase: current, state: 'waiting' as const };
  if (proof.testedBase === current) return result;
  const comparison = await read(`/compare/${proof.testedBase}...${current}`);
  if (field(comparison, 'status') !== 'ahead') return result;
  const latest = conclusions(await checks(current), current);
  return proof.checks.every((key) => latest.get(key) === 'success') ? { ...result, state: 'recovered' } : result;
}

/** A head-attached Actions check counts only when the run itself pins the candidate SHA.
 * Actions' `pull_requests` entries can track the live PR; they are not an event snapshot. */
async function candidateActions(read: Read, checks: Checks, head: string, merge: string): Promise<unknown[]> {
  const suites = new Map<number, boolean>();
  const out: unknown[] = [];
  for (const check of await checks(head)) {
    const suite = field(check, 'check_suite', 'id');
    if (field(check, 'head_sha') !== head || field(check, 'app', 'slug') !== 'github-actions' || !immutableId(suite)
      || field(check, 'status') !== 'completed' || !failed(field(check, 'conclusion') as string | undefined)) continue;
    if (!suites.has(suite)) {
      const answer = await read(`/actions/runs?check_suite_id=${suite}&per_page=100`);
      const runs = field(answer, 'workflow_runs');
      const run = Array.isArray(runs) && runs.length === 1 && field(answer, 'total_count') === 1 ? runs[0] : null;
      suites.set(suite, field(run, 'check_suite_id') === suite && field(run, 'event') === 'pull_request' && field(run, 'head_sha') === merge);
    }
    if (suites.get(suite)) out.push({ ...(check as object), head_sha: merge });
  }
  return out;
}

/** A matching failure means the base is a blocker too, not that the PR is innocent. */
export async function githubBaseIncident(read: Read, checks: Checks,
  pr: { head: string; merge: string; branch: string; current: string; object?: string }): Promise<(BaseIncident & { candidate: string }) | null> {
  if (!sha(pr.head) || !sha(pr.merge) || !sha(pr.current)) return null;
  let base: unknown = carriedBase({ oid: pr.merge, object: pr.object }, pr.head);
  if (!base) {
    const commit = await read(`/git/commits/${pr.merge}`);
    const parents = field(commit, 'parents');
    if (field(commit, 'sha') !== pr.merge || !Array.isArray(parents) || parents.length !== 2 || field(parents[1], 'sha') !== pr.head) return null;
    base = field(parents[0], 'sha');
  }
  if (!sha(base)) return null;
  const direct = await checks(pr.merge);
  const runs = conclusions(direct.length ? direct : await candidateActions(read, checks, pr.head, pr.merge), pr.merge);
  const red = [...runs].filter(([, value]) => failed(value)).map(([key]) => key);
  if (!red.length) return null;
  const baseline = conclusions(await checks(base), base);
  // An unrelated PR failure should not hide behind an incident on the branch.
  if (!red.every((key) => failed(baseline.get(key)))) return null;
  return { ...await baseRecovery(read, checks, { branch: pr.branch, testedBase: base, checks: red }, pr.current), candidate: pr.merge };
}
