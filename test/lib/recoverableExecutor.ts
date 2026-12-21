import { isDeepStrictEqual } from 'node:util';
import type { ExecResult } from '../../src/runner/executor';
import { LeaseGuard, type GuardBinding } from '../../src/runner/leaseGuard';
import {
  RECOVERY_FORMAT, recoveryCount, recoveryId, recoveryText, validCallReceipt, validRecoveryEvent,
  validRecoveryHandle, type CallReceipt, type Ownership, type RecoverableExecutor,
  type RecoveryEvent, type RecoveryHandle, type SessionReceipt,
} from '../../src/runner/recoverableExecutor';

type Command = Parameters<RecoverableExecutor['dispatch']>[3];
type Start = Parameters<RecoverableExecutor['allocate']>[1];
type Call = { command: Command; inputs: string[]; result?: ExecResult; acknowledged?: true };
type EventBody<T = RecoveryEvent> = T extends RecoveryEvent ? Omit<T, keyof Ownership | 'cursor'> : never;

/** Durable for the lifetime of the fixture, independent of every controller object. */
export class FakeRecoverableExecutor {
  readonly guard: LeaseGuard;
  private readonly calls = new Map<string, Call>();
  private readonly events: EventBody[] = [];
  private allocated?: Start;
  private sessionState: SessionReceipt['state'] = 'active';
  private expiresAt = Infinity;
  private fenced = false;
  private guardReachable = true;
  lockHeld = true;
  stopRequests = 0;
  allocations = 0;
  launches = 0;
  loseAllocationReply = false;
  loseDispatchReply = false;
  loseAckReply = false;

  constructor(private readonly binding: GuardBinding, now: () => number) {
    this.guard = new LeaseGuard({
      armExpiry: (at) => { this.expiresAt = Math.min(this.expiresAt, at); this.tickEnvironment(now()); },
      requestStop: () => { this.stopRequests++; this.fence(now()); },
      releaseLocks: () => { this.lockHeld = false; },
    }, binding, now);
  }

  disconnectGuard(): void { this.guardReachable = false; }

  tickEnvironment(now: number): void {
    if (now >= this.expiresAt) this.fence(now);
  }

  private fence(now: number): void {
    if (!this.hasLoss) this.emit({ kind: 'lost', at: now, reason: 'fenced' });
    this.fenced = true;
  }

  get executing(): boolean {
    return !this.fenced && !this.hasLoss && [...this.calls.values()].some((call) => !call.result && !call.acknowledged);
  }

  confirmStop(owner: Ownership): boolean {
    return this.fenced && this.guard.confirmStopped(this.binding.executor, owner);
  }

  setSessionState(state: SessionReceipt['state']): void { this.sessionState = state; }

  private authorize(peer: string, owner: Ownership, operation: 'observe' | 'mutate'): void {
    if (!this.guardReachable || this.fenced || !this.guard.allows(peer, owner, operation)) {
      throw new Error('executor control refused');
    }
  }

  private get hasLoss() { return this.events.at(-1)?.kind === 'lost'; }

  private requireActiveHandle(owner: Ownership, handle: RecoveryHandle): void {
    if (this.hasLoss || this.sessionState !== 'active') throw new Error('session not active');
    this.requireHandle(owner, handle);
  }

  private requireHandle(owner: Ownership, handle: RecoveryHandle): void {
    if (!this.allocated || !validRecoveryHandle(handle, owner.session_id) || handle.opaque !== 'fake-allocation') {
      throw new Error('invalid recovery handle');
    }
  }

  private receipt(owner: Ownership, callId: string): CallReceipt | null {
    const call = this.calls.get(callId);
    if (!call) return null;
    const identity = { ...owner, call_id: callId };
    if (call.acknowledged) return { ...identity, state: 'acknowledged' };
    if (call.result) return { ...identity, state: 'completed', result: structuredClone(call.result) };
    return { ...identity, state: 'running' };
  }

