---
title: "S-BTN-392 no posted decisions"
description: "Reject posted decisions and migrate open questions to decide without granting a test waiver or changing answered history."
section: "§4"
order: 10
---
A sync's post carrying `stations[].decisions` is refused `invalid-params` and opens no
owner decision. The migration queues `decide` for an open `run-tests-unreachable`
at `pr-open`. Its options exclude `waive-tests`. With one config repository PR
remaining and CI green, answer `retest` and sync. Assert station `fixed`, queued
leg `review` and no waiver. After approval, assert `run-tests` is queued before
merge. An open `review-question-<n>` at `reviewed` becomes a queued `decide` with
question `decide-<n>` built from the review run's output and its options mapped.
An answered decision stays in history.

**Rules:** R-BTN-163, R-BTN-116
