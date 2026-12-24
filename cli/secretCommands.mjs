import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { API_KEY, requestCredential } from '../src/client/sign.mjs';
import { send } from '../src/client/send.mjs';
import { parseApiKeyLine, parseSshPublicKey } from '../src/core/publicKeys.mjs';
import { readSecret } from '../src/shell/secretFiles.mjs';
import { createGithubApp, rotateWebhook } from './githubApp.mjs';
import { hashPrefix, privateDirectory, put, secretSink } from './secretSink.mjs';

const required = (value, flag) => {
  if (!value) throw new Error(`${flag} is required`);
  return value;
};
const adminBinding = 'BATON_ADMIN_KEYS';
const readAdmin = { method: 'GET', path: '/v1/admin/repositories' };

function originOf(url) {
  const parsed = new URL(url);
  if (parsed.origin !== url || (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)))) {
    throw new Error('an HTTPS Baton origin (or a local loopback HTTP origin) is required');
  }
  return url;
}

function publicFingerprint(line) {
  const api = parseApiKeyLine(line);
  if (api) return api.fingerprint;
  let blob;
  try { ({ blob } = parseSshPublicKey(line)); } catch { throw new Error('invalid SSH or Baton API public key line'); }
  return `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}
const lines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
const keySet = (path) => {
  const keys = new Map(lines(readFileSync(path, 'utf8')).map((line) => [publicFingerprint(line), line]));
  if (!keys.size) throw new Error('administrator key set must contain a public key');
  return keys;
};
const serialized = (keys) => `${[...keys.values()].join('\n')}\n`;

async function adminRead(url, key, request = send) {
  const { status, json } = await request(url, readAdmin, key).catch(() => { throw new Error('could not verify the administrator key with Baton'); });
  if (status !== 200 || !Array.isArray(json?.repositories)) throw new Error(`Baton did not confirm administrator access (HTTP ${status})`);
}

export async function rotateAdmin(url, oldKey, newKey, keys, write, request = send) {
  const fingerprint = (path) => {
    const cred = requestCredential(path);
    return cred.key?.fingerprint ?? cred.bearer.slice(0, 20);
  };
  const old = fingerprint(oldKey);
  const next = fingerprint(newKey);
  if (!keys.has(old) || old === next) throw new Error('the supplied full key set must include the old key, distinct from the replacement');
  const replacement = lines(readFileSync(`${newKey}.pub`, 'utf8'));
  if (replacement.length !== 1 || publicFingerprint(replacement[0]) !== next) throw new Error('the replacement public key must match --new-key');
  await adminRead(url, oldKey, request);
  const staged = new Map(keys).set(next, replacement[0]);
  write({ [adminBinding]: serialized(staged) });
  await adminRead(url, newKey, request);
  staged.delete(old);
  write({ [adminBinding]: serialized(staged) });
}

export async function secretAdmin(args, { url, key }, parseArgs) {
  const [noun, verb, ...rest] = args;
  const usage = {
    'keys set': ['file'],
    'keys rotate': ['file', 'new-key'],
    'forge-secrets set': ['file'],
    'github-app create': ['org', 'name'],
    'webhook-secret rotate': ['current-file', 'file', 'app-id', 'app-key'],
  };
  const command = `${noun} ${verb}`;
  if (!Object.hasOwn(usage, command)) throw new Error(`baton admin ${Object.keys(usage).join(' | ')}`);
  const { flags } = parseArgs(rest, [], usage[command], 0);
  originOf(url);
  const sink = secretSink();
  return sink.exclusive(async () => {
    if (command === 'keys rotate') {
      await rotateAdmin(url, key, required(flags['new-key'], '--new-key'), keySet(required(flags.file, '--file')), sink.write);
    } else {
      // Initial setup is by the operator's platform authority. Unlike rotation, keys set must
      // also work before the instance has its first administrator.
      if (command !== 'keys set') await adminRead(url, key);
      if (command === 'keys set') sink.write({ [adminBinding]: serialized(keySet(required(flags.file, '--file'))) });
      else if (command === 'forge-secrets set') {
        const text = readSecret(required(flags.file, '--file'), '--file');
        let value;
        try { value = JSON.parse(text); } catch { throw new Error('--file must contain a forge secrets JSON object'); }
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some((entry) =>
          !entry || !['gitlab', 'gitea', 'github'].includes(entry.forge) || Object.entries(entry).some(([field, v]) =>
            !['forge', 'gitlab_issuer', 'webhook', 'trigger_token'].includes(field) || typeof v !== 'string'))) throw new Error('--file has an invalid forge secrets object');
        sink.write({ BATON_FORGE_SECRETS: text });
      } else if (command === 'github-app create') {
        const app = await createGithubApp(url, required(flags.org, '--org'), flags.name ?? 'Baton', console.log);
        try { sink.write(app.values); } catch { throw new Error(`App created but sink write not confirmed; inspect ${app.settings}`); }
        console.log(app.install);
        return 0;
      } else {
        await rotateWebhook({ origin: url, id: required(flags['app-id'], '--app-id'), pem: readSecret(required(flags['app-key'], '--app-key'), '--app-key'),
          current: readSecret(required(flags['current-file'], '--current-file'), '--current-file').trim(), next: readSecret(required(flags.file, '--file'), '--file').trim() }, sink.write);
      }
    }
    console.log('ok');
    return 0;
  });
}

export function listSecrets(args, parseArgs, env = process.env) {
  const { flags } = parseArgs(args, ['host'], ['admin-keys', 'owner-key', 'sync-key', 'runner-key'], 0);
  if (!flags.host && (flags['owner-key'] || flags['sync-key'] || flags['runner-key'])) throw new Error('key paths other than --admin-keys require --host');
  const legacyLocal = flags['admin-keys'] && !env.BATON_SECRET_DIR && !env.BATON_WRANGLER_CONFIG;
  const rows = flags.host || legacyLocal ? [] : secretSink(env).list();
  const add = (name, consumer, storage, fingerprint) => rows.push({ name, consumer, storage, fingerprint, last_set: null });
  if (flags.host) {
    const runnerFile = flags['runner-key'] ?? env.BATON_KEY_FILE;
    for (const [name, consumer, file] of [
      ['BATON_ADMIN_KEY', 'admin CLI', flags['admin-keys']], ['BATON_OWNER_KEY', 'owner CLI', flags['owner-key']],
      ['BATON_SYNC_KEY', 'repository sync', flags['sync-key'] ?? env.BATON_SYNC_KEY], ['BATON_KEY_FILE', 'runner', runnerFile],
    ]) if (file) {
      let fp = null;
      try {
        const pub = file.endsWith('.pub') ? file : `${realpathSync(file)}.pub`;
        fp = publicFingerprint(readFileSync(pub, 'utf8').trim());
      } catch { /* No public companion. Never open the private key. */ }
      add(name, consumer, 'file', fp);
    }
    if (!runnerFile) {
      // Match envAuth with the production runner's key writer: a bearer BATON_KEY is
      // trimmed; SSH material and the legacy fallback token are taken from the environment.
      const key = env.BATON_KEY?.trim();
      if (key && API_KEY.test(key)) add('BATON_KEY', 'runner', 'environment', hashPrefix(key));
      else if (runnerFile == null && env.BATON_KEY) add('BATON_KEY', 'runner', 'environment', hashPrefix(env.BATON_KEY));
      else if (env.BATON_TOKEN) add('BATON_TOKEN', 'runner', 'environment', hashPrefix(env.BATON_TOKEN));
    }
    for (const name of ['GITHUB_TOKEN', 'GH_TOKEN', 'BATON_SYNC_TOKEN', 'GITLAB_TOKEN', 'GITEA_TOKEN']) {
      if (env[name]) add(name, 'forge or sync client', 'environment', hashPrefix(env[name]));
    }
  } else if (flags['admin-keys'] && !rows.some((row) => row.name === adminBinding)) {
    add(adminBinding, 'administrator authentication', 'file', hashPrefix(serialized(keySet(flags['admin-keys']))));
  }
  console.log('name\tconsumer\tstorage\tfingerprint\tlast set');
  for (const row of rows) console.log([row.name, row.consumer, row.storage, row.fingerprint ?? 'unknown', row.last_set ?? 'unknown'].join('\t'));
  return 0;
}

export async function updateOwnerSeed(path, repository, mutate) {
  path = join(privateDirectory(dirname(resolve(path))), basename(path));
  const sink = secretSink();
  return sink.exclusive(async () => {
    let seed, source;
    try { source = readSecret(path, '--seed-file'); seed = JSON.parse(source); } catch { throw new Error('--seed-file must be a private BATON_OWNER_SEED JSON file'); }
    const last = sink.lastFingerprint('BATON_OWNER_SEED');
    if (last !== null && last !== hashPrefix(source)) throw new Error('--seed-file is stale; use the last published owner seed');
    if (!seed || typeof seed !== 'object' || Array.isArray(seed) ||
        Object.entries(seed).some(([id, keys]) => !/^[a-z][a-z0-9-]{0,39}$/.test(id) || !Array.isArray(keys) || keys.some((key) => typeof key !== 'string'))) {
      throw new Error('--seed-file must map repository ids to lists of public keys');
    }
    for (const keys of Object.values(seed)) keys.forEach(publicFingerprint);
    const result = await mutate();
    if (result.status === 200 && result.json?.ok === true) {
      if (!Array.isArray(result.json.owner_keys) || !result.json.owner_keys.length) throw new Error('Baton did not return the owner seed; upgrade the server before retrying');
      result.json.owner_keys.forEach(publicFingerprint);
      seed[repository] = result.json.owner_keys;
      const next = `${JSON.stringify(seed)}\n`;
      try {
        sink.write({ BATON_OWNER_SEED: next });
        put(path, next);
      }
      catch { throw new Error('owner change committed to Baton; seed write not confirmed; see the rotation runbook'); }
      const { owner_keys: _seedKeys, ...reply } = result.json;
      result.json = reply;
    }
    return result;
  });
}

/** Rotate a stable local BATON_KEY_FILE symlink without sending either private key to Baton. */
export async function replaceRunnerKey({ current, next }, body, mutate) {
  const link = join(privateDirectory(dirname(resolve(current))), basename(current));
  const target = realpathSync(next);
  privateDirectory(dirname(target));
  const publicLine = body.public_key.trim();
  const expected = publicFingerprint(publicLine);
  const material = readSecret(target, '--new-runner-key').trim();
  const api = parseApiKeyLine(publicLine);
  if (api) {
    if (!API_KEY.test(material) || material.slice(0, 20) !== expected || createHash('sha256').update(material).digest('hex') !== api.hash) {
      throw new Error('--new-runner-key does not match --key');
    }
  } else {
    const derived = spawnSync('ssh-keygen', ['-y', '-P', '', '-f', target], { encoding: 'utf8', timeout: 30_000 });
    if (derived.status !== 0 || publicFingerprint(derived.stdout) !== expected || requestCredential(target).key?.fingerprint !== expected) {
      throw new Error('--new-runner-key must be an unencrypted SSH key matching --key');
    }
  }
  const staged = join(dirname(link), `.${basename(link)}.baton-rotate`);
  symlinkSync(target, staged);
  try {
    if (!lstatSync(link).isSymbolicLink()) throw new Error('--runner-key-file must be the runner\'s stable symlink');
    const old = requestCredential(realpathSync(link));
    if ((old.key?.fingerprint ?? old.bearer.slice(0, 20)) !== body.replace) throw new Error('--runner-key-file does not select --replace');
    const result = await mutate();
    if (result.status === 200 && result.json?.ok === true) {
      if (result.json.fingerprint !== expected) throw new Error('Baton did not confirm the requested runner key; host key unchanged');
      try { renameSync(staged, link); } catch { throw new Error('runner grant committed; host key switch failed; see the rotation runbook'); }
    }
    return result;
  } finally {
    try { unlinkSync(staged); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
