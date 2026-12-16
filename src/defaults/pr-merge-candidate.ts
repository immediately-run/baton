// B-364: prepare the same PR + default branch tree for the test gate and for fix (S-BTN-230).
import { LegError } from '../runner/legClient.mjs';
import { execRaw, ticketsBranch } from './ticket-state';
import { retryPush } from './push-failure';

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

export function fetchPrHead(checkout: string, branch: string, oid?: string): string {
  checkoutGit(checkout, 'check-ref-format', `refs/heads/${branch}`);
  checkoutGit(checkout, 'fetch', '-q', '--no-tags', 'origin', `refs/heads/${branch}`);
  const head = checkoutGit(checkout, 'rev-parse', 'FETCH_HEAD');
  if (oid && head !== oid) throw new LegError('error.blocked', `the mapped PR branch ${branch} moved during the forge read; retry on its current head`);
  return head;
}

export class LandingBaseMoved extends LegError {
  constructor() { super('error.blocked', 'the tested candidate push was refused (stale info): the default branch moved'); }
}

/** S-BTN-439: land only the tree Baton tested, as a child of the tested default tip. */
export async function landTestedCandidate(checkout: string, branch: string, gate: { base: string; head: string; tested: string; tree: string; commit?: string }, signal?: AbortSignal) {
  const { base, head, tested, tree } = gate;
  const git = (...args: string[]) => checkoutGit(checkout, ...args);
  const ref = `refs/heads/${branch}`;
  let candidate = gate.commit;
  if (candidate) {
    if (head !== tested || git('show', '-s', '--format=%T %P', candidate) !== `${tree} ${base} ${head}`) {
      throw new LegError('error.transient', 'the tested candidate no longer matches its recorded tree and parents');
    }
  } else {
    // Older graphs test the tree and then add a tree-identical marker to the PR head.
    const candidateTree = git('merge-tree', '--write-tree', tested, base);
    if (candidateTree !== tree) throw new LegError('error.transient', 'the reconstructed merge tree differs from the green gate; retest before merging');
    candidate = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'Merge tested PR candidate');
  }
  try {
    // A plain push could accept a concurrently advanced base that is already an ancestor
    // through the other parent. Use an explicit lease for equality, not to permit a rewind.
    await retryPush(() => {
      try {
        git('push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${ref}:${base}`, 'origin', `${candidate}:${ref}`);
      } catch (e) {
        const status = String((e as { stdout?: string }).stdout ?? '');
        if (status.split('\n').some((line) => line.startsWith('!\t') && line.endsWith('\t[rejected] (stale info)'))) throw new LandingBaseMoved();
        throw e;
      }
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
