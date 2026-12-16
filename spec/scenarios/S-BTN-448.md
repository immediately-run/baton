---
title: "S-BTN-448 counting occurrence reports"
description: "The counters group validated occurrence fields, preserve the span of backlogged failures without counting them in live rates, and bound new issues and pointers during floods."
section: "§7"
order: 448
---
An invalid field is counted as `invalid`; a runner's report cannot take a server source. A valid occurrence id retried by the same reporter does not count again. Ten thousand queued failures preserve their span without contributing to live rates. Reports past the entry rate keep their counts but not pointers, while excess new fingerprints count on overflow.

**Rules:** R-BTN-33, R-BTN-32
