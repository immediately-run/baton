// pr-close.ts — the close of the standard courses that read PRs, `create-pr`, `review-pr` and
// `create-spec` (BATON_SPEC §6.13, R-BTN-83, R-BTN-74, R-BTN-131): the closing marker from a
// validated result, written where these courses' convention puts it.
// - `review`: the verdict line, `<!-- baton:verdict approve|changes -->`; `adjudicate`: the
//   adjudication line, `<!-- baton:adjudicated merge|owner -->`; `conclude`: the conclusion line,
//   `<!-- baton:concluded -->` — each as a comment on the PR the agent named after its answer, else
//   on the checkout branch's PR (B-29), the lines the
//   station functions read, written by `close` from the result the agent returned, not by the
//   agent (R-BTN-83). Its URL is the evidence.
// - the marker legs, `create-spec`'s `converse` and `address` — the only PR-course legs whose
//   station function READS a line: one JSON line in `.baton/markers.jsonl`, committed on the
//   default branch itself by `commitMarkerOnDefault` (`course-markers.ts`: git plumbing, fetch,
//   append, `commit-tree`, push — `HEAD` and the working tree untouched, so a checkout left on a
//   PR's branch or detached still writes the default branch the sync reads), and its sha is the
//   evidence. (B-96's review rounds 1 and 2: `converse` and `address` wait on such a line, so a
//   close that left it in an un-pushed checkout left the ticket waiting on a fact no sync saw;
//   and a line committed on `HEAD` landed in a PR, or nowhere.)
// - every other leg — `create-pr`'s `implement`, `fix` and `merge` — writes nothing: no comment,
//   no marker. Its evidence is the PR itself, which its `verify: 'pr'` checked, or nothing at all
//   (a merge is read from the forge's own PR state). A home `fix` records the observed remote
//   PR head; an `implement` that answered `delivered`
//   (B-257) names the default branch's commit it found the work in. A pushed `baton:` commit on a PR branch, or
//   an unpushed one carried by the next push, would move the head past the one the leg verified —
//   a change no course asked for.
// - `create-pr`'s `run-tests` (B-110) is the exception the gate needs: its close pushes an
//   EMPTY marker commit the run made on the PR head it tested (`testsClose`) — the gate's record,
//   `Baton-Tests`/`Baton-Tested`/`Baton-Claim` trailers and a red marker's failure tail — which
//   the sync counts only as the evidence Baton recorded for the claim. No comment anywhere: the
//   marker is git's, so a plain-git repository reads the same gate with no forge at all.
// `baton repo init` bundles this into each leg stub, so a stub imports nothing at run time.
import { LegError } from '../runner/legClient.mjs';
import { PR_URL, parsePrUrl } from '../core/forges';
import { forgeClient } from './forges';
import { fromRemote, targetOf, targetPr, type RegisteredTargets } from './forges/targets';
import { forgeHostSettings } from './forges/host-settings.mjs';
export { PR_URL };
import { closeTicket, exec, type Exec } from './ticket-state';
import { retryPush } from './push-failure';
import { GIT_TIMEOUT_MS } from './git.mjs';
import { checkOutputs } from '../core/validate';
import { recordedQuestion } from './review-question';
import { reviewedHeadsLine, type ReviewedHead } from './review-scope';
import { recordedManualDrafts } from './manual-drafts';

/** What `close` runs: `git` or `gh`, in the checkout, answering stdout. Tests inject it. */

export interface CloseCtx extends RegisteredTargets {
  checkout: string;
  ticket: { id: string; path?: string | null; home?: string | null };
  leg: string;
  run_id?: string;
  claim?: { nonce?: string };
  /** The repository's default branch (B-96's review round 2), where a marker leg's line goes:
   *  the claim answer's `default_branch`, which the runner hands the stub in
   *  `BATON_DEFAULT_BRANCH`. Absent — an older runner, a leg run by hand — the close reads
   *  `origin/HEAD`, else `main` (`ticketsBranch`). */
  default_branch?: string | null;
}

