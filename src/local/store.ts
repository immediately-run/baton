// store.ts — `node:sqlite` as the core's Store (BATON_SPEC §3a R-BTN-55): synchronous like the
// Durable Object's SQLite, so no logic changes. Transactions nest as savepoints, as
// `transactionSync` does; rows come back as plain objects and blobs as ArrayBuffers, as the
// object returns them — an integer past 2^53 as the nearest number, as the object does, never
// a throw.
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Cursor, Row, SqlValue, Store } from '../core/ports';
import { statementKind } from '../core/stateVersion';

function cursor<T>(rows: T[], rowsWritten?: number): Cursor<T> & { rowsWritten?: number } {
  return {
    rowsWritten,
    [Symbol.iterator]: () => rows[Symbol.iterator](),
    toArray: () => rows,
    one: () => {
      if (rows.length !== 1) throw new Error(`expected exactly one row, got ${rows.length}`);
      return rows[0];
    },
  };
}

const toSqlite = (v: unknown) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v);
function fromSqlite(v: unknown): SqlValue {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
  return v as SqlValue;
}

export function sqliteStore(db: DatabaseSync): Store {
  const statements = new Map<string, StatementSync>();
  let depth = 0;
  // B-237: a write's row count, as the Durable Object's cursor reports `rowsWritten`, so the
  // state version (src/core/stateVersion.ts) moves only when a row changed.
  let changes: StatementSync | null = null;
  return {
    exec<T = Row>(query: string, ...params: unknown[]): Cursor<T> {
      let stmt = statements.get(query);
      if (!stmt) {
        stmt = db.prepare(query);
        // Integers read as bigint, so none past 2^53 throws; fromSqlite makes each a number.
        stmt.setReadBigInts(true);
        statements.set(query, stmt);
      }
      // Node 22 keeps a cached statement's old column count after a schema change.
      if (/^\s*(ALTER|CREATE|DROP)\b/i.test(query)) statements.clear();
      const rows = stmt.all(...(params.map(toSqlite) as never[])).map((r) => {
        const out: Row = {};
        for (const [k, v] of Object.entries(r)) out[k] = fromSqlite(v);
        return out as T;
      });
      if (!statementKind(query).write) return cursor(rows);
      changes ??= db.prepare('SELECT changes() AS n');
      return cursor(rows, Number((changes.get() as { n: number | bigint }).n));
    },
    script(sql: string): void {
      db.exec(sql);
    },
    transaction<T>(fn: () => T, options?: { outermost?: boolean }): T {
      if (options?.outermost && depth !== 0) throw new Error('an outermost transaction is required');
      const name = `baton_tx_${depth++}`;
      try {
        db.exec(`SAVEPOINT ${name}`);
        try {
          const out = fn();
          db.exec(`RELEASE ${name}`);
          return out;
        } catch (e) {
          db.exec(`ROLLBACK TO ${name}`);
          db.exec(`RELEASE ${name}`);
          throw e;
        }
      } finally {
        depth--;
      }
    },
  };
}

/**
 * A database at `path` (`:memory:` for a throwaway one), foreign keys enforced as on Cloudflare.
 * A file is held exclusively for the process's life: one Baton per database, as the Durable
 * Object is one instance, so a second start on the same file fails instead of serving beside
 * the first with its own queue (§3).
 */
export function openStore(path: string): { db: DatabaseSync; store: Store } {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') {
    try {
      db.exec('PRAGMA busy_timeout = 0');
      db.exec('PRAGMA locking_mode = EXCLUSIVE');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('BEGIN IMMEDIATE; COMMIT');
    } catch (e) {
      db.close();
      if (/locked|busy/i.test(String(e))) throw new Error(`--db ${path} is in use by another Baton`);
      throw e;
    }
  }
  return { db, store: sqliteStore(db) };
}
