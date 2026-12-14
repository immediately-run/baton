---
title: "S-BTN-69 registration and API keys"
description: "A registration token bounds what registers with it: SSH and API registrations get grants within its scope, and one beyond it is refused; with api_keys: false an API-key runner is refused at its next call; revoking the token revokes what it registered."
section: "§8"
order: 110
---
A registration token bounds what registers with it: SSH and API registrations get grants within its scope, and one beyond it is refused; with `api_keys: false` an API-key runner is refused at its next call; revoking the token revokes what it registered.

**Rules:** R-BTN-117, R-BTN-159
