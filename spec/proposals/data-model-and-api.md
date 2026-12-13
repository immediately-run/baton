---
title: "Proposal: tables and routes of designs not built"
description: "The tables, columns, routes and wire fields that BATON_SPEC §13 and §14 named for designs Baton does not build yet, grouped by design."
---
**Status:** scheduled — [B-8](../../tickets/archive/B-8.mdx), [B-25](../../tickets/B-25.mdx), [B-38](../../tickets/B-38.mdx), [B-61](../../tickets/B-61.mdx), [B-65](../../tickets/B-65.mdx), [B-73](../../tickets/B-73.mdx), [B-120](../../tickets/archive/B-120.mdx), [B-206](../../tickets/B-206.mdx)

Its rows move into BATON_SPEC §13 and §14 when built.

Nothing here binds Baton as built. [BATON_SPEC §13](../BATON_SPEC/13-data-model.md) holds the
tables of the schema and [§14](../BATON_SPEC/14-api.md) the routes Baton serves; their
conventions, error shape and caller words apply here. Each part below is one design and lists
only what §13 and §14 do not hold, a change to one of their rows written as a delta on it: when
the design is built, its rows move into §13 and §14 in the same pull request. Rule ids are
written `R-BTN-n (proposed)`.

## The action registry and MCP

Design: [the action registry and MCP](people-and-dashboard.md#1-the-action-registry) (B-25,
B-124); OAuth for MCP clients is [BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md) (B-73), whose
§12 tables and §13 routes join these.

Every route of §14 becomes a registry entry (R-BTN-129, proposed); the router, the CLI tree and
the MCP tools are generated from the registry, and `npm run check:actions` keeps the registry
and §14's table equal.

- Caller *delegated*: a delegated key, an MCP credential of driver `agent`, as `owner` within
  R-BTN-186 (R-BTN-130, proposed). An *owner*
  row admits one wherever the action's `delegated` value is `true` or `own`.
- An actor column also holds `mcp:<id>`, an MCP credential's immutable id, never its reusable name.
  `ticket_overrides.hold_reason` also holds `mcp:<name>`.
- `GET /v1/owner/{repository}/grants` also answers
  `mcp_keys: [{name, driver, transport, minted_by, actions, expires_at, last_used_at, client_host?,
  client_addr?}]`.
- `too-large` also covers R-BTN-130's oversize item.
- `GET /v1/actions` also answers a key, never an MCP credential, its own registry entries with their
  `input` schemas, without `ui`.

