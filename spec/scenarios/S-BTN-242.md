---
title: "S-BTN-242 a runner's local queue"
description: "While Baton answers, an order is claimed by name before an unnamed claim and dropped when refused."
section: "§8"
order: 70
---
While Baton answers, an order is claimed by name before an unnamed claim and dropped when refused. While Baton is unreachable all orders wait. On Baton's return a named order runs under a claim. A result saved by an earlier client can still be reported through a matching claim with `local_order`; a different offer ignores it; malformed `local_order` is `invalid-params`.

**Rules:** R-BTN-202, R-BTN-72
