---
title: "S-BTN-109 legs in a checkout"
description: "Not built: read-only leg trees (R-BTN-133) and live ancestry verification (R-BTN-143)."
section: "§8"
order: 360
---
Not built: read-only leg trees (R-BTN-133) and live ancestry verification (R-BTN-143). In that design, leg scripts of each supported extension run from a read-only worktree at their commit, with one lockfile install per digest; an off-branch sha is refused before install; a lost lease or a Cancel kills the install; an unsupported Node, a foreign lockfile, a config repository import and a runner without `runner:leg-trees` are each refused.

**Rules:** R-BTN-133, R-BTN-143
