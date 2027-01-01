import { MIGRATIONS } from '../../src/migrations';
import { DIBBER_VERSIONS_MIGRATION } from '../../src/core/instanceSettings';
import { CLEAR_HELD_POSITIONS_MIGRATION } from '../../src/core/heldPosition';
import { STATION_WAITS_MIGRATION } from '../../src/core/stationWaits';
import type { Store } from '../../src/core/ports';

/** Undo 0224 before rebuilding ticket_blocks or testing the initial queue observations. */
export function rewindStationWaits(store: Store) {
  const migration = MIGRATIONS.find(m => m.id === STATION_WAITS_MIGRATION)!;
  for (const [, name] of migration.sql.matchAll(/CREATE TRIGGER (wait_\w+)/g)) store.exec(`DROP TRIGGER ${name}`);
  store.exec('DROP TABLE station_wait_changes');
  store.exec('DROP TABLE station_waits');
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', STATION_WAITS_MIGRATION);
}

// Rewinding a migrated database must remove views and cross-table triggers before their
// source tables. SQLite otherwise keeps an invalid view while older ALTER TABLEs run.
export function dropDerivedSchema(sql: SqlStorage): void {
  const objects = sql.exec("SELECT type, name FROM sqlite_master WHERE type IN ('view', 'trigger')").toArray() as { type: string; name: string }[];
  for (const o of objects) sql.exec(`DROP ${o.type.toUpperCase()} "${o.name.replaceAll('"', '""')}"`);
}

export const TIER_DROP_FORGE_REPO = 'fixture/tier-drop';

