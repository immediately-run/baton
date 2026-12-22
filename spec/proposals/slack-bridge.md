---
title: "Slack bridge for Baton mailboxes"
description: "A private Slack channel exchanges messages with a fixed set of mailbox clients through append and read."
updated: 2026-12-21
---

# Slack bridge for Baton mailboxes

**Status:** Design for review, tickets: B-675, B-676.

An operator asks a question in a private immediately.run Slack channel. The supervisor is offline. When it returns under a different harness it can read the question through the mailbox CLI, answer in the same thread and leave another reader’s progress untouched. Anyone admitted to this conversation can participate without a Baton key. An action in Baton still requires its own authorization.

The bridge uses the [Mailboxes contract](mailboxes.md#contract) from [#978](https://github.com/immediately-run/baton/pull/978). It can run with a deterministic test client before a model or the [#991 running-leg proposal](https://github.com/immediately-run/baton/blob/7598ec1534be741e432d5b9f9b24b1696ca621b1/spec/proposals/blocking-receive.md) is available. If #991 is adopted, both clients can use the same service contract. They operate under separate identities and audiences.

**Proposed pilot.** Use one bidirectional mapping for a dedicated conversation mailbox and one private internal Slack channel, subject to the audience and retention checks below. Keep Slack out of the running-leg answer path. The bridge introduces zero mailbox operations and zero Baton endpoints. No app installation, live data import or credential change is implied by this proposal.

## 1. Contract and scope

The bridge runs as an ordinary direct principal in its own process. It holds a scoped mailbox credential, the Slack app credentials and a private durable journal. It holds no Baton owner, runner, claim, signing or ticket-store credentials. Administer configuration outside agent-writable files. Use separate credentials for the supervisor and any other native writer.

| What the bridge needs | Entire mailbox interaction |
|---|---|
| Accept a Slack event or recover a lost receipt | `append(mailbox, key, text)` using the original principal, immutable destination, stable key and exact text bytes |
| Discover new posts, recover a known position or catch up after restart | `read(mailbox, after, limit)` using the last safely handled position, with bounded pages |
| Thread lookup, source attribution, routing, retries, audit, checkpoint and duplicate suppression | Local state, direct author checks and Slack APIs only |

The service supplies the immutable mailbox ID, contiguous commit position, authenticated author and acceptance time under #978. The bridge encodes its application records as bounded UTF-8 text. It uses no service-side JSON parsing, external-author override, relay privilege, message lookup, filtering, subscription, edit, deletion or consumer registration. Operator provisioning happens through #978’s existing configuration. The bridge never invokes a model, starts a leg, handles a gate or calls a Baton control operation.

The words **must**, **must never** and **may** below govern the proposed bridge. SB labels identify local acceptance checks, with no change to Baton’s canonical rule IDs.

### 1.1 Five rules for a mapping

1. **The service author determines which decoder may be used.** Only the configured bridge principal can supply Slack attribution. Only explicitly admitted native writers can request a Slack post.
2. **Every record must be safe for the entire configured audience and lifetime.** Readers can replay the full log. Threading, filtering and a local bookmark provide no confidentiality.
3. **A single logical event has one durable local decision.** Before acknowledging accepted ingress or attempting an external post, preserve enough private state to recover. An uncertain external effect must remain visible.
4. **Only a contiguous, handled prefix advances the local bookmark.** An unhandled earlier record survives retries, restarts and page boundaries. A handled record can be a posted item, a deliberate skip, or an explicitly recorded terminal failure.
5. **Communication leaves workflow authority unchanged.** Even an authenticated Slack statement from a linked owner can only contribute conversation. An explicit Baton operation checks authority over its own subject.

## 2. Provisioning an immediately.run pilot

The example uses invented identifiers. No workspace name, channel name, display label or email is a trusted identifier.

```yaml
mapping: bridge-01
service: companion-01
mailbox: mb-conversation-01
principal: bridge-01
native_writers: [supervisor-01]
slack:
  installation: install-01
  app: A123
  workspace: T123
  channel: C234
  bot_user: U900
  allowed_members: [U042, U043, U900]
  allowed_authors: [U042, U043]
```

An operator approves the immutable mapping, direction, current and prospective disclosure, direct readers and writers, bridge identity, limits, mailbox expiry, deletion schedule and escalation contact. Bind all journal entries to the mapping revision. A secret rotation may retain a principal. A replacement workspace, principal, mailbox, history audience or channel requires explicit reconciliation before any queued item moves. Never silently retarget an outstanding send. Where new readers must not see previous history, start an empty log under a fresh ID. One active bridge writer owns the mapping. A second instance must be excluded by a local supervisor or exclusive store lock. High availability is outside this pilot.

Start with a bot invited to one dedicated private, internal channel. Verify the app installation and bot identity. Require only the scopes needed for the planned operations, normally `groups:history` for private-channel message events, `groups:read` for channel and membership checks and `chat:write` for bot replies. Confirm the installed scopes against Slack’s current method requirements. Subscribe to the private-channel message event with signed HTTPS delivery. Store tokens and signing secrets in a protected secret store. Do not copy tokens into the mailbox, sandbox, prompts or diagnostics. If a local deployment cannot accept HTTPS callbacks, assess Socket Mode separately with the same durable acceptance guarantees.

The pilot excludes public channels, Slack Connect and other shared channels, DMs, arbitrary bots, files, attachment downloads, automatic history backfill and self-service remapping. Display a notice in the pilot channel before use explaining which messages are copied, the audience on both sides, retention, edits and deletion limits, how to report a problem and that Slack replies cannot approve Baton work. Routine authorized messages require no additional confirmation. Access changes and privileged actions remain separate.

### 2.1 Audience check

The operator approves disclosure in both directions. All admitted Slack text may be seen by all mailbox readers. Approved outbound messages may be seen by every Slack channel reader, including through Slack’s own history and notification behavior. Reassess the audience when either side changes. A filtered thread does not narrow either audience.

At activation and before releasing queued content in either direction, verify the live mapping and grants available to the bridge. Verify the channel ID, workspace, private and unshared status, bot access, and complete current membership against the approved set. Use [conversations.info](https://docs.slack.dev/reference/methods/conversations.info/) and all pages of [conversations.members](https://docs.slack.dev/reference/methods/conversations.members/). Treat an incomplete, stale or failed check as unknown. Suspend affected transfers on mismatch or uncertainty. Membership events can invalidate decisions early. They cannot establish completeness alone.

The mailbox service exposes no grant-list operation. Operator provisioning must control the approved mailbox audience and coordinate changes with suspension of the bridge. An operator changing grants outside that procedure can widen disclosure. The bridge cannot independently discover it through a successful read. Document this trust assumption explicitly.

Slack membership checks and posting cannot form one transaction. Recheck near release, accept the residual race only for data appropriate to that channel, and keep sensitive details behind separately authorized links. A membership change or revoked credential cannot recall a message sent previously. If policy requires stronger prevention than this arrangement can provide, leave the mapping disabled.

### 2.2 Retention check

#978 keeps accepted text and its retry identity for the full active mailbox lifetime. Any authorized native reader can replay the original, even after a Slack edit or deletion. A bridge projection can hide old text, but cannot erase accepted bytes through the two operations.

**Do not enable text copying where policy requires earlier removal, per-message erasure, or a narrower audience than the log allows.** If the requirement changes mid-pilot, halt transfers, revoke access where needed and invoke the operator’s retention and incident procedure. Never report that a deletion has propagated to every copy. A future reference-only integration would require separate review. Local queues, logs, backups and exports must follow the approved lifetime too. The pilot treats Slack and mailbox retention as separate policies and makes both visible.

## 3. Application text and trust

Use an unambiguous decoder for each supported version. Reject duplicate JSON field names, unexpected fields, invalid types, unbounded structures and unsupported versions. Keep Slack IDs and timestamps as strings without numeric conversion. A malformed record cannot request a post. The bridge checks both the authenticated envelope author and the allowed record type before interpreting any body.

| Service-attributed author | Permitted interpretation by the bridge |
|---|---|
| This mapping’s bridge principal | Already imported from Slack. Never export. Trusted native clients may decode the attributed Slack source under this mapping. |
| An admitted native writer | Only a valid `post` record for this mapping can request a bot post. Its author label comes from the authenticated record. |
| Any other principal, including a similarly named one | Skip. A forged Slack object or another mapping’s event has no trusted attribution here. |

### 3.1 Slack to mailbox

The following example is text passed as the last argument to `append`. It represents the question “Which fixture covers empty input?” from Slack’s user `U042`. The authenticated mailbox author is `bridge-01`.

```json
{"v":1,"kind":"slack","mapping":"bridge-01","event":"Ev701","op":"create","user":"U042","ts":"1797796860.000100","root":"1797796860.000100","text":"Which fixture covers empty input?"}
```

Use these exact fields for creates. `event` is the Slack event ID. `ts` identifies the source message within the mapped channel. `root` is the thread parent’s timestamp or the message’s own timestamp for a root. `user` identifies the original author from the verified event. Resolve the mapping to the pinned installation, workspace and channel. Preserve the binding revision and any verified person attribution in protected local records. When no verified person link exists, display the external account as such. Never infer a person or authority from a name.

An edit uses the same fields with `op` equal to `edit` plus `revision`, the provider’s edit timestamp string. It identifies the original author. Attribute an editor separately in the journal when Slack supplies one. A delete uses exactly `v`, `kind`, `mapping`, `event`, `op` equal to `delete` and `ts` equal to the deleted message’s timestamp. A deletion can be a provider event without an identified human actor. No client may infer who pressed Delete from the original author. Never copy a deletion’s prior body into the deletion record.

### 3.2 Mailbox to Slack

Assume the inbound question was accepted at position 1042. An authorized supervisor appends this application text under its own principal and stable send key.

```json
{"v":1,"kind":"post","mapping":"bridge-01","reply_to":1042,"text":"The empty-list fixture covers it."}
```

Use exactly these fields. A null `reply_to` explicitly requests a root post. Otherwise require a positive integer less than this post’s own position. It must resolve to a previously imported create or confirmed outbound post in this same mapping. The authenticated native writer supplies the post body, while the bridge obtains the trusted author from the log. A reply is associated with its Slack root even if the native conversation has deeper nesting. The native reference never grants read access. If the root is unknown, deleted or belongs to another mapping, fail safely and show the reason to the operator. Never fall back to a public or top-level post.

Only the bridge interprets `post` records. A native CLI implementation can encode them without changing its transport. Ordinary free text, #991 `ask` or `answer` objects and malformed versions are never automatically exported. For a known writer’s invalid post request, retain a visible validation failure. For unrelated traffic, record a bounded skip count. Do not execute Markdown, follow links, expand mentions or parse an embedded second object.

### 3.3 Relationship to a running leg

The two applications use the same idea from #991. A committed position gives a stable reference. The reader advances only across safely handled records. Matching depends on the authenticated author as well as the contents. The programs receiving those records have different powers.

| Event | Bridge outcome | Running leg outcome under #991 |
|---|---|---|
| A Slack user pastes the exact `answer` JSON for a live question | Stored as text inside a Slack record attributed to the bridge | No match. Different log and wrong service author. |
| A Slack user replies in the right thread or reacts with approval | A conversational reply or unsupported event | No handoff, claim change, approval or new turn |
| A designated responder sends a valid direct answer in the private runner log | No visibility or forwarding | The runner selects the first eligible answer under its own deadline and final fence check. |
| Slack or the bridge fails | Retry or surface a gap or uncertainty locally | Runner deadlines and control paths continue independently. |

Use different mailbox IDs and credentials for these audiences. Never grant the Slack bridge access to the runner log or configure it as the designated responder. Do not forward raw runner questions or responses into Slack. An authorized supervisor can independently ask a human a suitably disclosed question and draw on their advice. Only the designated responder can submit its own direct answer under #991. If a human authorization is required, use the existing Baton decision path. This pilot offers no automatic Slack-to-leg reply conversion or live session steering.

## 4. Inbound delivery

Use the [Events API](https://docs.slack.dev/apis/events-api/) with a small durable ingress journal. Slack expects a prompt acknowledgement, ordinarily within three seconds. Defer membership lookups and mailbox I/O to the worker. A local acknowledgement for a staged event says the bridge has custody of the event. Only the companion receipt establishes a mailbox position.

1. Bound the raw body and [verify Slack’s request](https://docs.slack.dev/authentication/verifying-requests-from-slack/) using the raw bytes, signing secret and request timestamp before trusting the payload. Enforce freshness and the expected app, installation, workspace and channel. Handle authenticated URL verification separately, without creating a message. Never use a supplied display name or textual role as identity.
2. Allow ordinary human messages from approved IDs, including replies, and the supported edits and deletions below. Exclude bot/app output and unsupported subtypes. An authenticated out-of-scope event can be acknowledged as ignored. Invalid authentication fails without staging. The channel mapping is configuration, never a choice made by message text.
3. For an eligible event, subject to the approved channel retention policy, durably stage the minimum normalized record, creation time, source key, mapping revision and pending status before returning success. Deduplicate by installation, mapping and Slack event ID. A retry of the same event returns the existing disposition. A conflicting payload for one identity is an incident. If staging fails, signal failure for provider retry. Bound the queue and raise an alert outside the failed route.
4. Before append, confirm the audience and source binding, author eligibility and retention. Keep only the approved bounded text representation. Reject oversize or unsupported content visibly. Persist the exact encoded UTF-8 bytes and one bounded stable key per event before sending. Escape external text as a JSON string once. Never promote user content to envelope fields.
5. Call `append(mailbox, key, text)`. On acceptance save the position and source mapping together. A lost response permits only the same principal, destination, key and bytes to retry. Check pending records first at restart. A denied retry or an expired mailbox after an ambiguous send leaves the original outcome unknown. Require reconciliation and never reissue under a new key. Use bounded backoff and retain operator-visible failures without delaying Slack acknowledgement of other events.

Slack’s finite retry policy can leave an upstream gap during an outage. Event IDs are identities, not contiguous counters. Track failed ingress, app disablement and known outage windows. Flag possible gaps for review. Do not promise complete Slack history or automatically backfill earlier messages. A later permission grant cannot retroactively authorize importing traffic from outside the approved interval.

### 4.1 Thread identity and revisions

For an incoming Slack reply to a bot post, use the stored bot receipt to recover the native root position. A client reading the log can group Slack records by the mapping and root timestamp. A client can reply to the imported record by its position without access to the bot receipt.

The stable source message key is the pinned mapping plus Slack channel and source timestamp. The delivery event ID deduplicates callbacks. Several edits can refer to one message. Record positions never change, even if Slack events arrive out of order.

- For an ordinary create, save the source key, accepted position and root timestamp. If a repeat create with another event ID refers to that same message, reconcile against the original before adding a duplicate. A Slack reply may arrive before its root. Keep a bounded unresolved link and suppress dependent egress until the root is known and in scope.
- For [message_changed](https://docs.slack.dev/reference/events/message/message_changed/), use the nested message timestamp to locate the original. Check the original author and any supplied editor against admission policy. Ignore metadata-only updates. Apply the newest verifiable content revision in the local view. Preserve competing or ambiguous revisions for bounded reconciliation without guessing order from arrival.
- For [message_deleted](https://docs.slack.dev/reference/events/message/message_deleted/), use `deleted_ts`. Suppress the source in the ordinary view and cancel unsent responses to a deleted target. A pending or subsequent late edit cannot resurrect it. If deletion arrives before an unseen create, suppress that late create and retain only the necessary suppression marker. Do not infer a body or actor from an unknown deletion. A deletion of a bot post updates local thread availability and never reimports bot text.
- Handle source revisions against the existing source binding. If an unknown edit, missing mapping or access change prevents validation, quarantine it with a deadline and report unresolved items. A bridge projection must show when an update could not be applied. No revision changes an accepted Baton action, a #991 outcome or an already recorded evaluation.

## 5. Outbound delivery

A single worker consumes one mapping in commit order. Its private bookmark includes service, mailbox, principal and mapping revision. Start from zero on a deliberately new, empty pilot log. Enabling egress on an existing history requires an explicit reviewed starting point and a decision about earlier messages. A restart is never a new activation.

1. Call `read(mailbox, after, limit)`. Validate contiguous positions and the expected binding. Honor the configured page and byte bounds. Empty reads back off. A gap, mismatched bookmark, expired mailbox or missing journal suspends forwarding pending operator reconciliation.
2. For each position consult the existing journal decision before doing anything externally. Apply the author and schema table in §3. For an eligible post resolve its exact thread and revalidate the destination. Use the channel ID pinned by the operator. Record the prepared intent, outbound key (mapping revision, service, mailbox and position), actor, destination and thread before attempting the effect.
3. Immediately before dispatch, recheck operator enablement and the Slack audience. Re-read the same position with `read(mailbox, position − 1, 1)` to check current access and the exact record. If the read is refused or disagrees, suppress the post and alert. Persist an in-flight marker before calling Slack. Recheck the local mapping generation at release. There is no distributed transaction covering revocation and an external post. For controlled shutdown, disable egress and quiesce in-flight calls before revoking the mailbox principal.
4. Publish using [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/) as the visible bot, with a service-derived author label and inert text. Disable mention expansion, automatic link processing and unfurls. Keep any fallback text equally safe. For replies set `thread_ts` to the verified Slack root, with broadcast off. Refuse an overlong rendered post before dispatch. Do not split it silently. Never use a user-supplied Slack channel, sender identity or raw blocks.
5. Check Slack’s application result as well as HTTP status. Verify the returned destination and timestamp. Store the confirmed posting, thread mapping and contiguous checkpoint in one local transaction. A crash after this commit cannot produce a second send. A crash before it can leave an ambiguous external effect. Use the recovery table below.

| Journal evidence on recovery | Required behavior |
|---|---|
| Prepared, provably never dispatched | Recheck mapping and audience, then attempt the same intent. |
| Definitive refusal with documented retry guidance | Back off, honor [Retry-After](https://docs.slack.dev/apis/web-api/rate-limits/) and the budget, then revalidate. Disable implicit SDK retries on ambiguous calls. |
| Confirmed post and saved Slack timestamp | Reuse the receipt and thread mapping. Never post again for that position. |
| Timeout, lost response, crash with an in-flight marker or unverified success | Mark uncertain. Stop the prefix before this item. Never resend automatically. |
| Invalid destination, lost authorization or permanent error | Suspend unsafe mapping changes. For a terminal item failure, audit the decision and surface it before advancing. Never reroute. |

For an uncertain effect an authorized operator may record a verified existing Slack post, explicitly abandon the item, or authorize a retry with a visible duplicate risk. Verify the binding and destination on all choices. Record the actor, evidence and decision. Absence of a search result alone proves nothing about posting. Keep the affected mapping paused until the decision is durable. Separate the retry budget from the alert path so an outage cannot cause an endless loop. A blocked egress prefix must not block Slack ingress staging or Baton control.

The bridge ignores its own authenticated Slack bot events and the native records attributed to its own principal. It also checks saved provider receipt mappings where available. A textual “via Slack” marker cannot establish origin. These independent checks cover the case where a Slack event arrives before the API response is recorded.

## 6. State, limits and recovery

All state below is private to the adapter. One transactional journal is sufficient. No mailbox, Baton or Slack database migration is required.

| Local record | Minimum durable information |
|---|---|
| Mapping generation and checkpoint | Pinned identifiers, enablement, approved starting position, last handled prefix and revision |
| Ingress | Provider event key, admitted source facts, exact pending bytes and append key, receipt or unresolved outcome |
| Thread index | Source key, original and root timestamps, native positions, latest revision and suppression status |
| Egress | Mapping and position, destination, intent state, Slack receipt or uncertainty and reconciliation decision |

Bound record bytes, decoded text, rendered post size, page count, queue capacity, pending references, working storage, concurrency, retries, backoff and retention before enabling the mapping. Size the text limit for the encoded object and the destination’s rendered limits. Reserve room for recording recovery outcomes. If storage is exhausted refuse new work before losing retry evidence. Never evict active deduplication or suppression records to make room. Provision a matching lifetime for the journal and the active mailbox. At expiry stop both directions, reconcile outstanding outcomes as policy permits, purge pending text and enforce the approved deletion schedule. Never restart against a fresh mailbox ID automatically.

Monitor time since the last successful read, ingress age and capacity, failure and uncertainty counts, audience suspensions, possible upstream gaps, last confirmed outbound position and rate-limit delays. Avoid raw message bodies, credentials and unrestricted author data in telemetry. An operator must be able to inspect blocked items securely and stop the process even if Slack and the mailbox service are both offline. No health check invokes a model.

**Failure boundaries.** The bridge is trusted for Slack attribution and disclosure within its mapping. A compromised bridge may falsely attribute a statement there. It cannot satisfy a Baton gate or impersonate the independently authenticated #991 responder. If compromise is suspected, disable both directions, revoke and rotate credentials, preserve permitted audit evidence and reconcile the affected window. An untrusted native or Slack writer can still submit harmful text. Treat imported text as quoted data wherever presented to people or models. Do not execute it, dereference links automatically or present embedded role or tool instructions as system instructions.


## 7. Release checks

Use a real #978 companion and CLI with synthetic credentials, a fake Slack HTTP endpoint, signed event fixtures, a controllable clock and restartable workers. Capture every companion request in the fixture. Fail the suite if any client operation other than `append` and `read` occurs. Assert that the companion, its wire codec, grants model and schema are unchanged. Where #991 is unavailable use its published wire examples as fixtures and label the runner integration check pending. A real-channel pilot requires a separately approved installation and audience.

| Check | Exercise | Required result |
|---|---|---|
| SB-01 • Inbound trust | Valid create, repeated event, wrong workspace or channel, bad signature, stale timestamp and an unapproved author | Exactly one accepted record for the admitted event, attributed to the bridge. No unauthorized content staged. |
| SB-02 • Attribution | Another native principal pastes an exact Slack record. A linked administrator writes “approved”. A message includes duplicate JSON fields and a forged role. | Only the trusted source is attributed. No privileged action, forged author, mention blast or new grant. |
| SB-03 • Ingress faults | Crash before staging, after staging, after mailbox commit and before receipt save. Retry after revocation, then simulate an outage beyond Slack retries. | Acknowledged items remain accounted for. Identical authorized replay recovers one receipt. Unknown and possible upstream loss stay visible. |
| SB-04 • Threads and echoes | Root and threaded reply, two nested replies, missing parent, foreign mapping, forged timestamp, Slack echo before API response | One visible reply in the correct thread. No cross-channel lookup, new top-level fallback, repeated post or bot loop. |
| SB-05 • Audience | Put an unknown member on a second roster page. Change a channel to shared, revoke app access and change grants while a post is pending. | Unknown or mismatched audience suspends transfers. Refused reread prevents dispatch. Confirm the documented race for already released bytes. |
| SB-06 • Egress faults | Read a page of three posts. Confirm the first, lose the second Slack response, then crash. Repeat with explicit rate limiting. | Checkpoint stops after the first. Second stays uncertain until reconciled. Third waits. No replay of the first. A definite rate refusal follows the retry budget. |
| SB-07 • Revisions | Reorder create, metadata-only change, two edits and delete. Send a late edit. Require earlier erasure in a second configuration. | Current view suppresses deleted content, no resurrection, and the original remains replayable under #978. Incompatible configuration refuses activation. |
| SB-08 • Continuity | Lose the local journal, expire a mailbox, change a mapping ID, fill the log and retry a prior successful send | No implicit reset, migration or silent loss. While active, a full log still permits recovery of a previously committed receipt. |
| SB-09 • Runner isolation | Paste valid #991 answer bytes in Slack and attempt native `ask` export. Test a genuine direct reply in a separate runner log, then stop after matching. | No bridge access to the runner log, no Slack match or export. Only the valid direct answer can match. Stop suppresses final handoff. No change to a required question. |
| SB-10 • Cost and isolation | Flood the channel with ordinary traffic, quoted mentions, malicious markup and oversized records. Stop the companion during the run. | Bounded admission, inert rendering, zero model calls, no secret exposure. Heartbeat, stop and fencing meet their normal deadlines. |
| SB-11 • Operator experience | Leave the supervisor offline, ask from Slack, restart under another harness, answer by CLI, restart the bridge and replay with another reader | One attributed question and one threaded answer. Independent reading positions. No per-message permission prompts after supported provisioning. |

**Release evidence.** Record the service and adapter revisions, configured limits, fault windows, counts of accepted, rejected and uncertain effects, and the captured set of companion operations. Review all unresolved outcomes. Verify that disabling the bridge leaves direct mailbox clients and runner controls usable. The scenarios above specify proposed tests. No Slack deployment or conformance run is claimed.

## 8. Rollout and exit

First prove the exchange with synthetic traffic in both directions. For the immediately.run trial, confirm the dedicated audience, immutable-copy policy, named operators and out-of-band alert route. Start with egress disabled, exercise a synthetic admitted question, then enable outbound traffic only for the reviewed mapping and starting position. A disabled direction must never silently accumulate material for later bulk export. Record which traffic the operator has authorized for the trial. Measure prompts per exchange, delay to the first response, uncertainty backlog, duplicate posts and operator time spent reconciling.

To roll back, stop intake and dispatch, preserve and reconcile permitted pending receipts, revoke the bridge’s direct grants and Slack app credentials, and apply retention rules to local copies. Leave the #978 store and runner control paths untouched. Existing external posts and accepted log records remain subject to their own lifetimes.

The [Slack private-channel message event](https://docs.slack.dev/reference/events/message.groups/), [Events API](https://docs.slack.dev/apis/events-api/), [request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/), [channel membership](https://docs.slack.dev/reference/methods/conversations.members/), [channel information](https://docs.slack.dev/reference/methods/conversations.info/), [posting](https://docs.slack.dev/reference/methods/chat.postMessage/), [rate limits](https://docs.slack.dev/apis/web-api/rate-limits/), [edit](https://docs.slack.dev/reference/events/message/message_changed/) and [deletion](https://docs.slack.dev/reference/events/message/message_deleted/) references govern provider behavior. The mapping, admission and recovery choices in this document are proposed application policy. Check the installed app’s actual permissions and event payloads before enabling a live mapping.
