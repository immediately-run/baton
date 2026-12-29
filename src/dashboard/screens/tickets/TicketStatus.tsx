import { TICKET_ID } from '../../../core/validate';
import { Link, pathOf, pathOrNull } from '../../app/router';
import { shortSha, span } from '../../lib/format';
import { ExtLink, safeHref, useLinkContext } from '../../lib/links';
import type { Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { TicketLink } from '../../lib/TicketLabel';
import { JsonText } from '../../lib/View';
import { CliLine, ErrorNote, KeyValues, Loading, RelTime, Section, Table, UtcTime, useClock } from '../../lib/ui';
import { provenanceLabel, PROVENANCE_LIMIT } from '../../../shared/provenanceLabel.mjs';
import { definitionOf } from '../../../shared/publicVocabulary.mjs';
import { Chips, LeaseBar, PositionName, RunnerLink, StateMark, reasonOf } from './parts';
import { Capacity } from '../courses/Capacity';
import { AcknowledgeFinding } from './TicketControls';
import type { BlocksAnswer, TicketShow } from './types';

const legName = definitionOf('leg')!.term.toLowerCase();
const stationName = definitionOf('station')!.term;

function Evidence({ ticket: t, outputs }: { ticket: TicketShow; outputs: string[] }) {
  const links = useLinkContext();
  const refs = new Map<string, string>();
  const add = (value: unknown, name: string) => {
    if (typeof value === 'string' && value && !refs.has(value)) refs.set(value, name);
  };
  add(t.station?.handoff_url, 'Hand-off');
  for (const url of t.resume?.prs ?? []) add(url, 'Reported PR');
  for (const item of t.evidence ?? []) add(item.ref, item.kind);
  for (const url of outputs) add(url, 'Recorded output');
  const available = [...refs].filter(([url]) => safeHref(url, links));
  const link = ([url, name]: [string, string]) => <div key={url}>
    <ExtLink href={url} showHost><Text value={name} />: <Text value={url} /></ExtLink>
  </div>;
  return <>
    {available.length ? available.slice(0, 2).map(link) : 'No evidence link available.'}
    {available.length > 2 && <details><summary>More evidence links ({available.length - 2})</summary>{available.slice(2).map(link)}</details>}
    {available.length < refs.size && <details><summary>References without an allowed link</summary>
      {[...refs].filter(([url]) => !safeHref(url, links)).map(([ref, name]) =>
        <div key={ref}><Text value={name} />: <Text mono value={ref} /></div>)}
    </details>}
  </>;
}

export function TicketStatus({ ticket: t, repository, blocks, outputs }: { ticket: TicketShow; repository: string; blocks: Read<BlocksAnswer>; outputs: string[] }) {
  const now = useClock();
  const links = useLinkContext();
  const states = [t.state, ...(t.reasons ?? [])];
  const claim = states.includes('running') && t.state !== 'closed' ? t.claim : null;
  const start = claim?.leg_started_at ?? claim?.claimed_at;
  const finished = t.state === 'closed';
  const next = t.position?.next_leg;
  const pending = states.includes('unconfirmed');
  const ready = t.state === 'ready';
  const queue = `${pathOf('repository/tickets', { repository })}?state=ready`;
  const knownPosition = Number.isSafeInteger(t.ready_position) && (t.ready_position ?? 0) > 0;
  const nextName = next && <PositionName id={next} labels={t.labels?.legs} />;
  const person = states.includes('waiting-person');
  const why = reasonOf(t, repository);
  const stored = blocks.data?.blocks ?? [];
  const decision = `${pathOf('repository/conditions', { repository })}?${new URLSearchParams({ ticket: t.ticket_id })}`;
  const hold = t.overrides?.hold;
  const other = (blocks.data?.other ?? []).filter(({ kind }) =>
    !((kind === 'claimed' && claim) || (kind === 'hold' && (hold || states.includes('held')))
      || (kind === 'fence-pending' && t.fence) || (kind === 'unconfirmed-end' && states.includes('unconfirmed'))
      || (kind === 'backoff' && t.state === 'backing-off') || (kind === 'waiting_on' && t.state === 'suspended')));
  return (
    <Section title="Current status">
      {pending && <p>{why} <Link to={pathOf('repository/sync', { repository })}>Check Sync</Link></p>}
      {ready && <p>Ready{nextName ? <> for {nextName}</> : null} · <Link to={queue}>
        {knownPosition ? <>#{t.ready_position} in the repository queue</> : 'View repository queue'}</Link></p>}
      {finished && <p>{why}{!t.detail?.end && ' · Outcome unavailable'}
        {t.detail?.at == null ? ' · Closure time unavailable' : <> · <UtcTime at={t.detail.at} exact /></>}</p>}
      <KeyValues rows={[
        ['State', <StateMark state={t.state} />],
        ...(states.length > 1 ? [['Also', <Chips names={states.slice(1)} empty="none" />] as const] : []),
        ...(!finished && !t.position ? [[stationName, states.includes('suspended') ? 'Unplaced' : 'Position unavailable'] as const] : []),
        ...(t.position ? [[`Last ${stationName.toLowerCase()}`, <PositionName id={t.position.station} labels={t.labels?.stations} />] as const] : []),
        ...((next && (ready || next === claim?.leg)) ? [] : [[`Next ${legName}`, finished ? 'None — ticket finished' : nextName || (t.position ? `No ${legName} is queued` : 'Selection unavailable')] as const]),
        ...(t.overrides?.expedite ? [['Priority override', 'Expedited'] as const] : []),
        ...(claim && !finished ? [
          ['Runner', <RunnerLink runner={claim} repository={repository} />],
          [claim.run_id || claim.leg_started_at != null ? `Running ${legName}` : `Offered ${legName}`, <>
            <PositionName id={claim.leg ?? 'Not recorded'} labels={t.labels?.legs} />
            {typeof start === 'number' && Number.isFinite(start) ? <> · {span(Math.max(0, now - start))} elapsed{claim.leg_started_at == null ? ' since claim' : ''}</> : null}
            {claim.alive === false ? ' · runner silent' : null}
          </>],
          ['Current session', claim.alive === false ? 'Runner silent' : claim.session_url ? <><ExtLink href={claim.session_url} kind="session" showHost join={claim.session_join === true ? claim.claim_id : null} />{!safeHref(claim.session_url, links, 'session') ? ' — reported link unavailable here' : null}</> : 'No session reported'],
        ] as const : []),
        ['Ticket source', safeHref(t.web_url, links) ? <ExtLink href={t.web_url} showHost><Text mono value={t.path ?? t.web_url} /></ExtLink>
          : <>Source link unavailable{t.path ? <> · <Text mono value={t.path} /></> : null}</>],
        ['Evidence', <Evidence ticket={t} outputs={outputs} />],
      ]} />
      {!finished ? <div className="tp-reasons">
        {person ? <p><Link to={decision}>View the outstanding decision</Link>{t.decisions?.length ? <> · Asked: <Chips names={t.decisions.map(d => d.asks)} /></> : null}</p> : null}
        {why && !pending && !['waiting-person', 'blocked'].includes(t.state) && !(t.state === 'suspended' && !next && t.detail?.reason === 'No leg is queued') ? <p>{t.state === 'ready' ? (t.capacity ? 'One reported check · ' : 'Offer delay: ') : null}{why}</p> : null}
        {t.capacity && <Capacity capacity={t.capacity} repository={repository} />}
        {hold && t.state !== 'held' ? <p>{reasonOf({ ticket_id: t.ticket_id, position: t.position, state: 'held', detail: hold }, repository)}</p> : null}
        {states.includes('awaiting-sync') && !pending ? <p>{t.state !== 'awaiting-sync' ? 'Waiting for a sync after the last claim ended. ' : null}<Link to={pathOf('repository/sync', { repository })}>Check Sync</Link></p> : null}
        {t.fence ? <p>A reaped claim’s fence is pending on <Text value={t.fence.hostname} />{t.fence.since != null ? <> · <RelTime at={t.fence.since} /></> : null}. Nothing can claim the ticket until the runner reports the fence or an administrator clears it.</p> : null}
        {blocks.error ? <ErrorNote error={blocks.error} what="The blocks read" /> : !blocks.data ? <Loading /> : null}
        {(stored.length > 0 || states.includes('blocked')) ? <>
          <h3>Recorded blocks</h3>
          {stored.length ? <ul>{stored.map((b, i) => <li key={i}>
            {b.binds === 'advice' ? 'Advisory: ' : null}
            {b.kind === 'capability' ? reasonOf({ ticket_id: t.ticket_id, position: t.position, state: 'blocked', detail: { kind: b.kind, ref: b.ref, leg: b.leg } }, repository)
              : <><Text value={b.kind} />: {b.kind === 'ticket' ? <TicketLink id={b.ref} repository={repository} /> : <Text mono value={b.ref} />}</>}
            {b.leg ? <> · for <Text mono value={b.leg} /></> : ' · every leg'} · since <UtcTime at={b.since} />{b.until != null ? <> · until <UtcTime at={b.until} /></> : null}{b.why ? <> · <Text value={b.why} /></> : null}
          </li>)}</ul> : <p>{reasonOf({ ticket_id: t.ticket_id, position: t.position, state: 'blocked', detail: t.state === 'blocked' ? t.detail : {} }, repository)}</p>}
        </> : null}
        {other.map(({ kind, detail }, i) => {
          const d = detail as Record<string, unknown> | null;
          if (kind === 'backoff') return <p key={i}>Retry delayed until <UtcTime at={d?.retry_after} />.</p>;
          if (kind === 'waiting_on') return <p key={i}><Text mono value={d?.leg} /> is waiting on <Text value={d?.on} />.</p>;
          if (kind === 'bars') return <p key={i}>Available runners are barred by tag <Text mono value={d?.tag} />.</p>;
          return <details key={i}><summary>Other reported reason: <Text value={kind} /></summary><JsonText value={detail} /></details>;
        })}
        {t.waits_for?.length ? <p>Posted dependencies (must finish before any leg starts): {t.waits_for.map((id, i) => <span key={id}>{i ? ', ' : ''}<TicketLink id={id} repository={repository} /></span>)}</p> : null}
      </div> : null}
      <OpenItems t={t} repository={repository} />
    </Section>
  );
}

function OpenItems({ t, repository }: { t: TicketShow; repository: string }) {
  const conditions = t.conditions ?? [];
  const scope = t.scope ?? [];
  return <>
    {conditions.length ? <div><h3>Open conditions</h3><ul aria-label="Open conditions">{conditions.map((c) => {
      const to = pathOrNull('repository/conditions/{condition}', { repository, condition: String(c.condition_id) });
      return <li key={c.condition_id}>
        {to ? <Link to={to}><Text value={c.type} /> (#{c.condition_id})</Link> : <Text value={c.type} />}
        {c.severity ? <> · <Text value={c.severity} /></> : null}{c.leg ? <> · <Text mono value={c.leg} /></> : null}
        {c.restarts?.length ? <> · choices: <Text value={c.restarts.join(', ')} /></> : null}
      </li>;
    })}</ul></div> : null}
    {scope.length ? <Table label="Open scope findings" rows={scope} rowKey={(f) => f.id} columns={[
      { head: 'Finding', cell: (f) => <><Text value={f.kind} /> · <Text mono value={f.target} />{f.ref ? <> · <Text mono value={f.ref} /></> : null}</> },
      { head: 'Raised', cell: (f) => <RelTime at={f.at} /> },
      { head: 'Action', cell: (f) => <AcknowledgeFinding finding={f.id} repository={repository} ticket={t.ticket_id} /> },
    ]} /> : null}
  </>;
}

export function TicketMetadata({ ticket: t, repository }: { ticket: TicketShow; repository: string }) {
  // Only substitute a simple qualified ID into the reviewed terminal examples.
  const ticket = TICKET_ID.test(t.ticket_id) ? t.ticket_id : 'TICKET';
  const lw = t.last_written_by;
  const label = provenanceLabel(lw);
  const c = t.claim;
  return <Section title="Ticket metadata and CLI">
    <details><summary>Source, course path and CLI guidance</summary>
      <KeyValues rows={[
        ['Course', <Text mono value={t.course ?? t.course_id ?? '—'} />],
        ['Tags', <Chips names={t.tags ?? []} empty="none" />],
        ['Requires', <Chips names={t.requires ?? []} unmet={t.requires_unmet} empty="none" />],
        ...(t.parent ? [['Parent', <TicketLink id={t.parent} repository={repository} />] as const] : []),
        ['Source', t.web_url ? <ExtLink href={t.web_url} showHost><Text mono value={t.path ?? t.web_url} /></ExtLink> : <Text mono value={t.path ?? 'No forge page'} />],
        ...(lw ? [['Last written by', <><Text value={lw.pusher ?? '—'} />{lw.commit ? <> at <Text mono value={shortSha(lw.commit)} /></> : null}{lw.at != null ? <> · <RelTime at={lw.at} /></> : null}{label ? <> <span className="chip">{label}</span> <span className="mut">{PROVENANCE_LIMIT}</span></> : null}</> ] as const] : []),
        ...(t.position?.next_source ? [['Next leg named by', <Text value={t.position.next_source} />] as const] : []),
        ...(t.implied_station && t.implied_station !== t.position?.station ? [['Station suggested by sync', <Text value={t.implied_station} />] as const] : []),
        ...(t.station?.path?.length ? [['Course path', <ol className="tp-path">{t.station.path.map((s, i) => <li key={i}><Text mono value={s.leg} /> → <Text mono value={s.reached} /></li>)}</ol>] as const] : []),
        ...(t.station?.handoff_url ? [['Hand-off', <ExtLink href={t.station.handoff_url} showHost />] as const] : []),
      ]} />
      {definitionOf('ticket')?.syntax.map(usage => (
        <p key={usage} className="tp-cli"><CliLine>baton {usage.replace('TICKET', ticket)}</CliLine></p>
      ))}
    </details>
    {c || t.resume || t.fence ? <details><summary>Claim and resume details</summary>
      {c ? <>
        <KeyValues rows={[
          ['Claim ID', <Text mono value={c.claim_id} />], ['Run ID', <Text mono value={c.run_id} />],
          ['Lease', <LeaseBar from={c.claimed_at} to={c.lease_ends_at} />],
          ['Attempt', <><Text value={c.attempt} /> of <Text value={c.max_runs} /></>],
          ...(c.deadline_at != null ? [['Deadline', <UtcTime at={c.deadline_at} />] as const] : []),
          ...(c.next_backoff_until != null ? [['Backoff until', <UtcTime at={c.next_backoff_until} />] as const] : []),
          ...(c.log_dir ? [['Log directory', <Text mono value={c.log_dir} />] as const] : []),
        ]} />
      </> : null}
      {t.fence ? <p>Fenced claim ID: <Text mono value={t.fence.claim_id} /></p> : null}
      {t.resume ? <p className="tp-resume">Last claim ended: <Text value={t.resume.end_reason} /> · <UtcTime at={t.resume.ended_at} />
        {t.resume.branches?.map((b) => <span key={b}> · <Text mono value={b} /></span>)}
        {t.resume.prs?.map((p) => <span key={p}> · <ExtLink href={p} /></span>)}
      </p> : null}
    </details> : null}
  </Section>;
}
