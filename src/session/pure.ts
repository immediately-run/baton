// pure.ts — the decisions of a person's session claim client (BATON_SPEC §9 R-BTN-372, §6.3
// R-BTN-26; B-328) that need no network, git or clock: the forge path a remote names, the branch
// a claim continues or starts, whether the pre-push fence lets a push through, and how a session
// claim's renewal is paced. Unit-tested in test/unit/session-pure.test.ts.

/** The forge path (`owner/name`) a git remote URL names, as the fence asks `branch-holder` with
 *  it: `https://host/owner/name(.git)`, `ssh://git@host/owner/name.git` or `git@host:owner/name.git`.
 *  Null for a remote that names no forge path (a local path), which the fence cannot ask about. */
export function forgePath(remote: string): string | null {
  const scp = /^[\w.-]+@[\w.-]+:([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote);
  if (scp) return scp[1];
  const url = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?[^/]+\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote);
  return url ? url[1] : null;
}

/** The glob of a course's branch pattern (R-BTN-25), as git matches it: `{ticket}` and
 *  `{repository}` already filled by Baton's brief; `*` stays a glob. */
export function branchGlob(pattern: string): RegExp {
  const esc = pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^\\s]*');
  return new RegExp(`^${esc}$`);
}

/**
 * The branch a session claim works on (R-BTN-25): the ticket's existing branch when the remote
 * has one matching the pattern — the newest by name when several do, as a continuation never
 * starts a second branch — else a new one, the pattern's `*` filled with `session`.
 */
export function chooseBranch(pattern: string, remoteBranches: string[]): { branch: string; existing: boolean } {
  const glob = branchGlob(pattern);
  const matching = remoteBranches.filter((b) => glob.test(b)).sort();
  if (matching.length) return { branch: matching[matching.length - 1], existing: true };
  return { branch: pattern.includes('*') ? pattern.replace('*', 'session') : pattern, existing: false };
}

/** `branch-holder`'s answer to a person's key (§14). */
export interface HolderAnswer {
  tickets: string[];
  held_by_other: boolean;
  fence_pending: boolean;
  held_by_you?: boolean;
}

/**
 * The pre-push fence's verdict on one branch (R-BTN-26 for a session claim, R-BTN-372): a branch
 * that maps to no ticket is not the fence's; one that does passes only while the person holds a
 * live session claim on it and no one else holds it or is fence-pending. A lapsed claim holds
 * none, so the push after a lapse is refused.
 */
export function fenceVerdict(branch: string, a: HolderAnswer): { ok: true } | { ok: false; why: string } {
  if (!a.tickets.length) return { ok: true };
  const names = a.tickets.join(', ');
  if (a.held_by_other) return { ok: false, why: `${branch} maps to ${names}, which another holder holds` };
  if (a.fence_pending) return { ok: false, why: `${branch} maps to ${names}, whose last claim was reaped and is fence-pending` };
  if (a.held_by_you !== true) return { ok: false, why: `${branch} maps to ${names}, and you hold no live session claim on it (it lapsed or ended): claim it again with \`baton session claim\`` };
  return { ok: true };
}

/** How often the holder renews (R-BTN-372): a third of the lease, at most five minutes and at
 *  least thirty seconds — three renewals fit in every lease, so one lost call never lapses it. */
export function renewEveryMs(leaseTimeoutS: number): number {
  return Math.min(300_000, Math.max(30_000, Math.floor((leaseTimeoutS * 1000) / 3)));
}

/** One line of git's pre-push input: `<local ref> <local sha> <remote ref> <remote sha>`. The
 *  branch it pushes to, or null for a deletion or a ref that is no branch. */
export function pushedBranch(line: string): string | null {
  const [localRef, localSha, remoteRef] = line.trim().split(/\s+/);
  if (!localRef || !remoteRef || /^0+$/.test(localSha ?? '')) return null;
  return remoteRef.startsWith('refs/heads/') ? remoteRef.slice('refs/heads/'.length) : null;
}
