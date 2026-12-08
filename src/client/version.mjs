// version.mjs — which client this CLI is (BATON_SPEC §11.3 R-BTN-197, B-254): the package's
// version, whether the code runs from a git working tree (B-138's guard), and the
// `Baton-Client` value every request the CLI and the runner send. A leaf, as `sign.mjs` is: it
// imports only node: builtins, so the runner's bundle takes it without the CLI's graph, and the
// CLI takes it beside `workingTreeOf`'s other readers.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The version of the package this CLI ships in — the pin the B-138 refusal names. `cli/` reads
 *  the checkout's package.json, the bundled `dist/` the package's own; null when neither reads. */
/** @returns {string | null} */
export function packageVersion() {
  const dir = dirname(fileURLToPath(import.meta.url));
  // The source is under src/client/, but the built entry sits directly under dist/ or .local/.
  const root = basename(dir) === 'client' ? join(dir, '..', '..') : join(dir, '..');
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

/** B-138: the git working tree that owns the CLI's code — the directory holding the `.git` the
 *  CLI sits below — or null when no tree owns it (an npm install, npx's cache: a released copy,
 *  whose code no push changes). A checkout's `cli/` and a `dist/` built inside one are working
 *  trees: their code is what a push (a branch a leg checks out) leaves there. A `.git` above a
 *  `node_modules` boundary does not own the code below it — npm laid that down, no branch of
 *  the outer tree does (round 1, the dotfiles `$HOME`: a released copy installed under a `$HOME`
 *  that is itself a git repository is still a released copy). */
export function workingTreeOf(cliFile = fileURLToPath(import.meta.url)) {
  for (let dir = dirname(cliFile), parent = dirname(dir), base = basename(dir);; dir = parent, parent = dirname(dir), base = basename(dir)) {
    if (base === 'node_modules') return null;   // npm's boundary: no tree above it owns this code
    if (existsSync(join(dir, '.git'))) return dir;
    if (parent === dir) return null;
  }
}

/** R-BTN-197: the working tree's commit is build metadata, not semver precedence. */
export function clientVersion() {
  const version = `baton/${packageVersion() ?? '0.0.0'}`;
  const tree = workingTreeOf();
  if (!tree) return version;
  const head = spawnSync('git', ['--git-dir', join(tree, '.git'), 'rev-parse', '--verify', 'HEAD'],
    { cwd: tree, encoding: 'utf8', timeout: 5000 }).stdout?.trim();
  return `${version}+dev${head && /^[0-9a-f]{40,64}$/.test(head) ? `.${head.slice(0, 12)}` : ''}`;
}
