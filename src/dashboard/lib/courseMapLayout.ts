// S-BTN-458: pure pixel layout for the ranked course map. Positions of nodes are centres;
// tag positions are top-left corners. Names are only keys and text, never path data.
import { courseParts, type CourseLeg } from './courseParts';

export const STATION_BOX = { width: 168, height: 48 };
export const CHIP_BOX = { width: 116, height: 38 };
const RANK_PITCH = 136;
const TAG_HEIGHT = 21;
const TAG_PITCH = TAG_HEIGHT + 3;
const TAG_MAX_WIDTH = 190;
const TAG_GAP = 10;
const MARGIN = 32;
const COLUMN_PITCH = STATION_BOX.width + TAG_GAP + TAG_MAX_WIDTH + 24;
const CHIP_PITCH = CHIP_BOX.width + 16;
const CLEARANCE = 8;

interface Point { x: number; y: number }
interface Box extends Point { width: number; height: number }
export interface MapStation extends Point { id: string; rank: number; terminal: boolean; start: boolean }
export interface MapChip extends Point { leg: string }
export interface MapEdge { leg: string; path: string; intoStation: boolean }
type Tag = { station: string; leg: string } & ({ kind: 'check' } | { kind: 'rework'; target: string });
export type MapTag = Tag & Box;
export interface CourseMapLayout {
  stations: MapStation[];
  chips: MapChip[];
  edges: MapEdge[];
  tags: MapTag[];
  unplaced: string[];
  width: number;
  height: number;
}

