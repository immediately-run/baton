import { Link, pathOrNull } from '../../app/router';
import { ExtLink } from '../../lib/links';
import { Text, textOf } from '../../lib/Text';
import { RelTime, UtcTime } from '../../lib/ui';
import { AUTHORITY, isInteraction, type InboxEntry } from './inbox';
import { KindMark, Options, QUESTION_KIND, QuestionLink, Severity, TicketLink, UnrankedDetail, WaitingTickets } from './kit';
import { causeOf, DecisionContext, RestartControls } from './RestartControls';
import { PostedDecisionRow } from './PostedDecisions';
import type { Condition, Question } from './types';

function WaitingCount({ entry }: { entry: InboxEntry }) {
  return entry.waiting != null ? <strong>{entry.partial ? 'At least ' : ''}{entry.waiting} waiting</strong> : <span>Impact unavailable</span>;
}

function QuestionRow({ question, repository, entry }: { question: Question; repository: string; entry: InboxEntry }) {
  return (
    <li className="needs-row">
      <KindMark kind={QUESTION_KIND} />
      <div className="needs-main">
        <div className="needs-title">
          <TicketLink id={question.ticket_id} title={question.title} repository={repository} />
        </div>
        <div className="needs-detail">
          <span>leg <Text mono value={question.leg} /></span>
          {question.asks ? <span>asks <Text mono value={question.asks} /></span> : null}
          <Severity value={question.severity} />
          <span>{AUTHORITY[entry.authority]}</span>
          <span>queued <RelTime at={entry.since} /></span>
          <WaitingCount entry={entry} />
          {question.expires_at != null ? <span>expires <RelTime at={question.expires_at} /></span> : null}
          <QuestionLink url={question.url} />
        </div>
        <Options question={question} />
        <details className="inbox-detail">
          <summary>Waiting tickets · <Text value={question.ticket_id} /></summary>
          <WaitingTickets waiting={question.waiting} repository={repository} />
        </details>
      </div>
    </li>
  );
}

