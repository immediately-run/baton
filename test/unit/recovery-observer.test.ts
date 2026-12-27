// S-BTN-289: the optional process is independent of Baton and the runners.
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { analyst, observerServer, status } from '../../scripts/recovery-observer.mjs';
import { casebook } from '../../scripts/lib/recoveryCases.mjs';
import { recoveryObserver } from '../../src/shell/recoveryObserver';
import type { Incident } from '../../src/core/ports';
import { triggerFor } from '../../src/core/recoveryEvidence';

const incident: Incident = {
  course: 'change', leg: 'test', depth: 28, limit: 15, occurrence: 40, raised: 100, reraised: 0,
  stalled: 3, stalled_hosts: 1,
  groups: [{ reason: 'non-retryable:blocked', count: 22, oldest: 100, sampled: 22, decisions: 22, other_leg: 6, distinct_details: 9 }],
};
const request = { repository: 'docs', incident };
const lesson = { id: 'check-waits', course: 'change', leg: 'test', text: 'Compare waits', source: 'Review 5, revision 2', expires: 5000 };
const config = { repository: 'docs', model: 'pinned-release', lessons: [lesson], dailyLimit: 2 };
const suggestion = { hypothesis: 'External wait', check: 'Check the runner', uncertainty: 'Unconfirmed', sources: ['queue', 'check-waits'] };

