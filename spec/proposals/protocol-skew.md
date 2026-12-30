---
title: "Protocol skew: remaining rollout work"
description: "Which compatibility checks run today, what still uses the course version and why a live protocol canary is deferred."
---

# Protocol skew

**Status:** Compatibility checks and diagnostics built. Remaining version transition: [B-553](../../tickets/B-553.mdx).

## What works

When a leg requires a message an older runner cannot handle, check the ticket's
capability block or Queue health. The explanation identifies the missing message and
the visible runner builds that lack it. Before rolling out a course change, run
`npm run check:skew` with the earlier revision available. That comparison runs offline;
it cannot tell you which runners are online.

| Original work | Current reference |
|---|---|
| Parts 1–3: compute and match protocol needs (B-477) | [Leg requirements](../BATON_SPEC/05-courses.md#sec-5-5), [runner manifest and stamps](../BATON_SPEC/08-runners.md#sec-8-4), [S-BTN-383](../scenarios/S-BTN-383.md) |
| Part 4: distinguish unsupported messages from agent errors (B-476) | [Claim ends](../BATON_SPEC/09-claims.md#sec-9-4) |
| Part 5: show which runners need an upgrade (B-478) | [Capability blocks](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2), [S-BTN-468](../scenarios/S-BTN-468.md) |
| Part 6: test against a previous runner (B-479) | [S-BTN-452](../scenarios/S-BTN-452.md), including the skip when earlier history is unavailable |

## Remaining work

**Version checks.** [Rule 9](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6)
still compares the checkout's course version with `min_runner_version` and can refuse a
claim with `stale-skills`. Protocol matching alone did not retire that check.
[B-553](../../tickets/B-553.mdx) calls for renaming the refusal to `course-too-old`
while keeping the field. The longer-term proposal is to retire rule 9, the field and
the refusal together. That step still needs a replacement for the
[course change rules](../BATON_SPEC/05-courses.md#sec-5-7) that require raising the
minimum version when removing a station or leg.

**Diagnostics.** The proposed consolidation of `released:unsupported`, `unsupported`
and `baton.unsupported` under `missing-capability` remains open. Keep the message id
and which side lacks it visible. The [staged refusal fields](../../tickets/B-548.mdx)
and [client floor](../BATON_SPEC/11-people.md#sec-11-3) govern compatibility during
the transition.

**Part 7: a live canary.** A change in meaning can leave a message's shape unchanged.
The proposed runner would exercise the protocol at startup and daily, before taking real
work, using a [Baton-created ticket](baton-born-tickets.md). The canary has no ticket yet. Until then, a change like
this needs an explicit `runner:` feature. No live fleet credential is needed in CI.

The [original design and decisions D1–D4](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/protocol-skew.md)
record the incident, alternatives and rollout order.
