import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { batonNow } from '../src/shared/baton.mjs';
import { SECRET_BINDINGS } from '../src/shell/secretFiles.mjs';

const bindingName = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const hashPrefix = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

export function privateDirectory(path, create = false) {
  const resolved = resolve(path);
  for (const candidate of [resolved, existsSync(resolved) ? realpathSync(resolved) : join(realpathSync(dirname(resolved)), '..placeholder')]) {
    for (let at = candidate; dirname(at) !== at; at = dirname(at)) {
      if (existsSync(join(at, '.git'))) throw new Error('the secret sink and its inventory must be outside a git checkout');
    }
  }
  if (create && !existsSync(resolved)) mkdirSync(resolved, { mode: 0o700 });
  const stat = lstatSync(resolved);
  if (!stat.isDirectory() || (stat.mode & 0o077)) throw new Error('the secret sink and its inventory need a private directory (mode 0700)');
  return realpathSync(resolved);
}

export function put(path, value) {
  const temp = join(dirname(path), `.baton-${randomUUID()}`);
  try {
    writeFileSync(temp, value, { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

export function secretSink(env = process.env) {
  const file = env.BATON_SECRET_DIR;
  const config = file ? null : realpathSync(env.BATON_WRANGLER_CONFIG ?? 'wrangler.toml');
  const directory = () => file ? privateDirectory(file, true) : null;
  const storage = file ? 'file' : 'wrangler';
  const metadataPath = () => join(file ? directory() : cloudMetadata(), '.baton-secret-inventory.json');
  function cloudMetadata() {
    if (env.BATON_SECRET_METADATA_DIR) return privateDirectory(env.BATON_SECRET_METADATA_DIR, true);
    const root = join(homedir(), '.config', 'baton');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    return privateDirectory(join(root, `secrets-${hashPrefix(config)}`), true);
  }
  function wrangler(args, input) {
    const result = spawnSync('wrangler', ['secret', ...args, '--config', config], {
      input, encoding: 'utf8', timeout: 120_000, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, WRANGLER_LOG_SANITIZE: 'true', WRANGLER_SEND_METRICS: 'false' },
    });
    if (result.status !== 0) throw new Error(`wrangler secret ${args[0]} failed; inspect deployment status before retrying`);
    return result.stdout;
  }
  function metadata(path) {
    try { return JSON.parse(readFileSync(path, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error('the secret inventory metadata is unreadable'); return {}; }
  }
  return {
    lastFingerprint(name) {
      const ledger = metadata(metadataPath());
      return Object.hasOwn(ledger, name) ? ledger[name].fingerprint : null;
    },
    async exclusive(operation) {
      const lock = join(dirname(metadataPath()), '.baton-secret-write');
      try { mkdirSync(lock, { mode: 0o700 }); }
      catch { throw new Error('another secret operation holds the sink lock (or a previous operation was interrupted)'); }
      try { return await operation(); } finally { rmdirSync(lock); }
    },
    write(values) {
      for (const [name, value] of Object.entries(values)) {
        if (!Object.hasOwn(SECRET_BINDINGS, name) || typeof value !== 'string' || !value.trim()) throw new Error('invalid secret binding');
      }
      const path = metadataPath();
      const ledger = metadata(path);
      if (file) {
        for (const [name, value] of Object.entries(values)) put(join(directory(), name), value);
      } else {
        wrangler(['bulk'], JSON.stringify(values));
      }
      const last_set = new Date(batonNow()).toISOString();
      for (const [name, value] of Object.entries(values)) ledger[name] = { fingerprint: hashPrefix(value), last_set };
      put(path, `${JSON.stringify(ledger)}\n`);
    },
    list() {
      let names;
      if (file) names = readdirSync(directory()).filter((name) => Object.hasOwn(SECRET_BINDINGS, name));
      else {
        try { names = JSON.parse(wrangler(['list'])).map((row) => row.name).filter((name) => typeof name === 'string' && bindingName.test(name)); }
        catch { throw new Error('could not list the Wrangler deployment secret names'); }
      }
      const ledger = metadata(metadataPath());
      return [...new Set(names)].sort().map((name) => {
        const entry = Object.hasOwn(ledger, name) ? ledger[name] : null;
        return { name, consumer: Object.hasOwn(SECRET_BINDINGS, name) ? SECRET_BINDINGS[name] : 'deployment', storage,
          fingerprint: /^[0-9a-f]{16}$/.test(entry?.fingerprint ?? '') ? entry.fingerprint : null,
          last_set: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(entry?.last_set ?? '') ? entry.last_set : null };
      });
    },
  };
}
