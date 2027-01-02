---
title: "S-BTN-499 deploy or observe an exact artifact without repeating a rollout"
description: "Recover lost deployment and remediation replies without repeating effects or writing over a newer rollout."
section: "§9"
order: 499
---
Drop the reply both before and after acceptance. A replacement runner reads the pinned intent
and recovers it without repeating an effect. Observe the exact installation without write
authority; a staged artifact is not installed and an installation is not traffic evidence.
An enclosing SQLite transaction prevents dispatch; malformed observation times and generations
remain ambiguous.
Refuse dispatch on pending or ambiguous lookup, mismatched receipts and known failure.
Only an independently authorized new attempt can retry a known failed deployment.
Race deliveries for overlapping audiences and replace the winner between a rollback read and
write. The stale rollback changes nothing. An authorized rollback of the current rollout
restores the predecessor at a new generation.
If the rollback receipt omits the restored rollout or artifact identity, remediation remains
ambiguous and the retry issues no write.
Race cancellation with an in-flight deployment and advance the authority clock before stop.
The old grant is refused. When an authorized stop loses its reply, missing confirmation remains
unresolved until the exact generation's recorded stop is observed.

**Rules:** R-BTN-25, R-BTN-38, R-BTN-46, R-BTN-68
