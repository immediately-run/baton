import { expect, it } from 'vitest';
import { advance, beat, claimItem, cutover, endClaim, Git, HOST, ORIGIN, register, rows, runnerCall, setClock } from '../helpers';
import { checkEnd } from '../../src/core/validate';
import type { ClaimRun } from '../../src/runner/claimRun';
import type { CapabilityWithdrawal } from '../../src/core/validate';

it('S-BTN-20: a withdrawal routes work to another runner, blocks the fleet when none can serve, and clears on recovery', async () => {
  const now = 1_800_000_000_000;
  await setClock(now);
  const capability = 'authentication';
  expect((await new Git().add('WORK', { requires: [capability] }).post()).status).toBe(200);
  await cutover(now);
  const a = await register('vm-a');
  const b = await register('vm-b');
  const held = await claimItem('vm-a', a.secret, { ticket_id: 'docs:WORK' });
  expect(held.status).toBe(200);
  expect((await advance('vm-a', a.secret, held.json.claim_id, { leg: 'implement' })).status).toBe(200);
  const withdrawal = { capability, reason: 'Account exhausted', probe_at: now + 60_000 };
  expect((await beat('vm-a', a.secret, { withdrawn: [{ ...withdrawal, reason: 'x'.repeat(201) }] })).status).toBe(400);
  expect((await beat('vm-a', a.secret, { withdrawn: [withdrawal] })).status).toBe(200);
  expect(await rows('SELECT withdrawn_json FROM runners WHERE id = ?', a.id)).toEqual([{ withdrawn_json: JSON.stringify([withdrawal]) }]);
  expect(await endClaim('vm-a', a.secret, held.json.claim_id, {
    end_reason: 'released:blocked', reached: 'filed', next: 'implement', prerequisite: { kind: 'capability', ref: capability },
  })).toMatchObject({ status: 200 });
  expect(await rows('SELECT failed_attempt, end_reason FROM claims WHERE id = ?', held.json.claim_id))
    .toEqual([{ failed_attempt: 0, end_reason: 'released:blocked' }]);
  const offers = async (cred: 'vm-a' | 'vm-b', secret: string) => {
    const response = await runnerCall('/v1/runner/recommendations', { cred, secret });
    expect(response.status).toBe(200);
    return (await response.json() as { recommendations: { ticket_id: string }[] }).recommendations.map((entry) => entry.ticket_id);
  };
  expect(await offers('vm-b', b.secret)).toContain('docs:WORK');
  expect(await offers('vm-a', a.secret)).not.toContain('docs:WORK');
  expect((await beat('vm-b', b.secret, { withdrawn: [withdrawal] })).status).toBe(200);
  expect(await rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:WORK' AND kind = 'capability'"))
    .toEqual([{ ref: capability }]);
  await setClock(withdrawal.probe_at);
  expect(await offers('vm-a', a.secret)).not.toContain('docs:WORK');
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  expect(await offers('vm-a', a.secret)).toContain('docs:WORK');
});

it.each(['provider-exhausted', 'provider-suspended'])('S-BTN-20: %s retires with the withdrawal client floor, not the caller version', (reason) => {
  const end = { end_reason: `released:${reason}` };
  expect(checkEnd(end, '0.1.8')).toMatchObject({ status: 'released', owner_bar: false });
  expect(() => checkEnd(end, '0.1.9')).toThrow('provider account failures must use released:blocked');
});

it.skipIf(HOST !== 'local').each([
  'outage', 'recovery', 'recovery with failed withdrawal beat', 'recovery with failed end',
  'restart', 'restart with failed replay heartbeat', 'restart with failed replay end',
])(
  'S-BTN-20: an in-flight pre-withdrawal heartbeat cannot race the executor blocked end (%s)', async (mode) => {
  const [{ BatonApi }, { Runner }, { builtinExecutor }, { mkdtempSync, rmSync }, { join }, { tmpdir }] = await Promise.all([
    import('../../src/runner/api'), import('../../src/runner/runner'), import('../../src/runner/executor'),
    import('node:fs'), import('node:path'), import('node:os'),
  ]);
  const now = 1_800_000_000_000;
  await setClock(now);
  const capability = 'authentication';
  expect((await new Git().add('WORK', { requires: [capability] }).post()).status).toBe(200);
  await cutover(now);
  const b = await register('vm-b');
  let secret: string | undefined;
  let hold = false;
  let arrived!: () => void;
  let release!: () => void;
  const arrivedOldBeat = new Promise<void>((resolve) => { arrived = resolve; });
  const releaseOldBeat = new Promise<void>((resolve) => { release = resolve; });
  const wire: string[] = [];
  const restart = mode.startsWith('restart');
  let failWithdrawal = mode === 'recovery with failed withdrawal beat';
  let failEnd = restart || mode === 'recovery with failed end';
  let dropBeats = false;
  const api = new BatonApi({ url: ORIGIN, auth: (_m, _u, _b, s) => { secret = s ?? undefined; return {}; }, transport: async (req) => {
    const path = new URL(req.url).pathname;
    const body = await req.json() as { withdrawn?: unknown[]; executor?: { provides: string[] } };
    if (path.endsWith('/heartbeat')) {
      if (dropBeats) throw new Error('dropped heartbeat during restart');
      if (hold) { hold = false; arrived(); await releaseOldBeat; }
      if (body.withdrawn?.length && failWithdrawal) { failWithdrawal = false; throw new Error('dropped heartbeat'); }
      wire.push(body.withdrawn?.length ? 'withdrawal' : body.executor?.provides.includes(capability) ? 'provided' : 'heartbeat');
    }
    if (path.endsWith('/end')) {
      if (failEnd) { failEnd = false; throw new Error('dropped end'); }
      wire.push('end');
    }
    return runnerCall(path, { body, secret, method: req.method });
  } });
  let provides = [capability];
  let signal!: (change: CapabilityWithdrawal | string) => void;
  const executor = { ...builtinExecutor(), source: 'pinned' as const, get provides() { return provides; },
    onCapabilityChange(listener: typeof signal) { signal = listener; } };
  const dir = mkdtempSync(join(tmpdir(), 'baton-s20-'));
  const makeRunner = () => new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'withdrawal', executor,
    courses: [{ course: 'roadmap-pr', version: 3 }], capabilities: [capability], stateFile: join(dir, 'state.json'), now: () => now });
  let runner = makeRunner();
  let oldBeat: Promise<void> | undefined;
  let end: Promise<unknown> | undefined;
  try {
    await runner.tick();
    const held = await claimItem('vm-a', secret!, { ticket_id: 'docs:WORK' });
    expect(held.status).toBe(200);
    const id = held.json.claim_id;
    expect((await advance('vm-a', secret!, id, { leg: 'implement' })).status).toBe(200);
    // Install a running slot; its executor settles at the safe point while the old beat is held.
    const { makeRun, slots } = runner as unknown as { makeRun(path: string): ClaimRun; slots: Set<ClaimRun> };
    const slot = makeRun.call(runner, dir);
    const leg = 'implement';
    const course = { graph: { legs: new Map([[leg, { requires: [capability] }]]) } };
    Object.assign(slot, { claimId: id, inflight: { claimId: id, leg, course, ticket: 'docs:WORK', child: null, waiters: [] } });
    if (restart) Object.assign(slot.place, { kept: {} });
    slots.add(slot);
    hold = true;
    oldBeat = runner.tick();
    await arrivedOldBeat;
    provides = [];
    signal({ capability, reason: 'Account exhausted', probe_at: now + 60_000 });
    const running = slot as unknown as { settleLeg(...args: unknown[]): Promise<unknown> };
    if (mode !== 'outage') Object.assign(slot, { callHandoff: async () => {
      provides = [capability];
      signal(capability);
      return null;
    } });
    end = running.settleLeg(id, 'docs:WORK', { course }, { at: 'filed', legName: leg }, { outcome: { kind: 'ok' }, script: null, ctx: {} });
    release();
    expect(await end).toMatchObject({ end_reason: 'released:blocked' });
    if (restart) {
      expect(wire.slice(2)).toEqual(['withdrawal']);
      expect(await rows('SELECT end_reason FROM claims WHERE id = ?', id)).toEqual([{ end_reason: null }]);
      runner.stop();
      runner = makeRunner();
      await runner.tick();
      dropBeats = mode === 'restart with failed replay heartbeat';
      if (dropBeats) await expect(runner.tick()).rejects.toThrow('dropped heartbeat during restart');
      failEnd = mode === 'restart with failed replay end';
      // Reconcile the saved end without letting A take new work before B can claim it.
      await (runner as unknown as { settlePersisted(once: boolean): Promise<void> }).settlePersisted(true);
      if (dropBeats || mode === 'restart with failed replay end') {
        expect(wire.slice(2)).toEqual(['withdrawal', 'withdrawal']);
        expect(await rows('SELECT end_reason FROM claims WHERE id = ?', id)).toEqual([{ end_reason: null }]);
        dropBeats = false;
        await runner.tick();
      }
    } else if (mode.includes('failed')) await runner.tick();
    const withdrawalBeats = mode.startsWith('restart with failed') ? 3 : restart || mode === 'recovery with failed end' ? 2 : 1;
    expect(wire.slice(2)).toEqual([...Array(withdrawalBeats).fill('withdrawal'), 'end']);
    expect(await rows('SELECT failed_attempt, end_observation FROM claims WHERE id = ?', id))
      .toEqual([{ failed_attempt: 0, end_observation: null }]);
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:WORK' })).status).toBe(200);
    if (mode !== 'outage') {
      await runner.tick();
      expect(wire.at(-1)).toBe('provided');
    }
  } finally {
    release();
    await Promise.allSettled([oldBeat, end]);
    runner.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
