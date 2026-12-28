---
title: "Operator dashboard: work, decisions and course recovery"
description: "Connect ranked maps, the grouped inbox and ticket history to the live offer and recovery evidence."
---

R-BTN-126 describes the ranked map and its local counts (S-BTN-457, S-BTN-458).
The list separates queue warnings from admission pauses under R-BTN-79. Section 11.4
groups R-BTN-163 entries by urgency, kind and available action and keeps filtered views
separate from repository-wide decisions (S-BTN-455). Section 14 gives the override
stream its own history cursor (S-BTN-465). The operator screens retain the existing
authorization and claim rules.

R-BTN-79 limits model advice to checks supported by the incident and scopes
reviewed diagnoses, interventions and outcomes to their arena, course and leg.
S-BTN-289 covers missing evidence, unsupported choices and withdrawn cases.

The recovery plan now checks for sustained pauses, stalls and repeated failures
before spending inference budget. R-BTN-79 and S-BTN-289 cover the measured
remedies, manual investigations, outcome comparisons and advisory sync fields
in sections 5, 13 and 14.

The [first review](https://github.com/immediately-run/baton/pull/1025#issuecomment-7996921277) of
[the integration](https://github.com/immediately-run/baton/pull/1025) requested
changes. The fixes follow renumbered overrides, keep the map faithful to the
course file, preserve focused links and require evidence for each comparison.

The [second review](https://github.com/immediately-run/baton/pull/1025#issuecomment-7998362684)
found missing evidence at the Queue health destination and on active check tags.
The fixes read the selected leg's stored capabilities and include running counts
per station in the course read (§14).

The [third review](https://github.com/immediately-run/baton/pull/1025#issuecomment-7999072197)
found two reads that treated a different leg's block as current. Tickets and
course readiness now apply the existing scope of R-BTN-75.

2026-12-24: Needs you and the ticket's page draw the decisions a sync posted, and an
administrator's session answers one with an option that grants runs or holds the ticket
(S-BTN-467, R-BTN-163). Until then the ticket's page linked such a decision to a list that did
not hold it, and only an owner key on a command line could start a fourth review round.
Options that do neither, `merge` among them, still take an owner key (R-BTN-57).
