---
title: "S-BTN-277 the address of a condition"
description: "GET /conditions/{id} is 302 to the condition's page in the tree for a session holding its arena, and the shell — the same bytes — with no cookie, an unknown id or a request from another site; GET /v1/conditions/{condition} answers the session alone."
section: "§11"
order: 270
---
`GET /conditions/{id}` is `302` to the condition's page in the tree for a session holding its arena, and the shell — the same bytes — with no cookie, an unknown id or a request from another site; `GET /v1/conditions/{condition}` answers the session alone.

**Rules:** R-BTN-163, R-BTN-16
