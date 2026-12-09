---
title: "Proposal: reuse a verified Baton test run in GitHub Actions"
description: "B-439 design for reusing an isolated run-tests result on the exact GitHub merge candidate, without trusting the PR or the runner that wrote it."
---

**Status:** proposed for owner decision; nothing is enabled by this PR.
See [B-439](../../tickets/B-439.mdx), [R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8)
and the [security model](../../docs/security-model.mdx#3-instructions-to-agents).

## Decision

Keep Actions as the fallback. Let an opted-in PR reuse only a clean full-suite result from an
independent test host. That host performs the `run-tests` execution; it does not merely verify
the implementing runner's report, nor run an extra copy just to endorse it. A second host is a
rollout prerequisite, not proof of independence. If isolation or forge enforcement cannot be
established, do not enable reuse. If [B-438](../../tickets/archive/B-438.mdx) made
the remaining savings too small to justify another trust boundary, decline the proposal.

## What Baton verifies and retains

- The verifier's supervisor uses a deployment-pinned driver and a fresh credential-free sandbox.
  The supervisor resolves the mapped PR from the forge, reads the current head and the default
  tip, and checks out GitHub's test merge commit after verifying its two parents in order (base,
  head). It measures that commit's tree before execution. If the forge candidate is unavailable,
  conflicting or inconsistent, there is no reusable result. Tests may write scratch files but
  cannot change the measured input or the supervisor's record. Start from the candidate's lockfile
  in an isolated install, not the implementing runner's `node_modules` or cache.
- Bind the record to the arena, immutable forge repository ID, PR number, base ref, PR head,
  base commit, merge commit and tree ID, plus the test recipe version, verifier identity, Baton
  `run-tests` run ID, completion time and result. The recipe is controlled independently of the
  PR: the same full `test:no-quint` suite, report settings and compatible runtime, dependency
  install and execution profile as Actions. A generic green, a timeout rescued by a per-file
  rerun, a waived gate, or a partial suite is not a reusable green. Report files and test output
  are diagnostics, not authority to change the supervisor-observed outcome.
- Baton authenticates the supervisor's separately scoped service credential and admits only the
  service identity the arena owner named for this evidence (see [R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8)).
  It validates the tuple against the issued run binding and accepts only its authorized terminal
  result; the ordinary claim holder cannot post or override it. Use a typed attestation, not a
  board post or a new interpretation of a generic `run-tests` advance. Baton verifies the writer,
  scope and run binding, not that tests actually executed; the isolated supervisor vouches for
  that. GitHub independently checks the forge tuple. Core does not run tests or acquire course
  or GitHub-specific policy; the reuse predicate belongs to the CI and landing integration.
- Only a current, unexpired green under the active recipe and verifier authorization counts.
  A push (even a tree-identical one), default-head move, newer red or pending run for the same
  tuple, revoked writer or lost record makes reuse unavailable. A failed, cancelled or superseded
  attempt cannot publish a reusable green late. Old records remain diagnostic; a ref returning
  to its old SHA is not permission to resurrect one. Bind the run to the landing integration's
  ref-update generation, advanced on every accepted update of either ref, including deletion
  or recreation. If continuity cannot be established, invalidate reuse and stay in shadow mode.

The current `run-tests` path pushes an empty marker commit *after* testing. That push changes
the head and invalidates the old tuple; `Baton-Tested-Tree` is not an exception. For the opt-in
path, migrate the course's test routing and freshness reads to Baton evidence before dispensing
with the marker push. Keep the existing marker path for other runs. Verify in shadow mode that
red and conflict still route to fix, green still releases the review gate, and a moved base or
head still reopens it. Do not write reuse records against a guessed successor head.

## How Actions consumes it

The decision runs in a forge-enforced required workflow loaded from an owner-controlled source,
not from the PR checkout. Pin its verifier code and actions; do the lookup before executing any
candidate code, in a separate job on a fresh runner. Read PR identity and refs from the forge,
not the PR body or branch names supplied by a ticket. Compare the live head and base, candidate
parents and merge commit/tree with the immutable checkout this run is testing. If the forge
cannot prove the same candidate, use the full-suite path.

For Baton's public repository, use a small read-only HTTPS lookup at a pinned Baton origin. It
answers only for an exact, public candidate with a current qualifying record. Expose no board,
ticket, run log, key identity or private repository data; a negative answer need not distinguish
missing evidence from ineligibility. There is no Baton secret in Actions. The verifier's write
credential lives only on the supervisor, never in the test sandbox. The decision job uses only
read-only forge access. Treat malformed replies, mismatches and timeouts as misses. The protected
workflow records which path ran (`suite ran` or `suite reused`, with the exact candidate and
evidence ID on reuse). The landing gate reads that result from the trusted workflow run, not from
a PR job's output or an unauthenticated status with the same name. The skip result alone is
never sufficient to land.

## GitHub landing gate

Use a dedicated landing GitHub App, not GitHub's merge queue, for this opt-in. The queue creates
its own group commit and is not a consumer of a PR test-merge result. On GitHub, protect the
default ref so only the landing service can update it on the ordinary path. Only App-managed PR
head refs are eligible for reuse: the author submits a commit from a working branch and the App
publishes it to the protected PR head. The App serializes updates to those heads and the base
with landing. No author, ordinary runner, workflow or test supervisor can write those refs or
use the landing credential. Unmanaged PRs are never skip-eligible: they run the full suite and
land through the ordinary protected PR merge path, with an expected head and strict up-to-date
required checks. The landing service must serialize those default-ref writes too, using a
credential without the direct-update exception on that path. For any separately authorized human
break-glass path, turn off reuse and require the independent suite before accepting merges.
Without enforceable ref restrictions, keep reuse disabled.

