---
title: "S-BTN-156 a board posted by a sync key"
description: "As S-BTN-55, from a checkout with no CI token: --sync-key signs every call with the SSH key and the board lands under the key's arena; an API-key file passed as the sync key is refused by name before any call."
section: "§11"
order: 80
---
As S-BTN-55, from a checkout with no CI token: `--sync-key` signs every call with the SSH key and the board lands under the key's arena; an API-key file passed as the sync key is refused by name before any call. A signed owner manages keys only on their own arena under the current approver list. A key already in another role conflicts, a bearer cannot revoke, and a revoked key's next request is unauthenticated.

**Rules:** R-BTN-93
