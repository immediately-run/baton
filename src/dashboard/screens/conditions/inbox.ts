import { controlsOf } from '../../app/controls/useControls';
import { safeHref, type LinkContext } from '../../lib/links';
import { textOf } from '../../lib/Text';
import type { Action } from '../../lib/types';
import { conditionKind, kindOf, QUESTION_KIND } from './kit';
import type { Condition, NeedsYou, PostedDecision, Question } from './types';

export const AUTHORITY = {
  here: 'You can act here',
  elsewhere: 'Action elsewhere',
  notice: 'Information',
  unknown: 'Permission unknown',
} as const;
export type Authority = keyof typeof AUTHORITY;

export const severityOf = (s: unknown) => s === 'critical' ? 'critical' : s === 'high' ? 'high' : 'normal';
const priority = { critical: 0, high: 1, normal: 2 };

export const isInteraction = (type: string) => type === 'interact' || type.startsWith('interact.');

export const RESOLVE_VIEW = 'repository/conditions/{condition}';
export const RESOLVE_ACTION = ['ticket.resolve'];
export const ANSWER_ACTION = ['ticket.answer-decision'];

// Use the very same targets for counting and for rendering. The registry alone cannot
// authorize an option, and an allowed option alone does not make a drawable button.
export function restartTarget(c: Condition, restart: string, repository: string, actions: readonly Action[]) {
  if (c.outcome !== 'open' || !Number.isSafeInteger(c.condition_id) || c.condition_id <= 0 ||
    !Array.isArray(c.allowed) || !c.allowed.includes(RESOLVE_ACTION[0])
    || !Object.hasOwn(c.restarts ?? {}, restart)) return null;
  const target = { repository, condition: c.condition_id, restart };
  return controlsOf(actions, RESOLVE_VIEW, target, RESOLVE_ACTION).some(c => c.form.drawable) ? target : null;
}

export function answerTarget(d: PostedDecision, option: PostedDecision['options'][number],
  { repository, view, actions }: { repository: string; view: string; actions: readonly Action[] }) {
  if (option.answerable !== true || !option.id || !d.decision_id || !d.ticket_id) return null;
  const target = { repository, ticket: d.ticket_id, decision: d.decision_id, answer: option.id };
  return controlsOf(actions, view, target, ANSWER_ACTION).some(c => c.form.drawable) ? target : null;
}

// null means the registry could not be verified, not that it returned no actions.
export function conditionAuthority(c: Condition, repository: string, actions: readonly Action[] | null, links: LinkContext): Authority {
  if (c.outcome !== 'open') return 'unknown';
  const restarts = Object.keys(c.restarts ?? {});
  if (actions && restarts.some(id => restartTarget(c, id, repository, actions))) return 'here';
  if (isInteraction(textOf(c.type))) return safeHref(c.url, links, 'session') ? 'here' : 'unknown';
  if (actions === null && restarts.length && Array.isArray(c.allowed) && c.allowed.includes(RESOLVE_ACTION[0])) return 'unknown';
  // Acknowledgment, consent and completion decisions use separate routes.
  if (['baton.person-need', 'baton.dependency-unconsented', 'baton.unconfirmed'].includes(c.type)) return 'elsewhere';
  if (restarts.length) return Array.isArray(c.allowed) ? 'elsewhere' : 'unknown';
  return c.disposition === 'notify' || c.disposition === 'interrupt' ? 'notice' : 'unknown';
}

interface Facts {
  id: string;
  kind: string;
  authority: Authority;
  severity: ReturnType<typeof severityOf>;
  since?: number;
  waiting?: number;
  partial: boolean;
}

export type InboxEntry = Facts & (
  { condition: Condition; question?: never; decision?: never } |
  { question: Question; condition?: never; decision?: never } |
  { decision: PostedDecision; condition?: never; question?: never }
);
export type InboxGroup = { key: string; lead: InboxEntry; entries: InboxEntry[]; oldest?: number };
export type InboxFilter = { type: string; ticket: string; questions: boolean; authority: string; group: string | null };

export function entriesOf(data: NeedsYou, actions: readonly Action[] | null, links: LinkContext): InboxEntry[] {
  const entries: InboxEntry[] = [];
  for (const c of Array.isArray(data.conditions) ? data.conditions : []) {
    if (c.outcome != null && c.outcome !== 'open') continue;
    const kind = textOf(c.type);
    entries.push({ condition: c, id: `c:${c.condition_id}`, kind: `c:${kind}`, authority: conditionAuthority(c, data.repository, actions, links),
      severity: severityOf(c.severity), since: c.raised_at, waiting: c.waiting?.count, partial: c.waiting?.truncated === true });
  }
  // A person's leg is not a condition type and the current registry has no dashboard answer.
  for (const q of Array.isArray(data.questions) ? data.questions : []) {
    entries.push({ question: q, id: JSON.stringify(['q', q.ticket_id, q.leg, q.question_id]), kind: 'q',
      authority: typeof q.answerable === 'boolean' ? 'elsewhere' : 'unknown', severity: severityOf(q.severity),
      since: q.waiting_since, waiting: q.waiting?.count, partial: q.waiting?.truncated === true });
  }
  for (const d of Array.isArray(data.decisions) ? data.decisions : []) {
    const options = Array.isArray(d.options) ? d.options : [];
    const here = actions !== null && options.some(o => answerTarget(d, o, { actions, repository: data.repository, view: 'repository/conditions' }));
    const unknown = !Array.isArray(d.options) || options.some(o =>
      typeof o.answerable !== 'boolean' || (actions === null && o.answerable));
    entries.push({ decision: d, id: JSON.stringify(['d', d.ticket_id, d.decision_id]), kind: 'd',
      authority: here ? 'here' : unknown ? 'unknown' : options.length ? 'elsewhere' : 'notice',
      severity: 'normal', since: d.since ?? undefined, waiting: d.waiting?.count, partial: d.waiting?.truncated === true });
  }
  // Unavailable impact ties with zero for sorting only.
  entries.sort((a, b) => priority[a.severity] - priority[b.severity] || (b.waiting ?? 0) - (a.waiting ?? 0) ||
    (a.since ?? Infinity) - (b.since ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return entries;
}

export function inboxOf(entries: InboxEntry[], filter: InboxFilter, repository: string): InboxGroup[] {
  const { type, ticket, questions, authority } = filter;
  const groups = new Map<string, InboxGroup>();
  for (const entry of entries) {
    if (authority && authority !== entry.authority) continue;
    const id = (entry.condition ?? entry.question ?? entry.decision).ticket_id;
    if (ticket && id !== ticket && id !== `${repository}:${ticket}`) continue;
    if (questions && !entry.question) continue;
    if (!questions && type && entry.kind !== `c:${type}` && !entry.kind.startsWith(`c:${type}.`)) continue;
    if (filter.group !== null && filter.group !== (entry.question ? 'questions' :
      entry.condition ? `condition:${conditionKind(entry.condition.type)}` : null)) continue;
    const key = JSON.stringify([entry.severity, entry.authority, entry.kind]);
    const group = groups.get(key) ?? { key, lead: entry, entries: [] };
    group.entries.push(entry);
    if (entry.since != null && (group.oldest == null || entry.since < group.oldest)) group.oldest = entry.since;
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function entryKind(entry: InboxEntry) {
  if (entry.decision) return { ...QUESTION_KIND, name: 'Posted decision' };
  return entry.question ? QUESTION_KIND : kindOf(entry.condition);
}
