---
title: "S-BTN-310 session-link capabilities"
description: "A dashboard session and the verified reporting incarnation see a run's session link on authorized reads."
section: "§11"
order: 660
---
A dashboard session and the verified reporting incarnation see a run's session link on authorized reads. Other readers, including another session on the same key or a replacement incarnation while the old claim is still fenced, get a presence flag, not the link. The Board's Running row opens the current leg page through the session link rule. Only an explicitly authorized delivery key gets the `url` in the open-interaction poll; general condition reads redact it for keys. Queries whose first filter values differ do not share a validator. The state export, history, events, application logs and drop replies hold no token, and upgrading scrubs old audit copies.

**Rules:** R-BTN-33, R-BTN-113, R-BTN-163, R-BTN-195
