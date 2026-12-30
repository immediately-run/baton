---
title: "Proposal — scenarios and gates for designs that are not built"
description: "The scenarios and gates of BATON_SPEC §15 whose subject is a design that is not built and that have no test: each returns to §15's tables, under its id, with the change that builds it."
---
**Status:** scheduled — [B-45](../../tickets/B-45.mdx), [B-77](../../tickets/B-77.mdx), [B-46](../../tickets/B-46.mdx), [R3-1265](../../tickets/R3-1265.mdx), [B-13](../../tickets/B-13.mdx), [B-148](../../tickets/B-148.mdx), [B-149](../../tickets/B-149.mdx), [B-10](../../tickets/B-10.mdx), [B-41](../../tickets/B-41.mdx), [B-21](../../tickets/B-21.mdx), [B-11](../../tickets/B-11.mdx), [B-61](../../tickets/B-61.mdx), [B-62](../../tickets/B-62.mdx), [B-65](../../tickets/B-65.mdx), [B-260](../../tickets/B-260.mdx), [B-25](../../tickets/B-25.mdx), [B-422](../../tickets/B-422.mdx), [B-423](../../tickets/B-423.mdx), [B-137](../../tickets/B-137.mdx), [B-140](../../tickets/B-140.mdx), [B-264](../../tickets/B-264.mdx), [R3-1235](../../tickets/R3-1235.mdx), [R3-1260](../../tickets/R3-1260.mdx), [B-12](../../tickets/B-12.mdx)

Its rows move into BATON_SPEC §15 when built.

A scenario here has no test file and its subject is not in `src/`. The ids are taken: a row
returns to [BATON_SPEC §15](../BATON_SPEC/15-verification.md) under the same id, shortened to
what it establishes and the rules it tests, in the change that makes its test pass (R-BTN-31).
The rows are as they were written for the design, script and expectation in full. A gate is
here when only scenarios on this page prove it.

## Sharing a runner key

