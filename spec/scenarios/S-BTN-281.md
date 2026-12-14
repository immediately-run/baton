---
title: "S-BTN-281 a session's resync and accept"
description: "POST /v1/repositories/{repository}/resync dispatches the arena's sync once and logs who asked, is conflict within the dispatch window, refuses force and sha by name, refuses retired and unknown arenas as R-BTN-47 specifies, and requires the dashboard's origin for a session."
section: "§11"
order: 310
---
`POST /v1/repositories/{repository}/resync` dispatches the arena's sync once and logs who asked, is `conflict` within the dispatch window, refuses `force` and `sha` by name, refuses retired and unknown arenas as R-BTN-47 specifies, and requires the dashboard's origin for a session. The legacy `POST /v1/ui/resync` alias retains those checks and stays session-only during Stage 1. `POST /v1/ui/board/accept` takes the held post; it and the shared resync route are the Sync screen's controls.

**Rules:** R-BTN-11, R-BTN-16, R-BTN-47, R-BTN-73
