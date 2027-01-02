import type { DatabaseSync } from 'node:sqlite';
import type { ConditionalOperation, DeploymentJournal } from './contract';

/** Local reference journal. The host owns the database and must share the same journal on takeover. */
export function sqliteDeploymentJournal(db: DatabaseSync): DeploymentJournal {
  db.exec('CREATE TABLE IF NOT EXISTS delivery_intents (id TEXT PRIMARY KEY, intent TEXT NOT NULL) STRICT');
  const select = db.prepare('SELECT intent FROM delivery_intents WHERE id = ?');
  const insert = db.prepare('INSERT INTO delivery_intents VALUES (?, ?) ON CONFLICT(id) DO NOTHING');
  const read = (id: string): ConditionalOperation | null => {
    const row = select.get(id);
    return row ? JSON.parse(String(row.intent)) as ConditionalOperation : null;
  };
  return {
    async read(id) { return read(id); },
    async pin(operation) {
      const { operationId } = operation;
      const intent = JSON.stringify(operation);
      // A nested BEGIN fails without touching the caller's transaction.
      db.exec('BEGIN IMMEDIATE');
      try {
        insert.run(operationId, intent);
        const pinned = read(operationId);
        if (!pinned) throw new Error('deployment journal lost pinned intent');
        db.exec('COMMIT');
        return pinned;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
