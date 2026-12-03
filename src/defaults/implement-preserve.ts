import { LegError } from '../runner/legClient.mjs';
import { FAILURE_DETAIL_MAX } from '../runner/mask';
import { branchMatches, matchPatterns } from './course-pr';
import { fetchDefault } from './pr-merge-candidate';
import { pushFailure } from './push-failure';
import { bareTicketId, execRaw, ticketsBranch } from './ticket-state';
import type { CloseCtx } from './pr-close';

/** Prepare before the agent runs so its edits cannot change the remote or base we use. */
export function preserveImplementWork(ctx: CloseCtx, patterns: string[]): (failure: unknown) => unknown {
  const git = (...args: string[]) => execRaw('git', args, ctx.checkout).trim();
  const remote = (push = false) => git('remote', 'get-url', ...(push ? ['--push'] : []), '--all', 'origin');
  let baseBranch: string, fetchUrl: string, pushUrl: string;
  try {
    baseBranch = ticketsBranch(ctx.checkout, ctx.default_branch);
    fetchUrl = remote();
    pushUrl = remote(true);
  } catch { return (failure) => failure; }
  if ([fetchUrl, pushUrl].some((url) => !url || url.includes('\n'))) return (failure) => failure;
  const wanted = matchPatterns(patterns).map((p) => p.replace(/\{ticket\}/g, bareTicketId(ctx.ticket)));
  return (failure) => {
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
      head = git('rev-parse', '--verify', ref);
      subject = `${branch} at ${head}`;
      if (fetchUrl !== remote() || pushUrl !== remote(true)) throw new Error('origin changed during the leg');
      const base = fetchDefault(ctx.checkout, baseBranch);
      if (!git('rev-list', '-1', `${base}..${head}`)) return failure;
      if (git('ls-remote', '--heads', 'origin', ref).split('\t')[0] === head) {
        return report(type, `Work already on origin: ${subject}`, 'Already on origin:');
      }
      try { git('push', '--no-force', '--no-follow-tags', 'origin', `${head}:${ref}`); }
      catch (e) { throw pushFailure(e); }
      return report(type, `Preserved ${subject} on origin`, 'Preserved on origin:');
    } catch (e) {
      const why = e instanceof Error ? e.message.split('\n')[0] : String(e);
      return report(e instanceof LegError ? e.type : type, `Could not preserve ${subject}`, 'Could not preserve', `: ${why}`);
    }
  };
}
