import { DEFAULT_FORGE, FORGE_SHAPES } from './forges';
// webhook.ts — GitHub App deliveries trigger repository syncs (BATON_SPEC §7.1 R-BTN-73, §10.1;
// R3-1247). A delivery is only a trigger: the sync still computes everything from git. A push
// delivery is also recorded (`push_deliveries`, B-126): its immutable pusher and the commits it
// brought, for §4.4's ticket provenance (R-BTN-194).
//
// The front verifies `X-Hub-Signature-256` with BATON_GITHUB_WEBHOOK_SECRET before anything else
// is read, then `pickDelivery` — the only code that touches a payload — returns exactly the
// fields R-BTN-73 lists, and only those reach the core. The core drops a repeated delivery id
// and the feedback of Baton's own work, maps the delivery's repository to the registered
// repositories whose tickets name it, and dispatches their syncs at most once per repository
// per 30 seconds, plus one trailing dispatch when a window that suppressed a delivery closes.
import { BatonError } from './http';
import { equalBytes, readCapped } from './auth';
import { GIT_REPO, MAX_WEBHOOK_PUSHER } from './validate';
import type { ForgeNotification } from './forgeNotify';
import { BATON_WAITS } from './blocks';
import { awaitingSnapshotSql } from './tickets';
import type { Store } from './ports';