/** The legs whose close writes a line on a PR — `commentLine`'s — and so may name the PR. */
export const COMMENTING_LEGS: ReadonlySet<string> = new Set(['review', 'review-resolution', 'adjudicate', 'conclude']);

/** The verdict line a review's comment opens with (R-BTN-74). */
export const verdictLine = (verdict: 'approve' | 'changes'): string => `<!-- baton:verdict ${verdict} -->`;

/** The comment line each commenting leg writes from its result, or a refusal naming what is
 * missing. */
function commentLine(leg: string, result: { verdict?: unknown; adjudication?: unknown; outputs?: unknown }): string | null {
  if (leg === 'review' || leg === 'review-resolution') {
    if (leg === 'review' && result.verdict === 'owner' && recordedQuestion(checkOutputs(result.outputs))) {
      // Other forge readers must see a non-approval. Only the recorded typed output opens a question.
      return verdictLine('changes');
    }
    if (result?.verdict !== 'approve' && result?.verdict !== 'changes') {
      throw new LegError('error.contract-output', `the review returned no verdict (approve or changes), got ${JSON.stringify(result?.verdict)}`);
    }
    return verdictLine(result.verdict);
  }
  if (leg === 'adjudicate') {
    if (result?.adjudication !== 'merge' && result?.adjudication !== 'owner') {
      throw new LegError('error.contract-output', `the adjudication returned neither merge nor owner, got ${JSON.stringify(result?.adjudication)}`);
    }
    return `<!-- baton:adjudicated ${result.adjudication} -->`;
  }
  if (leg === 'conclude') return '<!-- baton:concluded -->';
  return null;
}

/** The PR-course legs whose station function reads a marker line (B-96): the interactive legs a
 *  course suspends on. A leg added here must have a station function that reads it back. */
const MARKER_LEGS = new Set(['converse', 'address']);

/** Write the closing marker, push it, and return its evidence: the comment's URL, the pushed
 *  commit's sha, or the head it ran on when the leg writes nothing. A comment needs no push — the
 *  forge is the record the sync reads. A ticket write does: the sync reads the ticket's own
 *  git history from the default branch, and a write left in an un-pushed checkout is one no
 *  reading sees (B-96's review round 1) — so it is committed on that branch itself (round 2). */
