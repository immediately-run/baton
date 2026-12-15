---
title: "S-BTN-443 the coordinator command's Dibber and protocol"
description: "tickets next and status with --coordinator send Dibber-Client from DIBBER_CLIENT, or dibber/0.0.0; answer in protocol 1 when DIBBER_COORDINATOR_PROTOCOL is unset or 1; refuse any other value before any request; status carries protocol and, when Baton stated them, the Dibber versions."
section: "§4"
order: 300
---
Run with `--coordinator`, `baton tickets next` and `baton tickets status` send `Dibber-Client` with `DIBBER_CLIENT`'s value when, its `+<build>` dropped first, it names Dibber and a Dibber version, and `Dibber-Client: dibber/0.0.0` when it is unset or malformed; `baton tickets next` without `--coordinator` sends none. With `DIBBER_COORDINATOR_PROTOCOL` unset or `1` they print protocol 1's answer, and `status`'s object carries `protocol: 1` and, when its last response carried `Dibber-Client-Versions`, `dibber` with that response's `min` and `recommended`; with no ids, or against a Baton that states no Dibber versions, it carries `protocol` alone. With `2`, `0`, `1.0` or a value that is not a number, each exits non-zero before any request, naming protocol 1. A `dibber-too-old` refusal exits non-zero with one line naming the three versions.

**Rules:** R-BTN-199, R-BTN-376, R-BTN-74