/** The events the App subscribes to (R-BTN-73; `check_suite` dropped after the sixth review). */
export const WEBHOOK_EVENTS = ['push', 'pull_request', 'pull_request_review', 'issue_comment', 'workflow_run'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
/** R-BTN-73: a delivery's body is at most 26,214,400 bytes (25 MiB, above the largest GitHub
 *  sends) on either route — `/v1/github/webhook` and `/v1/forges/{repository}/notify` — and one
 *  larger is `too-large` before any digest is computed. */
export const MAX_DELIVERY = 26_214_400;
export const DISPATCH_WINDOW_MS = 30_000;
export const DELIVERY_TTL_MS = 24 * 3_600_000;
/** R-BTN-94: the interval between sync backstop dispatches. */
export const SYNC_STALE_MS = 10 * 60_000;
/** The mirror's commit identity (§12): its pushes are Baton's own work. */
export const MIRROR_EMAIL = 'baton-mirror@immediately.run';

export function isMirrorPush(d: Pick<Delivery, 'event' | 'pusher' | 'author_email'>, mirrorPusher: string | null): boolean {
  return d.event === 'push' && !!mirrorPusher && d.pusher === mirrorPusher && d.author_email === MIRROR_EMAIL;
}

/** A send's stamp. */
const STAMP_UPSERT = `INSERT INTO webhook_syncs (repository_id, last_dispatch_at) VALUES (?, ?)
  ON CONFLICT (repository_id) DO UPDATE SET last_dispatch_at = excluded.last_dispatch_at`;
/** The backstop's stamp, by repository. */
const STAMP_UPDATE = 'UPDATE webhook_syncs SET last_dispatch_at = ? WHERE repository_id = ?';

/** What the core may know of a delivery: R-BTN-73's fields, and nothing more. */
export interface Delivery {
  event: WebhookEvent;
  id: string;
  repository: string;
  repository_id?: string;
  /** `workflow_run.path`, for a workflow_run. */
  workflow_path?: string;
  /** `pull_request.merged`, for a pull_request (B-89: a merge moved the default branch). */
  merged?: boolean;
  /** `pusher.name` and `head_commit.author.email`, for a push (the email null when the push
   *  has no head commit, as a branch deletion has none). */
  pusher?: string;
  author_email?: string | null;
  /** B-126 (R-BTN-194): a push's own record — the immutable pusher and the commits it brought,
   * each with its changed paths — read only when every field of it parses; a push past the
   * bounds is remembered `truncated` with no paths, and a shape that does not parse leaves the
   * delivery unrecorded. Either way what it changed reads as `pusher-unknown` (§4.4) while the
   * delivery still triggers its syncs. */
  push?: PushDelivery;
}

/** A push delivery's recorded half (B-126, R-BTN-73): `sender.id` is the pusher — immutable,
 *  unlike `pusher.name` or the commit author, which anyone sets; `before`/`after` chain the
 *  deliveries into the range a board post accepts; each commit carries its changed paths, kind
 *  undistinguished (a file is changed as much by a removal as by an addition). */
export interface PushDelivery {
  sender_id: number | null;
  sender_login?: string;
  /** `refs/heads/<branch>`; only branch pushes are recorded. */
  ref: string;
  before: string;
  after: string;
  commits: { sha: string; paths: string[] }[];
  /** The recorded paths do not account for the whole head transition. */
  truncated?: boolean;
}

// Bounds on the fields forwarded in X-Baton-Webhook: generous for what GitHub sends, small
// enough that a hostile value cannot bloat the header or the stored row.
export const DELIVERY_ID = /^[A-Za-z0-9-]{1,64}$/; // a GUID
const MAX_WORKFLOW_PATH = 300;
export const MAX_EMAIL = 320; // RFC 5321's limit
const enc = new TextEncoder();

// B-126: a push's recorded half is bounded by what the header and the row can carry — commits
// and paths per delivery (GitHub sends a list already short of the pushes that would overflow
// it; whatever exceeds the bounds is remembered as unrecordable, not silently cut short).
export const PUSH_COMMITS_MAX = 30;
export const PUSH_PATHS_MAX = 600;
const SHA40 = /^[0-9a-f]{40}$/;
const REF = /^refs\/heads\/[^\s~^:?*[\\]{1,180}$/;
const MAX_PATH = 300;
const MAX_LOGIN = 100;

/** `X-Hub-Signature-256` of `body` under `secret`: `sha256=` and the HMAC's hex. */
export async function deliverySignature(secret: string, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, body as Uint8Array<ArrayBuffer>));
  return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The delivery's body, once its signature is the App's — before a byte of it is parsed. An
 *  unconfigured secret refuses every delivery: nothing unsigned is ever accepted. The size is
 *  judged first (R-BTN-73): a body over the cap is `too-large` on its Content-Length or once
 *  that many bytes are read, so no digest is computed over one. */
export async function verifyDelivery(req: Request, secret: string | undefined, now = Infinity): Promise<{
  body: Uint8Array; rotation?: 'ready' | 'overlap' | 'pending-current' | 'pending-alternate';
  pendingUntil?: number;
}> {
  const body = await readCapped(req, MAX_DELIVERY, 'too-large');
  if (!secret) throw new BatonError('forbidden', 'the GitHub App webhook secret is not configured');
  const presented = req.headers.get('X-Hub-Signature-256') ?? '';
  if (!/^sha256=[0-9a-f]{64}$/.test(presented)) throw new BatonError('unauthenticated', 'X-Hub-Signature-256 is required');
  let candidates = [secret];
  const setting = webhookRotation(secret);
  if (setting === 'invalid') throw new BatonError('forbidden', 'the GitHub App webhook rotation is not configured correctly');
  let pendingUntil: number | undefined;
  if (setting) {
    const { current, alternate, until } = setting;
    if (until === null) {
      pendingUntil = setting.pendingUntil;
      candidates = now < setting.pendingUntil ? [current, alternate] : [alternate];
    } else candidates = now < until ? [current, alternate] : [current];
  }
  for (const [index, candidate] of candidates.entries()) {
    if (!equalBytes(enc.encode(presented), enc.encode(await deliverySignature(candidate, body)))) continue;
    // The rotation probe is a signed, domain-separated ping, never a delivery to forward.
    if (req.headers.get('X-GitHub-Event') === 'ping' && body.length <= 64 &&
        /^baton-rotate-v3:[0-9a-f]{32}$/.test(new TextDecoder().decode(body))) {
      // An expired stage still needs repair, not another rotation.
      return { body, pendingUntil, rotation: pendingUntil !== undefined ?
        (candidates.length === 2 && index === 0 ? 'pending-current' : 'pending-alternate') :
        candidates.length === 2 ? 'overlap' : 'ready' };
    }
    return { body };
  }
  throw new BatonError('unauthenticated', 'the delivery signature does not verify');
}

export async function verifyDeliveryHmac(headers: Headers, body: Uint8Array, secret: string, header: 'X-Hub-Signature-256' | 'X-Gitea-Signature'): Promise<void> {
  const raw = headers.get(header) ?? '';
  const presented = header === 'X-Gitea-Signature' ? `sha256=${raw}` : raw;
  if (!/^sha256=[0-9a-f]{64}$/.test(presented)) throw new BatonError('unauthenticated', `${header} is required`);
  const want = await deliverySignature(secret, body);
  if (!equalBytes(enc.encode(presented), enc.encode(want))) throw new BatonError('unauthenticated', 'the delivery signature does not verify');
}

const ROTATION_PREFIX = 'baton-rotation-v1:';

/** R-BTN-136: legacy stages had no deadline. The age is unknown, so retire the old verifier. */
export function webhookRotation(secret?: string):
  { current: string; alternate: string } & ({ until: number; pendingUntil?: never } | { until: null; pendingUntil: number }) | 'invalid' | null {
  if (!secret?.startsWith(ROTATION_PREFIX)) return null;
  try {
    const { current, alternate, until, pendingUntil } = JSON.parse(secret.slice(ROTATION_PREFIX.length));
    if (typeof current !== 'string' || !current || typeof alternate !== 'string' || !alternate || current === alternate) return 'invalid';
    if (until === null && (pendingUntil === undefined || Number.isSafeInteger(pendingUntil))) {
      return { current, alternate, until, pendingUntil: pendingUntil ?? 0 };
    }
    if (Number.isSafeInteger(until)) return { current, alternate, until };
  } catch { /* malformed binding */ }
  return 'invalid';
}

/** A string at `v`, or undefined. */
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
/** `o[k]` when `o` is an object (never an array), else undefined — one read per call. */
export const at = (o: unknown, k: string): unknown => (o !== null && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>)[k] : undefined);
export const numericForgeId = (v: unknown): string | undefined => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : undefined;

