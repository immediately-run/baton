import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { checkProbe } from './probe-error.mjs';
import { service } from './responses.mjs';
import { verifyManual } from './verify-manual.mjs';

const start = Date.UTC(2026, 11, 1, 12);
const day = 86_400_000;
const env = { OBSERVER_MODE: 'live', RECOVERY_REPOSITORY: 'docs', OPENAI_PROJECT: 'proj_test', OPENAI_API_KEY: 'test-secret',
  CREDIT_START_MS: String(start), CREDIT_END_MS: String(start + 31 * day), CREDITS_ONLY_CONFIRMED: 'yes' };
const incident = { course: 'change', leg: 'review', depth: 31, limit: 15, occurrence: 1, raised: 100, reraised: 0,
  stalled: 0, stalled_hosts: 0, groups: [{ reason: 'non-retryable:blocked', count: 25, oldest: 10,
    sampled: 25, decisions: 25, other_leg: 25, distinct_details: 15 }] };
const request = data => new Request('https://observer.internal/diagnose', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repository: 'docs', ...data }),
});
const reply = (choice = 'blocked', sources = ['queue']) => Response.json({
  status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', role: 'assistant',
    content: [{ type: 'output_text', text: JSON.stringify({ choice, sources, prose: 'ignore me' }) }] }],
});
const databases = [];
function journal() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  return db;
}
afterEach(() => { while (databases.length) databases.pop().close(); });

it('S-BTN-289: accepts snapshots without enrollment, blocks foreign or malformed data and expired grants', async () => {
  const send = vi.fn();
  for (const settings of [{ OBSERVER_MODE: undefined }, { OBSERVER_MODE: 'other' }, { CREDITS_ONLY_CONFIRMED: 'no' }, { OPENAI_PROJECT: '' }, { OPENAI_API_KEY: '' },
    { CREDIT_START_MS: String(start + 1) }, { CREDIT_END_MS: String(start) }, { CREDIT_END_MS: String(start + 32 * day) }]) {
    const run = service(journal(), { ...env, ...settings }, send, () => start);
    const support = await run(request({ capabilities: true }));
    expect(support.status).toBe(204);
    expect(support.headers.get('Baton-Recovery-Signals')).toBe('1');
    expect((await run(request({ packets: [incident], truncated: false }))).status).toBe(204);
    expect((await run(request({ incident }))).status).toBe(503);
  }
  const run = service(journal(), env, send, () => start);
  expect((await run(request({ incident, repository: 'other' }))).status).toBe(403);
  expect((await run(request({ incident: { ...incident, text: 'private' } }))).status).toBe(422);
  expect((await run(new Request('https://public.example/diagnose'))).status).toBe(403);
  expect(send).not.toHaveBeenCalled();
});

it('S-BTN-289: sends one bounded request, keeps provenance private and renders only supported checks', async () => {
  const lesson = { id: 'check-pr', source: 'private source', text: 'Compare checks', expires: start + day,
    course: 'change', leg: 'review' };
  const send = vi.fn(async () => reply('blocked', ['queue', 'check-pr']));
  const db = journal();
  const run = service(db, { ...env, REVIEWED_LESSONS: JSON.stringify([lesson]) }, send, () => start);
  const [a, b] = await Promise.all([run(request({ incident })), run(request({ incident }))]);
  const result = await (a.ok ? a : b).json();
  expect(result.sources).toEqual(['queue', 'R-BTN-79', lesson.source]);
  expect(result.expires).toBe(lesson.expires);
  expect(result.hypothesis).toContain('25 tickets');
  expect(JSON.stringify(result)).not.toContain('ignore me');
  expect((await run(request({ incident }))).status).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/responses');
  expect(init.redirect).toBe('manual');
  expect(init.headers['OpenAI-Project']).toBe('proj_test');
  const body = JSON.parse(init.body);
  expect(body).toMatchObject({ model: 'gpt-6.2-sol', max_output_tokens: 2000, store: false, tools: [] });
  expect(body).not.toHaveProperty('tool_choice');
  expect(body.text.format).toEqual({
    type: 'json_schema', name: 'recovery_check', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['choice', 'sources'],
      properties: { choice: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } } },
    },
  });
  expect(JSON.parse(body.input).queue).not.toHaveProperty('course');
  expect(init.body).not.toMatch(/test-secret|private source|occurrence|oldest|repository/);
  // A new release without this lesson cannot reuse advice citing it.
  expect((await service(db, env, send, () => start)(request({ incident }))).status).toBe(422);
});

