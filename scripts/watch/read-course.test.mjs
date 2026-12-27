// S-BTN-289. No external requests or real credentials.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { ingest } from '../factory-watch.mjs';
import { brief } from './brief.mjs';
import { journal } from './journal.mjs';
import { collect, readCourse } from './read-course.mjs';

const scope = { tenant: 'baton', instance: 'production', repository: 'factory',
  course: 'create-pr', version: 7, leg: 'run-tests', host: 'west' };
const t = Date.UTC(2026, 11, 24, 10), minute = 60000;
const token = 'bak_' + '1'.repeat(16) + '_' + 'a'.repeat(64);
let dir, keyFile, db;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reader-'));
  keyFile = join(dir, 'fixture');
  writeFileSync(keyFile, token, { mode: 0o600 });
  db = new DatabaseSync(':memory:');
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function page(time = t, held = 19) {
  return {
    server_time: time, intake: 'closed', course: { id: 'create-pr', version: 7 }, tickets: [{ title: 'sensitive' }],
    legs: [{ leg: 'run-tests', queue: { depth: 19, max_queue: 15 }, state: { held, ready: 0, running: 0 } }],
    metrics: { capacity: { live: 12, sampled: 12, groups: [] },
      stalled: 0, interventions: [], flows: [], truncated: false },
  };
}

const read = (response, now = t) => readCourse(scope, keyFile, { request: async () => response, clock: () => now });
const frame = packet => Buffer.from(JSON.stringify(packet) + '\n');

it('pins one authenticated GET and passes only counters into the journal', async () => {
  vi.stubEnv('BATON_URL', 'https://other.invalid');
  const request = vi.fn(async () => Response.json(page()));
  const result = await readCourse(scope, keyFile, { request, clock: () => t });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('https://baton.immediately.run/v1/repositories/factory/courses/create-pr',
    expect.objectContaining({ method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'omit',
      headers: expect.objectContaining({ Authorization: 'Bearer ' + token }), signal: expect.any(AbortSignal) }));
  expect(request.mock.calls[0][1].body).toBeUndefined();
  const data = frame(result.sample);
  expect(data.toString()).not.toMatch(/sensitive|bak_|tickets|Authorization/);
  const state = journal(db, scope);
  await ingest([data.subarray(0, 7), data.subarray(7)], state, () => t);
  const report = brief(state.digest(t));
  expect(report).toContain('4 net departures');
  expect(report).toContain('Course intake closed · automatic recommendations pause for new tickets');
  expect(report).toContain('Named claims and expedited work can continue');
  expect(report).toContain('Held work alone exceeds');
  expect(report).not.toContain('capacity · observed');
});

it('refuses foreign or malformed enrollment and missing credentials before network access', async () => {
  const request = vi.fn();
  for (const change of [{ tenant: 'other' }, { instance: 'staging' }, { repository: '../other' },
    { course: 'change?summary=1' }, { origin: 'https://other.invalid' }]) {
    await expect(readCourse({ ...scope, ...change }, keyFile, { request })).rejects.toThrow();
  }
  for (const key of [undefined, 'relative', join(dir, 'missing')]) {
    expect(await readCourse(scope, key, { request })).toEqual({ sample: { scope, unavailable: true }, stop: true, delay: 0 });
  }
  expect(request).not.toHaveBeenCalled();
});

it('refuses redirects and access failures without following or exposing bodies or headers', async () => {
  for (const status of [301, 302, 307, 401, 403, 404]) {
    const response = new Response('sensitive', { status, headers: { Location: 'https://private.invalid' } });
    const result = await read(response);
    expect(result).toEqual({ sample: { scope, unavailable: true }, stop: true, delay: 0 });
  }
});

it('rejects summary, missing metrics, stale, future, mismatched and oversized responses', async () => {
  for (const change of [{ summary: true }, { metrics: null }, { course: { id: 'create-pr', version: 8 } },
    { arena: 'foreign' }, { repository: 'other' }, { server_time: t - 3 * minute }, { server_time: t + 1 }]) {
    const result = await read(Response.json({ ...page(), ...change }));
    expect(result.sample).toEqual({ scope, unavailable: true });
  }
  for (const response of [new Response(JSON.stringify(page())), Response.json(page(), { headers: { 'Content-Length': '9000000' } }),
    Response.json({ ...page(), padding: 'x'.repeat(8 * 1024 * 1024) })]) {
    expect((await read(response)).sample).toEqual({ scope, unavailable: true });
  }
});

it('backs off after failure, honors Retry-After, recovers, and stops on denial', async () => {
  const responses = [
    new Response(null, { status: 429, headers: { 'Retry-After': '360' } }),
    new Response(null, { status: 503, headers: { 'Retry-After': new Date(t + minute).toUTCString() } }),
    Response.json(page()), new Response(null, { status: 403 }),
  ];
  const events = [];
  const ok = await collect(() => read(responses.shift()), async packet => events.push(packet.unavailable ? 'lost' : 'ok'),
    { follow: true, signal: new AbortController().signal, random: () => 0, wait: async delay => events.push(delay) });
  expect(ok).toBe(false);
  expect(events).toEqual(['lost', 360000, 'lost', 240000, 'ok', 60000, 'lost']);
  expect((await read(new Response(null, { status: 429, headers: { 'Retry-After': '999999999' } }))).stop).toBe(true);
});

