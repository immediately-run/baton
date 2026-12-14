---
title: "S-BTN-204 run ids"
description: "Each leg run has a distinct run_id, carried by the advance reply, the history, resume records and the run list; the reply also names the run's number as max_runs counts it (a claim's rounds of a leg are 1, 2, 3, and a run an earlier claim abandoned is not one of them), and the leg's ctx.run is that number; the migration mints one for every existing row; the leg's environment names the run and its session; two tenants' logs under one root land under different prefixes."
section: "§9"
order: 80
---
Each leg run has a distinct `run_id`, carried by the `advance` reply, the history, resume records and the run list; the reply also names the run's number as `max_runs` counts it (a claim's rounds of a leg are 1, 2, 3, and a run an earlier claim abandoned is not one of them), and the leg's `ctx.run` is that number; the migration mints one for every existing row; the leg's environment names the run and its session; two tenants' logs under one root land under different prefixes.

**Rules:** R-BTN-63, R-BTN-144, R-BTN-128
