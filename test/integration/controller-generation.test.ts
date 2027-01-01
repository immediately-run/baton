// S-BTN-480: controller authorization is checked at the effect, on both stores.
import { expect, inject, it, vi } from 'vitest';
import { call, claimItem, cutover, Git, hbBody, payload, register, requestId, setClock, sha256, syncCall, tick, TOKENS, withCore } from '../helpers';
import { CONTROLLER_PROOF, HOST_PROOF } from '../../src/core/controllerGenerations';
import { runnerRoute } from '../../src/core/routes/runner';
import { LINK } from '../lib/needsYouFixture';

const now = Date.parse('2026-12-10T23:59:00Z');
const instance = 'acct:fixture';
const root = '/v1/runner';
const host = 'a'.repeat(64);
const proofs = ['b', 'c', 'd'].map((c) => c.repeat(64));
const binding = { protocol: 1, installation: 'supervised' };
const operation_id = 'e2cb019a-42f3-4f10-a6b8-2b9f1e7bef99';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function send(path: string, secret: string | null, body?: unknown, headers: Record<string, string> = {}) {
  return call(`${root}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${TOKENS['vm-a']}`, 'Content-Type': 'application/json',
      ...(secret ? { 'X-Runner-Secret': secret } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function setup(mode: 'normal' | 'shadow-report' | 'adopt' = 'normal') {
  await setClock(now);
  if (mode === 'adopt') {
    const board = inject('board');
    const items = board.states.B.state.items as Record<string, unknown>[];
    const item = items.find((item) => item.id === 'R3-9001');
    if (!item) throw new Error('board fixture is missing its in-progress ticket');
    expect((await syncCall('/v1/sync/board', payload(board.shas.B, null, {
      items: [{ ...item, id: 'LEGACY', since: '2026-12-10' }], ready: [],
    }))).status).toBe(200);
    expect(await withCore((core) => core.cutover.cutover('fixture', { repository: 'docs', confirm: true })))
      .toMatchObject({ imported: ['docs:LEGACY'] });
  } else {
    expect((await new Git().add('ONE').add('TWO').post()).status).toBe(200);
    if (mode !== 'shadow-report') await cutover(now);
  }
  const secret = 'fixture-protected-secret';
  const first = hbBody('vm-a', { secret_hash: await sha256(secret), controller_binding: binding });
  const initial = await send('heartbeat', null, first, { [HOST_PROOF]: host, [CONTROLLER_PROOF]: proofs[0] });
  expect(initial.status).toBe(200);
  const registered = await initial.json() as { runner_id: number; controller_generation: number };
  expect(registered.controller_generation).toBe(1);
  const { runner_id } = registered;
  const invoke = (path: string, body?: unknown, proof: string | null = proofs[0]) =>
    send(path, secret, body, proof === null ? {} : { [CONTROLLER_PROOF]: proof });
  const authority = (body?: unknown) => send('controller?installation=supervised', secret, body, { [HOST_PROOF]: host });
  const rotate = async (expected: number) => authority({ expected, proof_hash: await sha256(proofs[expected]) });
  const claim = async () => {
    const r = await invoke('claim', { request_id: requestId(), ticket_id: 'docs:ONE' });
    expect(r.status).toBe(200);
    return (await r.json() as { claim_id: number }).claim_id;
  };
  return { secret, runner_id, invoke, authority, rotate, claim, first };
}

const mutations = ['heartbeat', 'claim', 'advance', 'conditions', 'receipt', 'end', 'invalid-prerequisite',
  'activities', 'messages', 'readings', 'adopt', 'shadow-report'] as const;

async function snapshot(runner: number) {
  return withCore((core) => {
    const data = (q: string, ...args: unknown[]) => core.sql(q, ...args);
    return {
      runners: data('SELECT * FROM runners WHERE id = ?', runner),
      claims: data('SELECT * FROM claims ORDER BY id'),
      runs: data('SELECT * FROM claim_legs ORDER BY id'),
      receipts: data('SELECT * FROM runner_receipts ORDER BY claim_id, operation_id'),
      conditions: data('SELECT * FROM conditions ORDER BY id'),
      activities: data('SELECT * FROM activities ORDER BY id'),
      messages: data('SELECT * FROM messages ORDER BY id'),
      readings: data('SELECT * FROM instance_readings ORDER BY instance, source, kind'),
      adoptions: data('SELECT * FROM adoptions ORDER BY ticket_id'),
      deprecated: data('SELECT * FROM deprecated_fields ORDER BY field, actor, day'),
      deprecatedEvents: data("SELECT * FROM events WHERE kind = 'deprecated-field' ORDER BY seq"),
    };
  });
}

it.each(mutations.flatMap((kind) => [1, 2].map((generation) => ({ kind, generation }))))(
  'S-BTN-480: serializes $kind on both sides of the switch from generation $generation', async ({ kind, generation }) => {
    const f = await setup(kind === 'shadow-report' || kind === 'adopt' ? kind : 'normal');
    const claim = kind === 'claim' || kind === 'shadow-report' || kind === 'adopt' ? 0 : await f.claim();
    const path = `claims/${claim}`;
    if (kind === 'conditions' || kind === 'receipt') {
      expect((await f.invoke(`${path}/advance`, { leg: 'implement', ...(kind === 'receipt' ? { operation_id } : {}) })).status).toBe(200);
      if (kind === 'conditions') {
        expect((await f.invoke('heartbeat', hbBody('vm-a', {
          session_urls: [{ claim_id: claim, url: LINK }],
        }))).status).toBe(200);
      }
    }
    let message: number | undefined;
    if (kind === 'messages') {
      message = await withCore((core) => core.runners.sendMessage('fixture', {
        kind: 'release', confirm: true, to_runner_id: f.runner_id, payload: { ticket_id: 'docs:ONE', reason: 'requested' },
      }).id);
    }
    if (kind === 'readings') {
      await withCore((core) => {
        core.resources.addResource('fixture', { name: 'quota:fixture', scope: 'account', detail_schema: { type: 'object' } });
        core.resources.addInstance('fixture', { name: instance, serves: ['quota:fixture'], repositories: ['docs'] });
      });
    }
    const request = {
      heartbeat: ['heartbeat', hbBody('vm-a', { uses: [instance], tier_ceilings: {} })],
      claim: ['claim', { request_id: requestId(), ticket_id: 'docs:ONE' }],
      advance: [`${path}/advance`, { leg: 'implement', operation_id }],
      conditions: [`${path}/conditions`, { type: 'interact', operation_id }],
      receipt: [`${path}/receipts/advance`, { leg: 'implement', operation_id }],
      end: [`${path}/end`, { end_reason: 'released:requested', reached: 'filed' }],
      'invalid-prerequisite': [`${path}/end`, { end_reason: 'released:blocked', reached: 'filed', prerequisite: { kind: 'capability', ref: 'missing:cap' } }],
      activities: ['activities', { activities: [{ id: 'fixture', claim_id: claim, kind: 'other', started_at: now, source: 'skill' }] }],
      messages: [`messages/${message}/ack`, {}],
      readings: ['readings', { readings: [{ instance, available: false }] }],
      adopt: ['adopt', { ticket_id: 'docs:LEGACY' }],
      'shadow-report': ['shadow-report', { transition: 'claim', ticket_id: 'docs:ONE', status: 'in-progress', nonce: 'abcdef', at: now }],
    }[kind] as [string, unknown];
    if (generation === 2) expect((await f.rotate(1)).status).toBe(200);
    const before = await f.invoke(...request, proofs[generation - 1]);
    const expected = kind === 'invalid-prerequisite' ? 409 : 200;
    expect(before.status, JSON.stringify(await before.clone().json())).toBe(expected);
    const committed = await snapshot(f.runner_id);
    if (kind === 'heartbeat') {
      expect(committed.deprecated).toMatchObject([
        { field: 'heartbeat.tier_ceilings', seen_at: now }, { field: 'heartbeat.uses', seen_at: now },
      ]);
      expect(committed.deprecatedEvents).toHaveLength(2);
    }
    if (kind === 'readings') {
      expect(await before.json()).toEqual({ ok: true, refused: [] });
      expect(committed.readings).toMatchObject([{ instance, source: `runner:${f.runner_id}`, available: 0, observed_at: now }]);
    }
    if (kind === 'adopt') {
      const { claim_id } = await before.json() as { claim_id: number };
      expect(committed.adoptions).toEqual([{ ticket_id: 'docs:LEGACY', claim_id, runner_id: f.runner_id, requested_at: now }]);
    }
    // Cross the deprecation day boundary and let the reading rate limit elapse.
    await setClock(now + 61_000);

    // Park at the asynchronous body read. For every non-heartbeat route, request
    // admission has already succeeded by the time the transfer commits.
    const result = await withCore(async (core) => {
      const entered = deferred<void>();
      const body = deferred<unknown>();
      const url = new URL(`https://fixture.test${root}/${request[0]}`);
      const req = new Request(url, { method: 'POST', headers: { [CONTROLLER_PROOF]: proofs[generation - 1] }, body: '{}' });
      vi.spyOn(req, 'json').mockImplementation(() => { entered.resolve(); return body.promise; });
      const pending = runnerRoute(core, req, url, { cred: 'vm-a', secret: f.secret });
      // Observe rejection even if a future regression refuses before reading the body.
      await Promise.race([entered.promise, pending]);
      try {
        return await core.runners.controllerState('vm-a', f.secret, 'supervised', await sha256(host), {
          expected: generation, proof_hash: await sha256(proofs[generation]),
        });
      } finally {
        body.resolve(request[1]);
        await expect(pending).rejects.toMatchObject({ code: 'session-taken' });
      }
    });
    expect(result.generation).toBe(generation + 1);
    expect(await snapshot(f.runner_id)).toEqual(committed);
    if (kind === 'advance' || kind === 'conditions') {
      const receipt = await f.invoke(`${path}/receipts/${kind}`, request[1], proofs[generation]);
      expect(receipt.status).toBe(200);
      expect(await receipt.json()).toEqual(await before.json());
      expect(committed.receipts).toHaveLength(1);
    }
    if (kind === 'claim' || kind === 'end' || kind === 'invalid-prerequisite') {
      expect(await (await f.authority()).json()).toMatchObject({ generation: generation + 1, claims: [{
        status: kind === 'claim' ? 'active' : 'released',
      }] });
    }
  });

it('authenticates the host separately, rejects downgrade and replays, and leaves ordinary runners working', async () => {
  const f = await setup();
  const claim = await f.claim();
  const otherHost = 'e'.repeat(64);
  const otherSecret = 'other-protected-secret';
  const otherBinding = { ...binding, installation: 'other' };
  expect((await send('heartbeat', null, hbBody('vm-a', {
    session_name: 'other', secret_hash: await sha256(otherSecret), controller_binding: otherBinding,
  }), { [HOST_PROOF]: otherHost, [CONTROLLER_PROOF]: 'f'.repeat(64) })).status).toBe(200);
  const before = await snapshot(f.runner_id);
  await setClock(now + 2_000);
  const change = { expected: 1, proof_hash: await sha256(proofs[1]) };
  expect((await send('controller?installation=supervised', f.secret, change)).status).toBe(401);
  expect((await send('controller?installation=supervised', f.secret, change, { [HOST_PROOF]: otherHost })).status).toBe(403);
  expect((await send('controller?installation=supervised', otherSecret, change, { [HOST_PROOF]: host })).status).toBe(403);
  expect((await f.authority({ ...change, expected: 999 })).status).toBe(409);
  expect((await f.authority({ ...change, proof_hash: 'bad' })).status).toBe(400);
  expect((await f.invoke('heartbeat', hbBody('vm-a', { rekey: true, secret_hash: await sha256('replacement') }), null)).status).toBe(409);
  expect((await f.invoke(`claims/${claim}/end`, { end_reason: 'released:requested' }, null)).status).toBe(409);
  expect((await f.invoke('mode?repository=docs', undefined, null)).status).toBe(409);
  expect((await send('heartbeat', null, { ...f.first, controller_binding: undefined })).status).toBe(409);
  expect(await snapshot(f.runner_id)).toEqual(before);

  // Discard the accepted switch reply. A replay neither switches again nor replays a claim.
  expect((await f.rotate(1)).status).toBe(200);
  expect((await f.rotate(1)).status).toBe(409);
  expect((await f.authority({ expected: 2, proof_hash: await sha256(proofs[0]) })).status).toBe(409);
  expect(await (await f.authority()).json()).toMatchObject({ generation: 2, proof_hash: change.proof_hash,
    last_seen_at: now, claims: [{ claim_id: claim }] });
  expect(await snapshot(f.runner_id)).toEqual(before);
  expect((await f.invoke('heartbeat', hbBody('vm-a'), proofs[1])).status).toBe(200);
  expect((await f.invoke(`claims/${claim}/end`, { end_reason: 'released:requested', reached: 'filed' }, proofs[1])).status).toBe(200);
  const ordinary = await register('vm-b');
  expect((await claimItem('vm-b', ordinary.secret, { ticket_id: 'docs:TWO' })).status).toBe(200);
});

it('does not renew the lease or require a controller proof for the alarm to reap', async () => {
  const f = await setup();
  const claim = await f.claim();
  await setClock(now + 899_000);
  const switchReplies = await Promise.all([f.rotate(1), f.rotate(1)]);
  expect(switchReplies.map((r) => r.status).sort()).toEqual([200, 409]);
  await setClock(now + 900_000);
  expect((await f.rotate(2)).status).toBe(409);
  await tick();
  expect(await (await f.authority()).json()).toMatchObject({ generation: 2, last_seen_at: now,
    claims: [{ claim_id: claim, status: 'reaped' }] });
  expect((await f.invoke('heartbeat', hbBody('vm-a'), proofs[1])).status).toBe(409);
});
