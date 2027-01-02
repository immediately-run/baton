---
title: "S-BTN-498 resolve the exact release candidate"
description: "Resolve a recorded create-pr child into one artifact without borrowing verification from another build."
section: "§5"
order: 498
---
Use the standard `create-pr` signature: `merged` and `confirmed` each declare no end outputs.
Using scripted authoritative readers and disposable repositories represented by fixtures,
resolve a manual merge and, across two repositories, an existing revision confirmed without
a new PR. Require both revisions in one manifest. An absent, pending, withdrawn or refused
child is different from missing proof or a release missing a sibling revision. Refuse an
unadmitted writer, wrong repository or child, stale invocation, mismatched merged head,
invalid digest or association based on a PR title alone.
Rebuild the same revisions into two artifacts. If both qualify, require a decision; after
pinning either exact artifact, reject the other's rollout receipt or traffic. Verification
remains required even when the child confirms existing work.

**Rules:** R-BTN-1, R-BTN-82, R-BTN-98
