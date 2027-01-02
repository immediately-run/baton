// ConditionScreen.tsx — `/repositories/{r}/conditions/{condition}`, the Resolve page (B-219;
// BATON_SPEC §7.3 R-BTN-163): one condition from `condition.show` — its kind and type, the
// ticket and where it stands, the restarts drawn large, what waits on its ticket — and, for an
// interaction request, the session link Baton holds. It is the page a notification opens: it
// fits a phone, and signed out the shell draws sign-in in place and keeps this address.
//
// A restart is a control only through the registry and the read's `allowed`.
import type { ReactNode } from 'react';
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { ExtLink, useLinkContext } from '../../lib/links';
import { useShell } from '../../app/shell';
import { useRead } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import { Band, Empty, KeyValues, PageHeader, RelTime, Section, UtcTime } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { KindMark, Severity, TicketLink, UnrankedDetail, WaitingTickets } from './kit';
import { AUTHORITY, conditionAuthority } from './inbox';
import type { ConditionShown } from './types';
import { causeOf, DecisionContext, RestartControls } from './RestartControls';

function Body({ c, repository }: { c: ConditionShown; repository: string }) {
  const kind = causeOf(c);
  const { actions, permissionsIncomplete } = useShell();
  const authority = conditionAuthority(c, repository, permissionsIncomplete ? null : actions, useLinkContext());
  const open = c.outcome === 'open';
  const interact = textOf(c.type) === 'interact' || textOf(c.type).startsWith('interact.');
  const restarts = Object.keys(c.restarts ?? {}).length;
  const list = pathOrNull('repository/conditions', { repository });
  const queue = c.type === 'baton.queue-over';
  const course = queue && c.detail?.course ? pathOrNull('repository/courses/{course}', { repository, course: c.detail.course }) : null;
  const unblocks = Array.isArray(c.unblocks) ? c.unblocks : [];
  const facts: [ReactNode, ReactNode][] = [
    ['condition', <Text mono value={c.condition_id} />],
    ['type', <Text mono value={c.type} />],
    ['disposition', <Text mono value={c.disposition} />],
    ['severity', <Text value={c.severity} />],
    ...(queue ? [] : [
      ['ticket', <TicketLink id={c.ticket_id} repository={repository} />],
      ['stands at', c.ticket?.station ? <><Text mono value={c.ticket.station} />{c.ticket.next_leg ? <> · next leg <Text mono value={c.ticket.next_leg} /></> : null}</> : <span className="mut">—</span>],
      ['raised by leg', <Text mono value={c.leg} />],
    ] as [ReactNode, ReactNode][]),
    ['raised', <><RelTime at={c.raised_at} /> · <UtcTime at={c.raised_at} /></>],
    ['outcome', <Text mono value={c.outcome} />],
  ];
  if (c.detail?.reason) facts.push(['reason', <Text mono value={c.detail.reason} />]);
  if (!interact && c.url) facts.push(['asked at', <ExtLink href={c.url} showHost />]);
  return (
    <>
      <PageHeader
        title={<span className="resolve-head"><KindMark kind={kind} type={c.type} /><Severity value={c.severity} /></span>}
        sub={<>Condition <Text mono value={c.condition_id} /> on {queue ? <Text value={c.detail?.course ?? repository} /> : <TicketLink id={c.ticket_id} repository={repository} />}{c.ticket?.title ? <> — <Text value={c.ticket.title} /></> : null}</>}
      />
      {open ? <>
        <p>Opened <RelTime at={c.raised_at} /> · <Text value={c.severity} /> urgency · {AUTHORITY[authority]}</p>
        <DecisionContext condition={c} repository={repository} next={c.ticket?.next_leg} />
        {restarts > 0 && authority === 'elsewhere' && <p>This session cannot resolve the condition. An authorized administrator or an owner with a key can answer.</p>}
      </> : c.outcome == null ? <p>Condition status unavailable.</p> : (
        <Band>
          <p>
            This condition is closed{c.closed_at != null ? <> — <RelTime at={c.closed_at} /></> : null}: <Text mono value={c.outcome} />
            {c.closed_how ? <> (<Text mono value={c.closed_how} />)</> : null}.
          </p>
        </Band>
      )}
      {interact && open ? (
        <Band tone="warn">
          <p>A leg asks a person into its session. {c.url ? <ExtLink href={c.url} kind="session" showHost /> : <span className="mut">Baton holds no link for it.</span>}</p>
        </Band>
      ) : null}
      {queue && <Band tone={open ? 'warn' : undefined}>
        <p><Text mono value={c.detail?.leg} /> · recorded depth <Text value={c.detail?.depth} /> · limit <Text value={c.detail?.max_queue} /></p>
        <p>This notice clears automatically when the queue returns to its limit. Check the course for station watermarks that control intake separately.</p>
        {course && <Link to={course}>Review recovery plan</Link>}
      </Band>}
      <UnrankedDetail condition={c} repository={repository} />
      {open && !queue && c.ticket_id && <Section title="Waiting on its ticket">
        <WaitingTickets waiting={c.waiting} repository={repository} />
        {unblocks.length > 0 && <details>
          <summary>Direct blocks naming this ticket</summary>
          <ul className="needs-restarts">{unblocks.map((id) => <li key={textOf(id)}><TicketLink id={id} repository={repository} /></li>)}</ul>
        </details>}
      </Section>}
      {!queue && open && <Section title={authority === 'here' && restarts ? 'What would you like to do?' : 'Resolution options'} count={restarts}>
        {restarts === 0
          ? <Empty>{interact ? 'An interaction request takes no restart: it closes when its run ends or raises again.' : 'This condition offers no restart.'}</Empty>
          : <div className="resolve-restarts"><RestartControls condition={c} repository={repository} /></div>}
      </Section>}
      <details className="inbox-detail"><summary>Technical details</summary>
        <KeyValues rows={facts} />
        {!open && <RestartControls condition={c} repository={repository} />}
      </details>
      {list ? <p><Link to={list}>All conditions</Link></p> : null}
    </>
  );
}

export function ConditionScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const read = useRead<ConditionShown>(`/v1/repositories/${encodeURIComponent(repository)}/conditions/${encodeURIComponent(params.condition)}`);
  const back = pathOrNull('repository/conditions', { repository });
  return (
    <ReadGate read={read} entity="condition" id={params.condition} back={back ? { to: back, label: 'Conditions' } : undefined}>
      {(c) => read.error || c.repository !== repository ? <p role="alert">Condition unavailable for this repository.</p> : <Body c={c} repository={repository} />}
    </ReadGate>
  );
}
