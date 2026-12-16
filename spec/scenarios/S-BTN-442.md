---
title: "S-BTN-442 the baton.dibber arena notice"
description: "A post naming a Dibber pin below recommended, or a store spec newer in minor than its reader, raises one arena baton.dibber notice naming the versions; raising recommended above a posted pin raises it too; it closes when a later accepted post shows neither; admin tenant lists the stale arenas; a post without source.dibber changes nothing."
section: "§4"
order: 290
---
An accepted post whose `source.dibber` names a pin below `recommended` raises one arena `baton.dibber` notice naming the pin and `recommended`; one whose store `spec` is a newer minor than its `reads` raises it naming both. A post with no `source.dibber`, or naming neither, raises none. Raising `recommended` above an arena's last posted pin raises the notice without a new post. The notice closes when a later accepted post shows neither cause. A later post without `source.dibber` leaves the stored one, and the notice, as they were. A `source.dibber` with an unknown key, without `reads`, or whose pin, `spec` or `reads` is malformed or over its bound is refused `invalid-params`. `admin tenant`'s `stale_dibber` lists an arena that has never posted `source.dibber`, one whose last `source.dibber` names no pin, and one whose pin is below `recommended`, and no other.

**Rules:** R-BTN-376, R-BTN-74
