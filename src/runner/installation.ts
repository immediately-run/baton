// B-650: a CLI installation owns its local journal, not a launcher's session argument.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { API_KEY, requestCredential } from '../client/sign.mjs';
import { emptyState, hookView, StateFile, type RunnerState } from './state';
import { validOperation } from './operationRecovery';
import { freshSecret } from './home';

const VERSION = 2;
const APPLICATION = 0x42544e52; // BTNR
const SESSION = /^[A-Za-z0-9_.:-]{1,128}$/;
const INSTANCE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SECRET = /^[a-f0-9]{64}$/;
const DB = 'state.sqlite';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

export interface InstallationBinding {
  origin: string;
  credential: string;
  hostname: string;
  home: string;
}

export function credentialIdentity(file?: string, key?: string, token?: string): string {
  try {
    if (file) {
      const credential = requestCredential(file);
      return credential.key?.fingerprint ?? `bearer:${digest(credential.bearer!)}`;
    }
    const bearer = key && API_KEY.test(key.trim()) ? key.trim() : token;
    if (bearer) return `bearer:${digest(bearer)}`;
  } catch { /* do not print key contents or paths from credential tooling */ }
  return fail('cannot identify the runner credential');
}

interface Selection {
  session: string;
  legacyPath: string | null;
  cache: string;
}

const fail = (reason: string): never => { throw new Error(`runner state: ${reason}`); };
const absent = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const stat = (path: string) => {
  try { return lstatSync(path); } catch (e) { if (!absent(e)) throw e; return null; }
};

// Ancestors may be public, but must not be links or replaceable by some other user.
function tree(path: string, create = false): void {
  if (dirname(path) !== path) tree(dirname(path), create);
  if (create && !stat(path)) {
    try { mkdirSync(path, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
  const s = stat(path);
  if (!s?.isDirectory() || (s.uid !== process.getuid!() && s.uid !== 0) || ((s.mode & 0o022) && !(s.mode & 0o1000))) {
    fail('untrusted directory');
  }
}

function privateDir(path: string, create = false): void {
  tree(path, create);
  const s = lstatSync(path);
  if (s.uid !== process.getuid!() || (s.mode & 0o7777) !== 0o700) fail('directory must be owner-only (0700)');
}

function privateFile(s: Stats): boolean {
  return s.isFile() && s.nlink === 1 && s.uid === process.getuid!() && (s.mode & 0o7777) === 0o600;
}

function checkFile(path: string): boolean {
  const s = stat(path);
  if (!s) return false;
  if (!privateFile(s)) fail('file must be a private regular file (0600) without links');
  return true;
}

export function readApprovals(name: string): string {
  if (!INSTANCE.test(name)) return fail('invalid instance');
  const dir = join(installationRoot(process.env), name);
  privateDir(dir);
  return readPrivate(join(dir, 'approvals.json'));
}

function readPrivate(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!privateFile(fstatSync(fd))) fail('file must be a private regular file (0600) without links');
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

function syncDirectory(path: string): void {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function replacePrivate(path: string, text: string, durable = true): void {
  checkFile(path);
  const temp = join(dirname(path), `.baton-${randomUUID()}.tmp`);
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, text); if (durable) fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, path);
    if (durable) syncDirectory(dirname(path));
  } finally {
    try { unlinkSync(temp); } catch (e) { if (!absent(e)) throw e; }
  }
}

function lock(path: string): () => void {
  checkFile(path);
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    if (!privateFile(fstatSync(fd))) fail('unsafe lock file');
    // flock locks the inherited open file description, still held by this process after flock exits.
    const result = spawnSync('flock', ['-n', '-E', '73', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd], timeout: 5000 });
    if (result.status === 73) fail('installation already has a writer');
    if (result.status !== 0) fail('cannot acquire installation lock (requires flock)');
    return () => closeSync(fd);
  } catch (e) { closeSync(fd); throw e; }
}

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function matchesBinding(stored: string, expected: Partial<InstallationBinding>): boolean {
  const parsed: unknown = JSON.parse(stored);
  return object(parsed) && Object.entries(expected).every(([key, value]) => parsed[key] === value);
}

