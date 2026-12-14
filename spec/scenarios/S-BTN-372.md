---
title: "S-BTN-372 a host's test bound"
description: "A standard leg's run-tests gate, merge preflight and npm ci run under the larger of the leg's bound and the runner host's BATON_RUN_TESTS_TIMEOUT_S: a suite that outlives the leg's bound but finishes within the host's passes."
section: "§5"
order: 300
---
A standard leg's `run-tests` gate, merge preflight and `npm ci` run under the larger of the leg's bound and the runner host's `BATON_RUN_TESTS_TIMEOUT_S`: a suite that outlives the leg's bound but finishes within the host's passes. A host value below the leg's bound, past the five-hour ceiling, or not a positive whole number leaves the leg's bound in force and is said at the runner's start and in the leg. A timeout names its bound and the bound's source.

**Rules:** R-BTN-131
