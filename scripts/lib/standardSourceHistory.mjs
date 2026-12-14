import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { git, gitText, GIT_TIMEOUT_MS } from '../../src/defaults/git.mjs';

const generator = 'scripts/baton-cli.mjs';
const writer = 'src/defaults/stubs.ts';
const CHECK_BUDGET_MS = 120_000; // Leave a minute of the scenario's 180 s timeout for overhead and cleanup.
const RECENT_BUNDLE_CHANGES = 3;
// Conservative superset: esbuild follows imports across these directories; the wrapper
// scripts, dependency lock and TypeScript resolution are also part of a regeneration.
export const bundleInputs = ['src', 'scripts', 'cli', 'package.json', 'package-lock.json', 'tsconfig*.json', '.npmrc', '.gitattributes'];

const quietGit = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 1_000, killSignal: 'SIGKILL' });
const refExists = (root, ref) => quietGit(root, 'show-ref', '--verify', '--quiet', ref).status === 0;
const remoteHead = (root) => quietGit(root, 'symbolic-ref', '-q', 'refs/remotes/origin/HEAD').stdout?.trim();

class CheckBudgetExpired extends Error {
  constructor() { super('Course bundle check reached its time limit'); }
}

function within(deadline, ceiling, run) {
  const remaining = Math.floor(deadline - performance.now());
  if (remaining <= 0) throw new CheckBudgetExpired();
  try { return run(Math.min(remaining, ceiling)); }
  catch (error) {
    if (error.code === 'ETIMEDOUT' && remaining <= ceiling) throw new CheckBudgetExpired();
    throw error;
  }
}

const boundedGit = (root, deadline) => (args, ceiling = GIT_TIMEOUT_MS) =>
  within(deadline, ceiling, (timeoutMs) => git(root, args, { timeoutMs }));

export function fetchedDefault(root, { unshallow = false, deadline = Infinity } = {}) {
  const runGit = boundedGit(root, deadline);
  const advertised = runGit(['ls-remote', '--symref', 'origin', 'HEAD']).trim().match(/^ref: refs\/heads\/(.+)\tHEAD$/m);
  if (!advertised) throw new Error('origin does not advertise a default branch');
  const branch = advertised[1];
  const ref = `refs/remotes/origin/${branch}`;
  runGit(['fetch', '--no-tags', ...(unshallow ? ['--unshallow'] : []), 'origin', `+refs/heads/${branch}:${ref}`], 180_000);
  return { branch, ref };
}

function tree(runGit, commit, paths) {
  const entries = runGit(['ls-tree', '-r', '-z', commit, '--', ...paths]);
  return new Map(entries.split('\0').filter(Boolean).map((entry) => {
    const tab = entry.indexOf('\t');
    const [mode, , blob] = entry.slice(0, tab).split(' ');
    return [entry.slice(tab + 1), `${mode} ${blob}`];
  }));
}

function filesIn(root, dir = root) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesIn(root, path);
    if (!entry.isFile()) throw new Error(`Not a regular generated file: ${path}`);
    return [relative(root, path)];
  });
}

