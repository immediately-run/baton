import { useState } from 'react';
import type { Finding, Focus, Remedy, Trigger } from '../../../shared/recovery';
import { forgeSummary } from '../../../shared/recovery';
import { Controls } from '../../app/controls/Controls';
import { Link, pathOf } from '../../app/router';
import { RelTime, useClock } from '../../lib/ui';
import { Text } from '../../lib/Text';
import { TicketLink } from '../tickets/parts';
import type { QueueRecovery } from './types';

type Example = NonNullable<QueueRecovery['groups'][number]['examples']>[number];

const reasons: Record<Trigger, string> = {
  stalled: 'Stalled claims', retry: 'Held again after retry', pattern: 'Repeated failure signal',
  idle: 'All held and idle for 15 minutes', progress: 'No queue departures for 30 minutes', manual: 'Requested investigation',
};
const questions: Record<Focus, string> = {
  priority: 'Where should I start?', retry: 'Which holds should I reconsider?',
  recurrence: 'What recurred after a retry?', runner: 'Which failures share a runner?',
};

// Each check names the evidence needed before an owner can decide.
const actions: Record<Remedy, [string, string]> = {
  gate: ['Resolve the independent block', 'Open the ticket’s prerequisites. Confirm the block disappears before lifting the hold.'],
  conflict: ['Resolve branch conflicts', 'Update the branch and wait for a fresh sync showing no conflicts and completed checks.'],
  checks: ['Inspect failing checks', 'Compare the failed checks with the base branch. Fix the regression or runner before retrying.'],
  changes: ['Address requested changes', 'Review the findings on the observed head. Check the new verdict after the fix.'],
  waiting: ['Wait for checks', 'Let the outstanding checks finish and verify the result on the same head.'],
  recurred: ['Investigate the failed retry', 'Compare the new attempt with the earlier failure. Leave the hold in place until the cause changes.'],
  revision: ['Retest the changed revision', 'The synced head differs from the last run. Confirm the new revision addresses the blocker before retrying.'],
  environment: ['Check the runner environment', 'The report mentions an environment problem. Compare the runner with a healthy one before retesting.'],
  verify: ['Review a possible retry', 'Sync found green checks, an approval and no conflicts. Verify the original blocker cleared, then try one ticket.'],
  contract: ['Repair the contract mismatch', 'Compare the recorded input or output with the step schema. Validate the corrected data before retrying.'],
  spec: ['Clarify the specification', 'Check the reported ambiguity with the owner and record the resolution on the ticket.'],
  capability: ['Find an eligible runner', 'Check the missing capability against current runner declarations before retrying.'],
  owner: ['Review the hold with its owner', 'Check the hold reason on each ticket. Keep intentional pauses in place.'],
  inspect: ['Inspect the last attempt', 'The evidence does not establish a cause. Open the ticket history and check the last failed step before deciding.'],
};

export function AttemptEvidence({ item, repository }: { item: Example; repository: string }) {
  const e = item.evidence;
  if (!e) return null;
  return <div className="mut">
    {e.claim != null && <>Claim {e.claim} · {e.attempts} ended · <RelTime at={e.ended} /> · </>}
    {e.runner != null && <Link to={pathOf('repository/runners/{runner}', { repository, runner: String(e.runner) })}>Runner {e.runner}</Link>}
    {e.failed_activity && <> · failed activity: <Text value={e.failed_activity} /></>}
    {e.gate && <> · independent block: <Text value={e.gate} /></>}
    {e.reheld && ' · held again after retry'}
    {e.forge ? <p>Sync <RelTime at={e.synced} /> · head <Text mono value={e.forge.head.slice(0, 9)} />
      {e.changed && ' (changed)'} · {forgeSummary(e.forge)}</p>
      : <p>No recent PR evidence since the attempt.</p>}
  </div>;
}

