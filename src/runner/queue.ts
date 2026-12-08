// queue.ts — a runner's local work queue (BATON_SPEC §8.3 R-BTN-202, B-248): one JSON file per
// home checkout under the runner's cache directory, mode 0600, shared by every runner session on
// that home and by `baton queue`, the host user's command. It holds:
//   - `orders`: what the host's user asked for (`baton queue add`), oldest first — tried before
//     Baton's own choice while Baton answers (an ordinary claim, every gate), and started without
//     a claim only while Baton is unreachable;
//   - `control_required`: whether the last claim answer said the repository requires
//     owner-signed control (B-127) — an offline order runs only where it said not;
//   - `worked`: legs run under an order while Baton was unreachable, whose results wait to be
//     reported through an ordinary claim when Baton answers again.
// A leg never reaches this file: it lives on the runner's host, outside every leg session.
// Every change is read-modify-write through a temporary file and a rename, so a `baton queue
// add` racing a runner's write loses nothing but, at worst, one of two simultaneous changes.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { batonNow } from '../shared/baton.mjs';
import { checkoutInForce } from '../defaults/profiles';

/** An order the host's user gave: a ticket, and the leg to run when Baton cannot be asked. */
export interface LocalOrder {
  ticket_id: string;
  leg: string | null;
  /** `user@host` — the provenance the report carries (R-BTN-202). */
  by: string;
  added_at: string;
}

/** A leg run under an order while Baton was unreachable, its result kept for the report. */
export interface WorkedLeg {
  ticket_id: string;
  leg: string;
  /** The station the leg left. */
  at: string;
  /** The leg script's validated-later result, as `run` returned it. */
  result: unknown;
  /** What its `close` returned: the evidence commit, null for none. */
  closed: string | null;
  by: string;
  ran_at: string;
}

export interface QueueData {
  orders: LocalOrder[];
  control_required: boolean | null;
  worked: WorkedLeg[];
}

const empty = (): QueueData => ({ orders: [], control_required: null, worked: [] });

function replaceJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** `<repository>:<id>` — the qualified ticket id Baton's claims name. */
export const QUALIFIED_ID = /^[a-z0-9][a-z0-9-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LEG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The queue file of one home checkout, under the runner's cache directory. */
export function queuePath(cacheDir: string, home: string): string {
  return join(cacheDir, 'queue', `${createHash('sha1').update(resolve(home)).digest('hex').slice(0, 12)}.json`);
}

/** Who gives an order: the host's OS user at the host, the shape R-BTN-202's provenance takes. */
export function orderGiver(): string {
  const user = (() => { try { return userInfo().username; } catch { return process.env.USER ?? 'unknown'; } })();
  return `${user}@${hostname()}`.replace(/[^A-Za-z0-9._@+-]/g, '-').slice(0, 128);
}

export class LocalQueue {
  constructor(readonly path: string) {}

  read(): QueueData {
    if (!existsSync(this.path)) return empty();
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<QueueData>;
      return {
        orders: Array.isArray(raw.orders) ? raw.orders : [],
        control_required: typeof raw.control_required === 'boolean' ? raw.control_required : null,
        worked: Array.isArray(raw.worked) ? raw.worked : [],
      };
    } catch {
      return empty();
    }
  }

  /** Read, change and write back — the one way the file changes. */
  update<T>(f: (q: QueueData) => T): T {
    const q = this.read();
    const out = f(q);
    replaceJson(this.path, q);
    return out;
  }

  /** `baton queue add`: an order at the back, or the existing order for the ticket replaced. */
  add(ticketId: string, leg: string | null, by: string, now: number): LocalOrder {
    if (!QUALIFIED_ID.test(ticketId)) throw new Error(`${ticketId}: a ticket is <repository>:<id>, e.g. baton:B-248`);
    if (leg != null && !LEG.test(leg)) throw new Error(`${leg}: not a leg name`);
    const order: LocalOrder = { ticket_id: ticketId, leg, by, added_at: new Date(now).toISOString() };
    this.update((q) => {
      q.orders = [...q.orders.filter((o) => o.ticket_id !== ticketId), order];
    });
    return order;
  }

  /** `baton queue remove`: the ticket's order and any unreported offline result. */
  remove(ticketId: string): boolean {
    return this.update((q) => {
      const before = q.orders.length + q.worked.length;
      q.orders = q.orders.filter((o) => o.ticket_id !== ticketId);
      q.worked = q.worked.filter((w) => w.ticket_id !== ticketId);
      return q.orders.length + q.worked.length !== before;
    });
  }

  dropOrder(ticketId: string): void {
    this.update((q) => { q.orders = q.orders.filter((o) => o.ticket_id !== ticketId); });
  }

  setControlRequired(required: boolean): void {
    if (this.read().control_required === required) return;
    this.update((q) => { q.control_required = required; });
  }

  // One file per registration: heartbeats must not replace the CLI's work queue
  // or another Baton origin and repository's cached identity.
  private registeredHomeFile(origin: string, repository: string): string {
    const key = createHash('sha256').update(JSON.stringify([origin, repository])).digest('hex');
    return join(`${this.path}.homes`, `${key}.json`);
  }

  registeredHome(origin: string, repository: string): string | null | undefined {
    try {
      const path: unknown = JSON.parse(readFileSync(this.registeredHomeFile(origin, repository), 'utf8'));
      return typeof path === 'string' || path === null ? path : undefined;
    } catch {
      return undefined;
    }
  }

  setRegisteredHome(origin: string, repository: string, path: string | null | undefined): void {
    if (this.registeredHome(origin, repository) === path) return;
    const file = this.registeredHomeFile(origin, repository);
    if (path === undefined) rmSync(file, { force: true });
    else replaceJson(file, path);
  }

  /** An order run offline: the order goes, its result waits for Baton. */
  recordWorked(w: WorkedLeg): void {
    this.update((q) => {
      q.orders = q.orders.filter((o) => o.ticket_id !== w.ticket_id);
      q.worked = [...q.worked.filter((x) => x.ticket_id !== w.ticket_id), w];
    });
  }

  takeWorked(ticketId: string): WorkedLeg | null {
    return this.update((q) => {
      const w = q.worked.find((x) => x.ticket_id === ticketId) ?? null;
      q.worked = q.worked.filter((x) => x.ticket_id !== ticketId);
      return w;
    });
  }
}

