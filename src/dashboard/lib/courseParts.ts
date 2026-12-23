export interface CourseLeg {
  leg: string;
  from: string[];
  to: string[];
  drawnAs?: 'forward' | 'check';
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const names = (v: unknown): string[] => typeof v === 'string' ? [v] : Array.isArray(v)
  ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : [];

/** Read the display fields of an opaque course file without assuming it passed validation. */
export function courseParts(file: unknown) {
  const f = isObj(file) ? file : {};
  const stations = new Set(isObj(f.stations) ? Object.keys(f.stations) : []);
  const legs = isObj(f.legs) ? Object.entries(f.legs).map(([leg, value]): CourseLeg => {
    const def = isObj(value) ? value : {};
    const drawnAs = def.drawn_as === 'forward' || def.drawn_as === 'check' ? def.drawn_as : undefined;
    return { leg, from: names(def.from), to: names(def.to), drawnAs };
  }) : [];
  // A station only a leg names is still a station of the drawing.
  for (const l of legs) for (const s of [...l.from, ...l.to]) stations.add(s);
  const start = typeof f.start === 'string' && stations.has(f.start) ? f.start : stations.values().next().value ?? null;
  return { start, end: new Set(names(f.end)), stations: [...stations], legs };
}

export function stationRanks(
  { start, stations, legs }: ReturnType<typeof courseParts>,
  { includeCheckOutcomes = false } = {},
) {
  const out = new Map(stations.map((id) => [id, new Set<string>()]));
  for (const leg of legs) if (includeCheckOutcomes || leg.drawnAs !== 'check') {
    for (const from of leg.from) for (const to of leg.to) if (from !== to) out.get(from)!.add(to);
  }

  // DFS in file order; discard edges to ancestors. Reverse finish order is then topological
  // for the reachable DAG, so one pass computes the longest paths from the entry.
  const open = new Set<string>();
  const finished = new Set<string>();
  const order: string[] = [];
  if (start !== null) {
    open.add(start);
    const stack = [{ id: start, next: out.get(start)!.values() }];
    while (stack.length) {
      const { id, next } = stack[stack.length - 1];
      const step = next.next();
      if (step.done) {
        stack.pop();
        open.delete(id);
        finished.add(id);
        order.push(id);
      } else if (open.has(step.value)) {
        out.get(id)!.delete(step.value);
      } else if (!finished.has(step.value)) {
        open.add(step.value);
        stack.push({ id: step.value, next: out.get(step.value)!.values() });
      }
    }
  }

  const ranks = new Map<string, number>();
  if (start !== null) ranks.set(start, 0);
  let last = -1;
  for (const from of order.reverse()) {
    const rank = ranks.get(from)!;
    last = Math.max(last, rank);
    for (const to of out.get(from)!) ranks.set(to, Math.max(ranks.get(to) ?? 0, rank + 1));
  }
  for (const id of stations) if (!ranks.has(id)) ranks.set(id, ++last);
  return ranks;
}
