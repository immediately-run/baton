---
title: "S-BTN-448 Landing in a seat"
description: "An approved change tests and lands in one claim; another landing waits for the seat. A stale base is retested in the same claim."
section: "§5"
order: 448
---

Two approved `create-pr` tickets target the same arena. Its landing capacity is one. While
one merge claim tests, the other's claim is refused `capacity-full` without a failed attempt.
After the first lands, the second tests against the first's landing and lands; each runs one
suite after approval. Without a capacity, both claim concurrently. An outside landing during
the suite refuses the stale push; the same claim keeps its seat and retests. A third stale
push ends transiently and releases the seat. Red or conflict queues `fix` and frees the seat
without starting an agent. The first review still follows `run-tests`; approval or the owner's
`accept` queues the gated `merge` directly.

**Rules:** R-BTN-131, R-BTN-178
