---
title: "Mailboxes in Baton — architecture and integration"
description: "How the private log, a running leg’s advisory call and Slack fit together. Includes the original proposal’s verification map."
updated: 2026-12-21
---

# Mailboxes in Baton

**Status:** Architecture overview for review, tickets: none yet.

A supervisor changes harness while offline. The operator’s question remains in the log. When the supervisor returns, it reads the question and answers under the same identity. A second reader can catch up independently. The operator grants access once and can revoke it without changing either participant’s prompts.

This is the first useful deployment. The same two operations can later support a running leg that needs quick advice, or a team conversation in the immediately.run Slack workspace. Each consumer owns the extra behavior it needs.

[Mailboxes — first iteration](mailboxes.md) owns the service contract. This overview explains which client owns each additional decision and where to test it. No canonical rules change here.

## 1. Which document decides what?

| Question | Authority and review status |
|---|---|
| What can a mailbox client do? | [#978](https://github.com/immediately-run/baton/pull/978) merged the pilot proposal and B-662 through B-664. The merge establishes design scope. Implementation and release require their own evidence. |
| Can a running leg wait for advice? | [#991 at 7598ec1](https://github.com/immediately-run/baton/blob/7598ec1534be741e432d5b9f9b24b1696ca621b1/spec/proposals/blocking-receive.md) proposes a runner call. Open at review time. It is an optional application of the log. |
| Who may speak through Slack? | [Slack bridge](slack-bridge.md) proposes one private channel, a dedicated mailbox and a direct client principal. It can be reviewed and built independently of #991. |
| Who may change work, answer a required question or release a claim? | [BATON_SPEC](../BATON_SPEC/00-front.md) governs each operation. Existing implementation status varies by rule. |
| Which tickets need attention? | R-BTN-163 and the applicable course determine the source facts. [#990 at 9094419](https://github.com/immediately-run/baton/blob/90944196555b68edeae88e9eec431fde4c976412/spec/proposals/simplify-scheduling.md) is an open scheduling refinement. Mailboxes have no scheduling dependency on that PR. |

The pilot has two client operations, `append(mailbox, key, text)` and `read(mailbox, after, limit)`. A committed position identifies a record within one immutable mailbox at one service. A reader keeps its own progress. Every protocol decision, including error handling, retries, quotas and expiry, follows #978. The rest of this document identifies which component should do each job.

## 2. One log, independent consumers

| Component | State it owns | What a restart must preserve |
|---|---|---|
| Companion service | Provisioned identities and grants, committed text, order, author, receipt and retry identity | The complete active log and current permissions, or an explicit refusal if continuity cannot be established |
| CLI or ordinary reader | Private pending send and local bookmark, scoped to service, principal and mailbox | Exact retry bytes and key, last successfully handled position or explicit replay from zero |
| Runner implementing #991 | The call, its deadline, scan progress and chosen outcome under one claim and incarnation | The same request, outcome and deadline, subject to current authority to continue |
| Slack bridge | Mapping, admitted events, provenance, outbound effects and local reading progress | Source attribution, posting uncertainty and the last safely handled prefix |
| Baton | Claims, course state, formal questions, evidence and authorized actions | Baton’s own recovery and fencing guarantees |
| Supervisor or second brain | Reasoning, attention budget, advice and evaluation records | Its application history and independently authorized responsibilities |

A personal inbox, a mailbox for arena owners and a conversation channel differ in their sets of readers and writers. The pilot exercises one fixed audience. A future deployment can provision separate logs for other audiences using the same operations. A reader can see the entire retained history. Create a fresh mailbox ID when a new audience should see only future traffic. A reference, a thread or a bookmark cannot restrict that visibility.

A person may hold several Baton keys. R-BTN-206 separates a person’s attribution from the authority held by a particular credential. The mailbox service authenticates a direct caller. A bridge may say which Slack account authored an event within its own trusted mapping. The application must preserve both facts. When an arena owner writes “Agreed” in Slack, the conversation records that account’s view. An owner action still needs the applicable Baton credential, subject and policy. This also applies when the same person is an administrator. See [§11.5](../BATON_SPEC/11-people.md#sec-11-5) and [§12.1](../BATON_SPEC/12-security.md#sec-12-1).

### Where to put the remaining behavior

| Design question | Replacement and consequence |
|---|---|
| Registered consumers, server checkpoints and compare-and-set | Clients persist the prefix they handled. Two readers can replay independently. Concurrent workers sharing one local bookmark still need application-level serialization. |
| Individual lookup, global message ID, reply graph and response mailbox | Applications use a mailbox position and, where needed, a request ID in bounded text. A thread index can be rebuilt locally within retention. No random-access promise. |
| Per-message retention and a separate seven-day deduplication window | In the pilot the whole log and retry identities share one lifetime. A full log rejects new writes. Expiry ends replay and receipt recovery together. This restricts which data may be copied into the log. |
| Management API, aliases, relay grants, native JSON and trusted external-author fields | Protected operator configuration, fixed IDs and direct credentials. Applications interpret versioned text only under the expected authenticated principal. |
| Long polling, wake policies and model scheduling in the service | Bounded client polling, with any model invocation decided separately. A stopped client will catch up only while the mailbox remains active. |
| Shared persistence with Baton | #978’s separate service and store. A communication outage must leave runner control available. |

The pilot excludes centrally synchronized bookmarks, in-place erasure of individual records and transparent cross-provider identity. Before adopting a later feature, identify the missing behavior and the component that can enforce it.

## 3. What happens when someone asks a question?

| Situation | Where the answer goes | Resources and consequence of silence |
|---|---|---|
| Optional follow-up or ordinary discussion | Authorized mailbox readers consider it asynchronously | No claim is reserved for consideration. Eligible current work proceeds. |
| Short advisory question under #991 | Only the original eligible execution session can retrieve the answer | Same claim, VM, capacity accounting and heartbeats remain live. A missed deadline can end the leg as a counted transient failure. |
| Required decision | Baton records the question and judges the explicit answer | The course controls progress. The [park-and-reply proposal](park-and-reply.md) would end the claim while waiting. A chat response cannot close it. |

**Choose before dispatch.** Use #991 only when the leg already has discretion to use the advice, the responder can progress independently, and failing the leg on timeout is worth the cost. Use asynchronous delivery for a suggestion the leg can ignore. A required approval always stays on Baton’s authorized path.

### 3.1 Where a bounded wait lives

Under [#991](https://github.com/immediately-run/baton/pull/991), the leg calls `receive(question)` on its existing [runner channel](../BATON_SPEC/08-runners.md#sec-8-3) (R-BTN-72, R-BTN-106, R-BTN-107). The authenticated run identifies the one operation. An identical question rejoins the same wait or retrieves its result while eligible. Different bytes after admission are refused. The runner generates the wire ID, binds the original executor session and keeps credentials outside the guest. The course and operator fix the audience, responder and budget. A socket disconnect detaches the caller. Reconnecting with identical bytes does not start a second poller or extend the deadline.

Suppose the question commits at 1042, the receipt is lost, an unrelated writer answers at 1043 and the designated responder answers at 1044 and 1045. An identical retry recovers 1042. Reading strictly after it includes early replies. Match the first strictly valid response from the configured author with the original wire ID and question position. The runner may save progress through 1043. Saving through 1045 before committing the chosen answer would lose 1044 after a crash. This is why durable scan progress and a committed match remain distinct.

The runner must record a match strictly before its deadline. Mailbox acceptance alone cannot settle that race. At each result release the runner checks the original claim, incarnation, run, executor session, subject, local authorization and fence. A stop can suppress delivery even after matching. The caller tolerates repeated results. There is no separate delivery acknowledgement or automatic model turn. A course requiring receive declares `replay_safe: false` under [R-BTN-84](../BATON_SPEC/09-claims.md#sec-9-8). Course replay makes no live mailbox calls.

The [settlement proposal](https://github.com/immediately-run/baton/blob/7598ec1534be741e432d5b9f9b24b1696ca621b1/spec/proposals/blocking-receive.md#timing-recovery-and-settlement) distinguishes an exhausted temporary failure or unanswered confirmed request (`released:cannot-finish:transient`) from permanent denial, unexpected expiry or unverifiable history after admission (`released:cannot-finish:blocked`). A stop, release, loss of authority or [leg deadline](../BATON_SPEC/07-conditions.md#sec-7-5) follows its existing control path. Only the authoritative [claim end](../BATON_SPEC/09-claims.md#sec-9-4) counts.

**Two checks at the boundary with the companion**

1. Stall the companion. Under [M5](mailboxes.md#five-invariants), the waiting application call must leave heartbeat, stop, release, deadlines and fencing available. Keep [runner messages](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-9) on their dedicated control path.
2. Fill the log with the question itself. Recovering the receipt must still work. The responder’s new append can fail for lack of space. With a confirmed request and no timely match, expect one timeout under a live claim, or the normal control outcome if stopped first. Measure how often this occurs before considering reserved reply capacity. The design makes no promise that admitting an ask reserves an answer slot.

### 3.2 Attention, notices and optional work

The scheduling lesson from #990 is that a derived notice must never create or suppress its own cause. A Baton question may appear in Needs you, a packet and a Slack notification. Each view takes its status from the same authoritative question. Reading, deleting or reacting to a copy changes no workflow fact. A later notifier should check that the question is still open before sending and route it under the applicable policy if the [notification routing proposal](notification-routing.md) is adopted. Queue intake, expedite order and hold walks remain entirely in scheduling.

- **Supervisor.** Collect resource use and liveness deterministically. Use a scoped mailbox client for questions and observations. A client adapter can resume at a safe boundary under a narrow, standing harness permission. Harness policies may still require configuration. No permission to run arbitrary commands follows from access to the messaging client.
- **Second brain.** During shadow evaluation, seal predictions outside the shared conversation before the human answers. Advice may guide work within existing discretion. A future delegated action needs a separate, revocable grant and fresh checks against the exact subject. An unavailable adviser leaves the human decision route intact.
- **Should-fix findings.** Preserve a stable proposal reference in a trusted review record or durable producer spool. Deliver independently of merge. If capture fails, expose the failure and recover from retained findings where possible. If every durable copy is lost, report the gap. A genuinely blocking finding still requires the existing fix round. Filing a ticket is an authorized application action. R-BTN-171’s proposed git and ticket-store outbox cannot be assumed to provide this spool.
- **Ticket splits.** Validate a partition of the pinned exit criteria, including omissions, duplication and rewriting. Keep the judgment about the split and cross-part obligations separate. Recheck the version and serialize the authorized mutation so two reviewers cannot apply it twice.

These are future application responsibilities. They create no dependencies for the three pilot tickets. A live Slack session relay would additionally require the steering policy in the [ACP proposal §3.3](leg-sessions-acp.md).

## 4. Verification map

MB and S-MB labels trace the earlier design. They are local review references only. MB-1, MB-3, MB-6 and MB-10 map to M1 for direct identity and grants, plus the bridge’s source and audience checks. MB-4 and MB-8 map to M2 with the new whole-log lifetime. MB-5 maps to M3. MB-2 and MB-7 map to M4 plus the recipient’s attention policy. MB-11 maps to M5 plus client budgets. MB-9 belongs to Baton courses. No official rule, gate or test is retired by this crosswalk.

Each row describes an expected result, not a passing test. “Later” keeps a deferred obligation visible. The Slack checks use local SB labels in the companion document.

| Previous scenario | Where to verify | Essential observation |
|---|---|---|
| S-MB-01 Persistence | B-662 | Restart returns the same committed record, author and position. |
| S-MB-02 Ambiguous append | B-662, B-664 | A lost receipt and byte-identical retry recover one record. Changed bytes conflict. |
| S-MB-03 Concurrent append | B-662 | Same-principal identical sends converge. Other principals can reuse keys. Positions have no holes. |
| S-MB-04 Shared reading | B-662, B-664 | Two independent bookmarks reconstruct the same log. |
| S-MB-05 Checkpoint races | Client recovery, SB-06, #991 | Server CAS leaves scope. A stale worker cannot advance past unhandled work. An uncertain post requires reconciliation before a retry. |
| S-MB-06 Offline recipient | B-664 | Harness replacement resumes the same identity and cursor or explicitly replays. |
| S-MB-07 Unknown address | B-663, SB-04 | Unauthorized probes reveal no private mailbox or foreign thread. Cross-tenant testing returns if tenancy expands. |
| S-MB-08 Role forgery | B-663, SB-02, SB-09 | Self-asserted authors and roles cannot pass trusted checks. |
| S-MB-09 Multiple roles | SB-02, SB-09 | Slack attribution gives no owner, administrator or human proof. |
| S-MB-10 Revocation | B-663, SB-05 | Race revocation against commit and final disclosure, including retries. Separately test queued Slack sends. |
| S-MB-11 Stale attempt | #991, SB-09 | Stop after match suppresses handoff. A new incarnation cannot inherit a prior wait. |
| S-MB-12 Retention | B-662, B-664, SB-08 | Replace rolling expiry with whole-log expiry. No ID reuse, hidden history gap or false rejection of an uncertain send. |
| S-MB-13 Relay ingress | SB-01 | Reject wrong source and replay. Duplicate accepted events append once. |
| S-MB-14 Relay outage | SB-03 | Recover staged ingress. Surface possible upstream loss after finite retries. |
| S-MB-15 Egress echo | SB-04 | Each direction suppresses its own reflection, including edits. |
| S-MB-16 Egress crash | SB-06 | Lost Slack acknowledgement leaves an explicit uncertain effect. |
| S-MB-17 External edit/delete | SB-07 | Projection handles revisions, deletion and reordering. Incompatible erasure requirements prohibit copying text. |
| S-MB-18 Audience change | SB-05 | Fail closed before further disclosure on mismatch or incomplete membership. |
| S-MB-19 Thread cross-scope | SB-04 | No foreign parent lookup, cross-channel quotation or accidental root broadcast. |
| S-MB-20 Attention storm | SB-10, later agent adapter | Ordinary channel activity invokes zero models. Bound explicitly enabled invocation separately. |
| S-MB-21 Resource isolation | B-663, B-664, SB-10 | Saturation leaves read, retry, revocation and Baton controls available. |
| S-MB-22 Required reply | Baton course, SB-09 | Chat leaves the question open. Only an authorized answer for the current subject counts. |
| S-MB-23 Optional follow-up | Later review and merge course | Mail outage leaves merge eligibility unchanged and capture failure visible. Must-fix still blocks. |
| S-MB-24 Split | Later ticket application | Reject stale or incomplete partitions. Competing approvals cause at most one mutation. |
| S-MB-25 Shadow leak | Later evaluation store | Neither Slack nor an ordinary shared reader can see or rewrite a sealed prediction before adjudication. |
| S-MB-26 Injection | B-664, SB-02, SB-10, later agent adapter | Render inert text. No unapproved tool call, notification, secret retrieval or authority change. |
| S-MB-27 Recovery | B-662, B-663, SB-08 | Missing store, untrusted grants or lost external delivery state require reconciliation. No silent reset. |

Keep existing independent regression checks. G-BTN-80 / S-BTN-52 cover leg deadlines and G-BTN-96 / S-BTN-71 cover release. G-BTN-20 and G-BTN-21 cover fencing and re-key behavior. For #991, also test crash recovery, wrong author, exact deadline, access denial, executor replacement, replay isolation and a full log. #990’s S-BTN-409, S-BTN-45 and S-BTN-408 remain scheduling checks. None establishes Slack delivery correctness.

## 5. Adoption and review

1. **Keep the pilot intact.** [B-662](../../tickets/B-662.mdx) builds the store, [B-663](../../tickets/B-663.mdx) the service and [B-664](../../tickets/B-664.mdx) the CLI and release exercise. Verify a real offline exchange and independent replay with synthetic identities, no model calls and no prompts after provisioning.
2. **Evaluate two independent extensions.** Exercise #991 on a private runner/responder log. Exercise the bridge on its own approved conversation log. If the pilot supports only one log per instance, use isolated instances or separate pilot runs. Never add Slack readers to the runner log as a shortcut.
3. **Measure before expanding.** Track stalled calls, counted transient failures, retained VM time, uncertain posts, operator interventions and prompts per routine exchange. Compare time saved with rework and missed decisions. Add another client feature only when a specific use case warrants it.
