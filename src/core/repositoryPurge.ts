import { BatonError } from './http';
import type { Store } from './ports';

// Non-cascading arena stores. Ticket/claim children run first; courses, grants, board
// heads and tickets take their ON DELETE CASCADE children with them.
const ARENA_ROWS = [
  'events', 'activities', 'adoptions', 'claim_legs', 'claim_seats', 'leg_run_inputs', 'transcripts',
  'conditions', 'scope_findings', 'leg_joins', 'leg_outputs', 'runner_reports', 'spawned_children',
  'ticket_history', 'notices', 'closed_tickets', 'ticket_overrides', 'ticket_dependents',
  'run_restarts', 'pending_owner_state', 'queue_refusals', 'refresh_queue_observation',
  'claims', 'tickets', 'queue_observation_facts', 'queue_observation_pages',
  'board_head', 'board_snapshots', 'code_repos', 'couriers', 'course_refusals', 'course_schemas',
  'courses', 'fleet_capabilities', 'held_snapshots', 'leg_queue_members', 'leg_queues', 'owner_bars',
  'policy_conditions', 'policy_floors', 'protection_reports', 'repository_owners', 'repository_policies',
  'runner_couriers', 'runner_courses', 'runner_effective_caps', 'runner_fault_episodes', 'runner_fault_samples',
  'runner_grants', 'signed_control', 'soak_capacity', 'soak_positions', 'sync_control_changes',
  'sync_fingerprints', 'sync_keys', 'sync_lapses', 'sync_results', 'sequences', 'unblocked_dispatch',
  'usable_instances', 'webhook_dispatch', 'webhook_syncs',
] as const;

/** R-BTN-47 (S-BTN-431). No audit row for the purge: an admin read must see no arena. */
export function purgeRetiredRepository(store: Store, id: string, now: number): void {
  const exec = store.exec.bind(store);
  store.transaction(() => {
    const repo = exec<{ retired_at: number | null; former_paths: string }>(
      'SELECT retired_at, former_paths FROM repositories WHERE id = ?', id).toArray()[0];
    if (!repo) throw new BatonError('not-found', `${id} is not registered`);
    if (repo.retired_at == null) throw new BatonError('conflict', `${id} must be retired before it can be purged`);

    // Qualified ticket ids still identify claims whose board ticket has already gone.
    const ticket = `${id}:*`;
    const claims = 'SELECT id FROM claims WHERE ticket_id GLOB ?';
    const fence = exec<{ id: number }>(`SELECT id FROM claims WHERE ticket_id GLOB ? AND fence_pending = 1 LIMIT 1`, ticket).toArray()[0];
    if (fence) throw new BatonError('conflict', `${id} cannot be purged while claim ${fence.id} is fence-pending`);

    exec('DELETE FROM dependency_consents WHERE repository_id = ? OR dependent_id = ?', id, id);
    exec(`DELETE FROM sync_quota WHERE issuer = ? OR issuer IN (SELECT fingerprint FROM sync_keys WHERE repository_id = ?)`, `ci:${id}`, id);
    const tokens = 'SELECT id FROM registration_tokens WHERE repository_id = ?';
    exec(`DELETE FROM token_registrations WHERE token_id IN (${tokens})`, id);
    // Runner identities are tenant-wide. Leave a revoked identity for its runner rows, not
    // a token reference, and never turn a token-bound credential into an active unbound key.
    exec(`UPDATE credentials SET registration_token_id = NULL, revoked_at = COALESCE(revoked_at, ?)
          WHERE registration_token_id IN (${tokens})`, now, id);
    exec('DELETE FROM registration_tokens WHERE repository_id = ?', id);

    // The forge log is path-keyed, not arena-keyed. A path reused or still named by another
    // registration may carry that registration's pushes; only remove unshared former paths.
    exec(`DELETE FROM push_deliveries WHERE repository IN (SELECT lower(value) FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM repositories r WHERE r.id != ? AND
        (lower(r.github) = push_deliveries.repository OR EXISTS
          (SELECT 1 FROM json_each(r.former_paths) WHERE lower(value) = push_deliveries.repository)))`, repo.former_paths, id);

    // Shared runner and queue bookkeeping can contain subjects from more than one arena.
    exec(`UPDATE runner_idle SET notified_repositories = (SELECT json_group_array(value)
      FROM json_each(notified_repositories) WHERE value != ?)
      WHERE EXISTS (SELECT 1 FROM json_each(notified_repositories) WHERE value = ?)`, id, id);
    exec(`DELETE FROM queue_claim_observations WHERE payload_json->>'claimed' GLOB ?`, ticket);
    exec(`DELETE FROM queue_claim_observations
      WHERE EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' = ?)
      AND NOT EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' != ?)`, id, id);
    exec(`UPDATE queue_claim_observations SET payload_json = json_set(payload_json, '$.diagnoses',
        (SELECT json_group_array(json(value)) FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' != ?))
      WHERE EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' = ?)`, id, id);
    exec(`DELETE FROM messages WHERE payload_json->>'ticket_id' GLOB ?
      OR (kind = 'status_report' AND payload_json->>'$.activity.claim_id' IN (${claims}))`, ticket, ticket);
    exec(`DELETE FROM messages WHERE kind = 'unblocked'
      AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' GLOB ?)
      AND NOT EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' NOT GLOB ?)`, ticket, ticket);
    exec(`UPDATE messages SET payload_json = json_set(payload_json, '$.tickets',
        (SELECT json_group_array(json(value)) FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' NOT GLOB ?))
      WHERE kind = 'unblocked' AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' GLOB ?)`, ticket, ticket);
    exec(`DELETE FROM pending_transcripts WHERE EXISTS (SELECT 1 FROM activities a
      WHERE a.runner_id = pending_transcripts.runner_id AND a.id = pending_transcripts.activity_id AND a.claim_id IN (${claims}))`, ticket);

    for (const table of ARENA_ROWS) {
      switch (table) {
        case 'activities': case 'claim_legs': case 'claim_seats': case 'leg_run_inputs': case 'transcripts':
          exec(`DELETE FROM ${table} WHERE claim_id IN (${claims})`, ticket);
          break;
        case 'events':
          exec(`DELETE FROM events WHERE repository_id = ? OR
            (repository_id IS NULL AND (ticket_id GLOB ? OR claim_id IN (${claims})))`, id, ticket, ticket);
          break;
        case 'adoptions': case 'leg_outputs':
          exec(`DELETE FROM ${table} WHERE ticket_id GLOB ? OR claim_id IN (${claims})`, ticket, ticket);
          break;
        case 'closed_tickets': case 'ticket_overrides': case 'ticket_dependents': case 'run_restarts':
        case 'refresh_queue_observation': case 'claims':
          exec(`DELETE FROM ${table} WHERE ticket_id GLOB ?`, ticket);
          break;
        default:
          exec(`DELETE FROM ${table} WHERE repository_id = ?`, id);
      }
    }
    exec('DELETE FROM repositories WHERE id = ?', id);
  });
}
