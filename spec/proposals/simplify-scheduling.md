---
title: "Proposal — simplify waits, queue intake and expedite ordering"
description: "Derive hold notices from primary entries, queue intake from leg depth, and expedite priority from its source and lane availability. Keep claim gates and verification coverage intact."
---

# Simplify waits, queue intake and expedite ordering

**Status:** unscheduled, tickets: none yet

This proposal asks for three decisions, each of which can land independently. Start with
Needs you, where two queries must agree about what warrants a person's attention.
None of the changes requires new stored state or a change to the API. The proposed wording
below would live under the existing rule IDs if accepted.

| Decision | Expected benefit | Risk and effort |
|---|---|---|
| Share the definition of a primary entry | One reason for stopping a walk and deciding whether a hold needs a notice | Medium risk, small change |
| Derive course intake from the legs over their bounds | Remove an unreachable sibling update | Low risk, small change |
| Separate expedite source from lane availability | One table for ordering, offers and explanations | Medium risk, several readers |

## 1. Which waits need a person?

[R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3) lists open conditions and queued
person legs. A hold can itself generate a condition. Counting that condition as the reason
to suppress the notice would make it disappear on the next evaluation. Today both
`stuckEnds` and `hasOtherEntry` in `src/core/waits.ts` exclude the notice and separately
identify unanswered person legs. Changing either query alone could leave the list and the
notification in disagreement.

### Proposed wording for §7.3

> A ticket's primary entries are the open conditions Needs you lists on it, except
> `baton.dependents-on-hold`, and its queued unanswered person legs. A hold or any primary
> entry makes the ticket a stuck end. Attach each waiting ticket to the first stuck end
> reached on each qualifying path. Show the waiters on every entry there, including the
> hold notice.
>
> At the end of each affected transaction, keep a hold notice open exactly when the ticket
> is held, has no primary entry and has a qualifying waiter. A waiter qualifies if no park
> applies to this hold or the waiter's qualifying block began strictly after that park.
> Close the notice otherwise.

Keep the existing rules for which parks apply, when to reevaluate, and the `park` and
`unhold` restarts. Use one predicate over authoritative state for bulk reads and single-ticket
checks. A viewer's filtered page cannot determine whether an entry exists.

If A waits on held B, B's notice stays open across reevaluations. When a person leg appears
on B, A appears on that entry and the notice closes. After a park, a block with the same
timestamp cannot reopen the notice. A later qualifying block can.

**Verification.** Extend [S-BTN-409](../scenarios/S-BTN-409.md) in
`test/integration/S-BTN-409.stuck-ends.test.ts` with repeated evaluation, replacement of
a notice by a person leg and the equal-timestamp case. Assert event counts as well as visible
entries. Keep the tests for a nearer stuck end, multiple targets, the 50-ID display cap and
the distinct 16-edge and 1,000-ticket walk bounds under
[R-BTN-370](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6).
Preserve G-BTN-149 and the G-BTN-77 load budget. Keep separate query plans if sharing a
query would slow the bulk read.

## 2. When can another leg's queue notice need updating?

