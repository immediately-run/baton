import { MIGRATIONS } from '../../src/migrations';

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

export function seedLegacyQueueHealthRunners(sql: SqlStorage, now: number): void {
  sql.exec("UPDATE repositories SET cutover_at = 1 WHERE id = 'docs'");
  sql.exec("INSERT INTO credentials (id, hostname, allowed_capabilities, kind) VALUES ('fixture', 'host', '[]', 'runner')");
  sql.exec(`INSERT INTO runners (id, hostname, session_name, secret_hash, credential_id, harness, kind, lease_timeout_ms,
    settings_hash, first_seen_at, last_seen_at) VALUES
    (7, 'host', 'pure', 'pure', 'fixture', 'test', 'vm', 900000, '', 1, ?),
    (8, 'host', 'mixed', 'mixed', 'fixture', 'test', 'vm', 900000, '', 1, ?)`, now, now);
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
  sql.exec(`INSERT INTO arenas (id, github, default_branch, sync_workflow) VALUES ('needs', 'o/needs', 'main', 'sync.yml')`);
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
import type { Store } from '../../src/core/ports';

export const RUNNER_FAULT_TABLES = ['runner_fault_backoff', 'runner_fault_episodes', 'runner_fault_samples'] as const;

/** Rewind only the additive runner-fault migration, retaining the installed main schema — save
 *  0183's arena table names, which go back too (0157 names `repositories`). */
export function rewindRunnerFaultMigration(store: Store, migration: number) {
  for (const table of RUNNER_FAULT_TABLES) store.exec(`DROP TABLE ${table}`);
  rewindArenaTables(store);
  store.exec('ALTER TABLE repositories DROP COLUMN runner_faults');
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', migration);
}

/** Undo 0183 on the installed schema: the arena tables take their old names back and 0183 is
 *  pending again. A test that re-runs an older migration naming `repositories` calls this first,
 *  so the next migrate runs that migration and then 0183. */
export function rewindArenaTables(store: Pick<Store, 'exec'>) {
  store.exec('ALTER TABLE arenas RENAME TO repositories');
  store.exec('ALTER TABLE arena_owners RENAME TO repository_owners');
  store.exec('ALTER TABLE arena_policies RENAME TO repository_policies');
  store.exec('DELETE FROM _baton_migrations WHERE id = 183');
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

/** Seed the pre-0178 owner decisions on an already materialized board. */
export function seedLegacyOwnerConditions(sql: Pick<import('../../src/core/ports').Store, 'exec' | 'script'>): void {
  sql.script('DROP TABLE run_restarts; CREATE INDEX no_progress_decisions ON ticket_decisions(decision_id)');
  const seed = (ticket: string, id: string, options: object[]) => sql.exec(`INSERT INTO ticket_decisions
    (ticket_id, decision_id, leg, asks, source, options_json) VALUES (?, ?, '', 'owner', 'baton', ?)`, ticket, id, JSON.stringify(options));
  seed('docs:A', 'baton:no-progress', [{ id: 'grant', grants: { leg: 'implement', runs: 1 } }, { id: 'park' }]);
  seed('docs:B', 'implement-dependency-1', [{ id: 'depend', label: 'Add C to depends_on' }, { id: 'go-on', label: 'Go on without C' }, { id: 'park' }]);
  seed('docs:D', 'baton:no-progress', [{ id: 'retry' }, { id: 'park' }]);
  const facts = ['roadmap-pr', 'filed', '[]', 'implement', null, [],
    sql.exec("SELECT required_bars FROM arenas WHERE id = 'docs'").toArray(),
    [{ leg: 'implement', state: 'ready', waiting_on: null }], [], [], [], []];
  sql.exec("INSERT INTO suspension_samples (ticket_id, claim_id, state) VALUES ('docs:D', 2, ?)",
    JSON.stringify({ at: 1, facts: JSON.stringify(facts) }));
}

/** A database at 0182, before the arena names (B-358): the schema replayed to 0182, holding arena
 *  `docs` with one owner and its policy log. Returns how many policy versions `docs` has. */
export function seedPreArenaTables(sql: SqlStorage): number {
  sql.exec('PRAGMA foreign_keys = OFF');
  dropDerivedSchema(sql);
  for (const t of sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").toArray()) {
    sql.exec(`DROP TABLE "${(t as { name: string }).name}"`);
  }
  sql.exec('CREATE TABLE _baton_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const m of MIGRATIONS.filter(({ id }) => id < 183)) {
    sql.exec(m.sql);
    sql.exec('INSERT INTO _baton_migrations VALUES (?, 1)', m.id);
  }
  sql.exec('PRAGMA foreign_keys = ON');
  sql.exec("DELETE FROM repository_owners; DELETE FROM repositories WHERE id != 'docs'");
  sql.exec(`INSERT OR IGNORE INTO repositories (id, github, default_branch, sync_workflow) VALUES ('docs', 'fixture/docs', 'main', 'sync.yml')`);
  sql.exec(`INSERT INTO repository_owners (repository_id, fingerprint, public_key, added_by, added_at) VALUES ('docs', 'SHA256:o', 'ssh-ed25519 O', 'admin:x', 1)`);
  if (!sql.exec("SELECT 1 FROM repository_policies WHERE repository_id = 'docs'").toArray().length) {
    sql.exec(`INSERT INTO repository_policies (repository_id, version, policy_json, hash, previous_hash, changed_by, approver, preset, at)
              VALUES ('docs', 1, '{}', '${'a'.repeat(64)}', NULL, 'server', NULL, 'cooperative', 1)`);
  }
  return sql.exec("SELECT COUNT(*) AS n FROM repository_policies WHERE repository_id = 'docs'").one().n as number;
}

/** The two writes an append-only policy log refuses (R-BTN-188): a rewrite, then a delete. */
export const ARENA_POLICY_REWRITES = ["UPDATE arena_policies SET policy_json = '{}'", 'DELETE FROM arena_policies'] as const;
