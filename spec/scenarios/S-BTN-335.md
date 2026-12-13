---
title: "S-BTN-335 executor placement"
description: "An API 1 leg or source placement refusal, including a structured 503, releases the claim at its start station without a failed attempt."
section: "§4"
order: 190
---
An API 1 leg or source placement refusal, including a structured 503, releases the claim at its start station without a failed attempt. Other session start failures follow §9.4. The runner declares zero and resumes claims only after a code-free probe of every refused session kind succeeds, without stopping its other claims. Reported lack of capacity can prevent even the first claim. Hung health, start and stop calls have bounded waits; no new probe is allocated while an earlier one still needs cleanup. Shutdown interrupts the claim loop's wait; the CLI gives a late probe a bounded chance to stop before exiting.

**Rules:** R-BTN-4, R-BTN-107, R-BTN-122
