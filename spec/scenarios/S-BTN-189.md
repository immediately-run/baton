---
title: "S-BTN-189 the ticket commands"
description: "Two sessions race for one Baton lease: one wins, the other is refused; set and done report to Baton without advancing the default git ref. An unconfigured store keeps the git lock and warns on every run. The rules re-read guard refuses stale tickets."
section: "§3"
order: 40
---
In a Baton-served store, two sessions claim the same ticket: one takes the lease and the other
is refused, regardless of workflow status in git. The holder's `set` and `done` reach Baton,
including PR evidence, and none of the verbs pushes the default branch. The claim runs the
rules re-read guard before it asks for the lease and refuses a qualified id from another arena
even when the local id exists here. A same-host GitLab project with an additional `git` group
is a different repository. Both bare and qualified ids work when the registered arena id
differs from the config repository's basename. A bare move cannot select a sibling arena's
holder even when it is the only one with that local id and its repository is a second URL on
the Git fetch remote. A `BATON_URL` or an older Baton `coordinator.next` without
`coordinator.status` still selects the lease: a missing key does not push a git lock. In an
unconfigured store the verbs retain Dibber's file edits and the git lock, printing an R-BTN-193
warning each time.
`baton tickets new` still refuses, naming `dibber new`. The read-only `check --claimable`
reports readiness but is not a prerequisite for a lease. An explicit `--url` selects the served-store
diagnostic even with `--offline`. `baton repo init` generates guidance
that uses the lease or a runner for served stores, and writes `.dibber/config.json` or adds the
coordinator to one, keeping its values. The repository's `check:wiki` accepts a ticket marked
`done` in place and still rejects a ticket in the legacy archive that is not `done`.

**Rules:** R-BTN-74, R-BTN-199, R-BTN-193
