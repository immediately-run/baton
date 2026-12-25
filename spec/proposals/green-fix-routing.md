---
title: "Proposal — routing a green fix back to the gate"
description: "A red that is only the host's, then a fix leg with nothing to fix, holds a ticket that only an owner can move. Three changes to create-pr's legs end that: the gate reruns a timed-out file alone before it says red, a fix of a head that moved since its red retests it without an agent, and a fix leg may end with evidence that the red is not the change's. Tickets B-495, B-496 and B-497."
---

# Proposal — routing a green fix back to the gate

**Status:** scheduled — [B-496](../../tickets/B-496.mdx) (part 2)

Parts 1 and 3 are built ([B-497](../../tickets/archive/B-497.mdx), [B-495](../../tickets/archive/B-495.mdx)). The owner decided D1 to
D6 on 2026-12-05 (the decisions are at the end). It amends the `create-pr` contract in
[the standard courses](../../docs/standard-courses.mdx) and the course's own files. One sentence
goes to [BATON_SPEC §5.8](../BATON_SPEC/05-courses.md#sec-5-8)
([R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8)). Core is not changed. Written from
[the 2026-12-04 handoff](../../docs/plans/handoff-2026-12-04-fix-routing.mdx).

## The case

On 2026-12-04, B-380 (#617) and B-392 (#628) were stuck the same way.

1. **A red that was only the host's.** The gate tested `4c4916ce` (B-380) and `40b8cd7d`
   (B-392). Both were red only on S-BTN-12's 30 s timeouts in
   `test/integration/create-pr-forge.test.ts` ([B-481](../../tickets/archive/B-481.mdx)): one case on
   B-380 and two on B-392. Those cases pass when their file runs alone. The red markers are `d306d3bd` and `f4d29129`.
2. **The owner's decisions were pushed by hand after the red.** The supervisor's pushes were
   `19afa00a` and `d800af70`, merged as `f8eeca75`, on #617, and `3604d402`, merged as
   `fcfb5f51`, on #628. Each changes the content the gate tested red. Both were pushed with the
   runners' forge login, `immediately-run-worker`.
3. **The fix legs found nothing to fix.** The owner key retried each ticket, which queued `fix`
   again. Each fix leg's stub merged `main` (`8aa40e57` and `869cb9c1`). Each agent ran the
   suite, green on the PR and on `main`, and pushed nothing.
4. **The push check blocked them.** The check is B-231's, as `mustPush` in
   `src/defaults/stub-runtime.ts`. It compares the branch only with the stub's own preparation
   merge. It does not compare it with the tree the red tested. So the leg ended `error.blocked`,
   which held the ticket at `fixed` with `fix` next. Another retry would loop the same way. No act
   an owner key can make today queues `run-tests`.

**Why neither ticket reached the gate.** Two mechanisms come close, and neither applies:

- **The `fixed-by-hand` fact leg** takes `pr-pushed`. That needs a push after the latest
  *changes verdict*, by a forge identity the policy's `forge_identities` does not class `runner` (R-BTN-188, B-560;
  [R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2)). Here there was no changes
  verdict, only a red gate, and the supervisor pushes with a runner's login.
- **B-449's no-push fix question** covers only a head last tested *green*. "Red heads … keep
  their existing gate behavior."

**Which end is right, transient or blocked?** B-231's history entry (2026-11-11) says the push
check fails `cannot-finish:transient`, a counted attempt. Since B-347 (#460, merged
2026-11-27), the stub raises `error.blocked` instead. That ends `released:cannot-finish:blocked`
and is held at once ([§9.4](../BATON_SPEC/09-claims.md#sec-9-4),
[R-BTN-122](../BATON_SPEC/07-conditions.md#sec-7-4)). B-347's brief asked for exactly this: "a
refused push is not [transient]". An unchanged tree does not change when the same leg is
retried, so the later class is the right one. **Blocked is right.** B-347 left no history entry,
so B-495 adds one, and states the class in the course's contract.

## Part 3 first: a head that moved since its red is retested (B-495)

This part comes first because it moves B-380 and B-392 today, without the owner.

**The rule.** It goes in [the standard courses](../../docs/standard-courses.mdx), in the
`run-tests` paragraph's B-231 sentence, and in `fix.md`. It amends B-231's check rather than
adding to it:

> A `fix` claimed at `pr-open` or `fixed`, whose last recorded verdict is a red arena gate, first
> prepares the branch as now. It then compares the candidate (the prepared head, with the default
> branch merged in) with the tree that red tested: the `Baton-Tested-Tree` of the red marker that
> Baton's record names. If they differ, the stub starts no agent. It reaches `fixed`, with
> `run-tests` next, and the detail
> `Retest: <branch> moved since the red at <marker> (tested <tree>, now <tree>)`. If they are
> the same, the agent runs, and a run that pushes nothing beyond the preparation ends
> `error.blocked`, as now (B-231, B-347).

- **Who pushed does not matter.** A person, the supervisor under a runner's login, an earlier
  claim, or a move of the default branch all count. So does any other change to the candidate.
  The tree is the evidence. The login is not.
- **The red comes from Baton's record.** The stub reads the red from the last finished
  `run-tests` run in `previous_attempts`, using the sha that run ended at. It never takes a marker
  found on the branch, which an agent can write. A sha names its commit's trailers exactly. With
  no such run (a red CI check in another repository), the stub works as now.
- **A `conflict` red counts as a tree.** A conflict that someone has since resolved by hand is
  retested. When the stub's own preparation conflicts, the agent runs as now.
- **The home section.** The `create-pr` contract in `docs/standard-courses.mdx` and `fix.md`.
  R-BTN-131 keeps none of the course's contract (2026-11-19).

**Why not a core edge, the fact leg or reconcile.**

- **A core rule** that "a commit after the last verdict queues `run-tests`" would make core know
  a course (values #3).
- **Widening `pr-pushed`** to count a push after a red verdict still drops a `runner`-class
  identity's push and a claim's own commits. Neither stuck case would be seen. The owner kept `pr-pushed`
  as it is (D3).
- **The reconcile leg** weighs evidence the sync keeps
  ([R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1),
  [R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2)). A runner login's push is not
  evidence, and an agent is a high price for comparing two trees.

**Scenario S-BTN-380 (moved since red).**

- A ticket at `fixed` has a recorded red at tree T, and its branch has since gained a commit.
  Its `fix` claim reaches `fixed` without starting the agent, and `run-tests` is next.
- The same ticket with only an empty commit pushed (tree still T) runs the agent. Pushing
  nothing then ends `error.blocked`.
- A default-branch move that changes the merge result retests.
- A marker written on the branch by hand, naming another tree, changes nothing.

**Silent failures and the test that catches each.**

| Failure | Caught by |
|---|---|
| The stub compares against a marker on the branch instead of Baton's record | S-BTN-380's forged-marker case |
| An empty commit counts as a change, and the loop of B-231 comes back | S-BTN-380's empty-commit case |
| The retest skips the agent when the last verdict was a review's `changes` (from `reviewed`), so findings stay open | a unit case: the claim station `reviewed` always runs the agent |
| A green head takes this path instead of B-449's question | a unit case: the last verdict green runs B-449's path unchanged |
| A moving default branch retests forever on a real red | bounded by `run-tests`' 30 runs. The detail names both trees, so a run of retests is visible |

**How the cases would have gone.**

- **B-380 and B-392:** on the owner's retry, the fix stub finds the candidate's tree differs
  from `0aa62335` and from `5b0176a1` (the reds' trees). Both reach `fixed`, then `run-tests`.
- **B-379:** nothing was pushed, and nothing would change unless `main` moved. That case is part 1's.

## Part 2: a fix leg's evidenced "not the change's" end (B-496)

This part catches what part 1 misses.

**The rule.** It goes in [the standard courses](../../docs/standard-courses.mdx) and `fix.md`, in
*A red gate*:

> When every failure the red named passes on the PR head and fails or passes the same way on the
> default branch, the agent pushes nothing. It comments on the PR, as *A red gate* already asks,
> and ends with the last line
> `not-the-change <head> <base> <evidence URL>`: the head it tested, the default-branch commit it
> compared against, and the PR comment giving the suite's result on both. The stub accepts the
> line only if `<head>` is the branch head after preparation, `<base>` is the default branch it
> merged, and Baton's record shows no earlier `not-the-change` from this ticket's `fix` against
> the same red tree. It then reaches `fixed`, with `run-tests` next. A second one against the same
> red tree ends `error.blocked` as today, so B-231's loop stays closed.

- **Trust.** The result on both is the agent's claim. It is recorded and not believed. All it
  buys is one more deterministic gate run, once per red tree, so no verdict ever rests on an
  agent's word (values #4). The stub checks only what it can read: the two shas, and the earlier
  run from `previous_attempts`.
- **"Once per head" means once per red tree.** Each red writes a new marker commit, so the head
  moves on every red. The tree the gate tested does not.
- **The record.** The fix run's output `fix-not-the-change` (`{head, base, red_tree, evidence}`,
  inline, schema in the course) and its end detail. The ticket page lists them, and Needs you
  shows the count when a ticket is held. The output follows the precedent of `FIX_START`.
- **Counting, with S-BTN-371.** `baton:no-progress`
  ([R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3)) counts unchanged suspensions. A
  `not-the-change` end is an arrival, so it does not feed that count. Its own bound is once per
  red tree. The second one is held as `non-retryable:blocked`, which reaches the owner as
  `baton.retries` does now. It does not also count toward no-progress (D4).
- **The home section.** The course contract (`docs/standard-courses.mdx`, `fix.md` and the
  output in `course.json`).

**Scenario S-BTN-381 (not the change's).**

- A fix that ends `not-the-change` with the right shas reaches `fixed`, with `run-tests` next.
- A wrong `<head>` or `<base>` fails the leg `error.contract-output`.
- A second `not-the-change` against the same red tree ends `error.blocked`, and the ticket is
  held.
- After a red on a different tree, a `not-the-change` is accepted again.

**Silent failures and the test that catches each.**

| Failure | Caught by |
|---|---|
| The once-per-tree check reads git (agent-writable) instead of `previous_attempts` | S-BTN-381's second-end case, with a hand-written output on the branch |
| A push and a `not-the-change` line in the same run: the line hides a push | the stub takes the push path. A unit case: a moved head with the line is an ordinary `fixed` |
| The agent claims green on `main` while `main` is red | the gate's rerun judges the tree, not the claim. A red again on the same tree, then a second line, blocks |
| The line accepted from `reviewed` lets a fix skip review findings | the rule applies only at `pr-open` and `fixed` after a red. A unit case at `reviewed` |

**How the cases would have gone.**

- **B-379:** its fix leg reproduced the three timeouts on `main` (`fc337537`). It would have
  ended `not-the-change`, then had one retest. On a loaded vltava2 that retest might have been
  red again, and the second end then holds the ticket for the owner. Part 1 is what removes it.
- **B-380 and B-392:** part 3 fires first, because their trees moved. With part 2 alone, each
  fix agent's green runs on both trees end `not-the-change`, then `run-tests`.

## Part 1: run-tests reruns a timed-out file before it reports red (B-497)

This part prevents most cases. It is placed last in this proposal only because it needs the most
building. Its value is the highest.

**The rule.** It goes in [the standard courses](../../docs/standard-courses.mdx) and
`run-tests.md`, with one sentence added to R-BTN-131's bound bullet:

> A repository opts in through its course entry in `.baton/baton.json`:
> `"test_rerun": {"timeout": "<pattern>"}`. Its test script must write a JUnit XML report to
> `$BATON_TEST_REPORT` when that variable is set. When the suite is red, the stub reads the
> report. If every failing case's message matches the declared timeout pattern, and at most five
> files hold them, the stub reruns each such file alone with `npm run <test_script> -- <file>`,
> each under the gate's bound (R-BTN-131, B-464). If every rerun passes, the verdict is green.
> The marker adds `Baton-Tests-Host-Flaky: <file> <seconds>…` and
> `Baton-Tests-Host: <runner host>`, and the run's output `host-flaky` carries the same. A rerun
> that fails, a failure that is not a timeout, more than five files, or no report leaves the
> verdict red as now. Only the `run-tests` gate reruns: the merge leg's preflight takes its full
> run's verdict as it does today, so a change merges only on a clean green (D5).

- **Not at merge (D5).** A host-flaky green carries a ticket to review, never to a merge. The
  merge preflight runs the whole suite again and reruns nothing; a red there that is not a
  conflict still ends the merge leg `error.blocked`, as now. On a loaded host that holds the
  merge for the owner, as B-377's and B-461's did; [B-481](../../tickets/archive/B-481.mdx) is what
  removes that.
- **The bound.** Each rerun is bounded as the suite is, by B-464's bound: the leg's own, or the
  host's when larger. The reruns run inside the leg's five-hour ceiling. `run-tests` carries no
  `max_duration` ([R-BTN-167](../BATON_SPEC/07-conditions.md#sec-7-5)). Where a repository sets one,
  a rerun that would outlive it is not started, and the verdict stays red. A rerun that outlives
  its bound is red, never a setup failure: the suite has already reached its tests (B-230).
- **The script is the same.** The rerun runs the gate's own script on one file, so the gate's
  script never does less (B-231's rule for `fix`, applied to the gate).
- **Visibility.** The marker is on the PR, and the run's output is on the ticket page and the
  board. The review leg's instructions read the note. The board counts host-flaky greens per file,
  so a file that keeps needing reruns becomes a ticket, as B-481 did.
- **Baton's own repository opts in.** `vitest.config.ts` adds the `junit` reporter when
  `BATON_TEST_REPORT` is set. The pattern is `Test timed out in \d+ms`.
- **The hand rule.** The supervisor's "S-BTN-12 timeouts rerun alone" becomes Baton's. B-481
  stays: it makes those cases fit the per-test bound, and part 1 stops a slow host from costing a
  fix leg meanwhile. This is a sibling ticket, not a wider B-481. B-481 changes test code, and
  this changes the gate.
- **The home section.** The course contract, plus R-BTN-131's bound bullet: "the bound applies to
  each rerun of the gate alone".

**Scenario S-BTN-382 (host-flaky rerun).**

- A suite red only on declared timeouts, whose files pass alone, is green with the host-flaky
  trailers and output, and `review` is next.
- A red with one non-timeout failure stays red.
- A timed-out file that fails alone stays red.
- Six files, or no report, stay red.
- A repository without `test_rerun` behaves as today.
- The merge preflight, red on the same declared timeouts, reruns nothing and refuses to merge.

**Silent failures and the test that catches each.**

| Failure | Caught by |
|---|---|
| An order-dependent real bug passes alone and is laundered green | only declared timeouts are rerun. A non-timeout failure that passes alone stays red (S-BTN-382) |
| A hung file is rescued by a rerun that also hangs | each rerun is bounded, and an outlived bound is red. A unit case |
| A test script that ignores `$BATON_TEST_REPORT` and leaves an old report | the stub removes the path before the run, and a missing report is red. A unit case |
| A repository's report names a file outside the candidate (`../`) | rerun files must resolve inside the scratch tree. A unit case |
| The note is lost, and review sees a plain green | S-BTN-382 asserts the trailers and the output |
| The rerun leaks into the merge preflight, which shares `checkCandidate` with the gate | S-BTN-382's merge-preflight case |

**How the cases would have gone.** B-380's red `d306d3bd`, B-392's red `f4d29129` and B-379's
red on vltava2 were all only S-BTN-12's `Test timed out in 30000ms`. All three would have been
green with a host-flaky note, then reviewed. No fix leg would have run and no ticket would have
been held at `fixed`. Their merges would still have needed a clean full run (D5): a preflight
that timed out, as B-377's and B-461's runs did, still holds the merge for the owner.

## Part 4: the owner override stays the escape hatch

[B-447](../../tickets/B-447.mdx) (`baton ticket adopt --at --next`) is for what nobody foresaw.
With parts 1 to 3 in place, it is not needed for these cases:

| Case | Unneeded because |
|---|---|
| B-380 (#617) | part 1 (its red was a timeout only), else part 3 (`19afa00a` and `d800af70` changed the tree) |
| B-392 (#628) | part 1, else part 3 (`3604d402` changed the tree) |
| B-379 | part 1, else part 2 (one retest) |

## Using B-380 and B-392 as the live test

Part 3 makes the live test simpler than the handoff planned. **Both tickets are part 3 cases.**
Each has a hand push after its red, so whichever ticket is retried first takes part 3's path.
Part 2 can be shown on B-380 only if it lands before part 3. The proposed order is:

1. **Build B-495, part 3.** Once it runs on bering, retry B-392 with the owner key (the released
   CLI's `resolve … baton:retries retry`). Expected: the fix ends `Retest: …` without an agent,
   then `run-tests`. Then retry B-380, with the same expectation. Record both here and in
   [HQ’s intervention log](https://github.com/immediately-run/hq/tree/main/factory/interventions).
2. **Build B-496, part 2.** Its first live case is the next fix leg that finds nothing on an
   unmoved tree.
3. **Build B-497, part 1.** Its first live case is the next run-tests on bering that meets
   S-BTN-12's timeouts. The board should show green with a host-flaky note, then review.

**What counts as failure.** A ticket that goes to `fix` again, or is held without the new end,
is a failure. Record which rule did not fire, and why, before changing anything.

**Deploying it.** All three parts are leg code in `src/defaults/` with the course's files.
Nothing changes in `src/core/` or on the server, so a merge alone does not deploy them. They reach
bering's legs in two steps. The arena's `.baton/courses/create-pr/legs/` must be resynced from the
shipped legs: a `.baton/` PR, which is the owner's, signed where control requires it (B-127). The
runner's CLI pin must also be moved where the runner runs the shipped legs, and the owner approves
that. Part 1 also needs Baton's own `vitest.config.ts` change, which merges as ordinary code.

## Decisions for the owner

Each decision has a recommendation, and each can be answered with one letter. The owner
answered them on 2026-12-05, in a Claude Code session: the recommendation for each, except D5,
which is (b).

- **D1. Order.** (a) Part 3, then 2, then 1, as above. *Recommended:* it frees B-380 and B-392
  soonest. (b) Part 1 first: it prevents the most, but holds the two tickets longest.
  **Decided: (a).**
- **D2. What part 1 may rescue.** (a) Only failures matching the repository's declared timeout
  pattern. *Recommended:* this covers every observed case and never launders an order-dependent
  bug. (b) Any failure whose file passes alone. **Decided: (a).**
- **D3. People's pushes after a red.** (a) Leave `pr-pushed` as it is; part 3 covers these pushes
  at the next fix claim. *Recommended.* (b) Also widen `pr-pushed` to a push after a red gate, by
  an identity not of class `runner`, so a person's push queues `run-tests` without a fix claim.
  **Decided: (a).**
- **D4. A `not-the-change` end and no-progress.** (a) It does not feed `baton:no-progress`; its
  own once-per-tree bound holds. *Recommended:* this needs no core change. (b) It counts as an
  unchanged suspension does. **Decided: (a).**
- **D5. A host-flaky green before merge.** (a) The merge preflight may rescue in the same way. Its
  run is already a second full sample, and the note is on the PR. *Recommended.* (b) The merge
  preflight must be a clean green. On a loaded host, that blocks merges again, as it did for
  B-377 and B-461. **Decided: (b).**
- **D6. The live test.** (a) Retry B-392 then B-380 once part 3 runs on bering. *Recommended.*
  (b) Hold B-380 for part 2, as the handoff planned. That means it waits for both B-496 and the
  resync. **Decided: (a).**
