---
title: "S-BTN-500 bounded rollout evaluation"
description: "Evaluate functional and health observations for one rollout using its own traffic, window and deadline."
section: "§5"
order: 500
---

Use a pinned delivery plan, two cohorts, a deterministic sample reader, and a supplied clock.
With zero or partial traffic, a missing health interval or insufficient journey runs, do not
pass. Adjacent buckets may arrive out of order; duplicates never add traffic, runs or samples.
A failing journey or breached health limit fails even before the interval completes. Pass at
the window boundary only when matching traffic and all checks suffice in each cohort.
In the middle of the window, change the artifact revision or rollout generation. No later
healthy data for that replacement can complete the original window. A fresh remediation
window requires new traffic and checks, but does not extend the deadline. Reject unadmitted
writers, wrong units, future times, other populations, and evidence bound to a different
attempt or changed threshold. At the deadline, require an explicit decision for stale,
incomplete, unavailable or contradictory evidence. After the deadline, never infer success.

Pass with exactly 64 healthy cohort/check buckets; refuse a plan requiring 65. Wake within
the window and detect a breach at the suggested time. Before and at the deadline, retain
the checked pointer to a terminal rollout or a confirmed check failure when an unrelated
reader is down, but never pass during an outage. Report invalid evidence over stale evidence
when a batch contains both, regardless of record order.

**Rules:** R-BTN-32, R-BTN-82, R-BTN-98, R-BTN-33
