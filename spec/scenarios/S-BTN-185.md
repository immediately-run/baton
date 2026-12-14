---
title: "S-BTN-185 human gates"
description: "Where an approver list is [human], only a human_only key, or a dashboard session whose role may take the act (with the security-key touch under hardware), approves, changes the policy or lifts a hold, and an owner key outside a session does not; a human_only key registers only with an existing one's signature; human-gates holds while approvers.members and approvers.policy are human-only, and human-gates-hardware only where human_key is hardware and a human_only owner key of the arena meets it."
section: "§12"
order: 30
---
Where an approver list is `[human]`, only a `human_only` key, or a dashboard session whose role may take the act (with the security-key touch under `hardware`), approves, changes the policy or lifts a hold, and an owner key outside a session does not; a `human_only` key registers only with an existing one's signature; `human-gates` holds while `approvers.members` and `approvers.policy` are human-only, and `human-gates-hardware` only where `human_key` is `hardware` and a `human_only` owner key of the arena meets it. A bare break-glass line or unverified stored marker cannot satisfy `hardware` (changes with B-560). An allowlisted, attested key approves with signed touch and user verification; a switch stranding an approver list or a signature missing either flag is refused.

**Rules:** R-BTN-185, R-BTN-189; SSH hardware approval and refusals tested; `human-gates` held on the lists not built (B-189)
