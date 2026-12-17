import type { Conditions } from './conditions';
import { logEvent } from './db';
import { BatonError } from './http';
import type { Store } from './ports';
import { parseApiKeyLine } from './publicKeys.mjs';
import { legacyRunner, RUNNER_KEY_IDLE_MS, runnerKeyAllowed } from './runnerKeyPolicy';
import { bad, checkRunnerCutover, DAY_MS } from './validate';

const WINDOW = 30 * DAY_MS;
const LEGACY_RUNNER = `(kind = 'token' OR (kind = 'runner' AND created_by = 'seed'))`;
export const MIGRATED_GRANT = 'baton.migrated-runner-grant';
const conflict = (message: string): never => { throw new BatonError('conflict', message); };

function eligible(allowed: string[], declared: Iterable<string>): string[] {
  const scope = new Set(allowed);
  return [...new Set(declared)].filter((name) => {
    if (name === 'none' || name === 'human-operator' || name.endsWith(':human-operator') || name.endsWith(':*')) return false;
    return scope.has(name) || (name.includes(':') && scope.has(`${name.split(':')[0]}:*`));
  }).sort();
}

/** Record only evidence from an accepted request, in the same transaction as the work. */
export function observeLegacyRunner(store: Store, credential: string, repositories: Iterable<string>, declarations: Iterable<string>, now: number, authenticatedScope?: string[]) {
  const policy = authenticatedScope ?? store.exec<{ allowed_capabilities: string }>(`SELECT allowed_capabilities FROM credentials, runner_cutover
    WHERE id = ? AND ${LEGACY_RUNNER} AND frozen_at IS NULL`, credential).toArray().map((row) => JSON.parse(row.allowed_capabilities) as string[])[0];
  if (!policy) return;
  const caps = JSON.stringify(eligible(policy, declarations));
  for (const repo of repositories) {
    store.exec(`INSERT INTO runner_cutover_activity (credential_id, repository_id, last_seen)
      SELECT ?, id, ? FROM repositories WHERE id = ? AND retired_at IS NULL
      ON CONFLICT (credential_id, repository_id) DO UPDATE SET last_seen = excluded.last_seen
      WHERE runner_cutover_activity.last_seen IS NULL OR excluded.last_seen > runner_cutover_activity.last_seen`, credential, now, repo);
    store.exec(`INSERT INTO runner_cutover_capabilities (credential_id, repository_id, capability, last_seen)
      SELECT ?, a.repository_id, j.value, ? FROM runner_cutover_activity a, json_each(?) j
      WHERE a.credential_id = ? AND a.repository_id = ?
      ON CONFLICT (credential_id, repository_id, capability) DO UPDATE SET last_seen = excluded.last_seen
      WHERE excluded.last_seen > runner_cutover_capabilities.last_seen`, credential, now, caps, credential, repo);
  }
}

export function observeSuccessor(store: Store, key: string, repositories: Iterable<string>, now: number) {
  if (!key.startsWith('bak_')) return;
  const binding = store.exec<{ legacy_id: string }>('SELECT legacy_id FROM runner_cutover_keys WHERE successor_id = ?', key).toArray()[0];
  if (!binding) return;
  for (const repo of repositories) {
    store.exec(`UPDATE runner_cutover_grants SET successor_seen_at = ? WHERE legacy_id = ? AND repository_id = ?
      AND successor_seen_at IS NULL AND retired_at IS NULL`, now, binding.legacy_id, repo);
  }
}

export function frozenLegacyCaps(store: Store, credential: string, repository: string, allowed: string[]): string[] {
  const row = store.exec<{ capabilities: string }>('SELECT capabilities FROM runner_cutover_grants WHERE legacy_id = ? AND repository_id = ?', credential, repository).toArray()[0];
  return row ? eligible(allowed, JSON.parse(row.capabilities)) : allowed;
}

type Plan = { legacy_id: string; repository_id: string; capabilities: string; successor_seen_at: number | null; reviewed_at: number | null; retired_at: number | null };
type State = { collect_at: number; frozen_at: number | null; retired_at: number | null };

