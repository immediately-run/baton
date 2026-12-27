import { controlsOf } from '../../app/controls/useControls';
import { safeHref, type LinkContext } from '../../lib/links';
import { textOf } from '../../lib/Text';
import type { Action } from '../../lib/types';
import { kindOf, QUESTION_KIND } from './kit';
import { RESOLVE_ACTION, RESOLVE_VIEW, restartTargets } from './RestartControls';
import type { Condition, NeedsYou, PostedDecision, Question } from './types';

export const AUTHORITY = {
  here: 'Available in this session',
  elsewhere: 'Needs action elsewhere',
  notice: 'Informational',
  unknown: 'Authority unknown',
} as const;
export type Authority = keyof typeof AUTHORITY;

export const severityOf = (s: unknown) => s === 'critical' ? 'critical' : s === 'high' ? 'high' : 'normal';
const priority = { critical: 0, high: 1, normal: 2 };

export const isInteraction = (type: string) => type === 'interact' || type.startsWith('interact.');

function conditionAuthority(c: Condition, repository: string, actions: readonly Action[], links: LinkContext): Authority {
  if (restartTargets(c, repository).some((target) =>
    controlsOf(actions, RESOLVE_VIEW, target, [RESOLVE_ACTION]).some((control) => control.form.drawable))) return 'here';
  if (isInteraction(c.type)) return safeHref(c.url, links, 'session') ? 'here' : 'unknown';
  // Acknowledgment, consent and completion decisions use separate routes.
  if (['baton.person-need', 'baton.dependency-unconsented', 'baton.unconfirmed'].includes(c.type)) return 'elsewhere';
  if (Object.keys(c.restarts ?? {}).length) return Array.isArray(c.allowed) ? 'elsewhere' : 'unknown';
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

export type InboxEntry = Facts & ({ condition: Condition; question?: never } | { question: Question; condition?: never });
export type InboxGroup = { key: string; lead: InboxEntry; entries: InboxEntry[]; oldest?: number };
export type InboxFilter = { type: string; ticket: string; questions: boolean; authority: string; group: string | null };

export function inboxOf(data: NeedsYou, filter: InboxFilter, actions: readonly Action[], links: LinkContext): InboxGroup[] {
  const { type, ticket, questions, authority } = filter;
  const ticketFits = (id: string | null) => !ticket || id === ticket || id === `${data.repository}:${ticket}`;
  const entries: InboxEntry[] = [];
  if (!questions) for (const c of data.conditions ?? []) {
    const kind = textOf(c.type);
    if (!ticketFits(c.ticket_id) || (type && kind !== type && !kind.startsWith(`${type}.`))) continue;
    entries.push({ condition: c, id: `c:${c.condition_id}`, kind: `c:${kind}`, authority: conditionAuthority(c, data.repository, actions, links),
      severity: severityOf(c.severity), since: c.raised_at, waiting: c.waiting?.count, partial: c.waiting?.truncated === true });
  }
  // A person's leg is not a condition type and the current registry has no dashboard answer.
  if (questions || !type) for (const q of data.questions ?? []) {
    if (!ticketFits(q.ticket_id)) continue;
    entries.push({ question: q, id: JSON.stringify(['q', q.ticket_id, q.leg, q.question_id]), kind: 'q',
      authority: typeof q.answerable === 'boolean' ? 'elsewhere' : 'unknown', severity: severityOf(q.severity),
      since: q.waiting_since, waiting: q.waiting?.count, partial: q.waiting?.truncated === true });
  }
  // Known counts (including zero) precede unavailable impact within a severity.
  entries.sort((a, b) => priority[a.severity] - priority[b.severity] || (b.waiting ?? -1) - (a.waiting ?? -1) ||
    (a.since ?? Infinity) - (b.since ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const groups = new Map<string, InboxGroup>();
  for (const entry of entries) {
    if (authority && authority !== entry.authority) continue;
    const key = JSON.stringify([entry.severity, entry.authority, entry.kind]);
    const group = groups.get(key) ?? { key, lead: entry, entries: [] };
    group.entries.push(entry);
    if (entry.since != null && (group.oldest == null || entry.since < group.oldest)) group.oldest = entry.since;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The posted decisions a filter leaves: they have no condition type, so a type filter hides
 *  them, and each can be acted on here when the session may take one of its options. */
export function postedOf(data: NeedsYou, { type, ticket, questions, authority, group }: InboxFilter): PostedDecision[] {
  if (type || questions || group !== null) return [];
  return (data.decisions ?? []).filter((d) => (!ticket || d.ticket_id === ticket || d.ticket_id === `${data.repository}:${ticket}`)
    && (!authority || authority === (d.options.some((o) => o.answerable) ? 'here' : 'elsewhere')));
}

export function entryKind(entry: InboxEntry) {
  return entry.question ? QUESTION_KIND : kindOf(entry.condition);
}
