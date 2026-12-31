---
title: "S-BTN-377 preserve implement work"
description: "An implement agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit."
section: "§5"
order: 330
---
An `implement` agent that commits a failing change but opens no PR leaves its matching branch on origin, even after a rejected alternate verdict; the failed end names the branch and commit. A red gate routes a draft to `fix` and leaves it in draft; a green gate marks the tested draft ready, including drafts in sibling repositories.
If GitHub's GraphQL route refuses with a non-rate-limit 403 that advertises readiness over REST,
the green gate promotes the tested draft through the fixed REST route and reads it back. A head
that moved before fallback is not promoted, a write that cannot be confirmed at the tested head
does not pass the gate, and rate-limited refusals never fall back. If the probes find neither
route, no test command starts, even if GraphQL reads work. A ready home PR still records red
when its tests fail and a sibling listing is unavailable, but it cannot record green without
that reading. Runner doctor warns without failing preflight when it cannot confirm a route,
and does not warn when the permission and no-op mutation checks pass or REST readiness is advertised.

**Rules:** R-BTN-131, R-BTN-369
