---
title: "Pending people and notification contracts"
description: "The not-yet-built tables and routes for personal records and notification."
---

The behavior is specified in R-BTN-155 and R-BTN-206 through R-BTN-209. The tables and routes
below are not built. Move each row to [§13](../BATON_SPEC/13-data-model.md) or
[§14](../BATON_SPEC/14-api.md) when its build ticket implements it.

## Pending tables

A roleless dashboard session records its person and provider, not a key fingerprint or a key role.
Key-opened sessions record the attached person when known, separately from the opening key.

| Table | Key | Other fields / meaning |
|---|---|---|
| `people` | `id` | display name, retirement |
| `person_keys` | `fingerprint` | person, SSH public key reference, attachment path and time; not a role |
| `linked_identities` | `(issuer, subject)` | person, kind, verification and attribution |
| `attach_codes` | code hash | person, expiry, minting principal, used time |
| `notifier_keys` | `(repository_id, fingerprint)` | public key and lifecycle |
| `personal_channels` | `(person_id, channel_id)` | kind, identifier or secret reference, verification state |
| `notification_preferences` | `person_id` | event routing and quiet hours |
| `notification_verifications` | `(person_id, channel_id, repository_id, version)` | code hash, expiry and attempts |
| `sealed_secrets` | `(person_id, repository_id, name)` | purpose, version, recipient fingerprints, inner hash, ciphertext, update time |
| `sealed_secret_versions` | `(person_id, repository_id, name)` | high-water version, including tombstones |

Roster and notification delivery records are attestations (R-BTN-181), not another membership
or delivery ledger.

## Pending routes

| Route | Caller | Input | Result | Rule |
|---|---|---|---|---|
| `GET /v1/needs-you` | notifier | `?due=1` | Due entries, verification work, recipient and channel projection; no cursor | R-BTN-209 (not built, B-487) |
| `GET /v1/login/forge/{host}` | public | sign-in request | provider redirect | R-BTN-155 |
| `GET /v1/login/forge/{host}/callback` | public | OAuth callback for that request | roleless tab session after verification | R-BTN-155 |
| `GET /v1/person` | person key or its session | — | own record | R-BTN-206 |
| `POST /v1/person/attach-codes` | person key or its session; eligible forge session or administrator for first-key mint | — | one-time code | R-BTN-206 |
| `POST /v1/person/keys` | new SSH key signing its redemption request | attach code | attachment | R-BTN-206 |
| `GET/PUT /v1/notify/preferences` | person SSH key | preferences on write | own preferences | R-BTN-207 |
| `GET/PUT/DELETE /v1/notify/channels/{channel}` | person SSH key | channel properties on write | own channel metadata or acknowledgement | R-BTN-207 |
| `POST /v1/notify/verifications` | notifier | person, repository, channel, version and code hash | verification record | R-BTN-207 |
| `POST /v1/notify/channels/{channel}/verify` | person SSH key | code | verification acknowledgement | R-BTN-207 |
| `POST /v1/notify/channels/{channel}/test` | person SSH key | — | test request acknowledgement | R-BTN-207 |
| `GET /v1/repositories/{repository}/secrets` | person SSH key | — | own secret metadata only | R-BTN-208 |
| `PUT/DELETE /v1/repositories/{repository}/secrets/{name}` | person SSH key | sealed upload on put | version metadata | R-BTN-208 |
| `GET /v1/repositories/{repository}/notifier-keys` | person eligible to seal there, notifier or owner | — | current notifier public keys | R-BTN-208 |
| `PUT /v1/owner/{repository}/notifier-keys` | `approvers.members` | notifier public keys | acknowledgement and event | R-BTN-188, R-BTN-208 |
| `GET/PUT /v1/repositories/{repository}/notification-secrets/{person}/{name}` | notifier | rewrap on write | ciphertext and metadata on read; acknowledgement on write | R-BTN-208 |

The existing `POST /v1/repositories/{repository}/attestations` gains the notifier and
sync or CI writers for the respective attestation types in R-BTN-181.
