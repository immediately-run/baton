// runnerApi.ts — the server side of runners (BATON_SPEC §5, §6.8, §6.9, §9, §10.1–10.2, §11;
// R3-1211): registration and heartbeats with credential binding and per-runner secrets,
// activities, transcript pointers, messages, the alarm's share of them, and shadow reports. No
// claim logic lives here (R3-1212): claims are read, and written only by the shadow report,
// whose rows the unique indexes guard. The model tables are gone (B-142): a heartbeat may still
// carry `model_provider_id`, `billing`, `usage` and `rate_limits`, all accepted and ignored,
// and an unavailable provider is a reading (§6.3, R-BTN-76), never a table core keeps.
import { UNSUPPORTED } from './conditions';
import type { BeatAnswer } from '../shared/runner-wire';
import { isRefusalReason, refusalEnvelope } from '../shared/refusals';
import { isClaimLeaseLive, isLive, liveRunnerSql, type Lease } from './runnerLiveness';
import { runnerLatest } from './runnerLatest';
import { BatonError } from './http';
import { groupBy, logEvent } from './db';
import { legacyPathsRetired, requireRunnerKeyPolicy, runnerKeyAllowed, RUNNER_KEY_IDLE_MS } from './runnerKeyPolicy';
import { observeLegacyRunner, observeSuccessor } from './runnerCredentialCutover';
import type { Deprecated } from './deprecated';
import { NONCE_TTL_MS, SIGNATURE_WINDOW_MS, parseSshKey } from './auth';
import { isPullRequestUrl, sessionLinkWhy, transcriptUrl } from './links';
import { ticketRepositories } from './codeRepos';
import { DEFAULT_TRANSCRIPT_REPOS, homeForgePath, repositoryOf, transcriptReposOf } from './registry';
import type { Forge } from './forges';

export { DEFAULT_TRANSCRIPT_REPOS };
import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { compareVersions } from '../shared/versions.mjs';
import {
  REPORT_HORIZON_MS, REPORT_KEYS_MAX, checkAck, checkActivity, checkHeartbeat, checkHeartbeatActivity, checkMessage, checkShadowReport, bad, HOSTNAME, isGrantedKey,
  type ActivityReport, type Heartbeat, HOLDING } from './validate';

import type { Config, Row, SqlValue, Store } from './ports';
import { liveness, nonScheduling } from './stateVersion';
import { REPORT_AGE_FROM, REPORTS_FROM } from './runnerViews';
import { missingProtocolByRunner, protocolStatus } from './protocolDiagnostics';
import { currentController, installGeneration, requireController } from './controllerGenerations';

const CLOSE_GRACE_MS = 10 * 60_000; // §6.9: closing updates are accepted 10 minutes after a claim ends

/** FNV-1a (32-bit), hex: a cheap synchronous change detector. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length}:${h.toString(16)}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Ctx {
  store: Store;
  config: Config;
  now: () => number;
  /** R-BTN-19: a heartbeat's `fenced` report, handed to the claims (R3-1212). */
  fenced: (runnerId: number, incarnation: number, claimId: number) => boolean;
  /** §7.5 R-BTN-90 (B-234): a heartbeat's `leg_finished` for its claim's running run, handed to
   *  the claims — the re-arm and the withdrawal, before this beat delivers its messages. */
  legFinished: (runnerId: number, claimId: number, seq: number) => void;
  /** §11: where the claim is and what git shows of its ticket (R3-1232), from the claims. */
  claimView: (claimId: number, includeRun?: boolean) => Record<string, unknown>;
  /** R-BTN-67: the owner bars in force on the credential's repositories, for the heartbeat's `bars`. */
  bars: (now: number, credentialId: string) => unknown[];
  /** R-BTN-103: store the repositories and `asks` a heartbeat delivers notices for (`granted`: the
   *  repositories a machine key works on, null for any other key), returning what was refused. */
  couriers: (runnerId: number, granted: string[] | null, declaration: Heartbeat['couriers']) => { repository: string; code: string }[];
  /** R-BTN-75: a runner became live or changed what it declares. */
  fleetChanged: () => void;
  /** R-BTN-75: a shadow report's claim holds its ticket, or no longer does — the claim's start
   *  is silent (R-BTN-77), its end an event that wakes no one (R-BTN-75 as amended by R3-1254,
   *  B-26). */
  held: (ticketId: string, silent: boolean) => void;
  /** The retired-fields window's one writer (B-168): a heartbeat's `uses`. */
  deprecated: Pick<Deprecated, 'note' | 'tierFields' | 'protection'>;
  /** B-4 (R-BTN-113): the instance's session-host allowlist, `instance_settings` first, else the
   *  deploy's BATON_SESSION_HOSTS. */
  sessionHosts: () => string[];
}

export class RunnerApi {
  constructor(private readonly c: Ctx) {}