/**
 * The one parser: R-BTN-73's fields of a verified delivery, or null for one to drop — an event
 * outside the five, a missing or malformed field. It reads `repository.full_name`, and
 * `workflow_run.path` for a workflow_run, `pusher.name` and `head_commit.author.email` for a
 * push, or `pull_request.merged` for a pull_request (B-89), and touches nothing else in the
 * payload. A push also carries its recorded half for R-BTN-194 (`push`: `sender.id`,
 * `sender.login`, `ref`, `before`, `after` and each commit's `id` with its `added`, `removed`
 * and `modified` paths) when every field of it parses: a shape that does not records nothing,
 * and a push past the bounds a `truncated` record with no paths — either way what it changed
 * reads as `pusher-unknown` (B-126), and the delivery still triggers its syncs.
 */
export function pickDelivery(event: string | null, id: string | null, payload: unknown, source: 'app' | 'repository' = 'app'): Delivery | null {
  if (!event || !(WEBHOOK_EVENTS as readonly string[]).includes(event)) return null;
  if (!id || !DELIVERY_ID.test(id)) return null;
  const repository = str(at(at(payload, 'repository'), 'full_name'));
  if (!repository || !GIT_REPO.test(repository)) return null;
  const repoId = numericForgeId(at(at(payload, 'repository'), 'id'));
  const d: Delivery = { event: event as WebhookEvent, id, repository,
    ...(repoId !== undefined ? { repository_id: repoId } : {}) };
  if (source === 'repository' && !repoId) return null;
  if (event === 'workflow_run') {
    const path = str(at(at(payload, 'workflow_run'), 'path'));
    if (!path || path.length > MAX_WORKFLOW_PATH) return null;
    d.workflow_path = path;
  }
  if (event === 'push') {
    const pusher = str(at(at(payload, 'pusher'), 'name'));
    if (!pusher || pusher.length > MAX_WEBHOOK_PUSHER) return null;
    d.pusher = pusher;
    const head = at(payload, 'head_commit');
    const email = head === null ? null : str(at(at(head, 'author'), 'email'));
    if (email === undefined || (email !== null && email.length > MAX_EMAIL)) return null;
    d.author_email = email;
    // B-126: the recorded half only when it parsed — an undefined assignment would still leave
    // the key present, which the core's own `d.push` read would take for a record.
    const push = source === 'app' ? pickPush(payload) : undefined;
    if (push !== undefined) d.push = push;
  }
  if (event === 'pull_request') {
    // B-89: a merge moves the default branch, and a push delivery for that merge is not
    // guaranteed on time — the merge itself is the event the board follows. `merged` is
    // documented as a boolean or null (null for a pull request that never merged), and absent
    // from a delivery older than the field: null and absent both mean no merge, and any other
    // shape drops the delivery (round 4, nit 4).
    const pr = at(payload, 'pull_request');
    const merged = at(pr, 'merged');
    if (merged !== undefined && merged !== null && typeof merged !== 'boolean') return null;
    d.merged = merged === true;
  }
  return d;
}

