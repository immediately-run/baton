import { expect, it, vi } from 'vitest';
import { main, plan, printSoak } from '../../cli/baton.mjs';
import type { SoakReport } from '../../src/core/soak';

it('S-BTN-368 plans the signed report and preserves versioned JSON or a final verdict line', () => {
  expect(plan('report', ['soak', 'docs', '--from', '2026-11-23T21:57:00Z', '--max-idle-share', '10', '--json'])).toEqual({
    method: 'GET', path: '/v1/repositories/docs/report/soak?from=2026-11-23T21%3A57%3A00Z&max-idle-share=10',
  });
  const report: SoakReport = { schema: 'baton.soak/v1', repository: 'docs', from: 0, to: 60_000, days: [],
    max_idle_share: 0.05, max_stale_s: 86_400, max_stale_hours: 24, capacity_source: 'sampled', verdict: 'FAIL', failing: ['capacity-coverage'],
    total: { interventions: [], order: { claims: [], inversions: 0, unmeasured: 0 }, course: { deviations: [], stale: [], stale_measured: true }, capacity: [] } };
  const lines: string[] = [];
  expect(printSoak(report, true, (line: string) => lines.push(line))).toBe(1);
  expect(lines.map((line) => JSON.parse(line))).toEqual([report]);
  expect(printSoak(report, false, (line: string) => lines.push(line))).toBe(1);
  expect(lines.at(-1)).toBe('FAIL capacity-coverage');
});

it('S-BTN-368 prints soak command help without a key or network request', async () => {
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    expect(await main(['report', 'soak', '--help'])).toBe(0);
    expect(await main(['help', 'report', 'soak'])).toBe(0);
    expect(await main(['--home', 'docs', 'report', 'soak', '--help'])).toBe(0);
    expect(await main(['--dev', 'help', 'report', 'soak'])).toBe(0);
    expect(await main(['report', '--url', 'http://127.0.0.1:1', 'soak', '--help'])).toBe(0);
    const [command, ...variants] = stdout.mock.calls.map(([text]) => String(text));
    expect(variants).toEqual([command, command, command, command]);
    for (const text of ['<repository>', '--from', '--to', '--max-idle-share', '--max-stale-s SECONDS', 'default: 86400', '--json', 'Example: baton report soak docs']) {
      expect(command).toContain(text);
    }
    expect(command).not.toContain('--max-stale-hours');
  } finally {
    stdout.mockRestore();
  }
});
