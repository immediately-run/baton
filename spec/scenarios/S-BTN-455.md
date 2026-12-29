---
title: "S-BTN-455 Conditions inbox keeps decisions in view"
description: "Triage open entries by severity, waiting impact and session action availability without changing resolution scope."
section: "§11"
order: 4550
---
A session opens Conditions with an urgent alert, repeated conditions, a person-leg question,
and a kind it has not seen before. The urgent alert leads; at equal severity the largest
waiting count leads, then the oldest entry, with a stable id breaking ties. Two conditions
on one ticket count as two entries even when they list the same waiting tickets. A group's
largest wait is not the sum of those waits. Unavailable controls, informational notices and
unknown authority are distinguished without hiding any open entry. The operator expands a
group and its details, reads a choice's effect, and can apply it only
where the registry and target read both offer it. An unmet person need is shown as requiring
acknowledgment elsewhere, not as informational, even though it has no restart. A refresh that changes the group's position
keeps its disclosures, focus and a pending retry form. Inbox filters are shareable and update
the entry count. In a filtered inbox the repository-wide batch cannot submit; without filters
it still previews, confirms and reports results with its own scope controls. Showing closed
history does not filter the inbox or change batch availability. An unrecognized authority
filter is shown explicitly and cannot enable the batch. Held sync posts stay linked without
being counted as inbox entries, even when they are the only work left.
A typed dependency diamond with nine distinct waiters has different direct block references.
The inbox, list and freshly opened condition agree on the nine ids in order. Holding the
intermediate ticket splits the chain at that ticket. Exercise a 60-ticket count with a
50-id sample and a chain beyond the traversal bound: only the latter says “at least”.
Check a measured zero, a closed condition on a still-stuck ticket, and a refused read
without counts or samples. Legacy direct blocks neither rank the inbox nor supply a
missing count. At equal severity an older entry without a count or direct blocks sorts
ahead of measured zero but still says the count is unavailable. At the same age, the id
breaks the tie; the mixed group's largest known wait is zero. The detail labels direct
blocks separately. Run the reads on both hosts.
With 45 open entries and 22 actionable ones, follow both totals from a filtered
view. Check all three entry kinds, an invalid interaction link, a missing grant,
and permissions changing on refresh. Fail the registry refresh without revoking
the target grants: the condition and posted decision move to Permission unknown,
not Action elsewhere. Check both authority filters and the direct condition link.
Remove a collection and check the missing
totals. The root makes no extra read. Choose a type and edit its prefix.
Reproduce condition 2621 from §11.4 in the Inbox and by direct link. Change the
option order under keyboard focus and verify the described effect and submitted
ID. Check a read-only session, a stale refusal on one ticket as another succeeds,
and resolved condition 2641 without live actions. Compare a stalled selection,
a blocker without further details, an exhausted ticket with a scheduled retry,
the automatic release, and a second hold after that retry. When retry context
is missing, explain that a separate hold can remain. Check linked failure
text on both hosts.

**Rules:** R-BTN-163, R-BTN-155, R-BTN-370
