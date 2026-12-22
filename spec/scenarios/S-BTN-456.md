---
title: "S-BTN-456 A policy-named service posts a fact arrival"
description: "A named service key records and applies a merge fact once; a key without arrival authority records nothing."
section: "§12"
order: 556
---
A service key named in the arena's arrival policy attests a merged PR on a live ticket. Baton records the authenticated writer and applies the fact leg once. A repeat with a fresh nonce returns the original record while it is in force. An unnamed service key, a runner, and an owner cannot write the arrival. Malformed facts, mismatched ticket or ref subjects, and verdict-mapped legs without a fixed verdict are refused. Revoking a held fact prevents that record from moving the ticket, but does not suppress another eligible candidate for the same PR. A fresh nonce can replace a revoked or lapsed record without replaying the old one.

**Rules:** R-BTN-39, R-BTN-181, R-BTN-192, R-BTN-203
