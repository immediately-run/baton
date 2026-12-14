---
title: "S-BTN-296 the registry read"
description: "GET /v1/admin/repositories answers an administrator's key every field it answered and an administrator's session the same JSON, each row with sync_keys, ci_identity and retired_at; a retired row only with ?retired=1; no key's line and no remote leaves."
section: "§11"
order: 390
---
`GET /v1/admin/repositories` answers an administrator's key every field it answered and an administrator's session the same JSON, each row with `sync_keys`, `ci_identity` and `retired_at`; a retired row only with `?retired=1`; no key's line and no `remote` leaves.
