import { useState } from 'react';
import type { CourseMetrics, FlowPoint } from '../../../shared/courseMetrics';
import { utc, utcClock } from '../../lib/format';
import { Text } from '../../lib/Text';
import { Table } from '../../lib/ui';

type Flow = CourseMetrics['flows'][number];

export function trend(flow: Flow) {
  const prior = flow.points.at(-4)?.depth;
  const last = flow.points.at(-1)?.depth;
  if (prior == null || last == null) return 'Waiting for queue history';
  const difference = last - prior;
  const hours = utcClock(flow.points.at(-4)!.hour + 3_600_000);
  return `Queue ${difference ? (difference > 0 ? 'up ' : 'down ') + Math.abs(difference) : 'unchanged'} since ${hours} UTC`;
}

const series = [
  { key: 'arrivals', label: 'Entered', color: 'var(--warn)' },
  { key: 'departures', label: 'Left queue', color: 'var(--mut)' },
  { key: 'finished', label: 'Leg finished', color: 'var(--ok)' },
] as const;

function Chart({ points }: { points: FlowPoint[] }) {
  const peak = Math.max(1, ...points.flatMap(p => series.map(s => p[s.key] ?? 0)));
  const maxDepth = Math.max(1, ...points.map(p => p.depth ?? 0));
  const y = (depth: number) => 92 - 84 * depth / maxDepth;
  return <>
    <div className="flow-key">
      {series.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
      <span><i className="flow-line" />Depth</span>
    </div>
    <svg className="flow-chart" viewBox="0 0 540 116" aria-hidden="true">
      <text x="0" y="12">{peak}</text><text x="516" y="12" fill="var(--link)">{maxDepth}</text>
      {[8, 50, 92].map(y => <line key={y} x1="30" x2="510" y1={y} y2={y} stroke="var(--line2)" />)}
      {points.map((p, i) => <g key={p.hour} transform={`translate(${30 + i * 20},0)`}>
        <title>{utc(p.hour)} · {p.arrivals ?? '—'} entered · {p.departures ?? '—'} left · {p.finished} finished · {p.moved} changed station · depth {p.depth ?? '—'}</title>
        {series.map((s, j) => {
          const height = 84 * (p[s.key] ?? 0) / peak;
          return <rect key={s.key} x={2 + j * 5} y={92 - height} width="4" height={height} fill={s.color} />;
        })}
        {i % 6 === 0 && <text x="0" y="110">{utcClock(p.hour)}</text>}
      </g>)}
      {points.map((p, i) => {
        const previous = points[i - 1]?.depth;
        const x = 40 + i * 20;
        return p.depth != null && <g key={p.hour} stroke="var(--link)">
          {previous != null && <line x1={x - 20} x2={x} y1={y(previous)} y2={y(p.depth)} strokeWidth="2" />}
          <circle cx={x} cy={y(p.depth)} r="2" fill="var(--link)" />
        </g>;
      })}
      <text x="510" y="110" textAnchor="end">Now</text>
    </svg>
  </>;
}

export function Throughput({ flows }: { flows: Flow[] }) {
  const [picked, pick] = useState('');
  const flow = flows.find(f => f.leg === picked) ?? flows[0];
  const known = flow.points.filter(p => p.arrivals != null);
  const returns = known.reduce((n, p) => n + p.returns!, 0);
  const arrivals = known.reduce((n, p) => n + p.arrivals!, 0);
  return <section className="factory-card" aria-label="Queue throughput">
    <div className="factory-row">
      <h3>Hourly flow</h3>
      <select aria-label="Queue to inspect" value={flow.leg} onChange={e => pick(e.target.value)}>
        {flows.map(f => <option key={f.leg} value={f.leg}>{f.leg}</option>)}
      </select>
    </div>
    <Chart points={flow.points} />
    <p><strong>{trend(flow)}</strong> · {flow.points.reduce((n, p) => n + p.finished, 0)} leg finishes · {flow.points.reduce((n, p) => n + p.moved, 0)} changed station</p>
    {flow.routes.length > 0 && <p>Top next legs · {flow.routes.map(r => `${r.runs} to ${r.leg}`).join(' · ')}</p>}
    {known.length < flow.points.length && <p className="mut">Queue entries and exits available for {known.length} of {flow.points.length} hours.</p>}
    <details>
      <summary>Hourly figures · UTC · current hour partial</summary>
      <p>Left includes claims and reroutes. A finished leg can still route to rework. Next legs come from recorded transitions, including those at the same station.</p>
      {known.length < flow.points.length && <p>— means queue history is unavailable.</p>}
      <Table label="Queue changes by hour" rows={[...flow.points].reverse()} rowKey={p => String(p.hour)}
        columns={[
          { head: 'Hour', rowHeader: true, cell: p => <Text value={utcClock(p.hour)} /> },
          ...series.map(s => ({ head: s.label, cell: (p: FlowPoint) => p[s.key] ?? '—' })),
          { head: 'Changed station', cell: p => p.moved },
          { head: 'Returns', cell: p => p.returns ?? '—' },
          { head: 'Depth', cell: p => p.depth ?? '—' },
        ]} />
    </details>
    {known.length > 0 && <p>{returns} of {arrivals} arrivals in {known.length} measured hours had run this leg before.</p>}
  </section>;
}
