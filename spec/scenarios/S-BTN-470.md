---
title: "S-BTN-470 a sync outlives its CI identity token"
description: "A sync that reads for longer than its CI identity token lasts gets a new one before the next call; if none is given, the run ends with that error and never sends the old token; a refused release is logged."
section: "§6"
order: 470
---
A sync that reads for longer than its CI identity token lasts gets a new one before the next call: the head, the board post and the release each carry a valid token, also after a wait for another run's reading. The number stays the run's own across tokens. If GitHub gives no new token, the run ends with that error and never sends the old one, and its number is given back if a later request succeeds, also on the second attempt at the post. A number whose post Baton refused as `unavailable` or `unauthenticated` is given back too. A passed token or a sync key is never replaced. A refused release is logged and doesn't change the run's outcome.

**Rules:** R-BTN-15, R-BTN-62
