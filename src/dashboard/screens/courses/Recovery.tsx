import { useState } from 'react';
import { Controls } from '../../app/controls/Controls';
import { useShell } from '../../app/shell';
import { Link, pathOrNull } from '../../app/router';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { RelTime, useClock } from '../../lib/ui';
import { TicketLink } from '../tickets/parts';
import { AttemptEvidence, Investigation, Recommendation, requestOrder } from './Investigation';
import type { CourseAnswer, QueueRecovery } from './types';
import './courses.css';

const reasons = new Map([
  ['owner', 'Owner holds'], ['parked', 'Parked by decision'],
  ['non-retryable:blocked', 'Reported blocked'], ['attempts-exhausted', 'Attempts exhausted'],
  ['non-retryable:contract-input', 'Input contract failed'], ['non-retryable:contract-output', 'Output contract failed'],
  ['non-retryable:capability', 'Missing capability'], ['non-retryable:spec', 'Specification problem'],
  ['scope-exceeded', 'Work exceeded its scope'],
]);
const hasDecision = (reason: string) => reason === 'attempts-exhausted' || reason.startsWith('non-retryable:');
const guidance = new Map([
  ['owner', 'Ask the owner why work was paused before lifting a hold.'],
  ['parked', 'Confirm the reason for parking with the owner before resuming.'],
  ['scope-exceeded', 'Review the scope finding with an administrator.'],
  ['non-retryable:contract-input', 'Compare the previous output with the input schema. Fix the mismatch before retrying.'],
  ['non-retryable:contract-output', 'Check the failed output against its schema before running the leg again.'],
  ['non-retryable:capability', 'Check that a live runner has the required capabilities.'],
  ['non-retryable:spec', 'Resolve the specification problem on each ticket before retrying.'],
  ['attempts-exhausted', 'Check what repeated across attempts and whether the last error has cleared.'],
]);

export function IntakeOverview({ repository }: { repository: string }) {
  const read = useRead<{ courses: { id: string; intake: string; queues: { leg: string; depth: number; max_queue: number | null }[] }[] }>(
    `/v1/repositories/${encodeURIComponent(repository)}/courses`);
  if (read.error) return <p className="mut">Course intake status unavailable.</p>;
  return read.data?.courses?.filter(c => c.intake === 'closed').map(c => {
    const to = pathOrNull('repository/courses/{course}', { repository, course: c.id });
    return <div key={c.id} className="recovery">
      <strong className="tone-warn">▲ Intake closed · <Text mono value={c.id} /></strong>
      {c.queues?.map(q => q.max_queue != null && q.depth > q.max_queue
        ? <p key={q.leg}><Text mono value={q.leg} />: {q.depth} queued · limit {q.max_queue} · {q.depth - q.max_queue} over</p> : null)}
      {to && <p><Link to={to}>Review recovery plan →</Link></p>}
    </div>;
  }) ?? null;
}

