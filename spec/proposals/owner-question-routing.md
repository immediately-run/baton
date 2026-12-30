---
title: "Owner questions: retiring posted decisions"
description: "create-pr already asks through decide. The remaining cutover moves open posted questions and retires the old sync input."
---

# Owner questions in `create-pr`

**Status:** Partly built. Remaining migration: [B-524](../../tickets/B-524.mdx).

## Where questions go today

Look in **Needs you** for the owner's `decide` leg. The
[standard course](../../docs/standard-courses.mdx) describes its answers. Three paths
already work:

| Path | Rule and coverage |
|---|---|
| A result names a person leg and supplies the question in an inline output (B-521). | [R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4), [S-BTN-389](../scenarios/S-BTN-389.md) |
| At a non-end station, the holder ends its claim at an arrival with no leg queued and no valid continuation, or supplies `verdict.attention` in that end request (B-522). | [R-BTN-83](../BATON_SPEC/05-courses.md#sec-5-3), [S-BTN-390](../scenarios/S-BTN-390.md) |
| A run raises `error.needs-person` from a station the declared `needs_person` leg leaves (B-523). | [R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1), [S-BTN-391](../scenarios/S-BTN-391.md) |

On a completed end without `attention`, a valid runner `next` takes precedence.
The B-522 fallback queues the first eligible person leg with runs left. Its default
question is “what next?” Completed self-loops and ends made by core do not trigger it.
The [general selector contract](../BATON_SPEC/05-courses.md#sec-5-3) (R-BTN-205) remains planned.

## Remaining cutover (part 5, D6)

The older posted decisions can still coexist with `decide`. The four kinds to migrate
are review questions, fix questions, exhausted review rounds and `run-tests-unreachable`.
The presence of `decide` alone says nothing about whether a particular sync still posts them.

1. Stop producing `stations[].decisions` and finish routing the remaining cases through
   `decide`, including the retirement of `adjudicate`.
2. **The sync pin.** Verify that every sync posting to the instance uses a compatible CLI
   before enabling the [refusal in §4.4](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-4).
3. Migrate open questions without answering them. Preserve answered history and holds.
   The [migration record](../BATON_SPEC_HISTORY.md#migrations-the-implementation-still-carries)
   gives the option mapping. B-524 also covers active claims, an already queued `decide`
   and two open questions on one ticket. [S-BTN-392](../scenarios/S-BTN-392.md) is pending.

An old `run-tests-unreachable` question cannot authorize a waiver. Queue `decide`
without `waive-tests`. The ordinary `retest` answer reaches `fixed` and sends the
change to review after CI. It does not return to the first-review gate. Approval
still requires the pre-merge test gate before merge.

[Park and reply](park-and-reply.md) proposes a different way to wait. It has not
replaced the current person-leg rules.

## Verified

The [original investigation and decisions D1–D7](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/owner-question-routing.md)
record the missing questions, the sync version in use at the time and the reasoning
behind parts 1–5. Use the current course for today's options and test requirements.