export class RunnerCredentialCutover {
  constructor(private readonly store: Store, private readonly now: () => number,
    private readonly conditions: Pick<Conditions, 'notifyCore' | 'closeCore'>) {}

  private state(): State {
    return this.store.exec<State>('SELECT collect_at, frozen_at, retired_at FROM runner_cutover').one();
  }

  private plans(legacy: string): Plan[] {
    return this.store.exec<Plan>('SELECT * FROM runner_cutover_grants WHERE legacy_id = ? ORDER BY repository_id', legacy).toArray();
  }

  private retirementOnlyArenas(legacy: string, repository?: string) {
    return this.store.exec<{ repository_id: string; retired_at: number | null }>(`
      WITH known(repository_id) AS (
        SELECT repository_id FROM runner_cutover_activity WHERE credential_id = ?1
        UNION SELECT rc.repository_id FROM runner_couriers rc JOIN runners w ON w.id = rc.runner_id WHERE w.credential_id = ?1
      )
      SELECT a.repository_id, r.retired_at FROM known a
      LEFT JOIN runner_cutover_activity r ON r.credential_id = ?1 AND r.repository_id = a.repository_id
      WHERE (?2 IS NULL OR a.repository_id = ?2) AND NOT EXISTS (
        SELECT 1 FROM runner_cutover_grants p WHERE p.legacy_id = ?1 AND p.repository_id = a.repository_id
      ) ORDER BY a.repository_id`, legacy, repository ?? null).toArray();
  }

  private claims(legacy: string) {
    return this.store.exec<{ id: number; repository_id: string }>(`SELECT c.id, substr(c.ticket_id, 1, instr(c.ticket_id, ':') - 1) AS repository_id
      FROM claims c JOIN runners w ON w.id = c.runner_id WHERE w.credential_id = ? AND (
        c.status = 'active' OR (c.status = 'reaped' AND c.fence_pending = 1
          AND COALESCE(c.fence_deadline, c.api_lease_cap_at, w.last_seen_at + w.lease_timeout_ms) > ?))`, legacy, this.now()).toArray();
  }

  inventory(repository?: string) {
    const state = this.state();
    const keys = this.store.exec<{ id: string; kind: string; hostname: string; revoked_at: number | null; successor_id: string | null; retired_at: number | null }>(`
      SELECT c.id, c.kind, c.hostname, c.revoked_at, k.successor_id, k.retired_at FROM credentials c
      LEFT JOIN runner_cutover_keys k ON k.legacy_id = c.id WHERE ${LEGACY_RUNNER} ORDER BY c.id`).toArray();
    return { ...state, credentials: keys.flatMap((key) => {
      const claims = this.claims(key.id);
      const observed = this.store.exec<{ repository_id: string; last_seen: number; api_keys: number }>(`
        SELECT a.repository_id, a.last_seen, r.api_keys FROM runner_cutover_activity a JOIN repositories r ON r.id = a.repository_id
        WHERE a.credential_id = ? AND a.last_seen IS NOT NULL AND (? IS NULL OR a.repository_id = ?) ORDER BY a.repository_id`, key.id, repository ?? null, repository ?? null).toArray();
      const plans = this.plans(key.id).filter((p) => !repository || p.repository_id === repository);
      const liveClaims = claims.filter((c) => !repository || c.repository_id === repository);
      const courierArenas = this.store.exec<{ repository_id: string }>(`SELECT DISTINCT rc.repository_id FROM runner_couriers rc
        JOIN runners w ON w.id = rc.runner_id WHERE w.credential_id = ? AND (? IS NULL OR rc.repository_id = ?) ORDER BY rc.repository_id`,
      key.id, repository ?? null, repository ?? null).toArray().map((r) => r.repository_id);
      const retirementOnly = this.retirementOnlyArenas(key.id, repository);
      if (repository && !observed.length && !plans.length && !liveClaims.length && !courierArenas.length && !retirementOnly.length) return [];
      return [{ ...key, successor_id: !repository || plans.length ? key.successor_id : null,
        live_claims: liveClaims, observations: observed, courier_arenas: courierArenas, retirement_only_arenas: retirementOnly, arenas: plans.map((p) => {
        const grant = this.store.exec<{ capabilities: string; revoked_at: number | null; api_keys: number; retired_at: number | null; expires_at: number; last_used_at: number }>(`
          SELECT g.capabilities, g.revoked_at, r.api_keys, r.retired_at, c.expires_at, c.last_used_at FROM runner_grants g
          JOIN credentials c ON c.id = g.credential_id JOIN repositories r ON r.id = g.repository_id
          WHERE g.credential_id = ? AND g.repository_id = ? AND c.revoked_at IS NULL`, key.successor_id, p.repository_id).toArray()[0];
        const blocked = observed.some((a) => a.repository_id === p.repository_id && !a.api_keys)
          || (key.successor_id && (!grant || grant.revoked_at !== null || grant.retired_at !== null || grant.expires_at <= this.now() || grant.last_used_at <= this.now() - RUNNER_KEY_IDLE_MS));
        return { ...p, capabilities: JSON.parse(grant?.capabilities ?? p.capabilities) as string[], status: p.retired_at !== null ? 'retired' : blocked ? 'blocked-by-policy'
          : !key.successor_id ? 'pending-provisioning' : p.successor_seen_at === null ? 'waiting-for-heartbeat'
          : liveClaims.some((c) => c.repository_id === p.repository_id) ? 'draining' : 'moved' };
      }) }];
    }) };
  }

