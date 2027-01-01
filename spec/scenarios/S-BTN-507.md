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
retired before dispatch does not block unrelated or overlapping admissions.

**Rules:** R-BTN-377
