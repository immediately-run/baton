---
title: "S-BTN-408 a dependency target takes its waiting tickets' urgency"
description: "Each case starts afresh."
section: "§8"
order: 200
---
Each case starts afresh. In one course, B (rank 5) and C (rank 3) are ready at the same `to_end`, neither expedited, and A (rank 1, not expedited, no hold), at `filed` with `implement` queued, posts `depends_on: [B]`: B is offered before C, its ticket read showing `inherited.rank` from A and A in `waiting`, A's showing B in `waits_on`, and the Board's `ready[]` and the Tickets list showing B's `inherited.rank`; a claim, a release and a rebuild of `ready_tickets` keep it; nothing is written to B's overrides or file. With a second waiter A2 (rank 1), `from` names the lower id. With A held, B is ordered by its own keys. Diamond: A waits on E (held) and on M (no hold), both waiting on B: B takes A's rank through M; with M held too, it does not. A chain of 16 waits lends; a ticket 17 waits away does not, and B's `waiting` says `truncated`. A `depends_on` spelled with this arena's qualified id waits alike; another arena's ticket makes none; a `select: "parent"` prerequisite makes none. With A expedited: B orders after an owner-expedited D and before every unexpedited ticket, and B's claim counts toward rule 2's lane; with D and B claimed, an owner-expedited G and an inherited target F both lose the place and carry `expedite-bound`, and when one claim ends G is offered before F. A tagged `EXPEDITE` with `depends_on: [B1…B40]` makes at most two of them run with an expedite place at once. A target D2 in another course is merged by its inherited expedite, after an own expedite (R-BTN-61), and a new target B3 in a closed course is still recommended (R-BTN-79).

With the lane full and 60 ready targets inheriting expedite, an ordinary ticket with better ordinary keys still comes first, even at `?limit=1`.

**Rules:** R-BTN-370, R-BTN-120, R-BTN-75, R-BTN-12, R-BTN-61, R-BTN-79
