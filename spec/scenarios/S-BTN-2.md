---
title: "S-BTN-2 silent runner reaped"
description: "With Baton serving, a runner whose sidecar is killed is reaped exactly at its lease timeout; the ticket is re-issued and pre-push refuses the old holder's push."
section: "§9"
order: 20
---
With Baton serving, a runner whose sidecar is killed is reaped exactly at its lease timeout; the ticket is re-issued and `pre-push` refuses the old holder's push. After a service gap longer than its lease, a held claim can deliver its end on the next beat and a silent holder is reaped one lease after recovery (§9.5).

**Rules:** R-BTN-9, R-BTN-6
