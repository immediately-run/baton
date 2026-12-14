---
title: "S-BTN-338 queue health"
description: "An aged ready leg with a missing capability, no live runner, or a dead asker appears in the arena report with the actual refusal counts (empty if nobody asked)."
section: "§4"
order: 240
---
An aged ready leg with a missing capability, no live runner, or a dead asker appears in the arena report with the actual refusal counts (empty if nobody asked). The arena has one advisory, closed when no aged leg remains. A post-end snapshot wait outranks another runner's refusal in the ready-list diagnosis, and is shown as waiting for a sync with its latest result.

**Rules:** R-BTN-79, R-BTN-75, R-BTN-163, R-BTN-62
