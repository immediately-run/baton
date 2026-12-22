// S-BTN-384: replacement contract, independent of the CLI launcher and any provider.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinExecutor, type Executor } from '../../src/runner/executor';
import { LeaseGuard } from '../../src/runner/leaseGuard';
import {
  negotiateRecovery, validCallReceipt, validRecoveryEvent, validSessionReceipt,
} from '../../src/runner/recoverableExecutor';
import { FakeRecoverableExecutor } from '../lib/recoverableExecutor';
import { callBridge } from '../../src/runner/callBridge';
import { emptyState, StateFile } from '../../src/runner/state';

const owner = { session_id: 'r_example.r1', generation: 1 };
const binding = { owner, controller: 'first', supervisor: 'supervisor', executor: 'executor',
  deadlines: { fenceAt: 1500, legAt: 1600, stopAt: 1700 } };
const start = { brief: { kind: 'leg' as const, session_id: owner.session_id, checkout: '.', paths: [], wrapper: 'wrapper', env: {} } };
const callId = 'run:1';
const command = { argv: ['example'], options: { cwd: '.' } };
const result = { status: 0, stdout: 'original output', stderr: '' };

function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const fake = new FakeRecoverableExecutor(binding, () => new Date().getTime());
  return { fake, original: fake.connect('first') };
}

afterEach(() => vi.useRealTimers());

