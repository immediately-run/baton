---
title: "CLI runner replacement during a leg"
description: "Why the proposed upgrade path separates the lifetime of a command from the process supervising it."
---

The [proposal](../proposals/runner-upgrades.md) studies replacing a CLI runner without
waiting for each leg to finish. A session JSON file already survives a process exit.
Transactional state helps settle several claims and pending operations together, while
an independent executor preserves the outstanding call. The link in §8 adds no built
behaviour. Existing lease, stop and drain rules remain in force.
