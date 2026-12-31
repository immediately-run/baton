---
title: "External ticket execution"
description: "Tracking emergency fixes while excluding them from allocation."
---

2026-12-31 (R-BTN-12, R-BTN-74, R-BTN-203, S-BTN-309): emergency fixes sometimes
start outside the factory. A hold can be lifted by retry actions and can defer
incoming facts. External execution keeps the allocation decision separate from
progress. Reserve the id and execution together. Only Baton's API can transfer
execution later, so concurrent Git changes cannot race a handover.
