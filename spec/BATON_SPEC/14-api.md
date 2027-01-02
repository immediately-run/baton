---
title: "14. API"
description: "BATON_SPEC — 14. API."
---
## 14. API

### Coordinated runner dispatch

R-BTN-380 uses private, signed machine-key POSTs under `/v1/runner/dispatch/`.
Each body names `version: 1` and `generation`; extra fields are refused.
Negotiate through `status` before use (R-BTN-197). There is no ordinary claim fallback.

- `status`: use `generation: null` for discovery. Returns `version`, `generation`,
  `enabled`, `next_round` and the key's unacknowledged `result`, if any. Does not renew a lease.
- `open`: compare-and-swap `generation` (null initially), with UUID `operation_id` and
  boolean `enabled`. Returns status with a new generation and fences unresolved old intents.
  Replays cannot advance the generation again. A takeover keeps the unacknowledged receipt.
- `advise`: supply `round` and `scope: {room, members}`. Host room is 0–32,
  with 1–32 distinct members `{runner, incarnation, arenas}`. Each supplies 1–32 distinct
  arena restrictions `{arena, binding, legs?, before?}`. Restrictions can only narrow current
  declarations and grants. Returns nullable `winner: {runner, incarnation, binding, arena,
  ticket, leg, course}`, `position_version`, `until`, opaque `advice`, `estimated`,
  and `considered` scopes tagged `eligible`, `empty` or `unknown`. A `mixed-ceilings`
  diagnostic explains refused coordination. Advice expires within 30 seconds; reading it
  neither reserves a place nor settles time.
- `commit`: supply `round`, exact `scope`, UUID `request_id`, `start_before` and the `advice`
  (optional only for a single-member comparison). Use the winning runner's secret alongside
  the key signature. A successful first execution includes the ordinary `claim`; its terminal
  `result` contains the reference and holder incarnation. An exact replay returns the result
  reference only. Neither this request namespace nor a receipt can be used to take ordinary work.
- `close`: supply `round` to fence an unresolved intent. To confirm an empty decision, supply
  the original `scope` and empty `advice`. Returns the terminal `result`; an existing committed
  result wins a close race. A changed comparison is stale, not confirmed empty.
- `ack`: supply `round` and `result_generation` after the controller has durably saved the
  receipt. The controller cannot advance to another round with an unacknowledged receipt.
  Older rounds and generations remain fenced after the receipt is replaced.
- `observe`: supply `round` and disjoint bounded lists `missing`, `paused`, `failed` of this
  key's runners. The latest accepted host report is separate from the server result and cannot
  affect selection, accounting, or leases. Replays deduplicate by generation and round.

Only server facts determine selection. Terminal results bind the canonical request and, for
commits, its authenticated runner incarnation. Foreign memberships are refused without
identifying who holds them. None of these actions expose another key's control record.

The routes Baton serves, each with its caller, body and response. Under `/v1`, an unmatched
request is `404 not-found`. A row cites the rules that own its behaviour, bounds and
refusals. Routes of designs not built yet are in
[the data model and API proposal](../proposals/data-model-and-api.md) and in the pending
contracts at the end of this section.

A GET/HEAD row also accepts `HEAD` with the same status and headers as `GET`, but no body.

**Requests.** Bodies are JSON. A signed caller sends an RFC 9421 `Signature` and
`Signature-Input` by its SSH key (R-BTN-13), or its API key as `Authorization: Bearer`
(R-BTN-159); the principal table and who may hold which kind of key are §12's. A runner adds
`X-Runner-Secret` to every call after its first heartbeat (R-BTN-14), and every runner call
updates its `last_seen_at`. A destructive action takes `confirm: true` in its body, else
`confirm-required` (§12.2). The CLI command that calls each route is R-BTN-127's. Any route may
answer `rate-limited` or `quota` (R-BTN-135). Every request carries `Baton-Client` and every
response `Baton-Client-Versions` (R-BTN-197) and `Dibber-Client-Versions`; a coordinator
command's request also carries `Dibber-Client` (R-BTN-376; CLI forwarding not built, B-630).

**Operator route compatibility.** The role-prefixed routes for messages, overrides, resync,
scope resolution and retry batches below keep their original callers through the B-567
transition. New clients use the shared routes. Retire the copies when R-BTN-197's `min`
requires a release that uses the shared routes.

**Arena routes.** Every `/v1/repositories[/…]` route below is also served as `/v1/arenas[/…]`,
and every `repository` in a response is also named `arena` (R-BTN-371); the rows write the old
prefix.

**Routes a session shares with the keys.** A route whose callers include a key's role also
answers a session of that role (R-BTN-155), on its key's scope — an administrator's on every live
arena — with the entry, query and JSON the key gets (R-BTN-179), R-BTN-186's key-only acts
and the routes R-BTN-179 keeps to a key (`GET /v1/admin/state`) excepted. When a request is a
session's is R-BTN-155's. On these reads an arena the caller cannot read —
unowned, ungranted, unregistered or retired — answers `forbidden` for every principal; an
entity id absent from a readable arena answers `not-found`. Each such `GET` answers a
strong `ETag` over R-BTN-196's state version, the caller, the route and its query — and a
coarse clock bucket where the answer shows what the clock decides — built after the caller is
authorized and before the read runs; a matching `If-None-Match` answers `304` with no body.
A new list read pages by `?cursor=` in and `next_cursor` out (absent on the last page), 100
items a page unless its row says otherwise; the cursor is opaque and bound to the caller, the
route and the other query parameters, and one from another caller, route or filter, or a
tampered one, is `invalid-params`. A new read answers `{<items>: [...], next_cursor?,
counts?}`, timestamps as epoch milliseconds, its filters as query parameters, an unknown one
`invalid-params`. The history, blocked tickets and conditions reads also accept their legacy paging
positions until the R-BTN-197 cutover.

**Read windows.** Window reads take `since` and `until` as RFC 3339 instants, with a timezone
offset and seconds, represented in epoch milliseconds internally (no leap seconds). `until`
defaults to server time; a default lookback is measured from `until`. Legacy input forms remain
accepted during the R-BTN-197 transition.

**Runner history fields.** The arena runner reads and the `runners` section of
`GET /v1/admin/state` give every alive runner in their roster its latest `transcript_url`
and `last_report` when present. Both fields are `null` for runners not alive under R-BTN-3.
The history lookups follow R-BTN-87's runner history read budget. This does not limit the
roster or change retention.

**Inbox fields (§11.4).** `repo.needs-you` includes R-BTN-163's optional `waiting`
on posted decisions too. An open `baton.retries` or `baton.contract` entry in that
read or `condition.show` can carry `retry_context`: `next_leg`, `held`, current
hold `reason`, and where recorded `eligible_at` (earliest automatic retry time
under R-BTN-122, subject to eligibility) or `automatic_retry_used`. `end_detail`
and `message` come only from the same ticket's claim identified by the matching
hold event and its release. Missing evidence leaves the fields absent.

**Errors** are `{ok: false, code, message}`, with these codes. A code with no rule is described
here; every other cause is its rule's.

