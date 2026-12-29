// baton.ts — the `Baton` Durable Object (BATON_SPEC §3, §3a R-BTN-55): wiring only. It hands
// the core its ports — `ctx.storage` as the Store, the object's alarm as the Scheduler,
// `waitUntil` for dispatches — and passes every request and alarm through. The object's input
// gate is what runs one request at a time between awaits (§3).
import { DurableObject } from 'cloudflare:workers';
import { BatonCore } from '../core/baton';
import { sendForgeDispatch } from '../core/dispatch';
import { parseAdminKeys } from '../core/auth';
import type { Cursor, EventArchive, Row, SqlValue, Store } from '../core/ports';
import { standardBoardProjection } from '../defaults/board-projection';
import { recoveryObserver } from '../shell/recoveryObserver';
import { admitTenantAlarm, prepareTenantStore, tenantAdmission, TENANT_ID } from '../shell/tenant';

/** `ctx.storage` as the core's Store: the same synchronous SQLite, unchanged. */
export function durableStore(storage: DurableObjectStorage): Store {
  let depth = 0;
  return {
    exec: <T = Row>(query: string, ...params: unknown[]) => storage.sql.exec(query, ...(params as SqlValue[])) as unknown as Cursor<T>,
    script: (sql: string) => void storage.sql.exec(sql),
    transaction<T>(fn: () => T, options?: { outermost?: boolean }): T {
      if (options?.outermost && depth !== 0) throw new Error('an outermost transaction is required');
      depth++;
      try { return storage.transactionSync(fn); } finally { depth--; }
    },
  };
}

function r2EventArchive(bucket: R2Bucket): EventArchive {
  return async (parts) => {
    for (const { repository, day, ndjson } of parts) {
      const key = `events/${repository}/${day}.ndjson`;
      const previous = await bucket.get(key);
      const options: R2PutOptions = {
        onlyIf: previous ? { etagMatches: previous.etag } : { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/x-ndjson' },
      };
      if (!previous) {
        if (!await bucket.put(key, ndjson, options)) throw new Error(`R2 did not acknowledge ${key}`);
        continue;
      }

      // Rewrite the daily object without buffering it in Worker memory. The conditional put
      // must not replace bytes added since our read, even if a second writer used the key.
      const bytes = new TextEncoder().encode(ndjson);
      const stream = new FixedLengthStream(previous.size + bytes.byteLength);
      const reader = previous.body.getReader();
      const source = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const chunk = await reader.read();
          if (!chunk.done) controller.enqueue(chunk.value);
          else {
            controller.enqueue(bytes);
            controller.close();
          }
        },
        cancel: (reason) => reader.cancel(reason),
      });
      const abort = new AbortController();
      const put = async () => {
        try {
          if (!await bucket.put(key, stream.readable, options)) throw new Error(`R2 did not acknowledge ${key}`);
        } catch (error) {
          abort.abort(error);
          throw error;
        }
      };
      const [write, copy] = await Promise.allSettled([put(), source.pipeTo(stream.writable, { signal: abort.signal })]);
      if (write.status === 'rejected') throw write.reason;
      if (copy.status === 'rejected') throw copy.reason;
    }
  };
}

export class Baton extends DurableObject<Env> {
  readonly core: BatonCore;
  private readonly admit: ReturnType<typeof tenantAdmission>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const store = durableStore(ctx.storage);
    const archive = env.BATON_EVENT_ARCHIVE;
    const observer = env.BATON_RECOVERY_OBSERVER;
    this.core = new BatonCore({
      store,
      scheduler: { get: () => ctx.storage.getAlarm(), set: (at) => ctx.storage.setAlarm(at) },
      archiveEvents: archive && r2EventArchive(archive),
      recoveryObserver: observer && recoveryObserver(env.BATON_RECOVERY_REPOSITORY, (body, signal) =>
        observer.fetch('https://observer.internal/diagnose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal, redirect: 'manual' })),
      config: env,
      dispatch: { send: (target) => sendForgeDispatch(env, target, this.core.now()), defer: (work) => ctx.waitUntil(work) },
      adminKeys: { list: () => parseAdminKeys(env.BATON_ADMIN_KEYS ?? '') },
      accessIdentities: { read: () => env.ACCESS_IDENTITIES ?? '' },
      boardProjection: standardBoardProjection,
    });
    this.admit = tenantAdmission(this.core.store, TENANT_ID);
    // The object refuses to serve until every migration is applied (§3), and keeps one alarm.
    ctx.blockConcurrencyWhile(async () => {
      prepareTenantStore(store, () => this.core.migrate());
      await this.core.start();
    });
  }

  async fetch(req: Request): Promise<Response> {
    const admission = this.admit(req);
    if (admission instanceof Response) return admission;
    // An alarm that fired before the handshake may have left no next tick.
    if (admission === 'new') await this.core.keepAlarm();
    return this.core.fetch(req);
  }

  alarm(): Promise<void> {
    return admitTenantAlarm(this.core.store) ? this.core.alarm() : Promise.resolve();
  }
}
