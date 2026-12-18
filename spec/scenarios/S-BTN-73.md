---
title: "S-BTN-73 capability types"
description: "Capabilities are of types the arena or the course declares, an undeclared type refused, and, where the arena declares types, a course declaring one it lacks or defines otherwise refused; a checked capability is declared only while its check passes; a machine-exclusive one is declared only by its lock's holder, and a runner without it neither claims nor advances into a leg requiring it."
section: "§5"
order: 140
---
Capabilities are of types the arena or the course declares, an undeclared type refused, and, where the arena declares types, a course declaring one it lacks or defines otherwise refused; a checked capability is declared only while its check passes; a machine-exclusive one is declared only by its lock's holder, and a runner without it neither claims nor advances into a leg requiring it.

A registry post from an older sync that omits `capability_types` leaves the arena's declaration in force. After an arena removes the declaration from `.baton/baton.json`, a sync that accepts the new registry stores and serves `null` for the arena's declaration. If a listed course is refused, the clear and registry change are both refused.

**Rules:** R-BTN-121, R-BTN-174
