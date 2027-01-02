// S-BTN-457: only the arrows are SVG. Each selection is a native button,
// with the same counts in text for the table, tooltip and accessible name.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { CHIP_BOX, courseMapLayout, STATION_BOX } from '../../lib/courseMapLayout';
import { textOf } from '../../lib/Text';
import type { CourseLeg, CourseStation } from './types';

export type Picked = { kind: 'leg'; id: string } | { kind: 'station'; id: string };
const marks = ['blocked', 'held', 'running', 'backing-off', 'ready', 'waiting'] as const;
export type LegMark = typeof marks[number] | 'quiet';
export const LEG_GLYPH = { held: '‖', blocked: '▲', running: '●', 'backing-off': '◷', ready: '○', waiting: '◌', quiet: '·' };
export const LEG_WORD = { held: 'held', blocked: 'blocked', running: 'running', 'backing-off': 'backing off', ready: 'ready', waiting: 'waiting', quiet: 'idle' };

function counts(leg?: CourseLeg, station?: string) {
  const state = leg?.state;
  const local = station === undefined ? undefined : state?.at?.[station];
  const queued = station === undefined ? state : local;
  return {
    held: queued?.held ?? 0,
    blocked: station === undefined ? state?.blocked?.reduce((n, b) => n + b.count, 0) ?? 0 : local?.blocked ?? 0,
    running: station === undefined ? state?.running ?? 0 : local?.running ?? (leg?.from.length === 1 && leg.from[0] === station ? state?.running ?? 0 : 0),
    ready: queued?.ready ?? 0, 'backing-off': queued?.backing_off ?? 0, waiting: queued?.waiting ?? 0,
  };
}

export function legMark(leg?: CourseLeg, station?: string): LegMark {
  const c = counts(leg, station);
  return marks.find((m) => c[m] > 0) ?? 'quiet';
}

export function legWords(leg?: CourseLeg, station?: string) {
  const c = counts(leg, station);
  return marks.filter((m) => c[m] > 0).map((m) => `${c[m]} ${LEG_WORD[m]}`);
}

export function legMarks(leg?: CourseLeg, station?: string) {
  const c = counts(leg, station);
  return marks.filter((m) => c[m] > 0).map((m) => `${LEG_GLYPH[m]} ${c[m]}`).join('  ') || 'idle';
}

export function queueWords(leg?: CourseLeg) {
  const q = leg?.queue;
  if (!q || q.max_queue == null) return null;
  return `queue ${q.depth} of ${q.max_queue}${q.over ? q.intake === 'closed' ? ' · intake closed' : ' · over limit' : ''}`;
}

function saturation(st: CourseStation | undefined, legs: readonly CourseLeg[]) {
  if (!st || st.end) return;
  let high = st.high_watermark;
  let count = st.occupancy ?? 0;
  let source = 'Admitted';
  // On legacy courses only, label the busiest relevant outgoing queue.
  // A shared queue contributes its whole depth where it has local work.
  if (high === undefined) {
    for (const leg of legs) {
      const q = leg.queue;
      if (!q?.max_queue || !leg.from.includes(st.station) || legMark(leg, st.station) === 'quiet') continue;
      if (high && q.depth * high <= count * q.max_queue) continue;
      high = q.max_queue;
      count = q.depth;
      source = `${textOf(leg.leg)} queue`;
    }
  }
  if (!high) return;
  const tone = count >= high ? 'full' : count * 5 >= high * 4 ? 'near' : 'below';
  const range = tone === 'full' ? 'at or above threshold' : tone === 'near' ? 'near threshold' : 'below 80%';
  return { tone, ratio: `${count}/${high}`, name: `${source}: ${count} of ${high}, ${range}${st.paused ? `, producers paused until ${st.low_watermark}` : ''}` };
}

function title(file: unknown, kind: 'stations' | 'legs', id: string, detail: string) {
  const label = (file as Record<string, Record<string, { label?: unknown }>> | null)?.[kind]?.[id]?.label;
  return typeof label === 'string' ? `${label} — ${detail}` : detail;
}

