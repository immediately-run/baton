---
title: "S-BTN-339 secret rotation"
description: "Local deployment and host inventories show metadata but no values; a rotated administrator key works and the old one fails; a runner replacement preserves the grant; a fresh database boots with the updated owner seed; both webhook verifiers work at the forge switch and only the new one works after overlap."
section: "§11"
order: 30
---
Local deployment and host inventories show metadata but no values; a rotated administrator key works and the old one fails; a runner replacement preserves the grant; a fresh database boots with the updated owner seed; both webhook verifiers work at the forge switch and only the new one works after overlap. When the forge update is uncertain, the old verifier stops at the staging cutoff and a condition remains open until repair. Manifest conversion validates the App before handing any values to the sink.

**Rules:** R-BTN-57, R-BTN-58, R-BTN-136
