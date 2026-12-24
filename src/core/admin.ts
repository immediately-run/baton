import { RUNNER_PIN_STUCK } from './conditionTypes';
import { refreshDependencyNotices, unconsentedPairs } from './dependencyNotices';
import { verifySshAttestation } from './fido';
import { hasPrs } from './forges';
// admin.ts — Baton's administration, the one set of validated functions behind `/v1/admin/*`,
// `/v1/owner/{repository}/*` and `POST /v1/login`, which `baton admin` and `baton owner` call on
// either host (BATON_SPEC §10.6 R-BTN-57/-58, R-BTN-66/-67, R-BTN-16). Every limit the owners
// need to hold against agents lives here, in SQLite, set by an administrator's or an owner's key:
// grants, owners, owner bars and the settings — never read from a board post. Administrators are
// BATON_ADMIN_KEYS alone. One key holds one role: administrator, owner, runner, probe, courier or
// sync key. Each act is an `admin` event; a bar change also dispatches the repository's sync.
import { BatonError, PENDING_COOKIE, SESSION_COOKIE } from './http';
import { logEvent, randomHex } from './db';
import { adminFingerprints, API_KEY_FINGERPRINT, KEY_FINGERPRINT, parseApiKeyLine, parseSshKey, sshPublicLine, verifyNamespacedSignature, type SshKey } from './auth';
import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { COURSE_ID, DAY_MS, HOSTNAME, INSTANCE_NAME, SESSION_TOKEN, TAG, checkAsks, checkConfirm, checkDeliverInteractions, checkGrantCapabilities, checkGrantMaxClaims, checkLogin, checkUnblockedTrigger, checkRepositoryId, checkRunnerFaults, checkRunnerTarget, checkRetry, GRANT_CAPABILITIES_MAX, parseAccessIdentities } from './validate';
import { checkForgeRepositoryId } from './validate';
import { REMIND_AFTER_S, type Notices } from './notices';
import { parseTranscriptRepo } from './links';
import { checkCodeRepos, checkPushers, codeReposOf, crossHostEntries, homeForgeOf, pushersOf, writeCodeRepos, type CodeRepo } from './codeRepos';
import { checkRegistration, retiredPath, seedEntries, type Registration, type Registry } from './registry';
import { graphOf, resolveLeg, type Graph } from './graph';
import { canonicalJson, decisionWriters, humanOnlyList, type HumanKeyMinimum, type ApproverEntry, type ApproverFacts, type Policies } from './policy';
import type { RetryPolicy } from './attempts';
import type { Deprecated } from './deprecated';
import type { Config, Row, Store } from './ports';
import { sha256Hex } from './runnerApi';
import { isRosterSource } from '../shared/roster';
import { rosterSource } from './roster';

/** A one-time link lives 5 minutes; a session 12 hours (R-BTN-57). */
export const LOGIN_LINK_MS = 5 * 60_000;
export const SESSION_MS = 12 * 3_600_000;
/** R-BTN-16: the two cookies Baton sets — a session, and R-BTN-155's pending sign-in. */
export { SESSION_COOKIE, PENDING_COOKIE };
/** Spec-silent bounds (recorded on R3-1240): owner bars in force per repository, required bars,
 *  legs per bar, owners per repository, capabilities per grant. */
const BARS_MAX = 200;
const REQUIRED_BARS_MAX = 32;
const LEGS_MAX = 64;
const OWNERS_MAX = 16;
/** A registered repository's fields §11's change form may set besides weight and keys. */
const LINK_FIELDS = ['remote', 'web_base', 'ci_identity', 'sync_workflow', 'dispatch'] as const;
/** A capability or role name, as a heartbeat declares one. */
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:@/-]{0,99}$/;

export interface RequiredBar {
  course: string;
  leg: string;
  except?: string[];
  tag_prefix: string;
}

export interface OwnerBar {
  id: number;
  repository_id: string;
  course: string;
  tag: string;
  legs: string[];
  applies: 'claim' | 'claim+advance';
  starts_at: number;
  ends_at: number | null;
  release_holders: boolean;
  reason: string;
}

const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};
/** A key's fingerprint as a path or body names it, checked before any SQL (§10.4; round 2, 2-A-3). */
const fingerprintOf = (v: unknown, field: string): string => (typeof v === 'string' && (KEY_FINGERPRINT.test(v) || API_KEY_FINGERPRINT.test(v)) ? v : bad(field, 'must be a key fingerprint, SHA256:… or bak_…'));
/** A bearer-token credential's id (CREDENTIALS' keys). */
const TOKEN_CREDENTIAL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (b: Record<string, unknown>, keys: string[], at: string) => {
  for (const k of Object.keys(b)) if (!keys.includes(k)) bad(`${at}.${k}`, 'unknown field');
};
/** A key's stored line: its type and base64 only — a comment is for people, never stored. */

/** A setting's value as the settings event carries it: the JSON settings parse back to their
 *  value; `scope_policy`'s bare word (B-134) is its own value, not JSON. */
