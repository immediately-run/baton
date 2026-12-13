---
title: "S-BTN-380 a red tree moved"
description: "A fix after a red config repository gate whose merge candidate is no longer the tree the red recorded in previous_attempts tested, after a push by anyone or a default-branch move that changes the merge, reaches fixed with run-tests next and starts no agent."
section: "§5"
order: 400
---
A `fix` after a red config repository gate whose merge candidate is no longer the tree the red recorded in `previous_attempts` tested, after a push by anyone or a default-branch move that changes the merge, reaches `fixed` with `run-tests` next and starts no agent. An empty push leaves the red tree: the agent runs, and pushing nothing ends `error.blocked`. A red marker written on the branch naming another tree changes neither. A green gate recorded last, no recorded gate, or a claim at `reviewed` runs the agent as before.

**Rules:** R-BTN-131, R-BTN-24
