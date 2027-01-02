---
title: "S-BTN-507 resolve a publication whose reply went missing"
description: "Exact history and receipts settle a write once; uncertainty remains fenced and escalates."
section: "§7"
order: 348
---

On both stores, accept a registered merge push, drop the reply and advance the target ref again.
The publisher's reply-loss report starts a check. Two admitted readers see the same commit, its
exact parents and tree, and its receipt. When a read-only observer wins, one authorized ordinary
arrival is recorded across competing reads, replay and restart. A separate hold is not released.
An unauthorized reader, a wrong scope and a stale observation cannot settle it.
With unchanged history or stalled reads of history or receipts, resume checks from durable due
times; keep the target blocked through bounded retries and an overdue notice. Rebinding the same
read attempt to the current revision cannot spend another retry. Contradictory receipts (including
across incomplete reads and losing revisions) or a wrong parent freeze the target and raise a
notice immediately. A refused arrival keeps delivery unresolved but retains the proof, so a
later fenced rejection freezes the target. Interrupt deadline arming after dispatch commits:
dispatch retry does not grant again, and the same running core raises one overdue notice.
A definitive rejection or a durable cancellation by the sole publisher
can release the target only with a fence against late completion. The next attempt needs a new
identity. The owning repository's key sees only the redacted status.

**Rules:** R-BTN-35, R-BTN-39, R-BTN-96, R-BTN-163, R-BTN-203, R-BTN-377, R-BTN-381
