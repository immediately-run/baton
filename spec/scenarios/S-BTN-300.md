---
title: "S-BTN-300 the sessions read"
description: "GET /v1/admin/sessions lists the live sessions by key fingerprint and times, the caller's own current, none for a key's call; a logged-out, expired or de-listed key's session is not listed; no cookie value and no stored hash leaves."
section: "§11"
order: 430
---
`GET /v1/admin/sessions` lists the live sessions by key fingerprint and times, the caller's own `current`, none for a key's call; a logged-out, expired or de-listed key's session is not listed; no cookie value and no stored hash leaves.

The Sessions screen labels the rows as dashboard sign-ins, distinguishes them from runner
sessions and leg pages, and marks the caller's own without exposing credentials.
