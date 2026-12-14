---
title: "S-BTN-392 no posted decisions"
description: "A sync's post opens no owner decision: one carrying stations[].decisions is refused invalid-params, and the history's migration entry moves an open run-tests-unreachable at pr-open to a queued decide whose retest is the waiver, and an open review-question-<n> at reviewed to a queued decide whose question decide-<n> is built from the review run's output with its options mapped, and leaves an answered one as history."
section: "§4"
order: 10
---
A sync's post opens no owner decision: one carrying `stations[].decisions` is refused `invalid-params`, and the history's migration entry moves an open `run-tests-unreachable` at `pr-open` to a queued `decide` whose `retest` is the waiver, and an open `review-question-<n>` at `reviewed` to a queued `decide` whose question `decide-<n>` is built from the review run's output with its options mapped, and leaves an answered one as history.

**Rules:** R-BTN-163, R-BTN-116
