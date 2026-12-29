import { ReadGate } from '../../app/Refusal';
import { Link, pathOf } from '../../app/router';
import { ExtLink } from '../../lib/links';
import { useRead, useReads, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Empty, ErrorNote, Loading, PageHeader, RelTime, Section, StatusMark, Table, UtcTime } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { RunnerLink } from './parts';
import { PostedDecisions } from '../conditions/PostedDecisions';
import { TICKET_VIEW, TicketControls } from './TicketControls';
import type { BlocksAnswer, ChildrenAnswer, LegRun, RunsAnswer, TicketShow } from './types';
import { TicketLabel, TicketLink } from '../../lib/TicketLabel';
import { duration, outputLinks, Pointers, TicketTimeline, useHistory } from './TicketTimeline';
import { TicketMetadata, TicketStatus } from './TicketStatus';
import './tickets.css';

const dash = <span className="mut">—</span>;
// ── children ─────────────────────────────────────────────────────────────────────────────

function Children({ read, repository }: { read: Read<ChildrenAnswer>; repository: string }) {
  const rows = Array.isArray(read.data?.children) ? read.data.children : [];
  return (
    <Section title="Children" count={read.data ? rows.length : undefined}>
      {read.data === undefined ? (read.error ? <ErrorNote error={read.error} what="The children read" /> : <Loading />) : (
        <Table
          label="Children"
          rows={rows}
          rowKey={(c) => c.ticket_id}
          empty="This ticket has no children."
          columns={[
            { head: 'Ticket', cell: (c) => <TicketLink id={c.ticket_id} repository={repository} />, rowHeader: true },
            { head: 'Station', cell: (c) => (c.closed ? <span className="mut">closed as <Text mono value={c.closed.as} /> <RelTime at={c.closed.closed_at} /></span> : c.station ? <Text mono value={c.station} /> : dash) },
            { head: 'Blocked', cell: (c) => (c.blocked ? <StatusMark tone="warn" label="blocked" /> : <span className="mut">no</span>) },
          ]}
        />
      )}
    </Section>
  );
}

// ── leg runs ─────────────────────────────────────────────────────────────────────────────

/** The legs whose runs the page reads: those the path names, the queued one and the claim's,
 *  each once, in that order. */
export function legsOf(t: Pick<TicketShow, 'station' | 'position' | 'claim'>): string[] {
  const out: string[] = [];
  const add = (leg: unknown) => {
    if (typeof leg === 'string' && leg !== '' && !out.includes(leg)) out.push(leg);
  };
  for (const s of Array.isArray(t.station?.path) ? t.station.path : []) add(s?.leg);
  add(t.claim?.leg);
  add(t.position?.next_leg);
  return out;
}

