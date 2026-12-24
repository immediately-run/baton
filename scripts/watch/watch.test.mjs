// S-BTN-289. The incident replay is illustrative. No live tenant data or API keys.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { sampleHost } from '../factory-watch.mjs';
import { baseline, journal, publisher, recall, reviewHistory } from './journal.mjs';
import { project } from './signals.mjs';

const scope = { tenant: 'demo', instance: 'local', repository: 'baton', course: 'create-pr', version: 7, leg: 'run-tests', host: 'west' };
const t = Date.UTC(2026, 11, 23, 17, 43), minute = 60000;
const dbs = [];
function database() {
  const db = new DatabaseSync(':memory:');
  dbs.push(db);
  return db;
}
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function read(time) {
  const leg = scope.leg;
  const start = Math.floor(time / 3600000) * 3600000;
  return {
    tenant: 'demo', instance: 'local', repository: 'baton',
    body: {
      server_time: time, course: { id: scope.course, version: 7 },
      tickets: [{ title: 'private-title' }], secret: 'private-key',
      legs: [{ leg, queue: { depth: 22, max_queue: 15 }, state: { ready: 18, held: 4, running: 2 } }],
      metrics: {
        capacity: { live: 4, sampled: 4, groups: [{ leg, tickets: ['private-ticket', 'private-ticket-2'],
          sessions: ['max-claims', 'max-claims', 'missing-protocol', 'missing-protocol']
            .map((code, i) => ({ code, runner_id: i + 1, missing: ['private-capability'] })) }] },
        flows: [{ leg, points: [2, 1].map(n => ({
          hour: start - n * 3600000, arrivals: 10, departures: 3, finished: n, returns: 2,
        })) }],
        interventions: [{ at: time - 30 * minute, answer: 'retry', tickets: Array.from({ length: 21 }, () =>
          ({ ticket_id: 'private-ticket', started: false })), comparison: { duration: 30 * minute, before: 1, after: 0 } }],
        truncated: false, stalled: 0,
      },
    },
  };
}
const sample = time => project(scope, read(time));
const entry = { id: 'testing', repository: 'baton', course: 'create-pr', leg: 'run-tests',
  signal: 'capacity', symptoms: 'No offers for sampled ready work', revision: 'review-2',
  diagnosis: 'Saturated', intervention: 'Compared lease times', outcome: 'A protocol was outdated',
  verdict: 'disproved', source: 'incident-2', outcomeSource: 'inspection-3', reviewer: 'operator',
  verifiedAt: t, expires: t + 10 * minute };
const signal = (result, key) => result.alerts.find(a => a.signal === key);

it('replays 22 queued, 18 ready and 21 retries without equating holds, activity, and outcomes', () => {
  const db = database();
  const watch = journal(db, scope);
  const a = sample(t);
  expect(JSON.stringify(a)).not.toContain('private-');
  expect(a.fleet).toEqual({ live: 4, sampled: 4, checked: 2, withoutOffer: 2, busy: 2, protocol: 2 });
  expect(a.retry).toMatchObject({ tickets: 21, started: 0, after: 0 });
  expect(watch.observe('course', a, t)).toBe(true);
  expect(watch.observe('course', a, t + 1)).toBe(false);
  expect(signal(watch.digest(t), 'capacity').status).toBe('checking');
  for (const n of [1, 2, 3]) watch.observe('course', sample(t + n * minute), t + n * minute);
  const digest = journal(db, scope, true).digest(t + 3 * minute);
  expect(digest.recent.map(i => i.signal).sort()).toEqual(['capacity', 'congestion', 'deterioration', 'retry', 'rework']);
  expect(signal(digest, 'capacity')).toMatchObject({ status: 'observed', precedents: { state: 'unavailable' } });
  expect(signal(digest, 'stalls')).toBeUndefined();
  expect(JSON.stringify(digest)).not.toContain('private-');
});

