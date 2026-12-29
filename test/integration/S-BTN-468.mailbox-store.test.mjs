import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { expireMailboxStore, initializeMailboxStore, MailboxStoreError, openMailboxStore } from '../../mailboxes/store/store.mjs';
import { corruptMailboxMessageText, corruptMailboxRetryIndex, removeMailboxMessage } from '../fixtures/mailboxStoreDamage.mjs';

const allow = () => true;
const msg = (key = 'retry', text = 'hello', principal = 'alice') => ({ principal, key, text });
const error = (code) => (e) => e instanceof MailboxStoreError && e.code === code;

function fixture(t, limits = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mailbox-store-'));
  const path = join(dir, 'mail #%?.sqlite');
  const config = { mailbox: 'private-id', expiresAt: 200, limits: {
    maxTextBytes: 64, maxRecords: 12, maxStoredBytes: 4096, maxPrincipalRecords: 8,
    maxPrincipalBytes: 2048, maxPageRecords: 8, maxPageBytes: 768, ...limits,
  } };
  let time = 100;
  const handles = new Set();
  t.after(() => {
    for (const handle of handles) handle.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    path, config, setTime: (at) => { time = at; },
    init: () => initializeMailboxStore(path, config),
    expire: (overrides) => expireMailboxStore(path, { ...config, now: () => time, ...overrides }),
    open(overrides) {
      const handle = openMailboxStore(path, { ...config, now: () => time, ...overrides });
      handles.add(handle);
      return { ...handle, close() { handle.close(); handles.delete(handle); } };
    },
    sql(run) {
      const db = new DatabaseSync(path);
      try { return run(db); } finally { db.close(); }
    },
  };
}

function child(f, crash) {
  const process = fork(new URL('../fixtures/mailboxStoreChild.mjs', import.meta.url),
    [f.path, JSON.stringify(f.config), ...(crash ? [crash] : [])], { execArgv: [], timeout: 5000 });
  const replies = [];
  process.on('message', (reply) => { if (reply !== 'ready') replies.push(reply); });
  const done = once(process, 'close');
  const ready = Promise.race([once(process, 'message').then(([message]) => message), done.then(() => null)]);
  return { process, ready, done, replies };
}

test('concurrent identical sends converge; exact retry and distinct principals survive restart', async (t) => {
  const f = fixture(t);
  f.init();
  const input = msg('retry', '\uFEFFe\u0301\0🚀');
  const workers = [child(f), child(f)];
  const receipt = { mailbox: f.config.mailbox, position: 1 };
  try {
    assert.deepEqual(await Promise.all(workers.map((w) => w.ready)), ['ready', 'ready']);
    for (const w of workers) w.process.send(input);
  } finally {
    assert.deepEqual(await Promise.all(workers.map((w) => w.done)), [[0, null], [0, null]]);
  }
  for (const w of workers) assert.deepEqual(w.replies, [receipt]);
  const store = f.open();
  f.setTime(120);
  assert.deepEqual(store.append(input, allow), receipt);
  assert.throws(() => store.append({ ...input, text: input.text.normalize() }, allow), error('conflict'));
  assert.equal(store.append({ ...input, principal: 'bob' }, allow).position, 2);
  assert.deepEqual(store.read({ after: 0, limit: 8 }, allow), {
    records: [
      { position: 1, author: 'alice', acceptedAt: 100, text: input.text },
      { position: 2, author: 'bob', acceptedAt: 120, text: input.text },
    ], next: 2,
  });
});

test('crash before commit rolls back tail, record and key; crash after commit retains all three', async (t) => {
  const f = fixture(t, { maxRecords: 2 });
  f.init();
  const initial = f.open();
  initial.append(msg('first'), allow);
  initial.close();
  for (const [phase, code] of [['before', 71], ['after', 72]]) {
    const w = child(f, phase);
    try {
      assert.equal(await w.ready, 'ready');
      w.process.send(msg('crash', phase));
    } finally { assert.deepEqual(await w.done, [code, null]); }
    assert.deepEqual(w.replies, []);
    const restarted = f.open();
    const expected = phase === 'before' ? 1 : 2;
    assert.equal(restarted.read({ after: 0, limit: 8 }, allow).next, expected);
    if (phase === 'after') {
      assert.throws(() => restarted.append(msg('over-capacity'), allow), error('full'));
      assert.throws(() => restarted.append(msg('crash', 'before'), allow), error('conflict'));
      assert.deepEqual(restarted.append(msg('crash', 'after'), allow), { mailbox: f.config.mailbox, position: 2 });
    }
    restarted.close();
  }
});

test('new writes charge retry keys against storage and enforce principal and aggregate quotas', (t) => {
  const f = fixture(t, { maxStoredBytes: 165, maxPrincipalBytes: 80, maxPrincipalRecords: 1 });
  f.init();
  const store = f.open();
  assert.throws(() => store.append(msg('k'.repeat(12)), allow), error('full')); // Alice: 86 bytes.
  assert.equal(store.append(msg('a'), allow).position, 1);
  assert.throws(() => store.append(msg('b', ''), allow), error('full'));
  assert.equal(store.append(msg('a', 'hello', 'bob'), allow).position, 2);
  assert.throws(() => store.append(msg('c', '', 'c'), allow), error('full'));
  assert.equal(store.append(msg('a'), allow).position, 1);
});

test('independent readers reconstruct a byte- and count-bounded log without server checkpoints', (t) => {
  const f = fixture(t);
  f.init();
  const writer = f.open();
  const text = '\0'.repeat(64);
  for (let n = 1; n <= 5; n++) writer.append(msg(`key-${n}`, text), allow);
  const reader = f.open();
  const first = reader.read({ after: 0, limit: 8 }, allow);
  assert.equal(first.next, 1); // The next record exists but does not fit the byte budget.
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= f.config.limits.maxPageBytes);
  assert.equal(writer.read({ after: 0, limit: 1 }, allow).next, 1);
  for (const [handle, limit] of [[reader, 8], [writer, 1]]) {
    const positions = [];
    for (let cursor = 0; cursor < 5;) {
      const result = handle.read({ after: cursor, limit }, allow);
      assert.ok(result.next > cursor);
      positions.push(...result.records.map((r) => r.position));
      cursor = result.next;
    }
    assert.deepEqual(positions, [1, 2, 3, 4, 5]);
    assert.deepEqual(handle.read({ after: 5, limit }, allow), { records: [], next: 5 });
  }
});

