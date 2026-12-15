---
title: "S-BTN-442 the baton.dibber arena notice"
description: "A post naming a Dibber pin below recommended, or a store spec newer in minor than its reader, raises one arena baton.dibber notice naming the versions; raising recommended above a posted pin raises it too; it closes when a later accepted post shows neither."
section: "§4"
order: 290
---
An accepted post whose `source.dibber` names a pin below `recommended` raises one arena `baton.dibber` notice naming the pin and `recommended`; one whose store `spec` is a newer minor than its `reads` raises it naming both. A post with no `source.dibber`, or naming neither, raises none. Raising `recommended` above an arena's last posted pin raises the notice without a new post. The notice closes when a later accepted post shows neither cause. A `source.dibber` whose pin, `spec` or `reads` is malformed is refused `invalid-params`.

**Rules:** R-BTN-376, R-BTN-74
