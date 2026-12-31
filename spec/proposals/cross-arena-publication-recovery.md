---
title: "Proposal: recover a board from a merged cross-arena dependency batch"
description: "Keep unaffected work moving without publishing a missing target, skipping a wait, or treating a partial observation as a snapshot."
---

**Status:** proposed; tickets: none yet.

B-704 builds the advisory check, not this protocol.

## Failure and current response

Arena A lands A1 and A2 together; A2 waits for B1. Arena B lands B1, which waits for A1.
The ticket graph is acyclic. A's sync cannot publish A1 because A2 fails resolution; B's
sync cannot publish B1 because A1 has not been published. Reordering or retrying the same
two posts changes nothing. A missing consent is independent of the order.

On current servers, run the [read-only check](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-4)
to diagnose the batches. For unmerged filings, split and wait for accepted board heads between
groups. For already merged filings, keep the last accepted snapshot; escalate to the arena
owners. A pinned sync client still fails the whole run on the dependency read and must not
filter the ticket list, replace missing dependencies with placeholders, or send fabricated
completion. Pinning a newer preflight CLI alone does not repair the sync. No automated live
recovery is supported by this change.

## Proposed protocol: fenced additive recovery rounds

1. Each arena's configured sync, independently authorized for its own arena, submits a
   recovery candidate for its verified descendant default-branch head, with the normal
   base-head compare-and-set and fresh observation. The candidate lists the full projection
   from the verified source, including each new ticket's actual prerequisites. Recovery
   v1 would publish only new, individually admissible rows, not modify any existing row,
   apply course/config changes, reconcile a station, remove a ticket, or confirm an end.
   Withhold a new row if any referenced target is unresolved, withdrawn without satisfying
   the predicate, or unconsented, or any of its local requirements depends on a withheld
   row. Publication of other new rows must pass the normal graph and write checks.
2. Retain the last fully accepted head and existing rows, positions and gates. Record a
   separate per-arena recovery revision and version/commit for every admitted row; only
   materialize a row from its own arena. Do not mix pending evidence with accepted rows.
   A pending new ID has no claimable row. For an existing ticket whose posted facts may
   differ from its retained row, suppress new claims and advances in recovery until a full
   post judges the new facts; if the source cannot prove which retained rows changed, there
   is no selective recovery. This is a protocol gate, not an owner hold or authority grant.
   Keep unaffected rows claimable at their already-verified snapshot and run ordinary
   prerequisite checks for admitted rows. An existing active leg does not acquire a new
   permission to advance or confirm an end through recovery.
3. Before writing, atomically recheck the full-head base, expected recovery revision, the
   observation and issuer, candidate SHA and existing row versions, live registration,
   consent, target state and graph bounds. A lost response is resolved by reading the
   revision and admitted IDs; a spent or released observation cannot write again. Retry
   with a fresh observation against current heads and revision. If a candidate head changes,
   revalidate all previously admitted rows against the new verified head before admitting
   any more; refuse if it removes or changes one. A cycle or visibility refusal does not
   become closure by waiting. Never make changes in a target arena on behalf of its dependent.
4. Once all targets resolve, send a fresh **complete** snapshot. In one transaction apply
   ordinary acceptance checks and consume the recovery revision, advancing the normal head.
   Only a complete snapshot can apply removals or judge evidence; it still needs the actual
   observations required by R-BTN-10 and R-BTN-62. Persist no recovery revision on refusal.

Before enabling it, separately review the wire format, the per-row claim snapshot and gate
implementation, the source proof, throttling and the observation and compare-and-set rules.
Negotiate an explicit feature between the server and the arena's sync; never interpret an old
board body as additive. While recovery is active, refuse old clients' board writes for that
arena with an upgrade-required diagnostic until an upgraded client completes it. If either
side lacks support, keep the existing whole-post behavior. No feature or recovery write route
has been added by B-704.

## Disposable replay

`test/integration/S-BTN-241.dependency-preflight.test.ts` models the publication sequence
using separate, complete fixture snapshots, not partial posts at the merged head. A and B
start at `...01`, with an unrelated ticket already on each board. Both unsplit posts refuse
in either order. The staged replay accepts A1 at A `...02`; a stale base and a late post using
a released observation leave both boards unchanged. A retry accepts B1 at B `...02`, and
the full A batch accepts at A `...03`. An unrelated claim succeeds and A2 remains blocked
because published B1 is not done. This verifies publication order and existing gates; the
proposed wire protocol, retained-row version proof and recovery-specific gates still need
their own integration tests before rollout to a live arena.
