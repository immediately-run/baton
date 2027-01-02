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
traffic can never extend the old generation's window. Evaluation of sufficiency, remediation,
and routing at the deadline are course steps, not schema validation.

## Conditional actions and exceptions

The [course adapter](../src/defaults/delivery/deployment.ts) takes a host-resolved candidate
bound to the attempt, plan digest, exact artifact, rollout ID, environment and audience.
Observe-only code holds a reader, not a writer. An installation receipt says which artifact
was installed and when, not that it served traffic; staging or building an artifact proves
neither. An installation observation with a malformed time or generation is ambiguous, not
observed or superseded. Observation, cancellation and requests for exceptions confer no action authority.
The deployment authenticates the permitted answerer and checks the choice and current authority
under [§12.8](BATON_SPEC/12-security.md#sec-12-8). No exception choice declares delivery verified.

Before any dispatch, atomically pin the full intent and stable ID in a durable journal shared
by runners (R-BTN-38). An attempt ID is unique within the adapter installation and yields one
operation ID per action. The precondition is the original target generation, zero only for a
target that has never been changed. A takeover reads the original intent and looks up the
operation first (R-BTN-25); do not change the intent or refresh its precondition in place.
Only authoritative absence permits a separately authorized dispatch of the identical intent.
A pending, refused, failed, superseded or ambiguous result does not dispatch. Unknown transport
outcomes and mismatched receipts are ambiguous. A recorded failure requires a new authorized
attempt to deploy the same artifact. Keep credentials outside the journal and receipts.

The destination, not Baton's claim fence (R-BTN-46), enforces action scope, deduplication and
the generation comparison atomically with the effect. Stop and rollback bind to the exact
deployed candidate and generation. If a replacement wins the race, the old intent is superseded
and changes nothing. Cancellation starts by reconciling; an absent operation may still be in
flight. Until an authoritative stop or rollback receipt joins to the exact affected generation,
remediation is unconfirmed. A retry of remediation looks up its own receipt first, since its
effect may already have superseded the original deploy. A confirmed rollback receipt must name
the restored rollout and its artifact name and digest under the new generation; it does not
restore old exposure evidence.
Where atomic guarding or authoritative lookup is unavailable, observe and escalate instead.

The [disposable reference destination](../src/defaults/delivery/reference-deployment.ts) keeps
one monotonic generation per environment, including overlapping audiences, and retains operation
history for the life of the destination. The [local SQLite journal](../src/defaults/delivery/sqlite-journal.ts)
persists intents across runner restarts and refuses to pin inside a caller's transaction.
A production integration supplies its own shared journal,
durable effect history, authenticated ports and traffic evidence. No live backend is installed.

See [S-BTN-497](scenarios/S-BTN-497.md) for shared-release and evidence refusal examples and
[S-BTN-499](scenarios/S-BTN-499.md) for conditional deployment and recovery.
