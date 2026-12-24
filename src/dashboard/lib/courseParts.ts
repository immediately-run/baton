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
