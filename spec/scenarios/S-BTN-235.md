---
title: "S-BTN-235 the dashboard poll's ETag"
description: "The read a screen polls (the arena's tickets) carries a strong ETag over R-BTN-196's state version, the caller, the route and a coarse clock bucket; an unchanged poll is 304 and reads a handful of rows; a write changes the tag and a heartbeat's liveness does not; another caller's tag is served in full."
section: "§11"
order: 110
---
The read a screen polls (the arena's tickets) carries a strong `ETag` over R-BTN-196's state version, the caller, the route and a coarse clock bucket; an unchanged poll is `304` and reads a handful of rows; a write changes the tag and a heartbeat's liveness does not; another caller's tag is served in full.

**Rules:** R-BTN-196
