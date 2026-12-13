---
title: "S-BTN-167 a merge dispatches the sync"
description: "A merged pull request's delivery dispatches its arena's sync once, repeats inside R-BTN-73's window folding into the trailing dispatch; an unmerged or malformed delivery dispatches nothing; the alarm dispatches once more for an arena whose last webhook dispatch is older than R-BTN-94's backstop (changes with B-559)."
section: "§6"
order: 200
---
A merged pull request's delivery dispatches its arena's sync once, repeats inside R-BTN-73's window folding into the trailing dispatch; an unmerged or malformed delivery dispatches nothing; the alarm dispatches once more for an arena whose last webhook dispatch is older than R-BTN-94's backstop (changes with B-559).

**Rules:** R-BTN-73, R-BTN-94
