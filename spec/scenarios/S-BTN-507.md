---
title: "S-BTN-507 publication conflict check protects target and lineage"
description: "The internal guard refuses unresolved overlaps without revealing which arena holds the receipt."
section: "§7"
order: 348
---
On both stores, dispatch a receipt, revoke its test reservation and pass its expiry. Its
operation remains outstanding. The transaction-local check refuses a second arena's scope if
any target overlaps or if any affected lineage overlaps, even on a different target. A
complete unrelated scope passes; an unknown scope and an unavailable index cannot pass. A
blocker identifies only the reason, not the receipt, ticket, target or arena. A preparation
retired before dispatch does not block unrelated or overlapping admissions. Across two arenas,
admit a competing holder first and refuse dispatch. End that holder,
dispatch, then refuse the competing claim and an advance. Run the alarm alongside manual
retry, force-reap and fence clearance. Cleanup succeeds; the retry age and allowance are
unchanged, and a disjoint claim proceeds. Settle on either side of the alarm and allow at
most one ordinary retry; a park or newer decision wins. Replay the old writer's SQL against
the same storage: a new reservation or hold lift cannot commit while the receipt is outstanding.

**Rules:** R-BTN-377, R-BTN-122