describe('S-BTN-384 recoverable executor', () => {
  it('B-653: a new runner observes the same running call and consumes its original wrapper result', async () => {
    const { fake, original } = fixture();
    const handle = (await original.allocate(owner, start)).handle;
    await original.dispatch(owner, handle, callId, command);
    const next = fake.guard.transfer('supervisor', owner, 'second')!;
    expect(fake.guard.confirmTransfer('executor', next)).toBe(true);
    fake.emit({ kind: 'stderr', call_id: callId, text: 'already delivered' });
    fake.emit({ kind: 'stderr', call_id: callId, text: 'during transfer' });
    const store = new StateFile('unused', { read: () => ({ ...emptyState(), event_cursors: { [owner.session_id]: 1 } }),
      write() {}, failed: () => false, legacyPath: null });
    const bridge = callBridge(builtinExecutor(), { ...fake.connect('second'), stop: async () => {} }, next.generation, store);
    const p = { id: 1, ticket_id: 'docs:X', nonce: 'n', run_id: 'run', handle, operation: {
      id: callId, run_id: 'run', session_id: owner.session_id, kind: 'exec' as const, phase: 'pending' as const, request: {} } };
    expect(await bridge.reconnect(p)).toBe(true);
    const live = await bridge.executor.reattach!(handle);
    const stderr: string[] = [];
    const end = bridge.executor.end(live!, (line) => stderr.push(line));
    fake.finish(callId, { ...result, stdout: JSON.stringify({ ok: true, result: { reached: 'checked' } }) });
    await vi.advanceTimersByTimeAsync(201);
    expect(await end).toMatchObject({ result: { ok: true, result: { reached: 'checked' } } });
    expect(stderr).toEqual(['during transfer']);
    expect(store.get().event_cursors?.[owner.session_id]).toBe(2);
    expect(fake.launches).toBe(1);
  });
  it('serializes acknowledgement and permits only the supervisor to renew within the original leg limit', () => {
    const { guard } = fixture().fake;
    expect(guard.confirmTransfer('executor', owner)).toBe(false);
    expect(guard.transfer('supervisor', owner, 'first')).toBeNull();
    const next = guard.transfer('supervisor', owner, 'second')!;
    expect(guard.transfer('supervisor', next, 'third')).toBeNull();
    expect(guard.renew('supervisor', next, 1500, 1700)).toBe(false);
    expect(guard.confirmTransfer('executor', next)).toBe(true);
    expect(guard.transfer('supervisor', next, 'first')).toBeNull();
    expect(guard.renew('second', next, 1500, 1700)).toBe(false);
    expect(guard.renew('supervisor', next, 1500, 1700)).toBe(true);
    expect(guard.renew('supervisor', next, 1500, 1800)).toBe(false);
    vi.advanceTimersByTime(550);
    expect(guard.allows('second', next, 'mutate')).toBe(true);
    vi.advanceTimersByTime(50);
    expect(guard.renew('supervisor', next, 1600, 1900)).toBe(false);
    expect(guard.allows('second', next, 'mutate')).toBe(false);
  });
  it('declines replacement for reattach-only sessions without disturbing the outstanding call', async () => {
    const handle = { session_id: owner.session_id };
    let finish!: (value: typeof result) => void;
    const running = { result: new Promise<typeof result>((resolve) => { finish = resolve; }), write: vi.fn(), kill: vi.fn() };
    const executor: Executor = {
      ...builtinExecutor(), api: 2, source: 'pinned',
      start: vi.fn(async () => handle), reattach: vi.fn(async () => handle), exec: vi.fn(() => running),
    };
    const call = executor.exec(await executor.start({ brief: start.brief }), command.argv, command.options);
    expect(negotiateRecovery(executor)).toBeNull();
    expect(await executor.reattach!(handle)).toBe(handle);
    expect(executor.exec).toHaveBeenCalledTimes(1);
    expect(call.kill).not.toHaveBeenCalled();
    finish(result);
    await expect(call.result).resolves.toEqual(result);
  });

  it('requires explicit API 2 support for a common format and excludes builtin', () => {
    const { original: recovery } = fixture();
    const executor = { api: 2, source: 'pinned', recovery };
    expect(negotiateRecovery(executor)).toBe(1);
    expect(negotiateRecovery(executor, [2])).toBeNull();
    expect(negotiateRecovery({ ...executor, api: 1 })).toBeNull();
    expect(negotiateRecovery({ ...executor, source: 'builtin' })).toBeNull();
    expect(negotiateRecovery({ ...executor, recovery: { ...recovery, offer: { ...recovery.offer, formats: [2] } } })).toBeNull();
  });

  it('recovers lost allocation and dispatch replies, races controllers and retains a gap completion until acknowledgement', async () => {
    const { fake, original } = fixture();
    fake.loseAllocationReply = fake.loseDispatchReply = true;
    await expect(original.allocate(owner, start)).rejects.toThrow('allocation reply lost');
    const session = await original.lookup(owner);
    expect(validSessionReceipt(session, owner)).toBe(true);
    const { handle } = session!;
    expect(await original.allocate(owner, start)).toEqual(session);
    await expect(original.dispatch(owner, handle, callId, command)).rejects.toThrow('dispatch reply lost');
    await original.input(owner, handle, callId, 1, 'answer');
    await expect(original.input(owner, handle, callId, 1, 'changed')).rejects.toThrow('invalid call input');
    fake.emit({ kind: 'channel', call_id: callId, text: 'question' });

    const contenders = await Promise.all(['second', 'rival'].map(async (peer) =>
      fake.guard.transfer('supervisor', owner, peer)));
    const [nextOwner, rival] = contenders;
    expect(nextOwner).toEqual({ ...owner, generation: 2 });
    expect(rival).toBeNull();
    const successor = fake.connect('second');
    await expect(fake.connect('rival').lookup(nextOwner!)).rejects.toThrow('control refused');
    await expect(successor.call(nextOwner!, handle, callId)).resolves.toMatchObject({ state: 'running' });
    await expect(successor.dispatch(nextOwner!, handle, callId, command)).rejects.toThrow('control refused');
    fake.finish(callId, result);
    expect(fake.guard.confirmTransfer('second', nextOwner!)).toBe(false);
    expect(fake.guard.confirmTransfer('executor', owner)).toBe(false);
    expect(fake.guard.confirmTransfer('executor', nextOwner!)).toBe(true);

    await expect(original.input(owner, handle, callId, 2, 'delayed')).rejects.toThrow('control refused');
    await expect(original.acknowledge(owner, handle, callId)).rejects.toThrow('control refused');
    expect(fake.guard.revoke('first', owner)).toBe(false);
    expect(fake.guard.shorten('first', owner, 1000)).toBe(false);
    const event = await successor.next(nextOwner!, handle, 0);
    expect(validRecoveryEvent(event, nextOwner!, 0, (id) => id === callId)).toBe(true);
    expect(await successor.next(nextOwner!, handle, 1)).toBeNull();
    await successor.input(nextOwner!, handle, callId, 1, 'answer');
    expect(fake.acceptedInputs(callId)).toEqual(['answer']);
    await expect(successor.dispatch(nextOwner!, handle, callId, { ...command, argv: ['different'] })).rejects.toThrow('conflicting dispatch');
    const receipt = await successor.call(nextOwner!, handle, callId);
    expect(validCallReceipt(receipt, nextOwner!, callId)).toBe(true);
    expect(receipt).toMatchObject({ state: 'completed', result });
    expect(await successor.dispatch(nextOwner!, handle, callId, command)).toEqual(receipt);

    // This local value stands for the committed journal entry; the journal belongs to B-651.
    const committed = structuredClone(receipt);
    fake.loseAckReply = true;
    await expect(successor.acknowledge(nextOwner!, handle, callId)).rejects.toThrow('ack reply lost');
    await successor.acknowledge(nextOwner!, handle, callId);
    await expect(successor.call(nextOwner!, handle, callId)).resolves.toMatchObject({ state: 'acknowledged' });
    expect(committed).toMatchObject({ result });
    expect(fake.allocations).toBe(1);
    expect(fake.launches).toBe(1);
    expect(fake.lockHeld).toBe(true);
  });

  it('resumes API 2 loss observation from a kept session cursor, not a second ready event', async () => {
    const { fake, original } = fixture();
    const { handle } = await original.allocate(owner, start);
    fake.setSessionState('kept');
    fake.emit({ kind: 'lost', at: 1100, reason: 'provider-loss' });
    const nextOwner = fake.guard.transfer('supervisor', owner, 'second')!;
    const successor = fake.connect('second');
    expect(await successor.lookup(nextOwner)).toMatchObject({ state: 'kept' });
    const lost = await successor.next(nextOwner, handle, 0);
    expect(lost).toMatchObject({ kind: 'lost', at: 1100, cursor: 1 });
    expect(validRecoveryEvent(lost, nextOwner, 0, () => false)).toBe(true);
    expect(await successor.next(nextOwner, handle, 1)).toBeNull();
    fake.setSessionState('cleanup');
    expect(await successor.lookup(nextOwner)).toMatchObject({ state: 'cleanup' });
    expect(fake.guard.confirmTransfer('executor', nextOwner)).toBe(true);
    await expect(successor.dispatch(nextOwner, handle, callId, command)).rejects.toThrow('session not active');
  });

  it('rejects stale or malformed receipts, event gaps, repeated readiness and oversize inputs', async () => {
    const { original } = fixture();
    const { handle } = await original.allocate(owner, start);
    await original.dispatch(owner, handle, callId, command);
    await expect(original.input(owner, handle, callId, 2, 'gap')).rejects.toThrow('invalid call input');
    await expect(original.input(owner, handle, callId, 1, '\u00e9'.repeat(32769))).rejects.toThrow('invalid call input');
    const receipt = { ...owner, handle, state: 'active' };
    expect(validSessionReceipt({ ...receipt, generation: 0 }, owner)).toBe(false);
    expect(validSessionReceipt({ ...receipt, handle: { ...handle, version: 2 } }, owner)).toBe(false);
    expect(validSessionReceipt({ ...receipt, handle: { ...handle, session_id: 'other' } }, owner)).toBe(false);
    expect(validCallReceipt({ ...owner, call_id: callId, state: 'completed', result: { ...result, status: -1 } }, owner, callId)).toBe(false);
    const event = { ...owner, cursor: 1, kind: 'stderr', call_id: callId, text: 'line' };
    const validate = (value: unknown, cursor = 0, lost = false) => validRecoveryEvent(value, owner, cursor, (id) => id === callId, lost);
    expect(validate(event)).toBe(true);
    for (const invalid of [{ cursor: 2 }, { kind: 'ready' }, { generation: 2 }, { call_id: 'other' }, { text: 'x'.repeat(65537) }]) {
      expect(validate({ ...event, ...invalid })).toBe(false);
    }
    expect(validate(event, 1)).toBe(false);
    expect(validate(event, 0, true)).toBe(false);
  });
});

