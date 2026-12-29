---
title: "S-BTN-468 the private mailbox recovers the committed log"
description: "Concurrent identical sends and retries after a lost response recover one durable receipt."
section: "§15"
order: 468
---

Concurrent identical sends and retries after a lost response recover one durable receipt. In the [mailbox companion](../proposals/mailboxes.md), changed bytes conflict under that sender's key, and a different sender may reuse the key. A process exit just before commit leaves neither a record nor a retry entry; an exit just after commit leaves both recoverable even at capacity. Independent readers reconstruct the same ordered log with bounded pages. Invalid positions, gaps, missing storage and expiry do not produce a successful page or a new receipt. Expiry retires the identity and removes the log and its retry entries together.
