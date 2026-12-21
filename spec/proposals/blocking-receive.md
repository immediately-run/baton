---
title: "Blocking receive for a running course leg"
description: One bounded question and answer under the existing claim, using only mailbox append and read.
---

# Blocking receive for a running course leg

**Status:** Design for review, tickets: none yet. No canonical rules change until adoption.

## What this buys

A leg can ask a designated supervisor one advisory question and wait for an answer without spending model turns polling. The runner keeps the claim and the VM stays running. The response returns to the call that asked the question. Nobody else can start a turn by posting a message.

Use this for short waits where the leg already has discretion to act. A required approval stays in Baton. The separate [park and reply proposal](park-and-reply.md) covers waiting on a person after ending the claim. An optional suggestion should never block a leg.

## Four invariants

1. **One owner.** The same runner incarnation holds the same claim, run and attempt throughout. Heartbeats, resource accounting, lease checks and control delivery continue normally.
2. **One answer.** Only the first eligible reply in mailbox order can satisfy this request. A retry or restart cannot select a different answer.
3. **One deadline.** The wait has a fixed end. A reply wins only if the runner records the match strictly before that end. Losing a race cannot reset the clock.
4. **No new authority.** A match supplies untrusted data to an existing call. Every effect still requires its own authority. A stop or lost fence can prevent delivery even after a match.

## The call

Add one optional request on the existing leg channel, `receive(call_id, question)`. The leg adapter saves a fresh local call ID before invoking the runner and reuses it only to recover this call. The call includes sending the question. It blocks the caller only. Allow one logical call per leg run at a safe boundary with no outstanding tool or external operation. The call does not consume the leg's result slot or send `legs_finished`. Reject concurrent work on that channel while blocked. If the leg exits or returns a result, invalidate the wait before normal settlement. Stop and release always remain available.

The pinned course opts in with an allowed responder, a finite timeout and a bounded question and answer format. The operator binds that profile to a fixed private mailbox and a dedicated runner-side communication identity. The caller cannot supply the destination, responder, claimed subject or deadline. Only use a mailbox where every reader may see both directions. Keep mailbox credentials outside the guest and give the responder no claim credentials through this protocol.

Admit the wait only when the runner can reserve a bounded polling budget, the remaining leg and mailbox lifetimes cover the wait and cleanup margin, and the responder can answer without acquiring this ticket or an exhausted resource the waiter holds. For this pilot use a configured mailbox expiry and an independently available responder. Reject unsupported profiles before sending. A refusal leaves the leg running and starts no timer.

## Using the existing mailbox

[Mailboxes](mailboxes.md) supplies the entire transport. The application encodes two versioned objects as UTF-8 text. Here the question lands at position 1042.

```json
{"v":1,"kind":"ask","id":"w7","question":"Which fixture covers the empty input?"}
```

```json
{"v":1,"kind":"answer","id":"w7","after":1042,"answer":"Use the empty-list fixture."}
```

The example ID is abbreviated. Both objects use exactly the fields shown, with unique names, nonempty bounded strings and a positive integer position. The responder verifies the question's service-attributed author and answers in the same mailbox. The reply's `after` names the question position. It is correlation data only.

1. **Record before sending.** In private durable runner state bind a fresh unpredictable wire ID, distinct from the caller’s ID, to the local call ID, service, mailbox, principal, expected responder, claim, incarnation, run, subject revision, exact request bytes and absolute deadline. Use the ID as the append key. Persist before the first send. Start the timeout here so dispatch delay counts.
2. **Recover the position.** Call `append(mailbox, id, text)`. Save the receipt position as the initial cursor. After an ambiguous send retry only those same bytes under the same identity and key while the wait is open. An immediate reply remains visible even if the first receipt was lost.
3. **Scan forward.** Poll `read(mailbox, cursor, limit)` in bounded pages. Match a strictly decoded answer with the recorded ID, position and version, from the configured service-attributed author. Reject malformed or ambiguous objects. Ignore unrelated records without changing anyone else's bookmark. Advance the durable cursor only past a contiguous prefix of nonmatches. Never persist a page end across a candidate. Stop at the first match.
4. **Return data.** Commit the chosen position, answer and matched state atomically before exposing the result. A crash before commit leaves the candidate readable. Return only the answer and stable receive ID to the originating call. Keep the answer separate from instructions. Never inject it into another session or feed it to a control handler.

