---
title: "S-BTN-244 retention"
description: "The alarm archives old events before pruning exactly the acknowledged batch except the latest sequence."
section: "§7"
order: 60
---
The alarm archives old events before pruning exactly the acknowledged batch except the latest sequence. A failed or unconfigured archive leaves events alone, and tenant events are never pruned. Old non-head snapshots go; a runner silent past the retention bound loses its declaration rows and keeps its row; a closed ticket's ended claims go once its events have.

**Rules:** R-BTN-149, R-BTN-81
