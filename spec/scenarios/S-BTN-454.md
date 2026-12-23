---
title: S-BTN-454 interrupted operations in a named runner installation
description: A runner recovers operation identity and the conservative lease from private state.
section: "§8"
order: 454
---

Check that the CLI sends the requested lease on its first heartbeat and refuses
out-of-range values. A running supervisor refuses an unapproved target, then accepts
it after the operator adds it to the private manifest.
In the opt-in packaged CLI drill, keep two commands running, a third claim waiting on CI,
and withhold the reply to a fourth claim's accepted end. Activate a verified build with a
different course commit. The freed slot takes a fifth claim on the new course. Activate a
build that exits at startup. The supervisor restores the previous build with a new generation.
The original running claim ids, run ids and deadlines survive. Install the two CLIs in
different directories. Each sandbox can run only the wrapper supplied when it was allocated,
including on close and handoff after replacement or rollback. Release the commands and
observe five starts, one handoff and one accepted end per claim, and no retry of the wait.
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
retains a cleanup marker if the stop times out. In the same restart, a kept wait resumes
within a previously shortened lease and ends at its original dispatch cutoff without waiting
for the unrelated stop. Later omission, release and lease loss each settle a parked claim
without invoking the leg. Interrupt the live SQLite writer just before and just after the exec intent, channel ending,
close result, hand-off result and kept successor commits. Before an exec intent reaches the
executor, nothing dispatches a replacement call. The channel cannot acknowledge an ending
after a failed write; if the ending committed, recovery uses it, otherwise it requires the
executor receipt. For a still-current run, successful close and hand-off are consumed once,
using the local checkpoint or the matching executor receipt. A committed kept successor
continues within the original bounds without another advance; an advance without a verified
outcome parks rather than replaying.
Lose a question reply and read the original condition without superseding it. Refuse a
conflicting request and remove the receipt when the claim ends. Cut before and after the
arrival and subsequent hand-off commits: consume the confirmed arrival exactly once.
Recover an allocation handle for cleanup only when its session and operation match.
