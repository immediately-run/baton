---
title: "S-BTN-287 one runner"
description: "GET …/runners/{runner} is the list's row with the profile, the earlier attempts on the live ticket's leg and the window's claims with nested activities; a window over 7 days is invalid-params, a runner not granted here not-found."
section: "§11"
order: 340
---
`GET …/runners/{runner}` is the list's row with the profile, the earlier attempts on the live ticket's leg and the window's claims with nested activities; a window over 7 days is `invalid-params`, a runner not granted here `not-found`. The runner timeline draws overlapping claims on separate rows of the same time scale, with room for their nested activities. Even short claims at the window's edge can be selected independently. The table and keyboard order follow the read. A suspension with a finished final run, including a finished self-loop, shows its handoff station. An abandoned or missing final run leaves a neutral suspension, even if an earlier run finished. Two handoffs at the same station can differ: routine CI needs no attention; an open decision does. An answer or a successor outside this runner's window clears attention without changing the historical end. A later hold does not attach to superseded claims. The read stays arena-scoped with a constant statement count. The legend, short and full bars, accessible names, table and keyboard-selected details agree after refresh; older responses remain usable and external text is literal.
An open informational notice does not make routine CI actionable. A notification that needs
a person still counts. An open `baton.selection-attention` condition flags the handoff even
without stored restarts. Queuing a leg clears that flag without changing the historical end.
Even on the shortest attended bars, the attention marker is separate
from the glyph that distinguishes a handoff from a suspension with missing evidence.

**Rules:** R-BTN-3, R-BTN-146, R-BTN-40, R-BTN-163