describe('S-BTN-289 independent recovery observer', () => {
  it.each([
    ['congestion', { no_drain: true }, 'did not fall'],
    ['slowdown', { finishes_before: 6, finishes_after: 1 }, 'from 6 to 1'],
    ['returns', { returns: 3 }, '3 entries'],
    ['retry_wait', { retry_waiting: 16 }, '16 tickets'],
    ['capacity', { unavailable: 2, saturated: 1 }, 'For 1'],
  ] as const)('supports %s only while its evidence is present', async (choice, signals, hypothesis) => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async () => ({ choice, sources: ['queue'] }));
    const run = analyst(db, config, infer, () => 3 * 3_600_000);
    const pressure = { ...incident, groups: [], stalled: 0, stalled_hosts: 0, signals, findings: [], active: 0, closed: false };
    const input = { ...request, incident: pressure };
    expect(await run(input)).toMatchObject({ hypothesis: expect.stringContaining(hypothesis), sources: ['queue', 'R-BTN-79'] });
    await run(input);
    expect(infer).toHaveBeenCalledTimes(1);
    expect(await run(request)).toBeNull();
    expect(infer).toHaveBeenCalledTimes(2);
    db.close();
  });

  it('rejects premature signals before recording or reserving, including partial UTC hours', async () => {
    const db = new DatabaseSync(':memory:');
    const hour = 3_600_000;
    const now = 5 * hour + 30_000;
    const infer = vi.fn(async () => ({ choice: 'stalls', sources: ['queue'] }));
    const run = analyst(db, config, infer, () => now);
    for (const [signals, boundary] of [
      [{ unavailable: 2, saturated: 1 }, now - hour],
      [{ retry_waiting: 2 }, now - hour],
      [{ finishes_before: 4, finishes_after: 1 }, 3 * hour],
      [{ returns: 2 }, 3 * hour],
      [{ no_drain: true }, 3 * hour],
    ] as const) {
      const p = { ...incident, signals, raised: boundary + 1 };
      expect(await run({ ...request, incident: p })).toBeNull();
      expect(await run({ repository: 'docs', packets: [p], truncated: false })).toBeNull();
      expect(await run({ repository: 'docs', packets: [{ ...p, raised: boundary }], truncated: false })).toEqual({ recorded: true });
    }
    expect(infer).not.toHaveBeenCalled();
    expect(db.prepare('SELECT COUNT(*) AS n FROM investigations').get()).toMatchObject({ n: 0 });
    db.close();
  });

  const finding = { remedy: 'inspect' as const, count: 22, decisions: 22, other_leg: true, runners: 2, matches: 0,
    changed: 0, reheld: 0, reports: 1 };
  const modern: Incident = { ...incident, active: 0, closed: true, depth: 22, stalled: 0, stalled_hosts: 0, findings: [finding] };
  it('distinguishes sustained idle pressure, missing progress, stalls, repeated reports and unsuccessful retries', () => {
    expect(triggerFor(modern, 899_999, 899_999)).toBeUndefined();
    expect(triggerFor(modern, 900_000, 900_000)).toBe('idle');
    expect(triggerFor({ ...modern, active: 1 }, 900_000, 900_000)).toBeUndefined();
    expect(triggerFor({ ...modern, active: 1 }, 1_800_000, 0)).toBe('progress');
    expect(triggerFor({ ...modern, closed: false }, 1_800_000, 1_800_000)).toBeUndefined();
    expect(triggerFor({ ...modern, stalled: 1 }, 0, 0)).toBe('stalled');
    expect(triggerFor({ ...modern, findings: [{ ...finding, matches: 3 }] }, 0, 0)).toBe('pattern');
    expect(triggerFor({ ...modern, findings: [{ ...finding, reheld: 1 }] }, 0, 0)).toBe('retry');
  });

  it('runs bounded comparisons only after detection, reuses the result and charges every call including follow-ups', async () => {
    const db = new DatabaseSync(':memory:');
    let now = 1000;
    const infer = vi.fn(async (_model: string, messages: { content: string }[]) => {
      const { options } = JSON.parse(messages[1].content);
      if (options.tools) return { choice: 'attempts,runners', sources: ['queue'] };
      expect(options.evidence.runners[0].distinct_runners).toBe(2);
      return { choice: '0', sources: ['queue'], command: 'retry' };
    });
    const run = () => analyst(db, { ...config, dailyLimit: 4, lessons: [] }, infer, () => now);
    const input = { repository: 'docs', incident: { ...modern, trigger: 'idle' } };
    expect(await run()({ repository: 'docs', incident: modern })).toBeNull();
    expect(await run()({ ...input, incident: { ...input.incident, findings: [{ ...finding, detail: 'private' }] } })).toBeNull();
    expect(infer).not.toHaveBeenCalled();
    const automatic = await run()(input);
    expect(automatic).toMatchObject({ trigger: 'idle', priority: [0] });
    expect(automatic).not.toHaveProperty('command');
    expect(await run()(input)).toEqual(automatic);
    expect(infer).toHaveBeenCalledTimes(2);
    const manual = await run()({ ...input, focus: 'runner' });
    expect(manual).toMatchObject({ trigger: 'manual', focus: 'runner' });
    expect(await run()(input)).toEqual(manual);
    expect(await run()({ ...input, focus: 'retry' })).toBeNull();
    now += 60_000;
    expect(await run()({ ...input, focus: 'retry' })).toBeNull();
    expect(infer).toHaveBeenCalledTimes(4);
    db.close();
  });

  it('preserves a manual capacity assessment on the next cache-only alarm', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async () => ({ choice: 'capacity', sources: ['queue'] }));
    const run = analyst(db, config, infer, () => 1000);
    const observer = recoveryObserver('docs', async body => Response.json(await run(JSON.parse(body))))!;
    const queue = { ...modern, groups: [], findings: [] };
    const manual = await observer.diagnose(queue, 'priority');
    expect(manual).toMatchObject({ trigger: 'manual', focus: 'priority' });
    expect(await observer.cached!(queue)).toEqual(manual);
    expect(infer).toHaveBeenCalledTimes(1);
    db.close();
  });

  it('keeps enough budget for the second comparison across concurrent diagnoses', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async (_model: string, messages: { content: string }[]) => {
      const { options } = JSON.parse(messages[1].content);
      if (options.tools) return { choice: 'attempts', sources: ['queue'] };
      expect(options.evidence.outcomes[0].same_reason_last_week).toEqual({ retries: 4, held: 3, finished: 2 });
      return { choice: '0', sources: ['queue'] };
    });
    const run = analyst(db, { ...config, dailyLimit: 4 }, infer, () => 1000);
    const answers = await Promise.all([1,2,3,4].map(occurrence => run({ repository: 'docs',
      incident: { ...modern, occurrence, trigger: 'idle', findings: [{ ...finding, history: { retries: 4, held: 3, finished: 2 } }] } })));
    expect(answers.filter(Boolean)).toHaveLength(2);
    expect(infer).toHaveBeenCalledTimes(4);
    db.close();
  });

  it('abstains on an unknown tool or a rank outside the sampled groups', async () => {
    for (const choice of ['fetch','attempts']) {
      const db = new DatabaseSync(':memory:');
      const infer = vi.fn().mockResolvedValueOnce({ choice, sources: ['queue'] }).mockResolvedValueOnce({ choice: '1', sources: ['queue'] });
      const run = analyst(db, config, infer, () => 1000);
      expect(await run({ repository: 'docs', incident: { ...modern, trigger: 'idle' } })).toBeNull();
      expect(infer).toHaveBeenCalledTimes(choice === 'fetch' ? 1 : 2);
      db.close();
    }
  });
  it('retains reviewed outcomes, confines retrieval and invalidates withdrawn evidence', async () => {
    const db = new DatabaseSync(':memory:');
    const item = { repository: 'docs', id: 'release', course: 'change', leg: 'test',
      diagnosis: 'Waiting on a check', intervention: 'Read the job log', outcome: 'Job timed out',
      verdict: 'disproved', source: 'review:2', outcomeSource: 'job:10', reviewer: 'private-reviewer',
      verifiedAt: 900, expires: 2000 };
    const book = casebook(db, 'docs');
    expect(() => book.record({ ...item, repository: 'foreign' }, 1000)).toThrow();
    expect(() => book.record({ ...item, outcomeSource: '' }, 1000)).toThrow();
    expect(() => book.record({ ...item, raw: 'private' }, 1000)).toThrow();
    book.record(item, 1000);
    expect(() => book.record(item, 1000)).toThrow();
    expect(casebook(db, 'other').matches(incident, 1000)).toEqual([]);
    expect(book.matches({ ...incident, leg: 'other' }, 1000)).toEqual([]);
    expect(book.matches(incident, 2000)).toEqual([]);
    const infer = vi.fn(async (_model: string, messages: unknown[]) => {
      expect(JSON.stringify(messages)).not.toContain('private-reviewer');
      return { choice: 'blocked', sources: ['queue', 'case:release'] };
    });
    const run = analyst(db, { ...config, lessons: [] }, infer, () => 1000);
    expect(await run(request)).toMatchObject({ expires: 2000, sources: ['queue', 'R-BTN-79', 'release: review:2 / job:10'] });
    casebook(db, 'docs').withdraw('release', 1100);
    expect(await run(request)).toBeNull();
    expect(book.history()).toEqual([{ ...item, withdrawn: 1100 }]);
    expect(infer).toHaveBeenCalledTimes(2);
    db.close();
  });

  it('discards an in-flight answer if the operator withdraws a case, and abstains above the retrieval limit', async () => {
    const db = new DatabaseSync(':memory:');
    const book = casebook(db, 'docs');
    for (let i = 0; i < 6; i++) book.record({ repository: 'docs', id: `case-${i}`, course: 'change', leg: 'test',
      diagnosis: 'Capacity', intervention: 'Read activity', outcome: 'No activity', verdict: 'inconclusive',
      source: 'review', outcomeSource: 'job', reviewer: 'person', verifiedAt: 900, expires: 2000 }, 1000);
    const infer = vi.fn(async () => {
      book.withdraw('case-1', 1000);
      return { choice: 'blocked', sources: ['queue'] };
    });
    const run = analyst(db, { ...config, lessons: [] }, infer, () => 1000);
    expect(await run(request)).toBeNull();
    expect(infer).not.toHaveBeenCalled();
    book.withdraw('case-0', 1000);
    expect(await run(request)).toBeNull();
    expect(infer).toHaveBeenCalledTimes(1);
    db.close();
  });
  it('uses the loopback protocol, reports a missing feed, and reuses a durable assessment after a restart', async () => {
    const db = new DatabaseSync(':memory:');
    let now = 1000;
    const infer = vi.fn(async () => ({ choice: 'stalls', sources: suggestion.sources, action: 'retry', hypothesis: 'untrusted' }));
    const start = () => analyst(db, config, infer, () => now);
    const server = observerServer(start()).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no local address');
      const observer = recoveryObserver('docs', (body, signal) =>
        fetch(`http://127.0.0.1:${address.port}/diagnose`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal }))!;
      expect(await observer.supportsSignals!()).toBe(true);
      expect(await observer.budget!()).toEqual({ state: 'active', as_of: now, used_today: 0,
        automatic_limit: 2, daily_limit: 2, resets_at: 86_400_000, rolling: null });
      expect(status(db, 'docs', now).stale).toBe(true);
      await observer.snapshot!([incident], false);
      expect(await observer.supportsSignals!()).toBe(true);
      expect(status(db, 'docs', now)).toMatchObject({ stale: false, packets: [incident] });
      expect(status(db, 'docs', now + 180_000).stale).toBe(true);
      const result = await observer.diagnose(incident);
      expect(result).toMatchObject({ sources: ['queue', 'R-BTN-72', lesson.source], created: now, expires: 5000 });
      expect(result?.hypothesis).toContain('3 stalled claims share one host');
      expect(result).not.toHaveProperty('action');
      expect(await start()(request)).toMatchObject(result!);
      expect(infer).toHaveBeenCalledTimes(1);
      await expect(observer.diagnose(modern, 'priority')).rejects.toMatchObject({
        code: 'quota', extra: { reason: 'daily' }, message: expect.stringContaining('two calls'),
      });
      expect(infer).toHaveBeenCalledTimes(1);
      now = 5000;
      expect(await start()(request)).toBeNull(); // now cites an expired lesson
      expect(infer).toHaveBeenCalledTimes(2);
      expect(await start()({ ...request, incident: { ...incident, depth: 29 } })).toBeNull();
      expect(infer).toHaveBeenCalledTimes(2);
    } finally {
      server.close();
      db.close();
    }
  });

  it('isolates lessons and rejects foreign or unexpected data; a failed inference consumes one attempt', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async (_model: string, messages: unknown[]) => {
      expect(JSON.stringify(messages)).not.toContain('foreign text');
      throw new Error('offline');
    });
    const run = analyst(db, { ...config, lessons: [{ ...lesson, course: 'other', text: 'foreign text' }] }, infer, () => 1000);
    expect(await run({ ...request, repository: 'other' })).toBeNull();
    expect(await run({ ...request, incident: { ...incident, raw: 'private' } })).toBeNull();
    expect(infer).not.toHaveBeenCalled();
    await expect(run(request)).rejects.toThrow('offline');
    expect(await run(request)).toBeNull();
    expect(infer).toHaveBeenCalledTimes(1);
    db.close();
  });

  it('does not trust an answer for different evidence or a disabled repository', async () => {
    const send = async () => Response.json({ ...request, ...suggestion, created: 1000 });
    expect(recoveryObserver(undefined, send)).toBeUndefined();
    const observer = recoveryObserver('docs', send)!;
    expect(await observer.diagnose({ ...incident, depth: 30 })).toBeNull();
    expect(await observer.diagnose({ ...incident, reraised: 1 })).toBeNull();
  });

  it('reserves the daily budget before concurrent requests and rejects an invented citation', async () => {
    const db = new DatabaseSync(':memory:');
    let now = 1000;
    const infer = vi.fn(async () => ({ choice: 'blocked', sources: ['queue', 'invented'] }));
    const run = analyst(db, { ...config, dailyLimit: 1 }, infer, () => now);
    const other = { ...request, incident: { ...incident, depth: 29 } };
    expect(await Promise.all([run(request), run(request), run(other)])).toEqual([null, null, null]);
    expect(infer).toHaveBeenCalledTimes(1);
    now += 86_400_000;
    expect(await run(other)).toBeNull();
    expect(infer).toHaveBeenCalledTimes(2);
    db.close();
  });

  it('requires two open decisions before proposing a comparison of decisions', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async () => ({ choice: 'repeated', sources: ['queue'] }));
    const run = analyst(db, config, infer, () => 1000);
    const groups = incident.groups.map(g => ({ ...g, decisions: 1 }));
    expect(await run({ ...request, incident: { ...incident, groups } })).toBeNull();
    expect(await run(request)).toMatchObject({ check: expect.stringContaining('two open decisions') });
    db.close();
  });

  it('rejects a claim about a different previous leg without supporting attempts', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn(async () => ({ choice: 'previous', sources: ['queue'] }));
    const run = analyst(db, config, infer, () => 1000);
    const groups = incident.groups.map(g => ({ ...g, other_leg: 0 }));
    expect(await run({ ...request, incident: { ...incident, groups } })).toBeNull();
    expect(await run(request)).toMatchObject({ hypothesis: expect.stringContaining('different leg') });
    db.close();
  });

  it('records an empty snapshot without a model and bounds the response from a private service', async () => {
    const db = new DatabaseSync(':memory:');
    const infer = vi.fn();
    const run = analyst(db, { repository: 'docs' }, infer, () => 1000);
    await run({ repository: 'docs', packets: [], truncated: false });
    expect(status(db, 'docs', 1000)).toMatchObject({ stale: false, packets: [], truncated: false });
    expect(await run(request)).toBeNull();
    expect(infer).not.toHaveBeenCalled();
    db.close();
    const observer = recoveryObserver('docs', async () => Response.json({
      ...request, ...suggestion, created: 1000, padding: 'x'.repeat(8192),
    }))!;
    expect(await observer.diagnose(incident)).toBeNull();
  });
});
