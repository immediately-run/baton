import { useId } from 'react';
import { definitionOf } from '../../../shared/publicVocabulary.mjs';
import { Controls } from '../../app/controls/Controls';
import { useShell } from '../../app/shell';
import { Text } from '../../lib/Text';
import { UtcTime } from '../../lib/ui';
import { RESOLVE_ACTION, RESOLVE_VIEW, restartTarget } from './inbox';
import { kindOf, TicketLink } from './kit';
import type { Condition } from './types';

// R-BTN-122: the condition type names the decision. Its reason names the failure.
export function causeOf(c: Condition) {
  const kind = kindOf(c);
  if (c.type !== 'baton.retries') return kind;
  const reason = c.detail?.reason;
  const name = reason === 'non-retryable:blocked' ? 'The runner reported a blocker'
    : reason === 'attempts-exhausted' ? 'Retries exhausted'
    : reason === 'non-retryable:spec' ? 'The runner reported a specification problem'
    : reason === 'non-retryable:capability' ? 'The runner lacked a required capability'
    : reason === 'non-retryable:contract-output' ? 'The output failed validation'
    : typeof reason === 'string' && reason.startsWith('non-retryable:') ? 'Automatic retries stopped' : kind.name;
  return { ...kind, name };
}

export function DecisionContext({ condition: c, repository, next }: { condition: Condition; repository: string; next?: string | null }) {
  if (c.outcome !== 'open') return null;
  if (c.type === 'baton.stalled') return <p>Selection has been waiting too long. This closes automatically when work is queued.</p>;
  if (c.type !== 'baton.retries' && c.type !== 'baton.contract') return null;
  const retry = c.retry_context;
  const queued = retry?.next_leg ?? next;
  const reason = c.detail?.reason;
  const stopped = typeof reason === 'string' && reason.startsWith('non-retryable:');
  return <div className="decision-context">
    <p>{retry?.held === false ? 'The pause has been lifted. This decision remains open.'
      : retry?.eligible_at != null ? <>Eligible for one automatic retry from <UtcTime at={retry.eligible_at} /> if the failed work stays queued and eligible.</>
      : retry?.automatic_retry_used ? 'The automatic retry was used. The ticket is paused again.'
      : retry?.reason === 'owner' ? 'An owner has paused this ticket. Answering this decision leaves that pause in place.'
      : stopped ? 'Baton stopped retrying automatically. Leaving this decision open keeps the ticket paused.'
      : reason === 'attempts-exhausted' ? 'The failed-attempt limit was reached. Automatic retry timing is unavailable.'
      : 'Check the ticket history before deciding whether to retry.'}
      {queued && <> Next queued {definitionOf('leg')?.term.toLowerCase()}: <Text mono value={queued} />.</>}
    </p>
    {retry?.end_detail && <p>Failure: <Text value={retry.end_detail} /></p>}
    {retry?.message && retry.message !== retry.end_detail && <p>Last message: <Text value={retry.message} /></p>}
    {!retry?.end_detail && !retry?.message && <p>No further failure details available here.</p>}
    {c.ticket_id && <TicketLink id={c.ticket_id} repository={repository}>View ticket history</TicketLink>}
  </div>;
}

// A restart id is local to its condition. Preserve the supplied explanation for
// custom choices, even when their ids happen to be "retry" or "park".
function choice(c: Condition, id: string, supplied: string) {
  if (c.type === 'baton.stalled') {
    if (id === 'retry') return ['Restart the waiting period', 'Close this decision and reset the stall clock. Selection continues waiting.'];
    if (id === 'park') return ['Pause the ticket', 'Close this decision and put the ticket on hold.'];
  }
  if (c.type === 'baton.retries' || c.type === 'baton.contract') {
    const r = c.retry_context;
    if (id === 'retry') {
      if (r?.reason === 'owner' || (c.type === 'baton.retries' && r?.reason === 'non-retryable:contract-input')) {
        return ['Close the retry decision', 'The separate hold remains. Resolve it on the ticket before work can resume.'];
      }
      if (!r) return ['Close the retry decision', 'Lift the retry pause, reset failed attempts and clear the retry delay unless a separate hold remains. Other requirements still apply.'];
      return ['Allow another attempt', 'Close this decision, lift the retry pause, reset failed attempts and clear the retry delay. Other requirements still apply.'];
    }
    if (id === 'park') return [r?.held === false ? 'Pause the ticket' : 'Keep paused',
      'Close this decision and leave the ticket paused. The pause can be lifted later from the ticket page.'];
  }
  return [`Choose ${id}`, supplied];
}

function Restart({ condition: c, repository, id, supplied }: { condition: Condition; repository: string; id: string; supplied: string }) {
  const { actions, permissionsIncomplete } = useShell();
  const target = permissionsIncomplete ? null : restartTarget(c, id, repository, actions);
  const description = useId();
  const [label, effect] = choice(c, id, supplied);
  return <li>
    <div id={description}>
      <Text mono value={id} />{id === c.default && <span className="mut"> (default)</span>}
      {effect && <> — <Text value={effect} /></>}
    </div>
    {target && <Controls view={RESOLVE_VIEW} allowed={RESOLVE_ACTION} label={`Condition ${c.condition_id}`}
      buttonLabel={`${label} · ${c.ticket_id ?? 'Condition'} #${c.condition_id}`} describedBy={description} target={target} />}
  </li>;
}

export function RestartControls({ condition, repository }: { condition: Condition; repository: string }) {
  const entries = Object.entries(condition.restarts ?? {});
  return entries.length ? <ul className="needs-restarts resolution-options" aria-label="Resolution options">
    {entries.map(([id, supplied]) => <Restart key={id} condition={condition} repository={repository} id={id} supplied={supplied} />)}
  </ul> : null;
}