/** A push's recorded half (B-126, R-BTN-194): undefined when the payload carries none of it (a
 *  delivery older than the App's push payload, a branch deletion's zero shas) — the range then
 *  has no record and reads as `pusher-unknown`; `{truncated}` when the push is past the bounds. */
function pickPush(payload: unknown): PushDelivery | undefined {
  const ref = str(at(payload, 'ref'));
  const before = str(at(payload, 'before'));
  const after = str(at(payload, 'after'));
  // A branch deletion's zero shas move nothing a board follows; a tag push is no branch.
  if (ref === undefined || before === undefined || after === undefined) return undefined;
  if (!SHA40.test(after) || /^0+$/.test(after) || !SHA40.test(before) || !REF.test(ref)) return undefined;
  const sender = at(payload, 'sender');
  const rawId = at(sender, 'id');
  const login = str(at(sender, 'login'));
  if (rawId !== undefined && rawId !== null && !(typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0)) return undefined;
  if (login !== undefined && (login.length === 0 || login.length > MAX_LOGIN)) return undefined;
  const senderId = typeof rawId === 'number' ? rawId : null;
  const commits = at(payload, 'commits');
  if (commits !== undefined && !Array.isArray(commits)) return undefined;
  const base = { sender_id: senderId, ...(login ? { sender_login: login } : {}), ref, before, after };
  if (!Array.isArray(commits) || commits.length > PUSH_COMMITS_MAX) return { ...base, commits: [], truncated: true };
  // A force push can discard changes not represented by the paths of the new commits.
  let incomplete = at(payload, 'forced') !== false;
  const out: { sha: string; paths: string[] }[] = [];
  let paths = 0;
  for (const c of commits) {
    const sha = str(at(c, 'id'));
    if (!sha || !SHA40.test(sha)) return undefined;
    const list: string[] = [];
    for (const key of ['added', 'removed', 'modified'] as const) {
      const v = at(c, key);
      if (v === undefined || v === null) { incomplete = true; continue; }
      if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.length > 0 && x.length <= MAX_PATH)) return undefined;
      list.push(...v as string[]);
    }
    paths += list.length;
    if (paths > PUSH_PATHS_MAX) return { ...base, commits: [], truncated: true };
    out.push({ sha, paths: [...new Set(list)] });
  }
  return { ...base, commits: out, ...(incomplete || !out.some((c) => c.sha === after) ? { truncated: true } : {}) };
}

interface Registered { id: string; github: string; sync_workflow: string; mirror_workflow: string | null; mirror_pusher: string | null; forge_repo_id: string | null }

function namesHome(d: Delivery, r: Pick<Registered, 'github' | 'forge_repo_id'>): boolean {
  return r.forge_repo_id != null ? d.repository_id === r.forge_repo_id : d.repository.toLowerCase() === r.github.toLowerCase();
}

// Match by HTTPS authority, including for stored code_repos that spell out :443.
const httpsAuthority = (host: string) => URL.parse(`https://${host}`)?.host;

