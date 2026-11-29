// B-364: prepare the same PR + default branch tree for the test gate and for fix (S-BTN-230).
import { execRaw, ticketsBranch } from './ticket-state';
import { pushFailure } from './push-failure';

export const checkoutGit = (cwd: string, ...args: string[]): string => execRaw('git', args, cwd).trim();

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

export function prepareFix(checkout: string, branch: string, defaultBranch: string | null | undefined) {
  const base = fetchDefault(checkout, defaultBranch);
  checkoutGit(checkout, 'fetch', '-q', '--no-tags', 'origin', `refs/heads/${branch}`);
  const head = checkoutGit(checkout, 'rev-parse', 'FETCH_HEAD');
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
    try { checkoutGit(checkout, 'push', 'origin', `${merged}:refs/heads/${branch}`); }
    catch (e) { throw pushFailure(e); }
  }
  return outcome;
}
