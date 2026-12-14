---
title: "Proposal: reuse a verified Baton test run in GitHub Actions"
description: "B-439 design for reusing an isolated run-tests result on the exact GitHub merge candidate, without trusting the PR or the runner that wrote it."
---

**Status:** feasibility proposal for owner decision, tickets: none yet; not a recommendation to ship suite reuse.
Nothing is enabled by this PR.
See [B-439](../../tickets/B-439.mdx), [R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8)
and the [security model](../../docs/security-model.mdx#3-instructions-to-agents).

## Decision

Keep today's Actions suite and landing rules. Consider only shadow measurement and a feasibility
investigation: a shadow match is diagnostic, cannot skip a check, and has no bearing on landing.
The contract below describes what a later design would have to enforce, not an available GitHub
landing path. Return for a separate owner decision with a concrete enforcement mechanism before
proposing to enable reuse.

Any future reuse would require a clean full-suite result from an independent test host. That
host would perform the `run-tests` execution, not verify the implementing runner's report or
run an extra copy just to endorse it. A second host is a prerequisite, not proof of independence.
If [B-438](../../tickets/archive/B-438.mdx) made the remaining savings too small to justify
another trust boundary, decline further work.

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

## What a future Actions integration would consume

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

## Unresolved GitHub landing gate

GitHub's [native PR merge request](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)
can compare the expected head `H`, but takes neither an expected destination ref nor an expected
base commit. A PR's target is mutable independently of the ref tips. For example, `main` and a
release branch can both point to `B`: if the target changes after admission, the head, base SHA
and tree can all still match while publication goes to the wrong branch. A lock on the landing
App's ref writes does not lock the PR target. Native rules on `main` protect that branch, not the
choice of destination. Neither another live read nor a post-merge audit closes this gap.

No protected configuration or native operation is identified here that binds the admitted
destination through publication while preserving native review and CI rules. Do not deploy the
App or issue a skip on the strength of the sequence below. A follow-up design must name the
forge-enforced operation or configuration, explain why PR target changes cannot invalidate its
binding, and verify it on a disposable repository, including retargeting to a branch at the same
SHA. A passing experiment without an enforcement mechanism is not sufficient. A direct ref
write is not a substitute for native enforcement of current PR approvals.

The candidate flow below is conditional on resolving that blocker. A dedicated landing App
would request native PR merge, not push to the default ref. The merge queue does not solve this
for the proposed tuple: it checks a group commit, not the PR test-merge candidate. The design
would restrict ordinary merges into the default branch to the landing service,
subject to the same required PR rules as anyone else, with no bypass permission. Only App-managed
PR head refs are eligible for reuse: the author submits a commit from a working branch and the
App publishes it to the protected PR head. The App serializes changes to those heads and all
default-ref writes with landing. Disable auto-merge and other paths that can publish without the
App's admission. Unmanaged PRs run the full suite and use the same native merge gate, without
reuse admission. Before opening any separately authorized break-glass path, disable reuse,
reconcile in-flight requests and require full-suite results in place of prior skips.

1. For an eligible PR at head `H` over base `B`, pin the forge's two-parent test merge commit
   `M`, tree `T`, for the verifier and the protected Actions run. Once the verifier completes
   green, CI can skip the suite for exactly `M` and still finish the independent checks. A moved
   base or head requires a new candidate, even if its tree is unchanged.
2. The App locks the candidate refs against its other writes, reads them live and checks the
   protected workflow result for `M`. It can preflight PR eligibility and reviews, but these
   reads are not locks. On reuse it asks Baton, with a separate admission credential, to consume
   the exact evidence ID for this one merge attempt. Baton compares and consumes it atomically
   against the current attempt, policy, key status, recipe and expiry, serialized with changes to
   that evidence. Admission is not reusable and does not grant any forge permission.
3. Only a native merge operation with the missing destination binding in place could publish
   on this admission. It must compare expected head `H`, keep the protected base at `B`, use
   merge-commit mode and bind the same PR and destination ref through publication; a retargeted
   PR must not be merged on that admission.
   GitHub, not the App's preflight or a successful check, must enforce current PR eligibility
   (including open/non-draft state), required reviews, protected-path approvals and strict
   up-to-date required CI in the operation that publishes the merge. A dismissal or other
   disqualifying change ordered before publication must cause refusal even if both ref tips and
   every CI result are unchanged.
   Configure required reviews and protected-path approvals as native rules; if any needed rule
   cannot be enforced there, reuse stays off. Audit the PR, candidate, workflow, admission and
   native merge result.

The tested candidate would still be exactly `M`; GitHub may create a different commit object
when publishing. The native operation must publish a merge of `B` and `H` with exactly tree `T`;
commit metadata may differ, but squash, rebase and landing against a different base are not
eligible. Checking parents or tree after publication is useful for audit but is not enforcement.

The compare-and-consume is the final evidence decision for the one in-flight merge request. An
expiry, newer pending or red attempt, revocation or disable ordered **before** it rejects the
skip, even when GitHub still shows green on `M`. The App then requires a protected Actions run
that actually executes and passes the suite for the current candidate before reconsidering
landing. An evidence invalidation ordered **after** admission cannot recall an in-flight GitHub
request; it blocks subsequent attempts. This cutoff is for Baton evidence only: GitHub's own
rules still apply at publication. Dispatch under the ref lock; do not queue or retry an admitted
request. On a timeout or crash, fence other ref writes and reconcile the uncertain
update with the forge before unblocking the refs. Any new attempt starts with a new admission
decision. An implementation must demonstrate those ordering and recovery properties, not assume
that changing a published check asynchronously closes the race.

In a future implementation, only the PR's full-suite step would become conditional on reuse.
Require `npm run check:static`
as an independent gate on every PR candidate, even on a reuse hit: it runs lint, model links,
API, spec (including standalone), wiki and spec-reference link checks. [B-515](../../tickets/archive/B-515.mdx)
landed the shared script, not its owner-only workflow wiring. Also require typecheck,
`check:tickets`, `check:package`, the ticket-PR view, and the operator release guard currently
called by `test:no-quint`, independently of the suite outcome or reuse decision. Run the
standalone ticket renderer check whenever the suite does not run. No workflow edit is part of
this proposal. The proposed PR gate replaces today's ticket-only suite exemption: without
verified evidence, even a ticket-only PR runs the full suite. Measure that extra cost in rollout.
The release path is unchanged, and
`baton-deploy.yml` still runs the suite on `main` before any deploy. Reuse never grants approval,
posts a merge authorization, or relaxes protected paths or the deploy gate.

## Trust and feasibility

Today the implementing runner can lie about its leg, but an independent Actions suite can still
catch a failure before landing. After this change, an ordinary compromised runner still cannot
remove that suite by lying: its marker, comments, PR text, course outputs and board posts never
authorize reuse. To suppress the independent suite without a real passing run requires control
of the isolated verifier, Baton's record or the forge enforcement path. A compromised verifier
could remove one defense that exists today: it could falsely report green for the current
candidate, so a suite failure might first be caught by the main test job, after merge. The other
PR checks and approvals still apply; no reuse result deploys code. Compromise of the landing App
could bypass its evidence-freshness and candidate admission checks, but does not confer a bypass
of GitHub's native PR rules. The App must never execute candidate code or share the verifier's
credential or host trust boundary. Neither setup proves that PR-authored tests are adequate, and both
depend on their execution environment. A verifier that shares the implementer's credentials,
mutable caches or host trust boundary is not independent.

In shadow mode, measure exact matches and when they become available relative to Actions; use
that to estimate savings, not to claim suite runs were saved. Count the proposed ticket-only
fallback runs and the cost of a landing integration against those savings. Use a bounded lookup:
if Actions starts first, a later green would not necessarily save a run. Keep current CI and
merge authority unchanged while measuring.

A future enablement proposal would need owner approval, a second host serving tests under load,
verified isolation and suite parity, and a concrete solution to the landing blocker. A disposable
forge test must then verify that the solution publishes exactly the tested tree to the admitted
ref, refuses publication after a target change or a disqualifying review or eligibility change,
and cannot be bypassed by another ordinary merge path. The fake forge is not proof of those
guarantees. If the path cannot be enforced or the savings do not justify it, stay with Actions.
Any future implementation must support disabling reuse or revoking the verifier: refuse new
reuse admissions, reconcile in-flight updates, then require full-suite runs for remaining
candidates, including those with an already-green skip check.

## Acceptance scenarios if enablement is later approved

Use the fake forge and an isolated verifier fixture. Assert whether the Actions suite runs,
not just whether a record is returned. Allocate scenario IDs with the implementation.

| Candidate and evidence | Expected Actions suite |
| --- | --- |
| Current candidate, exact tuple, authorized verified full-suite green | Skip only the suite; all independent checks run, the App consumes the green, and native merge with current approvals publishes that tree, with no second PR suite |
| Green for another merged tree, base, head, repo or PR | Run |
| Red, incomplete run, or timeout-file rerun green | Run |
| Previously green, then head push or default advance (including unchanged tree) | Run; the old check cannot authorize landing |
| PR text, comment, commit marker or ordinary runner claims green; no verified green | Run |
| Revoked verifier, lost record, lookup failure or recipe change | Run |
| Skip check already green, same candidate, then evidence expires, is superseded by pending or red, or is revoked before final admission | Ref stays put despite the green check; require an actual passing Actions suite for that candidate before landing |
| Skip and independent checks already green, evidence admitted, then required approval dismissed or PR closed, drafted or retargeted before native publication | No publication on that attempt, even with unchanged commit IDs and CI results; re-evaluate eligibility and obtain fresh admission before another reuse attempt |
| Target changes after admission from `main` to another branch at exactly `B` | No publication to either branch on that admission; matching base SHA, head and tree cannot substitute for matching the destination ref |
| Reuse hit or full-suite fallback, including ticket-only PRs | Assert the shared static gate and all other independent checks ran on both paths; fail landing when any required result is missing or fails, even with a verified green or passing suite |
| Uncertain ref update after admission | No second write on that admission; reconcile before allowing other ref writes |
| Ticket-only PR with no verified green | Run the full suite and the independent PR checks |
| Main deploy or a merge-queue group in shadow mode | Run before deploy or landing; the group does not inherit the PR's skip |

**Owner decision requested in this design PR:** pursue feasibility and shadow measurement only,
once the second test host is serving tests, or stop here and retain the independent Actions suite.
Neither choice approves suite skipping or a production landing gate.
