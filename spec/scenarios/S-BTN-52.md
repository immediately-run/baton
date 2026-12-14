---
title: "S-BTN-52 the deadline"
description: "A leg with max_duration that overruns is released leg-timeout, a failed attempt, then reaped with a fence; leg_finished re-arms the deadline and withdraws a pending release; a leg with no deadline has the lease alone."
section: "§7"
order: 110
---
A leg with `max_duration` that overruns is released `leg-timeout`, a failed attempt, then reaped with a fence; `leg_finished` re-arms the deadline and withdraws a pending release; a leg with no deadline has the lease alone.

**Rules:** R-BTN-90, R-BTN-167