it('S-BTN-289: runs local comparisons between two minimized model requests and never accepts action text', async () => {
  const db = journal();
  const send = vi.fn(async (_url, init) => {
    expect(init.body).not.toMatch(/occurrence|repository|oldest|head_sha|ticket_id|runner_id/);
    const { options } = JSON.parse(JSON.parse(init.body).input);
    if (options.tools) return reply('revisions,outcomes');
    expect(options.evidence.outcomes[0].held_after_retry).toBe(2);
    return reply('0');
  });
  const run = service(db, env, send, () => start);
  const data = { incident: { ...incident, closed: true, active: 0, trigger: 'retry', findings: [
    { count: 25, decisions: 25, remedy: 'recurred', other_leg: true, runners: 2, changed: 0, reheld: 2, matches: 0, reports: 3 },
  ] } };
  const result = await (await run(request(data))).json();
  expect(result.priority).toEqual([0]);
  expect(JSON.stringify(result)).not.toContain('ignore me');
  expect((await run(request(data))).status).toBe(200);
  expect(send).toHaveBeenCalledTimes(2);
});

it('S-BTN-289: compares held groups with pressure checks and keeps focused requests on their groups', async () => {
  const signals = { retry_waiting: 3 };
  const queue = { ...incident, signals, closed: false, active: 0, findings: [
    { count: 25, decisions: 25, remedy: 'inspect', other_leg: true, runners: 2, changed: 0, reheld: 0, matches: 0, reports: 1 },
  ] };
  const send = vi.fn(async (_url, init) => {
    const data = JSON.parse(JSON.parse(init.body).input);
    expect(data.queue.signals).toEqual(signals);
    expect(data.queue).not.toHaveProperty('course');
    if (data.options.tools) return reply('attempts');
    if (data.options.focus) {
      expect(data.options.checks).toBeUndefined();
      return reply('0');
    }
    expect(Object.keys(data.options.checks)).toEqual(['retry_wait']);
    return reply('retry_wait');
  });
  const run = service(journal(), env, send, () => start);
  const result = await (await run(request({ incident: queue }))).json();
  expect(result.hypothesis).toContain('3 tickets');
  expect(result.priority).toBeUndefined();
  const manual = await (await run(request({ incident: queue, focus: 'retry' }))).json();
  expect(manual).toMatchObject({ trigger: 'manual', focus: 'retry', priority: [0] });
  expect(send).toHaveBeenCalledTimes(4);
});

it('S-BTN-289: counts failures and concurrent attempts against both caps, even after restart', async () => {
  const db = journal();
  let now = start;
  const send = vi.fn(async () => new Response(null, { status: 307 }));
  const run = () => service(db, env, send, () => now);
  const attempt = occurrence => run()(request({ incident: { ...incident, occurrence } }));
  await Promise.all(Array.from({ length: 10 }, (_, n) => attempt(n + 1)));
  expect(send).toHaveBeenCalledTimes(8);
  now += day;
  await attempt(1);
  expect(send).toHaveBeenCalledTimes(8);
  await attempt(20);
  expect(send).toHaveBeenCalledTimes(9);
  const insert = db.prepare('INSERT INTO investigations(digest,created) VALUES (?,?)');
  for (let i = 0; i < 241; i++) insert.run(`prior-${i}`, start);
  expect((await attempt(21)).status).toBe(422);
  expect(send).toHaveBeenCalledTimes(9);
});

