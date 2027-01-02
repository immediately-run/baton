import { DEPENDENCY_NOTICE_BACKFILL } from './dependencyNotices';
import { PENDING_ANSWER_ID_MIGRATION } from './questions';
import { PUBLICATION_ADMISSION_MIGRATION, PUBLICATION_OPERATIONS_MIGRATION } from './publicationOperations';
import { hasOutstandingPublication } from './publicationGuard';
import { STATION_WAITS_MIGRATION } from './stationWaits';
import { clearOccupancy, OCCUPANCY_MIGRATION } from './runnerOccupancy';
import { verifySshAttestation } from './fido';
import { isForge } from './forges';
import { RUNNER_CUTOVER_MIGRATION } from './runnerKeyPolicy';
// ownerState.ts — owner state exported and imported (BATON_SPEC §4.8 R-BTN-88; R3-1258): the
// state git does not hold, moved between Batons. The next sync restores tickets and readiness;
// owner state lives only in SQLite, and the tenant's administrator moves it — freeze, seal,
// export, import — through `/v1/admin/*` and `baton admin`. The export is deterministic
// (`exported_at` is `sealed_at`), of format `baton.owner-state/v1`, its digest the SHA-256 over
// the RFC 8785 canonical JSON of the rest; its sections come from ONE list beside the exporter
// — the tables that exist when this lands, R3-1258's own list — and each later ticket adds its
// own table to that list in its PR (conditions B-55, `ticket_timers` B-61/B-63, the outbox
// B-64, check runners B-5, MCP keys B-25, registration tokens and instance settings B-8/B-46).
import { BatonError } from './http';
import { canonicalJson, checkFloorGuarantees, checkFloorName, isRetiredFloorGuarantee, retireRunnerDistrust, PRESETS, projectPolicyKnobs, sha256HexSync, validatePolicyDocument, type Policies } from './policy';
import { DROP_PROTECTION_MIGRATION } from './deprecated';
import { SERVICE_ARRIVAL_MIGRATION } from './attestations';
import { parseSshKey } from './auth';
import { checkInstanceSettings, DIBBER_VERSIONS_MIGRATION } from './instanceSettings';
import { eventHead, logEvent } from './db';
import { checkCapacity, checkOutsideNeed, checkOwnerStateStation, COURSE_ID, OUTSIDE_NEEDS_MAX, REPOSITORY_ID, TICKET_ID, SEQUENCE_KIND, checkUnblockedTrigger } from './validate';
import { checkRegisteredDispatch } from './registry';
import { CLEAR_HELD_POSITIONS_MIGRATION, heldPositionFault, holdPosition, type HeldPositionKind } from './heldPosition';
import type { Forge } from './links';
import type { Store } from './ports';
import { ROSTER_MIGRATION } from './roster';

export const OWNER_STATE_FORMAT = 'baton.owner-state/v1';

const HELD_KEY = 'held';

function matchesHeldPosition(override: Record<string, unknown>, position?: Record<string, unknown>): boolean {
  return override.override_kind != null && position != null
    && override.route_station === position.station && override.route_leg === position.next_leg;
}

/** One exported section: its table, deterministic order, and whether its rows wait in
 *  `pending_owner_state` until the ticket is posted (and, for positions, placed). */
export interface Section {
  table: string;
  /** The column list of the ORDER BY, the table's key in order. */
  order: string;
  /** §4.8: ticket-scoped rows an import holds back until their ticket is posted or placed. */
  ticketScoped?: { kind: 'override' | 'station' | 'need' };
}

/** The default export sections (R-BTN-88, S-BTN-50). */
export const SECTIONS: readonly Section[] = [
  { table: 'repositories', order: 'id' },
  { table: 'repository_owners', order: 'repository_id, fingerprint' },
  { table: 'registration_tokens', order: 'id' },
  { table: 'token_registrations', order: 'token_id, at' },
  { table: 'credentials', order: 'id' },
  { table: 'sync_keys', order: 'fingerprint' },
  { table: 'runner_grants', order: 'credential_id, repository_id' },
  { table: 'runner_cutover', order: 'singleton' },
  { table: 'runner_cutover_activity', order: 'credential_id, repository_id' },
  { table: 'runner_cutover_capabilities', order: 'credential_id, repository_id, capability' },
  { table: 'runner_cutover_keys', order: 'legacy_id' },
  { table: 'runner_cutover_grants', order: 'legacy_id, repository_id' },
  { table: 'runners', order: 'id' },
  { table: 'owner_bars', order: 'id' },
  { table: 'ticket_overrides', order: 'ticket_id', ticketScoped: { kind: 'override' } },
  { table: 'closed_tickets', order: 'ticket_id' },
  { table: 'sequences', order: 'repository_id, kind' },
  { table: 'external_tickets', order: 'ticket_id' },
  { table: 'external_resources', order: 'name' },
  { table: 'resource_instances', order: 'name' },
  { table: 'instance_serves', order: 'instance, resource' },
  { table: 'couriers', order: 'credential_id, repository_id, asks' },
  // Readings in force: lapsed rows are deleted by the alarm, so the table holds them alone.
  { table: 'instance_readings', order: 'instance, source, kind' },
  { table: 'repository_policies', order: 'repository_id, version' },
  { table: 'policy_floors', order: 'repository_id, name' },
  { table: 'human_keys', order: 'fingerprint' },
  { table: 'capability_capacity', order: 'capability' },
  { table: 'instance_settings', order: 'id' },
  { table: 'ticket_stations', order: 'ticket_id', ticketScoped: { kind: 'station' } },
  { table: 'person_needs_met', order: 'ticket_id, idx', ticketScoped: { kind: 'need' } },
  { table: 'run_restarts', order: 'ticket_id, leg' },
];

/** The tables `--with-history` adds (§4.8): the history and the outputs and inputs replay reads.
 *  An import without them loses them. */
