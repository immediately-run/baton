---
title: "Proposal: share a runner key's time across arenas"
description: "How a host makes one choice per free slot, how Baton balances hours, and how an operator can check the result."
---

**Status:** proposed — [B-741](../../tickets/B-741.mdx), [B-742](../../tickets/B-742.mdx), [B-743](../../tickets/B-743.mdx), [B-744](../../tickets/B-744.mdx), [B-745](../../tickets/B-745.mdx).

## What goes wrong

Two arenas of weight 100 have tests ready. Four claims end one by one. The
session that just finished a ticket can ask again before the other session's
placement probe runs. Each request has exactly one eligible arena. Even perfect
ordering of that request gives the faster session all four places.

The unit of competition is **one runner key on one Baton**, across all courses
and sessions using it. One host controls that key's automatic dispatch. A host
may run one runner with several checkouts, several runners in separate processes,
or both. A dedicated key contributes no time to another key's balance. This is
an opt-in change to automatic selection, with no change to the allocation of
capability seats, provider quotas or the authority of a grant.

For continuously backlogged, interchangeable work at equal urgency, stable
positive weights and capacity, full participation and bounded claim lengths,
the long-run share of occupied time must approach the weight fraction. Two
hours on one slot count as much as an hour on each of two. There is no promise
of equal ticket counts, instantaneous parity or a deadline while a claim runs.

## R-BTN-380: accounting

