---
title: "S-BTN-468 publisher permission is consumed once"
description: "A durable publication receipt distinguishes a rollback from a lost reply after dispatch."
section: "§7"
order: 347
---
A publisher prepares an exact candidate on an admitted reservation. Two dispatch requests
compete: one receives permission and the other sees the same outstanding record. Cancellation
or expiry that wins first retires a preparation; expiry, cancellation and revocation after
dispatch cannot retire an outstanding write. Missing or changed authority cannot dispatch.
Overlapping targets across arenas and overlapping ticket lineages cannot dispatch together,
but unrelated work can proceed. Dispatch inside an enclosing transaction is refused, so a
later rollback cannot undo a grant. Drop a dispatch reply before commit and
after commit and restart Baton. On both stores the
other host can recover the exact candidate. Repeating a prepare only returns state, and a
changed request under the same ID is refused. The rolled-back dispatch can still acquire its
unused permission with current authority; the committed one can never acquire it again.

**Rules:** R-BTN-6, R-BTN-35, R-BTN-377