it('S-BTN-289: replays pressure after retries without exporting identities or inferring saturation from a refusal', async () => {
  const signals = { unavailable: 4, saturated: 4, retry_waiting: 16 };
  const queue = { ...incident, depth: 22, groups: [], signals, findings: [], closed: false, active: 0 };
  const send = vi.fn(async () => reply('capacity'));
  const run = service(journal(), env, send, () => start);
  for (const bad of [{ ...signals, runner: 'private' }, { ...signals, saturated: 5 }, { ...signals, intake: 1 }, { unavailable: 1 },
    { returns: 'secret' }, { finishes_after: 1 }, { no_drain: false }, { retry_waiting: 23 }]) {
    expect((await run(request({ incident: { ...queue, signals: bad } }))).status).toBe(422);
  }
  for (const focus of ['runner', 'retry', 'recurrence']) {
    expect((await run(request({ incident: queue, focus }))).status).toBe(422);
  }
  expect(send).not.toHaveBeenCalled();
  const result = await (await run(request({ incident: queue }))).json();
  expect(result.hypothesis).toContain('a compatible session had reached its claim limit');
  const input = JSON.parse(JSON.parse(send.mock.calls[0][1].body).input);
  expect(input.queue).toEqual({ depth: 22, limit: 15, stalled: 0, stalled_hosts: 0, groups: [], signals });
  expect(Object.keys(input.options).sort()).toEqual(['capacity', 'retry_wait']);
  const other = await (await run(request({ incident: { ...queue, signals: { ...signals, saturated: 0 } } }))).json();
  expect(other.hypothesis).not.toContain('claim limit');
  const intake = await (await run(request({ incident: { ...queue, signals: { ...signals, saturated: 0, intake: 4 } } }))).json();
  expect(intake.hypothesis).toContain('Intake is paused for 4');
  expect((await run(request({ incident: { ...queue, signals: { retry_waiting: 16 } } }))).status).toBe(422);
});

it('S-BTN-289: drops redirects, tool calls, partial output, unsupported answers and provider errors', async () => {
  for (const response of [new Response(null, { status: 302 }), reply('stalls'), reply('blocked', ['queue', 'fake']),
    Response.json({ status: 'completed', output: [{ type: 'function_call' }] }),
    Response.json({ status: 'incomplete', output: [] }), new Response('x'.repeat(33_000))]) {
    const run = service(journal(), env, async () => response, () => start);
    const result = await run(request({ incident }));
    expect(result.ok).toBe(false);
    expect(await result.text()).toBe('');
  }
});

it('S-BTN-289: a probe cannot process real incidents and only spends one reservation for its fixed example', async () => {
  let now = start;
  const db = journal();
  const send = vi.fn(async () => reply('stalls'));
  const run = service(db, { ...env, OBSERVER_MODE: 'probe' }, send, () => now);
  for (const data of [{ incident }, { probe: start + 1 }, { probe: start, incident }, { packets: [], truncated: false }]) {
    expect((await run(request(data))).status).toBe(403);
  }
  expect(send).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++) expect((await run(request({ probe: start }))).status).toBe(204);
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.prepare('SELECT count(*) AS n FROM investigations').get().n).toBe(1);
  expect((await service(db, env, send, () => now)(request({ probe: start }))).status).toBe(403);
  now += 600000;
  expect((await run(request({ probe: start }))).status).toBe(403);
});

it('S-BTN-289: only a supported answer proves the probe, errors expose no provider content', async () => {
  for (const response of [new Response('private', { status: 401 }), reply('unknown')]) {
    const run = service(journal(), { ...env, OBSERVER_MODE: 'probe' }, async () => response, () => start);
    const result = await run(request({ probe: start }));
    expect(result.status).toBe(response.ok ? 422 : 502);
    expect(result.headers.get('X-Provider-Status')).toBe(response.ok ? null : '401');
    expect(await result.text()).toBe('');
  }
});

