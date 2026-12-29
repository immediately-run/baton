---
title: "S-BTN-459 Local station feedback and leg concurrency"
description: "Producers pause at immediate destinations, authorized work drains, and only closed waits allow recovery."
section: "§5"
order: 459
---
Fill a downstream queue, then its predecessor. Intake stays open until pressure reaches
that entry. Competing claims share a hard slot through first advance, exchange, release
and fencing. Earlier claims can overshoot high; the pause survives down to low. Pending
filings stay outside occupancy, retries stay admitted. Distinguish a drainable loop from
a closed pair and an unadmitted prerequisite trapped behind its dependent. Replay the
same disposable workload with and without a single leg slot. The slot limits
simultaneous tests, is released on suspension, and cannot stop a manual default-ref update
from invalidating an admitted test. Compare the exported loss observations (R-BTN-131).

**Rules:** R-BTN-79, R-BTN-45, R-BTN-202
