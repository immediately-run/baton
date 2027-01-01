// B-364: prepare the same PR + default branch tree for the test gate and for fix (S-BTN-230).
import { LegError } from '../runner/legClient.mjs';
import { git as readGit } from './git.mjs';
import { execRaw, ticketsBranch } from './ticket-state';
import { retryPush } from './push-failure';
import { verificationCause } from './verification-cause';

const checkoutGit = (cwd: string, ...args: string[]): string => execRaw('git', args, cwd).trim();

export function fetchDefault(checkout: string, named: string | null | undefined): string {
  const branch = ticketsBranch(checkout, named);
  checkoutGit(checkout, 'fetch', '-q', '--no-tags', 'origin', `refs/heads/${branch}`);
  return checkoutGit(checkout, 'rev-parse', 'FETCH_HEAD');
}

/** Leave actual index conflicts for the fix agent. Other git failures are setup failures. */
export function mergeDefault(checkout: string, base: string): 'clean' | 'conflict' {
  try {
    checkoutGit(checkout, 'merge', '--no-ff', '--no-edit', '--no-autostash', base);
    return 'clean';
  } catch (e) {
    if (checkoutGit(checkout, 'ls-files', '--unmerged') !== '') return 'conflict';
    throw e;
  }
}

export function fetchPrHead(checkout: string, branch: string, oid?: string, remote = 'origin'): string {
  checkoutGit(checkout, 'check-ref-format', `refs/heads/${branch}`);
  checkoutGit(checkout, 'fetch', '-q', '--no-tags', '--', remote, `refs/heads/${branch}`);
  const head = checkoutGit(checkout, 'rev-parse', 'FETCH_HEAD');
  if (oid && head !== oid) throw new LegError('error.blocked', `the mapped PR branch ${branch} moved during the forge read; retry on its current head`);
  return head;
}

/** Rebuild the tree the gate tested from its recorded inputs, in the gate's merge order. The gate
 *  names the tree only in its marker's text, so a fetch of the marker does not bring the tree. */
export function testedCandidateTree(checkout: string, { base, tested, tree }: { base: string; tested: string; tree: string }): string {
  let candidate: string;
  try { candidate = checkoutGit(checkout, 'merge-tree', '--write-tree', tested, base); }
  catch (e) {
    // Exit 1 is a conflict: git still prints a tree, one with conflict markers that no gate tested.
    throw new LegError('error.transient', (e as { status?: number | null }).status === 1
      ? 'the recorded candidate no longer merges cleanly; retest before merging'
      : `cannot reconstruct the tested merge tree: ${verificationCause(e)}`);
  }
  if (candidate !== tree) throw new LegError('error.transient', 'the reconstructed merge tree differs from the green gate; retest before merging');
  return candidate;
}

/** Keep the exact destination, including spaces in local paths. Never put
 * credentials embedded in HTTP remotes on a transfer command line. */
export function landingOrigin(checkout: string, expected?: string) {
  const resolved = (...flags: string[]) => execRaw('git', ['remote', 'get-url', ...flags, '--all', 'origin'], checkout).replace(/\n$/, '');
  const url = resolved();
  if (!url || /[\r\n]/.test(url) || (expected != null && url !== expected) || resolved('--push') !== url) {
    throw new LegError('error.blocked', 'the home fetch or push target changed or is ambiguous');
  }
  if (/^https?:\/\/(?:[^/]*@|.*[?#])/i.test(url)) throw new LegError('error.blocked', 'use a credential-free home URL for tested landing');
  // An explicit remote.pushurl suppresses pushInsteadOf for the named
  // remote. Passing its resolved URL literally would enable rewriting again.
  let rules = '';
  // GIT_CONFIG redirects only the config subcommand, never the transfer.
  try { rules = readGit(checkout, ['config', '--null', '--get-regexp', '^url\\..*\\.(pushinsteadof|insteadof)$'], { env: { GIT_CONFIG: undefined } }); }
  catch (e) { if ((e as { status?: number }).status !== 1) throw e; } // No matching settings.
  if (rules.split('\0').some((entry) => entry && url.startsWith(entry.slice(entry.indexOf('\n') + 1)))
      || checkoutGit(checkout, 'remote').split('\n').includes(url)) {
    throw new LegError('error.blocked', 'the resolved home destination would be interpreted again by Git');
  }
  return url;
}

/** S-BTN-439: land only the tree Baton tested, as a child of the tested default tip. */
export async function landTestedCandidate(checkout: string, branch: string, gate: { base: string; head: string; tested: string; tree: string }, origin: string, signal?: AbortSignal) {
  const { base, head } = gate;
  const git = (...args: string[]) => checkoutGit(checkout, ...args);
  const ref = `refs/heads/${branch}`;
  const tree = testedCandidateTree(checkout, gate);
  // The marker is tree-identical to the tested head. Include it so the forge sees the live
  // PR head delivered. The base is a direct parent, so the leased update can only fast-forward.
  const candidate = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'Merge tested PR candidate');
  try {
    // A plain push could accept a concurrently advanced base that is already an ancestor
    // through the other parent. Use an explicit lease for equality, not to permit a rewind.
    await retryPush(() => {
      landingOrigin(checkout, origin);
      return git('push', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${ref}:${base}`, '--', origin, `${candidate}:${ref}`);
    }, signal);
  } catch (e) {
    if (e instanceof LegError || signal?.aborted) throw e;
    throw new LegError('error.transient', `the tested candidate push was not confirmed; verify delivery and retest if the base moved: ${String(e)}`);
  }
  return candidate;
}

export async function prepareFix(checkout: string, branch: string, defaultBranch: string | null | undefined, oid?: string, signal?: AbortSignal) {
  const base = fetchDefault(checkout, defaultBranch);
  const head = fetchPrHead(checkout, branch, oid);
  if (checkoutGit(checkout, 'branch', '--show-current') !== branch) {
    if (checkoutGit(checkout, 'branch', '--list', branch)) checkoutGit(checkout, 'switch', branch);
    else checkoutGit(checkout, 'switch', '-c', branch, head);
  }
  checkoutGit(checkout, 'merge', '--ff-only', '--no-autostash', head);
  if (checkoutGit(checkout, 'rev-parse', 'HEAD') !== head) {
    throw new Error(`local ${branch} is ahead of the fetched PR; refusing to push existing local commits`);
  }
  const outcome = mergeDefault(checkout, base);
  const merged = checkoutGit(checkout, 'rev-parse', 'HEAD');
  if (outcome === 'clean' && merged !== head) {
    await retryPush(() => checkoutGit(checkout, 'push', 'origin', `${merged}:refs/heads/${branch}`), signal);
  }
  return { outcome, head, base, merged };
}
