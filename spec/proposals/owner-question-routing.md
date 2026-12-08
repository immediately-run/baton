---
title: "Proposal — a question for the owner is a person leg"
description: "Legs that need the owner's choice strand tickets: a fix runs before the question exists, or ends with no next leg and Baton closes the ticket at fixed. The spec already chose one way to ask a person, R-BTN-116's person leg, but create-pr never uses it; the review and fix questions were built on posted decisions, which the spec retired. This proposal puts a person leg in create-pr, routes to it at the leg's arrival, takes its question from the asking leg's output, and retires the posted questions."
---

# Proposal — a question for the owner is a person leg

**Status:** scheduled — [B-521](../../tickets/B-521.mdx), [B-522](../../tickets/B-522.mdx), [B-523](../../tickets/B-523.mdx), [B-524](../../tickets/B-524.mdx)

The owner decided D1 to D7 on 2026-12-06 (the decisions are at the end). Written on
2026-12-06 by the bering supervising session at the owner's request, for a dedicated session to
turn into a spec amendment and tickets ([its handoff](../../docs/plans/handoff-2026-12-06-owner-question-routing.mdx)).
It supersedes the unwritten proposal of
[the 2026-12-03 owner-questions handoff](../../docs/plans/handoff-2026-12-03-owner-questions.mdx)
for routing; that handoff's delivery half (decision packets, urgent pushes) stays its own topic.

