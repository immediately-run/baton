---
title: "S-BTN-439 runner credentials stay with the runner"
description: "The runner authenticates after removing its Baton credentials from child environments and masks its secret and key-file contents in leg output."
section: "§8"
order: 431
---
A host check and a leg print which Baton credential variables they inherit; neither sees any of the three. Later heartbeats and the end still authenticate. If a leg prints the runner secret or the key-file contents, the runner log replaces those values with `***`. Verbose close and handoff logs also mask multiline private key blocks and literal credentials without hiding unrelated diagnostics.

From a checkout, both `baton runner start` and `baton run` start the bundler without the three credential variables; the first heartbeat still authenticates.

**Rules:** R-BTN-144
