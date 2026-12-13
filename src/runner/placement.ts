import { backoffMs } from '../core/backoff';
import { randomBytes } from 'node:crypto';
import { LEG_PROCESS, type Executor, type Handle, type SessionKind, type Brief } from './executor';
import { msg } from './log';
import { SessionLifecycle, startObserved } from './lifecycle';

export const HOST_PLACEMENT_END = 'released:host-placement';
export const HOST_CHECK_END = 'released:host-check';

export interface HostCheck {
  cause: string;
  key: string;
  probe(signal: AbortSignal, session: ProbeSession): Promise<boolean>;
}

export type ProbeSession = <T>(brief: Brief, run: (handle: Handle) => Promise<T>, dispose?: () => void) => Promise<T>;

/** Called only at the host executor's start boundary, never on leg or source output. */
export function isPlacementFailure(error: unknown): boolean {
  if (typeof error === 'object' && error != null && 'code' in error && error.code === 'HOST_PLACEMENT') return true;
  const message = typeof error === 'object' && error != null && 'message' in error && typeof error.message === 'string'
    ? error.message : msg(error);
  const status = typeof error === 'object' && error != null && 'status' in error && typeof error.status === 'number'
    ? error.status : null;
  const serverError = status === null ? /\b5\d\d\b/.test(message) : status >= 500 && status < 600;
  return /\b(?:failed to place (?:the |a )?sandbox|sandbox placement (?:failed|unavailable)|cannot map [\d,.]+\s*[kmgt]i?b of guest memory|memory pool is too small|(?:out of|insufficient) (?:guest |host )?memory)\b/i.test(message)
    || (serverError
      && /\b(?:placement (?:error|failed|failure|refused|unavailable)|no available nodes for placement)\b/i.test(message));
}

const PROBE_BACKOFF = { first_s: 5, factor: 2, cap_s: 120 };
const CHECK_TIMEOUT_MS = 30_000;

/** Bound the wait, not the executor call. */
async function bounded<T>(signal: AbortSignal, call: () => Promise<T>, timeout = CHECK_TIMEOUT_MS): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', interrupt);
    };
    const interrupt = () => {
      cleanup();
      reject(new Error('host check interrupted or timed out'));
    };
    const timer = setTimeout(interrupt, timeout);
    signal.addEventListener('abort', interrupt, { once: true });
    void (async () => call())().then((value) => {
      cleanup();
      resolve(value);
    }, (error) => {
      cleanup();
      reject(error);
    });
  });
}

export class Placement {
  private outage: { next: number; step: number; kinds: Set<SessionKind>; checks: Map<string, HostCheck> } | null = null;
  private previous: string | undefined;
  private generation = 0;
  private readySessions = 0;
  // Only the two latest distinct origins are needed to find readiness outside a ticket.
  private readyOrigins: { ticket: string | null; generation: number }[] = [];
  private readonly hostEnds = new Map<string, number>();
  private probeHandle: { handle: Handle; dispose?: () => void } | null = null;
  private probeCleanup: Promise<void> | null = null;

  constructor(
    private readonly executor: Pick<Executor, 'placementHealth' | 'start' | 'stop'> & Partial<Pick<Executor, 'api'>>,
    private readonly now: () => number,
    private readonly log: (line: string) => void,
  ) {}

  get paused(): boolean { return this.outage !== null; }
  get nextProbe(): number { return this.outage?.next ?? Infinity; }

  sessionReady(ticket: string | null = null): void {
    this.readyOrigins = [{ ticket, generation: ++this.readySessions }, ...this.readyOrigins.filter((r) => r.ticket !== ticket)].slice(0, 2);
  }

  lifecycleFailed(key: string, ticket: string, cause: string, check?: HostCheck): boolean {
    const previous = this.hostEnds.get(key);
    if (previous !== undefined && (this.readyOrigins.find((r) => r.ticket !== ticket)?.generation ?? 0) > previous) {
      this.hostEnds.delete(key);
      return true;
    }
    this.hostEnds.set(key, this.readySessions);
    this.unavailable(cause, undefined, check);
    return false;
  }

  legSucceeded(key: string): void { this.hostEnds.delete(key); }

  claimEnded(check?: HostCheck): void {
    const repeated = check != null && check.key === this.previous;
    this.previous = check?.key;
    if (repeated || (check && this.outage)) this.unavailable(check.cause, undefined, check);
  }

  unavailable(reason: string, kind?: SessionKind, check?: HostCheck): void {
    this.generation++;
    if (this.outage) {
      if (kind) this.outage.kinds.add(kind);
      if (check) this.outage.checks.set(check.key, check);
      return;
    }
    this.outage = { next: this.now() + backoffMs(PROBE_BACKOFF, 1, 0.5), step: 1, kinds: new Set(kind ? [kind] : []), checks: new Map(check ? [[check.key, check]] : []) };
    this.log(`baton: ${reason}; not taking claims until ${check ? 'the host check passes' : 'executor placement recovers'}`);
  }

