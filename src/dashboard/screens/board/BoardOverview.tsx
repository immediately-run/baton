import { ReadGate } from '../../app/Refusal';
import { overviewLinks } from '../../app/Strip';
import { Link, pathOrNull } from '../../app/router';
import { useRead, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Band, ErrorNote, Section } from '../../lib/ui';
import { conditionKind, kindOf } from '../conditions/kit';
import type { Condition, NeedsYou } from '../conditions/types';
import { tabCount, TICKET_TABS } from '../tickets/TicketsScreen';
import type { TicketRow, TicketsAnswer } from '../tickets/types';

/** Use cached data on transient errors only; a scope refusal takes precedence. */
export function visibleData<T>(read: Read<T>): T | undefined {
  return ['forbidden', 'not-found', 'unauthenticated'].includes(read.error?.code ?? '') ? undefined : read.data;
}

export function BoardReadError({ read, label }: { read: Read; label: string }) {
  return read.error ? <ErrorNote error={read.error} what={`${label}${visibleData(read) ? ' could not be refreshed (last successful read)' : ' unavailable'}`} /> : null;
}

const OVER = 'baton.queue-over';
const integer = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);
const nonempty = (x: unknown): x is string => typeof x === 'string' && x.length > 0;

function queueCause(c: Condition) {
  const { course, leg, depth, max_queue: limit } = c.detail ?? {};
  return c.type === OVER && c.closed_at == null && nonempty(course) && nonempty(leg) &&
    integer(depth) && integer(limit) && limit > 0 && depth > limit ? { course, leg, depth, limit, id: c.condition_id } : null;
}

export function OfferIssues({ repository, conditions, ready }: { repository: string; conditions: Condition[]; ready: TicketRow[] }) {
  const causes = new Map<string, NonNullable<ReturnType<typeof queueCause>>>();
  for (const c of conditions) {
    const cause = queueCause(c);
    if (cause) causes.set(JSON.stringify([cause.course, cause.leg]), cause);
  }
  const summary = useRead<{ courses: { id: string; intake: string; queues?: { leg: string; depth: number; max_queue: number | null }[] }[] }>(
    `/v1/repositories/${encodeURIComponent(repository)}/courses`);
  const closed = new Set<string>();
  for (const c of summary.error ? [] : summary.data?.courses ?? []) {
    if (c.intake === 'closed') closed.add(c.id);
    for (const q of c.queues ?? []) {
      if (q.max_queue == null || q.depth <= q.max_queue) continue;
      const key = JSON.stringify([c.id, q.leg]);
      causes.set(key, { course: c.id, leg: q.leg, depth: q.depth, limit: q.max_queue, id: causes.get(key)?.id ?? 0 });
    }
  }
  const covered = new Set([...causes.values()].map((c) => c.course));
  const fallback = new Set(ready.filter((r) => r.failed_rule === 'intake')
    .map((r) => nonempty(r.course) ? r.course : null).filter((course) => course === null || !covered.has(course)));
  for (const id of closed) if (!covered.has(id)) fallback.add(id);
  if (!causes.size && !fallback.size) return null;
  return <div id="offer-issues" tabIndex={-1}><Section title={closed.size || ready.some(r => r.failed_rule === 'intake') ? 'New offers paused' : 'Queue warnings'} tone="warn">
    <Band tone="warn">
      <p>{closed.size || ready.some(r => r.failed_rule === 'intake')
        ? 'Check the recovery plan before claiming new work. A station pause also defers expedited and direct claims.'
        : 'Queues are over their limits. Check intake on each course before taking action.'}</p>
      <ul className="bd-links">
        {[...causes].map(([key, { course, leg, depth, limit, id }]) => {
          const to = integer(id) && id > 0 ? pathOrNull('repository/conditions/{condition}', { repository, condition: String(id) }) : null;
          const label = <><Text mono value={course} /> · <Text mono value={leg} />: {depth} queued, limit {limit}</>;
          const plan = pathOrNull('repository/courses/{course}', { repository, course });
          return <li key={key}>{to ? <Link to={to}>{label}</Link> : label} · {depth - limit} over{closed.has(course) ? ' · Intake closed' : ''}
            {plan && <> · <Link to={plan}>Review recovery plan</Link></>}</li>;
        })}
        {[...fallback].map((course) => {
          const to = course && pathOrNull('repository/courses/{course}', { repository, course });
          return <li key={JSON.stringify(course)}>
            <Text mono value={course ?? 'Course not reported'} />: The course has paused new offers (intake). Queue-limit details unavailable.
            {to && <> <Link to={to}>Review recovery plan</Link></>}
          </li>;
        })}
      </ul>
    </Band>
  </Section></div>;
}