Use the [claim](../BATON_SPEC/09-claims.md#sec-9-1) as the unit of occupancy.
Charge each active runner claim once, from commit until it stops counting under
R-BTN-4, including setup, chained legs, waits, failures and time awaiting reap.
Use Baton's clock and half-open intervals. Session claims belong to no runner
key. Include named, preferred and older clients' claims on the key in occupancy;
show them separately as work outside automatic selection.

### Measuring an opportunity

Each coordinated grant snapshots the alternatives **before** it consumes
capacity. Keep them with that claim until it ends, even if a later request
can no longer see them. A session busy because of the previous choice has
not stopped wanting work. An outside claim has only its actual arena as an
alternative. These are measurements of opportunities at dispatch, never
promises about future eligibility.

For each arena, measure parallel demand as its occupied count plus the number
of additional **distinct** tickets it could start in the observed openings.
Match passing runner–ticket pairs to free places, respecting declared concurrency,
key and host room. Find a maximum matching for those constraints. Where
simultaneous work also needs seats, machine locks or leg limits, greedily admit
matched pairs in default order against their remaining counts and rematch unused
places once. Never count the same ticket twice. Keep the larger feasible witness
if this approximation would discard an actual winning pair. Record truncation
or approximation. No admission relies on this estimate.

For each occupied place retain the actual assignment and the passing
runner–ticket pairs for that opening, together with the measured limits.
Project the occupied places fractionally onto their recorded alternatives.
Use a flow from places through runner capacity, distinct tickets and arenas.
Use only observed edges: a place can reach a runner observed for that place;
a runner can reach tickets witnessed for it across the occupied samples.
Give each ticket capacity one. Bound each runner by its highest concurrent
capacity in those samples or its actual count if higher. Pin outside work to
the actual assignment and deduct its usage first. Thus if only X can serve
B or C and X has one place, their **combined** target cannot exceed one.
Combining observations over time can overstate simultaneous availability;
mark mixed snapshots and overlapping seat or leg constraints as estimates.
Use opaque internal ticket references only for these current samples.
Cap an arena at the largest of its current occupancy and its remaining
observed limits. Exclude revoked bindings from alternatives. The actual
assignment always fits. Among feasible assignments, maximize total places
for positive weights, then progressively equalize **total places divided by
weight**, freezing arenas at binding constraints and redistributing the rest
(weighted max-min fairness). Divide any unavoidable zero-weight residue the
same way with unit weights. These per-arena totals are the targets. A bounded
flow calculation over places and arenas suffices; no enumeration of schedules.
Idle time earns nothing. A borrowed place with only one alternative accrues
the same target and usage. Absent or incompatible sessions cannot claim
entitlement merely by appearing on a board.

For each arena keep **balance** in slot milliseconds, initially zero:

```
balance += (target places - occupied places) * elapsed milliseconds
```

Settle before changing any input. Use a persisted high-water timestamp per key:
measure through the greater of that timestamp and server time. A backward clock
step contributes zero until caught up. Project unfinished time without writing
on reads. Carry exact fractions or deterministic fixed-point remainders;
allocate indivisible units by largest remainder then arena id so the targets
sum to the covered occupancy. Rollback, replay and restart preserve that sum.

### Keeping scores comparable

Keep the historical integral separate from the scheduling balance. At a
grant include current offers, active alternatives and continuing participants.
Keep a score across empty refills, staggered ends, cleanup, busy members,
timeouts and incomplete samples. These gaps alone add no entitlement.
Retire a participant when no active sample includes it and either its last
binding is removed or a complete comparison finds no work for it. A complete
comparison requires all its configured members present, healthy and with
room to compete, no temporarily missing lock or seat, and no truncated search.
The absence of an offer on a sibling's refill is insufficient.

On membership change, subtract the same weighted mean from every continuing
normalized score (`balance / weight`); start entrants at zero. Treat zero
weights as a separate group with unit weights. Project this change for advice
without writing. Preserve relative scores of continuing peers. Never clip a
measured service difference: on one place, 100 hours for A can require 100
successive one-hour claims for B. Repetition must still yield half each.
For an estimated opportunity report the uncertainty and limit its effect
to the lifetime of the sampled claim; never extrapolate a past offer into
a later claim. Retain the resulting balance under the same comparison rules.

Start a fresh comparison after a day with no claims **and** no participating
sessions, at a real weight change for a
participant, or when enabling coordination. Same-value writes and process
restarts preserve scores. On migration or adoption count existing claims from
first observation as outside work. Mark pre-installation and mode-off periods
unmeasured. Use the same hooks for shadow adoption, automatic completion,
release and reap. On a change of holder key settle both keys first and transfer
occupancy as outside work without moving balances. Re-keying the same credential
preserves attribution. Retirement removes offers immediately. Purge clears the
arena's samples, rollups and scores and removes it from alternatives, starting
a new coverage interval for affected keys. Never reuse data on re-registration.
Derived state stays out of owner exports (R-BTN-88); import starts a fresh epoch.

## Choosing the next claim

Use the actual [matching rules](../BATON_SPEC/06-prerequisites-blocks-advice.md)
on each available runner with its own grants, declarations and leg restrictions.
Find its passing offers per arena. Respect every existing gate, selection
want, intake rule, recovery exception, watermark, candidate bound and override.
Exclude unavailable runners and claims that would exceed either ceiling. Do
not infer demand from board-ready counts. Several sessions or courses for one
arena give it **one** weight. Until B-580 moves the ceiling to the key, enable
coordination only for keys whose effective grant ceilings all agree. Check
again at commit. A mismatch stops coordinated starts with a configuration
diagnostic, leaving lease upkeep and the ordinary ceiling checks intact.

1. Retain the best urgency class across the offers (effective expedite,
   including inheritance and its bound, then join priority as in R-BTN-61).
   Higher urgency can delay ordinary work. Charge it like any other work.
   Apply join and selection semantics only where implemented. A join that
   supplies capability needs explicit request identity and a capable runner;
   never infer one for an unnamed claim.
2. Among peers prefer positive weights to zero. Pick the arena with the largest
   balance divided by weight; for an all-zero choice substitute one for each.
   At equal scores prefer the smallest `(occupied + 1) / weight`, then the
   arena least recently granted, then arena id. Compare ratios without rounding.
3. Use the remaining R-BTN-61 order inside that arena. Among runners for
   the same offer, preserve the largest matching of remaining free places
   to distinct offers, then prefer the runner serving fewer other eligible
   arenas, then runner id. Decide again after each grant, including
   when filling several places in one clock tick. Never preempt a claim.

Example: with four places, equal weights and both able to take four, the first
four grants at one instant split two each. With one place, after A uses 60
minutes, balances are −30 and +30 minutes. B may take six successive ten-minute
claims before the next tie. If B can take only one place on a four-place key,
use the other three for A. When B has no runnable work A may use all four.
No ticket waits solely to make a chart look balanced.

For example, X can serve A or B and Y only A. If A wins, give A to Y
when both runners can take that offer and both places are free. X can now
serve B. If X takes A while Y is busy, the alternative B survives with that
claim. Filling Y later cannot delete it. With simultaneous one-hour rounds
and weights 2:1, the targets are 4/3 for A and 2/3 for B while both can
compete; B should receive two of X's first three hours.

With weights 3:1, let Y refill first each hour while X spends one second
cleaning up. X should give B about half its time. Forgetting B each time
Y refills would let A win every comparison on X.

## One decision across sessions

The host runs one cooperating dispatcher per key. A dispatcher is a client of
Baton's advice, never a lease holder on another runner's behalf. Disable independent
automatic polling in enrolled sessions. Before **each** refill, including after
a release, collect the current scope of every enrolled session. Check placement
for one free place once on the host. A sibling's earlier lack of space when the
host was full cannot disqualify it now. Recheck actual executor health, drains,
pauses, withdrawals, filters, concurrency and available local checkouts. Preserve
the difference between a healthy executor with no space and a failed executor.
An unresponsive member times out after five seconds and is retried at the next
round. Do not wait on a known bad member every round; probe it independently
on bounded backoff. Separate slow health probes from the response deadline.
Keep heartbeats, fencing, end delivery and cleanup independent of dispatch.

Limit new work by the smaller of reported free space and the host budget
less outstanding placements, running work and pending cleanup. Count each
once. Treat a full host separately from a failed probe: refresh stale zero
declarations by acknowledged heartbeat before comparing members. An idle
member must yield transferable machine locks between rounds. Rotate first
access among healthy contenders for each free singleton on each opening,
persisting the cursor; transfer only after verified release and withdrawal.
Only the actual holder declares it. Never take a lock from a running leg.
When the holder finds no passing work, immediately try the next contender,
at most once each in a round. Report competing singleton requirements as
restricted placement: rotation shares opportunities only. Time proportionality
excludes work behind such mutually exclusive declarations. Use one compatible
runner where that work needs weighted sharing.

### Wire and recovery

Use distinct versioned actions under `/v1/runner/dispatch/`, with signed POSTs
and strict schemas. Negotiate the protocol explicitly (R-BTN-197); never send
an extension an older `/claim` could ignore. Authorize control and advice to
that machine key only. Keep one durable generation and monotonically increasing
round number per key, one outstanding round and one exclusive host controller.

1. `open` uses compare-and-swap on the last generation, with a unique
   operation id. A takeover atomically closes any unresolved old round and
   fences its later writes. Replays cannot advance the generation again.
   The host holds the exclusive lock across recovery and dispatch.
2. `advise` reads one snapshot without reserving or writing. Supply the
   generation, next round, host room and at most 32 distinct current runner
   ids with incarnation, arena scope, optional leg filters and applicable
   deadlines. Reject a larger roster at enrolment; never silently truncate.
   These can only narrow declarations. Verify key, origin, current grants and
   incarnation; reject foreign ids without disclosing them. Return the winning
   runner, binding, ticket, queued leg, position version and any join id, or
   no offer, with per-member `eligible`, `empty` or `unknown` observations.
   Protect the reply and scope as private control data.
3. Before handoff persist intent with a unique request id, generation, round,
   immutable roster and filters, winner and incarnation, binding revision
   and short start deadline (at most 30 seconds from advice). The selected
   runner checks its local binding, drain and placement before submitting
   `commit` with its own runner authentication and the complete intent.
   Validate current generation, round, identity, deadline and exact scope.
   Recompute the decision, including timed gates, in the ordinary claim
   transaction. A mismatch closes the round as stale without a claim.
   Otherwise commit the charge, evidence, claim and terminal outcome together.
   Only a single-member request may select directly in `commit` without
   prior advice, under the same checks and intent protocol.
4. `status` only reads. `close` atomically seals a specified unresolved round
   against any later request, or returns its committed reference if it won
   the race. A drain or binding change closes the round before taking effect.
   A member timeout, lost response or controller restart requires `status`
   and, if undecided, `close` or fenced takeover before refilling. Do not
   resubmit a possibly unsent claim to discover its outcome. Reconcile a
   committed claim through its holder's current lease and existing recovery
   rules. Never redispatch from a receipt. A lost holder occupies only its
   actual place until end or reap; healthy siblings may use other room.
5. Bind terminal outcomes to the canonical request and runner incarnation.
   Exact replays return the original result reference or closure; altered
   duplicates fail. Retain the latest unacknowledged result across takeover;
   require durable local acknowledgement before advancing. The controller
   can acknowledge after durably recording the reference and outstanding
   cleanup, without waiting for an absent holder. Older rounds
   stay fenced by high-water marks even after receipt pruning. Never reuse
   a generation across removal, restore or disable/re-enable. On loss of
   connectivity stop new coordinated starts until reconciled. Back off
   after three stale retries and wake on change or within 30 seconds.

The controller closes a no-offer round with its original scope. Baton rechecks
before recording exclusions; a changed answer causes a fresh round. Notify
each member only of its own outcome. Only a confirmed empty observation with
no outstanding work advances that member's R-BTN-72 idle timer. An eligible
loser stays available. Unknown, placement pause or transport failure resets
the timer. The final idle check also requires a fresh comparison. Coalesce
idle rounds and respect existing polling intervals.

Use a distinct durable intent kind and request namespace. Coordinated recovery
may never call ordinary `/claim`, including after downgrade or when the old
request appears unsent. Local orders and other participating overrides still
acquire host placement through the dispatcher and count against its budget.

Ordinary APIs retain their existing contract, including named work, local
orders, preference lists and advice overrides (R-BTN-45). A deployment with
independent claimers on the same key can lose fairness; report incomplete
participation. Never translate stale advice into a ticket failure or a gate.
Distinguish coordinated decisions from ordinary merged positions in R-BTN-368:
record the method and winner, exclude them from ordinary inversions and
never invent an ordinary rank or advice override. Preserve genuine overrides.
The host must explicitly enable coordinated dispatch. Require compatible server
and clients before enabling it. An unsupported peer cannot silently revert to
independent polling. Drain before changing dispatch mode.

Keep work bounded by the roster, active claims and existing indexed offer
prefixes. Batch runner-independent data only; share no filtered answer
between different scopes. Retain the pressure and recovery paths past the
ordinary prefix. Bound the parallel-demand estimate to the first 32 passing
tickets per runner and arena; report a lower bound if cut. Choosing a first
offer still requires the ordinary matcher. No history scans, periodic
per-ticket writes or new idle heartbeat
queries. Use R-BTN-196 for invalidation, including current restrictions and
timed changes; never cache a winner across calls. Keep R-BTN-87's budgets.

## One CLI runner serving several arenas

Allow one installation to bind several operator-selected checkouts on the
same origin and key under a single identity, one executor and one concurrency
limit. Require compatible trust, isolation, tags and capability declarations.
Never union different privilege sets. Incompatible contexts use separate
sessions with coordinated dispatch. A grant alone never enrols an arena.

Key course lookup, source and executor inputs, pins, checkout locks, state,
order queues and recovery by arena as well as course and claim. Resolve the
offered ticket's arena before opening any checkout. Keep control credentials,
other checkouts and siblings' state outside the leg. Refuse ambiguous bindings,
aliasing checkouts, wrong origins and unsupported isolation before claiming.
Revalidate each binding on restart; a stale course or refused grant excludes
only that binding from new offers. Never substitute another arena for a lost
binding. Preserve the single-checkout command and one writer per checkout.

Negotiate per-binding heartbeat results before enrolling multiple checkouts.
Authenticate the runner first. Process upkeep for still-authorized claims
independently of a refused declaration. Drop refused bindings from offers,
apply existing loss and fence rules to affected work and return scoped errors.
A rejected binding cannot suppress a sibling renewal or supply its permissions.
Intersect effective capabilities with that arena's own grant at every use.
Never weaken whole-runner authentication or extend a lost lease.

## What an operator sees

The dispatcher sends `observe` under the same signed control protocol for
mode changes, excluded or missing members, health and filter reports and
rounds without a grant. Accept one bounded summary per key and round, coalesce
unchanged idle reports, and deduplicate by generation and sequence. Record
server facts (considered scopes, committed decisions, gate results and
closures) separately from host statements. Late or lost summaries mean
unknown coverage. Observation alone cannot affect advice or renew a lease.

Provide a bounded administration read and a Runners view with a time window
(default 24 hours, up to seven days). For each key show participation, ceilings,
active counts, sampled demand and weight, actual and target occupied hours by
arena, share of the same measured total, current balance and last decision.
Show outside work, missing samples, mode changes, unavailable members, stale
advice and the time and reason of each last observation. Distinguish a missing
or filtered session from an observed gate refusal. Include links to permitted
claims. Show no percentage with a zero denominator.

Integrate the sampled targets in force then, including weight changes. Split
at UTC hour boundaries; return whole buckets plus the current partial hour,
stating effective bounds and gaps. Keep seven days plus the open bucket.
Restrict cross-arena reports to administrators. An arena
reader sees only its own observed occupancy and local exclusion reasons; omit
other arenas' identifiers, totals, balances, weights and inferable shares.
Enforce this projection before caching, pagination, links, errors, ETags
and events. Keep control data out of ordinary runner logs and ticket history.
Preserve existing disclosures under R-BTN-179 and R-BTN-368. No control
action, secrets, private paths or ticket bodies in the read.

## Delivery

Move each implemented slice into its owning section and the corresponding
[scenario](scenarios.md#sharing-a-runner-key) into its own file. Amend §3.1
for the additional ordering, §8 for dispatch and CLI bindings, §9 for claims,
§13 and §14 for storage and wire contracts, and §11 for the operator views.
Keep ordinary recommendation and account-seat decisions in force. Test on
both hosts and exercise real CLI processes with disposable executors.
