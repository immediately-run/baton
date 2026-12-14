---
title: "S-BTN-394 core asks the owner through a condition"
description: "A ready queued review at its max_runs raises baton.no-progress on the ticket, a suspend condition with restarts grant and park, listed under Needs you and holding a condition block: no claim is accepted; baton ticket resolve <ticket> grant restarts review's count, closes the condition and lifts the block, and park sets an owner hold."
section: "§7"
order: 20
---
A ready queued `review` at its `max_runs` raises `baton.no-progress` on the ticket, a `suspend` condition with restarts `grant` and `park`, listed under Needs you and holding a `condition` block: no claim is accepted; `baton ticket resolve <ticket> grant` restarts `review`'s count, closes the condition and lifts the block, and `park` sets an owner hold. A dependency suspension raises `baton.dependency` with `depend`, `go-on` and `park`, resolved the same way. A delegated key cannot resolve either, and no sync post or course raises one (changes with B-564).

**Rules:** R-BTN-163, R-BTN-71, R-BTN-63, R-BTN-120
