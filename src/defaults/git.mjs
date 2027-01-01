// One argv-only git seam for the CLI, defaults and runner (B-94, S-BTN-41).
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT_NONINTERACTIVE_ENV } from '../client/git-env.mjs';

export const GIT_TIMEOUT_MS = 30_000;

const argv = (root, args) => root == null ? args : ['-C', root, ...args];
const { GIT_SSH_COMMAND: defaultSsh, ...noPrompts } = GIT_NONINTERACTIVE_ENV;
// Checkout bundles sit one level below the package root; the installed CLI and
// direct source import have the helper beside the module. Portable courses have no asset.
/* global __BATON_SSH_ASSET__ */
const installedSsh = () => {
  const asset = typeof __BATON_SSH_ASSET__ !== 'undefined' ? __BATON_SSH_ASSET__ : './baton-transport/ssh';
  return asset && fileURLToPath(new URL(asset, import.meta.url));
};
const limits = ({ timeoutMs = GIT_TIMEOUT_MS, cwd, env, maxBuffer = 16 << 20 }) => ({
  cwd,
  timeout: timeoutMs,
  killSignal: 'SIGKILL',
  maxBuffer,
  env: { ...process.env, LC_ALL: 'C', ...noPrompts, ...env },
});

// Git prefers GIT_SSH_COMMAND and core.sshCommand to GIT_SSH. Let Git resolve its
// own config (including the clone destination's) and use batch SSH only as a fallback.
function needsPortableSsh(env) {
  if (env.GIT_SSH_COMMAND != null || env.GIT_SSH != null) return false;
  const installed = installedSsh();
  if (installed) {
    try {
      accessSync(installed, constants.X_OK);
      env.GIT_SSH = installed;
      return false;
    } catch (e) {
      if (!e?.code) throw e;
    }
  }
  // Only an unconfigured SSH transport needs a fallback. Local operations,
  // HTTPS and configured SSH can still run when no fallback can be supplied.
  env.GIT_SSH = '/dev/null/baton-batch-ssh-unavailable';
  return true;
}

const noCleanup = () => {};

// Generated legs have no executable helper. Ask Git whether it already has a
// transport, without executing the command or changing any of its config files.
function portableSsh(root, args, opts, probe) {
  const { env } = opts;
  let i = 0;
  let cwd = resolve(opts.cwd ?? process.cwd(), root ?? '.');
  for (; args[i]?.startsWith('-'); i++) {
    if (args[i] === '-C' && args[i + 1]) cwd = resolve(cwd, args[i + 1]);
    if (['-C', '-c', '--config-env', '--git-dir', '--work-tree', '--namespace'].includes(args[i])) i++;
  }
  // Don't change the target of an explicit system config read or write. Other
  // commands can use SSH indirectly, e.g. while reading a missing promisor blob.
  if (args[i] == null || args[i] === 'config' || args[i] === 'var') return noCleanup;

  if (args[i] !== 'clone') {
    // GIT_CONFIG redirects `git config` only, not the command we are probing for.
    const configEnv = { ...env };
    delete configEnv.GIT_CONFIG;
    const result = probe(argv(root, [...args.slice(0, i), 'config', '--includes', '--get', 'core.sshCommand']), opts.cwd, configEnv, false);
    const useDefaultIfMissing = ({ status }) => {
      if (status === 1) env.GIT_SSH_COMMAND = defaultSsh;
      return noCleanup;
    };
    return typeof result?.then === 'function' ? result.then(useDefaultIfMissing) : useDefaultIfMissing(result);
  }

  // The installed clone callers normally have the SSH helper. Without it, let
  // clone resolve destination-conditional configuration over a system default;
  // the probe above would instead see the calling checkout.
  let system;
  if (env.GIT_CONFIG_NOSYSTEM != null && !/^(?:|false|no|off|0)$/i.test(env.GIT_CONFIG_NOSYSTEM)) {
    // Let Git handle malformed booleans rather than silently accepting them.
    if (!/^(?:true|yes|on|1)$/i.test(env.GIT_CONFIG_NOSYSTEM)) return noCleanup;
  } else if (env.GIT_CONFIG_SYSTEM != null) {
    if (env.GIT_CONFIG_SYSTEM) system = resolve(cwd, env.GIT_CONFIG_SYSTEM);
  } else {
    // Ask Git for the compiled-in path, not the contents. --no-includes ensures
    // the origin names the top-level file, even when it only contains includes.
    const fromProbe = ({ status, stdout, stderr }) => {
      const origin = parseSystemOrigin(status, stdout, stderr);
      return origin == null ? noCleanup : writePortableConfig(env, origin && resolve(cwd, origin));
    };
    const result = probe(SYSTEM_ORIGIN, cwd, env, true);
    return typeof result?.then === 'function' ? result.then(fromProbe) : fromProbe(result);
  }
  return writePortableConfig(env, system);
}

