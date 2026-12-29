import type { CourseMetrics, Intervention } from '../../../shared/courseMetrics';
import { Link, pathOf } from '../../app/router';
import { count, span } from '../../lib/format';
import { ExtLink } from '../../lib/links';
import { Text } from '../../lib/Text';
import { RelTime, Section, Table, useClock } from '../../lib/ui';
import { kindOf } from '../conditions/kit';
import { RunnerLink, TicketLink } from '../tickets/parts';
import { Capacity, breakdown } from './Capacity';
import { InferenceBudget } from './InferenceBudget';
import { Advice, useFeaturedQueue } from './Recovery';
import { Throughput, trend } from './Throughput';
import { seconds, type CourseAnswer } from './types';
import './factory.css';

type Props = { course: CourseAnswer; repository: string };

function Active({ course, repository }: Props) {
  const now = useClock();
  const runs = course.legs.flatMap(l => (l.runs ?? []).filter(r => r.outcome === 'running')
    .map(r => ({ ...r, median: l.window?.run_p50_s, n: l.window?.finished })))
    .sort((a, b) => Number(!!b.stalled) - Number(!!a.stalled) || a.started_at - b.started_at);
  const total = course.legs.reduce((n, l) => n + l.state.running, 0);
  return <Section title="Active runs" count={total} hint={total > runs.length ? `Showing ${runs.length} in the run list` : 'Median of finished runs in the selected window'}>
    <div className="factory-runs">
      <Table label="Active leg executions" rows={runs} rowKey={r => String(r.claim)}
        empty={total ? 'Run details unavailable in this window.' : 'No leg is running.'}
        columns={[
          { head: 'Ticket', rowHeader: true, cell: r => <TicketLink id={r.ticket_id} repository={repository} /> },
          { head: 'Leg', cell: r => <><Text mono value={r.leg} />{r.stalled && <strong className="tone-warn"> · Stalled</strong>}</> },
          { head: 'Runner', cell: r => <RunnerLink repository={repository} runner={{ runner_id: r.runner, hostname: r.hostname ?? undefined, session_name: r.session_name ?? undefined }} /> },
          { head: 'Elapsed', cell: r => span(now - r.started_at) },
          { head: 'Median', cell: r => r.median != null ? `${seconds(r.median)} (n=${r.n})` : '—' },
          { head: 'Runner activity', cell: r => <RelTime at={r.runner_activity_at} /> },
          { head: 'Session', cell: r => r.session_url || r.session_join
            ? <ExtLink href={r.session_url} kind="session" showHost join={r.session_join ? r.claim : null} /> : 'No page reported' },
        ]} />
    </div>
  </Section>;
}

function Outcome({ batch, repository }: { batch: Intervention; repository: string }) {
  const { tickets, comparison } = batch;
  const states = new Map<string, number>();
  for (const t of tickets) {
    const key = t.state + (t.leg && t.state !== 'closed' ? ' · ' + t.leg : '');
    states.set(key, (states.get(key) ?? 0) + 1);
  }
  return <div className="factory-result">
    <strong>{count(tickets.length, batch.answer === 'retry' ? 'retry' : 'park decision', batch.answer === 'retry' ? 'retries' : 'park decisions')}</strong> · <RelTime at={batch.at} />
    <p>{[...states].map(([label, n]) => `${n} ${label}`).join(' / ')}</p>
    <p>{tickets.filter(t => t.claimed).length} claimed · {tickets.filter(t => t.started).length} started a leg · {tickets.filter(t => t.moved).length} changed station
      {' · '}{tickets.filter(t => t.held_again).length} held again · {tickets.filter(t => t.reconciled).length} sent for reconciliation</p>
    <p className="mut">{comparison ? `Leg finishes on these tickets · ${span(comparison.duration)} before and after · ${comparison.before} → ${comparison.after}. Cause unknown.` : 'Waiting for a full minute to compare finishes.'}</p>
    <details><summary>Ticket outcomes</summary>
      <ul>{tickets.map(t => <li key={t.ticket_id}><TicketLink id={t.ticket_id} repository={repository} />
        {' · '}<Text value={t.state} /> {t.leg && <Text mono value={t.leg} />}
        {t.claimed && ' · claimed'}{t.started && ' · started'}{t.moved && ' · changed station'}
        {t.held_again && ' · held again'}{t.reconciled && ' · reconciliation queued'}</li>)}</ul>
    </details>
  </div>;
}

