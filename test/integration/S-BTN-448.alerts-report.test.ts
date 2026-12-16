import { expect, test } from 'vitest';
import { mintRunId } from '../../src/core/db';
import { Occurrences, occurrenceSchema } from '../../src/core/occurrences';
import { keyCall, setAdminKeys, setClock, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const NOW = 1_800_000_000_000;
const report = (override: Record<string, unknown> = {}, key = 'forge:list-prs') => ({
  id: mintRunId(NOW).slice(2), at: NOW, host: 'runner-a', record_path: '2027-01-15/sample.json',
  fields: { source: 'runner', course: 'create-pr', leg: 'implement', end_reason: '', error_type: '', key, status: 503 },
  ...override,
});

async function exercise(fn: (ingest: Occurrences) => Promise<void>) {
  await setClock(NOW);
  return withCore(async (core) => {
    core.store.script(occurrenceSchema);
    await fn(new Occurrences(core.store, () => core.now()));
  });
}

test('S-BTN-448: malformed fields are counted as invalid and cannot claim a server source (row 23)', () => exercise(async (ingest) => {
  const entry = report({ fields: { ...report().fields, source: 'core', key: 'secret 123', message: 'raw diagnostic' } });
  expect(await ingest.ingest('baton', 'reporter', [entry, entry])).toEqual({ accepted: 1, throttled: 0 });
  expect(await ingest.ingest('baton', 'reporter', [entry])).toEqual({ accepted: 0, throttled: 0 });
  const issues = ingest.list('baton');
  expect(issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ fields: expect.objectContaining({ source: 'invalid', key: 'invalid' }), count: 1 }),
    expect.objectContaining({ fields: expect.objectContaining({ source: 'alert', key: 'report:invalid' }), count: 1 }),
  ]));
  expect(JSON.stringify(issues)).not.toMatch(/raw diagnostic|secret 123/);
}));

test('S-BTN-448: 10,000 backlogged failures preserve their span without contributing to live rates (row 25)', () => exercise(async (ingest) => {
  const oldest = NOW - 28 * 60 * 60_000;
  const newest = NOW - 3_000;
  const backlog = Array.from({ length: 100 }, (_, i) => report({ count: 100, queued: true, first_at: oldest + i, at: newest - i }));
  expect(await ingest.ingest('baton', 'reporter', backlog)).toEqual({ accepted: 100, throttled: 0 });
  const [issue] = ingest.list('baton');
  expect(issue).toMatchObject({ first_seen: oldest, last_seen: newest, count: 10_000,
    variants: [{ count: 10_000, rates: { minute: 0, hour: 0, day: 0 } }] });
  const live = report({ fields: { ...report().fields, status: 500 } });
  await ingest.ingest('baton', 'reporter', [live]);
  expect(ingest.list('baton')[0]).toMatchObject({ count: 10_001, variants: [
    { count: 10_000, rates: { minute: 0, hour: 0, day: 0 } },
    { count: 1, rates: { minute: 1, hour: 1, day: 1 } },
  ] });
}));

test('S-BTN-448: a flood loses pointers, not counts; new fingerprints funnel into overflow (row 20)', () => exercise(async (ingest) => {
  const batch = () => Array.from({ length: 100 }, () => report());
  for (let i = 0; i < 6; i++) expect((await ingest.ingest('baton', 'reporter', batch())).throttled).toBe(0);
  const excess = report({ count: 4, record_path: 'never-kept/sample.json' });
  expect((await ingest.ingest('baton', 'reporter', [excess])).throttled).toBe(1);
  await ingest.ingest('baton', 'reporter', Array.from({ length: 32 }, (_, i) => report({}, `job:${i}`)));
  const issues = ingest.list('baton');
  expect(issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ fields: expect.objectContaining({ key: 'forge:list-prs' }), count: 604 }),
    expect.objectContaining({ fields: expect.objectContaining({ key: 'limits:throttled' }), count: 1 }),
    expect.objectContaining({ fields: expect.objectContaining({ key: 'limits:overflow' }), count: 3 }),
  ]));
  expect(JSON.stringify(issues)).not.toContain('never-kept');
}));

test('S-BTN-448: only a live grant can upload; excess batches are refused (rows 28–29, admission)', async () => {
  await setClock(NOW);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const runner = await makeKey('ssh-ed25519', 'reporter');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/grants', { repository: 'baton', public_key: runner.publicKey,
    hostname: 'runner-a', capabilities: [] })).status).toBe(200);
  const path = '/v1/arenas/baton/occurrences';
  expect((await keyCall(runner, '/v1/arenas/docs/occurrences', [report()])).status).toBe(403);
  const entry = report();
  expect((await keyCall(runner, path, [entry])).json).toEqual({ accepted: 1, throttled: 0 });
  expect((await keyCall(runner, path, [entry])).json).toEqual({ accepted: 0, throttled: 0 });
  const read = await keyCall(runner, '/v1/arenas/baton/issues');
  expect(read.status).toBe(200);
  expect(read.json.issues).toEqual([expect.objectContaining({ count: 1, fields: expect.objectContaining({ key: 'forge:list-prs' }) })]);
  expect((await keyCall(runner, '/v1/arenas/docs/issues')).status).toBe(403);
  for (let i = 0; i < 10; i++) expect((await keyCall(runner, path, [report()])).status).toBe(200);
  expect((await keyCall(runner, path, [report()])).json).toMatchObject({ code: 'rate-limited', retry_after_s: 60 });
  await keyCall(runner, path, [report()]);
  expect((await keyCall(runner, path, [report()])).json).toMatchObject({ code: 'rate-limited', retry_after_s: 3600 });
});
