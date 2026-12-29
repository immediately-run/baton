// PostedDecisions.tsx — the decisions a ticket's sync posted and nobody has answered (S-BTN-467):
// the question, what each option does, and a button for each the read says this session may
// take. An option it may not take shows the CLI line that answers it with an owner's key. The
// ticket's page and Needs you draw the same component. Every value is a read's text (§12.3).
import { Controls } from '../../app/controls/Controls';
import { Text } from '../../lib/Text';
import { CliLine, RelTime } from '../../lib/ui';
import { QuestionLink, TicketLink } from './kit';
import type { PostedDecision } from './types';

export const ANSWER_ACTION = ['ticket.answer-decision'];

/** The ticket's id within its repository, as `baton owner resolve` takes it. */
const localId = (id: string, repository: string) => id.startsWith(`${repository}:`) ? id.slice(repository.length + 1) : id;

function Option({ decision: d, option: o, repository, view }: { decision: PostedDecision; option: PostedDecision['options'][number]; repository: string; view: string }) {
  return (
    <li>
      <span className="needs-option"><Text mono value={o.id} />{o.label ? <> — <Text value={o.label} /></> : null}{o.recommended ? ' (recommended)' : null} — <Text value={o.action} /></span>
      {o.answerable
        ? <Controls view={view} allowed={ANSWER_ACTION} label={`Answer ${d.decision_id}`} buttonLabel={`Answer ${o.id}`}
          target={{ repository, ticket: d.ticket_id, decision: d.decision_id, answer: o.id }} />
        : <>
          <span className="mut">Only an owner’s key answers this one. Run it where the key is:</span>
          <CliLine>baton owner -i KEY resolve <Text value={repository} /> <Text value={localId(d.ticket_id, repository)} /> <Text value={d.decision_id} /> <Text value={o.id} /></CliLine>
        </>}
    </li>
  );
}

export function PostedDecisions({ decisions, repository, view, tickets = false }: { decisions: readonly PostedDecision[]; repository: string; view: string; tickets?: boolean }) {
  if (!decisions.length) return null;
  return (
    <ul className="needs-list" aria-label="Decisions waiting for an answer">
      {decisions.map((d) => (
        <li className="needs-row" key={`${d.ticket_id} ${d.decision_id}`}>
          <div className="needs-main">
            {tickets ? <div className="needs-title"><TicketLink id={d.ticket_id} title={d.title} repository={repository} /></div> : null}
            <div className="needs-title">{d.question ? <Text value={d.question} /> : 'A decision is open.'}</div>
            <div className="needs-detail">
              <Text mono value={d.decision_id} />
              {d.leg ? <span>step <Text mono value={d.leg} /></span> : null}
              <span>asks <Text mono value={d.asks} /></span>
              {d.since != null ? <span>open since <RelTime at={d.since} /></span> : null}
              <QuestionLink url={d.url} />
            </div>
            <ul className="needs-options" aria-label={`Options of ${d.decision_id}`}>
              {d.options.map((o) => <Option key={o.id} decision={d} option={o} repository={repository} view={view} />)}
            </ul>
            {d.options.length === 0 ? <p className="mut">This decision offers no option. It closes when the sync stops posting it.</p> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
