---
title: "S-BTN-450 version skew before merge"
description: "Protocol fixtures and a runner built from earlier history exercise the current wire and courses offline."
section: "§15"
order: 1
---
Each leg protocol entry has accepted and refused examples. A runner from the previous
commit runs against the current Baton and arena course; it neither takes work it cannot
speak nor reports an unknown message as `contract-output`. With no earlier history,
the scenario reports why it cannot run.

**Rules:** R-BTN-68, R-BTN-82, R-BTN-133