export function TicketSummary({ repository, countRead, closed }: { repository: string; countRead: Read<TicketsAnswer>; closed: Read<TicketsAnswer> }) {
  const path = pathOrNull('repository/tickets', { repository });
  const counts = visibleData(countRead)?.counts;
  const today = visibleData(closed)?.matched;
  return <Section title="Ticket status">
    <ul className="bd-links bd-totals">
      {['running', 'ready', 'external', 'blocked', 'closed-today'].map((state) => {
        const tab = TICKET_TABS.find((t) => t.id === state)!;
        const read = state === 'closed-today' ? closed : countRead;
        const count = state === 'closed-today' ? integer(today) ? today : null : tabCount(counts, tab.states);
        const label = <>{tab.label}: {count ?? (read.loading ? 'loading' : 'unavailable')}</>;
        return <li key={state}>{path ? <Link to={state === 'running' ? overviewLinks(repository).running : `${path}?state=${state}`}>{label}</Link> : label}</li>;
      })}
    </ul>
    <BoardReadError read={countRead} label="Ticket totals" />
    <BoardReadError read={closed} label="Closed today total" />
  </Section>;
}

export function AttentionSummary({ repository, read }: { repository: string; read: Read<NeedsYou> }) {
  const data = visibleData(read);
  const conditions = Array.isArray(data?.conditions) ? data.conditions : [];
  // Queue-over conditions already linked from the lead section need no second count here.
  // If a kind contains incomplete rows, keep its whole group so its count matches the inbox.
  const queueGroup = conditions.filter((c) => conditionKind(c.type) === OVER);
  const shownAbove = !read.error && queueGroup.every((c) => queueCause(c) !== null);
  const groups = new Map<string, { count: number; label: string }>();
  for (const c of conditions) {
    const kind = conditionKind(c.type);
    if (kind === OVER && shownAbove) continue;
    const group = groups.get(kind);
    if (group) group.count++;
    else groups.set(kind, { count: 1, label: kindOf(c).name ?? (kind || 'Unknown condition') });
  }
  const questions = Array.isArray(data?.questions) ? data.questions.length : 0;
  const conditionsPath = pathOrNull('repository/conditions', { repository });
  const syncPath = pathOrNull('repository/sync', { repository });
  // Sync lists accepted posts too, so this pending count only determines whether to show the notice.
  const hasHeld = integer(data?.held_posts) && data.held_posts > 0;
  if (data && !read.error && !groups.size && !questions && !hasHeld) return null;
  const link = (group: string, label: string, count: number) => {
    const query = new URLSearchParams({ kind: group });
    return conditionsPath ? <Link to={`${conditionsPath}?${query}`}><Text value={label} />: {count}</Link> : <><Text value={label} />: {count}</>;
  };
  return <Section title="Needs attention">
    <ReadGate read={read} entity="attention inbox">
      {() => <>
        <BoardReadError read={read} label="Attention summary" />
        <ul className="bd-links">
          {questions > 0 ? <li>{link('questions', 'Questions', questions)}</li> : null}
          {[...groups].map(([kind, { label, count }]) => <li key={kind}>{link(`condition:${kind}`, label, count)}</li>)}
          {hasHeld ? <li>{syncPath ? <Link to={syncPath}>Review held sync posts</Link> : 'Held sync posts need review'}</li> : null}
        </ul>
      </>}
    </ReadGate>
  </Section>;
}