  apply(actor: string, body: unknown, keyInUse: (fingerprint: string) => boolean) {
    const command = checkRunnerCutover(body);
    const key = command.action === 'provision' ? parseApiKeyLine(command.public_key) : null;
    if (command.action === 'provision' && !key) bad('public_key', 'must be an API key public line');
    return this.store.transaction(() => {
      const state = this.state();
      const now = this.now();
      if (state.retired_at !== null) conflict('the legacy paths have already retired');
      if (command.action === 'freeze') this.freeze(state, now);
      else {
        const at = state.frozen_at ?? conflict('freeze the grant plan first');
        if (command.action === 'finish') this.finish(at, now);
        else if (command.action === 'retire') this.retire(command.legacy_id, command.repository, now);
        else if (command.action === 'provision' && key) this.provision(command.legacy_id, command.hostname, key, keyInUse, actor, at, now);
      }
      logEvent(this.store, now, 'admin', actor, { act: `runner-cutover-${command.action}`, ...('legacy_id' in command ? { legacy_id: command.legacy_id } : {}) });
      return this.inventory();
    });
  }

  private freeze(state: State, now: number) {
    if (state.frozen_at !== null) conflict('the grant plan is already frozen');
    if (now - state.collect_at < WINDOW) conflict('collect a full 30 days of activity before freezing the plan');
    const keys = this.store.exec<{ id: string; kind: string; allowed_capabilities: string; revoked_at: number | null }>(`SELECT id, kind, allowed_capabilities, revoked_at FROM credentials WHERE ${LEGACY_RUNNER}`).toArray();
    for (const key of keys) {
      this.store.exec('INSERT INTO runner_cutover_keys (legacy_id) VALUES (?)', key.id);
      const live = this.claims(key.id);
      const scopes = this.store.exec<{ repository_id: string; api_keys: number; revoked_at: number | null }>(`
        SELECT a.repository_id, r.api_keys, g.revoked_at FROM runner_cutover_activity a JOIN repositories r ON r.id = a.repository_id
        LEFT JOIN runner_grants g ON g.credential_id = a.credential_id AND g.repository_id = a.repository_id
        WHERE a.credential_id = ? AND a.last_seen >= ? AND a.last_seen <= ? AND r.retired_at IS NULL`, key.id, now - WINDOW, now).toArray();
      for (const repo of scopes) {
        const caps = this.store.exec<{ capability: string }>(`SELECT capability FROM runner_cutover_capabilities
          WHERE credential_id = ? AND repository_id = ? AND last_seen >= ? AND last_seen <= ?`, key.id, repo.repository_id, now - WINDOW, now).toArray();
        this.store.exec('INSERT INTO runner_cutover_grants (legacy_id, repository_id, capabilities) VALUES (?, ?, ?)',
          key.id, repo.repository_id, JSON.stringify(eligible(JSON.parse(key.allowed_capabilities), caps.map((c) => c.capability))));
      }
      if (live.some(({ repository_id }) => key.revoked_at !== null || !scopes.some((r) => r.repository_id === repository_id
        && r.revoked_at === null && (key.kind !== 'token' || r.api_keys)))) conflict(`drain legacy claims for ${key.id} before freezing`);
      // Keep courier-only scopes even if the old runner stops declaring that duty.
      for (const { repository_id } of this.retirementOnlyArenas(key.id)) {
        this.store.exec('INSERT INTO runner_cutover_activity (credential_id, repository_id) VALUES (?, ?) ON CONFLICT DO NOTHING', key.id, repository_id);
      }
    }
    this.store.exec('UPDATE runner_cutover SET frozen_at = ?', now);
  }

