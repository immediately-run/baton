---
title: "Proposal — multi-tenant deployment and admission limits"
description: "A deployment that serves several tenants as a router in front of single-tenant Batons, and the Worker's rate limits and failure filter within a tenant."
---
# Proposal — multi-tenant deployment and admission limits

**Status:** scheduled — [B-45](../../tickets/B-45.mdx), [B-46](../../tickets/B-46.mdx)

Its parts move into BATON_SPEC §2 when built.

BATON_SPEC [§2.2](../BATON_SPEC/02-deployments.md#sec-2-2) states what a tenant is and that
nothing crosses one. This page holds what a deployment serving several tenants would add, and the
rate limits of [§2.3](../BATON_SPEC/02-deployments.md#sec-2-3) that no code enforces yet. Rule ids
are labels here; each stays defined in §2.

## Many tenants is a router

R-BTN-135 (proposed):

- **Tenant ids.** [R-BTN-135](../BATON_SPEC/02-deployments.md#sec-2-2) defines the object names
  and handshake. A tenant id matches `^[a-z][a-z0-9-]{0,31}$`, is never reused, and retiring
  a tenant deletes its objects' storage.
- **The router.** A deployment serving several tenants maps each host, one to one, to a tenant
  record (id, origin, secrets) the operator holds, and adds per-tenant caps: requests
  (`rate-limited` with `retry_after_s`), row writes and storage (`quota` until the day turns or
  space is freed). It changes no route, token format, signature base, CLI command, configuration
  file, wire field or rule. It serves `https` only, and tenant hosts sit under a registrable
  domain on the Public Suffix List that serves nothing else.
- **What the deployment holds across tenants**: only the per-IP rule, caches of public data keyed
  by the exact URL fetched (a CI key set by its key-set URL, never its issuer's name), and each
  tenant's credential snapshot for the failure buckets, keyed by origin.
- A rule that reads or writes another tenant's state, or depends on how many tenants a deployment
  serves, is refused in review; sharing across tenants is federation, which Baton does not do.

R-BTN-136 (proposed):

- A deployment serving several tenants keeps one set of host values per tenant in the operator's
  record, outside tenant storage, so each tenant has its own GitHub App.
- The secret sink gains `operator`, which authenticates the tenant's account at the operator,
  never with a Baton key.
- The operator provisions and retires tenants. Moving a tenant: the operator provisions the
  target; the tenant's administrator runs R-BTN-88's freeze, seal, export and import.

R-BTN-2 (proposed): a deployment serving several tenants runs on a paid plan and shows each
tenant its own usage counters only.

### Origin and tenant isolation evidence

[B-45](../../tickets/B-45.mdx) builds this untested extension of
[S-BTN-111 tenant admission](../BATON_SPEC/15-verification.md#scenarios). The existing header
test is not evidence for the isolation gate. Exercise two local hosts, on both runtime hosts
as B-45 requires:

| Scenario | Sets up | Expects |
|---|---|---|
| Tenant isolation (extends S-BTN-111) | Present one tenant's signed request, API key, MCP key and session to the other tenant; send a request for a foreign URL host | The signed request is `unauthenticated` (`@authority`); each foreign credential is refused like an unknown one of its kind; the foreign URL host returns `404`; the receiving tenant's state is unchanged |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-130 | A request is served only at its origin and authenticated only in its tenant; no data crosses tenants | The tenant-isolation extension above, not the header-only S-BTN-111 test |

## Admission limits within a tenant

Not built (B-46): the Worker forwards every request that passes its route's first check.

- **A per-IP rule** (a Workers rate-limit binding keyed `<host>|<ip>`) applies only to
  unauthenticated requests, never to the two forge-notification routes, whose bodies R-BTN-73
  caps instead.
- **Authenticated calls** are limited to 600 a minute per credential, keyed by origin and
  credential, counting only requests the object verified.
- **Failed verifications** count in two buckets: (origin, credential id, client IP) and (origin,
  client IP). A credential id is an SSH keyid or the `<id>` of a `bak_` or `brt_` bearer, an MCP
  token `bmcp_<id>_<secret>`, a session cookie `bds_<id>_<secret>` or a pending sign-in
  `bps_<id>_<secret>`; CI tokens, App deliveries
  and forge notifications count in none. Beyond 60 failures a minute in a bucket, the Worker
  checks that bucket's requests for the rest of the minute against a snapshot of the tenant's
  whole active credential set, fetched at most once a minute and again at most once every 5 s on
  a request that matches nothing; unmatched requests during a re-fetch are forwarded at most one
  a second per bucket. It refuses `unauthenticated` only the failing requests: a request that
  verifies is never refused by a bucket. The check is a filter; the object verifies every
  forwarded request in full (R-BTN-13).
- **Lease upkeep** — heartbeats of an existing session, `advance`, `end`, release
  acknowledgements; not a first heartbeat, which creates a session — is never refused by a
  per-tenant cap. It has its own buckets: 30 calls a minute per live claim, spent only by its
  holder; 30 a minute plus 10 per live session per credential for sessions holding no claim. An
  exhausted bucket answers `rate-limited` with `retry_after_s`. The sidecar coalesces
  ring-triggered heartbeats to one per 10 s per session, except a ring carrying a `release`.
- **Per-credential caps** (R-BTN-149, proposed):

  | Cap | Limit | Past it |
  |---|---|---|
  | live runner rows per credential | 64 | the 65th first heartbeat `quota` |
  | new sessions per credential per day | 200 | the 201st first heartbeat `quota` |
  | non-upkeep row writes per credential per repository per UTC day | 50,000 | `quota` for that credential until 00:00 UTC |
  | a credential's heartbeat declaration and report writes per UTC day | 50,000 | dropped, the lease kept, the heartbeat answered `declarations: 'quota'`, until 00:00 UTC |
  | a repository's non-upkeep row writes per day | 150,000 | raises `baton.write-budget` at 80% |

  Neither write budget refuses owner or administrator writes, or the repository's sync key or CI
  identity. A heartbeat writes `last_seen_at` only, unless its declared capabilities, tags,
  courses or settings hash changed or it carries reports; those further writes are what the
  declaration budget counts.