function writePortableConfig(env, system) {
  let dir;
  try {
    dir = mkdtempSync(join(resolve(tmpdir()), 'baton-git-config-'));
    const config = join(dir, 'config');
    const include = system ? `[include]\n\tpath = "${system.replace(/[\\"\n\t\b]/g, (char) => JSON.stringify(char).slice(1, -1))}"\n` : '';
    writeFileSync(config, `[core]\n\tsshCommand = ${defaultSsh}\n${include}`, { mode: 0o600 });
    env.GIT_CONFIG_SYSTEM = config;
    delete env.GIT_CONFIG_NOSYSTEM;
    return () => removeScratch(dir);
  } catch (e) {
    if (dir != null) removeScratch(dir);
    if (!e?.code) throw e;
    return noCleanup;
  }
}

const SYSTEM_ORIGIN = ['config', '--system', '--no-includes', '--null', '--show-origin', '--name-only', '--list'];
function parseSystemOrigin(status, stdout, stderr) {
  if (status !== 0) return status === 128 && stderr?.includes('No such file or directory') ? '' : null;
  const origin = stdout.split('\0', 1)[0];
  return !origin ? '' : origin.startsWith('file:') ? origin.slice('file:'.length) : null;
}

function removeScratch(dir) {
  try { rmSync(dir, { recursive: true, force: true }); }
  catch (e) { if (!e?.code) throw e; } // Cleanup must not mask Git's result.
}

function gitSync(root, args, limitsOpts, output) {
  const opts = limits(limitsOpts);
  const start = performance.now();
  const cleanup = needsPortableSsh(opts.env) ? portableSsh(root, args, opts, (probeArgs, cwd, env, capture) =>
    spawnSync('git', probeArgs, { ...opts, cwd, env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'ignore' })) : noCleanup;
  try {
    opts.timeout -= Math.ceil(performance.now() - start);
    if (opts.timeout <= 0) throw Object.assign(new Error('git timed out before dispatch'), { code: 'ETIMEDOUT' });
    return execFileSync('git', argv(root, args), { ...opts, ...output });
  } finally {
    cleanup();
  }
}

/** Preserve raw output: `git show` reads file bytes, including a trailing newline. */
export function git(root, args, options = {}) {
  const { input, stdio = [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'] } = options;
  return gitSync(root, args, options, { encoding: 'utf8', stdio, input });
}

export const gitText = (root, ...args) => git(root, args).trim();

export function gitBuffer(root, args, options = {}) {
  const { input } = options;
  return gitSync(root, args, options, { stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], input });
}

/** Clone/fetch in a runner slot must not block the heartbeat. */
export async function gitAsync(root, args, timeoutMs, signal) {
  signal?.throwIfAborted();
  const opts = { ...limits({ timeoutMs }), signal };
  const start = performance.now();
  const run = (args, cwd = opts.cwd, env = opts.env, capture = true) => new Promise((resolve) => {
    if (!capture) {
      const child = spawn('git', args, { ...opts, cwd, env, stdio: 'ignore' });
      child.once('error', () => resolve({ status: null }));
      child.once('close', (status) => resolve({ status }));
      return;
    }
    const child = execFile('git', args, { ...opts, cwd, env, encoding: 'utf8' },
      (error, stdout, stderr) => resolve({ error, status: error == null ? 0 : error.code, stdout, stderr }));
    child.stdin?.end();
  });
  const cleanup = needsPortableSsh(opts.env) ? await portableSsh(root, args, opts, run) : noCleanup;
  try {
    opts.timeout -= Math.ceil(performance.now() - start);
    if (opts.timeout <= 0) throw new Error('git timed out before dispatch');
    signal?.throwIfAborted();
    const { error, stdout, stderr, status } = await run(argv(root, args));
    signal?.throwIfAborted();
    if (error) throw Object.assign(new Error(`git ${args[0]}: ${String(stderr || error.message).trim().slice(0, 300)}`), { status });
    return stdout;
  } finally {
    cleanup();
  }
}
