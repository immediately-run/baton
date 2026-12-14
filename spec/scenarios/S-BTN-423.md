---
title: "S-BTN-423 concurrency changed live"
description: "runner concurrency raises a running runner's concurrency: it heartbeats at once with the new value and, once that beat is answered, claims up to it with no restart; lowered, its running legs finish and it claims nothing new until it holds fewer; a change during a placement pause is declared when the pause clears; a restart declares the start value; changes within 10 seconds ride one heartbeat."
section: "§8"
order: 410
---
`runner concurrency` raises a running runner's concurrency: it heartbeats at once with the new value and, once that beat is answered, claims up to it with no restart; lowered, its running legs finish and it claims nothing new until it holds fewer; a change during a placement pause is declared when the pause clears; a restart declares the start value; changes within 10 seconds ride one heartbeat.

**Rules:** R-BTN-375, R-BTN-4, R-BTN-72, R-BTN-107