it('does not close on silence, unknown history, partial fleet, a duplicate or one healthy reading', () => {
  const db = database();
  const watch = journal(db, scope);
  function put(n, kind) {
    const time = t + n * minute;
    const s = sample(time);
    if (kind === 'clear') Object.assign(s.fleet, { busy: 0, protocol: 0, withoutOffer: 0, checked: s.ready });
    if (kind === 'partial') { s.fleet.live++; s.hours[0] = null; s.retry = null; }
    watch.observe('course', s, time);
    return watch.digest(time);
  }
  put(0);
  const first = signal(put(1), 'capacity').occurrence;
  const stale = watch.digest(t + 4 * minute);
  expect(stale.feeds.course.status).toBe('stale');
  expect(signal(stale, 'capacity')).toMatchObject({ status: 'unknown', occurrence: first });
  const resumed = put(5, 'clear');
  expect(signal(resumed, 'capacity').status).toBe('clearing');
  expect(resumed.feeds.course).toMatchObject({ gaps: 1, lastGap: t + 5 * minute });
  const unknown = put(6, 'partial');
  for (const key of ['capacity', 'deterioration', 'rework', 'retry']) expect(signal(unknown, key).status).toBe('unknown');
  put(7, 'clear');
  expect(signal(put(7, 'clear'), 'capacity').status).toBe('clearing');
  expect(signal(put(8, 'clear'), 'capacity')).toBeUndefined();
  put(9);
  const reopened = signal(put(10), 'capacity');
  expect(reopened.previous).toBe(first);
  expect(reopened.occurrence).not.toBe(first);
  expect(watch.digest(t + 10 * minute).recent.find(r => r.id === first).cleared).toBe(t + 8 * minute);
});

it('rejects unknown fields, wrong enrollment, conflicting, stale, future and out-of-order samples', () => {
  const db = database();
  const watch = journal(db, scope);
  watch.observe('course', sample(t), t);
  expect(() => journal(db, { ...scope, tenant: 'other' })).toThrow();
  expect(() => publisher(db, scope)).toThrow();
  expect(() => project(scope, { ...read(t), instance: 'foreign' })).toThrow();
  expect(() => project({ ...scope, version: 8 }, read(t))).toThrow();
  for (const change of [{ ticket: 'raw' }, { scope: { ...scope, repository: 'other' } },
    { fleet: { ...sample(t).fleet, details: 'log' } }, { ready: 200 }, { time: t - minute }, { time: t + 2 * minute },
    { time: t, depth: 25 }, { time: t + 1 }]) {
    expect(() => watch.observe('course', { ...sample(t + minute), ...change }, t + minute)).toThrow();
  }
  expect(() => watch.observe('course', sample(t + minute), t + 4 * minute)).toThrow();
  expect(watch.digest(t).feeds.course.last.time).toBe(t);
});

it('retains reviewed counterexamples separately, with live withdrawal, expiry and no fallback to another signal', () => {
  const db = database(), book = publisher(db, scope);
  const state = journal(database(), scope);
  for (const n of [0, 1]) state.observe('course', sample(t + n * minute), t + n * minute);
  book.record(entry, t);
  book.record({ ...entry, id: 'alternate', verdict: 'confirmed', expires: t + 2 * minute }, t);
  expect(() => book.record(entry, t)).toThrow();
  expect(() => book.record({ ...entry, id: 'new', role: 'model' }, t)).toThrow();
  expect(() => book.record({ ...entry, id: 'new', signal: 'claim' }, t)).toThrow();
  expect(() => recall(db, { ...scope, host: 'east' })).toThrow();
  const lookup = recall(db, scope);
  const view = now => signal(state.digest(now, lookup), 'capacity').precedents;
  expect(view(t + minute).state).toBe('mixed');
  expect(view(t + 2 * minute).cases).toEqual([entry]);
  expect(lookup('retry', t).state).toBe('none');
  expect(view(t + 4 * minute)).toBeUndefined();
  book.withdraw(entry.id, t + 2 * minute);
  expect(view(t + 2 * minute)).toEqual({ state: 'none', cases: [] });
  expect(reviewHistory(db, scope).find(c => c.id === entry.id)).toMatchObject({ ...entry, withdrawn: t + 2 * minute });
  for (let n = 0; n < 6; n++) book.record({ ...entry, id: 'extra-' + n }, t);
  expect(view(t + 2 * minute)).toEqual({ state: 'too-many', cases: [] });
  expect(signal(state.digest(t + minute, () => { throw Error('private-error'); }), 'capacity').precedents.state).toBe('unavailable');
});

it('samples only local counters, keeping unavailable readings distinct from zero', () => {
  const db = database(), watch = journal(db, scope);
  const file = vi.fn(() => 'MemTotal: 100 kB\nMemAvailable: 0 kB\n');
  const fs = () => ({ blocks: 100, bavail: 4 });
  for (let n = 0; n < 3; n++) {
    const time = t + n * 15000;
    watch.observe('host', sampleHost('.', time, file, fs), time);
  }
  expect(file).toHaveBeenCalledWith('/proc/meminfo', 'utf8');
  expect(watch.digest(t + 30000).recent.map(r => r.signal).sort()).toEqual(['disk', 'memory']);
  const missing = () => { throw Error('no access'); };
  watch.observe('host', sampleHost('.', t + minute, missing, missing), t + minute);
  expect(signal(watch.digest(t + minute), 'memory').status).toBe('unknown');
  expect(watch.digest(t + minute + 45000).feeds.host.status).toBe('stale');
  expect(watch.digest(t + minute).feeds.course.status).toBe('missing');
});

