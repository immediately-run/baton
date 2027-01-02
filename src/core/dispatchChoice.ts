// S-BTN-482: placement estimates are not admission gates.
export type DispatchOffer = {
  runner: number; arena: string; ticket: string; leg: string; course: string;
  urgency: number; place: number; toEnd: number; ready: number;
  limits: readonly (readonly [string, number])[];
};
const cmp = <T extends number | string | bigint>(a: T, b: T) => a < b ? -1 : a > b ? 1 : 0;
const order = (a: DispatchOffer, b: DispatchOffer) => b.urgency - a.urgency || a.place - b.place
  || a.toEnd - b.toEnd || a.ready - b.ready || cmp(a.ticket, b.ticket) || a.runner - b.runner;

function maximum(offers: readonly DispatchOffer[], room: ReadonlyMap<number, number>, limit: number) {
  const slots = new Map<number, DispatchOffer[][]>();
  const indexes = new Map<DispatchOffer[], number>();
  const edges = new Map<string, DispatchOffer[]>();
  for (const o of offers) {
    if (!room.get(o.runner)) continue;
    if (!slots.has(o.runner)) slots.set(o.runner, Array.from({ length: Math.min(limit, room.get(o.runner)!) }, () => []));
    const list = edges.get(o.ticket) ?? [];
    list.push(o);
    edges.set(o.ticket, list);
  }
  const witness: DispatchOffer[] = [];
  const augment = (ticket: string, seen: Set<DispatchOffer[]>): boolean => {
    for (const o of edges.get(ticket)!) for (const slot of slots.get(o.runner)!) {
      if (seen.has(slot)) continue;
      seen.add(slot);
      const index = indexes.get(slot);
      if (index !== undefined && !augment(witness[index].ticket, seen)) continue;
      if (index === undefined) {
        indexes.set(slot, witness.length);
        witness.push(o);
      } else witness[index] = o;
      return true;
    }
    return false;
  };
  for (const ticket of edges.keys()) {
    if (witness.length >= limit) break;
    augment(ticket, new Set());
  }
  return witness;
}

export function dispatchWitness(offers: readonly DispatchOffer[], room: ReadonlyMap<number, number>, limit: number, fixed?: DispatchOffer) {
  const remaining = new Map(room), spent = new Map<string, number>(), used = new Set<string>();
  const pairs: DispatchOffer[] = [];
  const fits = (o: DispatchOffer) => !used.has(o.ticket) && o.limits.every(([key, n]) => (spent.get(key) ?? 0) < n);
  const add = (o: DispatchOffer) => {
    used.add(o.ticket);
    remaining.set(o.runner, remaining.get(o.runner)! - 1);
    for (const [key] of o.limits) spent.set(key, (spent.get(key) ?? 0) + 1);
    pairs.push(o);
  };
  if (fixed) add(fixed);
  let estimated = false;
  for (let pass = 0; pass < 2 && pairs.length < limit; pass++) {
    const matched = maximum(offers.filter(fits), remaining, limit - pairs.length);
    let rejected = false;
    for (const o of matched.sort(order)) {
      if (fits(o)) add(o);
      else rejected = true;
    }
    if (!rejected) break;
    estimated = true;
  }
  return { pairs, estimated };
}

type Arena = { id: string; weight: number; balance: bigint; occupied: number; last: number };
export function dispatchChoice(offers: readonly DispatchOffer[], arenas: readonly Arena[], room: ReadonlyMap<number, number>, limit: number) {
  if (!offers.length || limit <= 0) return null;
  const urgency = Math.max(...offers.map(o => o.urgency));
  const peers = new Set(offers.filter(o => o.urgency === urgency).map(o => o.arena));
  const ranked = arenas.filter(a => peers.has(a.id)).sort((a, b) => {
    const aw = a.weight || 1, bw = b.weight || 1;
    return Number(b.weight > 0) - Number(a.weight > 0)
      || cmp(b.balance * BigInt(aw), a.balance * BigInt(bw))
      || cmp((a.occupied + 1) * bw, (b.occupied + 1) * aw) || cmp(a.last, b.last) || cmp(a.id, b.id);
  });
  const first = offers.filter(o => o.arena === ranked[0].id).sort(order)[0];
  const alternatives = new Map<number, Set<string>>();
  for (const o of offers) {
    const set = alternatives.get(o.runner) ?? new Set<string>();
    set.add(o.arena);
    alternatives.set(o.runner, set);
  }
  return offers.filter(o => o.ticket === first.ticket).map(o => ({ o, n: dispatchWitness(offers, room, limit, o).pairs.length }))
    .sort((a, b) => b.n - a.n || alternatives.get(a.o.runner)!.size - alternatives.get(b.o.runner)!.size || a.o.runner - b.o.runner)[0].o;
}