export const HISTORY_SECTIONS: readonly Section[] = [
  { table: 'ticket_history', order: 'id' },
  { table: 'leg_outputs', order: 'ticket_id, leg, run, name' },
  { table: 'leg_run_inputs', order: 'claim_id, seq, name' },
];

/** The export (§4.8's shape), before its digest. */
export interface OwnerStateExport {
  format: string;
  schema_version: number;
  exported_at: number;
  origin: string;
  events_seq: number;
  sections: Record<string, Record<string, unknown>[]>;
  digest?: string;
}

/** RFC 8785's canonical JSON over the export's domain — integers, strings, booleans, nulls,
 *  arrays and objects (keys sorted, as `canonicalJson` sorts them), and blobs, which the wire
 *  carries as their base64 under a name no column holds. Non-finite numbers refuse: no row of
 *  these tables holds one. */
function canonical(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new BatonError('internal', 'the export holds a number it cannot canonicalize');
    return v === 0 ? '0' : String(v);
  }
  if (v instanceof ArrayBuffer) return JSON.stringify({ __b64__: btoa(String.fromCharCode(...new Uint8Array(v))) });
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v != null && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const RETIRED_GRANT_COLUMNS = new Set(['role', 'trust_level', 'trust_domain', 'trust_set_by', 'model_family']);
const UNEXPORTED_REPOSITORY_COLUMNS = new Set(['sync_wanted_at', 'sync_wanted_after', 'mirror_workflow', 'mirror_pusher', 'mirror_acked_seq']);

const bad = (at: string, why: string): never => {
  throw new BatonError('invalid-params', `the import's ${at}: ${why}`);
};
const str = (v: unknown): v is string => typeof v === 'string';
const object = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);
const instant = (v: unknown): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function storedJson(value: unknown, at: string): unknown {
  if (!str(value)) return bad(at, 'must be stored JSON text');
  try { return JSON.parse(value); } catch { return bad(at, 'must be valid JSON'); }
}

async function validatePolicySections(sections: OwnerStateExport['sections'], admins: ReadonlySet<string>, pins: ReadonlySet<string>, legacy: boolean) {
  const repos = new Map((sections.repositories ?? []).map((r) => [r.id, r]));
  const versions = [...(sections.repository_policies ?? [])];
  const latest = new Map<unknown, number>();
  for (const row of versions) latest.set(row.repository_id, Math.max(latest.get(row.repository_id) ?? 0, Number(row.version)));
  for (const row of versions) {
    const repo = repos.get(row.repository_id);
    if (!repo || repo.retired_at != null) bad('repository_policies row', 'must name an imported live repository');
    if (!instant(row.version) || row.version === 0 || !instant(row.at) || !str(row.changed_by) || !row.changed_by
      || (row.approver !== null && !str(row.approver)) || (row.preset !== null && (!str(row.preset) || (row.preset !== 'protected-signed' && !Object.hasOwn(PRESETS, row.preset))))) {
      bad('repository_policies row', 'invalid version or audit fields');
    }
    const doc = storedJson(row.policy_json, 'repository_policies.policy_json');
    const projected = projectPolicyKnobs(doc);
    // A successor removes retired floors, not the evidence that they once stood.
    if ((legacy || row.version !== latest.get(row.repository_id)) && object(projected) && Array.isArray(projected.floors)) {
      projected.floors = projected.floors.filter((name) => !isRetiredFloorGuarantee(name));
    }
    validatePolicyDocument(projected, { forge: repo!.forge as Forge, stored: true });
    // Hash the stored document, not the validator's normalized result: old versions are immutable.
    if (row.hash !== sha256HexSync(canonicalJson(doc))) bad('repository_policies.hash', 'does not match its policy document');
  }
  const chains = new Map<unknown, { version: number; hash: unknown }>();
  for (const row of versions.sort((a, b) => Number(a.version) - Number(b.version))) {
    const prior = chains.get(row.repository_id);
    if (row.version !== (prior?.version ?? 0) + 1 || row.previous_hash !== (prior?.hash ?? null)) {
      bad('repository_policies row', `${row.repository_id}: versions must chain from version 1`);
    }
    chains.set(row.repository_id, { version: row.version as number, hash: row.hash });
  }
  for (const repo of repos.values()) {
    if (repo.retired_at == null && !chains.has(repo.id)) bad('repository_policies', `${repo.id}: no policy`);
  }
  const floors = new Set<string>();
  for (const row of sections.policy_floors ?? []) {
    if (!chains.has(row.repository_id)) bad('policy_floors row', 'must name an imported live repository');
    const key = `${row.repository_id}/${checkFloorName(row.name)}`;
    const names = storedJson(row.guarantees, 'policy_floors.guarantees');
    if (legacy && Array.isArray(names) && names.some(isRetiredFloorGuarantee)) {
      const keep = names.filter((name) => !isRetiredFloorGuarantee(name));
      if (keep.length) checkFloorGuarantees(keep);
    } else checkFloorGuarantees(names);
    if (floors.has(key) || !instant(row.added_at) || !str(row.added_by) || !row.added_by || (row.remove_by !== 'human' && row.remove_by !== 'owner')) {
      bad('policy_floors row', 'duplicate floor or invalid removal authority or audit fields');
    }
    floors.add(key);
  }
  const incompatibleKeys = new Set([...admins, ...(sections.credentials ?? []).map((r) => r.id), ...(sections.sync_keys ?? []).map((r) => r.fingerprint)]);
  const keys = new Set<string>();
  for (const row of sections.human_keys ?? []) {
    const key = await parseSshKey(str(row.public_key) ? row.public_key : '');
    if (row.fingerprint !== key.fingerprint || keys.has(key.fingerprint) || incompatibleKeys.has(row.fingerprint) || !instant(row.added_at)
      || !str(row.added_by) || !row.added_by || (row.revoked_at !== null && !instant(row.revoked_at))) {
      bad('human_keys row', 'invalid fingerprint, role or audit fields');
    }
    if (row.hardware_attestation != null) await verifySshAttestation(storedJson(row.hardware_attestation, 'human_keys.hardware_attestation'), pins, key);
    keys.add(key.fingerprint);
  }
}

