import type { StationWaitReport } from '../../../shared/stationWaits';
import { Text } from '../../lib/Text';
import { Table, UtcTime } from '../../lib/ui';
import { seconds } from './types';

const duration = (ms: number | null) => seconds(ms == null ? null : ms / 1000);
const hours = (ms: number) => ms > 0 && ms < 360_000 ? '<0.1' : (ms / 3_600_000).toFixed(1);

// The stage and next step are the literal station and leg IDs in station_waits.
export function StationWaits({ report }: { report: StationWaitReport }) {
  const { routes, observed_since, deliveries } = report;
  const observed = observed_since != null;
  return <details className="course-detail">
    <summary>Stage waits and execution · {deliveries} {deliveries === 1 ? 'ticket' : 'tickets'} finished</summary>
    <p className="course-line">{observed ? <>Queue observations from <UtcTime at={observed_since} />.
      Each hour a ticket spends in a queue adds one ticket-hour. Ready means the next step is ready and unblocked;
      intake, runner availability and claim limits still apply. The arrow compares the two halves of the observed period.
      </> : 'No queue observations for this window. '}Runs cover the activity window.</p>
    <Table label="Queue pressure by stage and next step" rows={routes}
      rowKey={r => JSON.stringify([r.station, r.leg])} empty="No queues or runs observed in this window."
      columns={[
        { head: 'Stage → next step', rowHeader: true, cell: r => <><Text mono value={r.station} /> → <Text mono value={r.leg} /></> },
        { head: 'Ready hours', align: 'right', cell: r => observed ? hours(r.ticket_ms.ready) : '—' },
        { head: 'First → second half', align: 'right', cell: r => observed ? r.ready_halves_ms.map(hours).join(' → ') : '—' },
        { head: 'Other ticket-hours', cell: r => observed ? [
          ['held', r.ticket_ms.held], ['blocked', r.ticket_ms.blocked], ['person', r.ticket_ms.person],
          ['retry delay', r.ticket_ms.backing_off], ['waiting', r.ticket_ms.waiting],
        ].map(([label, ms]) => typeof ms === 'number' && ms > 0 ? `${hours(ms)} ${label}` : '').filter(Boolean).join(' · ') || '0' : '—' },
        { head: 'In / out', align: 'right', cell: r => observed ? `${r.arrivals} / ${r.departures}` : '—' },
        { head: 'Queued · oldest / peak age', cell: r => observed ? `${Object.values(r.queued).reduce((a, b) => a + b, 0)} · ${duration(r.oldest_ms)} / ${duration(r.peak_age_ms)}` : '—' },
        { head: 'Median / p90 wait', cell: r => r.completed_waits ? `${duration(r.median_ms)} / ${duration(r.p90_ms)} (n ${r.completed_waits})` : '—' },
        { head: 'Run time', align: 'right', cell: r => duration(r.run_ms) },
        { head: 'Runs', cell: r => `${r.starts} started · ${r.repeat_starts} repeated · ${r.abandoned} abandoned · ${r.running} running` },
      ]} />
    <p className="course-line">Waits include fully observed visits that left the queue, including reroutes.
      Oldest is the age still queued at window end. Peak includes departures. Ages start at the first observation
      for tickets already queued at installation. Repeats count extra starts by the same ticket on this route.</p>
  </details>;
}
