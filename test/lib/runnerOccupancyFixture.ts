import type { BatonCore } from '../../src/core/baton';
import type { Opportunity } from '../../src/core/occupancyFlow';
import { clearOccupancy, recordOpportunity } from '../../src/core/runnerOccupancy';

export function runnerKey(c: BatonCore, id: number) {
  return c.store.exec<{ credential_id: string }>('SELECT credential_id FROM runners WHERE id = ?', id).one().credential_id;
}

export function seedOccupancyArena(c: BatonCore, id: string, weight = 100) {
  c.store.exec(`INSERT INTO repositories (id, github, weight, cutover_at, default_branch, sync_workflow) VALUES (?, ?, ?, 1, 'main', '')`, id, `example/${id}`, weight);
}

export function seedOccupiedClaim(c: BatonCore, runner: number, tag: string, repo: string, sample?: Opportunity) {
  return c.store.transaction(() => {
    const { id } = c.store.exec<{ id: number }>(`INSERT INTO claims (ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status)
      VALUES (?, ?, ?, 'abcdef', '', ?, 'active') RETURNING id`, `${repo}:${tag}`, runner, tag, c.now()).one();
    if (sample) recordOpportunity(c.store, runnerKey(c, runner), id, sample);
    return id;
  });
}

export function releaseSeededClaim(c: BatonCore, id: number) {
  c.store.exec(`UPDATE claims SET status = 'released', ended_at = ? WHERE id = ?`, c.now(), id);
}

export function seedOccupancyWeight(c: BatonCore, arena: string, weight: number) {
  c.store.exec('UPDATE repositories SET weight = ? WHERE id = ?', weight, arena);
}

export function seedAdoptedHolder(c: BatonCore, claim: number, runner: number) {
  c.store.exec('UPDATE claims SET runner_id = ? WHERE id = ?', runner, claim);
}

export function clearOccupancyForUpgrade(c: BatonCore) {
  clearOccupancy(c.store);
}

export function seedOccupancyRunnerMove(c: BatonCore, runner: number, key: string) {
  c.store.exec('UPDATE runners SET credential_id = ? WHERE id = ?', key, runner);
}

export function seedOccupancyGrant(c: BatonCore, key: string, arena: string) {
  c.store.exec(`INSERT INTO runner_grants (credential_id, repository_id, capabilities, max_claims, granted_by, granted_at)
    VALUES (?, ?, '[]', 1, 'fixture', ?)`, key, arena, c.now());
}

export function revokeOccupancyGrant(c: BatonCore, key: string, arena: string) {
  c.store.exec('UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND repository_id = ?', c.now(), key, arena);
}

export function retireOccupancyArena(c: BatonCore, arena: string) {
  c.store.exec('UPDATE repositories SET retired_at = ? WHERE id = ?', c.now(), arena);
}

export function seedPriorOccupancyEpoch(c: BatonCore, key: string, at: number) {
  c.store.exec('INSERT INTO occupancy_keys (key, at, since, enabled) VALUES (?, ?, ?, 1)', key, at, at);
}

export function seedRunnerLeaseEnd(c: BatonCore, runner: number, at: number) {
  c.store.exec('UPDATE runners SET last_seen_at = ? - lease_timeout_ms WHERE id = ?', at, runner);
}

export function seedClaimDeadline(c: BatonCore, claim: number, at: number) {
  c.store.exec('UPDATE claims SET deadline_at = ? WHERE id = ?', at, claim);
}