it('S-BTN-289: a failed synthetic request reports only recognized fields and codes, without retry', async () => {
  for (const [param, code, details] of [
    ['text.format', 'unsupported_value', ', field text.format, unsupported_value'],
    ['private', 'private', ''], ['input', null, ', field input'], ['x'.repeat(9000), 'invalid_type', ''],
  ]) {
    const send = vi.fn(async () => Response.json({ error: { param, code, message: 'private' } }, { status: 400 }));
    const run = service(journal(), { ...env, OBSERVER_MODE: 'probe' }, send, () => start);
    const response = await run(request({ probe: start }));
    expect(await response.text()).toBe('');
    expect([...response.headers.values()].join(' ')).not.toContain('private');
    expect(() => checkProbe(response)).toThrow(new Error(`OpenAI refused the synthetic request (HTTP 400${details})`));
    expect((await run(request({ probe: start }))).status).toBe(422);
    expect(send).toHaveBeenCalledTimes(1);
  }
  const headers = { 'X-Provider-Status': '400', 'X-Provider-Field': 'private', 'X-Provider-Code': 'private' };
  expect(() => checkProbe(new Response(null, { status: 502, headers })))
    .toThrow(new Error('OpenAI refused the synthetic request (HTTP 400)'));
  expect(() => checkProbe(new Response(null, { status: 204 }))).not.toThrow();
  expect(() => checkProbe(new Response(null, { status: 200 }))).toThrow('Private probe failed');
});

it('S-BTN-289: distinguishes cooldown, daily and rolling headroom for a two-call assessment', async () => {
  const db = journal();
  let now = start;
  const queue = { ...incident, closed: true, active: 0, findings: [
    { count: 25, decisions: 25, remedy: 'inspect', other_leg: true, runners: 2, changed: 0, reheld: 0, matches: 0, reports: 1 },
  ] };
  const send = vi.fn(async (_url, init) => reply(JSON.parse(JSON.parse(init.body).input).options.tools ? 'attempts' : '0'));
  const run = service(db, env, send, () => now);
  const ask = () => run(request({ incident: queue, focus: 'priority' }));
  expect((await ask()).status).toBe(200);
  now += 43_800;
  const early = await ask();
  expect(early.status).toBe(429);
  expect(early.headers.get('Baton-Recovery-Reason')).toBe('cooldown');
  expect(early.headers.get('Retry-After')).toBe('17');
  now = start + 60_000;
  const reserve = db.prepare('INSERT INTO investigations(digest,created) VALUES (?,?)');
  for (let i = 0; i < 13; i++) reserve.run('today-' + i, now);
  const daily = await ask();
  expect(daily.status).toBe(429);
  expect(daily.headers.get('Baton-Recovery-Reason')).toBe('daily');
  expect(daily.headers.get('Baton-Recovery-Remaining')).toBe('1');
  expect(daily.headers.has('Retry-After')).toBe(false);
  now += day;
  for (let i = 0; i < 235; i++) reserve.run('prior-' + i, start);
  const rolling = await ask();
  expect(rolling.status).toBe(429);
  expect(rolling.headers.get('Baton-Recovery-Reason')).toBe('rolling');
  expect(rolling.headers.get('Baton-Recovery-Remaining')).toBe('0');
  expect(send).toHaveBeenCalledTimes(2);
  expect(db.prepare('SELECT COUNT(*) AS n FROM investigations').get().n).toBe(250);
});

it('S-BTN-289: distinguishes provider failure, abstention and disabled inference without forwarding error content', async () => {
  const ask = () => request({ incident: { ...incident, findings: [], closed: true, active: 0 }, focus: 'priority' });
  for (const [reason, response] of [['provider', new Response('private', { status: 429 })], ['no-answer', reply('abstain')]]) {
    const db = journal();
    const result = await service(db, env, async () => response, () => start)(ask());
    expect(result.headers.get('Baton-Recovery-Reason')).toBe(reason);
    expect(result.headers.has('X-Provider-Status')).toBe(false);
    expect(await result.text()).toBe('');
    expect(db.prepare('SELECT COUNT(*) AS n FROM investigations').get().n).toBe(1);
  }
  const send = vi.fn();
  const result = await service(journal(), { ...env, OBSERVER_MODE: undefined }, send, () => start)(ask());
  expect(result.headers.get('Baton-Recovery-Reason')).toBe('disabled');
  expect(send).not.toHaveBeenCalled();
});

