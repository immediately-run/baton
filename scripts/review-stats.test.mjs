import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { reviewStats, severityOf } from './review-stats.mjs';

const pr = (number, title, merged = '2026-11-20T10:00:00Z') => ({ number, title, merged_at: merged });
const c = (id, review, at, body, reply) => ({ id, pull_request_review_id: review, created_at: at, body, ...(reply ? { in_reply_to_id: reply } : {}) });

const PRS = [pr(1, 'B-1: a ticket'), pr(2, 'B-2: another'), pr(3, 'docs: not a ticket'), pr(4, 'B-4 unmerged', null)];
const COMMENTS = new Map([
  [1, [
    c(1, 10, '2026-11-20T01:00:00Z', 'Blocking: the parser drops the last line'),
    c(2, 10, '2026-11-20T01:00:01Z', '**should-fix** — name the helper'),
    c(3, 10, '2026-11-20T01:00:02Z', 'nit: wording'),
    c(4, 11, '2026-11-20T03:00:00Z', 'blocking (still open): the parser still drops it'),
    c(5, 11, '2026-11-20T03:00:01Z', 'Blocking — a new edge case: an empty file'),
    c(6, 11, '2026-11-20T03:00:02Z', 'Fixed in abc', 4),
  ]],
  [2, [c(7, 20, '2026-11-21T01:00:00Z', 'Question: why this?')]],
  [3, [c(8, 30, '2026-11-21T01:00:00Z', 'blocking: ignored, not a ticket PR')]],
]);

it('reads a finding\'s severity from its first words', () => {
  expect(['Blocking: x', '**blocker** x', 'should-fix — x', 'Should fix: x', 'nit: x', 'Question: x'].map(severityOf))
    .toEqual(['blocking', 'blocking', 'should-fix', 'should-fix', 'nit', 'other']);
});

it('counts findings per round, ticket PRs only, and tells carried-over blockers from new ones', () => {
  const s = reviewStats(PRS, COMMENTS);
  expect(s.ticket_prs).toBe(2);
  expect(s.rounds).toEqual([
    { round: '1', blocking: 1, 'should-fix': 1, nit: 1, other: 1, carried: 0 },
    { round: '2', blocking: 2, 'should-fix': 0, nit: 0, other: 0, carried: 1 },
  ]);
  expect([s.later_blocking, s.later_blocking_new]).toEqual([2, 1]);
  expect(s.rounds_per_pr).toEqual({ 1: 1, 2: 1 });
});

it('runs from a fixture directory as GitHub serves the lists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-stats-'));
  writeFileSync(join(dir, 'prs.json'), JSON.stringify(PRS));
  for (const [n, list] of COMMENTS) writeFileSync(join(dir, `comments-${n}.json`), JSON.stringify(list));
  const out = execFileSync(process.execPath, ['scripts/review-stats.mjs', '--fixture', dir], { encoding: 'utf8' });
  expect(out).toContain('2 merged ticket PRs, 2 with inline review findings.');
  expect(out).toContain('After round one: 2 blocking, 1 of them new');
  const json = JSON.parse(execFileSync(process.execPath, ['scripts/review-stats.mjs', '--fixture', dir, '--json'], { encoding: 'utf8' }));
  expect(json.rounds[1].carried).toBe(1);
});
