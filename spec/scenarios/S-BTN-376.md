---
title: "S-BTN-376 the forge fails a push"
description: "Two known server failures followed by acceptance finish a stub push without changing its commit."
section: "§5"
order: 380
---
Two known server failures followed by acceptance finish a stub push without changing its commit. Policy, permission and unknown ref rejections are not retried. With no open PR, an unpushed commit is preserved on the matching ticket branch without claiming a PR, or a persistent server error ends `transient` naming the branch and commit.

**Rules:** R-BTN-131
