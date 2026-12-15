---
title: "S-BTN-445 a leg whose Dibber pin is below min"
description: "A runner whose latest Dibber-Client-Versions min is above the arena's pin ends the leg error.spec before its agent starts; a host BATON_DIBBER, or a runner that has received no header, is not judged."
section: "§4"
order: 320
---
A runner that last received `Dibber-Client-Versions` with a `min` above the arena's pin ends the leg `error.spec` before its agent starts, naming the pin and `min`; the agent command never runs. With the pin at or above `min`, with the host's `BATON_DIBBER` set, or before the runner has received the header, the leg starts as before.

**Rules:** R-BTN-376, R-BTN-74
