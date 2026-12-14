// Named seeders for B-328's migration 0200 test (test/unit/migrations-0200.test.ts): rows that
// name `claims` and `messages` on a schema built to 0199, written with foreign keys on, and the
// session-claim row the rebuilt `claims` admits (R-BTN-372).

type Sql = Pick<SqlStorage, 'exec'>;

/** A runner holding one active claim and one completed one, with every kind of row that names a
 *  claim or a message: a leg, an event, a seat, a fault sample, a soak order, a reply. */
export function seedClaimsInUse(sql: Sql): void {
  sql.exec(`INSERT INTO repositories (id, github, default_branch, sync_workflow) VALUES ('docs', 'fixture/docs', 'main', '.github/workflows/baton-sync.yml')`);
  sql.exec(`INSERT INTO credentials (id, hostname, allowed_capabilities, kind) VALUES ('vm-a', 'vm-a', '[]', 'runner')`);
  sql.exec(`INSERT INTO runners (id, hostname, session_name, secret_hash, credential_id, kind, lease_timeout_ms, settings_hash, first_seen_at, last_seen_at)
            VALUES (7, 'vm-a', 's', 'h', 'vm-a', 'vm', 900000, '', 1, 1)`);
  sql.exec(`INSERT INTO claims (id, ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, ended_at, end_reason, ended_at_sha, station, leg, terminal_position)
            VALUES (11, 'docs:B-1', 7, 'req-11', 'abcdef', 'sha', 100, 'active', NULL, NULL, NULL, 'filed', 'implement', NULL),
                   (12, 'docs:B-2', 7, 'req-12', 'abcdee', 'sha', 50, 'completed', 90, 'done', 'end', 'merged', NULL, 'merged')`);
  sql.exec(`INSERT INTO claim_legs (claim_id, seq, run_id, leg, from_station, started_at, started_observation) VALUES (11, 1, 'r_1', 'implement', 'filed', 100, 1)`);
  sql.exec(`INSERT INTO events (at, kind, ticket_id, claim_id, actor) VALUES (100, 'claimed', 'docs:B-1', 11, 'runner:7')`);
  sql.exec(`INSERT INTO claim_seats (claim_id, capability) VALUES (11, 'inference:codegen-implement')`);
  sql.exec(`INSERT INTO runner_fault_samples (claim_id, repository_id, credential_id, ticket_id, ended_at, reason) VALUES (12, 'docs', 'vm-a', 'docs:B-2', 90, 'done')`);
  sql.exec(`INSERT INTO soak_claim_order (claim_id, position, skipped_json, overridden) VALUES (11, 1, '[]', 0)`);
  sql.exec(`INSERT INTO messages (id, kind, from_principal, to_runner_id, sent_at, status) VALUES (1, 'status_request', 'owner:o', 7, 100, 'delivered')`);
  sql.exec(`INSERT INTO messages (id, kind, from_runner_id, to_runner_id, in_reply_to, sent_at, status) VALUES (2, 'status_report', 7, 7, 1, 101, 'pending')`);
}

/** An active claim with no runner: `person` set, as a session claim is, or not (which the
 *  rebuilt table's CHECK refuses). */
export function insertRunnerlessClaim(sql: Sql, id: number, ticket: string, person: string | null): void {
  sql.exec(`INSERT INTO claims (id, ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, person, lease_timeout_ms, renewed_at)
            VALUES (?, ?, NULL, ?, 'abcded', 'sha', 200, 'active', ?, ?, ?)`, id, ticket, `req-${id}`, person, person == null ? null : 900000, person == null ? null : 200);
}
