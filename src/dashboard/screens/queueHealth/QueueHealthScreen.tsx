import type { QueueReport } from '../../../shared/queueHealth';
import { ReadGate } from '../../app/Refusal';
import { span } from '../../lib/format';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Empty, PageHeader, Section } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { IntakeOverview } from '../courses/Recovery';
import { READY_RULE_TEXT, RunnerLink, TicketLink } from '../tickets/parts';

function Refusal({ code, count }: { code: string; count: number }) {
  const explanation = Object.hasOwn(READY_RULE_TEXT, code) ? READY_RULE_TEXT[code] : null;
  return <>{count} × {explanation ? <>{explanation} (<Text mono value={code} />)</> : <Text mono value={code} />}</>;
}

export function QueueHealthScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const read = useRead<QueueReport>(`/v1/repositories/${encodeURIComponent(repository)}/queue-health`);
  return <>
    <PageHeader title="Queue health" />
    <IntakeOverview repository={repository} />
    <Section title="Queued legs" hint="Waiting at least 15 minutes. Refusal counts describe past offers; check each ticket for its current status.">
      <ReadGate read={read} entity="queue health">{({ legs, live_runners, by_runner }) => <>
        <p><strong>{live_runners.length} live runners in this arena</strong>{live_runners.length ? ': ' : '. '}
          {live_runners.length ? live_runners.map((r, i) => <span key={r.runner_id}>{i ? ', ' : ''}<RunnerLink runner={r} repository={repository} /></span>)
            : <>Runner operators can bring a runner online; arena owners can check its grant.</>}</p>
        {legs.length ? <ul>{legs.map((q) => <li key={q.ticket_id}>
          <TicketLink id={q.ticket_id} repository={repository} /> · <Text mono value={q.leg} /> · waiting {span(q.queued_ms)}
          {q.protocol_blocks?.map((why) => <p key={why}><Text value={why} /></p>)}
          {q.codes.length ? <ul>{q.codes.map((c) => <li key={c.code}><Refusal {...c} /></li>)}</ul> : ' · No refusals recorded'}
        </li>)}</ul> : <Empty>No leg has been waiting that long.</Empty>}
        {by_runner.length ? <><h3>Refusals by runner</h3>{by_runner.map(({ runner, refusals }) => <details key={runner?.runner_id ?? 'hidden'}>
          <summary>{runner ? <><RunnerLink runner={runner} repository={repository} />{runner.alive ? '' : ' (offline)'}</> : 'Runners no longer visible in this arena'}</summary>
          <ul>{refusals.map((r) => <li key={JSON.stringify([r.ticket_id, r.code])}>
            <TicketLink id={r.ticket_id} repository={repository} /> · <Text mono value={r.leg} /> · <Refusal {...r} />
          </li>)}</ul>
        </details>)}</> : null}
      </>}</ReadGate>
    </Section>
  </>;
}
