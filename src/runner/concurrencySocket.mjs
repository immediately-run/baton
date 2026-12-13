// R-BTN-375 / S-BTN-424: a private, local, one-request control channel.
import { chmodSync, linkSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { MAX_CLAIMS_CAP } from '../shared/vocabulary.mjs';

const MAX_LINE = 1024;
const TIMEOUT = 5000;
export const runnerCachePath = () => join(homedir(), '.cache', 'immediately-run', 'baton');
export const validConcurrency = (value) => Number.isInteger(value) && value >= 0 && value <= MAX_CLAIMS_CAP;

function socketPath(dir, session) {
  if (!session || /[/\\\x00-\x1f\x7f]/u.test(session) || session === '.' || session === '..') {
    throw new Error('invalid runner session name');
  }
  const path = resolve(dir, `${session}.sock`);
  if (process.platform === 'win32' || Buffer.byteLength(path) > (process.platform === 'linux' ? 107 : 103)) {
    throw new Error('Unix socket path is unsupported or too long');
  }
  return path;
}

function checkDirectory(dir) {
  const uid = process.geteuid?.();
  if (uid == null) throw new Error('Unix user ownership is unavailable');
  // Walk top-down: once a parent is trusted, another user cannot replace the entry we check.
  const chain = [resolve(dir)];
  while (dirname(chain[0]) !== chain[0]) chain.unshift(dirname(chain[0]));
  for (const path of chain) {
    const info = lstatSync(path);
    const safe = path === chain.at(-1) ? info.uid === uid && !(info.mode & 0o077)
      : (info.uid === 0 || info.uid === uid) && !(info.mode & 0o022);
    if (!info.isDirectory() || !safe) throw new Error(`unsafe socket directory: ${path}`);
  }
}

/** Buffer only a bounded line, with a deadline from connection, not from the last byte. */
function readLine(socket, onLine, onInvalid, onTimeout) {
  let buf = Buffer.alloc(0);
  const timer = setTimeout(() => { finish(); onTimeout(); }, TIMEOUT);
  const finish = () => { clearTimeout(timer); socket.off('data', data); };
  const data = (chunk) => {
    const end = chunk.indexOf(10);
    if (buf.length + (end < 0 ? chunk.length : end) > MAX_LINE || (end >= 0 && end !== chunk.length - 1)) {
      finish();
      onInvalid();
      return;
    }
    buf = Buffer.concat([buf, end < 0 ? chunk : chunk.subarray(0, end)]);
    if (end < 0) return;
    finish();
    let value;
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)); }
    catch { onInvalid(); return; }
    onLine(value);
  };
  socket.on('data', data);
  socket.once('close', finish);
}

function serveRequest(socket, answer) {
  const send = (value) => socket.end(`${JSON.stringify(value)}\n`);
  const invalid = () => send({ v: 1, error: 'expected one v1 concurrency get or set (0 to 32)' });
  readLine(socket, (req) => {
    if (req?.v !== 1 || Object.keys(req).length !== 2) return invalid();
    if (req.get === 'concurrency') return send({ v: 1, ...answer() });
    if (req.set && Object.keys(req.set).length === 1 && validConcurrency(req.set.concurrency)) {
      return send({ v: 1, ...answer(req.set.concurrency) });
    }
    invalid();
  }, invalid, () => socket.destroy());
}

function stale(path) {
  return new Promise((resolve) => {
    const socket = createConnection(path);
    const done = (result) => { socket.destroy(); resolve(result); };
    socket.setTimeout(TIMEOUT, () => done(false));
    socket.once('connect', () => done(false));
    socket.once('error', (e) => done(e.code === 'ECONNREFUSED' || e.code === 'ENOENT'));
  });
}

const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const same = (a, b) => a != null && b != null && a.dev === b.dev && a.ino === b.ino;

