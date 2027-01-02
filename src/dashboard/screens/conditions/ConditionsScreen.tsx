// ConditionsScreen.tsx — `/repositories/{r}/conditions` (B-219; BATON_SPEC §7.3 R-BTN-163,
// §6.4 R-BTN-116): what waits on a person in one repository, the mockup's Needs-you list. One
// read draws it — `GET …/needs-you`. The closed history still uses `condition.list` on demand.
//
// The page decides nothing about who may act: a restart is a control only through the registry
// and the read's `allowed`, and a person leg's options are
// text with the CLI line that answers them — no session writes an attestation. Every value is
// a read's text (§12.3); a link to another origin passes the link rule or is text.
import { useState } from 'react';
import { Controls } from '../../app/controls/Controls';
import { useControls } from '../../app/controls/useControls';
import { ReadGate } from '../../app/Refusal';
import { Link, navigate, pathOrNull, useSearch } from '../../app/router';
import { useShell } from '../../app/shell';
import { useLinkContext } from '../../lib/links';
import { useRead } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import { Band, Empty, PageHeader, Pager, RelTime, Section, usePager } from '../../lib/ui';
import { titleOf } from '../../app/nav';
import type { ScreenProps } from '../contract';
import { CardTable, queryOf, TicketLink, withQuery } from './kit';
import { AUTHORITY, entriesOf, entryKind, inboxOf, type InboxGroup, type InboxFilter } from './inbox';
import { InboxRow } from './InboxRows';
import type { ConditionsPage, NeedsYou } from './types';

const BATCH_ACTIONS = ['owner.resolve-all'];

