---
title: "S-BTN-384 executor lifecycle"
description: "An API 2 pre-ready failure reports the phase, spends no retry and pauses claims until the placement hook or a code-free readiness probe passes (R-BTN-107)."
section: "§4"
order: 180
---
An API 2 pre-ready failure reports the phase, spends no retry and pauses claims until the placement hook or a code-free readiness probe passes (R-BTN-107). A second such end of the same leg after demonstrated readiness spends a retry. Post-ready failures spend a retry unless the host reports session loss, including while ending after a posted result or while closing it. The replacement session used to close a posted result classifies its own setup failure. History and the runs read include the reported readiness time.
An executor that only reattaches to a session refuses replacement while its original call continues.
For a compatible executor, lose the allocation and dispatch replies, race two candidate controllers,
and finish the call during transfer. The single winner can read the original result, resume channel
and loss observation without a second `ready`, and replay a lost acknowledgement without a second
launch or input delivery. Stale generations, invalid handles and out-of-order events are refused.
With no replacement, the guard stops at the original deadline and retains locks until authenticated
stop confirmation. With the guard gone too, the disposable environment fences at the original bound.

**Rules:** R-BTN-6, R-BTN-26, R-BTN-107, R-BTN-122, R-BTN-145
