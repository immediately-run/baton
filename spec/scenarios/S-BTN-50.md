---
title: "S-BTN-50 owner state exported"
description: "Freeze, seal, export and import move owner state to an empty Baton: the seal waits for active and fence-pending claims, two exports are identical, the source then answers sealed, and import continues the sequence and preserves the policy chain, floors, human-key register and session-host reset."
section: "§4"
order: 90
---
Freeze, seal, export and import move owner state to an empty Baton: the seal waits for active and fence-pending claims, two exports are identical, the source then answers `sealed`, and import continues the sequence and preserves the policy chain, floors, human-key register and session-host reset. A pending position survives a further move and is claimable after a stale post. A person-need acknowledgement survives only if the declaration still matches its index and text. Tampered, incomplete or second imports, unsatisfied floors, and human keys that collide with destination administrators are refused.

**Rules:** R-BTN-88
