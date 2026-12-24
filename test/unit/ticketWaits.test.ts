import { expect, it } from 'vitest';
import { RULE_ONE_BLOCKS } from '../../src/core/gates';
import { dependencyConditionWait, legacyTicketWaits, postedTicketWaits, selectedTicketWaits, stationTicketWait } from '../../src/core/ticketWaits';

it('S-BTN-72: inventories rule 1 block producers, including gates outside the ticket graph', () => {
  expect(RULE_ONE_BLOCKS).toEqual({
    ticket: 'ticket-wait', condition: 'dependency-or-non-ticket-condition',
    decision: 'outside-graph', need: 'outside-graph', capability: 'separate-gate', attestation: 'separate-gate',
  });
  // No provisional or call-row writer on this branch. Other claim/advance gates depend on
  // local position/selection, outside evidence, policy, a holder or seats, not target facts.
  expect(legacyTicketWaits('docs', 'A', { dependsOn: ['B'], blockedBy: ['B'], depends_on: ['B'], blocked_by: ['B'] })
    .map(({ source, direction, waiting, predicate }) => [source, direction, waiting.scope.kind, waiting.phases, predicate])).toEqual([
    ['depends_on', 'dependency', 'start', ['claim'], { done: true }],
    ['dependsOn', 'dependency', 'start', ['claim'], { done: true }],
    ['blocked_by', 'parent-waits-for-child', 'all', ['claim'], 'source-removes-block'],
    ['blockedBy', 'parent-waits-for-child', 'all', ['claim'], 'source-removes-block'],
  ]);
  expect(stationTicketWait('docs:A', 'review', 'dependencies')).toMatchObject({
    target: { kind: 'opaque', label: 'dependencies' }, clearing: ['reselect'],
  });
  expect(dependencyConditionWait('docs:A', 'docs:B', 42)).toMatchObject({
    waiting: { phases: ['claim', 'advance'] }, target: { id: 'docs:B' }, predicate: 'condition-closed',
    clearing: ['target-ends', 'waiter-ends', 'owner-depend', 'owner-go-on', 'owner-park'],
  });
});

it('S-BTN-72 / S-BTN-241: retains duplicate origins, foreign identity and unknown targets separately from empty selections', () => {
  const posted = postedTicketWaits('docs', 'A', [
    { ticket: 'B', done: true }, { ticket: 'docs:B', done: true }, { ticket: 'other:B', reached: ['filed'], leg: 'review' },
  ], ['waits_for', null, null]);
  expect(posted.map(({ target, originHint, declaration }) => [target, originHint, declaration])).toEqual([
    [{ kind: 'ticket', id: 'docs:B', declaredId: 'B' }, 'waits_for', 0],
    [{ kind: 'ticket', id: 'docs:B', declaredId: 'docs:B' }, undefined, 1],
    [{ kind: 'ticket', id: 'other:B', declaredId: 'other:B' }, undefined, 2],
  ]);
  const input = { ticket: 'docs:A', course: 'create-pr', parent: null, posted };
  expect(selectedTicketWaits('implement', [], { ...input, parent: 'docs:P' })).toEqual([]);
  expect(selectedTicketWaits('implement', [{ select: 'posted', withdrawn: true, skip_withdrawn: true }], input))
    .toMatchObject(Array.from({ length: 2 }, () => ({ target: { kind: 'ticket', id: 'docs:B' }, predicate: { withdrawn: true },
      selection: { group: 'posted:0', mode: 'all', skip_withdrawn: true, allow_empty: false } })));
  expect(selectedTicketWaits('review', [{ select: 'parent', closed: true }, { select: 'posted', at: ['filed'], allow_empty: true }], { ...input, posted: [] }))
    .toMatchObject([
      { target: { kind: 'empty', reason: 'no-parent' }, selection: { group: 'parent:0', course: 'create-pr' }, predicate: { closed: true } },
      { target: { kind: 'empty', reason: 'no-posted-targets' }, selection: { group: 'posted:1', allow_empty: true }, predicate: { at: ['filed'] } },
    ]);
});
