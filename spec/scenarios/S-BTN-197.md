---
title: "S-BTN-197 the repository policy"
description: "A new arena gets its forge's default policy."
section: "§12"
order: 60
---
A new arena gets its forge's default policy. An ordinary owner on the prior `[owner]` list may apply `protected` when a `human_identity` is set and an eligible `human_only` owner can satisfy the resulting human gates; without that eligible key the apply is refused. Apply writes only its preset knobs, preserving the floors, identity and eligible service writers. Applying `cooperative` over a set `human_identity` preserves it in the preview and the stored policy. A new write using a retired knob is refused `invalid-params` naming the knob. A stored version naming `outbox.forge-check` reads without the knob, with its stored hash and guarantees unchanged. Every change needs an approver on `approvers.policy` as it stands, never a delegated key, and names its base version (`conflict` otherwise). The current legacy policy projects without widening authority, dropping the knobs B-189 retires. The effective hash change is audited, and the first authorised write appends to the original hash chain. Historical versions keep their stored hashes and never acquire today's floors. Export and import preserve the chain and round-trip a legacy policy with an unmaterialized floor on the source schema before attempting conversion; the restored floor must cause the same migration decision as the original. An explicitly empty legacy floor section is accepted when there are no rows, but omitting the required section is refused even with a recomputed digest (changes with B-560).

**Rules:** R-BTN-188, R-BTN-189, R-BTN-180, R-BTN-88
