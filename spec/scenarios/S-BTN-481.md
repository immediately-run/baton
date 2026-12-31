---
title: "S-BTN-481 follow-up proposals do not stop a merge"
description: "A merge with an open should-fix finding lands and leaves a PR comment for a person to file or decline."
section: "§7"
order: 481
---
A merge leg has one open should-fix finding and no blockers. It posts one ticket-shaped
proposal on the PR, with the finding's link and mechanism and no dependencies. It prints
`follow-up proposed: <comment URL>` immediately before its answer. The tested PR lands, and
the ticket has one open `baton.follow-up-proposed` notice with only the comment URL as detail.
A person resolves the notice; neither Baton nor the leg files a ticket. With no open
should-fix findings, the merge still lands and no proposal or notice appears.

**Rules:** R-BTN-131, R-BTN-163