[R-BTN-79](../BATON_SPEC/05-courses.md#sec-5-4) already defines the threshold.
In `src/core/queues.ts`, `judge` visits sibling legs when the course opens or closes to
refresh their over-limit notices. No sibling can qualify during that single-leg update.

### Proposed clarification for §5.4

> A leg is over its limit when it has a bound and its depth exceeds that bound. Course
> intake is closed exactly while at least one leg is over. An active over-limit notice
> therefore always reports closed intake. Update that leg's notice as its depth or bound
> changes. Emit a course transition only when the set of over-limit legs changes between
> empty and nonempty.

If A and B are over, draining A leaves B over and the course closed. Draining B then opens
the course with no over-limit notice left. In general, any unchanged over-limit sibling
would force the course closed both before and after the update. Remove only the sibling
refresh in `judge`. Keep the course event, per-leg updates, removed-course cleanup and
registration backfill in `src/core/notices.ts`.

**Verification.** Extend [S-BTN-45](../scenarios/S-BTN-45.md) in
`test/integration/S-BTN-45.leg-queues.test.ts`. Check two over-limit legs, exactly-at-bound
depth, bound removal, course removal and late courier registration. A batch that swaps
which leg is over still needs both per-leg updates even if intake never flips. Compare
notice payloads, delivery counts and course events. Preserve G-BTN-71 and the ability
to claim an otherwise eligible ticket by ID. If [B-67](../../tickets/B-67.mdx) removes
the courier path first, skip this implementation change.

## 3. What does a full expedite lane take away?

[R-BTN-12](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-8) defines own expedite,
R-BTN-370 adds inheritance, and matching rule 2 limits priority. The matching summary
omits the exception that R-BTN-79 gives expedited new tickets in a closed course.
Treating loss of priority as loss of expedite would hide these tickets.

### Proposed wording for §6.6

> Determine expedite source from the current decision snapshot. Own takes precedence
> over inherited, then none. Either expedite source bypasses the closed-intake filter for
> a new ticket. If two active claims already occupy the lane, expedited candidates use
> ordinary ordering and carry `expedite-bound`. Otherwise own expedite precedes inherited
> expedite, then ordinary work. Every applicable claim gate still runs.

For a new ticket in a closed course that passes all other offer checks, the table is:

| Source | Lane has room | Lane full |
|---|---|---|
| None | Omit from offers | Omit from offers |
| Inherited only | Offer after own expedites | Offer in ordinary order with flag |
| Own, including both sources | Offer before inherited expedites | Offer in ordinary order with flag |

If A lends expedite to B, filling the lane changes B's position but leaves B in the
offers. An otherwise eligible named claim of a non-expedited new ticket can pass and
records the intake override. Merely choosing another order records no override.

**Verification.** Compare the indexed order, `intakeClosed`, advice recording and queue
diagnostics in `src/core/claims.ts` against the table. Extend
[S-BTN-408](../scenarios/S-BTN-408.md) in `test/integration/S-BTN-408.inherited-urgency.test.ts`
with the combined full-lane and closed-course case and a target with both sources.
Keep the diamond with a held branch, inherited rank, source attribution, pagination and
cross-course merge. Compare named, preferred and automatic claims. Retain
[S-BTN-24](../scenarios/S-BTN-24.md), S-BTN-45 and G-BTN-10, G-BTN-40, G-BTN-71 and
G-BTN-85. The planned `wip-bound` flag remains separate.

## Two decisions to defer

**Capacity diagnostics.** Revisit after [B-580](../../tickets/B-580.mdx). The current
grant-based limit and the planned key-wide limit can admit different claims. After that
migration, derive the set of exhausted bounds from runner and key counts at the same
snapshot. Pass capacity exactly when the set is empty. Count a refusal under each bound
it hits, as [B-582](../../tickets/B-582.mdx) requires. This could replace the inference
from response field presence in `observeQueue` without changing per-ticket diagnosis.

The risk is high. With one slot left and two concurrent runners, recheck inside the
committing transaction and require one winner. A retry of its request must consume no
extra slot. Retain R-BTN-4, R-BTN-372, G-BTN-5 and the separate session, lease, fence and
grant checks. Preserve the mixed-arena evidence in S-BTN-338 and test all four exhaustion
combinations, visibility of counts, old imports and lowered ceilings under S-BTN-229,
S-BTN-420, S-BTN-421, S-BTN-422 and S-BTN-425. Compare both evaluators on migrated
snapshots before switching.

**Arena API names.** Keep [R-BTN-371](../BATON_SPEC/03-repositories-and-forges.md#sec-3-1)
until [B-358](../../tickets/B-358.mdx) coordinates the client and Fieldhouse cut.
An admitted old client can still sign a write to the old path. Removing it strands the
client. Routing may share a handler, while signature verification must use the exact
path sent. Preserve R-BTN-13, R-BTN-197 and G-BTN-55. Keep S-BTN-412 and S-BTN-227
covering both hosts, roles, signatures, ETags, deprecation sightings and version handling.
Require the existing version-floor notice period and release rollback evidence.

## Acceptance

Add the regression cases before changing behavior. If an existing reader differs, show the
trace for a decision before amending the owning rule. Keep the [verification gates](../BATON_SPEC/15-verification.md),
scenario IDs, pending markers and independent assertions. No scenario or requirement
retirement is proposed.
