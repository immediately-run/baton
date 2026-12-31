// S-BTN-309: evidence for an advisory projection, never proof that a release is safe.
import { lineageOf } from './attempts';
import { lacksDependencyConsent, prerequisitePosition, type Sql } from './dependencies';
import type { Step } from './graph';
import type { Store } from './ports';
import { prerequisiteAnswer, prerequisiteSelection } from './ticketPrerequisites';
import type { TicketRequirement } from './ticketRequirement';
import { qualify, repositoryOf } from './validate';

/** Derived by the caller from the authenticated reader, never taken from request fields. */
export type HoldPreviewScope = { read: readonly string[]; answer: readonly string[] };

type HoldEvent = { seq: number; at: number; failed_leg: string | null };

export function holdOrigin(store: Store, ticket: string, reason: string | null, held: boolean, now: number) {
  if (!held) return null;
  let event: HoldEvent | undefined;
  // Lineage windows are ordered by sequence; the newest matching window wins.
  for (const { id, from, to } of lineageOf(store, ticket).reverse()) {
    event = store.exec<HoldEvent>(`
      SELECT e.seq, e.at, COALESCE((SELECT l.leg FROM claim_legs l WHERE l.claim_id = c.id ORDER BY l.seq DESC LIMIT 1), c.offered_leg) AS failed_leg
      FROM events e LEFT JOIN claims c ON c.id = e.claim_id
      WHERE e.ticket_id = ? AND e.seq > ? AND e.seq <= ? AND e.kind = 'held'
        AND e.detail_json ->> 'hold_reason' IS NOT DISTINCT FROM CAST(? AS TEXT)
      ORDER BY e.seq DESC LIMIT 1`, id, from, to, reason).toArray()[0];
    if (event) break;
  }
  const since = store.exec<{ hold_since: number | null }>('SELECT hold_since FROM ticket_overrides WHERE ticket_id = ?', ticket).toArray()[0]?.hold_since ?? event?.at ?? null;
  return { reason, event: event?.seq ?? null, since, age_ms: since == null ? null : Math.max(0, now - since), failed_leg: event?.failed_leg ?? null };
}

export function previewPrerequisites(store: Store, ticket: string, leg: string, visible: readonly string[]) {
  const sql: Sql = <T>(q: string, ...args: unknown[]) => store.exec<T>(q, ...args).toArray();
  const repo = repositoryOf(ticket);
  const allowed = (id: string) => {
    const target = repositoryOf(id);
    return target === repo || (visible.includes(target)
      && sql('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL', target).length > 0
      && !lacksDependencyConsent(sql, target, repo));
  };
  const edges = sql<Parameters<typeof prerequisiteAnswer>[0] & Parameters<typeof prerequisiteSelection>[0] & { leg: string; selector: string; why: string | null }>(
    "SELECT * FROM ticket_dependents WHERE ticket_id = ? AND leg IN ('', ?) ORDER BY leg, ref, selector", ticket, leg);
  const explained = new Set<string>();
  let unknown = false;
  const checks = edges.flatMap(edge => {
    if (!edge.on_ticket || !allowed(edge.on_ticket)) {
      unknown = true;
      return [];
    }
    const target = prerequisitePosition(sql, edge.on_ticket);
    const predicate = JSON.parse(edge.predicate) as TicketRequirement;
    const { selected } = prerequisiteSelection(edge, target);
    // The indexed answer includes group emptiness and cycle gates. A passing gate need not have selected a target.
    const { why } = edge;
    const step = target && 'reached' in predicate ? (JSON.parse(target.path ?? '[]') as Step[]).findLast(s => predicate.reached.includes(s.reached)) : undefined;
    const witness = why != null || !target || !selected || prerequisiteAnswer(edge, target) != null ? null
      : 'at' in predicate ? target.station : 'reached' in predicate ? step ?? null : target.closed_as;
    const result = !target ? 'unknown' : why != null ? 'unmet' : !selected ? 'not-selected' : witness != null ? 'met' : 'unknown';
    if (selected && result !== 'unknown') explained.add(edge.on_ticket);
    unknown ||= result === 'unknown';
    return [{ target: edge.on_ticket, leg: edge.leg || null, selector: edge.selector || null, predicate, result, why, witness }];
  });
  // Declarations without a core predicate (and opaque source waits) do not witness completion.
  const posted = sql<{ depends_on: string; blocked_by: string }>('SELECT depends_on, blocked_by FROM tickets WHERE id = ?', ticket)[0];
  for (const raw of JSON.parse(posted?.depends_on ?? '[]') as string[]) {
    const target = raw.includes(':') ? raw : qualify(repo, raw);
    if (!explained.has(target)) unknown = true;
  }
  unknown ||= (JSON.parse(posted?.blocked_by ?? '[]') as string[]).length > 0;
  return { checks, unknown };
}
