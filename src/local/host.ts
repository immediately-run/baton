// host.ts — Baton as a local Node process (BATON_SPEC §3a R-BTN-55): the core over `node:sqlite`,
// every request and alarm tick through one queue, a timer as the alarm, and the same front as
// the Worker. For development and CI, using the same core as the Worker.
import { BatonCore } from '../core/baton';
import { front, frontResponse } from '../core/front';
import { sendForgeDispatch } from '../core/dispatch';
import type { AccessIdentities, AdminKeys, Config, EventArchive, Scheduler, Store } from '../core/ports';
import { standardBoardProjection } from '../defaults/board-projection';
import { RequestQueue } from './queue';
import { Occurrences, occurrenceSchema } from '../core/occurrences';
import { openStore } from './store';
import { json } from '../core/http';
import { acceptTenant, admitTenantAlarm, foreignHost, forTenant, prepareTenantStore, servesHost, TENANT_ID } from '../shell/tenant';

export interface LocalOptions {
  store: Store;
  ingestPath?: string;
  config: Config;
  archiveEvents?: EventArchive;
  adminKeys?: AdminKeys;
  accessIdentities?: AccessIdentities;
  webhookSecret?: () => string | undefined;
  /** R3-1236's local `workerd` runner; until it lands, tests inject a fake. */
  /** `timer` fires the alarm by the clock; `manual` only records it (a test ticks it). */
  alarm?: 'timer' | 'manual';
}

/** The alarm as a timer (§3): one pending fire at the instant the core last set, run through
 *  the queue like a request. */
class TimerScheduler implements Scheduler {
  private at: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly clock: () => number, private readonly fire: (() => void) | null) {}
  async get() {
    return this.at;
  }
  async set(at: number) {
    this.at = at;
    if (!this.fire) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.at = null;
      this.timer = null;
      this.fire!();
    }, Math.max(0, at - this.clock()));
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export class LocalHost {
  readonly core: BatonCore;
  readonly queue = new RequestQueue();
  private readonly scheduler: TimerScheduler;
  private readonly deferred = new Set<Promise<unknown>>();
  private readonly ingest: ReturnType<typeof openStore>;
  private readonly ingestQueue = new RequestQueue();
  private stopping?: Promise<void>;

  constructor(private readonly opts: LocalOptions) {
    this.ingest = openStore(opts.ingestPath ?? ':memory:');
    this.ingest.store.script(occurrenceSchema);
    const fire = opts.alarm === 'manual' ? null : () => {
      this.tick().catch((e) => console.error('baton: alarm failed', e));
    };
    this.scheduler = new TimerScheduler(() => this.core.now(), fire);
    this.core = new BatonCore({
      store: opts.store,
      occurrencePost: (repository, reporter, req, now) => this.ingestQueue.run(() =>
        new Occurrences(this.ingest.store, () => now).post(repository, reporter, req)),
      occurrenceList: (repository, now) => this.ingestQueue.run(() => json({ issues: new Occurrences(this.ingest.store, () => now).list(repository) })),
      scheduler: this.scheduler,
      config: opts.config,
      webhookSecret: opts.webhookSecret,
      archiveEvents: opts.archiveEvents,
      dispatch: {
        send: (target) => sendForgeDispatch(opts.config, target, this.core.now()),
        defer: (work) => {
          const p = work.catch(() => {}).finally(() => this.deferred.delete(p));
          this.deferred.add(p);
        },
      },
      adminKeys: opts.adminKeys ?? { list: () => [] },
      accessIdentities: opts.accessIdentities,
      boardProjection: standardBoardProjection,
      gate: { outside: (work) => this.queue.outside(work) },
    });
  }

  /** Migrations and the first alarm, before any request (§3). */
  start(): Promise<void> {
    return this.queue.run(async () => {
      prepareTenantStore(this.opts.store, () => this.core.migrate());
      await this.core.start();
    });
  }

  refuseHost(pathname: string): Response {
    return foreignHost(pathname, this.opts.config);
  }

  preFrontResponse(pathname: string, response: Response): Response {
    return frontResponse(pathname, this.opts.config, response);
  }

  /** A request from outside, answered as the Worker answers it. */
  async handle(req: Request): Promise<Response> {
    if (!servesHost(req, this.opts.config.BATON_ORIGIN)) {
      if (req.body && !req.bodyUsed) req.body.cancel().catch(() => {});
      return this.refuseHost(new URL(req.url).pathname);
    }
    const config = this.opts.webhookSecret && new URL(req.url).pathname === '/v1/github/webhook'
      ? { ...this.opts.config, BATON_GITHUB_WEBHOOK_SECRET: this.opts.webhookSecret() } : this.opts.config;
    return front(req, config, (r) => this.receive(forTenant(r, TENANT_ID)),
      async () => (await this.core.admin.adminFingerprints()).size > 0);
  }

  /** Receive the shell's internal request in its turn, before dispatch to core. */
  private receive(req: Request): Promise<Response> {
    return this.queue.run(async () => {
      const admission = acceptTenant(this.opts.store, req, TENANT_ID);
      if (admission instanceof Response) return admission;
      if (admission === 'new') await this.core.keepAlarm();
      return this.core.fetch(req);
    });
  }

  /** One alarm tick now, in its turn. */
  tick(): Promise<void> {
    // Occurrence retention does not share the coordinator's transaction or queue.
    this.ingestQueue.run(async () => new Occurrences(this.ingest.store, () => this.core.now()).trim()).catch((error) => {
      console.error('baton: occurrence retention failed', error);
    });
    return this.queue.run(async () => {
      if (admitTenantAlarm(this.opts.store)) await this.core.alarm();
    });
  }

  /** Stop the alarm and let started dispatches finish. */
  stop(): Promise<void> {
    this.scheduler.stop();
    return this.stopping ??= Promise.all([...this.deferred]).then(() => this.ingestQueue.run(() => this.ingest.db.close()));
  }
}
