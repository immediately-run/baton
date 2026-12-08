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
established, keep both gates as they are today. If [B-438](../../tickets/archive/B-438.mdx) made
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
  or GitHub-specific policy; the reuse predicate belongs to the CI integration.
- Only a current, unexpired green under the active recipe and verifier authorization counts.
  A push (even a tree-identical one), default-head move, newer red or pending run for the same
  tuple, revoked writer or lost record makes reuse unavailable. A failed, cancelled or superseded
  attempt cannot publish a reusable green late. Old records remain diagnostic; a ref returning
  to its old SHA is not permission to resurrect one. Bind the run to a ref-update generation
  supplied by the trusted forge integration; on a gap, invalidate the old generation. If the
  integration cannot establish continuity, stay in shadow mode.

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
read-only forge access. Do not cache a positive reply across jobs. Treat malformed replies,
mismatches and timeouts as misses. Neither the
candidate job nor a PR-authored workflow may set the decision output or satisfy the required
workflow in its place.

Require the forge to enforce freshness **at landing**, not just during lookup: a green job for
an old head or base must not satisfy the gate for a new candidate. Require checks on the exact
candidate being merged, for example through a merge queue that requires the workflow on
`merge_group` and runs the full suite when that group is not the attested candidate. Do not
enable reuse if the configured forge gate can reuse a PR-head check across base changes or if a
runner can bypass the required workflow. A final live-ref check in Actions narrows races but is
not a substitute for enforcement at landing.

Only the PR's full-suite step becomes conditional on reuse. Typecheck, every `check:*` that is
part of PR CI (including the package check), and the ticket-PR view still run on every PR.
Preserve the standalone ticket renderer check whenever the suite does not run; retain the
existing ticket-only scope for the suite itself, not as evidence of test success. A PR otherwise
due the suite runs it if no qualifying record is available. The release path is unchanged, and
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
PR checks and approvals still apply; no reuse result deploys code. Neither setup proves that
PR-authored tests are adequate, and both depend on their execution environment. A verifier that
shares the implementer's credentials, mutable caches or host trust boundary is not independent.

Before enabling, require owner approval of this tradeoff, a second host serving tests under
load, and verified isolation, suite parity and forge enforcement. Measure eligible matches,
actual Actions suite runs saved, and fallback latency while the suite still runs. Start with a
bounded lookup, not an unbounded wait for Baton: if Actions starts first, it may still run the
suite. Do not enable the optimization if races or merge queue candidates erase the savings.
Disabling reuse or revoking the verifier restores the full-suite path for future candidates;
before landing already-green candidates during an incident, require fresh full-suite runs.

## Acceptance scenarios for an implementation PR

Use the fake forge and an isolated verifier fixture. Assert whether the Actions suite runs,
not just whether a record is returned. Allocate scenario IDs with the implementation.

| Candidate and evidence | Expected Actions suite |
| --- | --- |
| Current candidate, exact tuple, authorized verified full-suite green | Skip only the suite; the other PR checks run |
| Green for another merged tree, base, head, repo or PR | Run |
| Red, incomplete run, or timeout-file rerun green | Run |
| Previously green, then head push or default advance (including unchanged tree) | Run; the old check cannot authorize landing |
| PR text, comment, commit marker or ordinary runner claims green; no verified green | Run |
| Revoked verifier, lost record, lookup failure or recipe change | Run |
| Main deploy or merge group without an exact matching candidate | Run before deploy or landing |

**Owner decision requested in this design PR:** approve this boundary and staged rollout, or
keep the independent Actions suite. Approval is not permission to start implementation before
the second test host is serving tests.
