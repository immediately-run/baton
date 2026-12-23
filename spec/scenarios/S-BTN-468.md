---
title: "S-BTN-468 unattended implement proposes an outside need"
description: "Unattended implement hands the owner a proposed outside need at filed without opening a PR or spending an attempt; a synced need blocks implement, while refusal returns the answer to its next run."
section: "§5"
order: 10
---
An unattended `create-pr` implement that cannot proceed proposes the exact outside need and a reason, without opening a PR. `declare-need` waits under Needs you at `filed`; no failed attempt counts. The owner lands the entry in `needs:`, waits for the sync, then answers `declared`: `implement` is blocked by the synced need. If the owner answers `refuse` instead, `implement` can run again and receives the refusal with the original proposal. Neither answer reaches `delivered` or `merged`. The refreshed stub neither offers nor accepts proposals on a home pin or synced graph without the route. Without a valid proposal or other checked result, a run with no PR still fails.

**Rules:** R-BTN-131, R-BTN-195, R-BTN-116, R-BTN-120
