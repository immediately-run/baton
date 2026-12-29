---
title: "S-BTN-230 the run-tests gate on PRs outside the arena"
description: "For a create-pr ticket whose PRs are in repos: repositories, the forge's checks on those heads stand in for the arena's run-tests: green queues review, any concluded red queues fix, running or none waits on ci; a ticket with PRs in both waits for both."
section: "§4"
order: 220
---
For a `create-pr` ticket whose PRs are in `repos:` repositories, the forge's checks on those heads stand in for the arena's `run-tests`: green queues `review`, any concluded red queues `fix`, running or none waits on `ci`; a ticket with PRs in both waits for both. The config repository waiver in S-BTN-389 does not waive these checks. At `reviewed`, a red check diverts the queued merge to `fix`. When CI turns green on the same content approved by `review` or `review-resolution`, including a home head with only a verified gate marker added, the next sync restores `merge` (or `run-tests` if the home gate is still due) without spending a review round. A claim holding `fix`, a newer recorded request for changes, a moved content head, or a person's decision to queue `fix` keeps that offer. Recovery after `decide` at `adjudicated` still works.

**Rules:** R-BTN-131
