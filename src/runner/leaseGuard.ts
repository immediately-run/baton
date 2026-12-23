// R-BTN-6, R-BTN-26, R-BTN-145: run this state machine outside the replaceable controller.
import { batonNow } from '../shared/baton.mjs';
import { matchesOwnership, recoveryCount, recoveryId, type Ownership } from './recoverableExecutor';

export type GuardDeadlines = { fenceAt: number; legAt: number; stopAt: number };

/** Local custody hooks, not RPCs. The adapter authenticates peers before calling the guard.
 * It must install expiry in the environment itself, not just another timer in this process. */
export interface GuardCustody {
  armExpiry(at: number): void;
  /** Revoke authorization and initiate stop, not an acknowledgement of death. A lost contact
   * must fail closed in the environment within R-BTN-145's stop bound. */
  requestStop(): void;
  releaseLocks(): void;
}

export interface GuardBinding {
  owner: Ownership;
  controller: string;
  supervisor: string;
  executor: string;
  deadlines: GuardDeadlines;
}

/** One session, one lock custodian. A peer name is verified transport metadata, not request data.
 * The executor checks authorization at the effect, not only when it queues a request. */
export class LeaseGuard {
  private owner: Ownership;
  private controller: string;
  private pending = false;
  private state: 'holding' | 'stopping' | 'stopped' = 'holding';
  private deadline: number;
  private readonly retired = new Set<string>();
  private readonly hardLimit: number;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly custody: GuardCustody, binding: GuardBinding,
    private readonly now: () => number = batonNow) {
    const { owner, controller, supervisor, executor, deadlines } = binding;
    if (![controller, supervisor, executor, owner.session_id].every(recoveryId) ||
      new Set([controller, supervisor, executor]).size !== 3 || !matchesOwnership(owner, owner) ||
      ![deadlines.fenceAt, deadlines.legAt, deadlines.stopAt].every(recoveryCount)) {
      throw new Error('invalid lease guard binding');
    }
    this.owner = { ...owner };
    this.controller = controller;
    this.supervisor = supervisor;
    this.executor = executor;
    this.hardLimit = Math.min(deadlines.legAt, deadlines.stopAt);
    this.deadline = Math.min(deadlines.fenceAt, this.hardLimit);
    this.arm();
  }

  private readonly supervisor: string;
  private readonly executor: string;

  private arm(): void {
    try { this.custody.armExpiry(this.deadline); }
    catch { this.stop(); throw new Error('could not arm execution expiry'); }
    this.tick();
  }

  private tick = (): void => {
    clearTimeout(this.timer);
    if (this.live()) this.timer = setTimeout(this.tick, Math.min(this.deadline - this.now(), 2 ** 31 - 1));
  };

  private stop(): void {
    if (this.state !== 'holding') return;
    this.state = 'stopping';
    clearTimeout(this.timer);
    // A missing stop reply is not proof of death. Keep custody until explicitly confirmed.
    try { this.custody.requestStop(); } catch { /* The environment's independent expiry still holds. */ }
  }

  private live(): boolean {
    if (this.state === 'holding' && this.now() >= this.deadline) this.stop();
    return this.state === 'holding';
  }

  allows(peer: string, owner: Ownership, operation: 'observe' | 'mutate'): boolean {
    return this.live() && peer === this.controller && matchesOwnership(owner, this.owner) &&
      (operation === 'observe' || (operation === 'mutate' && !this.pending));
  }

  /** Compare-and-swap before telling the executor about the new generation. */
  transfer(peer: string, previous: Ownership, controller: string): Ownership | null {
    if (!this.live() || this.pending || peer !== this.supervisor || !matchesOwnership(previous, this.owner) ||
      controller === this.controller || this.retired.has(controller) ||
      !recoveryId(controller) || controller === this.supervisor || controller === this.executor ||
      this.owner.generation === Number.MAX_SAFE_INTEGER) return null;
    this.pending = true;
    this.retired.add(this.controller);
    this.controller = controller;
    this.owner = { session_id: this.owner.session_id, generation: this.owner.generation + 1 };
    return { ...this.owner };
  }

  /** Only the executor can attest that it has fenced prior generations at the effect boundary. */
  confirmTransfer(peer: string, owner: Ownership): boolean {
    if (!this.live() || !this.pending || peer !== this.executor || !matchesOwnership(owner, this.owner)) return false;
    this.pending = false;
    return true;
  }

  /** Only the custodian of a committed authenticated heartbeat can renew. A
   * controller transfer itself has no renewal authority, including during rollback. */
  renew(peer: string, owner: Ownership, expectedDeadline: number, fenceAt: number): boolean {
    if (peer !== this.supervisor || this.pending || !this.live() || !matchesOwnership(owner, this.owner)
      || expectedDeadline !== this.deadline || !recoveryCount(fenceAt) || fenceAt <= this.deadline) return false;
    this.deadline = Math.min(fenceAt, this.hardLimit);
    this.arm();
    return this.live();
  }

  shorten(peer: string, owner: Ownership, at: number): boolean {
    if (!this.allows(peer, owner, 'mutate') || !recoveryCount(at) || at > this.deadline) return false;
    this.deadline = at;
    this.arm();
    return true;
  }

  /** The current controller or the supervisor can still enforce a safety stop during transfer. */
  revoke(peer: string, owner: Ownership): boolean {
    if ((peer !== this.supervisor && peer !== this.controller) || !matchesOwnership(owner, this.owner)) return false;
    this.stop();
    return true;
  }

  confirmStopped(peer: string, owner: Ownership): boolean {
    if (peer !== this.executor || !matchesOwnership(owner, this.owner) || this.state === 'holding') return false;
    if (this.state === 'stopping') {
      this.custody.releaseLocks();
      this.state = 'stopped';
    }
    return true;
  }
}