function settingValue(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/** R-BTN-67: an owner bar's reason becomes `released:<reason>`; never one of §6.5's closed
 *  reasons, so an owner bar's release is never counted as a failed attempt (§6.10). */
export function isOwnerBarReason(r: unknown): r is string {
  return typeof r === 'string' && COURSE_ID.test(r) && !(CLOSED_RELEASE_REASONS as readonly string[]).includes(r) && !r.startsWith('cannot-finish');
}
/** §6.5's closed release reasons, which an owner bar's never is. `provider-suspended` is not one:
 *  R-BTN-67 gives it as an owner bar's own reason (round 2, 2-A-0). */
const CLOSED_RELEASE_REASONS = ['done', 'stale-board', 'off-branch', 'cannot-finish', 'lease-lost', 'requested', 'owner-stop', 'owner-cancel', 'course-changed', 'leg-timeout', 'awaiting-review-capacity', 'provider-exhausted', 'host-placement', 'host-setup', 'host-check'] as const;

/** Whether `tags` meet a required bar: one of them starts with its prefix (R-BTN-67). */
export const meetsRequiredBar = (bar: RequiredBar, tags: string[]) => tags.some((t) => t.startsWith(bar.tag_prefix));

/** A required bar covers a leg of a course (R-BTN-67): its course, or `*`; its named leg —
 *  followed through `renamed_from` in the course's file — or every leg but those in `except`. */
export function requiredBarCovers(bar: RequiredBar, course: string, leg: string, g: Graph | null): boolean {
  if (bar.course !== '*' && bar.course !== course) return false;
  const name = (n: string) => (g ? resolveLeg(g, n) ?? n : n);
  if (bar.leg !== '*') return name(bar.leg) === leg;
  return !(bar.except ?? []).some((e) => name(e) === leg);
}

type OwnerSeedEntry = { id: string; keys: { fingerprint: string; line: string }[]; fromOverlay: boolean };

export class Admin {
  constructor(private readonly c: {
    store: Store;
    deprecated: Pick<Deprecated, 'tierFields'>;
    now: () => number;
    registry: Registry;
    /** BATON_ADMIN_KEYS' lines, read on every call (a key that leaves ends its sessions). */
    adminKeys: () => string[];
    accessIdentities: () => string;
    origin: string;
    /** R-BTN-67: a bar change dispatches the repository's sync, after commit. */
    dispatchSync: (repository: string) => void;
    barsChanged?: (repository: string) => void;
    /** R-BTN-75, R-BTN-76: a grant made, changed or revoked moves the fleet's counts. */
    fleetChanged: () => void;
    dependencyVisibilityChanged: () => void;
    /** R-BTN-47 (B-173): retirement reaps the repository's active claims as an administrator's
     *  force-reap does, inside the retiring transaction. */
    reapForRetire: (repository: string, actor: string) => void;
    /** R-BTN-47 (B-173): retirement closes the repository's still-open conditions inside the
     *  same transaction, after the reaps — a `suspend` above all, which no run's end closes. */
    conditionsForRetire: (repository: string) => void;
    reviewMigratedGrant: (actor: string, repository: string, fingerprint: string) => void;
    /** R-BTN-80: a courier registered or revoked queues or closes its notices. */
    notices: Pick<Notices, 'registered' | 'revoked' | 'couriers'>;
    /** §12.8 (B-145): the repository policies — the approver lists the owner routes read. */
    attestationsChanged?: (repo?: string) => void;
    policies: Pick<Policies, 'current' | 'facts' | 'entryMatches' | 'listSatisfiable' | 'floors' | 'floorNames' | 'humanKeyAllowed' | 'attestationPins' | 'meetsHardware' | 'effectiveHumanKey'>;
    /** R-BTN-185 (B-145): BATON_HUMAN_KEYS' fingerprints (break-glass), parsed per call. */
    humanBreakGlass: () => Promise<Map<string, string>>;
  }) {}

  private dispatchSetting(repository: string): import('./ports').ForgeDispatch | null {
    const row = this.rows<{ dispatch: string | null }>('SELECT dispatch FROM repositories WHERE id = ?', repository)[0];
    return row?.dispatch ? JSON.parse(row.dispatch) : null;
  }

  private visibilityBefore() {
    return unconsentedPairs((query, ...args) => this.rows(query, ...args));
  }

  private visibilityChanged(before?: ReturnType<typeof unconsentedPairs>) {
    this.c.dependencyVisibilityChanged();
    return refreshDependencyNotices(this.c.store, this.c.now(), { before });
  }

  private rows<T = Record<string, unknown>>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }
  private exec<T = Row>(q: string, ...p: unknown[]) {
    return this.c.store.exec<T>(q, ...p);
  }
  /** Rows the last statement changed (SQLite's `changes()`, the same on both hosts). */
  private changed(): number {
    return this.rows<{ n: number }>('SELECT changes() AS n')[0].n;
  }
  private event(actor: string, detail: Record<string, unknown>, repository: string | null) {
    logEvent(this.c.store, this.c.now(), 'admin', actor, detail, null, null, repository);
  }

  // ── principals ──────────────────────────────────────────────────────────────────────────

  /** The administrators' keys by fingerprint (R-BTN-57). An unparsable line is no key. */
  adminFingerprints(): Promise<Map<string, string>> {
    return adminFingerprints(this.c.adminKeys());
  }

  /** An owner key's line by fingerprint, if it owns any live repository (R-BTN-58, R-BTN-47: a
   *  key whose only repositories are retired owns none, R-BTN-155). */
  ownerKey(fingerprint: string): string | null {
    return this.rows<{ public_key: string }>(
      `SELECT o.public_key FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
       WHERE o.fingerprint = ? AND o.removed_at IS NULL AND r.retired_at IS NULL LIMIT 1`, fingerprint)[0]?.public_key ?? null;
  }

  /** Whether `fingerprint` owns `repository` now (a retired repository is owned by no one,
   *  R-BTN-47). */
  owns(fingerprint: string, repository: string): boolean {
    return this.rows(
      `SELECT 1 FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
       WHERE o.fingerprint = ? AND o.repository_id = ? AND o.removed_at IS NULL AND r.retired_at IS NULL`, fingerprint, repository).length > 0;
  }

  /** The live repositories `fingerprint` owns now (R-BTN-372: an owner key's arenas). */
  ownedRepositories(fingerprint: string): Set<string> {
    return new Set(this.rows<{ repository_id: string }>(
      `SELECT o.repository_id FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
       WHERE o.fingerprint = ? AND o.removed_at IS NULL AND r.retired_at IS NULL`, fingerprint).map((r) => r.repository_id));
  }

  /** R-BTN-185: a registered human-only key's public line (a live one) — the tenant's own, as
   *  the host's BATON_HUMAN_KEYS lines are the root. Registration alone confers no ownership
   *  or right to answer a person leg (R-BTN-181). */
  humanKeyLine(fingerprint: string): string | null {
    return this.rows<{ public_key: string }>('SELECT public_key FROM human_keys WHERE fingerprint = ? AND revoked_at IS NULL', fingerprint)[0]?.public_key ?? null;
  }

  decisionKeyLine(fingerprint: string): string | null {
    return this.ownerKey(fingerprint) ?? this.humanKeyLine(fingerprint);
  }

  /** R-BTN-181: the writer a verified key carries here. Only a signed break-glass line
   *  can answer as human without owning this repository. Exclude administrators first. */
  private decisionWriter(repository: string, fingerprint: string, administrator: boolean, breakGlass: boolean): 'human' | 'owner' | null {
    if (administrator) return null;
    if (breakGlass) return 'human';
    if (!this.owns(fingerprint, repository)) return null;
    return this.humanKeyLine(fingerprint) ? 'human' : 'owner';
  }

  /** The key answer admission used by the write and its read-side hints. */
  decisionAuthority(repository: string, fingerprint: string, proof: { administrator: boolean; breakGlass: boolean }) {
    const policy = this.c.policies.current(repository)?.policy;
    const writer = this.decisionWriter(repository, fingerprint, proof.administrator, proof.breakGlass);
    if (proof.administrator) return { writer: null, why: 'an administrator’s key is never an owner key (R-BTN-57)' };
    if (!writer) return { writer: null, why: `this key does not own ${repository}; only a signed break-glass line can answer without ownership (R-BTN-181)` };
    if (writer === 'human' && !this.c.policies.humanKeyAllowed(fingerprint, policy?.human_key)) {
      return { writer: null, why: `${repository}'s policy requires an attested hardware key for a human answer (R-BTN-185)` };
    }
    const writers = decisionWriters(policy);
    if (writer === 'owner' && writers.length === 1 && writers[0] === 'human') {
      return { writer: null, why: `${repository}'s policy counts a person's answer from a human-only key alone (R-BTN-191)` };
    }
    if (!writers.includes(writer)) {
      return { writer: null, why: `${repository}'s policy does not admit a ${writer} writer for std:decision@1 (R-BTN-191)` };
    }
    return { writer, why: null };
  }

  /** Match the decision writer classification when previewing attestation-only answers. */
  hasHumanDecisionWriter(repository: string, breakGlass: ReadonlySet<string>, admins: ReadonlyMap<string, string>, minimum?: HumanKeyMinimum): boolean {
    const eligible = (fp: string, root: boolean) => this.c.policies.humanKeyAllowed(fp, minimum) && this.decisionWriter(repository, fp, admins.has(fp), root) === 'human';
    const registered = this.rows<{ fingerprint: string }>('SELECT fingerprint FROM human_keys WHERE revoked_at IS NULL');
    return [...breakGlass].some((fp) => eligible(fp, true)) ||
      registered.some(({ fingerprint }) => eligible(fingerprint, false));
  }

  /** R-BTN-57: the role a key already holds, if any — one role per key. A key whose only
   *  repositories are retired owns none (R-BTN-47, R-BTN-155). */
  private roleOf(fingerprint: string, admins: Map<string, string>): string | null {
    if (admins.has(fingerprint)) return 'administrator';
    if (this.rows(
      `SELECT 1 FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
       WHERE o.fingerprint = ? AND o.removed_at IS NULL AND r.retired_at IS NULL`, fingerprint).length) return 'owner';
    if (this.rows('SELECT 1 FROM sync_keys WHERE fingerprint = ?', fingerprint).length) return 'sync';
    const c = this.rows<{ kind: string }>('SELECT kind FROM credentials WHERE id = ?', fingerprint)[0];
    return c ? c.kind : null;
  }

  /** Whether an administrator revoked `fingerprint` as an owner key, on any repository (R-BTN-57):
   *  the route refuses it (`mayOwn`), the seed skips it (`seedOwners`). */
  private revokedOwner(fingerprint: string): boolean {
    return this.rows('SELECT 1 FROM repository_owners WHERE fingerprint = ? AND revoked_at IS NOT NULL', fingerprint).length > 0;
  }

  /** Whether `fingerprint` may become an owner of `repository` (null: a new one): no other role
   *  (R-BTN-57), and not an owner key an administrator revoked — another owner never brings it
   *  back (round 1, 1-A-3). Throws `conflict`. */
  private mayOwn(fingerprint: string, admins: Map<string, string>) {
    if (this.revokedOwner(fingerprint)) throw new BatonError('conflict', 'this owner key was revoked; its holder needs a new key');
    const role = this.roleOf(fingerprint, admins);
    if (role && role !== 'owner') throw new BatonError('conflict', `this key is already a ${role} key (R-BTN-57: one role per key)`);
  }

  // ── the policy's approver lists (R-BTN-188, R-BTN-185; B-145 items 11 and 12) ──────────

  /** Every fingerprint that counts as a human-only key: the tenant's registered ones and the
   *  host's BATON_HUMAN_KEYS lines (break-glass). Parsed per call, like the administrators'. */
  private async humanMarks(): Promise<Set<string>> {
    const out = new Set(this.rows<{ fingerprint: string }>('SELECT fingerprint FROM human_keys WHERE revoked_at IS NULL').map((r) => r.fingerprint));
    for (const fp of await this.breakGlassSet()) out.add(fp);
    return out;
  }

  /** BATON_HUMAN_KEYS' fingerprints alone — the break-glass set (R-BTN-185). */
  private async breakGlassSet(): Promise<Set<string>> {
    return new Set((await this.c.humanBreakGlass()).keys());
  }

  /** B-127: the repository's owner signing keys — its owners' keys the human-only register
   *  marks (`human_keys`, or a break-glass line; R-BTN-185), which is what an owner-signed
   *  control input accepts, and nothing else: a key an agent session holds would let an injected
   *  session sign (finding 3), and an API key cannot sign a commit at all. Public keys only —
   *  the sync and the runners verify signatures against them; the private halves never leave
   *  their owners. */
  async signingKeys(repository: string): Promise<{ public_key: string; fingerprint: string }[]> {
    const marks = await this.humanMarks();
    // The register is the truth, not the column's cached mark: a key registered with the tenant
    // after it became an owner counts the day it registers (R-BTN-185's `human_only` column
    // records only what held at the addition).
    return this.rows<{ public_key: string; fingerprint: string }>(
      'SELECT public_key, fingerprint FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL ORDER BY fingerprint', repository)
      .filter((k) => marks.has(k.fingerprint))
      .map((k) => ({ public_key: k.public_key, fingerprint: k.fingerprint }));
  }

  /** B-145 item 12: membership through `approvers.members` — the one authorisation hook for
   *  adding and removing owners, granting and revoking runner keys, and registering couriers,
   *  none of them a plain owner action any more. An owner key matches the list in force; an
   *  administrator passes a list that is not human-only (the deployment's root), and a
   *  human-only one only with a break-glass key — R-BTN-185: an action whose list is human-only
   *  is a human gate, for administrators too. A delegated key never gets here: none is
   *  registered yet (B-124), and its class will answer before this runs. */
  private requireMembersApprover(repository: string, fingerprint: string, by: 'owner' | 'admin', breakGlass: ReadonlySet<string>): void {
    const policies = this.c.policies;
    const cur = policies.current(repository);
    if (!cur) return;
    const facts = policies.facts(repository, breakGlass);
    const list: ApproverEntry[] = cur.policy.approvers.members;
    if (policies.entryMatches(list, fingerprint, facts, cur.policy.human_key)) return;
    const humanOnly = humanOnlyList(list, facts.humans);
    if (by === 'admin' && !humanOnly) return;
    throw new BatonError('forbidden', `this credential is not an approver on approvers.members (${list.join(', ')}) (R-BTN-188)`);
  }

  async memberAuthorizer(repository: string, fp: string) {
    const breakGlass = await this.breakGlassSet();
    return () => {
      if (!this.owns(fp, repository)) throw new BatonError('forbidden', `this key does not own ${repository}`);
      this.requireMembersApprover(repository, fp, 'owner', breakGlass);
    };
  }

  async registrationKeyInUse() {
    const admins = await this.adminFingerprints();
    const humans = await this.breakGlassSet();
    return (fp: string) => Boolean(this.roleOf(fp, admins) || humans.has(fp) || this.humanKeyLine(fp) || this.revokedOwner(fp));
  }

  /** R-BTN-188's no-gate-without-a-key, on removing an owner or revoking a key: EVERY list in
   *  force — `approvers.members`, `approvers.trust`, `approvers.policy` — and every floor's
   *  `remove_by` must be left with a live credential to satisfy it, now (G-BTN-163: no list is
   *  left that no live credential can satisfy), with ONE seam the codebase already owns: an
   *  `owner` entry an administrator's revocation empties stays repairable (B-91 — the
   *  administrator's owner route and the seed write a fresh owner, `seed_owners` names the gap,
   *  and the owner's 2026-10-27 decision keeps a leaked last key revocable), so it never blocks
   *  a revocation. A `human` entry or a `key:` entry never gets that reading: its replacement
   *  can be added first — break-glass acts to add one — so leaving it keyless is refused. The
   *  facts passed are the post-removal ones. */
  private refuseUnsatisfiableLists(repository: string, facts: ApproverFacts): void {
    const policies = this.c.policies;
    const cur = policies.current(repository);
    if (!cur) return;
    const live = (list: ApproverEntry[]) => policies.listSatisfiable(list, facts, cur.policy.human_key) || list.every((e) => e === 'owner');
    for (const [name, list] of [['approvers.members', cur.policy.approvers.members], ['approvers.policy', cur.policy.approvers.policy]] as const) {
      if (!live(list)) {
        throw new BatonError('unsatisfiable-approvers', `${name}: this would leave no live credential able to satisfy it (R-BTN-188)`, { list: name });
      }
    }
    for (const floor of policies.floors(repository)) {
      if (!live([floor.remove_by])) {
        throw new BatonError('unsatisfiable-approvers', `floor ${floor.name}'s remove_by: ${floor.remove_by} would have no live credential able to satisfy it (R-BTN-188)`, { list: `floor:${floor.name}` });
      }
    }
  }

  /** The approver facts of `repository` with only `remaining` owners counted. */
  private async factsWithout(repository: string, remaining: string[] | null): Promise<ApproverFacts> {
    const policies = this.c.policies;
    const breakGlass = await this.breakGlassSet();
    const facts = policies.facts(repository, breakGlass);
    if (remaining == null) return facts;
    const owners = new Map([...facts.owners].filter(([fp]) => remaining.includes(fp)));
    return { ...facts, owners, humanOwners: new Set([...facts.humanOwners].filter((fp) => remaining.includes(fp))) };
  }

  // ── administrators (R-BTN-57) ───────────────────────────────────────────────────────────

  /** `POST /v1/admin/repositories`: register one with its first owner keys, change one (never its
   *  forge or forge path, R-BTN-92), or retire one. R-BTN-47: a retired id is reserved until
   *  purged (`conflict`), and retiring is final — `retireRepository`, in one
   *  transaction, ends everything scoped to the repository. */
  async repositories(actor: string, body: unknown) {
    if (!isObj(body)) return bad('body', 'must be a JSON object');
    const { tiers: _tiers, ...b } = body;
    const oldTiers = Object.hasOwn(body, 'tiers');
    const id = checkRepositoryId(b.id, 'id');
    const known = this.c.registry.get(id);
    if (b.retire === true) {
      if (oldTiers) bad('tiers', 'unknown field');
      only(b, ['id', 'retire', 'confirm'], 'body');
      // A retired repository is as one never registered (R-BTN-47): a second retire names what
      // is no longer there.
      if (!known || known.retired_at != null) throw new BatonError('not-found', `${id} is not registered`);
      // §12.2: a destructive action takes confirm: true.
      checkConfirm(b);
      this.retireRepository(actor, id, known);
      return { ok: true };
    }
    if (known?.retired_at != null) {
      throw new BatonError('conflict', `${id} is retired; its id is reserved until purged (R-BTN-47)`);
    }
    if (oldTiers) this.c.deprecated.tierFields(this.c.now(), actor, ['repository.tiers'], 'repository', id);
    if (!known) {
      const owners = await this.ownerKeys(b.owner_keys, 'owner_keys');
      if (!owners.length) bad('owner_keys', 'a repository is registered with at least one owner key');
      const { owner_keys: _o, ...registration } = b;
      const admins = await this.adminFingerprints();
      // R-BTN-185: an owner key the tenant knows as human-only (a registered human key, or a
      // BATON_HUMAN_KEYS line) is stored with its mark.
      const marks = await this.humanMarks();
      for (const o of owners) this.mayOwn(o.fingerprint, admins);
      // One role per key (R-BTN-57): a key named both as owner and as sync key is refused before
      // either is written — registerWithKeys commits the sync keys in a transaction of its own.
      const syncKeys = Array.isArray(registration.sync_keys) ? registration.sync_keys : [];
      for (const k of syncKeys) {
        const line = isObj(k) && typeof k.public_key === 'string' ? k.public_key : null;
        const fp = line ? (await parseSshKey(line).catch(() => null))?.fingerprint : null;
        if (fp && owners.some((o) => o.fingerprint === fp)) throw new BatonError('conflict', 'a key is named both as an owner key and as a sync key (R-BTN-57)');
      }
      // registerWithKeys runs its own transaction; the owners follow in another, after it.
      // New registrations start cut over. Keep the explicit legacy opt-out until the server's
      // adoption paths retire, as the deployment seed does.
      await this.c.registry.registerWithKeys({ cut_over: true, ...registration }, actor, this.c.adminKeys());
      return this.c.store.transaction(() => {
        const before = this.visibilityBefore();
        for (const o of owners) {
          this.mayOwn(o.fingerprint, admins);
          this.insertOwner(id, o, actor, marks.has(o.fingerprint) ? 1 : 0);
        }
        this.event(actor, { act: 'repository-registered', repository: id, owners: owners.map((o) => o.fingerprint) }, id);
        return { ok: true, unconsented: this.visibilityChanged(before) };
      });
    }
    // A legacy change may have contained only the retired field.
    if (oldTiers && Object.keys(b).length === 1) return { ok: true };
    return this.changeRepository(actor, id, b);
  }

  /** A change to a registered repository: its weight,
   *  its sync keys, and — for a repository registered before owners existed (BATON_REPOSITORIES'
   *  seed; spec-silent, recorded on R3-1240) — owner keys. Everything else is its registration's. */
  private async changeRepository(actor: string, id: string, b: Record<string, unknown>) {
    only(b, ['id', 'weight', 'sync_keys_add', 'sync_keys_remove', 'confirm', 'owner_keys_add', 'forge_repo_id', ...LINK_FIELDS], 'body');
    // A change names something to change; an empty one is a caller's mistake (round 3, 3-A-1).
    if (Object.keys(b).length === 1) bad('body', 'a change names at least one field besides id');
    const forgeRepoId = b.forge_repo_id === undefined ? undefined : checkForgeRepositoryId(b.forge_repo_id, 'forge_repo_id');
    const currentForgeId = forgeRepoId === undefined ? null : this.c.registry.get(id)?.forge_repo_id;
    if (currentForgeId != null && currentForgeId !== forgeRepoId) bad('forge_repo_id', 'cannot change the recorded forge repository id');
    const newOwners = b.owner_keys_add === undefined ? [] : await this.ownerKeys(b.owner_keys_add, 'owner_keys_add');
    // R-BTN-185: the same mark for keys an administrator adds later.
    const marks = newOwners.length ? await this.humanMarks() : new Set<string>();
    const weight = b.weight === undefined ? undefined
      : Number.isInteger(b.weight) && (b.weight as number) >= 0 && (b.weight as number) <= 10_000 ? (b.weight as number) : bad('weight', 'must be an integer from 0 to 10000');
    const add = b.sync_keys_add === undefined ? [] : Array.isArray(b.sync_keys_add) && b.sync_keys_add.length <= 4 && b.sync_keys_add.every((k) => isObj(k) && typeof k.public_key === 'string' && k.role === 'sync')
      ? (b.sync_keys_add as { public_key: string; role: 'sync' }[]) : bad('sync_keys_add', 'must be at most 4 {public_key, role: sync}');
    const remove = b.sync_keys_remove === undefined ? [] : Array.isArray(b.sync_keys_remove) && b.sync_keys_remove.length <= 4
      ? b.sync_keys_remove.map((f, i) => fingerprintOf(f, `sync_keys_remove[${i}]`)) : bad('sync_keys_remove', 'must be at most 4 fingerprints');
    if (remove.length && b.confirm !== true) throw new BatonError('confirm-required', 'revoking sync keys takes confirm: true');
    if (!remove.length && b.confirm !== undefined) bad('confirm', 'only with sync_keys_remove');
    // §11's remote, web_base, ci_identity and workflows: the whole registration they leave behind is
    // checked as a registration is — never the forge or forge path (R-BTN-92; round 2, 2-A-4).
    let linked: Registration | null = null;
    if (LINK_FIELDS.some((k) => b[k] !== undefined)) {
      const cur = this.c.registry.get(id)!;
      const keys = [
        ...this.rows<{ fingerprint: string; public_key: string; role: 'sync' }>("SELECT fingerprint, public_key, role FROM sync_keys WHERE repository_id = ? AND role = 'sync' AND revoked_at IS NULL", id)
          .filter((k) => !remove.includes(k.fingerprint)).map(({ public_key, role }) => ({ public_key, role })),
        ...add,
      ];
      const current = { id, github: cur.github, forge: cur.forge, remote: cur.remote, ...(cur.web_base != null ? { web_base: cur.web_base } : {}), ci_identity: cur.ci_identity,
        dispatch: this.dispatchSetting(id), default_branch: cur.default_branch, sync_workflow: cur.sync_workflow || null, sync_keys: keys };
      linked = checkRegistration({ ...current, ...Object.fromEntries(LINK_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]])) }, 'body');
    }
    // Every check before any write: the sync keys commit in transactions of their own, so a
    // refusal after them would leave the change half applied.
    const admins = await this.adminFingerprints();
    for (const o of newOwners) this.mayOwn(o.fingerprint, admins);
    // B-145 item 12: an administrator's owner_keys_add and sync_keys_add are `approvers.members`
    // actions too — a human-only list is a human gate for administrators (R-BTN-188), the
    // break-glass key the only credential that opens it.
    if (newOwners.length || add.length) {
      this.requireMembersApprover(id, actor.slice(actor.indexOf(':') + 1), 'admin', await this.breakGlassSet());
    }
    const addKeys = await Promise.all(add.map((k) => parseSshKey(k.public_key)));
    for (const key of addKeys) {
      if (this.roleOf(key.fingerprint, admins)) throw new BatonError('conflict', `${key.fingerprint} already holds a role (R-BTN-57)`);
      if (newOwners.some((o) => o.fingerprint === key.fingerprint)) throw new BatonError('conflict', 'a key is named both as an owner key and as a sync key (R-BTN-57)');
    }
    for (const k of add) await this.c.registry.addSyncKey(id, k.public_key, k.role, actor, this.c.adminKeys());
    return this.c.store.transaction(() => {
      const before = newOwners.length ? this.visibilityBefore() : undefined;
      for (const o of newOwners) {
        if (this.owns(o.fingerprint, id)) continue;
        this.mayOwn(o.fingerprint, admins);
        this.insertOwner(id, o, actor, marks.has(o.fingerprint) ? 1 : 0);
      }
      if (weight !== undefined) this.exec('UPDATE repositories SET weight = ? WHERE id = ?', weight, id);
      if (forgeRepoId !== undefined) this.exec('UPDATE repositories SET forge_repo_id = ? WHERE id = ? AND forge_repo_id IS NULL', forgeRepoId, id);
      for (const fp of remove) this.c.registry.revokeSyncKey(id, fp);
      if (remove.length) this.c.attestationsChanged?.(id);
      if (linked) {
        // The trigger belongs to this dispatch target, including the forge host in web_base.
        const dispatchChanged = canonicalJson(this.dispatchSetting(id)) !== canonicalJson(linked.dispatch ?? null)
          || this.c.registry.get(id)?.web_base !== linked.web_base;
        this.exec(`UPDATE repositories SET remote = ?, web_base = ?, ci_identity = ?, sync_workflow = ?, dispatch = ?,
                   unblocked_trigger = CASE WHEN ? THEN NULL ELSE unblocked_trigger END WHERE id = ?`,
          linked.remote, linked.web_base, linked.ci_identity ? JSON.stringify(linked.ci_identity) : null, linked.sync_workflow,
          linked.dispatch ? JSON.stringify(linked.dispatch) : null, Number(dispatchChanged), id);
      }
      const unconsented = newOwners.length || linked || forgeRepoId !== undefined ? this.visibilityChanged(before) : [];
      this.event(actor, { act: 'repository-changed', repository: id, ...(weight !== undefined ? { weight } : {}),
        ...(forgeRepoId !== undefined ? { forge_repo_id: forgeRepoId } : {}),
        ...(add.length ? { sync_keys_added: add.length } : {}), ...(remove.length ? { sync_keys_removed: remove } : {}),
        ...(newOwners.length ? { owners_added: newOwners.map((o) => o.fingerprint) } : {}),
        ...(linked ? Object.fromEntries(LINK_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, (linked as unknown as Record<string, unknown>)[k]])) : {}) }, id);
      return { ok: true, unconsented };
    });
  }

  /** R-BTN-47's *Retirement* (B-173), in one transaction over today's stores — final, never
   *  undone: the row's tombstone (its path to `former_paths`, `~retired/<id>` in its place, so
   *  the path is free among live rows and the id is reserved until purged), its sync keys and
   *  runner grants revoked, each active claim on its tickets reaped as an
   *  administrator's force-reap (fence-pending where its runner is alive, so the holder can
   *  still heartbeat and report the fence, R-BTN-19), its conditions still open after the
   *  reaps — a `suspend` above all, which no run's end closes (R-BTN-160, B-234's store) —
   *  closed, its sync wants, `webhook_syncs` stamps and unblocked trigger deleted, and its id
   *  out of every account instance's `repositories` list. The stores later tickets build (owner
   *  sessions, MCP keys, OAuth, registration tokens, check-runners, consents, ticket timers,
   *  the outbox) carry their own step in the ticket that builds each. */
  private retireRepository(actor: string, id: string, known: { github: string; former_paths: string[] }) {
    const now = this.c.now();
    this.c.store.transaction(() => {
      // The tombstone first (R-BTN-138): the wants the reaps' ends would record below read the
      // predicate and find the repository already retired, so none is recorded (R-BTN-94).
      const former = [...new Set([known.github, ...known.former_paths])].slice(0, 10);
      this.exec(`UPDATE repositories SET retired_at = ?, github = ?, former_paths = ?, web_base = NULL, dispatch = NULL,
                   unblocked_trigger = NULL, sync_wanted_at = NULL, sync_wanted_after = NULL
                 WHERE id = ? AND retired_at IS NULL`, now, retiredPath(id), JSON.stringify(former), id);
      // R-BTN-93, R-BTN-58: its sync keys and its runner grants.
      this.exec('UPDATE sync_keys SET revoked_at = ? WHERE repository_id = ? AND revoked_at IS NULL', now, id);
      this.exec('UPDATE runner_grants SET revoked_at = ? WHERE repository_id = ? AND revoked_at IS NULL', now, id);
      this.exec('UPDATE registration_tokens SET uses_left = 0 WHERE repository_id = ?', id);
      // R-BTN-19: each active claim on its tickets, as an administrator's force-reap reaps one.
      this.c.reapForRetire(id, actor);
      // B-234's store (R-BTN-160): the reaps above have ended its runs, so their open
      // `interact`s are closed; the `suspend`s still open close here (R-BTN-47, B-173).
      this.c.conditionsForRetire(id);
      // R-BTN-94, R-BTN-73, R-BTN-77: its wants, its webhook stamps and windows, its trigger's.
      this.exec('DELETE FROM webhook_dispatch WHERE repository_id = ?', id);
      this.exec('DELETE FROM webhook_syncs WHERE repository_id = ?', id);
      this.exec('DELETE FROM unblocked_dispatch WHERE repository_id = ?', id);
      // R-BTN-76: its id out of every account instance's repositories list.
      for (const i of this.rows<{ name: string; repositories: string }>(
        `SELECT name, repositories FROM resource_instances WHERE EXISTS (SELECT 1 FROM json_each(repositories) j WHERE j.value = ?)`, id)) {
        this.exec('UPDATE resource_instances SET repositories = ? WHERE name = ?',
          JSON.stringify((JSON.parse(i.repositories) as string[]).filter((r) => r !== id)), i.name);
      }
      this.event(actor, { act: 'repository-retired', repository: id, github: known.github }, id);
      this.visibilityChanged();
      // The fleet's counts read the grants and the instance lists (R-BTN-75, R-BTN-76).
      this.c.fleetChanged();
    });
  }

  /** BATON_REPOSITORIES' `owner_keys` at start (B-91; R-BTN-47, R-BTN-58), read and parsed before
   *  the seed registers anything: each entry's keys as the administrator's route reads `owner_keys`
   *  (`ownerKeys`; at least one where the field is given), so a malformed key stops the start
   *  before any entry registers. `seedOwners` writes what this returns. */
  async readSeedOwners(config: Config): Promise<OwnerSeedEntry[]> {
    const out = new Map<string, OwnerSeedEntry>();
    for (const { entry, r: { id }, at } of seedEntries(config)) {
      const v = (entry as Record<string, unknown>).owner_keys;
      if (v === undefined) continue;
      const keys = await this.ownerKeys(v, `${at}.owner_keys`);
      if (!keys.length) bad(`${at}.owner_keys`, 'names at least one key, or is left out');
      out.set(id, { id, keys, fromOverlay: false });
    }
    if (config.BATON_OWNER_SEED !== undefined) {
      let overlay: unknown;
      try { overlay = JSON.parse(config.BATON_OWNER_SEED); } catch { bad('BATON_OWNER_SEED', 'must be a JSON object'); }
      if (!isObj(overlay)) return bad('BATON_OWNER_SEED', 'must be a JSON object');
      for (const [id, value] of Object.entries(overlay)) {
        checkRepositoryId(id);
        out.set(id, { id, keys: await this.ownerKeys(value, 'BATON_OWNER_SEED'), fromOverlay: true });
      }
    }
    return [...out.values()];
  }

  /** The seed's owner keys written (B-91), after the seed and its sync keys: each entry's keys are
   *  its repository's owners, `added_by: 'admin:seed'`, written only where that repository has no
   *  live owner and is not retired — so a registration that has owners keeps them. Every key of
   *  every entry is checked as the route checks an owner (`mayOwn`, R-BTN-57), owned repository or
   *  not, and the whole pass is one transaction: a key that holds another role stops the start
   *  with nothing written. R-BTN-47 (B-173): an entry naming a retired id is skipped whole, never
   *  a stop. A key an administrator revoked is skipped, never written and never a
   *  stop — a revocation after the seed was written must not take the instance down (the owner,
   *  2026-10-27); a repository it leaves with no owner is named in `seed_owners`. */
  async seedOwners(entries: OwnerSeedEntry[]): Promise<void> {
    if (!entries.length) return;
    const admins = await this.adminFingerprints();
    this.c.store.transaction(() => {
      for (const { id, keys, fromOverlay } of entries) {
        const repository = this.rows<{ retired_at: number | null }>('SELECT retired_at FROM repositories WHERE id = ?', id)[0];
        if (repository?.retired_at != null) continue;
        // Validate even when the arena isn't registered; an owner seed does not register it.
        const write = repository && !this.rows('SELECT 1 FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL', id).length;
        for (const key of keys) {
          if (this.revokedOwner(key.fingerprint)) continue;
          // A stale rotation overlay must not undo a signed removal. Embedded seeds retain R-BTN-47's recovery behavior.
          if (fromOverlay && this.rows('SELECT 1 FROM repository_owners WHERE repository_id = ? AND fingerprint = ? AND removed_at IS NOT NULL', id, key.fingerprint).length) continue;
          this.mayOwn(key.fingerprint, admins);
          if (write) this.insertOwner(id, key, 'admin:seed');
        }
      }
    });
  }

  /** `POST /v1/admin/probes`: a probe key with its label. Since R-BTN-101 a probe reports on any
   *  registered instance: `instances` is still taken, for the CLI that sends it, and ignored —
   *  `allowed_instances` is written `[]`. */
  async addProbe(actor: string, body: unknown) {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    only(b, ['public_key', 'label', 'instances'], 'body');
    const key = await this.parseKey(b.public_key, 'public_key');
    const label = typeof b.label === 'string' && LABEL.test(b.label) ? b.label : bad('label', 'must be a short label');
    if (b.instances !== undefined && !(Array.isArray(b.instances) && b.instances.length <= 64 && b.instances.every((i) => typeof i === 'string' && INSTANCE_NAME.test(i)))) {
      bad('instances', 'must be at most 64 instance names');
    }
    const admins = await this.adminFingerprints();
    this.c.store.transaction(() => {
      const role = this.roleOf(key.fingerprint, admins);
      if (role) throw new BatonError('conflict', `this key is already a ${role} key (R-BTN-57: one role per key)`);
      this.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key, created_by, label, allowed_instances) VALUES (?, ?, '[]', 'probe', ?, ?, ?, ?)`,
        key.fingerprint, `probe:${key.fingerprint}`, key.line, actor, label, '[]');
      this.event(actor, { act: 'probe-added', key: key.fingerprint, label }, null);
    });
    return { ok: true };
  }

  /** `POST /v1/admin/keys/{fingerprint}/revoke`: any key, at once — a runner, probe or courier
   *  credential, a sync key, or an owner key on every repository it owns. A runner's grants go
   *  with it, so its next call is refused. An administrator key is revoked by editing the secret.
   *  R-BTN-188 (B-145): refused while an approver list or a floor's `remove_by` the key alone
   *  satisfies would be left with no live credential. */
  async revokeKey(actor: string, raw: string, body: unknown) {
    // A key's fingerprint, or a bearer-token credential's id while tokens serve (R3-1239).
    const fingerprint = KEY_FINGERPRINT.test(raw) || TOKEN_CREDENTIAL.test(raw) ? raw : bad('fingerprint', 'must be a key fingerprint, SHA256:…, or a token credential’s id');
    // The pool's reserved credential has no key to revoke (R-BTN-103).
    if (fingerprint === 'pool') bad('fingerprint', 'pool is reserved for runner couriers’ pool copies, not a key');
    checkConfirm(body);
    if (isObj(body)) only(body, ['confirm'], 'body');
    // Judged over the live repositories the key owns only (R-BTN-47): a retired repository's
    // policy blocks no revocation — its rows stay, read-only, and no route can change it again.
    for (const { repository_id } of this.rows<{ repository_id: string }>(
      `SELECT DISTINCT o.repository_id FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
       WHERE o.fingerprint = ? AND o.removed_at IS NULL AND r.retired_at IS NULL`, fingerprint)) {
      const facts = await this.factsWithout(repository_id, null);
      this.refuseUnsatisfiableLists(repository_id, { owners: new Map([...facts.owners].filter(([fp2]) => fp2 !== fingerprint)), humans: facts.humans, breakGlass: facts.breakGlass, humanOwners: new Set([...facts.humanOwners].filter((fp2) => fp2 !== fingerprint)) });
    }
    return this.c.store.transaction(() => {
      const before = this.visibilityBefore();
      const now = this.c.now();
      const affected = this.rows<{ repository_id: string }>(`
        SELECT repository_id FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL
        UNION SELECT repository_id FROM sync_keys WHERE fingerprint = ? AND revoked_at IS NULL
        UNION SELECT repository_id FROM repository_owners WHERE fingerprint = ? AND removed_at IS NULL
        UNION SELECT repository_id FROM couriers WHERE credential_id = ? ORDER BY repository_id`,
      fingerprint, fingerprint, fingerprint, fingerprint).map((r) => r.repository_id);
      // `revoked_by` keeps an administrator's revoke through a later CREDENTIALS/TOKEN_HASHES edit (round 2, 2-A-2).
      this.exec('UPDATE credentials SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL', now, actor, fingerprint);
      let changed = this.changed();
      // A credential already revoked otherwise — a courier key whose last registration its owners
      // ended — becomes the administrator's revoke too, so no owner can bring it back (R-BTN-80).
      this.exec(`UPDATE credentials SET revoked_by = ? WHERE id = ? AND revoked_at IS NOT NULL AND (revoked_by IS NULL OR revoked_by NOT LIKE 'admin:%')`, actor, fingerprint);
      changed += this.changed();
      this.exec('UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND revoked_at IS NULL', now, fingerprint);
      this.exec('UPDATE sync_keys SET revoked_at = ? WHERE fingerprint = ? AND revoked_at IS NULL', now, fingerprint);
      changed += this.changed();
      this.exec('UPDATE repository_owners SET removed_at = coalesce(removed_at, ?), revoked_at = ? WHERE fingerprint = ? AND revoked_at IS NULL', now, now, fingerprint);
      changed += this.changed();
      // A courier key's registrations go with it, and its notices close (R-BTN-80).
      this.exec('DELETE FROM couriers WHERE credential_id = ?', fingerprint);
      this.c.notices.revoked(fingerprint, null);
      if (!changed && !this.rows('SELECT 1 FROM credentials WHERE id = ? UNION SELECT 1 FROM sync_keys WHERE fingerprint = ? UNION SELECT 1 FROM repository_owners WHERE fingerprint = ?', fingerprint, fingerprint, fingerprint).length) {
        throw new BatonError('not-found', 'no key with that fingerprint');
      }
      this.c.attestationsChanged?.();
      this.event(actor, { act: 'key-revoked', key: fingerprint, affected_repositories: affected }, null);
      const unconsented = this.visibilityChanged(before);
      this.c.fleetChanged();
      return { ok: true, unconsented };
    });
  }

  /** `POST /v1/admin/login-links`: a one-time dashboard link, its token in the fragment so it never
   *  reaches a log; valid 5 minutes, single use. */
  async loginLink(adminFingerprint: string) {
    const token = randomHex(32);
    const hash = await sha256Hex(token);
    this.c.store.transaction(() => {
      this.exec('DELETE FROM login_links WHERE expires_at < ?', this.c.now() - LOGIN_LINK_MS);
      this.exec('INSERT INTO login_links (token_hash, admin_key, expires_at) VALUES (?, ?, ?)', hash, adminFingerprint, this.c.now() + LOGIN_LINK_MS);
      this.event(`admin:${adminFingerprint}`, { act: 'login-link' }, null);
    });
    return { url: `${this.c.origin}/login#${token}` };
  }

  /** `POST /v1/login`: exchange a one-time link or a verified, bound Access email for its
   *  administrator key's session. Only the front supplies the email. */
  async login(body: unknown, email: string | null): Promise<string> {
    const login = checkLogin(body);
    const identities = 'access' in login ? parseAccessIdentities(this.c.accessIdentities()) : null;
    const fingerprint = email == null ? undefined : identities?.get(email);
    const hash = 'token' in login ? await sha256Hex(login.token) : null;
    const emailHash = identities && email != null ? await sha256Hex(email) : null;
    const value = randomHex(32);
    const id = await sha256Hex(value);
    const admins = await this.adminFingerprints();
    return this.c.store.transaction(() => {
      const now = this.c.now();
      let key: string;
      if (hash !== null) {
        const link = this.rows<{ admin_key: string; expires_at: number; used_at: number | null }>('SELECT admin_key, expires_at, used_at FROM login_links WHERE token_hash = ?', hash)[0];
        if (!link || link.used_at != null || link.expires_at <= now || !admins.has(link.admin_key)) throw new BatonError('unauthenticated', 'the link is used, expired or unknown');
        this.exec('UPDATE login_links SET used_at = ? WHERE token_hash = ?', now, hash);
        key = link.admin_key;
      } else {
        if (!fingerprint || !admins.has(fingerprint)) throw new BatonError('unauthenticated', 'no verified Access email bound to an administrator key', { reason: 'not-bound' });
        key = fingerprint;
        this.event(`admin:${key}`, { act: 'login', via: 'access', email_sha256: emailHash }, null);
      }
      this.exec('DELETE FROM dashboard_sessions WHERE expires_at < ?', now - SESSION_MS);
      this.exec('INSERT INTO dashboard_sessions (id_hash, admin_key, access_email_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', id, key, emailHash, now, now + SESSION_MS);
      return value;
    });
  }

  /** Current Access bindings indexed by hash, never by a stored email. Invalid or unreadable
   *  bindings bind nobody; link sessions need not consult them at all. */
  async accessFingerprints(): Promise<Map<string, string>> {
    let identities: Map<string, string>;
    try {
      identities = parseAccessIdentities(this.c.accessIdentities());
    } catch (e) {
      if (!(e instanceof BatonError) || e.code !== 'unavailable') throw e;
      return new Map();
    }
    return new Map(await Promise.all([...identities].map(async ([email, key]) => [await sha256Hex(email), key] as const)));
  }

  /** The administrator a dashboard session cookie stands for, or null. A bound session
   *  checks its key and its Access line on every request, not the original JWT. */
  async session(value: string | null): Promise<string | null> {
    if (!value || !SESSION_TOKEN.test(value)) return null;
    const id = await sha256Hex(value);
    const s = this.rows<{ admin_key: string; access_email_hash: string | null; expires_at: number; revoked_at: number | null }>('SELECT admin_key, access_email_hash, expires_at, revoked_at FROM dashboard_sessions WHERE id_hash = ?', id)[0];
    if (!s || s.revoked_at != null || s.expires_at <= this.c.now()) return null;
    const admin = (await this.adminFingerprints()).has(s.admin_key);
    if (s.access_email_hash === null) return admin ? s.admin_key : null;
    if (admin && (await this.accessFingerprints()).get(s.access_email_hash) === s.admin_key) {
      // Hashing the bindings can yield to logout; recheck the row before authorizing.
      return this.rows('SELECT 1 FROM dashboard_sessions WHERE id_hash = ? AND revoked_at IS NULL AND expires_at > ?', id, this.c.now()).length
        ? s.admin_key : null;
    }
    this.exec('UPDATE dashboard_sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL', this.c.now(), id);
    return null;
  }

  /** `POST /v1/ui/logout` (`ui.logout`, R-BTN-155; B-206): ends the caller's own session — its
   *  row is marked revoked, so the cookie's value authorizes nothing from this request on. A
   *  value that names no live row ends nothing; the caller was authorized before this. */
  async endSession(value: string | null): Promise<void> {
    if (!value || !SESSION_TOKEN.test(value)) return;
    const id = await sha256Hex(value);
    this.c.store.transaction(() => {
      const s = this.rows<{ admin_key: string }>('SELECT admin_key FROM dashboard_sessions WHERE id_hash = ? AND revoked_at IS NULL', id)[0];
      if (!s) return;
      this.exec('UPDATE dashboard_sessions SET revoked_at = ? WHERE id_hash = ?', this.c.now(), id);
      this.event(`admin:${s.admin_key}`, { act: 'logout' }, null);
    });
  }

  // ── grants (R-BTN-58) ───────────────────────────────────────────────────────────────────

  /** `POST /v1/owner/{repository}/grants` and `POST /v1/admin/grants`: grant a runner key access to
   *  one repository, with the capabilities it may use there. The first grant of
   *  an unknown key names its hostname, unique among keys in force; a later one naming another is
   *  `conflict` — only an administrator changes it. `human-operator` is granted like any capability
   *  (B-104: rule 6 retired, R-BTN-121 as amended). */
  async grant(actor: string, repository: string, body: unknown, by: 'owner' | 'admin') {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    if (Object.hasOwn(b, 'max_tier')) {
      this.c.deprecated.tierFields(this.c.now(), actor, ['grant.max_tier'], 'grant', repository);
      delete b.max_tier;
    }
    only(b, ['public_key', 'hostname', 'label', 'capabilities', 'add_capabilities', 'remove_capabilities', 'max_claims', 'deliver_interactions', ...(by === 'admin' ? ['repository'] : ['replace'])], 'body');
    const old = b.replace === undefined ? null : fingerprintOf(b.replace, 'replace');
    if (old && Object.keys(b).some((field) => field !== 'replace' && field !== 'public_key')) {
      bad('replace', 'takes only the replacement public key; the grant fields are preserved');
    }
    const delivery = b.deliver_interactions === undefined ? undefined : checkDeliverInteractions(b.deliver_interactions);
    const repo = this.c.registry.get(repository);
    if (!repo || repo.retired_at != null) throw new BatonError('not-found', `${repository} is not registered`);
    const key = await this.parsePersonOrRunnerKey(b.public_key, 'public_key');
    const hostname = b.hostname === undefined ? null : typeof b.hostname === 'string' && HOSTNAME.test(b.hostname) ? b.hostname : bad('hostname', 'must be a hostname');
    const label = b.label === undefined ? null : typeof b.label === 'string' && LABEL.test(b.label) ? b.label : bad('label', 'must be a short label');
    const expanded = (field: string) => {
      const names = checkGrantCapabilities(field, b[field]);
      return names && capabilitiesOf(names);
    };
    const replace = expanded('capabilities');
    const add = expanded('add_capabilities');
    const remove = expanded('remove_capabilities');
    if (replace && (add || remove)) bad('capabilities', 'choose replacement or additions/removals, not both');
    if (add && remove && [...add].some((cap) => remove.has(cap))) bad('remove_capabilities', 'cannot also add a removed capability');
    const limit = checkGrantMaxClaims(b.max_claims);
    const admins = await this.adminFingerprints();
    // B-145 item 12: granting a runner key is an `approvers.members` action, never a plain
    // owner's any more (R-BTN-188).
    this.requireMembersApprover(repository, actor.slice(actor.indexOf(':') + 1), by, await this.breakGlassSet());
    return this.c.store.transaction(() => {
      const role = this.roleOf(key.fingerprint, admins);
      if (role && role !== 'runner') throw new BatonError('conflict', `this key is already a ${role} key (R-BTN-57: one role per key)`);
      const cred = this.rows<{ hostname: string; label: string | null; revoked_at: number | null; registration_token_id: string | null }>('SELECT hostname, label, revoked_at, registration_token_id FROM credentials WHERE id = ?', key.fingerprint)[0];
      if (cred?.revoked_at != null) throw new BatonError('conflict', 'this key was revoked; the machine needs a new key');
      if (cred?.registration_token_id) throw new BatonError('conflict', 'a token-registered key stays within its token grant');
      if (by === 'owner' && cred && label !== null && label !== cred.label && this.rows(
        'SELECT 1 FROM runner_grants WHERE credential_id = ? AND repository_id != ? AND revoked_at IS NULL LIMIT 1', key.fingerprint, repository).length) {
        throw new BatonError('conflict', 'only an administrator changes the label of a key granted to another repository');
      }
      const prior = this.rows<{ capabilities: string; revoked_at: number | null; max_claims: number; deliver_interactions: number; hostname: string; label: string | null }>(
        `SELECT g.capabilities, g.revoked_at, g.max_claims, g.deliver_interactions, c.hostname, c.label
         FROM runner_grants g JOIN credentials c ON c.id = g.credential_id WHERE g.credential_id = ? AND g.repository_id = ?`, old ?? key.fingerprint, repository)[0];
      const before = prior && prior.revoked_at == null ? {
        hostname: prior.hostname, label: prior.label,
        capabilities: JSON.parse(prior.capabilities) as string[], max_claims: prior.max_claims,
        deliver_interactions: prior.deliver_interactions === 1,
      } : null;
      const visibilityBefore = old || !before ? this.visibilityBefore() : undefined;
      if (old) {
        if (!before) throw new BatonError('not-found', 'no live grant to replace on this repository');
        if (role || cred) throw new BatonError('conflict', 'replacement must use a fresh runner key');
        const source = this.rows('SELECT 1 FROM credentials WHERE id = ? AND kind = \'runner\' AND revoked_at IS NULL AND created_by != \'seed\' AND registration_token_id IS NULL', old);
        const shared = this.rows('SELECT 1 FROM runner_grants WHERE credential_id = ? AND repository_id != ? AND revoked_at IS NULL', old, repository);
        if (!source.length || shared.length) throw new BatonError('conflict', 'replacement requires a runner key scoped to this repository alone');
        this.exec('UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND repository_id = ?', this.c.now(), old, repository);
        this.exec('UPDATE credentials SET revoked_at = ?, revoked_by = ? WHERE id = ?', this.c.now(), actor, old);
        this.c.notices.revoked(old, repository);
        this.event(actor, { act: 'grant-revoked', key: old, repository, replacement: key.fingerprint }, repository);
      }
      const capabilities = replace ?? new Set(before?.capabilities);
      for (const cap of remove ?? []) capabilities.delete(cap);
      for (const cap of add ?? []) capabilities.add(cap);
      if (add && capabilities.size > Math.max(GRANT_CAPABILITIES_MAX, before?.capabilities.length ?? 0)) {
        bad('add_capabilities', `the grant cannot grow past ${GRANT_CAPABILITIES_MAX} capabilities`);
      }
      const caps = [...capabilities].sort();
      const maxClaims = limit ?? before?.max_claims ?? 1;
      const deliverInteractions = delivery ?? before?.deliver_interactions ?? false;
      if (this.rows('SELECT 1 FROM runner_cutover_keys WHERE successor_id = ? OR legacy_id = ?', key.fingerprint, key.fingerprint).length) {
        if (!before || old || maxClaims > before.max_claims || deliverInteractions || caps.some((cap) => !before.capabilities.includes(cap))) {
          throw new BatonError('conflict', 'a cutover credential can only keep or narrow an existing grant');
        }
      }
      if (old && this.rows('SELECT 1 FROM runner_cutover_keys WHERE successor_id = ? OR legacy_id = ?', old, old).length) {
        throw new BatonError('conflict', 'enroll replacements for cutover credentials separately');
      }
      if (!cred) {
        const name = hostname ?? (old ? before?.hostname : null) ?? bad('hostname', 'the first grant of a key names its hostname');
        if (this.rows(`SELECT 1 FROM credentials WHERE hostname = ? AND revoked_at IS NULL AND kind IN ('runner','token')`, name).length) {
          throw new BatonError('conflict', `${name} already has a key in force`);
        }
        const api = parseApiKeyLine(key.line);
        const now = this.c.now();
        this.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key, created_by, label, expires_at, last_used_at)
          VALUES (?, ?, '[]', 'runner', ?, ?, ?, ?, ?)`,
          key.fingerprint, name, key.line, actor, label ?? (old ? before?.label ?? null : null), api ? now + 90 * DAY_MS : null, api ? now : null);
      } else if (this.rows(`SELECT 1 FROM credentials WHERE id = ? AND created_by = 'seed'`, key.fingerprint).length) {
        // A BATON_KEYS key reaches every repository until grants bind it; binding it would cut it
        // off from the others, which owning one repository never may (R-BTN-58; round 1, 1-B-0).
        // Only an administrator takes it over — its grants bind it from then on, and the seed never
        // revokes it.
        if (by !== 'admin') throw new BatonError('conflict', 'this key is seeded from BATON_KEYS and reaches every repository; an administrator grants it');
        this.exec('UPDATE credentials SET created_by = ? WHERE id = ?', actor, key.fingerprint);
      }
      if (cred && hostname && hostname !== cred.hostname) {
        if (by !== 'admin') throw new BatonError('conflict', `this key's hostname is ${cred.hostname}; only an administrator changes it (R-BTN-58)`);
        if (this.rows(`SELECT 1 FROM credentials WHERE hostname = ? AND revoked_at IS NULL AND id != ?`, hostname, key.fingerprint).length) throw new BatonError('conflict', `${hostname} already has a key in force`);
        this.exec('UPDATE credentials SET hostname = ? WHERE id = ?', hostname, key.fingerprint);
      }
      if (cred && label !== null && label !== cred.label) this.exec('UPDATE credentials SET label = ? WHERE id = ?', label, key.fingerprint);
      this.exec(`INSERT INTO runner_grants (credential_id, repository_id, capabilities, max_claims, granted_by, granted_at, deliver_interactions, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT (credential_id, repository_id) DO UPDATE SET capabilities = excluded.capabilities,
                   max_claims = excluded.max_claims, granted_by = excluded.granted_by, granted_at = excluded.granted_at,
                   deliver_interactions = excluded.deliver_interactions,
                   accepted_at = CASE WHEN runner_grants.revoked_at IS NULL THEN runner_grants.accepted_at ELSE excluded.accepted_at END, revoked_at = NULL`,
        key.fingerprint, repository, JSON.stringify(caps), maxClaims, actor, this.c.now(), Number(deliverInteractions), this.c.now());
      this.event(actor, { act: 'grant', key: key.fingerprint, repository, capabilities: caps, max_claims: maxClaims, deliver_interactions: deliverInteractions }, repository);
      const unconsented = visibilityBefore ? this.visibilityChanged(visibilityBefore) : [];
      this.c.fleetChanged();
      const after = { hostname: hostname ?? cred?.hostname ?? before?.hostname ?? null, label: label ?? cred?.label ?? before?.label ?? null,
        capabilities: caps, max_claims: maxClaims, deliver_interactions: deliverInteractions };
      return { ok: true, fingerprint: key.fingerprint, before, after, unconsented };
    });
  }

  /** `POST /v1/owner/{repository}/grants/{fingerprint}/revoke`: this repository's grant only. */
  async revokeGrant(actor: string, repository: string, raw: string, body: unknown) {
    const fingerprint = fingerprintOf(raw, 'fingerprint');
    // B-145 item 12: revoking a runner key is an `approvers.members` action too.
    this.requireMembersApprover(repository, actor.slice(actor.indexOf(':') + 1), 'owner', await this.breakGlassSet());
    checkConfirm(body);
    if (isObj(body)) only(body, ['confirm'], 'body');
    return this.c.store.transaction(() => {
      const before = this.visibilityBefore();
      this.exec('UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND repository_id = ? AND revoked_at IS NULL', this.c.now(), fingerprint, repository);
      if (!this.changed()) throw new BatonError('not-found', `no grant of ${fingerprint} on ${repository}`);
      const successor = this.rows<{ legacy_id: string }>('SELECT legacy_id FROM runner_cutover_keys WHERE successor_id = ?', fingerprint)[0];
      if (successor) {
        this.capRunnerLeases(repository, [fingerprint, successor.legacy_id]);
        this.c.reviewMigratedGrant(actor, repository, fingerprint);
      }
      this.event(actor, { act: 'grant-revoked', key: fingerprint, repository }, repository);
      const unconsented = this.visibilityChanged(before);
      this.c.fleetChanged();
      return { ok: true, unconsented };
    });
  }

  // ── owners (R-BTN-58) ───────────────────────────────────────────────────────────────────

  /** `POST /v1/owner/{repository}/owners`: `{public_key}` adds an owner, `{fingerprint, remove:
   *  true}` removes one — never the last, and never leaving an approver list or a floor's
   *  `remove_by` no live credential can satisfy (R-BTN-188). */
  async owners(actor: string, repository: string, body: unknown) {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    // B-145 item 12: adding and removing owners is an `approvers.members` action.
    this.requireMembersApprover(repository, actor.slice(actor.indexOf(':') + 1), 'owner', await this.breakGlassSet());
    if (b.seed !== undefined && b.seed !== true) bad('seed', 'must be true');
    const result = (unconsented: ReturnType<Admin['visibilityChanged']> = []) => b.seed === true ? { ok: true, unconsented, owner_keys: this.rows<{ public_key: string }>(
      'SELECT public_key FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL ORDER BY fingerprint', repository,
    ).map(({ public_key }) => public_key) } : { ok: true, unconsented };
    if (b.remove === true) {
      only(b, ['fingerprint', 'remove', 'confirm', 'seed'], 'body');
      const fp = fingerprintOf(b.fingerprint, 'fingerprint');
      checkConfirm(b);
      const facts = await this.factsWithout(repository, null);
      return this.c.store.transaction(() => {
        const left = this.rows<{ fingerprint: string }>('SELECT fingerprint FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL', repository);
        if (!left.some((o) => o.fingerprint === fp)) {
          if (b.seed && this.rows('SELECT 1 FROM repository_owners WHERE repository_id = ? AND fingerprint = ? AND removed_at IS NOT NULL', repository, fp).length) return result();
          throw new BatonError('not-found', `${fp} does not own ${repository}`);
        }
        if (left.length === 1) throw new BatonError('conflict', 'a repository keeps at least one owner (R-BTN-58)');
        // R-BTN-188: no list, and no floor's remove_by, left without a live credential.
        this.refuseUnsatisfiableLists(repository, { owners: new Map([...facts.owners].filter(([fp2]) => fp2 !== fp)), humans: facts.humans, breakGlass: facts.breakGlass, hardware: facts.hardware, humanOwners: new Set([...facts.humanOwners].filter((fp2) => fp2 !== fp)) });
        const before = this.visibilityBefore();
        this.exec('UPDATE repository_owners SET removed_at = ? WHERE repository_id = ? AND fingerprint = ? AND removed_at IS NULL', this.c.now(), repository, fp);
        this.c.attestationsChanged?.(repository);
        this.event(actor, { act: 'owner-removed', key: fp, repository }, repository);
        return result(this.visibilityChanged(before));
      });
    }
    only(b, ['public_key', 'seed'], 'body');
    const [key] = await this.ownerKeys([b.public_key], 'public_key');
    const admins = await this.adminFingerprints();
    // R-BTN-185: a registered human-only key — or a break-glass line — becomes an owner marked
    // `human_only`; registering one with the tenant owns nothing until this adds it.
    const human = (await this.humanMarks()).has(key.fingerprint) ? 1 : 0;
    return this.c.store.transaction(() => {
      if (this.owns(key.fingerprint, repository)) return result();
      this.mayOwn(key.fingerprint, admins);
      if (this.rows('SELECT 1 FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL', repository).length >= OWNERS_MAX) bad('public_key', `a repository has at most ${OWNERS_MAX} owners`);
      const before = this.visibilityBefore();
      this.insertOwner(repository, key, actor, human);
      this.event(actor, { act: 'owner-added', key: key.fingerprint, repository, human_only: human === 1 }, repository);
      return result(this.visibilityChanged(before));
    });
  }

  // ── couriers (R-BTN-80) ─────────────────────────────────────────────────────────────────

  /**
   * `POST /v1/owner/{repository}/couriers`: `{public_key, asks}` registers a personal courier on
   * this repository for those `asks` (replacing its asks here), `{fingerprint, revoke: true}`
   * ends its registration here. A key in another role is `conflict` (R-BTN-57); a courier key
   * another repository registered may be added — one person's CLI serves every repository they
   * own. Revoking closes its notices here, and the credential goes with its last registration;
   * one an administrator revoked never comes back. B-145 items 10 and 12: registering a courier
   * is an `approvers.members` action, and its trust level and trust domain are set — on the
   * same registration, or a later one — only by an approver on `approvers.trust` (R-BTN-180).
   */
  async couriers(actor: string, repository: string, body: unknown) {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    const fingerprint = actor.slice(actor.indexOf(':') + 1);
    this.requireMembersApprover(repository, fingerprint, 'owner', await this.breakGlassSet());
    if (b.revoke === true) {
      only(b, ['fingerprint', 'revoke'], 'body');
      const fp = fingerprintOf(b.fingerprint, 'fingerprint');
      return this.c.store.transaction(() => {
        this.exec('DELETE FROM couriers WHERE credential_id = ? AND repository_id = ?', fp, repository);
        if (!this.changed()) throw new BatonError('not-found', `${fp} is no courier of ${repository}`);
        this.c.notices.revoked(fp, repository);
        if (!this.rows('SELECT 1 FROM couriers WHERE credential_id = ?', fp).length) {
          this.exec('UPDATE credentials SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL', this.c.now(), actor, fp);
        }
        this.event(actor, { act: 'courier-revoked', key: fp, repository }, repository);
        return { ok: true };
      });
    }
    only(b, ['public_key', 'asks'], 'body');
    const key = await this.parseKey(b.public_key, 'public_key');
    const asks = checkAsks(b.asks);
    const admins = await this.adminFingerprints();
    return this.c.store.transaction(() => {
      const role = this.roleOf(key.fingerprint, admins);
      if (role && role !== 'courier') throw new BatonError('conflict', `this key is already a ${role} key (R-BTN-57: one role per key)`);
      const cred = this.rows<{ revoked_at: number | null; revoked_by: string | null }>('SELECT revoked_at, revoked_by FROM credentials WHERE id = ?', key.fingerprint)[0];
      if (!cred) {
        this.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key, created_by) VALUES (?, ?, '[]', 'courier', ?, ?)`,
          key.fingerprint, `courier:${key.fingerprint}`, key.line, actor);
      } else if (cred.revoked_at != null) {
        // An owner's revoke of its last registration ends the credential, and another
        // registration brings it back; an administrator's revoke is final.
        if (cred.revoked_by?.startsWith('admin:')) throw new BatonError('conflict', 'this courier key was revoked by an administrator; its holder needs a new key');
        this.exec('UPDATE credentials SET revoked_at = NULL, revoked_by = NULL WHERE id = ?', key.fingerprint);
      }
      this.exec('DELETE FROM couriers WHERE credential_id = ? AND repository_id = ?', key.fingerprint, repository);
      for (const a of asks) this.exec('INSERT INTO couriers (credential_id, repository_id, asks) VALUES (?, ?, ?)',
        key.fingerprint, repository, a);
      this.c.notices.registered(key.fingerprint, repository);
      this.event(actor, { act: 'courier-added', key: key.fingerprint, repository, asks }, repository);
      return { ok: true, fingerprint: key.fingerprint };
    });
  }

  // ── human-only keys (R-BTN-185, B-145 item 11) ────────────────────────────────────────

  /** `POST /v1/human-keys`, called by a `human_only` key: `{public_key, signature}` registers
   *  each later one with a signature by an existing one over the new key's public line in
   *  `baton-human-keys@1`; `{fingerprint, revoke: true, confirm: true}` revokes one — refused
   *  while an approver list or a floor's `remove_by` it alone satisfies would be left with no
   *  live credential (R-BTN-188's `unsatisfiable-approvers`). */
  async humanKeys(body: unknown, actor: string, breakGlass: ReadonlySet<string>): Promise<{ ok: true }> {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    if (b.revoke === true) {
      if (!this.c.policies.humanKeyAllowed(actor)) throw new BatonError('forbidden', 'the signing key is suspended under the instance hardware minimum');
      only(b, ['fingerprint', 'revoke', 'confirm'], 'body');
      checkConfirm(b);
      const fp = fingerprintOf(b.fingerprint, 'fingerprint');
      // Refuse where the key is the last live credential a list or a floor's `remove_by` has
      // (R-BTN-188) — judged per live repository it owns (R-BTN-47: a retired repository's
      // policy blocks no revocation), with the key counted out.
      for (const { repository_id } of this.rows<{ repository_id: string }>(
        `SELECT DISTINCT o.repository_id FROM repository_owners o JOIN repositories r ON r.id = o.repository_id
         WHERE o.fingerprint = ? AND o.removed_at IS NULL AND r.retired_at IS NULL`, fp)) {
        const facts = await this.factsWithout(repository_id, null);
        this.refuseUnsatisfiableLists(repository_id, { owners: new Map([...facts.owners].filter(([fp2]) => fp2 !== fp)), humans: facts.humans, breakGlass: facts.breakGlass, hardware: facts.hardware, humanOwners: new Set([...facts.humanOwners].filter((fp2) => fp2 !== fp)) });
      }
      return this.c.store.transaction(() => {
        const row = this.rows<{ revoked_at: number | null }>('SELECT revoked_at FROM human_keys WHERE fingerprint = ?', fp)[0];
        const isBreakGlass = breakGlass.has(fp);
        if (!row && !isBreakGlass) throw new BatonError('not-found', `${fp} is no registered human key`);
        if (row?.revoked_at != null) return { ok: true };
        if (row) this.exec('UPDATE human_keys SET revoked_at = ? WHERE fingerprint = ?', this.c.now(), fp);
        // The key's ownership goes with it, on every repository (a revocation ends the key).
        this.exec('UPDATE repository_owners SET removed_at = coalesce(removed_at, ?), revoked_at = ? WHERE fingerprint = ? AND revoked_at IS NULL', this.c.now(), this.c.now(), fp);
        this.c.attestationsChanged?.();
        this.event(`human:${fp}`, { act: 'human-key-revoked', key: fp, ...(isBreakGlass ? { note: 'a BATON_HUMAN_KEYS line: revoke it in the host configuration, not here' } : {}) }, null);
        return { ok: true };
      });
    }
    only(b, ['public_key', 'signature', 'attestation', 'proof'], 'body');
    const publicKey = typeof b.public_key === 'string' ? b.public_key : bad('public_key', 'must be an OpenSSH public key line');
    const signature = typeof b.signature === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(b.signature) ? b.signature : bad('signature', 'must be the base64 SSHSIG over the new key’s public line');
    const key = await this.parseKey(publicKey, 'public_key');
    const admins = await this.adminFingerprints();
    if (admins.has(key.fingerprint)) throw new BatonError('conflict', 'an administrator key holds no other role (R-BTN-57)');
    if (this.rows('SELECT 1 FROM credentials WHERE id = ?', key.fingerprint).length || this.rows('SELECT 1 FROM sync_keys WHERE fingerprint = ?', key.fingerprint).length) {
      throw new BatonError('conflict', 'this key already holds a role (R-BTN-57: one role per key)');
    }
    // The signature is by the acting human_only key — a registered one or a break-glass line —
    // over the new key's public line exactly as sent.
    const signerLine = this.rows<{ public_key: string }>('SELECT public_key FROM human_keys WHERE fingerprint = ? AND revoked_at IS NULL', actor)[0]?.public_key
      ?? (await this.c.humanBreakGlass().then((m) => m.get(actor)) ?? null);
    if (!signerLine) throw new BatonError('unauthenticated', 'the acting key is not a live human_only key');
    const sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    const message = new TextEncoder().encode(publicKey.trim());
    if (b.attestation !== undefined && !breakGlass.has(actor) && !this.c.policies.meetsHardware(actor)) throw new BatonError('forbidden', 'hardware enrollment needs an enrolled hardware key or a host human key');
    await verifyNamespacedSignature(signerLine, sig, message, 'baton-human-keys@1', b.attestation !== undefined && !breakGlass.has(actor));
    let evidence: string | null = null;
    if (b.attestation !== undefined) {
      await verifySshAttestation(b.attestation, this.c.policies.attestationPins, await parseSshKey(key.line));
      const proof = typeof b.proof === 'string' && b.proof.length <= 4096 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b.proof) && b.proof ? b.proof : bad('proof', 'must be the new key’s base64 SSHSIG');
      await verifyNamespacedSignature(key.line, Uint8Array.from(atob(proof), (c) => c.charCodeAt(0)), message, 'baton-hardware-enrollment@1', true);
      evidence = JSON.stringify(b.attestation);
    } else if (b.proof !== undefined) bad('proof', 'requires attestation');
    this.c.store.transaction(() => {
      if (!breakGlass.has(actor) && (!this.humanKeyLine(actor) || (evidence && !this.c.policies.meetsHardware(actor)))) throw new BatonError('forbidden', 'the enrolling key is no longer eligible');
      if (this.c.policies.effectiveHumanKey() === 'hardware' && !evidence) throw new BatonError('forbidden', 'the instance requires hardware enrollment');
      if (!evidence && this.rows('SELECT 1 FROM human_keys WHERE fingerprint = ? AND revoked_at IS NOT NULL AND hardware_attestation IS NOT NULL', key.fingerprint).length) {
        throw new BatonError('forbidden', 'reactivating a revoked hardware enrollment requires hardware enrollment proof');
      }
      this.exec(`INSERT INTO human_keys (fingerprint, public_key, added_by, added_at, hardware_attestation) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (fingerprint) DO UPDATE SET revoked_at = NULL, added_by = excluded.added_by,
        hardware_attestation = coalesce(excluded.hardware_attestation, human_keys.hardware_attestation)`,
        key.fingerprint, key.line, `human:${actor}`, this.c.now(), evidence);
      this.event(`human:${actor}`, { act: 'human-key-added', key: key.fingerprint }, null);
    });
    return { ok: true };
  }


  private insertOwner(repository: string, key: { fingerprint: string; line: string }, actor: string, humanOnly = 0) {
    this.exec(`INSERT INTO repository_owners (repository_id, public_key, fingerprint, added_by, added_at, human_only) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (repository_id, public_key) DO UPDATE SET removed_at = NULL, added_by = excluded.added_by, added_at = excluded.added_at, human_only = excluded.human_only`,
      repository, key.line, key.fingerprint, actor, this.c.now(), humanOnly);
  }

  // ── owner bars and settings (R-BTN-66, R-BTN-67) ────────────────────────────────────────

  /** `POST /v1/owner/{repository}/bars`: an owner bar `{course, tag, legs?, applies, starts_at?,
   *  ends_at?, release_holders?, reason}`; named legs need a named course. */
  setBar(actor: string, repository: string, body: unknown) {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    only(b, ['course', 'tag', 'legs', 'applies', 'starts_at', 'ends_at', 'release_holders', 'reason'], 'body');
    const now = this.c.now();
    const course = b.course === '*' ? '*' : typeof b.course === 'string' && COURSE_ID.test(b.course) ? b.course : bad('course', "must be a course id or '*'");
    const tag = typeof b.tag === 'string' && TAG.test(b.tag) ? b.tag : bad('tag', 'must be a tag');
    const legs = b.legs === undefined ? [] : Array.isArray(b.legs) && b.legs.length <= LEGS_MAX && b.legs.every((l) => typeof l === 'string' && COURSE_ID.test(l))
      ? [...new Set(b.legs as string[])] : bad('legs', `must be at most ${LEGS_MAX} leg names`);
    if (legs.length && course === '*') bad('legs', "named legs need a named course, not '*'");
    // A named course is one the repository registers, and each named leg resolves in its file —
    // a typo would bar nothing (round 1, 1-A-4).
    if (course !== '*') {
      const file = this.rows<{ course_json: string }>('SELECT course_json FROM courses WHERE repository_id = ? AND id = ?', repository, course)[0]?.course_json;
      if (!file) bad('course', `${repository} registers no course ${course}`);
      const g = graphOf(JSON.parse(file!));
      for (const l of legs) if (!resolveLeg(g, l)) bad('legs', `${course}'s course file has no leg ${l}`);
    }
    const applies = b.applies === 'claim' || b.applies === 'claim+advance' ? b.applies : bad('applies', "must be 'claim' or 'claim+advance'");
    const startsAt = b.starts_at === undefined ? now : Number.isSafeInteger(b.starts_at) && (b.starts_at as number) >= 0 ? (b.starts_at as number) : bad('starts_at', 'must be epoch ms');
    const endsAt = b.ends_at == null ? null : Number.isSafeInteger(b.ends_at) && (b.ends_at as number) > Math.max(startsAt, now) ? (b.ends_at as number) : bad('ends_at', 'must be epoch ms after starts_at and now');
    if (b.release_holders !== undefined && typeof b.release_holders !== 'boolean') bad('release_holders', 'must be true or false');
    const reason = isOwnerBarReason(b.reason) ? b.reason : bad('reason', 'must be a short id, never one of §6.5’s closed reasons');
    return this.c.store.transaction(() => {
      if (this.rows('SELECT 1 FROM owner_bars WHERE repository_id = ? AND lifted_at IS NULL AND (ends_at IS NULL OR ends_at > ?)', repository, now).length >= BARS_MAX) {
        bad('body', `a repository has at most ${BARS_MAX} bars in force or scheduled`);
      }
      const { id } = this.exec<{ id: number }>(`INSERT INTO owner_bars (repository_id, course, tag, legs, applies, starts_at, ends_at, release_holders, reason, set_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        repository, course, tag, JSON.stringify(legs), applies, startsAt, endsAt, b.release_holders === true ? 1 : 0, reason, actor).one();
      this.event(actor, { act: 'bar-set', id, repository, course, tag, legs, applies, starts_at: startsAt, ends_at: endsAt, release_holders: b.release_holders === true, reason }, repository);
      this.c.barsChanged?.(repository);
      this.c.dispatchSync(repository);
      return { id };
    });
  }

  /** `POST /v1/owner/{repository}/bars/{id}/lift`. */
  liftBar(actor: string, repository: string, id: number) {
    return this.c.store.transaction(() => {
      this.exec('UPDATE owner_bars SET lifted_at = ? WHERE id = ? AND repository_id = ? AND lifted_at IS NULL', this.c.now(), id, repository);
      if (!this.changed()) throw new BatonError('not-found', `no bar ${id} in force on ${repository}`);
      this.event(actor, { act: 'bar-lifted', id, repository }, repository);
      this.c.barsChanged?.(repository);
      this.c.dispatchSync(repository);
      return { ok: true };
    });
  }

  /** `PUT /v1/owner/{repository}/settings`: `required_bars`, `retry`, `transcript_repos`,
   *  `unblocked_trigger`, `remind_after_s` (seconds, R-BTN-80), `scope_policy` and
   *  `runner_pushers` (B-134), `code_repos` (R-BTN-140, B-182), `pushers` (R-BTN-139, B-182) and
   *  `require_signed_control` (B-127) — each given replaces that setting whole.
   *  `required_independence` is gone (B-168): `no_chain_from` in the course file is the one
   *  statement of it (R-BTN-106). R-BTN-188's knob table: every LOOSENING of an R-BTN-66 setting
   *  needs an approver on `approvers.policy` (R-BTN-186 names `retry` and `transcript_repos`
   *  flatly, the removing or narrowing of a bar, and — R-BTN-94 — setting or changing the
   *  unblocked trigger, which widens what Baton starts; tightening — adding a bar — stays open to
   *  any owner); B-182 adds the two reach lists: a `code_repos` entry or a pusher added is reach
   *  gained, so it is governed the same way. */
  async setSettings(actor: string, repository: string, body: unknown) {
    if (!isObj(body)) bad('body', 'must be a JSON object');
    const b = body as Record<string, unknown>;
    only(b, ['required_bars', 'retry', 'runner_faults', 'exhausted_retry_s', 'transcript_repos', 'artifact_buckets', 'unblocked_trigger', 'remind_after_s', 'scope_policy', 'runner_pushers', 'code_repos', 'pushers', 'require_signed_control', 'api_keys', 'roster', 'runner_target'], 'body');
    if (!Object.keys(b).length) bad('body', 'names at least one setting');
    const delegated = this.delegated(actor);
    const sets: [string, string | null][] = [];
    const target = b.runner_target === undefined ? undefined : checkRunnerTarget(b.runner_target);
    if (target !== undefined) {
      if (!actor.startsWith('owner:') || delegated || !this.owns(actor.slice('owner:'.length), repository)) {
        throw new BatonError('forbidden', 'only an arena owner sets the runner target');
      }
    }
    if (b.roster !== undefined) {
      if (delegated) throw new BatonError('forbidden', 'a delegated key does not change the roster source');
      if (!isObj(b.roster) || Object.keys(b.roster).length !== 1 || !isRosterSource(b.roster.source)) {
        bad('roster.source', 'must be repo-writers or org-members');
      } else sets.push(['roster_source', b.roster.source]);
    }
    if (b.artifact_buckets !== undefined) {
      if (delegated) throw new BatonError('forbidden', 'a delegated key does not change artifact buckets');
      const buckets = b.artifact_buckets;
      if (!Array.isArray(buckets) || buckets.length > 20 || !buckets.every((x) => typeof x === 'string' && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(x))) {
        bad('artifact_buckets', 'must be at most 20 S3 bucket names');
      }
      sets.push(['artifact_buckets', JSON.stringify([...new Set(buckets as string[])].sort())]);
    }
    // B-182 (R-BTN-140): the home's code repositories, each naming its own forge and host. The
    // list is stored in its own table; `codeRepos` holds it validated, `web_base` derived.
    let codeRepos: CodeRepo[] | null = null;
    if (b.code_repos !== undefined) {
      const home = homeForgeOf(this.c.store, repository);
      if (!home) throw new BatonError('not-found', `${repository} is not registered`);
      codeRepos = checkCodeRepos(b.code_repos, home);
      // B-182 point 7 (R-BTN-188): no human identity or floor while a code repository sits on
      // another host — here, an entry being added while one stands is the refused order.
      const homeHost = hasPrs(home.forge) ? home.host : null;
      const cross = codeRepos.find((e) => homeHost == null || e.host !== homeHost);
      if (cross) {
        const cur = this.c.policies.current(repository);
        const floors = this.c.policies.floorNames(repository);
        if (cur?.policy.human_identity != null || floors.length) {
          const which = cur?.policy.human_identity != null ? `a human_identity (${cur.policy.human_identity})` : `${floors.length} floor(s)`;
          throw new BatonError('invalid-params', `code_repos: the entry ${cross.path} is on ${cross.host}, another host than the home's, while ${repository}'s policy names ${which} — no human identity across hosts yet (B-182); per-host identities are a later ticket`);
        }
      }
    }
    // B-182 (R-BTN-139): the owners' pushers, host-qualified — an entry without a host is the
    // home's, and on a `git` home one is refused (there is no host to default to).
    if (b.pushers !== undefined) {
      const home = homeForgeOf(this.c.store, repository);
      if (!home) throw new BatonError('not-found', `${repository} is not registered`);
      sets.push(['pushers', JSON.stringify(checkPushers(b.pushers, home))]);
    }
    if (b.required_bars !== undefined) sets.push(['required_bars', JSON.stringify(this.checkRequiredBars(repository, b.required_bars))]);
    if (b.retry !== undefined) sets.push(['retry', b.retry === null ? null : JSON.stringify(checkRetry(b.retry))]);
    if (b.runner_faults !== undefined) {
      if (delegated) throw new BatonError('forbidden', 'a delegated key does not change runner fault attribution');
      sets.push(['runner_faults', b.runner_faults === null ? null : JSON.stringify(checkRunnerFaults(b.runner_faults))]);
    }
    if (b.exhausted_retry_s !== undefined) {
      const s = b.exhausted_retry_s;
      if (typeof s !== 'number' || !Number.isInteger(s) || s < 1 || s > 30 * 86400) bad('exhausted_retry_s', 'must be whole seconds from 1 to 2592000');
      sets.push(['exhausted_retry_s', String(s)]);
    }
    // B-127 (R-BTN-66 as amended): whether the repository's control inputs count only at
    // owner-signed commits. Turning it on tightens (any owner may); off is a loosening below.
    if (b.require_signed_control !== undefined) {
      if (typeof b.require_signed_control !== 'boolean') bad('require_signed_control', 'must be a boolean (R-BTN-66, B-127)');
      sets.push(['require_signed_control', b.require_signed_control ? '1' : '0']);
    }
    if (b.api_keys !== undefined) {
      if (typeof b.api_keys !== 'boolean') bad('api_keys', 'must be a boolean');
      sets.push(['api_keys', b.api_keys ? '1' : '0']);
    }
    if (b.transcript_repos !== undefined) {
      const t = Array.isArray(b.transcript_repos) && b.transcript_repos.length <= 20 && b.transcript_repos.every((x) => typeof x === 'string' && parseTranscriptRepo(x) !== null)
        ? b.transcript_repos : bad('transcript_repos', 'must be at most 20 repositories, each a GitHub owner/name or <forge>:<web_base>');
      sets.push(['transcript_repos', JSON.stringify(t)]);
    }
    if (b.unblocked_trigger !== undefined) {
      const repo = this.c.registry.live(repository)!;
      const dispatch = this.dispatchSetting(repository);
      const trigger = b.unblocked_trigger === null ? null : checkUnblockedTrigger(b.unblocked_trigger, repo.forge, repo.default_branch, dispatch);
      sets.push(['unblocked_trigger', trigger === null ? null : JSON.stringify(trigger)]);
    }
    if (b.remind_after_s !== undefined) {
      const r = Number.isInteger(b.remind_after_s) && (b.remind_after_s as number) >= REMIND_AFTER_S.min && (b.remind_after_s as number) <= REMIND_AFTER_S.max
        ? (b.remind_after_s as number) : bad('remind_after_s', `must be whole seconds from ${REMIND_AFTER_S.min} to ${REMIND_AFTER_S.max}`);
      sets.push(['remind_after_s', JSON.stringify(r)]);
    }
    // B-134: what a scope-exceeded finding does (`report`, Needs you alone — the default — or
    // `hold`, the ticket parked until an owner lifts it), and the forge logins the fleet's VM
    // runners push as, whose pushes are cross-checked against open claims. Null or an empty
    // list names none: the cross-check is off until the owners name one. `scope_policy` is a
    // bare word (its column's CHECK admits two), not JSON like the list settings.
    if (b.scope_policy !== undefined) {
      if (b.scope_policy !== 'report' && b.scope_policy !== 'hold') bad('scope_policy', "must be 'report' or 'hold'");
      sets.push(['scope_policy', b.scope_policy as string]);
    }
    if (b.runner_pushers !== undefined) {
      // A forge login, or an app bot's `<app>[bot]` — the very identity per-claim push tokens
      // (B-131) push as and the webhook side bounds the same way (its `MAX_PUSHER`).
      const w = b.runner_pushers === null ? [] : Array.isArray(b.runner_pushers) && b.runner_pushers.length <= 50
        && b.runner_pushers.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 100 && /^[A-Za-z0-9-]+(\[bot\])?$/.test(x))
          ? [...new Set(b.runner_pushers as string[])] : bad('runner_pushers', 'must be null or a list of at most 50 forge logins');
      sets.push(['runner_pushers', JSON.stringify(w)]);
    }
    const breakGlass = await this.breakGlassSet();
    return this.c.store.transaction(() => {
      const policies = this.c.policies;
      const cur = policies.current(repository);
      if (cur && this.loosensSettings(repository, sets, codeRepos)) {
        const facts = policies.facts(repository, breakGlass);
        if (!policies.entryMatches(cur.policy.approvers.policy, actor.slice(actor.indexOf(':') + 1), facts, cur.policy.human_key)) {
          throw new BatonError('forbidden', 'loosening an R-BTN-66 setting needs an approver on approvers.policy (R-BTN-186, R-BTN-188)');
        }
      }
      if (b.api_keys === false) {
        this.capRunnerLeases(repository);
      }
      if (target !== undefined) {
        const before = JSON.parse(this.rows<{ runner_target: string | null }>(
          'SELECT runner_target FROM repositories WHERE id = ?', repository)[0]?.runner_target ?? 'null');
        if (target === null ? before !== null : before?.cli !== target.cli || before?.executor !== target.executor || before?.course !== target.course) {
          sets.push(['runner_target', target && JSON.stringify({ ...target, rollout: randomHex(16) })]);
          this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
            WHERE repository_id = ? AND type = ? AND outcome = 'open'`, this.c.now(), repository, RUNNER_PIN_STUCK);
        }
      }
      if (!sets.length && codeRepos == null) return { ok: true };
      if (sets.some(([k, v]) => k === 'roster_source' && rosterSource(this.c.store, repository) !== v)) {
        // A switch and switch back must not revive an old reading.
        this.exec("UPDATE roster_attestations SET registration = '' WHERE repository_id = ?", repository);
      }
      for (const [k, v] of sets) this.exec(`UPDATE repositories SET ${k} = ? WHERE id = ?`, v, repository);
      if (codeRepos != null) writeCodeRepos(this.c.store, repository, codeRepos, actor, this.c.now());
      this.event(actor, { act: 'settings', repository, ...Object.fromEntries(sets.map(([k, v]) => [k, v == null ? null : settingValue(v)])), ...(codeRepos != null ? { code_repos: codeRepos } : {}) }, repository);
      // Required bars are applied as a snapshot's legs are stored: the next sync re-stores them
      // now rather than at the schedule (round 1, 1-A-8).
      if (b.required_bars !== undefined) {
        this.c.barsChanged?.(repository);
        this.c.dispatchSync(repository);
      }
      return { ok: true };
    });
  }

  private capRunnerLeases(repository: string, credentials?: [string, string]) {
    // Freeze recovery grace separately from the last authorized heartbeat: only the latter
    // can keep a reaped claim's fence pending.
    this.exec(`UPDATE claims AS c SET api_lease_cap_at = CASE WHEN c.status = 'active'
        THEN (CASE WHEN c.lease_recovered_at > w.last_seen_at THEN c.lease_recovered_at ELSE w.last_seen_at END) + w.lease_timeout_ms
        ELSE w.last_seen_at + w.lease_timeout_ms END,
      fence_deadline = CASE WHEN c.status = 'active' THEN w.last_seen_at + w.lease_timeout_ms ELSE c.fence_deadline END
      FROM runners w WHERE w.id = c.runner_id AND CASE WHEN ? THEN w.credential_id IN (?, ?) ELSE
        w.credential_id GLOB 'bak_*' OR (EXISTS (SELECT 1 FROM runner_cutover WHERE frozen_at IS NOT NULL) AND
          EXISTS (SELECT 1 FROM credentials WHERE id = w.credential_id AND kind = 'token')) END
      AND substr(c.ticket_id, 1, length(?) + 1) = ? || ':' AND c.api_lease_cap_at IS NULL
      AND (c.status = 'active' OR (c.status = 'reaped' AND c.fence_pending = 1))`,
    credentials ? 1 : 0, credentials?.[0] ?? null, credentials?.[1] ?? null, repository, repository);
  }

  /** Whether the settings this change writes loosen what stands: R-BTN-186 names `retry` and
   *  `transcript_repos` flatly — any change to one is governed — while a bar's removal or
   *  narrowing loosens and its addition tightens. R-BTN-94 governs the unblocked trigger: setting
   *  or changing it widens what Baton starts, so any change is a loosening. `remind_after_s` tunes
   *  operation, not trust, and is never governed. B-134's two scope settings are governed one way
   *  each: a hold that stops holding, and a cross-check that names fewer pushers, loosen. */
  private loosensSettings(repository: string, sets: [string, string | null][], codeRepos: CodeRepo[] | null = null): boolean {
    if (sets.some(([k, v]) => k === 'api_keys' && v === '1') &&
        this.rows('SELECT 1 FROM repositories WHERE id = ? AND api_keys = 0', repository).length) return true;
    const flat = ['retry', 'runner_faults', 'transcript_repos', 'artifact_buckets'];
    for (const [k, v] of sets) {
      if (k === 'roster_source' && rosterSource(this.c.store, repository) !== v) return true;
      if (k === 'exhausted_retry_s' && Number(v) < this.rows<{ s: number }>('SELECT exhausted_retry_s AS s FROM repositories WHERE id = ?', repository)[0].s) return true;
      if (flat.includes(k)) {
        const before = JSON.parse(this.rows<{ v: string | null }>(`SELECT ${k} AS v FROM repositories WHERE id = ?`, repository)[0]?.v ?? 'null');
        if (JSON.stringify(before ?? null) !== (v ?? 'null')) return true;
      }
      // B-127: requiring signed control tightens (any owner may turn it on); turning it off
      // loosens — a push alone could then change what every runner executes.
      if (k === 'require_signed_control' && v === '0') {
        const was = this.rows<{ flag: number }>('SELECT require_signed_control AS flag FROM repositories WHERE id = ?', repository)[0]?.flag ?? 0;
        if (was) return true;
      }
    }
    // R-BTN-94 (B-168): the workflow Baton starts when a ticket unblocks, set or changed.
    const trigger = sets.find(([k]) => k === 'unblocked_trigger');
    if (trigger && trigger[1] !== (this.rows<{ v: string | null }>('SELECT unblocked_trigger AS v FROM repositories WHERE id = ?', repository)[0]?.v ?? null)) return true;
    // B-134: both scope settings only loosen one way — a hold that stops holding, and a
    // cross-check that names fewer pushers. Naming more, or holding, tightens.
    const policy = sets.find(([k]) => k === 'scope_policy');
    if (policy && policy[1] === 'report' && this.rows<{ v: string }>('SELECT scope_policy AS v FROM repositories WHERE id = ?', repository)[0]?.v === 'hold') return true;
    const pushers = sets.find(([k]) => k === 'runner_pushers');
    if (pushers) {
      const was = JSON.parse(this.rows<{ v: string | null }>('SELECT runner_pushers AS v FROM repositories WHERE id = ?', repository)[0]?.v ?? '[]') as string[];
      const next = JSON.parse(pushers[1]!) as string[];
      // The cross-check matches logins case-blind, so a case-only rewrite names the same
      // pushers and loosens nothing; only a login leaving the list does.
      if (was.some((p) => !next.some((q) => q.toLowerCase() === p.toLowerCase()))) return true;
    }
    const bars = sets.find(([k]) => k === 'required_bars');
    if (bars) {
      const next = JSON.parse(bars[1] ?? '[]') as RequiredBar[];
      const was = this.requiredBars(repository);
      // A bar removed, or narrowed (a course or leg it covered no longer covered, an `except`
      // grown), loosens; a new bar or a widened one tightens.
      if (was.some((oldBar) => {
        const cover = (bar: RequiredBar) => `${bar.course}|${bar.leg}|${(bar.except ?? []).slice().sort().join(',')}`;
        const twin = next.find((n) => cover(n) === cover(oldBar) && n.tag_prefix === oldBar.tag_prefix);
        return !twin;
      })) return true;
    }
    // B-182: a `code_repos` entry or a `pushers` entry the list did not hold is reach gained.
    if (codeRepos != null) {
      const was = new Set(codeReposOf(this.c.store, repository).map((e) => e.path.toLowerCase()));
      if (codeRepos.some((e) => !was.has(e.path.toLowerCase()))) return true;
    }
    const owners = sets.find(([k]) => k === 'pushers');
    if (owners) {
      const was = new Set(pushersOf(this.c.store, repository).map((p) => `${p.host}\u0000${p.id}`));
      const next = (JSON.parse(owners[1]!) as { host: string; id: string }[] | null) ?? [];
      if (next.some((p) => !was.has(`${p.host}\u0000${p.id}`))) return true;
    }
    return false;
  }

  /** R-BTN-130's delegated key: an owner key acting on a hosted MCP client's behalf. None is
   *  registered until B-124 builds them, so no actor is one today; the refusals above read the
   *  one place that will say so, as `Policies.entryMatches` reads its own. The actor is
   *  `<class>:<fingerprint>` (`owner:` from `/v1/owner/…`); B-124's `delegated:` actor keeps
   *  that shape, and the fingerprint after the prefix is what an `approvers.policy` entry admits. */
  private delegated(actor: string): boolean {
    return actor.startsWith('delegated:');
  }

  /** R-BTN-67's required bars: `{course | *, leg | *, except?, tag_prefix}`, a named `leg` only
   *  under a named course — and, while that course's file is in force, a leg it has. */
  private checkRequiredBars(repository: string, v: unknown): RequiredBar[] {
    if (!Array.isArray(v) || v.length > REQUIRED_BARS_MAX) bad('required_bars', `must be a list of at most ${REQUIRED_BARS_MAX}`);
    return (v as unknown[]).map((raw, i) => {
      const at = `required_bars[${i}]`;
      if (!isObj(raw)) bad(at, 'must be an object');
      const x = raw as Record<string, unknown>;
      only(x, ['course', 'leg', 'except', 'tag_prefix'], at);
      const course = x.course === '*' ? '*' : typeof x.course === 'string' && COURSE_ID.test(x.course) ? x.course : bad(`${at}.course`, "must be a course id or '*'");
      const leg = x.leg === '*' ? '*' : typeof x.leg === 'string' && COURSE_ID.test(x.leg) ? x.leg : bad(`${at}.leg`, "must be a leg name or '*'");
      if (leg !== '*' && course === '*') bad(`${at}.leg`, "a named leg needs a named course, not '*'");
      const except = x.except === undefined ? undefined : Array.isArray(x.except) && x.except.length <= LEGS_MAX && x.except.every((e) => typeof e === 'string' && COURSE_ID.test(e))
        ? [...new Set(x.except as string[])] : bad(`${at}.except`, `must be at most ${LEGS_MAX} leg names`);
      if (except && leg !== '*') bad(`${at}.except`, "only with leg '*'");
      const prefix = typeof x.tag_prefix === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,63}$/.test(x.tag_prefix) ? x.tag_prefix : bad(`${at}.tag_prefix`, 'must be a tag prefix');
      // A named course is one the repository registers, as an owner bar's is (round 2, 2-A-1).
      if (course !== '*') {
        const file = this.rows<{ course_json: string }>('SELECT course_json FROM courses WHERE repository_id = ? AND id = ?', repository, course)[0]?.course_json;
        if (!file) bad(`${at}.course`, `${repository} registers no course ${course}`);
        if (leg !== '*' && !resolveLeg(graphOf(JSON.parse(file!)), leg)) bad(`${at}.leg`, `${course}'s course file has no leg ${leg}`);
      }
      return { course, leg, ...(except ? { except } : {}), tag_prefix: prefix };
    });
  }

  // ── reads ───────────────────────────────────────────────────────────────────────────────

  /** The owner bars of `repositories` in force at `now` — and, with `scheduled`, those not yet
   *  started — for the heartbeat, the observation and the gates (R-BTN-67). R-BTN-47 (B-173): a
   *  retired repository's bars reach no one, so they are not in force at all. */
  bars(repositories: string[] | null, now: number, scheduled = false, endedSince = now): OwnerBar[] {
    return this.rows<Omit<OwnerBar, 'legs' | 'release_holders'> & { legs: string; release_holders: number }>(
      `SELECT b.id, b.repository_id, b.course, b.tag, b.legs, b.applies, b.starts_at, b.ends_at, b.release_holders, b.reason FROM owner_bars b
       JOIN repositories r ON r.id = b.repository_id AND r.retired_at IS NULL
       WHERE b.lifted_at IS NULL AND (b.ends_at IS NULL OR b.ends_at > ?) AND (? OR b.starts_at <= ?)
         AND (? IS NULL OR b.repository_id IN (SELECT value FROM json_each(?))) ORDER BY b.id`,
      endedSince, scheduled ? 1 : 0, now, repositories ? 1 : null, JSON.stringify(repositories ?? []))
      .map((b) => ({ ...b, legs: JSON.parse(b.legs) as string[], release_holders: !!b.release_holders }));
  }

  /** A repository's required bars (R-BTN-67). */
  requiredBars(repository: string): RequiredBar[] {
    return JSON.parse(this.rows<{ required_bars: string }>('SELECT required_bars FROM repositories WHERE id = ?', repository)[0]?.required_bars ?? '[]');
  }

  /** A repository's retry policy (R-BTN-23), or null for the default. */
  retry(repository: string): RetryPolicy | null {
    const r = this.rows<{ retry: string | null }>('SELECT retry FROM repositories WHERE id = ?', repository)[0]?.retry;
    return r ? JSON.parse(r) : null;
  }

  /** `seed_owners` (B-91, R-BTN-179): the unretired repositories whose live owners are all
   *  BATON_REPOSITORIES' (`admin:seed`), or that have none — the registrations that lean on the
   *  deploy for their owner keys. `GET /v1/admin/repositories` alone reads it. */
  seedOwnedRepositories(): string[] {
    const owners = this.rows<{ repository_id: string; added_by: string }>('SELECT repository_id, added_by FROM repository_owners WHERE removed_at IS NULL');
    return this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL ORDER BY id')
      .map((r) => r.id).filter((id) => {
        const live = owners.filter((o) => o.repository_id === id);
        return !live.length || live.every((o) => o.added_by === 'admin:seed');
      });
  }

  /** The dashboard's read-only view (R-BTN-66: no management path but the CLI). */
  view(now: number) {
    return {
      owners: this.rows('SELECT repository_id, fingerprint, added_by, added_at FROM repository_owners WHERE removed_at IS NULL ORDER BY repository_id, added_at'),
      grants: this.grants(),
      // §14: probes too, with the instances each may report on (round 3, 3-A-3).
      probes: this.rows(`SELECT id AS fingerprint, label, allowed_instances, created_by FROM credentials WHERE kind = 'probe' AND revoked_at IS NULL ORDER BY label`),
      bars: this.bars(null, now, true),
      settings: this.rows<Record<string, unknown>>('SELECT id AS repository_id, forge, web_base, required_bars, retry, runner_faults, exhausted_retry_s, transcript_repos, unblocked_trigger, remind_after_s, scope_policy, runner_pushers, pushers, require_signed_control, api_keys, roster_source, runner_target FROM repositories WHERE retired_at IS NULL ORDER BY id').map(({ roster_source, ...s }) => ({
        ...s,
        roster: { source: roster_source },
        api_keys: Boolean(s.api_keys),
        runner_target: s.runner_target == null ? null : JSON.parse(String(s.runner_target)),
        // B-182: the home's code repositories beside the column settings — its own table's rows,
        // as the observation hands them to the sync, so the CLI and the dashboard read one shape.
        code_repos: codeReposOf(this.c.store, String(s.repository_id)),
      })) as (Record<string, unknown> & { code_repos: CodeRepo[] })[],
      // R-BTN-80: the personal channels, by repository.
      couriers: this.c.notices.couriers(),
    };
  }

  /** Every grant in force, the dashboard's `limits.grants` (R-BTN-66, R-BTN-146) — the one read
   *  `GET /v1/owner/{repository}/grants` narrows to a repository (R-BTN-179, B-90). */
  grants() {
    return this.rows<{ credential_id: string; hostname: string | null; label: string | null; repository_id: string; capabilities: string; max_claims: number; granted_by: string; granted_at: number; deliver_interactions: number }>(`SELECT g.credential_id, c.hostname, c.label, g.repository_id, g.capabilities, g.max_claims, g.granted_by, g.granted_at, g.deliver_interactions
                       FROM runner_grants g JOIN credentials c ON c.id = g.credential_id WHERE g.revoked_at IS NULL ORDER BY g.repository_id, c.hostname`)
      .map((g) => ({ ...g, deliver_interactions: g.deliver_interactions === 1 }));
  }

  // ── keys ────────────────────────────────────────────────────────────────────────────────

  private async parseKey(v: unknown, field: string): Promise<{ fingerprint: string; line: string }> {
    if (typeof v !== 'string') bad(field, 'must be an OpenSSH public key line');
    const key = await parseSshKey(v as string);
    return { fingerprint: key.fingerprint, line: sshPublicLine(key, v as string) };
  }

  /** An owner's or a runner's key: an OpenSSH public key, or an API key's public line (R-BTN-159).
   *  Probe, courier and sync keys stay SSH keys (parseKey). */
  private async parsePersonOrRunnerKey(v: unknown, field: string): Promise<{ fingerprint: string; line: string }> {
    const api = typeof v === 'string' ? parseApiKeyLine(v) : null;
    return api ? { fingerprint: api.fingerprint, line: api.line } : this.parseKey(v, field);
  }

  private async ownerKeys(v: unknown, field: string): Promise<{ fingerprint: string; line: string }[]> {
    if (!Array.isArray(v) || v.length > OWNERS_MAX) bad(field, `must be a list of at most ${OWNERS_MAX} public keys`);
    const keys = await Promise.all((v as unknown[]).map((k, i) => this.parsePersonOrRunnerKey(k, `${field}[${i}]`)));
    if (new Set(keys.map((k) => k.fingerprint)).size !== keys.length) bad(field, 'names a key twice');
    return keys;
  }
}
