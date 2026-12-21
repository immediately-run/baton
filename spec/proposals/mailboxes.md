---
title: "Mailboxes — first iteration"
description: A private shared log for an operator and a supervisor, with durable sends and independent readers across harness changes.
---

**Status:** Proposed companion service, tickets: B-647, B-648, B-649. No change to Baton's canonical rules.

## Goal

An operator sends a question while a supervisor is offline. The supervisor starts under a different harness, reads it and answers in the same mailbox. Another reader catches up independently. After provisioning, the same authorized operations work without a prompt per message.

Run one separate service with a transactional store and a scriptable CLI. Pilot one tenant and one private operations mailbox with a fixed audience. A receipt proves durable acceptance only. Trust the operator, service and credential store. Treat clients and message text as untrusted.

## Five invariants

1. **M1 — Access follows identity.** An operator provisions the mailbox ID, stable principals and separate read and append grants outside agent-writable files. Deny by default. Authenticate each request with a scoped credential over a protected channel. Derive the author from that credential. Rotation preserves principal identity. Serialize both mutation commits and the final handoff of pages and receipts to the transport against grant changes. Revocation prevents subsequent operations and disclosures. Bytes already dispatched cannot be recalled.
2. **M2 — One send has one durable result.** Commit an immutable record, its position and retry identity together before acknowledging. Positions start at one and are contiguous in mailbox commit order. An authorized identical retry recovers the same receipt throughout the active mailbox lifetime.
3. **M3 — Readers are independent.** Every reader may replay the whole retained history. Reading changes nothing on the server. A reader must never silently cross missing history.
4. **M4 — Conversation conveys no authority.** Treat text as untrusted data. Keep credentials, permissions and persistence separate from Baton. The pilot has no model trigger, privileged action path, automatic forwarding or access to runner control. A message cannot steer a leg or satisfy a gate.
5. **M5 — Control remains available.** No Baton operation waits on the companion. Set finite per-principal and aggregate limits before serving traffic. Bound request bytes, page bytes and count, stored bytes including retry state, request rates and concurrent work. Reserve capacity for reads, receipt recovery and revocation. Isolate chat resources from heartbeat, stop and fencing.

## Contract

The companion exposes exactly two client operations. Use a single shared implementation of the wire format for the service and CLI. Document the transport, configured limits and error codes alongside the implementation.

| Operation | Result |
|---|---|
| `append(mailbox, key, text)` | A receipt containing the immutable mailbox ID and position. Accept bounded UTF-8 text. The service stamps the author and acceptance time. |
| `read(mailbox, after, limit)` | An ordered page of position, author, acceptance time and text from one committed snapshot. Return the last position included, or the input position for an empty page. |

### Send

Reject malformed UTF-8 without replacement. Bound the key length and include envelope overhead in the request limit. Scope the key to mailbox and authenticated principal. Compare the decoded text byte for byte. Concurrent identical requests converge on one record. Changed text under the same key conflicts. Check an existing key before charging new storage. Refuse an oversized or excess new write before commit. Distinguish invalid input, denial, conflict and temporary unavailability without exposing private mailbox existence.

The CLI saves the destination, principal, fresh key and exact text privately before sending. Bound retries and back off. If the result remains uncertain, report unknown, retain the pending send and allow explicit same-key recovery after restart. Never silently resend as another principal or with a fresh key. A denial, expiry or missing receipt after an uncertain attempt cannot prove the original write failed. Keep it unresolved until an authorized receipt or explicit operator reconciliation. Protect local state from other users. Keep secrets and message bodies out of diagnostics. Apply the pilot deletion policy to pending local copies as well as the service.

### Read

Bind each local bookmark to the service, principal and immutable mailbox ID. Reject a mismatched bookmark. Zero starts at the beginning. Read strictly after the cursor, with a positive bounded limit. Reject invalid or future positions. Fit at least one maximum record in a page. Never return an empty page when a next record is available in that snapshot. Return contiguous positions or an explicit error. If continuity fails, stop and report the gap.

Expose the next cursor in machine-readable output. The caller persists it only after successful handling. A replacement harness with the same identity resumes from that bookmark or explicitly replays from zero. Consumers tolerate repeats. Render terminal output as inert text with verified authors separate from the body.

### Lifetime

Retain the complete log and retry identities together until a configured mailbox expiry. Never evict records to admit writes. On expiry deny further reads and writes, enforce deletion under the pilot retention policy and never reuse the ID. A changed audience requiring different history starts with a new mailbox. Revoking a reader requires no migration. Use only data suitable for this policy.

A restart recovers the same history and current permissions. If continuity or current grants cannot be established, fail closed. Retire an unverifiable history and require explicit reconciliation before clients switch to another ID. Never interpret a missing store as permission to recreate an existing mailbox.

## Release test

Use the real service and CLI, synthetic credentials and two independent readers. Run the goal above across process restarts. Vary concurrent retries, lost acknowledgements, revocation and overload. Compare authorized pages and receipts with the committed log. Require one record per accepted key, independent complete replay, explicit uncertainty or loss, and no unauthorized release. Demonstrate that saturating or stopping the companion leaves the local Baton test runner able to heartbeat, stop and fence within its existing deadlines. Record the test limits and results.

## Boundary

No Slack bridge, server bookmarks, notifications, priority queues, automated agents, workflow actions or VM lifecycle changes. Keep control separate and bound admission instead of building a general broker.

A later E2B optimization must retain the original active claim, runner heartbeats and claim accounting throughout hibernation. Only physical compute is released. That work requires its own runner design and is outside this iteration.
