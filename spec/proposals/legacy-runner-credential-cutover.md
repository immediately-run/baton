---
title: "Proposal: legacy runner credential cutover"
description: "Replace legacy bearer and seeded SSH runner credentials without widening grants or stranding runners."
---

# Proposal: legacy runner credential cutover

**Status:** scheduled — [B-410](../../tickets/B-410.mdx). The owner merged this design on 2026-12-15 (#877).
This design changes no running instance; B-410 builds it. It supersedes the proposed sequence in
[Bearer-key migration](../BATON_SPEC_HISTORY.md#migrations-the-implementation-still-carries), not the ordinary SSH and API-key
rules in [R-BTN-159](../BATON_SPEC/11-people.md#sec-11-1).

## How the runner gets its key

The operator replaces the credential on the runner host. The host generates an API key in its
runner-only secret store using R-BTN-159's local key creation; only the public line goes to
Baton. An administrator stages the successor against one identified legacy credential using
the activity-derived grant plan below. Neither a legacy bearer nor a seed signature can mint or
fetch a successor. Do not copy the existing signer, expose the new secret to a leg, or log it.
Store only the public line, the binding between credential IDs, and non-secret rollout state.

[Registration tokens](../BATON_SPEC/08-runners.md#sec-8-2) are for enrollment in one arena;
they do not preserve one runner's grants across several arenas or reconstruct its historical
scope. A signed exchange would add a self-service minting path and a recovery protocol for a
lost secret response. Operator provisioning needs neither. Use API keys for ordinary seeded
workers so they converge on the same path as bearer workers and the old all-arena seed route
can be removed. Replacing a seed with an ordinary granted SSH key is appropriate for duties API
keys cannot do, but is not the automatic migration. Before moving a runner that syncs, delivers
or takes trusted legs, the operator moves those duties to explicitly authorized SSH or CI
identities as applicable. Never copy those duties into the API-key grant.

## Grants at migration

- Start by recording, on both hosts, successful heartbeats (only for arenas whose courses the
  heartbeat declared) and successful claims (only for the claimed arena). Attribute observations
  to the credential authenticated at the time, not the runner row's current credential. Keep
  the last observed time for each credential, arena and eligible declared capability, and a
  separate last-activity time so an empty declaration still counts. An eligible declaration
  was allowed by the credential's effective policy in that arena at the time.
- Collect a full 30 days before freezing the grant plan at Baton's migration clock. Today's
  mutable runner settings rows do not prove which capabilities were declared on which arena
  at an earlier claim. Do not backfill by joining old claims to current declarations. If the
  collection window is incomplete, delay migration rather than guessing.
- For each legacy credential, stage one grant per active arena with an observation in the 30
  days preceding the freeze. Use only capabilities observed there in that window, intersected
  with the legacy credential's authority at the freeze. Never reinstate a revoked credential or
  grant, or migrate an exceptional capability that requires separate authorization. Carry over
  no stronger concurrency limit. Evidence in one arena cannot authorize work in another.
- When the operator provisions a successor, create its grants atomically using the frozen
  migration time for `accepted_at`. Recheck revocation, narrower bounds and current policy
  before creating the grants; staging or retrying must not restore a grant an owner revoked,
  widen a narrowed grant, change `accepted_at`, or produce a second successor.
- Each newly created grant is active and raised separately for that arena's owners to confirm
  or revoke. Confirmation closes the review; it does not activate or widen the grant. Use
  today's owner grants listing and Needs you if the conditions-only listing has not landed;
  otherwise use its conditions. Show credential IDs, affected arena, scope and rollout state,
  not secrets or another arena's activity. Revoking the grant also blocks that legacy credential
  on the arena during overlap, so it cannot bypass the owner's decision.

## Overlap and retirement

1. **Prepare.** Notify arena owners and runner operators before any refusal changes. Provide an
   inventory of observed legacy credentials and affected arenas, policy conflicts, SSH-only
   duties and live claims. The instance administrator sees the full inventory; arena owners see
   their own slice. Credentials with no evidence receive no automatic grant; operators must
   explicitly retire or separately enroll them before final shutdown.
2. **Overlap for at least 30 days after the grant plan freezes.** An operator drains the old
   session (stops new claims and finishes or releases held claims through the existing fence),
   starts the successor, and checks its authenticated heartbeat and readiness in every migrated
   arena. No lease, session secret or fence is transferred to a different key. The owner view
   distinguishes pending provisioning, waiting for first successful successor heartbeat on each
   arena, moved, blocked by policy, and intentionally retired. New-only success and a drained
   predecessor are required to mark a runner moved; neither creating a grant nor a timer counts.
   Preserve existing revocations. Do not use overlap to grant legacy access outside its frozen
   scope; before enforcing a new scope ensure affected work has drained or has an ordinary
   authorized replacement.
3. **Honor `api_keys: false`.** During overlap a legacy bearer is treated as an API key for
   arena policy, not as an SSH key. Refuse its arena work when API keys are off; tenant-level
   runner requests must not let it claim, renew a lease or act there indirectly. Preserve the
   existing fence and reap semantics. Before deploying that enforcement, identify and drain
   affected legacy bearer work and arrange an ordinary authorized SSH replacement or obtain an
   explicit retirement decision; do not turn API keys on to get through the cutover. A legacy
   seed still signs requests during overlap and is not subject to that bearer restriction. An
   API successor receives no grant on a disabled arena; track the SSH replacement or intentional
   retirement there instead. A later policy change applies at the next arena call, not at the
   next migration run.
4. **Retire explicitly.** Once the minimum overlap has elapsed, the administrator can retire
   the legacy paths only when every known credential and arena is moved or explicitly retired,
   no live legacy claims remain, and the owners have confirmed or revoked their migrated grants.
   Otherwise extend overlap and show the outstanding entries. Once retired, reject legacy
   bearer authentication and stop accepting `BATON_KEYS` as an authentication source on either
   host. Do not revive the paths by reseeding or restoring old configuration. Ordinary granted
   SSH keys, registration tokens and API keys are unaffected.

## Multi-arena release note and verification

There is no numeric span to migrate. A multi-arena successor has one independent, activity-bounded
grant per eligible arena; it cannot sync on any of them because it is an API key. An ordinary
SSH replacement follows [R-BTN-102](../BATON_SPEC/08-runners.md#sec-8-2) instead. Release notes
must also state the measurement and overlap windows, the bearer policy rule, the owner review
and retirement gates, and how to keep SSH-only duties running before retiring the seed path.

The implementation must add a clocked fixture for both legacy kinds and both hosts, covering
the 30-day boundary, cross-arena capability isolation, an empty grant, policy conflicts, revoked
grants, and atomic/idempotent `accepted_at`. A cutover scenario must start with an old credential
doing work, drain its lease without weakening the fence, observe the authorized replacement do
work, and prove that both old paths refuse after retirement. Include a multi-arena case and one
that cannot retire because a successor has not yet been observed. Name the scenario in the
implementation and run the prescribed repository checks then.
