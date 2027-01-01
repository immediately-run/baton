// B-704 / S-BTN-241: advisory Markdown filing checks over an authorized proposal and the
// accepted boards. No observation is reserved and no result is an input to a board post.
import { dependencyLoops } from './board';
import { BOARDS_MAX, dependencyRepository, lacksDependencyConsent, prerequisitePosition, qualifyDependency, type Sql } from './dependencies';
import { qualify, repositoryOf, type DependencyProposal } from './validate';
import type { PostedDependency } from './ticketRequirement';

type Reference = {
  ticket: string;
  target: string;
  field: 'depends_on' | 'waits_for';
  issue: 'unpublished' | 'not-visible' | 'withdrawn';
  proposed?: true;
};

const MAX_NODES = 2000;
const MAX_EDGES = 10_000;
const MAX_STAGE_CHECKS = 1000;

export function dependencyPreflight(sql: Sql, proposal: DependencyProposal, canRead: (repo: string) => boolean) {
  const heads = proposal.arenas.map(({ repository, sha, base }) => ({ repository, sha, base,
    accepted: sql<{ sha: string | null }>('SELECT sha FROM board_head WHERE repository_id = ?', repository)[0]?.sha ?? null,
  }));
  const stale = heads.filter((h) => h.base !== h.accepted).map((h) => h.repository);
  if (stale.length) return { status: 'stale-head' as const, heads, stale };

  const proposals = new Map(proposal.arenas.flatMap(({ repository, tickets }) => tickets.map((t) => [qualify(repository, t.id), t] as const)));
  const positions = new Map<string, ReturnType<typeof prerequisitePosition>>();
  const position = (id: string) => {
    if (!positions.has(id)) positions.set(id, prerequisitePosition(sql, id));
    return positions.get(id);
  };
  const permissions = new Map<string, boolean>();
  const visible = (source: string, target: string) => {
    if (source === target) return true;
    const key = `${source}:${target}`;
    if (!permissions.has(key)) permissions.set(key, !lacksDependencyConsent(sql, target, source));
    return permissions.get(key)!;
  };
  const registrations = new Map<string, boolean>();
  const registered = (repo: string) => {
    if (!registrations.has(repo)) registrations.set(repo, dependencyRepository(sql, repo) !== undefined);
    return registrations.get(repo)!;
  };
  const references: Reference[] = [];
  const updates = new Map<string, string[]>();
  for (const [ticket, row] of proposals) {
    const repo = repositoryOf(ticket);
    const edges = new Set<string>();
    for (const field of ['depends_on', 'waits_for'] as const) {
      for (const target of new Set(row[field].map((id) => qualifyDependency(repo, id)))) {
        const targetRepo = repositoryOf(target);
        // Check admission before looking up presence or closure on the target board.
        if (!visible(repo, targetRepo)) {
          references.push({ ticket, target, field, issue: 'not-visible' });
          continue;
        }
        const accepted = registered(targetRepo) ? position(target) : undefined;
        if (accepted?.closed_as === 'withdrawn') references.push({ ticket, target, field, issue: 'withdrawn' });
        else if (!accepted && (repo !== targetRepo || !proposals.has(target))) {
          references.push({ ticket, target, field, issue: 'unpublished', ...(proposals.has(target) ? { proposed: true } : {}) });
        }
        if (!accepted?.closed_as && (accepted || proposals.has(target))) edges.add(target);
      }
    }
    if (!position(ticket)?.closed_as) updates.set(ticket, [...edges]);
  }

  // Follow both retained and proposed edges: a post replacing one arena's rows must
  // coexist with the other arenas' retained rows until their own posts are accepted.
  const boards = new Set(proposal.arenas.map((a) => a.repository));
  const visited = new Set(updates.keys());
  const pending = [...visited];
  const retained = new Map<string, string[]>();
  let edgeCount = 0;
  let complete = true;
  walk: for (const ticket of pending) {
    const source = repositoryOf(ticket);
    const row = position(ticket) && sql<{ depends_on: string; depends_at: string }>(
      'SELECT depends_on, depends_at FROM tickets WHERE id = ?', ticket)[0];
    const prior = row ? [...new Set([
      ...(JSON.parse(row.depends_on) as string[]),
      ...(JSON.parse(row.depends_at) as PostedDependency[]).filter((d) => 'done' in d).map((d) => d.ticket),
    ].map((d) => qualifyDependency(source, d)))] : [];
    const edges = [...prior, ...(updates.get(ticket) ?? [])];
    if ((edgeCount += edges.length) > MAX_EDGES) { complete = false; break; }
    if (row) retained.set(ticket, prior.filter((d) => visible(source, repositoryOf(d))));
    for (const id of edges) {
      const repo = repositoryOf(id);
      if (!visible(source, repo)) { complete = false; continue; }
      if (visited.has(id)) continue;
      if (visited.size >= MAX_NODES || (!boards.has(repo) && boards.size >= BOARDS_MAX)) {
        complete = false;
        break walk;
      }
      visited.add(id);
      boards.add(repo);
      if (!canRead(repo)) { complete = false; continue; }
      if (registered(repo) && position(id)?.closed_as === null) pending.push(id);
    }
  }
  const cycle = dependencyLoops(new Map([...retained, ...updates])).next().value ?? null;
  const unresolved = references.some((r) => !r.proposed);
  const plan = complete && !cycle && !unresolved ? publicationPlan(retained, updates) : null;
  const split = references.some((r) => r.proposed) || !plan || plan.split;
  return { status: cycle || unresolved ? 'blocked' : !complete ? 'unavailable' : split ? 'split-required' : 'clear',
    heads, references, cycle, graph_complete: complete, filing_order: plan && (split || plan.stages.length > 1) ? plan.stages : null };
}

/** Prove each stage against the board state it would actually see. This bounded greedy
 * search prefers whole arenas and never advertises an order it did not verify. */
function publicationPlan(retained: ReadonlyMap<string, string[]>, updates: ReadonlyMap<string, string[]>) {
  const graph = new Map(retained);
  const remaining = new Map<string, string[]>();
  for (const id of [...updates.keys()].sort()) {
    const repo = repositoryOf(id);
    const group = remaining.get(repo) ?? [];
    group.push(id);
    remaining.set(repo, group);
  }
  let checks = 0;
  let split = false;
  const stages: string[][] = [];
  const tryStage = (ids: string[]) => {
    if (++checks > MAX_STAGE_CHECKS) return false;
    const batch = new Set(ids);
    if (ids.some((id) => updates.get(id)!.some((d) => !graph.has(d) && !batch.has(d)))) return false;
    const candidate = new Map(graph);
    for (const id of ids) candidate.set(id, updates.get(id)!);
    if (dependencyLoops(candidate).next().value) return false;
    for (const id of ids) graph.set(id, updates.get(id)!);
    const repo = repositoryOf(ids[0]);
    const left = remaining.get(repo)!.filter((id) => !batch.has(id));
    if (left.length) remaining.set(repo, left);
    else remaining.delete(repo);
    stages.push(ids);
    return true;
  };
  while (remaining.size && checks < MAX_STAGE_CHECKS) {
    const groups = [...remaining.values()];
    if (groups.some(tryStage)) continue;
    if (!groups.some((ids) => ids.length > 1 && ids.some((id) => tryStage([id])))) {
      return null;
    }
    split = true;
  }
  return remaining.size ? null : { stages, split };
}
