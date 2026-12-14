---
title: "S-BTN-252 the reads' ETags"
description: "Every read a session may call carries a strong ETag decided before the read runs; an unchanged poll is 304 and reads a handful of rows; a write moves the tag, the clock bucket moves only a read that shows what the clock decides, another caller's or another query's tag is served in full, and no 304 is answered to a caller the read refuses; the board and history?before= answer a key as before."
section: "§11"
order: 150
---
Every read a session may call carries a strong `ETag` decided before the read runs; an unchanged poll is `304` and reads a handful of rows; a write moves the tag, the clock bucket moves only a read that shows what the clock decides, another caller's or another query's tag is served in full, and no `304` is answered to a caller the read refuses; the board and `history?before=` answer a key as before.

**Rules:** R-BTN-196, R-BTN-179
