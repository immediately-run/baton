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
