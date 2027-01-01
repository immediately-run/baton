---
title: S-BTN-480 Baton fences superseded runner controllers
description: A delayed controller request cannot change a protected runner after takeover or fallback.
section: "§9"
order: 480
---

Enroll a disposable installation with separate host and controller proofs. On both stores,
commit each runner operation before switching; then hold a request at its body read and
commit the switch first. Repeat with a fresh fallback generation. A delayed request cannot
change claims, runs, receipts, conditions, acknowledgements, activities, stored readings, pending
adoptions, heartbeat time or heartbeat deprecation bookkeeping. A successor can observe a
committed transition and retrieve a still-live receipt without
executing the operation again. Lose the switch reply. Reject replay, a reused proof, a host proof
from another installation under the same key, and a call carrying only the legacy runner secret.
Read back the committed generation and claim state without renewing the lease. An ordinary
runner still progresses.

**Rules:** R-BTN-14, R-BTN-6, R-BTN-146