export const QUEUE_USAGE = `baton queue add <arena>:<id>[@leg] [--checkout DIR | --profile NAME]
baton queue list [--checkout DIR | --profile NAME]
baton queue remove <arena>:<id> [--checkout DIR | --profile NAME]
  — this host's local work queue for the runners on one checkout (R-BTN-202, B-248). An
  order goes first while Baton answers, through the ordinary claim and every gate; while Baton is
  unreachable the runner starts its @leg without a claim and reports the result when Baton answers again. The
  checkout is the one in force: --checkout, else --profile's, else BATON_CHECKOUT, else the
  current directory (R-BTN-127).`;

/** \`baton queue …\` — the host user's command; it never reaches Baton. */
export function queueMain(argv: string[], cacheDir: string, out: (line: string) => void = (l) => process.stdout.write(`${l}\n`), env: NodeJS.ProcessEnv = process.env): number {
  let checkout: string | undefined;
  let profile: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--checkout') checkout = argv[++i] ?? '';
    else if (argv[i] === '--profile') profile = argv[++i] ?? '';
    else if (argv[i] === '--help' || argv[i] === '-h') { out(QUEUE_USAGE); return 0; }
    else rest.push(argv[i]);
  }
  const [cmd, target] = rest;
  let home: string;
  try {
    home = checkoutInForce({ checkout, profile, env });
  } catch (e) {
    process.stderr.write(`baton: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
  const q = new LocalQueue(queuePath(cacheDir, home));
  try {
    if (cmd === 'add' && target && rest.length === 2) {
      const at = target.lastIndexOf('@');
      const [ticket, leg] = at > 0 ? [target.slice(0, at), target.slice(at + 1)] : [target, null];
      const o = q.add(ticket, leg, orderGiver(), batonNow());
      out(`queued ${o.ticket_id}${o.leg ? `@${o.leg}` : ''} for the runners on ${resolve(home)} (by ${o.by})`);
      return 0;
    }
    if (cmd === 'remove' && target && rest.length === 2) {
      out(q.remove(target) ? `removed ${target}` : `${target} is not queued`);
      return 0;
    }
    if (cmd === 'list' && rest.length === 1) {
      const d = q.read();
      if (!d.orders.length && !d.worked.length) out('the queue is empty');
      for (const o of d.orders) out(`order        ${o.ticket_id}${o.leg ? `@${o.leg}` : ''}  by ${o.by} at ${o.added_at}`);
      for (const w of d.worked) out(`unreported   ${w.ticket_id}@${w.leg} from ${w.at}  ran ${w.ran_at} (order by ${w.by})`);
      return 0;
    }
  } catch (e) {
    process.stderr.write(`baton: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
  process.stderr.write(`${QUEUE_USAGE}\n`);
  return 2;
}
