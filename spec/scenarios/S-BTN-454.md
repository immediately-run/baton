---
title: "S-BTN-454 ticket status and timeline"
description: "Ticket detail shows Baton's current state and next step before a readable, paged timeline."
section: "§11"
order: 557
---
A Board, Tickets or Needs-you label and the ticket heading show the qualified id once when the title repeats it as a leading label. A different id or an id in the prose stays. The ticket detail keeps Baton's primary state: a ready ticket with paused intake shows an offer delay, not a stored block, and a live claim shows its runner, elapsed time and validated session link. Each open condition or decision has a route to its own action, and a finished ticket has no next leg.
The timeline reads newest first, with recorded attempts, outcomes, times, actors and override changes. Earlier course and override events remain pageable; unfamiliar events and omitted details say so. Native disclosures keep run ids and raw values available without making them the summary. Existing action scopes, confirmations and link rules still apply. The test is `test/ui/ticket-page.test.tsx`.

**Rules:** R-BTN-81, R-BTN-112, R-BTN-113, R-BTN-155
