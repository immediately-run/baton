---
title: "S-BTN-242 a runner's local queue"
description: "While Baton answers, an order is claimed by name before an unnamed claim and dropped when refused."
section: "§8"
order: 70
---
While Baton answers, an order is claimed by name before an unnamed claim and dropped when refused. While Baton is unreachable an order naming its leg runs that leg once without a claim, warning that another runner may be running it; an order naming no leg waits. On Baton's return an ordinary claim finishes the leg from the kept result, its event carrying `local_order`, and the course goes on; a claim offered another leg reports nothing of the offline one; a malformed `local_order` is `invalid-params`.

**Rules:** R-BTN-202, R-BTN-72
