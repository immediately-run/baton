import assert from 'node:assert/strict';
import { closeSync, openSync, readSync, writeSync } from 'node:fs';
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

/** Change a fixture key only in the single-row retry index, leaving the table intact. */
export function corruptMailboxRetryIndex(path, key) {
  const { pageSize, root } = withMailboxDatabase(path, (db) => ({
    pageSize: db.prepare('PRAGMA page_size').get().page_size,
    root: db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'sqlite_autoindex_message_1'").get().rootpage,
  }));
  const offset = (root - 1) * pageSize;
  const page = Buffer.alloc(pageSize);
  const fd = openSync(path, 'r+');
  try {
    assert.equal(readSync(fd, page, 0, pageSize, offset), pageSize);
    assert.equal(page[0], 0x0a); // Index leaf page, not the message table.
    const bytes = Buffer.from(key, 'ascii');
    const match = page.indexOf(bytes);
    assert.ok(match >= 0 && page.lastIndexOf(bytes) === match);
    page[match] ^= 1;
    assert.equal(writeSync(fd, page, match, 1, offset + match), 1);
  } finally { closeSync(fd); }
  withMailboxDatabase(path, (db) => {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.match(db.prepare('PRAGMA integrity_check(1)').get().integrity_check, /missing from index/);
  });
}
