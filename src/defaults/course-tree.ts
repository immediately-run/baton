// B-139 / R-BTN-134: read Git objects, never a cached working tree or filters.
import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { COURSE_ID } from '../core/course';
import { GIT_SHA } from '../core/validate';
import { GIT_NONINTERACTIVE_ENV } from '../client/git-env.mjs';
import type { CourseSource } from './course-source';
import { FORGE_HOSTS, gitRepoUrl } from './forges/host-settings.mjs';

const gitEnv = () => ({ ...process.env, ...GIT_NONINTERACTIVE_ENV, GIT_NO_REPLACE_OBJECTS: '1' });
function isolatedGitEnv() {
  const env = gitEnv();
  for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split('\n')) {
    delete (env as NodeJS.ProcessEnv)[name];
  }
  return { ...env, GIT_NO_REPLACE_OBJECTS: '1' };
}
const options = (env = gitEnv()) => ({ env, maxBuffer: 16 << 20, killSignal: 'SIGKILL' as const });

function git(env: ReturnType<typeof gitEnv>, cwd: string | undefined, ...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { ...options(env), cwd, timeout: 120_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]}: ${stderr.trim() || err.message}`));
      else resolve(stdout);
    });
  });
}

export function coursePath(id: string): string {
  if (!COURSE_ID.test(id)) throw new Error(`invalid course id ${JSON.stringify(id)}`);
  return `.baton/courses/${id}`;
}

export interface CourseFile {
  path: string;
  regular: boolean;
  read(): Buffer;
}

export function courseFiles(root: string, sha: string, id: string, env?: ReturnType<typeof gitEnv>): CourseFile[] {
  const base = coursePath(id);
  const prefix = `${base}/`;
  const call = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { ...options(env), timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
  return call('ls-tree', '-rz', sha, '--', base).toString('utf8').split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, , object] = line.slice(0, tab).split(' ');
    const path = line.slice(tab + 1);
    return { path: path === base ? '.' : path.slice(prefix.length), regular: path !== base && (mode === '100644' || mode === '100755'), read: () => call('cat-file', 'blob', object) };
  });
}

/** Only regular, top-level leg overrides belong in a sourced home. */
export const isOverride = (path: string): boolean => /^legs\/[a-z][a-z0-9-]*(?:\.md|\.run\.(?:mjs|js|cjs))$/.test(path);

/** One bare object cache per upstream. Resolve HEAD afresh, fetch by branch (never by id),
 * and prove the pin against the head returned by that very fetch. No tree is reused. */
export async function fetchCourse(src: CourseSource, cache: string, resolved?: string): Promise<{ files: CourseFile[]; sha: string }> {
  if (resolved !== undefined && !GIT_SHA.test(resolved)) throw new Error('invalid resolved course commit');
  const env = src.pinned ? gitEnv() : isolatedGitEnv();
  const run = (cwd: string, ...args: string[]) => git(env, cwd, ...args);
  const slug = `${src.namespace}/${src.repository}`.toLowerCase();
  const url = gitRepoUrl('github', FORGE_HOSTS.github, slug);
  const repo = join(cache, ...slug.split('/'));
  if (!existsSync(repo)) {
    mkdirSync(dirname(repo), { recursive: true, mode: 0o700 });
    const tmp = mkdtempSync(join(dirname(repo), '.init-'));
    try {
      await run(tmp, 'init', '--bare', '-q');
      try { renameSync(tmp, repo); } catch (e) { if (!existsSync(repo)) throw e; }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  const branch = src.pinned
    ? /^ref: (refs\/heads\/[^\t\n]+)\tHEAD$/m.exec(await run(repo, 'ls-remote', '--symref', url, 'HEAD'))?.[1]
    : `refs/heads/${src.ref}`;
  if (!branch) throw new Error(`${slug}: the remote did not name a default branch`);
  // An isolated ref allows concurrent claims to validate against their own fetch.
  const ref = `refs/baton/fetch/${randomBytes(12).toString('hex')}`;
  try {
    await run(repo, 'fetch', '-q', '--no-tags', '--no-write-fetch-head', url, `+${branch}:${ref}`);
    const requested = src.pinned ? src.ref : resolved;
    const sha = requested ?? (await run(repo, 'rev-parse', '--verify', `${ref}^{commit}`)).trim();
    if ((await run(repo, 'cat-file', '-t', sha)).trim() !== 'commit') throw new Error(`${sha} is not a commit`);
    if (requested) await run(repo, 'merge-base', '--is-ancestor', sha, ref).catch(() => {
      throw new Error(`${sha} is not an ancestor of ${slug}'s ${branch}`);
    });
    return { files: courseFiles(repo, sha, src.course, env), sha };
  } finally {
    await run(repo, 'update-ref', '-d', ref);
  }
}

export function writeCourseTree(dir: string, files: CourseFile[], seal = true): Record<string, string> {
  const dirs = new Set([dir]);
  const blobs: Record<string, string> = Object.create(null);
  for (const file of files) {
    if (!file.regular || !file.path.split('/').every((part) => /^[\w.@+-]+$/.test(part) && part !== '.' && part !== '..')) {
      throw new Error(`unsupported course tree entry ${JSON.stringify(file.path)}: expected a regular file`);
    }
    const to = join(dir, file.path);
    mkdirSync(dirname(to), { recursive: true });
    for (let parent = dirname(to); parent !== dir; parent = dirname(parent)) dirs.add(parent);
    const bytes = file.read();
    writeFileSync(to, bytes, { mode: 0o444, flag: 'wx' });
    blobs[file.path] = createHash('sha256').update(bytes).digest('hex');
  }
  if (seal) for (const path of dirs) chmodSync(path, 0o555);
  return blobs;
}

