---
title: "S-BTN-451 drain to the arena's target runner pin"
description: "An owner-set runner pin drains mismatched runners and identifies pins that did not move after restart."
section: "§8.3"
order: 60
---
A runner whose course commit differs from the arena target asks for no claim and exits 75 at a boundary with no held claims. The same host slot starting again with the same mismatch raises a condition naming the course pin and still takes no work. A runner that matches the target, or has no target set, can claim. The arena's runners read and dashboard compare the reported pins with the target.

**Rules:** R-BTN-66, R-BTN-72, R-BTN-107, R-BTN-119