1. For an eligible PR at head `H` over base `B`, pin the forge's two-parent test merge commit
   `M`, tree `T`, for the verifier and the protected Actions run. Once the verifier completes
   green, CI can skip the suite for exactly `M` and still finish the independent checks. A moved
   base or head requires a new candidate, even if its tree is unchanged.
2. Before dispatching the ref update, the App locks the candidate refs against its other writes,
   reads them live, and verifies the PR is still open against that base and has the required
   reviews, protected-path approvals and required CI results for this candidate. On the reuse path
   the App authenticates to Baton with a separate admission credential and asks it to consume the
   exact evidence ID for this single landing attempt. Baton compares and consumes it atomically
   against the current attempt, policy, key status, recipe and expiry, serialized with changes to
   that evidence. Admission is not reusable and does not grant any forge permission.
3. If all checks pass, the App fast-forwards the default ref from `B` to `M`, with `B` as the
   expected old value. It publishes the tested commit itself, not a squash, rebase or regenerated
   merge. The forge still restricts the ref update to the App; the App enforces the review and
   CI requirements before using that permission. An unexpected ref value aborts landing. Audit
   the PR, candidate, workflow and attempted ref update with the admission identifier.

The compare-and-consume is the final evidence decision for the one in-flight ref update. An
expiry, newer pending or red attempt, revocation or disable ordered **before** it rejects the
skip, even when GitHub still shows green on `M`. The App then requires a protected Actions run
that actually executes and passes the suite for the current candidate before reconsidering
landing. An invalidation ordered **after** admission cannot recall an in-flight write to GitHub;
it blocks any subsequent attempt. Dispatch immediately under the ref lock; do not queue or retry
an admitted write. On a timeout or crash, fence other ref writes and reconcile the uncertain
update with the forge before unblocking the refs. Any new attempt starts with a new admission
decision. An implementation must demonstrate those ordering and recovery properties, not assume
that changing a published check asynchronously closes the race.

Only the PR's full-suite step becomes conditional on reuse. Typecheck, every `check:*` that is
part of PR CI (including the package check), and the ticket-PR view still run on every PR.
Preserve the standalone ticket renderer check whenever the suite does not run. The proposed PR
gate replaces today's ticket-only suite exemption: without verified evidence, even a ticket-only
PR runs the full suite. Measure that extra cost in rollout. The release path is unchanged, and
`baton-deploy.yml` still runs the suite on `main` before any deploy. Reuse never grants approval,
posts a merge authorization, or relaxes protected paths or the deploy gate.

## Trust and rollout

Today the implementing runner can lie about its leg, but an independent Actions suite can still
catch a failure before landing. After this change, an ordinary compromised runner still cannot
remove that suite by lying: its marker, comments, PR text, course outputs and board posts never
authorize reuse. To suppress the independent suite without a real passing run requires control
of the isolated verifier, Baton's record or the forge enforcement path. A compromised verifier
could remove one defense that exists today: it could falsely report green for the current
candidate, so a suite failure might first be caught by the main test job, after merge. The other
PR checks and approvals still apply; no reuse result deploys code. Unlike the verifier, the
landing App has authority to update the default ref. Compromise of that isolated App can bypass
the checks it enforces; it must never execute candidate code or share the verifier's credential
or host trust boundary. Neither setup proves that PR-authored tests are adequate, and both
depend on their execution environment. A verifier that shares the implementer's credentials,
mutable caches or host trust boundary is not independent.

Before enabling, require owner approval of this tradeoff, a second host serving tests under
load, and verified isolation, suite parity and forge enforcement. Measure eligible matches,
actual Actions suite runs saved, and fallback latency while the suite still runs. Start with a
bounded lookup, not an unbounded wait for Baton: if Actions starts first, it may still run the
suite. Count the new ticket-only suite runs and the cost of the landing App against the savings.
Prove on a disposable GitHub repository that only the App can publish the exact candidate,
ordinary approvals and CI are preserved, and GitHub records the PR as merged. If that path does
not work or the net savings do not justify it, leave reuse disabled. To disable reuse or revoke
the verifier, refuse new reuse admissions, reconcile any in-flight update, and require full-suite
runs for all remaining candidates, including those with an already-green skip check.

## Acceptance scenarios for an implementation PR

Use the fake forge and an isolated verifier fixture. Assert whether the Actions suite runs,
not just whether a record is returned. Allocate scenario IDs with the implementation.

| Candidate and evidence | Expected Actions suite |
| --- | --- |
| Current candidate, exact tuple, authorized verified full-suite green | Skip only the suite; after other checks and approvals, the App consumes that green and lands the same commit, with no second PR suite |
| Green for another merged tree, base, head, repo or PR | Run |
| Red, incomplete run, or timeout-file rerun green | Run |
| Previously green, then head push or default advance (including unchanged tree) | Run; the old check cannot authorize landing |
| PR text, comment, commit marker or ordinary runner claims green; no verified green | Run |
| Revoked verifier, lost record, lookup failure or recipe change | Run |
| Skip check already green, same candidate, then evidence expires, is superseded by pending or red, or is revoked before final admission | Ref stays put despite the green check; require an actual passing Actions suite for that candidate before landing |
| Uncertain ref update after admission | No second write on that admission; reconcile before allowing other ref writes |
| Ticket-only PR with no verified green | Run the full suite and the independent PR checks |
| Main deploy or a merge-queue group in shadow mode | Run before deploy or landing; the group does not inherit the PR's skip |

**Owner decision requested in this design PR:** approve this boundary and staged rollout, or
keep the independent Actions suite. Approval is not permission to start implementation before
the second test host is serving tests.
