---
title: "S-BTN-377 preserve implement work"
description: "An implement agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit."
section: "§5"
order: 330
---
An `implement` agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit. A red gate routes a draft to `fix` and leaves it in draft; a green gate marks the tested draft ready, including drafts in sibling repositories.

**Rules:** R-BTN-131
