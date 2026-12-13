import { expect, it } from 'vitest';
import { matchesPredicate, type Predicate } from '../../src/core/attestationRequirements';
import { writerAllowed } from '../../src/core/attestations';
import { isEligible } from '../../src/shared/baton.mjs';

it.each<[Predicate, boolean]>([
  [{ path: 'detail.balance', op: 'eq', value: 3 }, true],
  [{ path: 'detail.balance', op: 'in', value: [1, 3] }, true],
  [{ path: 'ref', op: 'glob', value: 'src/?.*' }, true],
  [{ path: 'items', op: 'superset-of', value: [{ a: 2, b: 1 }] }, true],
  [{ path: 'detail.balance', op: 'gte', leg_input: 'minimum' }, true],
  [{ path: 'detail.balance', op: 'lte', value: 2 }, false],
  [{ path: 'missing', op: 'eq', leg_input: 'unknown' }, false],
  [{ path: 'constructor.name', op: 'eq', value: 'Object' }, false],
])('where $op on $path returns %s', (predicate, expected) => {
  expect(matchesPredicate({ detail: { balance: 3 }, ref: 'src/a.ts', items: [{ b: 1, a: 2 }] }, predicate, { minimum: 3 })).toBe(expected);
});

it('shared rule 1 returns the relevant gate rows, not advice or another leg', () => {
  const gate = { kind: 'attestation', leg: 'merge', binds: 'gate' as const, ref: 'approval' };
  const advice = { ...gate, binds: 'advice' as const };
  const other = { ...gate, leg: 'fix' };
  expect(isEligible({} as never, {} as never, { leg: 'merge', blocks: [advice, other, gate] } as never))
    .toEqual({ ok: false, rule: 1, code: 'blocked', blocks: [gate] });
});

it('matches a named service only as that authenticated writer class and key', () => {
  expect(writerAllowed(['service:key-a'], { kind: 'service', key: 'key-a' })).toBe(true);
  expect(writerAllowed(['service:key-a'], { kind: 'service', key: 'key-b' })).toBe(false);
  expect(writerAllowed(['service:key-a'], { kind: 'runner', key: 'key-a' })).toBe(false);
});
