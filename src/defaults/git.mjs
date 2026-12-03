// One argv-only git seam for the CLI, defaults and runner (B-94, S-BTN-41).
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GIT_NONINTERACTIVE_ENV } from '../client/git-env.mjs';

export const GIT_TIMEOUT_MS = 30_000;

const argv = (root, args) => root == null ? args : ['-C', root, ...args];
const { GIT_SSH_COMMAND: defaultSsh, ...noPrompts } = GIT_NONINTERACTIVE_ENV;
const limits = ({ timeoutMs = GIT_TIMEOUT_MS, cwd, env, maxBuffer = 16 << 20 }) => ({
  cwd,
  timeout: timeoutMs,
  killSignal: 'SIGKILL',
  maxBuffer,
  env: { ...process.env, LC_ALL: 'C', ...noPrompts, ...env },
});

// Git prefers GIT_SSH_COMMAND and core.sshCommand to GIT_SSH. Let Git resolve its
// own config (including the clone destination's) and use batch SSH only as a fallback.
// GIT_SSH takes a program path, not arguments. Keep the helper private and name it
// "ssh" so Git recognizes the OpenSSH variant without probing it.
function prepareSshFallback(env) {
  if (env.GIT_SSH_COMMAND != null || env.GIT_SSH != null) return () => {};
  const dir = mkdtempSync(resolve(tmpdir(), 'baton-ssh-'));
  const path = join(dir, 'ssh');
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    writeFileSync(path, `#!/bin/sh\nexec ${defaultSsh} "$@"\n`, { mode: 0o700 });
    env.GIT_SSH = path;
    return cleanup;
  } catch (e) {
    cleanup();
    throw e;
  }
}

function gitSync(root, args, limitsOpts, output) {
  const opts = limits(limitsOpts);
  const start = performance.now();
  const cleanup = prepareSshFallback(opts.env);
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
export async function gitAsync(root, args, timeoutMs) {
  const opts = limits({ timeoutMs });
  const start = performance.now();
  const cleanup = prepareSshFallback(opts.env);
  try {
    opts.timeout -= Math.ceil(performance.now() - start);
    if (opts.timeout <= 0) throw new Error('git timed out before dispatch');
    return await new Promise((resolve, reject) => {
      const child = execFile('git', argv(root, args), { ...opts, encoding: 'utf8' }, (e, stdout, stderr) => {
        if (e) reject(new Error(`git ${args[0]}: ${String(stderr || e.message).trim().slice(0, 300)}`));
        else resolve(stdout);
      });
      child.stdin?.end();
    });
  } finally {
    cleanup();
  }
}