it('counts only measured human effort and never captures answers', () => {
  const b = baseline(database(), scope);
  const item = { id: 'one', class: 'authorization', seconds: null, outcome: 'unknown' };
  b.capture(item, t);
  expect(() => b.capture(item, t)).toThrow();
  expect(() => b.capture({ ...item, id: 'two', answer: 'sensitive' }, t)).toThrow();
  b.capture({ ...item, id: 'three', seconds: 0, outcome: 'reopened' }, t);
  expect(b.report()).toEqual([{ class: 'authorization', total: 2, timed: 1, seconds: 0, reopened: 1, unknown: 1 }]);
});

it('projects, ingests and reads across CLI restarts without printing rejected inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'watch-'));
  const config = join(dir, 'scope.json'), path = join(dir, 'state.sqlite');
  const run = (command, input, ...paths) => spawnSync(process.execPath, ['scripts/factory-watch.mjs', command, config, ...paths],
    { input, encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' } });
  try {
    writeFileSync(config, JSON.stringify(scope));
    for (const command of ['history', 'baseline', 'brief', 'status']) {
      expect(run(command, '', path).status).toBe(1);
    }
    const s = run('project', JSON.stringify(read(Date.now())));
    expect(s.status).toBe(0);
    expect(run('observe', s.stdout, path).status).toBe(0);
    expect(JSON.parse(run('status', '', path).stdout).feeds.course.status).toBe('fresh');
    const bad = run('observe', 'private-text', path);
    expect(bad.status).toBe(1);
    expect(bad.stderr).not.toContain('private-text');
  } finally { rmSync(dir, { recursive: true }); }
});

it('keeps untrusted historical prose and stale measurements out of the supervising session brief', async () => {
  const { brief } = await import('./brief.mjs');
  const db = database();
  publisher(db, scope).record({ ...entry, diagnosis: 'untrusted text', source: 'private link' }, t);
  const state = journal(database(), scope);
  for (const n of [0, 1, 2]) state.observe('course', sample(t + n * minute), t + n * minute);
  const report = now => brief(state.digest(now, recall(db, scope)));
  expect(report(t + 5 * minute)).toContain('Tenant demo · instance local · host west');
  expect(report(t + 2 * minute)).toContain('disproved');
  expect(report(t + 2 * minute)).toContain('22 waiting');
  expect(report(t + 2 * minute)).not.toMatch(/untrusted text|private link/);
  expect(report(t + 5 * minute)).not.toMatch(/22 waiting|disproved/);
});

it('does not repurpose another application database', () => {
  const db = database();
  db.exec('CREATE TABLE other (id TEXT)');
  expect(() => journal(db, scope)).toThrow();
  expect(() => publisher(db, scope)).toThrow();
  expect(() => baseline(db, scope)).toThrow();
});

it('rejects apparent offers from an empty fleet without clearing a real incident', () => {
  const watch = journal(database(), scope);
  const put = (n, withoutOffer) => {
    const time = t + n * minute;
    const fleet = { live: 0, sampled: 0, checked: 1, withoutOffer, busy: 0, protocol: 0 };
    return watch.observe('course', { ...sample(time), ready: 1, fleet }, time);
  };
  put(0, 1);
  put(1, 1);
  const id = signal(watch.digest(t + minute), 'capacity').occurrence;
  expect(id).toBeTruthy();
  expect(() => put(2, 0)).toThrow();
  expect(() => put(3, 0)).toThrow();
  expect(signal(watch.digest(t + 3 * minute), 'capacity')).toMatchObject({ occurrence: id, status: 'observed' });
});

it('reports review history and human effort with query-only access', () => {
  const cases = database(), effort = database();
  publisher(cases, scope).record(entry, t);
  baseline(effort, scope).capture({ id: 'one', class: 'fault', seconds: 45, outcome: 'resolved' }, t);
  for (const db of [cases, effort]) db.exec('PRAGMA query_only=ON');
  expect(reviewHistory(cases, scope)).toEqual([{ ...entry, withdrawn: null }]);
  expect(baseline(effort, scope, true).report()).toMatchObject([{ class: 'fault', total: 1, seconds: 45 }]);
});
