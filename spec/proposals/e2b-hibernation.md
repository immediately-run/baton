---
title: "E2B hibernation and reanimation during a blocking receive"
description: "Pause the guest while the runner keeps its ticket claim and waits for one advisory answer."
---

# E2B hibernation and reanimation

**Status:** Design for review, tickets: none yet. Depends on [blocking receive](blocking-receive.md). No canonical rules change until adoption.

Save compute during an admitted `receive(question)`. Only the guest sleeps. Inactivity and socket loss never trigger a pause.

## What stays live

- **One claim.** The same runner incarnation holds the original active claim, run, attempt and executor session throughout hibernation and restoration. Count concurrency and capability seats once. Only a confirmed pause frees physical compute. Reanimation never claims or advances.
- **One receive.** The external [runner record](blocking-receive.md#one-runner-record) owns the mailbox cursor, deadline and outcome. Only a committed match permits restoration. Provider work cannot delay polling, heartbeats, lease checks, stop handling or leg deadlines. Waiting never reports `legs_finished`.
- **One execution check.** Allow guest effects and result delivery only when the original session is confirmed running, no pause or restore is outstanding and authority is current. Apply the same check to every caller, including retries.

## Eligibility

The pinned course sets a positive `hibernate_after` shorter than the receive timeout. Persist the pause time from original admission. Try once per run. Keep the ordinary running receive if these extra conditions cannot be met safely.

- The operator enables a verified profile. The remaining leg, data and provider lifetimes cover the wait, bounded recovery and cleanup. Check active runtime and paused retention separately. Extend no deadline.
- The guest can freeze at the blocked call without other work, outstanding effects or locks requiring progress. The runner can complete the applicable [release sequence](../BATON_SPEC/09-claims.md#sec-9-4), including push, close and hand-off (R-BTN-44), without waking the guest. Claim loss permits no push or hand-off.
- Keep Baton, mailbox and E2B credentials outside the image. Protect memory and disk. Every recoverable copy, including provider snapshots, must be erased or irreversibly inaccessible at settlement or earlier retention expiry, even if destruction stalls. Arrange independent cleanup on runner death.

## Pause and restore

Serialize these decisions with match, result release and observed control on the existing runner record. Persist the provider account, sandbox ID, operation revision, intent, absolute deadlines, confirmed state and cleanup obligation privately. Commit intent before dispatch. Keep provider I/O outside the lock.

| Decision | Action |
|---|---|
| Pause due | Reserve the pause only while the wait is open and authorized. If the match won, deliver normally. Reservation blocks all delivery until the execution check passes. |
| Reserved | Isolate the guest externally and verify quiescence. Dispatch a full-memory pause only if the wait is still open and authorized. Skip it on a match or failed eligibility check. |
| Pause skipped or definitively refused | Clear the reservation only after proving the guest is running with no pending operation and revalidating authority. |
| Pause confirmed | Read the durable outcome immediately and on recovery. Stay asleep while open. A match during pause needs no second notification. |
| Paused with a match | Reserve compute once, revalidate and restore the same sandbox under isolation. Permit only the trusted reconnect handshake until the execution check passes. |
| Receive failure or terminal control at any point | Permanently revoke guest access, suppress delivery and further restores, and destroy without connecting. |

Recheck [receive bindings, profile, retention and fence](blocking-receive.md#timing-recovery-and-settlement) before restore, when granting access and at every delivery. Enforce [R-BTN-6 and R-BTN-26](../BATON_SPEC/09-claims.md#sec-9-2) outside the guest. Deny access on claim omission, lease loss or unavailable enforcement. Grants expire at the locally computed lease cutoff even if the runner disappears. Revocation defeats delayed grants, cached credentials and existing connections.

A detached caller can repeat the identical question on the authenticated original session. Never substitute a cold boot, replacement session or new question.

## Recovery and termination

The profile bounds pause reconciliation from reservation until resolved. A match while a pause is pending or confirmed starts the restore budget, including any unresolved pause, capacity acquisition and reconnect. Neither budget resets. A running observation cannot exclude a delayed pause. Stay isolated through uncertainty. Never retry an ambiguous operation or authorize from a stale callback.

[Receive timing and settlement](blocking-receive.md#timing-recovery-and-settlement) govern throughout. Honor terminal control and due receive failures first. Otherwise, inability to continue safely within either applicable budget terminates the guest and ends the still-authorized run through `released:cannot-finish:transient`. A match stays matched. Only the authoritative claim end counts.

A restarted controller under the surviving runner reconciles the original bindings and provider intent without waking. Runner exit permanently ends restoration rights for this profile. Under [R-BTN-72 and R-BTN-107](../BATON_SPEC/08-runners.md#sec-8-3), treat that session as unreachable on restart. Its handle permits only inspection and destruction.

Revoke access immediately on termination. Retain the cleanup handle, kill by ID, reconcile late completions and verify absence in the correct account. Retry cleanup with bounded backoff and alert on overdue destruction. Continue heartbeats and failure reporting. The sidecar may report `terminated: true` in `fenced` only after verified termination. [R-BTN-19](../BATON_SPEC/09-claims.md#sec-9-5) administrative and timeout clearance never restore guest authority.

## Enablement and proof

Keep the profile disabled until disposable sandboxes with the pinned [E2B SDK](https://github.com/e2b-dev/E2B/blob/main/packages/python-sdk/e2b/sandbox_sync/main.py) demonstrate these guarantees, including [R-BTN-119 and R-BTN-145](../BATON_SPEC/08-runners.md#sec-8-4) termination within 30 seconds. Disable automatic wake. Reserve `connect()` for authorized restoration.

- Race match and identical retries against pause. Lose the pause response, expire the socket and restart the controller. Successful full-memory recovery yields the ordinary answer under one claim. Capacity failure preserves the match and settles once.
- Stall provider calls across heartbeats and receive timeout. Verify timely control and destruction without wake. Compare owner release with force-reap for hand-off and publication.
- Stop during restore. Delay access grants past claim loss, lease expiry and runner death. Restart the runner and delay destruction past retention expiry. Verify that access stays revoked, cleanup never wakes the guest, data expires on time and fence acknowledgement waits for proof.

Measure compute savings against storage, latency and failures.