It amends [BATON_SPEC §6.4](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)
([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)),
[§5.8](../BATON_SPEC/05-courses.md#sec-5-8) ([R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8)),
[§4.4](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-4)'s board post, and
[§7.1](../BATON_SPEC/07-conditions.md#sec-7-1) ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1)), and the
create-pr contract in [the standard courses](../../docs/standard-courses.mdx).

## The cases

Every one of these ended with an open question for the owner and a ticket that no leg could move.

| Ticket | What the review said | What happened next | Where it ended |
|---|---|---|---|
| B-380 (#617), B-381 (#615), B-382 (#614), 2026-12-03 | blocking comments "Owner decision — leave for the owner"; no `review-question` output | fix legs found no answer and pushed nothing; B-381 and B-382 cycled run-tests, review, fix | B-380 `suspended:fixed`, no next leg, `baton.missing-next` |
| B-400, B-371, 2026-12-05 | verdict `owner`, a `review-question` output | a fix leg was offered and ran (a later claim, about an hour on), with no decision ever opened | `suspended:fixed`, no next leg, `baton.missing-next`; shown closed at `fixed` |
| B-394, B-56, B-492, 2026-12-05 | `changes`, with the open findings the owner's | fix ran, pushed nothing | the same |
| B-501, 2026-12-05 | verdict `owner`, a `review-question` output (14:30 UTC) | no decision opened; the owner's answer (option 0, which the head already implemented) reached the PR only as a relayed comment at 15:56, which is not an answer; `fix` was claimed at 16:39 and failed in 29 seconds | `error.blocked`, held `baton:retries`; landed by hand (16:48) and merged at 17:09, then `baton:retries` answered at 17:10 only to clear it. Question to merge: 2 h 39 min, for a head that needed no change |

Each was found only because a supervising session read the leg archives. The board showed five
of them as closed, and `baton owner resolve` cannot reopen a ticket that has no open decision.

## What the spec says

- **One primitive.** [R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4) is "the one way a course
  waits on a person": a leg `"kind": "person"` with `"asks"`, which no runner can claim. While it is
  the queued leg the ticket waits unheld, listed under Needs you
  ([R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3)) with its question. The answer is a
  `std:decision@1`; Baton applies it as the leg's arrival at the outcome the option names. A
  person leg may expire to a default outcome.
- **The decision record** ([§91](../BATON_SPEC/91-decisions.md)): "Chose one way to ask a person,
  a person's leg answered by a `std:decision@1`, over posted decisions as a block kind, light
  questions and choice stations."
- **Posted decisions are retired.** R-BTN-78 ("posted decisions block") was retired on
  2026-11-01 (B-166 part 1, B-161 "One primitive"); its replacement is the queued person leg's
  question, and "`hitl.decision`, the `decision` block kind and `ticket_decisions` go with it"
  ([the history](../BATON_SPEC_HISTORY.md)).
- **What queues a person leg** is a verdict of the selector
  ([R-BTN-205](../BATON_SPEC/05-courses.md#sec-5-3), `specified`, not built; umbrella B-351, none of its seven
  parts done) or a route (R-BTN-83). R-BTN-116 itself is `partly B-352`.

## What is built

- **create-pr already has one person leg, and build-app has another.** create-pr's `confirm`
  (B-257) runs from `delivered` to `confirmed | filed` with `kind: person`, `asks: owner`,
  `answer_source: person` (`src/defaults/course-pr.ts`; S-BTN-232, S-BTN-67), and build-app has
  `decide` at `stuck` (the history's B-165 entry). But no person leg serves review or fix:
  `review` is autonomous, and `fix` may raise `interact` but has no person leg to route to. Part 1
  adds a second person leg to create-pr; it does not introduce a new mechanism.
- **B-437 and B-449 built the questions as posted decisions**, after R-BTN-78's retirement. The
  sync reads git and posts `review-question-<n>` (B-437) or `fix-question-<n>` (B-449) in its
  `stations[].decisions`. Two older create-pr decisions are posted the same way, and Part 5 must
  retire or move them too: `review-rounds-<n>` (leg `adjudicate`, options `merge`, `owner` and
  `round`, which grants one review run; B-110, `roundsDecision`) and `run-tests-unreachable` (leg
  `run-tests`, option `skip`, asked when the gate cannot test several arena PRs;
  `unreachableDecision`). B-456's `mergeOwnerDecision` (#574) would be a fifth; core stores them in `ticket_decisions` (`src/core/blocks.ts`) and a fix
  leg reads the answer from `decision_answers` (`src/defaults/review-question.ts`). Only
  `docs/standard-courses.mdx` describes them; §4.4 still carries the `decisions?` field and no
  rule says what an open one blocks.
- **The leg's own result does not wait.** A review answering `owner` reports `next: fix`
  (`positionOf` in `src/defaults/stub-runtime.ts`), and Baton's course history is the authority on
  where a ticket is (R-BTN-39, [§1](../BATON_SPEC/01-what-baton-is.md)), so `fix` is ready at
  the arrival. In the cases above the decision never reached the ticket at all, because the sync
  that would post it does not run that code (see *Verified*).
- **A fix that only finds a question ends with `next: null`** when its head is unchanged since a
  green gate (`mayWait` in `stub-runtime.ts`), expecting the sync to match the branch to a
  completed review and a green marker and post `fix-question-<n>`. When any of the sync's
  content checks fails (`course-pr.ts`, the `fallback()` path), nothing is posted, Baton raises
  `baton.missing-next`, and the ticket reads as closed at `fixed`.
- **Core's own owner decisions are a different thing and work:** `baton:retries`,
  `baton:no-progress` (R-BTN-163) and `implement-dependency-<n>` (§5) are raised by Baton or the
  dependency check, not posted by the sync. This proposal leaves them alone, but the spec must
  say where they live (gap 1).

### Verified (2026-12-06, from the tickets' history and the sync's logs)

1. **Why no `review-question-<n>` opened on B-400, B-371 and B-501.** The bering session's
   hypothesis (the sync's placement is not applied for a ticket Baton already places) is wrong:
   `Blocks.posted` (`src/core/blocks.ts`) stores the sync's `stations[].decisions` for every live
   ticket, and a posted decision writes a `decision-opened` history row. None of the three
   histories has one, so no sync ever posted the question. A second guess, a review from
   `reviewed` to `reviewed` that the `station_questions` query in `syncRecord` would skip, is
   also wrong: every review that output a `review-question` started at `fixed` or `pr-open`.

   **The cause is the sync's CLI pin.** `baton-sync.yml` runs `.baton-cli` checked out at
   `d8f10fc0` (#415's merge, 2026-11-24; pin moved on 2026-11-25 in `dd6be9bb`). B-437, which
   builds the review question (`02cc06f7`, 2026-12-01; the `station_questions` read in
   `6065e428`), is not in that commit, and nor is anything that reads `review-question`. Core and
   the runners run newer code: the review suspends with the output and queues `fix` (`next_leg:
   fix` in each history), and the pinned sync then places `fix` ready, as it did before B-437.
   It was not a race: each fix claim followed a sync (B-400: review ended 14:52, sync 15:17, fix
   claimed 15:19; the sync's `position-disagrees` row is that sync).

2. **Which of `fallback()`'s conditions failed on B-394** (fix run 5, claim 1350). None ran.
   `noPushPlacement` and the `fix-question-<n>` decision came with B-449 (`eb5748d4`,
   2026-12-02), and `d8f10fc0` has neither `noPushPlacement`, `fix-question` nor `fix-start`. The
   fix (17:22 to 17:24 UTC on 12-04, output `fix-start`, no next leg) ended `suspended:fixed`
   expecting the sync to place it; the pinned sync placed nothing new, and Baton raised
   `baton.missing-next` at 17:45. The same holds for B-400 (fix runs 4, 5 and 8) and B-371 (fix
   run 8).

**What this changes.** The proposal still stands: the spec retired posted decisions, and routing
at the arrival removes the dependence on any sync. But the interim was never live, so the cases
are evidence of version skew between the sync and the runners as much as of the design. Moving
the pin is a `.github/` change and the owner's call. Until the pin moves or Part 2 lands, every
`owner` review and every no-push fix on green strands its ticket the same way.

## The gaps in the spec

1. **Two mechanisms, one claimed.** §4.4's `stations[].decisions` survives R-BTN-78's retirement
   with no rule, and the built review and fix questions depend on it. Core's own decisions
   (`baton:*`, `implement-dependency-<n>`) are described in R-BTN-163 and §5 but not as one kind.
2. **create-pr does not use the primitive.** R-BTN-131 and the standard courses never name a
   person leg, or say how review's `owner` verdict or a fix that finds only the owner's findings
   reaches one.
3. **A working leg cannot hand off to a person.** An autonomous leg that needs one raises
   `error.needs-person` (R-BTN-195), which records a condition and routes nowhere. A leg that
   reports no next leg at a station that is not an end is not a rule either: it is
   `baton.missing-next`, a notice.
4. **The question's source.** R-BTN-116 has the ticket source post the question, its text in git.
   Here the question is a leg's output (`std:review-question@1`), and no rule lets a person leg
   take its question from an earlier leg's output.
5. **The interim depends on the unbuilt selector.** R-BTN-205 queues a person leg by verdict; until
   it exists, no rule says how a person leg becomes the queued leg in create-pr.

## The proposal

### Part 1 — create-pr gains a person leg

```json
"decide": { "kind": "person", "asks": "owner", "from": ["reviewed", "fixed", "adjudicated"],
            "to": ["reviewed", "fixed", "adjudicated"], "label": "The owner decides" }
```

Its options (D1, decided 2026-12-06): **fix** reaches `reviewed` and queues `fix` with
the answer as its input, as B-437's answer does today. **retest** reaches `fixed` and queues
`run-tests`, then `review`, granting one review run where the rounds are spent (it replaces
`review-rounds`' `round` and the fix question's `review`). **accept** reaches `adjudicated` and
queues `merge` with the findings answered as they stand (it replaces `review-rounds`' `merge` and
needs no new approval rule). There is no park option: "park" is one option on Baton's own
questions, decided once in B-544, and an unanswered `decide` already waits in Needs you; to stop
a ticket the owner uses `baton ticket hold`. Expiry (D2): none by default.

### Part 2 — route at the arrival, never by the sync

- A review that answers `owner` (every open blocking finding the owner's) reaches `reviewed`
  with `decide` as the queued leg, in the same transaction that accepts its result.
- A fix that finds only the owner's findings open and pushes nothing reaches `fixed` with
  `decide` queued, instead of `next: null` and instead of `error.blocked`. The leg says so in its
  result; the runtime's no-push check (B-231) still blocks a fix that had ordinary work and did
  none of it.
- Until the selector is built (gap 5), a runner leg's result may name a person leg as its next
  leg, and Baton queues it; it still never offers one to a runner. One sentence in R-BTN-116,
  retired with R-BTN-205's build (D3).
- **No end strands a ticket.** A runner leg's result with no next leg at a station that is not an
  end, in a course that declares a person leg from that station, queues that leg with the
  question "what next?" instead of raising `baton.missing-next` alone (D4).

### Part 3 — the question comes from the asking leg

A person leg may declare `"question_from": "<output name>"`, an output of schema
`std:review-question@1` from the leg that queued it. Baton builds the question at the arrival:
`id` from the leg and run, the finding and question as bounded display text, each option mapped
to one of the person leg's outcomes by the course (not by the leg's text). The ticket source may
still post a question for a person leg that has no `question_from` (R-BTN-116 unchanged).

**Trust:** the question and finding are a leg's text: bounded, validated in `src/core/validate.ts`,
shown with `textContent`. An option chooses among the course's outcomes only; the leg cannot add
one. The answer is a `std:decision@1` from a person R-BTN-181 admits, `human: true` where the
policy says so (R-BTN-194); a comment on the forge is never an answer.

### Part 4 — a working leg that needs a person routes there

`error.needs-person` from an autonomous leg, in a course whose leg declares
`"needs_person": "<person leg>"`, ends the leg at its station with that person leg queued and
the error's detail as the question; otherwise it is recorded as today (D5). `fix.md`'s "note the
open question in the PR body and proceed" becomes "end with the owner's question".

### Part 5 — retire the interim

- `review-question-<n>` and `fix-question-<n>` stop being posted; `stations[].decisions` leaves
  §4.4 and the sync. `ticket_decisions` keeps only core's own decisions, and the spec says so in
  one place (gap 1): R-BTN-163 for `baton:*`, §5 for `implement-dependency-<n>`.
- Open posted questions on live tickets at the cut-over are moved to `decide` by a migration, or
  answered first (D6).
- Tickets stranded at `fixed` today (B-394, B-400, B-56, B-371, B-492) are reopened by the owner
  ([B-447](../../tickets/B-447.mdx)'s `ticket adopt --at reviewed --next decide`, or by hand) once
  `decide` exists.

### Out of scope

Delivery: how the owner learns of a question (Needs you today; a decision packet or an urgent
push later) is [the 2026-12-03 handoff](../../docs/plans/handoff-2026-12-03-owner-questions.mdx)'s
second half and the notifier's ([personal secrets](personal-secrets.md#delivering), fieldhouse
FLDH-77), never core's.

### In-flight work and how it fits

Open on 2026-12-06 and handed over by the bering session. None should land as it is, because each
adds or reads a posted decision; each is reworked onto `decide` (D7).

| Work | What it does now | Under this proposal |
|---|---|---|
| B-456, #574 (`claude/B-456-merge-owner`; dirty, about 895 commits behind) | merge posts `merge-owner-<n>`, bound to a PR and head: land by hand, permit this head, or send to fix | merge's result queues `decide` at `adjudicated`, its question from a merge output (Part 3). "Permit this head" is `accept`, and "send to fix" is `fix`. "Land by hand" is no option: the owner merges and Baton reads the merge (B-404's `merged-by-hand`). New requirement: an answer that permits a merge names the head it was asked about, and a moved head voids it. Keep `merge-owner.ts`'s parser and tests where they still fit. |
| B-465, #586 (dirty; stranded at `fixed`) | the merge agent reads the `merge` answer of `review-rounds-<n>` from `decision_answers` | merge reads `decide`'s recorded `std:decision@1` answer instead. Its own open question (the forge's merge API checks the head, not the base) is separate from routing and stays the owner's. |
| #613: B-473, B-474, B-475 (clean; "do not merge without a yes") | B-474 lands `.baton/` PRs through B-456's decision | B-474 depends on Parts 1 to 3 in place of B-456. B-473 and B-475 do not touch routing. |
| B-56 (`claude/B-56-debugger`; no PR) | Needs you and `baton:*`; changes `cli/decisions.mjs` and `src/core/blocks.ts` | it keeps `baton:*`, which this proposal keeps. Land it before Part 5, and rebase Part 5 on it. |
| B-371, #653; B-492 (`claude/B-492-remove-mirror`) | delivery (§6.4), and `questions.ts` with the person-leg tests | sequencing only: B-371 edits §6.4 beside R-BTN-116, and B-492 touches what Part 1's tests touch. |

## How the cases would have gone

| Ticket | With this proposal |
|---|---|
| B-400, B-371, B-501 | review `owner` → `decide` queued at the arrival, with the review's question; no fix runs; the owner answers in Needs you or `baton decision answer`; `fix` runs with the answer |
| B-394, B-56, B-492 | fix finds only the owner's findings → `decide` queued at `fixed`; nothing is closed |
| B-380 (2026-12-03) | the same as B-394; B-381 and B-382 stop cycling once review answers `owner` (Part 2) |

## Silent failures and the tests that catch them

| Failure | Test |
|---|---|
| A fix is offered while a question is open | scenario: review `owner` → no runner leg ready until the answer |
| A ticket reads closed at a non-end station | scenario: a no-next result at `fixed` queues `decide` |
| A leg's text adds an option or names `merge` | unit: `question_from` maps options only to the course's outcomes |
| A comment or a runner's push answers the question | scenario: only a `std:decision@1` from an admitted person closes it |
| A posted `decisions` entry still blocks after the cut-over | scenario: a board post with `stations[].decisions` is refused (S-BTN-392) |
| An answered question is asked again | scenario (B-437's, kept): the same finding and question do not reopen |

Scenario ids come from the scan when the tickets are written (R-BTN-31).

## Decisions for the owner

- **D1 — `decide`'s options: decided.** Fix, retest and accept, from `reviewed`, `fixed` and
  `adjudicated`, with no park option. The owner, 2026-12-06, in the owner-question routing
  session: "Take the recommendations for D1 and D7". Rejected: fix, retest and park, which needed a
  new rule letting an answer set a hold; and fix and retest only, which left `review-rounds` as a
  posted decision.
- **D2 — expiry: decided.** None: an unanswered `decide` waits in Needs you until the owner
  answers, and `baton ticket hold` stops a ticket. The owner, 2026-12-06, in the owner-question
  routing session, chose "No expiry (Recommended)". Rejected: expiring to retest or to fix after N
  days (no park outcome exists to expire to, D1).
- **D3 — before the selector: decided.** A runner leg's result may name a person leg as its next
  leg, and Baton queues it and never offers it to a runner: one sentence in R-BTN-116, retired
  when R-BTN-205's selector is built. The owner, 2026-12-06, in the owner-question routing session,
  chose "Allow it now (Recommended)". Rejected: waiting for B-351.
- **D4 — no-next results: decided.** A runner leg's result with no next leg at a station that is
  not an end, in a course that declares a person leg from that station, queues that leg with the
  question "what next?"; a course with no such leg keeps `baton.missing-next`. The owner,
  2026-12-06, in the owner-question routing session, chose "Queue the person leg (Recommended)".
  Rejected: refusing such a result as `error.contract-output`.
- **D5 — `needs_person`: decided.** Build Part 4 now: `error.needs-person` from a leg that
  declares `"needs_person": "<person leg>"` queues that leg with the error's detail as its
  question, and create-pr's `fix.md` ends with the owner's question instead of proceeding. The
  owner, 2026-12-06, in the owner-question routing session, chose "Build Part 4 now
  (Recommended)". Rejected: leaving autonomous legs as they are.
- **D6 — the cut-over: decided.** A migration moves each open posted question on a live ticket
  (`review-question-<n>`, `fix-question-<n>`, `review-rounds-<n>`, `run-tests-unreachable`) to a
  queued `decide` with the same question, its options mapped to fix, retest or accept
  (`run-tests-unreachable`'s `skip` to retest, the gate waived as now). The owner, 2026-12-06, in
  the owner-question routing session, chose "Migrate open questions (Recommended)". Rejected:
  answering them first and switching on an empty set.
- **D7 — the in-flight work: decided.** Rework B-456, B-465 and B-474 onto `decide` as the
  table under *In-flight work* says, and close #574 and #586 unmerged once their tickets are
  rewritten. The owner, 2026-12-06, in the same words as D1. Rejected: landing B-456 now and
  moving it at the cut-over.
- **The sync pin: moved and reverted.** On the owner's word ("move the pin now") #704 moved
  `baton-sync.yml`'s CLI pin from `d8f10fc0` to `6d4dbc8c`. The first sync there read baton's PRs
  over REST in 491 requests (B-269) and refused at its 500-request budget, posting no board, so on
  the owner's word #706 moved it back the same hour. The interim questions stay unplaced until the
  reader fits its budget. The owner chose the fix on 2026-12-06: fieldhouse's forge gate admits a
  fixed allowlist of read-only GraphQL documents, kept in Baton's `src/shared/`, and Baton's reader
  goes back to GraphQL for them. That narrows the 2026-11-19 "cut graphql" ruling to everything else.
- **Amended in the spec PR (immediately-run/baton#711), 2026-12-06.** The owner ruled, in the
  spec-amendment session, on what that PR's reviews left open; the history entry quotes each.
  - **D1:** `decide` also leaves `pr-open` ("decide leaves pr-open (Recommended)"), where the
    test gate's several-PRs question asks; there `retest` is the waiver, and `accept` admits no
    head, so `merge` merges nothing and asks again ("option 1").
  - **D3:** kept beyond one sentence ("Keep it (Recommended)"): the finishing `advance` carries
    `next?` (R-BTN-63), such an arrival needs no verdict (R-BTN-72, R-BTN-205), the claim ends
    there (R-BTN-71), and nothing starts while the person's leg is queued (§6.6 rule 1).
  - **Parts 1 and 2:** an option may grant a leg at its `max_runs` one more run ("Keep grants
    (Recommended)"), which `decide`'s `fix` and `retest` give `review` at the round limit;
    `accept` admits the head of the last run Baton recorded before the answer ("Last recorded
    run's head (Recommended)"); `adjudicate` leaves `create-pr` ("Remove it in B-524
    (Recommended)").
  - **Part 3:** `question_from` is a list of `{output, option?}`; an entry without `option`
    supplies text only, from the new `std:owner-question@1`. B-456's merge asks that way, as D7's
    table says ("Merge output, per D7"; "List + text-only schema (Recommended)"), and so does the
    test gate (`gate-question`).
  - **Part 4:** no binding replaces a routed `error.needs-person` ("needs_person wins
    (Recommended)"); `fix.md` changes with B-523 ("With B-523 (Recommended)").
  - **D6:** a post carrying `stations[].decisions` is refused at once, with no drop period
    ("Refuse at once"), once every sync's pin has moved to a CLI that posts none ("sequence it
    after the sync pins move, which delays B-524 until Baton's pin can move").
