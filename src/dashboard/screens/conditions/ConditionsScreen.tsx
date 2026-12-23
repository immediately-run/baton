// ConditionsScreen.tsx — `/repositories/{r}/conditions` (B-219; BATON_SPEC §7.3 R-BTN-163,
// §6.4 R-BTN-116): what waits on a person in one repository, the mockup's Needs-you list. One
// read draws it — `GET …/needs-you` (`repo.needs-you`): the open conditions in the read's own
// order (severity, then age) and the queued person legs. A second read — the conditions list — is made only when
// the closed ones are asked for (`?open=0`). `?type=` and `?ticket=` are the URL's.
//
// The page decides nothing about who may act: a restart is a control only through the registry
// and the read's `allowed`, and a person leg's options are
// text with the CLI line that answers them — no session writes an attestation. Every value is
// a read's text (§12.3); a link to another origin passes the link rule or is text.
import { useState, type ReactNode } from 'react';
import { Controls } from '../../app/controls/Controls';
import { ReadGate } from '../../app/Refusal';
import { Link, navigate, pathOrNull, useSearch } from '../../app/router';
import { ExtLink } from '../../lib/links';
import { useRead } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import { Band, Empty, PageHeader, Pager, RelTime, Section, usePager } from '../../lib/ui';
import { RestartControls } from './RestartControls';
import type { ScreenProps } from '../contract';
import { CardTable, conditionKind, KindMark, kindOf, Options, QUESTION_KIND, QuestionLink, queryOf, Restarts, Severity, TicketLink, withQuery, UnrankedDetail } from './kit';
import type { Condition, ConditionsPage, NeedsYou, Question, Waiting } from './types';

function WaitingTickets({ waiting, repository }: { waiting: Waiting; repository: string }) {
  const ids = waiting.ids.slice(0, 50);
  return <p>{waiting.truncated ? 'At least ' : ''}<Text value={waiting.count} /> {waiting.count === 1 ? 'ticket is' : 'tickets are'} waiting on this ticket
    {ids.length ? <>: {ids.map((id, i) => <span key={id}>{i ? ', ' : ''}<TicketLink id={id} repository={repository} /></span>)}</> : null}
    {waiting.count > ids.length ? <> (showing {ids.length})</> : null}.
  </p>;
}

function QuestionRow({ question, repository }: { question: Question; repository: string }) {
  return (
    <li className="needs-row">
      <KindMark kind={QUESTION_KIND} />
      <div className="needs-main">
        <div className="needs-title">
          <TicketLink id={question.ticket_id} repository={repository} />
          {question.title ? <Text value={question.title} /> : null}
        </div>
        <div className="needs-detail">
          <span>leg <Text mono value={question.leg} /></span>
          {question.asks ? <span>asks <Text mono value={question.asks} /></span> : null}
          <Severity value={question.severity} />
          {question.expires_at != null ? <span>expires <RelTime at={question.expires_at} /></span> : null}
          <QuestionLink url={question.url} />
        </div>
        <Options question={question} />
        {question.waiting ? <WaitingTickets waiting={question.waiting} repository={repository} /> : null}
      </div>
    </li>
  );
}

