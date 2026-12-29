import { closeSync, fsyncSync, lstatSync, openSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { applicationId, schema, schemaVersion } from './schema.mjs';

const token = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[^!-~]/.test(value);
const natural = (value) => Number.isSafeInteger(value) && value >= 0;
const limitNames = ['maxTextBytes', 'maxRecords', 'maxStoredBytes', 'maxPrincipalRecords',
  'maxPrincipalBytes', 'maxPageRecords', 'maxPageBytes'];
const recordOverhead = 64;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const charge = (author, key, text) => recordOverhead + author.length + key.length + text.byteLength;
const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value));

export class MailboxStoreError extends Error {
  constructor(code) {
    super(`mailbox store: ${code}`);
    this.code = code;
  }
}

function require(condition, code = 'unavailable') {
  if (!condition) throw new MailboxStoreError(code);
}

// SQLite and filesystem errors can contain private paths or values. Do not pass them to callers.
function storeOperation(run) {
  try { return run(); }
  catch (error) {
    if (error instanceof MailboxStoreError) throw error;
    throw new MailboxStoreError('unavailable');
  }
}

function configuration(options) {
  const { mailbox, expiresAt, limits } = options ?? {};
  const bounds = Object.fromEntries(limitNames.map((name) => [name, limits?.[name]]));
  require(token(mailbox) && natural(expiresAt) && expiresAt > 0
    && Object.values(bounds).every((n) => natural(n) && n > 0)
    // JSON can expand a single control byte into six bytes, plus record and page metadata.
    && bounds.maxTextBytes <= Math.floor((bounds.maxPageBytes - 384) / 6), 'invalid');
  return { mailbox, expiresAt, bounds, encodedLimits: JSON.stringify(bounds) };
}

function serviceConfiguration(options) {
  const config = configuration(options);
  const { now } = options;
  require(typeof now === 'function', 'invalid');
  function clock() {
    const at = now();
    require(natural(at));
    return at;
  }
  return { ...config, clock };
}

function privateFile(path) {
  const stat = lstatSync(path, { bigint: true });
  require(stat.isFile() && (stat.mode & 0o077n) === 0n && stat.nlink === 1n);
  return stat;
}

function connect(path) {
  // mode=rw is SQLite's no-create mode, even if the file disappears after our stat.
  const db = new DatabaseSync(`${pathToFileURL(path).href}?mode=rw`);
  try {
    db.exec('PRAGMA busy_timeout = 250; PRAGMA synchronous = EXTRA; PRAGMA secure_delete = ON');
    require(db.prepare('PRAGMA journal_mode').get().journal_mode === 'delete');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function connectExisting(path) {
  const file = resolve(path);
  const identity = privateFile(file);
  function checkFile() {
    const current = privateFile(file);
    require(current.dev === identity.dev && current.ino === identity.ino);
  }
  return { db: connect(file), checkFile };
}

function checkFormat(db) {
  require(db.prepare('PRAGMA application_id').get().application_id === applicationId
    && db.prepare('PRAGMA user_version').get().user_version === schemaVersion);
}

function mailboxMetadata(statement, { mailbox, expiresAt, encodedLimits }) {
  const row = statement.get();
  require(row?.id === mailbox && row.expires_at === expiresAt && row.limits === encodedLimits);
  return row;
}

function transaction(db, mode, run) {
  db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite may already have rolled back. */ }
    throw error;
  }
}

function retire(db, checkFile, config) {
  checkFile();
  return transaction(db, 'write', () => {
    // History and quota counters are not prerequisites for deleting expired data.
    checkFormat(db);
    mailboxMetadata(db.prepare('SELECT id, expires_at, limits FROM mailbox WHERE singleton = 1'), config);
    if (config.clock() < config.expiresAt) return false;
    db.exec(`DELETE FROM message;
      UPDATE mailbox SET retired = 1, tail = 0, bytes = 0 WHERE singleton = 1`);
    require(!db.prepare('SELECT 1 FROM message NOT INDEXED LIMIT 1').get());
    checkFile();
    return true;
  });
}

/** Retention-only entry point; also works when a damaged log cannot be opened for service. */
export function expireMailboxStore(path, options) {
  const config = serviceConfiguration(options);
  return storeOperation(() => {
    const { db, checkFile } = connectExisting(path);
    try { return retire(db, checkFile, config); } finally { db.close(); }
  });
}

/** Provision once, offline, with a new mailbox ID in a private operator-owned directory. */
export function initializeMailboxStore(path, options) {
  const { mailbox, expiresAt, encodedLimits } = configuration(options);
  return storeOperation(() => {
    const file = resolve(path);
    // An orphaned journal is evidence of old state, not permission to provision over it.
    for (const suffix of ['-journal', '-wal', '-shm']) {
      require(!lstatSync(`${file}${suffix}`, { throwIfNoEntry: false }));
    }
    closeSync(openSync(file, 'wx', 0o600));
    const db = connect(file);
    try {
      transaction(db, 'write', () => {
        db.exec(schema);
        db.prepare('INSERT INTO mailbox (singleton, id, expires_at, limits) VALUES (1, ?, ?, ?)')
          .run(mailbox, expiresAt, encodedLimits);
      });
      const directory = openSync(dirname(file), 'r');
      try { fsyncSync(directory); } finally { closeSync(directory); }
    } finally { db.close(); }
  });
}

