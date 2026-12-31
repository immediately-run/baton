---
title: "S-BTN-280 the sync view"
description: "GET …/sync answers the head and its source, the observation counter with an outstanding number's age, the last recorded post, held posts, the mode, the arena's discrepancies inside ?since= (30 days at most) by kind, adoptions to an administrator alone, and allowed to an administrator's session."
section: "§11"
order: 300
---
`GET …/sync` answers the head and its source, the observation counter with an outstanding number's age, the last recorded post, held posts, the mode, the arena's discrepancies inside `?since=` (30 days at most) by kind, `adoptions` to an administrator alone, and `allowed` to an administrator's session.
Repeated requests preserve the earliest `sync_wanted_at` for that repository. The
request can become late while `head.received_at` stays fixed. A post above the
request fence clears it. `sync_client` includes the served minimum and recommendation
even when the sync reported no version.
`dispatch.adapter_configured` distinguishes repositories with a registered dispatch
adapter from those without one, independently of workflow registration and credentials.

**Rules:** R-BTN-11, R-BTN-28, R-BTN-62, R-BTN-85, R-BTN-94, R-BTN-197
