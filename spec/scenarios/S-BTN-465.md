---
title: "S-BTN-465 ticket status and timeline"
description: "Ticket detail shows Baton's current state and next step before a readable, paged timeline."
section: "§11"
order: 557
---
A Board, Tickets or Needs-you label and the ticket heading show the qualified id once when the title repeats it as a leading label. A different id or an id in the prose stays. The ticket detail keeps Baton's primary state: a ready ticket with paused intake shows an offer delay, not a stored block, and a live claim shows its runner, elapsed time and validated session link. Each open condition or decision has a route to its own action, and a finished ticket has no next leg.
Stored capability blocks link to Queue health, an active expedite override is visible, and same-type conditions have distinct link names.
The timeline reads newest first, with recorded attempts, outcomes, times, actors and override changes. Earlier course and override events remain pageable, with a marker at each loaded boundary. A polling refresh with overlapping head pages keeps displaced rows visible; after a non-overlapping refresh, earlier reads start from the new head's cursor. Unfamiliar events and omitted details say so. Native disclosures keep run ids and raw values available without making them the summary. Existing action scopes, confirmations and link rules still apply. The tests are `test/ui/ticket-page.test.tsx` and `test/integration/S-BTN-261.ticket-show.test.ts` (history streams).
The override stream follows the ticket across renumberings and excludes events
from other uses of the same id. Within each stream, ties on time sort by decreasing
sequence even after paging and refresh. The CLI accepts `--stream overrides`.
When the active and queued legs match, show the leg once with its custom
caption and literal id. Use only a known repository queue position or link
to that queue. A ticket's source and structured evidence precede the timeline.
Repeated failures retain individual details, actors and times behind a count
and time range. A decision or changed cause interrupts the group. A new matching
failure keeps keyboard focus and the expanded event. Runs show start, end,
duration and outcome separately from the whole claim's end reason.

**Rules:** R-BTN-81, R-BTN-112, R-BTN-113, R-BTN-155