export function stationRanks({ start, stations, legs }: ReturnType<typeof courseParts>) {
  const out = new Map(stations.map((id) => [id, new Set<string>()]));
  for (const leg of legs) if (leg.drawnAs !== 'check') {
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

export function placeLegs(legs: CourseLeg[], ranks: Map<string, number>) {
  const tags = new Map<string, Tag[]>();
  const forward: { leg: string; from: string[]; to: string[]; rank: number }[] = [];
  const unplaced: string[] = [];
  const addTag = (tag: Tag) => {
    const list = tags.get(tag.station) ?? [];
    list.push(tag);
    tags.set(tag.station, list);
  };
  for (const { leg, from, to, drawnAs } of legs) {
    if (!from.length || !to.length) {
      unplaced.push(leg);
      continue;
    }
    const sources = from.filter((id) => to.some((target) => ranks.get(id)! < ranks.get(target)!));
    if (drawnAs === 'check' || (drawnAs === undefined && !sources.length && from.every(id => to.includes(id)))) {
      for (const station of from) addTag({ station, leg, kind: 'check' });
      continue;
    }
    const targets = to.filter((target) => sources.some((id) => ranks.get(id)! < ranks.get(target)!));
    const rank = (sources.length ? sources : from).reduce((max, id) => Math.max(max, ranks.get(id)!), 0);
    if (sources.length || drawnAs === 'forward') forward.push({ leg, from: sources, to: targets, rank });
    for (const station of from) for (const target of to) {
      if (!sources.length && !drawnAs && station === target) addTag({ station, leg, kind: 'check' });
      if (station !== target && ranks.get(target)! <= ranks.get(station)!) addTag({ station, leg, kind: 'rework', target });
    }
  }
  return { forward, tags, unplaced };
}

const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

function orderRows(ranks: Map<string, number>, ids: string[], forward: ReturnType<typeof placeLegs>['forward']) {
  const rows: string[][] = [];
  const fileOrder = new Map(ids.map((id, i) => [id, i]));
  for (const id of ids) (rows[ranks.get(id)!] ??= []).push(id);
  const parents = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const { from, to } of forward) for (const target of to) for (const id of from) {
    if (ranks.get(id)! < ranks.get(target)!) parents.get(target)!.add(id);
  }
  // Parents are in earlier rows. Publish each row's new positions before scoring the next.
  for (let sweep = 0; sweep < 2; sweep++) {
    const positions = new Map(rows.flatMap((row) => row.map((id, i) => [id, i - (row.length - 1) / 2] as const)));
    for (const row of rows) {
      const scored = row.map((id) => {
        const xs = [...parents.get(id)!].map((p) => positions.get(p)!);
        return { id, score: xs.length ? mean(xs) : positions.get(id)! };
      });
      scored.sort((a, b) => a.score - b.score || fileOrder.get(a.id)! - fileOrder.get(b.id)!);
      scored.forEach(({ id }, i) => {
        row[i] = id;
        positions.set(id, i - (row.length - 1) / 2);
      });
    }
  }
  return rows;
}

const xy = ({ x, y }: Point) => `${x} ${y}`;
const vertical = (a: Point, b: Point) => `C${a.x} ${(a.y + b.y) / 2} ${b.x} ${(a.y + b.y) / 2} ${xy(b)}`;
const horizontal = (a: Point, b: Point) => `C${(a.x + b.x) / 2} ${a.y} ${(a.x + b.x) / 2} ${b.y} ${xy(b)}`;
const hv = (a: Point, b: Point) => `C${b.x} ${a.y} ${b.x} ${a.y} ${xy(b)}`;
const vh = (a: Point, b: Point) => `C${a.x} ${b.y} ${a.x} ${b.y} ${xy(b)}`;

interface RoutingBox extends Box { rank: number; bottom: number }

function edgeRoute(source: RoutingBox, target: RoutingBox, boxes: Box[], width: number): string {
  const down = target.y > source.y ? 1 : -1;
  const a = { x: source.x, y: source.y + down * source.height / 2 };
  const b = { x: target.x, y: target.y - down * target.height / 2 };
  const sideA = { x: source.x + Math.sign(target.x - source.x) * source.width / 2, y: source.y };
  const sideB = { x: target.x + Math.sign(source.x - target.x) * target.width / 2, y: target.y };
  // The cubic's control points are inside its anchor rectangle. Test that rectangle
  // conservatively, including the other chips and tag columns, before drawing directly.
  const clear = (p: Point, q: Point) => !boxes.some((box) => box !== source && box !== target
    && Math.min(p.x, q.x) < box.x + box.width / 2 && Math.max(p.x, q.x) > box.x - box.width / 2
    && Math.min(p.y, q.y) < box.y + box.height / 2 && Math.max(p.y, q.y) > box.y - box.height / 2);
  const adjacent = Math.abs(target.rank - source.rank) === 0.5;
  if (adjacent) {
    if (clear(a, b)) return `M${xy(a)} ${vertical(a, b)}`;
    if (b.x > source.x + source.width / 2 || b.x < source.x - source.width / 2) {
      if (clear(sideA, b)) return `M${xy(sideA)} ${hv(sideA, b)}`;
    }
    if (a.x > target.x + target.width / 2 || a.x < target.x - target.width / 2) {
      if (clear(a, sideB)) return `M${xy(a)} ${vh(a, sideB)}`;
    }
    if (Math.abs(source.x - target.x) > (source.width + target.width) / 2 && clear(sideA, sideB)) {
      return `M${xy(sideA)} ${horizontal(sideA, sideB)}`;
    }
  }
  const exit = { x: a.x, y: down > 0 ? source.bottom : a.y };
  const entry = { x: b.x, y: down > 0 ? b.y : target.bottom };
  const start = `M${xy(a)}${a.y === exit.y ? '' : ` L${xy(exit)}`}`;
  const end = b.y === entry.y ? '' : ` L${xy(b)}`;
  // If a direct curve is blocked, use the whole clear strip between adjacent bands.
  // The straight extensions stay in the station's column alongside any tag stack.
  if (adjacent) return `${start} ${vertical(exit, entry)}${end}`;

  // Longer edges use those same strips to reach the nearer margin.
  const side = source.x + target.x <= width ? MARGIN / 2 : width - MARGIN / 2;
  const from = { x: side, y: exit.y + down * CLEARANCE };
  const to = { x: side, y: entry.y - down * CLEARANCE };
  return `${start} ${vh(exit, from)} L${xy(to)} ${hv(to, entry)}${end}`;
}

export function courseMapLayout(file: unknown): CourseMapLayout {
  const parts = courseParts(file);
  const ranks = stationRanks(parts);
  const { forward, tags: byStation, unplaced } = placeLegs(parts.legs, ranks);
  const rows = orderRows(ranks, parts.stations, forward);
  const byRank = new Map<number, typeof forward>();
  for (const leg of forward) {
    const list = byRank.get(leg.rank) ?? [];
    list.push(leg);
    byRank.set(leg.rank, list);
  }
  const stationWidth = rows.reduce((w, row) => Math.max(w,
    (row.length - 1) * COLUMN_PITCH + STATION_BOX.width + 2 * (MARGIN + TAG_GAP + TAG_MAX_WIDTH)), 0);
  const chipWidth = [...byRank.values()].reduce((w, list) => Math.max(w, list.length * CHIP_PITCH + MARGIN * 2), 0);
  const width = Math.max(740, stationWidth, chipWidth);
  const stations: MapStation[] = [];
  const chips: MapChip[] = [];
  const tags: MapTag[] = [];
  const stationBoxes = new Map<string, RoutingBox>();
  const chipBoxes = new Map<string, RoutingBox>();
  const chipY: number[] = [];
  let y = 48;
  let bottom = 0;
  rows.forEach((row, rank) => {
    const top = y - STATION_BOX.height / 2;
    const bandBottom = row.reduce((b, id) => Math.max(b, top + (byStation.get(id)?.length ?? 0) * TAG_PITCH - 3), y + STATION_BOX.height / 2);
    const halfY = Math.max(y + RANK_PITCH / 2, bandBottom + CHIP_BOX.height / 2 + CLEARANCE * 2);
    row.forEach((id, i) => {
      const x = width / 2 + (i - (row.length - 1) / 2) * COLUMN_PITCH;
      stations.push({ id, rank, x, y, terminal: parts.end.has(id), start: id === parts.start });
      stationBoxes.set(id, { ...STATION_BOX, x, y, rank, bottom: bandBottom });
      const right = x - STATION_BOX.width / 2 - TAG_GAP;
      const tagWidth = Math.min(TAG_MAX_WIDTH, right - MARGIN);
      (byStation.get(id) ?? []).forEach((tag, j) => tags.push({ ...tag, x: right - tagWidth, y: top + j * TAG_PITCH, width: tagWidth, height: TAG_HEIGHT }));
    });
    chipY[rank] = halfY;
    bottom = bandBottom;
    y = halfY + RANK_PITCH / 2;
  });

  for (const [rank, list] of byRank) {
    const ordered = list.map((leg, i) => {
      const xs = [...leg.from, ...leg.to].map((id) => stationBoxes.get(id)!.x);
      return { leg: leg.leg, i, x: xs.length ? mean(xs) : width / 2 };
    }).sort((a, b) => a.x - b.x || a.i - b.i);
    let minX = MARGIN + CHIP_BOX.width / 2;
    ordered.forEach(({ leg, x }, i) => {
      const maxX = width - MARGIN - CHIP_BOX.width / 2 - CHIP_PITCH * (ordered.length - i - 1);
      x = Math.max(minX, Math.min(x, maxX));
      const y = chipY[rank];
      chips.push({ leg, x, y });
      chipBoxes.set(leg, { ...CHIP_BOX, x, y, rank: rank + 0.5, bottom: y + CHIP_BOX.height / 2 });
      minX = x + CHIP_PITCH;
      bottom = Math.max(bottom, y + CHIP_BOX.height / 2);
    });
  }

  const boxes = [...stationBoxes.values(), ...chipBoxes.values(), ...tags.map((tag) => ({
    ...tag, x: tag.x + tag.width / 2, y: tag.y + tag.height / 2,
  }))];
  const edges = forward.flatMap(({ leg, from, to }) => {
    const chip = chipBoxes.get(leg)!;
    return [
      ...from.map((id) => ({ leg, intoStation: false, path: edgeRoute(stationBoxes.get(id)!, chip, boxes, width) })),
      ...to.map((id) => ({ leg, intoStation: true, path: edgeRoute(chip, stationBoxes.get(id)!, boxes, width) })),
    ];
  });
  return { stations, chips, edges, tags, unplaced, width, height: bottom + 26 };
}
