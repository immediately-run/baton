---
title: S-BTN-453 private CLI runner state
description: A named installation resumes its own private session across launcher restarts and refuses unsafe state before renewing its lease.
section: "§8"
order: 453
---
A stopped CLI runner has a legacy snapshot with a kept wait, private verified text, a saved
end and withdrawal, a separate cleanup handle and an in-flight spool file. Interrupt import
before the transaction commits and again before retiring the legacy path. Reopen twice with
new launcher timestamps: the runner id, secret, original lease and spool cursor are unchanged.
The hook view contains none of the private records and still expires on the reader's clock.
A competing writer, mismatched origin, incompatible reader and damaged journal refuse the
store. A storage failure leaves the prior pending end and cleanup recoverable and does not
publish a fresh lease. Another installation sharing the credential keeps separate state.

**Rules:** R-BTN-14, R-BTN-26, R-BTN-72, R-BTN-144