function id(v: unknown): boolean { return Number.isSafeInteger(v) && Number(v) > 0; }
function claimIdentity(v: Record<string, unknown>): string {
  return JSON.stringify([v.id, v.ticket_id, v.nonce]);
}
function runResult(v: unknown): boolean {
  return object(v) && typeof v.run_id === 'string' && Object.hasOwn(v, 'result');
}
function hookResult(v: unknown): boolean {
  return object(v) && (v.result === null || typeof v.result === 'string');
}
function claim(v: unknown): boolean {
  return object(v) && id(v.id) && typeof v.ticket_id === 'string' && typeof v.nonce === 'string'
    && (v.session_wrapper === undefined || (typeof v.session_wrapper === 'string' && isAbsolute(v.session_wrapper)
      && basename(v.session_wrapper) === 'legProcess.mjs' && resolve(v.session_wrapper) === v.session_wrapper))
    && (v.handle == null || object(v.handle)) && (v.ctx == null || object(v.ctx)) && (v.kept == null || (object(v.kept)
      && (v.kept.advance_at === undefined || Number.isFinite(v.kept.advance_at))
      && (v.kept.evidence === undefined || typeof v.kept.evidence === 'string')))
    && (v.operation === undefined || validOperation(v.operation))
    && (v.arrival === undefined || (object(v.arrival) && typeof v.arrival.station === 'string'
      && typeof v.arrival.run_id === 'string' && v.arrival.run_id === v.run_id))
    && (v.raises === undefined || (object(v.raises) && Object.keys(v.raises).length <= 256
      && Object.entries(v.raises).every(([key, r]) => /^[a-f0-9-]{36}$/.test(key) && object(r)
        && typeof r.run_id === 'string' && object(r.request) && (r.condition_id === undefined || id(r.condition_id))
        && (r.question_id === undefined || (typeof r.question_id === 'string' && /^[a-f0-9-]{36}$/.test(r.question_id))))))
    && (v.dispatch_bounds == null || (object(v.dispatch_bounds)
      && (v.dispatch_bounds.legs === undefined || (Array.isArray(v.dispatch_bounds.legs) && v.dispatch_bounds.legs.every((leg) => typeof leg === 'string')))
      && (v.dispatch_bounds.maxLegs === undefined || (Number.isSafeInteger(v.dispatch_bounds.maxLegs) && Number(v.dispatch_bounds.maxLegs) > 0))
      && (v.dispatch_bounds.until === undefined || Number.isFinite(v.dispatch_bounds.until))))
    && (v.channel_result === undefined || runResult(v.channel_result))
    && (v.exec_result === undefined || runResult(v.exec_result))
    && (v.hook_results === undefined || (object(v.hook_results) && typeof v.hook_results.run_id === 'string'
      && (v.hook_results.close === undefined || hookResult(v.hook_results.close))
      && (v.hook_results.handoff === undefined || hookResult(v.hook_results.handoff))));
}

function parseState(text: string, secret?: string): RunnerState {
  const parsed: unknown = JSON.parse(text);
  if (!object(parsed)) return fail('invalid snapshot');
  const s = { ...parsed, secret: secret ?? parsed.secret };
  if (parsed.controller !== undefined && (!object(parsed.controller) || !id(parsed.controller.generation)
    || typeof parsed.controller.target !== 'string' || !isAbsolute(parsed.controller.target))) return fail('invalid controller generation');
  if (typeof s.secret !== 'string' || !SECRET.test(s.secret)
    || !(parsed.runner_id === null || id(parsed.runner_id)) || !(parsed.incarnation == null || id(parsed.incarnation))
    || !(parsed.last_ok === null || id(parsed.last_ok)) || !(parsed.lease_timeout_s === null || id(parsed.lease_timeout_s))
    || ((parsed.last_ok === null) !== (parsed.lease_timeout_s === null))
    || typeof parsed.lease_lost !== 'boolean' || !(parsed.claim === null || claim(parsed.claim))
    || (parsed.claiming != null && (!object(parsed.claiming) || typeof parsed.claiming.checkout !== 'string'
      || !object(parsed.claiming.request) || typeof parsed.claiming.request.request_id !== 'string'))
    || (parsed.claims !== undefined && (!Array.isArray(parsed.claims) || !parsed.claims.every(claim)))
    || (parsed.kept_sessions_to_stop !== undefined && (!Array.isArray(parsed.kept_sessions_to_stop)
      || !parsed.kept_sessions_to_stop.every((x) => object(x) && id(x.claim_id) && object(x.handle))))
    || [parsed.kept_claim_ends, parsed.kept_end_withdrawals].some((x) => x !== undefined
      && (!object(x) || !Object.entries(x).every(([k, v]) => id(Number(k)) && object(v))))) return fail('invalid snapshot');
  const claims = parsed.claims as Record<string, unknown>[] | undefined;
  const oldest = parsed.claim as Record<string, unknown> | null;
  if ((oldest || claims?.length) && parsed.last_ok === null) return fail('held claim missing its lease');
  if (claims && (new Set(claims.map((c) => c.id)).size !== claims.length
    || (claims[0] ? !oldest || claimIdentity(oldest) !== claimIdentity(claims[0]) : oldest !== null))) {
    return fail('inconsistent saved claims');
  }
  return s as unknown as RunnerState;
}

