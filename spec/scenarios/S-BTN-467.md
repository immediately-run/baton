---
title: "S-BTN-467 owner merge adjudication closes"
description: "The create-pr adjudicate leg closes an owner's merge answer with a PR marker, reaches adjudicated, and queues run-tests."
section: "§5"
order: 467
---
When the owner answers `merge` on the `review-rounds-N` decision, the `create-pr` `adjudicate` leg posts `<!-- baton:adjudicated merge -->` to the eligible open PR that received the last recorded review, or to the only eligible open PR if none matches the review. The comment is its closing evidence: the leg reaches `adjudicated` and queues `run-tests`. If the leg cannot choose a single PR after discovery, it returns `error.blocked` without a marker. If listing open PRs fails in any scoped repository, it returns `error.transient` without a marker, even if another repository has a matching open PR.

**Rules:** R-BTN-131
