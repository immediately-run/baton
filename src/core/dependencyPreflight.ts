// B-704 / S-BTN-241: advisory Markdown filing checks over an authorized proposal and the
// accepted boards. No observation is reserved and no result is an input to a board post.
import { dependencyLoops } from './board';
import { BOARDS_MAX, dependencyRepository, lacksDependencyConsent, prerequisitePosition, qualifyDependency, wholeTicketDoneWaits, type Sql } from './dependencies';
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
  const graph = new Map<string, string[]>();
  let edgeCount = 0;
  let additionsOnly = true;
  for (const [ticket, row] of proposals) {
    const repo = repositoryOf(ticket);
    const current = position(ticket);
    if (current) additionsOnly = false;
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
    if (!current?.closed_as) {
      graph.set(ticket, [...edges]);
      edgeCount += edges.size;
    }
  }

  // Follow only reachable, readable live rows. Consent admits the submitted reference,
  // not a read of arbitrary downstream edges in a private board.
  const boards = new Set(proposal.arenas.map((a) => a.repository));
  const visited = new Set(graph.keys());
  let complete = true;
  walk: for (const [ticket, edges] of graph) {
    const source = repositoryOf(ticket);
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
      if (!registered(repo) || position(id)?.closed_as) continue;
      const row = sql<{ depends_on: string; depends_at: string }>('SELECT depends_on, depends_at FROM tickets WHERE id = ?', id)[0];
      if (!row) continue;
      const deps = [...new Set([
        ...(JSON.parse(row.depends_on) as string[]),
        ...wholeTicketDoneWaits(JSON.parse(row.depends_at) as PostedDependency[]),
      ].map((d) => qualifyDependency(repo, d)))];
      if ((edgeCount += deps.length) > MAX_EDGES) { complete = false; break walk; }
      graph.set(id, deps);
    }
  }
  // Do not mistake a truncated graph for a clean one or return a witness using an
  // unconsented stored edge between two proposal nodes.
  const readableGraph = new Map([...graph].map(([id, edges]) => [id, edges.filter((d) => graph.has(d) && visible(repositoryOf(id), repositoryOf(d)))]));
  const cycle = dependencyLoops(readableGraph).next().value ?? null;
  const split = references.some((r) => r.proposed);
  const unresolved = references.some((r) => !r.proposed);
  const filing_order = complete && !cycle && !unresolved && additionsOnly && split ? orderAdditions(proposals, graph) : null;
  return { status: cycle || unresolved ? 'blocked' : !complete ? 'unavailable' : split ? 'split-required' : 'clear',
    heads, references, cycle, graph_complete: complete, filing_order };
}

/** Each stage is publishable after the previous stage is accepted, not after it closes. */
function orderAdditions(proposals: ReadonlyMap<string, unknown>, graph: ReadonlyMap<string, string[]>): string[][] {
  const remaining = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const id of proposals.keys()) {
    const targets = (graph.get(id) ?? []).filter((d) => proposals.has(d));
    remaining.set(id, targets.length);
    for (const target of targets) {
      const waiting = dependents.get(target) ?? [];
      waiting.push(id);
      dependents.set(target, waiting);
    }
  }
  let ready = [...remaining.keys()].filter((id) => remaining.get(id) === 0);
  const stages: string[][] = [];
  while (ready.length) {
    stages.push(ready.sort());
    const next: string[] = [];
    for (const id of ready) for (const dependent of dependents.get(id) ?? []) {
      const n = remaining.get(dependent)! - 1;
      remaining.set(dependent, n);
      if (n === 0) next.push(dependent);
    }
    ready = next;
  }
  return stages;
}
