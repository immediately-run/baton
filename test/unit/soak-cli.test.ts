import { expect, it } from 'vitest';
import { plan, printSoak } from '../../cli/baton.mjs';
import type { SoakReport } from '../../src/core/soak';

it('S-BTN-368 plans the signed report and preserves versioned JSON or a final verdict line', () => {
  expect(plan('report', ['soak', 'docs', '--from', '2026-11-23T21:57:00Z', '--max-idle-share', '10', '--json'])).toEqual({
    method: 'GET', path: '/v1/repositories/docs/report/soak?from=2026-11-23T21%3A57%3A00Z&max-idle-share=10',
  });
  const report: SoakReport = { schema: 'baton.soak/v1', repository: 'docs', from: 0, to: 60_000, days: [],
    max_idle_share: 0.05, max_stale_hours: 24, capacity_source: 'sampled', verdict: 'FAIL', failing: ['capacity-coverage'],
    total: { interventions: [], order: { claims: [], inversions: 0, unmeasured: 0 }, course: { deviations: [], stale: [] }, capacity: [] } };
  const lines: string[] = [];
  expect(printSoak(report, true, (line: string) => lines.push(line))).toBe(1);
  expect(lines.map((line) => JSON.parse(line))).toEqual([report]);
  expect(printSoak(report, false, (line: string) => lines.push(line))).toBe(1);
  expect(lines.at(-1)).toBe('FAIL capacity-coverage');
});
