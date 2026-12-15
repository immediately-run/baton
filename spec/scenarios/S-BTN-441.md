---
title: "S-BTN-441 Baton's Dibber floor at filing"
description: "Every /v1 response names the Dibber versions Baton serves; a ticket-kind next whose Dibber-Client is below min is refused dibber-too-old and takes no number; other kinds, other routes and a request without the header are not judged; recommended only rises."
section: "§4"
order: 280
---
Every response under `/v1`, a refusal included, carries `Dibber-Client-Versions` with `min` and `recommended`. A `next` of a `ticket-<prefix>` kind whose `Dibber-Client` is below `min` is refused `dibber-too-old` with the Dibber's version, `min` and `recommended`, and no number is taken and no `sequence` event is written; at or above `min` it takes the number as before, `0.8.0-rc.1` is below a `min` of `0.8.0`, and the longest Dibber version (three 9-digit parts and a 32-character prerelease) is read as written. A `Dibber-Client` over 80 characters, or not naming Dibber and a Dibber version, is judged as version `0.0.0`. A `next` without `Dibber-Client`, a `next` of the `rule` kind below `min`, and a `tickets status` read below `min` are answered as before. A key that may not take a number is refused as before, whatever its `Dibber-Client`. `admin settings set --recommended-dibber` raises `recommended` and is refused below the code's default or for a value that is not a Dibber version.

**Rules:** R-BTN-376, R-BTN-199
