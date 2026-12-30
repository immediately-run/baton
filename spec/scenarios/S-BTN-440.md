---
title: "S-BTN-440 a review question survives a legacy suspension"
description: "A review with no ordinary blockers reports an owner question and names fix in its suspension. Baton waits for the owner instead of offering fix."
section: "§6"
order: 100
---

A create-pr `review` finds only an owner question and an older runner ends at `reviewed` with
`next: fix` and its inline `review-question` output. The course binds that output to `decide`.
Baton records the review once, posts the question and queues `decide` in the same transaction.
Confirmation does not post a second decision or offer `fix` to a runner. The owner chooses an
option through `baton decision answer`; then `fix` can claim and receives the recorded answer.
If the older fix runner suspends at `fixed` with the same PR head and `next: null`, confirmation
queues the next review when rounds remain, without reopening the question or raising
`baton.missing-next`. With a merged sibling and an open PR, sync keeps the queued person decision
without posting a legacy decision. If every PR merges, sync can place the change at `merged`.

**Rules:** R-BTN-71, R-BTN-116
