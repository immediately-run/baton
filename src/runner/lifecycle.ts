// S-BTN-384, R-BTN-107: lifecycle events from the host executor.
import { isForgeRouteVariable } from '../defaults/forges/connection.mjs';
import type { Executor, ExecutorEvent, Handle, StartOptions } from './executor';

const setupPhases = ['placing', 'placed', 'workspace', 'ready'];

/** R-BTN-107, S-BTN-210: one budget for stopping a kept session, including a restart lookup or retry. */
export const HARD_STOP_MS = 10_000;

export async function awaitKeptStop(stop: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('kept session stop timed out');
        deadline.abort(error);
        reject(error);
      }, HARD_STOP_MS);
    }), stop(deadline.signal)]);
  } finally {
    clearTimeout(timer);
  }
}

/** Observations belong to one allocation, not to a ticket or a reused checkout. */
export class SessionLifecycle {
  private phase = -1;
  private lastSetup?: ExecutorEvent;
  readyAt?: number;
  loss?: Extract<ExecutorEvent, { reason: string }>;
  private readonly lossController = new AbortController();
  readonly lossSignal = this.lossController.signal;
  readonly lost = new Promise<void>((resolve) => { this.lossSignal.addEventListener('abort', () => resolve(), { once: true }); });

  constructor(private readonly onReady?: (at: number) => void) {}

  readonly observe = (event: ExecutorEvent): void => {
    if (!Number.isSafeInteger(event.at) || event.at < 0) return;
    const phase = setupPhases.indexOf(event.kind);
    if (this.readyAt === undefined) {
      if (phase <= this.phase) return;
      this.lastSetup = event;
      this.phase = phase;
      if (event.kind === 'ready') {
        this.readyAt = event.at;
        this.onReady?.(event.at);
      }
    } else if (event.kind === 'lost' && !this.loss) {
      this.loss = event;
      this.lossController.abort();
    }
  };

  failure() {
    if (this.readyAt !== undefined && !this.loss) return null;
    const event = this.loss ?? this.lastSetup;
    // Steps are labels, not arbitrary logs or repository output.
    const step = event?.step && /^[a-zA-Z0-9._:-]{1,48}$/.test(event.step) ? ` (${event.step})` : '';
    return {
      reason: this.phase >= 1 ? 'released:host-setup' as const : 'released:host-placement' as const,
      detail: `${event?.kind ?? 'no lifecycle event'}${step}${this.loss ? `: ${this.loss.reason}` : ''}`,
    };
  }
}

export async function startObserved(executor: Pick<Executor, 'start' | 'stop'> & Partial<Pick<Executor, 'api'>>, options: StartOptions,
  lifecycle = new SessionLifecycle(), onInvalid?: (handle: Handle) => Promise<void>): Promise<Handle> {
  const env = Object.fromEntries(Object.entries(options.brief.env).filter(([name]) => !isForgeRouteVariable(name)));
  options = { ...options, brief: { ...options.brief, env } };
  if (executor.api !== 2) return executor.start(options);
  const handle = await executor.start({ ...options, onEvent: lifecycle.observe });
  if (lifecycle.readyAt === undefined || lifecycle.loss) {
    await (onInvalid ? onInvalid(handle) : executor.stop(handle, 'not-ready'));
    throw new Error('the executor did not return a ready session');
  }
  return handle;
}
