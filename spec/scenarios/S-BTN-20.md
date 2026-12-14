---
title: "S-BTN-20 an account that cannot serve"
description: "Not built (B-549)."
section: "§6"
order: 20
---
Not built (B-549). A runner whose account behind a capability is exhausted stops declaring the capability and reports it withdrawn on its heartbeat; its leg in flight on it ends `released:blocked` on that capability, spending no attempt; another runner declaring it is offered the leg at once, and with none the leg waits on its `capability` block; once its probe passes the runner declares it again and is offered legs.

**Rules:** R-BTN-72, R-BTN-76, R-BTN-126
