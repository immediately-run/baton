---
title: "S-BTN-447 a course change shows its resolved difference"
description: "The CLI compares the resolved courses at two commits. CI requires the computed diff in the PR description, and the merge leg quotes it when handing the PR to a person."
section: "§5"
order: 440
---
Between two commits, report an added capability and a changed review bound, but print nothing
for equivalent resolved courses. Include arena scheduling changes and the no-push
retest opt-in in the comparison. A PR changing `.baton/` fails the description check without the
exact computed block, even if the block is empty. The merge leg leaves the control change open
for a person to land and quotes the difference it computed from the tested candidate. The
bounded claim detail preserves the complete comment URL if it fits or identifies the comment
on the home PR without truncating the reference.

**Rules:** R-BTN-134