function ConditionRow({ condition, repository }: { condition: Condition; repository: string }) {
  const kind = kindOf(condition);
  const queueHealth = condition.type === 'baton.queue-health';
  const oldForm = condition.type === 'baton.old-form';
  const recovery = condition.type === 'baton.queue-over' && condition.detail?.course
    ? pathOrNull('repository/courses/{course}', { repository, course: condition.detail.course }) : null;
  const page = oldForm ? null : queueHealth ? pathOrNull('repository/queue-health', { repository })
    : pathOrNull('repository/conditions/{condition}', { repository, condition: textOf(condition.condition_id) });
  const interact = textOf(condition.type) === 'interact' || textOf(condition.type).startsWith('interact.');
  return (
    <li className="needs-row">
      <KindMark kind={kind} type={condition.type} />
      <div className="needs-main">
        <div className="needs-title">
          {recovery ? <strong>Review queue depth and intake</strong> : condition.detail?.runner ? <span>Runner <Text mono value={condition.detail.runner} /></span>
            : condition.detail?.runners ? <span><Text value={condition.detail.runners} /> runners</span>
              : <TicketLink id={condition.ticket_id} repository={repository} />}
          {condition.leg ? <span>leg <Text mono value={condition.leg} /></span> : null}
          {condition.runner_id != null ? <span>Runner <Text value={condition.runner_id} /></span> : null}
        </div>
        <div className="needs-detail">
          {kind.name !== null ? <Text mono value={condition.type} /> : null}
          <Severity value={condition.severity} />
          {condition.detail?.reason ? <Text mono value={condition.detail.reason} /> : null}
          {condition.type === 'baton.dependency-unconsented' && condition.detail?.target ? <span>
            Sync is blocked for <Text value={condition.detail.count} /> dependent ticket(s). Owners of <Text mono value={condition.detail.target} /> can grant consent.
          </span> : null}
          {condition.detail?.course ? <span>Course <Text mono value={condition.detail.course} />
            {condition.detail.leg ? <> · leg <Text mono value={condition.detail.leg} /></> : null}
            {condition.detail.version != null ? <> · refused version <Text value={condition.detail.version} /></> : null}
            {condition.detail.depth != null ? <> · <Text value={condition.detail.depth} /> queued, limit <Text value={condition.detail.max_queue} /></> : null}
          </span> : null}
          {condition.detail?.capability ? <span>No runner has served <Text mono value={condition.detail.capability} /> for a day.</span> : null}
          {condition.detail?.claim != null ? <span>Claim <Text value={condition.detail.claim} /> awaits evidence from the sync.</span> : null}
          <span>raised <RelTime at={condition.raised_at} /></span>
          {condition.detail?.unsupported ? <span>Protocol entry not supported: <Text mono value={condition.detail.unsupported} />
            {condition.detail.client_version ? <> · runner build <Text mono value={condition.detail.client_version} /></> : null}</span> : null}
          {!interact && condition.url ? <ExtLink href={condition.url} showHost>{condition.detail?.unsupported ? 'Refused outputs' : 'where it is asked'}</ExtLink> : null}
          {Array.isArray(condition.detail?.reasons) ? condition.detail.reasons.map((reason, index) => (
            <span key={index}><Text value={reason.count} /> × <Text mono value={reason.end_reason} />{reason.error_type ? <> (<Text value={reason.error_type} />)</> : null}</span>
          )) : null}
        </div>
        <UnrankedDetail condition={condition} repository={repository} />
        <Restarts condition={condition} />
        {condition.waiting ? <WaitingTickets waiting={condition.waiting} repository={repository} />
          : condition.unblocks?.length ? <p>Waiting on its ticket: {condition.unblocks.map((id, i) => (
          <span key={id}>{i ? ', ' : ''}<TicketLink id={id} repository={repository} /></span>
        ))}</p> : null}
        {oldForm ? <p>Arena owners: move notification delivery off couriers. Remove personal courier registrations and have runner operators omit the couriers field from heartbeats, even when the list is empty. This warning clears automatically.</p> : null}
        {condition.detail?.codes?.length ? <ul>{condition.detail.codes.map(({ code, count }) =>
          <li key={code}><Text value={oldForm && code === 'personal-courier' ? 'Personal courier keys' : oldForm && code === 'runner-heartbeat' ? 'Runner sessions sending the couriers field' : code} />: <Text value={count} /></li>)}</ul> : null}
      </div>
      <div className="needs-act">
        {/* R-BTN-195: the session link Baton holds for the run, a link only on an allowed host. */}
        {interact && condition.url ? <ExtLink href={condition.url} kind="session" showHost /> : null}
        <RestartControls condition={condition} repository={repository} />
        {recovery ? <Link to={recovery}>Review recovery plan</Link>
          : page ? <Link to={page}>{queueHealth ? 'Open queue health report' : 'Resolve page'}</Link> : null}
      </div>
    </li>
  );
}

const rank = (s: unknown): number => (s === 'critical' ? 0 : s === 'high' ? 1 : 2);

