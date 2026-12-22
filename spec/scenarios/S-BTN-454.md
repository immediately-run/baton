---
title: S-BTN-454 interrupted operations in a named runner installation
description: A runner recovers operation identity and the conservative lease from private state.
section: "§8"
order: 454
---

A named runner commits a lower lease bound before sending a heartbeat. Drop the reply, reopen
the installation, and deliver an increasing reply after the old bound: the old claim is still
lost (R-BTN-9, R-BTN-6). Lose a claim reply after a grant: the runner recognizes the original
request in a fresh Baton heartbeat, settles it, and does not dispatch a leg for it. A refused
heartbeat does not settle the request using the previous claim view. Only a heartbeat with the
verified secret returns the claim's recovery identities. A saved channel ending wins over an
executor lookup even after the session stops. Both verified executor completions and saved
channel results reach the normal close, hand-off and settlement without invoking the leg again.
A completion with the wrong operation, claim, run or
session, or a reply exceeding the receipt limit, cannot supply a leg result. When a restart
finds an omitted claim, a pending release and a saved end together, it drops
the omitted claim, delivers the release and the saved end without waiting for the stop, and
retains a cleanup marker if the stop times out. Later omission, release and lease loss each
settle a parked claim without invoking the leg.
