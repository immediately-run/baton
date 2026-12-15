---
title: "S-BTN-441 Baton's Dibber floor at filing"
description: "Every /v1 response names the Dibber versions Baton serves; a next whose Dibber-Client is below min is refused dibber-too-old and takes no number; a request without the header, or any other route, is not judged by it; recommended only rises."
section: "§4"
order: 280
---
Every response under `/v1`, a refusal included, carries `Dibber-Client-Versions` with `min` and `recommended`. A `next` whose `Dibber-Client` is below `min` is refused `dibber-too-old` with the Dibber's version, `min` and `recommended`, and no number is taken and no `sequence` event is written; at or above `min` it takes the number as before. A `next` without `Dibber-Client`, and a `tickets status` read below `min`, are answered as before. A key that may not take a number is refused as before, whatever its `Dibber-Client`. `admin settings set --recommended-dibber` raises `recommended` and is refused below the code's default.

**Rules:** R-BTN-376, R-BTN-199
