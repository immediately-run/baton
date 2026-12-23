---
title: "S-BTN-462 focused queue health"
description: "A dashboard warning opens the queue health evidence for its exact ticket and queued leg."
section: "§5"
order: 240
---
A ready-ticket explanation on Board, Tickets or the ticket page opens Queue health filtered to
the ticket's qualified id and, when known, its queued leg. Direct entry and browser history keep
that selection, and clearing it restores the arena report. A foreign id never selects a ticket
with the same local id. The current offer explanation distinguishes closed intake, capacity waits,
claim gates and unknown reasons. For intake the report points to queue-over conditions, separate
from past observations, whose totals and per-runner counts remain available. No matching queue
episode and an episode with no observations are distinct states. A warning for a stored capability
block opens the same focused view and names the current missing capability even when the report has
no matching entry yet. Unrelated URL parameters do not count as a ticket or leg filter. Nothing
in this view gates a claim.

**Rules:** R-BTN-79, R-BTN-112
