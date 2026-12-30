// BoardScreen.tsx — S-BTN-463: shared offer advice, attention and the arena's live work.
import { Controls } from '../../app/controls/Controls';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RUNNING_SECTION, titleOf } from '../../app/nav';
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { span } from '../../lib/format';
import { ExtLink } from '../../lib/links';
import { useRead } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import { Empty, Loading, PageHeader, RelTime, Section, StatusMark, useClock } from '../../lib/ui';
import type { NeedsYou } from '../conditions/types';
import type { ScreenProps } from '../contract';
import { Chips, Expedite, LeaseBar, OfferRunnerPicker, Rank, RunnerLink, TicketLink, offerViewLabel, readyRefusal, useTicketPages } from '../tickets/parts';
import { queueHealthPath } from '../queueHealth/filters';
import type { BoardAnswer, TicketRow, TicketsAnswer } from '../tickets/types';
import { SoakPanel } from './SoakReport';
import { AttentionSummary, BoardReadError, OfferIssues, TicketSummary, visibleData } from './BoardOverview';
import '../tickets/tickets.css';
import './board.css';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function TicketCell({ row, repository }: { row: TicketRow; repository: string }) {
  return <TicketLink id={row.ticket_id} title={row.title} repository={repository} />;
}

function ReadyRow({ row, repository, runner, sharedIntake }: { row: TicketRow; repository: string; runner: string; sharedIntake: boolean }) {
  const runners = Array.isArray(row.eligible_runners) ? row.eligible_runners : null;
  const intake = sharedIntake && row.failed_rule === 'intake';
  const report = intake && queueHealthPath(repository, row.ticket_id, row.position?.next_leg);
  const refusal = runners?.length === 0 && !intake ? readyRefusal(row, repository) : null;
  return (
    <tr className="tk-row">
      <th scope="row" className="tk-id"><TicketCell row={row} repository={repository} /><Expedite row={row} /></th>
      <td data-label="Rank"><Rank row={row} />{row.ready_position != null ? <> · {runner ? 'offer' : 'queue'} #{row.ready_position}</> : runner ? ' · no offer position' : null}</td>
      <td data-label="Requires"><Chips names={row.requires ?? []} unmet={row.requires_unmet} empty="none" /></td>
      <td data-label="Who can take it">
        {intake ? <StatusMark tone="warn" label={<><a href="#offer-issues">See shared offer pause</a>{report && <> · <Link to={report}>Queue health</Link></>}</>} />
          : runners === null ? <span className="mut">—</span>
          : refusal ? <StatusMark {...refusal} />
            : runners.map((w, i) => <span key={w.runner_id}>{i ? ', ' : ''}<RunnerLink runner={w} repository={repository} /></span>)}
        {row.protocol_refusals?.map((w) => <div key={w.runner_id}>
          <RunnerLink runner={w} repository={repository} />: CLI does not declare support for <Text mono value={w.missing_protocol.join(', ')} />
        </div>)}
      </td>
    </tr>
  );
}

function RunningRow({ row, repository }: { row: TicketRow; repository: string }) {
  const now = useClock();
  const d = row.detail ?? {};
  const since = num(d.since);
  const wait = num(d.condition_wait);
  const condition = wait !== null ? pathOrNull('repository/conditions/{condition}', { repository, condition: String(wait) }) : null;
  return (
    <tr className="tk-row">
      <th scope="row" className="tk-id"><TicketCell row={row} repository={repository} /></th>
      <td data-label="Rank"><Rank row={row} /></td>
      <td data-label="Runner"><RunnerLink runner={{ runner_id: d.runner_id as number, hostname: d.hostname as string, session_name: d.session_name as string }} repository={repository} /></td>
      <td data-label="Step">{d.leg != null ? <Text mono value={d.leg} /> : <span className="mut">—</span>}</td>
      <td data-label="Step page">{d.session_url
        ? <ExtLink kind="session" href={d.session_url} showHost join={d.session_join === true ? num(d.claim_id) : null} />
        : <span className="mut">{d.session_link === true ? 'Link unavailable' : 'No step page reported'}</span>}</td>
      <td data-label="Running for">{since !== null ? span(Math.max(0, now - since)) : <span className="mut">—</span>}</td>
      <td data-label="Lease"><LeaseBar from={d.since} to={d.lease_ends_at} /></td>
      <td data-label="Notes">
        {d.stalled === true ? <StatusMark tone="warn" label="stalled" title="Alive, with no activity for over two hours" /> : null}
        {d.alive === false ? <StatusMark tone="bad" label="runner silent" /> : null}
        {wait !== null ? <span className="bd-wait">{condition ? <Link to={condition}>waits on condition <Text mono value={wait} /></Link> : <>waits on condition <Text mono value={wait} /></>}</span> : null}
        {d.stalled !== true && d.alive !== false && wait === null ? <span className="mut">—</span> : null}
      </td>
    </tr>
  );
}

function HostFlaky({ report, repository }: { report: NonNullable<BoardAnswer['host_flaky']>; repository: string }) {
  return <Section title="Tests that passed on rerun" hint="The full suite timed out, but each affected file passed alone. Merge still requires a clean full run.">
    <h3>Recovered runs by file (last 7 days)</h3>
    {report.truncated ? <p>Counts include only the latest 1,000 recoveries in this window.</p> : null}
    <ul>{report.counts.map(({ file, runs }) => <li key={file}><Text mono value={file} />: {runs} {runs === 1 ? 'run' : 'runs'}</li>)}</ul>
    <h3>Latest recovered runs (up to 20)</h3>
    <ul>{report.recent.map(({ ticket_id, run, value }) => <li key={`${ticket_id}:${run}`}>
      <TicketLink id={ticket_id} repository={repository} />: run {run} on <Text value={value.host} />
      <ul>{value.files.map(({ file, seconds }, i) => <li key={i}><Text mono value={file} />: {seconds} s</li>)}</ul>
    </li>)}</ul>
  </Section>;
}

export function BoardScreen({ params }: ScreenProps) {
  const repo = params.repository;
  const base = `/v1/repositories/${encodeURIComponent(repo)}`;
  const [selection, select] = useState({ repo, runner: '' });
  const runner = selection.repo === repo ? selection.runner : '';
  const board = useRead<BoardAnswer>(`${base}/board`);
  const needs = useRead<NeedsYou>(`${base}/needs-you`);
  const ready = useRead<TicketsAnswer>(`${base}/tickets?state=ready${runner ? `&offer_runner=${encodeURIComponent(runner)}` : ''}`);
  const running = useTicketPages(`${base}/tickets?state=running`, true);
  const closed = useRead<TicketsAnswer>(`${base}/tickets?state=closed-today`);
  // Each response has arena-wide counts, regardless of its row filter.
  const counts = [running.first, ready, closed].find((read) => !read.error && read.data) ?? running.first;
  const readyData = visibleData(ready);
  const readyRows = Array.isArray(readyData?.tickets) ? readyData.tickets : [];
  const currentConditions = !needs.error && Array.isArray(needs.data?.conditions) ? needs.data.conditions : [];
  const boardData = visibleData(board);
  const granted = boardData?.granted_capabilities;
  const adoptions = boardData?.running_diagnostics?.adoptions;
  const ticketsPath = pathOrNull('repository/tickets', { repository: repo });
  const queueQuery = new URLSearchParams({ state: 'ready', ...(runner ? { offer_runner: runner } : {}) });
  const queueHealth = pathOrNull('repository/queue-health', { repository: repo });
  const readyPending = (ready.data === undefined && !ready.error) || needs.loading;
  const wasReadyPending = useRef(readyPending);
  useLayoutEffect(() => {
    // Shared issues are above the anchor. Their first response can push Running out of view.
    if (wasReadyPending.current && !readyPending && window.location.hash === `#${RUNNING_SECTION}`) {
      const heading = document.getElementById(RUNNING_SECTION);
      if (heading && document.activeElement === heading) heading.scrollIntoView?.();
    }
    wasReadyPending.current = readyPending;
  }, [readyPending]);
  useEffect(() => {
    let frame = 0;
    const followRunning = () => {
      window.cancelAnimationFrame(frame);
      if (window.location.hash !== `#${RUNNING_SECTION}`) return;
      // The shell or the board may not have been mounted when the browser first saw the hash.
      frame = window.requestAnimationFrame(() => {
        const heading = document.getElementById(RUNNING_SECTION);
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView?.();
      });
    };
    followRunning();
    window.addEventListener('popstate', followRunning);
    window.addEventListener('hashchange', followRunning);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('popstate', followRunning);
      window.removeEventListener('hashchange', followRunning);
    };
  }, []);
  return (
    <>
      <PageHeader title={titleOf('repository/board')} sub="The repository as it stands: what is running, and what is ready, in Baton’s order." />
      <OfferIssues repository={repo} conditions={currentConditions} ready={ready.error ? [] : readyRows} />
      <TicketSummary repository={repo} countRead={counts} closed={closed} />
      <AttentionSummary repository={repo} read={needs} />
      <Section title="Active claims" anchor={RUNNING_SECTION}>
        {visibleData(running.first) ? <BoardReadError read={running.first} label="Running claims" /> : null}
        <ReadGate read={running.first} entity="running claims">
          {() => (running.rows.length === 0 ? <Empty>No ticket is claimed.</Empty> : (
            <div className="table-wrap tk-wrap">
              <table className="table tk-table bd-running" aria-label="Running tickets">
                <thead><tr><th scope="col">Ticket</th><th scope="col">Rank</th><th scope="col">Runner</th><th scope="col">Step</th><th scope="col">Step page</th><th scope="col">Running for</th><th scope="col">Lease</th><th scope="col">Notes</th></tr></thead>
                <tbody>{running.rows.map((row) => <RunningRow key={row.ticket_id} row={row} repository={repo} />)}</tbody>
              </table>
            </div>
          ))}
        </ReadGate>
        {running.loading ? <Loading what="more claims" /> : null}
        {running.laterError ? <BoardReadError read={running.laterError} label="More running claims" /> : null}
        {boardData?.running_diagnostics?.fence_pending.length ? <ul aria-label="Pending fences">
          {boardData.running_diagnostics.fence_pending.map((f) => <li key={f.id}>
            <TicketLink id={f.ticket_id} repository={repo} />: fence pending on <Text value={f.hostname} />
            {f.fence_deadline != null ? <> · reap deadline <RelTime at={f.fence_deadline} /></> : null}
          </li>)}
        </ul> : null}
        {boardData?.running_diagnostics?.unacknowledged_releases.length ? <ul aria-label="Unacknowledged releases">
          {boardData.running_diagnostics.unacknowledged_releases.map((r) => <li key={r.id}>
            <TicketLink id={r.ticket_id} repository={repo} />: release not acknowledged by runner <Text value={r.to_runner_id} /> · sent <RelTime at={r.sent_at} />
            {r.reap_deadline != null ? <> · reap deadline <RelTime at={r.reap_deadline} /></> : null}
          </li>)}
        </ul> : null}
      </Section>
      {adoptions?.length ? (
        <Section title="Adoptions" count={adoptions.length} tone="warn" hint="A session asks to take over a claim made in git.">
            <ul className="needs-list">
              {adoptions.map((a, i) => (
                <li className="needs-row" key={`${textOf(a.ticket_id)} ${i}`}>
                  <span className="needs-kind tone-warn"><span className="needs-glyph" aria-hidden="true">▲</span><span>Adoption asked for</span></span>
                  <div className="needs-main">
                    <div className="needs-title"><TicketLink id={a.ticket_id} repository={repo} /></div>
                    <div className="needs-detail">
                      <span>by <Text mono value={a.session_name} /> on <Text mono value={a.hostname} /> (runner <Text mono value={a.runner_id} />)</span>
                      <span>holding it now: <Text mono value={a.legacy_session} /></span>
                      <span>asked <RelTime at={a.requested_at} /></span>
                    </div>
                  </div>
                  <div className="needs-act">
                    <Controls view="repository/board" allowed={['adoption.confirm']} target={{ ticket: textOf(a.ticket_id), runner: textOf(a.session_name), claim: textOf(a.claim_id) }} label="Adoption" />
                  </div>
                </li>
              ))}
            </ul>
        </Section>
      ) : null}
      <Section title="Up next" hint={offerViewLabel(readyData?.offer_view) ?? 'Repository queue; actual offers depend on the runner'}>
        {queueHealth ? <p><Link to={queueHealth}>{titleOf('repository/queue-health')}</Link></p> : null}
        <OfferRunnerPicker base={base} value={runner} onChange={(runner) => select({ repo, runner })} />
        {readyData ? <BoardReadError read={ready} label="Ready queue" /> : null}
        <ReadGate read={ready} entity="ready queue">
          {() => readyRows.length === 0 ? <Empty>No ticket is ready.</Empty> : (
            <div className="table-wrap tk-wrap">
              <table className="table tk-table bd-ready" aria-label="Ready tickets">
                <thead><tr><th scope="col">Ticket</th><th scope="col">Rank</th><th scope="col">Requires</th><th scope="col">Who can take it</th></tr></thead>
                <tbody>{readyRows.slice(0, 8).map((row) => <ReadyRow key={row.ticket_id} row={row} repository={repo} runner={readyData?.offer_view === 'unavailable' ? '' : runner} sharedIntake={!ready.error} />)}</tbody>
              </table>
            </div>
          )}
        </ReadGate>
        {ticketsPath ? <p><Link to={`${ticketsPath}?${queueQuery}`}>Open full ready queue</Link></p> : null}
      </Section>
      <BoardReadError read={board} label="Board diagnostics" />
      <details className="section bd-diagnostics">
        <summary>Diagnostics{boardData?.host_flaky ? ' - tests passed on rerun' : ''}</summary>
        <SoakPanel key={repo} base={base} />
        {boardData?.host_flaky ? <HostFlaky report={boardData.host_flaky} repository={repo} /> : null}
        {granted?.length ? <Section title="Granted capabilities"><Chips names={granted} /></Section> : null}
      </details>
    </>
  );
}