describe('S-BTN-384 independent lease guard', () => {
  it('fences the environment at the original deadline even with the guard gone during transfer', async () => {
    const { fake, original } = fixture();
    const { handle } = await original.allocate(owner, start);
    await original.dispatch(owner, handle, callId, command);
    fake.guard.transfer('supervisor', owner, 'second');
    fake.disconnectGuard();
    vi.clearAllTimers(); // The environment does not share the destroyed guard's timer queue.
    fake.tickEnvironment(1499);
    expect(fake.executing).toBe(true);
    fake.tickEnvironment(1500);
    expect(fake.executing).toBe(false);
    expect(fake.stopRequests).toBe(0);
    expect(fake.lockHeld).toBe(true);
  });

  it('stops without a replacement and holds locks until authenticated stop confirmation', async () => {
    const { fake, original } = fixture();
    const { handle } = await original.allocate(owner, start);
    await original.dispatch(owner, handle, callId, command);
    const nextOwner = fake.guard.transfer('supervisor', owner, 'second')!;
    vi.advanceTimersByTime(499);
    expect(fake.executing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(fake.executing).toBe(false);
    expect(fake.stopRequests).toBe(1);
    expect(fake.guard.confirmTransfer('executor', nextOwner)).toBe(false);
    expect(fake.guard.confirmStopped('second', nextOwner)).toBe(false);
    expect(fake.confirmStop(owner)).toBe(false);
    expect(fake.lockHeld).toBe(true);
    expect(fake.confirmStop(nextOwner)).toBe(true);
    expect(fake.confirmStop(nextOwner)).toBe(true);
    expect(fake.lockHeld).toBe(false);
  });

  it('cannot extend deadlines or revive cancellation during a pending transfer', () => {
    const { fake } = fixture();
    expect(fake.guard.shorten('first', owner, 1501)).toBe(false);
    expect(fake.guard.shorten('first', owner, 1200)).toBe(true);
    const nextOwner = fake.guard.transfer('supervisor', owner, 'second')!;
    expect(fake.guard.shorten('second', nextOwner, 1100)).toBe(false);
    expect(fake.guard.revoke('supervisor', nextOwner)).toBe(true);
    expect(fake.stopRequests).toBe(1);
    expect(fake.guard.confirmTransfer('executor', nextOwner)).toBe(false);
    expect(fake.guard.transfer('supervisor', nextOwner, 'third')).toBeNull();
  });

  it('does not release locks on a lost stop reply', () => {
    vi.useFakeTimers();
    const releaseLocks = vi.fn();
    const requestStop = vi.fn(() => { throw new Error('stop reply lost'); });
    const guard = new LeaseGuard({ armExpiry: vi.fn(), requestStop, releaseLocks }, binding, () => 1000);
    expect(guard.revoke('first', owner)).toBe(true);
    expect(requestStop).toHaveBeenCalledOnce();
    expect(guard.allows('first', owner, 'mutate')).toBe(false);
    expect(releaseLocks).not.toHaveBeenCalled();
    expect(guard.confirmStopped('executor', owner)).toBe(true);
    expect(releaseLocks).toHaveBeenCalledOnce();
  });
});