test('invalid input, future positions and denied or asynchronous authorization do not write', (t) => {
  const f = fixture(t);
  f.init();
  const store = f.open();
  for (const input of [null, msg(''), msg('k\n'), msg('k'.repeat(129)), msg('k', '\uD800'), msg('k', '\u00e9'.repeat(33))]) {
    assert.throws(() => store.append(input, allow), error('invalid'));
  }
  for (const after of [-1, 1, 0.1, '0', NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => store.read({ after, limit: 1 }, allow), error('invalid'));
  }
  for (const limit of [0, 9, 1.5, '1']) {
    assert.throws(() => store.read({ after: 0, limit }, allow), error('invalid'));
  }
  for (const authorize of [undefined, () => false, async () => true]) {
    assert.throws(() => store.append(msg(), authorize), error('denied'));
    assert.throws(() => store.read({ after: 0, limit: 1 }, authorize), error('denied'));
  }
  assert.equal(store.append(msg(), allow).position, 1);
  assert.throws(() => store.append(msg(), () => false), error('denied'));
});

test('missing files, incompatible identity and middle loss fail closed', (t) => {
  const f = fixture(t);
  assert.throws(() => f.open(), error('unavailable'));
  assert.equal(existsSync(f.path), false);
  f.init();
  assert.throws(() => f.init(), error('unavailable'));
  assert.throws(() => f.open({ mailbox: 'different' }), error('unavailable'));
  const store = f.open();
  for (let n = 1; n <= 3; n++) store.append(msg(`${n}`), allow);
  removeMailboxMessage(f.path, 2);
  assert.throws(() => store.read({ after: 3, limit: 1 }, allow), error('unavailable'));
  assert.throws(() => store.append(msg('2'), allow), error('unavailable'));
  assert.throws(() => f.open(), error('unavailable'));
  unlinkSync(f.path);
  assert.throws(() => store.read({ after: 0, limit: 1 }, allow), error('unavailable'));
  assert.equal(existsSync(f.path), false);
  writeFileSync(`${f.path}-journal`, '', { mode: 0o600 });
  assert.throws(() => f.init(), error('unavailable'));
  assert.equal(existsSync(f.path), false);
  unlinkSync(`${f.path}-journal`);
  writeFileSync(f.path, '', { mode: 0o600 });
  assert.throws(() => f.open(), error('unavailable'));
  assert.throws(() => f.init(), error('unavailable'));
});

