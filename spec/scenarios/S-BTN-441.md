---
title: "S-BTN-441 owner merge adjudication closes"
description: "The create-pr adjudicate leg closes an owner's merge answer with a PR marker, reaches adjudicated, and queues run-tests."
section: "§5.8"
order: 441
---
When the owner answers `merge` on the `review-rounds-N` decision, the `create-pr` `adjudicate` leg posts `<!-- baton:adjudicated merge -->` to the PR as its closing evidence, reaches `adjudicated`, and queues `run-tests`.

**Rules:** R-BTN-131
