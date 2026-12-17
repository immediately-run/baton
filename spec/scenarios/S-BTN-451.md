---
title: "S-BTN-451 Transient GitHub reads retry within one sync"
description: "A GitHub fact request fails transiently while the sync reads PR detail."
section: "§3"
order: 120
---
A GraphQL detail request returns 502 once, times out or returns truncated JSON. The sync logs the retry, sends the same checked request and posts after it succeeds. When a batch returns 504 three times, REST supplies its detail and the next batch still uses GraphQL. A truncated REST page is also retried. A rate-limit answer is not retried. If a failed request spent the last of the host's budget, the retry is refused before another request is sent.

**Rules:** R-BTN-96, R-BTN-11