export function CourseGraph({ file, stations, legs, picked, onPick, faded, label }: {
  file: unknown; stations: readonly CourseStation[]; legs: readonly CourseLeg[];
  picked?: Picked | null; onPick?: (p: Picked) => void; faded?: (kind: Picked['kind'], id: string) => boolean; label: string;
}) {
  const map = courseMapLayout(file);
  const viewport = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const entry = map.stations.find(s => s.start)?.x;
  const center = picked ? picked.kind === 'station' ? map.stations.find(s => s.id === picked.id)?.x :
    map.chips.find(c => c.leg === picked.id)?.x ?? map.tags.find(t => t.leg === picked.id)?.x : entry;
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const resize = () => {
      setWide(el.clientWidth > 0 && el.scrollWidth > el.clientWidth);
      if (center != null) el.scrollLeft = center - el.clientWidth / 2;
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [center, map.width]);
  function pan(direction: number) {
    const el = viewport.current;
    if (el) el.scrollLeft += direction * el.clientWidth * .7;
  }
  const arrow = useId();
  const legOf = new Map(legs.map((l) => [l.leg, l]));
  const stationOf = new Map(stations.map((s) => [s.station, s]));
  const selected = (kind: Picked['kind'], id: string) => picked?.kind === kind && picked.id === id;
  const button = (kind: Picked['kind'], id: string, name: string) => ({
    type: 'button' as const, 'aria-label': name, 'aria-pressed': onPick ? selected(kind, id) : undefined,
    title: title(file, kind === 'station' ? 'stations' : 'legs', id, name),
    'data-faded': faded?.(kind, id), onClick: () => onPick?.({ kind, id }),
  });
  const actual = stations.some((s) => s.high_watermark != null);
  return <div className="cg-box" role="group" aria-label={label}>
    {wide && <div className="cg-pan">
      <button type="button" className="btn" aria-label="Scroll map left" onClick={() => pan(-1)}>←</button>
      <span>Scroll across the map</span>
      <button type="button" className="btn" aria-label="Scroll map right" onClick={() => pan(1)}>→</button>
    </div>}
    <div className="cg-scroll" ref={viewport}>
      <div className="cg-map" style={{ width: map.width, height: map.height }}>
        <svg width={map.width} height={map.height} aria-hidden="true">
          <defs>{[...marks, 'quiet' as const].map((m) =>
            <marker key={m} id={`${arrow}-${m}`} viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto">
              <path className={`cg-${m}`} fill="var(--tone)" d="M0,0 L10,5 L0,10 z" />
            </marker>)}</defs>
          {map.edges.map((e, i) => {
            const mark = legMark(legOf.get(e.leg));
            return <path key={i} className={`cg-edge cg-${mark}`} data-leg={e.leg} d={e.path} fill="none" stroke="var(--tone)"
              data-faded={faded?.('leg', e.leg)} strokeWidth={selected('leg', e.leg) ? 3 : 2}
              strokeDasharray={mark === 'blocked' || mark === 'held' ? '6 5' : undefined} markerEnd={e.intoStation ? `url(#${arrow}-${mark})` : undefined} />;
          })}
        </svg>
        {map.stations.map((s) => {
          const st = stationOf.get(s.id);
          const pressure = saturation(st, legs);
          const n = st?.resting ?? 0;
          const name = `Station ${textOf(s.id)}: ${n} tickets resting${s.start ? ', entry' : ''}${s.terminal ? `, end of course, ${st?.arrived_today ?? 0} arrived in 24 hours` : ''}${st?.claimed ? `, ${st.claimed} claimed` : ''}${pressure ? `; ${pressure.name}` : ''}`;
          return <button key={s.id} {...button('station', s.id, name)} className={`cg-node${s.terminal ? ' cg-end' : ''}`}
            data-station={s.id} data-pressure={pressure?.tone} style={{ ...STATION_BOX, left: s.x, top: s.y }}>
            <span className="cg-label">{textOf(s.id)}{pressure && <small>{st?.paused ? 'Ⅱ ' : ''}{pressure.ratio}</small>}</span>
            <span className={`cg-count${n ? '' : ' mut'}`}>{n}</span>
          </button>;
        })}
        {map.chips.map(({ leg, x, y }) => {
          const l = legOf.get(leg);
          const queue = queueWords(l);
          const name = `Leg ${textOf(leg)}: ${legWords(l).join(', ') || 'idle'}${queue ? `; ${queue}` : ''}${l?.max_concurrency ? `; ${l.slots_held} of ${l.max_concurrency} slots held` : ''}${l?.max_per_host ? `; limit ${l.max_per_host} per host` : ''}`;
          return <button key={leg} {...button('leg', leg, name)} className={`cg-chip cg-${legMark(l)}`} data-leg={leg}
            style={{ ...CHIP_BOX, left: x, top: y }}>
            <span className="cg-label">{textOf(leg)}</span>
            <span className="cg-words">{legMarks(l)}</span>
            {l?.queue?.over && <span className="cg-queue">{l.queue.intake === 'closed' ? 'intake closed' : 'over limit'}</span>}
          </button>;
        })}
        {map.tags.map((t, i) => {
          const l = legOf.get(t.leg);
          const check = t.kind === 'check';
          const where = check ? `the ticket can stay at ${t.station}` : `rework sends the ticket to ${t.target}`;
          const name = `${textOf(t.leg)} runs at ${textOf(t.station)}; ${where}; ${legWords(l, t.station).join(', ') || 'idle'}`;
          return <button key={i} {...button('leg', t.leg, name)} className={`cg-tag cg-${t.kind} cg-${legMark(l, t.station)}`}
            data-leg={t.leg} style={{ left: t.x, top: t.y, width: t.width, height: t.height }}>
            <span className="cg-label">{check ? '↻' : '↩'} {textOf(t.leg)}{check ? '' : ` → ${textOf(t.target)}`}</span>
            <span className="cg-words">{legMarks(l, t.station)}</span>
          </button>;
        })}
      </div>
    </div>
    {map.unplaced.length > 0 && <p className="course-line">Other legs in the table: {map.unplaced.join(', ')}</p>}
    <ul className="cg-legend" aria-label="Legend">
      <li>Arrows: forward legs, top to bottom</li><li>↻ check: ticket can stay</li><li>↩ rework: sends the ticket back</li>
      {marks.map((m) =>
        <li key={m} className={`cg-${m}`}>{LEG_GLYPH[m]} {LEG_WORD[m]}</li>)}
      <li>Station number: tickets resting there</li>
      <li>{actual ? 'Admitted / high watermark · Ⅱ producers paused' : 'Busiest outgoing queue'}</li>
      <li data-pressure="below">below 80%</li><li data-pressure="near">near threshold (80–99%)</li><li data-pressure="full">at or above threshold (100%+)</li>
    </ul>
  </div>;
}