export async function prClose(ctx: CloseCtx, result: { reached?: string; next?: string | null; verdict?: unknown; adjudication?: unknown; pr?: unknown; delivered?: unknown; fixHead?: unknown; openBlockers?: number; outputs?: unknown; reviewedHeads?: ReviewedHead[] }, run: Exec = exec): Promise<string> {
  // The stub fetched the remote PR head; no closing comment or commit should replace it.
  if (ctx.leg === 'fix' && result.reached === 'fixed' && result.fixHead !== undefined) {
    if (typeof result.fixHead !== 'string' || !/^[0-9a-f]{40}$/.test(result.fixHead)) throw new LegError('error.contract-output', 'the fix leg returned no valid remote PR head');
    return result.fixHead;
  }
  // S-BTN-388: outputs go to Baton from the holder, not through PR comments.
  const comment = commentLine(ctx.leg, result);
  if (comment != null) {
    const blockers = ctx.leg === 'review' && result.verdict === 'changes' && Number.isSafeInteger(result.openBlockers) && result.openBlockers! > 0
      ? `Blocking findings: ${result.openBlockers}` : null;
    const heads = ctx.leg === 'review' ? reviewedHeadsLine(result.reviewedHeads) : null;
    const body = [comment, `baton: ${ctx.ticket.id} ${ctx.leg}, claim ${ctx.claim?.nonce ?? '?'}`, blockers, heads].filter(Boolean).join('\n');
    // On the named PR, or the checkout branch's one eligible PR (B-29).
    if (result?.pr != null && !(typeof result.pr === 'string' && PR_URL.test(result.pr))) throw new LegError('error.contract-output', `the ${ctx.leg} leg named no PR URL to write on, got ${JSON.stringify(result.pr)}`);
    const clientFor = (repo: NonNullable<ReturnType<typeof fromRemote>>) => forgeClient(repo, {
      run, checkout: ctx.checkout,
      ...(!ctx.forge_home && !forgeHostSettings(repo.forge, new URL(repo.webBase).host) ? { env: {} } : {}),
    });
    // A review names the PR it reviewed in reviewedHeads; write there when it names no other, so an
    // agent that left the checkout detached (`gh pr checkout --detach`) still closes (B-469, B-568).
    const reviewed = ctx.leg === 'review' && result.pr == null && Array.isArray(result.reviewedHeads)
      ? [...new Set(result.reviewedHeads.map((h) => h?.pr).filter((u): u is string => typeof u === 'string' && PR_URL.test(u)))] : [];
    if (result.pr == null && reviewed.length === 1) result = { ...result, pr: reviewed[0] };
    if (typeof result.pr === 'string') {
      const ref = parsePrUrl(result.pr);
      const legacy = !ctx.forge_home && ref ? fromRemote(`${new URL(result.pr).origin}/${ref.path}`, true) : null;
      const named = legacy && ref ? { repo: legacy, number: Number(ref.number) } : targetPr(ctx, result.pr);
      if (!named) throw new LegError('error.contract-output', 'the named PR does not belong to a registered forge repository');
      return clientFor(named.repo).comment(named.number, body);
    }
    const repo = ctx.forge_home ? targetOf(ctx) : fromRemote(run('git', ['remote', 'get-url', 'origin'], ctx.checkout), true);
    if (!repo) throw new LegError('error.contract-output', 'the checkout’s repository has no PR conversation');
    const client = clientFor(repo);
    const branch = run('git', ['branch', '--show-current'], ctx.checkout);
    const prs = branch ? (ctx.leg === 'conclude' ? await client.listPrs(branch) : await client.listOpenPrs(branch)) : [];
    const matches = prs.filter((p) => p.sameRepository !== false);
    if (matches.length !== 1) throw new LegError('error.contract-output', 'the checkout branch does not name exactly one eligible PR; name its URL explicitly');
    return client.comment(matches[0].number, body);
  }
  if (typeof result?.reached !== 'string' || result.reached === '') throw new LegError('error.contract-output', `the ${ctx.leg} leg returned no station reached`);
  // B-257: `implement` found the ticket already delivered — no branch, no PR, nothing to push.
  // The evidence is the commit on the default branch the stub verified, which the end records.
  if (ctx.leg === 'implement' && result.reached === 'delivered') {
    if (typeof result.delivered !== 'string' || !/^[0-9a-f]{40}$/.test(result.delivered)) throw new LegError('error.contract-output', `the implement leg reached delivered naming no verified commit, got ${JSON.stringify(result.delivered)}`);
    return result.delivered;
  }
  // Only the legs whose station function READS a marker (B-96): create-spec's interactive
  // converse and address. Every other PR-course leg (implement, fix, merge) writes no marker —
  // a pushed `baton:` commit on each PR branch would move the head past the one `verify: 'pr'`
  // checked, a change no course asked for.
  if (!MARKER_LEGS.has(ctx.leg)) return run('git', ['rev-parse', 'HEAD'], ctx.checkout);
  // Only the legs whose station function READS the ticket's own record (B-96, B-100):
  // create-spec's interactive converse and address. Every other PR-course leg (implement, fix,
  // merge) writes no state — a pushed `baton:` commit on each PR branch would move the head past
  // the one `verify: 'pr'` checked, a change no course asked for.
  // The ticket's own frontmatter is the record (B-100): the close writes the leg's machine
  // state into the ticket file — on the default branch itself, never on the checkout's `HEAD`,
  // which may sit on a PR's branch or be detached — with the boundary check, and its sha is the
  // evidence. No heading check here (round 1, finding 3): these legs' work is the conversation
  // and its PR, which may never land on the default branch (an owner who stops before the PR is
  // open still leaves the record); the marker courses' legs, whose work IS the ticket, keep it.
  return closeTicket({ ...ctx, heading: false }, result, run);
}

