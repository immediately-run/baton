---
title: "S-BTN-380 a red tree moved"
description: "A fix after a red home gate whose merge candidate is no longer the tree the red recorded in previous_attempts tested, after a push by anyone or a default-branch move that changes the merge, reaches fixed with review next and starts no agent."
section: "§5"
order: 400
---
A `fix` after a red home gate whose merge candidate is no longer the tree the red recorded in `previous_attempts` tested, after a push by anyone or a default-branch move that changes the merge, reaches `fixed` with `review` next and starts no agent. An empty push leaves the red tree: the agent runs, and pushing nothing ends `error.blocked`. A red marker written on the branch naming another tree changes neither. A green gate recorded last, or no recorded gate runs the agent as before.
At `reviewed`, opt in to one full retest after a no-push fix of the same
recorded red tree. Keep the approved station, confirm the prepared head and
run the full gate again. Preserve approval from a runner, hand review or
reconciliation through that self-loop. A content push after the handoff
requires another review even if a subsequent gate is green. Check both
before sync and after an offer. A new hand approval of the changed head
allows a fresh full gate only on that head. Push again before testing and
require another review even if a configured runner has posted another
verdict outside its claim. Green on the unchanged head permits the usual
merge checks even after unrelated runs fill the sync journal. A second red
followed by another no-push fix blocks, even when the marker SHA changed.

**Rules:** R-BTN-131, R-BTN-24
