---
title: "S-BTN-507 resolve a publication whose reply went missing"
description: "Exact history and receipts settle a write once; uncertainty remains fenced and escalates."
section: "§7"
order: 348
---

On both stores, accept a registered merge push, drop the reply and advance the target ref again.
Two admitted readers see the same commit, its exact parents and tree, and its receipt. One resolution
and one ordinary arrival are recorded across competing reads, replay and restart. A separate hold
is not released. An unauthorized reader, a wrong scope and a stale observation cannot settle it.
With unchanged or unreadable history, keep the target blocked as the clock advances through
bounded retries and an overdue notice. A contradictory receipt or wrong parent freezes it and
raises a notice immediately. A definitive rejection or a durable cancellation by the sole publisher
can release the target only with a fence against late completion. The next attempt needs a new
identity. The owning repository's key sees only the redacted status.

**Rules:** R-BTN-35, R-BTN-39, R-BTN-96, R-BTN-163, R-BTN-203, R-BTN-377, R-BTN-381
