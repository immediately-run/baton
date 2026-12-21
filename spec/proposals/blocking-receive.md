---
title: "Blocking receive for a running course leg"
description: One advisory question per run, answered under the existing claim using mailbox append and read.
---

# Blocking receive for a running course leg

**Status:** Design for review, tickets: none yet. No canonical rules change until adoption.

A running leg calls `receive(question)` to ask a designated supervisor for advice. The runner sends the question, polls without spending model turns and returns the answer to that call. The VM stays running. Use this for short waits within the leg's existing discretion. Required decisions stay in Baton. [Park and reply](park-and-reply.md) separately proposes ending the claim to wait for a person.

## Five invariants

1. **One receive per run.** The authenticated run identifies the operation. Identical calls observe the same result. A different question after admission is refused.
2. **One answer.** The first eligible reply in mailbox order wins. Recovery cannot select another.
3. **One deadline.** The runner must record the match strictly before the fixed deadline. Dispatch, disconnection and restart never reset it.
4. **Existing authority.** Only the originating execution session under the original live claim may obtain the answer. Advice cannot authorize an effect, change instructions or satisfy a gate.
5. **Independent control.** Only the caller waits. Heartbeats, lease checks, stop and fencing continue. The claim, attempt, seats and leg deadline remain unchanged.