  private provision(legacy: string, hostname: string, key: NonNullable<ReturnType<typeof parseApiKeyLine>>, inUse: (fingerprint: string) => boolean, actor: string, at: number, now: number) {
    const binding = this.store.exec<{ successor_id: string | null; retired_at: number | null }>('SELECT successor_id, retired_at FROM runner_cutover_keys WHERE legacy_id = ?', legacy).toArray()[0];
    const source = this.store.exec<{ allowed_capabilities: string }>(`SELECT allowed_capabilities FROM credentials WHERE id = ? AND ${LEGACY_RUNNER} AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > ?)`, legacy, now).toArray()[0];
    if (!source || !binding || binding.retired_at !== null) return conflict('no eligible legacy credential');
    if (binding.successor_id === key.fingerprint) {
      if (!this.store.exec('SELECT 1 FROM credentials WHERE id = ? AND hostname = ? AND public_key = ?', key.fingerprint, hostname, key.line).toArray().length) conflict('the successor is already bound');
      return;
    }
    if (binding.successor_id || inUse(key.fingerprint) || this.store.exec(`SELECT 1 FROM credentials WHERE id = ? OR
      (hostname = ? AND kind IN ('runner', 'token') AND revoked_at IS NULL)`, key.fingerprint, hostname).toArray().length) {
      conflict('provision a fresh API key and a distinct runner hostname');
    }
    const plans = this.plans(legacy).filter((plan) => plan.retired_at === null && this.store.exec(`SELECT 1 FROM repositories
      WHERE id = ? AND retired_at IS NULL AND api_keys = 1`, plan.repository_id).toArray().length && !this.store.exec(`SELECT 1 FROM runner_grants
      WHERE credential_id = ? AND repository_id = ? AND revoked_at IS NOT NULL`, legacy, plan.repository_id).toArray().length);
    if (!plans.length) conflict('no eligible arena; enroll an authorized replacement separately or retire the legacy key');
    this.store.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key, created_by, expires_at, last_used_at)
      VALUES (?, ?, '[]', 'runner', ?, ?, ?, ?)`, key.fingerprint, hostname, key.line, actor, now + 90 * DAY_MS, now);
    this.store.exec('UPDATE runner_cutover_keys SET successor_id = ? WHERE legacy_id = ?', key.fingerprint, legacy);
    for (const plan of plans) {
      const repo = plan.repository_id;
      const bounds = this.store.exec<{ capabilities: string; max_claims: number }>('SELECT capabilities, max_claims FROM runner_grants WHERE credential_id = ? AND repository_id = ?', legacy, repo).toArray()[0];
      let caps = eligible(JSON.parse(source.allowed_capabilities), JSON.parse(plan.capabilities));
      if (bounds) caps = eligible(JSON.parse(bounds.capabilities), caps);
      this.store.exec(`INSERT INTO runner_grants (credential_id, repository_id, capabilities, max_claims, granted_by, granted_at, accepted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, key.fingerprint, repo, JSON.stringify(caps), Math.min(1, bounds?.max_claims ?? 1), actor, now, at);
      this.conditions.notifyCore(repo, MIGRATED_GRANT, key.fingerprint, { legacy_id: legacy, successor_id: key.fingerprint });
    }
  }

  review(actor: string, repo: string, successor: string) {
    const result = this.store.exec(`UPDATE runner_cutover_grants SET reviewed_at = COALESCE(reviewed_at, ?)
      WHERE repository_id = ? AND legacy_id = (SELECT legacy_id FROM runner_cutover_keys WHERE successor_id = ?) RETURNING legacy_id`, this.now(), repo, successor).toArray();
    if (!result.length) return false;
    this.conditions.closeCore(repo, MIGRATED_GRANT, successor);
    logEvent(this.store, this.now(), 'admin', actor, { act: 'runner-cutover-review', successor_id: successor }, null, null, repo);
    return true;
  }

  /** S-BTN-450 / S-BTN-50: conditions aren't exported; the grant and review marker are. */
  restoreReviewNotices() {
    const pending = this.store.exec<{ legacy_id: string; repository_id: string; successor_id: string }>(`
      SELECT p.legacy_id, p.repository_id, k.successor_id FROM runner_cutover_grants p
      JOIN runner_cutover_keys k ON k.legacy_id = p.legacy_id
      JOIN runner_grants g ON g.credential_id = k.successor_id AND g.repository_id = p.repository_id
      WHERE p.reviewed_at IS NULL AND g.revoked_at IS NULL ORDER BY p.legacy_id, p.repository_id`).toArray();
    for (const { legacy_id, repository_id, successor_id } of pending) {
      this.conditions.notifyCore(repository_id, MIGRATED_GRANT, successor_id, { legacy_id, successor_id }, { log: false });
    }
  }

  private retire(legacy: string, repo: string | null, now: number) {
    if (!legacyRunner(this.store, legacy)) conflict('no legacy credential');
    if (this.claims(legacy).some((c) => repo === null || c.repository_id === repo)) conflict('drain the legacy claims first');
    if (repo === null) {
      if (this.plans(legacy).some((p) => p.retired_at === null) || this.retirementOnlyArenas(legacy).some((a) => a.retired_at === null)) {
        conflict('retire each arena separately');
      }
      this.store.exec(`INSERT INTO runner_cutover_keys (legacy_id, retired_at) VALUES (?, ?)
        ON CONFLICT DO UPDATE SET retired_at = COALESCE(retired_at, excluded.retired_at)`, legacy, now);
    } else if (!this.store.exec(`UPDATE runner_cutover_grants SET retired_at = COALESCE(retired_at, ?)
      WHERE legacy_id = ? AND repository_id = ? RETURNING legacy_id`, now, legacy, repo).toArray().length) {
      if (!this.retirementOnlyArenas(legacy, repo).length) conflict('no known legacy scope on this arena');
      this.store.exec(`INSERT INTO runner_cutover_activity (credential_id, repository_id, retired_at) VALUES (?, ?, ?)
        ON CONFLICT DO UPDATE SET retired_at = COALESCE(retired_at, excluded.retired_at)`, legacy, repo, now);
    }
  }

  private finish(at: number, now: number) {
    if (now - at < WINDOW) conflict('overlap must last at least 30 days');
    for (const key of this.inventory().credentials) {
      if (key.live_claims.length) conflict(`drain legacy claims for ${key.id}`);
      for (const arena of key.retirement_only_arenas) {
        if (arena.retired_at === null) conflict(`${key.id} on ${arena.repository_id}: explicit retirement outstanding`);
      }
      if (!key.arenas.length && !key.retirement_only_arenas.length && key.retired_at === null) conflict(`explicitly retire ${key.id}`);
      for (const arena of key.arenas) {
        if (arena.status !== 'moved' && arena.status !== 'retired') conflict(`${key.id} on ${arena.repository_id}: ${arena.status}`);
        if (key.successor_id && arena.reviewed_at === null && this.store.exec('SELECT 1 FROM runner_grants WHERE credential_id = ? AND repository_id = ?', key.successor_id, arena.repository_id).toArray().length) {
          conflict(`${key.id} on ${arena.repository_id}: owner review outstanding`);
        }
      }
    }
    this.store.exec('UPDATE runner_cutover SET retired_at = ?', now);
  }
}
