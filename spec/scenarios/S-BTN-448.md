---
title: "S-BTN-448 no leg queued at a non-end station"
description: "A ticket left at reviewed by a stale-board release reads suspended, and an owner can queue a leg or park it from Needs you."
section: "§11"
order: 555
---
A ticket left at `reviewed` after `released:stale-board` reads `suspended` with the reason that no leg is queued; a ticket at an end still reads `closed`. Needs you shows the open `baton.missing-next` notice with its waiting dependants and offers only runnable continuations and `park`, with no default. The ticket detail shows the empty queue without calling it an end station and lists the same restart choices as Needs you. An owner answers `queue:fix`: the ticket stays at `reviewed`, `fix` is queued and the notice closes. A person continuation opens a question; parking holds the ticket without re-raising the notice on sync.

**Rules:** R-BTN-12, R-BTN-63, R-BTN-83, R-BTN-163