The tables `mcp_keys` and `mcp_tokens` are [BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md)
§12's.

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/owner/{repository}/mcp-keys`, `…/mcp-keys/{name}/revoke` | owner | `{name, actions, ttl}`; revoke `{confirm: true}` | the key once; `{ok: true}`; `invalid-params` for an id R-BTN-186 does not admit | R-BTN-130 |
| `POST /v1/mcp` | an MCP credential's token | JSON-RPC `initialize`, `ping`, `tools/list`, `tools/call`; the tools are the credential's ids (R-BTN-130) | streamable HTTP, JSON only; `GET` answers `405` | R-BTN-130, R-BTN-186 |

## Sign-in by code, owners' sessions and confirmed actions

Design: [sign-in, sessions and confirmed actions](people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)
(B-206).

Sessions, their roles and their repositories are §13's `dashboard_sessions` (R-BTN-155). A
sign-in code has no role: the binding key's role is the session's.

- A session's actions that R-BTN-155 (proposed) lists as confirmed answer `202 {confirm_code}`
  and run when the session's minting key confirms the code. In §14 these are
  `POST /v1/ui/claims/{id}/reap`, `…/fence-clear`, `…/confirm`, `…/release`, a forced
  `POST /v1/ui/resync`, and `hold: false` and `expedite` on `POST /v1/ui/overrides/{ticket}`.
- `POST /v1/ui/messages` answers an owner's session `forbidden` for a runner holding no claim of
  its repositories.
- `POST /v1/login` also takes `{}`, answering `{code}` and the pending cookie, then
  `{poll: true}`, answering `{pending: true}` until the code is bound and then the session
  cookie.
- `POST /v1/admin/login-links` also takes `{code, confirm?}`: without `confirm`,
  `{role, client_addr, age_s}`, binding nothing; with `confirm: true`, `{ok: true}`, bound.
  `POST /v1/owner/login-links`, below, is the same for an owner key.
- `not-found` also covers an unknown, expired or bound sign-in code.

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `login_codes` | `id` (of the pending sign-in `bps_<id>_<secret>`) | `pending_hash`, `code_hash`, `client_addr`, `key_fingerprint` (set when bound), `created_at`, `expires_at`, `bound_at`, `used_at` | R-BTN-155 (proposed) |
| `action_confirmations` | `code_hash` | `session_id`, `action`, `params` JSON, `created_at`, `expires_at`, `used_at` | A session's action awaiting confirmation by the session's minting key |

| Route | Caller | Body or query | Response |
|---|---|---|---|
| `POST /v1/owner/login-links` | an owner key of any repository | `{code, confirm?}` | as `POST /v1/admin/login-links` above |
| `POST /v1/admin/confirm`, `POST /v1/owner/confirm`, `POST /v1/member/confirm` (B-423) | the key that minted the session | `{code, dry_run?}` | performs the action; with `dry_run`, `{action, target}`; `not-found` for another session's code |
| `POST /v1/admin/sessions/revoke` | admin | `{all: true, confirm: true}` | `{ok: true}` |
| `POST /v1/owner/sessions/revoke` | an owner key | `{confirm: true}` | `{ok: true}`; ends every session the key minted |

## Calls and cancellation

Design: BATON_SPEC §7's proposal page (B-55), and the `cancel` leg
([courses, §3](courses.md#3-the-cancel-leg)).

- `events.kind` also holds `call-settled` and `superseded`, each also a `ticket_history` row
  ([conditions](conditions.md)).
- Cancellation (R-BTN-168, proposed): `claims.superseded_at`; `ticket_overrides.cancelling_at`
  (set by a cancellation, cleared at the close, never in `kept_json`); a ticket marked
  `cancelling` keeps its board rows until Baton closes it, and is counted in a queue;
  `POST /v1/ui/overrides/{ticket}` and `POST /v1/owner/{repository}/overrides/{ticket}` also
  take `{cancel: true, confirm: true}`.

## Timers

Design: timers on a leg (B-61).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `ticket_timers` | `(ticket_id, leg, kind)`; `kind` `stalled`\|`expires` | `repository_id`, `from_at`, `due_at`, `fired_at` | The instants Baton holds per leg; each fires once per `from_at`; renamed with their leg (R-BTN-64, R-BTN-116, R-BTN-167). Deleted with its ticket's board rows; `due_at` is one of the alarm's instants |

## The outbox

Design: the outbox and its deliverers (R-BTN-171, proposed; B-65), and the store's display
([tickets and sources](tickets-and-sources.md), §2).
Runners drain the outbox through the two routes below, never through a claim.

- `runners.delivers` JSON (`["git" | "source"]`, the last heartbeat's); the
  heartbeat body carries `delivers?`.
- `tickets.display_refresh` JSON `{arrival, delivered_observation?, unconfirmed, confirmed, noted}`
  (R-BTN-200, proposed): Baton's own record, no input of `row_hash`.
- `ticket_history.kind` also holds `outbox`.
- The alarm also reads `outbox.not_before`, and `outbox.queued_at` against R-BTN-171's lateness
  bounds (`baton.outbox-late`).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `outbox` | `(repository_id, id)`; `id` increasing per repository | `ticket_id` (the ticket to withdraw, show or note), `kind` (`withdraw`\|`source-show`\|`source-note`), `fields` JSON (identifiers only, and a `source-show`'s value; the deliverer renders the effect from them), `state` (`queued`\|`claimed`\|`delivered`\|`confirmed`\|`dropped`), `credential_id` (the deliverer while `claimed`), `attempts`, `not_before` (backoff, lease end, or deletion), `queued_at`, `delivered_ref` (a commit, or the store's own reference for a source entry), `confirmed_at`, `snapshots_since_delivered` | Every git write and ticket-store write Baton intends, delivered by runners (R-BTN-171, R-BTN-200) |

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/runner/outbox/claim` | machine, SSH-signed, on an accepted grant (a source entry only where the policy's `outbox.source` admits `runner`) | `{limit?}` (≤ 50) | `{entries: [{repository, id, kind, ticket, fields}]}` of the classes it declared, each leased 10 minutes; a ticket's entries of one class together, in `id` order | R-BTN-171 |
| `POST /v1/runner/outbox/{repository}/{id}` | the entry's claimer | `{state: "delivered", ref}` (recorded as its `std:effect@1` attestation, R-BTN-191) or `{state: "failed", reason: "transient" \| "refused"}` | `{ok: true}`; `forbidden` for another runner's entry | R-BTN-171 |

## The executor's run record and leg logs

Design: [the declaration and the run's record](checks-and-executors.md#26-the-declaration-and-the-runs-record)
(R-BTN-107, proposed) and [leg logs](checks-and-executors.md#10-leg-logs-r-btn-128-proposed).

- `claim_legs` gains `executor_digest`, `environment` and `instance`, each opaque, 1–256
  characters of printable ASCII.
- `POST /v1/runner/claims/{id}/advance` also takes `executor_digest?`, `environment?` and
  `instance?` on the advance that starts a run, and answers `leg_log?: {dir}`.
- `GET /v1/repositories/{repository}/tickets/{ticket}/legs/{leg}/runs` rows carry
  `executor_digest?`, `environment?` and `instance?`.

## Attestations, roles and fact legs

Design: BATON_SPEC §12.8's unbuilt parts (B-136, B-146, B-147).

- `ticket_blocks.kind` also holds `attestation`, its `binds` set from the requirement
  (R-BTN-181).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `attestations` | `id` | `repository_id`, `ticket_id`, `type`, `subject_json`, `value_json`, `writer_class`, `writer_key`, `nonce`, `lapses_at`, `at`, `revoked_at`, `superseded_by` | Typed facts legs require, authenticated by the request that posted them (R-BTN-181); never imported |

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `DELETE /v1/repositories/{repository}/attestations/{id}` | its writer; for a `human` type, a `human_only` key | `{confirm: true}` | `{ok: true}` | R-BTN-181, R-BTN-185 |
| `GET /v1/repositories/{repository}/fact-legs` | a runner whose grant carries the fact-reader duty ([security](security.md) §6) | — | `{tickets: [{ticket, station, path_len, leg, fact, waiting_since}]}` | R-BTN-192 |

## The doorbell

Design: the doorbell (R-BTN-91, proposed).

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `GET /v1/runner/push` | machine | `?session_name=`; WebSocket upgrade, authenticated as a heartbeat | `101`, then `{ring: [<kind>]}` frames and `pong`; a heartbeat refusal instead of the upgrade | R-BTN-91 |

## Grant acceptance

Design: R-BTN-146 (proposed). The heartbeat response carries `pending_grants[]`.

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/runner/grants/{repository}/accept`, `…/decline` | machine alone | — | `{ok}` | R-BTN-146 |

## Code-repository consents

Design: R-BTN-140's consent (proposed). `POST /v1/admin/repositories` also takes
`code_repo_consents_add?`.

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `code_repo_consents` | `(home_id, repo_id)` | `consented_by` (`owner:<fp>` of `repo_id`'s owner, or `admin:<fp>`), `consented_at` | A registered repository's consent to an arena's `code_repos` entry; written only by the route below or an administrator, never by the arena's settings |

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/owner/{repository}/code-repo-consents` | owner | `{repository: <arena listing it>, confirm: true}` or `{repository, withdraw: true}` | `{ok: true}` | R-BTN-140 |

## Session claims, operator work and join requests

The tables and routes of R-BTN-372 (B-328, B-331), R-BTN-373 (B-330) and R-BTN-374 (B-332).

- `claims` gains `holder` (`runner` \| `session`), `person` (the session claim's person: its
  key's fingerprint until the roster is built; NULL for a runner's), `lease_timeout_s` and
  `renewed_at` (a session claim's lease, R-BTN-372), and `join_request_id` (the request a
  runner's claim names, else NULL); `runner_id` is NULL on a session claim, and `request_id` is
  unique per `person` there.
- `messages` gains `to_claim_id`, which addresses a message to a session claim in place of
  `to_runner_id`; the message routes take either.
- A claim answer after a session claim's lapse carries `lapsed_head`, the head its last move
  reported (R-BTN-372).
- A runner's claim (§9.1) takes `join_request?`; a recommendation, a claim answer and a
  `launch-candidates` entry carry `join_request: {id} \| null` (R-BTN-374).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `join_requests` | `id`; at most one live row per ticket: `open`, `claimed` or `served` | `repository_id`, `ticket_id`, `leg`, `person` (the requesting session's), `state` (`open`\|`claimed`\|`served`\|`withdrawn`\|`expired`\|`ended`), `claim_id`, `requested_at`, `claimed_at`, `served_at`, `closed_at`, `closed_by` | Join requests, filter fields only (R-BTN-374, R-BTN-33) |

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/repositories/{repository}/session-claims` | owner, member, or a person's MCP credential carrying one | `{request_id, ticket_id, leg?, lease_timeout_s?}` | §9.1's claim response with `holder: "session"`, `branch` and the brief; refused as §6.6 refuses a session claim | R-BTN-372 |
| `POST /v1/repositories/{repository}/session-claims/{id}/renew` | the claim's person | `{}` | `{claim, messages[], lease_ends_at}` | R-BTN-372 |
| `POST /v1/repositories/{repository}/session-claims/{id}/advance`, `…/end`, `…/handoff`, `…/conditions` | the claim's person | as the runner routes' bodies | as the runner routes'; each renews the lease and carries `{claim, messages[]}` | R-BTN-372 |
| `GET/HEAD /v1/repositories/{repository}/operator-work` | owner, member, administrator, or a session or person's MCP credential carrying one | `?blocked=1` | `{legs: [{ticket_id, title, leg, station, ready_since, expedite, open_to: ["session" \| "request"], assignee?, join_request: {id, state} \| null}], blocked?: [... + {rule, rule_code}], mine: {session_claims: [{claim_id, ticket_id, leg}], join_requests: [{id, ticket_id, leg, state}]}}` | R-BTN-373 |
| `POST /v1/ui/repositories/{repository}/tickets/{ticket}/legs/{leg}/join-request` | session (administrator, owner), acting as `human` | `{}` | `{id, url}`; refused with the gate's refusal, `invalid-params` for a leg not queued or not an operator leg, `conflict` naming a live request | R-BTN-374 |
| `POST /v1/ui/join-requests/{id}/withdraw` | session: the requester's, or an owner's | `{}` | `{ok: true}` | R-BTN-374 |
| `GET/HEAD /v1/repositories/{repository}/join-requests/{id}` | reader | — | `{id, ticket_id, leg, person, state, claim: {claim_id, runner_id, hostname, session_link, session_join} \| null}`; `session_url` only as R-BTN-113 discloses it | R-BTN-374, R-BTN-113 |

## Sync wants, sync keys and Resync

Design: [tickets and sources](tickets-and-sources.md) (the source's writer, §1; renewal and the
lapse bar, §3; the founded head and the lagging fetch, §4; the forced Resync, §5), and R-BTN-94
and R-BTN-105's wants.

- `board_head` gains `observation_holder` and `observation_renewed_at` (§3), `behind_since`
  (§4; the alarm reads it for `baton.head-behind`), `reset_at` (§5: set by a forced Resync until
  the next accepted post) and `source_writes` (§1: the writer exports the last accepted post
  declared).
- `POST /v1/sync/observation` also takes `{renew?}`, and `behind?` and `unfounded?` beside
  `release`.
- `POST /v1/admin/resync`, and `POST /v1/ui/resync` from an administrator's session, also take
  `{force: true, sha, confirm: true}`: the head is reset to `sha` until the next accepted post
  (R-BTN-11, R-BTN-35).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `observation_lapses` | `(repository_id, number)` | `credential_id`, `at` | Observation numbers a credential let lapse (R-BTN-150) |

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/owner/{repository}/sync-keys`, `…/sync-keys/{fingerprint}/revoke` | owner | `{public_key, role: "sync" \| "mirror"}`; revoke `{confirm: true}` | `{ok: true}`; `conflict` | R-BTN-93 |

## Admission limits

Design: [admission limits within a tenant](multi-tenancy.md#admission-limits-within-a-tenant)
(R-BTN-149, proposed).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `write_budgets` | `(credential_id, repository_id, day)` | `writes` | Non-upkeep row writes per UTC day (R-BTN-149) |

## A control path changed outside a course

Design: [the `out-of-course` finding](security.md#12-a-control-path-changed-outside-a-course-129-proposed).

- `scope_findings.kind` also holds `out-of-course`: `ticket_id` NULL, `target` the head commit,
  one row per target, open or closed. `push_deliveries` is what the check reads.
- `events.kind` also holds `out-of-course`.
- `POST /v1/ui/scope/{id}/resolve` also answers `not-found` for an `out-of-course` finding not
  yet listed.

## Other reads and owner routes

Routes §14 named that Baton does not serve. The owner's route and adopt are B-38's and
[the owner's ticket adopt](ticket-adopt.md) (B-120); the others are the owner-key and reader
surfaces of actions the dashboard or the heartbeat serves today.

- `events.kind` also holds `history-adopted`, also a `ticket_history` row
  ([the owner's ticket adopt](ticket-adopt.md)).
- The claim response also carries `previous_attempts_total`, the count of earlier ended claims
  beside the newest ten listed in `previous_attempts`.

| Route | Caller | Body or query | Response | Rules |
|---|---|---|---|---|
| `POST /v1/owner/{repository}/tickets/{ticket}/route` | owner | `{leg}` or `{clear: true}` | `{ok: true}` | R-BTN-83 |
| `POST /v1/owner/{repository}/tickets/{ticket}/adopt` | owner, as R-BTN-186 and R-BTN-188 require | `{at?, next?, ran?: [<leg>], confirm: true}` | `{ok: true, before, after}`; `nothing-implied`, `off-graph` | R-BTN-39 |
| `POST /v1/owner/{repository}/tickets/{ticket}/release` | owner | `{reason: "requested", confirm: true}` | `{ok: true}` | R-BTN-119 |
| `POST /v1/owner/{repository}/bars/follow` | owner | `{course}` | `{ok: true}` | R-BTN-142 |

## Riders on §3: retirement's further steps and code-repository consent (R-BTN-47, R-BTN-140, proposed)

- **Retirement (R-BTN-47).** Each store that is not built adds its step to the transaction that
  retires a repository, with the ticket that builds it. Baton then also:
  - removes the repository from every owner session's reach, ending a session left with none
    (R-BTN-155);
  - revokes every MCP key on it, OAuth grants included, with their tokens, and every pending
    OAuth request and unredeemed code naming it (R-BTN-130);
  - exhausts its registration tokens; the credentials those tokens registered are not revoked
    (R-BTN-117);
  - drops its `queued`, `claimed` and `delivered` outbox entries, logging each; a deliverer's
    later report on one is ignored (R-BTN-171);
  - deletes its sync wants, its ticket timers and every consent row it gave or was given
    (R-BTN-94, R-BTN-167, R-BTN-140).
- **Consent (R-BTN-140).** A `code_repos` entry whose `{host, repo_id}` is a registered
  repository B of the tenant (a retired one's entry never has reach) needs B's consent, a
  `code_repo_consents` row judged by id at every use and never written by the listing repository
  A's settings: `POST /v1/owner/{B}/code-repo-consents {repository: A, confirm: true}` signed by
  B's owner, or an administrator's `code_repo_consents_add`; `withdraw: true` withdraws it.
  Without consent the entry has no reach and raises `baton.code-repo-unconsented`.
  `POST /v1/sync/observation` then hands the sync only consented entries.