  finish(callId: string, result: ExecResult): void {
    const call = this.calls.get(callId);
    if (!call || call.result || call.acknowledged || this.fenced || this.hasLoss ||
      !validCallReceipt({ ...this.binding.owner, call_id: callId, state: 'completed', result }, this.binding.owner, callId)) {
      throw new Error('invalid completion');
    }
    call.result = structuredClone(result);
  }

  emit(event: EventBody): void {
    const after = this.events.length;
    if (!validRecoveryEvent({ ...event, ...this.binding.owner, cursor: after + 1 }, this.binding.owner,
      after, (id) => this.calls.has(id), this.hasLoss)) throw new Error('invalid event');
    this.events.push(structuredClone(event));
  }

  acceptedInputs(callId: string): string[] { return [...(this.calls.get(callId)?.inputs ?? [])]; }

  connect(peer: string): RecoverableExecutor {
    const session = (owner: Ownership): SessionReceipt => ({ ...owner,
      handle: { version: RECOVERY_FORMAT, session_id: owner.session_id, opaque: 'fake-allocation' }, state: this.sessionState });
    return {
      offer: { capability: 'live-replacement', formats: [RECOVERY_FORMAT] },
      allocate: async (owner, options) => {
        this.authorize(peer, owner, 'mutate');
        if (options.brief.session_id !== owner.session_id || (this.allocated && !isDeepStrictEqual(options, this.allocated))) {
          throw new Error('conflicting allocation');
        }
        if (!this.allocated) { this.allocated = structuredClone(options); this.allocations++; }
        if (this.loseAllocationReply) { this.loseAllocationReply = false; throw new Error('allocation reply lost'); }
        return session(owner);
      },
      lookup: async (owner) => {
        this.authorize(peer, owner, 'observe');
        return this.allocated ? session(owner) : null;
      },
      dispatch: async (owner, handle, callId, command) => {
        this.authorize(peer, owner, 'mutate');
        this.requireActiveHandle(owner, handle);
        if (!recoveryId(callId)) throw new Error('invalid call id');
        const call = this.calls.get(callId);
        if (call) {
          if (!isDeepStrictEqual(command, call.command)) throw new Error('conflicting dispatch');
        } else {
          this.calls.set(callId, { command: structuredClone(command), inputs: [] });
          this.launches++;
        }
        if (this.loseDispatchReply) { this.loseDispatchReply = false; throw new Error('dispatch reply lost'); }
        return this.receipt(owner, callId)!;
      },
      call: async (owner, handle, callId) => {
        this.authorize(peer, owner, 'observe');
        this.requireHandle(owner, handle);
        if (!recoveryId(callId)) throw new Error('invalid call id');
        return this.receipt(owner, callId);
      },
      input: async (owner, handle, callId, sequence, text) => {
        this.authorize(peer, owner, 'mutate');
        this.requireActiveHandle(owner, handle);
        const call = recoveryId(callId) ? this.calls.get(callId) : undefined;
        if (!call || !recoveryCount(sequence) || sequence < 1 || !recoveryText(text)) throw new Error('invalid call input');
        if (sequence <= call.inputs.length && call.inputs[sequence - 1] === text) return;
        if (call.result || call.acknowledged || sequence !== call.inputs.length + 1) throw new Error('invalid call input');
        call.inputs.push(text);
      },
      next: async (owner, handle, cursor) => {
        this.authorize(peer, owner, 'observe');
        this.requireHandle(owner, handle);
        if (!recoveryCount(cursor) || cursor > this.events.length) throw new Error('invalid cursor');
        const event = this.events[cursor];
        return event ? { ...event, ...owner, cursor: cursor + 1 } : null;
      },
      acknowledge: async (owner, handle, callId) => {
        this.authorize(peer, owner, 'mutate');
        this.requireHandle(owner, handle);
        const call = recoveryId(callId) ? this.calls.get(callId) : undefined;
        if (!call || (!call.result && !call.acknowledged)) throw new Error('missing completion');
        delete call.result;
        call.acknowledged = true;
        if (this.loseAckReply) { this.loseAckReply = false; throw new Error('ack reply lost'); }
      },
    };
  }
}
