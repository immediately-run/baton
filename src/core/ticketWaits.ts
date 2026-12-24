// B-665: pure adapters over validated inputs. These describe causes, not eligibility.
import type { PostedDependency, TicketRequirement, TicketSelector } from './ticketRequirement';
import { localOf, qualify, repositoryOf } from './validate';

export const dependencyOrigins = ['depends_on', 'waits_for'] as const;
export type DependencyOrigin = (typeof dependencyOrigins)[number];

export const dependencyId = (arena: string, id: string) => id.includes(':') ? id : qualify(arena, id);
export const localDependencyId = (arena: string | null | undefined, id: string) =>
  id.includes(':') && repositoryOf(id) === arena ? localOf(id) : id;

type Scope = { kind: 'all' } | { kind: 'leg'; leg: string } | { kind: 'start'; leg?: string };
type ClearingAction = 'target-fact' | 'source-refresh' | 'course-change' | 'reselect'
  | 'target-ends' | 'waiter-ends' | 'owner-depend' | 'owner-go-on' | 'owner-park';

/** A producer adapts its own validated facts here. No wire protocol or new graph admission rule. */
export type TicketWait = {
  waiting: { ticket: string; scope: Scope; phases: readonly ('claim' | 'advance')[] };
  direction: 'dependency' | 'parent-waits-for-child' | 'child-selects-parent' | 'opaque';
  clearing: readonly ClearingAction[];
} & (
  | { source: 'depends_on' | 'dependsOn' | 'depends_at' | 'blocked_by' | 'blockedBy' | 'requires.tickets';
      target: { kind: 'ticket'; id: string; declaredId: string } | { kind: 'empty'; reason: 'no-parent' | 'no-posted-targets' };
      predicate: TicketRequirement | 'source-removes-block';
      declaration: number;
      originHint?: DependencyOrigin;
      selection?: { group: string; mode: 'all'; course?: string; skip_withdrawn: boolean; allow_empty: boolean } }
  | { source: 'station-wait'; target: { kind: 'opaque'; label: string | null }; predicate: 'ready-verdict' }
  | { source: 'baton.dependency'; target: { kind: 'ticket'; id: string }; predicate: 'condition-closed'; condition: number }
);

export type DeclaredTicketWait = Extract<TicketWait, { declaration: number }>;

export type IndexedDependencyInput = PostedDependency & { originHint?: DependencyOrigin };

export function postedTicketWaits(arena: string, ticket: string, deps: readonly IndexedDependencyInput[], hints?: readonly (DependencyOrigin | null)[]): DeclaredTicketWait[] {
  return deps.map(({ ticket: raw, leg, originHint, ...predicate }, declaration) => ({
    waiting: { ticket: dependencyId(arena, ticket), phases: ['claim', 'advance'], scope: leg ? { kind: 'leg', leg } : { kind: 'all' } },
    source: 'depends_at', direction: 'dependency', declaration,
    target: { kind: 'ticket', id: dependencyId(arena, raw), declaredId: raw }, predicate,
    originHint: originHint ?? hints?.[declaration] ?? undefined,
    clearing: ['target-fact', 'source-refresh'],
  }));
}

/** Translate only in the source adapter, where the declaration and its scope are known. */
export function completionEntries(ids: readonly string[], origin: DependencyOrigin, startLeg?: string) {
  const entries = [...new Set(ids)].map((ticket): PostedDependency => ({ ticket, done: true, ...(startLeg ? { leg: startLeg } : {}) }));
  return { entries, origins: entries.map(() => origin) };
}

export function legacyTicketWaits(arena: string, ticket: string, fields: {
  depends_on?: readonly string[]; dependsOn?: readonly string[]; blocked_by?: readonly string[]; blockedBy?: readonly string[];
}): DeclaredTicketWait[] {
  return (['depends_on', 'dependsOn', 'blocked_by', 'blockedBy'] as const).flatMap((source) => {
    const reverse = source === 'blocked_by' || source === 'blockedBy';
    return (fields[source] ?? []).map((raw, declaration): DeclaredTicketWait => ({
      waiting: { ticket: dependencyId(arena, ticket), phases: ['claim'], scope: reverse ? { kind: 'all' } : { kind: 'start' } },
      source, direction: reverse ? 'parent-waits-for-child' : 'dependency', declaration,
      target: { kind: 'ticket', id: dependencyId(arena, raw), declaredId: raw },
      predicate: reverse ? 'source-removes-block' : { done: true },
      clearing: reverse ? ['source-refresh'] : ['target-fact', 'source-refresh'],
    }));
  });
}

export function selectedTicketWaits(leg: string, selectors: readonly TicketSelector[], input: {
  ticket: string; course: string; parent: string | null; posted: readonly DeclaredTicketWait[];
}): DeclaredTicketWait[] {
  return selectors.flatMap(({ select, course, skip_withdrawn, allow_empty, ...predicate }, declaration) => {
    const parent = select === 'parent';
    const targets = parent
      ? input.parent ? [{ kind: 'ticket', id: input.parent, declaredId: localOf(input.parent) } as const] : []
      : input.posted.filter((p) => p.waiting.scope.kind === 'all' || p.waiting.scope.leg === leg).map((p) => p.target);
    return (targets.length ? targets : [{ kind: 'empty', reason: parent ? 'no-parent' : 'no-posted-targets' } as const]).map((target): DeclaredTicketWait => ({
      waiting: { ticket: input.ticket, scope: { kind: 'leg', leg }, phases: ['claim', 'advance'] },
      source: 'requires.tickets', direction: parent ? 'child-selects-parent' : 'dependency', declaration, target, predicate,
      selection: { group: `${select}:${declaration}`, mode: 'all', ...(parent ? { course: course ?? input.course } : {}),
        skip_withdrawn: !!skip_withdrawn, allow_empty: !!allow_empty },
      clearing: ['target-fact', 'source-refresh', 'course-change'],
    }));
  });
}

export function stationTicketWait(ticket: string, leg: string, label: string | null): Extract<TicketWait, { source: 'station-wait' }> {
  // A label (even 'dependencies' or 'children') does not attest targets or predicates.
  return { waiting: { ticket, scope: { kind: 'leg', leg }, phases: ['claim'] }, source: 'station-wait', direction: 'opaque',
    target: { kind: 'opaque', label }, predicate: 'ready-verdict', clearing: ['reselect'] };
}

export function dependencyConditionWait(ticket: string, id: string, condition: number): Extract<TicketWait, { source: 'baton.dependency' }> {
  return { waiting: { ticket, scope: { kind: 'all' }, phases: ['claim', 'advance'] }, source: 'baton.dependency', direction: 'dependency',
    target: { kind: 'ticket', id }, predicate: 'condition-closed', condition,
    clearing: ['target-ends', 'waiter-ends', 'owner-depend', 'owner-go-on', 'owner-park'] };
}