function checkLegacyArtifacts(s: RunnerState, home: string): void {
  for (const c of s.claims ?? []) {
    if (c.checkout !== undefined && (!isAbsolute(c.checkout) || realpathSync(c.checkout) !== c.checkout
      || !lstatSync(c.checkout).isDirectory() || lstatSync(c.checkout).uid !== process.getuid!())) fail('invalid legacy checkout');
    if (c.review_ticket_dir !== undefined) {
      const scratch = relative(realpathSync(tmpdir()), c.review_ticket_dir);
      if (!/^baton-claim-[A-Za-z0-9]+$/.test(scratch)) fail('invalid legacy read-only input directory');
      privateDir(c.review_ticket_dir);
      const file = join(c.review_ticket_dir, 'ticket.md');
      if (readPrivate(file) !== c.verified_ticket_text) fail('legacy read-only input does not match the saved ticket');
    }
    if (c.checkout === undefined && realpathSync(home) !== home) fail('invalid legacy home');
  }
}

function verifyWal(fd: number): void {
  const size = fstatSync(fd).size;
  if (!size) return;
  const header = Buffer.alloc(32);
  if (readSync(fd, header, 0, header.length, 0) !== 32) return fail('damaged WAL header');
  const magic = header.readUInt32BE();
  const pageSize = header.readUInt32BE(8);
  if (![0x377f0682, 0x377f0683].includes(magic) || pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1))) return fail('damaged WAL header');
  // SQLite's rolling WAL checksum. Do not silently let SQLite discard a damaged complete
  // frame as an uncommitted suffix. An incomplete frame has no commit and can be ignored.
  let a = 0;
  let b = 0;
  const sum = (bytes: Buffer) => {
    const word = (i: number) => magic === 0x377f0682 ? bytes.readUInt32LE(i) : bytes.readUInt32BE(i);
    for (let i = 0; i < bytes.length; i += 8) {
      a = (a + word(i) + b) >>> 0;
      b = (b + word(i + 4) + a) >>> 0;
    }
  };
  sum(header.subarray(0, 24));
  if (a !== header.readUInt32BE(24) || b !== header.readUInt32BE(28)) return fail('damaged WAL header');
  const frame = Buffer.alloc(24 + pageSize);
  for (let offset = 32; offset + frame.length <= size; offset += frame.length) {
    if (readSync(fd, frame, 0, frame.length, offset) !== frame.length) return fail('damaged WAL frame');
    if (!frame.subarray(8, 16).equals(header.subarray(16, 24))) break; // old frames after a checkpoint/reset
    sum(frame.subarray(0, 8));
    sum(frame.subarray(24));
    if (a !== frame.readUInt32BE(16) || b !== frame.readUInt32BE(20)) return fail('damaged WAL frame');
  }
}

function checkDbFiles(path: string, verify = false): boolean {
  const exists = checkFile(path);
  const wal = checkFile(`${path}-wal`);
  const shm = checkFile(`${path}-shm`);
  if (!exists && (wal || shm)) fail('database missing beside its journal');
  if (wal && verify) {
    const fd = openSync(`${path}-wal`, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { verifyWal(fd); } finally { closeSync(fd); }
  }
  return exists;
}


function version(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

function requireSchema(db: DatabaseSync): void {
  if (![1, VERSION].includes(version(db)) || db.prepare('PRAGMA application_id').get()?.application_id !== APPLICATION) fail('incompatible database schema');
}

function transaction(db: DatabaseSync, run: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try { run(); db.exec('COMMIT'); }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* SQLite may already have rolled back */ } throw e; }
}