function* stationTreeLines(dir: string, sha: string, opts: ReturnType<typeof options> & { timeout: number }): Generator<string> {
  // Spool Git's stdout so neither the child-process buffer nor parsing holds the full tree.
  const path = join(dirname(dir), 'tree-listing');
  const fd = openSync(path, 'wx+', 0o600);
  try {
    execFileSync('git', ['-C', dir, 'ls-tree', '-rlz', sha], { ...opts, stdio: ['ignore', fd, 'pipe'] });
    const chunk = Buffer.alloc(64 << 10);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let tail = '';
    let offset = 0;
    for (let n; (n = readSync(fd, chunk, 0, chunk.length, offset)) > 0; offset += n) {
      const lines = (tail + decoder.decode(chunk.subarray(0, n), { stream: true })).split('\0');
      tail = lines.pop()!;
      yield* lines;
    }
    if (tail + decoder.decode()) throw new Error('incomplete Git station tree listing');
  } finally {
    closeSync(fd);
    rmSync(path);
  }
}

function populateStationWorktree(dir: string, sha: string, env: ReturnType<typeof gitEnv>): void {
  const git = (...args: string[]) => ['-C', dir, ...args];
  const opts = { ...options(env), timeout: 120_000 };
  execFileSync('git', git('-c', 'core.sparseCheckout=false', 'read-tree', sha), { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  // Batch small blobs to avoid one Git process per file; stream oversized files straight to disk.
  const budget = 8 << 20;
  let pending: { object: string; size: number; mode: string; to: string }[] = [];
  let total = 0;
  const flush = () => {
    if (pending.length === 0) return;
    const input = pending.map(({ object }) => `${object}\n`).join('');
    const bytes = execFileSync('git', git('cat-file', '--batch=%(objectname)'), { ...opts, input, stdio: ['pipe', 'pipe', 'pipe'] });
    let offset = 0;
    for (const { object, size, mode, to } of pending) {
      const start = offset + object.length + 1;
      const end = start + size;
      if (bytes.toString('ascii', offset, start) !== `${object}\n` || bytes[end] !== 0x0a) {
        throw new Error(`unexpected Git blob response for ${object}`);
      }
      const blob = bytes.subarray(start, end);
      if (mode === '120000') symlinkSync(blob, to);
      else writeFileSync(to, blob, { mode: mode === '100755' ? 0o555 : 0o444, flag: 'wx' });
      offset = end + 1;
    }
    pending = [];
    total = 0;
  };
  for (const line of stationTreeLines(dir, sha, opts)) {
    const tab = line.indexOf('\t');
    const [mode, , object, length] = line.slice(0, tab).trim().split(/ +/);
    const path = line.slice(tab + 1);
    if (path.split('/').some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
      throw new Error(`unsupported station tree path ${JSON.stringify(path)}`);
    }
    const to = join(dir, path);
    mkdirSync(dirname(to), { recursive: true });
    if (mode === '160000') { mkdirSync(to); continue; } // A normal checkout leaves submodules empty.
    const size = Number(length);
    const framedSize = object.length + 2 + size;
    if (total + framedSize > budget) flush();
    if (framedSize > budget && mode !== '120000') {
      const fd = openSync(to, 'wx', mode === '100755' ? 0o555 : 0o444);
      try {
        execFileSync('git', git('cat-file', 'blob', object), { ...opts, stdio: ['ignore', fd, 'pipe'] });
      } finally {
        closeSync(fd);
      }
    } else {
      pending.push({ object, size, mode, to });
      total += framedSize;
    }
  }
  flush();
}

/** Preserve the repository layout and raw blob bytes, without running checkout conversions. */
export function withStationWorktree<T>(root: string, sha: string, cache: string, run: (dir: string) => T): T {
  const dir = join(mkdtempSync(join(cache, 'stations-')), 'snapshot');
  const env = gitEnv();
  const call = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'core.sparseCheckout=false', ...args], {
    ...options(env), timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  call('worktree', 'add', '--quiet', '--detach', '--no-checkout', dir, sha);
  try {
    populateStationWorktree(dir, sha, env);
    const seal = (path: string): void => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) seal(child);
        else if (entry.isFile()) chmodSync(child, lstatSync(child).mode & 0o555);
      }
      chmodSync(path, 0o555);
    };
    seal(dir);
    return run(dir);
  } finally {
    unsealDirectories(dir);
    call('worktree', 'remove', '--force', dir);
  }
}

function unsealDirectories(dir: string): void {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
  chmodSync(dir, 0o700);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) unsealDirectories(join(dir, entry.name));
  }
}

/** Only the owner of the scratch tree unseals it, and only to dispose of it. */
export function dropCourseTree(dir: string): void {
  unsealDirectories(dir);
  rmSync(dir, { recursive: true, force: true });
}
