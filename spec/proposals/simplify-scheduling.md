---
title: "Proposal — simplify waits, queue intake and expedite ordering"
description: "Keep hold notices independent of their cause, skip redundant queue updates and clarify what a full expedite lane changes."
---

# Simplify waits, queue intake and expedite ordering

**Status:** unscheduled, tickets: none yet

## Hold notices

A hold notice must never create or suppress its own cause. Exclude
`baton.dependents-on-hold` when identifying a stuck end or checking for other entries.
Share that check between `stuckEnds` and `hasOtherEntry` in `src/core/waits.ts`.
Keep the notice visible in Needs you.

Preserve [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3)'s bounded walk and park rules.
In [S-BTN-409](../scenarios/S-BTN-409.md), check that repeated evaluation, a block starting
at the park timestamp and a new path through a nearer stuck end leave the notice closed.
A new qualifying waiter after the park reopens it.

## Queue intake

Keep [R-BTN-79](../BATON_SPEC/05-courses.md#sec-5-4) unchanged. If updating one leg
flips course intake, no other leg can still be over its bound. An over-limit sibling would
keep intake closed throughout. Remove only the sibling refresh in
`judge` in `src/core/queues.ts`. Preserve each leg's notice and the sequence of course events.

Extend [S-BTN-45](../scenarios/S-BTN-45.md) to swap which of two legs is over its bound.
Draining the first before filling the second opens then closes intake. Reversing the
updates keeps intake closed. Both orders must leave the same leg over its bound.

## Expedite ordering

Clarify [matching rule 2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6).
A full lane removes ordering priority only. Own and inherited expedite still bypass
closed intake, count toward the lane while claimed and carry `expedite-bound` when
recommended past the bound. All claim gates still apply.

In [S-BTN-408](../scenarios/S-BTN-408.md), check that both tickets remain recommended
in ordinary rank order when the lane fills, while closed intake still excludes an
otherwise eligible new ticket without expedite.