/** What the core does with a delivery. */
export type DeliveryOutcome =
  | { outcome: 'duplicate' }
  | { outcome: 'own-work' }
  | { outcome: 'not-a-merge' }
  | { outcome: 'dispatched'; now: string[]; trailing: string[] };

export class Webhooks {
  constructor(private readonly c: { store: Store; now: () => number; /** B-134: the forge
   *  cross-check — a push by a named runner pusher to a repository no open claim covers (rule
   *  3's reading of still holding, as `openScopes` reads it) raises `unclaimed-write`. */
    scope: { pushDelivery(d: Delivery): void }; want: (repository: string) => void }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec(q, ...p).toArray() as T[];
  }

  private rememberDelivery(id: string, now: number): boolean {
    this.c.store.exec('DELETE FROM webhook_deliveries WHERE received_at < ?', now - DELIVERY_TTL_MS);
    if (this.rows('SELECT 1 FROM webhook_deliveries WHERE delivery_id = ?', id).length) return false;
    this.c.store.exec('INSERT INTO webhook_deliveries (delivery_id, received_at) VALUES (?, ?)', id, now);
    return true;
  }

  /** R-BTN-95 (S-BTN-56): a verified source can want only the home named in the route. */
  receiveNotification(repository: string, { forge, host, delivery: d }: ForgeNotification): void {
    const r = this.rows<Registered & { forge: string; web_base: string; legacy_webhook_path: number }>(
      `SELECT github, forge, forge_repo_id, web_base, mirror_pusher, sync_workflow, mirror_workflow, legacy_webhook_path
       FROM repositories WHERE id = ? AND retired_at IS NULL AND web_base IS NOT NULL`, repository)[0];
    if (!r) return;
    const homeHost = new URL(r.web_base).host;
    const sourceHost = host === null ? homeHost : httpsAuthority(host);
    if (!sourceHost) return;
    const homeOrigin = forge === r.forge && sourceHost === homeHost;
    if (host === null && !homeOrigin) return;
    const home = homeOrigin && (r.forge_repo_id !== null || r.legacy_webhook_path === 1) && namesHome(d, r);
    if (!home && !this.rows<{ host: string }>(`SELECT host FROM code_repos WHERE repository_id = ? AND forge = ? AND repo_id = ?`,
      repository, forge, d.repository_id).some((entry) => httpsAuthority(entry.host) === sourceHost)) return;
    // Namespace receipts by route and source; forge hosts can issue the same delivery id.
    if (!this.rememberDelivery(JSON.stringify([repository, forge, sourceHost, d.id]), this.c.now())) return;
    if ((homeOrigin && isMirrorPush(d, r.mirror_pusher)) || (home && this.ownWorkflow(d, r))) return;
    if (forge === 'github' && d.event === 'pull_request' && d.merged !== true) return;
    this.c.want(repository);
  }

