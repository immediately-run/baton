---
title: "S-BTN-427 session activity"
description: "The runner logs and reports the newest session activity from live legs."
section: "§8"
order: 10
---
The runner logs and reports the newest session activity from live legs. A non-builtin executor without a signal reports no activity and reads no host harness stores; builtin still reads them. Baton drops invalid activity timestamps without interrupting lease renewal. A live claim held three hours with recent activity is not stalled; after more than two hours without activity it is. A new claim on the same runner does not inherit that stalled flag.

**Rules:** R-BTN-72, R-BTN-107, R-BTN-32
