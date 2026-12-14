---
title: "S-BTN-192 approver lists"
description: "A change to an approver list is judged against approvers.policy in force before it, and a listed key's session counts as the key where R-BTN-188 admits it."
section: "§12"
order: 70
---
A change to an approver list is judged against `approvers.policy` in force before it, and a listed key's session counts as the key where R-BTN-188 admits it. A list naming only a revoked key, revoking the only key that satisfies a list, and a legacy projection leaving one unsatisfiable are refused. `human-gates-hardware` also requires `human_key: hardware`, and an unverified key cannot meet a hardware minimum (changes with B-560).

**Rules:** R-BTN-188, R-BTN-185, R-BTN-189