function secretRef(dir: string, secret: string): string {
  const ref = digest(secret);
  const path = join(dir, `secret-${ref}`);
  if (!checkFile(path)) replacePrivate(path, secret);
  if (readPrivate(path) !== secret) fail('invalid secret reference');
  return ref;
}

function loadSnapshot(db: DatabaseSync, dir: string) {
  requireSchema(db);
  const row = db.prepare('SELECT binding, session, legacy, import_digest, secret_ref, snapshot FROM local_state WHERE id = 1').get();
  if (!row || typeof row.binding !== 'string' || typeof row.session !== 'string' || !SESSION.test(row.session)
    || typeof row.snapshot !== 'string' || typeof row.secret_ref !== 'string' || !SECRET.test(row.secret_ref)) return fail('invalid installation record');
  const secret = readPrivate(join(dir, `secret-${row.secret_ref}`));
  if (digest(secret) !== row.secret_ref) fail('invalid secret reference');
  return { session: row.session, binding: row.binding, legacy: row.legacy, import_digest: row.import_digest,
    state: parseState(row.snapshot, secret) };
}

function serialize({ secret: _secret, ...state }: RunnerState): string { return JSON.stringify(state); }

/** A named installation is opt-in. The caller must hold the legacy checkout lock during import. */
export function openInstallation(root: string, name: string, binding: InstallationBinding, select: Selection) {
  if (!INSTANCE.test(name) || !SESSION.test(select.session)) return fail('invalid instance or session name');
  const dir = join(root, name);
  const within = relative(binding.home, dir);
  if (!within || (!within.startsWith('../') && within !== '..' && !isAbsolute(within))) return fail('installation must be outside the checkout');
  privateDir(dir, true);
  const unlock = lock(join(dir, 'writer.lock'));
  let db: DatabaseSync | undefined;
  try {
    const path = join(dir, DB);
    const marker = join(dir, 'initialized');
    const exists = checkDbFiles(path, true);
    const initialized = checkFile(marker);
    if (!exists) {
      if (initialized) return fail('initialized database is missing');
      closeSync(openSync(path, 'wx', 0o600));
      syncDirectory(dir);
    }
    const store = db = new DatabaseSync(path);
    const v = version(store);
    if (v !== 0 || initialized) requireSchema(store);
    else if (store.prepare('SELECT count(*) AS n FROM sqlite_schema').get()?.n !== 0) fail('incompatible database schema');
    if (store.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') fail('database integrity check failed');
    if (store.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode !== 'wal') fail('WAL unavailable');
    store.exec('PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON');
    const bound = JSON.stringify(binding);
    if (v === 0) {
      const legacy = select.legacyPath;
      if (legacy !== null && legacy !== join(select.cache, `${select.session}.json`)) fail('legacy file does not match the selected session');
      if (!legacy && stat(join(select.cache, `${select.session}.json`))) fail('session already has a legacy writer or snapshot; select it explicitly');
      if (legacy) tree(dirname(legacy));
      const source = legacy ? readPrivate(legacy) : null;
      const state = source === null ? { ...emptyState(), secret: freshSecret() } : parseState(source);
      if (source !== null) checkLegacyArtifacts(state, binding.home);
      const ref = secretRef(dir, state.secret);
      transaction(store, () => {
        store.exec(`PRAGMA application_id = ${APPLICATION}; PRAGMA user_version = ${VERSION};
          CREATE TABLE local_state (id INTEGER PRIMARY KEY CHECK(id = 1), binding TEXT NOT NULL, session TEXT NOT NULL,
            legacy TEXT, import_digest TEXT, secret_ref TEXT NOT NULL, snapshot TEXT NOT NULL) STRICT;`);
        store.prepare('INSERT INTO local_state VALUES (1, ?, ?, ?, ?, ?, ?)').run(bound, select.session, legacy, source === null ? null : digest(source), ref, serialize(state));
      });
    }
    const { state, ...row } = loadSnapshot(store, dir);
    if (!matchesBinding(row.binding, binding)) return fail('installation binding does not match');
    const legacy = row.legacy;
    if (select.legacyPath && (legacy !== select.legacyPath || select.session !== row.session)) return fail('legacy import already selected another session');
    if (legacy !== null) {
      if (typeof legacy !== 'string' || legacy !== join(select.cache, `${row.session}.json`)) return fail('invalid legacy binding');
      tree(dirname(legacy));
      const tombstone = `Baton session migrated to SQLite (${digest(path)})\n`;
      const contents = readPrivate(legacy);
      if (contents !== tombstone) {
        if (digest(contents) !== row.import_digest) return fail('legacy session changed during import');
        // Replace, rather than remove, so even an older writer fails to decode this session.
        if (checkFile(`${legacy}.view`)) replacePrivate(`${legacy}.view`, JSON.stringify({ lease_lost: true }));
        replacePrivate(legacy, tombstone);
      }
    }
    // Older writers do not understand unresolved operations and must not reopen this store.
    if (v === 1) transaction(store, () => store.exec(`PRAGMA user_version = ${VERSION}`));
    if (!initialized) replacePrivate(marker, 'baton-runner\n');
    const publish = (next: RunnerState) => replacePrivate(`${path}.view`, JSON.stringify(hookView(next)), false);
    const deny = () => replacePrivate(`${path}.view`, JSON.stringify({ lease_lost: true }));
    publish(state);
    let projected = state;
    let failed = false;
    const file = new StateFile(path, { legacyPath: legacy, read: () => state, failed: () => failed, write(next) {
      if (failed) return fail('writer is fenced after a storage failure');
      try {
        const snapshot = serialize(next);
        parseState(snapshot, next.secret);
        // Keep a conservative old projection through a renewal or private-only write. Revoke
        // it before committing a loss, shorter fence, or change of claim/run identity.
        const { last_ok: oldBeat, lease_timeout_s: oldTimeout, ...oldView } = hookView(projected);
        const { last_ok: beat, lease_timeout_s: timeout, ...nextView } = hookView(next);
        if (JSON.stringify(oldView) !== JSON.stringify(nextView)
          || (oldBeat != null && oldTimeout != null && (beat == null || timeout == null
            || beat + timeout * 1000 < oldBeat + oldTimeout * 1000))) deny();
        const ref = secretRef(dir, next.secret);
        transaction(store, () => { store.prepare('UPDATE local_state SET secret_ref = ?, snapshot = ? WHERE id = 1').run(ref, snapshot); });
        publish(next);
        projected = next;
      } catch {
        failed = true;
        try { deny(); } catch {
          // On a full disk a denial may not fit. Remove the view so hooks query Baton instead.
          try { unlinkSync(`${path}.view`); syncDirectory(dir); } catch { /* wall-clock fence still applies */ }
        }
        return fail('could not commit private state');
      }
    } });
    return { file, session: row.session, close: () => { try { store.close(); } finally { unlock(); } } };
  } catch (e) {
    try { db?.close(); } finally { unlock(); }
    if (e instanceof Error && e.message.startsWith('runner state: ')) throw e;
    return fail('cannot open or migrate private state');
  }
}

export function installationRoot(env: NodeJS.ProcessEnv): string {
  const base = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  if (!isAbsolute(base)) return fail('XDG_STATE_HOME must be absolute');
  return resolve(base, 'baton', 'runners');
}

/** Privileged CLI readers do not take the writer lock or accept a projection as authority. */
export function readRunnerSecret(file: string, url: string, keyFile: string): string {
  try {
    const path = resolve(file);
    if (!path.endsWith('.sqlite')) {
      tree(dirname(path));
      const legacy: unknown = JSON.parse(readPrivate(path));
      if (!object(legacy) || typeof legacy.secret !== 'string' || !legacy.secret) return fail('missing legacy session secret');
      return legacy.secret;
    }
    const dir = dirname(path);
    privateDir(dir);
    if (!checkDbFiles(path)) return fail('private database is missing');
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const { binding: storedBinding, state } = loadSnapshot(db, dir);
      if (!matchesBinding(storedBinding, { origin: new URL(url).origin, credential: credentialIdentity(keyFile) })) return fail('installation binding does not match');
      return state.secret;
    } finally { db.close(); }
  } catch { return fail('could not read compatible private runner state for this origin and credential'); }
}
