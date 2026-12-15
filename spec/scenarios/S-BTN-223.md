---
title: "S-BTN-223 a leg's capability request is confirmed by the runner"
description: "A leg's request to end blocked on a capability stands only when the runner's own check fails; the capability is then dropped until a later pass."
section: "§6"
order: 160
---
A leg's request to end blocked on a capability stands only when the runner's own check fails; the capability is then dropped until a later pass. A passing check, no check, or a name the executor provides makes it a counted `cannot-finish:transient`. Concurrent requests share one check run, and nothing the leg sent is forwarded.

**Rules:** R-BTN-126, R-BTN-121
