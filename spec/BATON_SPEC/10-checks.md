---
title: "10. Checks"
description: "Baton does not run check courses or deliver forge checks."
---
## 10. Checks

Baton does not run check courses or deliver forge checks.

- **R-BTN-114 (legacy conclusions map).** `status: retiring B-290` The owner settings accept no
  `checks` field. The claim answer carries no `check` flag.
- **R-BTN-153 (legacy exit status).** `status: retiring B-290` `exit_status` is not a verdict.
  Advance and end treat it as an unknown field (§9.1).
- **R-BTN-115 (the forge-check deliverer and `forge-check` entries).** `status: retiring B-290` Baton queues no `forge-check` entry and no runner delivers one.
