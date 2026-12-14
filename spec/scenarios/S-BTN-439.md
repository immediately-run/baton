---
title: "S-BTN-439 first-review and pre-merge gates"
description: "implement queues run-tests before review."
section: "§5"
order: 405
---
`implement` queues `run-tests` before review. A fix goes to review after CI without another test gate. Review approval or an owner's merge answer queues the pre-merge gate. A green run permits merge only at its recorded head and base; a red run queues fix without spending a review round. A missing record, a newer push or a changed base refuses merge. A forge that cannot bind both refs leaves the PR open without a merge write, including when only the base moves after the final read.

**Rules:** R-BTN-131
