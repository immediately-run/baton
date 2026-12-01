---
title: "Proposal: partial PRs in create-pr"
description: "Land part of a ticket, keep the ticket open, and start the next pass without carrying over the old PR's gates."
---
# Proposal: partial PRs in `create-pr`

**Status:** proposed in [B-443](../../tickets/B-443.mdx), not built. File the build ticket after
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

## One completion rule

Start with the same mapped PRs and apply the existing `mappedMerges` test to the **unmarked** set.
It still needs a verified default-branch merge in each explicitly listed `repos:` repository and
each repository implied by an unmarked PR not closed unmerged, at least one qualifying merge
overall, and no open unmarked PRs. A marked PR never supplies a merge or implies a repository
requirement, and an open marked PR does not block a qualifying full delivery. For example, a
merged partial in a required repository is not a substitute for an unmarked merge there. A
marked PR otherwise goes through normal review, checks and merge policy while it is worked on.

Use this rule in `verifyPrsMerged`, including the early outs of `run-tests` and `fix`, in reconcile's
`merged` verification, and in the current sync and the
[B-401](../../tickets/B-401.mdx)/[B-403](../../tickets/B-403.mdx) cursor reader. A partial merge
counts as neither `pr-merged` nor `merged-early`; do not reintroduce it as `mention` evidence
through the merge commit. A partial PR's merge is not, on its own, evidence that the whole ticket
was already delivered. An unmarked merge that does not complete the ticket can still be
`merged-early` evidence under R-BTN-203. The cursor reader uses a commit as a prompt to check the
forge and the whole mapped set, not as permission to attest completion from that commit alone.
Both readers check again when the default-branch mark changes, even if a merge was already read.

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
pattern and opens a new PR. Run limits, retry/backoff budgets and review rounds count from the
boundary, not from the start of the ticket; run IDs, prior history and attestations are kept.
Only PRs and heads of the new pass can supply its test markers, reviews and adjudications, even
if an old commit is reachable from its base. Use the existing PR/head binding and scope any
branch marker to the new pass. Keep past unmarked merges as delivery evidence for the repository
coverage test, not as verdicts for the new pass.

## Scenarios for the build ticket

1. **Partial only:** the in-course merge and a hand merge each reach `filed` with `implement`
   next, even at an exhausted test gate. Closing instead lands no delivery. Replay the same
   settlement through both readers and the holder: no second restart. The next PR tests and
   reviews afresh; the old history remains readable.
2. **Partial beside full:** the partial never satisfies an explicit repository requirement.
   A qualifying unmarked merge in every required repository still reaches `merged`, even with
   a marked PR open; an open unmarked PR still blocks full delivery.
3. **Branch-only mark:** adding the field on the work branch has no effect; the same PR is
   treated as unmarked until the ticket edit lands on the config default branch.
4. **Late mark:** after the forge merge but before Baton applies it, refresh stale evidence and
   take the partial edge. After recorded `merged`, report it and keep the end and history intact.
5. **No mark:** the same PR set produces the same stations, verifications and facts as today.

Run the merge scenarios through both the sync and cursor reader against the same fake forge
facts, including a cursor that has already seen the merge when the mark is read.