/** Starts independently of the beat loop. Refusing the socket must not refuse the runner. */
export async function serveConcurrency(dir, session, answer, log) {
  try {
    const path = socketPath(dir, session);
    checkDirectory(dirname(path));
    const old = stat(path);
    if (old && (!old.isSocket() || !await stale(path))) throw new Error('session socket is already in use');

    let active;
    const server = createServer((socket) => {
      active = socket;
      socket.on('error', () => socket.destroy());
      socket.once('close', () => { if (active === socket) active = undefined; });
      serveRequest(socket, answer);
    });
    server.maxConnections = 1;
    await new Promise((resolve, reject) => {
      // Elect one reaper for this inode across concurrent starts. Without this guard two
      // processes could both pass the inode check and the second could unlink the first's bind.
      const reap = old && join(dirname(path), `.socket-reap-${old.dev}-${old.ino}`);
      const saved = reap && join(reap, 'old');
      if (reap) mkdirSync(reap, { mode: 0o700 });
      try {
        if (saved) {
          const current = stat(path);
          if (current && !same(old, current)) throw new Error('session socket changed during startup');
          if (current) {
            // Keep the old inode allocated through bind, so it cannot identify the new socket.
            linkSync(path, saved);
            unlinkSync(path);
          }
        }
        server.once('error', reject);
        server.listen(path, () => { server.off('error', reject); resolve(); });
      } finally {
        if (reap) {
          try { unlinkSync(saved); } catch { /* no saved inode */ }
          try { rmdirSync(reap); } catch { /* the guard only applies to the old inode */ }
        }
      }
    });
    const own = stat(path);
    const remove = () => {
      try { if (same(own, stat(path))) unlinkSync(path); } catch { /* already gone or inaccessible */ }
    };
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      process.off('exit', remove);
      active?.destroy();
      server.close();
      remove();
    };
    try { chmodSync(path, 0o600); }
    catch (e) { close(); throw e; }
    process.once('exit', remove);
    server.on('error', (e) => { close(); log(`baton: concurrency socket not served (${e.message})`); });
    server.unref();
    return close;
  } catch (e) {
    log(`baton: concurrency socket not served (${e.message})`);
    return null;
  }
}

function query(dir, session, value) {
  return new Promise((resolve) => {
    let path;
    try {
      path = socketPath(dir, session);
      const info = stat(path);
      if (!info?.isSocket() || info.uid !== process.geteuid?.() || (info.mode & 0o777) !== 0o600) return resolve(null);
    } catch { return resolve(null); }
    const socket = createConnection(path);
    const done = (reply = null) => { resolve(reply); socket.destroy(); };
    socket.on('error', () => done());
    socket.once('close', () => done());
    socket.once('connect', () => socket.end(`${JSON.stringify(value === undefined
      ? { v: 1, get: 'concurrency' } : { v: 1, set: { concurrency: value } })}\n`));
    readLine(socket, (res) => {
      if (res?.v === 1 && validConcurrency(res.set) && validConcurrency(res.start)
        && (res.declared === null || validConcurrency(res.declared)) && typeof res.paused === 'boolean') done(res);
      else done();
    }, done, done);
  });
}

export async function concurrencyCommand(dir, session, value, out, err) {
  if (value !== undefined && (!/^[0-9]+$/u.test(value) || !validConcurrency(Number(value)))) {
    err('baton: concurrency must be an integer from 0 to 32');
    return 2;
  }
  let result;
  try {
    checkDirectory(dir);
    if (session === undefined) {
      const sessions = readdirSync(dir).filter((entry) => entry.endsWith('.sock')).map((entry) => entry.slice(0, -5));
      const answers = await Promise.all(sessions.sort().map(async (name) => [name, await query(dir, name)]));
      const found = answers.filter(([, reply]) => reply !== null);
      if (found.length > 1) {
        err(`baton: several runner sessions answer; use --session: ${found.map(([name]) => name).join(', ')}`);
        return 1;
      }
      if (found.length === 1) {
        [session, result] = found[0];
        if (value !== undefined) result = await query(dir, session, Number(value));
      }
    } else result = await query(dir, session, value === undefined ? undefined : Number(value));
  } catch { /* no safe directory to query */ }
  if (!result) {
    err('baton: no runner concurrency socket answered');
    return 1;
  }
  out(`${session}: concurrency set ${result.set}, declared ${result.declared ?? 'not yet'}${result.paused ? ' (paused)' : ''}; lasts until the runner exits (start value ${result.start})`);
  return 0;
}
