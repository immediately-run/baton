---
title: "First review after an unreadable PR head"
description: "Why a failed read of the home PR does not queue run-tests again."
---

2026-12-29 (R-BTN-131, S-BTN-439): the change of the same day also replaced a queued
first review with `run-tests` when the sync could not read the home PR's commits. The
next good read did not bring the review back, so unchanged content was tested again. An
unread head says nothing about the content; the queued review now stays.
