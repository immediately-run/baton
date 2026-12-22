---
title: "Draft amendment: station capacity, course admission and leg concurrency"
description: "Producers reserve downstream space before starting. A full station stops incoming work and course admission while allowing departures. Leg concurrency is enforced separately."
---

**Status:** Draft for review, unbuilt; tickets: none yet.

## What happens at capacity

Closing course intake alone leaves every admitted producer free to add to the same
queue. Instead, enforce capacity at **every leg that can feed the station**, before
work begins. When a producer must wait, its ticket continues to occupy its current
station. That station can fill in turn, propagating back pressure upstream.

Suppose station B has eight places. Two already admitted tickets at A compete to move
to B. All other stations have room.

| Event | Tickets at B | Incoming reservations | Used at B | Course intake |
|---|---:|---:|---:|---|
| Initially | 7 | 0 | 7/8 | Open |
| The first producer reserves the last place | 7 | 1 | 8/8 | Closed |
| The second producer waits at A without a claim | 7 | 1 | 8/8 | Closed |
| The first ticket arrives at B | 8 | 0 | 8/8 | Closed |
| A ticket leaves B successfully | 7 | 0 | 7/8 | Open |

Arrival consumes the reservation. There is no race for space after the producer has
done its work. A leg leaving B can still run when B is full, subject to space at its
own destinations and its independent concurrency limit.

## Proposed course file amendment

