---
title: "S-BTN-453 Conditions inbox keeps decisions in view"
description: "Triage open entries by severity, waiting impact and session action availability without changing resolution scope."
section: "§11"
order: 4530
---
A session opens Conditions with an urgent alert, repeated conditions, a person-leg question,
and a kind it has not seen before. The urgent alert leads; at equal severity the largest
waiting count leads, then the oldest entry, with a stable id breaking ties. Two conditions
on one ticket count as two entries even when they list the same waiting tickets. A group's
largest wait is not the sum of those waits. Unavailable controls, informational notices and
unknown authority are distinguished without hiding any open entry. The operator expands a
group and its details, reads a choice's effect, and can apply it only
where the registry and target read both offer it. A refresh that changes the group's position
keeps its disclosures, focus and a pending retry form. Inbox filters are shareable and update
the entry count. In a filtered inbox the repository-wide batch cannot submit; without filters
it still previews, confirms and reports results with its own scope controls.

**Rules:** R-BTN-163, R-BTN-155