function RetryDecisions({ repository, decisions }: { repository: string; decisions: NonNullable<NeedsYou['retry_decisions']> }) {
  const [result, setResult] = useState<{ dry_run?: boolean; tickets?: typeof decisions } | null>(null);
  if (!decisions.length && !result) return null;
  return (
    <div className="needs-main">
      {decisions.length > 0 ? <>
        <p><strong>{decisions.length} open retry decisions</strong> across this repository. An unfiltered batch answers all of them. Park leaves tickets on hold.</p>
        <Controls view="repository/conditions" target={{ repository, decision: 'baton.retries' }} allowed={['owner.resolve-all']}
          onDone={(data) => setResult(data as typeof result)} />
        <details><summary>Tickets with open retry decisions</summary>
          <ul>{decisions.map((d) => <li key={d.ticket_id}><TicketLink id={d.ticket_id} repository={repository} /> · <Text value={d.station} /></li>)}</ul>
        </details>
      </> : null}
      {Array.isArray(result?.tickets) ? <p role="status">{result.dry_run ? 'Would answer' : 'Answered'} {result.tickets.length} decisions{result.tickets.length ? ': ' : '.'}
        {result.tickets.map((d, i) => <span key={d.ticket_id}>{i ? ', ' : ''}<TicketLink id={d.ticket_id} repository={repository} /></span>)}
      </p> : null}
    </div>
  );
}

/** The closed and open conditions together, by id — drawn only when asked for (`?open=0`). */
function AllConditions({ repository, type, ticket }: { repository: string; type: string; ticket: string }) {
  const pager = usePager();
  const q = new URLSearchParams();
  if (type) q.set('type', type);
  if (ticket) q.set('ticket', ticket);
  if (pager.after) q.set('cursor', pager.after);
  const text = q.toString();
  const read = useRead<ConditionsPage>(`/v1/repositories/${encodeURIComponent(repository)}/conditions${text ? `?${text}` : ''}`);
  return (
    <Section title="Every condition" hint="Open and closed, oldest first.">
      <ReadGate read={read} entity="condition">
        {(page) => {
          const rows = Array.isArray(page.conditions) ? page.conditions : [];
          return (
            <>
              <CardTable
                label="Every condition of the repository"
                empty="No condition matches."
                rows={rows}
                rowKey={(c) => c.condition_id}
                columns={[
                  { head: 'Condition', rowHeader: true, cell: (c) => {
                    const to = pathOrNull('repository/conditions/{condition}', { repository, condition: textOf(c.condition_id) });
                    return to ? <Link to={to}><Text mono value={c.condition_id} /></Link> : <Text mono value={c.condition_id} />;
                  } },
                  { head: 'Type', cell: (c) => <Text mono value={c.type} /> },
                  { head: 'Ticket', cell: (c) => <TicketLink id={c.ticket_id} repository={repository} /> },
                  { head: 'Leg', cell: (c) => <Text mono value={c.leg} /> },
                  { head: 'Raised', cell: (c) => <RelTime at={c.raised_at} /> },
                  { head: 'Outcome', cell: (c) => <><Text value={c.outcome} />{c.closed_at != null ? <> · <RelTime at={c.closed_at} /></> : null}</> },
                ]}
              />
              <Pager pager={pager} next={page.cursor} />
            </>
          );
        }}
      </ReadGate>
    </Section>
  );
}

