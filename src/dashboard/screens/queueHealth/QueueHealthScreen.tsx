import type { QueueReport } from '../../../shared/queueHealth';
import { ReadGate } from '../../app/Refusal';
import { Link, pathOf, useSearch } from '../../app/router';
import { span } from '../../lib/format';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Empty, PageHeader, Section } from '../../lib/ui';
import type { NeedsYou } from '../conditions/types';
import type { ScreenProps } from '../contract';
import { Capacity } from '../courses/Capacity';
import { IntakeOverview } from '../courses/Recovery';
import { READY_RULE_TEXT, reasonOf, RunnerLink, TicketLink } from '../tickets/parts';
import type { BlocksAnswer, TicketShow } from '../tickets/types';
import { focusedTicketRead, queueFocus, type QueueFocus } from './filters';

function Observation({ code, count }: { code: string; count: number }) {
  const explanation = code === 'intake' ? 'Excluded from automatic offers'
    : Object.hasOwn(READY_RULE_TEXT, code) ? READY_RULE_TEXT[code] : 'Unrecognized reason';
  return <>{count} × {explanation} (<Text mono value={code} />)</>;
}

function IntakeEvidence({ repository, course }: { repository: string; course: string | null }) {
  const needs = useRead<NeedsYou>(course ? `/v1/repositories/${encodeURIComponent(repository)}/needs-you` : null);
  const limits = needs.data?.conditions?.filter((c) => c.type === 'baton.queue-over' && c.detail?.course === course) ?? [];
  const conditions = pathOf('repository/conditions', { repository });
  return <>
    <p>Closed workflow intake filters automatic offers; it does not itself refuse a claim by ticket ID.</p>
    {limits.length ? <ul>{limits.map(({ condition_id, detail }) => <li key={condition_id}>
      Workflow <Text mono value={detail?.course} /> · step <Text mono value={detail?.leg} />
      {detail?.depth != null && detail.max_queue != null ? <> · <Text value={detail.depth} /> queued, limit <Text value={detail.max_queue} /></> : null}
    </li>)}</ul> : null}
    <p><Link to={`${conditions}?${new URLSearchParams({ type: 'baton.queue-over' })}`}>View queue-over conditions</Link></p>
  </>;
}

function CurrentOffer({ repository, focus }: { repository: string; focus: QueueFocus }) {
  const path = focusedTicketRead(repository, focus);
  const read = useRead<TicketShow>(path);
  const stored = useRead<BlocksAnswer>(`${path}/blocks`);
  return <Section title="Current offer explanation">
    {read.error ? <Empty>The current ticket explanation is unavailable.</Empty> :
      <ReadGate read={read} entity="ticket">{(ticket) => {
        if (ticket.ticket_id !== focus.ticket) return <Empty>The selected ticket or step is no longer ready.</Empty>;
        const leg = focus.leg ?? ticket.position?.next_leg;
        const capabilities = stored.error ? [] : stored.data?.blocks?.filter(b =>
          b.kind === 'capability' && (!b.leg || !leg || b.leg === leg)) ?? [];
        if (capabilities.length) return <ul>{capabilities.map((b, i) => <li key={i}>
          {b.binds === 'advice' ? 'Advisory: ' : null}
          {b.why ? <Text value={b.why} /> : reasonOf({ ...ticket, state: 'blocked', detail: { kind: b.kind, ref: b.ref } }, repository, false)}
          {b.leg && <> · for <Text mono value={b.leg} /></>}
        </li>)}</ul>;
        if (focus.leg && ticket.position?.next_leg !== focus.leg) {
          if (stored.error) return <Empty>Stored capability requirements are unavailable.</Empty>;
          if (!stored.data) return <p>Checking stored requirements…</p>;
          return <Empty>The selected ticket or step is no longer ready.</Empty>;
        }
        if (ticket.state === 'blocked' && ticket.detail?.kind === 'capability') {
          return <p>{reasonOf(ticket, repository, false)}</p>;
        }
        if (ticket.state !== 'ready') return <Empty>The selected ticket or step is no longer ready.</Empty>;
        if (!Array.isArray(ticket.eligible_runners)) return <Empty>No current offer explanation was reported.</Empty>;
        if (ticket.eligible_runners.length) return <p>Eligible runners are available now.</p>;
        return <>
          <p>{ticket.capacity && 'One reported check · '}{reasonOf(ticket, repository, false)}</p>
          {ticket.capacity && <Capacity capacity={ticket.capacity} repository={repository} />}
          {ticket.failed_rule === 'intake' ? <IntakeEvidence repository={repository} course={ticket.course ?? ticket.course_id ?? null} /> : null}
          {ticket.failed_rule ? <details><summary>Technical reason</summary><Text mono value={ticket.failed_rule} /></details> : null}
        </>;
      }}</ReadGate>}
  </Section>;
}

