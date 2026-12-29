import { describe, expect, it, vi } from 'vitest';
import { landingPreview, type LandingCoverage } from '../../src/defaults/landing-preview';
import type { LandingObservation } from '../../src/defaults/landing-observation';

const target = { repository: 'https://github.com/acme/code', ref: 'refs/heads/main' };
const now = 360_000;
const base = '1'.repeat(40);
const head = '2'.repeat(40);
const start: LandingObservation = { ...target, version: 1, run: 'r_test', ordinal: 1, pr: 7, head, base, draft: true,
  stage: 'draft', phase: 'start', start: now - 120_000, at: now - 120_000 };
const coverage = (): LandingCoverage => ({ version: 1, expectedHosts: ['a'], hosts: [{ host: 'a', at: now, tickets: ['repo:T-1'], observations: [start] }] });

describe('S-BTN-468 read-only landing preview', () => {
  function fixture() {
    const request = vi.fn(async (_method: string, _path: string) => {});
    const read = {
      now: () => now,
      history: async (_ticket: string) => { await request('GET', 'board/history'); return [{ kind: 'leg-started', leg: 'run-tests', run_id: start.run }]; },
      tip: async () => { await request('GET', 'forge/tip'); return { head: base, at: now }; },
      pr: async (_pr: number) => {
        await request('GET', 'forge/pr');
        return { number: start.pr!, headRefName: 'work', headRefOid: head, sameRepository: true, baseRefName: 'main', draft: true as boolean | undefined, state: 'open' as const, at: now };
      },
    };
    return { read, request };
  }

  it.each(['missing host', 'stale tip', 'unreadable draft'] as const)('reports unknown for %s', async (failure) => {
    const { read } = fixture();
    const c = coverage();
    if (failure === 'missing host') c.expectedHosts.push('absent');
    if (failure === 'stale tip') read.tip = async () => ({ head: base, at: now - 60_001 });
    if (failure === 'unreadable draft') {
      const pr = read.pr;
      read.pr = async n => ({ ...await pr(n), draft: undefined });
    }
    const report = await landingPreview(c, target, read);
    expect(report).toMatchObject({ status: 'unknown', recommendation: 'defer', notice: 'This view reserves nothing.' });
  });

  it('does not trust stale terminal PR reads to clear a green candidate', async () => {
    const { read } = fixture();
    const c = coverage();
    const gate = { ...start, draft: false, stage: 'final-test' } as const;
    c.hosts[0].observations = [gate, { ...gate, phase: 'finish', outcome: 'green', at: now - 60_000 }];
    const report = await landingPreview(c, target, { ...read,
      history: async () => ['leg-started', 'leg-finished'].map(kind => ({ kind, leg: 'run-tests', run_id: gate.run })),
      pr: async n => ({ ...await read.pr(n), state: 'closed', draft: false, at: now - 60_001 }),
    });
    expect(report).toMatchObject({ status: 'unknown', recommendation: 'defer', gaps: ['pr-stale'], affected: [{ run: gate.run }] });
  });

  it('keeps the update from a failed publication without counting another attempt', async () => {
    const { read } = fixture();
    const c = coverage();
    const gate = { ...start, draft: false, stage: 'final-test' } as const;
    const marker = '3'.repeat(40), after = '4'.repeat(40);
    const finish = { ...gate, phase: 'finish', outcome: 'green', at: now - 60_000, marker } as const;
    const error = { ...gate, phase: 'publication', outcome: 'error', at: now - 5_000, update: { before: base, after } } as const;
    const published = { ...gate, phase: 'publication', outcome: 'published', at: now } as const;
    c.hosts[0].observations = [published, error, gate, finish, error, published];
    c.updates = [{ ...target, before: base, after, at: now - 10_000, id: 'outside', writer: 'external', evidence: 'independent fixture receipt' }];
    const report = await landingPreview(c, target, { ...read, pr: async n => ({ ...await read.pr(n), draft: false, headRefOid: marker }) });
    expect(report).toMatchObject({ status: 'busy', gaps: [], affected: [{ run: gate.run, observation_age_ms: 0 }] });
    expect(report.losses).toEqual([expect.objectContaining({ run: gate.run, lost_minutes: 1, writer: 'external', stage: 'green-awaiting-publication' })]);
  });

  it('only declares a fresh covered window free and does not disclose unauthorized runs', async () => {
    const { read, request } = fixture();
    const c = coverage();
    expect(await landingPreview(c, target, read)).toMatchObject({ status: 'busy', affected: [{
      run: start.run, draft: true, base, tip: base, current_head: head, elapsed_ms: 120_000, observation_age_ms: 120_000,
    }] });
    request.mockClear();
    const opaque = await landingPreview(c, target, { ...read, history: async () => { throw new Error('not authorized'); } });
    expect(opaque).toMatchObject({ status: 'unknown', affected: [], losses: [], conflicts: [] });
    expect(JSON.stringify(opaque)).not.toContain(start.run);
    expect(request.mock.calls).toEqual([['GET', 'forge/tip']]);
    c.hosts[0] = { ...c.hosts[0], tickets: [], observations: [] };
    expect(await landingPreview(c, target, read)).toMatchObject({ status: 'free', affected: [] });
  });

  it('joins a stale preflight to the green test without counting the preflight as another test', async () => {
    const { read } = fixture();
    const c = coverage();
    const gate = { ...start, draft: false, stage: 'final-test' } as const;
    const finish = { ...gate, phase: 'finish', outcome: 'green', at: now - 60_000, marker: '3'.repeat(40) } as const;
    const preflight = { ...gate, run: 'r_merge', stage: 'merge-preflight', head: finish.marker, start: now - 10_000, at: now - 10_000 } as const;
    const after = '4'.repeat(40);
    c.hosts[0].observations = [gate, finish, preflight, { ...preflight, phase: 'finish', outcome: 'invalidated', marker: finish.marker, update: { before: base, after } }];
    c.updates = [{ ...target, id: 'dispatch', evidence: 'independent dispatch evidence', before: base, after, at: now - 30_000, writer: 'automated' }];
    const report = await landingPreview(c, target, { ...read, history: async () => [gate, preflight].flatMap(o =>
      ['leg-started', 'leg-finished'].map(kind => ({ kind, run_id: o.run, leg: o.run === gate.run ? 'run-tests' : 'merge' }))) });
    expect(report.losses).toEqual([expect.objectContaining({ run: gate.run, lost_minutes: 1, stage: 'green-awaiting-publication', writer: 'automated' })]);
  });
});