export function ConditionsScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const search = useSearch();
  const query = queryOf(search);
  const type = query.get('type') ?? '';
  const ticket = query.get('ticket') ?? '';
  const group = query.get('kind');
  const closed = query.get('open') === '0';
  const read = useRead<NeedsYou>(`/v1/repositories/${encodeURIComponent(repository)}/needs-you`);
  const set = (changes: Record<string, string | null>) => navigate(withQuery(search, changes), { replace: true });

  const typeFits = (t: unknown) => type === '' || textOf(t) === type || textOf(t).startsWith(`${type}.`);
  const ticketFits = (id: unknown) => ticket === '' || textOf(id) === ticket || textOf(id) === `${repository}:${ticket}`;

  return (
    <>
      <PageHeader title="Conditions" sub="What waits on a person in this repository." />
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label>Type <input className="input" type="search" aria-label="Condition type" placeholder="a type, or its prefix" value={type} onChange={(e) => set({ type: e.target.value.trim() })} /></label>
        <label>Ticket <input className="input" type="search" aria-label="Ticket" placeholder="a ticket id" value={ticket} onChange={(e) => set({ ticket: e.target.value.trim() })} /></label>
        <label><input type="checkbox" checked={closed} onChange={(e) => set({ open: e.target.checked ? '0' : null })} /> Show closed conditions</label>
      </form>
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => {
          const conditions = (Array.isArray(data.conditions) ? data.conditions : []).filter((c) =>
            (group === null || group === `condition:${conditionKind(c.type)}`) && typeFits(c.type) && ticketFits(c.ticket_id));
          // A person leg is no condition type: a type filter leaves the questions out.
          const questions = (Array.isArray(data.questions) ? data.questions : []).filter((q) =>
            (group === null || group === 'questions') && type === '' && ticketFits(q.ticket_id));
          const sync = pathOrNull('repository/sync', { repository });
          const diagnostics = ticket || group !== null ? [] : [
            ...(data.diagnostics?.sync_late ?? []).map((issue) => ({ kind: issue.kind, key: issue.kind,
              detail: <>A sync has been wanted since <RelTime at={issue.wanted_at} />.</> })),
            ...(data.diagnostics?.forge_secret_missing ?? []).map((issue) => ({ kind: issue.kind, key: `${issue.kind}:${issue.use}`,
              detail: <>The <Text value={issue.use} /> secret is missing. An instance administrator can configure it.</> })),
          ].filter((issue) => typeFits(issue.kind));
          // The read's order within each kind — severity, then age — with the questions among
          // the conditions of their own severity.
          const needs = [
            ...questions.map((q) => ({ rank: rank(q.severity), key: `q ${textOf(q.ticket_id)} ${textOf(q.leg)}`, node: <QuestionRow question={q} repository={repository} /> })),
            ...conditions.map((c) => ({ rank: rank(c.severity), key: `c ${textOf(c.condition_id)}`, node: <ConditionRow condition={c} repository={repository} /> })),
            ...diagnostics.map((issue) => ({ rank: rank('normal'), key: issue.key, node: <li className="needs-row">
              <div className="needs-main"><Text mono value={issue.kind} /><p>{issue.detail}</p></div>
              {sync ? <Link to={sync}>Open Sync</Link> : null}
            </li> })),
          ].map((x, i) => ({ ...x, i })).sort((a, b) => a.rank - b.rank || a.i - b.i);
          return (
            <>
              {group === null && typeof data.held_posts === 'number' && data.held_posts > 0 && sync ? (
                <Band tone="warn"><p>A rewritten history is held: <Link to={sync}><Text value={data.held_posts} /> held on Sync</Link>, where it is accepted.</p></Band>
              ) : null}
              <Section title="Needs you" count={needs.length} tone={needs.length ? 'warn' : 'mut'}>
                {conditions.filter(c => c.type === 'baton.queue-over').map(c => {
                  const d = c.detail;
                  const to = d?.course && pathOrNull('repository/courses/{course}', { repository, course: d.course });
                  return to && d?.depth != null && d.max_queue != null && d.depth > d.max_queue ?
                    <Band key={c.condition_id} tone="warn"><p><Text mono value={d.course} /> · <Text mono value={d.leg} /> is {d.depth - d.max_queue} over its limit.{' '}
                      <Link to={to}>Review affected tickets</Link></p></Band> : null;
                })}
                {group !== null ? <p><Link to={withQuery(search, { kind: null })}>Clear attention group</Link>
                  {closed ? ' (This group filters only the Needs you list.)' : null}
                </p> : null}
                {!type && !ticket && (group === null || group === 'condition:baton.retries') ? <RetryDecisions key={repository} repository={repository} decisions={data.retry_decisions ?? []} /> : null}
                {needs.length === 0
                  ? <Empty>Nothing needs you right now.</Empty>
                  : <ul className="needs-list">{needs.map((x) => <FragmentRow key={x.key}>{x.node}</FragmentRow>)}</ul>}
              </Section>
            </>
          );
        }}
      </ReadGate>
      {closed ? <AllConditions repository={repository} type={type} ticket={ticket} /> : null}
    </>
  );
}

/** A list item built elsewhere, keyed here. */
function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
