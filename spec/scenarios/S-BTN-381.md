---
title: "S-BTN-381 not the change's"
description: "A checked not-the-change reaches fixed with run-tests next, once per red tree."
section: "§5"
order: 405
---
A checked `not-the-change` reaches `fixed` with `run-tests` next. Wrong SHAs fail `error.contract-output`; a second request on the same red tree is held `non-retryable:blocked`, a different red tree can be retested, and branch-written output cannot substitute for Baton's record. A push takes the ordinary fix path and a no-push request at `reviewed` is refused.

**Rules:** R-BTN-131, R-BTN-24, R-BTN-163