Claim, advance, heartbeat, next and end errors also carry [§6.6's refusal envelope](06-prerequisites-blocks-advice.md#sec-6-6),
as do nested preferred-ticket refusals and structured heartbeat refusals. The heartbeat keeps
`reports_refused` as indices and the dropped-session strings for old clients; their envelopes
are in `report_refusals: [{index, …}]`, `session_url_refusal` and `session_join_refusal`.

| Code | Status and fields | Rule |
|---|---|---|
| `unauthenticated` | | no valid credential, or a bearer on a route its kind never reaches (§12.1) |
| `client-too-old` | 426; `client`, `min`, `recommended` | R-BTN-197 |
| `dibber-too-old` | 426; `dibber`, `min`, `recommended` | R-BTN-376 |
| `forbidden` | | a valid credential without the power (§12) |
| `not-found` | | no such route; an arena absent from an ordinary lookup (R-BTN-47); an unknown or used sign-in token (R-BTN-155) |
| `invalid-params` | | a body or query that fails validation |
| `invalid-prerequisite` | | R-BTN-126 |
| `confirm-required` | | §12.2 |
| `conflict` | | R-BTN-57, R-BTN-58, R-BTN-138, R-BTN-88, R-BTN-19, R-BTN-188 |
| `rate-limited` | `retry_after_s` | R-BTN-135 |
| `quota` | | R-BTN-135, R-BTN-149, R-BTN-160 |
| `too-large` | | R-BTN-73, R-BTN-149 |
| `session-taken`, `runner-reaped` | | §8 |
| `not-eligible` | `rule`, `rule_code` (`max-claims` for R-BTN-4's limit and R-BTN-372's ceiling; `not-selected` for an `advance` into a leg neither queued nor the verdict's `run`, R-BTN-63); a runner's `max-claims` refusal adds `limits` (each ceiling it is past, `concurrency` or `key-ceiling`; a count by ceiling counts a refusal past both under each; not built, B-582), `held` and `concurrency` (the runner's), and `key_held` and `max_claims` (its key's; every arena counted and the key's own ceiling from B-580, the claiming arena's grant's before); an `output-invalid` refusal for an unknown `std:` output schema adds `unsupported: "<id>"` (see §9.4) | §6.6, R-BTN-4, R-BTN-63 |
| `stale-selection`, `not-open`, `duplicate`, `lease-lost` | | a verdict refused (R-BTN-205); `not-open` also a claim naming a join request not open for its leg (R-BTN-374) |
| `blocked` | | R-BTN-75 |
| `backing-off` | `until` | R-BTN-122 |
| `runner-backing-off` | `until` | R-BTN-122 |
| `barred-tag` | | R-BTN-60, R-BTN-67 |
| `stale-skills` | | R-BTN-65 |
| `no-eligible-ticket` | | §9.1 |
| `not-holder`, `claim-ended` | | §9 |
| `head-moved` | | R-BTN-11 |
| `stale-observation`, `sync-busy` | | R-BTN-62, R-BTN-150 |
| `snapshot-rejected` | | R-BTN-11, §4.4 |
| `frozen` | | R-BTN-88 |
| `sealed` | 503, retryable | R-BTN-88 |
| `unavailable` | 503, retryable | a CI key set the forge could not serve |
| `floor-violated` | | R-BTN-189 |
| `unsatisfiable-approvers` | | R-BTN-188 |

**Callers.**

- *machine*: a machine key with its runner secret. *machine alone*: a machine key with no
  runner secret. *holder*: the claim's runner.
- *reader*: a key granted on the arena, an owner of it, a member of it (R-BTN-204), or an
  administrator.
- *owner*: an owner key of `{repository}`. Which owner actions need an approver on the
  policy's `approvers` list, and which a delegated key may call, are R-BTN-188's and
  R-BTN-186's; a row does not repeat them.
- *admin*: a key in the administrator set. R-BTN-188 says which administrator writes an
  arena's policy closes.
- *session*: a dashboard session (R-BTN-155) of any role, same-origin JSON (R-BTN-16), unless
  the row narrows it — `session (administrator)`, `session (administrator, owner)`; on a key's
  route a session of each role the row's key callers name is a caller as well (above).
- *sync*: the arena's sync credential — a sync key, a CI identity token, or a machine key
  naming `?repository=` (R-BTN-93, R-BTN-102).
- *probe*: a probe key.

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| **Runner** | | | | |
| `POST /v1/runner/heartbeat` | machine | §8's heartbeat body, with `hostname`, `session_name`, `last_activity_at?` and `reports?: [{claim_id?, repository?, key?, payload}]` (exactly one of `claim_id` and `repository` per entry) | §8's heartbeat response, with `runner_id`, `incarnation`, `lease_timeout_s` and `grant: {capabilities[]}`; `reports_refused?` lists refused report indices | R-BTN-3, R-BTN-9, R-BTN-14 |
| `POST /v1/runner/claim` | machine | `{request_id, ticket_id?, prefer?: [{ticket_id, leg?}], legs?, rationale?}` | §9.1's claim response. `version` is `''` when the source posts none; `course_id` and `course_version` are `null` for a claim with no course | §9.1, R-BTN-4, R-BTN-45, R-BTN-100, R-BTN-106, R-BTN-143 |
| `POST /v1/runner/claims/{id}/advance` | holder | [§9.1's built advance request](09-claims.md#sec-9-1), with `course?` (opaque JSON), `outputs?: [{name, schema, uri?, digest?, value?}]`, `scope_exceeded?: {actions: [{kind, target, ref?}], dropped?}` and `local_order?: {by, ran_at}`. No selector verdict is used. | `{ok, station, session_url_dropped?}`; when starting a run, also `next`, `run_id`, `seq` (within the claim), `run` (within the ticket and leg, R-BTN-63), and `inputs: [{name, schema, uri?, digest?, value?, from_leg, from_run, leg_version, course_version}]` (R-BTN-82). No selector handout or advice flags. | §9.1, R-BTN-63, R-BTN-64, R-BTN-82, R-BTN-84, R-BTN-106, R-BTN-108, R-BTN-113, R-BTN-116, R-BTN-197, R-BTN-202, §12.9 |
| `POST /v1/runner/claims/{id}/end` | holder | §9.4's end body, with `prerequisite?: {kind: "capability", ref}` (R-BTN-126); `local_order?` (R-BTN-202) | `{ok: true}`, or refused as R-BTN-205's verdict refusals say | §9.4, R-BTN-83, R-BTN-86, R-BTN-126, R-BTN-197, R-BTN-202, R-BTN-205 |
| `POST /v1/runner/claims/{id}/reselect` | holder | `{}` | a new handout `{ctx, answers, ctx_digest}` for the claim's last arrival, voiding the earlier one | R-BTN-63, R-BTN-205 |
| `POST /v1/runner/selections` | machine | `{request_id}` | a selection want offered to the caller: `{want_id, ticket_id, course_id, course_version, snapshot_sha, ctx, ctx_digest, lease_until}`, or `204` with none | R-BTN-205 |
| `POST /v1/runner/selections/{want}` | machine (the want's lessee) | `{ctx_digest, verdict}` | `{ok, queued?}`, or refused `stale-selection`, `not-open`, `duplicate` or `lease-lost` | R-BTN-205 |
| `POST /v1/runner/claims/{id}/conditions` | holder | `{type, disposition, restarts?, default?, severity?, url?, operation_id?}` | `{condition_id}`; `invalid-params` for `baton` or `baton.*` | R-BTN-160 |
| `POST /v1/runner/claims/{id}/receipts/advance` | holder | Original advance including its optional UUID `operation_id` (required for lookup) | Original committed answer only | R-BTN-72 |
| `POST /v1/runner/claims/{id}/receipts/conditions` | holder | Original condition including `operation_id` | Original committed answer only | R-BTN-160 |
| `POST /v1/runner/messages/{id}/ack` | machine | `{reply?: {text}}` | `{ok: true}` | §6 |
| `POST /v1/runner/activities` | machine | `{activities: [{id, claim_id, parent_id?, kind, seq?, label?, source, started_at, ended_at?, outcome?, detail?}]}` | `{ok, refused: [{id, code}]}` | §9 |
| `POST /v1/runner/readings` | machine | `{readings: [{instance, kind: "state" \| "measure", available?, until?, valid_for_s?, detail?}]}` | `{ok, refused: [{instance, code}]}` | R-BTN-76, R-BTN-101, R-BTN-151 |
| `GET /v1/runner/fleet` | machine alone | `?repository=`; `If-None-Match` | `{repository, claims[], reports[], board, bars[], course_data}`, `ETag`; `304` unchanged | R-BTN-99, R-BTN-152 |
| `GET /v1/runner/instances` | machine alone | `If-None-Match` | `{instances[], capabilities: [{capability, capacity, holders[]}]}`, `ETag`; `304` unchanged | R-BTN-99 |
| `GET /v1/runner/launch-candidates` | machine alone | `If-None-Match` | `{repositories: [{repository, candidates[]}]}`, `ETag`; `304` unchanged | R-BTN-99 |
| `GET /v1/runner/recommendations` | machine | `?limit=` (10), `?all=1` (≤ 500) | `{recommendations: [{ticket_id, station, legs, flags[], course, handoff_url?}], truncated?}` | R-BTN-45, R-BTN-61, R-BTN-99 |
| `GET /v1/runner/next` | machine | — | the first recommendation, or `no-eligible-ticket` | R-BTN-45 |
| `GET /v1/runner/tickets/{ticket}/holder` | machine, or machine alone | `?session_name=` with the runner secret, when the caller has them | `{held_by_other, fence_pending}` | R-BTN-7 |
| `GET /v1/runner/branch-holder` | machine, or machine alone; an owner or member key (R-BTN-372) | `?repo=<forge path>&branch=`, and `session_name` with the runner secret when the caller has them | `{tickets[], held_by_other, fence_pending}`, granted arenas' tickets only, or an owner or member key's own arenas'; a machine key alone counts every active claim as another's, a person's key its own session claims as its own, and its answer adds `held_by_you` (whether the person holds a live session claim on a ticket the branch maps to: a lapsed one holds none, so the fence refuses the next push) | R-BTN-7, R-BTN-141 |
| **Session claims** (R-BTN-372; an owner key until B-338 adds a member's) | | | | |
| `POST /v1/session/claims` | an owner key of the ticket's arena | `{request_id, ticket_id, leg?, lease_timeout_s?}` (900–86400, default 900) | the claim answer with `{claim_id, status, end_reason, station, leg, deadline_at, lease_timeout_s, lease_ends_at, messages[]}` and `brief: {ticket_id, title, path, course_id, leg, handoff_url, outputs: [{name, schema}], branch_pattern, scope, snapshot_sha}`; `lapsed_head` when the ticket's last claim lapsed; a retried `request_id` answers the same claim; `not-eligible` (`sessions`, `max-claims`, rule 3, …); `forbidden` for an administrator's, a runner's or a dashboard session's caller or a key owning no arena of the ticket | R-BTN-372, R-BTN-4 |
| `GET /v1/session/claims/{claim}` | the claim's person | — | the claim's state, as above, without renewing it | R-BTN-372 |
| `POST /v1/session/claims/{claim}/renew` | the claim's person | — | the claim's state and the messages it delivers; a delivered release ends the claim `released:requested` (`claim.renew`) | R-BTN-372, R-BTN-119 |
| `POST /v1/session/claims/{claim}/advance` | the claim's person | as `POST /v1/runner/claims/{claim}/advance` | that answer and `session` (the state); renewed first, `claim-ended` once a delivered release ended it | R-BTN-372 |
| `POST /v1/session/claims/{claim}/end` | the claim's person | as `POST /v1/runner/claims/{claim}/end` | that answer and `session`; as the advance | R-BTN-372 |
| `POST /v1/session/claims/{claim}/conditions` | the claim's person | as `POST /v1/runner/claims/{claim}/conditions` | `{ok, condition_id, disposition}`; as the advance | R-BTN-372, R-BTN-160 |
| **Arena reads** | | | | |
| `GET/HEAD /v1/repositories` | admin, owner, member, session | — | `{repositories: [{id, github, forge, web_base, default_branch, weight, courses: [{id, version}], head: {sha, received_at, observation} \| null, mode: "shadow" \| "cut-over", running, ready, needs_you, runners_alive, runners_total, discrepancies_7d, exclusive_goal: null}], session: {role} \| null, link_hosts[], session_hosts[], seed_owners?, server_time}`: the caller's arenas — every live one for an administrator, an owner or member key's own; `needs_you` is the open Inbox count ([§11.4](11-people.md#sec-11-4)), `runners_total` the runners of keys granted there; `seed_owners` for an administrator | R-BTN-179, R-BTN-58 |
| `GET/HEAD /v1/actions` | session, administrator, owner, runner (SSH signature or API key) | — | `{actions: [{id, summary, effect, http: {method, path, match?}, callers: [the caller's], input, ui?: {view: [screen id]}}], session: {role} \| null}`: the caller's entries in the built registry | R-BTN-129, R-BTN-159 |
| `GET/HEAD /v1/repositories/{repository}/courses` | reader | — | `{capability_types, courses: [{id, version, file, capability_types, roles, skill, min_runner_version, intake, queues: [{leg, depth, max_queue}], refused: {version, reason, violations[], snapshot_sha, refused_at} \| null}]}`: the arena's declaration last accepted, in force until a sync posts another (`null` until one was ever accepted; a `.baton/baton.json` that drops it does not clear it, B-642), each course's file as last accepted, and the newer version refused | R-BTN-69, R-BTN-79, R-BTN-121 |
| `GET/HEAD /v1/repositories/{repository}/courses/{course}` | reader | `?since=&until=` (24 hours unless given, 7 days back at most; `24h` and `7d` spans still accepted without `until`), `?summary=1`, `?cursor=` | `{course: {id, version, file, skill, min_runner_version}, refused, runners: {declaring, alive}, intake, entries?: [{leg, pending, paused[]}], deadlocks?: [{tickets[], stations[], recovery}], detection_incomplete?, legs: [{leg, from[], to[], slots_held, max_concurrency, queue: {depth, max_queue, over, intake, recovery?}, state: {ready, running, waiting, backing_off, held?, blocked: [{kind, found: before \| during, count, tickets[]}], at: {<station>: {ready, running?, waiting, backing_off, held?, blocked}}}, window: {started, finished, abandoned, wait_p50_s, run_p50_s, fail_rate} \| null, runs[]}], stations: [{station, start, end, resting, claimed, arrived_today, occupancy?, high_watermark?, low_watermark?, paused?}], counts: {tickets}, window: {since, until}, stats, off_graph, tickets: [{ticket_id, title, station, path, claim_legs, waits_for, handoff, blocks, backing_off_until, next_leg, source, parent, children}], next_cursor?}`: the counts are over every ticket of the course, the tickets 100 a page by station in the file's order then the board's; `?summary=1` leaves out the tickets and the runs but keeps `state.at` and the R-BTN-79 diagnostics; a course the registry does not hold is `not-found`. `state.at` splits each count by the ticket's station, omitting stations with no counts. Station `running` counts active runs on this leg and is omitted at zero. At each station `blocked` sums that station's contributions to the `state.blocked` groups (one per ticket per `kind` and `found`), including blocks found during a run. An over-limit leg includes `recovery: {notice, held, stalled, groups: [{reason, count, oldest, examples?}], stalled_runs?, investigation?}`. Only full reads include examples (50 per reason, open decisions first then age), stalled runs (first 50) and optional administrator advice. A current first full page adds `metrics` with `stalled`, five priority `decisions` and `decision_count` for suspending conditions, five priority `questions` and `question_count` for person legs, `capacity: {live, sampled, groups: [{leg, tickets[], sessions[]}]}` (up to 64 visible sessions, 50 ready tickets and 256 pairs), `flows` (up to five queues, 24 UTC hours including the current hour, unknown values null, five most frequent recorded next legs), and up to three recent groups of retry or park `interventions` (seven days, newest 100 answers, `truncated` if more). Live runs include `runner_activity_at` and `stalled` | R-BTN-69, R-BTN-79, R-BTN-83, R-BTN-126, R-BTN-128 |
| `GET/HEAD /v1/repositories/{repository}/runners` | reader | — | `{restart_needed, keys_notice? (administrator only), runners: [{runner_id, hostname, session_name, alive, last_seen_at, last_activity_at, reaped_at, harness, kind, isolation, client_version, protocol_capabilities, missing_protocol, capabilities: [{capability, declared}], granted \| null, tags, courses, lease_timeout_s, concurrency, credential: {kind, granted, role, domain}, key: {max_claims, held_here, held_elsewhere}, last_report, transcript_url, claim, claims[], busy_elsewhere, reaped_claim}], not_built}`: `concurrency` (the declared value, R-BTN-375) and `key` are not built (B-582): `key` gives the runner key's ceiling and the active claims all its runners hold in this arena and, to the arena's owners and administrators only (null to others), in all others as one count, never naming another arena (R-BTN-4); every runner whose key holds a live grant on the arena, and a seed or bearer key's runner declaring one of its courses, by hostname then session name; `claim` is `{claim_id, ticket_id, station, leg, run_id, claimed_at, lease_ends_at, deadline_at, attempt, max_runs, next_backoff_until, session_url, session_link, session_join, log_dir, activity}`; a constant number of statements whatever the rows; the executor's fields are not served until R-BTN-107's declaration is stored | R-BTN-3, R-BTN-4, R-BTN-146, R-BTN-174, R-BTN-113 |
| `GET/HEAD /v1/repositories/{repository}/queue-health` | reader | — | `{repository, legs: [{ticket_id, leg, queued_since, queued_ms, codes: [{code, count}], protocol_blocks?}], live_runners, by_runner: [{runner, refusals: [{ticket_id, leg, code, count}]}]}`. Runner references are `{runner_id, hostname, session_name, alive}`; an anonymous group (`runner: null`) combines counts from runners no longer visible here. Refusal counts catch up at each alarm. | R-BTN-79, R-BTN-163 |
| `GET/HEAD /v1/repositories/{repository}/runners/{runner}` | reader | `?since=&until=` (as the course read's) | `{runner: <the list's row> + {profile}, attempts: [{run, claim_id, runner_id, run_id, started_at, ended_at, end, detail}], window: {since, until, claims: [{claim_id, ticket_id, leg, started_at, ended_at, end: running \| released \| silent \| reaped \| done \| suspended, end_reason, detail, session_url, session_link, log_dir, runs[], activities: [{id, parent_id, kind, label, source, started_at, ended_at, outcome, detail}]}]}, not_built}`; `{runner}` is the integer runner id; a runner with no grant on the arena is `not-found` | R-BTN-3, R-BTN-146, R-BTN-113 |
| `GET/HEAD /v1/repositories/{repository}/schemas` | reader | `?ids=<schema id>,…` (at most 50) | `{schemas: {<id>: <schema>}}` from the `std:` library and the arena's course schemas, each with its `x-baton-view`; an id not held is absent | R-BTN-108, R-BTN-112 |
| `GET/HEAD /v1/repositories/{repository}/tickets` | reader | `?state=` (a state word, or the tab `blocked` or `closed-today`), `?q=` (a substring of id or title), `?cursor=` | `{tickets: [{ticket_id, title, course, requires[], requires_unmet[], tags[], order, parent, expedite, rank, inherited? (R-BTN-370, as in the ticket read), position: {station, path_len, next_leg} \| null, state, closed, reasons[], detail, eligible_runners?: [{runner_id, hostname, session_name}], failed_rule?}], next_cursor?, counts: {<state>: n, total}, matched, server_time}`: every live ticket under its one state word by §11.4's precedence, ready ones first in the board's order, then by precedence and id, then confirmed Baton closures without a live source row and source closures from the last 24 hours. `closed` is true only for a recorded closure, not for a display state of `closed`; `closed-today` excludes recorded closures older than 24 hours; `detail` is the state's own and includes the running leg's `session_url`, `session_link` and `session_join` on a running row; `counts` ignore the filters; 100 a page | R-BTN-61, R-BTN-83, R-BTN-75, R-BTN-113 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}` | reader | — | `{ticket_id, repository, course_id, title, path, requires[], operator_only, expedite, rank, snapshot_sha, implied_station: string \| null (advisory; R-BTN-39), station: {station, path[], next_leg, to_end, handoff_url?} \| null, verdict?: {kind, leg?, host?, until?, on?, because, course_version, key_id, at} \| null, last_written_by?}`, and with it the ticket's row of the list read (`course`, `tags`, `order`, `requires_unmet`, `position` with `next_source`, `state`, `closed`, `reasons`, `detail`, `eligible_runners?`, `failed_rule?`), `capacity?` (visible runner checks when no session qualifies for a ready ticket), `claim: {claim_id, runner_id, hostname, session_name, leg, run_id, claimed_at, lease_ends_at, deadline_at, attempt, max_runs, next_backoff_until, session_url, session_link, session_join, log_dir, alive, stalled} \| null`, `attempts[]`, `overrides: {expedite, hold: {set_by, reason, since} \| null}`, `conditions: [{condition_id, type, severity, leg, restarts[]}]`, `decisions` (as needs-you lists them, this ticket's), `scope: [{id, kind, target, ref, at}]`, `fence: {claim_id, runner_id, hostname, since} \| null`, `parent`, `children[]`, `resume`, `web_url`, `allowed: [<action id>]`, `evidence: [{ref, kind, found_at, weighed_at}]` (R-BTN-39), `waits_on: {count, ids}` (its direct waits, up to 50 ids), `waiting: {count, ids, truncated?}` (the tickets that wait on it, directly or through a chain, up to 50 ids), `stuck_on: [ticket_id]` (R-BTN-163's nearest stuck ends, up to 50), `inherited?: {expedite?: ticket_id, rank?: {rank, from: ticket_id}}` (R-BTN-370) and `server_time` | R-BTN-194, R-BTN-24, R-BTN-92, R-BTN-370 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}/blocks` | reader | `?runner=me` | `{blocked, blocks: [{kind, leg?, ref, since, until?, why?}], other: [{kind, detail}]}` | R-BTN-75 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}/prerequisites` | reader | `?leg=` (default the queued leg), `?runner=me` | `{leg, ready, prerequisites: [{kind, ref, met, why, since?, until?, station?}], other: [{kind, detail}]}`; `kind` `station` first when a leg is named | R-BTN-120, R-BTN-75 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}/history` | reader | `?cursor=` or legacy `?before=<id>`, with `?limit=` (≤ 200); optional `?stream=overrides`, any other value is `invalid-params` | `{rows: [{id, at, kind, claim_id?, leg?, run?, run_id?, reached?, next_leg?, snapshot_sha?, course_version?, leg_version?, detail, inputs?, rationale?}], next_cursor?, next_before?, resume?}`; `resume` is `{end_reason, ended_at, branches, prs}` over the ended claims, null when no claim ever ended. With `stream=overrides`, `rows` are `{id, at, kind: "override", actor, claim_id, detail}` (nullable `claim_id` and `detail`), newest event sequence first. The row ids and paging positions for this stream are event sequence numbers, not course history ids. | R-BTN-24, R-BTN-81, R-BTN-84 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}/children` | reader | — | `{children: [{ticket_id, station, blocked, closed?}]}` | R-BTN-86 |
| `GET/HEAD /v1/repositories/{repository}/tickets/{ticket}/legs/{leg}/runs` | owner, member, admin | — | `{runs: [{run, run_id, claim, runner, started_at, ready_at?, ended_at?, end?, session_url, session_link, log_dir?, transcripts: [{repo, path, pushed_at}]}]}` | R-BTN-128, R-BTN-144 |
| `GET/HEAD /v1/repositories/{repository}/blocked` | reader | `?on=<kind>:<ref or *>&transitive=1?`, `?cursor=` (empty on the first filtered page) | `{tickets: [{ticket_id, blocks}]}`; with no `on`, blocked tickets grouped by kind and `ref`, 100 a page; with `on`, paging is opt-in. `next_cursor` continues either list | R-BTN-75, R-BTN-79 |
| `GET/HEAD /v1/repositories/{repository}/conditions` | reader | `?open=1`, `?person=1`, `?type=<prefix>`, `?ticket=`, `?cursor=` | `{conditions: [{condition_id, ticket?, leg?, type, disposition, restarts, default?, severity, url?, session_link?, detail?, resolve_url, raised_at, closed_at?, waiting? (R-BTN-163), outcome?}], questions?: [{ticket, leg, asks, options: [{id, reached, label?, recommended?}], queued_at, question_id?, source?, text?: {finding?, question}, url?, severity?, posted_at?}], next_cursor?, cursor}`, 100 a page; `questions`, the queued person legs, only with `person=1` | R-BTN-116, R-BTN-163, R-BTN-113 |
| `GET/HEAD /v1/repositories/{repository}/conditions/{condition}` | reader | — | `{condition_id, repository, ticket_id, leg, run_id, claim_id, type, disposition, severity, url, session_link?, restarts, default, raised_at, outcome, closed_at, closed_how, resolve_url, ticket: {ticket_id, title, course_id, station, next_leg} \| null, waiting?: {count, ids, truncated?}, unblocks: [ticket id], allowed: [action id], not_built}` (`condition.show`): `waiting` as on the list (R-BTN-163); `unblocks` retains direct `ticket` block references to the condition's ticket; `allowed` lists the caller's actions; `not-found` for another arena's id, as for none | R-BTN-160, R-BTN-163 |
| `GET/HEAD /v1/repositories/{repository}/needs-you` | reader | — | `{repository, conditions: [a condition, with outcome, resolve_url, allowed, waiting?], questions: [{ticket_id, leg, asks, title, question_id, source, text?: {finding?, question}, url, severity, options: [{id, reached, action, label?, recommended?}], expires_at?, answerable, why, human_only, waiting?}], decisions: [{ticket_id, title, decision_id, leg, asks, question, url, since, options: [{id, action, label?, recommended?, answerable}]}] (open sync-posted decisions; `answerable` is this caller's), diagnostics: {sync_late[], forge_secret_missing[]} (R-BTN-94), not_built, server_time}` (`repo.needs-you`): the arena's open conditions by severity then age, its queued person legs with whether the caller may answer, each on a stuck end with `waiting: {count, ids, truncated?}` (R-BTN-163) | R-BTN-116, R-BTN-163 |
| `GET/HEAD /v1/conditions/{condition}` | session | — | `{condition_id, repository, path}` (`condition.locate`), within the session's arenas; `not-found` otherwise. The front answers `GET /conditions/{id}` with `302` to `path` on it, and the shell otherwise | R-BTN-163, R-BTN-16 |
| `GET/HEAD /v1/repositories/{repository}/attestations` | reader | `?subject=<ticket>`, `?type=`, `?live=1`, `?cursor=` | `{attestations: [{id, type, subject: {ticket, head?, ref?, run?}, value, writer: {credential, class}, at, lapses_at, revoked_at, superseded_by?}], next_cursor?, writable_types: [type], writable_why, types, not_built}` (`attestation.list`), newest first, 100 a page. Stored work records have numeric ids for the revoke route. Applied person answers and projected R-BTN-203 arrivals and evidence have ticket-only subjects and `legacy:` ids that cannot be revoked. `live=1` excludes lapsed, revoked and superseded work records, including those invalidated by credential revocation. `writable_types` lists the types the caller may post under R-BTN-181, including person answers where admitted. | R-BTN-116, R-BTN-181, R-BTN-185 |
| `GET/HEAD /v1/repositories/{repository}/sync` | reader | `?since=&until=` (7 days unless given, 30 days back at most) | `{repository, head: {sha, parent_sha, received_at, ticket_count, observation, posted_by, source} \| null, observation: {last, last_handed_out, outstanding: {number, handed_out_at, age_s, void} \| null}, last_post: {at, sha, accepted, code?} \| null, diagnostics, dispatch: {sync_workflow, last_sync_dispatch_at, window: {last_dispatch_at, trailing_at} \| null, last_resync_request_at, last_refusal}, held: [{sha, parent_sha, head_sha, ticket_count, received_at, auto_accept_at, accepted_at, posted_by}], mode: {mode, cutover_at}, adoptions?, discrepancies: {since, until, by_kind, rows: [{id, ticket_id, claim_id, at, sub, baton, git, observation}], truncated}, allowed: [action id], not_built, server_time}` (`repo.sync`); `last_sync_dispatch_at` is the nullable `webhook_syncs` stamp, `window` the shared `webhook_dispatch` row's timestamps (R-BTN-94); `adoptions` for an administrator alone | R-BTN-11, R-BTN-28, R-BTN-62, R-BTN-85 |
| `GET/HEAD /v1/repositories/{repository}/board` | owner, member, a runner granted there, admin | — | `{repository, ready[] (each with `rank` and `inherited?` as the Tickets list's, R-BTN-370), external: [{id, title, project, station, source_status}], holders: [{ticket_id, worker_id, hostname, session_name, lease_ends_at, session_url, session_link}], granted_capabilities: string[] \| null, server_time}`; `holders` are the arena's live claims; sessions also receive `running_diagnostics` for pending fences and unacknowledged releases with their reap deadlines, plus pending adoptions for administrators | R-BTN-179, R-BTN-12 |
| `GET/HEAD /v1/repositories/{repository}/report/soak` | reader | `?since=&until=&max-idle-share=&max-stale-s=` (legacy `from`/`to`) | release soak | R-BTN-368 |
| `GET/HEAD /v1/repositories/{repository}/stats` | reader | `?since=&until=` | per station and leg, wait and run times; ends by reason and detail; suspensions; advice overridden; `off-graph` — aggregates and ids only | §5 |
| `GET/HEAD /v1/repositories/{repository}/policy` | reader | — | Unsigned `{repository, version, hash, policy, guarantees, floors, at, valid_until}`; `valid_until` equals `at` for CLI compatibility | R-BTN-188, R-BTN-189 |
| `POST /v1/repositories/{repository}/sequences/{kind}/next` | reader, or sync | `{floor?, for?, execution?, prefix?}`, or an empty body. `execution: "external"` requires a matching ticket prefix | `{kind, number, id?, execution?}`; `dibber-too-old` for a ticket kind below R-BTN-376's `min` | R-BTN-199, R-BTN-376 |
| **Shared operator writes (R-BTN-129)** | | | | |
| `POST /v1/runners/{runner}/messages` | administrator, owner, session (administrator, owner) | R-BTN-119's message body; `to_runner_id` must match the path | `{id}`; `forbidden` if the runner does not hold the ticket to stop in the caller's scope. An owner asking for status or wind-down must own every arena the runner is granted on or holds a claim in, with at least one live arena. | §6.9, §12.2, R-BTN-119 |
| `POST /v1/repositories/{repository}/tickets/{ticket}/overrides` | administrator, owner, session (administrator, owner) | `{expedite?, hold?, stop_holder?, confirm?}` or separately `{execution: "external", confirm: true}` or `{execution: "factory", reservation_id}` | `{ok: true, execution?, reservation_id?, handover_pending?}`; execution commands use this shared route only. A stale reservation or return during handover fails `conflict`. Ticket list and detail include `execution` for live tickets, with `detail.source_status`, `detail.reservation_id`, `detail.reserved_by` and `detail.handover_pending` for external work. | R-BTN-12 |
| `POST /v1/repositories/{repository}/resync` | administrator, owner, session (administrator, owner) | `{repository}`, matching the path | `{ok: true}` or `{ok: true, dispatched: false, reason: "forge-secret-missing"}`; same dispatch, throttle and validation as `repo.resync` | R-BTN-73, R-BTN-94 |
| `POST /v1/scope/{id}/resolve` | administrator, owner, session (administrator, owner) | `{}` | `{ok: true}`; `not-found` for no open finding in the caller's scope | §12.9 |
| `POST /v1/repositories/{repository}/resolve` | administrator, owner, administrator session | `{decision: 'baton.retries', answer: 'retry' or 'park', station?, since?, selection?, dry_run?, confirm?}` | `{ok, answer, dry_run, tickets: [{ticket_id, station, opened_at}]}`; applying requires confirmation for an administrator key or session, as on the compatibility routes. In place of station and since, `selection: {course, leg, notice, reraised, reason, tickets: [{ticket_id, condition_id}]}` selects 1–50 distinct tickets. Recheck the open queue notice id and recurrence, membership, automatic retry hold reason and open retry condition id together. On any mismatch return `conflict` without answering any decision | R-BTN-122, R-BTN-79 |
| **Owner** | | | | |
| `POST /v1/owner/{repository}/tickets/{ticket}/resolve` | owner | `{restart, condition_id?}`; `condition_id` required when the ticket has more than one open condition taking a restart | `{ok: true}`; `invalid-params` for a restart the condition does not offer | R-BTN-163 |
| `POST /v1/owner/{repository}/resolve` | owner | `{decision: 'baton.retries', answer: 'retry' or 'park', station?, since?, dry_run?}` | `{ok, answer, dry_run, tickets: [{ticket_id, station, opened_at}]}`; resolves the matching open retry conditions in one transaction, or lists them without writes for `dry_run`; `since` is an inclusive ISO 8601 UTC instant | R-BTN-127, R-BTN-122 |
| `POST /v1/ui/conditions/{condition}/resolve` | administrator session | `{restart}` | `{ok: true}` in one step; `invalid-params` for a restart the condition does not offer | R-BTN-163, R-BTN-155 |
| `POST /v1/ui/repositories/{repository}/courses/{course}/investigate` | administrator session | `{leg, notice, reraised, focus}`; focus is `priority`, `runner`, `retry` or `recurrence`. Use the queue notice id and generation, or `0` and `watched_since` for a detected incident without a warning. | `{created}`: refresh the private assessment without changing holds. The full course read carries `recovery.findings`, `trigger`, `watched_since` and `investigation` when available. A changed warning returns `invalid-params`, a concurrent request `conflict`, a cooldown `rate-limited`, a budget refusal `quota`, and an unavailable or unsupported assessment `unavailable`. A reported cooldown includes `retry_after_s` in seconds. | R-BTN-79, R-BTN-155 |
| `POST /v1/ui/tickets/{ticket}/decisions/{decision}/answer` | administrator session | `{answer}`; `{ticket}` is `<repository>:<id>` | `{ok: true}`: records the option of an open sync-posted decision and applies its grant or hold; `not-found` when the decision is not open, `invalid-params` for an option it does not offer, `forbidden` for one that neither grants runs nor holds the ticket (an owner key answers those) | R-BTN-163, R-BTN-155, R-BTN-57 |
| `POST /v1/ui/repositories/{repository}/resolve` | administrator session | same batch, `confirm: true` to apply | same result; the Conditions screen's grouped retry action, within the administrator's existing authority over holds | R-BTN-127, R-BTN-122 |
| `POST /v1/admin/repositories/{repository}/resolve` | administrator | same batch and confirmation as the dashboard | same result; key equivalent of the dashboard action | R-BTN-186 |
| `POST /v1/repositories/{repository}/attestations` | a policy-admitted key | `{type, subject, value, nonce, lapses_at?}` for work records; who may write a person's answer is R-BTN-181's | `{id}` | R-BTN-116, R-BTN-181, R-BTN-185, R-BTN-191, R-BTN-204 |
| `DELETE /v1/repositories/{repository}/attestations/{id}` | writer; a human-only key for a human record | `{confirm: true}` | `{ok: true}` | R-BTN-181, R-BTN-185 |
| `POST /v1/owner/{repository}/grants` | owner | `{public_key, hostname?, label?, capabilities?, add_capabilities?, remove_capabilities?, max_claims?, deliver_interactions?}`, `{replace: <old fingerprint>, public_key}` (replacement by `approvers`, R-BTN-58), or `{name, api_key: true, capabilities[], max_claims?}`; `max_claims` sets the key's ceiling (R-BTN-58; the grant's own until B-580) | `{ok, fingerprint, before, after, unconsented}` for a signed key request; the snapshots carry hostname, label, capabilities, max_claims (the key's ceiling; the grant's own until B-580) and deliver_interactions; `{ok, pending: true}` for session confirmation; `{api_key}` once for the second form; `conflict`; `forbidden` for a `max_claims` the caller may not set (B-580) | R-BTN-4, R-BTN-58, R-BTN-117, R-BTN-146, R-BTN-163 |
| `GET /v1/owner/{repository}/doctor` | owner | — | `{sync_age_s, webhook, broken_floors}`; sync age is null before the first post, webhook names a configured adapter or is null |
| `POST /v1/owner/{repository}/tokens` | `approvers` owner | `{role: "runner", capabilities?, ttl_s?, uses?, grant_ttl_s?, max_claims?}` (`max_claims` not built, B-580) | `{id, token}`, shown once | R-BTN-117 |
| `POST /v1/owner/{repository}/tokens/{id}/revoke` | `approvers` owner | `{confirm: true}` | `{ok: true}` | R-BTN-117 |
| `POST /v1/register` | `Authorization: Baton-Token <token>`; to re-key, the current key and `Baton-Registration-Token` | `{name, public_key}` or `{name, api_key: true}` | `{credential_id, grant, api_key?}`; `unauthenticated` for an unknown, spent, expired or revoked token; `conflict` for a bound name | R-BTN-117 |
| `POST /v1/owner/{repository}/grants/{fingerprint}/revoke` | owner | `{confirm: true}` | `{ok: true, unconsented}` | R-BTN-58 |
| `POST /v1/owner/{repository}/grants/{fingerprint}/confirm-migration` | owner | `{confirm: true}` | `{ok: true}`; closes the migrated grant's review without changing access | R-BTN-159 |
| `GET /v1/owner/{repository}/runner-credential-cutover` | owner | — | Legacy credential cutover inventory scoped to this arena | R-BTN-159 |
| `POST /v1/owner/{repository}/sync-keys` | signed owner key | `{public_key, role: sync}` | `{ok: true, fingerprint}`; `conflict` for a key already in use | R-BTN-93 |
| `POST /v1/owner/{repository}/sync-keys/{fingerprint}/revoke` | signed owner key | `{confirm: true}` | `{ok: true}`; `not-found` for no live key on this arena | R-BTN-93 |
| `POST /v1/owner/{repository}/dependency-consents` | owner key of the target arena | `{repository, confirm: true}` to give consent, or `{repository, withdraw: true}` to withdraw it; `repository` names the dependent arena | `{ok: true, repository, consent}`; `not-found` for a dependent arena that is not live | R-BTN-47, R-BTN-58 |
| `POST /v1/owner/{repository}/keys/{fingerprint}/ceiling` | owner, as R-BTN-58 says | `{max_claims}` | `{ok, fingerprint, before, after}`, each `{max_claims}`; `{ok, pending: true}` for session confirmation; `not-found`; `forbidden`; not built (B-580) | R-BTN-4, R-BTN-58 |
| `GET/HEAD /v1/owner/{repository}/grants` | owner, session (administrator, owner) | — | `{repository, owners: [{repository_id, fingerprint, kind: ssh \| api, human_only, added_by, added_at}], grants: [{credential_id, hostname, label, repository_id, capabilities, max_claims (the key's ceiling; the grant's own until B-580), deliver_interactions, granted_by, granted_at, other_repositories[]}], settings, bars: [{…, set_by}], sync_keys: [{fingerprint, role, added_by, added_at}], dependency_consents: [{repository, granted_by, granted_at}], members: [{fingerprint, kind: ssh \| api, answers[], added_by, added_at}], not_built: {<kind>: <the rule or ticket that builds it>}, server_time}`; a key is listed by its fingerprint, never its line | R-BTN-93, R-BTN-146, R-BTN-179 |
| `POST /v1/owner/{repository}/members` | owner | `{public_key, answers[]}` to add; `{fingerprint, answers[]}` to change; `{fingerprint, remove: true, confirm: true}` | `{ok: true}`; `conflict` for a key holding another role (§12.1); not built (B-338) | R-BTN-204 |
| `POST /v1/owner/{repository}/owners` | owner | `{public_key}` to add; `{fingerprint, remove: true, confirm: true}` to remove; either with optional `seed: true` | `{ok: true, unconsented}`, with `owner_keys[]` (the resulting live public key list) when `seed: true`; `conflict` | R-BTN-58, R-BTN-136 |
| `POST /v1/owner/{repository}/bars` | owner | `{course, tag, legs?, applies, starts_at?, ends_at?, release_holders?, reason}` | `{id}` | R-BTN-67 |
| `POST /v1/owner/{repository}/bars/{id}/lift` | owner | — | `{ok: true}` | R-BTN-67, R-BTN-186 |
| `PUT /v1/owner/{repository}/settings` | owner | any owner setting (§13.1) but those it marks *moves*, which are knobs of `PUT …/policy` (not built, B-560; built here today, `code_repos` as `[{path}]`) | `{ok: true}` | R-BTN-66, R-BTN-140, R-BTN-186 |
| `PUT /v1/owner/{repository}/policy` | owner | `{base_version, policy, dry_run?}` or `{base_version, preset, dry_run?}` (`dry_run` is boolean) | `{version, hash, changed[], guarantees}` or, with `dry_run: true`, `{changed[], guarantees, trust_cleared[], stops: {legs[], tickets[]}, not_evaluated[]}`; `conflict` when stale, `forbidden`, `floor-violated`, `invalid-params` for an unknown knob | R-BTN-188, R-BTN-189 |
| `GET/HEAD /v1/owner/{repository}/policy/log` | owner, session (administrator, owner) | `?after=<version>` | `{versions: [{version, hash, previous_hash, changed_by, approver, preset?, at, changed[]}]}` | R-BTN-188 |
| `POST /v1/human-keys` | a `human_only` key | `{public_key, signature, attestation?, proof?}`, `signature` the enrolling key's SSHSIG over the trimmed new public line in `baton-human-keys@1`; for hardware, `attestation: {attester, authenticator_data, client_data_hash, signature}` holds standard base64 of the P-256 attester point, raw CTAP authenticator data, SHA-256 client data hash and raw ES256 signature, and `proof` is the new key's base64 SSHSIG over that line in `baton-hardware-enrollment@1`; `{webauthn: {for_key, credential_id, public_key, attestation}}`, registering a security key for a person's key (R-BTN-185; not built, B-340); or `{fingerprint, revoke: true, confirm: true}` | `{ok: true}`; `conflict`; `unsatisfiable-approvers` | R-BTN-185, R-BTN-188 |
| `GET/HEAD /v1/leg-join/keys` | none | — | `{keys: [{kid, x}]}`: the public halves of the leg-join signing keys, `x` the 32 raw bytes in base64url; `{keys: []}` with none configured | R-BTN-113 |
| **Sync and forges** | | | | |
| `GET /v1/sync/head` | sync | — | `{sha, unconfirmed: [{claim_id, ticket_id, end_reason, ended_at_sha}]}` for the caller's arena; `sha` is null before its first accepted post | R-BTN-10, R-BTN-11, R-BTN-93 |
| `POST /v1/sync/dependencies` | sync | `{ids: [qualified ticket id]}` (at most 500) | `{dependencies: [{ticket, repository, local, done, withdrawn, closed, station, url}]}` under R-BTN-47's visibility rule | R-BTN-47, R-BTN-93 |
| `GET /v1/sync/wanted` | sync | — | `{wanted, since?, head_sha}` for the caller's arena; `head_sha` is null before the first post | R-BTN-94 |
| `GET /v1/sync/doctor` | sync | — | `{repository}` bound to the sync credential |
| `POST /v1/sync/want` | sync | — | `{ok: true}` | R-BTN-94 |
| `POST /v1/owner/{repository}/sync-want` | owner key | — | `{ok: true}` | R-BTN-94 |
| `POST /v1/sync/observation` | sync | an empty body, or `{release: <number>, failure?: "read-failed"}` | §4.3's observation; a release `{released: <number>}` | R-BTN-11, R-BTN-62, R-BTN-126, R-BTN-139, R-BTN-140, R-BTN-150, R-BTN-203 |
| `POST /v1/sync/board` | sync | the board post (§4), with `legs_landed?: {count, tickets}`, or a staged attestation fragment (§4.4) | `{ok: true}`; `{ok: true, staged}` for a fragment; `head-moved`; `snapshot-rejected` for a held `force` post | R-BTN-11, R-BTN-62, R-BTN-147, R-BTN-149, R-BTN-190 |
| `POST /v1/sync/roster` | signed plain-git service | signed `repository` query parameter and the arena's `std:roster@1` attestation envelope | `{ok: true}` | R-BTN-66, R-BTN-181 |
| `POST /v1/github/webhook` | the GitHub App, by `X-Hub-Signature-256` | a delivery | `204`; repeats and the sync's own events ignored | R-BTN-73 |
| `POST /v1/forges/{repository}/notify` | a GitLab, Gitea or GitHub repository notification, verified against `BATON_FORGE_SECRETS` | the notification | `204`; `too-large` over R-BTN-73's cap | R-BTN-95 |
| `POST /v1/probe/readings` | probe | `{readings: [{instance, kind, available?, until?, valid_for_s?, detail?}]}` | `{ok, refused: [{instance, code}]}` | R-BTN-101 |
| **Administrator** | | | | |
| `GET/HEAD /v1/admin/repositories` | admin, session (administrator) | `?retired=1` | `{repositories: [{id, github, forge, web_base, default_branch, weight, head, mode, courses, sync_keys: [{fingerprint, role}], ci_identity, forge_repo_id, retired_at}], seed_owners?: [repository id]}`; a row is `GET /v1/admin/state`'s arena row with the registry's fields beside it; retired rows only with `?retired=1` | R-BTN-47, R-BTN-58, R-BTN-179 |
| `GET/HEAD /v1/admin/capacities` | admin, session (administrator) | — | `{capacities: [{capability, capacity, set_by, set_at, held, holders: [{claim_id, ticket_id, runner_id}]}]}` | R-BTN-178 |
| `GET/HEAD /v1/admin/instances` | admin, session (administrator) | — | `{instances: [{name, repositories[], serves[], state, until, readings: [{source, writer, kind, available, until, observed_at, lapses_at, detail, stale}]}], server_time}`; readings newest first, `stale` once `lapses_at` has passed | R-BTN-76, R-BTN-99, R-BTN-101 |
| `GET/HEAD /v1/admin/resources` | admin, session (administrator) | — | `{resources: [{name, scope, detail_schema, instances[]}], probes: [{fingerprint, label, instances[], added_by}]}` | R-BTN-76, R-BTN-101 |
| `GET/HEAD /v1/admin/settings` | admin, session (administrator) | — | `{link_hosts[], session_hosts[], recommended_client, recommended_dibber}` | R-BTN-112, R-BTN-113, R-BTN-197, R-BTN-376 |
| `GET/HEAD /v1/admin/tenant` | admin, session (administrator) | — | `{envelope, figures: [{figure, value, envelope, ratio, over}], day: {day, requests, rows_written, limits}, live_claims, frozen_at, sealed_at, diagnostics: {keys, capacity[], stale_clients[], stale_dibber[], stale_skills_no_course[]}, not_built, server_time}`; `diagnostics` reports instance-wide warnings separately from Needs you; never conditional | R-BTN-2, R-BTN-87, R-BTN-88 |
| `GET/HEAD /v1/admin/sessions` | admin, session (administrator) | — | `{sessions: [{role, key_fingerprint, via, created_at, expires_at, current}], not_built, server_time}`: the live sessions, newest first, the caller's own `current`; `via` is `"access"` or `"link"`; never a session's id or its hash; never conditional | R-BTN-155 |
| `POST /v1/admin/repositories` | admin | register `{id, github, forge, remote, web_base?, ci_identity?, dispatch?, sync_keys?, default_branch, sync_workflow?, weight?, cut_over?, owner_keys[], forge_repo_id, forge_owner_id}`; change `{id, …, github?, forge_repo_id?, forge_owner_id?, sync_keys_add?, sync_keys_remove?, owner_keys_add?, former_paths_remove?, confirm?}` (never `forge`); `{id, retire: true, confirm: true}` | `{ok: true, unconsented}` for registration and changes, `{ok: true}` for retirement; `conflict` | R-BTN-47, R-BTN-92, R-BTN-93, R-BTN-138, R-BTN-188, R-BTN-28 |
| `POST /v1/admin/repositories/purge` | admin key (`admin.repo.purge`) | `{id, confirm: true}` | `{ok: true}`; `conflict`, `not-found`, `forbidden`, `confirm-required` | R-BTN-47, §12.2 |
| `POST /v1/admin/grants` | admin | the ordinary public-key grant form of `POST /v1/owner/{repository}/grants` plus `repository`; no `replace` or `api_key` | the signed public-key grant reply | R-BTN-57, R-BTN-58, R-BTN-146, R-BTN-188 |
| `POST /v1/admin/keys/{fingerprint}/revoke` | admin | `{confirm: true}` | `{ok: true, unconsented}`; `invalid-params` for an administrator's key | R-BTN-57 |
| `POST /v1/admin/keys/{fingerprint}/ceiling` | admin, as R-BTN-57 says | `{max_claims}` | as the owner's ceiling route; not built (B-580) | R-BTN-4, R-BTN-57, R-BTN-58 |
| `POST /v1/admin/probes` | admin | `{public_key, label}` | `{ok: true}` | R-BTN-101 |
| `POST /v1/admin/resources` | admin | `{name, scope, detail_schema}` | `{ok: true}` | R-BTN-76 |
| `POST /v1/admin/instances` | admin | `{name, serves[], repositories[]}`, re-posted to change | `{ok: true}` | R-BTN-76 |
| `POST /v1/admin/readings` | admin | a reading, as a probe's; or `{instance, clear: {source?}}` | `{ok: true}` | R-BTN-76, R-BTN-151 |
| `PUT /v1/admin/capacities` | admin | `{capability, capacity: <number> \| null}` | `{ok: true}` | R-BTN-178 |
| `PUT /v1/admin/settings` | admin | `{link_hosts?, session_hosts?, recommended_client?, recommended_dibber?}` | `{ok: true}` | R-BTN-112, R-BTN-113, R-BTN-197, R-BTN-376 |
| `POST /v1/admin/login-links` | admin | — | `{url}`, the one-time link | R-BTN-155 |
| `POST /v1/admin/freeze`, `…/unfreeze`, `…/seal` | admin | — | `{ok: true}`; seal `conflict` naming active or fence-pending claims | R-BTN-88 |
| `GET /v1/admin/state` | admin | — | the state in one request for a terminal, built by the functions the entity reads use (`stateView()`): `{server_time, repositories, ready, held, runners, running, timeline, limits, instance, needs_you: {conditions, questions}, diagnostics, blocked, discrepancies, resources, capacity}`; `runners` keeps every runner row, including the same build and protocol fields as the arena runner read (§11.4); a session's cookie does not open it | R-BTN-57, R-BTN-179, R-BTN-3 |
| `GET /v1/admin/doctor` | admin | — | `{settings, owners}`; settings are name-to-presence booleans, owners are active `{repository_id, fingerprint}` rows |
| `GET /v1/admin/runner-credential-cutover` | admin | — | `{collect_at, frozen_at, retired_at, credentials[]}`; non-secret observations, claims and rollout state | R-BTN-159 |
| `POST /v1/admin/runner-credential-cutover` | admin | `{action: freeze or finish, confirm: true}`, `{action: provision, legacy_id, hostname, public_key, confirm: true}`, or `{action: retire, legacy_id, repository?, confirm: true}` | Updated inventory, or `conflict` if a cutover gate has not been met | R-BTN-159 |
| `GET /v1/admin/export` | admin | `?with_history=1` | `baton.owner-state/v1` | R-BTN-88 |
| `POST /v1/admin/import` | admin | an export | `{ok: true}`; `conflict`, `invalid-params` | R-BTN-88, R-BTN-158 |
| **Dashboard** | | | | |
| `GET /v1/ui/session` | session, or the legacy Cloudflare Access caller under R-BTN-155 | — | `{ok: true}` for a live session or an accepted Access assertion; `unauthenticated` (401) for no valid credential, `forbidden` (403) if the Access fallback is attempted without Access configured or its verified email is not allowlisted, `unavailable` if the Access key set cannot be fetched | R-BTN-155, R-BTN-16 |
| `POST /v1/login` | none, or a verified Cloudflare Access assertion | `{token}` or `{access: true, key?}`, exactly one (else `invalid-params`); `key` a fingerprint from `choose` | `{ok: true, session_id, role}` and a new session cookie value, the browser's live sessions rebound to it; `{choose: [{fingerprint, role, repositories}]}` and no cookie where the assertion's email opens several keys and names none (per-role and per-tab sessions not built: B-76); else `unauthenticated` (with `reason` for Access; see R-BTN-155) or `unavailable`, and no cookie | R-BTN-155 |
| `POST /v1/ui/human-challenge` | session | `{action, params}` | `{challenge, expires_at}`: a WebAuthn challenge for that session, action and parameters, used once, valid two minutes; not built (B-340) | R-BTN-185 |
| `POST /v1/ui/logout` | session | `{}` or `{all: true}` | `{ok: true}`; the tab's own session ends (`ui.logout`), and the cookie is cleared when no session of the browser remains; `all` ends every session bound to the cookie and clears it (not built: B-76) | R-BTN-155 |
| `POST /v1/ui/messages` | session (administrator, owner) | `{to_runner_id, kind: "release" \| "status_request" \| "wind-down", payload}`; Stop is `{kind: "release", payload: {ticket_id, reason: "requested"}, confirm: true}` | `{id}`; `confirm-required` for a `release` without `confirm: true`; `forbidden` for a `release` whose ticket `to_runner_id` does not hold; any other kind `invalid-params` | §6, §12.2, R-BTN-119 |
| `POST /v1/admin/messages` | administrator | `{to_runner_id, kind: "release" \| "status_request" \| "wind-down", payload}`; Stop is `{kind: "release", payload: {ticket_id, reason: "requested"}, confirm: true}` | `{id}`; `confirm-required` for a `release` without `confirm: true`; `forbidden` for a `release` whose ticket `to_runner_id` does not hold; any other kind `invalid-params` | §6, §12.2, R-BTN-119 |
| `POST /v1/owner/{repository}/messages` | owner | `{to_runner_id, kind: "release" \| "status_request" \| "wind-down", payload}`; Stop is `{kind: "release", payload: {ticket_id, reason: "requested"}, confirm: true}` | `{id}`; `confirm-required` for a `release` without `confirm: true`; `forbidden` for a `release` whose ticket `to_runner_id` does not hold; any other kind `invalid-params` Stop names a ticket here; status and wind-down require ownership of every arena the runner is granted on or holds a claim in. | §6, §12.2, R-BTN-119 |
| `POST /v1/ui/overrides/{ticket}` | session (administrator, owner) | `{expedite}` or `{hold, stop_holder?, confirm?}` | `{ok: true}` | R-BTN-12 |
| `POST /v1/admin/overrides/{ticket}` | administrator | `{expedite}` or `{hold, stop_holder?, confirm?}` | `{ok: true}` | R-BTN-12 |
| `POST /v1/owner/{repository}/overrides/{ticket}` | owner | `{expedite}` or `{hold, stop_holder?, confirm?}` | `{ok: true}` The ticket must be in this arena. | R-BTN-12 |
| `POST /v1/owner/{repository}/tickets/{ticket}/needs/met` | person answer writer (R-BTN-120) | `{index, text}` | `{ok: true}` Acknowledges a current person need. | R-BTN-120 |
| `POST /v1/ui/board/accept` | session (administrator) | `{repository, sha}` | `{ok: true}` (`repo.accept-post`); `not-found` for no such held history | R-BTN-11 |
| `POST /v1/admin/board/accept` | administrator | `{repository, sha}` | `{ok: true}` (`repo.accept-post`); `not-found` for no such held history | R-BTN-11 |
| `POST /v1/ui/resync` | session (administrator, owner) | `{repository}` | `{ok: true}` or `{ok: true, dispatched: false, reason: "forge-secret-missing"}` (`repo.resync`): the config repository's sync workflow is dispatched (until B-559, then a sync want is recorded); `conflict` within 30 seconds of the last one or with no sync workflow registered; `invalid-params` for `force` or `sha` | R-BTN-73, R-BTN-94 |
| `POST /v1/admin/resync` | administrator | `{repository}` | `{ok: true}` or `{ok: true, dispatched: false, reason: "forge-secret-missing"}` (`repo.resync`): the config repository's sync workflow is dispatched (until B-559, then a sync want is recorded); `conflict` within 30 seconds of the last one or with no sync workflow registered; `invalid-params` for `force` or `sha` | R-BTN-73, R-BTN-94 |
| `POST /v1/owner/{repository}/resync` | owner | `{repository}` | `{ok: true}` or `{ok: true, dispatched: false, reason: "forge-secret-missing"}` (`repo.resync`): the config repository's sync workflow is dispatched (until B-559, then a sync want is recorded); `conflict` within 30 seconds of the last one or with no sync workflow registered; `invalid-params` for `force` or `sha` The body must name this arena. | R-BTN-73, R-BTN-94 |
| `POST /v1/ui/scope/{id}/resolve` | session (administrator, owner) | `{}` | `{ok: true}`; `not-found` for none open | §12.9 |
| `POST /v1/admin/scope/{id}/resolve` | administrator | `{}` | `{ok: true}`; `not-found` for none open | §12.9 |
| `POST /v1/owner/{repository}/scope/{id}/resolve` | owner | `{}` | `{ok: true}`; `not-found` for none open The finding must be in this arena. | §12.9 |
| `POST /v1/ui/claims/{id}/join` | session (administrator, owner), the running leg's link disclosed to it | `{}` | `{ok: true, url, join, mode: view \| steer, expires_at}` (`leg.join`): a join for the claim's running leg; `not-found` for no running leg the caller may read, `conflict` for a leg that reported no Spotter target, `unavailable` with no signing key | R-BTN-113, R-BTN-195 |
| `POST /v1/ui/claims/{id}/reap` | session (administrator) | `{confirm: true}` | `{ok: true}` | §9 |
| `POST /v1/admin/claims/{id}/reap` | administrator | `{confirm: true}` | `{ok: true}` | §9 |
| `POST /v1/ui/claims/{id}/fence-clear` | session (administrator) | `{confirm: true}` | `{ok: true}`; `conflict` when the claim's fence is not pending | R-BTN-19 |
| `POST /v1/admin/claims/{id}/fence-clear` | administrator | `{confirm: true}` | `{ok: true}`; `conflict` when the claim's fence is not pending | R-BTN-19 |
| `POST /v1/ui/claims/{id}/confirm`, `…/release` | session (an administrator's) | `{confirm: true}` | `{ok: true}`; `not-found` for a claim that is no unconfirmed completion. Each acts at once, as `…/reap` does: the confirmation code of R-BTN-155 is not built (B-76) | R-BTN-10 |
| `POST /v1/admin/claims/{id}/confirm`, `…/release` | administrator | `{confirm: true}` | `{ok: true}`; `not-found` for a claim that is no unconfirmed completion. Each acts at once, as `…/reap` does: the confirmation code of R-BTN-155 is not built (B-76) | R-BTN-10 |

On `course.show`, the first full page of an accepted course also carries
`station_waits: {observed_since, deliveries, routes[]}` (R-BTN-79) for the selected
window. `observed_since` starts queue coverage; null means none, even if runs exist.
`deliveries` counts course tickets closed as done. Each route gives `station`, `leg`,
`queued` and `ticket_ms` by `held`, `person`, `blocked`, `backing_off`, `ready` and
`waiting`, `ready_halves_ms` in chronological order, `arrivals`, `departures`,
`oldest_ms`, `peak_age_ms`, `completed_waits`, `median_ms`, `p90_ms`, `starts`, `repeat_starts`,
`running`, `abandoned` and `run_ms`. Missing ages and percentiles are null.

In visibility-changing replies, `unconsented` (R-BTN-47) is
`[{dependent, target, tickets: {count, ids}}]`, with each pair's distinct dependent ticket count
and up to 50 qualified dependent ticket ids. No newly unconsented pairs means an empty list.

**Legacy, removed with its code (R-BTN-193).** The cutover (§16, R-BTN-28) adds the routes
below, and: the code `not-cut-over`, a claim before the arena's cutover; `mode` in the
heartbeat response; `cut_over?` in an arena's registration; and a null `lease_ends_at` on a
legacy claim's `holders` entry.

| Route | Caller | Body or query | Response |
|---|---|---|---|
| `GET /v1/runner/mode` | machine | `?repository=` | `{mode: "shadow" \| "cut-over", cutover_at?}` |
| `GET /v1/runner/doctor` | runner credential | `?repository=` | `{hostname, capabilities}` for that credential and arena; no runner session needed | R-BTN-107 |
| `POST /v1/runner/adopt` | machine | `{ticket_id}` | `{pending: true}` until an administrator confirms this runner's request, then `{claim_id, nonce, station, path, next}`; `forbidden` once another runner's request is confirmed |
| `POST /v1/runner/shadow-report` | machine | `{transition: "claim" \| "set", ticket_id, status, nonce, at}` | `{ok}`, or a logged `shadow-conflict` |
| `POST /v1/ui/cutover` | session (administrator) | `{repository, confirm: true}` | `{ok: true}` |
| `POST /v1/admin/cutover` | administrator | same as the session route above | same as the session route above |
| `POST /v1/ui/adoptions/{ticket}/confirm` | session (administrator) | `{confirm: true}` | `{ok: true}` |
| `POST /v1/admin/adoptions/{ticket}/confirm` | administrator | same as the session route above | same as the session route above |

**Pending person and notification routes (not served).** B-483 builds forge sign-in and
person records; B-486 builds preferences, channels, verification and secrets; B-487 builds
the notifier due read, delivery path and test queue.

| Pending route | Caller | Input | Result | Rule |
|---|---|---|---|---|
| `GET /v1/needs-you` | notifier | `?due=1` | Due events, pending tests with request ids, and separate verification work; no cursor | R-BTN-209 (not built, B-487) |
| `GET /v1/login/forge/{host}` | public | sign-in request | provider redirect | R-BTN-155 |
| `GET /v1/login/forge/{host}/callback` | public | OAuth callback for that request | roleless tab session after verification | R-BTN-155 |
| `GET /v1/person` | person key or its session | — | own record | R-BTN-206 |
| `POST /v1/person/attach-codes` | person key or its session; eligible forge session or administrator for first-key mint | — | one-time code | R-BTN-206 |
| `POST /v1/person/keys` | new SSH key signing its redemption request | attach code | attachment | R-BTN-206 |
| `GET/PUT /v1/notify/preferences` | person SSH key | preferences on write | own preferences | R-BTN-207 |
| `GET/PUT/DELETE /v1/notify/channels/{channel}` | person SSH key | channel properties on write | own channel metadata or acknowledgement | R-BTN-207 |
| `POST /v1/notify/verifications` | notifier | person, repository, channel, channel revision, secret version if applicable, and code hash | verification record | R-BTN-207 |
| `POST /v1/notify/channels/{channel}/verify` | person SSH key | repository and code | verification acknowledgement for the named arena | R-BTN-207 |
| `POST /v1/notify/channels/{channel}/test` | person SSH key | repository | queued test request id | R-BTN-207, R-BTN-209 (B-487) |
| `DELETE /v1/repositories/{repository}/notification-tests/{request}` | current notifier for that arena | request id in path, no body | `204` acknowledging completion (including a no-op for an absent request in that arena) | R-BTN-209 (B-487) |
| `GET /v1/repositories/{repository}/secrets` | person SSH key | — | own secret metadata only | R-BTN-208 |
| `PUT/DELETE /v1/repositories/{repository}/secrets/{name}` | person SSH key | sealed upload on put | version metadata | R-BTN-208 |
| `GET /v1/repositories/{repository}/notifier-keys` | person eligible to seal there, notifier or owner | — | public SSH keys with the arena’s current notifier duty | R-BTN-208 |
| `GET/PUT /v1/repositories/{repository}/notification-secrets/{person}/{name}` | notifier | rewrap on write | ciphertext and metadata on read; acknowledgement on write | R-BTN-208 |

The existing `POST /v1/repositories/{repository}/attestations` gains the notifier and
sync or CI writers for the respective attestation types in R-BTN-181.