function Runs({ base, legs, repository }: { base: string; legs: string[]; repository: string }) {
  const reads = useReads(legs.map((leg) => `${base}/legs/${encodeURIComponent(leg)}/runs`)) as Read<RunsAnswer>[];
  const rows: (LegRun & { _leg: string })[] = [];
  reads.forEach((r, i) => {
    for (const run of Array.isArray(r.data?.runs) ? r.data.runs : []) rows.push({ ...run, _leg: legs[i] });
  });
  const failed = reads.find((r) => r.error && r.data === undefined);
  const waiting = reads.some((r) => r.data === undefined && !r.error);
  return (
    <Section title="Leg runs" count={waiting ? undefined : rows.length} hint="Each run of each leg on the path">
      {legs.length === 0 ? <Empty>No leg has run and none is queued.</Empty> : (
        <>
          {failed?.error ? <ErrorNote error={failed.error} what="A leg’s runs" /> : null}
          {waiting && rows.length === 0 ? <Loading /> : (
            <div className="tp-runs"><Table
              label="Leg runs"
              rows={rows}
              rowKey={(r) => `${r._leg} ${r.run_id ?? r.run}`}
              empty="No run of these legs is recorded."
              columns={[
                { head: 'Leg', cell: (r) => <><Text mono value={r._leg} /> <span className="mut">run <Text value={r.run} /></span></>, rowHeader: true },
                { head: 'Runner', cell: (r) => (typeof r.runner === 'number' ? <RunnerLink runner={{ runner_id: r.runner, hostname: `runner ${r.runner}` }} repository={repository} /> : dash) },
                { head: 'Started at', cell: (r) => <UtcTime at={r.started_at} /> },
                { head: 'Ended at', cell: (r) => <UtcTime at={r.ended_at} /> },
                { head: 'Duration', cell: (r) => duration(r.started_at, r.ended_at) },
                { head: 'Outcome', cell: (r) => <><Text value={r.outcome ?? 'Not recorded'} />
                  {r.end && <div>Claim ended: <Text mono value={r.end} /></div>}</> },
                { head: 'Session', cell: (r) => (r.session_url ? <ExtLink href={r.session_url} kind="session" showHost>Recorded session · <Text value={r._leg} /> #<Text value={r.run} /></ExtLink> : dash) },
                { head: 'Evidence', cell: (r) => (
                  <details><summary>Run details · <Text value={r._leg} /> #<Text value={r.run} /></summary>
                    {r.run_id ? <div>Run ID: <Text mono value={r.run_id} /></div> : null}
                    <div>Started at <UtcTime at={r.started_at} exact /></div>
                    {r.ended_at != null && <div>Ended at <UtcTime at={r.ended_at} exact /></div>}
                    {r.log_dir ? <div>Log directory: <Text mono value={r.log_dir} /></div> : null}
                    {Array.isArray(r.transcripts) ? r.transcripts.map((x, i) => <div key={i}><Text mono value={`${x.repo ?? ''}:${x.path ?? ''}`} /></div>) : null}
                    {Array.isArray(r.inputs) ? <Pointers list={r.inputs} /> : null}
                  </details>
                ) },
              ]}
            /></div>
          )}
        </>
      )}
    </Section>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────────────────

function Body({ t, base, repository, blocks, kids }: { t: TicketShow; base: string; repository: string; blocks: Read<BlocksAnswer>; kids: Read<ChildrenAnswer> }) {
  const history = useHistory(`${base}/history`);
  return (
    <div className="tp-page">
      <PageHeader title={<TicketLabel id={t.ticket_id} title={t.title} />} sub={<Link to={pathOf('repository/tickets', { repository })}>All tickets</Link>} />
      <TicketStatus ticket={t} repository={repository} blocks={blocks} outputs={outputLinks(history.rows)} />
      {t.decisions?.length ? <Section title="Waiting for an answer" tone="warn" count={t.decisions.length}>
        <PostedDecisions decisions={t.decisions} repository={repository} view={TICKET_VIEW} />
      </Section> : null}
      <Section title="Overrides and actions"><TicketControls ticket={t} repository={repository} /></Section>
      <TicketTimeline base={base} history={history} attempts={t.attempts} repository={repository} />
      <Runs base={base} legs={legsOf(t)} repository={repository} />
      <Children read={kids} repository={repository} />
      <TicketMetadata ticket={t} repository={repository} />
    </div>
  );
}

export function TicketPage({ params }: ScreenProps) {
  const repository = params.repository;
  const base = `/v1/repositories/${encodeURIComponent(repository)}/tickets/${encodeURIComponent(params.ticket)}`;
  const show = useRead<TicketShow>(base);
  const [blocks, kids] = useReads([`${base}/blocks`, `${base}/children`]) as [Read<BlocksAnswer>, Read<ChildrenAnswer>];
  return (
    <ReadGate<TicketShow> read={show} entity="ticket" id={params.ticket} back={{ to: pathOf('repository/tickets', { repository }), label: 'All tickets' }}>
      {(t) => <Body key={base} t={t} base={base} repository={repository} blocks={blocks} kids={kids} />}
    </ReadGate>
  );
}