it('S-BTN-289: manual checks can use calls 9–16 while an automatic ranking is in flight', async () => {
  const db = journal();
  const queue = { ...incident, closed: true, active: 0, trigger: 'pattern', findings: [
    { count: 25, decisions: 25, remedy: 'inspect', other_leg: true, runners: 2, changed: 0, reheld: 0, matches: 0, reports: 1 },
  ] };
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const send = vi.fn(async (_url, init) => {
    const { options } = JSON.parse(JSON.parse(init.body).input);
    if (options.tools && !options.focus) await waiting;
    return reply(options.tools ? 'attempts' : '0');
  });
  const run = service(db, env, send, () => start);
  const reserve = db.prepare('INSERT INTO investigations(digest,created) VALUES (?,?)');
  for (let i = 0; i < 6; i++) reserve.run('today-' + i, start);
  const automatic = run(request({ incident: queue }));
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(await (await run(request({ budget: true }))).json()).toMatchObject({ used_today: 8, rolling: { used: 8 } });
  expect((await run(request({ incident: { ...queue, occurrence: 2 } }))).status).toBe(422);
  const ask = occurrence => run(request({ incident: { ...queue, occurrence }, focus: 'priority' }));
  const answers = await Promise.all([2, 3, 4, 5, 6].map(ask));
  expect(answers.map(r => r.status).sort()).toEqual([200, 200, 200, 200, 429]);
  expect(answers.find(r => r.status === 429).headers.get('Baton-Recovery-Reason')).toBe('daily');
  release();
  expect((await automatic).status).toBe(200);
  expect(send).toHaveBeenCalledTimes(10);
  expect(db.prepare('SELECT COUNT(*) AS n FROM investigations').get().n).toBe(16);
});

it('S-BTN-289: verifies a fixed private manual assessment and never retries a refusal', async () => {
  const send = vi.fn(async (_url, init) => reply(JSON.parse(JSON.parse(init.body).input).options.tools ? 'attempts' : '0'));
  const run = service(journal(), { ...env, RECOVERY_REPOSITORY: 'baton' }, send, () => start);
  const binding = { fetch: vi.fn((url, init) => run(new Request(url, init))) };
  await verifyManual(binding);
  expect(binding.fetch).toHaveBeenCalledTimes(1);
  await expect(verifyManual(binding)).rejects.toMatchObject({ extra: { reason: 'cooldown' } });
  expect(binding.fetch).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  await expect(verifyManual({ fetch: async () => Response.json({ unrelated: true }) })).rejects.toThrow('ranked manual');
});

it('S-BTN-289: budget reads include failed reservations, reset at UTC midnight and release rolling slots individually', async () => {
  const db = journal();
  let now = start;
  const send = vi.fn(async () => new Response(null, { status: 503 }));
  const run = service(db, env, send, () => now);
  const read = () => run(request({ budget: true }));
  const first = await read();
  expect(first.headers.get('Cache-Control')).toBe('no-store');
  expect(await first.json()).toEqual({ state: 'active', as_of: start, used_today: 0, daily_limit: 16,
    automatic_limit: 8, resets_at: start + day / 2, rolling: { days: 31, used: 0, limit: 250, releases: [] } });
  expect((await run(request({ budget: true, incident }))).status).toBe(422);
  expect((await run(request({ repository: 'other', budget: true }))).status).toBe(403);
  expect(send).not.toHaveBeenCalled();
  await run(request({ incident }));
  expect((await (await read()).json()).used_today).toBe(1);
  now = start + day / 2;
  const insert = db.prepare('INSERT INTO investigations(digest,created) VALUES (?,?)');
  insert.run('first', now - 31 * day);
  insert.run('second', now - 31 * day + 100);
  expect(await (await read()).json()).toMatchObject({ used_today: 0, resets_at: now + day,
    rolling: { used: 3, releases: [now + 1, now + 101] } });
  now++;
  expect(await (await read()).json()).toMatchObject({ rolling: { used: 2, releases: [now + 100, start + 31 * day + 1] } });
  for (const mode of ['probe', undefined]) {
    const off = service(db, { ...env, OBSERVER_MODE: mode }, send, () => now);
    expect(await (await off(request({ budget: true }))).json()).toEqual({ state: 'disabled' });
  }
  now = start + 31 * day;
  expect(await (await read()).json()).toEqual({ state: 'disabled' });
  expect(send).toHaveBeenCalledTimes(1);
});