  private rows<T = Row>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec(q, ...p).toArray() as T[];
  }
  private exec<T = Row>(q: string, ...p: unknown[]) {
    return this.c.store.exec<T>(q, ...p);
  }
  private event(kind: string, actor: string, detail: unknown, ticketId: string | null = null, claimId: number | null = null) {
    logEvent(this.c.store, this.c.now(), kind, actor, detail, ticketId, claimId);
  }
  private setting(key: string): string | null {
    return (this.rows<{ value: string }>('SELECT value FROM baton_settings WHERE key = ?', key)[0]?.value) ?? null;
  }

  // ── credentials (R-BTN-13) ──────────────────────────────────────────────────────────────

  /** Mirror the `CREDENTIALS` secret into `credentials`, and mark revoked a credential whose
   *  token hash is gone. Returns the credential's row, or throws `forbidden`. */
  credential(id: string): { id: string; hostname: string; allowed: string[]; kind: string; granted: boolean; cutoverFrozen: boolean } {
    const state = this.refreshLegacyCredentials();
    const now = this.c.now();
    const row = this.rows<{ id: string; hostname: string; allowed_capabilities: string; kind: string; created_by: string | null }>(
      `SELECT id, hostname, allowed_capabilities, kind, created_by FROM credentials WHERE id = ? AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > ?) AND (last_used_at IS NULL OR last_used_at > ?)`, id, now, now - RUNNER_KEY_IDLE_MS)[0];
    if (!row) throw new BatonError('forbidden', 'this credential is not registered or is revoked or expired');
    if ((row.kind === 'token' || row.created_by === 'seed') && state.retired_at != null) {
      throw new BatonError('unauthenticated', 'legacy runner authentication is retired');
    }
    if (isGrantedKey(row.created_by)) {
      const caps = new Set(this.rows<{ capabilities: string }>('SELECT capabilities FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', id)
        .flatMap((g) => JSON.parse(g.capabilities) as string[]));
      return { id: row.id, hostname: row.hostname, allowed: [...caps, 'none'].sort(), kind: row.kind, granted: true, cutoverFrozen: state.frozen_at != null };
    }
    return { id: row.id, hostname: row.hostname, allowed: JSON.parse(row.allowed_capabilities), kind: row.kind, granted: false, cutoverFrozen: state.frozen_at != null };
  }

  refreshLegacyCredentials() {
    const state = this.exec<{ frozen_at: number | null; retired_at: number | null; marker: string | null }>(`SELECT frozen_at, retired_at,
      (SELECT value FROM baton_settings WHERE key = 'credentials_marker') AS marker FROM runner_cutover`).one();
    if (state.retired_at != null) return state;
    let policy: Record<string, { hostname: string; allowed_capabilities: string[] }> = {};
    let hashes: Record<string, string> = {};
    try {
      policy = JSON.parse(this.c.config.CREDENTIALS ?? '{}');
      hashes = JSON.parse(this.c.config.TOKEN_HASHES ?? '{}');
    } catch {
      throw new BatonError('unavailable', 'the credential tables are unreadable');
    }
    // §3's write budget: mirror only when either secret changed since the last mirror, so a
    // heartbeat writes no credential rows. The marker is a change detector, not a security check.
    const marker = fnv1a(`${this.c.config.CREDENTIALS ?? ''}\u0000${this.c.config.TOKEN_HASHES ?? ''}`);
    const now = this.c.now();
    if (state.marker !== marker) this.mirrorCredentials(policy, hashes, marker, now);
    return state;
  }

  /** The `credentials` table is the secrets' mirror (§4), for the dashboard and the runner rows'
   *  foreign key; a credential whose token hash is gone is marked revoked. */
  private mirrorCredentials(policy: Record<string, { hostname: string; allowed_capabilities: string[] }>, hashes: Record<string, string>, marker: string, now: number) {
    for (const [cid, p] of Object.entries(policy)) {
      const allowed = JSON.stringify([...(p.allowed_capabilities ?? [])].sort());
      this.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, revoked_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT (id) DO UPDATE SET hostname = excluded.hostname, allowed_capabilities = excluded.allowed_capabilities,
                   revoked_at = CASE WHEN credentials.revoked_by IS NOT NULL THEN credentials.revoked_at
                                     WHEN excluded.revoked_at IS NULL THEN NULL ELSE COALESCE(credentials.revoked_at, excluded.revoked_at) END
                 WHERE credentials.kind = 'token'`,
        cid, p.hostname, allowed, Object.hasOwn(hashes, cid) ? null : now);
    }
    // A credential dropped from the policy is revoked too.
    const listed = Object.keys(policy);
    // (Only token credentials: `legacy`, the cutover import's own, and the SSH keys are not this
    // mirror's.)
    this.exec(`UPDATE credentials SET revoked_at = ? WHERE revoked_at IS NULL AND kind = 'token' AND id NOT IN (SELECT value FROM json_each(?))`, now, JSON.stringify(listed));
    this.exec(`INSERT INTO baton_settings (key, value) VALUES ('credentials_marker', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, marker);
  }

  // ── SSH keys (R-BTN-13 as amended; R3-1239) ──────────────────────────────────────────────

  /** Seed the runner keys from `BATON_KEYS` — a JSON array of `{key, name,
   *  allowed_capabilities}`, the key an OpenSSH public key line — until R3-1240's owner grants
   *  replace it. Each key's credential is its fingerprint. Seeding never brings a revoked key
   *  back (a key is revoked for good; a machine gets a new one) — such a key is returned in
   *  `revoked` — and a seeded key the list no longer names is revoked; a key an owner granted
   *  (R3-1240) is never the seed's. The whole list is checked before anything is written: a
   *  malformed entry, a key twice, or two keys for one name throws and changes nothing. */
  async seedKeys(): Promise<{ unchanged: boolean; seeded: number; revoked: string[] }> {
    if (legacyPathsRetired(this.c.store)) return { unchanged: true, seeded: 0, revoked: [] };
    const raw = this.c.config.BATON_KEYS;
    // An unset secret is no list at all, not an empty one: a start without it (a missed
    // secret on a new environment) changes nothing. `[]` revokes every seeded key.
    if (raw === undefined || raw === '') return { unchanged: true, seeded: 0, revoked: [] };
    const marker = fnv1a(raw);
    if (this.setting('keys_marker') === marker) return { unchanged: true, seeded: 0, revoked: [] };
    let list: unknown;
    try {
      list = JSON.parse(raw);
    } catch {
      throw new Error('BATON_KEYS is not JSON');
    }
    if (!Array.isArray(list)) throw new Error('BATON_KEYS must be a JSON array');
    const keys: { id: string; public_key: string; name: string; allowed: string }[] = [];
    for (const [i, e] of list.entries()) {
      const at = `BATON_KEYS[${i}]`;
      if (!e || typeof e !== 'object') throw new Error(`${at} must be an object`);
      const { key, name, allowed_capabilities } = e as Record<string, unknown>;
      if (typeof key !== 'string') throw new Error(`${at}.key must be an OpenSSH public key`);
      const parsed = await parseSshKey(key);
      if (typeof name !== 'string' || !HOSTNAME.test(name)) throw new Error(`${at}.name must be a hostname`);
      // B-104 (R-BTN-121/174): the allow-list names capabilities and may name a typed holding —
      // `<type>:<value>`, the seed's grant for the interim reach it stands in for.
      if (!Array.isArray(allowed_capabilities) || allowed_capabilities.some((c) => typeof c !== 'string' || !(/^[a-z0-9-]{1,64}$/.test(c) || HOLDING.test(c)))) {
        throw new Error(`${at}.allowed_capabilities must be capability or holding names`);
      }
      if (keys.some((k) => k.id === parsed.fingerprint)) throw new Error(`${at}: the key is listed twice`);
      // R-BTN-57: a key holds one role — a sync key (R-BTN-93) is never a runner's.
      if (this.rows('SELECT 1 FROM sync_keys WHERE fingerprint = ?', parsed.fingerprint).length) throw new Error(`${at}: the key is a sync key (one role per key)`);
      if (this.rows('SELECT 1 FROM repository_owners WHERE fingerprint = ? AND removed_at IS NULL', parsed.fingerprint).length) throw new Error(`${at}: the key is an owner key (one role per key)`);
      if (keys.some((k) => k.name === name)) throw new Error(`${at}: ${name} already has a key (one key per name)`);
      // Only the type and the base64: a comment is a label for people, never stored.
      keys.push({ id: parsed.fingerprint, public_key: `${parsed.type} ${key.trim().split(' ')[1]}`, name, allowed: JSON.stringify([...allowed_capabilities].sort()) });
    }
    const now = this.c.now();
    const revoked: string[] = [];
    this.c.store.transaction(() => {
      if (legacyPathsRetired(this.c.store)) return;
      // Revoke first, so a name whose key changed is free for its new key.
      this.exec(`UPDATE credentials SET revoked_at = ? WHERE kind = 'runner' AND created_by = 'seed' AND revoked_at IS NULL AND id NOT IN (SELECT value FROM json_each(?))`, now, JSON.stringify(keys.map((k) => k.id)));
      for (const k of keys) {
        const held = this.rows<{ id: string }>(`SELECT id FROM credentials WHERE kind = 'runner' AND revoked_at IS NULL AND hostname = ? AND id != ?`, k.name, k.id)[0];
        if (held) throw new Error(`BATON_KEYS: ${k.name} already has a key in force (one key per name)`);
        this.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key, created_by) VALUES (?, ?, ?, 'runner', ?, 'seed')
                   ON CONFLICT (id) DO UPDATE SET hostname = excluded.hostname, allowed_capabilities = excluded.allowed_capabilities
                   WHERE credentials.kind = 'runner' AND credentials.created_by = 'seed' AND credentials.revoked_at IS NULL`, k.id, k.name, k.allowed, k.public_key);
      }
      revoked.push(...this.rows<{ id: string }>(`SELECT id FROM credentials WHERE revoked_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(keys.map((k) => k.id))).map((r) => r.id));
      this.exec(`INSERT INTO baton_settings (key, value) VALUES ('keys_marker', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, marker);
    });
    return { unchanged: false, seeded: keys.length, revoked };
  }

  /** The public key a fingerprint names, if it is registered and not revoked. */
  publicKey(fingerprint: string): string | null {
    return this.rows<{ public_key: string }>(
      `SELECT public_key FROM credentials WHERE id = ? AND revoked_at IS NULL
       AND NOT (coalesce(created_by, '') = 'seed' AND EXISTS (SELECT 1 FROM runner_cutover WHERE retired_at IS NOT NULL))
       AND (expires_at IS NULL OR expires_at > ?) AND (last_used_at IS NULL OR last_used_at > ?)`,
      fingerprint, this.c.now(), this.c.now() - RUNNER_KEY_IDLE_MS)[0]?.public_key ?? null;
  }

  /** Authenticated calls renew the idle window, never the absolute one. */
  useCredential(id: string): void {
    const now = this.c.now();
    if (this.rows('SELECT 1 FROM credentials WHERE id = ? AND last_used_at IS NOT NULL', id).length) {
      nonScheduling(this.c.store, () => this.exec(`UPDATE credentials SET last_used_at = ? WHERE id = ?
        AND revoked_at IS NULL AND last_used_at > ? AND last_used_at < ? AND expires_at > ?`, now, id, now - RUNNER_KEY_IDLE_MS, now, now));
    }
  }

  /** R-BTN-13: a nonce seen for this key within 10 minutes is a replay. Every signed request
   *  inserts one row and prunes what has aged out (§3's write budget). `now` is the clock
   *  reading the request's `created` was judged by, so a nonce outlives every request that
   *  could carry it. */
  acceptNonce(fingerprint: string, nonce: string, now = this.c.now()): void {
    this.c.store.transaction(() => {
      this.exec('DELETE FROM request_nonces WHERE seen_at < ?', now - NONCE_TTL_MS);
      if (this.rows('SELECT 1 FROM request_nonces WHERE key_fingerprint = ? AND nonce = ?', fingerprint, nonce).length) {
        throw new BatonError('unauthenticated', 'this nonce was already used: a replayed request');
      }
      this.exec('INSERT INTO request_nonces (key_fingerprint, nonce, seen_at) VALUES (?, ?, ?)', fingerprint, nonce, now);
    });
  }

  // ── runners (§5, §10.2) ─────────────────────────────────────────────────────────────────

  /** The runner a later call comes from: this credential's runner whose secret hashes to the
   *  presented `X-Runner-Secret` (R-BTN-14). A reaped runner is refused until it re-keys.
   *  R-BTN-197: the call's `Baton-Client` is recorded as the runner's `client_version` beside
   *  its `last_seen_at` — the runner's own statement, NULL when the call named no version. */
  async authRunner(credentialId: string, secret: string | null, clientVersion: string | null = null, proof: string | null = null) {
    const authenticate = await this.prepareRunner(credentialId, secret, clientVersion, proof);
    return this.c.store.transaction(() => authenticate());
  }

  async prepareRunner(credentialId: string, secret: string | null, clientVersion: string | null, proof: string | null) {
    if (!secret) throw new BatonError('unauthenticated', 'X-Runner-Secret is required after the first heartbeat');
    const hash = await sha256Hex(secret);
    return (touch = true) => this.authRunnerTx(credentialId, hash, clientVersion, proof, touch);
  }

  private runnerBySecret(credentialId: string, hash: string) {
    this.credential(credentialId);
    const rows = this.rows<{ id: number; reaped_at: number | null; secret_seen: number; incarnation: number;
      last_seen_at: number; lease_timeout_ms: number; protected: number }>(`SELECT r.id, reaped_at, secret_seen, incarnation, last_seen_at,
      lease_timeout_ms, EXISTS (SELECT 1 FROM runner_installations WHERE runner_id = r.id) AS protected
      FROM runners r WHERE credential_id = ? AND secret_hash = ? LIMIT 2`, credentialId, hash);
    if (rows.length !== 1) throw new BatonError('unauthenticated', 'runner secret does not identify one session');
    return rows[0];
  }

  private authRunnerTx(credentialId: string, hash: string, clientVersion: string | null, proof: string | null, touch: boolean) {
    const w = this.runnerBySecret(credentialId, hash);
    if (w.protected || proof !== null) requireController(this.c.store, w.id, proof);
    if (w.reaped_at != null) throw new BatonError('runner-reaped', 'this runner was reaped; re-key with a heartbeat');
    if (!touch) return w.id;
    // B-237 (R-BTN-196): a call's `last_seen_at` is liveness — it does not move the state version;
    // the first presentation of the secret does.
    const now = this.c.now();
    const seen = () => this.exec('UPDATE runners SET last_seen_at = ?, secret_seen = 1, client_version = ? WHERE id = ?', now, clientVersion, w.id);
    if (w.secret_seen) liveness(this.c.store, seen);
    else seen();
    return w.id;
  }

  /** Host-only CAS and readback. Neither path authenticates as a controller or touches liveness. */
  async controllerState(credential: string, secret: string | null, installation: string, host: string | null,
    switchTo?: { expected: number; proof_hash: string }) {
    if (!secret || !host) throw new BatonError('unauthenticated', 'runner secret and host proof are required');
    const hash = await sha256Hex(secret);
    return this.c.store.transaction(() => {
      const w = this.runnerBySecret(credential, hash);
      const bound = currentController(this.c.store, w.id);
      if (!bound || bound.installation !== installation || bound.host_hash !== host) {
        throw new BatonError('forbidden', 'host proof does not match this installation and session');
      }
      let generation = bound.generation;
      let proofHash = bound.proof_hash;
      if (switchTo) {
        if (switchTo.expected !== generation) throw new BatonError('conflict', 'controller generation has changed');
        if (w.reaped_at !== null || w.last_seen_at + w.lease_timeout_ms <= this.c.now()) {
          throw new BatonError('runner-reaped', 'cannot transfer an expired runner');
        }
        if (switchTo.proof_hash === host || switchTo.proof_hash === hash) {
          throw new BatonError('invalid-params', 'controller proof must be separate');
        }
        proofHash = switchTo.proof_hash;
        installGeneration(this.c.store, w.id, ++generation, proofHash);
      }
      const { granted } = this.credential(credential);
      const claims = this.rows<{ ticket_id: string }>(`SELECT c.id AS claim_id, c.ticket_id, c.request_id, c.status,
        c.station, c.leg, c.deadline_at, c.end_reason, c.ended_at, c.confirmed_at, l.run_id, l.seq
        FROM claims c LEFT JOIN claim_legs l ON l.claim_id = c.id AND l.finished_at IS NULL AND l.abandoned_at IS NULL
        WHERE c.runner_id = ? AND (c.status = 'active' OR c.id IN (SELECT id FROM claims
          WHERE runner_id = ? AND status <> 'active' ORDER BY id DESC LIMIT 32)) ORDER BY c.id`, w.id, w.id)
        .filter(({ ticket_id }) => {
          const repo = repositoryOf(ticket_id);
          return runnerKeyAllowed(this.c.store, credential, repo) && this.rows(`SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL
            AND (? = 0 OR EXISTS (SELECT 1 FROM runner_grants WHERE repository_id = ? AND credential_id = ? AND revoked_at IS NULL))`,
          repo, Number(granted), repo, credential).length;
        });
      return { protocol: 1, generation, proof_hash: proofHash, runner_id: w.id, incarnation: w.incarnation,
        last_seen_at: w.last_seen_at, lease_timeout_ms: w.lease_timeout_ms, reaped_at: w.reaped_at, claims };
    });
  }

  /** §6.8: the repositories any transcript pointer may name — the union of what each registered
   *  repository's claims accept (its `transcript_repos`, or the defaults while it names none;
   *  the defaults when no repository is registered). The heartbeat's
   *  shape check uses it; a pointer is then held to its claim's own repository's list. */
  transcriptRepos(): string[] {
    // Each repository's own list as its claims read it — the defaults for one that names none —
    // so this check never refuses what a claim's own repository allows.
    const repos = this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL');
    if (!repos.length) return DEFAULT_TRANSCRIPT_REPOS;
    return [...new Set(repos.flatMap((r) => transcriptReposOf(this.c.store, r.id)))].sort();
  }

  /** R-BTN-4 (B-188): the runner's active claims, oldest first — several, up to its bound. */
  private activeClaims(runnerId: number) {
    return this.rows<{ id: number; request_id: string; ticket_id: string; nonce: string; claimed_at: number; api_lease_cap_at: number | null }>(
      `SELECT id, request_id, ticket_id, nonce, claimed_at, api_lease_cap_at FROM claims WHERE runner_id = ? AND status = 'active' ORDER BY claimed_at, id`, runnerId);
  }

  /** The runner's oldest active claim — what a caller that knows one claim per runner reads
   *  (the shadow report, and the heartbeat's `claim` kept for runners before B-188). */
  private activeClaim(runnerId: number) {
    return this.activeClaims(runnerId)[0] ?? null;
  }

  /** §9.9: the newest open activity — the runner's, or with `claimId` that claim's (B-188). */
  private currentActivity(runnerId: number, claimId?: number) {
    return this.rows<{ id: string; kind: string; label: string | null; started_at: number; claim_id: number | null }>(
      `SELECT id, kind, label, started_at, claim_id FROM activities WHERE runner_id = ? AND ended_at IS NULL${claimId != null ? ' AND claim_id = ?' : ''}
       ORDER BY started_at DESC, received_at DESC LIMIT 1`, ...(claimId != null ? [runnerId, claimId] : [runnerId]))[0] ?? null;
  }

  /** `POST /v1/runner/heartbeat` (§11): registration on first contact, the secret and re-key
   *  rules (R-BTN-14), the credential's hostname and capability allow-list (R-BTN-13), settings
   *  rewritten only when their hash changes (§3), transcripts; the answer carries the
   *  claim, the messages, the stale courses and the mode. A `uses` a runner still sends is its
   *  retired declaration that it uses account instances (B-168): the heartbeat reads it as
   *  absent, logging `deprecated-field`. */
  async heartbeat(credentialId: string, secretHeader: string | null, body: unknown, clientVersion: string | null = null,
    controller: { proof: string | null; enrollment?: { installation: string; host: string } } = { proof: null }): Promise<BeatAnswer> {
    // B-168 (R-BTN-76): `uses` is retired — a runner uses the repository's instances, never a set
    // it declares — and read as absent while the history's Migrations entry lasts.
    if (body && typeof body === 'object' && !Array.isArray(body) && (body as { uses?: unknown }).uses !== undefined) {
      this.c.deprecated.note(this.c.now(), `credential:${credentialId}`, 'heartbeat.uses', 'heartbeat');
    }
    const fields = ['tier_ceiling', 'tier_ceilings'].filter((f) => body != null && Object.hasOwn(Object(body), f));
    this.c.deprecated.tierFields(this.c.now(), `credential:${credentialId}`, fields.map((f) => `heartbeat.${f}`), 'heartbeat');
    const hb = checkHeartbeat(body, this.transcriptRepos());
    // R-BTN-47 (B-173): a course the heartbeat declares of a retired repository is dropped,
    // never a refusal (R-BTN-3) — the old holder can still heartbeat and report its fence.
    // Dropped before the settings hash, so what is hashed is what is stored; a course of an
    // unknown repository is kept, as today (rule 9 reads it if it ever registers).
    const coursesRetired: string[] = [];
    hb.courses = hb.courses.filter((c) => {
      if (this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NOT NULL', c.repository).length) {
        coursesRetired.push(c.repository);
        return false;
      }
      return true;
    });
    // Every hash first; then every read and write in one synchronous transaction (§3). The
    // profile joins the hash (B-253): a beat that changes it rewrites the settings it belongs
    // to, as R-BTN-99 counts a profile change among the version-bumping writes.
    const presented = secretHeader ? await sha256Hex(secretHeader) : null;
    const settingsHash = await sha256Hex(JSON.stringify({
      harness: hb.harness, kind: hb.kind, model_id: hb.model_id ?? null,
      capabilities: [...hb.capabilities].sort(),
      lease: hb.lease_timeout_s,
      courses: hb.courses.map((c) => `${c.repository}:${c.course}@${c.version}`).sort(),
      tags: [...hb.tags].sort(),
      profile: hb.profile ?? null,
      // Added only when stated, so a runner with no executor keeps the hash it had.
      ...(hb.provides.length ? { provides: hb.provides } : {}),
      ...(hb.withdrawn.length ? { withdrawn: hb.withdrawn } : {}),
    }));
    const answer = this.c.store.transaction(() => this.heartbeatTx(credentialId, presented, settingsHash, hb, clientVersion, controller));
    return {
      ...answer,
      ...(coursesRetired.length ? { courses_retired: [...new Set(coursesRetired)] } : {}),
    };
  }

  private heartbeatTx(credentialId: string, presented: string | null, settingsHash: string, hb: Heartbeat, clientVersion: string | null,
    { proof, enrollment }: { proof: string | null; enrollment?: { installation: string; host: string } }): BeatAnswer & { mode: Record<string, 'shadow' | 'cut-over'>; controller_generation?: number } {
    // B-253: the profile, serialized once — the same bytes compared, stored and hashed.
    const profileJson = hb.profile ? JSON.stringify(hb.profile) : null;
    const cred = this.credential(credentialId);
    if (hb.legacy_protection) this.c.deprecated.protection(this.c.now(), `credential:${credentialId}`);
    if (hb.hostname !== cred.hostname) throw new BatonError('forbidden', `this credential may register only ${cred.hostname}`);
    // B-104 (R-BTN-174, §11.1's refusal deleted): a heartbeat's declaration is recorded as
    // declared — every holding rests on the runner's own statement, and what it is granted
    // bounds the holdings rule 4 reads (H = declared ∩ grant), never the declaration itself.
    // The shape of a capability name is checked where the heartbeat was parsed (§12.3).
    // §10.1: a granted key declares only courses of repositories its grants cover (round 2, 2-A-6).
    if (cred.granted) {
      const granted = new Set(this.rows<{ repository_id: string }>('SELECT repository_id FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', cred.id).map((r) => r.repository_id));
      const foreign = [...new Set(hb.courses.map((c) => c.repository).filter((r) => !granted.has(r)))];
      if (foreign.length) throw new BatonError('forbidden', `this credential is granted no access to ${foreign.join(', ')}; it may not declare their courses`);
    }
    const declaredRepos = new Set(hb.courses.map((c) => c.repository));
    const arenaPolicyApplies = cred.id.startsWith('bak_') || cred.cutoverFrozen;
    const now = this.c.now();
    let w = this.rows<{ id: number; secret_hash: string; credential_id: string; reaped_at: number | null; incarnation: number; settings_hash: string; secret_seen: number; first_seen_at: number; protected: number }>(
      `SELECT r.id, secret_hash, credential_id, reaped_at, incarnation, settings_hash, secret_seen, first_seen_at,
        EXISTS (SELECT 1 FROM runner_installations WHERE runner_id = r.id) AS protected
      FROM runners r WHERE hostname = ? AND session_name = ?`, hb.hostname, hb.session_name)[0];
    let generation: number | undefined;
    let contributedHost: string | undefined;
    if (w) {
      const bound = w.protected || proof !== null ? requireController(this.c.store, w.id, proof) : undefined;
      generation = bound?.generation;
      contributedHost = bound?.host_hash;
      if (bound && (w.credential_id !== cred.id || (hb.rekey && presented !== w.secret_hash))) {
        throw new BatonError('forbidden', 'protected sessions cannot move credentials or re-key without the old secret');
      }
      if (enrollment && (!bound || bound.host_hash !== enrollment.host || bound.installation !== enrollment.installation || generation !== 1 || hb.rekey)) {
        throw new BatonError('conflict', 'controller binding requires a new runner session');
      }
    } else if (enrollment) {
      if (!proof || proof === enrollment.host || proof === hb.secret_hash || enrollment.host === hb.secret_hash || hb.rekey) {
        throw new BatonError('invalid-params', 'enrollment requires separate host, controller and runner secrets');
      }
    } else if (proof) {
      throw new BatonError('forbidden', 'no controller binding for this runner session');
    }
    if (hb.secret_hash && (!w || hb.rekey)) {
      if (proof === hb.secret_hash || contributedHost === hb.secret_hash) {
        throw new BatonError('invalid-params', 'runner secret must be separate');
      }
      const collisions = this.rows<{ binding: number | null }>(`SELECT i.runner_id AS binding FROM runners r LEFT JOIN runner_installations i ON i.runner_id = r.id
        WHERE r.credential_id = ? AND r.secret_hash = ? AND r.id <> ?`, cred.id, hb.secret_hash, w?.id ?? 0);
      if (collisions.some((c) => enrollment || proof || c.binding != null)) throw new BatonError('conflict', 'runner secret is already in use');
    }
    if (arenaPolicyApplies) {
      const denied = [...declaredRepos].filter((repo) => !runnerKeyAllowed(this.c.store, cred.id, repo)).sort();
      if (denied.length) {
        if (cred.id.startsWith('bak_')) requireRunnerKeyPolicy(this.c.store, cred.id, denied[0]);
        if (denied.length === declaredRepos.size) {
          // A frozen legacy session may still need to drain an allowed claim in an arena
          // it no longer declares. Only the authenticated holder of a live claim qualifies.
          const canDrain = w && w.credential_id === cred.id && w.reaped_at == null && !hb.rekey && presented === w.secret_hash
            && this.rows<Lease & { ticket_id: string; kind: string; api_lease_cap_at: number | null; lease_recovered_at: number | null }>(
              `SELECT c.ticket_id, c.api_lease_cap_at, c.lease_recovered_at, w.kind, w.last_seen_at, w.lease_timeout_ms
               FROM claims c JOIN runners w ON w.id = c.runner_id WHERE w.id = ? AND c.status = 'active'`, w.id)
              .some((claim) => isClaimLeaseLive({ ...claim, last_seen_at: Math.max(claim.last_seen_at, claim.lease_recovered_at ?? claim.last_seen_at) }, now)
                && runnerKeyAllowed(this.c.store, cred.id, repositoryOf(claim.ticket_id)));
          if (!canDrain) requireRunnerKeyPolicy(this.c.store, cred.id, denied[0]);
        }
        // Include the policy projection in the settings key so policy-only changes rewrite courses.
        for (const repo of denied) declaredRepos.delete(repo);
        hb.courses = hb.courses.filter((course) => declaredRepos.has(course.repository));
        settingsHash += `:${JSON.stringify(denied)}`;
      }
    }
    // R-BTN-32: only the test credential may run a test-harness sidecar.
    if (hb.test_harness && cred.id !== 'test') throw new BatonError('forbidden', 'test_harness is refused from any credential but the test one');

    // R-BTN-72: advice from a different clock must not stop a valid beat renewing the lease.
    const activityAt = checkHeartbeatActivity(hb.last_activity_at, w?.first_seen_at ?? now, now + SIGNATURE_WINDOW_MS);

    let rekeyed = false;
    // R-BTN-75: a runner that was not live before this heartbeat joins the fleet's counts.
    const was = w ? this.rows<{ live: number }>(`SELECT ${liveRunnerSql()} AS live FROM runners WHERE id = ?`, now, w.id)[0] : null;
    if (!w) {
      if (!hb.secret_hash) bad('secret_hash', 'the first heartbeat of a session carries its SHA-256');
      this.exec(`INSERT INTO runners (hostname, session_name, secret_hash, credential_id, harness, kind, model_id,
                   lease_timeout_ms, profile_json, settings_hash, client_version, first_seen_at, last_seen_at, last_activity_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
        hb.hostname, hb.session_name, hb.secret_hash, cred.id, hb.harness, hb.kind, hb.model_id ?? null,
        hb.lease_timeout_s * 1000, profileJson, clientVersion, now, now, activityAt ?? null);
      w = this.rows<typeof w>('SELECT id, secret_hash, credential_id, reaped_at, incarnation, settings_hash, secret_seen FROM runners WHERE hostname = ? AND session_name = ?', hb.hostname, hb.session_name)[0];
      if (enrollment && proof) {
        const inserted = this.rows(`INSERT INTO runner_installations VALUES (?, ?, ?)
          ON CONFLICT (host_hash) DO NOTHING RETURNING runner_id`, w.id, enrollment.installation, enrollment.host);
        if (!inserted.length) throw new BatonError('conflict', 'host proof is already bound');
        installGeneration(this.c.store, w.id, 1, proof);
        generation = 1;
      }
    } else {
      // R3-1239's handover: a session registered under a bearer token, or under a key since
      // revoked, may continue under its machine's key — the same name, and the session proved
      // below by its secret or a re-key. A session under another key in force never moves.
      const moving = w.credential_id !== cred.id;
      if (moving) {
        if (this.rows(`SELECT 1 FROM runner_cutover_keys WHERE legacy_id IN (?, ?) OR successor_id IN (?, ?)`, w.credential_id, cred.id, w.credential_id, cred.id).length) {
          throw new BatonError('forbidden', 'a cutover successor must start a separate session');
        }
        const from = this.rows<{ kind: string; revoked_at: number | null }>('SELECT kind, revoked_at FROM credentials WHERE id = ?', w.credential_id)[0];
        if (cred.kind !== 'runner' || !from || (from.kind !== 'token' && from.revoked_at == null)) {
          throw new BatonError('forbidden', 'this session is registered under another credential');
        }
      }
      if (hb.rekey) {
        // R-BTN-14: a re-key replaces the secret when the runner holds no claim or was reaped;
        // it clears reaped_at, bumps the incarnation, and never clears a fence.
        if (!hb.secret_hash) bad('secret_hash', 'a re-key carries the new secret’s SHA-256');
        if (w.reaped_at == null && this.activeClaim(w.id)) throw new BatonError('session-taken', 'a runner holding a claim cannot re-key');
        if (hb.secret_hash === w.secret_hash) {
          // A retried re-key is idempotent — only until the secret is presented, as for a retried
          // first heartbeat; the same hash cannot bring a reaped runner back.
          if (w.reaped_at != null) bad('secret_hash', 'a re-key carries a new secret');
          if (w.secret_seen && presented !== w.secret_hash) throw new BatonError('session-taken', 'a re-key carries a new secret');
        } else {
          this.exec('UPDATE runners SET secret_hash = ?, secret_seen = 0, incarnation = incarnation + 1, reaped_at = NULL WHERE id = ?', hb.secret_hash, w.id);
          this.event('rekeyed', `runner:${w.id}`, { incarnation: w.incarnation + 1 });
          rekeyed = true;
        }
      } else {
        // R-BTN-14: X-Runner-Secret, or — only until the runner has once presented it — the body
        // hash of a retried first heartbeat (idempotent registration).
        const ok = presented ? presented === w.secret_hash : !w.secret_seen && hb.secret_hash === w.secret_hash;
        if (!ok) throw new BatonError('session-taken', 'this session is registered with another secret');
        if (w.reaped_at != null) throw new BatonError('runner-reaped', 'this runner was reaped; re-key to start a new incarnation');
      }
      if (moving) this.exec('UPDATE runners SET credential_id = ? WHERE id = ?', cred.id, w.id);
      if (moving || rekeyed) this.exec('DELETE FROM runner_idle WHERE runner_id = ?', w.id);
    }

    const current = rekeyed ? hb.secret_hash : w.secret_hash; // the hash stored now
    const secretSeen = presented != null && presented === current ? 1 : 0;
    // B-237 (R-BTN-196): a beat of a live runner that changes nothing but `last_seen_at` and
    // `last_activity_at` is liveness, and does not move the state version — what those decide
    // (live, stalled) is the clock's; any other field it sets that differs is a change. The
    // caller's own `client_version` (R-BTN-197, B-254) is liveness in every path that records
    // it — this beat and `authRunnerTx`'s `seen` — like `last_seen_at` beside it: the runner's
    // statement of itself, never a state change.
    const protocolJson = hb.protocol ? JSON.stringify(hb.protocol) : null;
    const stored = this.rows<{ harness: string; kind: string; model_id: string | null; lease_timeout_ms: number; isolation: string | null; profile_json: string | null; secret_seen: number; concurrency: number; protocol_json: string | null }>(
      'SELECT harness, kind, model_id, lease_timeout_ms, isolation, profile_json, secret_seen, concurrency, protocol_json FROM runners WHERE id = ?', w.id)[0];
    const beatOnly = !!was?.live && !rekeyed && stored != null && stored.harness === hb.harness && stored.kind === hb.kind
      && stored.model_id === (hb.model_id ?? null)
      && stored.lease_timeout_ms === hb.lease_timeout_s * 1000 && stored.isolation === hb.isolation && stored.profile_json === profileJson && stored.secret_seen >= secretSeen
      && stored.concurrency === hb.concurrency && stored.protocol_json === protocolJson;
    const beat = () => this.exec(`UPDATE runners SET last_seen_at = ?, secret_seen = CASE WHEN secret_seen > ? THEN secret_seen ELSE ? END, last_activity_at = COALESCE(?, last_activity_at), harness = ?, kind = ?,
                 model_id = ?, lease_timeout_ms = ?, isolation = ?, profile_json = ?, concurrency = ?, client_version = ?, protocol_json = ? WHERE id = ?`,
      now, secretSeen, secretSeen, activityAt ?? null, hb.harness, hb.kind, hb.model_id ?? null,
      hb.lease_timeout_s * 1000, hb.isolation, profileJson, hb.concurrency, clientVersion, protocolJson, w.id);
    if (beatOnly) liveness(this.c.store, beat);
    else beat();
    const rewrote = settingsHash !== w.settings_hash || rekeyed;
    if (rewrote) this.rewriteSettings(w.id, hb, settingsHash);
    if (!cred.granted && !cred.cutoverFrozen) {
      const withdrawn = new Set(hb.withdrawn.map((entry) => entry.capability));
      const declared = [...capabilitiesOf(hb.capabilities), ...hb.provides].filter((cap) => !withdrawn.has(cap));
      liveness(this.c.store, () => observeLegacyRunner(this.c.store, cred.id, declaredRepos, declared, now, cred.allowed));
    }
    else observeSuccessor(this.c.store, cred.id, declaredRepos, now);
    const granted = this.grantedRepos(cred);
    // R-BTN-103: the notices it delivers as a runner courier — a machine key's, on repositories it
    // is granted on; a refused entry never refuses the heartbeat either.
    const refusedReports = this.recordReports(w.id, granted, hb.reports, now);
    const refusedCouriers = this.c.couriers(w.id, cred.kind === 'runner' ? granted : null, hb.couriers);
    if (!was?.live || rewrote) this.c.fleetChanged();
    const refused = hb.transcript_refusals;
    const unlinked = this.recordTranscripts(w.id, hb, now, cred.id);

    const fresh = this.rows<{ incarnation: number; lease_timeout_ms: number }>('SELECT incarnation, lease_timeout_ms FROM runners WHERE id = ?', w.id)[0];
    // R-BTN-19: only a heartbeat with the secret (never the hash path) clears a fence.
    if (secretSeen) for (const f of hb.fenced) {
      if (arenaPolicyApplies) {
        const claim = this.rows<{ ticket_id: string }>('SELECT ticket_id FROM claims WHERE id = ? AND runner_id = ?', f.claim_id, w.id)[0];
        if (!claim || !runnerKeyAllowed(this.c.store, cred.id, repositoryOf(claim.ticket_id))) continue;
      }
      this.c.fenced(w.id, fresh.incarnation, f.claim_id);
    }
    const claims = this.activeClaims(w.id).filter((claim) => {
      if (arenaPolicyApplies && !runnerKeyAllowed(this.c.store, cred.id, repositoryOf(claim.ticket_id))) return false;
      const cap = claim.api_lease_cap_at;
      if (cap == null) return true;
      if (cap <= now) return false; // Re-enabling access must not resurrect an expired lease.
      this.exec('UPDATE claims SET api_lease_cap_at = NULL, fence_deadline = NULL WHERE id = ?', claim.id);
      return true;
    });
    const mine = new Map(claims.map((c) => [c.id, c]));
    // R-BTN-113 (B-234, B-4): the running leg's session link, stored on its `claim_legs` row (latest
    // wins while the run is live). A link that fails the rule — https, no userinfo, an
    // allowlisted host — is dropped and logged, never a refused beat. The allowlist is the
    // instance's setting (`instance_settings`), the deploy's config until an administrator
    // sets one.
    // B-188: `session_urls` names each link's claim; the bare `session_url` of a runner before
    // B-188 is its one claim's, and with several claims held it names none, so it is dropped.
    let sessionUrlDropped: string | null = null;
    const links = [...hb.session_urls];
    if (hb.session_url !== undefined && claims.length === 1) links.push({ claim_id: claims[0].id, url: hb.session_url });
    else if (hb.session_url !== undefined && claims.length > 1) sessionUrlDropped = 'session_url names no claim while this runner holds several; send session_urls';
    for (const link of links) {
      const claim = mine.get(link.claim_id);
      if (!claim) continue; // a claim this runner no longer holds: its link has nothing to land on
      const why = sessionLinkWhy(link.url, this.c.sessionHosts());
      if (why != null) {
        sessionUrlDropped = why;
        this.event('discrepancy', `runner:${w.id}`, { sub: 'session-url', why }, claim.ticket_id, claim.id);
      } else {
        // The same report from the same incarnation changes no row (B-237).
        this.exec(`UPDATE claim_legs SET session_url = ?, session_incarnation = ?
                   WHERE claim_id = ? AND finished_at IS NULL AND abandoned_at IS NULL
                     AND (session_url IS NOT ? OR session_incarnation IS NOT ?)`,
          link.url, fresh.incarnation, claim.id, link.url, fresh.incarnation);
      }
    }
    // R-BTN-113 (B-459): each running leg's Spotter target, stored beside its link (latest wins
    // while the run is live) for `leg.join` to sign against. A claim's own runner's word, and a
    // claim: the worst a lying runner does is have Baton sign joins its own Spotter accepts.
    // The bare `session_join` is a lone claim's, as `session_url` is.
    const joins = [...hb.session_joins];
    let sessionJoinDropped = hb.session_join_dropped ?? null;
    if (hb.session_join !== undefined && claims.length === 1) joins.push({ claim_id: claims[0].id, ...hb.session_join });
    else if (hb.session_join !== undefined && claims.length > 1) sessionJoinDropped = 'session_join names no claim while this runner holds several; send session_joins';
    for (const j of joins) {
      if (!mine.has(j.claim_id)) continue;
      this.exec(`UPDATE claim_legs SET session_mux = ?, session_aud = ?
                 WHERE claim_id = ? AND finished_at IS NULL AND abandoned_at IS NULL
                   AND (session_mux IS NOT ? OR session_aud IS NOT ?)`,
        j.mux, j.aud, j.claim_id, j.mux, j.aud);
    }
    // §7.5 R-BTN-90 (B-234): `leg_finished` is processed before this beat delivers its
    // messages — a `leg-timeout` release still pending for the finished run is withdrawn in
    // there, so the answer below carries it never; one already delivered stands.
    // B-188: by claim (`legs_finished`); the bare `leg_finished` is a lone claim's.
    for (const { claim_id, seq, ready_at } of hb.legs_ready) {
      if (!mine.has(claim_id)) continue;
      this.exec(`UPDATE claim_legs SET ready_at = ? WHERE claim_id = ? AND seq = ?
        AND finished_at IS NULL AND abandoned_at IS NULL AND ready_at IS NULL`, ready_at, claim_id, seq);
    }
    const finished = [...hb.legs_finished];
    if (hb.leg_finished !== undefined && claims.length === 1) finished.push({ claim_id: claims[0].id, seq: hb.leg_finished });
    for (const f of finished) if (mine.has(f.claim_id)) this.c.legFinished(w.id, f.claim_id, f.seq);
    // B-86: the capabilities a runner with no `--capabilities` declares (see `grantCapabilities`).
    const grantCapabilities = this.grantCapabilities(cred, w.id);
    const repositories = this.rows<{ id: string; cutover_at: number | null; forge: Forge; github: string }>(
      'SELECT id, cutover_at, forge, github FROM repositories WHERE retired_at IS NULL ORDER BY id',
    );
    return {
      runner_id: w.id,
      ...(generation === undefined ? {} : { controller_generation: generation }),
      ...(refusedReports.length ? { reports_refused: refusedReports.map(({ index }) => index), report_refusals: refusedReports } : {}),
      incarnation: fresh.incarnation,
      lease_timeout_s: fresh.lease_timeout_ms / 1000,
      grant: { capabilities: grantCapabilities },
      home_paths: Object.fromEntries(repositories.filter((r) => declaredRepos.has(r.id)).map((r) => [r.id, homeForgePath(r)])),
      // R-BTN-4 (B-188): every active claim; `claim`, the oldest, stays for runners before B-188.
      ...(() => {
        const views = claims.map(({ id, request_id, ticket_id, nonce, claimed_at }) => ({
          id, ...(secretSeen ? { request_id } : {}), ticket_id, nonce, claimed_at,
          ...this.c.claimView(id, Boolean(secretSeen)), activity: this.currentActivity(w.id, id),
        }));
        return { claims: views, claim: views[0] ?? null };
      })(),
      messages: this.deliver(w.id, now),
      // R-BTN-67: the owner bars in force on its repositories, so harness hooks can act on them offline.
      bars: this.c.bars(now, credentialId),
      // R-BTN-22: the declared courses below their min_runner_version — no new claim on them.
      stale_courses: this.staleCourses(w.id).map((stale) => ({ ...stale, ...refusalEnvelope('stale-skills') })),
      // §11: each repository's mode (R-BTN-28, per repository).
      mode: Object.fromEntries(repositories.map((r) => [r.id, r.cutover_at == null ? 'shadow' : 'cut-over'])),
      server_time: now,
      ...(sessionUrlDropped != null ? { session_url_dropped: sessionUrlDropped, session_url_refusal: refusalEnvelope('invalid-params') } : {}),
      ...(sessionJoinDropped != null ? { session_join_dropped: sessionJoinDropped, session_join_refusal: refusalEnvelope('invalid-params') } : {}),
      ...(refused.length ? { transcripts_refused: refused.map((r) => ({ ...r, ...refusalEnvelope(isRefusalReason(r.code) ? r.code : 'invalid-params') })) } : {}),
      ...(refusedCouriers.length ? { refused_couriers: refusedCouriers.map((r) => ({ ...r,
        ...refusalEnvelope(r.code === 'forbidden' ? 'arena-not-granted' : 'invalid-params'),
      })) } : {}),
      ...(unlinked.length ? { transcripts_unlinked: unlinked } : {}),
    };
  }

  declaredHoldings(runner: number): string[] {
    return this.rows<{ capability: string }>('SELECT capability FROM runner_capabilities WHERE runner_id = ?', runner).map((r) => r.capability);
  }

  /**
   * B-86: the answer's `grant.capabilities` — what a runner with no `--capabilities` declares,
   * so a granted machine never restates what its grant already says. A granted key: its grants on
   * the repositories it declares courses in, merged (granted on none of them, nothing to declare);
   * a bearer or seed key, which no grant binds: the allow-list it has always declared within.
   * `none` (every runner satisfies it) is left out.
   */
  private grantCapabilities(cred: { id: string; granted: boolean }, runnerId: number): string[] {
    const repos = this.rows<{ repository_id: string }>(
      'SELECT repository_id FROM runner_courses WHERE runner_id = ?', runnerId).map((r) => r.repository_id);
    const mine = cred.granted
      ? repos.flatMap((repository) => this.grantedCapabilities(cred.id, repository))
      : this.credentialAllowed(cred.id);
    return [...new Set(mine)].filter((c) => c !== 'none').sort();
  }

  /** R-BTN-179 (B-90): the capabilities one grant gives on one repository, expanded as it is
   *  stored — the same rows the heartbeat's grantCapabilities unions over. Public: the board
   *  route names the same grant the heartbeat names (src/core/baton.ts). */
  grantedCapabilities(credential: string, repository: string): string[] {
    if (!runnerKeyAllowed(this.c.store, credential, repository)) return [];
    const row = this.rows<{ capabilities: string }>(
      'SELECT capabilities FROM runner_grants WHERE credential_id = ? AND repository_id = ? AND revoked_at IS NULL', credential, repository)[0];
    return row ? (JSON.parse(row.capabilities) as string[]) : [];
  }

  /** R-BTN-58: a granted key's grants in force, by repository; null for a bearer or seed key,
   *  whose reach is its own. */
  private grantedRepos(cred: { id: string; granted: boolean; cutoverFrozen: boolean }): string[] | null {
    return cred.granted
      ? this.rows<{ repository_id: string }>('SELECT repository_id FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', cred.id)
        .map((r) => r.repository_id).filter((repository) => runnerKeyAllowed(this.c.store, cred.id, repository))
      : cred.cutoverFrozen
        ? this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL')
          .map((r) => r.id).filter((repository) => runnerKeyAllowed(this.c.store, cred.id, repository))
        : null;
  }

  /** A bearer or seed key's allow-list, for B-86's grant answer — the reach it has always
   *  declared within. A granted key never comes here (its reach is its grants, `credential()`),
   *  so this is the row's list as mirrored (§4). */
  private credentialAllowed(id: string): string[] {
    const row = this.rows<{ allowed_capabilities: string }>('SELECT allowed_capabilities FROM credentials WHERE id = ?', id)[0];
    return row ? [...(JSON.parse(row.allowed_capabilities) as string[])] : [];
  }

  private recordReports(runner: number, grants: string[] | null, reports: Heartbeat['reports'], now: number) {
    const refused = [];
    for (const [i, report] of reports.entries()) {
      const claim = 'claim_id' in report ? report.claim_id : 0;
      const held = claim ? this.rows<{ ticket_id: string }>("SELECT ticket_id FROM claims WHERE id = ? AND runner_id = ? AND status = 'active'", claim, runner)[0] : null;
      const repo = held ? repositoryOf(held.ticket_id) : 'repository' in report ? report.repository : null;
      if (!repo || (grants && !grants.includes(repo)) || !this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL', repo).length) {
        refused.push({ index: i, ...refusalEnvelope(!repo ? 'not-holder' : grants && !grants.includes(repo) ? 'arena-not-granted' : 'not-found') });
        continue;
      }
      const scope = [runner, repo, claim] as const;
      this.exec(`INSERT INTO runner_reports (runner_id, repository_id, claim_id, key, received_at, payload, insertion_order)
        VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(insertion_order), 0) + 1 FROM runner_reports))
        ON CONFLICT (runner_id, repository_id, claim_id, key) DO UPDATE SET received_at = excluded.received_at, payload = excluded.payload`,
        ...scope, report.key, now, report.payload);
      this.exec(`DELETE FROM runner_reports WHERE runner_id = ? AND repository_id = ? AND claim_id = ? AND key IN (
        SELECT key FROM runner_reports WHERE runner_id = ? AND repository_id = ? AND claim_id = ?
        ORDER BY received_at DESC, insertion_order DESC LIMIT -1 OFFSET ?)`, ...scope, ...scope, REPORT_KEYS_MAX);
    }
    return refused;
  }

  /** §3's write budget: capability rows change only with the settings hash. */
  private rewriteSettings(runnerId: number, hb: Heartbeat, hash: string) {
    this.exec('DELETE FROM runner_capabilities WHERE runner_id = ?', runnerId);
    const seen = new Set<string>();
    const withdrawn = new Set(hb.withdrawn.map((entry) => entry.capability));
    for (const declared of hb.capabilities) {
      // A role is stored as its capabilities (§7.2 rule 4), each row naming what was declared;
      // a name that expands to nothing (`none`) stores no row.
      for (const cap of capabilitiesOf([declared])) {
        if (seen.has(cap) || withdrawn.has(cap)) continue;
        seen.add(cap);
        this.exec('INSERT INTO runner_capabilities (runner_id, capability, declared) VALUES (?, ?, ?)', runnerId, cap, declared);
      }
      if (declared === 'human-operator' && !seen.has('human-operator') && !withdrawn.has(declared)) {
        // Rule 6 reads the declared role itself (§7.2), so it gets a row of its own.
        seen.add('human-operator');
        this.exec('INSERT INTO runner_capabilities (runner_id, capability, declared) VALUES (?, ?, ?)', runnerId, 'human-operator', declared);
      }
    }
    // R-BTN-107 (B-429): what its executor provides, matched by name beside the declaration.
    for (const cap of hb.provides) {
      if (withdrawn.has(cap)) continue;
      this.exec(`INSERT INTO runner_capabilities (runner_id, capability, declared, provided) VALUES (?, ?, ?, 1)
                 ON CONFLICT (runner_id, capability) DO UPDATE SET provided = 1`, runnerId, cap, cap);
    }
    // R-BTN-60: the tags rule 8 matches, as declared.
    this.exec('DELETE FROM runner_tags WHERE runner_id = ?', runnerId);
    for (const tag of hb.tags) this.exec('INSERT INTO runner_tags (runner_id, tag) VALUES (?, ?)', runnerId, tag);
    // R-BTN-48: the courses its checkouts run, at their versions — rule 9 reads them.
    this.exec('DELETE FROM runner_courses WHERE runner_id = ?', runnerId);
    for (const c of hb.courses) {
      this.exec('INSERT INTO runner_courses (runner_id, repository_id, course_id, version) VALUES (?, ?, ?, ?)', runnerId, c.repository, c.course, c.version);
    }
    this.exec('UPDATE runners SET settings_hash = ?, withdrawn_json = ? WHERE id = ?', hash,
      hb.withdrawn.length ? JSON.stringify(hb.withdrawn) : null, runnerId);
  }

  /** §6.8: a path reported under a claim is linked to it; one reported with none waits for the
   *  next claim (`Claims.claim` links it). A repeat report moves `last_pushed_at` and fills a
   *  missing `activity_id` once that activity has arrived. */
  private recordTranscripts(runnerId: number, hb: Heartbeat, now: number, credential: string) {
    const unlinked: number[] = [];
    if (!hb.transcripts.length) return unlinked;
    const claims = this.activeClaims(runnerId);
    for (const t of hb.transcripts) {
      // An activity not received yet only defers the link: the pointer is stored, and a later
      // report of it, once the activity has arrived, fills the link in.
      if (t.activity_id && !this.rows('SELECT 1 FROM activities WHERE runner_id = ? AND id = ?', runnerId, t.activity_id).length) {
        unlinked.push(t.index ?? -1);
        t.activity_id = undefined;
      }
      // B-188: the claim a pointer belongs to — the one it names, else its activity's, else the
      // lone claim; with several held and none named, it waits for a claim as one with none does.
      const named = t.claim_id ?? (t.activity_id ? this.rows<{ claim_id: number | null }>('SELECT claim_id FROM activities WHERE runner_id = ? AND id = ?', runnerId, t.activity_id)[0]?.claim_id ?? undefined : undefined);
      const claim = t.refused_run ? this.rows<{ id: number; ticket_id: string; api_lease_cap_at: number | null }>(
        `SELECT c.id, c.ticket_id, c.api_lease_cap_at FROM claims c JOIN conditions d ON d.claim_id = c.id
         WHERE c.id = ? AND c.runner_id = ? AND d.type = ? AND d.run_id = ?`, named, runnerId, UNSUPPORTED, t.refused_run)[0]
        : named != null ? claims.find((c) => c.id === named) ?? null : claims.length === 1 ? claims[0] : null;
      if (t.refused_run && !claim) {
        const active = claims.find((c) => c.id === named);
        const pending = active && (active.api_lease_cap_at == null || active.api_lease_cap_at > now)
          && runnerKeyAllowed(this.c.store, credential, repositoryOf(active.ticket_id))
          && transcriptReposOf(this.c.store, repositoryOf(active.ticket_id)).includes(t.repo)
          && this.rows(`SELECT 1 FROM claim_legs WHERE claim_id = ? AND run_id = ?
            AND finished_at IS NULL AND abandoned_at IS NULL`, active.id, t.refused_run).length;
        hb.transcript_refusals.push({ index: t.index ?? -1, code: pending ? 'transcript-pending' : 'invalid-params',
          message: pending ? 'the run has not ended yet' : 'refused_run does not name this runner’s unsupported end' });
        continue;
      }
      if (claim) {
        if (!runnerKeyAllowed(this.c.store, credential, repositoryOf(claim.ticket_id))) {
          hb.transcript_refusals.push({ index: t.index ?? -1, code: 'forbidden', message: 'this repository does not allow API-key runners' });
          continue;
        }
        if (!t.refused_run && claim.api_lease_cap_at !== null && claim.api_lease_cap_at <= now) {
          hb.transcript_refusals.push({ index: t.index ?? -1, code: 'claim-ended', message: 'the claim lease expired' });
          continue;
        }
        // A pointer under a claim names one of that claim's repository's transcript repositories
        // (§6.8, R-BTN-66): another repository's list does not widen it.
        if (!transcriptReposOf(this.c.store, repositoryOf(claim.ticket_id)).includes(t.repo)) {
          hb.transcript_refusals.push({ index: t.index ?? -1, code: 'invalid-params', message: `transcripts[${t.index}].repo: ${t.repo} is not one of ${repositoryOf(claim.ticket_id)}'s transcript repositories` });
          continue;
        }
        this.exec(`INSERT INTO transcripts (runner_id, claim_id, repo, path, role, activity_id, first_seen_at, last_pushed_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT (runner_id, repo, path, claim_id) DO UPDATE SET last_pushed_at = COALESCE(excluded.last_pushed_at, transcripts.last_pushed_at),
                     activity_id = COALESCE(transcripts.activity_id, excluded.activity_id)`,
          runnerId, claim.id, t.repo, t.path, t.role, t.activity_id ?? null, now, t.pushed_at ?? null);
        if (t.refused_run) this.exec('UPDATE conditions SET url = ? WHERE claim_id = ? AND run_id = ? AND type = ?',
          transcriptUrl(t.repo, t.path), claim.id, t.refused_run, UNSUPPORTED);
      } else {
        this.exec(`INSERT INTO pending_transcripts (runner_id, repo, path, role, activity_id, first_seen_at, last_pushed_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT (runner_id, repo, path) DO UPDATE SET last_pushed_at = COALESCE(excluded.last_pushed_at, pending_transcripts.last_pushed_at),
                     activity_id = COALESCE(pending_transcripts.activity_id, excluded.activity_id)`,
          runnerId, t.repo, t.path, t.role, t.activity_id ?? null, now, t.pushed_at ?? null);
      }
    }
    return unlinked;
  }

  // ── messages (§9) ────────────────────────────────────────────────────────────────────────

  /** Delivery is the heartbeat (§9): pending messages become delivered; delivered ones not yet
   *  acknowledged are sent again, so a lost response loses nothing. */
  private deliver(runnerId: number, now: number) {
    // Older sidecars match by ticket alone. Do not send a bound release after its claim ends.
    // A pre-upgrade owner-cancel without a claim ID cannot safely be assigned to any holder.
    const out = this.rows<{ id: number; kind: string; payload_json: string | null; sent_at: number; obsolete: number }>(
      `SELECT id, kind, payload_json, sent_at,
         CASE WHEN kind != 'release' THEN 0
         WHEN json_extract(payload_json, '$.claim_id') IS NOT NULL THEN NOT EXISTS (
           SELECT 1 FROM claims c WHERE c.id = json_extract(m.payload_json, '$.claim_id')
             AND c.runner_id = m.to_runner_id AND c.ticket_id = json_extract(m.payload_json, '$.ticket_id') AND c.status = 'active'
         ) WHEN from_principal GLOB 'owner:*' AND json_extract(payload_json, '$.reason') = 'owner-cancel' THEN 1
         ELSE 0 END AS obsolete
       FROM messages m WHERE to_runner_id = ? AND status IN ('pending','delivered')
       AND kind IN ('release','status_request','wind-down','unblocked') ORDER BY id`, runnerId);
    for (const m of out) if (m.obsolete) this.exec(`UPDATE messages SET status = 'expired' WHERE id = ?`, m.id);
    this.exec(`UPDATE messages SET status = 'delivered', delivered_at = ? WHERE to_runner_id = ? AND status = 'pending'`, now, runnerId);
    return out.filter((m) => !m.obsolete).map((m) => ({ id: m.id, kind: m.kind, payload: m.payload_json ? JSON.parse(m.payload_json) : null, sent_at: m.sent_at }));
  }

  /** `POST /v1/ui/messages`: a release (`requested`, `provider-suspended`), a
   *  status request, or a wind-down (B-109: the runner drains — its current leg completes, then
   *  it exits without claiming again), from the owner to one runner. */
  sendMessage(owner: string, body: unknown, scope?: { repository?: string; owns: (id: string) => boolean; live: (id: string) => boolean }, runner?: number) {
    const m = checkMessage(body);
    if (runner !== undefined && runner !== m.to_runner_id) bad('to_runner_id', 'must match the runner in the route');
    if (m.to_claim_id !== undefined) {
      // R-BTN-372: a release to a person's session claim, addressed to the claim; the call on
      // the claim that delivers it ends the claim `released:requested`.
      const held = this.rows<{ repository_id: string }>(
        `SELECT t.repository_id FROM claims c JOIN tickets t ON t.id = c.ticket_id
         WHERE c.id = ? AND c.person IS NOT NULL AND c.ticket_id = ? AND c.status = 'active'`, m.to_claim_id, m.payload?.ticket_id as string)[0];
      if (!held || (scope && (scope.repository !== undefined ? held.repository_id !== scope.repository
        : !scope.live(held.repository_id) || !scope.owns(held.repository_id)))) {
        throw new BatonError('forbidden', 'no session claim holds this ticket in scope');
      }
      return this.exec<{ id: number }>(`INSERT INTO messages (kind, payload_json, from_principal, to_claim_id, sent_at, status)
        VALUES ('release', ?, ?, ?, ?, 'pending') RETURNING id`, JSON.stringify(m.payload), `owner:${owner}`, m.to_claim_id, this.c.now()).one();
    }
    if (!this.rows('SELECT 1 FROM runners WHERE id = ?', m.to_runner_id).length) throw new BatonError('not-found', 'no such runner');
    if (m.kind === 'release') {
      const held = this.rows<{ repository_id: string; id: number }>(
        `SELECT t.repository_id, c.id FROM claims c JOIN tickets t ON t.id = c.ticket_id
         WHERE c.runner_id = ? AND c.ticket_id = ? AND c.status = 'active'`, m.to_runner_id, m.payload?.ticket_id as string)[0];
      if (!held || (scope && (scope.repository !== undefined ? held.repository_id !== scope.repository
        : !scope.live(held.repository_id) || !scope.owns(held.repository_id)))) {
        throw new BatonError('forbidden', 'the runner does not hold this ticket in scope');
      }
      if (m.payload?.reason === 'owner-stop') m.payload.claim_id = held.id;
    } else if (scope) {
      // These messages affect the whole runner, not just work on the repository in the URL.
      const repos = this.rows<{ repository_id: string }>(
        `SELECT g.repository_id FROM runner_grants g JOIN runners w ON w.credential_id = g.credential_id
         WHERE w.id = ? AND g.revoked_at IS NULL
         UNION SELECT t.repository_id FROM claims c JOIN tickets t ON t.id = c.ticket_id
         WHERE c.runner_id = ? AND c.status = 'active'`, m.to_runner_id, m.to_runner_id);
      if (!repos.some((r) => scope.repository !== undefined ? r.repository_id === scope.repository : scope.live(r.repository_id))
        || repos.some((r) => !scope.owns(r.repository_id))) {
        throw new BatonError('forbidden', 'the runner is outside this owner’s scope');
      }
    }
    return this.enqueueMessage(owner, m.to_runner_id, m.kind, m.payload);
  }

  /** R-BTN-12: called in the same transaction as the authorized hold. A ticket without a
   *  holder is still held; a delayed stop must not stop a later claim after a lift. */
  stopHolder(owner: string, ticket: string) {
    const held = this.rows<{ id: number; runner_id: number }>(
      `SELECT id, runner_id FROM claims WHERE ticket_id = ? AND status = 'active'`, ticket)[0];
    if (held) this.enqueueMessage(owner, held.runner_id, 'release', { ticket_id: ticket, claim_id: held.id, reason: 'owner-stop' });
  }

  private enqueueMessage(owner: string, runner: number, kind: string, payload: Record<string, unknown> | null) {
    return this.exec<{ id: number }>(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status)
      VALUES (?, ?, ?, ?, ?, 'pending') RETURNING id`,
      kind, payload ? JSON.stringify(payload) : null, `owner:${owner}`, runner, this.c.now()).one();
  }

  /** `POST /v1/runner/messages/{id}/ack`: the runner acknowledges; a status request's reply is
   *  stored as a `status_report` carrying the current activity (the server attaches it). */
  ack(runnerId: number, messageId: number, body: unknown) {
    const reply = checkAck(body); // §10.4: before any write
    const m = this.rows<{ id: number; kind: string; status: string }>('SELECT id, kind, status FROM messages WHERE id = ? AND to_runner_id = ?', messageId, runnerId)[0];
    if (!m) throw new BatonError('not-found', 'no such message for this runner');
    if (m.status === 'expired') bad('message', 'has expired');
    if (m.status === 'acknowledged') return { ok: true };
    const now = this.c.now();
    this.exec(`UPDATE messages SET status = 'acknowledged', acknowledged_at = ?, delivered_at = COALESCE(delivered_at, ?) WHERE id = ?`, now, now, m.id);
    if (m.kind === 'status_request' && reply) {
      // The table needs a recipient; a report is addressed back to its sender and read by the dashboard.
      this.exec(`INSERT INTO messages (kind, payload_json, from_runner_id, to_runner_id, in_reply_to, sent_at, delivered_at, acknowledged_at, status)
                 VALUES ('status_report', ?, ?, ?, ?, ?, ?, ?, 'acknowledged')`,
        JSON.stringify({ activity: this.currentActivity(runnerId), text: reply.text }), runnerId, runnerId, m.id, now, now, now);
    }
    return { ok: true };
  }

  // ── activities (§6.9) ───────────────────────────────────────────────────────────────────

  /** `POST /v1/runner/activities`: each one upserted under `(runner_id, id)`, so a retry is
   *  idempotent and one runner never touches another's rows. Refusals are per activity. */
  activities(runnerId: number, body: unknown) {
    const list = (body as { activities?: unknown })?.activities;
    if (!Array.isArray(list) || list.length > 200) bad('activities', 'must be a list of at most 200');
    const refused: { id: string | null; code: string; message: string }[] = [];
    const now = this.c.now();
    for (const [i, raw] of (list as unknown[]).entries()) {
      try {
        this.c.store.transaction(() => this.upsertActivity(runnerId, checkActivity(raw, `activities[${i}]`), now));
      } catch (e) {
        if (!(e instanceof BatonError)) throw e;
        refused.push({ id: (raw as { id?: string })?.id ?? null, code: e.code, message: e.message });
      }
    }
    return { ok: true, refused };
  }

  /** §10.4 as amended (R-BTN-92, B-182): an activity's pull-request URL belongs to the claim's
   *  ticket's repositories — its home, or one of its `repos:` resolving to a `code_repos` entry
   *  (R-BTN-140) — each by the link rule over its own `web_base`, whatever its forge; with no
   *  claim, to any registered repository. */
  private checkPullRequest(url: string, claimId: number | null, field: string) {
    type Home = { id: string; repos: string };
    const ofClaim = claimId === null ? [] : this.rows<Home>(
      `SELECT p.id, t.repos FROM claims c JOIN tickets t ON t.id = c.ticket_id JOIN repositories p ON p.id = t.repository_id WHERE c.id = ?`, claimId);
    // A claim whose ticket the board no longer carries, or no claim: any registered repository.
    const homes = ofClaim.length ? ofClaim : this.rows<Home>(`SELECT id, '[]' AS repos FROM repositories WHERE retired_at IS NULL`);
    for (const h of homes) {
      const repos = JSON.parse(h.repos) as string[];
      for (const base of ticketRepositories(this.c.store, h.id, repos)) {
        if (isPullRequestUrl(base.forge, url, base.webBase)) return;
      }
    }
    bad(field, 'must be a pull request of the ticket’s repositories, under its forge');
  }

  private upsertActivity(runnerId: number, a: ActivityReport, now: number) {
    const existing = this.rows<{ kind: string; claim_id: number | null; ended_at: number | null; parent_id: string | null }>(
      'SELECT kind, claim_id, ended_at, parent_id FROM activities WHERE runner_id = ? AND id = ?', runnerId, a.id)[0];
    if (existing && (existing.kind !== a.kind || (existing.claim_id ?? null) !== (a.claim_id ?? null))) {
      bad(`activity ${a.id}`, 'kind and claim_id cannot change');
    }
    if (typeof a.detail?.pr === 'string') this.checkPullRequest(a.detail.pr, a.claim_id, `activity ${a.id}.detail.pr`);
    if (a.claim_id !== null) {
      const claim = this.rows<{ runner_id: number; status: string; ended_at: number | null; credential_id: string; ticket_id: string; api_lease_cap_at: number | null }>(
        'SELECT c.runner_id, c.status, c.ended_at, w.credential_id, c.ticket_id, c.api_lease_cap_at FROM claims c JOIN runners w ON w.id = c.runner_id WHERE c.id = ?', a.claim_id)[0];
      if (!claim || claim.runner_id !== runnerId) throw new BatonError('not-holder', `claim ${a.claim_id} is not this runner's`);
      requireRunnerKeyPolicy(this.c.store, claim.credential_id, repositoryOf(claim.ticket_id));
      if (claim.status === 'active' && claim.api_lease_cap_at !== null && claim.api_lease_cap_at <= now) {
        throw new BatonError('claim-ended', 'the claim lease expired');
      }
      if (claim.status !== 'active') {
        // §6.9: for 10 minutes after the end, an update that only closes an open activity is
        // accepted; anything else, and every later update, is claim-ended.
        const closesOpen = existing && existing.ended_at == null && a.ended_at !== undefined;
        if (!closesOpen || now - (claim.ended_at ?? 0) > CLOSE_GRACE_MS) throw new BatonError('claim-ended', `claim ${a.claim_id} has ended`);
      }
    }
    let parent = a.parent_id ?? existing?.parent_id ?? null;
    if (a.parent_id) {
      const p = this.rows<{ claim_id: number | null }>('SELECT claim_id FROM activities WHERE runner_id = ? AND id = ?', runnerId, a.parent_id)[0];
      if (!p || (p.claim_id ?? null) !== a.claim_id) bad(`activity ${a.id}.parent_id`, 'must name this runner’s activity under the same claim');
    } else if (!existing && a.kind === 'reviewer' && a.claim_id !== null) {
      // §6.9: a reviewer is parented to the newest open review-round on its claim.
      parent = this.rows<{ id: string }>(`SELECT id FROM activities WHERE runner_id = ? AND claim_id = ? AND kind = 'review-round' AND ended_at IS NULL
                                           ORDER BY started_at DESC LIMIT 1`, runnerId, a.claim_id)[0]?.id ?? null;
    }
    if (a.call_id) {
      const other = this.rows<{ id: string }>('SELECT id FROM activities WHERE runner_id = ? AND call_id = ?', runnerId, a.call_id)[0];
      if (other && other.id !== a.id) bad(`activity ${a.id}.call_id`, `is already activity ${other.id}'s`);
    }
    if (existing) {
      this.exec(`UPDATE activities SET label = COALESCE(?, label), detail_json = COALESCE(?, detail_json), ended_at = COALESCE(?, ended_at),
                   outcome = COALESCE(?, outcome), seq = COALESCE(?, seq), received_at = ? WHERE runner_id = ? AND id = ?`,
        a.label ?? null, a.detail ? JSON.stringify(a.detail) : null, a.ended_at ?? null, a.outcome ?? null, a.seq ?? null, now, runnerId, a.id);
      return;
    }
    this.exec(`INSERT INTO activities (runner_id, id, claim_id, parent_id, call_id, kind, seq, label, source, started_at, ended_at, outcome, received_at, detail_json, insertion_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(insertion_order), 0) + 1 FROM activities))`,
      runnerId, a.id, a.claim_id, parent, a.call_id ?? null, a.kind, a.seq ?? null, a.label ?? null, a.source, a.started_at,
      a.ended_at ?? null, a.outcome ?? null, now, a.detail ? JSON.stringify(a.detail) : null);
    if (a.kind === 'reviewer' && typeof a.detail?.substituted_for === 'string') {
      // §6.9: a substitution is derived from the reviewer activity, not reported separately.
      const item = a.claim_id ? this.rows<{ ticket_id: string }>('SELECT ticket_id FROM claims WHERE id = ?', a.claim_id)[0]?.ticket_id ?? null : null;
      this.event('reviewer-substituted', `runner:${runnerId}`, { activity: a.id, agent: a.detail.agent ?? a.label ?? null, substituted_for: a.detail.substituted_for }, item, a.claim_id);
    }
  }

  // ── the alarm's share (§3) ──────────────────────────────────────────────────────────────

  /** The expiry of a reaped runner's open messages (§9). R3-1212 adds reaping. */
  alarm() {
    const now = this.c.now();
    this.exec(`DELETE FROM runner_reports WHERE insertion_order IN (
      SELECT rr.insertion_order FROM ${REPORTS_FROM} WHERE (${REPORT_AGE_FROM}) <= ?)`, now - REPORT_HORIZON_MS);
    // B-236: driven from the open messages (`messages_by_status`), each runner read by its key —
    // never from the reaped runners, whose rows are kept forever (R-BTN-3).
    this.exec(`UPDATE messages SET status = 'expired' WHERE status IN ('pending','delivered')
               AND EXISTS (SELECT 1 FROM runners w WHERE w.id = messages.to_runner_id AND w.reaped_at IS NOT NULL)`);
  }

  // ── mode and shadow reports (R-BTN-28, §13 step 2) ──────────────────────────────────────

  /** `GET /v1/runner/mode?repository=` (§11): whether that repository has cut over. */
  mode(repo: string) {
    const at = this.rows<{ cutover_at: number | null }>('SELECT cutover_at FROM repositories WHERE id = ?', repo)[0]?.cutover_at ?? null;
    return at != null ? { mode: 'cut-over' as const, cutover_at: at } : { mode: 'shadow' as const };
  }

  /** `POST /v1/runner/shadow-report`: in shadow, `claim.sh` reports each git transition and
   *  Baton records it as a claim row, deciding nothing; a report the claim constraints refuse —
   *  a second active claim on the item or for the runner — is a `shadow-conflict` event. */
  shadowReport(runnerId: number, body: unknown) {
    const r = checkShadowReport(body);
    const repo = repositoryOf(r.ticket_id);
    const credential = this.rows<{ credential_id: string }>('SELECT credential_id FROM runners WHERE id = ?', runnerId)[0]?.credential_id;
    if (credential) requireRunnerKeyPolicy(this.c.store, credential, repo);
    if (!this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL', repo).length) throw new BatonError('invalid-params', 'ticket_id: not a registered repository’s ticket');
    if (this.mode(repo).mode !== 'shadow') throw new BatonError('forbidden', `${repo}'s shadow reports ended at its cutover`);
    const actor = `runner:${runnerId}`;
    const conflict = (reason: string) => {
      this.event('shadow-conflict', actor, { ...r, reason }, r.ticket_id);
      return { ok: true, conflict: reason };
    };
    const holder = this.rows<{ id: number; runner_id: number }>(`SELECT id, runner_id FROM claims WHERE ticket_id = ? AND status = 'active'`, r.ticket_id)[0];
    if (r.transition === 'claim') {
      if (holder && holder.runner_id === runnerId) {
        // A retried report (same nonce) is the same claim; another nonce is a second git claim.
        const same = this.rows('SELECT 1 FROM claims WHERE id = ? AND nonce = ?', holder.id, r.nonce).length;
        return same ? { ok: true, claim_id: holder.id } : conflict('already-held');
      }
      if (holder) return conflict(`held-by-runner:${holder.runner_id}`);
      const mine = this.activeClaim(runnerId);
      if (mine) return conflict(`runner-holds:${mine.ticket_id}`);
      const head = this.rows<{ sha: string | null }>('SELECT sha FROM board_head WHERE repository_id = ?', repo)[0]?.sha ?? '';
      // R-BTN-62: as any claim, judged only by a reading numbered after it.
      const { id } = this.exec<{ id: number }>(`INSERT INTO claims (ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, claim_observation, station, start_path, course_id)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', COALESCE((SELECT last_handed_out FROM board_head WHERE repository_id = ?), 0),
                         COALESCE((SELECT station FROM ticket_stations WHERE ticket_id = ?), ''), COALESCE((SELECT path FROM ticket_stations WHERE ticket_id = ?), '[]'),
                         (SELECT course_id FROM tickets WHERE id = ?)) RETURNING id`,
        r.ticket_id, runnerId, `shadow:${runnerId}:${r.ticket_id}:${r.nonce}`, r.nonce!, head, r.at, repo, r.ticket_id, r.ticket_id, r.ticket_id).one();
      this.event('claimed', actor, { shadow: true, nonce: r.nonce }, r.ticket_id, id);
      if (credential) observeLegacyRunner(this.c.store, credential, [repo], this.declaredHoldings(runnerId), this.c.now());
      this.c.held(r.ticket_id, true); // a claim's start is silent (R-BTN-77)
      return { ok: true, claim_id: id };
    }
    // `set`: in-progress and in-review keep the claim — in-review is an activity of an active
    // claim, which lasts through the gate and the merge (§6.5); any other status ends it.
    const keeps = r.status === 'in-progress' || r.status === 'in-review';
    if (!holder) return keeps ? conflict('no-claim') : { ok: true };
    if (holder.runner_id !== runnerId) return conflict(`held-by-runner:${holder.runner_id}`);
    if (keeps) return { ok: true, claim_id: holder.id };
    // R-BTN-62: the counter when it ended, as every end records.
    this.exec(`UPDATE claims SET status = 'released', ended_at = ?, end_reason = ?,
                 end_observation = COALESCE((SELECT last_handed_out FROM board_head WHERE repository_id = ?), 0) WHERE id = ?`,
      r.at, `shadow:${r.status}`, repo, holder.id);
    this.event('released', actor, { shadow: true, status: r.status }, r.ticket_id, holder.id);
    // The end leaves the ticket unheld: like every end it is never an unblocking, and one that
    // leaves the ticket blocked logs `blocked`, which wakes no one (R3-1254, B-26).
    this.c.held(r.ticket_id, false);
    return { ok: true, claim_id: holder.id };
  }

  /** A runner's declared courses (R-BTN-48) with each one's `min_runner_version` — only those
   *  below it (rule 9), or all of them for the Runners view. A course no repository registered
   *  has no minimum and is never stale. A runner that declares no course at all (a sidecar from
   *  before R-BTN-22's change) is stale on every registered course, its version `null`. */
  staleCourses(runnerId: number, all = false) {
    type Stale = { repository: string; course: string; version: number | null; min_runner_version: number | null };
    const declared = this.rows<Stale>(
      `SELECT f.repository_id AS repository, f.course_id AS course, f.version, c.min_runner_version
       FROM runner_courses f LEFT JOIN courses c ON c.repository_id = f.repository_id AND c.id = f.course_id
       WHERE f.runner_id = ? ORDER BY f.repository_id, f.course_id`, runnerId);
    if (all) return declared;
    if (!declared.length) {
      return this.rows<Stale>('SELECT repository_id AS repository, id AS course, NULL AS version, min_runner_version FROM courses ORDER BY repository_id, id');
    }
    return declared.filter((d) => d.min_runner_version != null && (d.version as number) < d.min_runner_version);
  }

  // ── the dashboard's Runners view (§14) ──────────────────────────────────────────────────

  /** Every runner row ever registered (R-BTN-3), with one read per list (B-250).
   *  B-270 / S-BTN-243: only live runners get their latest transcript and report. The
   *  roster is already read for the response; `isLive` selects the same set as a range
   *  read through `runners_live`, without a second roster query. */
  runnersView(now: number, page?: { repository: string; after: number; limit: number }) {
    const runners = this.rows<Row & Lease & { reaped_at: number | null }>(`SELECT id, hostname, session_name, harness, kind, isolation, model_id, lease_timeout_ms,
                                       first_seen_at, last_seen_at, last_activity_at, reaped_at, incarnation, profile_json, withdrawn_json, client_version FROM runners ${page ? `w WHERE w.id IN (SELECT DISTINCT runner_id FROM runner_courses WHERE repository_id = ? AND runner_id > ? ORDER BY runner_id LIMIT ?)
                                       ORDER BY w.id` : 'ORDER BY hostname, id'}`, ...(page ? [page.repository, page.after, page.limit] : []));
    const ids = JSON.stringify(runners.map((r) => r.id));
    if (!runners.length) return [];
    const capabilities = groupBy(this.rows<{ runner_id: number; capability: string; declared: string }>(`SELECT runner_id, capability, declared FROM runner_capabilities${page ? ' WHERE runner_id IN (SELECT value FROM json_each(?))' : ''} ORDER BY capability`, ...(page ? [ids] : [])), 'runner_id');
    const missing = missingProtocolByRunner(this.c.store, now, page?.repository);
    const courses = groupBy(this.rows(`SELECT f.runner_id, f.repository_id AS repository, f.course_id AS course, f.version, c.min_runner_version
                                       FROM runner_courses f LEFT JOIN courses c ON c.repository_id = f.repository_id AND c.id = f.course_id
                                       ${page ? 'WHERE f.runner_id IN (SELECT value FROM json_each(?))' : ''} ORDER BY f.repository_id, f.course_id`, ...(page ? [ids] : [])), 'runner_id');
    const claims = groupBy(this.rows(`SELECT runner_id, id, ticket_id, nonce, claimed_at FROM claims WHERE status = 'active'${page ? ' AND runner_id IN (SELECT value FROM json_each(?))' : ''} ORDER BY claimed_at, id`, ...(page ? [ids] : [])), 'runner_id');
    // §9.9: the newest open activity per runner — `received_at` breaks ties and is never served.
    const activity = new Map<number, { id: string; kind: string; label: string | null; started_at: number; claim_id: number | null; received_at: number }>();
    for (const a of this.rows<{ runner_id: number; id: string; kind: string; label: string | null; started_at: number; claim_id: number | null; received_at: number }>(
      `SELECT runner_id, id, kind, label, started_at, claim_id, received_at FROM activities WHERE ended_at IS NULL${page ? ' AND runner_id IN (SELECT value FROM json_each(?))' : ''}`, ...(page ? [ids] : []))) {
      const best = activity.get(a.runner_id);
      if (!best || a.started_at > best.started_at
        || (a.started_at === best.started_at && a.received_at > best.received_at)) activity.set(a.runner_id, a);
    }
    const liveIds = JSON.stringify(runners.filter((w) => isLive(w, now)).map((w) => w.id));
    const { transcript, reports } = runnerLatest((q, ids) => this.rows(q, ids), liveIds);
    return runners.map((w) => {
      const { lease_timeout_ms, withdrawn_json, ...roster } = w;
      const id = w.id as number;
      const alive = isLive(w, now);
      const claimsList = claims.get(id) ?? [];
      const a = activity.get(id);
      const t = transcript.get(id);
      const report = reports.get(id);
      return {
        ...roster,
        lease_timeout_s: Math.round(lease_timeout_ms / 1000),
        // B-253 (R-BTN-72): the runner's own opaque statement, stored as received — its `cli`
        // key names the CLI's pinning. NULL until a heartbeat carried one.
        profile: w.profile_json == null ? null : JSON.parse(w.profile_json as string) as Record<string, unknown>,
        alive,
        capabilities: capabilities.get(id) ?? [],
        ...protocolStatus(capabilities.get(id) ?? [], missing.get(id) ?? []),
        ...(typeof withdrawn_json === 'string' ? { withdrawn: JSON.parse(withdrawn_json) } : {}),
        courses: courses.get(id) ?? [],
        // R-BTN-4 (B-188): every claim the runner holds; `claim`, the oldest, for readers before it.
        claims: claimsList,
        claim: claimsList[0] ?? null,
        activity: a == null ? null : { id: a.id, kind: a.kind, label: a.label, started_at: a.started_at, claim_id: a.claim_id },
        // §6.8: built only as a blob link from validated parts, never a reported URL.
        transcript_url: t ? transcriptUrl(t.repo, t.path) : null,
        last_report: report == null ? null : { payload_json: report.payload_json, sent_at: report.sent_at },
      };
    });
  }

  /** R-BTN-197 (B-254): Needs you's runners below the recommended client — each live runner
   *  whose own statement (`client_version`, its last call's `Baton-Client`) is below
   *  `recommended`, with its version, folded out of the Runners view's own read so the state
   *  read costs no statement of its own for it (B-240's budget). A runner that named no version
   *  said nothing to compare and is not listed; liveness is the Runners view's own rule
   *  (`reaped_at` clear and the lease un-lapsed). */
  staleClients(runners: ({ alive: boolean } & Record<string, unknown>)[], recommended: string) {
    return runners
      .filter((w) => w.client_version != null && w.kind !== 'legacy' && w.alive && compareVersions(w.client_version as string, recommended) < 0)
      .map((w) => ({ hostname: w.hostname, session_name: w.session_name, client_version: w.client_version, recommended }));
  }
}
