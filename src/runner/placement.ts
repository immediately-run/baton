import { randomBytes } from 'node:crypto';
import { LEG_PROCESS, type Executor, type Handle, type SessionKind } from './executor';
import { msg } from './log';

export const HOST_PLACEMENT_END = 'released:host-placement';

/** Called only at the host executor's start boundary, never on leg or source output. */
export function isPlacementFailure(error: unknown): boolean {
  if (typeof error === 'object' && error != null && 'code' in error && error.code === 'HOST_PLACEMENT') return true;
  const message = typeof error === 'object' && error != null && 'message' in error && typeof error.message === 'string'
    ? error.message : msg(error);
  return /\b(?:failed to place (?:the |a )?sandbox|sandbox placement (?:failed|unavailable)|cannot map [\d,.]+\s*[kmgt]i?b of guest memory|memory pool is too small|(?:out of|insufficient) (?:guest |host )?memory)\b/i.test(message)
    || ((/\b5\d\d\b/.test(message) || (typeof error === 'object' && error != null && 'status' in error && typeof error.status === 'number' && error.status >= 500 && error.status < 600))
      && /\b(?:placement (?:error|failed|failure|refused|unavailable)|no available nodes for placement)\b/i.test(message));
}

const FIRST_PROBE_MS = 5_000;
const MAX_PROBE_MS = 120_000;
const CHECK_TIMEOUT_MS = 30_000;

/** API 1 calls cannot be cancelled. Bound the wait, but keep observing the result so a late
 *  start can be cleaned up and a late rejection is handled. */
async function bounded<T>(signal: AbortSignal, call: () => Promise<T>, late?: (value: T) => void): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    let interrupted = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', interrupt);
    };
    const interrupt = () => {
      interrupted = true;
      cleanup();
      reject(new Error('placement check interrupted or timed out'));
    };
    const timer = setTimeout(interrupt, CHECK_TIMEOUT_MS);
    signal.addEventListener('abort', interrupt, { once: true });
    void (async () => call())().then((value) => {
      cleanup();
      if (interrupted) late?.(value);
      else resolve(value);
    }, (error) => {
      cleanup();
      reject(error);
    });
  });
}

export class Placement {
  private outage: { next: number; delay: number; kinds: Set<SessionKind> } | null = null;
  private generation = 0;

  constructor(
    private readonly executor: Pick<Executor, 'placementHealth' | 'start' | 'stop'>,
    private readonly now: () => number,
    private readonly log: (line: string) => void,
  ) {}

  get paused(): boolean { return this.outage !== null; }
  get nextProbe(): number { return this.outage?.next ?? Infinity; }

  unavailable(reason: string, kind?: SessionKind): void {
    this.generation++;
    if (this.outage) {
      if (kind) this.outage.kinds.add(kind);
      return;
    }
    this.outage = { next: this.now() + FIRST_PROBE_MS, delay: FIRST_PROBE_MS, kinds: new Set(kind ? [kind] : []) };
    this.log(`baton: ${reason}; not taking claims until executor placement recovers`);
  }

  private async probe(kind: SessionKind, checkout: string, homeScope: readonly string[], signal: AbortSignal): Promise<void> {
    const stop = async (handle: Handle) => this.executor.stop(handle, 'placement-probe');
    const stopLate = (handle: Handle) => {
      void stop(handle).catch(() => this.log('baton: the executor could not stop a late placement probe'));
    };
    const handle = await bounded(signal, () => this.executor.start({ brief: {
      kind, session_id: `${kind}-probe-${randomBytes(6).toString('hex')}`,
      checkout, paths: [], wrapper: LEG_PROCESS, env: {}, scope: [...homeScope],
    } }), stopLate);
    // Cancellation between start's result and this continuation must still stop the session.
    if (signal.aborted) { stopLate(handle); signal.throwIfAborted(); }
    await bounded(signal, () => stop(handle));
  }

  async canClaim(checkout: string, homeScope: readonly string[], signal: AbortSignal): Promise<boolean> {
    const outage = this.outage;
    if (signal.aborted || (outage && this.now() < outage.next)) return false;
    const generation = this.generation;
    try {
      const healthCheck = this.executor.placementHealth;
      if (healthCheck) {
        const health = await bounded(signal, () => healthCheck.call(this.executor));
        if (signal.aborted) return false;
        if (health.ready !== true || health.freeSlots === 0) {
          this.unavailable('the executor reports no placement capacity');
          return false;
        }
      }
      // Generic capacity is not evidence that a session of a refused kind can start.
      for (const kind of outage?.kinds ?? []) {
        if (this.generation !== generation) return false;
        await this.probe(kind, checkout, homeScope, signal);
      }
      if (signal.aborted || this.generation !== generation) return false;
      if (outage) {
        this.outage = null;
        this.log('baton: executor placement recovered; taking claims again');
      }
      return true;
    } catch {
      if (!signal.aborted) this.unavailable('the executor placement check failed');
      return false;
    } finally {
      if (outage && this.outage === outage) {
        outage.delay = Math.min(outage.delay * 2, MAX_PROBE_MS);
        outage.next = this.now() + outage.delay;
      }
    }
  }
}
