---
title: "S-BTN-306 the cutover's retired routes"
description: "GET /v1/ui/state and POST /v1/ui/claims/{id}/resolve are not-found and no registry entry names them; every /v1/ui write the dashboard calls is still an entry a session may call; GET /v1/admin/repositories and GET /v1/admin/capacities are answered by the one read dispatcher for every caller."
section: "§11"
order: 460
---
`GET /v1/ui/state` and `POST /v1/ui/claims/{id}/resolve` are `not-found` and no registry entry names them; every `/v1/ui` write the dashboard calls is still an entry a session may call; `GET /v1/admin/repositories` and `GET /v1/admin/capacities` are answered by the one read dispatcher for every caller.
Writes on those two administrator paths remain administrator-only. An owner key's registry
write is `403 forbidden`, with the action registry's refusal, just like its read.

**Rules:** R-BTN-129, R-BTN-155
