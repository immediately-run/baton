---
title: "S-BTN-295 the grants read, extended"
description: "GET /v1/owner/{repository}/grants omits retired grant role, domain and set_by, and includes each owner's kind and human_only, each bar's set_by, sync_keys, dependency_consents and not_built; no key's line leaves; an administrator's session reads the owner key's JSON, and another owner, a runner and an administrator's key are forbidden."
section: "§11"
order: 380
---
`GET /v1/owner/{repository}/grants` omits retired grant `role`, `domain` and `set_by`, and includes each owner's `kind` and `human_only`, each bar's `set_by`, `sync_keys`, `dependency_consents` and `not_built`; no key's line leaves; an administrator's session reads the owner key's JSON, and another owner, a runner and an administrator's key are `forbidden`.
