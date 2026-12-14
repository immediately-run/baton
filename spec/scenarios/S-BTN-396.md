---
title: "S-BTN-396 GitHub GraphQL refusal"
description: "A gate answers a sync's GraphQL detail request with 405 or 501."
section: "§3"
order: 110
---
A gate answers a sync's GraphQL detail request with 405 or 501. The sync uses REST for the host's remaining PR detail and reads the whole board within the higher-quota budget; the same reading under the lower budget fails without exceeding it. A 405 on a later GraphQL comment page restarts that PR over REST without dropping or duplicating comments. A GraphQL rate limit or 502 fails the sync without falling back.

**Rules:** R-BTN-96
