---
title: "S-BTN-473 a check that does not count"
description: "A forge check named in ignored_checks neither holds nor fails a PR, for the sync and for the legs; every other check still counts."
section: "§5"
order: 473
---
A PR's head has a green `build-test` and a `review-gate` that never finishes. Without `ignored_checks`, `merge` waits on `ci` and the merge stub refuses. With `ignored_checks: ["review-gate"]`, the sync offers `merge` and the stub merges, for a home PR and for one in another repository. An ignored check that failed queues no `fix`. A pending or red `build-test` still holds or fails the PR, a name that differs in case or length ignores nothing, and a head with only the ignored check waits for its CI to register. A malformed list fails the sync and the leg.

**Rules:** R-BTN-131
