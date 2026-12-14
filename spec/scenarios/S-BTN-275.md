---
title: "S-BTN-275 one condition"
description: "GET …/conditions/{condition} answers a session, an owner key and a granted key the condition with its outcome, its Resolve path, the ticket's position and the tickets blocked on its ticket; allowed is empty, no resolve being built; another arena's id is not-found; the list keeps its order and cursor and gains outcome, closed_at and resolve_url."
section: "§11"
order: 250
---
`GET …/conditions/{condition}` answers a session, an owner key and a granted key the condition with its outcome, its Resolve path, the ticket's position and the tickets blocked on its ticket; `allowed` is empty, no resolve being built; another arena's id is `not-found`; the list keeps its order and cursor and gains `outcome`, `closed_at` and `resolve_url`.

**Rules:** R-BTN-160, R-BTN-163