export class OwnerState {
  constructor(private readonly c: {
    store: Store;
    now: () => number;
    origin: string;
    policies: Policies;
    restoreCutoverReviewNotices: () => void;
    restoreNext: (repository: string, ticket: string, station: string, leg: string | null, at: number) => void;
  }) {}

  private rows<T = Record<string, unknown>>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }

  private setting(key: string): string | null {
    return this.rows<{ value: string }>('SELECT value FROM baton_settings WHERE key = ?', key)[0]?.value ?? null;
  }

  private setSetting(key: string, value: string | null): void {
    if (value == null) this.c.store.exec('DELETE FROM baton_settings WHERE key = ?', key);
    else this.c.store.exec('INSERT INTO baton_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
  }

  // ── freeze and seal (§4.8's steps 1–2) ────────────────────────────────────────────────

  frozenAt(): number | null {
    const raw = this.setting('frozen_at');
    const n = raw == null ? NaN : Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }

  sealedAt(): number | null {
    const raw = this.setting('sealed_at');
    const n = raw == null ? NaN : Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }

  /** Step 1 (§4.8): freeze — new claims and owner writes are refused `frozen` (the claims and
   *  the routes read `frozenAt`); unfreeze undoes it before the seal. Idempotent: a frozen
   *  Baton re-frozen changes nothing and logs nothing. */
  freeze(actor: string): { ok: true } {
    if (this.frozenAt() == null) {
      this.setSetting('frozen_at', String(this.c.now()));
      logEvent(this.c.store, this.c.now(), 'frozen', actor, {}, null, null, null);
    }
    return { ok: true };
  }

  unfreeze(actor: string): { ok: true } {
    if (this.frozenAt() != null) {
      this.setSetting('frozen_at', null);
      logEvent(this.c.store, this.c.now(), 'unfrozen', actor, {}, null, null, null);
    }
    return { ok: true };
  }

  /** Step 2 (§4.8): seal once no claims are active or fence-pending. */
  seal(actor: string): { ok: true } {
    if (hasOutstandingPublication(this.c.store)) throw new BatonError('conflict', 'the seal waits for outstanding publications');
    const claims = this.rows<{ id: number; ticket_id: string; status: string; fence_pending: number }>(
      `SELECT id, ticket_id, status, fence_pending FROM claims WHERE status = 'active' OR (fence_pending = 1 AND status = 'reaped') ORDER BY id`);
    const last = eventHead(this.c.store);
    if (claims.length) {
      throw new BatonError('conflict', `the seal waits: claims ${claims.map((c) => `${c.id} (${c.ticket_id}${c.fence_pending ? ', fence pending' : ''})`).join(', ')}`, {
        claims: claims.map((c) => ({ id: c.id, ticket_id: c.ticket_id, status: c.status, fence_pending: c.fence_pending === 1 })),
      });
    }
    const at = this.c.now();
    this.setSetting('sealed_at', String(at));
    logEvent(this.c.store, at, 'sealed', actor, { events_seq: last }, null, null, null);
    return { ok: true };
  }

  // ── export (§4.8's step 3) ─────────────────────────────────────────────────────────────

  private columns(table: string): string[] {
    return this.rows<{ name: string }>(`PRAGMA table_info(${table})`).map((r) => r.name)
      .filter((name) => table !== 'runner_grants' || !RETIRED_GRANT_COLUMNS.has(name));
  }

  private sectionRows(table: string, order: string): Record<string, unknown>[] {
    if (table === 'sync_keys') return this.rows("SELECT * FROM sync_keys WHERE role = 'sync' ORDER BY fingerprint");
    const cols = this.columns(table).filter((c) => table !== 'repositories' || !UNEXPORTED_REPOSITORY_COLUMNS.has(c));
    if (!cols.length) throw new BatonError('internal', `the export finds no table ${table}`);
    const where = table === 'ticket_stations' ? `WHERE next_source = 'baton' AND substr(ticket_id, 1, instr(ticket_id, ':') - 1) IN (SELECT id FROM repositories WHERE retired_at IS NULL)`
      : table === 'person_needs_met' || table === 'run_restarts' ? `WHERE substr(ticket_id, 1, instr(ticket_id, ':') - 1) IN (SELECT id FROM repositories WHERE retired_at IS NULL)`
      : table === 'repository_policies' || table === 'policy_floors' ? 'WHERE repository_id IN (SELECT id FROM repositories WHERE retired_at IS NULL)' : '';
    return this.rows<Record<string, unknown>>(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM ${table} ${where} ORDER BY ${order}`);
  }

  /** Step 3 (§4.8): the export, sealed only and deterministic — `exported_at` is `sealed_at`,
   *  every section ordered by its key, the digest over the RFC 8785 canonical JSON of the rest.
   *  Logs nothing (a sealed Baton logs nothing). */
  export(withHistory: boolean): OwnerStateExport {
    const sealedAt = this.sealedAt();
    if (sealedAt == null) throw new BatonError('conflict', 'the export is of a sealed Baton: freeze, let the claims drain, then seal (R-BTN-88)');
    const sections: Record<string, Record<string, unknown>[]> = {};
    const schema = this.schemaVersion();
    for (const s of [...SECTIONS, ...(withHistory ? HISTORY_SECTIONS : [])]) {
      if (schema < 225 && (s.table === 'sequences' || s.table === 'external_tickets')) continue;
      const rows = this.sectionRows(s.table, s.order);
      if (s.table === 'repositories') {
        // Older link edits could leave a trigger pointing at a removed or replaced
        // dispatch target. Repair the exported row, not the sealed source (S-BTN-56).
        for (const r of rows) {
          if (typeof r.unblocked_trigger !== 'string') continue;
          const trigger = JSON.parse(r.unblocked_trigger);
          const dispatch = typeof r.dispatch === 'string' ? JSON.parse(r.dispatch) : null;
          try {
            checkUnblockedTrigger(trigger, String(r.forge), String(r.default_branch), dispatch);
          } catch (e) {
            if (!(e instanceof BatonError) || e.code !== 'invalid-params') throw e;
            r.unblocked_trigger = null;
          }
        }
      }
      if (!s.ticketScoped) {
        sections[s.table] = rows;
        continue;
      }
      // A target can move again before its first post materializes these rows.
      const byTicket = new Map(rows.map((row) => [`${row.ticket_id}/${row.idx ?? ''}`, row]));
      for (const { ticket_id, key, row_json } of this.rows<{ ticket_id: string; key: string; row_json: string }>(
        `SELECT ticket_id, key, row_json FROM pending_owner_state WHERE kind = ?
         AND repository_id IN (SELECT id FROM repositories WHERE retired_at IS NULL)`, s.ticketScoped.kind)) {
        if (s.ticketScoped.kind === 'override' && key === HELD_KEY) {
          const { route_station, route_leg, override_kind, ...fallback } = JSON.parse(row_json);
          byTicket.set(`${ticket_id}/`, { ...(byTicket.get(`${ticket_id}/`) ?? fallback), route_station, route_leg, override_kind });
        } else {
          const id = `${ticket_id}/${key}`;
          if (!byTicket.has(id)) byTicket.set(id, JSON.parse(row_json));
        }
      }
      sections[s.table] = [...byTicket.values()].sort((a, b) => {
        const left = String(a.ticket_id), right = String(b.ticket_id);
        return left === right ? Number(a.idx ?? 0) - Number(b.idx ?? 0) : left < right ? -1 : 1;
      });
    }
    // S-BTN-50: check the effective rows after merging pending and live state. A pending
    // import can move again before applyPending has had a chance to clear a mismatch.
    const positions = new Map(sections.ticket_stations.map((row) => [row.ticket_id, row]));
    sections.ticket_overrides = sections.ticket_overrides.filter((row) => {
      if (row.override_kind == null || matchesHeldPosition(row, positions.get(row.ticket_id))) return true;
      row.route_station = row.route_leg = row.override_kind = null;
      return row.expedite === 1 || row.hold === 1 || row.hold_reason != null || row.hold_since != null
        || row.retry_after != null || row.runs_json != null || row.exhausted_retry_position != null;
    });
    sections.attestations = this.sectionRows('attestations', 'id'); // Evidence is exported for audit, never restored.
    // Migration ids are allocated ahead of landing; a larger id does not
    // imply that every smaller migration has been applied.
    if (this.rows('SELECT 1 FROM _baton_migrations WHERE id = ?', ROSTER_MIGRATION).length) {
      sections.roster_attestations = this.sectionRows('roster_attestations', 'repository_id');
    }
    const out: OwnerStateExport = {
      format: OWNER_STATE_FORMAT,
      schema_version: schema,
      exported_at: sealedAt,
      origin: this.c.origin,
      events_seq: eventHead(this.c.store),
      sections,
    };
    out.digest = sha256HexSync(canonical(out));
    return out;
  }

  // ── import (§4.8's step 4) ─────────────────────────────────────────────────────────────

  /** Whether the Baton is empty enough to import into (§4.8): no repository, owner or
   *  credential but the seeded `legacy` row. */
  isEmpty(): boolean {
    return !this.rows('SELECT 1 FROM repositories LIMIT 1').length
      && !this.rows('SELECT 1 FROM repository_owners LIMIT 1').length
      && !this.rows(`SELECT 1 FROM credentials WHERE kind != 'legacy' LIMIT 1`).length;
  }

  /** The write path's invariants (§4.8) over the imported rows: id grammars, one role per key,
   *  and referents that exist in the import itself — the first failing row refuses the whole
   *  import, before anything is written. */
  private validate(sections: Record<string, Record<string, unknown>[]>): void {
    for (const r of sections.repositories ?? []) {
      if (!str(r.id) || !REPOSITORY_ID.test(r.id)) bad('repositories row', `id ${JSON.stringify(r.id)} is not a repository id`);
      if (r.retired_at == null && !str(r.github)) bad('repositories row', `${r.id}: a live row names its forge path`);
      if (r.retired_at != null && !(str(r.github) && r.github.startsWith('~retired/'))) bad('repositories row', `${r.id}: a retired row is tombstoned`);
      if (!isForge(r.forge)) bad('repositories row', `${r.id}: forge is unknown`);
      if (r.dispatch != null || r.unblocked_trigger != null) {
        if (r.retired_at != null) bad('repositories row', `${r.id}: a retired row cannot dispatch`);
        const parseTarget = (field: string) => {
          if (r[field] == null) return null;
          if (typeof r[field] !== 'string') return bad(field, 'must be stored as JSON text');
          try { return JSON.parse(r[field]); } catch { return bad(field, 'must be valid JSON'); }
        };
        const forge = r.forge as Forge;
        const dispatch = r.dispatch == null ? null : checkRegisteredDispatch(parseTarget('dispatch'), 'dispatch', forge, r.github, r.web_base, r.default_branch);
        if (r.unblocked_trigger != null) checkUnblockedTrigger(parseTarget('unblocked_trigger'), forge, String(r.default_branch), dispatch);
      }
    }
    const repoIds = new Set((sections.repositories ?? []).map((r) => r.id));
    for (const r of sections.repository_owners ?? []) {
      if (!str(r.repository_id) || !repoIds.has(r.repository_id)) bad('repository_owners row', `${JSON.stringify(r.repository_id)} is not an imported repository`);
      if (!str(r.fingerprint)) bad('repository_owners row', 'a fingerprint is required');
    }
    for (const r of sections.credentials ?? []) {
      if (!str(r.id) || !r.id.length) bad('credentials row', 'an id is required');
      if (!str(r.kind) || !/^[a-z][a-z0-9-]{0,31}$/.test(r.kind)) bad('credentials row', `${r.id}: kind is unknown`);
    }
    for (const r of sections.sync_keys ?? []) {
      if (!str(r.fingerprint)) bad('sync_keys row', 'a fingerprint is required');
      if (!str(r.repository_id) || !repoIds.has(r.repository_id)) bad('sync_keys row', `${JSON.stringify(r.repository_id)} is not an imported repository`);
      // Older exports of this schema can still carry retired keys; restore skips them.
      if (r.role !== 'sync' && r.role !== 'mirror') bad('sync_keys row', `${r.fingerprint}: role is unknown`);
    }
    // One role per key (R-BTN-57): across credentials, owners and sync keys, within the import.
    const roles = new Map<string, string>();
    for (const r of sections.credentials ?? []) {
      if (roles.has(String(r.id))) bad('credentials row', `${r.id} holds a second role (one role per key, R-BTN-57)`);
      roles.set(String(r.id), 'credential');
    }
    for (const r of sections.repository_owners ?? []) {
      const fp = String(r.fingerprint);
      const prior = roles.get(fp);
      const here = r.removed_at == null ? 'owner' : 'owner-removed';
      if (prior != null && prior !== here) bad('repository_owners row', `${fp} holds a second role (${prior} and ${here}, R-BTN-57)`);
      roles.set(fp, here);
    }
    for (const r of sections.sync_keys ?? []) {
      const fp = String(r.fingerprint);
      const prior = roles.get(fp);
      const here = r.revoked_at == null ? `sync:${r.role}` : 'sync-removed';
      if (prior != null && prior !== here) bad('sync_keys row', `${fp} holds a second role (${prior} and ${here}, R-BTN-57)`);
      roles.set(fp, here);
    }
    const creds = new Set((sections.credentials ?? []).map((r) => String(r.id)));
    for (const r of sections.runner_grants ?? []) {
      if (!str(r.credential_id) || !creds.has(r.credential_id)) bad('runner_grants row', `${JSON.stringify(r.credential_id)} is not an imported credential`);
      if (!str(r.repository_id) || !repoIds.has(r.repository_id)) bad('runner_grants row', `${JSON.stringify(r.repository_id)} is not an imported repository`);
      if ('deliver_interactions' in r && r.deliver_interactions !== 0 && r.deliver_interactions !== 1) bad('runner_grants row', 'deliver_interactions must be 0 or 1');
    }
    for (const r of sections.couriers ?? []) {
      if (!str(r.credential_id) || !creds.has(r.credential_id)) bad('couriers row', `${JSON.stringify(r.credential_id)} is not an imported credential`);
      if (!str(r.repository_id) || !repoIds.has(r.repository_id)) bad('couriers row', `${JSON.stringify(r.repository_id)} is not an imported repository`);
    }
    for (const r of sections.runners ?? []) {
      if (!Number.isSafeInteger(r.id)) bad('runners row', 'an integer id is required');
      if (!str(r.hostname) || !str(r.session_name)) bad('runners row', `${JSON.stringify(r.id)}: hostname and session_name are required`);
    }
    for (const r of sections.sequences ?? []) {
      if (!str(r.repository_id) || !repoIds.has(r.repository_id) || !str(r.kind) || !SEQUENCE_KIND.test(r.kind)
        || !instant(r.last_number)) bad('sequences row', 'invalid repository, kind or last number');
    }
    for (const r of sections.external_tickets ?? []) {
      if (!str(r.ticket_id) || !repoIds.has(r.ticket_id.split(':')[0]) || !str(r.reservation_id)
        || !/^[a-f0-9]{32}$/.test(r.reservation_id) || !str(r.set_by) || !r.set_by || !instant(r.set_at)) {
        bad('external_tickets row', 'invalid reservation');
      }
    }
    for (const table of ['closed_tickets', 'ticket_overrides', 'external_tickets']) {
      for (const r of sections[table] ?? []) {
        if (!str(r.ticket_id) || !TICKET_ID.test(r.ticket_id)) bad(`${table} row`, `ticket_id ${JSON.stringify(r.ticket_id)} is not a qualified id`);
      }
    }
    for (const r of sections.ticket_overrides ?? []) {
      if (r.hold_since != null && !instant(r.hold_since)) bad('ticket_overrides row', 'hold_since must be an instant');
      // R-BTN-83: validate the held pair here, before any SQL — applyPending writes it later.
      const held = heldPositionFault(r, COURSE_ID);
      if (held != null) bad('ticket_overrides row', `${r.ticket_id}: ${held}`);
    }
    const liveRepos = new Set((sections.repositories ?? []).filter((r) => r.retired_at == null).map((r) => r.id));
    const restarts = new Set<string>();
    for (const { ticket_id, leg, history_id, cause, at, path_len } of sections.run_restarts ?? []) {
      const key = `${ticket_id}/${leg}`;
      if (!str(ticket_id) || !TICKET_ID.test(ticket_id) || !liveRepos.has(ticket_id.split(':', 1)[0])
        || !str(leg) || !COURSE_ID.test(leg) || !instant(history_id) || !instant(at) || !instant(path_len)
        || !['route', 'adopt', 'grant'].some((c) => c === cause) || restarts.has(key)) {
        bad('run_restarts row', 'must name a unique restart and valid history and path boundaries for a ticket in a live repository');
      }
      restarts.add(key);
    }
    const needs = new Set<string>();
    for (const { ticket_id, idx, text } of sections.person_needs_met ?? []) {
      const key = `${ticket_id}/${idx}`;
      if (!str(ticket_id) || !TICKET_ID.test(ticket_id) || !liveRepos.has(ticket_id.split(':', 1)[0])
        || typeof idx !== 'number' || !Number.isInteger(idx) || idx < 1 || idx > OUTSIDE_NEEDS_MAX
        || !checkOutsideNeed({ kind: 'person', text }) || needs.has(key)) {
        bad('person_needs_met row', 'must name a unique person need on a ticket in an imported live repository');
      }
      needs.add(key);
    }
    const stationIds = new Set<unknown>();
    for (const row of sections.ticket_stations ?? []) {
      checkOwnerStateStation(row, storedJson(row.path, 'ticket_stations.path'));
      const repository = String(row.ticket_id).split(':', 1)[0];
      if (!liveRepos.has(repository) || stationIds.has(row.ticket_id)) bad('ticket_stations row', 'must name a unique ticket in an imported live repository');
      stationIds.add(row.ticket_id);
    }
    const capacities = new Set<string>();
    for (const row of sections.capability_capacity ?? []) {
      const { capability, capacity } = checkCapacity({ capability: row.capability, capacity: row.capacity });
      if (capacity === null || capacities.has(capability) || !instant(row.set_at) || !str(row.set_by) || !row.set_by) {
        bad('capability_capacity row', 'invalid capacity or audit fields');
      }
      capacities.add(capability);
    }
    if ((sections.instance_settings?.length ?? 0) > 1) bad('instance_settings', 'only one row is allowed');
    for (const row of sections.instance_settings ?? []) {
      if (row.id !== 1 || row.recommended_client === undefined) bad('instance_settings row', 'invalid singleton row');
      const link = storedJson(row.link_hosts, 'instance_settings.link_hosts');
      const session = row.session_hosts === null ? null : storedJson(row.session_hosts, 'instance_settings.session_hosts');
      if (session === null && row.session_hosts !== null) bad('instance_settings.session_hosts', 'a reset must be SQL NULL');
      const checked = checkInstanceSettings({ link_hosts: link, session_hosts: session, recommended_client: row.recommended_client,
        ...(row.recommended_dibber != null ? { recommended_dibber: row.recommended_dibber } : {}) });
      if (canonicalJson(link) !== canonicalJson(checked.link) || canonicalJson(session) !== canonicalJson(checked.session)) bad('instance_settings row', 'hosts must be normalized');
    }
  }

  private schemaVersion(): number {
    // Arena notices, live boards, deferred person answers, publication receipts and queue telemetry aren't exported.
    return this.rows<{ n: number }>('SELECT COALESCE(MAX(id), 0) AS n FROM _baton_migrations WHERE id NOT IN (?, ?, ?, ?, ?, ?)',
      DEPENDENCY_NOTICE_BACKFILL, PENDING_ANSWER_ID_MIGRATION, PUBLICATION_OPERATIONS_MIGRATION, STATION_WAITS_MIGRATION, OCCUPANCY_MIGRATION, PUBLICATION_ADMISSION_MIGRATION)[0].n;
  }

  /** Step 4 (§4.8): the import — one transaction, into an empty Baton of the same schema, every
   *  row through the write path's validation; ticket-scoped rows wait in `pending_owner_state`
   *  until their ticket is posted or placed; the event sequence continues from
   *  `events_seq`; runners' `last_seen_at` is 0 (they resume unkeyed). A sealed source's
   *  `sealed_at` becomes the new instance's floor for signed `created` (§11.1: a pre-seal
   *  replay reaches nothing). */
  async import(actor: string, body: unknown, admins: ReadonlySet<string>): Promise<{ ok: true }> {
    const b = body as OwnerStateExport;
    if (!b || typeof b !== 'object') throw new BatonError('invalid-params', 'the body is not an owner-state export');
    if (b.format !== OWNER_STATE_FORMAT) throw new BatonError('invalid-params', `the export's format is not ${OWNER_STATE_FORMAT}`);
    const mine = this.schemaVersion();
    // 0208 removed no exported table; an export from its predecessor — the highest migration
    // applied before it, which need not be 0207 — has its retired grants and floors ignored.
    const before = this.rows<{ n: number | null }>('SELECT MAX(id) AS n FROM _baton_migrations WHERE id < ?', DROP_PROTECTION_MIGRATION)[0].n;
    const legacy = mine >= DROP_PROTECTION_MIGRATION && before != null && b.schema_version === before;
    // Neither active-claim receipts nor the transient arrival queue is exported.
    // 0217's admission bit is optional; old paths still prove admission.
    // Queue measurements, the held-position repair and the recovery
    // readings add no exported columns.
    // Dibber adds a nullable setting.
    const compatible = [213, SERVICE_ARRIVAL_MIGRATION, 217, 218, CLEAR_HELD_POSITIONS_MIGRATION, DIBBER_VERSIONS_MIGRATION, 221, 225].includes(mine);
    const beforeCutover = (mine === RUNNER_CUTOVER_MIGRATION || mine === ROSTER_MIGRATION || compatible)
      && b.schema_version === DROP_PROTECTION_MIGRATION;
    const olderCompatible = compatible && b.schema_version < mine &&
      [ROSTER_MIGRATION, 213, SERVICE_ARRIVAL_MIGRATION, 217, 218, CLEAR_HELD_POSITIONS_MIGRATION, DIBBER_VERSIONS_MIGRATION, 221].includes(b.schema_version);
    if (b.schema_version !== mine && !legacy && !beforeCutover && !olderCompatible) {
      throw new BatonError('invalid-params', `the export's schema_version ${b.schema_version} is not this Baton's ${mine}`);
    }
    const { digest: _d, ...rest } = b;
    if (typeof b.digest !== 'string' || b.digest !== sha256HexSync(canonical(rest))) {
      throw new BatonError('invalid-params', 'the export fails its digest (R-BTN-88)');
    }
    const sections = b.sections;
    if (!object(sections) || Object.values(sections).some((rows) => !Array.isArray(rows) || !rows.every(object))) {
      return bad('sections', 'must be an object of row lists');
    }
    if (!this.isEmpty()) throw new BatonError('conflict', 'the import is into an empty Baton alone (R-BTN-88)');
    for (const { table } of SECTIONS) {
      if ((legacy || beforeCutover) && table.startsWith('runner_cutover')) continue;
      if (b.schema_version < 225 && (table === 'sequences' || table === 'external_tickets')) continue;
      if (!Object.hasOwn(sections, table)) bad('sections', `missing ${table}; export again from an updated source`);
    }
    this.validate(sections);
    await validatePolicySections(sections, admins, this.c.policies.attestationPins, legacy);
    // Recheck under the transaction after asynchronous SSH key validation.
    return this.c.store.transaction(() => {
      if (!this.isEmpty() || this.sealedAt() != null || hasOutstandingPublication(this.c.store)) throw new BatonError('conflict', 'the import is into an empty, unsealed Baton alone (R-BTN-88)');
      clearOccupancy(this.c.store);
      return this.restore(actor, b, legacy);
    });
  }

  private restore(actor: string, b: OwnerStateExport, legacy: boolean): { ok: true } {
    const importOne = (table: string, rows: Record<string, unknown>[]) => {
      if (!rows.length) return;
      const cols = this.columns(table);
      if (!cols.length) throw new BatonError('internal', `the import finds no table ${table}`);
      for (const row of rows) {
        const named = cols.filter((c) => row[c] !== undefined && (table !== 'repositories' || !UNEXPORTED_REPOSITORY_COLUMNS.has(c)));
        this.c.store.exec(
          `INSERT INTO ${table} (${named.map((c) => `"${c}"`).join(', ')}) VALUES (${named.map(() => '?').join(', ')})`,
          ...named.map((c) => (row[c] instanceof ArrayBuffer ? new Uint8Array(row[c] as ArrayBuffer) : row[c])));
      }
    };
    // Ticket-scoped rows wait for the ticket to be posted or placed (§4.8).
    for (const s of SECTIONS) {
      if (!s.ticketScoped) continue;
      for (const row of b.sections?.[s.table] ?? []) {
        const ticket = String(row.ticket_id);
        const repo = ticket.slice(0, ticket.indexOf(':'));
        this.c.store.exec('INSERT INTO pending_owner_state (repository_id, ticket_id, kind, key, row_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (repository_id, ticket_id, kind, key) DO UPDATE SET row_json = excluded.row_json',
          repo, ticket, s.ticketScoped.kind, s.ticketScoped.kind === 'need' ? String(row.idx) : '', canonical(row));
      }
    }
    for (const s of SECTIONS) {
      if (s.ticketScoped) continue;
      const rows = (b.sections?.[s.table] ?? []).map((r) => (s.table === 'runners' ? { ...r, last_seen_at: 0, last_activity_at: 0 }
        : s.table === 'repositories' ? { ...r, sync_wanted_at: null, sync_wanted_after: null } : r));
      // The migration seeds the singleton even on a fresh target.
      if (s.table === 'instance_settings' && rows.length) this.c.store.exec('DELETE FROM instance_settings WHERE id = 1');
      if (s.table === 'runner_cutover') {
        if (rows.length) this.c.store.exec('DELETE FROM runner_cutover WHERE singleton = 1');
        else this.c.store.exec(`INSERT INTO runner_cutover (singleton, collect_at) VALUES (1, ?)
          ON CONFLICT (singleton) DO UPDATE SET collect_at = excluded.collect_at`, this.c.now());
      }
      // A target may already have the legacy credential seeded, as allowed by isEmpty().
      if (s.table === 'credentials' && rows.some((row) => row.id === 'legacy' && row.kind === 'legacy')) {
        this.c.store.exec("DELETE FROM credentials WHERE id = 'legacy' AND kind = 'legacy'");
      }
      importOne(s.table, s.table === 'sync_keys' ? rows.filter((row) => row.role === 'sync') : rows);
    }
    if (legacy) retireRunnerDistrust(this.c.store, this.c.now());
    // Board head is not exported. Check the policy and key facts here; claims stay blocked
    // until the target accepts a markdown board if the floor requires one.
    for (const repository of new Set((b.sections.policy_floors ?? []).map((row) => String(row.repository_id)))) {
      const holds = this.c.policies.guaranteesFor(repository, { restoring: true });
      for (const floor of this.c.policies.floors(repository)) {
        for (const guarantee of floor.guarantees) {
          if (!holds[guarantee as keyof typeof holds]) {
            throw new BatonError('floor-violated', `${repository}: floor ${floor.name} requires ${guarantee} (R-BTN-189)`, { floor: floor.name, guarantee });
          }
        }
      }
    }
    for (const s of HISTORY_SECTIONS) importOne(s.table, b.sections?.[s.table] ?? []);
    this.c.restoreCutoverReviewNotices();
    // §4.8's step 6 — the repository's first post after the move: each imported repository
    // needs its head row (the next sync writes the board again — the export holds no head), the
    // shape the registry's own seed writes, with no number ever handed out.
    for (const r of b.sections?.repositories ?? []) {
      this.c.store.exec('INSERT INTO board_head (repository_id, sha) VALUES (?, NULL) ON CONFLICT (repository_id) DO NOTHING', String(r.id));
    }
    // §4.8: the event sequence continues from the export's `events_seq` — the `imported` event
    // sits at the floor, so every event after it is above everything the source logged.
    const floor = Math.max(Number(b.events_seq) || 0, eventHead(this.c.store));
    logEvent(this.c.store, this.c.now(), 'imported', actor, { events_seq: b.events_seq, origin: b.origin }, null, null, null);
    this.c.store.exec('UPDATE events SET seq = ? WHERE seq = (SELECT MAX(seq) FROM events)', Math.max(floor, 1));
    // The first board post with a source declaration retries legacy policy conversion.
    // The export intentionally does not carry the cached source kind.
    if (typeof b.exported_at === 'number' && b.exported_at > 0) this.setSetting('sign_created_floor', String(b.exported_at));
    return { ok: true };
  }

  /** The floor for a signed request's `created` (§4.8): an import sets it to the source's
   *  `sealed_at`, so a request signed before the source sealed — a captured one — reaches
   *  nothing on the instance it was replayed against. Epoch milliseconds, as `created` is. */
  signCreatedFloor(): number | null {
    const n = Number(this.setting('sign_created_floor'));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  /** §4.8: apply imported overrides to live tickets, but keep positions pending until a post
   *  places them (S-BTN-50). Only a post that materializes the ticket set can drop absent rows. */
  applyPending(repository: string, live: ReadonlySet<string>, canRestore: (local: string) => boolean, at: number, dropAbsent: boolean): void {
    // Restore station rows before their overrides, but rebuild the queues only after both.
    const pending = this.rows<{ ticket_id: string; kind: string; key: string; row_json: string }>(
      'SELECT ticket_id, kind, key, row_json FROM pending_owner_state WHERE repository_id = ? ORDER BY kind DESC', repository);
    const positions = new Map<string, { value: Record<string, unknown>; restored: boolean }>();
    for (const row of pending) {
      const local = row.ticket_id.slice(repository.length + 1);
      if (live.has(local)) {
        const value = JSON.parse(row.row_json) as Record<string, unknown>;
        if (row.kind === 'override') {
          const position = positions.get(row.ticket_id);
          const matches = position != null && matchesHeldPosition(value, position.value);
          if (matches && !position.restored) {
            if (row.key === HELD_KEY) continue;
            // Restore independent fields on the first post, but keep the pair pending until
            // the position is placed. A later owner edit must not be overwritten at placement.
            const { ticket_id, route_station, route_leg, override_kind, set_by, set_at } = value;
            this.c.store.exec("INSERT INTO pending_owner_state (repository_id, ticket_id, kind, key, row_json) VALUES (?, ?, 'override', ?, ?)",
              repository, row.ticket_id, HELD_KEY, canonical({ ticket_id, route_station, route_leg, override_kind, set_by, set_at }));
          }
          if (row.key === HELD_KEY && !matches) {
            this.c.store.exec('DELETE FROM pending_owner_state WHERE repository_id = ? AND ticket_id = ? AND kind = ? AND key = ?', repository, row.ticket_id, row.kind, row.key);
            continue;
          }
          if (row.key === HELD_KEY) {
            holdPosition(this.c.store, row.ticket_id, { station: value.route_station as string,
              leg: value.route_leg as string, kind: value.override_kind as HeldPositionKind }, value.set_at as number, value.set_by as string);
          } else {
            const cols = this.columns('ticket_overrides').filter((c) => c !== 'ticket_id' && Object.hasOwn(value, c));
            this.c.store.exec(`INSERT INTO ticket_overrides (ticket_id, ${cols.map((c) => `"${c}"`).join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})
                               ON CONFLICT (ticket_id) DO UPDATE SET ${cols.map((c) => `"${c}" = excluded."${c}"`).join(', ')}`,
              row.ticket_id, ...cols.map((c) => value[c]));
          }
          if (value.override_kind != null && (!matches || !position.restored)) {
            this.c.store.exec('UPDATE ticket_overrides SET route_station = NULL, route_leg = NULL, override_kind = NULL WHERE ticket_id = ?', row.ticket_id);
          }
        } else if (row.kind === 'station') {
          const restored = canRestore(local);
          positions.set(row.ticket_id, { value, restored });
          if (!restored) continue;
          // The source observation does not participate in the target's new observation order.
          this.c.store.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, handoff_url, snapshot_sha, observation, person_expires_at, admitted)
                             VALUES (?, ?, ?, ?, ?, ?, 'baton', ?, ?, 0, ?, ?)`, row.ticket_id, value.station, value.path, value.path_len,
            value.to_end, value.next_leg, value.handoff_url, value.snapshot_sha, value.person_expires_at, Number(value.admitted === 1));
        } else if (row.kind === 'need') {
          this.c.store.exec(`INSERT INTO person_needs_met (ticket_id, idx, text)
            SELECT t.id, CAST(n.key AS INTEGER) + 1, json_extract(n.value, '$.text') FROM tickets t, json_each(t.outside_needs) n
            WHERE t.id = ? AND CAST(n.key AS INTEGER) + 1 = ? AND json_extract(n.value, '$.kind') = 'person'
              AND json_extract(n.value, '$.text') = ? ON CONFLICT (ticket_id, idx) DO NOTHING`, row.ticket_id, value.idx, value.text);
        }
        this.c.store.exec('DELETE FROM pending_owner_state WHERE repository_id = ? AND ticket_id = ? AND kind = ? AND key = ?', repository, row.ticket_id, row.kind, row.key);
      } else if (dropAbsent) {
        // Do not attach a removed ticket's pending state to a later reuse of its ID.
        this.c.store.exec('DELETE FROM pending_owner_state WHERE repository_id = ? AND ticket_id = ? AND kind = ? AND key = ?', repository, row.ticket_id, row.kind, row.key);
        logEvent(this.c.store, at, 'imported', 'server', { act: 'pending-dropped', ticket: row.ticket_id, kind: row.kind }, row.ticket_id, null, repository);
      }
    }
    // Queue restoration can rename a leg; carry its paired override through that rename.
    for (const [ticket, { value, restored }] of positions) {
      if (restored) this.c.restoreNext(repository, ticket, String(value.station), value.next_leg as string | null, at);
    }
  }
}