  /** R-BTN-73, in one transaction: drop a repeat and Baton's own feedback, then for each
   *  repository whose tickets name the delivery's, dispatch now or mark the window's trailing
   *  dispatch. Returns which repositories' syncs to dispatch now and which wait for a trailing
   *  one; the caller sends the first after the response. A `pull_request` that was not a merge
   *  (B-89) marks itself and dispatches nothing. */
  receive(d: Delivery): DeliveryOutcome {
    const now = this.c.now();
    if (!this.rememberDelivery(d.id, now)) return { outcome: 'duplicate' };
    // B-126 (R-BTN-194): the push's own record, kept for the 24 hours a sync needs to accept the
    // head it moved — before anything drops the delivery as a duplicate of Baton's own work: a
    // mirror push moves the default branch too, and its pusher is recorded like any other.
    if (d.push) {
      this.c.store.exec('DELETE FROM push_deliveries WHERE received_at < ?', now - DELIVERY_TTL_MS);
      this.c.store.exec(
        `INSERT INTO push_deliveries (delivery_id, repository, ref, before_sha, after_sha, sender_id, sender_login, commits_json, truncated, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (delivery_id) DO UPDATE SET sender_id = excluded.sender_id, sender_login = excluded.sender_login,
           commits_json = excluded.commits_json, truncated = excluded.truncated, received_at = excluded.received_at`,
        d.id, d.repository.toLowerCase(), d.push.ref, d.push.before, d.push.after, d.push.sender_id, d.push.sender_login ?? null,
        JSON.stringify(d.push.commits), d.push.truncated ? 1 : 0, now);
    }
    const full = d.repository.toLowerCase();
    // The App serves github.com repositories alone (R-BTN-92, round 1 of R3-1262).
    const registered = this.rows<Registered>(`SELECT id, github, forge_repo_id, mirror_pusher, sync_workflow, mirror_workflow FROM repositories
       WHERE retired_at IS NULL AND forge = ? AND lower(web_base) = ? || '/' || lower(github)`, DEFAULT_FORGE, FORGE_SHAPES[DEFAULT_FORGE].defaultOrigin);
    if (registered.some((r) => namesHome(d, r) && (this.ownWorkflow(d, r) || isMirrorPush(d, r.mirror_pusher)))) return { outcome: 'own-work' };
    // B-134's control: every push delivery — a duplicate was dropped above, Baton's own work
    // just before — is cross-checked against the claims open now, whatever repositories the
    // delivery's want ends up dispatching.
    this.c.scope.pushDelivery(d);
    // B-89: a merge is the trigger; a pull_request the App sends for an opened, synchronised or
    // closed-without-merging PR moves the default branch nowhere, so the board owes nothing.
    if (d.event === 'pull_request' && d.merged !== true) return { outcome: 'not-a-merge' };
    const targets = this.targets(d, full, registered);
    const nowDue: string[] = [];
    const trailing: string[] = [];
    for (const repository of targets) {
      this.c.want(repository);
      const decision = this.queueSync(repository);
      if (decision === 'now') this.stamp([repository], now);
      // A non-webhook producer may have opened the window first. Enrol this repository
      // in the backstop even if its trailing hint ends up answered by a pull.
      if (decision === 'trailing') this.c.store.exec(`INSERT INTO webhook_syncs (repository_id, last_dispatch_at)
        SELECT repository_id, last_dispatch_at FROM webhook_dispatch WHERE repository_id = ? ON CONFLICT DO NOTHING`, repository);
      if (decision) (decision === 'now' ? nowDue : trailing).push(repository);
    }
    return { outcome: 'dispatched', now: nowDue, trailing };
  }

  /** R-BTN-94: all sync producers share the same persisted window. Call in the want's transaction. */
  queueSync(repository: string): 'now' | 'trailing' | null {
    if (!this.rows(`SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL AND dispatch IS NOT NULL`, repository).length) return null;
    const now = this.c.now();
    const row = this.rows<{ last_dispatch_at: number }>('SELECT last_dispatch_at FROM webhook_dispatch WHERE repository_id = ?', repository)[0];
    if (!row || now - row.last_dispatch_at >= DISPATCH_WINDOW_MS) {
      this.c.store.exec(`INSERT INTO webhook_dispatch (repository_id, last_dispatch_at, trailing_at) VALUES (?, ?, NULL)
        ON CONFLICT (repository_id) DO UPDATE SET last_dispatch_at = excluded.last_dispatch_at, trailing_at = NULL`, repository, now);
      this.c.store.exec(STAMP_UPDATE, now, repository);
      return 'now';
    }
    this.c.store.exec('UPDATE webhook_dispatch SET trailing_at = ? WHERE repository_id = ? AND trailing_at IS NULL', row.last_dispatch_at + DISPATCH_WINDOW_MS, repository);
    return 'trailing';
  }

  /** B-89: the path's own clock for each repository it sends this delivery's sync to — the row
   *  `dueSync` reads. A push that sends `baton`'s sync and a `docs` delivery that sends `docs`'
   *  each stamp their own (round 4, blocking 2). */
  private stamp(repositories: string[], now: number): void {
    for (const id of repositories) this.c.store.exec(STAMP_UPSERT, id, now);
  }