This is a solicited read by a running leg under [Mailboxes M4 and M5](mailboxes.md#five-invariants). Posting cannot start a turn, interrupt a leg or invoke a control handler. No Baton control operation depends on the companion.

## Admission

The pinned course opts in with a finite timeout and bounded question and answer formats. The operator fixes the service, private mailbox, configured expiry, dedicated runner principal and expected responder outside the checkout. The caller supplies only the question.

Enable the profile only when all three conditions hold.

- **Isolation.** The executor enforces separation. The guest cannot read or alter the runner's wait record or credentials, or use another session's channel. A same-user file permission alone is insufficient. Verify this capability before enabling the verb.
- **Audience.** Every reader may receive both directions. Limit the responder's context to information releasable to that audience. Give it no privileged effect tools for this exchange. Verify the service-attributed requester before answering. Admit only legs cleared for the full exchange. Never infer a leg’s clearance from the shared runner identity.
- **Capacity.** Provision a responder independent of the ticket and resources the waiter holds. Reserve bounded polling capacity. Check the wait plus cleanup margin against any remaining leg deadline and the operator's configured mailbox lifetime. No mailbox metadata query is needed.

Refuse an unsupported or invalid first call before starting a timer or sending anything. The leg remains running. Replay never contacts a live mailbox. Declare legs requiring this operation `replay_safe: false` under [R-BTN-84](../BATON_SPEC/09-claims.md#sec-9-8).

## One runner record

Serialize admission on the leg channel. Bind the record to the runner incarnation, claim, run, executor session and subject revision. While the call is open, reject conflicting channel work. Keep stop and release available. A leg exit or accepted ending invalidates delivery. Waiting neither consumes the result slot nor reports `legs_finished`. This requires no VM-wide quiescence.

| Record under a valid run | Result of calling receive |
|---|---|
| Absent on first admission | Persist the open record before dispatch. |
| Open, identical question | Rejoin the same wait. Bound attached callers and maintain one poller. |
| Matched or failed, identical question | Return the recorded answer or error while still eligible. |
| Any record, different question bytes | Refuse without changing the existing operation. |

Compare the exact UTF-8 bytes of the question. An intentional repeat also retrieves the original result. Callers must tolerate repeat delivery. There is no separate acknowledgement store or exactly-once model execution guarantee. The runner never initiates a model turn.

## Transport

Use only [append and read](mailboxes.md#contract). The application encodes these two objects as UTF-8 text. Here the question was accepted at position 1042 and the wire ID is abbreviated.

```json
{"v":1,"kind":"ask","id":"w7","question":"Which fixture covers the empty input?"}
```

```json
{"v":1,"kind":"answer","id":"w7","after":1042,"answer":"Use the empty-list fixture."}
```

1. **Send.** Save the profile binding, exact question and request bytes, fresh unpredictable wire ID and absolute deadline together at admission. Use that ID as the append key. Recover an uncertain send only with identical bytes, principal, mailbox and key while open. Save the receipt position as the initial cursor. Even an immediate reply follows that position.
2. **Read forward.** Poll bounded pages after the cursor. Bound each request by the remaining time. Back off on empty reads or temporary failures. Require the exact answer schema, unique field names, bounded nonempty strings, matching version, ID and question position, and the expected service-attributed author. Ignore malformed and unrelated records. Persist only a contiguous prefix of nonmatches.
3. **Match.** Stop at the first qualifying answer. Commit its position, text and matched state together before returning any data. A crash before commit leaves the candidate readable. Return only the answer as untrusted data.

Give this verb its own bounded channel timeout derived from the course timeout plus transport margin. Preserve the ordinary client's 30-second default for other verbs. A socket timeout detaches that caller. It neither cancels the wait nor proves reception failure. Reconnect through the same authenticated session with identical question bytes.

## Timing, recovery and settlement

Serialize callbacks against the open record. Discard stale callbacks. Sample the trusted runner clock at the conditional state change inside the write lock. Only committed transitions count. At equality the deadline wins, even if the timer runs late. Guard against elapsed time moving backwards and fail closed if remaining time cannot be recovered safely.

A mailbox receipt before the deadline can still miss the runner's cutoff during an outage. A committed match disarms the receive timer. Later delivery remains subject to the live run and retention policy.

After restart, reconcile the original lease, incarnation, claim, run, subject and executor session before resuming the saved operation. Never create a replacement session or resend to reconstruct missing state. Recheck those bindings, local profile authorization and fence at every result release, serialized with observed stop and lease loss. Mailbox grants govern each mailbox operation. Revoking a grant cannot recall data already read by the runner. Already dispatched data cannot be recalled. Erase payloads at settlement or earlier retention expiry. Keep bodies and credentials out of diagnostics.

| Event | Existing settlement path |
|---|---|
| Stop, release, loss of authority or leg deadline | Suppress continuation even after a match. Follow the authoritative control path. Never submit a competing end. |
| Confirmed request unanswered at cutoff, or temporary communication failure exhausting its budget | Fail through `released:cannot-finish:transient`. Distinguish receive timeout from uncertain dispatch in bounded detail. |
| Permanent denial, unexpected mailbox expiry or unverifiable history after admission | Fail through `released:cannot-finish:blocked`. Repeating the question cannot repair the refusal. |

Stop the leg on receive failure. Only the authoritative [claim end](../BATON_SPEC/09-claims.md#sec-9-4) counts under [retry policy](../BATON_SPEC/07-conditions.md#sec-7-4). A new run gets a fresh wire ID.

## Adoption and verification

Extend the [runner and channel](../BATON_SPEC/08-runners.md#sec-8-3) under R-BTN-72, R-BTN-106 and R-BTN-107. Advertise support so older runners cannot take a leg requiring it. Preserve [credential isolation](../BATON_SPEC/08-runners.md#sec-8-4), [fencing](../BATON_SPEC/09-claims.md#sec-9-2) and [leg deadlines](../BATON_SPEC/07-conditions.md#sec-7-5).

Run a deterministic exchange against the real companion. Lose the append receipt, disconnect past 30 seconds, put a wrong-author reply before the valid one and crash around match commit. Require one question and the same timely answer on retry. Repeat at deadline equality, with read access revoked before polling and with a replacement session. Verify timeout, blocked failure and denied delivery respectively. Confirm that replay generates no traffic, the guest cannot access private state and a stalled companion cannot delay control or cause a second settlement.

Hibernation remains a separate executor proposal. It must retain the original claim and release only physical compute.