export function requestOrder(r: QueueRecovery, now: number) {
  const result = r.investigation;
  const priority = result && (result.expires == null || result.expires > now) ? result.priority ?? [] : [];
  const score = (f: Finding) => (f.remedy === 'verify' ? 100 : f.remedy === 'inspect' || f.remedy === 'owner' ? -100 : 0) + f.count;
  const rest = (r.findings ?? []).map((_, i) => i).filter(i => !priority.includes(i))
    .sort((a, b) => score(r.findings![b]) - score(r.findings![a]));
  return [...priority, ...rest];
}

export function Recommendation({ finding, items, repository, leg }: {
  finding: Finding; items: Example[]; repository: string; leg: string;
}) {
  const [title, step] = actions[finding.remedy];
  const first = items[0];
  const recurring = finding.matches >= 3 || finding.reheld > 0 || (finding.history?.held ?? 0) >= 2 ||
    (finding.count >= 3 && ['checks','conflict','contract','capability'].includes(finding.remedy));
  const strong = ['gate','conflict','checks','changes','waiting','contract','spec','capability','revision','recurred'].includes(finding.remedy);
  return <>
    <h4>{title} · {items.length} {items.length === 1 ? 'ticket' : 'tickets'}{first.last_leg && <> · last step <Text mono value={first.last_leg} /></>}</h4>
    <p>{step}</p>
    <p className="mut">{strong ? 'Recorded blocker or change' : 'Cause unverified'} · {finding.decisions} open {finding.decisions === 1 ? 'decision' : 'decisions'}
      {finding.runners > 0 && ` · ${finding.runners} distinct runner${finding.runners === 1 ? '' : 's'}`}
      {finding.matches >= 2 && ` · ${finding.matches} matching error reports`}
      {finding.reheld > 0 && ` · ${finding.reheld} held again`}</p>
    {finding.history && <p>Same queue and hold reason · {finding.history.retries} {finding.history.retries === 1 ? 'retry' : 'retries'} in the last week:
      {' '}{finding.history.finished} followed by a finished step, {finding.history.held} by another hold.
      Outcomes can overlap. Based on up to 100 recent decisions.</p>}
    <div className="factory-links">{items.slice(0, 3).map(item =>
      <TicketLink key={item.ticket_id} id={item.ticket_id} repository={repository} />)}
      {items.length > 3 && <span>+{items.length - 3} below</span>}
      {first.decision != null && <Link to={pathOf('repository/conditions/{condition}', { repository, condition: String(first.decision) })}>
        Review first decision</Link>}</div>
    {recurring && <details><summary>Draft a prevention ticket</summary>
      <p>Investigate recurrence on <Text value={first.last_leg ?? leg} />: {title.toLowerCase()}.</p>
      <p>Queue: <Text value={leg} />. Affected sample: <Text value={items.map(t => t.ticket_id).join(', ')} />.
        {' '}{finding.reheld} held again after retry; largest matching error group: {finding.matches}.</p>
      <p>{prevention[finding.remedy] ?? 'Reproduce the failure and identify the earliest point where Baton could detect it.'}
        {' '}Add a regression test. Verify a fresh run advances without the same hold.</p>
    </details>}
  </>;
}

const prevention: Partial<Record<Remedy, string>> = {
  environment: 'Add a runner readiness check for the missing resource and report a specific refusal before a claim starts.',
  conflict: 'Detect branch divergence before taking the next run and route conflicts to a repair step.',
  checks: 'Compare the failing checks against the base branch and report shared failures separately from ticket regressions.',
  capability: 'Compare declared and required capabilities before dispatch and report any missing capability.',
  contract: 'Validate the producer’s output against the next step’s input schema before handoff.',
  recurred: 'Record which prerequisite changed before a retry and warn when the previous failure is still present.',
};

