---
title: "S-BTN-472 a runner leaves when nothing is claimable"
description: "With an idle limit, a runner that Baton has had nothing for exits 0 once the limit has passed and a fresh answer still grants nothing; a claim, a failed request or paused placement restarts the time."
section: "§8"
order: 472
---
With `--exit-when-idle-s`, a runner refused for the whole period exits 0 and says how long it was idle, and does not exit earlier. When the time is up it asks once more. A claim granted by that last request is worked, and the period starts again after it. A runner with a claim in flight, or an end that Baton has not acknowledged, stays. A request that Baton fails to answer restarts the time. With `0` it leaves at the first answer that nothing is claimable. Without the flag it keeps asking.

**Rules:** R-BTN-72