export function QueueHealthScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const search = useSearch();
  const query = new URLSearchParams(search);
  const focus = queueFocus(repository, query);
  const hasFilter = query.has('ticket') || query.has('leg');
  const read = useRead<QueueReport>(`/v1/repositories/${encodeURIComponent(repository)}/queue-health`);
  const report = pathOf('repository/queue-health', { repository });
  const matches = (entry: { ticket_id: string; leg: string }) => !focus ||
    (entry.ticket_id === focus.ticket && (!focus.leg || entry.leg === focus.leg));
  return <>
    <PageHeader title="Queue health" />
    <IntakeOverview repository={repository} />
    {hasFilter ? <p>{focus ? <>Showing <TicketLink id={focus.ticket} repository={repository} />{focus.leg ? <> · <Text mono value={focus.leg} /></> : null}. </>
      : 'Invalid ticket or step filter. Showing the arena report. '}<Link to={report}>Clear filters and view full report</Link></p> : null}
    {focus ? <CurrentOffer repository={repository} focus={focus} /> : null}
    <Section title="Past refusal and offer exclusion observations" hint="Ready steps waiting at least 15 minutes. Counts are for the current queue episode, not the current offer diagnosis. This report does not stop or reorder claims.">
      <ReadGate read={read} entity="queue health">{({ legs, live_runners, by_runner }) => {
        const entries = legs.filter(matches);
        const runners = by_runner.map((group) => ({ ...group, refusals: group.refusals.filter(matches) })).filter((group) => group.refusals.length);
        return <>
          <p><strong>{live_runners.length} live runners in this arena</strong>{live_runners.length ? ': ' : '. '}
            {live_runners.length ? live_runners.map((r, i) => <span key={r.runner_id}>{i ? ', ' : ''}<RunnerLink runner={r} repository={repository} /></span>)
              : <>Runner operators can bring a runner online; arena owners can check its grant.</>}</p>
          {entries.length ? <ul>{entries.map((q) => <li key={q.ticket_id}>
            <TicketLink id={q.ticket_id} repository={repository} /> · <Text mono value={q.leg} /> · waiting {span(q.queued_ms)}
            {q.protocol_blocks?.map((why) => <p key={why}><Text value={why} /></p>)}
            {q.codes.length ? <details><summary>{q.codes.reduce((sum, c) => sum + c.count, 0)} observations by reason</summary>
              <ul>{q.codes.map((c) => <li key={c.code}><Observation {...c} /></li>)}</ul></details> : ' · No observations recorded for this queue episode'}
          </li>)}</ul> : <Empty>{focus ? 'No matching queue entry. The step may be too recent or the ticket may have moved on.' : 'No step has been waiting that long.'}</Empty>}
          {runners.length ? <details><summary>Observations by runner</summary>{runners.map(({ runner, refusals }) => <details key={runner?.runner_id ?? 'hidden'}>
            <summary>{runner ? <><RunnerLink runner={runner} repository={repository} />{runner.alive ? '' : ' (offline)'}</> : 'Runners no longer visible in this arena'}</summary>
            <ul>{refusals.map((r) => <li key={JSON.stringify([r.ticket_id, r.code])}>
              <TicketLink id={r.ticket_id} repository={repository} /> · <Text mono value={r.leg} /> · <Observation {...r} />
            </li>)}</ul>
          </details>)}</details> : null}
        </>;
      }}</ReadGate>
    </Section>
  </>;
}
