---
title: "S-BTN-231 a failed leg keeps what Baton found and what its agent last said"
description: "A failed agent leg's end detail keeps the stub's finding and the agent's last stdout line, masked and bounded."
section: "§4"
order: 250
---
A failing `implement` leg names what it looked for and quotes the agent's last output lines in the log, masked. A `merge` agent exits 0 with a PR still open and prints only its address: the end's `detail` names the open PR and keeps the address, even after 30 stderr lines. The leg never reports `merged` with a PR still open or none merged. A `fix` agent prints `Done.` without pushing required work: the detail names the missing push before `Done.`. With no stdout the detail gives only the finding. When both parts are long, both remain visible with marked cuts, and neither leaks a secret that would straddle a cut (§9.4). On a conflicting PR, the merge ends with a finished self-loop naming `fix` as its `next` (S-BTN-395), quoting the reason in its `detail`. A typed close refusal also abandons the leg without taking its proposed position.
After a tested push, a stale open listing for that PR followed by its exact
merged record and proven ancestry succeeds without another push. A changed
head, missing or different merge, open sibling or exhausted read allowance
cannot pass. Cancellation stops further reads.

**Rules:** R-BTN-131, R-BTN-144
