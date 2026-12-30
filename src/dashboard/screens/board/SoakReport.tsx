import { useState, type FormEvent } from 'react';
import type { SoakReport as Report } from '../../../core/soak';
import { ReadGate } from '../../app/Refusal';
import { useRead } from '../../lib/reads';
import { StatusMark } from '../../lib/ui';

const measures: Record<string, string> = {
  interventions: 'operator or hand interventions', order: 'higher-ranked work skipped',
  'order-coverage': 'order not recorded for all claims', course: 'workflow deviations',
  stale: 'tickets without a recent arrival', capacity: 'idle capacity above the limit',
  'capacity-coverage': 'the window has time without live runner capacity observations',
  'stale-coverage': 'at least one day ended without a recent ticket position observation',
};
const instant = (at: number) => new Date(at).toISOString();

export function SoakPanel({ base }: { base: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>Release soak report</summary>
    {open ? <SoakRead base={base} /> : null}
  </details>;
}

function SoakRead({ base }: { base: string }) {
  const [query, setQuery] = useState('');
  const read = useRead<Report>(`${base}/report/soak${query}`);
  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value) params.set(name, name === 'from' || name === 'to' ? `${value}Z` : value);
    }
    setQuery(params.size ? `?${params}` : '');
  }
  return <>
    <p>By default, measure the last three days. Times are UTC.</p>
    <form onSubmit={update}>
      <label>From <input name="from" type="datetime-local" /></label>{' '}
      <label>To <input name="to" type="datetime-local" /></label>{' '}
      <label>Max idle (%) <input name="max-idle-share" type="number" min="0" max="100" step="any" defaultValue="5" /></label>{' '}
      <label>Max stale (seconds) <input name="max-stale-s" type="number" min="0" step="any" defaultValue="86400" /></label>{' '}
      <button type="submit">Measure window</button>
    </form>
    <ReadGate<Report> read={read} entity="release soak report">
      {(report) => <>
        <p><StatusMark tone={report.verdict === 'PASS' ? 'ok' : 'bad'} label={report.verdict} />{' '}
          {report.failing.map((m) => measures[m] ?? m).join('; ')}</p>
        <p>{instant(report.from)} to {instant(report.to)}. {report.capacity_source}</p>
        <div className="table-wrap"><table className="table" aria-label="Soak measures by UTC day">
          <thead><tr><th>UTC day</th><th>Interventions</th><th>Inversions</th><th>Workflow deviations</th><th>Stale</th></tr></thead>
          <tbody>{[...report.days, { date: 'Total', ...report.total }].map((r) => <tr key={r.date}>
            <th scope="row">{r.date}</th><td>{r.interventions.length}</td><td>{r.order.inversions}</td><td>{r.course.deviations.length}</td><td>{r.course.stale.length}{!r.course.stale_measured && ' (incomplete observations)'}</td>
          </tr>)}</tbody>
        </table></div>
        <h3>Capacity by runner</h3>
        {[{ date: 'Total', ...report.total }, ...report.days].map((r) => <p key={r.date}>
          <strong>{r.date}</strong>{r.capacity.length ? r.capacity.map((c) => <span key={c.runner_id}>
            {' | '}Runner {c.runner_id}: {c.idle_slot_minutes.toFixed(2)} idle slot-minutes ({(c.idle_share * 100).toFixed(2)}%).{' '}
            {c.live_minutes.toFixed(2)} observed, {c.unknown_minutes.toFixed(2)} unknown minutes.{' '}
            {Object.entries(c.refusals).map(([code, count]) => `${code}: ${count}`).join(', ')}
          </span>) : ' — No live runner sampled.'}
        </p>)}
        <details><summary>Interventions, claim order and workflow history</summary>
          <ul>
            {report.total.interventions.map((r, i) => <li key={`intervention-${i}`}>{instant(r.at)}: {r.act} — {r.key ?? 'key not recorded'} {r.ticket_id}</li>)}
            {report.total.order.claims.map((r, i) => <li key={`order-${i}`}>{instant(r.at)}: {r.ticket_id} — {r.position == null ? 'not in recorded offer order' : `position ${r.position}`}{r.overridden ? ' (advice overridden)' : ''}{r.skipped.length ? `; skipped ${r.skipped.join(', ')}` : ''}{r.skipped_outside ? `; ${r.skipped_outside} skipped outside this repository` : ''}</li>)}
            {[...report.total.course.deviations, ...report.total.course.stale].map((r, i) => <li key={`course-${i}`}>{instant(r.at)}: {r.ticket_id} — {r.code} {r.leg}</li>)}
          </ul>
        </details>
      </>}
    </ReadGate>
  </>;
}