/** B-110: the `run-tests` gate's close — the push of the marker commit the run made, the gate's
 *  record in git and never on the forge. The run (in the leg's own process) tested the PR
 *  branch's fetched head in a scratch worktree and made the marker with `git commit-tree`: an
 *  empty-tree commit on that head — `Baton-Tests: green|red`, `Baton-Tested: <the head>`,
 *  `Baton-Claim: <nonce>`, a red marker's own paragraph naming the failing script's last lines —
 *  so the home checkout's branch and working tree are never touched. The close pushes it to the
 *  branch it tested, never forced: a branch that moved since the fetch refuses the push, and the
 *  leg fails rather than mark a head it did not test. Its sha is the evidence the advance
 *  carries, which Baton records against the claim — the one thing a station function counts a
 *  marker by (the owner, 2026-11-03, "Through Baton, not git"). The in-leg push retries
 *  fit inside the close's timeout. */
export async function testsClose(
  ctx: CloseCtx,
  result: { reached?: string; next?: string | null; tests?: unknown; branch?: unknown; tested?: unknown; marker?: unknown; pr?: unknown; outputs?: unknown },
  run: Exec = exec,
): Promise<string | null> {
  // B-364: only the forge probe can return this terminal outcome; no test marker exists.
  if (result?.reached === 'merged' && result.next === null && result.tests === undefined) return null;
  // B-255: the gate deferred to the CI of the ticket's PRs in other repositories (no PR branch at
  // home): nothing was tested here, so there is no marker to push and no evidence — the claim
  // suspends at its station and the sync reads that CI.
  if (result?.tests === 'waived') return null;
  if (result?.tests === 'ci') {
    const next = result.reached === 'reviewed' || result.reached === 'adjudicated' ? 'merge' : 'review';
    if ((result.next !== next && result.next !== null) || typeof result.reached !== 'string' || result.reached === '') throw new LegError('error.contract-output', 'the run-tests gate deferred to CI without suspending at its station');
    // No home marker. The verified draft's page is evidence; the recorded output binds its head.
    if (typeof result.pr === 'string' && PR_URL.test(result.pr) && result.next === null
      && recordedManualDrafts(checkOutputs(result.outputs)).some(({ url }) => url === result.pr)) return result.pr;
    return null;
  }
  if (result?.tests !== 'green' && result?.tests !== 'red') {
    throw new LegError('error.contract-output', `the run-tests gate returned neither green nor red, got ${JSON.stringify(result?.tests)}`);
  }
  if (typeof result?.reached !== 'string' || result.reached === '') throw new LegError('error.contract-output', 'the run-tests gate returned no station reached');
  const sha = /^[0-9a-f]{40}$/;
  if (typeof result.branch !== 'string' || result.branch === '' || result.branch.startsWith('-')) throw new LegError('error.contract-output', 'the run-tests gate returned no PR branch it tested');
  if (typeof result.tested !== 'string' || !sha.test(result.tested)) throw new LegError('error.contract-output', 'the run-tests gate returned no tested head');
  if (typeof result.marker !== 'string' || !sha.test(result.marker)) throw new LegError('error.contract-output', 'the run-tests gate returned no marker commit');
  await retryPush(() => run('git', ['push', 'origin', `${result.marker}:refs/heads/${result.branch}`], ctx.checkout, { timeoutMs: GIT_TIMEOUT_MS }));
  return result.marker;
}
