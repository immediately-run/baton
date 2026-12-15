---
title: "S-BTN-409 a wait reaches Needs you through its stuck end"
description: "Each case starts afresh."
section: "§8"
order: 210
---
Each case starts afresh. A waits on B (R-BTN-370), B live with no hold and no entry: Needs you lists neither, and A shows blocked on B with an empty `stuck_on`. B gets a queued person's leg: its question lists A in `waiting`, A's read shows `stuck_on: [B]`, and A has no entry for the wait; C waiting on A joins B's `waiting`; when B's leg is answered and B moves on, `waiting` and `stuck_on` are gone. With A → M → E, M held `owner` and E with a queued person's leg, M's `baton.dependents-on-hold` lists A and E's question lists M, not A. A waiting on both B (a queued person's leg) and C (held `owner`, no entry) is listed under both. An `owner` hold on B with no entry opens `baton.dependents-on-hold` listing A; its `park` closes it and nothing reopens while B stays parked, until D starts waiting on B after the park, which reopens it listing A and D; its `unhold` lifts the hold. B held by the retry policy shows A in its `baton.retries` `waiting`; the owner's `park` on that keeps the hold, and no `baton.dependents-on-hold` opens. With 60 tickets waiting on B, `waiting` has 60 in `count` and 50 ids. B withdrawn: A gets `baton.prerequisite-unmet` (R-BTN-120) and leaves B's `waiting`. Listings on B (`unconfirmed`) carry no `waiting`.

If A and M both wait on B and M is held, A adding a wait on M after B was parked does not reopen B's notice. Editing expedite after parking a retry hold does not reopen its notice either; lifting the hold and setting a new one does. The dashboard's condition and question rows show transitive waiter links and counts, marking truncated counts as lower bounds.

**Rules:** R-BTN-163, R-BTN-370, R-BTN-12, R-BTN-116, R-BTN-120