The request position removes the need to subscribe before sending, search earlier history, create a reply mailbox or add a server-side filter. Polling runs independently of the heartbeat and stop paths. Bound each call by the remaining budget, use backoff on empty reads or transient errors and promptly drain available pages within the budget.

## Which event wins

One runner owns the wait. Serialize all callbacks against its durable record, keyed by incarnation, claim and run. Discard stale callbacks. At the conditional state change sample the trusted runner clock inside the transaction, after acquiring the write lock. Only committed changes count. Check expiry here even if the timer has not run. Use an absolute deadline and a monotonic elapsed guard in process. Fail closed if recovery cannot establish remaining time safely. The local states are open, matched and failed. Normal loss of the run invalidates the record for execution regardless of state. No mailbox transaction changes Baton.

| Condition | Decision |
|---|---|
| A valid reply wins before the deadline | Save the match and disarm the wait timer. Delivery can finish later under a still valid run. |
| Still open at the deadline with a confirmed request | Fail the leg once with diagnostic `receive-timeout`. A delayed timer cannot admit a late answer. |
| History cannot be trusted, access is denied, dispatch fails permanently or its outcome is still unknown at expiry | Fail closed with a communication diagnostic. Preserve uncertainty about an unconfirmed send. |
| Stop, release, lease loss or authoritative leg end | Abort polling and suppress continuation. Follow the existing control and claim settlement path. |

A sender can have a durable receipt before the deadline and the runner can still time out under backlog or outage. Timeout means **no timely match at the runner**. A mailbox acceptance cutoff would require evidence that the reader had seen every commit through that instant. An empty page and two independent clocks cannot supply it. Report the last scanned position and communication health without copying bodies. A late reply stays ordinary history.

## Recovery and accounting

Reattach only within the existing lease and incarnation, after reconciling the claim and current subject. Resume the saved cursor or recover the original receipt. Until run settlement an identical retry finds the same wait, including its recorded outcome. Reject a different call ID or changed question. Never reconstruct a missing wait by issuing another send. A new run always gets a new ID. Keep the original deadline across restarts.

Serialize final release against locally observed stop and lease loss. Recheck the live claim, subject, authorized destination and fence immediately before handing off a result. A match never overrides a later stop. Data already handed to the adapter cannot be recalled. The receiving adapter must recognize a replay by ID and durably stage the result once. If it cannot establish whether a previous handoff was taken, stop with an explicit uncertainty diagnostic. Never replay a model turn on that basis. Keep the wait record outside the guest, bound its size and erase payloads at settlement or earlier policy expiry. Refuse delivery after data retention expires.

Use the existing `released:cannot-finish:transient` path for receive failure under a live claim. Keep the reason in bounded detail. A wait never increments attempts itself. Only the authoritative claim end counts. If the claim is gone, never submit a competing failure. Stop the waiting leg on failure even if reporting the end requires a retry. No automatic new question within the same run.

## Integration and proof

Amend [runner and channel rules](../BATON_SPEC/08-runners.md#sec-8-3) (R-BTN-72, R-BTN-106 and R-BTN-107) for opt-in support, recovery and handoff. Preserve [claim fencing](../BATON_SPEC/09-claims.md#sec-9-2), [claim endings](../BATON_SPEC/09-claims.md#sec-9-4) and [leg deadlines](../BATON_SPEC/07-conditions.md#sec-7-5). The wait neither suspends nor extends them. Advertise support through the runner protocol so an older runner cannot take a leg requiring this call. No new Baton endpoint, mailbox operation or workflow gate.

Exercise one exchange with the real companion, a controllable clock and a deterministic leg. Vary reply order, page boundaries, lost receipts, crashes and stop timing. Put a valid reply behind a wrong-author reply in the same page. Crash on either side of saving the match. The same eligible answer must survive if recorded in time. Move the decision to exact deadline equality and require timeout. Race a stop after matching and require no subsequent handoff. Compare claim history against a run without a wait for unchanged ownership and a single end. Require unchanged heartbeat and fence behavior even when the companion stalls.

Leave hibernation to a later executor proposal. It must preserve this call's outcome and retain the original claim. Only physical compute may be released.