function ConditionRow({ condition, repository, entry }: { condition: Condition; repository: string; entry: InboxEntry }) {
  const kind = causeOf(condition);
  const queueHealth = condition.type === 'baton.queue-health';
  const oldForm = condition.type === 'baton.old-form';
  const recovery = condition.type === 'baton.queue-over' && condition.detail?.course
    ? pathOrNull('repository/courses/{course}', { repository, course: condition.detail.course }) : null;
  const page = oldForm ? null : queueHealth ? pathOrNull('repository/queue-health', { repository })
    : pathOrNull('repository/conditions/{condition}', { repository, condition: textOf(condition.condition_id) });
  const interact = isInteraction(textOf(condition.type));
  const personNeed = condition.type === 'baton.person-need';
  return (
    <li className="needs-row">
      <KindMark kind={kind} type={condition.type} />
      <div className="needs-main">
        <div className="needs-title">
          {condition.detail?.runner ? <span>Runner <Text mono value={condition.detail.runner} /></span>
            : condition.detail?.runners ? <span><Text value={condition.detail.runners} /> runners</span>
              : condition.ticket_id ? <TicketLink id={condition.ticket_id} repository={repository} /> : condition.runner_id == null ? 'Repository notice' : null}
          {condition.leg ? <span>leg <Text mono value={condition.leg} /></span> : null}
          {condition.runner_id != null ? <span>Runner <Text value={condition.runner_id} /></span> : null}
        </div>
        <div className="needs-detail">
          <Severity value={condition.severity} />
          <span>{AUTHORITY[entry.authority]}</span>
          <span>raised <RelTime at={condition.raised_at} /></span>
          <WaitingCount entry={entry} />
          {condition.type === 'baton.dependency-unconsented' && condition.detail?.target ? <span>
            Sync is blocked for <Text value={condition.detail.count} /> dependent ticket(s). Owners of <Text mono value={condition.detail.target} /> can grant consent.
          </span> : null}
          {personNeed ? <span>This ticket waits for a person to acknowledge the need with an authorized key.</span>
            : entry.authority === 'elsewhere' ? <span>This session offers no restart control; an authorized role must resolve it.</span> : null}
          {interact && !condition.url ? <span>No session link was provided to this session.</span> : null}
        </div>
        {condition.type === 'baton.capability-missing' && condition.detail?.reason ? <p><Text value={condition.detail.reason} /></p> : null}
        <DecisionContext condition={condition} repository={repository} />
        {condition.ticket_id && <details className="inbox-detail">
          <summary>View waiting tickets · <Text value={condition.ticket_id} /></summary>
          <WaitingTickets waiting={condition.waiting} repository={repository} />
        </details>}
        <RestartControls condition={condition} repository={repository} />
        <details className="inbox-detail">
          <summary>Technical details · <Text value={condition.condition_id} /></summary>
          <div className="needs-detail">
            <Text mono value={condition.type} />
            <UtcTime at={condition.raised_at} />
            {personNeed ? <span>Need <Text value={condition.detail?.index} />: <Text value={condition.detail?.text} />. Acknowledge it with <code>baton owner need met</code>.</span> : null}
            {condition.type !== 'baton.capability-missing' && condition.detail?.reason ? <Text mono value={condition.detail.reason} /> : null}
            {condition.detail?.course ? <span>Course <Text mono value={condition.detail.course} />
              {condition.detail.leg ? <> · leg <Text mono value={condition.detail.leg} /></> : null}
              {condition.detail.version != null ? <> · refused version <Text value={condition.detail.version} /></> : null}
              {condition.detail.depth != null ? <> · <Text value={condition.detail.depth} /> queued, limit <Text value={condition.detail.max_queue} /></> : null}
            </span> : null}
            {condition.detail?.capability ? <span>No runner has served <Text mono value={condition.detail.capability} /> for a day.</span> : null}
            {condition.detail?.claim != null ? <span>Claim <Text value={condition.detail.claim} /> awaits evidence from the sync.</span> : null}
            {condition.detail?.unsupported ? <span>Protocol entry not supported: <Text mono value={condition.detail.unsupported} />
              {condition.detail.client_version ? <> · runner build <Text mono value={condition.detail.client_version} /></> : null}</span> : null}
            {!interact && condition.url ? <ExtLink href={condition.url} showHost>{condition.detail?.unsupported ? 'Refused outputs' : 'where it is asked'}</ExtLink> : null}
            {Array.isArray(condition.detail?.reasons) ? condition.detail.reasons.map((reason, index) => (
              <span key={index}><Text value={reason.count} /> × <Text mono value={reason.end_reason} />{reason.error_type ? <> (<Text value={reason.error_type} />)</> : null}</span>
            )) : null}
          </div>
          <UnrankedDetail condition={condition} repository={repository} />
          {oldForm ? <p>Arena owners: move notification delivery off couriers. Remove personal courier registrations and have runner operators omit the couriers field from heartbeats, even when the list is empty. This warning clears automatically.</p> : null}
          {condition.detail?.codes?.length ? <ul>{condition.detail.codes.map(({ code, count }) =>
            <li key={code}><Text value={oldForm && code === 'personal-courier' ? 'Personal courier keys' : oldForm && code === 'runner-heartbeat' ? 'Runner sessions sending the couriers field' : code} />: <Text value={count} /></li>)}</ul> : null}
        </details>
      </div>
      <div className="needs-act">
        {/* R-BTN-195: the session link Baton holds for the run, a link only on an allowed host. */}
        {interact && condition.url ? <ExtLink href={condition.url} kind="session" showHost /> : null}
        {recovery ? <Link to={recovery}>Review recovery plan</Link> : page ? <Link to={page}>{queueHealth ? 'Open queue health report' : 'Resolve page'}</Link> : null}
      </div>
    </li>
  );
}

export function InboxRow({ entry, repository }: { entry: InboxEntry; repository: string }) {
  if (entry.decision) return <PostedDecisionRow decision={entry.decision} repository={repository} view="repository/conditions" authority={entry.authority} />;
  return entry.question ? <QuestionRow entry={entry} question={entry.question} repository={repository} />
    : <ConditionRow entry={entry} condition={entry.condition} repository={repository} />;
}