/** Open existing state only. The caller owns authorization, grant locking, and transport. */
export function openMailboxStore(path, options) {
  const config = serviceConfiguration(options);
  const { mailbox, expiresAt, bounds, clock } = config;

  return storeOperation(() => {
    const { db, checkFile } = connectExisting(path);
    try {
      const getState = db.prepare('SELECT * FROM mailbox WHERE singleton = 1');
      const totals = db.prepare(`SELECT count(*) AS records, min(position) AS first,
        max(position) AS last, coalesce(sum(bytes), 0) AS bytes FROM message`);
      const receiptFor = db.prepare('SELECT position, text FROM message WHERE author = ? AND retry_key = ?');
      const principalTotals = db.prepare(`SELECT count(*) AS records, coalesce(sum(bytes), 0) AS bytes
        FROM message WHERE author = ?`);
      const insert = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)');
      const advance = db.prepare('UPDATE mailbox SET tail = ?, bytes = ? WHERE singleton = 1');
      const page = db.prepare(`SELECT position, author, accepted_at, text FROM message
        WHERE position > ? ORDER BY position LIMIT ?`);

      function state() {
        const row = mailboxMetadata(getState, config);
        require((row.retired === 0 || row.retired === 1) && natural(row.tail) && row.tail <= bounds.maxRecords
          && natural(row.bytes) && row.bytes <= bounds.maxStoredBytes);
        const { records, first, last, bytes } = totals.get();
        // Unique positive positions with these bounds and this count cannot contain a gap.
        require(row.retired ? records === 0 && row.bytes === 0 : records === row.tail && bytes === row.bytes
          && (records === 0 || (first === 1 && last === row.tail)));
        return row;
      }

      function verifyMessage(row) {
        require(token(row.author) && natural(row.accepted_at) && row.accepted_at < expiresAt
          && row.text instanceof Uint8Array && row.text.byteLength <= bounds.maxTextBytes);
        return decoder.decode(row.text);
      }

      transaction(db, 'read', () => {
        checkFormat(db);
        // quick_check skips the index-to-table comparison needed for retry lookups.
        require(db.prepare('PRAGMA integrity_check(1)').get().integrity_check === 'ok');
        state();
        for (const row of db.prepare('SELECT * FROM message').iterate()) {
          verifyMessage(row);
          require(token(row.retry_key) && row.bytes === charge(row.author, row.retry_key, row.text));
        }
        checkFile();
      });

      function operate(mode, authorize, run) {
        return storeOperation(() => {
          checkFile();
          return transaction(db, mode, () => {
            require(typeof authorize === 'function' && authorize() === true, 'denied');
            const snapshot = state();
            const at = clock();
            require(!snapshot.retired && at < expiresAt, 'expired');
            const result = run(snapshot, at);
            checkFile();
            require(clock() < expiresAt, 'expired');
            return result;
          });
        });
      }

      return {
        append(input, authorize) {
          const { principal, key, text } = input ?? {};
          require(token(principal) && token(key) && typeof text === 'string' && text.isWellFormed(), 'invalid');
          require(Buffer.byteLength(text) <= bounds.maxTextBytes, 'invalid');
          const bytes = Buffer.from(text, 'utf8');
          return operate('write', authorize, ({ tail, bytes: used }, at) => {
            const prior = receiptFor.get(principal, key);
            if (prior) {
              require(bytes.equals(prior.text), 'conflict');
              return { mailbox, position: prior.position };
            }
            const cost = charge(principal, key, bytes);
            const own = principalTotals.get(principal);
            require(tail < bounds.maxRecords && cost <= bounds.maxStoredBytes - used
              && own.records < bounds.maxPrincipalRecords && cost <= bounds.maxPrincipalBytes - own.bytes, 'full');
            const position = tail + 1;
            insert.run(position, principal, key, at, bytes, cost);
            advance.run(position, used + cost);
            return { mailbox, position };
          });
        },

        read(input, authorize) {
          const { after, limit } = input ?? {};
          require(natural(after) && natural(limit) && limit > 0 && limit <= bounds.maxPageRecords, 'invalid');
          return operate('read', authorize, ({ tail }) => {
            require(after <= tail, 'invalid');
            const records = [];
            let next = after;
            let contentBytes = 0;
            for (const row of page.iterate(after, limit)) {
              require(row.position === next + 1 && row.position <= tail);
              const record = { position: row.position, author: row.author,
                acceptedAt: row.accepted_at, text: verifyMessage(row) };
              contentBytes += (records.length ? 1 : 0) + jsonBytes(record);
              if (contentBytes + jsonBytes({ records: [], next: row.position }) > bounds.maxPageBytes) break;
              records.push(record);
              next = row.position;
            }
            require(after === tail || records.length > 0);
            return { records, next };
          });
        },

        // The operator/service retention task calls this even when no clients are active.
        expire() {
          return storeOperation(() => retire(db, checkFile, config));
        },

        close() { storeOperation(() => db.close()); },
      };
    } catch (error) {
      db.close();
      throw error;
    }
  });
}