  /** R-BTN-94: both alarm reads use the same deadlines. Only a forge delivery enrols a
   * repository in the original stamp-only backstop (whose comparison is strict). */
  private syncDeadlines<T>(through: number, select: string, ...params: unknown[]): T[] {
    return this.rows<T>(`WITH candidates AS (
      SELECT r.id AS repository_id, s.last_dispatch_at AS enrolled_at,
        COALESCE(h.last_posted_at, r.sync_wanted_at, 0) AS posted_at, COALESCE(d.last_dispatch_at, 0) AS sent_at
      FROM repositories r INDEXED BY repositories_sync_targets
      LEFT JOIN webhook_syncs s ON s.repository_id = r.id
      LEFT JOIN webhook_dispatch d ON d.repository_id = r.id
      LEFT JOIN board_head h ON h.repository_id = r.id
      WHERE r.retired_at IS NULL AND r.dispatch IS NOT NULL AND (
        s.repository_id IS NOT NULL OR (COALESCE(h.last_posted_at, r.sync_wanted_at, 0) <= ?
          AND COALESCE(d.last_dispatch_at, 0) <= ? AND (r.sync_wanted_at IS NOT NULL OR EXISTS (
          SELECT 1 FROM ticket_next_legs n INDEXED BY next_legs_sync_wait
          CROSS JOIN ticket_stations p ON p.ticket_id = n.ticket_id AND p.next_leg = n.leg
          WHERE n.state = 'waiting' AND n.ticket_id >= r.id || ':' AND n.ticket_id < r.id || ';'
            AND COALESCE(n.waiting_on, '') NOT IN (SELECT value FROM json_each(?))
            AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = n.ticket_id AND c.status = 'active')
        ) OR EXISTS (
          SELECT 1 FROM claims e INDEXED BY claims_end_observation
          CROSS JOIN tickets t ON t.id = e.ticket_id
          CROSS JOIN ticket_stations p ON p.ticket_id = t.id
          CROSS JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = p.next_leg
          WHERE e.end_observation >= COALESCE(h.observation, 0) AND t.repository_id = r.id AND n.state = 'ready'
            AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active')
            AND ${awaitingSnapshotSql('t.id', 't.repository_id')}
        )))
      )
    ), deadlines AS (
      SELECT repository_id, enrolled_at IS NOT NULL AS enrolled, CASE WHEN enrolled_at IS NOT NULL
        THEN enrolled_at + ? + 1 ELSE (CASE WHEN posted_at > sent_at THEN posted_at ELSE sent_at END) + ? END AS at
      FROM candidates
    ) ${select}`, through - SYNC_STALE_MS, through - SYNC_STALE_MS, JSON.stringify(BATON_WAITS), SYNC_STALE_MS, SYNC_STALE_MS, ...params);
  }

  /** Stamp the shared dispatch window before the host sends, so failures retain the deadline. */
  dueSync(through: number): { dispatches: string[]; next: number | null } {
    const now = this.c.now();
    const deadlines = this.syncDeadlines<{ repository_id: string; at: number; enrolled: number }>(through,
      'SELECT repository_id, at, enrolled FROM deadlines ORDER BY repository_id');
    const dispatches: string[] = [];
    let next = Infinity;
    for (const { repository_id: id, at, enrolled } of deadlines) {
      if (at > now) {
        next = Math.min(next, at);
        continue;
      }
      this.c.want(id);
      const decision = this.queueSync(id);
      this.c.store.exec(STAMP_UPDATE, now, id);
      if (decision === 'now') dispatches.push(id);
      next = Math.min(next, now + SYNC_STALE_MS + enrolled);
    }
    return { dispatches, next: Number.isFinite(next) ? next : null };
  }

  /** Wake at the earliest deadline, not at the next periodic tick. */
  nextDue(): number | null {
    return this.syncDeadlines<{ at: number | null }>(Number.MAX_SAFE_INTEGER,
      'SELECT min(at) AS at FROM deadlines')[0]?.at ?? null;
  }

