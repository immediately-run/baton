---
title: "S-BTN-384 executor lifecycle"
description: "An API 2 pre-ready failure reports the phase, spends no retry and pauses claims until the placement hook or a code-free readiness probe passes (R-BTN-107)."
section: "§4"
order: 180
---
An API 2 pre-ready failure reports the phase, spends no retry and pauses claims until the placement hook or a code-free readiness probe passes (R-BTN-107). A second such end of the same leg after demonstrated readiness spends a retry. Post-ready failures spend a retry unless the host reports session loss, including while ending after a posted result or while closing it. The replacement session used to close a posted result classifies its own setup failure. History and the runs read include the reported readiness time.

**Rules:** R-BTN-107, R-BTN-122
