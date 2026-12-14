---
title: "S-BTN-377 preserve implement work"
description: "An implement agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit."
section: "§5"
order: 330
---
An `implement` agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit. A red gate routes a draft to `fix` and leaves it in draft; a green gate marks the tested draft ready, including drafts in sibling repositories. For a routed native GitHub draft, a green gate keeps its result and hands a still-current draft to a person to mark ready; a moved head is rejected and `gh` is never called. Automatic routed promotion is [B-602](../../tickets/B-602.mdx).

While that draft stays current, sync waits for the person instead of running the green gate again. A new home PR content head or default branch reopens the gate; a change to a sibling draft's head invalidates its handoff. Marking the current draft ready lets the course continue without another test run.

**Rules:** R-BTN-131, R-BTN-369
