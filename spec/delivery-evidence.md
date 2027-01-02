---
title: "Production delivery evidence"
description: "The course kit's versioned delivery plan, evidence streams and deployment adapter boundary."
---

# Production delivery evidence

This contract is implemented in the course kit, not in core (R-BTN-98). The kit supplies
the [schemas](../src/defaults/delivery/schemas.ts), pinning and pure validator. Deployments
supply policy, thresholds, clock, authenticated evidence readers and any privileged adapter.
There is no installed delivery graph, default change, write credential or new core gate.
The [proposal](proposals/production-delivery.md) describes the remaining course work.

## The attempt pin

`delivery:plan@1` fixes an attempt ID, start time, approved policy snapshot ID, environment,
explicit audience cohorts, required change IDs scoped to repositories, and any already known
required revisions. Change IDs can be pinned before their PRs exist. Known revisions are
additional requirements, not substitutes for resolving the named changes. Do not select an
artifact by ticket text: resolve it from forge-to-release provenance and pin its digest in
the candidate; bind its rollout ID and generation from the deployment receipt.

The plan specifies request and coverage minima, a functional journey and minimum runs,
named health checks with units, comparison direction, thresholds and minimum samples,
the observation duration, an absolute deadline, an exception route and authority with explicit
response choices, and one admitted source and freshness limit per kind. Counts and durations
are nonnegative safe integers; sampling minima and freshness limits are positive. Coverage and
rate thresholds use integer basis points (10,000 is 100%); latency may use milliseconds.
The window must fit between the start and deadline. Deployment policy must admit the environment,
all cohorts, exception route, answer authority, choices and each source. A plan may narrow a
policy's freshness limit, not widen it. Policy IDs identify immutable configuration versions;
choosing a policy version or admitting a threshold is the trusted host's job, not the ticket's.

Persist canonical bytes and their SHA-256 digest before acting. Canonicalization sorts object
keys and the audience, revision, change, health-check and choice sets; duplicate set members are
refused, and plan arrays must be dense. A retry or takeover compares against the original retained
digest. A material edit is not a retry: the deployment must authorize a new attempt with a distinct
ID before it is pinned.
The new pin needs fresh observations; an old observation cannot be relabeled using ticket text.

## Observation envelopes

The reader resolves a configured source under the deployment's own reach checks, authenticates
the writer independently of the payload, and returns a bounded pointer and exact UTF-8 bytes.
Plan source IDs are aliases, not URLs or credentials. No ticket may supply an alternate reader,
writer or endpoint. The validator checks R-BTN-82 pointer shapes and requires a SHA-256 digest
over the exact body in every case. The adapter enforces actual repository, host or bucket reach
before fetching, including redirects. Release bodies are limited to 8,192 bytes so a single
compact manifest can name all 32 revisions (up to 16 resolved changes and 16 pinned revisions).
Other bodies are limited to 4,096 bytes and a validation batch to 64 observations per kind.
Pinning rejects a plan whose cohort count times health check count exceeds that budget: each
pair needs at least one bucket. When a check needs several buckets to preserve its limit,
the plan and adapter must leave room for them within the same budget.
JSON with duplicate member names is refused at any depth, including escape-equivalent names.
These are bounds for out-of-line evidence, not changes to the inline output envelope.
Raw logs, credentials and customer records stay in their source systems
(R-BTN-33). The validator performs no network access and creates no attestation or permission.

Each kind has a `delivery:<kind>@1` schema with version, kind, observation ID, plan digest and
source observation time. Use epoch milliseconds on the source's authenticated clock, evaluated
against the host-supplied clock. The observation time must be in the attempt, not in the future
or beyond its source freshness bound. Traffic samples also carry the observed half-open interval;
its end must be fresh, after its start, and no later than the observation. Republishing old
telemetry does not refresh its interval. The adapter must supply a consistent read of relevant
observations, including terminal state; an empty response is not evidence that nothing changed.

| Kind | Admitted writer reports | Subject and refusal cases |
|---|---|---|
| Forge | Authoritative forge reader reports a resolved revision bound to required work. | Repository and required change ID must match the plan. Conflicting revisions for one change are refused; PR titles and child completion alone are not facts. |
| Release | Release provenance reader reports the complete revision membership of an immutable artifact. | Match the artifact name and digest. Duplicate members and differing manifests for one artifact are refused. Different artifacts may share revisions; a candidate must independently contain all resolved and pinned required revisions. |
| Exposure | Deployment traffic reader reports eligible and served request counts, rollout state and any replacement. | Match environment, cohort, artifact and rollout ID/generation. Served cannot exceed eligible. A stopped or superseded interval is terminal for that rollout and cohort at its end. Only a superseded interval names a replacement, and within the same rollout ID the replacement generation must increase. |
| Functional | Journey reader reports executions and passes for the named check. | Match the exact traffic subject and check. Passes cannot exceed runs. |
| Health | Monitoring reader reports the check's value, unit and sample count. | Match the exact traffic subject and check. Units must match; basis points cannot exceed 10,000. The deployment defines how the check is measured. |

