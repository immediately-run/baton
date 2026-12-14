// B-328's migration 0200 (BATON_SPEC §9 R-BTN-372, S-BTN-414's storage) on a database with claims
// and messages in use. It rebuilds `claims` and `messages` while foreign-key checks are deferred,
// as 0061 rebuilds `credentials` (docs/lessons.mdx, 2026-11-21): a DROP of a parent that live rows
// name counts each of them as a deferred violation, and only inserting the parent rows back into a
// table that has the parent's name from its CREATE takes those counts off. A RENAME of a scratch
// table into place would fail the commit, and a failed commit on a Durable Object resets it with
// the migration unapplied. The DROP's implicit delete also cascades to the tables that name a
// claim `ON DELETE CASCADE`, whose rows the migration sets aside and restores.
//
// Three requests, as production runs them: the rewind to 0199 (foreign keys off), then the
// migrations from 0200 as `BatonCore.migrate` applies them with foreign keys on, each in its own
// `transactionSync`, then a read that sees only what that commit kept. The read also checks that
// every index and trigger the two tables had before the rebuild stands again as it was.
import { describe, it, expect } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { dropDerivedSchema } from '../lib/migrationRewind';
import { MIGRATIONS } from '../../src/migrations';

type Rows = Record<string, unknown>[];
type Shape = { objects: { type: string; name: string; tbl_name: string; sql: string }[]; columns: Record<string, string[]> };

const REBUILT = ['claims', 'messages'];

function shape(sql: SqlStorage): Shape {
  const objects = sql.exec(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND sql IS NOT NULL
    AND tbl_name IN ('claims', 'messages') ORDER BY rowid`).toArray() as Shape['objects'];
  const columns = Object.fromEntries(REBUILT.map((t) => [t, (sql.exec(`SELECT name FROM pragma_table_info('${t}')`).toArray() as { name: string }[]).map((c) => c.name)]));
  return { objects, columns };
}

describe('migration 0200 (B-328): the session-claim rebuild on a database with claims in use', () => {
  it('commits with legs, events, seats, fault samples and replies naming the rows, every row, reference and index kept', async () => {
    const stub = env.BATON.get(env.BATON.idFromName('migrations-0200'));
    let before: Shape | null = null;
    await runInDurableObject(stub, (_o: unknown, state: DurableObjectState) => {
      const sql = state.storage.sql;
      sql.exec('PRAGMA foreign_keys = OFF');
      dropDerivedSchema(sql);
      const tables = sql.exec("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND type = 'table'").toArray() as { name: string }[];
      for (const t of tables) sql.exec(`DROP TABLE IF EXISTS "${t.name}"`);
      for (const m of MIGRATIONS.filter((x) => x.id < 200)) sql.exec(m.sql);
      before = shape(sql);
    });

    await runInDurableObject(stub, (_o: unknown, state: DurableObjectState) => {
      const sql = state.storage.sql;
      sql.exec('PRAGMA foreign_keys = ON');
      expect(sql.exec('PRAGMA foreign_keys').toArray()).toEqual([{ foreign_keys: 1 }]);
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
      const store = { exec: (q: string, ...p: unknown[]) => sql.exec(q, ...p) } as never;
      for (const m of MIGRATIONS.filter((x) => x.id >= 200)) {
        state.storage.transactionSync(() => {
          if (m.first) m.backfill?.(store, () => new Uint8Array(10), () => 5000);
          sql.exec(m.sql);
          if (!m.first) m.backfill?.(store, () => new Uint8Array(10), () => 5000);
        });
      }
    });

    await runInDurableObject(stub, (_o: unknown, state: DurableObjectState) => {
      const sql = state.storage.sql;
      const all = (q: string) => sql.exec(q).toArray() as Rows;
      expect(all('SELECT id, runner_id, status, terminal_position, person FROM claims ORDER BY id')).toEqual([
        { id: 11, runner_id: 7, status: 'active', terminal_position: null, person: null },
        { id: 12, runner_id: 7, status: 'completed', terminal_position: 'merged', person: null },
      ]);
      expect(all('SELECT claim_id, run_id FROM claim_legs')).toEqual([{ claim_id: 11, run_id: 'r_1' }]);
      expect(all('SELECT claim_id FROM events')).toEqual([{ claim_id: 11 }]);
      expect(all('SELECT claim_id FROM claim_seats')).toEqual([{ claim_id: 11 }]);
      // The two `ON DELETE CASCADE` children survive the DROP's implicit delete.
      expect(all('SELECT claim_id, reason FROM runner_fault_samples')).toEqual([{ claim_id: 12, reason: 'done' }]);
      expect(all('SELECT claim_id, position FROM soak_claim_order')).toEqual([{ claim_id: 11, position: 1 }]);
      expect(all('SELECT id, in_reply_to, to_runner_id, to_claim_id FROM messages ORDER BY id')).toEqual([
        { id: 1, in_reply_to: null, to_runner_id: 7, to_claim_id: null },
        { id: 2, in_reply_to: 1, to_runner_id: 7, to_claim_id: null },
      ]);
      expect(all('PRAGMA foreign_key_check')).toEqual([]);
      // No scratch table is left, and nothing names one.
      expect(all(`SELECT name FROM sqlite_master WHERE name LIKE '%_0200' OR sql LIKE '%_0200%'`)).toEqual([]);
      // Every index and trigger on the two tables stands again as it stood, and no column is lost.
      const after = shape(sql);
      const kept = new Map(after.objects.map((o) => [`${o.type} ${o.name}`, o.sql]));
      for (const o of before!.objects) expect(kept.get(`${o.type} ${o.name}`), `${o.type} ${o.name}`).toBe(o.sql);
      // …in the order they were created, which breaks the planner's ties between indexes when it
      // has no statistics (S-BTN-243's cold claim read the claims table without it).
      const old = new Set(before!.objects.map((o) => o.name));
      const order = (s: Shape, t: string) => s.objects.filter((o) => o.tbl_name === t && old.has(o.name)).map((o) => o.name);
      for (const t of REBUILT) expect(order(after, t), t).toEqual(order(before!, t));
      for (const t of REBUILT) expect(after.columns[t]).toEqual(expect.arrayContaining(before!.columns[t]));
      expect(after.columns.claims).toEqual(expect.arrayContaining(['person', 'lease_timeout_ms', 'renewed_at']));
      expect(after.columns.messages).toContain('to_claim_id');
      // R-BTN-372: a session claim holds without a runner; a runner's claim still names one.
      sql.exec(`INSERT INTO claims (id, ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, person, lease_timeout_ms, renewed_at)
                VALUES (13, 'docs:B-3', NULL, 'req-13', 'abcded', 'sha', 200, 'active', 'SHA256:person', 900000, 200)`);
      expect(() => sql.exec(`INSERT INTO claims (id, ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status)
                VALUES (14, 'docs:B-4', NULL, 'req-14', 'abcdec', 'sha', 200, 'active')`)).toThrow(/CHECK/);
    });
  });
});