test('restart refuses a mailbox that lost its tail even when the remaining positions are contiguous', (t) => {
  const f = fixture(t);
  f.init();
  const store = f.open();
  for (let n = 1; n <= 3; n++) store.append(msg(`${n}`), allow);
  store.close();
  removeMailboxMessage(f.path, 3);
  assert.throws(() => f.open(), error('unavailable'));
});

test('malformed stored UTF-8 is never served with replacement characters', (t) => {
  const f = fixture(t);
  f.init();
  const store = f.open();
  store.append(msg('key', 'a'), allow);
  corruptMailboxMessageText(f.path, 1);
  assert.throws(() => store.read({ after: 0, limit: 1 }, allow), error('unavailable'));
  assert.throws(() => f.open(), error('unavailable'));
});

test('restart refuses an inconsistent retry index before it can acknowledge a duplicate', (t) => {
  const f = fixture(t);
  f.init();
  const input = msg('index-fixture-key');
  const store = f.open();
  store.append(input, allow);
  store.close();
  corruptMailboxRetryIndex(f.path, input.key);
  assert.throws(() => f.open(), error('unavailable'));
});

test('retention purges a gapped log after restart without permitting early or wrong-mailbox deletion', (t) => {
  const f = fixture(t);
  const count = () => f.sql((db) => db.prepare('SELECT count(*) AS n FROM message').get().n);
  f.setTime(200);
  assert.throws(() => f.expire(), error('unavailable'));
  assert.equal(existsSync(f.path), false);
  f.setTime(100);
  f.init();
  const store = f.open();
  store.append(msg('first'), allow);
  store.append(msg('second'), allow);
  store.close();
  removeMailboxMessage(f.path, 1);
  assert.equal(f.expire(), false);
  f.setTime(200);
  assert.throws(() => f.open(), error('unavailable'));
  assert.throws(() => f.expire({ mailbox: 'other-id' }), error('unavailable'));
  assert.throws(() => f.expire({ expiresAt: 199 }), error('unavailable'));
  assert.equal(count(), 1);
  assert.equal(f.expire(), true);
  assert.equal(count(), 0);
  f.setTime(100);
  const retired = f.open();
  assert.throws(() => retired.append(msg('second'), allow), error('expired'));
  assert.throws(() => retired.read({ after: 0, limit: 1 }, allow), error('expired'));
});

test('expiry refuses writes across the deadline and purges the log and retry keys without reuse', (t) => {
  const f = fixture(t);
  f.init();
  const store = f.open();
  store.append(msg(), allow);
  assert.equal(store.expire(), false);
  const times = [199, 200];
  const boundary = f.open({ now: () => times.shift() });
  assert.throws(() => boundary.append(msg('boundary'), allow), error('expired'));
  boundary.close();
  assert.deepEqual(store.read({ after: 1, limit: 1 }, allow), { records: [], next: 1 });
  f.setTime(200);
  assert.throws(() => store.read({ after: 0, limit: 1 }, allow), error('expired'));
  assert.throws(() => store.append(msg(), allow), error('expired'));
  assert.equal(store.expire(), true);
  assert.equal(store.expire(), true);
  assert.equal(f.sql((db) => db.prepare('SELECT count(*) AS n FROM message').get().n), 0);
  store.close();
  f.setTime(100);
  const retired = f.open();
  assert.throws(() => retired.append(msg(), allow), error('expired'));
  assert.throws(() => retired.read({ after: 0, limit: 1 }, allow), error('expired'));
  assert.throws(() => f.init(), error('unavailable'));
});
