import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { git, gitText } from '../../src/defaults/git.mjs';

const generator = 'scripts/baton-cli.mjs';
const entrypoint = 'scripts/write-standard-sources.mjs';
// Conservative superset: esbuild follows imports across these directories; the wrapper
// scripts, dependency lock and TypeScript resolution are also part of a regeneration.
export const bundleInputs = ['src', 'scripts', 'cli', 'package.json', 'package-lock.json', 'tsconfig*.json', '.npmrc', '.gitattributes'];

const quietGit = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const refExists = (root, ref) => quietGit(root, 'show-ref', '--verify', '--quiet', ref).status === 0;
const remoteHead = (root) => quietGit(root, 'symbolic-ref', '-q', 'refs/remotes/origin/HEAD').stdout.trim();

export function fetchedDefault(root, { unshallow = false } = {}) {
  const advertised = gitText(root, 'ls-remote', '--symref', 'origin', 'HEAD').match(/^ref: refs\/heads\/(.+)\tHEAD$/m);
  if (!advertised) throw new Error('origin does not advertise a default branch');
  const branch = advertised[1];
  const ref = `refs/remotes/origin/${branch}`;
  git(root, ['fetch', '--no-tags', ...(unshallow ? ['--unshallow'] : []), 'origin', `+refs/heads/${branch}:${ref}`], { timeoutMs: 180_000 });
  return { branch, ref };
}

function tree(root, commit, paths) {
  const entries = git(root, ['ls-tree', '-r', '-z', commit, '--', ...paths]);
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
    return await use({ checkout, generate(commit) {
      if (attached) git(root, ['worktree', 'remove', '--force', checkout]);
      attached = false;
      rmSync(output, { recursive: true, force: true });
      git(root, ['worktree', 'add', '--detach', '--quiet', checkout, commit]);
      attached = true;
      const inputs = tree(root, commit, manifests);
      if (inputs.has('package-lock.json')) {
        const key = manifests.map((path) => inputs.get(path) ?? '').join('\n');
        const cached = dependencies.get(key);
        if (cached) symlinkSync(cached, join(checkout, 'node_modules'), 'dir');
        else {
          execFileSync('npm', ['ci', '--ignore-scripts'], { cwd: checkout, timeout: 300_000 });
          const cache = join(scratch, `deps-${dependencies.size}`);
          mkdirSync(cache);
          // Node follows the symlink, so the real install also needs a node_modules ancestor.
          const installed = join(cache, 'node_modules');
          renameSync(join(checkout, 'node_modules'), installed);
          dependencies.set(key, installed);
          symlinkSync(installed, join(checkout, 'node_modules'), 'dir');
        }
      }
      execFileSync(process.execPath, ['--input-type=module', '-e',
        `const { default: defaults } = await import('./${generator}'); await defaults.writeStandardSources(process.argv[1]);`, output],
      { cwd: checkout, timeout: 180_000 });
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
    try { if (attached) git(root, ['worktree', 'remove', '--force', checkout]); }
    finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}

export async function checkBundles(root, builds) {
  const head = gitText(root, 'rev-parse', 'HEAD');
  const expected = await builds.generate(head);
  // Standard trees are wholly generated; the home tree also has local overrides.
  const committed = tree(root, head, ['.baton/courses']);
  for (const path of committed.keys()) {
    if (!path.startsWith('.baton/courses/standard-') && !expected.has(path)) committed.delete(path);
  }
  const pending = new Set([...expected.keys(), ...committed.keys()]);
  for (const path of pending) {
    if (committed.get(path) === expected.get(path)?.entry) pending.delete(path);
  }
  if (!pending.size) return [];

  const findings = [];
  const shallow = gitText(root, 'rev-parse', '--is-shallow-repository') === 'true';
  let ref = remoteHead(root) || 'refs/remotes/origin/main';
  if (shallow || !refExists(root, ref)) {
    if (quietGit(root, 'remote', 'get-url', 'origin').status === 0) ref = fetchedDefault(root, { unshallow: shallow }).ref;
    else if (!shallow && refExists(root, 'refs/heads/main')) ref = 'refs/heads/main';
    else throw new Error('Cannot classify bundle drift without the default branch and its history');
  }
  const base = gitText(root, 'rev-parse', ref);
  const missing = [...pending].filter((path) => !committed.has(path) && expected.get(path)?.entry);
  if (missing.length) {
    // Historical absence explains an unrefreshed output, not a deletion since the branch forked.
    const fork = gitText(root, 'merge-base', head, base);
    for (const path of tree(root, fork, missing.map((path) => `:(literal)${path}`)).keys()) {
      findings.push({ path, kind: 'edited' });
      pending.delete(path);
    }
  }
  const history = (...paths) => gitText(root, 'log', '--first-parent', '--format=%H', base, '--', ...paths).split('\n').filter(Boolean);
  // Try landed bundle changes first (normally one build), then replay each first-parent
  // input change. The latter also covers outputs that were never checked in at that commit.
  const driftPaths = [...pending].map((path) => `:(literal)${path}`);
  for (const commit of new Set([base, ...history(...driftPaths), ...history(...bundleInputs)])) {
    if (!pending.size) break;
    if (commit !== head && !tree(root, commit, [entrypoint]).has(entrypoint)) continue;
    const snapshot = commit === head ? expected : await builds.generate(commit);
    for (const path of pending) {
      if (committed.get(path) !== snapshot.get(path)?.entry) continue;
      findings.push({ path, kind: 'stale' });
      pending.delete(path);
    }
  }
  for (const path of pending) findings.push({ path, kind: 'edited' });
  return findings.sort((a, b) => a.path.localeCompare(b.path));
}
