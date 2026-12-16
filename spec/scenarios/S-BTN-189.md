---
title: "S-BTN-189 the ticket commands"
description: "Two sessions race for one Baton lease: one wins, the other is refused; set and done report to Baton without advancing the default git ref. An unconfigured store keeps the git lock and warns on every run. The rules re-read guard refuses stale tickets."
section: "§3"
order: 40
---
In a Baton-served store, two sessions claim the same ticket: one takes the lease and the other
is refused, regardless of workflow status in git. The holder's `set` and `done` reach Baton,
including PR evidence, and none of the verbs pushes the default branch. The claim runs the
rules re-read guard before it asks for the lease. In an unconfigured store the verbs retain
Dibber's file edits and the git lock, printing an R-BTN-193 warning each time.

`baton tickets new` still refuses, naming `dibber new`. The read-only `check --claimable`
reports the legacy pickup diagnostics; `baton repo init` writes `.dibber/config.json`, or adds
the coordinator to one, keeping its values.

**Rules:** R-BTN-74, R-BTN-199, R-BTN-193