/** Rebuild the pre-outside-needs schema, including the soak migrations already on main. */
export function rewindOutsideNeeds(sql: SqlStorage): void {
  sql.exec('PRAGMA foreign_keys = OFF');
  dropDerivedSchema(sql);
  for (const o of sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").toArray()) sql.exec(`DROP TABLE "${o.name}"`);
  sql.exec('CREATE TABLE _baton_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  // Replay the base schema in registry order, not numerical order.
  for (const m of MIGRATIONS.filter(({ id }) => id <= 155)) {
    sql.exec(m.sql);
    sql.exec('INSERT INTO _baton_migrations VALUES (?, 1)', m.id);
  }
}

export function seedSoakPosition(sql: SqlStorage): void {
  sql.exec('INSERT INTO soak_positions (repository_id, at) VALUES (?, ?)', 'docs', 10);
}

export function rewindResourceRetirement(sql: SqlStorage): void {
  rewindOutsideNeeds(sql);
  for (const m of MIGRATIONS.filter(({ id }) => id > 155 && id < 170)) {
    sql.exec(m.sql);
    sql.exec('INSERT INTO _baton_migrations VALUES (?, 1)', m.id);
  }
  sql.exec('PRAGMA foreign_keys = ON');
}

/** S-BTN-338: old queue notices and refusal counts in a cut-over arena. */
export function seedLegacyQueueHealth(sql: SqlStorage, now: number): void {
  sql.exec("UPDATE repositories SET cutover_at = 1 WHERE id = 'docs'");
  sql.exec("INSERT INTO credentials (id, hostname, allowed_capabilities, kind) VALUES ('fixture', 'host', '[]', 'runner')");
  sql.exec(`INSERT INTO runners (id, hostname, session_name, secret_hash, credential_id, harness, kind, lease_timeout_ms,
    settings_hash, first_seen_at, last_seen_at) VALUES
    (7, 'host', 'pure', 'pure', 'fixture', 'test', 'vm', 900000, '', 1, ?),
    (8, 'host', 'mixed', 'mixed', 'fixture', 'test', 'vm', 900000, '', 1, ?)`, now, now);
  sql.exec(`INSERT INTO queue_refusals VALUES
    ('docs', 'docs:A', 'implement', 1, 7, 'resource', 1),
    ('docs', 'docs:B', 'implement', 1, 8, 'resource', 1),
    ('docs', 'docs:B', 'implement', 1, 8, 'blocked', 2)`);
  sql.exec(`INSERT INTO runner_starvation VALUES (7, 'docs', 1, 'resource', 1)`);
  sql.exec(`INSERT INTO conditions (repository_id, type, ticket_id, leg, disposition, raised_at, detail_json) VALUES
    ('docs', 'baton.unclaimable', 'docs:A', 'implement', 'notify', 1, '{"codes":[{"code":"resource","count":1}]}'),
    ('docs', 'baton.unclaimable', 'docs:B', 'implement', 'notify', 1, '{"codes":[{"code":"resource","count":1},{"code":"blocked","count":2}]}'),
    ('docs', 'baton.no-runner', NULL, NULL, 'notify', 1, NULL),
    ('docs', 'baton.runner-starved', NULL, NULL, 'notify', 1, NULL),
    ('docs', 'baton.capability-missing', 'docs:C', 'implement', 'notify', 1, NULL),
    ('docs', 'baton.other', NULL, NULL, 'notify', 1, NULL)`);
}

/** S-BTN-91: legacy resource blocks alone, with a matching ticket block, and with an off-leg block. */
export function seedLegacyResourceBlocks(sql: SqlStorage): void {
  sql.exec(`INSERT OR IGNORE INTO repositories (id, github, default_branch, sync_workflow) VALUES ('docs', 'fixture/migration', 'main', 'sync.yml')`);
  for (const id of ['A', 'B', 'C']) {
    const ticket = `docs:${id}`;
    sql.exec(`INSERT INTO tickets (id, repository_id, local_id, path, title, status, node, queue, tags, requires_clause, depends_on, blocked_by, repos, snapshot_sha, row_hash, course_id, blocked_since)
      VALUES (?, 'docs', ?, ?, ?, '', '', '', '[]', 'none', '[]', '[]', '[]', '', '', 'roadmap-pr', 10)`, ticket, id, `tickets/${id}.md`, id);
    sql.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
      VALUES (?, 'filed', '[]', 0, 1, 'implement', 'course', '', 1)`, ticket);
    sql.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, 'implement', 'ready', 1)`, ticket);
    sql.exec(`INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since)
      VALUES ('docs', ?, 'implement', 'resource', 'quota:model', 10)`, ticket);
  }
  sql.exec(`INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since) VALUES
    ('docs', 'docs:B', '', 'ticket', 'docs:A', 20), ('docs', 'docs:C', 'review', 'ticket', 'docs:A', 30)`);
}

/** Clear the repository and credentials seeded by historical migrations. */
export function clearImportTarget(sql: SqlStorage): void {
  sql.exec("DELETE FROM repository_owners; DELETE FROM repositories; DELETE FROM credentials WHERE kind != 'legacy'");
}

/** An imported acknowledgement still waiting for the first ticket sync. */
export function seedPendingPersonNeed(sql: SqlStorage, text: string) {
  const row = { ticket_id: 'needs:A', idx: 1, text };
  sql.exec(`INSERT INTO repositories (id, github, default_branch, sync_workflow) VALUES ('needs', 'o/needs', 'main', 'sync.yml')`);
  sql.exec(`INSERT INTO pending_owner_state (repository_id, ticket_id, kind, key, row_json) VALUES ('needs', ?, 'need', '1', ?)`, row.ticket_id, JSON.stringify(row));
  return row;
}

/** A deployed, capped runner and a board whose raw parents form a cycle, before 0142. */
export function seedPreTierDropBoard(sql: SqlStorage, { fingerprint, publicKey, secretHash, at, oldHead, aHash, bHash, author }: {
  fingerprint: string; publicKey: string; secretHash: string; at: number; oldHead: string; aHash: string; bHash: string; author: string;
}): void {
  sql.exec(`INSERT INTO repositories (id, github, default_branch, sync_workflow, cutover_at, web_base, ci_identity)
    VALUES ('docs', ?, 'main', '.github/workflows/baton-sync.yml', 1, ?, '{"kind":"github-actions"}')`, TIER_DROP_FORGE_REPO, `https://github.com/${TIER_DROP_FORGE_REPO}`);
  sql.exec('INSERT INTO board_head (repository_id, sha) VALUES (?, ?)', 'docs', oldHead);
  sql.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind, public_key) VALUES (?, 'host', '["agent-venue"]', 'runner', ?)`, fingerprint, publicKey);
  sql.exec(`INSERT INTO runner_grants (credential_id, repository_id, capabilities, max_tier, granted_by, granted_at) VALUES (?, 'docs', '["agent-venue"]', 1, 'owner:k', 1)`, fingerprint);
  sql.exec(`INSERT INTO runners (id, hostname, session_name, secret_hash, credential_id, harness, kind, tier_ceiling, tier_ceilings, lease_timeout_ms, settings_hash, first_seen_at, last_seen_at)
      VALUES (7, 'host', 's', ?, ?, 'opencode', 'vm', 'critical', '{"docs":"critical"}', 900000, '', ?, ?)`, secretHash, fingerprint, at, at);
  sql.exec(`INSERT INTO tickets (id, repository_id, local_id, path, title, status, node, queue, tags, requires_clause, depends_on, blocked_by, repos, snapshot_sha, row_hash, tier, tier_position, course_id, rank, key, last_written_by)
      VALUES ('docs:A', 'docs', 'A', 'tickets/A.md', 'A', '', '', '', '[]', 'none', '[]', '[]', ?, ?, ?, 'critical', 2, 'roadmap-pr', 4, 'tickets/A.md', ?)`, JSON.stringify([TIER_DROP_FORGE_REPO]), oldHead, aHash, author);
  sql.exec(`INSERT INTO tickets (id, repository_id, local_id, path, title, status, node, queue, tags, requires_clause, depends_on, blocked_by, repos, snapshot_sha, row_hash, tier, tier_position, course_id, rank, key, last_written_by)
      VALUES ('docs:B', 'docs', 'B', 'tickets/B.md', 'B', '', '', '', '[]', 'none', '[]', '[]', ?, ?, ?, 'routine', 0, 'roadmap-pr', 5, 'tickets/B.md', ?)`, JSON.stringify([TIER_DROP_FORGE_REPO]), oldHead, bHash, author);
  sql.exec(`
    INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
      VALUES ('docs:A', 'filed', '[]', 0, 1, 'implement', 'course', '', 1);
    INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES ('docs:A', 'implement', 'ready', 1);`);
}

export function setTierDropRank(sql: SqlStorage, rank: number): void {
  sql.exec("UPDATE tickets SET rank = ? WHERE id = 'docs:A'", rank);
}

export function setTierDropReady(sql: SqlStorage, state: 'ready' | 'waiting'): void {
  sql.exec("UPDATE ticket_next_legs SET state = ? WHERE ticket_id = 'docs:A'", state);
}
/** Restore pre-0214 state without changing the grants or edges that cause the notice. */
export function rewindDependencyNoticeMigration(store: Store): void {
  store.transaction(() => {
    store.exec("DELETE FROM conditions WHERE type = 'baton.dependency-unconsented'");
    store.exec('DELETE FROM _baton_migrations WHERE id = 214');
  });
}

export const RUNNER_FAULT_TABLES = ['runner_fault_backoff', 'runner_fault_episodes', 'runner_fault_samples'] as const;

/** Rewind only the additive runner-fault migration, retaining the installed main schema. */
export function rewindRunnerFaultMigration(store: Store, migration: number) {
  for (const table of RUNNER_FAULT_TABLES) store.exec(`DROP TABLE ${table}`);
  store.exec('ALTER TABLE repositories DROP COLUMN runner_faults');
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', migration);
}

/** Rewind B-329's 0201 and B-328's 0200 additions, so an export reports the schema before them.
 *  0201 is undone in full: the view, its triggers and the `operator_legs_json` column. 0200's
 *  rebuilt `claims` and `messages` keep their relaxed columns, which SQLite cannot put back
 *  without another rebuild; its indexes and setting go, and re-running it rebuilds the two
 *  tables again from the columns it names. For a database with no session claim. */
export function rewindSessionClaimMigrations(store: Store): void {
  store.exec('DROP TRIGGER ready_requirements_operator_legs');
  store.exec('DROP TRIGGER ready_requirements_leg');
  store.exec('DROP TRIGGER ready_requirements_insert');
  store.exec('DROP VIEW ready_ticket_requirements');
  store.exec(`CREATE VIEW ready_ticket_requirements AS
    SELECT ticket_id, json_group_array(name ORDER BY name) AS required_caps FROM ticket_requires GROUP BY ticket_id`);
  store.exec(`CREATE TRIGGER ready_requirements_insert AFTER INSERT ON ticket_requires BEGIN
    UPDATE ready_tickets SET required_caps = (SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = NEW.ticket_id)
    WHERE ticket_id = NEW.ticket_id;
  END`);
  store.exec('ALTER TABLE courses DROP COLUMN operator_legs_json');
  store.exec('DROP INDEX claims_active_by_person');
  store.exec('DROP INDEX claims_session_lease');
  store.exec('DROP INDEX messages_to_claim');
  store.exec("DELETE FROM baton_settings WHERE key = 'session_writer_at'");
  store.exec('DELETE FROM _baton_migrations WHERE id IN (200, 201)');
}

/** Rewind B-597's derived policy projections (0199), which apply after 0195. */
export function rewindPolicyProjectionMigration(store: Store): void {
  store.exec('DROP INDEX repository_policies_with_floors');
  store.exec('DROP TABLE policy_projections');
  store.exec('DELETE FROM _baton_migrations WHERE id = 199');
}

/** S-BTN-305: restore standing listing causes on a board before migration 0198. */
export function seedLegacyListingConditions(store: Store): void {
  store.transaction(() => {
    store.exec('DROP VIEW course_changed_waits');
    store.exec('DELETE FROM _baton_migrations WHERE id = 198');
    store.exec(`INSERT INTO course_refusals (repository_id, course_id, version, snapshot_sha, refused_at, violations)
      VALUES ('docs', 'roadmap-pr', 9, 'refused', 10, '[]')`);
    store.exec("UPDATE leg_queues SET depth = 2, max_queue = 1 WHERE repository_id = 'docs' AND leg = 'implement'");
    store.exec("UPDATE ticket_next_legs SET state = 'waiting', waiting_on = 'course-changed', waiting_since = 20 WHERE ticket_id = 'docs:A'");
  });
}

/** Restore a pre-B-568 board with an arena's legacy retry list, before listing conditions. */
export function seedLegacyArenaRetry(store: Store, repository: string, policy: { backoff_ms: number[]; max_failed: number }): void {
  store.transaction(() => {
    store.exec('DROP VIEW course_changed_waits');
    store.exec('DROP INDEX tickets_leg_needs');
    store.exec('ALTER TABLE tickets DROP COLUMN leg_needs_from');
    store.exec('DELETE FROM _baton_migrations WHERE id IN (195, 196, 198)');
    store.exec('UPDATE repositories SET retry = ? WHERE id = ?', JSON.stringify(policy), repository);
  });
}

/** Rewind B-635 without removing the stored held positions. */
export function rewindClearHeldPositionsMigration(store: Store): void {
  store.exec('DROP TRIGGER IF EXISTS prune_cleared_held_position');
  store.exec('DROP TRIGGER IF EXISTS clear_deleted_held_position');
  store.exec('DROP TRIGGER IF EXISTS clear_inserted_held_position');
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', CLEAR_HELD_POSITIONS_MIGRATION);
}

/** Remove the course flow and metrics additions for a pre-service-arrival export. */
export function rewindCourseFlowAndMetrics(store: Store): void {
  store.exec('DROP INDEX recovery_pauses');
  store.exec('DROP INDEX recovery_ends');
  store.exec('ALTER TABLE ticket_work_heads DROP COLUMN recovery');
  store.exec('ALTER TABLE leg_queues DROP COLUMN last_departure');
  store.exec('DELETE FROM _baton_migrations WHERE id = 221');
  for (const { name } of store.exec<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'flow_*'",
  ).toArray()) store.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
  for (const index of ['history_conditions_at', 'history_routes', 'course_finishes', 'claims_assigned', 'tickets_flow']) {
    store.exec(`DROP INDEX ${index}`);
  }
  for (const table of ['queue_hours', 'station_pressure', 'course_intake']) store.exec(`DROP TABLE ${table}`);
  store.exec('ALTER TABLE ticket_stations DROP COLUMN admitted');
  store.exec('ALTER TABLE claims DROP COLUMN slot_leg');
  store.exec('DELETE FROM _baton_migrations WHERE id IN (217, 218)');
}

/** Rewind B-38's held positions (0206): the trigger first, then its three columns. */
export function rewindHeldPositionsMigration(store: Store): void {
  rewindClearHeldPositionsMigration(store);
  store.exec('DROP TRIGGER clear_held_position');
  store.exec('ALTER TABLE ticket_overrides DROP COLUMN override_kind');
  store.exec('ALTER TABLE ticket_overrides DROP COLUMN route_station');
  store.exec('ALTER TABLE ticket_overrides DROP COLUMN route_leg');
  store.exec('DELETE FROM _baton_migrations WHERE id = 206');
}

/** Restore the row shape and migration stamp from before Dibber compatibility. */
export function rewindDibberVersionsMigration(store: Store): void {
  store.transaction(() => {
    store.exec('DROP TABLE external_tickets');
    store.exec('DROP VIEW ready_ticket_source');
    store.exec(MIGRATIONS.find(m => m.id === 178)!.sql.match(/CREATE VIEW ready_ticket_source AS[^;]+/)![0]);
    store.exec('DELETE FROM _baton_migrations WHERE id = 225');
    store.exec('ALTER TABLE instance_settings DROP COLUMN recommended_dibber');
    store.exec('ALTER TABLE board_head DROP COLUMN source_dibber');
    store.exec('DELETE FROM _baton_migrations WHERE id = ?', DIBBER_VERSIONS_MIGRATION);
  });
}

/** Restore the actual pre-B-568 schema for the owner-state version check. */
export function rewindToLegacyArenaRetry(store: Store, repository: string, policy: { backoff_ms: number[]; max_failed: number }): void {
  store.transaction(() => {
    // MAX(id) must describe the old schema, so undo the later migrations too.
    rewindHeldPositionsMigration(store);
    // 0205 (B-69): restore the column as 0061_runners.sql added it.
    store.exec('ALTER TABLE runners ADD COLUMN legacy_names_at INTEGER');
    store.exec('DELETE FROM _baton_migrations WHERE id = 205');
    for (const { name } of store.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'urgency_*'",
    ).toArray()) store.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
    store.exec('DROP TABLE inherited_urgency_queue');
    store.exec('DROP TABLE inherited_urgency');
    store.exec('DROP INDEX ready_tickets_max_rank');
    store.exec('ALTER TABLE ticket_overrides DROP COLUMN hold_since');
    store.exec('DELETE FROM _baton_migrations WHERE id = 204');
    store.exec('ALTER TABLE ticket_questions DROP COLUMN pending_value_ref');
    store.exec('DELETE FROM _baton_migrations WHERE id = 203');
    rewindSessionClaimMigrations(store);
    rewindPolicyProjectionMigration(store);
    seedLegacyArenaRetry(store, repository, policy);
  });
}

/** Represent a pre-0167 board with a flagged live claim and each old source. */
export function seedRegressionState(sql: Pick<Store, 'exec'>): void {
  sql.exec('ALTER TABLE ticket_stations DROP COLUMN implied_station');
  sql.exec("UPDATE claims SET regressed_since = 2 WHERE ticket_id = 'docs:A'");
  for (const [id, source] of [['A', 'marker'], ['B', 'inferred'], ['C', 'baton']]) {
    sql.exec('UPDATE ticket_stations SET next_source = ? WHERE ticket_id = ?', source, `docs:${id}`);
  }
}

export function seedRetryDecisionMigration(sql: Pick<Store, 'exec'>): void {
  sql.exec(`INSERT INTO ticket_decisions (ticket_id, decision_id, asks, source) VALUES
    ('docs:A', 'baton:retries', 'owner', 'baton'), ('docs:A', 'legacy', 'owner', 'sync')`);
}

/** Restore the legacy position rows that migration 0194 compares with claim history. */
export function seedLegacyPositionComparison(sql: Pick<Store, 'exec'>, prefix: string, arrived: string): void {
  sql.exec(`UPDATE ticket_stations SET station = 'pr-open', path = ?, path_len = 1,
    next_leg = 'review', next_source = 'course', changed_at = CASE WHEN ticket_id = 'docs:Run' THEN 25 ELSE 35 END
    WHERE ticket_id IN ('docs:Row', 'docs:Run', 'docs:End')`, prefix);
  sql.exec(`UPDATE ticket_stations SET station = 'reviewed', path = ?, path_len = 2, next_leg = 'fix' WHERE ticket_id = 'docs:Queue'`, arrived);
  sql.exec("DELETE FROM ticket_stations WHERE ticket_id = 'docs:Missing'");
  sql.exec("DELETE FROM ticket_next_legs WHERE ticket_id = 'docs:Missing'");
  sql.exec('UPDATE claims SET regressed_since = 20');
}

/** Seed the pre-0178 owner decisions on an already materialized board. */
export function seedLegacyOwnerConditions(sql: Pick<import('../../src/core/ports').Store, 'exec' | 'script'>): void {
  sql.script('CREATE INDEX no_progress_decisions ON ticket_decisions(decision_id)');
  const seed = (ticket: string, id: string, options: object[]) => sql.exec(`INSERT INTO ticket_decisions
    (ticket_id, decision_id, leg, asks, source, options_json) VALUES (?, ?, '', 'owner', 'baton', ?)`, ticket, id, JSON.stringify(options));
  seed('docs:A', 'baton:no-progress', [{ id: 'grant', grants: { leg: 'implement', runs: 1 } }, { id: 'park' }]);
  seed('docs:B', 'implement-dependency-1', [{ id: 'depend', label: 'Add C to depends_on' }, { id: 'go-on', label: 'Go on without C' }, { id: 'park' }]);
  seed('docs:D', 'baton:no-progress', [{ id: 'retry' }, { id: 'park' }]);
  const facts = ['roadmap-pr', 'filed', '[]', 'implement', null, [],
    sql.exec("SELECT required_bars FROM repositories WHERE id = 'docs'").toArray(),
    [{ leg: 'implement', state: 'ready', waiting_on: null }], [], [], [], []];
  sql.exec("INSERT INTO suspension_samples (ticket_id, claim_id, state) VALUES ('docs:D', 2, ?)",
    JSON.stringify({ at: 1, facts: JSON.stringify(facts) }));
}
