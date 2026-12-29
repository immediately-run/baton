---
title: "S-BTN-12 completion confirmation"
description: "An end is unclaimable until a later snapshot confirms it; one whose push never lands is flagged unconfirmed and never re-issued."
section: "§9"
order: 50
---
An end is unclaimable until a later snapshot confirms it; one whose push never lands is flagged unconfirmed and never re-issued.
On the ticket page IR-300 at `fixed` shows a report for `run-tests`, a pending
sync, a simultaneous block and `review` queued. No passing result follows from
the claim end. Only a new ready reading shows repository queue position 8.
An earlier run or an offered leg cannot supply a missing report.

**Rules:** R-BTN-10
