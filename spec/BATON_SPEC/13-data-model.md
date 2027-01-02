---
title: "13. Data model"
description: "One SQLite database per tenant, in the tenant's Durable Object (or the local host's file)."
---
## 13. Data model

One SQLite database per tenant, in the tenant's Durable Object (or the local host's file).
The numbered, append-only migrations in `src/migrations/` reach the schema, each new one's
number from R-BTN-199's sequence, and the object refuses to serve until every migration is
applied (§2). A cell here says what a table or column is and cites the rule that owns its
behaviour, bounds and defaults. The tables of designs not built yet are in
[the data model and API proposal](../proposals/data-model-and-api.md).

**Conventions.**

- Times are integer UTC epoch milliseconds (`*_at`, `since`, `until`, `not_before`, `due_at`).
- Columns marked JSON hold JSON text; flags are integers 0/1. Free text is validated on write
  (§12); opaque course blobs are size-capped and never read by core.
- `ticket_id` is always the qualified id `<repository>:<local id>`; `repository_id` is
  `repositories.id`; `credential_id` and `fingerprint` are a key's fingerprint (`SHA256:…` for an
  SSH key, `bak_<id>` for an API key); `runner_id` and `claim_id` are integers.
- An actor column (`set_by`, `added_by`, `granted_by`, `created_by`, `actor`) holds
  `admin:<fp>`, `owner:<fp>`, `member:<fp>`, `runner:<id>`, `runner:<fp>` (a runner key with no runner session
  behind the call), `sync`, `alarm` (or `alarm:<reason>`, e.g. `alarm:leg-timeout`) or `server`.
- When a ticket leaves the board (closed or dropped), exactly its board rows are deleted:
  `tickets`, `ticket_requires`, `ticket_dependents`, `ticket_stations`, `ticket_next_legs`,
  `ticket_bars`, `ticket_questions`, `leg_queue_members`, `ticket_blocks`, `person_needs_met`, and
  the rows derived from them. Its
  `ticket_overrides` row and `leg_attempts` move into `closed_tickets.kept_json` (R-BTN-12).
  Every other row naming it is kept (R-BTN-63, R-BTN-81).
- Nothing below holds an item body, note, exit criterion or PR list (R-BTN-33).
- A uniqueness a rule depends on is in its table's Key cell. Read-path indexes are the
  migrations'. A rebuild of `events` recreates every index on it.

