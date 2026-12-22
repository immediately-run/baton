---
title: S-BTN-453 private CLI runner state
description: A named installation resumes its own private session across launcher restarts and refuses unsafe state before renewing its lease.
section: "§8"
order: 453
---
A stopped CLI runner has a legacy snapshot with a kept wait, private verified text, a saved
end and withdrawal, a separate cleanup handle and an in-flight spool file. Interrupt import
at database creation, secret staging, the schema transaction, retiring the legacy view and
snapshot, and publishing the initialization marker and first view. Reopen twice, including
with a new launcher timestamp: the runner id, secret, original lease and spool cursor are unchanged.
The hook view contains none of the private records and still expires on the reader's clock.
A matching origin restarts the same session; a competing writer, mismatched origin,
incompatible reader, inconsistent saved lease or claims, and damaged journal refuse the store.
A normal renewal keeps the old fence visible until commit. If saving an end acknowledgement
fails, the live slot stops, no heartbeat is sent, and the prior pending end and cleanup remain
recoverable. Another installation sharing the credential keeps separate state.

**Rules:** R-BTN-14, R-BTN-26, R-BTN-72, R-BTN-144