Add two optional fields to [§5.2, R-BTN-69](../BATON_SPEC/05-courses.md#sec-5-2).
The following excerpt shows independent limits in one course:

```json
{
  "start": "filed",
  "start_leg": "implement",
  "end": ["done"],
  "stations": {
    "filed": {},
    "awaiting-review": { "capacity": 8 },
    "done": {}
  },
  "legs": {
    "implement": { "from": ["filed"], "to": "awaiting-review" },
    "review": { "from": ["awaiting-review"], "to": "done", "max_concurrency": 2 }
  }
}
```

| Field | Applies to | Meaning |
|---|---|---|
| `capacity` | Any station except an end | Hard limit on places Baton can allocate to tickets here and to incoming work. |
| `max_concurrency` | A leg run under a claim, including a reconcile leg | Hard limit on simultaneous claims assigned to this leg across all its departure stations, runners and sessions. |

Both are positive integers. Omission means unlimited. Reject zero, fractions, non-numbers,
values above 10,000, capacity on an end, and concurrency on a person or fact leg. Validate
in the course test and on sync. A rejected file leaves the accepted configuration in force.
Each limit belongs to one arena and course, under the resolved station or leg name.

## Station occupancy and admission

Amend [§5.4, R-BTN-79](../BATON_SPEC/05-courses.md#sec-5-4) and add a claim gate in
[§6.6](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6).

**Admission.** Intake never rejects an otherwise valid filing or sync. A fresh ticket waits
at `start` outside the course's admitted work. For work under a claim, the first successful
claim admits it in the transaction that grants the claim. An offer, selection, queued runner
leg, unsuccessful claim or priority change never admits it. A new ticket created by a
trigger, a parent, or a person follows the same rule. A create-and-claim request must pass
the gate before it can grant a claim.

Record admission with Baton's durable course position. A release before the first arrival,
a retry with an empty path, a self-loop, rework back to `start`, a rename, or removal and
reposting of the same ticket preserves admission. Backfill from Baton's claim and position
history, including active claims, open questions and prior progress. Track admission even
in legacy courses so a later capacity change preserves work in flight. Scope this record
to the ticket's course history; moving to a fresh course starts a new admission. No
ticket-file field or runner-supplied flag confers admission.

**Occupancy.** Count each live, admitted ticket once at its recorded station, including
holds, blocks, waits and claims. Retain the source place until a successful departure
is recorded: a failed run may have to resume there. Completion or withdrawal releases
the place once outstanding claims and fences have cleared. Pending tickets at `start`
use no places. Count across all pages, independently of leg choice and block reasons.

**Station gate.** For each limited station, `used = occupancy + incoming reservations`.
Every allocation must leave `used <= capacity`. Check the following in the same
transaction as the claim or subsequent leg start:

1. A first admission needs a place at `start`. An admitted ticket keeps its existing
   source place. For each distinct limited destination that the leg can reach from
   here, reserve one place. Derive destinations from the accepted course graph,
   including reconcile outcomes. Reuse the source place for a possible return to the
   same station. An unlimited destination or end requires no reservation.
2. Take all needed places and the leg slot together or take none. If any destination
   lacks space, omit that producer from offers and refuse a direct request with
   `not-eligible`, rule `station-full`, class `capacity`, identifying the destinations
   and their counts. Leave the ticket at its source. Apply this to already admitted
   tickets, including retries, priority work and continuations. A full source alone
   never prevents departure.
3. On accepted completion, convert the chosen reservation to occupancy, release the
   old source place if the ticket moved, and free unused reservations atomically.
   A failed or abandoned run retains its source place and releases its reservations
   once the claim can no longer report an arrival. Retain reservations through a
   pending fence. Starting an already reserved run never allocates a second place.

Reserving every possible destination is conservative: a full alternative can delay a
leg even if the run would ultimately have gone elsewhere. A runner's predicted outcome
cannot justify granting the last place to two producers.

**Course gate.** With any station capacity configured, intake is `closed` exactly while
one or more such stations have `used >= capacity`. It reopens as soon as every
limited station is below its limit. Test intake before allocating the first claim's
places. Taking the last place closes intake for the next admission. Closure itself
never interrupts a claim or refuses a reserved arrival. Internal moves remain
subject to the station and leg gates.

While closed, omit pending tickets from recommendations, automatic claims and launch
candidates. Refuse an explicit first claim with `not-eligible`, rule `course-full`,
class `capacity`, and the limiting stations with their counts. Apply this to named,
join and session claims, and to own and inherited expedite. Urgency orders eligible
work. It cannot confer admission. No override or `advice-overridden` path applies.
An otherwise eligible admitted ticket later in the ordering must remain discoverable,
even at a result limit of one.

**Work outside a claim.** Two other events can establish admission:

- Before opening any [person leg](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4),
  reserve space for its possible outcomes, including expiry. On first admission check
  intake and acquire the source place too. If space is unavailable, retain the pending
  selection without issuing a question or starting its clock. Recheck when space opens.
  An answer or expiry consumes its reservation; cancellation releases reservations.
  If a finishing leg requests this question, commit its arrival independently.
- Preserve [R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1): an accepted import of
  prior progress or an applied external arrival records work that has already happened,
  even during closure. Mark the ticket admitted and count its resulting position.
  Reconcile any displaced reservations in that transaction. External work can exceed
  the limit. Show the excess, refuse further allocations there and allow departures
  until space returns. The bound covers Baton-authorized work. Merely posting evidence
  or requesting reconciliation never grants admission.

**Progress risk.** Suppose a station at `1/1` holds A and A needs a new ticket B in
the same course. B cannot start and A cannot leave. Show this in **Needs you** with
the station, A, B and the dependency path, using the existing bounded
[wait traversal](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6) and its
truncation indicator. Clear the notice when the wait or closure ends. The notice itself
never holds a ticket or affects occupancy. An owner can correct the dependency, drain
other work where possible, or raise the limit in the course file. Even inherited expedite
cannot bypass closure.

**Safety and progress are separate.** A cycle of full stations can leave every producer
waiting for space held by another ticket. Surface the waiting tickets, destinations and
capacity holders in **Needs you** when a cycle has no eligible exit. Never break a cycle
by silently exceeding a limit. This draft guarantees bounded allocation; it does not
guarantee automatic progress for every graph. Detecting these waits must include both
capacity and ticket dependencies.

## Hard concurrency on a leg

Add `leg-full` to the [matching gates](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6)
and apply it at [claim and advance](../BATON_SPEC/09-claims.md#sec-9-1). A slot counts
one claim assigned to the leg. The claim reserves its first slot before the first
starting `advance`, so two runners cannot both claim the last place. A reservation is
included in usage even before the run starts. A full leg filters only work that needs it:
omit it from recommendations, automatic claims and launch candidates, and explain it on
the ready list and in `baton leg why`.

| Transition | Required result |
|---|---|
| Claim | Check intake, station places, the leg slot and all existing gates in one transaction. Commit the claim, admission and reservations together or none of them. A replay of a successful request returns its original claim. |
| Start the reserved leg | Use the claim's existing slot once. Recheck all applicable gates, excluding the claim's own reservation from competing usage. |
| Finish only | Record the arrival and free the slot together. A claim waiting between legs holds no leg slot. |
| Start a subsequent leg | Acquire its slot before issuing the run id. A refusal leaves the accepted arrival intact. Suspend and hand off at that station under [§9.3](../BATON_SPEC/09-claims.md#sec-9-3). |
| Combined finish and start | Evaluate the new reservations against the state after the proposed arrival. On success swap places and slots atomically. On refusal neither half commits; the holder reports completion separately before suspending. |
| End, release or reap | Free the reservation or running slot at end or reap, except that a pending fence retains it until [fence clearance](../BATON_SPEC/09-claims.md#sec-9-5). Elapsed time alone frees nothing. |

Refuse a competing claim or start with `not-eligible`, rule `leg-full`, class `capacity`,
leg id, slots held and limit. A capacity refusal spends no attempt or run, writes no
prerequisite block and creates no hold. Never wait on a lease for space. A runner retries
through normal scheduling. Keep runner and key ceilings, `max_runs`, and tenant-wide
[capability seats](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-11) independent.
Session claims count toward leg concurrency even where they take no capability seat.

## Local orders always require a claim

Replace the offline execution exception in [R-BTN-202](../BATON_SPEC/08-runners.md#sec-8-3)
for **every course**, including courses with no configured limits. Keep `baton queue add`,
`list` and `remove`, the order of local preferences, and the normal named claim path.

- If Baton is unreachable or returns 5xx, retain the order across retries and restarts.
  Even an explicit `@leg` with one departure station must wait. Do not launch an executor,
  produce an offline result or spend an attempt because of the outage.
- On reconnect, use the normal claim gates against Baton's current state. Preserve the
  existing distinction between a ticket refusal and runner backoff. If a claim reply
  was lost, retry the same `request_id` under [§9.1](../BATON_SPEC/09-claims.md#sec-9-1).
  Start work only after confirming a valid claim and the accepted starting `advance`
  for that run. An ambiguous response never authorizes speculative execution.
- A run already authorized follows the existing lease, stop and fence rules. Losing
  contact grants no extension and authorizes no subsequent leg.

**Why this matters.** Two disconnected runners can each see the same last free slot.
A later claim cannot undo overlapping execution. Even a checkout showing no limits
can be stale. With one start path, every cooperating runner's execution corresponds to
a run Baton authorized while the claim held its slot. Outside actions remain subject to
the normal evidence rules.

**Rollout.** Drain existing offline runs and reconcile saved results under the old rules
before upgrading. Preserve any unexpected legacy result for operator review; never
automatically execute it again or attach it to a new run. Retire the `local_order`
reporting path in [§9](../BATON_SPEC/09-claims.md#sec-9-1) and
[§14](../BATON_SPEC/14-api.md#sec-14) after migration, preserving historical records.
Upgrade or retire every runner before relying on the guarantee. A server version check
alone cannot stop a disconnected old binary.

## Consistency, compatibility and display

- **One decision per transaction.** Use Baton's authoritative positions and slot holders.
  Update counts on every change to membership, admission, position, claim, fence or
  configuration. Test gates inside the write transaction, including all earlier changes
  within it. Offers reserve nothing. Log `course-closed` and `course-opened` once per actual transition
  from the transaction's initial to final state. A restart must recover the same decisions.
- **Changing limits.** Apply [§5.7 renames](../BATON_SPEC/05-courses.md#sec-5-7) to counts and
  reservations atomically. Before accepting a new graph, account for existing positions,
  possible outcomes of outstanding work, open questions and fences. Refuse a change that
  would leave a new or reduced limit below usage or invalidate an outstanding reservation.
  Report the affected station or leg and usage. Track assignments even for unlimited legs. A removed leg's
  outstanding assignments still count if its id returns before release. Never evict a
  holder or let a rename create a second pool.
- **Existing courses.** Without station capacities, preserve today's `max_queue` behaviour,
  including its strictly-over warning, advisory intake and expedite exceptions. Adding the
  first station capacity explicitly switches admission to station pressure. Leg queue depths,
  warnings and `wip-bound` advice remain; a queue warning alone no longer closes that course.
  Removing the last station capacity restores legacy intake. Show this change in the course
  diff. Never infer station capacities or concurrency from `max_queue`. The new leg gate
  applies independently in either case.
- **Reads.** Extend [§14](../BATON_SPEC/14-api.md#sec-14) course detail and summary, fleet,
  stats and eligibility explanations with the intake mode (`station` or `legacy`), all
  limiting stations, station `occupancy`, `reserved`, `used` and `capacity`, and leg `slots_held` and
  `max_concurrency`. Return `null` for omitted limits. Keep `resting`, `claimed`, queue
  depths and `state.at` intact. Expose pending starts separately. Queue notices must use
  the actual intake state. Respect existing visibility limits on holder and ticket details.
- **Course map.** For station mode, supersede [B-577](../../tickets/B-577.mdx)'s busiest
  outgoing queue estimate with the station's `used / capacity`. Show `8/8`, an accessible label
  and the legend: quiet below 80%, amber from 80% to below 100%, red at or above 100%.
  Explain the split, e.g. “7 at station, 1 incoming”. Show external overflow such as `9/8`;
  leave unlimited stations neutral. Show leg usage on
  the leg, distinct from its blocked state. Name every full station on the course detail
  and the reason for paused starts on [B-660](../../tickets/B-660.mdx)'s card.

## Verification before adoption

Exercise the following cases on both hosts. Compare indexed matching with the shared
eligibility function and stored counts with an independent count from the underlying records.

1. Replay the opening example, including a second full station. Draining only one keeps
   intake closed. A stale first offer made before closure fails at commit. A successful claim
   replayed after closure returns the original claim.
2. Fill the start backlog, then release the first admitted ticket before its first run.
   At a start capacity of one, the same ticket may retry; a fresh expedited ticket may not.
   Repeat with a loop, a held ticket, a person wait, a repost and a restart.
3. Exercise named, automatic, join, session and inherited-expedite starts at equality.
   Include a full page of pending tickets ahead of admitted work. Reproduce the A/B wait,
   raise the limit, and verify that the notice clears without a hold or special claim.
4. Race two claims, then a claim and a continuing advance, for the last slot of a leg
   shared by two stations. Exactly one wins. Cover failed swaps, same-leg continuations,
   hand-off, lost replies, fence clearance, and an independent arena with the same ids.
5. Apply and remove limits with work in flight, rename both a station and a leg, reject
   invalid changes without partial updates, and compare reads across pagination and restart.
6. Preserve the legacy cases in [S-BTN-45](../scenarios/S-BTN-45.md) and
   [S-BTN-408](../scenarios/S-BTN-408.md). In station mode, a queue warning can coexist
   with open intake, and a full station can close intake with no queue warning.
7. With intake closed, apply a legitimate external arrival, reject admission based on
   evidence alone, and defer a new person question. Reopen with one waiting place at
   `start`: only one first question opens before the next gate check sees closure.
8. Replace the offline-start case in [S-BTN-242](../scenarios/S-BTN-242.md). Disconnect
   two runners with explicit local orders for a single-slot leg. Across a timeout, 5xx
   and restart with an old checkout, both orders survive and neither executor starts.
   On reconnect only one acquires the slot. Repeat without limits: both still wait for
   Baton. Preserve [S-BTN-336](../scenarios/S-BTN-336.md)'s backoff case.
9. Lose a claim reply after commit, recover the same claim and verify one reservation
   and one execution. Disconnect during an authorized run: check lease loss and prevent
   the next leg from starting. Upgrade with a saved legacy result and verify it remains
   inspectable without automatic replay.
10. Race admitted producers from different stations for one remaining place. Only one
    starts. The other stays at its source, which can in turn block its producers.
    Test an alternative destination with no space, a self-loop at capacity, failure,
    a pending fence and unused reservation release. Verify no partial allocations.
11. Generate small graphs with branches, joins and cycles. Starting within the limits,
    assert after every Baton-controlled transition that station usage and leg assignments
    stay within bounds. Include a closed wait cycle, an available exit, and a cycle
    mixing a dependency with a capacity wait. Test external overflow separately.

On adoption, amend the owning rules above, [§1](../BATON_SPEC/01-what-baton-is.md#sec-1)
(R-BTN-45 and R-BTN-50), the data model, refusal table, decisions, vocabulary and
verification gates together. Record the new course-wide gate in the product and
architecture guidance: it restricts a first claim even when the ticket lock is free.
Allocate scenario ids at implementation.
No running course changes as a result of this draft.