  private async stopProbe(probe: NonNullable<Placement['probeHandle']>): Promise<void> {
    await this.executor.stop(probe.handle, 'placement-probe');
    this.probeHandle = null;
    probe.dispose?.();
  }

  private probeSession(signal: AbortSignal): ProbeSession {
    return async (brief, run, dispose) => {
      let handle: Handle;
      const lifecycle = new SessionLifecycle();
      try {
        signal.throwIfAborted();
        handle = await this.startProbe(brief, lifecycle, dispose);
      } catch (e) {
        if (!this.probeHandle) dispose?.();
        throw e;
      }
      const probe = this.probeHandle = { handle, dispose };
      let result: Awaited<ReturnType<typeof run>>;
      try {
        signal.throwIfAborted();
        result = await run(handle);
      } finally {
        await this.stopProbe(probe);
      }
      if (lifecycle.loss) throw new Error('the probe lost its session');
      if (lifecycle.readyAt !== undefined) this.sessionReady();
      return result;
    };
  }

  private startProbe(brief: Brief, lifecycle: SessionLifecycle, dispose?: () => void): Promise<Handle> {
    return startObserved(this.executor, { brief }, lifecycle, (handle) => this.stopProbe(this.probeHandle = { handle, dispose }));
  }

  private trackCleanup<T>(cleanup: Promise<T>): Promise<T> {
    this.probeCleanup = cleanup.then(() => {});
    void this.probeCleanup.catch(() => {});
    const settled = () => { this.probeCleanup = null; };
    void cleanup.then(settled, settled);
    return cleanup;
  }

  private async probe(kind: SessionKind, checkout: string, homeScope: readonly string[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const lifecycle = new SessionLifecycle();
    const start = this.startProbe({
      kind, session_id: `${kind}-probe-${randomBytes(6).toString('hex')}`,
      checkout, paths: [], wrapper: LEG_PROCESS, env: {}, scope: [...homeScope],
    }, lifecycle);
    const cleanup = this.trackCleanup(start.then((handle) => this.stopProbe(this.probeHandle = { handle })));
    await bounded(signal, () => start);
    await bounded(signal, () => cleanup);
    if (lifecycle.readyAt !== undefined && !lifecycle.loss) this.sessionReady();
  }

  /** After the claim loop stops, give an in-flight allocation one bounded chance to clean up
   *  before the CLI exits. API 1 cannot cancel a start or stop that never returns. */
  async finishProbeCleanup(timeout: number): Promise<boolean> {
    const cleanup = this.probeCleanup ?? (this.probeHandle && this.trackCleanup(this.stopProbe(this.probeHandle)));
    if (!cleanup) return true;
    try {
      await bounded(new AbortController().signal, () => cleanup, timeout);
      return true;
    } catch {
      // A late start rejection has no handle to clean up.
      return this.probeCleanup === null && this.probeHandle === null;
    }
  }

  async canClaim(checkout: string, homeScope: readonly string[], signal: AbortSignal): Promise<boolean> {
    const outage = this.outage;
    if (signal.aborted || (outage && this.now() < outage.next)) return false;
    const generation = this.generation;
    try {
      if (this.probeCleanup) return false;
      if (this.probeHandle) {
        const handle = this.probeHandle;
        await bounded(signal, () => this.trackCleanup(this.stopProbe(handle)));
      }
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
      for (const check of outage?.checks.values() ?? []) {
        if (this.generation !== generation) return false;
        // A timeout also cancels probe work that supports cancellation. Keep owning any late
        // start/stop until it settles, and retry a rejected stop before probing again.
        const deadline = new AbortController();
        const probeSignal = AbortSignal.any([signal, deadline.signal]);
        try {
          if (!await bounded(probeSignal, () => this.trackCleanup(check.probe(probeSignal, this.probeSession(probeSignal))))) return false;
        } finally { deadline.abort(); }
      }
      if (signal.aborted || this.generation !== generation) return false;
      if (outage) {
        this.outage = null;
        this.previous = undefined;
        this.log(`baton: ${outage.checks.size ? 'host checks passed' : 'executor placement recovered'}; taking claims again`);
      }
      return true;
    } catch {
      if (!signal.aborted) this.unavailable('the executor placement check failed');
      return false;
    } finally {
      if (outage && this.outage === outage) {
        outage.next = this.now() + backoffMs(PROBE_BACKOFF, ++outage.step, 0.5);
      }
    }
  }
}
