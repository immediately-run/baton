import { eventHead } from './db';
import { BatonError } from './http';
import { purgeOccupancy } from './runnerOccupancy';
import type { Store } from './ports';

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
    purgeOccupancy(store, id, now);

    exec('DELETE FROM dependency_consents WHERE repository_id = ? OR dependent_id = ?', id, id);
    exec(`DELETE FROM sync_quota WHERE issuer = ? OR issuer IN (SELECT fingerprint FROM sync_keys WHERE repository_id = ?)`, `ci:${id}`, id);
    const tokens = 'SELECT id FROM registration_tokens WHERE repository_id = ?';
    exec(`DELETE FROM token_registrations WHERE token_id IN (${tokens})`, id);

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
    exec("DELETE FROM deprecated_fields WHERE field = 'route.repositories' AND actor = ?", `api:${id}`);
    exec(`DELETE FROM queue_claim_observations WHERE payload_json->>'claimed' GLOB ?`, ticket);
    exec(`DELETE FROM queue_claim_observations
      WHERE EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' = ?)
      AND NOT EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' != ?)`, id, id);
    exec(`UPDATE queue_claim_observations SET payload_json = json_set(payload_json, '$.diagnoses',
        json((SELECT json_group_array(json(value)) FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' != ?)))
      WHERE EXISTS (SELECT 1 FROM json_each(payload_json, '$.diagnoses') WHERE value->>'repository_id' = ?)`, id, id);
    exec(`DELETE FROM messages WHERE payload_json->>'ticket_id' GLOB ?
      OR (kind = 'status_report' AND payload_json->>'$.activity.claim_id' IN (${claims}))`, ticket, ticket);
    exec(`DELETE FROM messages WHERE kind = 'unblocked'
      AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' GLOB ?)
      AND NOT EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' NOT GLOB ?)`, ticket, ticket);
    exec(`UPDATE messages SET payload_json = json_set(payload_json, '$.tickets',
        json((SELECT json_group_array(json(value)) FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' NOT GLOB ?)))
      WHERE kind = 'unblocked' AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' GLOB ?)`, ticket, ticket);
    exec(`DELETE FROM pending_transcripts WHERE EXISTS (SELECT 1 FROM activities a
      WHERE a.runner_id = pending_transcripts.runner_id AND a.id = pending_transcripts.activity_id AND a.claim_id IN (${claims}))`, ticket);

    // Keep the global sequence even if this arena owns the last event.
    exec(`INSERT INTO baton_settings (key, value) VALUES ('purged_event_head', ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`, String(eventHead(store)));
    exec(`UPDATE events SET detail_json = json_set(detail_json, '$.repositories',
        json((SELECT json_group_array(value) FROM json_each(detail_json, '$.repositories') WHERE value != ?)))
      WHERE repository_id IS NULL AND kind = 'admin' AND detail_json->>'act' IN ('instance-added', 'instance-changed')
        AND EXISTS (SELECT 1 FROM json_each(detail_json, '$.repositories') WHERE value = ?)`, id, id);
    // Delete non-cascading ticket and claim children before their parents.
    exec(`DELETE FROM events WHERE repository_id = ? OR
      (repository_id IS NULL AND (ticket_id GLOB ? OR claim_id IN (${claims})))`, id, ticket, ticket);
    exec(`DELETE FROM activities WHERE claim_id IN (${claims})`, ticket);
    exec(`DELETE FROM adoptions WHERE ticket_id GLOB ? OR claim_id IN (${claims})`, ticket, ticket);
    exec(`DELETE FROM claim_legs WHERE claim_id IN (${claims})`, ticket);
    exec(`DELETE FROM claim_seats WHERE claim_id IN (${claims})`, ticket);
    exec(`DELETE FROM leg_run_inputs WHERE claim_id IN (${claims})`, ticket);
    exec(`DELETE FROM transcripts WHERE claim_id IN (${claims})`, ticket);
    exec('DELETE FROM attestations WHERE repository_id = ?', id);
    exec('DELETE FROM conditions WHERE repository_id = ?', id);
    exec('DELETE FROM scope_findings WHERE repository_id = ?', id);
    exec('DELETE FROM leg_joins WHERE repository_id = ?', id);
    exec(`DELETE FROM leg_outputs WHERE ticket_id GLOB ? OR claim_id IN (${claims})`, ticket, ticket);
    exec('DELETE FROM runner_reports WHERE repository_id = ?', id);
    exec('DELETE FROM spawned_children WHERE repository_id = ?', id);
    exec('DELETE FROM ticket_history WHERE repository_id = ?', id);
    exec('DELETE FROM notices WHERE repository_id = ?', id);
    exec('DELETE FROM closed_tickets WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM ticket_overrides WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM ticket_dependents WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM run_restarts WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM pending_owner_state WHERE repository_id = ?', id);
    exec('DELETE FROM queue_refusals WHERE repository_id = ?', id);
    exec('DELETE FROM refresh_queue_observation WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM claims WHERE ticket_id GLOB ?', ticket);
    exec('DELETE FROM tickets WHERE repository_id = ?', id);
    exec('DELETE FROM external_tickets WHERE ticket_id GLOB ?', ticket);

    // Courses, grants and board heads take their ON DELETE CASCADE children with them.
    exec('DELETE FROM queue_observation_facts WHERE repository_id = ?', id);
    exec('DELETE FROM queue_observation_pages WHERE repository_id = ?', id);
    exec('DELETE FROM board_head WHERE repository_id = ?', id);
    exec('DELETE FROM board_snapshots WHERE repository_id = ?', id);
    exec('DELETE FROM code_repos WHERE repository_id = ?', id);
    exec('DELETE FROM couriers WHERE repository_id = ?', id);
    exec('DELETE FROM course_refusals WHERE repository_id = ?', id);
    exec('DELETE FROM course_schemas WHERE repository_id = ?', id);
    exec('DELETE FROM courses WHERE repository_id = ?', id);
    exec('DELETE FROM fleet_capabilities WHERE repository_id = ?', id);
    exec('DELETE FROM held_snapshots WHERE repository_id = ?', id);
    exec('DELETE FROM leg_queue_members WHERE repository_id = ?', id);
    exec('DELETE FROM queue_hours WHERE repository_id = ?', id);
    exec('DELETE FROM station_waits WHERE repository_id = ?', id);
    exec('DELETE FROM leg_queues WHERE repository_id = ?', id);
    exec('DELETE FROM station_pressure WHERE repository_id = ?', id);
    exec('DELETE FROM course_intake WHERE repository_id = ?', id);
    exec('DELETE FROM owner_bars WHERE repository_id = ?', id);
    exec('DELETE FROM policy_conditions WHERE repository_id = ?', id);
    exec('DELETE FROM policy_floors WHERE repository_id = ?', id);
    exec('DELETE FROM repository_owners WHERE repository_id = ?', id);
    exec('DELETE FROM policy_projections WHERE repository_id = ?', id);
    exec('DELETE FROM repository_policies WHERE repository_id = ?', id);
    exec('DELETE FROM runner_couriers WHERE repository_id = ?', id);
    exec('DELETE FROM runner_courses WHERE repository_id = ?', id);
    exec('DELETE FROM runner_effective_caps WHERE repository_id = ?', id);
    exec('DELETE FROM runner_fault_episodes WHERE repository_id = ?', id);
    exec('DELETE FROM runner_fault_samples WHERE repository_id = ?', id);
    exec('DELETE FROM runner_grants WHERE repository_id = ?', id);
    // Keep only token-minted credentials still referenced by tenant-wide runners or other arenas.
    exec(`DELETE FROM credentials WHERE registration_token_id IN (${tokens})
      AND NOT EXISTS (SELECT 1 FROM runners WHERE credential_id = credentials.id)
      AND NOT EXISTS (SELECT 1 FROM runner_grants WHERE credential_id = credentials.id)
      AND NOT EXISTS (SELECT 1 FROM couriers WHERE credential_id = credentials.id)
      AND NOT EXISTS (SELECT 1 FROM notices WHERE credential_id = credentials.id)`, id);
    // A surviving token-bound identity must not become an active unbound key.
    exec(`UPDATE credentials SET registration_token_id = NULL, revoked_at = COALESCE(revoked_at, ?)
          WHERE registration_token_id IN (${tokens})`, now, id);
    exec('DELETE FROM registration_tokens WHERE repository_id = ?', id);
    exec('DELETE FROM signed_control WHERE repository_id = ?', id);
    exec('DELETE FROM soak_capacity WHERE repository_id = ?', id);
    exec('DELETE FROM soak_positions WHERE repository_id = ?', id);
    exec('DELETE FROM sync_control_changes WHERE repository_id = ?', id);
    exec('DELETE FROM sync_fingerprints WHERE repository_id = ?', id);
    exec('DELETE FROM sync_keys WHERE repository_id = ?', id);
    exec('DELETE FROM sync_lapses WHERE repository_id = ?', id);
    exec('DELETE FROM sync_results WHERE repository_id = ?', id);
    exec('DELETE FROM sequences WHERE repository_id = ?', id);
    exec('DELETE FROM unblocked_dispatch WHERE repository_id = ?', id);
    exec('DELETE FROM usable_instances WHERE repository_id = ?', id);
    exec('DELETE FROM webhook_dispatch WHERE repository_id = ?', id);
    exec('DELETE FROM webhook_syncs WHERE repository_id = ?', id);
    exec('DELETE FROM repositories WHERE id = ?', id);
  });
}
