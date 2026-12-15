---
title: "S-BTN-236 runner names"
description: "runner=me and min_runner_version pass; worker in the blocks or prerequisites query and min_worker_version in a registry entry are invalid-params, even beside the current spelling. A heartbeat returns runner_id, not worker_id. The migrations preserve runners and their claim references while removing the old column names and the rename-window timestamp."
section: "§4"
order: 210
---
`runner=me` and `min_runner_version` pass; `worker` in the blocks or prerequisites query and `min_worker_version` in a registry entry are `invalid-params`, even beside the current spelling. A heartbeat returns `runner_id`, not `worker_id`. The migrations preserve runners and their claim references while removing the old column names and the rename-window timestamp.

**Rules:** R-BTN-14, R-BTN-65
