---
title: "S-BTN-334 the core keeps its safety through random interleavings"
description: "A shrinkable random sequence of claims, heartbeats, advances, ends, sync observations and posts, clock ticks past leases and fences, reaps, and owner holds, confirms and releases, over several runners and tickets on the local host, leaves after every step: observations only increasing, at most one live holder per ticket, no runner over its concurrency and no key over its ceiling (the grant's max_claims until B-580), confirmation only after a newer observation, failed attempts within the retry bound and capacity within its seats; a failing run prints its seed and shrunk action list, and the seed replays it."
section: "§11"
order: 630
---
A shrinkable random sequence of claims, heartbeats, advances, ends, sync observations and posts, clock ticks past leases and fences, reaps, and owner holds, confirms and releases, over several runners and tickets on the local host, leaves after every step: observations only increasing, at most one live holder per ticket, no runner over its concurrency and no key over its ceiling (the grant's `max_claims` until B-580), confirmation only after a newer observation, failed attempts within the retry bound and capacity within its seats; a failing run prints its seed and shrunk action list, and the seed replays it.

**Rules:** R-BTN-4, R-BTN-10, R-BTN-62, R-BTN-122, R-BTN-178