Duplicate observations deduplicate only when kind, ID, writer and pointer agree; conflicting
reuse of an ID is refused. Within a cohort, intervals of an exposure stream or of one check's
stream cannot overlap. Functional and health samples must be continuously covered by one or
more adjacent exposure intervals with positive served counts for the exact subject. A gap or a
zero-served interval breaks coverage. Missing cohorts and partial exposure are representable;
neither a partial batch nor a well-formed failing sample is delivery success. A replacement's
traffic can never extend the old generation's window.

## Bounded rollout evaluation

The course kit's [reader and evaluator](../src/defaults/delivery/evaluate.ts) use the retained
plan pin and an independently resolved rollout receipt. The course retains the exact artifact
digest, rollout ID, generation and window start; neither a retry nor a later healthy reading
changes them. After completed remediation, retain a fresh start (and the replacement receipt
when applicable), discard earlier check credit, and keep the original deadline. A changed plan
requires a new authorized attempt, not a window reset.

`observeRollout` asks only the pinned exposure, functional and health sources for a consistent
snapshot of the exact rollout, half-open interval and host-supplied `asOf` time. The deployment
collects the telemetry and supplies complete, bounded aggregates aligned to the requested window,
including any stop or supersession of the subject known at `asOf`, even outside the interval.
An unavailable source is not an empty source. `evaluateRollout` validates the batch and applies
the following checks without I/O or clock reads:

- Only whole samples inside the fixed interval contribute. Do not extrapolate or prorate a
  bucket that crosses a boundary. A stopped or superseded subject cannot pass.
- Each planned cohort needs gap-free positive served traffic through the entire interval, its
  own minimum served requests, and its own minimum served-to-eligible ratio over the interval.
- Each cohort needs the minimum successful runs of the prescribed journey. Any admitted failed
  run in the interval fails the check. The journey need not run throughout the interval.
- Each named health check in each cohort needs gap-free coverage for the entire interval and
  its own minimum sample count. Every bucket must meet the limit; averaging a breach away is
  not allowed. Limits and minima are inclusive.

A sound batch with a terminal rollout, failed journey or breached limit yields `failed`.
If an unrelated read is unavailable, the evaluator still returns a failure and its checked
pointers when the available evidence establishes it. A journey or health failure still needs
matching exposure. Otherwise `passed` requires every source, all three checks and the end of
the interval. Invalid or contradictory evidence takes precedence over staleness in the same
batch, independent of sample order.

Until the absolute deadline, incomplete, invalid, stale or unavailable evidence yields
`still-waiting`. The suggested cadence is a quarter of the window rounded down to whole
milliseconds, at least one millisecond and at most one minute, and never skips the window end
or deadline. At the deadline the same deficiencies yield `decision-required`. After the
deadline, do not read again or retroactively pass. If a reset cannot fit, require a decision
immediately. A verdict carries fixed reason codes and up to eight distinct checked pointers
(with explicit truncation), not raw data, exceptions or permission to act. A course still
routes the result and uses the pinned exception policy; the evaluator does not schedule work.

See [S-BTN-500](scenarios/S-BTN-500.md) for executable clock, rollout and remediation examples.

## Conditional actions and exceptions

The [adapter types](../src/defaults/delivery/contract.ts) separate evidence reads from deploy,
stop and rollback. Persist a stable operation ID and full intent before dispatch, including plan
digest, target, artifact, rollout ID and expected generation (zero for a previously absent
rollout). The effect destination must check current authority and generation atomically with
the effect. Reuse an ID only for the identical intent; after a lost reply look it up before
retrying. A null result means no recorded operation, not permission to invent a new ID; if
absence cannot be established, report ambiguity. If the destination cannot enforce the guard,
observe and escalate instead. An observation, cancellation, or request for an exception does
not authorize a write. The deployment authenticates the permitted answerer and checks the
choice and current action authority under [§12.8](BATON_SPEC/12-security.md#sec-12-8).
No exception choice declares delivery verified.

See [S-BTN-497](scenarios/S-BTN-497.md) for executable shared-release and refusal examples.