function Holds({ repository, course, leg, notice, group, onResult }: {
  repository: string; course: string; leg: string; notice: QueueRecovery['notice']; group: QueueRecovery['groups'][number];
  onResult: (message: React.ReactNode) => void;
}) {
  const { actions } = useShell();
  const [picked, setPicked] = useState<number[]>([]);
  const manual = !hasDecision(group.reason);
  const canSelect = !manual && notice != null && group.reason !== 'non-retryable:contract-input' &&
    actions.some(a => a.id === 'owner.resolve-all' && a.ui?.view?.includes('repository/courses/{course}') && a.input?.properties?.selection?.contextOnly);
  const eligible = canSelect ? (group.examples ?? []).flatMap(h => h.decision == null ? [] :
    [{ ticket_id: h.ticket_id, condition_id: h.decision }]) : [];
  const tickets = eligible.filter(t => picked.includes(t.condition_id));
  const selection = { course, leg, notice: notice?.id, reraised: notice?.reraised, reason: group.reason, tickets };
  const names = tickets.map(t => t.ticket_id).join(', ');
  const different = group.examples?.filter(t => t.last_leg && t.last_leg !== leg).length ?? 0;
  return <details>
    <summary><strong>{group.count}</strong> · <Text value={reasons.get(group.reason) ?? group.reason} /> · oldest <RelTime at={group.oldest} /></summary>
    <p>{guidance.get(group.reason) ?? 'Compare the last attempts. A shared reason can have several causes. Verify the fix on each ticket.'}</p>
    {!manual && different > 0 && <p>For {different} shown here, the last attempt was on a different leg. Check that leg’s history first.</p>}
    {eligible.length > 1 && <label><input type="checkbox" checked={tickets.length === eligible.length}
      onChange={e => setPicked(e.target.checked ? eligible.map(t => t.condition_id) : [])} /> Select all {eligible.length} visible retry decisions</label>}
    <ul>{group.examples?.map(h => {
      const decision = !manual && h.decision != null && pathOrNull('repository/conditions/{condition}', { repository, condition: String(h.decision) });
      return <li key={h.ticket_id}>
        {canSelect && h.decision != null && <input aria-label={`Select ${h.ticket_id}`} type="checkbox" checked={picked.includes(h.decision)}
          onChange={e => setPicked(e.target.checked ? [...picked, h.decision!] : picked.filter(id => id !== h.decision))} />}
        <TicketLink repository={repository} id={h.ticket_id} />
        {h.last_leg && <> · last leg <Text mono value={h.last_leg} /></>}
        {h.last_end && <> · <Text value={h.last_end} /></>}
        {decision ? <> · <Link to={decision}>Review decision</Link></> : !manual && <> · No open decision. Review the hold on the ticket.</>}
        {h.detail && <div className="mut"><Text value={h.detail} /></div>}
        <AttemptEvidence item={h} repository={repository} />
      </li>;
    })}</ul>
    {(group.examples?.length ?? 0) < group.count && <p>Showing {group.examples?.length ?? 0} of {group.count}, open decisions first, then oldest holds.</p>}
    {tickets.length > 0 && <div className="recovery-batch" key={JSON.stringify(selection)}>
      {(['retry', 'park'] as const).map(answer => <Controls key={answer} view="repository/courses/{course}" allowed={['owner.resolve-all']}
        target={{ repository, course, leg, selected: names, answer, selection, station: null, since: null, dry_run: false }}
        buttonLabel={`${answer === 'retry' ? 'Retry' : 'Park'} ${tickets.length} selected…`}
        onDone={() => {
          setPicked([]);
          onResult(<>
            {answer === 'retry' ? `Retry accepted for ${tickets.length === 1 ? names : tickets.length + ' tickets'}. Lifting a hold alone leaves the queue unchanged.`
              : `Parked ${tickets.length} tickets. These tickets still count toward the limit.`}
            <details><summary>Selected tickets · {tickets.length}</summary>
              <div className="factory-links">{tickets.map(t => <TicketLink key={t.ticket_id} id={t.ticket_id} repository={repository} />)}</div>
            </details>
          </>);
        }} />)}
    </div>}
  </details>;
}

export function useFeaturedQueue(course: CourseAnswer) {
  const now = useClock();
  return course.legs.filter(l => {
    const advice = l.queue?.recovery?.investigation;
    return l.queue?.over && l.queue.max_queue != null && advice && (advice.expires == null || advice.expires > now);
  }).sort((a, b) => (b.queue.depth - b.queue.max_queue!) - (a.queue.depth - a.queue.max_queue!))[0];
}

export function Advice({ recovery, leg }: { recovery: QueueRecovery; leg: string }) {
  const advice = recovery.investigation;
  if (!advice) return null;
  return <div className="recovery-advice">
    <strong>Model suggestion · unverified</strong> · <Text mono value={leg} /> · <RelTime at={advice.created} />
    <p><Text value={advice.check} /></p>
    <details>
      <summary>Why this check · uncertainty and sources</summary>
      <p><Text value={advice.hypothesis} /></p>
      <p>Uncertainty: <Text value={advice.uncertainty} /></p>
      <p className="mut">Sources: <Text value={advice.sources.join(', ')} /></p>
    </details>
  </div>;
}

