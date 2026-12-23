---
title: "S-BTN-467 owner merge adjudication closes"
description: "The create-pr adjudicate leg closes an owner's merge answer with a PR marker, reaches adjudicated, and queues run-tests."
section: "§5"
order: 467
---
When the owner answers `merge` on the `review-rounds-N` decision, the `create-pr` `adjudicate` leg posts `<!-- baton:adjudicated merge -->` to the PR as its closing evidence, reaches `adjudicated`, and queues `run-tests`.

If the repository that received the verdict fails to list its open PRs, adjudication returns `error.transient` without writing a marker, even if another repository has a matching open PR.

**Rules:** R-BTN-131
