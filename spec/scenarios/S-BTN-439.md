---
title: "S-BTN-439 first-review and pre-merge gates"
description: "implement queues run-tests before review."
section: "§5"
order: 405
---
`implement` queues `run-tests` before review. A fix goes to review after CI without another test gate. Review approval or an owner's merge answer queues the pre-merge gate. A green run permits the stub to fast-forward the tested default tip to a merge commit with the tested tree and the recorded PR tip as its second parent; a red run queues fix without spending a review round. A missing record, a newer PR push seen before the write or a changed base refuses merge. If the base moves after the gate base read, the push is rejected even if the new tip is already an ancestor of the candidate. The stub retries a known forge server error with the same candidate and tested-base lease; a branch protection refusal blocks without retrying. A matching exact-head waiver can admit first review but cannot admit merge.
After a green gate pushes its marker, merge waits on `ci` while the marker head's checks are pending. A red check queues fix. Without a PR-capable home forge, the stub requires a recorded green gate for any matching home branch; a sibling-only ticket with no matching home branch can merge on green sibling CI.
If the base moves while first review waits on sibling CI, the next sync still posts `review` as waiting. When CI passes, the next sync makes it ready and claimable, even if an old sync left a stale CI wait. A new home PR content push instead queues `run-tests` again. A sync that cannot read the home PR's head keeps the queued review as it was. After approval, a moved base still requires a new pre-merge gate.
When a ticket's sibling PR stays open and the forge confirms a conflict with its default branch, `merge` records `std:merge-conflict@1` and queues `fix` at `reviewed` or `adjudicated`. Unknown mergeability records nothing. After the ordinary review budget is spent, a recorded conflict in any of the ticket's PRs queues `review-resolution` after the fix; it reviews the current heads. A newer review supersedes the conflict. A record for another ticket's PR or an ordinary red check does not earn this review.

**Rules:** R-BTN-131
