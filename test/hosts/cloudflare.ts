/// <reference path="../../src/env.d.ts" />
// cloudflare.ts — the integration harness's Cloudflare host (BATON_SPEC §13a S-BTN-31): the
// Runner and its Durable Object in workerd, through @cloudflare/vitest-plugin.
import { env, reset as resetStorage, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { durableStore, type Baton } from '../../src/cloudflare/baton';
import type { BatonCore } from '../../src/core/baton';
import type { Config, Scheduler, Store } from '../../src/core/ports';
import type { AssertHost } from './contract';
import { RECOMMENDED_CLIENT } from '../../src/core/http';
import { assertRefusalResponse } from '../lib/refusalMatrix';

type _Host = AssertHost<typeof import('./cloudflare')>;

export const HOST: 'cloudflare' | 'local' = 'cloudflare';
export const config: Config = env;

/** The fixed object. */
export function stub() {
  return env.BATON.get(env.BATON.idFromName('baton'));
}

/** B-254 (R-BTN-197): the client version the harness's own requests name — the recommended one,
 *  so the suite runs inside the served window. S-BTN-227 sends its own values through `raw`. */
export function withClient(req: Request): Request {
  if (req.headers.has('Baton-Client')) return req;
  const headers = new Headers(req.headers);
  headers.set('Baton-Client', `baton/${RECOMMENDED_CLIENT}`);
  return new Request(req, { headers });
}

/** A request to the Worker, as the harness's client. */
export function call(req: Request): Promise<Response> {
  return raw(withClient(req));
}

/** A request to the Worker exactly as built — S-BTN-227's old and versionless clients, and a
 *  runner's own `Baton-Client`, reach Baton as they are. */
export async function raw(req: Request): Promise<Response> {
  const response = await (exports as unknown as { default: { fetch: (r: Request) => Promise<Response> } }).default.fetch(req);
  return assertRefusalResponse(req, response);
}

const held = new WeakSet<BatonCore>();

/** A test's fixed clock sits behind the real one, so a real alarm it arms is overdue and workerd runs
 *  it at once: between a test's calls, inside one whose reads are counted, or while the storage is
 *  being emptied for the next test. The core's scheduler keeps the time it was given instead, and
 *  `tick` runs the alarm. Done when a test first reaches the core, which setting a clock does. */
async function holdAlarm(core: BatonCore, storage: DurableObjectStorage): Promise<void> {
  if (held.has(core)) return;
  held.add(core);
  let at = await storage.getAlarm();
  await storage.deleteAlarm();
  (core as unknown as { ports: { scheduler: Scheduler } }).ports.scheduler = {
    get: async () => at,
    set: async (ms) => { at = ms; },
  };
}

/** Run `fn` with the object's core, inside the object. */
export function withCore<T>(fn: (core: BatonCore) => T | Promise<T>): Promise<T> {
  return runInDurableObject(stub(), async (o: Baton, state) => {
    await holdAlarm(o.core, state.storage);
    return fn(o.core);
  });
}

/** The host adapter without core's versioning or the trace recorder. */
export function withStore<T>(fn: (store: Store) => T): Promise<T> {
  return runInDurableObject(stub(), async (_o: Baton, state) => {
    // The test owns this storage, not the core that just initialized it.
    await state.storage.deleteAlarm();
    await state.storage.deleteAll();
    return fn(durableStore(state.storage));
  });
}

/** One alarm tick, run directly: the scheduler above only remembers when it was armed. */
export function tick(): Promise<void> {
  return withCore((c) => c.alarm());
}

/** Exercise the adapter's admission check, regardless of the runtime's alarm clock. */
export function tickHost(): Promise<void> {
  return runInDurableObject(stub(), (o: Baton) => o.alarm());
}

export function withTenantReceiver<T>(fn: (core: BatonCore, receive: (req: Request) => Promise<Response>) => Promise<T>): Promise<T> {
  return runInDurableObject(stub(), async (o: Baton, state) => {
    await holdAlarm(o.core, state.storage);
    return fn(o.core, (req) => o.fetch(req));
  });
}

export async function restartForTenantAlarm<T>(at: number, inspect: (store: Store) => T) {
  await runInDurableObject(stub(), async (_o: Baton, state) => {
    // The scenario setup held the alarm; persist the fixture's pending alarm for the restart.
    await state.storage.setAlarm(at);
  });
  // Restart just this actor while retaining its SQLite and pending runtime alarm.
  // The aborted request invalidates its stub; use a new one to start the actor again.
  const reason = 'restart the pre-handshake tenant fixture';
  try {
    await runInDurableObject(stub(), (_o: Baton, state) => state.abort(reason));
    throw new Error('expected Durable Object abort');
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes(reason)) throw error;
  }
  const object = stub();
  const { pending, before } = await runInDurableObject(object, async (o: Baton, state) => {
    const pending = await state.storage.getAlarm();
    const before = inspect(o.core.store);
    // The runtime test hook delivers the pending alarm early; core sees its due time.
    o.core.now = () => at;
    return { pending, before };
  });
  if (!await runDurableObjectAlarm(object)) throw new Error('no scheduled Durable Object alarm');
  const after = await runInDurableObject(object, (o: Baton) => inspect(o.core.store));
  return { pending, before, after };
}

/** Every test starts from an empty Baton. */
export function reset(): Promise<void> {
  return resetStorage();
}

/** The local host records each scenario's trace (R3-1244); the two hosts run one core, so this one
 * records none. */
export async function writeTrace(_testPath: string, _test: string): Promise<void> {}
