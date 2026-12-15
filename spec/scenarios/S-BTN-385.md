---
title: "S-BTN-385 default-branch red"
description: "When every candidate failure is reproduced on the exact default commit, the gate (before first review or before merge) suspends."
section: "§5"
order: 420
---
When every candidate failure is reproduced on the exact default commit, the gate (before first review or before merge) suspends. Sync leaves `run-tests` waiting until a moved default head has green checks, then queues it without running `fix`. A candidate-only failure, an absent default gate, and a PR that repairs the default branch retain ordinary routing.

**Rules:** R-BTN-131, R-BTN-69
