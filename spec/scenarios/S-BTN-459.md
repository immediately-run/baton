---
title: "S-BTN-459 Local station feedback and leg concurrency"
description: "Producers pause at immediate destinations, authorized work drains, and only closed waits allow recovery."
section: "§5"
order: 459
---
Fill a downstream queue, then its predecessor. Intake stays open until pressure reaches
that entry. Competing claims share a hard slot through first advance, exchange, release
and fencing. A shared check with declared pressure returns still runs at the
final station while its first departure is full. Reject a return that is not
both a source and an outcome. Apply the same settings to local and pinned graphs.
With a two-slot leg limited to one per host, a second runner on the same host
cannot take or chain into the occupied leg. Another host can take the second
slot. Retain the host slot until a reaped claim clears its fence. Refuse a
host limit above the pool size and refuse sync to a server missing support.
Earlier claims can overshoot high; the pause survives down to low. Pending
filings stay outside occupancy, retries stay admitted. Distinguish a drainable loop from
a closed pair and an unadmitted prerequisite trapped behind its dependent.

**Rules:** R-BTN-79, R-BTN-45, R-BTN-202