  /** A delivery changes only the enrolled deadlines; avoid reading the board on this hot path. */
  nextEnrolledDue(): number | null {
    const at = this.rows<{ at: number | null }>(`SELECT min(s.last_dispatch_at) AS at FROM webhook_syncs s
      JOIN repositories r ON r.id = s.repository_id AND r.retired_at IS NULL AND r.dispatch IS NOT NULL`)[0]?.at;
    return at == null ? null : at + SYNC_STALE_MS + 1;
  }

  private ownWorkflow(d: Delivery, r: Pick<Registered, 'sync_workflow' | 'mirror_workflow'>): boolean {
    return d.event === 'workflow_run' && (d.workflow_path === r.sync_workflow || d.workflow_path === r.mirror_workflow);
  }

  /** The registered repositories whose tickets name `full` — their home, or their `repos:`:
   *  owner/name once the sync resolves them, and meanwhile docs' interim short names, read as
   *  that name under the home repository's own owner — so another owner's repository of the
   *  same name names nothing (round 1, 1-B-1). */
  private targets(d: Delivery, full: string, registered: Registered[]): string[] {
    const slash = full.indexOf('/');
    const owner = full.slice(0, slash);
    const name = full.slice(slash + 1);
    const out = new Set(registered.filter((r) => {
      const home = r.github.toLowerCase();
      if (namesHome(d, r)) return true;
      if (home === full) return false;
      const short = !name.includes('/') && home.startsWith(`${owner}/`) ? name : full;
      return this.rows(`SELECT 1 FROM ticket_repositories INDEXED BY ticket_repositories_reverse
        WHERE repository_key IN (?, ?) AND repository_id = ? LIMIT 1`, full, short, r.id).length > 0;
    }).map((r) => r.id));
    if (d.repository_id !== undefined) {
      for (const r of this.rows<{ repository_id: string }>(`SELECT c.repository_id FROM code_repos c
        JOIN repositories r ON r.id = c.repository_id AND r.retired_at IS NULL
        WHERE c.forge = 'github' AND c.host = 'github.com' AND c.repo_id = ?`, d.repository_id)) out.add(r.repository_id);
    }
    return [...out].sort();
  }

  /** Clear due trailing hints and return only those a post has not answered. */
  dueTrailing(): string[] {
    const now = this.c.now();
    // A repository retired inside its window owes nothing (round 1, 1-B-5).
    this.c.store.exec(`UPDATE webhook_dispatch SET trailing_at = NULL WHERE trailing_at IS NOT NULL
                       AND EXISTS (SELECT 1 FROM repositories r WHERE r.id = webhook_dispatch.repository_id
                         AND (r.retired_at IS NOT NULL OR r.dispatch IS NULL))`);
    const due = this.rows<{ id: string; wanted: number; enrolled: number }>(`SELECT r.id,
      r.sync_wanted_at IS NOT NULL AS wanted, s.repository_id IS NOT NULL AS enrolled
      FROM webhook_dispatch d JOIN repositories r ON r.id = d.repository_id
      LEFT JOIN webhook_syncs s ON s.repository_id = r.id
      WHERE d.trailing_at IS NOT NULL AND d.trailing_at <= ? ORDER BY r.id`, now);
    const dispatches: string[] = [];
    for (const { id, wanted, enrolled } of due) {
      // Preserve the legacy enrolled clock. For other repositories, only attempts count.
      if (wanted || enrolled) {
        this.c.store.exec('UPDATE webhook_dispatch SET last_dispatch_at = ?, trailing_at = NULL WHERE repository_id = ?', now, id);
        if (enrolled) this.c.store.exec(STAMP_UPDATE, now, id);
      } else {
        this.c.store.exec('UPDATE webhook_dispatch SET trailing_at = NULL WHERE repository_id = ?', id);
      }
      if (wanted) dispatches.push(id);
    }
    return dispatches;
  }

  /** The earliest trailing dispatch still to come, for the alarm to fire at. */
  nextTrailing(): number | null {
    return this.rows<{ at: number | null }>('SELECT min(trailing_at) AS at FROM webhook_dispatch WHERE trailing_at IS NOT NULL')[0]?.at ?? null;
  }
}
