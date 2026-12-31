// R-BTN-380: each unit of reverse flow assigns one occupied place to a ticket.
export const PLACE_UNITS = 1_000_000;
export const MAX_SAMPLE_RUNNERS = 32;
export const MAX_SAMPLE_OFFERS = 1024;
export type Opportunity = {
  runners: { id: number; capacity: number }[];
  // Internal ticket references supplied by the matcher, never accepted on the wire.
  offers: { runner: number; ticket: string; arena: string }[];
  limits: Record<string, number>;
  estimated?: boolean;
};
export type Place = { runner: number; ticket: string; arena: string; sample?: Opportunity };
export type Rate = { arena: string; actual: number; outside: number; target: number };

const EPS = 1e-9;
type Edge = { to: number; back: number; room: number };

class Flow {
  private readonly graph: Edge[][] = [];

  node() { return this.graph.push([]) - 1; }
  edge(from: number, to: number, room: number) {
    this.graph[from].push({ to, room, back: this.graph[to].length });
    this.graph[to].push({ to: from, room: 0, back: this.graph[from].length - 1 });
  }

  // Dinic: level graph followed by blocking flow. The final reachable side
  // of the cut tells progressive filling which arenas share a bottleneck.
  run(source: number, sink: number) {
    let total = 0;
    for (;;) {
      const level = this.graph.map(() => -1);
      level[source] = 0;
      const queue = [source];
      for (let i = 0; i < queue.length; i++) for (const e of this.graph[queue[i]]) {
        if (e.room <= EPS || level[e.to] >= 0) continue;
        level[e.to] = level[queue[i]] + 1;
        queue.push(e.to);
      }
      if (level[sink] < 0) return { total, reachable: new Set(queue) };
      const next = this.graph.map(() => 0);
      const push = (at: number, amount: number): number => {
        if (at === sink) return amount;
        const edges = this.graph[at];
        for (; next[at] < edges.length; next[at]++) {
          const e = edges[next[at]];
          if (e.room <= EPS || level[e.to] !== level[at] + 1) continue;
          const sent = push(e.to, Math.min(amount, e.room));
          if (sent <= EPS) continue;
          e.room -= sent;
          this.graph[e.to][e.back].room += sent;
          return sent;
        }
        return 0;
      };
      for (let sent; (sent = push(source, Infinity)) > EPS;) total += sent;
    }
  }
}

const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const increment = <K>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);

