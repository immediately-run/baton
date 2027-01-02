---
title: "S-BTN-508 follow-up proposals do not stop a merge"
description: "A merge with an open should-fix finding lands and leaves a PR comment for a person to file or decline."
section: "§7"
order: 508
---
A merge leg has one open should-fix finding and no blockers. It posts one ticket-shaped
proposal on the PR, with the finding's link and mechanism and no dependencies. It prints
`follow-up proposed: <comment URL>` immediately before its answer. The tested PR lands, and
the ticket has one open `baton.follow-up-proposed` notice with only the comment URL as detail.
A person resolves the notice; neither Baton nor the leg files a ticket. With no open
should-fix findings, the merge still lands and no proposal or notice appears.
A failed forge read after landing does not report a successful merge, but the proposal still
appears in Needs you. If the agent reports a proposal and then exits nonzero, the notice
also appears without a successful end or a home merge. A refused advance that settles at the
reached station also keeps the proposal. Equivalent forge host spelling is accepted; a PR
outside the ticket's repository reach cannot raise a proposal notice.

**Rules:** R-BTN-131, R-BTN-163