/** Use committed inputs even in a dirty checkout or a detached test-gate worktree. */
export async function withBundleBuilds(root, use) {
  const scratch = mkdtempSync(join(tmpdir(), 'baton-bundle-history-'));
  const checkout = join(scratch, 'checkout');
  const output = join(scratch, 'generated');
  const dependencies = new Map();
  const manifests = ['package.json', 'package-lock.json', '.npmrc'];
  const hash = gitText(root, 'rev-parse', '--show-object-format');
  const blobId = (bytes) => createHash(hash).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const localDeps = join(root, 'node_modules');
  const localManifest = manifests.map((path) => existsSync(join(root, path)) ? `100644 ${blobId(readFileSync(join(root, path)))}` : '').join('\n');
  if (existsSync(localDeps)) dependencies.set(localManifest, localDeps);
  let attached = false;
  try {
    return await use({ checkout, generate(commit, deadline = Infinity) {
      const runGit = boundedGit(root, deadline);
      const run = (command, args, ceiling) => within(deadline, ceiling, (timeout) =>
        execFileSync(command, args, { cwd: checkout, timeout, killSignal: 'SIGKILL' }));
      if (attached) runGit(['worktree', 'remove', '--force', checkout]);
      attached = false;
      rmSync(output, { recursive: true, force: true });
      // Mark before checkout so cleanup also covers a partially created worktree.
      attached = true;
      runGit(['worktree', 'add', '--detach', '--quiet', checkout, commit]);
      const inputs = tree(runGit, commit, manifests);
      if (inputs.has('package-lock.json')) {
        const key = manifests.map((path) => inputs.get(path) ?? '').join('\n');
        const cached = dependencies.get(key);
        if (cached) symlinkSync(cached, join(checkout, 'node_modules'), 'dir');
        else {
          run('npm', ['ci', '--ignore-scripts'], 300_000);
          const cache = join(scratch, `deps-${dependencies.size}`);
          mkdirSync(cache);
          // Node follows the symlink, so the real install also needs a node_modules ancestor.
          const installed = join(cache, 'node_modules');
          renameSync(join(checkout, 'node_modules'), installed);
          dependencies.set(key, installed);
          symlinkSync(installed, join(checkout, 'node_modules'), 'dir');
        }
      }
      run(process.execPath, ['--input-type=module', '-e',
        `const { default: defaults } = await import('./${generator}'); await defaults.writeStandardSources(process.argv[1]);`, output],
      180_000);
      const files = new Map(filesIn(output).map((path) => {
        if (!/^\.baton\/courses\/(standard-[\w-]+\/|create-pr\/legs\/)[\w./@-]+$/.test(path)) {
          throw new Error(`Generator wrote outside the course bundle paths: ${path}`);
        }
        const bytes = readFileSync(join(output, path));
        return [path, { bytes, entry: `100644 ${blobId(bytes)}` }];
      }));
      // The writer explicitly removes legacy entry.json from every standard course.
      for (const path of files.keys()) {
        if (/^\.baton\/courses\/standard-[\w-]+\/course\.json$/.test(path)) {
          files.set(path.replace(/course\.json$/, 'entry.json'), null);
        }
      }
      return files;
    } });
  } finally {
    try { if (attached && hasWorktree(root, checkout)) git(root, ['worktree', 'remove', '--force', checkout]); }
    finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}

function hasWorktree(root, checkout) {
  return git(root, ['worktree', 'list', '--porcelain', '-z']).split('\0').includes(`worktree ${checkout}`);
}

export async function checkBundles(root, builds) {
  const deadline = performance.now() + CHECK_BUDGET_MS;
  const runGit = boundedGit(root, deadline);
  const text = (...args) => runGit(args).trim();
  const build = async (commit, historical = false) => {
    try { return await builds.generate(commit, deadline); }
    catch (error) {
      if (historical && error instanceof CheckBudgetExpired) throw error;
      throw new Error(`Could not build course bundles at ${commit}: ${error.message}`, { cause: error });
    }
  };
  const head = text('rev-parse', 'HEAD');
  const expected = await build(head);
  // Standard trees are wholly generated; the home tree also has local overrides.
  const committed = tree(runGit, head, ['.baton/courses']);
  for (const path of committed.keys()) {
    if (!path.startsWith('.baton/courses/standard-') && !expected.has(path)) committed.delete(path);
  }
  const pending = new Set([...expected.keys(), ...committed.keys()]);
  for (const path of pending) {
    if (committed.get(path) === expected.get(path)?.entry) pending.delete(path);
  }
  if (!pending.size) return [];

  const findings = [];
  const replay = async (commit) => {
    // Before #787 the writer ignored the output directory. Detect that signature
    // before installing or running it; a missing output from any other writer is an error.
    if (commit !== head && tree(runGit, commit, [writer]).has(writer) &&
        /^export async function writeStandardSources\(\):/m.test(text('show', `${commit}:${writer}`))) return false;
    const snapshot = commit === head ? expected : await build(commit, true);
    for (const path of pending) {
      if (committed.get(path) !== snapshot.get(path)?.entry) continue;
      findings.push({ path, kind: 'stale' });
      pending.delete(path);
    }
    return true;
  };
  try {
    const shallow = text('rev-parse', '--is-shallow-repository') === 'true';
    let ref = remoteHead(root) || 'refs/remotes/origin/main';
    if (shallow || !refExists(root, ref)) {
      if (quietGit(root, 'remote', 'get-url', 'origin').status === 0) ref = fetchedDefault(root, { unshallow: shallow, deadline }).ref;
      else if (!shallow && refExists(root, 'refs/heads/main')) ref = 'refs/heads/main';
      else throw new Error('Cannot classify bundle drift without the default branch and its history');
    }
    const base = text('rev-parse', ref);
    const missing = [...pending].filter((path) => !committed.has(path) && expected.get(path)?.entry);
    if (missing.length) {
      // Historical absence explains an unrefreshed output, not a deletion since the branch forked.
      const fork = text('merge-base', head, base);
      for (const path of tree(runGit, fork, missing.map((path) => `:(literal)${path}`)).keys()) {
        findings.push({ path, kind: 'edited' });
        pending.delete(path);
      }
    }
    const driftPaths = [...pending].map((path) => `:(literal)${path}`);
    if (pending.size && await replay(base) && pending.size) {
      // Try recent landed bundle changes before the input history. A course change
      // and its revert can both touch these paths without being bundle refreshes.
      const tried = new Map([[base, true]]);
      const history = (limit, paths) => text('log', ...limit, '--first-parent', '--format=%H', base, '--', ...paths).split('\n').filter(Boolean);
      for (const commit of history([`--max-count=${RECENT_BUNDLE_CHANGES}`], driftPaths)) {
        if (tried.has(commit)) continue;
        const usable = await replay(commit);
        tried.set(commit, usable);
        if (!pending.size || !usable) break;
      }
      if (pending.size) {
        for (const commit of history([], [...driftPaths, ...bundleInputs])) {
          if (!pending.size || !(tried.get(commit) ?? await replay(commit))) break;
        }
      }
    }
  } catch (error) {
    // History lookup and replay share the budget; neither can clear an unmatched path on expiry.
    if (!(error instanceof CheckBudgetExpired)) throw error;
  }
  for (const path of pending) findings.push({ path, kind: 'edited' });
  return findings.sort((a, b) => a.path.localeCompare(b.path));
}
