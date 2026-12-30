---
title: "CLI runner replacement during a leg"
description: "Why the proposed upgrade path separates the lifetime of a command from the process supervising it."
---

The [original proposal](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/runner-upgrades.md) studied replacing a CLI runner without
waiting for each leg to finish. A session JSON file already survives a process exit.
Transactional state helps settle several claims and pending operations together, while
an independent executor preserves the outstanding call. The initial proposal left the
lease, stop and drain rules in force.

2026-12-22: the CLI exposes the R-BTN-9 request as `--lease-timeout-s` (S-BTN-454).
An operator can size the initial lease for an executor with a fixed key expiry.
The runner still waits for Baton to confirm an increase. Each upgrade reads a fresh
host approval list so an operator can stage a new build while work continues.
See the [supervised upgrade procedure](../../docs/runner-state.mdx#supervised-cli-upgrades)
and [remaining recovery work](../proposals/runner-upgrades.md).
