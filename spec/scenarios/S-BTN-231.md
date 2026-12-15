---
title: "S-BTN-231 a failed leg keeps what its agent last said"
description: "A failing implement leg names what it looked for and quotes the agent's last output lines, masked; a merge leg whose agent exits 0 with a PR of the ticket still open, or none merged, fails the same way and never reports merged; the claim's end detail is the failure's last line, masked and bounded."
section: "§4"
order: 250
---
A failing `implement` leg names what it looked for and quotes the agent's last output lines, masked; a `merge` leg whose agent exits 0 with a PR of the ticket still open, or none merged, fails the same way and never reports `merged`; the claim's end `detail` is the failure's last line, masked and bounded. Stdout and stderr are bounded separately: 30 subsequent stderr lines do not displace the stdout answer. On a conflicting PR, the merge ends with a finished self-loop naming `fix` as its `next` (S-BTN-395), quoting the reason in its `detail`. A typed close refusal also abandons the leg without taking its proposed position.

**Rules:** R-BTN-131, R-BTN-144
