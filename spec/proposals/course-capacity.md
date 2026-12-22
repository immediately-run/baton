---
title: "Draft amendment: station capacity, course admission and leg concurrency"
description: "A full station pauses new starts across its course. Work already admitted can keep moving. Each leg can separately limit how many claims may run it at once."
---

**Status:** Draft for review, unbuilt; tickets: none yet.

## What happens at capacity

Suppose eight tickets are waiting for review and two reviews are running. The station has a
capacity of eight and the review leg has a concurrency limit of two.

| Event | Waiting | Review slots held | New tickets |
|---|---:|---:|---|
| Initial state | 8/8 | 2/2 | Wait |
| An implementation already underway delivers another ticket and suspends | 9/8 | 2/2 | Wait |
| One review finishes and its slot is taken by a waiting ticket | 8/8 | 2/2 | Wait |
| Another review finishes and its slot is taken by a waiting ticket | 7/8 | 2/2 | May start |

The ninth arrival is valid. A third simultaneous review is forbidden. At seven waiting,
the course can admit work even with both reviewers busy, provided all other stations have
room and the first leg has a free slot.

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
| `capacity` | Any station except an end | Soft limit on tickets waiting here. Reaching it closes course admission. |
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

**Occupancy.** Count each live, admitted ticket at its recorded station once while it has
no active claim. Include holds, blocks, backoff, waits for selection, and waits for a
person. A claim removes the ticket from the waiting count; suspension or release counts it
where it rests. Done, withdrawn and absent tickets contribute nothing. A pending ticket at
`start` contributes nothing even if a leg is already queued. Thus a backlog of 500 unstarted
tickets cannot fill its own entrance. Count across all pages, independently of leg choice
and the number of block reasons.

**Course gate.** With any station capacity configured, intake is `closed` exactly while
one or more such stations have `occupancy >= capacity`. It reopens as soon as every
limited station is below its limit. There is no timer, manual reset or reservation of
future arrivals. A station at capacity accepts every otherwise valid arrival. Closing
intake never interrupts a claim, refuses an internal move, or prevents an admitted
ticket being claimed again, including at the start station.

While closed, omit pending tickets from recommendations, automatic claims and launch
candidates. Refuse an explicit first claim with `not-eligible`, rule `course-full`,
class `capacity`, and the limiting stations with their counts. Apply this to named,
join and session claims, and to own and inherited expedite. Urgency orders eligible
work. It cannot confer admission. No override or `advice-overridden` path applies.
An otherwise eligible admitted ticket later in the ordering must remain discoverable,
even at a result limit of one.

**Work outside a claim.** Two other events can establish admission:

- If Baton initiates work with a [person leg](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4),
  check intake, mark the ticket admitted, queue the question, count the wait and start its
  expiry clock atomically. While closed, retain the pending selection without issuing a
  question. Revisit pending selections in normal order on reopening, rechecking after
  each admission. Existing questions and answers keep their normal rules.
- Preserve [R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1): an accepted import of
  prior progress or an applied external arrival records work that has already happened,
  even during closure. Mark the ticket admitted and count its resulting position. Merely
  posting evidence or requesting reconciliation never grants admission.

**Progress risk.** Suppose a station at `1/1` holds A and A needs a new ticket B in
the same course. B cannot start and A cannot leave. Show this in **Needs you** with
the station, A, B and the dependency path, using the existing bounded
[wait traversal](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6) and its
truncation indicator. Clear the notice when the wait or closure ends. The notice itself
never holds a ticket or affects occupancy. An owner can correct the dependency, drain
other work where possible, or raise the limit in the course file. Even inherited expedite
cannot bypass closure.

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
| Claim | Check admission, the leg slot and all existing gates in one transaction. Commit the claim, admission and reservation together or none of them. A replay of a successful request returns its original claim. |
| Start the reserved leg | Use the claim's existing slot once. Recheck all applicable gates, excluding the claim's own reservation from competing usage. |
| Finish only | Record the arrival and free the slot together. A claim waiting between legs holds no leg slot. |
| Start a subsequent leg | Acquire its slot before issuing the run id. A refusal leaves the accepted arrival intact. Suspend and hand off at that station under [§9.3](../BATON_SPEC/09-claims.md#sec-9-3). |
| Combined finish and start | On success swap slots atomically, counting a same-leg continuation once. On refusal neither half commits; the holder reports completion separately before suspending. |
| End, release or reap | Free the reservation or running slot at end or reap, except that a pending fence retains it until [fence clearance](../BATON_SPEC/09-claims.md#sec-9-5). Elapsed time alone frees nothing. |

Refuse a competing claim or start with `not-eligible`, rule `leg-full`, class `capacity`,
leg id, slots held and limit. Neither new gate spends an attempt or a run, writes a
prerequisite block, or creates a hold. Never wait on a lease for a slot. A runner retries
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
  reservations atomically. Lowering a station limit can close intake immediately. Refuse a
  new or reduced leg limit below current usage, including reservations and pending fences;
  report the leg and usage. Track assignments even for unlimited legs. A removed leg's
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
  limiting stations, station `occupancy` and `capacity`, and leg `slots_held` and
  `max_concurrency`. Return `null` for omitted limits. Keep `resting`, `claimed`, queue
  depths and `state.at` intact. Expose pending starts separately. Queue notices must use
  the actual intake state. Respect existing visibility limits on holder and ticket details.
- **Course map.** For station mode, supersede [B-577](../../tickets/B-577.mdx)'s busiest
  outgoing queue estimate with the station's own counts. Show `8/8`, an accessible label
  and the legend: quiet below 80%, amber from 80% to below 100%, red at or above 100%.
  Preserve overflow such as `9/8`; leave unlimited stations neutral. Show leg usage on
  the leg, distinct from its blocked state. Name every full station on the course detail
  and the reason for paused starts on [B-660](../../tickets/B-660.mdx)'s card.

## Verification before adoption

Exercise the following cases on both hosts. Compare indexed matching with the shared
eligibility function and stored counts with an independent count from the underlying records.

1. Replay the opening example, including a second full station. Draining only one keeps
   intake closed. A stale offer made before closure fails at commit. A successful claim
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

On adoption, amend the owning rules above, [§1](../BATON_SPEC/01-what-baton-is.md#sec-1)
(R-BTN-45 and R-BTN-50), the data model, refusal table, decisions, vocabulary and
verification gates together. Record the new course-wide gate in the product and
architecture guidance: it restricts a first claim even when the ticket lock is free.
Allocate scenario ids at implementation.
No running course changes as a result of this draft.
