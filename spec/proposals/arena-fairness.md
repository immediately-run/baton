---
title: "Proposal: share a runner key's time across arenas"
description: "How a host makes one choice per free slot, how Baton balances hours, and how an operator can check the result."
---

**Status:** proposed — [B-743](../../tickets/B-743.mdx), [B-744](../../tickets/B-744.mdx), [B-745](../../tickets/B-745.mdx).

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

Server accounting and choice are defined in [R-BTN-380](../BATON_SPEC/03-repositories-and-forges.md#sec-3-1),
with [coordinated claims](../BATON_SPEC/09-claims.md#sec-9-1) and the
[controller API](../BATON_SPEC/14-api.md#coordinated-runner-dispatch).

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

Use the [controller API](../BATON_SPEC/14-api.md#coordinated-runner-dispatch).
Before handoff persist intent with a unique request id, generation, round, immutable
roster and filters, winner and incarnation, binding revision and short start deadline.
The selected runner checks its local binding, drain and placement before submitting.
A drain or binding change closes the round before taking effect. Recover ambiguity
through status and, if undecided, close or fenced takeover, not by resubmitting to
discover what happened. Acknowledge only after durably recording the result and
outstanding cleanup. A lost holder occupies only its actual place until end or reap.
On loss of connectivity stop new coordinated starts until reconciled. Back off after
three stale retries and wake on change or within 30 seconds.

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

Independent claimers on the same key can lose fairness; report incomplete participation.
Require compatible server and clients before enabling coordination. An unsupported
peer cannot silently revert to independent polling. Drain before changing dispatch mode.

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

Use the separate server decision and host observation records (R-BTN-380).
Late or lost summaries mean unknown coverage.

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

Accounting and choice are covered by [S-BTN-481](../scenarios/S-BTN-481.md) and [S-BTN-482](../scenarios/S-BTN-482.md). Move each remaining slice into its owning section
and its [scenario](scenarios.md#sharing-a-runner-key) into its own file. Amend §3.1
for the additional ordering, §8 for dispatch and CLI bindings, §9 for claims,
§13 and §14 for storage and wire contracts, and §11 for the operator views.
Keep ordinary recommendation and account-seat decisions in force. Test on
both hosts and exercise real CLI processes with disposable executors.
