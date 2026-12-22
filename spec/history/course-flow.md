---
title: "Station feedback and leg concurrency"
description: "The shift from course-wide queue advice to local station feedback."
---

2026-12-22 — R-BTN-79 adds optional station watermarks, transactional leg assignments and
closed-wait diagnosis (S-BTN-456). The [research report](../../docs/plans/station-backpressure.mdx)
explains why the chosen design allows overshoot and avoids hard destination reservations.
The first station watermark replaces course-wide intake advice. Courses with no watermarks
keep that advice. R-BTN-202 retires unclaimed offline starts and retains reconciliation of
results that older clients saved.
