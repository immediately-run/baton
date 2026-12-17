---
title: "S-BTN-440 Candidate-bound test gate evidence"
description: "The gate keeps the commit it tested and distinguishes a red candidate from a red default branch."
section: "§5"
order: 455
---
The test gate's completed run keeps the exact scratch merge commit and its PR-head and
default-branch parents. Moving both refs and syncing does not change that result. A red
candidate with a green base does not make the default branch red. Only the same script's
red verdict on the exact default-branch head establishes that the base is red.

**Rules:** R-BTN-131
