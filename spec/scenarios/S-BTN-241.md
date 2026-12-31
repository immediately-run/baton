---
title: "S-BTN-241 dependencies on another repository's tickets"
description: "A ticket may depend on a qualified id in another arena: an unknown target is refused, the dependency gates until the target closes, a less visible target needs its owners' consent (each change logged), a cycle across boards is refused naming its path, and the CLI's check and check --claimable resolve qualified ids."
section: "§4"
order: 270
---
A ticket may depend on a qualified id in another arena: an unknown target is refused, the dependency gates until the target closes, a less visible target needs its owners' consent (each change logged), a cycle across boards is refused naming its path, and the CLI's `check` and `check --claimable` resolve qualified ids. An acyclic batch can still prevent two boards from publishing. The authenticated preflight distinguishes publication order, a real cycle, withdrawal and visibility without exposing hidden rows. If the author splits a new batch, each complete snapshot can be accepted in order without releasing a dependency on an unfinished target.

**Rules:** R-BTN-47, R-BTN-120