The design: [sharing a runner key's time](arena-fairness.md). Tickets: B-741, B-742, B-743, B-744, B-745.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-481 occupied time (R-BTN-380) | parallel claims, waits, replay, restart, rollback, reap, weight change; repeat 100-hour A and one-hour B on one place at equal weight | charges once through removal from occupancy, conserved targets, equal accumulated time at each return to a tie, no credit for a second place a capped runner could never fill |
| S-BTN-482 coordinated choice (R-BTN-380) | one and four places, 2:1 weights, duplicate sessions, urgency, leg filters, absent work and contested requests; flexible X and A-only Y with 3:1 weights and one second of cleanup on X | spare places borrowed, only the winner commits after checking gates; X gives B about half its time despite Y always refilling first |
| S-BTN-483 separate sessions (R-BTN-380) | faster incumbent, full executor, delayed cleanup, singleton handoff, lost dispatcher and reply, incompatible client | each opening considers recovered siblings, a failed member yields, a closed intent cannot commit after takeover, an eligible loser stays available while an idle peer exits |
| S-BTN-484 one runner (R-BTN-380) | identical course and local ticket names in two different checkouts, changed pins and restart | same allocation as equivalent separate sessions, correct binding and isolation through recovery, unsafe combinations refused before claiming |
| S-BTN-485 allocation evidence (R-BTN-380) | two shared keys, a dedicated claim, partial participation, interrupted coverage and a restricted reader | separate actual and target hours per key, outside work and uncertainty labelled, no disclosure by totals or differences |

## Multi-tenant deployment and admission limits

The design: [multi-tenancy](multi-tenancy.md). Tickets: B-45.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-112 one origin per runner and key | a ticket naming another origin; one key started for two origins; `runner register` with no origin | refused naming both origins; exit 2; exit 2 sending nothing |
| S-BTN-113 forge ids | tokens and deliveries with matching paths and wrong ids; renames to a free, a retired and a live path; registrations without ids; a re-identification | mismatches `unauthenticated` or ignored, raised `forge-ids-mismatch`; renames tracked (`repo-renamed`), onto a live path held (rule 13) until confirmed; tombstones; `invalid-params`; re-identified only with `confirm: true` |
| S-BTN-114 refusals clients handle | every route answers `rate-limited`, `quota`, `too-large`; endless heartbeat refusals; signature and API-key floods; ringing viewers | retry after `retry_after_s` with fresh signatures; one-shots exit non-zero; lease lost at `timeout − 4 min`; floods refused in the Worker while the runner's calls verify; rings cost ≤ one heartbeat per 10 s |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-132 | A runner serves only its origin and refuses one key for two | S-BTN-112 |
| G-BTN-133 | Stored forge ids decide every token, delivery and notification; renames onto a live path are held; fences follow former paths only while free; retired rows are tombstones | S-BTN-113 |
| G-BTN-134 | Clients back off and report `too-large`; lease upkeep has its own bucket and is never refused; failed verifications are bounded per credential and IP without refusing one that verifies | S-BTN-114 |

## Sync ordering: founded heads, lagging fetches and the forced Resync

The design: [tickets-and-sources](tickets-and-sources.md). Tickets: B-77, B-46.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-121 heads and resets | an unfounded head: a rewritten default branch, once and after a fetch lagging the head for 31 minutes; a post whose `parent_sha` is not the head; an administrator's forced Resync naming the new head, then the sync's post against it omitting a ticket with a hold; a forced Resync while a claim whose `snapshot_sha` the new history lacks runs, and one whose `snapshot_sha` it keeps | the sync posts nothing, releases `unfounded` and exits 1, `baton.head-unfounded` raised, and `baton.head-behind` at 30 minutes behind; `head-moved`; `head-reset` logged, the next post materialized as a first snapshot, the omitted ticket held with `baton.ticket-missing`; the first claim ends `released:off-branch` at its runner's next check, the second runs on |

## Courses that do not ship: `branch` and `epic`

The design: [courses](courses.md). Tickets: R3-1265, B-13.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-54 a Baton without GitHub | `plain` with a `post-receive` running `baton repo sync --defaults-only` on the `branch` course; `Baton-Verdict:` trailers, one without `Baton-Claim`; `--if-wanted` cron | the ticket moves to `merged` on push syncs alone; the unclaimed verdict counts; `wanted` holds until a later-numbered post; no forge credential or link |
| S-BTN-89 an epic | `plan` files three children, one withdrawn; `replan` files a replacement; a second epic's `replan` files none | `plan` settles `planned` once all three closed; `replan` settles `built` when its child merges; `integrate` ends `integrated`; the second reaches `abandoned` |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-109 | An `epic` call settles `built` only when every child of its run closed `done`, else `planned` once all closed, so `replan` answers every withdrawal | S-BTN-89 |

## The standard courses as PR record courses, and the leg-state branch

The design: [courses](courses.md). Tickets: B-148, B-149.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-193 leg state | a GitHub repository and a `git` repository; on the `git` repository, ticket B-1 on `claude/B-1-x` and ticket B-1-x on `claude/B-1-x-y`: a review leg writing round 1 to `baton-legs/B-1` at `.baton-legs/B-1/review/<nonce>/round.md`; an address leg, an `approves: true` review and an adjudicate leg; entries `CLAUDE.md`, a symlink and `../x` on the leg-state branch; a leg-state branch whose first commit has a parent; a course whose `branch_pattern` matches `baton-legs/*`; a work-branch commit adding `docs/.Baton-Legs/notes.md`; under `attestations` entries admitting no `sync` writer for verdicts (R-BTN-191), the `branch` course's review; the ticket closing; the leg-state branch merged into the default branch by hand, and a sync posting an empty reading | on GitHub the rounds are PR comments and no leg-state branch exists, the claim response saying `leg_state: forge`; on the `git` repository `branch`, by the forge alone; the round push reports no range, raises no foreign commit and leaves the reviewer independent and `H` unmoved; B-1-x's station function and the PR mapping never see `baton-legs/B-1`; the address leg reads round 1 through `git cat-file` as quoted data, the branch never checked out; the review and the adjudication read nothing from it; the three entries skipped and reported; the non-orphan push refused by the reading leg; the course refused; the work branch refused at merge; no verdict commit on the work branch; the leg-state branch deleted; `baton.leg-state-landed` with the count and `B-1`, closed by the sync's reading, advisory |
| S-BTN-194 one ticket, one PR, one merge | under `cooperative` and under `protected` (plain git's reading being B-154's), each of `bug-report`, `draft-ticket`, `decision`, `spec-to-tickets` and `draft-doc` run from its start leg to its end; the last writing leg routed back after it closed the ticket on the branch, then reporting a station other than the one queuing `merged-by-hand`; a PR closed and its ticket withdrawn on the default branch; a record ticket superseded with its PR open; `prepare` finding the question settled; `carry-out` finding the chosen option gone; two tickets' branches taking the same new id; a `fold` | no leg of a record course writes to the default branch under any policy; each ticket's legs on one branch and one PR, the next leg reading the record at the branch's head, the ticket's file found by its `id`; `merged-by-hand` waiting on `owner` and arriving at the owner's merge as `create-pr`'s does; the ticket done at `merged`, closed by Baton's end station in a store that names Baton its coordinator and otherwise in git by its own merge (`status: done`, the file left where it is); the routed run's ticket left live on the branch; the withdrawn and the superseded tickets' PRs closed by `close-pr`, nothing landed; `prepare` reaching `carried` with `merged-by-hand` queued; `carry-out` reaching `asked`; the second merge conflicting; the fold recording `duplicate_of:` in its own ticket alone |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-166 | Leg state is the PR conversation on a forge and, on a `git` repository, an orphan `baton-legs/<ticket>` branch no `branch_pattern` matches, never a work branch, never merged, never checked out by the runner, read only as data, and never read by a counted review or an adjudication; no policy knob chooses it; on either, a work branch carrying a segment that folds to `.baton-legs` is refused at merge, and detection on the default branch is the sync's, advisory | S-BTN-193 |

## Leg prerequisites on tickets

Tickets: B-10, B-41, B-21.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-108 one primitive per prerequisite | `depends_on`; a parent whose call leg waits on its children beside another leg; an `OP` tag; a post with a reserved `waiting_on`; a course file with `select: "run"` in `requires.tickets` | start leg waits `ticket@done`; the other leg ready; rule 4; post refused naming the ticket; file refused, previous kept |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-127 | Ticket prerequisites reach core only as `requires.tickets` (`parent`, `posted`) or `depends_at`, and a parent waits on its children only through a call; `human-operator` by rule 4; `waiting_on` is never `dependencies`, `children`, `owner` or `policy` | S-BTN-108 |

## Retries per leg

The design: [courses](courses.md#2-course-file-fields-the-validator-does-not-accept). Tickets: B-11.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-83 the backoff | `backoff_s` 600, `max_attempts` 5; four failures; then the owners' floor `backoff_s` 900 | 10 min ±10% after each failure; a `retry` block meanwhile; `unblocked` at `retry_after`; 15 min under the floor |
| S-BTN-84 declared interrupt conditions | non-retryable and retryable types, a plain `Error`, a type naming a prerequisite | held with `baton.retries`; backoff as `transient`; `error.type` on each end; `released:blocked` |
| S-BTN-86 owners bound the course | an owners' `max_attempts` ceiling below a course's and a `backoff_s` floor above it; a file with `coefficient`, `in_claim` or `exhausted_on` | the stricter applies, warned and shown; the retired fields refused with the file |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-105 | Backoff is a `retry` block until `retry_after`, `backoff_s` jittered ±10%, per ticket and leg | S-BTN-83 |
| G-BTN-106 | A non-retryable `interrupt` type holds at once; an untyped error is `error.transient` | S-BTN-84 |

## Timers

The design: [conditions](conditions.md). Tickets: B-61.

| Scenario | Sets up | Expects |
|---|---|---|
| Deadlines and the stalled notice (extends S-BTN-134) | a leg's `stalled_s` at 1 day; a `max_duration` of 30 s and of 8 days; a file with `max_ready_s`, `max_attempts_s`, `timers`, `after_s`, `choice`, `compensate`, `isolation`, a leg's `checks` or `retry.non_retryable` | `baton.stalled` raised after 1 day, not 3, and closed when the leg is posted `ready`; each refused naming the leg and field, previous kept |

## Calls, supersession and the cancel leg

The design: [conditions](conditions.md). Tickets: B-62, B-65, B-750, B-759.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-132 calls and completion | a call over three `review-pr` children (2 of 3 approve; `lifetime: station`); an epic `plan` call with one child withdrawn, repeated with all children already closed before the wait; a `spawned` end naming none; a table without a closing `{"of": "all", "closed": true}` entry; a superseded `draft-doc` ticket whose `close-pr` is released mid-run and claimed again | settles on the second approval, the third `superseded` and, `review-pr` naming no `cancel` leg, withdrawn through the outbox at once; `settleCall` agrees; the epic settles `planned` only once all closed, immediately on entering the wait in the second case, with one settlement even after another sync; empty end refused; the table refused; the `draft-doc` ticket marked `cancelling` while `close-pr` runs, the second run succeeding on work already done, then withdrawn |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-150 | A call settles on the first holding entry, in table order, over its run's children, never over none; `settleCall` agrees | S-BTN-132 |
| G-BTN-153 | A superseded claim is released `superseded` in the settling transaction; a cancelled ticket is marked `cancelling`, runs its course's `cancel` leg if one leaves its station, and only then is withdrawn | S-BTN-132 |

## The outbox

The design: [conditions](conditions.md). Tickets: B-65.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-136 the outbox | a superseded ticket's `withdraw` entry; no runner declaring `git`, then one; a write pushed by a deliverer whose lease lapsed; a forge-refused push; a ticket withdrawn in git before any deliverer claimed its entry; an entry undelivered 24 h; a `tickets.mjs` that never posts the withdrawal, then the condition's `retry`; a grant with no accepted grant on the repository; a runner declaring `git` alone and one declaring `source`, on a repository with an ejected ticket source; an owner's MCP key changing the policy | the ticket marked `cancelling` until the withdrawal lands; written with `baton_write: <id>`, `delivered` then `confirmed`, the ticket closed `withdrawn`; the next deliverer writes nothing and reports the head; held `outbox-refused` and `baton.outbox-late` naming the deliverer; `dropped`; `baton.outbox-late`; `baton.outbox-late` after 3 snapshots, the ticket still `cancelling`, the entry queued again by `retry`; `forbidden`; the entry offered to the `source` deliverer alone; refused, and an approver on `approvers` accepted |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-156 | Baton holds no credential to write git or a ticket store, and does each only through outbox entries runners deliver, each carrying its id and applied at most once, a ticket's entries of one class in id order; a runner with an accepted grant that declares a class claims its entries, a source entry only where the policy's `outbox.source` admits `runner`, which only an approver on `approvers` changes (R-BTN-188); a `withdraw` entry is queued only after the ticket's `cancel` leg ends, and dropped when its source withdrew the ticket first; a `withdraw` entry late by its kind raises `baton.outbox-late` | S-BTN-136 |

## Leg events

The design: [conditions](conditions.md). Tickets: B-260.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-233 leg events (B-260) | running legs on the markdown source under `on_ticket_changed` `continue` and `restart`, and another pusher's edit to the held ticket's file, accepted by a snapshot; under `continue`, reads of the handed version, of a version that changes `repos`, of one closed `done`, of one never handed and with nothing handed, of a forged version naming another blob, on a `current` fixture source whose store moved past the handed version, and on a source with no `read`; a script registering `ctx.on` and iterating `ctx.events`, and a session polling `baton leg events`; a post observed before the claim but accepted after it; a change logged just before an `advance` and heartbeated just after; a version closed `done` mid-leg and before a leg; a `snapshot_sha` off the default branch; two edits between two heartbeats, and an edit and its revert; the leg's own push to its ticket file, an outside edit followed by the leg's own push before one sync, and a forge merge of the leg's own branch; an edit while no leg runs (between legs, and during preparation), once to the body, once to `repos`, and once with the source unable to answer; a release with reason `ticket-changed` after a handed change, after only the leg's own push, and an end naming a version no row carries; a course file with `restart` on a leg without `max_runs`; a context refresh after an event; two claims on one runner; a leg waiting in `baton leg await`; a claim of the `cancel` leg and a `changes` ticket whose versions change; Stop leg, Cancel, supersession, a floor, a `leg-timeout`, and a snapshot that withdraws the held ticket; a `release` and a new version in one heartbeat; a run whose `handoff` reads the queue, and one ending with events unread | the holder is rung `ticket`; the heartbeat's claim carries the new `version`, `snapshot_sha` and `last_written_by`; `ticket-changed` is logged with both versions; the leg receives `ticket.changed` once, with no ticket text, every listener gets every event, while the iterator and the session's poll share one cursor; the early-observed post is logged and handed like any other; the event after the `advance` goes to the new leg, whose `restart` end is accepted against its `ticket_version`; the `done` version hands nothing and the claim ends `done`; the off-branch sha is refused `off-branch` mid-leg and ends the claim `released:off-branch` before a leg; the handed read returns `last_written_by` first, then the body; the others are refused `bounds-changed`, `closed`, `unknown-version` (twice), `moved` (twice) and `unreadable`, and the leg goes on; under `restart` the leg is stopped at once with its hand-off, the claim ends `released:ticket-changed`, not a failed attempt, the run counted toward `max_runs`, and the next claim reads the new version; two edits are one event to the newest version, an edit and its revert none; the leg's own push raises no event, the mixed range and the merge one each; the next leg starts on the verified newest version; the `repos` edit releases `stale-board` and the unanswered source `cannot-finish:transient` before it; the release after a handed change is accepted; the one after the leg's own push is refused on the channel; the unmatched end is refused `invalid-params`; the course file is refused naming the leg; the fresh session is handed the event again; each claim's event reaches its own leg; the awaiting leg reads the event after the await; the `cancel` leg and the `changes` ticket are handed nothing; the releases are handed as `release` with reasons `requested`, `owner-cancel`, `superseded`, `floor`, `leg-timeout` and `stale-board` before stops whose timing is unchanged, and the withdrawal logs no `ticket-changed` and ring nothing; the combined heartbeat hands only `release`; the `handoff` reads the event; the unread events are dropped |

## The action registry and MCP

The design: [people-and-dashboard](people-and-dashboard.md). Tickets: B-25, B-422, B-423.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-101 the MCP endpoint | mints within and beyond what R-BTN-186 admits (an attestation, a route, `ticket.resolve`, `owner.grant.add`); a name in live use, and one a revoked key bore; protocol, batch, origin, rate and paging edges; unconfirmed and out-of-scope calls; `{hold:false}` on its own and on another's hold, and on a hold the revoked key of the same name set; a REST use | bad mints refused `invalid-params`; `conflict`, then minted; protocol errors as specified; `confirm-required`; uniform `forbidden`; its own lifted, another's `forbidden`, the dead key's `forbidden`; `rate-limited`; REST `unauthenticated` |
| S-BTN-102 one action, three ways | `leg.stop` by REST, CLI and MCP, allowed and refused | one core function, one output, `mcp:<name>`; one refusal code |
| S-BTN-103 an MCP key's life | `--ttl 120`; a new read action; idle 8 days; minter revoked; `api_keys: false`; revoke | refused; not listed; dead (`401`); `401` while off; `confirm-required`, then dead |
| S-BTN-221 the screen draws only its caller's actions | an owner's session, an administrator's and a delegated key each calling `GET /v1/actions`; with a fixture answer, the ticket page read for both sessions | the owner's answer names `ticket.hold` and never `claim.force-reap`, the administrator's both, each entry carrying `ui` and no `delegated`; the delegated key `unauthenticated`; the ticket page draws hold, cancel and stop for the owner and not force-reap, and force-reap for the administrator — its DOM half runs in B-193's `ui` project |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-120 | Every surface is a registry entry under one `authorize`; callers see only their actions; destructive actions need `confirm` everywhere; `check:actions` enforces it | S-BTN-100, -102 |
| G-BTN-121 | An MCP key reaches only its listed ids on one repository via `POST /v1/mcp`, each one R-BTN-186 admits to a delegated key, never administration, machine protocols, credentials, owner changes, attestations, routes or adopts; refusals answer alike | S-BTN-101 |
| G-BTN-122 | An MCP key's ids are fixed at minting; it dies with expiry, 7 idle days, its minter or revocation; refused while `api_keys` is `false` | S-BTN-103 |

## The repository policy's enforcement

The design: [security](security.md). Tickets: B-137, B-140, B-264.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-180 checking the forge's protection | a GitHub repository whose default-branch ruleset lets a runner's identity bypass it; then one admitting only the merge credential's identity and the human identity | `baton repo protect --check`, run by a person, names the bypass, then matches; Baton stores neither result, and no claim, guarantee or policy change reads one |
| Readings, the deferred part (extends S-BTN-181) | An instance requirement for `account-funds` admits a named instrument and requires `detail.balance_usd gte 50`; repeat with two readings from one writer, then a second writer, then replace the first writer's reading with a lower value | The gate checks only the latest in-force reading per admitted writer and counts distinct writers; it reports `missing` or `failed-where` when applicable. The work cases are in the verification section. |
| S-BTN-182 trusted legs | a `merge` leg marked `trusted: true` requiring `merge:main`; a grant admitting `merge:*`, one a registration token made naming `merge:main`, an API key's grant naming it, and an SSH key's grant naming `merge:main`; a second course whose trusted leg requires `runner:merge`, one whose trusted leg requires none, and one whose trusted leg requires `credential:MERGE_TOKEN` | only the last grant is offered it, and none of the others can claim, advance or end it (rule `trusted`); the three other courses are held; a `merge.run.mjs` can refuse but not approve, and its `reasons` outside the closed list are dropped |
| S-BTN-183 what merges | under `merge.reviews {count: 2}` and `merge.trusted`, a ticket reviewed by two `reads_only` review runs at its head, by the same runner key that wrote it; two reviews carrying one run id; a review run at that head reaped mid-run; a third review run at that head that requests changes; a review from a leg not marked `reads_only` | it merges at the attested head, one key writing and reviewing being enough; the review repeated under one run id counts once; the reaped run voids nothing; after the rejection nothing merges at that head; the leg not marked `reads_only` writes no `std:review@1`; a foreign commit resets the branch and raises `baton.foreign-commit`; an unsigned commit in a reported range merges, no signature being required; a merge of main into the branch does not reset it; a push after review returns it to review; a rename, symlink or submodule into a protected path is refused; a push through a forge gate is [the gate-backed variant](security.md#s-btn-183-variant-gate-backed-push); the commit's parents and tree under each `merge.method` are [the merge-method variant](security.md#s-btn-183-variant-merge-method) |
| S-BTN-184 protected paths | under `paths.control: human` and `paths.tickets: approval`, a PR changing `.baton/`, one changing tickets, one appending own progress | the first ends at `human-merge`; the second merges only with a matching `std:approval@1`; the third merges when every entry matches the grammar and the claim, and is a ticket change otherwise |
| S-BTN-187 board posts | `attestations` entries admitting no `sync` writer for the stations and person legs a trusted leg acts on | a truncated delivery fails closed; a station a trusted leg acts on is not reached from the sync's attestation of a git verdict; a person leg's answer in git does not count and the human's attestation does |
| S-BTN-191 the protected path in practice | the `protected` preset on GitHub, a `forge_identities` human identity set, `control-paths-human` floored; `paths.control` set to `any`; a child ticket a leg files; its proposal; an approval naming two proposals; an MCP key raising `merge.reviews.count` to 99; an MCP key holding a ticket, lifting its own hold, then lifting an owner's hold | the change to `paths.control: any` refused `floor-violated`; the child written on `baton/proposed/<ticket>` from the CLI template and merged by a proposal merge with one `std:approval@1`, no reviews; the two-proposal approval covers neither; the MCP key refused; the MCP key's hold set and lifted, the owner's hold `forbidden` |
| S-BTN-195 one inbound path | a sync run attesting readiness, an arrival and an output for one ticket; a second run attesting only readiness; a run whose post is refused; under `cooperative`, an `answer:` in the ticket; a runner delivering a `withdraw` entry; an `advance` reaching `reviewed`, and the sync attesting the same arrival by a leg without `arrives: {fact: …}`; a want on a repository with a GitHub dispatch target, then on one with none; a dispatch the forge answers 500 | the ticket's readiness, arrival and output are all the first run's until the second replaces readiness alone, never a mix within one judgement; the refused run's attestations are refused with it; the sync's `std:decision@1` settles the person leg; the deliverer's `std:effect@1` marks the entry `delivered`, and the next run's attestation of the withdrawal confirms it; the advance's `std:arrival@1` by the holder moves the ticket and the sync's for that leg is recorded `arrival-unapplied`; the want is dispatched once by the host shell after commit, with an installation token minted from the App's key, and cleared by the post it causes; with no target nothing is dispatched and the runners answer the want; the failed dispatch retried once, the want standing; the same merged PR attested by two runs moves the ticket once and the second is silent; readiness attested at `reviewed` before a `fix → review` round returned the ticket to `reviewed` is discarded |
| S-BTN-196 the fact reader | under `protected`, a `create-pr` ticket at `reviewed` with `merge` queued, then a human merging its PR; a `create-spec` ticket at `requested`, then the owner's PR appearing; the same merge read twice; the reader's key not yet named, then named; a forge notification for the repository | with no key named, `baton.fact-reader-missing` is raised and nothing moves; once named, `fact-legs` lists both tickets, the reader is rung `facts`, attests `pr-merged` and `pr-opened`, and the tickets reach `merged` and `spec-open`; the second read is silent; no repository code runs on the reader's host |
| S-BTN-239 a control path changed outside a course | under `paths.control: human` with a fact reader named: a push delivery to the default branch that modifies `.baton/baton.json`, `Docs/claude.md` and `packages/x/.claude/settings.json`, nothing accounting for it, then redelivered; the same change as the human's merge of a ticket's PR, the fact reader's `pr-merged` arrival naming the delivery's head two minutes after the delivery, twenty minutes after, and before it; that merge with a commit pushed on top in the same delivery; an arrival written by `sync`, one written by a fact reader only another repository's policy names, and one for a ticket whose scope does not cover the repository; an arrival for a ticket of another arena whose scope does; a merge runner's merge of a 31-commit PR, and of a branch that adds and reverts `.claude/x`, its claim ending with the merge result as `ended_at_sha` before and after the delivery comes in; the same end reported by a runner whose grant on the pushed repository is `runner`; a delivery while an unrelated trusted claim is open; a delivery changing only a ticket file, one changing only a path `imports` names, and one changing only a path `paths.protected: ["**"]` covers; a delivery of 20 control paths; a push to another branch; an owner resolving at minute 5 and at minute 20; the first delivery under `paths.control: any` | the first opens one `out-of-course` finding at once, logged, all three paths named, absent from Needs you until 15 minutes old and then reading `Emergency interactive session: …` with the pusher, the paths and the commit; the redelivery opens nothing; the prompt arrival closes its finding unlisted, the late one closes a listed finding, the early one opens none, each close `resolved_by` `baton` and logged `scope-resolved`; the commit on top, the `sync` arrival, the other repository's fact reader and the uncovered ticket account for nothing, and the covering ticket's arrival accounts; the merge runner's deliveries are accounted by `ended_at_sha` in either order, the truncated one reading `unrecorded paths` while open; the `runner` grant's end and the open trusted claim account for nothing; the ticket file, the computed path, the `**` path and the other branch open none; twenty paths store sixteen and the count 4; the early resolve is `not-found`, the late one closes it; `any` opens none; nothing is held, refused or reverted |
| S-BTN-240 unlisted repositories are the policy's | an arena with no `code_repos` and a ticket naming `repos: [docs]`, written as the short name and as `owner/docs`, under `repos.unlisted: by-name` and then `none`; the same entry naming a registered repository whose own policy says `none`, and one under another owner; an arena listing one entry and a ticket naming another, under `by-name`; the observation; a ticket of another arena whose `repos:` entry has reach to the repository; each change with `dry_run`; `protected` applied to a stored policy without the knob | under `by-name` the list-less arena's entry has reach in either spelling and no consent is asked; the `none` repository and the other owner's are not reached; under `none` it has none and the ticket raises `baton.repo-not-listed`; the listing arena's unlisted entry has none under either value; the observation carries `repos_unlisted`; the dry runs name the tickets losing reach in `stops.unreached`; a stored policy without the knob reads `by-name` and every guarantee it held still holds, and the apply writes `none` |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-165 | `control-paths-human` requires control paths only a human lands, and `tickets-approved` proposed tickets written through the CLI's templates; a proposal lands only by a proposal merge with one approval; a delegated key changes no policy and loosens only what it tightened | S-BTN-191 |

## Ranking views, launch candidates and launchers

Tickets: R3-1235.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-19 suspend for the window | both lines limited until +2 h when `implement` ends | ranking reads `frees_at`; suspended; first in line at +2 h |
| S-BTN-27 model advice | three lines, one with spare budget near reset | `launch-candidates` serves the ranking code; a claim on another line accepted, recording the model |
| S-BTN-238 a launcher | a launcher with a machine key reading `launch-candidates` and starting two sessions hinted at one ticket; a session hinted at a ticket another runner then claims; a launched session paused past its lease; a person leg reached in a launched session; an owner reading the ticket's history | the first session's `prefer` claim is accepted and the second's lists that ticket's refusal and takes the next it is offered, or the session ends; the hinted one claims elsewhere or ends; the paused session's claim is fenced and reaped and its ticket offered again; the leg ends suspended, or raises `interact` with the session link, never waits under its claim; no launch, hint or reservation appears in Baton's state or the history |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-171 | Baton reserves nothing for a launch and records none; a launcher's hint is never a grant, and a launched session's claim is judged as any other | S-BTN-238 |

## Runners: the doorbell, a fresh context, grant acceptance

Tickets: R3-1260, B-12, B-46.

| Scenario | Sets up | Expects |
|---|---|---|
| S-BTN-53 the doorbell | rings for a cancel and a follow-up; a deploy; a reap; liveness loss; bad upgrades; eviction | one ring then a trailing ring; reconnect with backoff, heartbeat delivery meanwhile; sockets closed; `unauthenticated`, `forbidden`; state recovered |
| S-BTN-88 a fresh context | `max_context: 0.6`, `max_refreshes: 1` under `builtin` and the proposed `session` and `attached` executors | `builtin` and `session` refresh under the claim, uncounted, the new session `<run_id>.r1`, then suspend; `attached` logs once |
| S-BTN-120 a grant's acceptance | a second grant; claim before accept; revoke; `accept-grant`, `decline-grant`; token keys; re-grant | `not-eligible` (rule 7); pending until accepted; decline back to pending; token keys active; re-grant pending |

| Gate | Must hold | Proved by |
|---|---|---|
| G-BTN-81 | The doorbell carries rings only; a lost socket changes only latency; ≤ 1 ring a second plus a trailing one; it closes on reap, re-key, revocation, liveness loss and seal | S-BTN-53 |
| G-BTN-108 | A full context refreshes under the claim at most `max_refreshes` times, uncounted, then suspends | S-BTN-88 |
| G-BTN-140 | A pending grant gives nothing until accepted; declining is logged | S-BTN-120 |