function Attention({ metrics, repository }: { metrics: CourseMetrics; repository: string }) {
  return <section className="factory-card" aria-label="Operator attention">
    <div className="factory-row"><h3>Needs attention · {metrics.decision_count + metrics.question_count}</h3>
      <Link to={pathOf('repository/conditions', { repository })}>Conditions inbox</Link>
    </div>
    {metrics.decisions.length ? <ul>{metrics.decisions.map(d => <li key={d.id}>
      <Link to={pathOf('repository/conditions/{condition}', { repository, condition: String(d.id) })}>
        <Text mono value={d.ticket_id} /> · <Text value={kindOf({ type: d.type, disposition: 'suspend' }).name ?? d.type} />
      </Link> · <Text value={d.severity} />
    </li>)}</ul> : <p>No open suspending conditions on course tickets.</p>}
    {metrics.decision_count > metrics.decisions.length && <p>Showing the {metrics.decisions.length} highest priority conditions.</p>}
    {metrics.question_count > 0 && <>
      <h3>Waiting for a person · {metrics.question_count}</h3>
      <ul>{metrics.questions.map(q => <li key={q.ticket_id}>
        <TicketLink id={q.ticket_id} repository={repository} /> · <Text value={q.leg} /> {q.severity && <Text value={q.severity} />}
      </li>)}</ul>
    </>}
    {metrics.interventions.length > 0 && <>
      <h3>Recent decisions</h3>
      {metrics.truncated && <p>Limited to 100 decisions. Groups may be partial.</p>}
      <Outcome batch={metrics.interventions[0]} repository={repository} />
      {metrics.interventions.length > 1 && <details><summary>Earlier decisions</summary>
        {metrics.interventions.slice(1).map(b => <Outcome key={b.at + b.tickets[0].ticket_id} batch={b} repository={repository} />)}
      </details>}
    </>}
  </section>;
}