function RetryDecisions({ repository, decisions, filtered }: { repository: string; decisions: NonNullable<NeedsYou['retry_decisions']>; filtered: boolean }) {
  const target = { repository, decision: 'baton.retries' };
  const controls = useControls('repository/conditions', target, BATCH_ACTIONS);
  const [result, setResult] = useState<{ dry_run?: boolean; tickets?: typeof decisions } | null>(null);
  if (!controls.length || (!decisions.length && !result)) return null;
  if (filtered) return <p className="inbox-batch-note">Clear the filters to use the repository-wide retry batch. Inbox filters do not limit that batch.</p>;
  return (
    <div className="retry-summary inbox-batch">
      {decisions.length > 0 ? <>
        <p><strong>{decisions.length} open retry decisions</strong> · Repository-wide batch. Retry lifts retry pauses, resets attempts and clears retry delays unless a separate hold remains. Park keeps or sets a pause.</p>
        <Controls view="repository/conditions" target={target} allowed={BATCH_ACTIONS}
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

function DecisionGroup({ group, repository, first }: { group: InboxGroup; repository: string; first: boolean }) {
  const { lead, entries, oldest } = group;
  const largest = entries.find(e => e.waiting != null);
  // Keep the initial prop fixed: later polls can move this keyed group without resetting the
  // operator's native disclosure state (or unmounting a form inside it).
  const [initiallyOpen] = useState(() => first || lead.severity !== 'normal' || entries.length === 1);
  const kind = entryKind(lead);
  return (
    <details className="inbox-group" open={initiallyOpen}>
      <summary>
        <span className={`inbox-group-title tone-${kind.tone}`}><Text value={kind.name ?? lead.condition?.type} /></span>
        <span className="inbox-group-meta">
          <strong>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</strong>
          <span>{AUTHORITY[lead.authority]}</span>
          <span className={`inbox-severity inbox-${lead.severity}`}>{lead.decision ? 'Urgency unspecified' : lead.severity}</span>
          <span>Oldest: {oldest == null ? 'age unknown' : <RelTime at={oldest} />}</span>
          {largest?.waiting == null ? <span>Waiting count unavailable</span> : <span>
            {entries.some(e => e.waiting == null || e.partial) ? 'Most known waiting tickets' : 'Most waiting tickets'}: {largest.partial ? 'at least ' : ''}{largest.waiting}
            {largest.waiting > 0 ? <> on <Text mono value={largest.question?.ticket_id ?? largest.condition?.ticket_id ?? largest.decision?.ticket_id} /></> : null}
          </span>}
        </span>
      </summary>
      <ul className="needs-list" aria-label={lead.decision ? 'Decisions waiting for an answer' : undefined}>
        {entries.map((entry) => <InboxRow key={entry.id} entry={entry} repository={repository} />)}
      </ul>
    </details>
  );
}

function Inbox({ data, filter, filtered }: { data: NeedsYou; filter: InboxFilter; filtered: boolean }) {
  const { actions, permissionsIncomplete } = useShell();
  const links = useLinkContext();
  const search = useSearch();
  const repository = data.repository;
  const entries = entriesOf(data, permissionsIncomplete ? null : actions, links);
  const complete = !permissionsIncomplete && [data.conditions, data.questions, data.decisions].every(Array.isArray) &&
    !data.partial && !data.truncated && data.cursor == null;
  const groups = inboxOf(entries, filter, repository);
  const count = groups.reduce((n, group) => n + group.entries.length, 0);
  const all = pathOrNull('repository/conditions', { repository });
  const history = queryOf(search).get('open') === '0';
  const sync = pathOrNull('repository/sync', { repository });
  const diagnostics = filter.group !== null || filter.ticket || filter.questions || filter.authority ? [] : [
            ...(data.diagnostics?.sync_late ?? []).map((issue) => ({ kind: issue.kind, key: issue.kind,
              detail: <>A sync has been wanted since <RelTime at={issue.wanted_at} />.</> })),
            ...(data.diagnostics?.forge_secret_missing ?? []).map((issue) => ({ kind: issue.kind, key: `${issue.kind}:${issue.use}`,
              detail: <>The <Text value={issue.use} /> secret is missing. An instance administrator can configure it.</> })),
          ].filter((issue) => !filter.type || issue.kind === filter.type);
  return (
    <>
      {diagnostics.map(issue => <Band key={issue.key} tone="warn"><p><Text mono value={issue.kind} /> · {issue.detail} {sync && <Link to={sync}>Open Sync</Link>}</p></Band>)}
      {filter.group === null && data.held_posts > 0 && sync ? (
        <Band tone="warn"><p>A rewritten history is held: <Link to={sync}><Text value={data.held_posts} /> held on Sync</Link>, where it is accepted.</p></Band>
      ) : null}
      {groups.flatMap(group => group.entries).map(({ condition: c }) => {
        const d = c?.type === 'baton.queue-over' ? c.detail : undefined;
        const to = d?.course && pathOrNull('repository/courses/{course}', { repository, course: d.course });
        return to && d?.depth != null && d.max_queue != null && d.depth > d.max_queue ?
          <Band key={c?.condition_id} tone="warn"><p><Text mono value={d.course} /> · <Text mono value={d.leg} /> is {d.depth - d.max_queue} over its limit. <Link to={to}>Review affected tickets</Link></p></Band> : null;
      })}
      <Section title={filtered ? 'Matching entries' : 'Open entries'} count={complete ? count : undefined} tone={count ? 'warn' : 'mut'}>
        {complete && all ? <nav className="inbox-totals" aria-label="Inbox totals">
          <Link to={all + (history ? '?open=0' : '')}>All open · {entries.length}</Link>
          <Link to={`${all}?authority=here${history ? '&open=0' : ''}`}>You can act here · {entries.filter(e => e.authority === 'here').length}</Link>
        </nav> : <p role="status">Incomplete Inbox. Totals unavailable. Showing the entries received.</p>}
        {filter.group !== null && <p><Link to={withQuery(search, { kind: null })}>Clear attention group</Link>
          {history && ' (This group filters only the open entries.)'}</p>}
        {complete && <RetryDecisions repository={repository} decisions={data.retry_decisions ?? []} filtered={filtered} />}
        {count === 0 ? complete && <Empty>{filtered ? 'No entries match these filters.'
          : data.held_posts > 0 ? 'No open inbox entries. Review held posts on Sync.' : 'No open Inbox entries.'}</Empty>
          : <div className="inbox-groups">{groups.map((group, i) => <DecisionGroup key={group.key} group={group} repository={repository} first={i === 0} />)}</div>}
      </Section>
    </>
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
  const questions = query.get('questions') === '1';
  const authority = query.get('authority') ?? '';
  const invalidAuthority = authority !== '' && !Object.hasOwn(AUTHORITY, authority);
  const filter = { type, ticket, questions, authority, group };
  const read = useRead<NeedsYou>(`/v1/repositories/${encodeURIComponent(repository)}/needs-you`);
  const types = [...new Set(Array.isArray(read.data?.conditions) ? read.data.conditions.map(c => textOf(c.type)) : [])].sort();
  const set = (changes: Record<string, string | null>) => navigate(withQuery(search, changes), { replace: true });

  return (
    <>
      <PageHeader title={titleOf('repository/conditions')} sub="Open decisions, questions and notices, ordered by urgency and waiting tickets." />
      <form className="filters inbox-filters" onSubmit={(e) => e.preventDefault()}>
        <label>Type <select className="input" aria-label="Choose condition type" value={types.includes(type) ? type : ''} disabled={questions} onChange={e => set({ type: e.target.value })}>
          <option value="">{type && !types.includes(type) ? 'Custom prefix' : 'All types'}</option>
          {types.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label>Prefix <input className="input" type="search" aria-label="Condition type" placeholder="a type, or its prefix" value={type} disabled={questions} onChange={(e) => set({ type: e.target.value.trim() })} /></label>
        <label>Ticket <input className="input" type="search" aria-label="Ticket" placeholder="a ticket id" value={ticket} onChange={(e) => set({ ticket: e.target.value.trim() })} /></label>
        <label>Who can act <select className="input" value={authority} onChange={(e) => set({ authority: e.target.value })}>
          <option value="">All entries</option>
          {invalidAuthority ? <option value={authority}>Unknown authority filter</option> : null}
          {Object.entries(AUTHORITY).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label><input type="checkbox" checked={questions} onChange={(e) => set({ questions: e.target.checked ? '1' : null, ...(e.target.checked ? { type: null } : {}) })} /> Questions only</label>
        <label><input type="checkbox" checked={closed} onChange={(e) => set({ open: e.target.checked ? '0' : null })} /> Show closed conditions</label>
      </form>
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => !read.error && data.repository === repository ? <Inbox key={repository} data={data} filter={filter} filtered={Boolean(group !== null || type || ticket || questions || authority)} />
          : <p role="alert">Inbox unavailable for this repository.</p>}
      </ReadGate>
      {closed ? <AllConditions key={JSON.stringify([repository, type, ticket])} repository={repository} type={type} ticket={ticket} /> : null}
    </>
  );
}
