---
title: "S-BTN-230 the run-tests gate on PRs outside the arena"
description: "For a create-pr ticket whose PRs are in repos: repositories, the forge's checks on those heads stand in for the arena's run-tests: green queues review, any concluded red queues fix, running or none waits on ci; a ticket with PRs in both waits for both."
section: "§4"
order: 220
---
For a `create-pr` ticket whose PRs are in `repos:` repositories, the forge's checks on those heads stand in for the arena's `run-tests`: green queues `review`, any concluded red queues `fix`, running or none waits on `ci`; a ticket with PRs in both waits for both. The config repository waiver in S-BTN-389 does not waive these checks.
If reconciliation queued `run-tests` at `pr-open` and only non-draft sibling PRs
remain, retire that queued leg and apply the sibling CI result. A draft still
needs the write-capable gate to mark it ready. Across successive syncs check
the stored offer: pending CI waits on review, red replaces review with fix
and green replaces fix with ready review.

**Rules:** R-BTN-131
