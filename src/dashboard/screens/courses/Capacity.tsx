import { count } from '../../lib/format';
import type { CapacityGroup, CourseMetrics, OfferCheck } from '../../../shared/courseMetrics';
import { Text } from '../../lib/Text';
import { Table } from '../../lib/ui';
import { READY_RULE_TEXT, RunnerLink, TicketLink } from '../tickets/parts';
import './factory.css';

const labels = new Map([
  ['paused', 'compatible but paused'], ['available', 'available'], ['max-claims', 'compatible at capacity'], ['undeclared', 'without this workflow'],
  ['missing-protocol', 'missing protocol capabilities'], ['runner-protocol', 'missing protocol support'],
  ['missing-capability', 'missing execution capabilities'], ['capability-not-granted', 'missing permission'],
  ['stale-skills', 'below the workflow version floor'], ['intake', 'excluded by intake'],
  ['leg-full', 'blocked by the step limit'], ['capacity-full', 'waiting for a capability seat'],
  ['station-pressure', 'waiting for stage space'], ['person', 'waiting for a person'],
]);

function offerLabel(s: OfferCheck) {
  if (s.code === 'missing-multiple' && s.gaps) return 'missing requirements (' + s.gaps.join(', ') + ')';
  return labels.get(s.code) ?? (Object.hasOwn(READY_RULE_TEXT, s.code) ? READY_RULE_TEXT[s.code] : 'other constraints');
}

export function breakdown(group: CapacityGroup) {
  if (!group.sessions.length) return 'No live sessions visible';
  const counts = new Map<string, number>();
  for (const s of group.sessions) {
    const label = offerLabel(s);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, n]) => `${n} ${label}`).join(' · ');
}

export function Capacity({ capacity, repository, minimum }: {
  capacity?: CourseMetrics['capacity']; repository: string; minimum?: number | null;
}) {
  if (!capacity?.groups.length) return null;
  return <details className="factory-fold">
    <summary>{capacity.groups.length === 1 && capacity.groups[0].tickets.length === 1 ? breakdown(capacity.groups[0]) : 'Inspect capacity and affected tickets'}</summary>
    <p>Checked {capacity.sampled} of {capacity.live} visible live sessions. {minimum != null && <>Minimum workflow version <Text value={minimum} />.</>}
      {' '}Availability is for an automatic offer now. Each ticket can have different requirements.</p>
    {capacity.groups.map(g => <details key={g.tickets[0]}>
      <summary><Text mono value={g.leg} /> · {count(g.tickets.length, 'ticket')} · {breakdown(g)}</summary>
      <p className="factory-links">{g.tickets.map(id => <TicketLink key={id} id={id} repository={repository} />)}</p>
      <Table label={`Runner checks for ${g.tickets[0]} and matching tickets`} rows={g.sessions} rowKey={s => String(s.runner_id)}
        empty="No live session to check." columns={[
          { head: 'Session', rowHeader: true, cell: s => <RunnerLink repository={repository} runner={s} /> },
          { head: 'Version', cell: s => s.version ?? 'Not declared' },
          { head: 'Offer check', cell: s => <>
            <Text value={offerLabel(s)} />
            {s.missing?.length ? <div className="mut"><Text value={s.missing.join(', ')} /></div> : null}
          </> },
          { head: 'Other facts', cell: s => [s.code === 'paused' && 'Concurrency set to zero', s.full && 'Session full', s.key_full && 'Key limit reached', s.busy_elsewhere && 'Busy in another repository'].filter(Boolean).join(' · ') || '—' },
        ]} />
    </details>)}
  </details>;
}
