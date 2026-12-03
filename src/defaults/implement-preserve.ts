import { LegError } from '../runner/legClient.mjs';
import { FAILURE_DETAIL_MAX } from '../runner/mask';
import { branchMatches, matchPatterns } from './course-pr';
import { recoverPrHead } from './recover-pr-head';
import { bareTicketId, execRaw, ticketsBranch } from './ticket-state';
import type { CloseCtx } from './pr-close';

/** Record the origin and configured default branch before the agent runs. */
export function preserveImplementWork(ctx: CloseCtx & { signal?: AbortSignal }, patterns: string[]): (failure: unknown) => Promise<unknown> {
  const git = (...args: string[]) => execRaw('git', args, ctx.checkout).trim();
  const remote = (push = false) => git('remote', 'get-url', ...(push ? ['--push'] : []), '--all', 'origin');
  let baseBranch: string, fetchUrl: string, pushUrl: string;
  try {
    baseBranch = ticketsBranch(ctx.checkout, ctx.default_branch);
    fetchUrl = remote();
    pushUrl = remote(true);
  } catch { return async (failure) => failure; }
  if ([fetchUrl, pushUrl].some((url) => !url || url.includes('\n'))) return async (failure) => failure;
  const checkOrigin = () => {
    if (fetchUrl !== remote() || pushUrl !== remote(true)) throw new Error('origin changed during the leg');
  };
  const id = bareTicketId(ctx.ticket);
  const home = ctx.ticket.home ?? '';
  const wanted = /^[\w.-]+$/.test(id) ? matchPatterns(patterns)
    .filter((p) => p.includes('{ticket}') && (!p.includes('{repository}') || /^[\w./-]+$/.test(home)))
    .map((p) => p.replaceAll('{ticket}', id).replaceAll('{repository}', home)) : [];
  return async (failure) => {
    if (ctx.signal?.aborted) return failure;
    const reason = failure instanceof Error ? failure.message : String(failure);
    const type = failure instanceof LegError ? failure.type : 'error.transient';
    let subject = 'implement work';
    let ref = '', head = '';
    const report = (errorType: string, label: string, outcome: string, why = '') => {
      // The runner logs the full error, but keeps only its bounded last line in the end.
      const short = head && label.length > FAILURE_DETAIL_MAX
        ? `\n${outcome} ${head} (${ref}; full ref in leg log)` : '';
      return new LegError(errorType, `${reason}\n${label}${why}${short}`);
    };
    try {
      const current = git('branch', '--show-current');
      const branches = git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n')
        .filter((branch) => branch && branch !== baseBranch && wanted.some((p) => branchMatches(p, branch)));
      const branch = branches.includes(current) ? current : branches.length === 1 ? branches[0] : null;
      if (!branch) return failure;
      ref = `refs/heads/${branch}`;
      head = git('rev-parse', '--verify', `${ref}^{commit}`);
      subject = `${branch} at ${head}`;
      checkOrigin();
      const configuredBase = ctx.default_branch ? `refs/heads/${baseBranch}` : undefined;
      const recovered = await recoverPrHead(ctx.checkout, ref, head, checkOrigin, ctx.signal, configuredBase);
      if (!recovered) return failure;
      if (recovered === 'already') {
        return report(type, `Work already on origin: ${subject}`, 'Already on origin:');
      }
      return report(type, `Preserved ${subject} on origin`, 'Preserved on origin:');
    } catch (e) {
      if (ctx.signal?.aborted) return failure;
      if (head && e instanceof LegError && e.type === 'error.transient') {
        // Put the SHA first so the bounded end retains it even for a long ref.
        return new LegError(e.type, `${head} on ${ref.slice('refs/heads/'.length)}: ${e.message}`);
      }
      const why = e instanceof Error ? e.message.split('\n')[0] : String(e);
      return report(e instanceof LegError ? e.type : type, `Could not preserve ${subject}`, 'Could not preserve', `: ${why}`);
    }
  };
}
