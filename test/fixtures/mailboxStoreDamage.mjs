import { DatabaseSync } from 'node:sqlite';

function withMailboxDatabase(path, run) {
  const db = new DatabaseSync(path);
  try { return run(db); } finally { db.close(); }
}

/** Remove a committed record without updating the mailbox's recorded tail. */
export function removeMailboxMessage(path, position) {
  withMailboxDatabase(path, (db) => db.prepare('DELETE FROM message WHERE position = ?').run(position));
}

export function corruptMailboxMessageText(path, position) {
  withMailboxDatabase(path, (db) => db.prepare("UPDATE message SET text = x'ff' WHERE position = ?").run(position));
}
