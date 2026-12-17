import { BatonError } from './http';
import type { Store } from './ports';
import { DAY_MS } from './validate';

export const RUNNER_KEY_IDLE_MS = 7 * DAY_MS;
export const RUNNER_CUTOVER_MIGRATION = 209;
export const LEGACY_RUNNER = `(kind = 'token' OR (kind = 'runner' AND created_by = 'seed'))`;

export function legacyRunner(store: Store, credential: string): boolean {
  return store.exec(`SELECT 1 FROM credentials WHERE id = ? AND ${LEGACY_RUNNER}`, credential).toArray().length > 0;
}

export function legacyPathsRetired(store: Store): boolean {
  return store.exec('SELECT 1 FROM runner_cutover WHERE retired_at IS NOT NULL').toArray().length > 0;
}

/** R-BTN-159 / S-BTN-69: the setting applies to runner operations on this repository,
 * not to the credential's other repositories or to API keys acting as owners/admins. */
export function runnerKeyAllowed(store: Store, credential: string, repository: string): boolean {
  if (credential.startsWith('bak_')) {
    return !store.exec(`SELECT 1 FROM repositories WHERE id = ?1 AND (api_keys = 0 OR (
      EXISTS (SELECT 1 FROM runner_cutover_keys WHERE successor_id = ?2) AND NOT EXISTS (
        SELECT 1 FROM runner_grants WHERE repository_id = ?1 AND credential_id = ?2 AND revoked_at IS NULL)))`, repository, credential).toArray().length;
  }
  return !store.exec(`SELECT 1 FROM runner_cutover state, credentials c
    WHERE state.frozen_at IS NOT NULL AND c.id = ? AND ${LEGACY_RUNNER} AND (
      state.retired_at IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM runner_cutover_grants plan JOIN runner_cutover_keys k ON k.legacy_id = plan.legacy_id
        JOIN repositories r ON r.id = plan.repository_id
        LEFT JOIN runner_grants g ON g.credential_id = k.successor_id AND g.repository_id = r.id
        WHERE plan.legacy_id = c.id AND r.id = ? AND r.retired_at IS NULL
          AND plan.retired_at IS NULL AND g.revoked_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM runner_grants source WHERE source.credential_id = c.id AND source.repository_id = r.id AND source.revoked_at IS NOT NULL)
          AND (c.kind != 'token' OR r.api_keys = 1)))`, credential, repository).toArray().length;
}

export function requireRunnerKeyPolicy(store: Store, credential: string, repository: string): void {
  if (!runnerKeyAllowed(store, credential, repository)) throw new BatonError('forbidden', `${repository} does not allow ${credential.startsWith('bak_') ? 'this API-key runner' : 'this legacy runner credential'}`);
}