// Resolve follow-ups against local samples. Ticket and runner identities
// never appear in the model's comparison results.
function FollowUp({ focus, recovery, repository }: { focus: Focus; recovery: QueueRecovery; repository: string }) {
  if (focus === 'priority') return null;
  const examples = recovery.groups.flatMap(g => g.examples ?? []);
  const links = (items: Example[]) => <span className="factory-links">{items.map(t =>
    <TicketLink key={t.ticket_id} id={t.ticket_id} repository={repository} />)}</span>;
  if (focus === 'runner') {
    const runners = new Map<number, Example[]>();
    for (const t of examples) {
      const id = t.evidence?.runner;
      if (id == null) continue;
      if (!runners.has(id)) runners.set(id, []);
      runners.get(id)!.push(t);
    }
    const shared = [...runners].filter(([, items]) => items.length > 1).sort((a, b) => b[1].length - a[1].length);
    return shared.length ? <><p>Last attempts on the same runner. Check for shared infrastructure or external waits.</p>
      {shared.map(([runner, items]) => <div key={runner}>
        <Link to={pathOf('repository/runners/{runner}', { repository, runner: String(runner) })}>Runner {runner}</Link>
        {' '}· {items.length} tickets {links(items)}</div>)}</> : <p>No shared runner recorded in this sample.</p>;
  }
  const recurrence = focus === 'recurrence';
  const matches = examples.filter(t => recurrence ? t.evidence?.reheld
    : t.decision != null && (t.evidence?.remedy === 'verify' || t.evidence?.remedy === 'revision'));
  return <div>{recurrence ? 'Held again after a retry' : 'Changed revision or clean PR signals to verify'}:
    {matches.length ? links(matches) : ' none recorded in this sample.'}</div>;
}

export function Investigation({ recovery: r, course, leg, repository, featured }: {
  recovery: QueueRecovery; course: string; leg: string; repository: string; featured?: boolean;
}) {
  const [focus, setFocus] = useState<Focus>('priority');
  const [message, setMessage] = useState('');
  const now = useClock();
  const advice = r.investigation?.expires != null && r.investigation.expires <= now ? null : r.investigation;
  if (advice === undefined) return null;
  const trigger = advice?.trigger ?? r.trigger;
  return <div className="recovery-advice">
    <strong>{advice ? 'Model suggestion · unverified' : 'Recorded evidence'}</strong>
    {advice && <> · <RelTime at={advice.created} /></>}
    {trigger && <> · {reasons[trigger]}</>}
    {advice ? <>
      {advice.focus && <><p><strong>{questions[advice.focus]}</strong></p>
        <FollowUp focus={advice.focus} recovery={r} repository={repository} /></>}
      {!featured && <>
        <p><Text value={advice.hypothesis} /></p>
        {!advice.priority && <p>Check: <Text value={advice.check} /></p>}
        <p className="mut"><Text value={advice.uncertainty} /></p>
        <details><summary>Investigation sources</summary><Text value={advice.sources.join(' · ')} /></details>
      </>}
    </> : <p className="mut">No current model assessment. Showing recorded evidence only.</p>}
    {(r.notice || r.watched_since != null) && <div className="recovery-questions" onSubmit={() => setMessage('')}>
      {r.findings?.length ? <label>Investigation focus <select value={focus} onChange={event => setFocus(event.target.value as Focus)}>
        {Object.entries(questions).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select></label> : null}
      <Controls view="repository/courses/{course}" allowed={['course.investigate']}
        target={{ repository, course, leg, notice: r.notice?.id ?? 0, reraised: r.notice?.reraised ?? r.watched_since,
          focus: r.findings?.length ? focus : 'priority' }}
        buttonLabel={advice ? 'Reinvestigate' : 'Investigate now'}
        onDone={() => setMessage('Investigation completed. Only matching evidence is shown.')} />
      <span className="mut">{r.findings?.length ? 'Requires budget for two model calls.' : 'Requires budget for one model call.'}</span>
      <span role="status">{message}</span>
    </div>}
  </div>;
}
