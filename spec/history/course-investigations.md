---
title: "Investigating queues after retries"
description: "Include offer checks, queue movement and retry outcomes in private investigations."
---

2026-12-26 — R-BTN-55, R-BTN-79, S-BTN-289. A queue can remain above its limit after
the holds clear. The private observer can now rank checks for that situation.
The course page shows the leading check alongside the deterministic guidance.
Both deployments negotiate the expanded evidence so an observer supporting
grouped investigations can continue serving the existing checks. A manual
investigation releases the local queue while awaiting the observer.

[Review round 1](../../docs/review/course-investigations-round-1.mdx) covered
reservation timing, the age of evidence and expiry on the course page.
[Review round 2](../../docs/review/course-investigations-round-2.mdx) covered
cold starts, concurrent requests, stale results and compatible versions.
[Review round 3](../../docs/review/course-investigations-round-3.mdx) covered
manual results that arrive while an alarm waits on a failing observer.

2026-12-26 — R-BTN-79, S-BTN-289. The manual endpoint previously collapsed
every missing result into `invalid-params`. It now distinguishes stale input,
concurrent work, cooldowns, budget limits and unavailable assessments. An
observer that omits its reason leaves the cause unknown.

2026-12-27 — R-BTN-79, S-BTN-289. The enrolled repository now exposes
a read-only aggregate of its observer reservations to administrator sessions.
The course page reports how many investigations each ceiling allows and
when the daily and rolling limits release capacity.
