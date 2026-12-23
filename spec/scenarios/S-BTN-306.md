---
title: "S-BTN-306 retired routes"
description: "Retired UI, cutover, shadow and adoption routes are not found; the retained session writes and administrator reads still work."
section: "§11"
order: 460
---
`GET /v1/ui/state` and `POST /v1/ui/claims/{id}/resolve` are `not-found` and no registry entry names them; every `/v1/ui` write the dashboard calls is still an entry a session may call; `GET /v1/admin/repositories` and `GET /v1/admin/capacities` are answered by the one read dispatcher for every caller. The runner mode, shadow-report and adoption routes and the UI cutover and adoption-confirmation routes also return `not-found`. The runner heartbeat carries no mode map.

**Rules:** R-BTN-129, R-BTN-155
