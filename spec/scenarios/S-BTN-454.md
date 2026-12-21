---
title: "S-BTN-454 Ranked course map layout"
description: "Lay out stations, forward legs, checks and rework without treating a leg as a station."
section: "§6.2"
order: 557
---
The course map ranks stations from the entry and marks terminal stations. A forward leg has
one chip with arrows on anchors; forward legs can fork, join, and also have rework tags. Checks
are tags, stay pairs on forward legs are not drawn, and reconcile legs without outcomes in
`to` are unplaced. Cycles do not prevent ranking and unreachable stations follow in file order.
Long arrows use the side margin. A dense course fits with no overlapping boxes. A malformed
file still lays out the parts it can read, deterministically.

**Rules:** R-BTN-69, R-BTN-126
