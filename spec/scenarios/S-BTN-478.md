---
title: "S-BTN-478 a ticket's own reads say why a run was given up"
description: "History and leg runs show the end detail Baton already holds for an abandoned run, and a test gate that ran out of time says so; history can be read by kind; the runners and queue-health reads can be asked for less."
section: "§4"
order: 478
---
A runner gives up a leg and reports a detail. `ticket.history` shows it as `end_detail` on the `leg-abandoned` row, rows written before this scenario included, and `leg.runs` shows it as `detail` on the claim's last run only, never on an earlier run the same claim finished; a run ended without a detail shows none. A test gate that reached no verdict because its suite outlived the time limit, or because a command was missing, reports that finding even when the suite printed output after it. The text is returned as data to the readers who already see it on `ticket.show`. `ticket.history?kind=` pages only the kinds named, rows of the same instant included, each once; an unknown kind, or `kind` with `stream`, is `invalid-params`. `repo.runners?live=1` lists only live runners, `repo.queue-health?summary=1` leaves out the refusals by runner, and `?ticket=` narrows that report to one ticket. Without these parameters each read answers as before, the added detail aside.

**Rules:** R-BTN-81, R-BTN-84, R-BTN-79, R-BTN-3
