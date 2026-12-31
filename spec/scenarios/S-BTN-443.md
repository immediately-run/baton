---
title: "S-BTN-443 the coordinator command's Dibber and protocol"
description: "The coordinator uses protocol 1 for normal allocation and status, and protocol 2 for external allocation only."
section: "§4"
order: 300
---
Run with `--coordinator`, `baton tickets next` and `baton tickets status` send `Dibber-Client` with `DIBBER_CLIENT`'s value when, its `+<build>` dropped first, it names Dibber and a Dibber version, and `Dibber-Client: dibber/0.0.0` when it is unset or malformed; `baton tickets next` without `--coordinator` sends none. With `DIBBER_COORDINATOR_PROTOCOL` unset or `1` they print protocol 1's answer, and `status`'s object carries `protocol: 1` and, when its last response carried `Dibber-Client-Versions`, `dibber` with that response's `min` and `recommended`; with no ids, or against a Baton that states no Dibber versions, it carries `protocol` alone. With `2` without an external allocation request, `0`, `1.0` or a value that is not a number, each exits non-zero before any request, naming protocol 1. Protocol 2 with `DIBBER_EXECUTION=external` is S-BTN-234. A `dibber-too-old` refusal exits non-zero with one line naming the three versions.

**Rules:** R-BTN-199, R-BTN-376, R-BTN-74
