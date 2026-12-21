---
title: "E2B hibernation and reanimation during a blocking receive"
description: "Pause the guest while the runner keeps its ticket claim and waits for one advisory answer."
---

# E2B hibernation and reanimation

**Status:** Design for review, tickets: none yet. Depends on [blocking receive](blocking-receive.md). No canonical rule changes until adoption.

Save compute during a long `receive(question)` by pausing the guest. The external runner keeps polling and handling control traffic. This optimization applies only to an admitted receive. Ordinary inactivity, a disconnected caller and [parking a question for a person](park-and-reply.md) do not trigger it.

## Three invariants

1. **Keep the claim.** The same runner incarnation holds the same active claim, run and attempt throughout. Keep heartbeats, lease checks, stop handling and leg deadlines running. Count the claim and capability seats once. Release only physical compute on confirmed pause. Reanimation never claims, advances or starts another session.
2. **Keep one receive decision.** The [runner record](blocking-receive.md#one-runner-record) outside the VM owns the question, cursor, deadline and outcome. Only its committed match permits a restore. The executor never reads the mailbox or decides which reply won.
3. **Keep the guest fenced.** Disable external effects before pausing and through restoration. Only the original execution session can regain scoped access after fresh validation. A snapshot, provider callback or socket connection conveys no authority.

## When to pause

The operator enables a tested executor profile. The course sets a positive `hibernate_after` shorter than the receive timeout. Persist the pause instant relative to the original receive admission. Neither retries nor restarts move it. Attempt at most one pause per run.

Apply [receive admission](blocking-receive.md#admission) first. For hibernation also require enough leg and data lifetime for the wait, bounded restoration including capacity acquisition, and cleanup. Check provider runtime and paused retention separately. Never extend a lease or deadline to make the optimization fit.

At the pause instant the executor must verify that the guest can freeze at the blocked call without other work, outstanding effects or locks requiring progress. Preserve work and handoff evidence needed for a stop without waking. Keep credentials for Baton, E2B and the mailbox outside the image. Protect memory and disk as sensitive data. Register independent cleanup on runner death. If the extra conditions fail before dispatch, continue the ordinary running receive when safe.

## What changes during the wait

| Event | Executor action |
|---|---|
| Pause due while open | Quiesce and fence the guest. Recheck the wait and claim before dispatch. If already matched, skip pause and revalidate before releasing the call. Otherwise request a strict full-memory pause. |
| Match during pause | Keep the result in the runner. Resolve the outstanding pause before allowing execution. |
| Confirmed pause | Release physical compute. Check the durable outcome immediately and on recovery so a match needs no second notification. Stay asleep while open. |
| Matched and paused | Reserve compute once, validate the original holder and restore the same sandbox under isolation. |
| Receive failure or terminal control | Suppress restoration, settle through the existing receive or control path and destroy the VM without connecting. |

[Receive timing and settlement](blocking-receive.md#timing-recovery-and-settlement) govern even during provider calls. A timely match survives a slow restore. Start the restore budget at that match, including any unresolved pause. If capacity or restoration fails within a still valid run, report an infrastructure failure through the existing transient path. Never relabel a match as a reception timeout or count a second failure.

## Returning to the caller

The guest's socket may have expired. Its loss only detaches the caller. Rebind the authenticated channel to the original executor session. If necessary, repeat `receive(question)` with identical question bytes to retrieve the recorded answer. No extra call ID, acknowledgement store, question append or model turn is needed.

Apply the receive's live-run, subject, profile, retention and fence checks before restoring and again at result release, serialized with observed stops. Permit only the trusted reconnect handshake until validation succeeds. Reissue scoped guest access under the existing claim. If session continuity cannot be established, fail closed. Never substitute a cold boot or replacement VM.

## Provider uncertainty and cleanup

Alongside the wait persist the provider account, sandbox ID, operation revision, pending intent, confirmed state and cleanup obligation. Record intent before dispatch. Never hold the receive lock across provider I/O. Ignore stale callbacks for authorization.

A running observation after a lost pause response does not rule out a delayed pause. Keep the guest isolated until the operation settles. On definite refusal with no outstanding operation, continue the running receive after validation. If paused, require a match to restore. Bound reconciliation of both pause and restore. On unresolved uncertainty, stop and clean up rather than issuing overlapping calls.

After a controller restart under the live runner, inspect without waking before ordinary reattachment. Runner exit invokes termination. A cleanup worker may destroy orphans but cannot resume them. On termination revoke guest access externally, retain the cleanup handle and kill by ID. Reconcile late provider completions and verify absence in the correct account. Retry outstanding cleanup with bounded backoff and alert on overdue destruction. Never delay failure reporting or attest termination without evidence.

## Enablement and proof

The [E2B SDK](https://github.com/e2b-dev/E2B/blob/main/packages/python-sdk/e2b/sandbox_sync/main.py) documents that `connect()` resumes paused sandboxes. Reserve it for an authorized restore. Disable automatic wake. Verify non-waking inspection and destruction, full-memory recovery and isolation against cached credentials and background processes on disposable sandboxes with the pinned SDK.

Extend [runner recovery and executor handling](../BATON_SPEC/08-runners.md#sec-8-3) under R-BTN-72 and R-BTN-107. Preserve [claim fencing](../BATON_SPEC/09-claims.md#sec-9-2) and [stop guarantees](../BATON_SPEC/08-runners.md#sec-8-4) under R-BTN-119 and R-BTN-145. Isolation alone cannot prove physical termination within 30 seconds. Keep the profile disabled unless the deployment meets that bound or Baton separately revises it.

Compare the same scripted receive with and without pause. Hold match and control timing fixed. Verify the same answer or failure, uninterrupted heartbeats, exclusive ownership and one settlement. Lose a pause response, restart the controller, expire the socket and stop during restore. Require no unauthorized release and verified cleanup. Measure compute savings against storage, latency and failures. A sleeping claim still counts toward runner concurrency.
