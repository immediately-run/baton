import { gitRepoUrl } from './forges/connection.mjs';
import { forgeClient, prRepo } from './forges';
import type { ForgeRepo, OpenPrRef } from './forges/types';
import { prNumber, sha } from './forges/rest';
import { LANDING_LINE, readLandingTip, type LandingObservation } from './landing-observation';
import { execRaw } from './ticket-state';

const MAX_AGE_MS = 60_000;
const stages = ['draft', 'initial-test', 'final-test', 'merge-preflight'];
const phases = ['start', 'finish', 'publication'];
const outcomes = ['green', 'red', 'conflict', 'error', 'invalidated', 'published'];
const writers = ['automated', 'manual', 'external'] as const;
type History = { run_id?: string; kind: string; leg?: string }[];
type Writer = typeof writers[number];
interface Update {
  id: string;
  repository: string;
  ref: string;
  before: string;
  after: string;
  at: number;
  writer: Writer;
  evidence: string;
}
interface HostCoverage {
  host: string;
  at: number;
  tickets: string[];
  observations: unknown[];
}
export interface LandingCoverage {
  version: 1;
  expectedHosts: string[];
  hosts: HostCoverage[];
  updates?: Update[];
}

export function readLandingCoverage(json: string): LandingCoverage {
  const c = JSON.parse(json) as LandingCoverage | null;
  const names = (value: unknown) => Array.isArray(value) && value.every(x => typeof x === 'string' && x.length > 0);
  if (c?.version !== 1 || !names(c.expectedHosts) || !Array.isArray(c.hosts)
    || !c.hosts.every(h => h && typeof h.host === 'string' && Number.isSafeInteger(h.at) && names(h.tickets)
      && h.tickets.every(t => t.includes(':')) && Array.isArray(h.observations))
    || (c.updates !== undefined && !Array.isArray(c.updates))) throw new Error('expected a version 1 landing coverage file');
  return c;
}
type Tip = { head: string; at: number };
type PrRead = OpenPrRef & { at: number };
type Reads = {
  history: (ticket: string) => Promise<History>;
  tip: () => Promise<Tip>;
  pr: (number: number) => Promise<PrRead>;
  now: () => number;
};
type Attempt = { start: LandingObservation; finish?: LandingObservation; publications: LandingObservation[]; active: boolean };

function parseObservation(input: unknown): LandingObservation | undefined {
  if (typeof input === 'string') {
    const offset = input.indexOf(LANDING_LINE);
    if (offset < 0) return;
    try { input = JSON.parse(input.slice(offset + LANDING_LINE.length)); } catch { return; }
  }
  const o = input as LandingObservation | undefined;
  if (o?.version !== 1 || typeof o.run !== 'string' || !Number.isSafeInteger(o.ordinal) || o.ordinal <= 0
    || !phases.includes(o.phase) || !stages.includes(o.stage) || !Number.isSafeInteger(o.start)
    || !Number.isSafeInteger(o.at) || o.at < o.start || !sha(o.base) || !sha(o.head)
    || typeof o.ref !== 'string' || !(o.repository === null || typeof o.repository === 'string') || !(o.pr === null || prNumber(o.pr))
    || !(o.draft === null || typeof o.draft === 'boolean') || (o.phase !== 'start' && !outcomes.includes(o.outcome ?? ''))
    || (o.marker !== undefined && !sha(o.marker)) || (o.update !== undefined
      && (!o.update || o.update.before !== o.base || !sha(o.update.after) || o.update.after === o.base))) return;
  // Project only the diagnostic fields, never echo arbitrary text or log metadata.
  const { version, run, ordinal, repository, ref, pr, head, base, draft, stage, start, at, phase, outcome, marker, update } = o;
  return { version, run, ordinal, repository, ref, pr, head, base, draft, stage, start, at, phase, outcome, marker,
    update: update && { before: update.before, after: update.after } };
}

function attemptsOf(rows: LandingObservation[], active: Set<string>, gaps: Set<string>) {
  const grouped = new Map<string, Map<string, LandingObservation>>();
  for (const row of rows) {
    const key = `${row.run}/${row.ordinal}`;
    const events = grouped.get(key) ?? new Map<string, LandingObservation>();
    grouped.set(key, events);
    // Close retries describe the same test. Preserve earlier updates even if a later retry succeeds.
    const phase = row.phase === 'publication' ? `publication/${JSON.stringify(row)}` : row.phase;
    const previous = events.get(phase);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row)) {
      gaps.add('conflicting-attempt-events');
      events.set('invalid', row);
    }
    events.set(phase, row);
  }
  const result: Attempt[] = [];
  for (const events of grouped.values()) {
    const start = events.get('start');
    const finish = events.get('finish');
    const publications = [...events.values()].filter(e => e.phase === 'publication')
      .sort((a, b) => a.at - b.at || Number(a.outcome === 'published') - Number(b.outcome === 'published'));
    if (events.has('invalid') || !start || [...events.values()].some(e => e.start !== start.start || e.base !== start.base
      || e.head !== start.head || e.stage !== start.stage || e.pr !== start.pr || e.draft !== start.draft)
      || publications.some(p => !finish || p.at < finish.at)) {
      gaps.add('incomplete-attempt');
      continue;
    }
    const running = active.has(start.run);
    if (!finish && !running) gaps.add('unfinished-observation');
    result.push({ start, finish, publications, active: running });
  }
  return result;
}

