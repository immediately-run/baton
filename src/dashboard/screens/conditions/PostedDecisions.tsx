// PostedDecisions.tsx — the decisions a ticket's sync posted and nobody has answered (S-BTN-467):
// the question, what each option does, and a button for each the read says this session may
// take. An option it may not take shows the CLI line that answers it with an owner's key. The
// ticket's page and Inbox draw the same component. Every value is a read's text (§12.3).
import { useId } from 'react';
import { Controls } from '../../app/controls/Controls';
import { useShell } from '../../app/shell';
import { Text } from '../../lib/Text';
import { CliLine, RelTime } from '../../lib/ui';
import { QuestionLink, TicketLink, WaitingTickets } from './kit';
import { ANSWER_ACTION, answerTarget, AUTHORITY, type Authority } from './inbox';
import type { PostedDecision } from './types';

/** The ticket's id within its repository, as `baton owner resolve` takes it. */
const localId = (id: string, repository: string) => id.startsWith(`${repository}:`) ? id.slice(repository.length + 1) : id;

function Option({ decision: d, option: o, repository, view }: { decision: PostedDecision; option: PostedDecision['options'][number]; repository: string; view: string }) {
  const { actions, permissionsIncomplete } = useShell();
  const target = permissionsIncomplete ? null : answerTarget(d, o, { actions, repository, view });
  const description = useId();
  return (
    <li>
      <span id={description} className="needs-option"><Text mono value={o.id} />{o.label ? <> — <Text value={o.label} /></> : null}{o.recommended ? ' (recommended)' : null} — <Text value={o.action} /></span>
      {target
        ? <Controls view={view} allowed={ANSWER_ACTION} label={`Answer ${d.decision_id}`} buttonLabel={`Answer ${o.id} · ${d.ticket_id} · ${d.decision_id}`}
          target={target} describedBy={description} />
        : <>
          <span className="mut">{o.answerable === false ? 'Only an owner’s key answers this one.' : 'No answer control is available here.'} Run it where the owner key is:</span>
          <CliLine>baton owner -i KEY resolve <Text value={repository} /> <Text value={localId(d.ticket_id, repository)} /> <Text value={d.decision_id} /> <Text value={o.id} /></CliLine>
        </>}
    </li>
  );
}

export function PostedDecisionRow({ decision: d, repository, view, authority }: {
  decision: PostedDecision; repository: string; view: string; authority?: Authority;
}) {
  return (
    <li className="needs-row">
      <div className="needs-main">
        {authority ? <div className="needs-title"><TicketLink id={d.ticket_id} title={d.title} repository={repository} /></div> : null}
        <div className="needs-title">{d.question ? <Text value={d.question} /> : 'A decision is open.'}</div>
        <div className="needs-detail">
          <Text mono value={d.decision_id} />
          {d.leg ? <span>leg <Text mono value={d.leg} /></span> : null}
          <span>asks <Text mono value={d.asks} /></span>
          {authority && <span>{AUTHORITY[authority]}</span>}
          {d.since != null ? <span>open since <RelTime at={d.since} /></span> : 'Age unknown'}
          <QuestionLink url={d.url} />
        </div>
        {authority && <WaitingTickets waiting={d.waiting} repository={repository} />}
        <ul className="needs-options" aria-label={`Options of ${d.decision_id}`}>
          {Array.isArray(d.options) && d.options.map((o) => <Option key={o.id} decision={d} option={o} repository={repository} view={view} />)}
        </ul>
        {!Array.isArray(d.options) ? <p>Options unavailable.</p> : d.options.length === 0 ? <p className="mut">This decision offers no option. It closes when the sync stops posting it.</p> : null}
      </div>
    </li>
  );
}

export function PostedDecisions({ decisions, repository, view }: { decisions: readonly PostedDecision[]; repository: string; view: string }) {
  if (!decisions.length) return null;
  return (
    <ul className="needs-list" aria-label="Decisions waiting for an answer">
      {decisions.map(d => <PostedDecisionRow key={JSON.stringify([d.ticket_id, d.decision_id])} decision={d} repository={repository} view={view} />)}
    </ul>
  );
}