it('cancels without publishing a delayed response', async () => {
  const controller = new AbortController();
  const write = vi.fn();
  await collect(async () => { controller.abort(); return read(Response.json(page())); },
    write, { follow: true, signal: controller.signal });
  expect(write).not.toHaveBeenCalled();
});

it('marks a read outage immediately, retains the incident and requires two new good observations', async () => {
  const state = journal(db, scope);
  const put = async (n, held) => {
    const time = t + n * minute;
    await ingest([frame((await read(Response.json(page(time, held)), time)).sample)], state, () => time);
  };
  await put(0, 19);
  await put(0.1, 0);
  expect(state.digest(t + 10000).feeds.course.received).toBe(t);
  await put(1, 0);
  const at = t + 2 * minute;
  const lost = frame({ scope, unavailable: true });
  await ingest([Buffer.concat([lost, lost])], state, () => at);
  await ingest([lost], state, () => at + 10000);
  const reopened = journal(db, scope, true).digest(at + 10000);
  expect(reopened.feeds.course).toMatchObject({ status: 'unavailable', gaps: 1, lastGap: at });
  expect(brief(reopened)).not.toContain('19 waiting');
  expect(reopened.alerts.find(a => a.signal === 'holds')).toMatchObject({ status: 'unknown', occurrence: 1 });
  const delayed = (await read(Response.json(page(at + 1000, 0)), at + 10000)).sample;
  await expect(ingest([frame(delayed)], state, () => at + 10000)).rejects.toThrow();
  await put(3, 0);
  expect(state.digest(at + minute).alerts.find(a => a.signal === 'holds').status).toBe('clearing');
  await put(4, 0);
  const final = state.digest(at + 2 * minute);
  expect(final.recent.find(i => i.signal === 'holds').cleared).toBe(t + 4 * minute);
  expect(final.feeds.course).toMatchObject({ status: 'fresh', gaps: 1, lastGap: at });
});

it('opens existing observation files read-only, before and after the writer upgrades them', () => {
  journal(db, scope);
  db.exec('DROP TABLE course_outage; PRAGMA query_only=ON');
  expect(journal(db, scope, true).digest(t).feeds.course.status).toBe('missing');
  db.exec('PRAGMA query_only=OFF');
  journal(db, scope).unavailable({ scope, unavailable: true }, t);
  expect(journal(db, scope, true).digest(t).feeds.course.status).toBe('unavailable');
});

it('rejects malformed or oversized lines and foreign outage packets without storing raw input', async () => {
  const state = journal(db, scope);
  for (const raw of [Buffer.alloc(16385), Buffer.from('{"secret":"private"}'), Buffer.from('private\n'),
    frame({ scope, unavailable: true, error: 'private' }), frame({ scope: { ...scope, tenant: 'other' }, unavailable: true })]) {
    await expect(ingest([raw], state, () => t)).rejects.toThrow();
    expect(state.digest(t).feeds.course.status).toBe('missing');
  }
  const config = join(dir, 'scope.json');
  writeFileSync(config, JSON.stringify(scope));
  const child = spawnSync(process.execPath, ['scripts/factory-watch.mjs', 'ingest', config, join(dir, 'state.sqlite')],
    { input: 'private\n', encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' } });
  expect(child.status).toBe(1);
  expect(child.stderr).not.toContain('private');
  expect(child.stdout).toBe('');
});

it('separates station admission from queue limits and rejects malformed admission labels', async () => {
  const state = journal(db, scope);
  const { sample } = await read(Response.json({ ...page(), intake: 'open', entries: [{ leg: 'private' }] }));
  state.observe('course', sample, t);
  expect(brief(state.digest(t))).toContain('Course intake open · station watermarks');
  expect(JSON.stringify(sample)).not.toContain('private');
  expect((await read(Response.json({ ...page(), intake: 'secret' }))).sample.unavailable).toBe(true);
});

it('treats a null held count as unavailable and only defaults a missing count to zero', async () => {
  const state = journal(db, scope);
  state.observe('course', (await read(Response.json(page()))).sample, t);
  for (const time of [t + minute, t + 2 * minute]) {
    const { sample } = await read(Response.json(page(time, null)), time);
    await ingest([frame(sample)], state, () => time);
    const report = state.digest(time);
    expect(report.feeds.course.status).toBe('unavailable');
    expect(report.recent[0]).toMatchObject({ signal: 'holds', cleared: null });
  }
  const time = t + 3 * minute;
  const body = page(time);
  delete body.legs[0].state.held;
  const { sample } = await read(Response.json(body), time);
  expect(sample.held).toBe(0);
  state.observe('course', sample, time);
  expect(state.digest(time).alerts.find(a => a.signal === 'holds').status).toBe('clearing');
});