export function occupiedRates(places: readonly Place[], weights: ReadonlyMap<string, number>): Rate[] {
  const actual = new Map<string, number>(), outside = new Map<string, number>();
  const holding = new Map<number, number>(), pinned = new Map<number, number>();
  const pinnedTickets = new Set<string>();
  for (const p of places) {
    increment(actual, p.arena);
    increment(holding, p.runner);
    if (!p.sample) { increment(outside, p.arena); increment(pinned, p.runner); pinnedTickets.add(p.ticket); }
  }
  const coordinated = places.filter(p => p.sample != null);
  if (!coordinated.length) return [...actual].sort(([a], [b]) => compareId(a, b))
    .map(([arena, n]) => ({ arena, actual: n, outside: n, target: n * PLACE_UNITS }));

  const caps = new Map(holding), limits = new Map(actual);
  const offers = new Map<string, { arena: string; runners: Set<number> }>();
  const addOffer = (runner: number, ticket: string, arena: string) => {
    if (pinnedTickets.has(ticket)) return;
    if (!offers.has(ticket)) offers.set(ticket, { arena, runners: new Set() });
    offers.get(ticket)!.runners.add(runner);
  };
  for (const p of coordinated) addOffer(p.runner, p.ticket, p.arena);
  for (const { sample } of coordinated) {
    for (const { id, capacity } of sample!.runners) caps.set(id, Math.max(caps.get(id) ?? 0, capacity));
    for (const [arena, limit] of Object.entries(sample!.limits)) limits.set(arena, Math.max(limits.get(arena) ?? 0, limit));
    for (const { runner, ticket, arena } of sample!.offers) addOffer(runner, ticket, arena);
  }
  const arenas = [...limits.keys()].sort(compareId);
  const fixed = new Map(arenas.map(a => [a, 0]));
  const baseline = (a: string) => outside.get(a) ?? 0;
  const solve = (demand: ReadonlyMap<string, number>) => {
    const flow = new Flow(), source = flow.node(), sink = flow.node();
    const arenaNodes = new Map(arenas.map(a => [a, flow.node()]));
    const runnerNodes = new Map([...caps].map(([id, cap]) => {
      const input = flow.node(), output = flow.node();
      flow.edge(input, output, cap - (pinned.get(id) ?? 0));
      return [id, { input, output }] as const;
    }));
    for (const p of coordinated) {
      const place = flow.node();
      flow.edge(place, sink, 1);
      for (const id of new Set([p.runner, ...p.sample!.runners.map(r => r.id)])) flow.edge(runnerNodes.get(id)!.output, place, 1);
    }
    for (const { arena, runners } of offers.values()) {
      const node = arenaNodes.get(arena);
      if (node == null) continue;
      const ticket = flow.node();
      flow.edge(node, ticket, 1);
      for (const r of runners) if (runnerNodes.has(r)) flow.edge(ticket, runnerNodes.get(r)!.input, 1);
    }
    let requested = 0;
    for (const a of arenas) {
      const n = demand.get(a)!;
      requested += n;
      flow.edge(source, arenaNodes.get(a)!, n);
    }
    const { total, reachable } = flow.run(source, sink);
    return { deficit: requested - total, cut: arenas.filter(a => reachable.has(arenaNodes.get(a)!)) };
  };

  for (const zero of [false, true]) {
    const weight = (a: string) => zero ? 1 : weights.get(a) ?? 0;
    const rising = new Set(arenas.filter(a => (weights.get(a) ? false : true) === zero && limits.get(a)! > baseline(a)));
    const demandAt = (a: string, level: number) => rising.has(a) ? Math.max(0, level * weight(a) - baseline(a)) : fixed.get(a)!;
    while (rising.size) {
      let level = Infinity;
      for (const a of rising) level = Math.min(level, limits.get(a)! / weight(a));
      let bound: string[] = [];
      for (;;) {
        const { deficit, cut } = solve(new Map(arenas.map(a => [a, demandAt(a, level)])));
        if (deficit <= EPS) break;
        // Jump directly to this cut's feasible level. Its capacity is the
        // demand on the source side less the unmet flow, independent of level.
        const peers = cut.filter(a => rising.has(a) && demandAt(a, level) > 0);
        let remaining = peers.reduce((n, a) => n + demandAt(a, level), 0) - deficit;
        if (!peers.length) throw new Error('infeasible frozen occupancy target');
        let w = 0, base = 0;
        for (const a of peers.sort((a, b) => baseline(a) / weight(a) - baseline(b) / weight(b))) {
          if (w && (remaining + base) / w <= baseline(a) / weight(a)) break;
          w += weight(a);
          base += baseline(a);
        }
        remaining = Math.max(0, remaining);
        level = Math.max(0, (remaining + base) / w);
        bound = peers.filter(a => level * weight(a) >= baseline(a) - EPS);
      }
      for (const a of rising) if (level * weight(a) >= limits.get(a)! - EPS) bound.push(a);
      if (!bound.length) throw new Error('occupancy flow did not identify a bottleneck');
      for (const a of bound) { fixed.set(a, demandAt(a, level)); rising.delete(a); }
    }
  }

  const rates = arenas.map(arena => {
    const scaled = (baseline(arena) + fixed.get(arena)!) * PLACE_UNITS;
    const target = Math.floor(scaled + EPS);
    return { arena, actual: actual.get(arena) ?? 0, outside: baseline(arena), target, remainder: scaled - target };
  });
  const left = places.length * PLACE_UNITS - rates.reduce((n, r) => n + r.target, 0);
  if (left < 0 || left > rates.length) throw new Error('occupancy target does not conserve places');
  for (const r of [...rates].sort((a, b) => b.remainder - a.remainder || compareId(a.arena, b.arena)).slice(0, left)) r.target++;
  return rates.map(({ arena, actual, outside, target }) => ({ arena, actual, outside, target }));
}
