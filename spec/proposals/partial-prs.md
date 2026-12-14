---
title: "Proposal: partial PRs in create-pr"
description: "Land part of a ticket, keep the ticket open, and start the next pass without carrying over the old PR's gates."
---
# Proposal: partial PRs in `create-pr`

**Status:** tickets: none yet

Proposed in [B-443](../../tickets/archive/B-443.mdx). File the build ticket after
owner approval. Amend [R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8) and the standard course
contract for PR verification, [R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2) for
merge facts, and [R-BTN-63](../BATON_SPEC/05-courses.md#sec-5-3) for run counts when built.
[R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1) still owns how Baton applies an edge;
the station function never moves a ticket.

## The mark

The owner adds a list of full PR URLs to the ticket in its config repository, for example
`partial_prs: [https://github.com/acme/widget/pull/42]`. Match the forge's canonical PR identity
(host, repository and PR number), not a branch, title, comment or bare PR number. A mark only
classifies a PR that already maps to the ticket by `prs:` or its branch pattern; it does not
associate a new PR or remove one from `prs:`. An invalid or unmapped entry is reported and the
reader must not conclude the ticket from that reading. An omitted or empty list changes nothing.

**Decision for the owner:** use a separately landed ticket edit, not a new Baton command.
Read the field only from the config repository's default branch, never from a claim's checkout
or the PR being classified, even when that PR changes the ticket. This is the same trust boundary
as `needs:` and `depends_on:`: review of the ticket edit is the guard, not proof of the writer's
identity. Before B-140, the field is not independently protected. If an arena lets a leg land
ticket edits without owner review, that arena cannot enforce that only the owner marks a PR.
If owner proof is required regardless of forge policy, choose an authenticated Baton act instead;
the rest of this proposal assumes the reviewed ticket edit. The mark grants no permission to
merge, and stays on the ticket after the PR settles so old merges cannot start counting again.

## Shared classification, reader-specific verification

Start with each reader's existing mapped PRs. All readers classify by the same mark and pass
only the **unmarked** set to their existing delivery checks. The shared `mappedMerges` test
still requires at least one qualifying merge overall, a qualifying merge in each explicitly listed
`repos:` repository and each repository implied by an unmarked PR not closed unmerged, and no
open unmarked PRs. A marked PR never supplies a merge or implies a repository requirement,
and an open marked PR does not block a qualifying full delivery. A merged partial in a required
repository is not a substitute for an unmarked merge there. A marked PR still goes through
normal review, checks and merge policy while it is worked on.

`mappedMerges.complete` does not replace verification. `verifyPrsMerged`, including for
reconcile and the `run-tests` and `fix` early outs, still rejects unread repositories and rejects
completion if any unmarked PR reported merged was excluded by `mappedMerges` (for example,
because it merged to a feature branch). It still verifies that each counted merge commit is an
ancestor of the fetched default-branch tip in that repository. The sync keeps its R-BTN-203
fact and evidence rules on the unmarked set. The [B-401](../../tickets/archive/B-401.mdx)/
[B-403](../../tickets/B-403.mdx) cursor reader likewise applies the classification without
relaxing its own merge verification: a commit prompts a check of the forge and the whole mapped
set, not an attestation from that commit alone.

A partial merge counts as neither `pr-merged` nor `merged-early`; do not reintroduce it as
`mention` evidence through the merge commit. An unmarked merge that does not complete the ticket
can still be `merged-early` evidence under R-BTN-203. Both fact readers check again when the
default-branch mark changes, even if a merge was already read.

The owner lands and syncs the mark before merging. Close and reconcile verification read the
current default-branch ticket and wait for sync if the classification has changed since the
accepted ticket-source revision. Baton applies completion or continuation only against the
classification revision the verifier read. A deferred arrival is checked again against current
forge and ticket-source facts before application. A mark accepted after a merge but before its
completion is recorded still excludes that merge. If
Baton has already recorded `merged`, a late mark reports the discrepancy but does not reopen
the ticket, undo delivery, or leave an end station. File the remaining work separately in that
case. Explicit ticket closure (`status: done` or archival) is unchanged.

## Back to `implement`

If full delivery does not qualify, a mapped, marked PR merged to the default branch permits a
new pass once no mapped PR other than previously consumed partials is open. If a marked PR was closed unmerged,
it also permits a fresh attempt under the same rule, but is never evidence of delivery. Both
use the following edges; full delivery takes precedence if it qualifies:

| Leg | New edge | Next |
|---|---|---|
| `merge` | `reviewed`, `adjudicated` to `filed` (partial settled) | `implement` |
| `run-tests`, `fix` | `pr-open`, `fixed`, `reviewed`, `adjudicated` to `filed` (same checked outcome if the forge move already happened) | `implement` |
| `partial-settled-by-hand` | `filed`, `pr-open`, `fixed`, `reviewed`, `adjudicated` to `filed`, by a new `partial-pr-settled` fact | `implement` |

The `merge` leg does not mark the ticket done or archive it on a partial outcome. There is no
new edge from `merged`. Reconcile continues to judge unmarked outside work; it
cannot turn a partial settlement into `merged` or supply the restart in place of the fact leg.
While a claim is live, a runner can report the checked outcome only on its declared edge;
otherwise the fact reader retries once the lease or hold no longer prevents application, even
if the cursor already passed the merge. For closures without a merge commit the cursor reader
also checks marked PR state when reading the ticket source; a git walk alone cannot see a close.

The arrival records a pass boundary and consumes the canonical identities of all newly settled
partials in that pass, atomically with the position. It needs at least one unconsumed settlement.
The holder and both readers use the same identities: a runner's outcome, a repeated reading,
or a close followed by a reopen and merge of the same PR cannot start two passes. The fact leg
has `max_runs: 1` per pass; this edge can be applied even if the old test or fix budget ran out.
It uses the same policy and lease checks as other fact legs. Core records the boundary and
counts runs from it; the course and readers interpret PRs, not core.

`implement` starts from the current default branch on a new branch matching the ticket's
pattern and opens a new PR. After a pass boundary, the work set consists only of PRs opened
for that pass on fresh matching branches and verified and recorded against the pass by the course
at `implement` close, by a hand-opened arrival, or by the late-sibling arrival below. A consumed PR
cannot join this set again, even if reopened, pushed again, or still named in `prs:`. A branch
match alone is not enough to recover a PR or ref after a restart. Without a pass boundary, PR
selection is unchanged.

Filter to that work set **before** choosing the arena's branch (`mappedHomePr` / `gateBranch`),
preparing sibling branches, or selecting PRs for test, review, fix, adjudication or merge work.
The outside-work reader uses the same scope for `pr-opened`, `pr-verdict` and `pr-pushed`
(for `pr-opened`, verify the fresh pass candidate before recording it). Where a gate uses a git
ref rather than a forge PR, use only a ref verified and recorded for this pass; do not fall back
to a ticket-wide ref match. A fresh marked PR is still eligible for work until it settles.

Run limits, retry/backoff budgets and review rounds count from the boundary, not from the
start of the ticket; run IDs, prior history and attestations are kept. Only the work set's PRs
and heads can supply test markers, reviews and adjudications. Use the existing PR/head binding
and scope branch markers to the pass even if an old commit is reachable from its base. The
delivery set is separate: check all mapped unmarked PRs, including earlier unmarked merges
for repository coverage, not just PRs in the work set.

### A sibling opened after `implement`

After a pass boundary, keep checking for fresh hand-opened sibling PRs even after the ticket
has left `filed`. Verify that the forge reports the candidate open and created after the boundary,
in a named sibling repository, mapped to the ticket on a matching branch not used by an earlier
pass. Apply the existing hand-opened pusher and author checks. The canonical PR identity must
be neither consumed nor already recorded for this pass.

The new `late-sibling-opened-by-hand` leg takes a `late-sibling-pr-opened` fact from `pr-open`,
`fixed`, `reviewed` or `adjudicated` to `pr-open`, with `run-tests` next. On application, record
the PR identity and its ref as work for the named pass in the same transaction. Deduplicate by
pass and canonical PR identity; recheck deferred facts against the current pass and forge before
application. The usual fact-writer, lease and hold checks apply. The forge sync discovers the
fact; if its forge reading is retired, open-PR discovery must replace it for this fact. A
default-branch merge cursor cannot discover an open PR.

After a pass boundary, bind every verdict or other transition based on the work set to the
pass ID and work-set revision it was checked against. Admission changes that revision atomically
with recording the sibling and queuing `run-tests`. Within one observation (including a fresh
reading after a hold), process admissions before work-set-dependent transitions for that ticket,
regardless of posting order. Baton checks the expected pass and revision in the transaction that
would apply the transition, including on deferred fact application and holder close. A mismatch
leaves the position and queue unchanged:
discard the stale transition and evaluate the whole current work set again, rather than relabeling
the old verdict. Core compares opaque revisions; it does not interpret PRs. Ticket-wide delivery
verification remains separate.

Before work advances or an in-course merge starts, refresh discovery and wait for any verified
late candidate not yet admitted. A live holder that must wait yields its claim so the fact can
apply; it cannot report a verdict for the expanded set. Once admitted, the candidate's head must
pass its own checks and review. Earlier per-head evidence may still count for unchanged members
under the usual rules, but never covers the added PR. This is not a pass boundary and does not
refill test or review budgets. Bound the new fact leg to 30 arrivals per pass; if admission or the
required gates run out of budget, report the block for the owner instead of continuing without
the sibling. None of this changes the ticket-wide delivery check.

## Scenarios for the build ticket

1. **Partial only:** the in-course merge and a hand merge each reach `filed` with `implement`
   next, even at an exhausted test gate. Closing instead lands no delivery. After the new pass
   opens its PR, reopen the consumed partial in the same repository: branch preparation still
   chooses the new PR, and tests and review run on its head without using the old PR's results.
   Replay the settlement through both readers and the holder, then merge the reopened partial:
   no second restart. The old history remains readable.
2. **Partial beside full:** the partial never satisfies an explicit repository requirement.
   A qualifying unmarked merge in every required repository still reaches `merged`, even with
   a marked PR open; an open unmarked PR still blocks full delivery.
3. **Branch-only mark:** adding the field on the work branch has no effect; the same PR is
   treated as unmarked until the ticket edit lands on the config default branch.
4. **Late mark:** after the forge merge but before Baton applies it, refresh stale evidence and
   take the partial edge. After recorded `merged`, report it and keep the end and history intact.
5. **No mark:** the same PR set produces the same stations, verifications and facts as today.
   With two mapped PRs in one repository, one merged to default and one to a feature branch,
   the sync's coverage test still passes, but `verifyPrsMerged` still rejects completion, including
   on the test and fix early outs. Also reject completion in the runner when the forge reports a
   default-branch merge whose commit is not reachable from the fetched default tip.
6. **Late sibling:** settle a partial, open and record the next config-repository PR at `implement` close,
   then open a fresh mapped sibling by hand while at `pr-open`. Admit it once into the same
   pass, include its CI and review in the gates, and leave the reopened consumed PR out. Repeat
   with the sibling opened after approval: the old approval cannot send the expanded work set to
   merge. Redeliver the fact and verify it neither adds the PR again nor refills any budget.
7. **Admission and approval in one observation:** at `pr-open`, read a verified late sibling
   and a fresh hand approval covering only the recorded config-repository PR. Submit both arrivals in both
   posting orders: only admission applies, `run-tests` stays queued, and the sibling needs its
   own review. Replay the old verdict after admission, including a verdict deferred under a hold:
   the unchanged station does not make the old revision valid again.

Run the merge scenarios through both the sync and cursor reader against the same fake forge
facts, including a cursor that has already seen the merge when the mark is read.
