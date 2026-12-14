---
title: "S-BTN-37 a course changes under a claim"
description: "A renamed leg carries its claim, attempts, backoff, timers and held position over; a removed station ends the claim course-changed; dropping a closed self-loop's outcome before its end settles as a suspension at the claim's station even if the leg's departure moved, or as released:course-changed if the leg was removed."
section: "§5"
order: 80
---
A renamed leg carries its claim, attempts, backoff, timers and held position over; a removed station ends the claim `course-changed`; dropping a closed self-loop's outcome before its end settles as a suspension at the claim's station even if the leg's departure moved, or as `released:course-changed` if the leg was removed. Both free the claim's slot without recording a finish. `stale-skills` follows only a raised `min_runner_version`; an invalid file is refused and raised, the previous kept.

**Rules:** R-BTN-64, R-BTN-71, R-BTN-142, R-BTN-69