### 13.1 Arenas, courses and tenant settings

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `repositories` | `id`. Unique among live rows: `(forge, forge_host, forge_repo_id)`, and the forge path | `github` (the forge path, case-insensitive; `~retired/<id>` on a retired row), `forge`, `remote`, `web_base`, `forge_host`, `forge_repo_id`, `forge_owner_id` (decimal strings), `forge_ids_seen` JSON (`{mismatch}`), `former_paths` JSON, `ci_identity` JSON, `dispatch` JSON (until B-559), `default_branch`, `sync_workflow`, `sync_wanted_at`, `sync_wanted_after`, `weight`, `retired_at`, and the owner settings below | An arena (R-BTN-47, R-BTN-92, R-BTN-93, R-BTN-94, R-BTN-138) |
| `code_repos` | `(repository_id, path)` | `forge`, `host`, `repo_id`, `owner_id`, `web_base`, `added_by`, `added_at` | An arena's code repository identities and link bases (R-BTN-92, R-BTN-138, R-BTN-140) |
| `courses` | `(repository_id, id)` | `version`, `course_json` (the validated graph), `leg_capabilities_json` (each leg id → the capabilities its `requires` names, roles expanded; written in the statement that writes the file), `operator_legs_json` (the derived operator legs), `executor_types` JSON (the capability types it takes `from: executor`), `min_runner_version`, `branch_pattern`, `previous_branch_pattern` | Each course as the last accepted snapshot posted it (R-BTN-48, R-BTN-69, R-BTN-121, R-BTN-134); `course_legs` and `course_leg_capabilities` are derived from it |
| `course_legs` | `(repository_id, course_id, leg)` | `person` (0/1) | Each course's legs, derived from `courses` in the statement that writes it; what matching reads (§6.6, R-BTN-116) |
| `course_leg_capabilities` | `(repository_id, course_id, leg, capability)` | — | Each leg's required capabilities, derived the same way (§6.6 rule 4, R-BTN-120) |
| `course_schemas` | `(repository_id, id)`, `id` = `<course>:<name>@<n>` | `course_id`, `digest`, `schema_json`, `snapshot_sha`, `posted_at` | Named schemas, immutable (R-BTN-108) |
| `course_refusals` | `(repository_id, course_id)` | `version`, `snapshot_sha`, `refused_at`, `violations` JSON | The latest refused version shown beside the accepted course (R-BTN-69) |
| `deprecated_fields` | `(field, actor, day)` | `seen_at` | Compatibility sightings by spelling and actor (R-BTN-371) |
| `baton_settings` | `key` | `value`. Keys: `instances_version` (tenant view counter, R-BTN-99), `tenant_id` (R-BTN-135), `frozen_at`, `sealed_at` (R-BTN-88), `retention_runners` (R-BTN-149) | Tenant state |
| `instance_settings` | one row | `link_hosts` JSON, `session_hosts` JSON, `recommended_client`, `recommended_dibber` (each NULL for the code's default) | Administrator settings (R-BTN-112, R-BTN-113, R-BTN-197, R-BTN-376) |

**Owner settings** — stored on `repositories` unless noted, written by
`PUT /v1/owner/{repository}/settings` (R-BTN-66); the administrator sets `weight` at registration. A row marked *moves* is built
here and is a policy knob (R-BTN-188), moved there by B-560.

| Setting | Default | Rule |
|---|---|---|
| `transcript_repos` JSON | `[]` | R-BTN-20 |
| `artifact_buckets` JSON | `[]` | R-BTN-82 |
| `retry` JSON | NULL (core defaults) | R-BTN-122 |
| `exhausted_retry_s` INTEGER | R-BTN-122 | Delay before one automatic retry |
| `runner_faults` JSON | NULL (core defaults) | R-BTN-122 |
| `required_bars` JSON `[{course, leg, except?, tag_prefix}]` | `[]` | R-BTN-67 |
| `unblocked_trigger` JSON (the `dispatch` shape) | NULL | R-BTN-77, R-BTN-94; *goes* with dispatch (B-559) |
| `pushers` JSON (forge user ids) | `[]` | *moves* to `forge_identities`, class `pusher` (R-BTN-139) |
| `code_repos` list | `[]` | Stored in `code_repos`; the setting *moves* to policy (R-BTN-140) |
| `scope_policy` (`report`\|`hold`) | `report` | *moves* to `scope_policy` (§12.9) |
| `runner_pushers` JSON (forge logins) | NULL; NULL and `[]` both mean no pushers | *moves* to `forge_identities`, class `runner` (§12.9): each login only by resolving it to its forge user id through the forge adapter; while one does not resolve, the arena stays unmigrated and its logins enforced until the owner supplies the id, and none is dropped |
| `api_keys` | 1 | R-BTN-117, R-BTN-159 |
| `leg_log_root` | NULL (off) | R-BTN-128 |

### 13.2 Credentials and sign-in

Administrator keys are the host's `BATON_ADMIN_KEYS` value, never a row (R-BTN-57). One role per
key holds across `credentials`, `repository_owners`, `repository_members`, `sync_keys` and the
administrator set,
checked in the transaction that adds or first accepts a key (§12.1).

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `credentials` | `id` (fingerprint) | `kind` (`runner` — a machine key; `probe` — a probe key), `public_key` (an SSH public key or an API key's public line; unique), `label`, `hostname` (machine keys; unique among live ones), `max_claims` (a runner key's ceiling, R-BTN-4, R-BTN-58, unread for a key no grant binds; not built, B-580), `registration_token_id`, `expires_at`, `last_used_at`, `created_by`, `revoked_at` | Every key but owners', members', sync keys and administrators' (R-BTN-13, R-BTN-102, R-BTN-117, R-BTN-159) |
| `registration_tokens` | `id` | `repository_id`, `secret_hash`, `capabilities`, `max_claims` (the ceiling of the keys it registers; not built, B-580), `uses_left`, `grant_ttl_s`, `expires_at`, `created_by`, `created_at`, `revoked_at` | Runner enrollment (R-BTN-117) |
| `token_registrations` | — | `token_id`, `at` | Recent registrations, for burst detection (R-BTN-117) |
| `repository_owners` | `(repository_id, fingerprint)` | `public_key`, `human_only`, `fido_attestation`, `added_by`, `added_at`, `removed_at` | Owner keys (R-BTN-58, R-BTN-185) |
| `repository_members` | `(repository_id, fingerprint)` | `public_key`, `answers` JSON (the `asks` labels it answers), `added_by`, `added_at`, `changed_by`, `changed_at`, `removed_at` | Member keys (R-BTN-204); not built (B-338) |
| `runner_grants` | `(credential_id, repository_id)` | `capabilities` JSON (expanded), `max_claims` (retiring with B-580, whose migration sets each key's `credentials.max_claims` to the largest of its unrevoked grants' (pending ones included), or 1 when it has none, sets each registration token's `max_claims` to 1, and drops this column; an import of an export made before it maps the column the same way, R-BTN-88), `granted_by`, `granted_at`, `accepted_at` (NULL while pending), `revoked_at` | What a machine key may do where (R-BTN-4, R-BTN-58, R-BTN-146) |
| `grant_capabilities` | `(credential_id, repository_id, capability_pattern)` | — | A grant's capabilities as rows, derived from `runner_grants.capabilities` in the statement that writes it (§6.6 rule 4) |
| `runner_cutover` | `singleton` | `collect_at`, `frozen_at`, `retired_at` | Legacy credential migration clock and retirement latch (R-BTN-159) |
| `runner_cutover_activity` | `(credential_id, repository_id)` | `last_seen` | Last accepted work on an arena, independent of capabilities (R-BTN-159) |
| `runner_cutover_capabilities` | `(credential_id, repository_id, capability)` | `last_seen` | Per-capability legacy evidence (R-BTN-159) |
| `runner_cutover_keys` | `legacy_id` | `successor_id`, `retired_at` | Legacy-to-successor binding and no-evidence retirement (R-BTN-159) |
| `runner_cutover_grants` | `(legacy_id, repository_id)` | `capabilities`, `successor_seen_at`, `reviewed_at`, `retired_at` | Frozen scope and per-arena progress (R-BTN-159) |
| `sync_keys` | `fingerprint` | `repository_id`, `role`, `public_key` (unique), `added_by`, `added_at`, `revoked_at` | Sync keys, one arena each (R-BTN-93) |
| `repository_policies` | `(repository_id, version)` | `policy_json` (its `floors` list a field), `hash`, `previous_hash`, `changed_by`, `approver`, `preset`, `at` | Each policy version, append-only (R-BTN-188, R-BTN-189) |
| `policy_projections` | `repository_id` | `version`, `policy_json`, `effective_hash`, `refusal` | Derived current legacy policy projection or refusal, rebuilt on import (R-BTN-188, R-BTN-189) |
| `policy_floors` | `(repository_id, name)` | `guarantees` JSON, `remove_by` (`human`\|`owner`), `added_by`, `added_at` | Legacy backing rows for policy floors (R-BTN-189) |
| `policy_conditions` | `(repository_id, type, ref, raised_at)` | `closed_at`, `outcome`, `detail_json` (identifiers only) | Legacy policy protection findings used by the built policy (R-BTN-189) |
| `human_keys` | `fingerprint` | `public_key`, `added_by`, `added_at`, `revoked_at`, `hardware_attestation` | Tenant-wide human-only key register (R-BTN-185) |
| `couriers` | `(credential_id, repository_id, asks)` | — | Personal couriers' arena and `asks` assignments; retiring, removed by B-563 |
| `dashboard_cookies` | `value_hash` (SHA-256 of a cookie value) | `browser_id`, `replaced_at` (NULL for the browser's current value), `expires_at` | A browser's cookie values, kept while any of its sessions lives, so a replaced one in use ends them (R-BTN-155); not built (B-76) |
| `webauthn_credentials` | `credential_id` | `for_key` (the person's key it serves), `public_key`, `signed_by` (the human-only key), `registered_at`, `suspended_at`, `revoked_at` | Security keys for a session's human acts under `hardware` (R-BTN-185); not built (B-340) |
| `human_challenges` | `challenge_hash` | `session_id`, `action`, `params_hash`, `expires_at`, `used_at` | One-time WebAuthn challenges (R-BTN-185); not built (B-340) |
| `dashboard_sessions` | `id` (the `session_id` a tab sends, 128 random bits; no secret) | `browser_id` (the browser whose cookie it is bound to, `dashboard_cookies`), `role` (`administrator`, `owner` or `member`), `key_fingerprint`, `access_email_hash` (SHA-256 of the Access email; NULL for a link's session), `created_at`, `expires_at`, `revoked_at` | A dashboard session, one tab's (R-BTN-155); an owner's or member's arenas are its key's, read on every request. Today's table is keyed by `id_hash` with `admin_key` alone; the per-tab and per-role columns are B-76's migration |
| `login_links` | `token_hash` (SHA-256 of the link's token) | `admin_key`, `expires_at`, `used_at` | A one-time sign-in link (R-BTN-155) |
| `request_nonces` | `(key_fingerprint, nonce)` | `seen_at` | Replay cache for every signed request (R-BTN-13) |
| `webhook_deliveries` | `delivery_id` | `received_at` | Deliveries seen (R-BTN-73) |
| `push_deliveries` | `delivery_id` | `repository` (forge path, lowercase), `ref` (`refs/heads/<branch>`), `before_sha`, `after_sha`, `sender_id` (NULL when none came), `sender_login`, `commits_json` `[{sha, paths}]`, `truncated` | A push delivery's record (R-BTN-73), read by R-BTN-194's provenance |
| `webhook_syncs` | `repository_id` | `last_dispatch_at` | The backstop stamp for an arena enrolled by a forge delivery (R-BTN-94); goes with dispatch (B-559) |
| `webhook_dispatch` | `repository_id` | `last_dispatch_at`, `trailing_at` (NULL when no trailing dispatch is pending) | The persisted sync dispatch window shared by all sync producers (R-BTN-94); goes with dispatch (B-559) |

**Pending person and notification records (not migrated).**

A roleless dashboard session records its person and provider, not a key fingerprint or a key role.
Key-opened sessions record the attached person when known, separately from the opening key.
These changes and the first four storage contracts are not built (B-483, R-BTN-155 and
R-BTN-206); the remaining contracts are not built (B-486, R-BTN-207 and R-BTN-208).

| Pending storage | Key | Other fields / meaning |
|---|---|---|
| `people` | `id` | display name, retirement |
| `person_keys` | `fingerprint` | person, SSH public key reference, attachment path and time; not a role |
| `linked_identities` | `(issuer, subject)` | person, kind, verification and attribution |
| `attach_codes` | code hash | person, expiry, minting principal, used time |
| `personal_channels` | `(person_id, channel_id)` | kind, identifier or secret reference, current channel revision |
| `notification_preferences` | `person_id` | event routing and quiet hours |
| `notification_verifications` | `(person_id, channel_id, repository_id)` | bound channel revision and secret version if applicable; pending code hash, expiry and attempts, or confirmed state (R-BTN-207) |
| `sealed_secrets` | `(person_id, repository_id, name)` | purpose, version, recipient fingerprints, inner hash, ciphertext, update time |
| `sealed_secret_versions` | `(person_id, repository_id, name)` | high-water version, including tombstones |

Roster and notification delivery records are attestations (R-BTN-181), not another membership
or delivery ledger. Notifier public keys are derived from runner grants (R-BTN-209).

### 13.3 Runners

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `runners` | `id`; unique `(hostname, session_name)` | `hostname`, `session_name`, `credential_id`, `secret_hash`, `incarnation` (bumped by a re-key), `harness` (a label), `kind`, `executor_json` (the last heartbeat's `executor`; NULL for a sidecar), `profile_json` (opaque), `withdrawn_json` (the last heartbeat's withdrawals; NULL if none), `lease_timeout_ms`, `concurrency`, `settings_hash`, `client_version`, `first_seen_at`, `last_seen_at`, `last_activity_at`, `reaped_at` | One agent session; created at its first heartbeat, never deleted (R-BTN-3, R-BTN-4, R-BTN-9, R-BTN-14, R-BTN-107, R-BTN-197) |
| `runner_capabilities` | `(runner_id, capability)` | `declared`, `provided` | Declared capabilities, expanded, and the executor's (R-BTN-107, R-BTN-121) |
| `runner_effective_caps` | `(runner_id, repository_id, capability)` | — | Each runner's capabilities as its grants admit them: per granted arena for an owner- or administrator-made key, under `''` for any other key; `runner:` names always. Derived from `runner_capabilities` and the grants by triggers; what candidate matching reads (§6.6, R-BTN-58, R-BTN-121) |
| `runner_idle` | `runner_id` | `started_at`, `notified` | The runner's current idle episode, one per runner, kept across host restarts (§8, B-244) |
| `queue_refusals` | `(ticket_id, leg, queued_since, runner_id, code)` | `repository_id`, `count`, `limits_json` (a `max-claims` row's count by ceiling; not built, B-582) | Exclusion counts by asker for the current queue episode (R-BTN-79) |
| `queue_claim_observations` | `id` | `payload_json`, `count` | Pending claim outcomes, containing subjects and codes only, folded in claim order by the alarm (R-BTN-75) |
| `queue_observation_facts` | `ticket_id` | `repository_id`, `payload`, `page_id` | Runner-independent queue filter fields and gate inputs, refreshed by source writes for claim-time accounting (R-BTN-75) |
| `queue_observation_pages` | `id` | `repository_id`, `used`, `payload` | Packed queue facts for the claim-time evidence read, independent of the matching prefix (R-BTN-75) |
| `refresh_queue_observation` | — | `ticket_id` | Transient input to the queue fact refresh trigger; holds no committed rows (R-BTN-75) |
| `soak_capacity` | `repository_id, at, runner_id` | `key_fingerprint`, `until`, `slots`, `idle_slots`, `refusals_json` | A sampled capacity interval for the release report (R-BTN-368) |
| `soak_claim_order` | `claim_id` | `position`, `skipped_json`, `overridden` | The new-ticket claim's order evidence (R-BTN-368) |
| `soak_positions` | `repository_id, at` | `arrivals_json` (ticket ids and arrival times; NULL when the arena stops being observed) | Changes to the alarm's snapshot of positions eligible for the staleness measure (R-BTN-368) |
| `soak_position_observations` | Index on `at` | `until` | Alarm observation intervals used to tell measured staleness from missing coverage, even when no position changed (R-BTN-368) |
| `runner_tags` | `(runner_id, tag)` | — | R-BTN-60 |
| `runner_courses` | `(runner_id, repository_id, course_id)` | `version` | What its checkouts can run (R-BTN-48) |
| `fleet_capabilities` | `(repository_id, capability)` | `runners` | Live granted runners declaring each capability (R-BTN-75) |

### 13.4 The board and tickets

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `board_snapshots` | `(repository_id, sha)` | `parent_sha`, `received_at`, `ticket_count`, `posted_by`, `course_sources_json` | Accepted posts (R-BTN-11, R-BTN-102, R-BTN-134) |
| `board_head` | `repository_id` | `fleet_version`, `course_data` (opaque JSON by course), `sha`, `observation`, `last_handed_out`, `handed_out_at`, `stations_observation` (the latest accepted snapshot to post stations), `source_kind`, `source_versions`, `source_dibber` (JSON; the last accepted post's ticket-source declaration) | The head and the observation counter (R-BTN-11, R-BTN-62, R-BTN-70, R-BTN-74, R-BTN-150, R-BTN-376) |
| `sync_quota` | `(issuer, kind)` | `hour`, `used` | Each sync issuer's posts this hour, by kind; a refused post uses the quota too (R-BTN-62, R-BTN-187) |
| `sync_lapses` | `(repository_id, issuer)` | `day`, `lapses`, `at` | Observations an issuer let expire, counted per day, for Needs you; a revoked sync key's row goes (R-BTN-62, R-BTN-187) |
| `sync_results` | `repository_id` | `observation`, `at`, `failure` | The latest recorded sync result, with a code rather than error text (R-BTN-62) |
| `sync_control_changes` | `(repository_id, sha)` | `detail_json`, `at` | Control-path changes a post moved the head onto, read from the push deliveries, for Needs you (R-BTN-187, R-BTN-194) |
| `held_snapshots` | (`repository_id`, `sha`) | `parent_sha`, `head_sha`, `ticket_count`, `received_at`, `auto_accept_at`, `observation`, `accepted_at`, `posted_by` | A `force` post held for the owner (R-BTN-11, R-BTN-102) |
| `sync_fingerprints` | `repository_id` | `digest`, `scheduling_v` | The last accepted snapshot's fingerprint and the scheduling version it was materialized at (§4.3, R-BTN-196); derived, and moves no version |
| `sequences` | `(repository_id, kind)` | `last_number` | The identifier sequences (R-BTN-199) |
| `external_tickets` | `ticket_id` | `reservation_id`, `set_by`, `set_at` | Durable external reservations independent of live source rows. Absence means factory. Handover is derived from claims and fences (R-BTN-12, R-BTN-199) |
| `tickets` | `id` | `repository_id` (its arena), `local_id`, `course_id`, `course_fields_json` (opaque posted fields), `path`, `title`, `display_json`, `expedite`, `parent`, `repos` JSON, `rank`, `snapshot_sha`, `row_hash`, `blocked_since`, `outside_needs` JSON (R-BTN-120), `version` (`''` when the source posts none), `key` (default the `path`), `last_written_by` JSON (R-BTN-194) | Filter fields of each live ticket; an accepted snapshot rewrites only rows whose `row_hash` changed. `version` and `key` are inputs of `row_hash`; `last_written_by` is Baton's own record and is not (R-BTN-33, R-BTN-77, R-BTN-86) |
| `ticket_requires` | `(ticket_id, name)` | — | The ticket's `requires` clause, expanded (R-BTN-120) |
| `dependency_consents` | `(repository_id, dependent_id)` | `granted_by`, `granted_at` | A target arena's consent for a dependent arena (R-BTN-47) |
| `spawned_children` | `(repository_id, ticket_id, claim_id)` | `children_json` (reported local ids), `observation`, `ended_at` | Children reported on a parent's end, pending a later snapshot (R-BTN-86) |
| `ticket_repositories` | `(ticket_id, repository_key)` | `repository_key` (lowercase) | The repositories a ticket names, derived from `tickets.repos` in the statement that writes it |
| `ticket_stations` | `ticket_id` | `station`, `admitted` (first claim; R-BTN-79), `path` JSON `[{leg, reached, adopted?}]`, `path_len`, `to_end`, `next_leg`, `next_source`, `handoff_url`, `snapshot_sha`, `observation` (the snapshot that last changed the row), `person_expires_at` (nullable deadline for the queued person leg; R-BTN-116), `changed_at` (when the position last changed; R-BTN-39), `implied_station` (nullable, advisory only; R-BTN-39) | Where the ticket is: Baton's course history (R-BTN-39, R-BTN-63, R-BTN-70, R-BTN-83, R-BTN-165) |
| `run_restarts` | `(ticket_id, leg)` | `history_id` (the `ticket_history` row the leg's run count restarts after), `cause` (`route`, `adopt`, `grant`: an owner's, or a person's answer's option `grants`), `at`, `path_len` (the path offset at restart, retained even on an export without history) | Where each leg's run count restarts, so `max_runs` counts the runs since (R-BTN-63) |
| `ticket_next_legs` | `(ticket_id, leg)` | `state` (`queued`\|`waiting`), `waiting_on` (a core-held wait's label, R-BTN-120), `course_json` (opaque), `ready_since` (when it was queued), `waiting_since` | The queued leg and a core-held wait on it (R-BTN-83); a selection's `wait` and its `until` are in `selection_verdicts` (R-BTN-205, R-BTN-89) |
| `selection_verdicts` | `id` | `ticket_id`, `repository_id`, `handout_id` (the cause it answers), `kind` (`run`\|`wait`\|`attention`\|`failed`), `leg`, `until`, `on_json`, `because_json` (≤ 4 KB, R-BTN-33's exception), `ctx_digest`, `record_seq`, `course_version`, `key_id`, `acted` (0 for a re-check release's, which replaces nothing), `at` | Each ticket's selection verdicts, the latest acted one in force (R-BTN-205) |
| `selection_handouts` | `id` | `ticket_id`, `cause` (`arrival`\|`offer`\|`want`), `cause_id` (an arrival's history id, the claim's id, or the want's id), `ctx_digest`, `record_seq`, `state` (`open`\|`answered`\|`voided`\|`withdrawn`), `voided_by` (the handout a `reselect` or a re-offered lease issued in its place) | Every `ctx` core hands out; each admits exactly one verdict, so that `stale-selection`, `not-open` and `duplicate` are checked (R-BTN-205) |
| `selection_wants` | `id` | `ticket_id`, `repository_id`, `cause` (what made it), `state` (`open`\|`leased`\|`answered`\|`withdrawn`), `course_version`, `snapshot_sha`, `made_at`, `offered_to` (a runner), `lease_request_id`, `lease_until`, `handout_id` (its current `ctx`), `answered_by` (a verdict id) | Selection wants, at most one `open` or `leased` per ticket (R-BTN-205) |
| `ready_tickets` | `ticket_id` | `repository_id`, `course_id`, `leg` (the queued leg), `expedite`, `to_end`, `rank`, `ready_since`, `retry_after`, `last_end_observation`, `required_caps` (the ticket's `requires`, less `human-operator` where R-BTN-121 does not count it at the queued leg or an open join request names that leg (R-BTN-374), a sorted JSON array) | The candidate projection matching reads (§6.6): one row per factory ticket with a queued leg, with no hold, no claim rule 3 counts, no open re-check release want (`selection-pending`, R-BTN-205) and no `ticket`, `need` or `condition` block (R-BTN-75) on the ticket or its queued leg (a block on a later leg binds only that leg, R-BTN-75). The view `ready_ticket_source` defines membership; triggers refresh a ticket's row in the transaction that changes a source row; the order joins `inherited_urgency` (R-BTN-370); and a rebuild reads the same view. Backoff and observation freshness are compared at read time |
| `inherited_urgency` | `ticket_id` | `expedite_from` (null when it inherits none), `rank`, `rank_from`, `truncated` | A dependency target's inheritance (R-BTN-370), a row only while it inherits something: written by the walk once per transaction, after the last row change, over the targets whose chains the transaction changed (a wait anywhere on a chain ending at the target, or the hold, expedite or rank of a ticket on one), and by a rebuild of `ready_tickets`; kept while the target is claimed. The default order, R-BTN-61's merge, rule 2's count (§6.6) and the ticket reads read it |
| `inherited_urgency_queue` | — | `ticket_id` | Transaction-local work list for the urgency and hold-notice walk (R-BTN-370, R-BTN-163); source triggers enqueue ids and the walk drains them before commit |
| `ticket_bars` | `(ticket_id, leg, tag)` | — | Tags barred from a leg (R-BTN-60) |
| `ticket_questions` | `ticket_id` | `question_id`, `leg`, `source` (`posted`, `output`, `needs-person`, `what-next`, `migrated`), `run_id` (the run whose output or end holds Baton's question's text), `url`, `severity`, `options` JSON `[{id, reached, grants?}]`, `posted_at`, `answered_at`, `answered_by`, `option` | The queued person leg's question and its answer or expiry (R-BTN-116, R-BTN-163) |
| `person_queue_visits` | (`ticket_id`, `leg`) | `visits` | The visit ordinal for output-built question ids, independent of history retention (R-BTN-116) |
| `closed_tickets` | `ticket_id` | `closed_as` (`done`\|`withdrawn`\|`dropped`), `final_station`, `final_path` JSON, `parent`, `observation`, `closed_at`, `purged_at`, `claims_due_at` (NULL once its claims are pruned), `kept_json` (kept past the purge) | What a snapshot reported closed or dropped; deleted if the ticket returns, after `kept_json` is restored (R-BTN-10, R-BTN-12, R-BTN-81, R-BTN-86, R-BTN-149) |
| `queue_hours` | `(repository_id, course_id, leg, hour)` | `arrivals`, `departures`, `returns` | UTC hours with membership changes. Daily alarm pruning keeps eight days plus the current day (R-BTN-79). |
| `station_wait_changes` | `ticket_id` | — | Tickets to recheck at transaction commit (R-BTN-79). |
| `station_waits` | `ticket_id` unique while open, null when closed | `repository_id`, `course_id`, `station`, `leg`, `state`, `blocked_until`, `retry_after`, `arrived`, `since`, `ended`, `entered`, `departed`, `seeded` | Queue intervals. Daily pruning keeps thirty days plus the current day. Excluded from owner exports (R-BTN-79). |
| `leg_queues` | `(repository_id, course_id, leg)` | `depth`, `max_queue` (NULL until judged), `last_departure` (nullable) | R-BTN-79 |
| `station_pressure` | `(repository_id, course_id, station)` | `high`, `low`, `occupancy`, `paused` | Local feedback at committed positions; the assignment in `claims.slot_leg` counts while active or fence-pending (R-BTN-79) |
| `course_intake` | `(repository_id, course_id)` | `closed`, `dirty` | Last entry decision for a course with watermarks; recompute changed courses once at commit (R-BTN-79) |
| `leg_queue_members` | `ticket_id` | `repository_id`, `course_id`, `leg` | The one queue a ticket is counted in (R-BTN-79) |
| `unblocked_dispatch` | `repository_id` | `last_sent_at`, `pending_json`, `due_at` | The unblocked trigger's coalescing window (R-BTN-94); goes with dispatch (B-559) |
| `pending_owner_state` | `(repository_id, ticket_id, kind, key)` | `kind` (`override`\|`condition`\|`timer`\|`outbox`\|`station`\|`history`\|`run`\|`need`), `key` (`''`, or the row's own id within its kind; for `need`, the one-based index as text), `row_json` | Imported ticket-scoped rows awaiting their ticket's first snapshot (R-BTN-88) |
| `scope_findings` | `id`; one open row per `(repository_id, COALESCE(ticket_id,''), kind, target)` | `ticket_id` (NULL for `unclaimed-write`), `claim_id`, `kind` (`scope-exceeded`\|`unclaimed-write`), `target`, `detail_json` (identifiers only), `raised_at`, `updated_at`, `resolved_at`, `resolved_by` (the owner's credential, or `baton`) | Scope findings (§12.9) |

**Pending notification projection (not built, B-487).** The closed-ticket record also retains
the closure event id and last observed assignee reference under R-BTN-209. The pending test
queue stores only the request id and its verified binding (arena, person, channel, channel
revision and applicable secret version) under R-BTN-209; it stores no message or destination.

### 13.5 Claims and leg runs

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `runner_reports` | `(runner_id, repository_id, claim_id, key)`; `claim_id` 0 for an arena report | `received_at`, `payload` (opaque JSON) | Latest bounded runner reports, retained for six hours (R-BTN-99) |
| `claims` | `id`; one `active` row per ticket; unique `request_id` | `ticket_id`, `runner_id` or `person` (the session claimant's key fingerprint), `lease_timeout_ms` and `renewed_at` for a session claim, `request_id`, `nonce` (public), `snapshot_sha`, `station`, `leg`, `start_path` JSON, `claim_observation`, `end_observation`, `claimed_at`, `status` (`active`\|`completed`\|`released`\|`reaped`), `ended_at`, `end_reason`, `end_detail`, `ended_at_sha`, `error_type`, `blocked_kind`, `blocked_ref`, `confirmed_at`, `fence_pending`, `fence_incarnation`, `failed_attempt`, `resume_json`, `deadline_at`, `course_advance_json`, `advice_json` (Baton's advice and optional opaque runner rationale) | The lease. `status = 'active'` exactly when `ended_at` is NULL; `confirmed_at` only on `completed` (R-BTN-4, R-BTN-10, R-BTN-19, R-BTN-90, R-BTN-100, R-BTN-126, R-BTN-372) |
| `adoptions` | `ticket_id` | `claim_id`, `runner_id`, `requested_at` | Legacy cutover adoption requests (§16.1) |
| `claim_legs` | `id`; `run_id` unique | `repository_id`, `ticket_id`, `claim_id` (NULL for a run an adoption added; not exported), `seq` (per claim; NULL with the claim), `run_id`, `leg`, `from_station`, `to_station`, `next_leg`, `head_sha`, `bars` JSON, `session_url`, `session_mux` and `session_aud` (the run's Spotter target), `leg_log_dir`, `started_at`, `ready_at` (nullable, R-BTN-107), `finished_at`, `abandoned_at`, `evidence` | The legs a claim started, on the holder's word, and the runs an adoption added: a ticket's run counts (R-BTN-39, R-BTN-63, R-BTN-84, R-BTN-113, R-BTN-128) |
| `leg_joins` | `id` | `repository_id`, `ticket_id`, `claim_id`, `seq`, `run_id`, `leg`, `person`, `mode` (`view`\|`steer`), `minted_at` | Each join `leg.join` minted, never any part of the join (R-BTN-113, R-BTN-195) |
| `leg_outputs` | `(ticket_id, leg, run, name)` | `schema`, `uri`, `digest`, `value_json`, `course_version`, `leg_version`, `claim_id`, `run_id`, `source` (`holder`\|`sync`), `confirmed`, `recorded_at` | Output envelopes, by pointer or bounded inline value (R-BTN-82, R-BTN-108) |
| `leg_run_inputs` | `(claim_id, seq, name)` | `ticket_id`, `from_leg`, `from_run`, `uri`, `digest`, `value_json`, `leg_version` | What each leg run was given; replay reads it (R-BTN-82, R-BTN-84) |
| `transcripts` | `id`; unique `(runner_id, repo, path, claim_id)` | `runner_id`, `claim_id`, `repo`, `path`, `role` (`session`\|`subagent`), `activity_id`, `first_seen_at`, `last_pushed_at` | Archived transcript pointers (R-BTN-20) |
| `pending_transcripts` | `(runner_id, repo, path)` | `role`, `activity_id`, `first_seen_at`, `last_pushed_at` | Transcript pointers reported before a claim attaches them (R-BTN-20) |
| `activities` | `(runner_id, id)`; unique `(runner_id, call_id)` | `claim_id` (NULL only before a claim), `run_id` (on a `condition` activity), `parent_id`, `call_id`, `kind`, `seq`, `label`, `source` (`skill`\|`hook`\|`baton`), `started_at`, `ended_at`, `outcome` (set exactly when ended), `received_at`, `detail_json` | The runner's timeline (§9, R-BTN-160) |
| `ticket_history` | `id` | `rationale_json` (opaque, claim rows only), `repository_id`, `ticket_id`, `at`, `kind`, `claim_id`, `runner_id`, `leg`, `reached`, `next_leg`, `run`, `run_id`, `snapshot_sha`, `head_sha`, `course_version`, `leg_version`, `detail_json` | The ticket's running record and course history (R-BTN-39, R-BTN-81) |

`ticket_history.kind` is one of `leg-started`, `leg-finished`, `leg-abandoned`,
`position-confirmed`, `fact-arrival`, `reconcile-queued`, `re-routed`, `inputs`, `outputs`, `spawned`,
or one of the event kinds §13.8 marks as history rows.

### 13.6 Prerequisites, overrides, conditions and timers

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `ticket_blocks` | `(ticket_id, kind, ref, leg)`; `leg` `''` for the whole ticket | `repository_id`, `kind`, `ref`, `since`, `until`, `provisional` (the commit a runner-written row waits for), `found` (`before-start`\|`during-run`), `binds` (`gate`\|`advice`), `why` | Each unmet prerequisite, maintained, never recomputed on read (R-BTN-75, R-BTN-120, R-BTN-126) |
| `attestations` | `id` | `repository_id`, `ticket_id`, `type`, `subject_json`, `value_json`, `writer_class`, `writer_key`, `attested_key`, `nonce`, `lapses_at`, `lapse_refreshed`, `at`, `revoked_at`, `superseded_by` | Work records (R-BTN-181); `lapse_refreshed` tracks whether the alarm updated the block projection, not whether the record was used |
| `roster_attestations` | `repository_id` | `value_json`, `registration`, `writer_kind`, `writer_key`, `at` | Latest arena-subject `std:roster@1` (R-BTN-181) |
| `runner_receipts` | `claim_id`, `operation_id` | `kind`, `request_json`, `answer_json` | Active claim's advance and condition receipts. Retired when the claim ends (S-BTN-454). |
| `ticket_work_heads` | `ticket_id` | `head`, `observation`, `is_base`, `recovery` (nullable bounded PR reading) | Single work head or start-only base read by sync (R-BTN-191, R-BTN-79) |
| `pending_work_writes` | `(ticket_id, head, run_id)` | `start`, `runner_key` | Completed writing runs awaiting an authenticated observation of their reported end (R-BTN-181) |
| `work_run_reservations` | `(ticket_id, leg)` | `run_id` | Baton-held id of the next run of a run-bound leg (R-BTN-181) |
| `person_needs_met` | `(ticket_id, idx)` | `text` | Owner acknowledgements of the current person needs (R-BTN-120); a changed post clears an acknowledgement when that index no longer names a person need with the same text |
| `decision_answers` | `(ticket_id, decision_id)` | `answer`, `answered_by`, `answered_at`, `answer_label` | Legacy posted-decision answer record (`answered_by` is an owner key's fingerprint, or `admin:<fingerprint>` for an administrator's session, R-BTN-163) used by snapshots and claims during the move to person legs (R-BTN-116, B-524) |
| `ticket_dependents` | `(ticket_id, leg, ref, selector)` | `on_ticket`, `predicate`, `target_course`, `skip_withdrawn`, `allow_empty`, `why` (null when met), `station`, `cycle` | Each indexed `ticket` prerequisite of a leg or the whole ticket (`leg` `''`), by the ticket it waits on, and its last verdict; what the prerequisites read reports (R-BTN-120, R-BTN-75) |
| `leg_attempts` | `(ticket_id, leg)` | `repository_id`, `attempts`, `retry_after`, `last_error_type` | Retry state per ticket and leg (R-BTN-122) |
| `runner_fault_samples` | `claim_id` | `repository_id`, `credential_id`, `ticket_id`, `ended_at`, `reason`, `error_type`, `burst` | Recent ends and their attribution (R-BTN-122) |
| `runner_fault_episodes` | `(repository_id, credential_id)` | `burst`, `started_at` | Most recent unresolved burst per key in an arena (R-BTN-122, R-BTN-163) |
| `runner_fault_backoff` | `credential_id` | `until_at`, `delay_ms` | Runner key admission deadline and nominal burst delay before jitter (R-BTN-122) |
| `ticket_overrides` | `ticket_id` | `expedite`, `hold`, `hold_reason`, `route_leg`, `route_station`, `override_kind` (`owner`\|`baton`), `set_by`, `set_at` | Expedite and hold (§6), and the queued leg Baton or the owner chose, held until the station changes (R-BTN-12, R-BTN-83, R-BTN-116, R-BTN-122) |
| `suspension_samples` | `ticket_id` | `claim_id`, `state` | Last comparable suspension and its accepted ticket state (R-BTN-163) |
| `ticket_evidence` | `(ticket_id, ref)` | `kind` (`merged-early`, `mention`, `fact`), `leg` (for `fact`), `found_at`, `claim_id` (the reconcile leg's claim that carried it), `weighed_at` (NULL until that leg's finishing position) | Evidence of work done outside Baton (R-BTN-203, R-BTN-39) |
| `sync_attestation_parts` | `(repository_id, part)` | `attestations` (JSON) | Temporary fragments of the outstanding observation's board post (§4.4) |
| `reconcile_displaced` | `ticket_id` | `leg`, `station`, `recorded_at` | The leg a queued reconcile leg displaced, at the station it was queued; cleared as R-BTN-39 says (R-BTN-39) |
| `pending_fact_arrivals` | `(ticket_id, ref)` | `leg`, `reached`, `next_leg`, `found_at` | A fact arrival that reached a held ticket, applied in `found_at` order once the hold lifts (R-BTN-203, R-BTN-39) |
| `owner_bars` | `id` | `repository_id`, `course` (an id or `*`), `tag`, `legs` JSON, `applies` (`claim`\|`claim+advance`), `starts_at`, `ends_at`, `release_holders`, `reason`, `set_by`, `lifted_at` | R-BTN-67 |
| `conditions` | `id`; an open core condition is unique on `(repository_id, type, ticket_id, ref)` | `repository_id`, `ticket_id` (NULL for an arena's), `ref` (what a core condition is about), `claim_id`, `leg`, `run`, `type`, `disposition`, `restarts` JSON, `default`, `severity`, `url`, `detail` JSON (a core condition's identifiers and numbers), `raised_at`, `closed_at`, `outcome`, `restart`, `reason`, `answered_by` | Raised conditions, filter fields only (R-BTN-160, R-BTN-163, R-BTN-195) |

Timers are not built: `ticket_timers` is in
[the proposal](../proposals/data-model-and-api.md#timers).

### 13.7 Resources

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `external_resources` | `name` | `scope` (`account`\|`service`), `detail_schema` | R-BTN-76 |
| `resource_instances` | `name` | `repositories` JSON (an `account` instance's) | Registered instances (R-BTN-76) |
| `capability_capacity` | `capability` | `capacity`, `set_by`, `set_at` | The tenant's capacities (R-BTN-178) |
| `claim_seats` | `(claim_id, capability)` | — | The seats a claim holds for the leg it started (R-BTN-178) |
| `instance_serves` | `(instance, resource)` | — | What each instance serves, many to many (R-BTN-76) |
| `usable_instances` | `(resource, repository_id, instance)` | — | The account instances each arena may use, by resource. Derived from `resource_instances` and `instance_serves` by triggers (R-BTN-76) |
| `instance_readings` | `(instance, source, kind)`; `source` is `admin`, `runner:<id>` or `probe:<fp>` | `kind` (`state`\|`measure`), `available` (set exactly for `state`), `until`, `observed_at`, `lapses_at`, `detail`, `posted_by`, `writer` | Every instrument's latest reading, an administrator's among them (R-BTN-101, R-BTN-151, R-BTN-181) |
| `instance_states` | `instance` | `state` (`available`\|`unavailable`\|`unknown`), `until`, `changed_at` | Last evaluated state (R-BTN-76) |

### 13.8 Events, messages and the outbox

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `events` | `seq` | `at`, `repository_id` (NULL for a tenant event), `kind`, `ticket_id`, `claim_id`, `actor`, `detail_json` | The append-only log the dashboard reads |
| `messages` | `id` | `kind` (`release`\|`status_request`\|`status_report`\|`unblocked`\|`wind-down`), `payload_json`, `from_runner_id`, `from_principal`, `to_runner_id` or `to_claim_id`, `in_reply_to`, `sent_at`, `delivered_at`, `acknowledged_at`, `status` (`pending`\|`delivered`\|`acknowledged`\|`expired`) | Messages to runners (§6) or a release addressed to a session claim (R-BTN-372) |
| `state_version` | one row | `v` (the state version), `scheduling_v`, `board_v`, `activity_v` | R-BTN-196's versions |
| `publication_operations` | `(arena, lineage, operation_id)` | `resource`, `request_json`, `state`, `revision`, `prepared_at`, `changed_at` | R-BTN-377's publisher receipt, independent of claim and ticket lifetime |
| `publication_lineages` | `(affected, arena, lineage, operation_id)` | key only | Affected work indexed by lineage (R-BTN-377) |

`events.kind`: `claimed`, `advanced`, `completed`, `confirmed`, `released`, `reaped`,
`fence-cleared`, `rekeyed`, `override`, `held`, `attempts-exhausted`, `leg-timeout`,
`snapshot-accepted`, `snapshot-rejected`, `advice-overridden`, `bars-mismatch`, `resource`,
`question-dropped`, `answer-invalid`, `course-closed`, `course-opened`, `capacity`,
`parent-invalid`, `dependency-consent`, `deprecated-field`, `off-graph`, `queue-over`, `regressed`,
`renumbered`, `reviewer-substituted`, `suspension`,
`scope-exceeded`, `unclaimed-write`, `scope-invalid`, `scope-resolved`,
`admin` (its act in `detail.action`), `frozen`, `unfrozen`, `sealed`, `imported`, `sequence`
(R-BTN-199); and these, each also a `ticket_history` row: `arrival-unapplied`, `blocked`,
`unblocked`, `question-posted`, `question-answered`, `question-expired`, `condition`,
`discrepancy` (its sub in `detail_json`, R-BTN-85).

The outbox is not built: its table is in
[the proposal](../proposals/data-model-and-api.md#the-outbox).

**The alarm's instants** are §2's clock table and the rules it cites; each is read from the
column above that holds it.

**Legacy, removed with its code (R-BTN-193).** The cutover (§16) adds: to
`repositories`, `cutover_at`; the
`credentials` row and kind `legacy` (its `public_key` NULL); the
`runners.kind` `legacy`, whose rows are outside the `(hostname, session_name)` uniqueness;
`claims.reap_after`, the only instant a legacy runner's claim ends at; the `adoptions` table
listed under [Claims and leg runs](#sec-13-5); and the event kinds `adopted`, `cutover` and `shadow-conflict`.

The legacy `unsigned-control` event kind stays until signed control is removed (B-566).

### Runner-key occupancy (R-BTN-380)

Settle the previous rates in the transaction changing the inputs, on half-open
intervals with a persisted high-water timestamp per key (R-BTN-32). A backward
clock step contributes nothing until caught up. Reads project unfinished time
without updating any scheduling state (R-BTN-196). Retain seven days of UTC hour
buckets plus the current bucket, integrating the rates that were in force then.
Separate outside work and estimated coverage. Pre-installation time is unknown;
record occupied place-time while coordination is off as unmeasured coverage, without
subtracting it from actual time or the pinned target. Keep opaque ticket
references only in current samples. Retirement removes alternatives immediately;
purge erases the arena's samples, rollups and scores and starts a fresh coverage
interval on affected keys. Owner exports do not include this derived state
(R-BTN-88); import begins a fresh epoch.

| Table | Key | Columns | Purpose |
|---|---|---|---|
| `occupancy_keys` | `key` | `at`, `since`, `enabled`, `absent_at`, `empty_at`, `estimated`, `rates` JSON | Committed projection and coverage epoch (R-BTN-380) |
| `occupancy_scores` | `(key, arena)` | `weight`, `balance` (decimal fixed-point string) | Continuing comparison, not historical usage (R-BTN-380) |
| `occupancy_samples` | `claim` | `sample` JSON | Bounded alternatives retained only while the claim is active (R-BTN-380) |
| `coordinated_dispatch` | `key` | generation, advice seal key, last open request digest, next round, enabled flag, receipt, host report | One fenced controller and recoverable terminal result per machine key (R-BTN-380) |
| `coordinated_dispatch_grants` | `(key, arena)` | last coordinated claim number | Stable tie-break for arena selection (R-BTN-380) |
| `occupancy_hours` | `(key, hour, arena)` | `actual`, `target` (fixed-point), `outside`, `estimated`, `unmeasured` | UTC rollups, independent of the comparison score (R-BTN-380) |
| `occupancy_changes` | `key` | — | Keys to settle before the current transaction commits (R-BTN-380) |
| `occupancy_exclusions` | `(key, arena)` | — | Alternatives invalidated in the current transaction (R-BTN-380) |
| `occupancy_moved_runners` | `(key, runner)` | — | Runners removed from the old key's samples in the current transaction (R-BTN-380) |
