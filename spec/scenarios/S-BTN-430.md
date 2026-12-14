---
title: "S-BTN-430 runner course pin"
description: "A newer default-branch snapshot adds a leg, but the runner uses its CLI commit or explicit course commit for the course and Rule 9 declaration."
section: "§8"
order: 430
---
A newer default-branch snapshot adds a leg, but the runner uses its CLI commit or explicit course commit for the course and Rule 9 declaration. It still uses the newer ticket snapshot, finishes without a hold and logs both commits. Local and sourced launchers select overrides at the pin; a reused clone receives an explicit pin even if it is not on a fetched branch. The committed local create-pr bundle runs the test script from the pinned graph even before the separate bundle refresh. A historical local launcher that would read the newer graph is refused. Development mode can follow the branch and logs the warning on the claim.

**Rules:** R-BTN-22, R-BTN-72
