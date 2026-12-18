---
title: "S-BTN-439 first-review and pre-merge gates"
description: "implement queues run-tests before review."
section: "§5"
order: 405
---
`implement` queues `run-tests` before review. A fix goes to review after CI without another test gate. Review approval or an owner's merge answer queues the pre-merge gate. A green run permits the stub to fast-forward the tested default tip to a merge commit with the tested tree and the recorded PR tip as its second parent; a red run queues fix without spending a review round. A missing record, a newer PR push seen before the write or a changed base refuses merge. If the base moves after the gate base read, the push is rejected even if the new tip is already an ancestor of the candidate. The stub retries a known forge server error with the same candidate and tested-base lease; a branch protection refusal blocks without retrying. A matching exact-head waiver can admit first review but cannot admit merge.

After a green gate pushes its marker, merge waits on `ci` until the marker head's checks report green. Where the stub cannot identify a home forge, it refuses rather than starting an agent without verifying the home gate.

**Rules:** R-BTN-131
