---
title: "S-BTN-210 repository code through `exec`"
description: "Every call into repository code — a leg's run, close and hand-off, a run override, ranking, a ticket source, a station function, an install — goes through the executor's start or exec with its kind, and never runs in the runner's own process."
section: "§8"
order: 260
---
Every call into repository code — a leg's run, close and hand-off, a run override, ranking, a ticket source, a station function, an install — goes through the executor's `start` or `exec` with its kind, and never runs in the runner's own process. A pinned executor's brief carries the claim answer's scope, the resolved course and leg-state branches, and the loaded course's id and leg declarations, without claim credentials. A restart with a stalled cleanup-only lookup keeps its private marker for a later retry, settles other records and replays their saved ends without rerunning hand-off.

**Rules:** R-BTN-107, R-BTN-133