export function RecoveryPlan({ repository, course, compact = false, stale, fold = false }: {
  repository: string; course: CourseAnswer; compact?: boolean; stale: boolean; fold?: boolean;
}) {
  const [result, setResult] = useState<React.ReactNode>(null);
  const now = useClock();
  const featured = useFeaturedQueue(course);
  if (stale) return <p className="tone-warn">Last refresh failed. Recovery guidance will resume with fresh data.</p>;
  const over = course.legs.filter(l => l.queue?.over && l.queue.max_queue != null && l.queue.depth > l.queue.max_queue);
  const watched = course.legs.filter(l => !l.queue?.over && l.queue?.recovery?.trigger);
  const targets = [...over, ...watched];
  const closed = course.intake === 'closed';
  const stations = course.stations.filter(s => s.paused);
  const full = course.legs.filter(l => l.max_concurrency != null && (l.slots_held ?? 0) >= l.max_concurrency);
  const feedback = course.entries != null;
  if (!closed && !watched.length && !stations.length && !course.deadlocks?.length && !course.detection_incomplete &&
      !(feedback && over.length) && !full.length) return result ? <div role="status">{result}</div> : null;
  const to = pathOrNull('repository/courses/{course}', { repository, course: course.course.id });
  const board = pathOrNull('repository/board', { repository });
  const health = pathOrNull('repository/queue-health', { repository });
  const affected = over.length ? over.slice(0, 1) : watched;
  const stalled = affected.reduce((sum, l) => sum + (l.queue.recovery?.stalled ?? 0), 0);
  const runs = affected.flatMap(l => l.queue.recovery?.stalled_runs ?? []);
  const sharedHost = runs.length > 1 && runs.length === stalled && runs.every(r => r.hostname === runs[0].hostname);
  const plan = <section className="recovery" aria-label="Intake recovery">
    <h3 className="tone-warn">▲ {closed ? feedback ? 'New admissions paused' : 'Automatic offers paused for new tickets'
      : 'Intake open · check affected work'}</h3>
    {closed && !feedback && <p>Existing work and expedited tickets can continue. Offers resume automatically when every queue is within its limit.</p>}
    {stations.length > 0 && <>
      <p>Check work leaving these stations first. A paused station defers new work targeting it, including expedited and direct claims. Running work still counts until it moves.</p>
      {stations.map(s => <p key={s.station}><Text mono value={s.station} /> · {s.occupancy} admitted · pauses at {s.high_watermark} · resumes at {s.low_watermark}
        {s.occupancy != null && s.low_watermark != null && <> · <strong>{s.occupancy - s.low_watermark} fewer needed</strong></>}</p>)}
      {board && <Link to={board}>Inspect running work</Link>}
    </>}
    {course.entries?.filter(e => e.paused.length).map(e => <p key={e.leg}><Text mono value={e.leg} /> · {e.pending} pending · paused by <Text value={e.paused.join(', ')} /></p>)}
    {course.detection_incomplete && <p>Deadlock check incomplete. Review ticket prerequisites and station occupancy.</p>}
    {course.deadlocks?.map(g => <p key={g.tickets.join(',')}>Deadlock · {g.tickets.length} tickets
      {g.stations.length > 0 && <> · waiting on <Text value={g.stations.join(', ')} /></>}. {g.recovery
      ? <>Check <TicketLink repository={repository} id={g.recovery} /> first. Baton allows this ticket past the station pause; other checks still apply.</>
      : <>Possible owner action needed. Check for a station still draining, then inspect prerequisites.</>}
      {' '}{g.tickets.filter(id => id !== g.recovery).map(id => <span key={id}><TicketLink repository={repository} id={id} /> </span>)}</p>)}
    {full.map(l => <p key={l.leg}><Text mono value={l.leg} /> · {l.slots_held} of {l.max_concurrency} slots in use. Check current assignments before starting more work.</p>)}
    {result && <div role="status">{result}</div>}
    {closed && !feedback && !over.length && <p>Queue details unavailable. {health && <Link to={health}>Check queue health</Link>}</p>}
    {feedback && over.length > 0 && <p>Queue warnings are separate from intake. Station watermarks control admissions on this course.</p>}
    {over.map(({ leg, from, state, queue: { depth, max_queue: limit, recovery: r } }) => limit == null ? null :
      <div key={leg} className="recovery-queue">
        <div className="recovery-counts">
          <strong><Text mono value={leg} /> · {depth} queued</strong>
          <span>Limit {limit} · <strong className="tone-warn">{depth - limit} fewer needed</strong></span>
        </div>
        <div className="recovery-meter" aria-hidden="true"><span style={{ width: `${100 * limit / depth}%` }} /></div>
        <p>{r && <><strong>{r.held === depth ? `All ${depth} held` : `${r.held} held`}</strong> · </>}
          {state.ready} ready · {state.running} running separately{r?.notice && <> · over limit since <RelTime at={r.notice.raised_at} /></>}</p>
        {r?.held === depth && <p>Runners cannot pick up any queued ticket until a hold clears.</p>}
        {r && r.held > limit && r.held < depth && <p>Even if every unheld ticket leaves, at least {r.held - limit} held tickets must also leave this queue.</p>}
        {compact && !!r?.held && <p>{r.groups.map(g => `${g.count} ${reasons.get(g.reason) ?? g.reason}`).join(' · ')}</p>}
        {!feedback && !compact && from.includes(course.stations.find(s => s.start)?.station ?? '') &&
          <p>New tickets at the start still need a direct claim or expedite to receive work while intake is closed. Normal claim checks apply.</p>}
        {r && !compact && <Investigation key={`${r.notice?.id}:${r.notice?.reraised}`} recovery={r} repository={repository}
          featured={fold && featured?.leg === leg} course={course.course.id} leg={leg} />}
      </div>)}
    {!compact && watched.map(({ leg, queue }) => <div key={leg} className="recovery-queue">
      <strong><Text mono value={leg} /> · {queue.depth} queued</strong>
      <Investigation recovery={queue.recovery!} course={course.course.id} leg={leg} repository={repository} />
    </div>)}
    {stalled > 0 && <div>
      <strong>{stalled} stalled on this course.</strong>{' '}
      {sharedHost && <>All report the same host, <Text mono value={runs[0].hostname} />. Check its health first. </>}
      Check runner activity and external waits before retrying.{' '}
      {board && <Link to={board}>Inspect running work</Link>}
      {!compact && <ul>{runs.map(run => <li key={run.claim_id}>
        <TicketLink repository={repository} id={run.ticket_id} /> · <Text value={run.leg ?? 'no active leg'} /> on <Text value={run.hostname} />
      </li>)}</ul>}
      {!compact && stalled > runs.length && <p>Showing {runs.length} of {stalled} stalled claims.</p>}
    </div>}
    {compact && to && <Link to={to}>Review recovery plan →</Link>}
    {!compact && targets.map(({ leg, queue, state }) => {
      const r = queue.recovery;
      if (!r) return null;
      const groups = r.groups.map(group => ({ group,
        open: hasDecision(group.reason) ? group.examples?.filter(t => t.decision != null).length ?? 0 : 0,
      })).sort((a, b) => b.open - a.open);
      const first = groups[0];
      const needed = r.held - (queue.max_queue ?? queue.depth);
      const order = requestOrder(r, now);
      if (order.length) {
        const sampled = r.findings!.reduce((n, f) => n + f.count, 0);
        return <div key={leg}>
          <strong>Recovery plan · <Text mono value={leg} /></strong>
          <p>Review one ticket first. Retry lifts the hold; verify a claim or departure and watch for another hold. Park keeps the hold.</p>
          {queue.over && queue.max_queue != null && <p>Net departures needed to clear the warning: {queue.depth - queue.max_queue}.
            Potential departures from the first group: {r.findings![order[0]].count}.</p>}
          {sampled < r.held && <p>Showing {sampled} of {r.held} holds. Up to 50 per reason, open decisions first.</p>}
          {r.held < queue.depth && health && <p><Link to={health}>Check capacity for {queue.depth - r.held} unheld tickets</Link></p>}
          {order.map(i => {
            const group = r.groups.find(g => g.examples?.some(h => h.finding === i));
            const items = group?.examples?.filter(h => h.finding === i);
            if (!group || !items?.length) return null;
            return <div className="recovery-step" key={`${r.notice?.id}:${r.notice?.reraised}:${i}:${items.map(h => h.decision ?? h.ticket_id).join(',')}`}>
              <Recommendation finding={r.findings![i]} items={items} repository={repository} leg={leg} />
              <Holds group={{ ...group, examples: items, count: items.length, oldest: Math.min(...items.map(h => h.since ?? group.oldest)) }}
                repository={repository} course={course.course.id} leg={leg} notice={r.notice} onResult={setResult} />
            </div>;
          })}
        </div>;
      }
      return <div key={leg}>
        <strong>Next steps · <Text mono value={leg} /></strong>
        {r.held > 0 && <>
          {needed > 0 && first?.open > 0 ? <p>Start with <strong>{reasons.get(first.group.reason) ?? first.group.reason}</strong>:
            {' '}{first.open} open {first.open === 1 ? 'decision' : 'decisions'} shown. Verify one fix and check that the ticket leaves the queue before retrying others.</p>
            : needed > 0 ? <p>Review holds with their owner. Check each ticket’s history before lifting a hold.</p>
              : <p>Check the {queue.depth - r.held} unheld tickets first. They could bring the queue within its limit without lifting any holds.</p>}
          <p className="mut">Retry lifts a hold. Only a claim or departure reduces the queue. Park keeps the hold.</p>
          {groups.map(({ group }) => <Holds key={`${r.notice?.id}:${r.notice?.reraised}:${group.reason}`} group={group} repository={repository}
            course={course.course.id} leg={leg} notice={r.notice} onResult={setResult} />)}
        </>}
        {r.held < queue.depth && <p>{state.ready > 0 ? 'Check which runners can take the remaining work.' : 'Inspect prerequisites, waits and backoff for the remaining tickets.'}{' '}
          {health && <Link to={health}>Queue health</Link>}</p>}
      </div>;
    })}
  </section>;
  return fold && !targets.some(l => l.queue.recovery?.findings?.length || l.queue.recovery?.trigger) ? <details className="course-detail">
    <summary>Recovery controls and supporting evidence</summary>{plan}
  </details> : plan;
}