function lossReport(attempts: Attempt[], updates: Update[], gaps: Set<string>) {
  const linked = new Set<Attempt>();
  const losses = attempts.flatMap(({ start, finish, publications }) => {
    if (start.stage === 'merge-preflight' || finish?.outcome !== 'green') return [];
    const preflights = finish.marker ? attempts.filter(a => a.start.stage === 'merge-preflight' && a.finish?.marker === finish.marker
      && a.start.pr === start.pr && a.start.base === start.base && a.start.start >= finish.at) : [];
    const local = [finish, ...publications].filter(e => e.update);
    const invalidations = [...local, ...preflights.flatMap(a => [a.finish, ...a.publications]).filter(e => e?.update)];
    if (!invalidations.length) return [];
    if (preflights.length && attempts.some(a => a.finish && a.finish !== finish && a.finish.marker === finish.marker
      && a.start.stage !== 'merge-preflight' && a.start.pr === start.pr)) {
      gaps.add('ambiguous-marker-link');
      if (!local.length) return [];
      invalidations.splice(local.length);
    } else {
      preflights.forEach(a => linked.add(a));
    }
    const first = invalidations[0]!;
    const latest = Math.max(...invalidations.filter(e => e?.update?.after === first.update!.after).map(e => e!.at));
    const matched = new Map<string, Update>();
    let ambiguous = false;
    for (const update of updates) {
      if (!update || update.repository !== start.repository || update.ref !== start.ref || update.before !== start.base
        || update.after !== first.update!.after || !Number.isSafeInteger(update.at) || update.at < start.start || update.at > latest
        || !writers.includes(update.writer) || typeof update.id !== 'string' || typeof update.evidence !== 'string' || !update.id || !update.evidence) continue;
      const old = matched.get(update.id);
      if (old && (old.writer !== update.writer || old.at !== update.at || old.evidence !== update.evidence)) ambiguous = true;
      matched.set(update.id, update);
    }
    const match = !ambiguous && matched.size === 1 ? matched.values().next().value : undefined;
    if (!match) gaps.add('writer-evidence-missing-or-ambiguous');
    return [{ run: start.run, ordinal: start.ordinal, pr: start.pr, head: start.head, base: start.base,
      update: first.update, start: start.start, finish: finish.at, lost_ms: finish.at - start.start,
      lost_minutes: (finish.at - start.start) / 60_000, writer: match?.writer ?? 'unknown', writer_evidence: match?.evidence ?? null,
      stage: start.stage === 'draft' ? 'draft' : !match ? 'unknown'
        : match.at > finish.at ? 'green-awaiting-publication' : start.stage }];
  });
  if (attempts.some(a => a.start.stage === 'merge-preflight' && (a.finish?.update || a.publications.some(p => p.update)) && !linked.has(a))) {
    gaps.add('invalidated-gate-not-covered');
  }
  return losses;
}

/** Host inventory and independently verified update records are supplied by the supervisor.
 * Baton history admits run IDs; neither a log line nor a forge account proves who drove a write. */
