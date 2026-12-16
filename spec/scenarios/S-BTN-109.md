---
title: "S-BTN-109 legs in a checkout"
description: "Not built: verified read-only leg trees (R-BTN-133)."
section: "§8"
order: 360
---
Not built: verified read-only leg trees (R-BTN-133). In that design, leg scripts of each supported extension run from a read-only worktree at their commit, with one lockfile install per digest; a lost lease or a Cancel kills the install; an unsupported Node, a foreign lockfile, a config repository import and a runner without `runner:leg-trees` are each refused. Live snapshot ancestry is covered separately by S-BTN-118 (R-BTN-143).

**Rules:** R-BTN-133, R-BTN-143
