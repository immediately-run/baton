---
title: "S-BTN-412 an arena's API names"
description: "Every /v1/repositories[/…] read in the action registry, called by the same key under /v1/arenas[/…], answers the same status, body and ETag, for an owner, a stranger, an administrator, a session and no key; a signed write sent to the /v1/arenas path is verified and served; every response object with repository also names arena, the same value; a served /v1/repositories request records one deprecated_fields sighting for its arena that day, and a /v1/arenas or refused one records none, and no event; on both hosts."
section: "§8"
order: 220
---
Every `/v1/repositories[/…]` read in the action registry, called by the same key under `/v1/arenas[/…]`, answers the same status, body and `ETag`, for an owner, a stranger, an administrator, a session and no key; a signed write sent to the `/v1/arenas` path is verified and served; every response object with `repository` also names `arena`, the same value; a served `/v1/repositories` request records one `deprecated_fields` sighting for its arena that day, and a `/v1/arenas` or refused one records none, and no event; on both hosts.

**Rules:** R-BTN-371
