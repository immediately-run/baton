---
title: "S-BTN-382 host-flaky test gate"
description: "An opted-in full run that fails only on declared timeouts in up to five files can pass after isolated reruns of every failing file; the marker and run record name the host, files and times, and review is next."
section: "§5"
order: 410
---
An opted-in full run that fails only on declared timeouts in up to five files can pass after isolated reruns of every failing file; the marker and run record name the host, files and times, and review is next. A real failure, failed or unaffordable rerun, too many files, or a missing or stale report leaves the gate red. Without opt-in the gate is unchanged; merge preflight never reruns and refuses the same red suite.

**Rules:** R-BTN-131
