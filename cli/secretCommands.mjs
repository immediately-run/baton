import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { requestCredential } from '../src/client/sign.mjs';
import { send } from '../src/client/send.mjs';
import { readSecret } from '../src/shell/secretFiles.mjs';
import { createGithubApp, rotateWebhook } from './githubApp.mjs';
import { hashPrefix, secretSink } from './secretSink.mjs';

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
  const api = /^(bak_[0-9a-f]{16}) sha256:[0-9a-f]{64}(?: [\x20-\x7e]{0,200})?$/.exec(line);
  if (api) return api[1];
  const ssh = /^(?:ssh-|sk-|ecdsa-)[^\s]+ ([A-Za-z0-9+/]+={0,2})(?: [^\r\n]*)?$/.exec(line);
  if (!ssh) throw new Error('expected an SSH or Baton API public key line');
  const blob = Buffer.from(ssh[1], 'base64');
  const size = blob.length >= 4 ? blob.readUInt32BE() : 0;
  if (!size || size > blob.length - 4 || blob.subarray(4, 4 + size).toString() !== line.split(' ')[0]) throw new Error('invalid SSH public key line');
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
  const rows = flags.host ? [] : secretSink(env).list();
  const add = (name, consumer, storage, fingerprint) => rows.push({ name, consumer, storage, fingerprint, last_set: null });
  if (flags.host) {
    for (const [name, consumer, file] of [
      ['BATON_ADMIN_KEY', 'admin CLI', flags['admin-keys']], ['BATON_OWNER_KEY', 'owner CLI', flags['owner-key']],
      ['BATON_SYNC_KEY', 'repository sync', flags['sync-key'] ?? env.BATON_SYNC_KEY], ['BATON_KEY_FILE', 'runner', flags['runner-key'] ?? env.BATON_KEY_FILE],
    ]) if (file) {
      const pub = file.endsWith('.pub') ? file : `${file}.pub`;
      let fp = null;
      try { fp = publicFingerprint(readFileSync(pub, 'utf8').trim()); } catch { /* No public companion. Never open the private key. */ }
      add(name, consumer, 'file', fp);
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
  const sink = secretSink();
  return sink.exclusive(async () => {
    let seed;
    try { seed = JSON.parse(readSecret(path, '--seed-file')); } catch { throw new Error('--seed-file must be a private BATON_OWNER_SEED JSON file'); }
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
      try { sink.write({ BATON_OWNER_SEED: `${JSON.stringify(seed)}\n` }); }
      catch { throw new Error('owner change committed to Baton; seed write not confirmed; see the rotation runbook'); }
      result.json = { ok: true };
    }
    return result;
  });
}
