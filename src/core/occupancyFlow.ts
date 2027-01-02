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

type Edge = { to: number; back: number; room: bigint };

class Flow {
  private readonly graph: Edge[][] = [];

  node() { return this.graph.push([]) - 1; }
  edge(from: number, to: number, room: bigint) {
    this.graph[from].push({ to, room, back: this.graph[to].length });
    this.graph[to].push({ to: from, room: 0n, back: this.graph[from].length - 1 });
  }

  // Dinic: level graph followed by blocking flow. The final reachable side
  // of the cut tells progressive filling which arenas share a bottleneck.
  run(source: number, sink: number, requested: bigint) {
    let total = 0n;
    for (;;) {
      const level = this.graph.map(() => -1);
      level[source] = 0;
      const queue = [source];
      for (let i = 0; i < queue.length; i++) for (const e of this.graph[queue[i]]) {
        if (e.room <= 0n || level[e.to] >= 0) continue;
        level[e.to] = level[queue[i]] + 1;
        queue.push(e.to);
      }
      if (level[sink] < 0) return { total, reachable: new Set(queue) };
      const next = this.graph.map(() => 0);
      const push = (at: number, amount: bigint): bigint => {
        if (at === sink) return amount;
        const edges = this.graph[at];
        for (; next[at] < edges.length; next[at]++) {
          const e = edges[next[at]];
          if (e.room <= 0n || level[e.to] !== level[at] + 1) continue;
          const sent = push(e.to, amount < e.room ? amount : e.room);
          if (sent === 0n) continue;
          e.room -= sent;
          this.graph[e.to][e.back].room += sent;
          return sent;
        }
        return 0n;
      };
      for (let sent; (sent = push(source, requested)) > 0n;) total += sent;
    }
  }
}

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b];
  return a;
}
const cmp = (a: bigint, b: bigint) => a < b ? -1 : a > b ? 1 : 0;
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
  // Use integer flow in a shared rational unit. Cut capacities are exact,
  // including previously frozen demands, so ties survive rate quantization.
  const fixed = new Map(arenas.map(a => [a, 0n]));
  let unit = 1n;
  const baseline = (a: string) => BigInt(outside.get(a) ?? 0);
  const solve = (demand: ReadonlyMap<string, bigint>, scale: bigint) => {
    const flow = new Flow(), source = flow.node(), sink = flow.node();
    const arenaNodes = new Map(arenas.map(a => [a, flow.node()]));
    const runnerNodes = new Map([...caps].map(([id, cap]) => {
      const input = flow.node(), output = flow.node();
      flow.edge(input, output, BigInt(cap - (pinned.get(id) ?? 0)) * scale);
      return [id, { input, output }] as const;
    }));
    for (const p of coordinated) {
      const place = flow.node();
      flow.edge(place, sink, scale);
      for (const id of new Set([p.runner, ...p.sample!.runners.map(r => r.id)])) flow.edge(runnerNodes.get(id)!.output, place, scale);
    }
    for (const { arena, runners } of offers.values()) {
      const node = arenaNodes.get(arena);
      if (node == null) continue;
      const ticket = flow.node();
      flow.edge(node, ticket, scale);
      for (const r of runners) if (runnerNodes.has(r)) flow.edge(ticket, runnerNodes.get(r)!.input, scale);
    }
    let requested = 0n;
    for (const a of arenas) {
      const n = demand.get(a)!;
      requested += n;
      flow.edge(source, arenaNodes.get(a)!, n);
    }
    const { total, reachable } = flow.run(source, sink, requested);
    return { deficit: requested - total, cut: arenas.filter(a => reachable.has(arenaNodes.get(a)!)) };
  };

  for (const zero of [false, true]) {
    const weight = (a: string) => BigInt(zero ? 1 : weights.get(a) ?? 0);
    const limit = (a: string) => BigInt(limits.get(a)!);
    const rising = new Set(arenas.filter(a => ((weights.get(a) ?? 0) === 0) === zero && limit(a) > baseline(a)));
    while (rising.size) {
      let num = 0n, den = 0n;
      for (const a of rising) if (!den || limit(a) * den < num * weight(a)) {
        num = limit(a); den = weight(a);
      }
      let bound: string[] = [];
      let scale: bigint, demand: Map<string, bigint>;
      for (;;) {
        const g = gcd(num, den);
        num /= g; den /= g;
        scale = (unit / gcd(unit, den)) * den;
        demand = new Map(arenas.map(a => {
          const n = rising.has(a) ? (num * weight(a) - baseline(a) * den) * (scale / den)
            : fixed.get(a)! * (scale / unit);
          return [a, n > 0n ? n : 0n];
        }));
        const { deficit, cut } = solve(demand, scale);
        if (deficit === 0n) break;
        // Jump directly to this cut's feasible level. Its capacity is the
        // demand on the source side less the unmet flow, independent of level.
        const peers = cut.filter(a => rising.has(a) && demand.get(a)! > 0n);
        if (!peers.length) throw new Error('infeasible frozen occupancy target');
        const remaining = peers.reduce((n, a) => n + demand.get(a)!, 0n) - deficit;
        let w = 0n, base = 0n;
        peers.sort((a, b) => cmp(baseline(a) * weight(b), baseline(b) * weight(a)));
        for (const a of peers) {
          if (w && (remaining + base) * weight(a) <= baseline(a) * w * scale) break;
          w += weight(a);
          base += baseline(a) * scale;
        }
        num = remaining + base;
        den = w * scale;
        bound = peers.filter(a => num * weight(a) >= baseline(a) * den);
      }
      for (const a of rising) if (num * weight(a) >= limit(a) * den) bound.push(a);
      if (!bound.length) throw new Error('occupancy flow did not identify a bottleneck');
      for (const a of arenas) fixed.set(a, fixed.get(a)! * (scale / unit));
      unit = scale;
      for (const a of bound) { fixed.set(a, demand.get(a)!); rising.delete(a); }
    }
  }

  const rates = arenas.map(arena => {
    const scaled = (baseline(arena) * unit + fixed.get(arena)!) * BigInt(PLACE_UNITS);
    return { arena, actual: actual.get(arena) ?? 0, outside: Number(baseline(arena)),
      target: Number(scaled / unit), remainder: scaled % unit };
  });
  const left = places.length * PLACE_UNITS - rates.reduce((n, r) => n + r.target, 0);
  if (left < 0 || left > rates.length) throw new Error('occupancy target does not conserve places');
  for (const r of [...rates].sort((a, b) => cmp(b.remainder, a.remainder) || compareId(a.arena, b.arena)).slice(0, left)) r.target++;
  return rates.map(({ arena, actual, outside, target }) => ({ arena, actual, outside, target }));
}
