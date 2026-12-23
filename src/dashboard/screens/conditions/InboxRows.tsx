import { Link, pathOrNull } from '../../app/router';
import { ExtLink } from '../../lib/links';
import { Text, textOf } from '../../lib/Text';
import { RelTime } from '../../lib/ui';
import { isInteraction, type InboxEntry } from './inbox';
import { KindMark, kindOf, Options, QUESTION_KIND, QuestionLink, Restarts, Severity, TicketLink, UnrankedDetail } from './kit';
import { RestartControls } from './RestartControls';
import type { Condition, Question, Waiting } from './types';

function WaitingTickets({ waiting, repository }: { waiting: Waiting; repository: string }) {
  const ids = waiting.ids.slice(0, 50);
  return <p>{waiting.truncated ? 'At least ' : ''}<Text value={waiting.count} /> {waiting.count === 1 ? 'ticket is' : 'tickets are'} waiting on this ticket
    {ids.length ? <>: {ids.map((id, i) => <span key={id}>{i ? ', ' : ''}<TicketLink id={id} repository={repository} /></span>)}</> : null}
    {waiting.count > ids.length ? <> (showing {ids.length})</> : null}.
  </p>;
}

function WaitingCount({ entry }: { entry: InboxEntry }) {
  return entry.waiting > 0 ? <strong>{entry.partial ? 'At least ' : ''}{entry.waiting} waiting</strong> : null;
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
          <span>queued <RelTime at={entry.since} /></span>
          <WaitingCount entry={entry} />
          {question.expires_at != null ? <span>expires <RelTime at={question.expires_at} /></span> : null}
          <QuestionLink url={question.url} />
        </div>
        <details className="inbox-detail">
          <summary>Question and choices</summary>
          <Options question={question} />
          {question.waiting ? <WaitingTickets waiting={question.waiting} repository={repository} /> : null}
        </details>
      </div>
    </li>
  );
}

function ConditionRow({ condition, repository, entry }: { condition: Condition; repository: string; entry: InboxEntry }) {
  const kind = kindOf(condition);
  const queueHealth = condition.type === 'baton.queue-health';
  const oldForm = condition.type === 'baton.old-form';
  const recovery = condition.type === 'baton.queue-over' && condition.detail?.course
    ? pathOrNull('repository/courses/{course}', { repository, course: condition.detail.course }) : null;
  const page = oldForm ? null : queueHealth ? pathOrNull('repository/queue-health', { repository })
    : pathOrNull('repository/conditions/{condition}', { repository, condition: textOf(condition.condition_id) });
  const interact = isInteraction(textOf(condition.type));
  const personNeed = condition.type === 'baton.person-need';
  const unblocks = [...new Set(condition.unblocks)];
  const hasChoices = Object.keys(condition.restarts ?? {}).length > 0;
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
        <details className="inbox-detail">
          <summary>{hasChoices ? 'Details and restarts' : 'Details'}</summary>
          <div className="needs-detail">
            <Text mono value={condition.type} />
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
          <Restarts condition={condition} />
          {condition.waiting ? <WaitingTickets waiting={condition.waiting} repository={repository} />
            : unblocks.length ? <WaitingTickets waiting={{ ids: unblocks, count: unblocks.length }} repository={repository} /> : null}
          {oldForm ? <p>Arena owners: move notification delivery off couriers. Remove personal courier registrations and have runner operators omit the couriers field from heartbeats, even when the list is empty. This warning clears automatically.</p> : null}
          {condition.detail?.codes?.length ? <ul>{condition.detail.codes.map(({ code, count }) =>
            <li key={code}><Text value={oldForm && code === 'personal-courier' ? 'Personal courier keys' : oldForm && code === 'runner-heartbeat' ? 'Runner sessions sending the couriers field' : code} />: <Text value={count} /></li>)}</ul> : null}
          <RestartControls condition={condition} repository={repository} />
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
  return entry.question ? <QuestionRow entry={entry} question={entry.question} repository={repository} />
    : <ConditionRow entry={entry} condition={entry.condition} repository={repository} />;
}
