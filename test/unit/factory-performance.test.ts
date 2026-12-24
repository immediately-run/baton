// The factory-performance skill's arithmetic (.claude/skills/factory-performance).
import { expect, it } from 'vitest';
import { countInterventions, fixKind, median, tally } from '../../.claude/skills/factory-performance/analyse.mjs';

const sha = (c: string) => c.repeat(40);
let id = 0;
const ev = (at: number, kind: string, more: Record<string, unknown> = {}) => ({ id: ++id, at, kind, ...more });
const leg = (run: string, name: string, s: number, e: number, reached: string, evidence: string, next?: string) => [
  ev(s, 'leg-started', { leg: name, run_id: run }),
  ev(e, 'leg-finished', { leg: name, run_id: run, reached, next_leg: next, detail: { evidence } }),
];
const MIN = 60_000;
const windows = [{ name: 'before', from: 0, to: 100 * MIN }, { name: 'after', from: 100 * MIN, to: 200 * MIN }];

it('puts each leg in the window it finished in, and compares a fix with the commit before it', () => {
  const rows = [
    ...leg('r1', 'run-tests', 0, 10 * MIN, 'fixed', sha('a')),
    ...leg('r2', 'review', 10 * MIN, 12 * MIN, 'reviewed', 'https://github.com/o/r/pull/1#issuecomment-1', 'fix'),
    ...leg('r3', 'fix', 12 * MIN, 20 * MIN, 'fixed', sha('a')),
    ...leg('r4', 'run-tests', 20 * MIN, 30 * MIN, 'fixed', sha('b')),
    ...leg('r5', 'fix', 90 * MIN, 130 * MIN, 'fixed', sha('c')),
  ];
  const seen: string[][] = [];
  const r = tally([{ ticket: 'B-1', rows }], windows, (p: string, s: string) => { seen.push([p[0], s[0]]); return 'changed'; });
  expect(r.before).toMatchObject({ legs: { 'run-tests': 2, review: 1, fix: 1 }, fixes: { nothing: 1 }, reviewNext: { fix: 1 } });
  expect(r.after).toMatchObject({ legs: { fix: 1 }, fixes: { changed: 1 }, minutes: { fix: [40] } });
  expect(seen).toEqual([['b', 'c']]);
});

it('calls a fix unreadable when no commit was read before it, and counts a leg whose start was not read', () => {
  const r = tally([{ ticket: 'B-1', rows: [ev(5, 'leg-finished', { leg: 'fix', run_id: 'x', detail: { evidence: sha('a') } })] }], windows, () => 'changed');
  expect(r.before).toMatchObject({ fixes: { unreadable: 1 }, noStart: 1, minutes: {} });
});

it('credits a merge to the leg although the push that shows it comes first, and to no leg when it failed', () => {
  const merged = ev(50 * MIN, 'git-moved', { detail: { to: 'merged' } });
  const byLeg = [ev(1, 'leg-started', { leg: 'merge', run_id: 'm' }), merged, ev(51 * MIN, 'leg-finished', { leg: 'merge', run_id: 'm', reached: 'merged' })];
  const byHand = [ev(1, 'leg-abandoned', { leg: 'merge', detail: { end_reason: 'released:cannot-finish:transient' } }), ev(60 * MIN, 'git-moved', { detail: { to: 'merged' } })];
  const r = tally([{ ticket: 'B-1', rows: byLeg }, { ticket: 'B-2', rows: byHand }], windows, () => 'changed');
  expect(r.before).toMatchObject({ mergedByLeg: ['B-1'], mergedOtherwise: ['B-2'], ended: { 'merge: released:cannot-finish:transient': 1 } });
});

it('reads a fix from its commits, and a median from its numbers', () => {
  const commit = (subject: string, files: number, parents = 1) => ({ subject, files, parents });
  expect(fixKind([commit('B-1: fix', 2), commit('Merge main', 0, 2)])).toBe('changed');
  expect(fixKind([commit('Merge main', 5, 2)])).toBe('merge only');
  expect(fixKind([commit('baton: tests green for B-1', 0)])).toBe('nothing');
  expect([median([]), median([3, 1]), median([5, 1, 3])]).toEqual([null, 2, 3]);
});

it('counts distinct HQ records by UTC start, keeping date-only entries in whole days', () => {
  const listing = [
    'README.md', '2026-11-24-hand-merges.mdx', '2026-11-24-1019-sync.mdx',
    '2026-11-24-1019-gateway.mdx', '2026-11-25-0000-next.mdx',
  ].join('\n');
  const from = Date.parse('2026-11-24T00:00Z');
  const to = Date.parse('2026-11-25T00:00Z');
  const split = Date.parse('2026-11-24T10:19Z');
  expect(countInterventions(listing, { from, to })).toBe(3);
  expect(countInterventions(listing, { from, to: split })).toBe(0);
  expect(countInterventions(listing, { from: split, to })).toBe(2);
  expect(countInterventions(null, { from, to })).toBeNull();
});