export async function landingPreview(coverage: LandingCoverage, target: { repository: string; ref: string }, read: Reads) {
  const gaps = new Set<string>();
  const observeAt = read.now();
  const fresh = (at: number | undefined, now: number) => at != null && Number.isSafeInteger(at) && at <= now && now - at <= MAX_AGE_MS;
  const rows: LandingObservation[] = [];
  const active = new Set<string>();
  const hosts = coverage.hosts.filter(h => coverage.expectedHosts.includes(h.host));
  if (!coverage.expectedHosts.length || new Set(coverage.expectedHosts).size !== coverage.expectedHosts.length) gaps.add('missing-host-inventory');
  if (coverage.expectedHosts.some(name => hosts.filter(h => h.host === name).length !== 1)) gaps.add('missing-or-duplicate-host');
  const history = new Map<string, Promise<History>>();
  for (const host of hosts) {
    const allowed = new Map<string, string>();
    for (const ticket of new Set(host.tickets)) {
      try {
        const request = history.get(ticket) ?? read.history(ticket);
        history.set(ticket, request);
        const runs = await request;
        const ended = new Set(runs.filter(r => r.kind === 'leg-abandoned' || r.kind === 'leg-finished').map(r => r.run_id));
        for (const { kind, leg, run_id } of runs) {
          if (kind !== 'leg-started' || !run_id || (leg !== 'run-tests' && leg !== 'merge')) continue;
          allowed.set(run_id, leg);
          if (!ended.has(run_id)) active.add(run_id);
        }
      } catch { gaps.add('history-unavailable'); }
    }
    for (const raw of host.observations) {
      const row = parseObservation(raw);
      if (!row) gaps.add('unreadable-observation');
      else if (!allowed.has(row.run)) gaps.add('history-not-covered');
      else if ((row.stage === 'merge-preflight') !== (allowed.get(row.run) === 'merge') || row.at > host.at) gaps.add('inconsistent-observation');
      else rows.push(row);
    }
  }
  if ([...active].some(run => !rows.some(row => row.run === run && row.phase === 'start' && row.repository))) gaps.add('active-run-not-covered');
  if (rows.some(row => active.has(row.run) && row.repository === null)) gaps.add('unmapped-active-run');
  const attempts = attemptsOf(rows.filter(o => o.repository === target.repository && o.ref === target.ref), active, gaps);
  const losses = lossReport(attempts, coverage.updates ?? [], gaps);
  const conflicts = attempts.filter(a => a.finish?.outcome === 'conflict').map(({ start, finish }) => ({ ...start, finish: finish!.at }));
  const tip = await read.tip().catch(() => undefined);
  const affected = [];
  const latest = new Map<number, Attempt>();
  for (const a of attempts) {
    const { pr, stage, start } = a.start;
    if (pr === null || stage === 'merge-preflight') continue;
    if (!latest.has(pr) || latest.get(pr)!.start.start <= start) latest.set(pr, a);
  }
  for (const a of attempts) {
    const { pr, stage, base, head, draft, start, run, ordinal } = a.start;
    const publication = a.publications.at(-1);
    const finishedGreen = a.finish?.outcome === 'green';
    const live = (!a.finish && a.active) || (stage === 'merge-preflight' && a.active && finishedGreen)
      || (finishedGreen && stage !== 'merge-preflight' && pr !== null && latest.get(pr) === a
        && (stage === 'final-test' || (a.active && !publication)));
    if (!live) continue;
    const current = pr === null ? undefined : await read.pr(pr).catch(() => undefined);
    if (!current || !current.state) gaps.add('pr-unreadable');
    const prFresh = current && fresh(current.at, read.now());
    if (current && !prFresh) gaps.add('pr-stale');
    if (prFresh && (current.state === 'merged' || current.state === 'closed')) {
      if (a.active) gaps.add('active-pr-closed');
      else continue;
    }
    if (typeof current?.draft !== 'boolean' || draft === null) gaps.add('draft-unreadable');
    const expected = publication?.outcome === 'published' ? a.finish?.marker : head;
    if (current && (current.sameRepository !== true || `refs/heads/${current.baseRefName}` !== target.ref || current.headRefOid !== expected)
      || tip && tip.head !== base) gaps.add('candidate-moved');
    const now = read.now();
    affected.push({ run, ordinal, pr, stage: finishedGreen ? 'green-awaiting-publication' : stage, draft: current?.draft ?? null,
      elapsed_ms: (a.finish?.at ?? now) - start, base, tip: tip?.head ?? null, head, current_head: current?.headRefOid ?? null,
      observation_age_ms: now - (publication ?? a.finish ?? a.start).at, pr_age_ms: current ? now - current.at : null });
  }
  const now = read.now();
  if (hosts.some(h => !fresh(h.at, now)) || now < observeAt) gaps.add('host-coverage-stale');
  if (!tip || !sha(tip.head) || !fresh(tip.at, now)) gaps.add('tip-unreadable-or-stale');
  const status = [...gaps].some(g => g !== 'writer-evidence-missing-or-ambiguous') ? 'unknown' : affected.length ? 'busy' : 'free';
  return { version: 1, target, status, recommendation: status === 'free' ? 'window looks free' : 'defer',
    notice: 'This view reserves nothing.', tip: tip?.head ?? null, tip_age_ms: tip ? now - tip.at : null, affected, losses, conflicts, gaps: [...gaps] };
}

export function landingTarget(forge: ForgeRepo['forge'], repository: string, branch: string) {
  const url = URL.parse(repository);
  const repo = url && prRepo({ forge, webBase: repository, path: url.pathname.slice(1) });
  if (!repo || repo.webBase !== repository || url?.protocol !== 'https:' || !/^[\w][\w./-]*$/.test(branch)) throw new Error('expected a forge HTTPS repository URL and a branch');
  return { repo, target: { repository, ref: `refs/heads/${branch}` } };
}

export function landingForgeReads(repo: ForgeRepo, ref: string): Pick<Reads, 'tip' | 'pr' | 'now'> {
  const now = () => new Date().getTime();
  const client = () => forgeClient(repo, { run: (cmd, args, cwd) => execRaw(cmd, args, cwd, { timeoutMs: 5_000 }) });
  return {
    now,
    async tip() {
      const at = now();
      if (`refs/heads/${await client().defaultBranch()}` !== ref) throw new Error('not the current default ref');
      const url = gitRepoUrl(repo.forge, new URL(repo.webBase).host, repo.path);
      return { head: readLandingTip(undefined, url, ref), at };
    },
    async pr(number) {
      const at = now();
      return { ...await client().readPr(number, true), at };
    },
  };
}
