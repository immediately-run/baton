---
title: Runner-key occupancy trace model
description: B-741's reference traces for settling occupied places and sampled alternatives.
---

Replay events in commit order, clamping each timestamp to the previous one.
For every adjacent pair, reconstruct the held places after the first event.
Enumerate the assignments on tiny graphs; in production, use capacitated flow
instead. Integrate the resulting target vector and actual counts over this
half-open span. An end removes one place, not one leg; a retry is a new place.
Multiple mutations at the same time add no elapsed time. A read adds a
hypothetical endpoint without changing the trace.

| Trace | Expected integral |
|---|---|
| A starts twice at 0, one ends at 10, other ends at 12 | 22 slot-ms, not 12 |
| A and B have weights 2:1, two interchangeable places for 3 ms | Target 4:2 slot-ms |
| A and B have weights 1:0, B is the only alternative on one of two places | Target 1:1 place; B gets only unavoidable residue |
| X can serve B or C, Y only A; X and Y each have one place | B and C together get at most one place |
| A takes 100 hours on one place against equal B, then B takes 100 one-hour turns | Balances return to zero; equal service, unequal claim counts |
| B leaves after A's 100 hours; C joins while A stays | Recenter A alone to zero; C inherits none of B's credit |
| 10, pause at 20, resume at 25, clock steps back to 19, end at 30 | No paused entitlement and no double-charge through 25 |

The model compares integrated vectors, not just endpoint counts. Outside work
is pinned before comparing alternatives. Fixed-point rounding happens once per
target vector, with deterministic largest remainders; multiplying this rate by
elapsed time makes splitting a span at a retry, read or hour boundary lossless
at the stored precision.
