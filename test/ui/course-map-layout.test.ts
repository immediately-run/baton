// S-BTN-458: pure ranked map model, independent of the renderer.
import { describe, expect, it } from 'vitest';
import { CHIP_BOX, STATION_BOX, courseMapLayout } from '../../src/dashboard/lib/courseMapLayout';
import { rankedCourse } from '../fixtures/ranked-course';

const ranksOf = (map: ReturnType<typeof courseMapLayout>) => map.stations.map(({ id, rank }) => [id, rank]);

describe('S-BTN-458: ranked course map', () => {
  it('draws a one-column course with the design coordinates and terminal flags', () => {
    const map = courseMapLayout({ start: 'sprig', end: ['pome'], stations: { pome: {}, sprig: {}, bud: {} }, legs: {
      germinate: { from: 'sprig', to: 'bud' }, ripen: { from: ['bud'], to: ['pome'] },
    } });
    expect(map.stations).toEqual([
      { id: 'sprig', rank: 0, x: 370, y: 48, start: true, terminal: false },
      { id: 'bud', rank: 1, x: 370, y: 184, start: false, terminal: false },
      { id: 'pome', rank: 2, x: 370, y: 320, start: false, terminal: true },
    ]);
    expect(map.chips).toEqual([{ leg: 'germinate', x: 370, y: 116 }, { leg: 'ripen', x: 370, y: 252 }]);
    expect(map.edges.slice(0, 2)).toEqual([
      { leg: 'germinate', path: 'M370 72 C370 84.5 370 84.5 370 97', intoStation: false },
      { leg: 'germinate', path: 'M370 135 C370 147.5 370 147.5 370 160', intoStation: true },
    ]);
    expect([map.width, map.height]).toEqual([740, 370]);
  });

  it('makes one chip per fork or join and orders tied stations by file order', () => {
    const map = courseMapLayout({ stations: { sprig: {}, petal: {}, bud: {}, pome: {} }, legs: {
      branch: { from: 'sprig', to: ['bud', 'petal'] }, graft: { from: ['petal', 'bud'], to: 'pome' },
    } });
    expect(ranksOf(map)).toEqual([['sprig', 0], ['petal', 1], ['bud', 1], ['pome', 2]]);
    expect(map.chips.map(({ leg }) => leg)).toEqual(['branch', 'graft']);
    expect(map.edges.map(({ leg, intoStation }) => [leg, intoStation])).toEqual([
      ['branch', false], ['branch', true], ['branch', true], ['graft', false], ['graft', false], ['graft', true],
    ]);
  });

  it('propagates parent ordering through all ranks, not just the first two reordered rows', () => {
    const map = courseMapLayout({ stations: {
      sprig: {}, petal: {}, bud: {}, pome: {}, cone: {}, pip: {}, scale: {}, seedling: {}, pollen: {},
    }, legs: {
      branch: { from: 'sprig', to: ['bud', 'petal'] },
      harden: { from: 'bud', to: 'pome' }, shed: { from: 'petal', to: 'cone' },
      ripen: { from: 'pome', to: 'pip' }, open: { from: 'cone', to: 'scale' },
      sow: { from: 'pip', to: 'seedling' }, scatter: { from: 'scale', to: 'pollen' },
    } });
    expect(ranksOf(map)).toEqual([
      ['sprig', 0], ['petal', 1], ['bud', 1], ['cone', 2], ['pome', 2],
      ['scale', 3], ['pip', 3], ['pollen', 4], ['seedling', 4],
    ]);
  });

  it('ignores hinted checks in ranking and makes inferred checks from stay pairs', () => {
    const map = courseMapLayout({ start: 'sprig', legs: {
      grow: { from: 'sprig', to: ['petal', 'bud'] },
      inspect: { drawn_as: 'check', from: ['petal', 'bud'], to: ['petal', 'bud'] },
      sniff: { from: 'bud', to: 'bud' },
    } });
    expect(ranksOf(map)).toEqual([['sprig', 0], ['petal', 1], ['bud', 1]]);
    expect(map.chips.map(({ leg }) => leg)).toEqual(['grow']);
    expect(map.tags.map(({ station, leg, kind }) => [station, leg, kind])).toEqual([
      ['petal', 'inspect', 'check'], ['bud', 'inspect', 'check'], ['bud', 'sniff', 'check'],
    ]);
  });

  it('draws rework tags at two later sources, drops stays, and leaves reconcile unplaced', () => {
    const map = courseMapLayout({ start: 'sprig', legs: {
      grow: { from: ['sprig', 'cone', 'pome'], to: ['sprig', 'bud'] },
      mature: { from: 'bud', to: 'cone' }, ripen: { from: 'cone', to: 'pome' },
      assess: { from: 'sprig', reconciles: { to: { bud: null } } },
    } });
    expect(ranksOf(map)).toEqual([['sprig', 0], ['bud', 1], ['cone', 2], ['pome', 3]]);
    expect(map.chips.filter(({ leg }) => leg === 'grow')).toEqual([{ leg: 'grow', x: 370, y: 116 }]);
    expect(map.edges.filter(({ leg }) => leg === 'grow')).toHaveLength(2);
    expect(map.tags.map((tag) => [tag.station, tag.kind, 'target' in tag && tag.target])).toEqual([
      ['cone', 'rework', 'sprig'], ['cone', 'rework', 'bud'], ['pome', 'rework', 'sprig'], ['pome', 'rework', 'bud'],
    ]);
    expect(map.unplaced).toEqual(['assess']);
  });

  it('breaks a cycle at the DFS back edge and appends unreachable stations in file order', () => {
    const map = courseMapLayout({ start: 'sprig', stations: { spore: {}, sprig: {}, bud: {}, moss: {} }, legs: {
      grow: { from: 'sprig', to: 'bud' }, prune: { from: 'bud', to: 'sprig' }, creep: { from: 'moss', to: 'spore' },
    } });
    expect(ranksOf(map)).toEqual([['sprig', 0], ['bud', 1], ['spore', 2], ['moss', 3]]);
    expect(map.tags.map(({ station, leg, kind }) => [station, leg, kind])).toEqual([
      ['bud', 'prune', 'rework'], ['moss', 'creep', 'rework'],
    ]);
  });

  it('routes a long edge down the side rather than through an intermediate station', () => {
    const map = courseMapLayout({ start: 'sprig', legs: {
      grow: { from: 'sprig', to: 'bud' }, mature: { from: 'bud', to: 'cone' },
      ripen: { from: 'cone', to: 'pome' }, leap: { from: 'sprig', to: 'pome' },
    } });
    const edge = map.edges.find(({ leg, intoStation }) => leg === 'leap' && intoStation)!;
    expect(edge.path).toMatch(/C[^L]+ 724 \d+ L724 \d+ C/);
    expect(edge.path).toMatch(/ 370 432$/);
  });

  it('reserves readable tags at the outermost station and expands only crowded rank gaps', () => {
    const map = courseMapLayout(rankedCourse);
    expect(map.tags.find(({ station }) => station === 'dahlia')?.width).toBe(190);
    const rows = [...new Set(map.stations.map(({ y }) => y))];
    expect(rows.slice(1).map((y, i) => y - rows[i])).toEqual([136, 136, 136, 196, 244]);
  });

  it('keeps usable fields from malformed files and ignores unknown drawing hints', () => {
    const file = { start: 17, end: [null, 'toadstool'], stations: ['not a station map'], legs: {
      sprout: { from: [false, 'mycelium', 'mycelium'], to: 'toadstool', drawn_as: [] },
      sniff: { from: 'toadstool', to: 'toadstool', drawn_as: 'unknown hint' },
      decay: { from: { orphan: true }, to: [null, 'moss'] }, invalid: null,
    } };
    const map = courseMapLayout(file);
    expect(courseMapLayout(file)).toEqual(map);
    expect(ranksOf(map)).toEqual([['mycelium', 0], ['toadstool', 1], ['moss', 2]]);
    expect(map.stations[1].terminal).toBe(true);
    expect(map.edges).toHaveLength(2);
    expect(map.tags).toMatchObject([{ station: 'toadstool', leg: 'sniff', kind: 'check' }]);
    expect(map.unplaced).toEqual(['decay', 'invalid']);
    expect(courseMapLayout(null)).toMatchObject({ stations: [], chips: [], edges: [], tags: [], unplaced: [] });
  });

  it('packs the renamed home course without overlaps and anchors every arrow', () => {
    const map = courseMapLayout(rankedCourse);
    const nodeBox = ({ x, y }: { x: number; y: number }, { width, height }: typeof CHIP_BOX) => ({
      x: x - width / 2, y: y - height / 2, width, height,
    });
    const stationBoxes = map.stations.map((station) => nodeBox(station, STATION_BOX));
    const chipBoxes = map.chips.map((chip) => nodeBox(chip, CHIP_BOX));
    const boxes = [...stationBoxes, ...chipBoxes, ...map.tags];
    for (const [i, a] of boxes.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(map.width);
      expect(a.y + a.height).toBeLessThanOrEqual(map.height);
      for (const b of boxes.slice(i + 1)) {
        expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
      }
    }
    const anchors = ({ x, y, width, height }: typeof CHIP_BOX & { x: number; y: number }) => [
      [x + width / 2, y], [x + width / 2, y + height], [x, y + height / 2], [x + width, y + height / 2],
    ];
    const stationAnchors = stationBoxes.flatMap(anchors);
    expect(map.edges.length).toBeGreaterThan(20);
    for (const { path, leg, intoStation } of map.edges) {
      const chipIndex = map.chips.findIndex((chip) => chip.leg === leg);
      const chipAnchors = anchors(chipBoxes[chipIndex]);
      const coords = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      expect(intoStation ? chipAnchors : stationAnchors).toContainEqual(coords.slice(0, 2));
      expect(intoStation ? stationAnchors : chipAnchors).toContainEqual(coords.slice(-2));
      const [x, y] = intoStation ? coords.slice(-2) : coords.slice(0, 2);
      const station = map.stations[stationBoxes.findIndex((box) => anchors(box).some(([ax, ay]) => ax === x && ay === y))];
      const { y: chipY } = map.chips[chipIndex];
      if (!map.stations.some((other) => other.y > Math.min(chipY, station.y) && other.y < Math.max(chipY, station.y))) {
        // Neighbours share a corridor: the path must not run out to the margin and back.
        for (const axis of [coords.filter((_, i) => i % 2 === 0), coords.filter((_, i) => i % 2 === 1)]) {
          const sorted = [...axis].sort((a, b) => a - b);
          if (axis[0] > axis[axis.length - 1]) sorted.reverse();
          expect(axis, `${leg}: ${path}`).toEqual(sorted);
        }
      }
    }
  });
});