export function FactoryHealth({ course, repository }: Props) {
  const { metrics, legs, stations, entries } = course;
  const closed = course.intake === 'closed';
  const paused = stations.filter(s => s.paused);
  const warnings = legs.filter(l => l.queue.over && l.queue.max_queue != null)
    .sort((a, b) => (b.queue.depth - b.queue.max_queue!) - (a.queue.depth - a.queue.max_queue!));
  const flow = metrics?.flows[0];
  const pressure = warnings.find(l => l.leg === flow?.leg) ?? warnings[0];
  const lead = pressure ?? legs.find(l => l.leg === flow?.leg);
  const group = metrics?.capacity.groups.find(g => g.leg === lead?.leg);
  const sampled = metrics && metrics.capacity.sampled < metrics.capacity.live;
  const unavailable = group && !sampled && !group.sessions.some(s => s.code === 'available');
  const runnerPaused = unavailable && group.sessions.some(s => s.code === 'paused');
  const saturated = unavailable && group.sessions.some(s => s.code === 'max-claims');
  const active = legs.filter(l => l.state.running);
  const running = active.reduce((n, l) => n + l.state.running, 0);
  const held = legs.reduce((n, l) => n + (l.state.held ?? 0), 0);
  const deadlock = !!course.deadlocks?.length;
  const stalled = metrics?.stalled ?? pressure?.queue.recovery?.stalled;
  const issue = deadlock ? 'Deadlock detected' : paused.length ? 'Station pressure' : pressure ? 'Queue over limit'
    : closed ? 'Intake paused' : stalled ? 'Stalled claims' : unavailable ? 'Ready work waiting'
      : metrics?.decision_count || metrics?.question_count || held ? 'Work needs attention' : course.refused ? 'Course file refused' : null;
  function nextStep() {
    if (deadlock) return 'Inspect the deadlock and its prerequisites.';
    if (stalled) return 'Check stalled claims and runner activity before retrying.';
    if (paused.length) return 'Check which work can leave the paused stations.';
    if (pressure && (pressure.state.held ?? 0) > pressure.queue.max_queue!) return 'Review holds. Held tickets alone exceed the queue limit.';
    if (runnerPaused) return 'Check why compatible runner sessions are paused.';
    if (saturated) return 'Check when compatible sessions will free up before lifting more holds.';
    if (unavailable) return 'Inspect the offer checks for affected tickets.';
    if (pressure) return 'Watch queue departures and inspect waits before retrying.';
    if (metrics?.decision_count) return 'Open the highest priority condition.';
    if (metrics?.question_count) return 'Check the questions waiting for a person in the inbox.';
    return held ? 'Check the reasons for the holds with their owner.' : null;
  }
  const action = nextStep();
  const featured = useFeaturedQueue(course);
  return <>
    <section className="factory-summary" aria-label="Factory health">
      <div className="factory-row">
        <h2 className={issue ? 'tone-warn' : ''}>{issue ? '▲ ' + issue : running ? 'Work in progress' : 'No active runs'}
          {pressure && <> · <Text mono value={pressure.leg} /></>}</h2>
        <span>{course.intake == null ? 'Intake unknown' : closed ? 'Intake paused' : 'Intake open'}</span>
      </div>
      {closed && !entries && <p>Automatic offers for new work are paused. Existing and expedited work can continue.</p>}
      {entries && !paused.length && pressure && <p>Station watermarks govern admissions. This queue limit is a warning.</p>}
      {paused.length > 0 && <p>{paused.map(s => <span key={s.station}><Text mono value={s.station} /> · {s.occupancy} admitted · resume at {s.low_watermark}. </span>)}
        Station limits govern new admissions. Queue limits only warn.</p>}
      <div className="factory-numbers">
        {lead && <div><strong>{lead.queue.depth}</strong><Text value={lead.leg} /> queued
          <small>{lead.state.ready} ready · {lead.state.held ?? 0} held</small></div>}
        <div><strong>{running}</strong>running<small>{active.map(l => `${l.state.running} ${l.leg}`).join(' · ') || 'No active legs'}</small></div>
        {stations.filter(s => s.end).slice(0, 2).map(s =>
          <div key={s.station}><strong>{s.arrived_today}</strong><Text value={s.station} /><small>Arrivals · last 24 h</small></div>)}
        <div><strong>{held}</strong>held<small>{metrics ? count(metrics.decision_count, 'suspending condition') : 'Across the course'}</small></div>
      </div>
      {pressure && <p><strong>{pressure.queue.depth - pressure.queue.max_queue!} fewer needed</strong> to reach the limit of {pressure.queue.max_queue}
        {warnings.length > 1 && <> · {warnings.length - 1} other queues over limit</>}.
        {closed && !entries && <> {flow?.estimate_ms != null ? `About ${span(flow.estimate_ms)} if the last three complete hours’ pace holds.` : 'No reliable reopening estimate.'}</>}</p>}
      {!flow && stalled != null && stalled > 0 && <p>{count(stalled, 'stalled claim')} detected</p>}
      {flow && <p>{trend(flow)}{stalled != null && <> · {stalled} stalled claims detected</>}</p>}
      {group && <p>For {group.tickets.length} of {lead?.state.ready} ready on <Text mono value={group.leg} />{sampled && ' (partial fleet)'} · {breakdown(group)}</p>}
      {metrics?.interventions[0] && <p>Latest {metrics.interventions[0].answer} · {count(metrics.interventions[0].tickets.length, 'ticket')}
        {' · '}{metrics.interventions[0].tickets.filter(t => t.started).length} started a leg since
        {' · '}{metrics.interventions[0].tickets.filter(t => t.held_again).length} held again{metrics.truncated && ' (partial history)'}</p>}
      {action && <p><strong>Next step</strong> · {action}</p>}
      {featured?.queue.recovery && <Advice leg={featured.leg} recovery={featured.queue.recovery} />}
      <div className="factory-links">
        <Link to={pathOf('repository/runners', { repository })}>Live runners</Link>
        <Link to={pathOf('repository/queue-health', { repository })}>Queue health</Link>
        <Link to={pathOf('repository/board', { repository })}>Board</Link>
      </div>
      <Capacity capacity={metrics?.capacity} minimum={course.course.min_runner_version} repository={repository} />
      {course.inference_budget && <InferenceBudget repository={repository} />}
    </section>
    {metrics && <div className="factory-grid">
      {!!metrics.flows.length && <Throughput flows={metrics.flows} />}
      <Attention metrics={metrics} repository={repository} />
    </div>}
    <Active course={course} repository={repository} />
  </>;
}
