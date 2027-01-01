---
title: "Baton specification — history"
description: "What BATON_SPEC no longer says: its dated amendments, retired requirement, scenario and gate ids, the map from old section numbers, and the decisions in full."
---

# Baton specification — history

This file holds the history of `spec/BATON_SPEC.md`. The specification itself states only what is
true now: one current rule per fact, with no dates, amendment notes, rationale beyond a clause, or
retired rules. What it no longer says is recorded here: the dated amendments that shaped it, the
requirements, scenarios and gates it retired, how its old sections map onto the current ones, the
transitions the implementation still carries, the decisions in full and the review record. Git
keeps every earlier text of the specification; the last amendment-annotated version is the one
before the 2026-10-20 rewrite.

`npm run check:spec` reads this file's **Retired requirements** table: code that still cites an id
listed there gets a warning, not a failure, so it can be cleaned up separately.

## Changelog

- **2027-01-01 — Share a leg pool across hosts and verify a just-pushed merge.**
  Rules changed: R-BTN-79, R-BTN-131.
  R-BTN-79 adds an optional host limit inside the overall leg limit. R-BTN-131
  permits bounded reads for an unchanged open PR after the stub pushes the tested
  merge. S-BTN-459 and S-BTN-231 cover the limits and the delivery checks.

- **2026-12-31 — Keep final checks available when admission pauses.**
  Rules changed: R-BTN-79, R-BTN-131, R-BTN-134. A shared check can identify
  outcomes that return only to their source. Arenas configure scheduling on
  pinned courses. A no-push fix can request one fresh full gate for the same
  failed tree. The recovery view compares candidates without releasing holds.

- **2026-12-30 — Proposal inventory and implementation references.**
  Rules changed: none.
  Retired the [legacy runner cutover design](history/B-410.md). Separated the remaining
  protocol, runner recovery, operator and owner-question work from the implemented paths.
  Documented the existing session and operator fields from migrations 0200 and 0201 in §13.
  The [original proposal pages](https://github.com/immediately-run/baton/tree/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals)
  preserve the numbered designs and decision records cited by earlier tickets.
  [Review round 1](../docs/review/pr-1135-round-1.mdx) corrected the pending B-524
  migration to respect B-529, narrowed the routing examples and restored the open
  protocol transitions. [Round 2](../docs/review/pr-1135-round-2.mdx) aligned `retest`
  with B-427 and distinguished the holder's end request from the planned selector.
  [Round 3](../docs/review/pr-1135-round-3.mdx) preserved conflict-resolution review
  and clarified when a holder's explicit continuation takes precedence.

- **2026-12-29 — R-BTN-79, R-BTN-130: operational evidence.** Clarified §1 and linked the proposed read-only
  investigation workflow from R-BTN-79 and R-BTN-130. Aligned the registry decision with
  R-BTN-130's personal and delegated credentials. No change to permissions, endpoints,
  observations or private inference.

- **2026-12-28 — R-BTN-51, R-BTN-131, S-BTN-473: checks that do not count.** An arena names in
  `ignored_checks` the forge checks that neither hold nor fail a PR. HQ's backend, site and SDK
  have a check that stays open until a review of another process passes, so their approved
  tickets waited at `ci` for good.

- **2026-12-26 — R-BTN-96: checks of open PRs only.** The GitHub adapter reads a PR's
  checks only while the PR is open. On a private repository that a
  fine-grained token reads, every owned PR's checks cost a request of their own, merged ones
  included. HQ's sync passed its 500 requests that way and posted no board from 19:35 UTC.

- **2026-12-24 — R-BTN-79, S-BTN-289.** A separate production reader streams
  course measurements and outages to the private supervisor. The briefing
  separates held work and queue limits from station admission.

- **2026-12-24 — R-BTN-79, S-BTN-289.** The optional local supervisor tracks
  course and host signals separately and consults reviewed outcomes without a model.

- **2026-12-23 — R-BTN-79, S-BTN-289.** The course read separates runner
  compatibility from ceilings and records queue changes by UTC hour. Retry and
  park decisions keep a batch reference for measuring later outcomes.

- **2026-12-23 — R-BTN-79: intake recovery (S-BTN-289).**
  Course reads distinguish holds from readiness and show how far each queue is over
  its limit. A person can confirm a selection of current retry decisions. An optional
  observer can investigate aggregate evidence before the dashboard opens.

- **2026-12-22 — R-BTN-159: API keys behind signing proxies (S-BTN-126).**
  A Web Bot Auth signature added in transit used to send a bearer request to the
  SSH signature verifier. Baton now distinguishes that proxy metadata before selecting
  the verifier. The API key still has to pass every check.

- **2026-12-21 — R-BTN-127: proxy-supplied owner API keys (S-BTN-126).**
  `--proxy-bearer` lets a CLI behind an HTTPS proxy present a placeholder without
  reading the owner's API key. The server still authenticates the substituted bearer
  under R-BTN-159.

- **2026-12-21 — Expedite and closed intake (R-BTN-79, R-BTN-370).** Clarified §6.6's
  matching summary and extended S-BTN-408 to cover a full lane with intake closed.
  The ordering change leaves the intake filter in force. No rule changed.

- **2026-12-15 — R-BTN-121, R-BTN-178: capability types declared by the arena, stage 1 (B-551).**
  Rules changed: R-BTN-121 (`.baton/baton.json` may declare the arena's types; a course may still
  declare one only as the arena does; the arena's declaration is served beside the courses),
  R-BTN-178 (`baton admin capacity set` asks for no confirmation); wording only: R-BTN-51's layout
  and R-BTN-48's registry post name the arena's `capability_types`; §14's `GET …/courses` (the
  arena's `capability_types`) and `GET /v1/admin/capacities` (no `?capability=`, no `requiring`).
  Scenario S-BTN-73's text follows, and S-BTN-297's (no `requiring`). R-BTN-121 also states what
  #820 built for a declaration dropped from `.baton/baton.json` — the one last accepted stays in
  force — and B-642 files clearing it. The Decisions entry on capability types (§91) now names the
  arena's declaration. The owner, 2026-12-08, acting on the complexity review (C4),
  chose "Spec + tickets", filed as B-551 in two stages; on 2026-12-10 split them ("split into two
  stages", #820 building stage 1's core); and on 2026-12-15, as the supervising session relayed:
  "land stage 1 now, stage 2 after the bundle refresh." Stage 2 — refusing any course-local
  `capability_types` and dropping the `<type>:*` grant prompt (R-BTN-157) — is B-641: the shipped
  bundles still declare `inference`, and B-598 lets only a bundle refresh change them.
- **2026-12-15 — R-BTN-74, R-BTN-199, R-BTN-376: Dibber versions across arenas.**
  Rules changed: R-BTN-74, R-BTN-199; added: R-BTN-376 and §6.6's claim gate `dibber`; wording only: R-BTN-197 (its
  "no other answer" sentence names the `Baton-Client` version); §4.4's `source.dibber`, §13's
  `instance_settings.recommended_dibber` and `board_head.source_dibber`, §14's headers, `dibber-too-old`, the `next` row,
  `admin tenant`'s `stale_dibber` and the admin settings fields. Scenarios added:
  S-BTN-441 to S-BTN-446. Each arena runs its own Dibber while every arena talks to one Baton, and an arena named its
  Dibber in up to four places checked against none (`.baton/baton.json`, its own scripts, the Baton CLI in
  `coordinator.next`, whatever a person runs). DIB-41's whole ids had broken every Dibber before 0.6.0 with no notice.
  The owner, 2026-12-15, in a Claude Code session: "Dibber versions are per arena, but they work with baton which is
  centralized... how could we prevent version mismatch?", then ruled the five decisions of
  [the proposal](proposals/dibber-versions.md) one by one, each as recommended: the pin in `.dibber/config.json` (not
  `.baton/baton.json`), an exact version (not a range), a floor that refuses (not warns), a protocol number of its
  own (not derived from the version), and a newer major spec failing the sync while a newer minor posts with a
  notice. Two fresh reviewers read the amendment adversarially before it landed; their findings changed it: the leg
  floor became an arena-wide claim gate on the last posted pin (ending each leg `error.spec` would have held every
  ticket, each needing an owner's retry), `min` rises only once `stale_dibber` is empty, `.dibber/config.json` is read
  with `.baton/baton.json` as one control input, the sync sends `source.dibber` only to a Baton that states
  `Dibber-Client-Versions`, a store of an older major fails the sync as R-DIB-15 requires its migration, and one
  grammar bounds every version. A second fresh reviewer then read the result: `.dibber/config.json` became a control
  path (R-BTN-184's computed floor), since it now picks the Dibber every leg runs; every sync sends `source.dibber`
  and `stale_dibber` lists an arena with no pin, so `min` rises only once every arena pins; a post without
  `source.dibber` keeps the stored one; `tickets check` reports a stale Baton CLI in `coordinator.next`; and the
  claim gate is arena-wide on purpose, judging claims, not advances. Built by B-629, B-630 and B-631; Dibber's half is Dibber's DIB-45.

- **2026-12-14 — R-BTN-35: Baton is the source of truth.**
  Rules changed: R-BTN-35; wording only, no behaviour: R-BTN-1 (its table), R-BTN-39, R-BTN-85, R-BTN-88, §1's and
  §4's openings, §4.3's refresh step and three Decisions lines. The rule had read "Baton wins about what it owns; the ticket source and git
  about the rest", and the context and comparison pages "Baton's board is a cache of git … if Baton and git disagree,
  git wins". Behaviour is unchanged: a ticket source's fields still change only in the source and reach Baton with
  the next accepted snapshot, a closure in a store that names Baton as its coordinator stays Baton's (B-557), and no
  snapshot overwrites what Baton owns: a sync reaches it only through rules of Baton's own, R-BTN-35 citing the
  main ones. The owner, 2026-12-03 (in a Claude Code session on
  bering): "Reverse \"if Baton and git disagree, git wins\". Baton is the source of truth. If git is newer, the next
  sync updates baton". Written on 2026-12-03 (#607) and brought up to date with main on 2026-12-14, which also
  reworded what still called Baton's record a cache: R-BTN-39's "drops the live cache", `DEVELOPMENT.md`'s stations,
  the Temporal and Gas Town pages, and the proposals' references to architecture's renamed *The source of truth*.
  Tickets B-62 and B-75 have their "git wins", "provisional" and "git still places it" clauses struck; the live
  tickets that cite R-BTN-35 were re-read against it.
  Adversarial review, round 1 (fresh reviewers): blocking — "no snapshot (no sync) changes" what Baton owns was false
  against R-BTN-35's own staleness, R-BTN-39's and R-BTN-203's fact arrivals and R-BTN-85's discrepancies (now no
  snapshot overwrites it and a sync reaches it only through Baton's own rules, in §1, R-BTN-35, the Decisions line and the
  context pages, which cite R-BTN-35); R-BTN-88 still framed the board as a cache (reworded; what is exported is
  unchanged); the LangGraph page said a ticket's place follows from git (now Baton's course history, R-BTN-39), and
  named a "not a workflow engine" line product's page no longer has; B-500, merged as #827 before this PR, had its
  *What to build* rewritten (restored, with a dated note on the renamed heading). Should-fix, all taken: this entry's
  form; the security model's "the board is a cache"; `DEVELOPMENT.md`'s stations row, which now describes the
  interim path B-352 removes; the Temporal page cites R-BTN-35, not R-BTN-85; the jobs proposal's "not yet merged";
  the Decisions line's "git takes the ticket away"; B-62's "provisional". The round also found the product page's
  lede, audience ("triage, research and operations", "research" among the agents) and "Not a durable-execution
  engine. Baton orchestrates work" line, which this branch's commit 678023828 changed on an "Agreed" quoted only in
  its message, without the owner's ruling on record. The supervising session asked the owner, who answered there on
  2026-12-14 (as relayed by that session): "Yes, record the product.mdx wording as a ruling", confirming the
  product.mdx wording of commit 678023828. That wording stands, and the LangGraph page now names the renamed line.
  Round 2 (fresh reviewers; round 1's fixes held): blocking — the Decisions line "adopt git's value; what Baton owns
  is never in a discrepancy" kept git winning, and R-BTN-35's "where git states a value Baton also holds" was
  unscoped, while `closed-under-claim` goes with a claim's end and `spawned-unposted` trims the run's children (now
  R-BTN-85 alone says which two subs go with a change to what Baton owns, R-BTN-35 takes the snapshot's value only for
  source-owned facts, and the Decisions line says so); R-BTN-35's list of the ways a sync reaches what Baton owns
  left out R-BTN-39's evidence and reconcile leg, the sync's attestations superseding its own (R-BTN-191) and the
  interim path's posted `next_leg` (added, the interim path as legacy until B-352; round 3 found the list still
  partial). Should-fix, all taken:
  R-BTN-1's filter fields "copied from the ticket source"; §4.3's refresh says its attestations supersede the
  previous run's (R-BTN-191); "logs the change" is "logs a discrepancy" in R-BTN-35 and the Gas Town page;
  R-BTN-88 says the sync's facts are not restored, the `attestations` section being audit-only; `DEVELOPMENT.md`'s
  stations row names the `deferred` continuation; the old framing reworded in `docs/DEPLOY.md`, `tickets/home.mdx`,
  `tickets/projects/baton-ui-v2.mdx` and code comments in `claims.ts`, `ownerState.ts`, `sync.ts` and
  `tickets-baton.ts` (comments only); the staleness Decisions line was reworded (round 3 aligned it with the rule).
  Round 3, the last round allowed (fresh reviewers): blocking — R-BTN-35 still presented its list of the ways a sync
  reaches what Baton owns as complete, though confirmation (R-BTN-10), a course change (R-BTN-64, R-BTN-83), hold lifts
  and renumbering (R-BTN-12, R-BTN-147), where a ticket starts and an imported position (R-BTN-39, R-BTN-88) and the
  records written from the sync's facts (R-BTN-181, R-BTN-82) also do, and its "discrepancies R-BTN-85 names as
  changing what Baton owns" misread R-BTN-85, whose subs only go with a change made by their own rule (now the list is
  openly partial, "among them", each item cited by id, with an unposted child's drop by R-BTN-86 in place of the
  discrepancies). Nits, all taken: the staleness Decisions line says "when the ticket source withdraws the ticket", as
  R-BTN-35's Staleness bullet does; R-BTN-88 says the sync's facts are not restored from the export; the remaining
  old-framing comments in `claims.ts`, `sync.ts` and `test/unit/claims.test.ts` reworded (comments only); the
  2026-12-14 `rules re-read` notes on the live tickets this PR touched now name the R-BTN-39, R-BTN-85 and R-BTN-88
  each cites; the owner's 2026-12-14 words quoted above. Left for the owner as a follow-up: `claims.ts` (`GIT_ENDS`
  and `staleBoard`) also ends a claim `released:stale-board` when its ticket is gone or archived without a `done`
  closure, or posted at an interim status that ends it (`done`, `superseded`, `deferred`, `deprioritized`), which
  R-BTN-35's Staleness bullet does not state; this PR, wording only, leaves both the rule and the code as they are.

- **2026-12-08 — Operator legs, and `human-operator` met by a person (B-329).**
  Rules changed: none. B-327 wrote them. Built: R-BTN-69's `operator_legs` and the validator's
  refusals, R-BTN-121's scope (a ticket's `human-operator` counts at rule 4 only at its course's
  operator legs, its start leg by default where it qualifies), R-BTN-75's no-row clause, §13's
  `ready_tickets.required_caps`, R-BTN-372's rule-4 set (`human-operator` beside the executor
  types), and R-BTN-374's clause in the gate (a claim naming a join request for the leg), which no
  claim exercises until B-332 stores requests. Statuses of R-BTN-69, R-BTN-75, R-BTN-121,
  R-BTN-174 and R-BTN-372; S-BTN-413 and S-BTN-415 built. `create-pr` 8 names `implement` and
  `fix`.
- **2026-12-08 — Session claims from the CLI, for owner keys (B-328).**
  Rules changed: R-BTN-26 (a person's key is also answered `held_by_you`, which their session's
  `pre-push` fence requires), R-BTN-188's `attestations` row (a policy stored before writer
  `session` existed admits it for `std:arrival@1` where it admits `sync`), §11.3's `session` row,
  §14's `branch-holder` row and its new *Session claims* routes (`POST /v1/session/claims`, its
  `renew`, `advance`, `end` and `conditions` moves, and `GET` of one); statuses of R-BTN-4,
  R-BTN-19, R-BTN-26, R-BTN-127, R-BTN-160, R-BTN-181, R-BTN-188, R-BTN-204 and R-BTN-372. The
  owner chose to build B-328 for owner keys first and leave member keys to B-338 (2026-12-08), so
  R-BTN-372, R-BTN-26 and R-BTN-181 stay partly built under B-338, and R-BTN-372 under B-329
  (`human-operator`) and B-331 (MCP) too. S-BTN-414 and S-BTN-418 are built for owner keys; B-338's
  exit criteria add a member's.
- **2026-12-08 — A dependency target takes its waiting tickets' urgency, and a wait reaches Needs you only through a stuck end (B-543).**
  Rules changed: R-BTN-61, R-BTN-79, R-BTN-163 (and its `baton.no-progress` `park`'s `hold_reason`), rule 2 of §6.6's
  gates, §6.6's default order and its Board and Tickets rank; added R-BTN-370 (§6.6); §13's `ready_tickets` and new
  `inherited_urgency`; §14's ticket, Tickets, Board, conditions and Needs-you reads; added S-BTN-408, S-BTN-409. A ticket
  blocked on a posted dependency waited with nothing to speed its target, and a target that needed a person told no
  one that others waited on it: B-531 waited on B-504, held after repeated fix timeouts, with no entry saying so.
  The owner chose, on 2026-12-08, "Both kinds; expedite+rank" and "Only when stuck", so a target takes the expedite
  and rank of the tickets that wait on it, and a wait is listed only under the nearest ticket that needs a person,
  with `baton.dependents-on-hold` for a held one that has no entry of its own. The same session first specified
  B-543 on the dependency suspension, with a `create-pr` confirm leg, the record in the ticket's own PR ("Ticket's
  own PR", "Confirm leg") and a refusal of cycles, through three rounds of adversarial review; the complexity review
  (B-564) then retired the suspension and `baton.dependency` for a person leg that asks the owner, and the owner
  chose "Rework on B-564": what needed the suspension was dropped, and the record is the person's `depends_on` edit
  B-564 already asks for. The open question lends no urgency: its target is the leg's untrusted `detail`, and the
  wait it leads to is the posted one.
  Adversarial review of the rework, round 1 (two fresh reviewers): blocking — a `depend` refused on a cycle could
  never happen, since §4.4 refuses a post whose edges form one (dropped, with its scenario). Should-fix, all taken:
  a wait now read from `ticket_dependents` by selector (a posted entry or a leg's `select: "posted"`, not a
  parent's), with a provisional row making none; another arena's ticket, not a qualified id, makes no wait; a hold
  anywhere on the chain lends nothing; an owner's expedite past rule 2's bound keeps an inherited tier rather than
  lowering a target; the inherited lane counted as rule 2's, by the tier a claim recorded, with `advice-overridden`;
  R-BTN-79 amended; inheritance evaluated once per transaction; a stuck end is any ticket stuck for its own reason,
  and a waiting ticket is listed under the first one its chain meets; entries are conditions and person's legs, not
  listings; `baton.dependents-on-hold` follows a `park` and has `unhold` and `dismiss`; caps and `truncated` on
  `waiting` and `waits_on`, and `waiting` on the conditions list; S-BTN-408 and S-BTN-409 cases.
  Round 2 (one fresh reviewer): blocking — rank was inherited only from expedited waiters, against the scenario
  (now from every waiter whose chain carries no hold); the inherited lane's count contradicted rule 2 and had no home
  in the data model (now inherited expedite is an ordering key with no lane or bound, rule 2 is main's text again,
  and `ready_tickets` keeps own and inherited expedite apart, the place computed at read). Should-fix, all taken but
  one: no claim that a chain has no cycle (walks skip visited tickets); chains counted in edges, "some chain" for a
  diamond, and every walk capped at 1,000 tickets with `truncated` and a lower-bound count; a ticket waiting on
  several targets listed under each nearest stuck end; no new entry after an owner's `park` (`dismiss` dropped,
  `baton.dependents-on-hold` answered by `unhold` or `park`); `stuck_on` in the ticket read and the inherited rank
  marked on Board and Tickets; field shapes; independent scenario cases, depth, caps and a withdrawn target. Not
  taken: making an unmet `person` outside need a stuck end, since R-BTN-120's prerequisites read reports it and
  B-543's case was a held target.
  Round 3, the last (one fresh reviewer): nothing blocking. Should-fix, all taken: inheritance kept in the projection
  was lost whenever a claim, a release or a rebuild rewrote the row from its view (now `inherited_urgency`, a table
  of its own the order joins); inherited expedite with no bound let one tagged ticket put any number of targets
  ahead of every arena's work (now it shares rule 2's lane and bound, an own expedite first, which the new table
  gives a count to); a ticket that starts waiting on a parked ticket after the park was never asked about (now it
  reopens `baton.dependents-on-hold`, by its block's `since`); R-BTN-370 no longer restates R-BTN-79's intake; the
  Tickets list and the Board carry `rank` and `inherited`. Nits taken: walks go breadth-first, ties by id; "the
  tables below"; `baton.no-progress`'s `park` names `hold_reason: parked`, as built.

- **2026-12-08 — One claim ceiling per key, a runner's concurrency changed live, and both shown (B-580, B-581, B-582).**
  Rules changed: R-BTN-4, R-BTN-57, R-BTN-58, R-BTN-72, R-BTN-75, R-BTN-107, R-BTN-117, R-BTN-188, R-BTN-196, §8.1's heartbeat,
  §11.3's command table, §12.1's runner row, §12.8's *Not observed by Baton*, §13.2's `credentials`,
  `registration_tokens` and `runner_grants`, §13's `runner_starvation` and `queue_refusals`, §14's `not-eligible` detail, grants, tokens and runners reads and the
  ceiling routes, S-BTN-229, S-BTN-285, S-BTN-334; added R-BTN-375 and S-BTN-420 to S-BTN-425, pending (B-580 to B-582), two Decisions
  entries and the vocabulary's *Concurrency, key ceiling*; `docs/security-model.mdx`'s claim ceiling. From [the handoff of
  2026-12-08](../docs/plans/handoff-2026-12-08-runner-claim-ceiling.mdx).
  - **What happened.** The owner set up `leg-lab`, a test arena, with its own runner on bering at concurrency 1,
    under bering's existing runner key, whose `baton` grant had `max_claims` 4. The new grant got the default
    `max_claims` 1, which counted the key's 3 claims in `baton` (R-BTN-4 after B-535, #745), so no probe was ever
    claimed; `baton.unclaimable` and `baton.runner-starved` said only `max-claims`, and the dashboard said nothing.
  - **The owner**, 2026-12-08: "I feel the max-claims mechanism is deeply unintuitive. Can we simplify this?
    Ideally, the runner declares how many parallel claims it can handle and queries the baton server until it
    gets the necessary number of pending legs to execute (or runs out of work). The baton CLI should be able to
    dynamically change the parallelism level for a local runner without the runner restarting. Is there any
    reason we can't securely do it this way?" On the supervising session's plan: "I like this
    plan. Please start a new PR with this plan in a handoff doc for a new claude code cloud session to build into
    a reviewed spec (and generate tickets for implementation in the pr)."
  - **Why an owner's ceiling stays.** A runner's `concurrency` is its own statement and bounds nothing against a
    stolen or misbehaving key; every new `session_name` is a new runner, so only a count over the key bounds it
    (B-535). Runners are trusted (§12.8), so the ceiling bounds how much one key hoards — claims, sandboxes,
    model spend — and is not a security boundary of its own.
  - **One ceiling per key (R-BTN-4, R-BTN-58).** It was set on each arena's grant but counted the key's claims in
    every arena, so a grant's number said nothing about its arena, and a new grant's default of 1 shut out a key
    already busy elsewhere. The ceiling moves to the credential, default 32 (R-BTN-4's maximum), and a grant keeps
    only what the key may do in its arena. **Who sets it**, the question the plan left open: an owner key that owns
    every arena where the key holds a grant in force, under each of those arenas' `approvers`, or an
    administrator — as only an administrator changes a hostname, or a label shared across arenas, today. An owner
    of only some of those arenas no longer bounds the key there by a number of their own; they keep revoking its
    grant, bars (R-BTN-67) and seats (R-BTN-178), or ask an administrator. The converse holds too: an owner who
    grants a key in their arena makes every other arena's owner need them, or an administrator, to change its
    ceiling; that is the cost of one number. The command is `owner key ceiling <repository> <fingerprint> <n>`, not
    the plan's `<key.pub> <n>`: an owner's route is one arena's, and a granted key is named by its fingerprint, as
    `owner revoke` names it. Its `forbidden` for a key granted in an arena the caller does not own tells the
    caller no more than granting the key and reading `other_repositories` would (R-BTN-179). Rejected: the lowest of each arena's
    owners' settings, which keeps a number on every grant and lets one arena's owners stop a key's work in
    arenas they do not own; and administrators alone, which sends an owner of every arena a key serves to an
    administrator for their own key. A registration token gains `max_claims` for the keys it registers,
    **default 1**, not the plan's 32: anyone holding a token registers up to its uses in keys (at most 100), so a
    leaked token's keys start at the least, as its grants did, and the minter names more (§12.8); a re-key and a
    replacement carry the key's. **Migration:** a key's ceiling is the largest of its unrevoked grants'
    `max_claims`, keeping every key's present bound where it does most of its work (leg-lab shows the smallest
    would be wrong); a key with none gets 1, as a re-grant of a revoked one does today; the grant column is
    dropped in the same migration, and an older export imports through the same mapping.
  - **Live concurrency (R-BTN-375).** `baton runner concurrency <n>` changes a running CLI runner's concurrency
    through a Unix socket beside its state file, `0600` in a directory only its OS user reaches. Whoever can use it
    could restart the runner with another `--concurrency`, so it adds no authority; under `builtin` a leg can use
    it, as it can already read the runner's key (R-BTN-107), and the key's ceiling still bounds the result. The
    runner heartbeats at once with the new value, so raising it claims at once and lowering it lets running legs
    finish (R-BTN-4's "Lowering a ceiling does not end existing claims"). **Decided:** the change lasts until the
    runner exits and writes no file the next start reads, so the start command stays the one place a host's
    standing value is written; a second file would silently override the flag its operator reads. Rejected too:
    a call to Baton, which would make a host's own statement Baton's to change and needs a credential beside the
    runner's. A placement pause still declares zero and returns to the value last set.
  - **Visibility.** The heartbeat answer carries the key's ceiling and claims, which the runner logs at start and
    at each change; a `max-claims` refusal names which ceiling refused it, `limits`; `baton.unclaimable` and
    `baton.runner-starved` count their `max-claims` refusals by ceiling; the arena's runner read shows each
    runner's concurrency and its key's claims there and, to owners and administrators only, one count elsewhere,
    never naming another arena (`busy_elsewhere` already says whether there are any). The plan's "the key's claims
    per arena" is served per arena by each arena's read, not as one breakdown: no read names a key's other arenas
    to a reader of one.
  - **Tickets kept in step.** B-550's plan kept `max_claims` on the grant, defaulting to what the runner
    declares; its item 2, exit criterion and invariant are rewritten onto the key's ceiling.
  - **Review, round 1** (two fresh reviewers, 27 findings between them; every one checked against the text). Fixed:
    the ceiling route set a key no arena of the caller's grants, by an empty "owns every arena", and told unknown,
    ungranted and foreign keys apart (now the key must be granted on the route's arena, else `not-found`); another
    arena's pending grant could lock an arena's owner out (now accepted grants count); where no request satisfies
    every arena's `approvers`, nothing said how the ceiling changes (now after a revocation); the token default
    (above); the migration gave seed keys 32 and kept a grant column a reverted deploy would read wrongly (now 1,
    unread, and the column dropped); R-BTN-375's request shape, idle connections, version, exit codes, a second
    process of one session, parent directories and heartbeat coalescing; R-BTN-72's claim triggers, restated in
    R-BTN-375 instead of amended; the count elsewhere served to every reader (now owners and administrators);
    `runner_starvation` and `queue_refusals` with nowhere to keep counts by ceiling; status markers on R-BTN-57
    and R-BTN-188; restated ranges, enums and read shapes (one home); unbuilt fields and flags left unmarked;
    S-BTN-285, S-BTN-421 to S-BTN-425 against the rules; rationale in R-BTN-4's body. Not changed: the missing
    tickets and B-550's rewrite, which this PR files after the review, as the session was asked.
  - **Review, round 2** (one fresh reviewer, 14 findings, none blocking; every one fixed): `baton.runner-starved`,
    open to any reader of an arena, carried the key's claims in every arena (now the runner's numbers and the
    ceiling only); a raise claimed before Baton had the new value, refused by the old one (now once the beat
    declaring it is answered); "accepted grant" named a state R-BTN-146 does not build (now a grant in force);
    who sets the ceiling restated four ways (now each cites R-BTN-58); a seed key's ceiling at its first grant;
    `docs/security-model.mdx`'s per-grant ceiling; rationale and a restated R-BTN-4 clause in R-BTN-375; how a
    refusal past both ceilings counts; `root` above the socket's directory; unbuilt markers on the grants read;
    S-BTN-422's citation; this entry's rules list; the command's spelling and the `forbidden`'s disclosure (above).
  - **Review, round 3** (one fresh reviewer, of the round-2 fixes and the tickets; 11 findings, none blocking; every
    one fixed): `baton.runner-starved`'s `held` still counted a runner's claims in every arena (now the two ceilings
    only); S-BTN-420 asserted B-582's `limits` (moved to S-BTN-425); "accepted grant" left in S-BTN-421; B-535's
    item 3 and B-550's item 1 noted but not rewritten; B-581 named one of the six places that read concurrency 1;
    the tickets' marker lists, a seed key's first grant, the admin route for an unbound key, a refused grant's
    atomicity, the re-key and import paths, and the sidecar's and the socket's clauses. Known and accepted: a
    `key-ceiling` refusal and the public count here bound the key's claims elsewhere from below.

- **2026-12-08 — Operator work: session claims, operator legs, a person meeting `human-operator`, the operator-work read and join requests (B-327).**
  Rules changed: R-BTN-121, R-BTN-174, R-BTN-69, R-BTN-120, R-BTN-205, R-BTN-26, R-BTN-61, R-BTN-195,
  R-BTN-201, R-BTN-130, R-BTN-127, R-BTN-155, R-BTN-75, R-BTN-204, R-BTN-188, R-BTN-4, R-BTN-19, R-BTN-178, R-BTN-181, R-BTN-160, §9.1's claim;
  §4.2's tag mapping, §6.6's rules 4, 7
  and 9, its new `sessions` gate and the default order, §9.4's end table, §9.5's reaping, §11.4's screens, §12.1's
  member and owner rows, §13's `ready_tickets.required_caps`, §14's `branch-holder` callers, §5.9's title; added R-BTN-372, R-BTN-373, R-BTN-374 and S-BTN-413 to S-BTN-419, pending
  (B-328 to B-332). From [the operator-work proposal](proposals/operator-work.md), rewritten the same day onto
  the designs that landed after its first version of 2026-11-24, and [ticket ownership's *Session
  claims*](proposals/ticket-ownership.md#session-claims) (the owner's decisions 8 and 11, 2026-11-25 and
  2026-11-26). The owner's brief, 2026-11-24: "It should be possible for a user to sign in to Baton (via CLI,
  web UI or MCP) for interactive operator work, taking an -otherwise unblocked- operator ticket and completing
  it in their agent session (MCP) or triggering a sandboxed opencode leg which they immediately get a link to".
  The owner's ruling, 2026-12-08, on the proposal's four open decisions: "yes, go with your recommendations" —
  (1) a session claim meets `human-operator` and every `from: executor` capability, and values 12 reads "the
  claimant's own statement"; (2) a course naming no operator legs has its start leg, when it qualifies; (3) a
  join request is an owner's or administrator's dashboard session's, open for an hour; (4) the assignee is
  shown, never a filter.
  - **Session claims (R-BTN-372).** Ticket ownership's design, placed: who may hold one, which legs, the gates,
    the moves, the lease, the CLI and MCP forms and the lapse. It amends ticket ownership's "rule 4 binds as
    written" by the ruling's (1); before, a session claim was refused every leg whose `requires` named a
    capability, so no `OP` leg and neither of `create-pr`'s `implement` and `fix` could be worked in a person's
    session. R-BTN-26's holder query answers a person's key for its own session claims; §9.4 gains the
    `alarm:session` reap, no failed attempt; §9.5 times a session claim's lease from its last call.
  - **Operator legs (R-BTN-121, R-BTN-69).** `operator_legs` and a leg's `sessions`; `OP`'s `human-operator`
    counts only at a course's operator legs; before, it held an `OP` ticket's review and merge legs for a runner
    stating a person was there. `human-operator` became the claimant's statement (R-BTN-174 cites R-BTN-372).
  - **The operator-work read (R-BTN-373)** and **join requests (R-BTN-374)**: a request is advice (the default
    order and R-BTN-61's merge place it after expedite), meets `human-operator` for the one claim that serves it,
    has its runner raise `interact` (R-BTN-195), and leads its requester to Open leg page through R-BTN-113;
    `launch-candidates` marks it (R-BTN-201). Rejected, with the first version: operators as runner keys owners
    name (a runner is always agent-driven: human intent), a local MCP server as the person's runner (the owner's
    2026-10-17 ruling for a remote endpoint), owner-kept operator lists with hashed emails (a third root of
    identity beside keys and the forge roster), and orders a launcher fills (the word is R-BTN-202's; Fieldhouse
    runs no launcher, and a running runner serves a request).
  - The routes and the `join_requests` table are in [the data model and API
    proposal](proposals/data-model-and-api.md#session-claims-operator-work-and-join-requests) until built.
  - **Review, round 1** (two fresh reviewers, 26 findings between them, overlapping; every one fixed): the
    arrival's writer `person` did not exist (now its key's, `owner` or `member`, admitted by R-BTN-188's
    default); any runner claim met a join request's `human-operator`, for every leg it advanced into (now only a
    claim naming the request, for the requested leg's run); the fresh-branch requeue and the `end` head check
    contradicted R-BTN-25 and split a ticket's PR (now the next claimant continues the branch and a late push is
    outside work, R-BTN-203); `human-operator` capability rows still blocked every leg of an `OP` ticket (now
    none, R-BTN-75); members could hold no claim (R-BTN-204, §12.1); the fence's holder query saw no tickets for
    a person's key; no ceiling bound an owner's agent (now 2 claims a person); messages reached only runners
    (now addressed to the claim); unnamed refusals, lease length, run deadline, rules 1's `host`, 11 and
    `isolation`, the join request's eligible gates, life and live-request bound; the MCP allowlist without the
    claim itself; administrators and the assignee in the operator-work read; an operator leg that could not
    raise `interact`; stale context pages (architecture, product, human intent, values 12) and §5.9's title;
    one-home drift and the tickets' citations.
  - **Review, round 2** (one fresh reviewer, 11 findings; every one fixed): five restatements of the operator-leg
    scope dropped R-BTN-121's "on a course with none it counts at every leg" (now each cites R-BTN-121, and
    R-BTN-75 drops the row only on a course with operator legs); round 1's `owner` and `member` arrival writers
    let a key move any ticket by an arrival posted outside a claim (now the arrival is the holder's, carried by
    the move as a runner's, R-BTN-39); the brief had Baton read the leg's instructions from git (now pointers
    at `snapshot_sha` the client reads, values 4); a join request was never recommended to the runner without
    `human-operator` it is for (now recommendations count it met; a claim naming a request not open is
    `not-open`); a session claim's reap could stay fence-pending forever (now never, R-BTN-19); the operator
    work's callers and an owner's join-request set; R-BTN-4 and R-BTN-178 left unamended; a delivered release
    with no end; the selector, the join request's claimant-dependent gates (`chain`, `isolation`), the scope
    check over MCP, and `isolation: session` on a `sessions` leg; B-328's `--claimable` step, which refuses an
    `in-review` ticket's `fix` leg, and B-328 and B-330's missing dependency on members (B-338); stale
    product, architecture and human-intent lines. B-331 waits for a ticket building the interactive grant,
    which none does yet.
  - **Review, round 3** (one fresh reviewer, 14 findings; every one fixed, the last round): a session claim's
    deadline ended it with two reasons (now Baton ends it `released:leg-timeout`, a failed attempt, and only an
    owner's release or a stop ends it `released:requested`); a lapsed MCP claim's late push was claimed to be
    found by R-BTN-203, whose table does not find a push before a PR (now the next claim's answer names the
    head the lapsed claim last reported, and a claimant finding it moved suspends the leg for a person); the
    `runner` writer admitted a person's arrival under every stored policy, `protected` ones included (now a
    writer `session` of its own, which `cooperative` admits and `protected` and stored policies do not, the
    `sessions` gate refusing where it is not admitted); §9.1's claim had no `join_request` and a claim without
    a ticket no rule for a requested leg; a session claim could raise no condition; the dashboard screen left
    out administrators; §14's and §12.1's holder-query rows; `ready_tickets` with an open request; the
    request standing in for a grant (now it stands for the declaration only, the grant still admitting
    `human-operator`); a read for the person's own claims and requests (`mine`); stale arrival text, B-329's
    field name, a false Decisions clause, two overlapping Decisions lines and the fence-pending fact stated
    twice.
  - **Merged with the complexity review** (the entry below), which landed first. Its finding A5 had the ticket
    ownership proposal retire `requires: human-operator` and the `OP` tag once session claims land. The owner,
    2026-12-08, asked whether the review had them wrongly as dispensable, keeping them only if so: it had. A5
    counted courses ("no shipped course uses it"), but `OP` is a ticket's tag, live on fourteen tickets that
    day, among them the owner's own sittings; rule 4 enforces it; and a session claim admits a person without
    keeping a runner off a ticket only a person can do. So `human-operator` and `OP` stay, scoped to operator
    legs, and the proposal says why. The rest of the review is taken as it stands: `max_duration` for the run
    deadline, `requires` for a verdict's `host` (so a session claim's and a join request's gates name no rule 1
    `host`), one MCP credential record with driver `person` (B-423) for the interactive grant, which B-331 no
    longer waits on, and `error.needs-person` (R-BTN-195) for the retired `suspend` raise, which a claimant
    finding a lapsed session's branch moved now raises.
- **2026-12-08 — The complexity review: the owner's eight rulings, and the review's findings that change no built code.**
  Rules changed: R-BTN-1, R-BTN-4, R-BTN-6, R-BTN-9, R-BTN-11, R-BTN-12, R-BTN-20, R-BTN-26, R-BTN-28, R-BTN-29, R-BTN-31, R-BTN-35, R-BTN-39, R-BTN-40, R-BTN-47, R-BTN-50, R-BTN-51, R-BTN-53, R-BTN-55, R-BTN-57, R-BTN-58, R-BTN-60, R-BTN-61, R-BTN-63, R-BTN-64, R-BTN-66, R-BTN-67, R-BTN-69, R-BTN-71, R-BTN-72, R-BTN-74, R-BTN-75, R-BTN-76, R-BTN-77, R-BTN-79, R-BTN-83, R-BTN-85, R-BTN-88, R-BTN-90, R-BTN-92, R-BTN-94, R-BTN-96, R-BTN-105, R-BTN-106, R-BTN-107, R-BTN-108, R-BTN-109, R-BTN-110, R-BTN-116, R-BTN-117, R-BTN-121, R-BTN-122, R-BTN-126, R-BTN-127, R-BTN-129, R-BTN-130, R-BTN-131, R-BTN-134, R-BTN-137, R-BTN-138, R-BTN-139, R-BTN-140, R-BTN-141, R-BTN-143, R-BTN-144, R-BTN-149, R-BTN-155, R-BTN-158, R-BTN-159, R-BTN-160, R-BTN-161, R-BTN-162, R-BTN-163, R-BTN-167, R-BTN-174, R-BTN-179, R-BTN-180, R-BTN-181, R-BTN-182, R-BTN-183, R-BTN-185, R-BTN-186, R-BTN-187, R-BTN-188, R-BTN-189, R-BTN-190, R-BTN-193, R-BTN-194, R-BTN-195, R-BTN-199, R-BTN-202, R-BTN-203, R-BTN-204, R-BTN-205, R-BTN-369; §2's bindings, §6.2, §7.2 and §7.9, §8.1's heartbeat, §9.4's ends, §11.4's ticket states, §12.7, §12.9, §13's tables, §14's routes, §16's title; scenarios S-BTN-20, S-BTN-33, S-BTN-39, S-BTN-42, S-BTN-44, S-BTN-45, S-BTN-52, S-BTN-105, S-BTN-109, S-BTN-110, S-BTN-116, S-BTN-117, S-BTN-131, S-BTN-167, S-BTN-172, S-BTN-175, S-BTN-185, S-BTN-192, S-BTN-197, S-BTN-209, S-BTN-212, S-BTN-214, S-BTN-215, S-BTN-217, S-BTN-220, S-BTN-225, S-BTN-230, S-BTN-298, S-BTN-309, S-BTN-313, S-BTN-317, S-BTN-320, S-BTN-380, S-BTN-387, S-BTN-388, S-BTN-389, S-BTN-394; gates G-BTN-68, G-BTN-70, G-BTN-136, G-BTN-148, G-BTN-154.
  The owner asked for a review of both specs for unnecessary complexity
  ([docs/review/2026-12-08-complexity-review.mdx](../docs/review/2026-12-08-complexity-review.mdx)) and, in this session,
  chose "Spec + tickets (Recommended)": amend now what changes nothing built, file a ticket (B-544 to B-572) for every
  change that needs code. The owner's rulings on the review's eight questions, 2026-12-08:
  1. A3, "Drop them (Recommended)": a leg asks a person in two ways, ending into a person's leg or `interact`. The
     conditions proposal's handler chain (bindings, handler tickets, the `ask`, `deliver` and `announce` courses) and
     the in-claim suspend wait go; R-BTN-162 retires; R-BTN-161 now says no condition has a handler course, which is
     what is built; `hitl`, a course's own `suspend` types and `suspend_output` retire with B-564, the dependency
     question becoming a person's leg with options `depend`, `go-on` and `park`. §7.9 (handler courses) is deleted and
     §7.10 (leg events) is now §7.9. Decisions 91:108 to 91:111 retire.
  2. E1, E2, "Baton closes (Recommended)": in a Dibber store that names Baton as its coordinator, Baton's end station
     closes the ticket and the file stays put; the store writes only a withdrawal; no `status: done` push or archive
     move follows a merge (B-557). `position-disagrees` applies only to a store without a coordinator.
     Decision 91:40 is rewritten. Lost Baton state then re-imports a closed coordinated ticket as live, which is the
     fail-closed re-review values 1 already chooses.
  3. G7, "One cut (Recommended)": the `home` and `repository` to `arena` rename is one cut across Baton and
     Fieldhouse, gated by the client-version floor, with no third name (B-358, narrowed). Prose says "arena" now.
     B-358's stages 1 and 2 landed the same day (the entries below): the spec writes "arena", and the routes and
     response fields have both names since stage 2 (R-BTN-371). The rest — the CLI's flags and variables, the
     dashboard's screens, the stored names and Fieldhouse's identifiers — moves in the one cut, which also retires
     the `/v1/repositories` routes and the `repository` field.
  4. E7, "Pull only (Recommended)": the sync want is the one trigger (R-BTN-94, retitled); a webhook records it and
     a runner, a cron job or a CI schedule answers it. Dispatch, its App key and trigger tokens go once runners poll
     (B-559), after which Baton holds no acting credential (§12.7). Decisions 91:118 and 91:153 are rewritten.
  5. C1, "Withdraw need (Recommended)": an account that cannot serve makes its runner stop declaring the capability,
     with a reason and a probe; a leg in flight ends `released:blocked` on it; nobody-can is the capability block.
     `released:provider-exhausted` and `provider-suspended` retire with B-549, and so does the provider use of
     `cannot-finish:capability`; `error.capability` stays (R-BTN-160); that end stays for an unavailable course source and for leg scripts
     (S-BTN-110), which the ruling's list did not foresee. The designed leg-level wait they would have written was never
     built (R-BTN-75); it would have refused every runner, Fieldhouse's fallback included.
  6. F1, F3, "Both (Recommended)": one `approvers` list replaces `approvers.members` and `approvers.policy`; the
     trust settings become policy knobs: `forge_identities` (`[{host?, id, class}]`, class `pusher`, `runner` or
     `human`, ids not logins) replaces `pushers`, `runner_pushers` and `human_identity`, beside `code_repos` and
     `scope_policy` (R-BTN-188, B-560). Tighten or loosen survives for holds, bars and the owner settings outside the
     policy (R-BTN-186); turning `api_keys` on stays a loosening. A stored policy whose two lists differ migrates to
     the stricter one, refused for the owner when neither implies the other.
  7. C5, "Drop bars; retire read (Recommended)", first half: required bars and holder bars go; owner bars, a
     leg's `barred_tags` and `no_chain_from` stay; B-552 renames runners' tags to labels, which fold in `kind` and
     `model_id` (R-BTN-60, R-BTN-67). Decision 91:55 is rewritten.
  8. G2, same answer, second half: the host forge broker read and its key retire (B-562, superseding B-131); the box
     is called the forge gate on both sides.
  Changed without a ruling, nothing built changing: one requirement list per leg, `host.*` folded into `requires`
  with "at least" capability types (C2, B-354); `deadline_s` is `max_duration`, as every course ships (D4); the
  B-356 interim stated once, in §9.4 (D2); "claimed" for "holds a claim" (B4); §11.4 holds the ticket-state list the
  code defines (B1); one name, the probe key (F7); `max_blocked` dropped before it was built, and `wait_s`, which only course
  validation reads, retiring with B-564 (H6); the courier marked for removal (A4, B-563); "adopt" kept
  for the owner's command (H10); §16 retitled "Cutover and the git mirror"; `baton tickets` spelled as the CLI takes
  it (E3). Proposals: one Baton-created ticket replaces the "unwritten" and "Baton-born" tickets, with one overdue
  condition, `baton.ticket-unwritten` (E4); `baton.ticket-dropped` goes, and a ticket gone from its store is
  `baton.ticket-missing`, as built (E5, proposal only); one notifier is the deliverer of
  "tell a person" (A4); an intervention request is a Needs-you entry (A8); one MCP credential record with a driver
  and a transport replaces three shapes and the writer `person` (F4); one table of which identity gives which power
  (F5); runner helpers as duties on a grant (F6, in the security proposal; the
  built `service:<fingerprint>` writer and `deliver_interactions` stand); one `kind` field per leg (D1); one `agent_command` override and no
  `entry.json` (D5); `leg-conversations.md` merged into `leg-sessions-acp.md` and the check-runner design deleted
  (H7); version checks named for what they compare (C6); one status line per proposal (H7). Removed before they were built: the `changes` ticket source, the board's `check?` field and `selection_verdicts.host_json` (the check runner is not to be built, B-290; `host` became `requires`); the heartbeat's `host: {memory_mb}`. The proposal-only scenario and gate ids S-BTN-95, S-BTN-127, S-BTN-128, S-BTN-129, G-BTN-115 and G-BTN-147 went with the designs they tested (`max_blocked`, handlers and the suspend wait) and are not reused. R-BTN-53 is retitled for the probe key; S-BTN-131 is "Needs you lists conditions". Prose says "arena" where it said "home" (ruling 3), the words B-358's stage 1 also wrote.
  Most of the prose changes in the rules listed above are that rename; the rest are cited to the ticket that builds or removes the thing.
  Adversarial review, round 1 (two fresh-context reviewers, one on the sections and one on the proposals and docs;
  every finding fixed): the loosening gate on the owner settings outside the policy stays (R-BTN-186), and a stored
  policy whose two approver lists differ migrates to the stricter (R-BTN-188, B-560); duty classes went back to the
  security proposal, leaving the built `service:<fingerprint>` writer and `deliver_interactions` (R-BTN-181,
  R-BTN-192); the forge identity ids are fields the adapters read (§3, B-560); a ticket Baton closed in a coordinated
  store stays closed when a post returns it (R-BTN-12, §4.4, B-557); `baton.ticket-missing` and R-BTN-147 are as
  built; `barred_tags`, `no_chain_from` and R-BTN-106 stand, only required and holder bars retiring (R-BTN-63,
  R-BTN-67). In the proposals: a person's MCP credential ends with the session that approved it and an owner can
  revoke it; an intervention's OAuth credential is agent-driven; a member confirms with `member confirm` (B-423);
  the notifier is a runner key with the notifier duty; only runner legs are named in routes, and `build-app` lost
  its `fixed` station; the check-runner's `forge-check` kind and the proposal-only S-BTN-81, S-BTN-123 and G-BTN-143
  went (not reused); `mcp_keys` has one home, the OAuth spec's §12.
  Adversarial review, round 2 (three fresh-context reviewers; every finding fixed): the dependency question is
  decided in R-BTN-71 (not built, B-564): a person leg `dependency` that asks the owner with `answer_source: person`,
  outcomes `depend` (a `ticket` prerequisite, R-BTN-120) and `go-on`, and `park` from the Needs-you entry (B-544,
  R-BTN-116), so no pusher answers it through git; `baton.dependency`'s row in R-BTN-163 is back, retiring with
  B-564; a forge id appears in at most one `forge_identities` entry (R-BTN-188); R-BTN-186 lists every loosening the
  code checks; `cannot-finish:capability` and `error.capability` stay, B-549 deleting only the provider writers; no
  rule counts repeated blocked ends; the heartbeat's `withdrawn` entry carries a withdrawal (R-BTN-9, R-BTN-72, not
  built, B-549); want-polling is not built (R-BTN-94, B-559): a runner answers the sync want with its
  machine key and accepts the machine-key board, and an arena that needs `std:decision@1` or outside-work
  attestations read from git keeps a CI or cron sync holding the sync key (R-BTN-93), never on a runner host;
  B-559 deletes `unblocked_trigger`; `homes.json` entries are saved entries, "the entry in force"
  (R-BTN-127, S-BTN-225). In the proposals: runners claim runner, reconcile and cancel legs, and fact and call legs
  are never offered; channel legs are the notifier's; the gate fragment is `baton repo protect <arena>
  --print-gate` (B-571); a PR in the arena's config repository is not called an "arena PR". The served
  `not_built.handler` stays `R-BTN-161`, which code comments cite for handlers.
  Adversarial review, round 3 (three fresh-context reviewers; every finding fixed): while dispatch lives, its limits
  are stated again, since the App's Actions: write could start any workflow: Baton dispatches only the registered
  repository's own target and a named default-branch `unblocked_trigger` with a `tickets` input, its credentials
  host secrets (R-BTN-94); §12.7's "no Actions" is not built (B-559), the App requesting Actions: write today. A
  runner answers the sync want through its executor and posts with its machine key, accepting the machine-key
  board; an arena that needs `std:decision@1` or outside-work attestations from git keeps a CI or cron sync holding
  the sync key, never on a runner host (R-BTN-72, R-BTN-203, B-559). `runner_pushers` logins move to forge ids only
  by resolving each through the forge adapter, an unresolved one leaving its arena unmigrated and enforced (§13.1);
  the two approver lists merge only where one implies the other, else both stay enforced and the owner is told
  (R-BTN-188); two presets are not built (B-560); a `forge_identities` entry is unique by `(host, id)`. The
  dependency question's `depend` needs a posted dependency, which the person adds to the ticket, and is refused
  `invalid-params` without one (R-BTN-71). The closure switch is `coordinator.status` (§4.4, B-557). An executor
  withdraws and again provides a name, and makes the `released:blocked` end for one (R-BTN-107, B-549). One home
  each: the two ways to ask in §7.2, withdrawing the need in R-BTN-72. `error.capability` stays (ruling 5 above
  corrected), and R-BTN-162's row keeps `short_waits` under R-BTN-72. In the tickets and proposals: a notifier's
  host runs no legs, channel legs running on an alert runner that holds no notifier key; B-559 runs the sync's
  repository code through the executor, signs the post outside it with the machine key and keeps the mirror's
  dispatch until B-566; B-560's migrations fail closed; `depend` waits on the synced `depends_on`; B-543, B-64,
  B-67 and B-563 name who owns the courier and the dependency question; ruling 7's notes reach B-48, B-199, B-200,
  B-203 and the standard courses (`barred_tags` and `no_chain_from` stay).

- **2026-12-08 — R-BTN-371: the API serves an arena under `/v1/arenas` and names it `arena` (B-358 stage 2).**
  Rules changed: R-BTN-371 (added); §14's *Arena routes*; the front's terminology note; added S-BTN-412.
  Every `/v1/repositories[/…]` route is also served as `/v1/arenas[/…]`, and every `repository`
  in a response is also written `arena`. The front and the core route a request by its old form
  through one function, so an alias reaches the same handler and the same authorization — never a
  check of its own — while the request itself is left as sent, its signature over the path the
  client signed. The old prefix is recorded as a `deprecated_fields` sighting once a day per
  arena, not as an event: an event moves the state version, so a read by the old name would have
  written state and expired every ETag. Only a served request records one, so a stranger's
  guesses write no rows. Both names stay until the owner retires
  the old ones; the CLI, the dashboard and the stored names follow in stages 3 and 4. MCP is not
  built (R-BTN-130), so its `arena` parameters wait for B-423.

- **2026-12-08 — Terminology: the spec writes "arena" (B-358 stage 1; no rule changed).**
  Rules changed: none.
  The rename the 2026-11-26 entry deferred starts with the text. The spec and the live docs pages
  write **arena** for a registered repository and for a ticket's home, **the arena in force** for
  the CLI's home in force, and **config repository** where they mean the git repository an arena's
  `.baton/` lives in; "repository" alone now means a git repository. §3 is retitled "Arenas and
  forges", and rule titles follow the words. The front's terminology note shrinks to the names
  later stages change — the routes, flags, variables, screens and stored names, still written
  `repository` and `home` — and ids, scenario titles, routes, fields and file names are unchanged.
  Every rule says what it said: no behaviour changes, so no ticket's citations go stale.

- **2026-12-07 — Leg joins: Baton signs the token a person opens a leg's Spotter session with (B-459).**
  Rules changed: R-BTN-113, R-BTN-195, R-BTN-33; §2's bindings, §8.1's heartbeat, §8.3's handle, §13's `claim_legs`
  and `leg_joins`, §14's `POST /v1/ui/claims/{id}/join` and `GET /v1/leg-join/keys` and the reads' `session_join`;
  gate G-BTN-101; added S-BTN-403, S-BTN-404, S-BTN-405, S-BTN-406, S-BTN-407. The owner settled on 2026-12-01 that
  Baton, not the runner host, signs the join Spotter verifies (the [leg sessions proposal](proposals/leg-sessions-acp.md),
  part 5): Baton already knows who the person is and whether the link is theirs to see, and a host-held key would have
  to be trusted to name people. The format is Spotter's (`acp_spotter::join`, its R-SPT-9), so Baton's signer is
  checked against Spotter's own test vector. Before, one link per run was shared by everyone who held it, and Spotter
  could not say who sent an input; Baton recorded nothing of who opened a session. The record went to its own table
  because `events.kind` is a closed set and a join minted is not a connection made.

- **2026-12-07 — The 0.1 blockers of the 2026-12-07 spec review: run counts restart, an `attention` asks the person, core's owner decisions are conditions, an end may name the next leg.**
  Rules changed: R-BTN-12, R-BTN-63, R-BTN-69, R-BTN-70, R-BTN-71, R-BTN-75, R-BTN-76, R-BTN-83, R-BTN-116, R-BTN-120, R-BTN-163, R-BTN-182, R-BTN-199, R-BTN-368,
  R-BTN-195, R-BTN-205, R-BTN-369; §4.4's syncs, §8's result shape, §9.1's finishing body, §9.4's end body and
  `released:cannot-finish:spec`, §13's `run_restarts`, `runs_from`, `ready_tickets` and `ticket_questions`; scenarios
  S-BTN-20, S-BTN-231, S-BTN-371, S-BTN-389, S-BTN-390, S-BTN-391; added S-BTN-394, S-BTN-395.
  A leg's run count restarts at a route, an adopt, a person's answer for the legs its option `grants`, and an owner's
  `grant` (§13's `run_restarts`), and every reader of the count counts from the newest restart; before, a grant was stored
  nowhere and "one more run" had no record. A cycle through a `kind: person` leg is bounded (R-BTN-69), so `create-pr`'s
  `decide` loops validate; built `<option>-<i>` options inherit their option's `grants`. An `attention` verdict answering an
  arrival queues the station's person's leg (R-BTN-83, R-BTN-205), raising `baton.selection-attention` only in a course
  with none; before, it left the ticket with nothing queued and no one asked. Core's own owner decisions, `baton:no-progress`
  and `implement-dependency-<n>`, become the `suspend` conditions `baton.no-progress` and `baton.dependency` with a
  `condition` block (R-BTN-120) and the `ticket resolve` route (B-527); before, the spec gave them no table, route, block or
  Needs-you entry. A completed end may carry `next`, queued `next_source: holder`, as an interim until `create-pr`'s selector
  chooses `fix` after a red conflict marker (B-356); before, only a person's leg could name `next`, and §4.4's standard
  conflict path had no rule. A routed `error.needs-person` carries its message as the end's `detail` (200 characters),
  which is the question (R-BTN-195); before, no field held it. Provider exhaustion ends `released:provider-exhausted`
  with no failed attempt, as the server does (`src/core/attempts.ts`), replacing B-291's "a failed attempt". R-BTN-182's
  trusted runner sends no forge credential to the push URL; its REST reads go to R-BTN-369's base URL with the token
  file, its writes to the push URL. A sync raises no condition (§4.4); a dependency suspension finishes no run (R-BTN-71).
  The owner's rulings, 2026-12-07, on the [2026-12-07 spec review](../docs/review/2026-12-07-spec-review.mdx):
  "Restart the leg's count (Recommended)", "Ask "what next?" (Recommended)", "Make them conditions (Recommended)",
  "Selector, interim holder next (Recommended)". Extending the first to `baton.no-progress`'s `grant` (a restart, not one
  more run) and following the code on provider exhaustion are this PR's choices, for the owner's review.
  Adversarial review, round 1 (two fresh reviewers, the diff and the impact list): 23 findings, all verified against the
  text and fixed. A completed end's `next` joins every list of what queues a leg (R-BTN-70, R-BTN-83, R-BTN-116, §6.6), names
  only a runner leg with runs left, and yields to a carried verdict or a queued person's leg; an `attention` answering a
  selection want queues the person's leg too; a person's leg bounds a cycle only with `answer_source: person` and no
  `expires`; the no-progress comparison reads restarts, not run counts, which every run changes; provider exhaustion waits
  the course's first backoff without counting an attempt (R-BTN-76); the soak counts runs past `max_runs` from the newest
  restart (R-BTN-368); `baton.dependency` closes when its target reaches an end; `run_restarts`' causes are `route`, `adopt` and `grant`, and
  B-521, which adds the table, adds it to R-BTN-88's default export sections with the code (S-BTN-50 holds the two equal); the `condition` block kind joins R-BTN-75's lists and R-BTN-12;
  S-BTN-231, S-BTN-371 and S-BTN-389 are restated; B-527's migration moves only core's two kinds, the others leaving
  `ticket_decisions` by B-56 and B-524.
  Round 2 (one fresh reviewer): 10 findings, all verified and fixed. `create-pr`'s rounds count from `review`'s newest
  restart, so `retest` and `fix` give a fresh round limit, as the owner's answer said ("You get a fresh `max_runs` (3 review
  rounds) before `decide` asks again"); the standard courses' "exactly one more round" is rewritten. A repeated
  `released:provider-exhausted` end was bounded (round 3 replaced how), its wait being a `retry` row shown as
  `provider-exhausted`. An `attention` queues only a person's leg with runs left. §4.4 says a sync's post names no
  condition; `ready_tickets` leaves out `ticket`, `need` and `condition` blocks only; `baton.dependency` closes when its
  target ends or closes, in both rules; the vocabulary page names the end's `next`.
  Round 3 (one fresh reviewer): 5 findings, all verified and fixed. Round 2's `baton.no-progress` after three provider
  exhaustions would have held every ticket a dry account touched until an owner answered, the fault the 0.1 plan names
  first; instead the wait is the policy's `backoff_s`, doubled per consecutive exhaustion up to `exhausted_retry_s`,
  raising nothing (R-BTN-76, S-BTN-20). `create-pr` asks again at the last restarted round, not a fourth; "what next?" is
  also the question of a person's leg an `attention` queued (R-BTN-116); an owner's route and Baton's own transitions
  come before an end's `next` (§9.4); R-BTN-205's opening and decision 91 name the interim.

- **2026-12-07 — R-BTN-181: a human-only key writes as `human` only on a repository it owns; two open questions closed.**
  Rules changed: R-BTN-181 (§12.1's human-only row, *Writers*, *A person's answer*), §14's attestations row; open questions.
  A `human_only` key's attestation, a person's answer included, counts as writer `human` only on a repository the key is an
  owner of, or as a break-glass line (R-BTN-188), as the approver entry and R-BTN-185's WebAuthn credential already required;
  before, any human-only key of the tenant wrote one on every repository, against R-BTN-58's "owning one repository confers
  nothing on another". The open question on a human's wrong-head merge is settled in the security proposal (B-140):
  `human-merge` shows a merge pinned to `H` with the forge's expected-head parameter, a merge of another head raises
  `baton.unreviewed-merge` (`notify`) and nothing reverts a human's merge. The open question on `bypass_actors` read access
  is closed: `baton repo protect --check` runs with the person's own credential and no narrower permission is sought before
  B-140. The owner's rulings, 2026-12-07, on the [2026-12-07 spec review](../docs/review/2026-12-07-spec-review.mdx):
  "Scope to owned repos (Recommended)", "Pin the merge, flag misses (Recommended)", "Close it: your own credential
  (Recommended)".

- **2026-12-06 — A question for the owner is a person's leg (owner-question routing).**
  Rules changed: R-BTN-116, R-BTN-63, R-BTN-83, R-BTN-71, R-BTN-72, R-BTN-205, R-BTN-69, R-BTN-108, R-BTN-110, R-BTN-195, R-BTN-160, R-BTN-122, R-BTN-163, R-BTN-131.
  R-BTN-116: a person's leg's own `options`; `question_from`, a list of outputs the question is
  built from (an inline `std:review-question@1`, whose options replace one of the leg's, or a
  `std:owner-question@1`, R-BTN-108 and R-BTN-110, which supplies text only); an option's `grants`, one more run of a leg that has used
  its `max_runs` (R-BTN-63), which `decide`'s `fix` and `retest` give `review` at the round
  limit; *Which question*, the order of a question's sources (an `error.needs-person`'s
  message, one built from an output, "what next?", else posted), Baton's
  own question's id, and its text served from the record (§13's `ticket_questions` gains `source`
  and `run_id`; §14's Needs-you read serves `source`, `text` and option labels); a runner leg's
  finishing `advance` may name a person's leg as `next`, which Baton queues with `next_source:
  baton` and never offers to a runner. R-BTN-63: the finishing `advance` carries `next?`, and an
  arrival that queues a person's leg needs no selection. §6.6 rule 1: no `advance` starts a leg
  while a person's leg is queued. R-BTN-83 and R-BTN-72: the only next leg a result may name is a
  person's; R-BTN-83's *An arrival left with nothing queued*: a holder's end after an arrival
  with no leg queued and no verdict queues the station's person's leg, else leaves a want and
  raises `baton.missing-next`, which no rule had named; R-BTN-71 points to it. R-BTN-69: §5.2's
  `options`, `question_from` and `needs_person` rows. R-BTN-195: `needs_person`, an
  `error.needs-person` that holds nothing, spends no attempt and queues the person's leg;
  R-BTN-160's `interrupt` row and §9.4's `released:cannot-finish:spec` row point to it. R-BTN-163:
  core's own decisions are the only owner decisions. §4.4: which questions are stored is
  R-BTN-116's, and `stations[].decisions` leaves the board post, and a post carrying it is
  refused. R-BTN-131:
  `create-pr` gains the person's leg `decide` (`docs/standard-courses.mdx`), and its review-rounds,
  review, no-push fix and unreachable-gate questions move onto it. The proposal is
  [`spec/proposals/owner-question-routing.md`](proposals/owner-question-routing.md); the tickets are
  B-521 to B-525, with B-456 and B-465 reworked. The owner's rulings, 2026-12-06, in the
  owner-question routing session: D1 and D7 "Take the recommendations for D1 and D7" (`decide`
  offers fix, retest and accept, from and to `reviewed`, `fixed` and `adjudicated`, with no park
  option; B-456, B-465 and B-474 are reworked onto it); D2 "No expiry (Recommended)"; D3 "Allow it
  now (Recommended)"; D4 "Queue the person leg (Recommended)"; D5 "Build Part 4 now
  (Recommended)"; D6 "Migrate open questions (Recommended)" (the migration is under *Migrations
  the implementation still carries*). The result-named person's leg is the interim before the
  selector: it retires with the standard courses' selectors (B-356, under B-351). Review round 1 (an adversarial reviewer
  on the whole diff) found three blocking faults, all fixed: the finishing `advance` carried no
  `next` or verdict, so the no-next rule fired on every arrival (now evaluated at the holder's
  end); `needs_person` sat on R-BTN-160, R-BTN-122 and R-BTN-71 unamended (now one home in
  R-BTN-195, the others pointing to it); and §6.6 rule 1 let a verdict's `run` start `fix` while
  `decide` was queued. Its should-fix findings were fixed too: one order for a question's
  sources, the question's text and labels in §13 and §14, the unreachable gate's waiver, who
  queues `decide` at the round limit (`adjudicate` leaves `create-pr` with B-524),
  `decisions-dropped` given one home in the migration, the vocabulary page, and B-456's head
  binding. Review round 2 found that R-BTN-205 (*Who runs it*, the want for an arrival left
  without a verdict), R-BTN-72 (*Selecting*) and R-BTN-122 (the retry policy handles every
  `interrupt`) still said the old thing; each is amended in place, and R-BTN-160's and §9.4's
  rows now cite R-BTN-195 rather than patch an exception. It also moved the `error.needs-person`
  message ahead of a built question, gave the migrated question its id and source, kept the
  migration and the unreachable gate's wait off `pr-open`, and left a runner leg's `next` to
  B-353 and B-356 so B-521 strands nothing. Review round 3, the last, found that nothing granted the review run `retest`
  and `fix` give at the round limit (now an option's `grants`, R-BTN-63), that B-465 bound every
  `accept` to a head only a merge's question carried (now the head of the last recorded run
  before the answer), that a failed selection counted as no verdict, that G-BTN-73 and two
  Decisions lines still ruled out every inferred or result-named leg, and that the tickets
  sharing `course-pr.ts` and the runner's `decide()` lacked dependencies; each is fixed. The
  owner then ruled on what review left open, 2026-12-06, in the spec-amendment session: on
  `run-tests-unreachable` at `pr-open`, "decide leaves pr-open (Recommended)" (D1 amended:
  `decide` also leaves `pr-open`, where `retest` is the gate's waiver); on D3's reach beyond one
  sentence (R-BTN-63, R-BTN-71, R-BTN-72, R-BTN-205, §6.6), "Keep it (Recommended)"; on
  `adjudicate`, "Remove it in B-524 (Recommended)"; on an option's `grants`, "Keep grants
  (Recommended)"; on which head `accept` admits, "Last recorded run's head (Recommended)"; on an
  older sync's `stations[].decisions`, "Refuse at once" (§4.4 refuses it from the cut-over; the
  30-day drop is gone); on B-456, "Merge output, per D7", with "List + text-only schema
  (Recommended)" (`question_from` is a list, and `std:owner-question@1`, R-BTN-108, carries a
  question whose options stay the course's); on `fix.md`, "With B-523 (Recommended)"; and on a
  handler binding for a routed `error.needs-person`, "needs_person wins (Recommended)"
  (R-BTN-195). A review of those edits (a fourth, at the owner's request) found that core's
  refusal would stop Baton's own pinned sync, that the gate's question at `pr-open` had no text
  and its waiver no record, that an `accept` at `pr-open` admits no head, that the merge head had
  two homes, and that the new schema's row is R-BTN-110's; the owner ruled "keep "refuse at once"
  but sequence it after the sync pins move, which delays B-524 until Baton's pin can move", and
  on `accept` at `pr-open`, "option 1": it admits no head there, `merge` merges nothing and asks
  again, and the owner closes the extra PRs and answers `retest`, or answers `fix`. `run-tests`
  returns a `gate-question` output whose question alone carries the waiver; a merge's head is its
  run's recorded `head_sha`; `decide` asks "what next?" at `pr-open` too (R-BTN-83).
- **2026-12-06 — Claim check verdicts and the forge-check policy knob leave (B-503).**
  Rules changed: R-BTN-153 (advance and end ignore legacy `exit_status`) and R-BTN-188 (current policy reads omit
  `outbox.forge-check` without rewriting stored versions or their hashes). The conclusions map no
  longer gates arrivals. R-BTN-10 confirmation and R-BTN-189 guarantees are unchanged. R-BTN-153
  remains a compatibility entry for live citations until B-290 retires the section.
- **2026-12-05 — B-492: retire the git mirror.**
  Rules changed: R-BTN-12, R-BTN-15, R-BTN-17, R-BTN-36, R-BTN-47, R-BTN-57, R-BTN-73, R-BTN-88, R-BTN-93, R-BTN-94, R-BTN-95, R-BTN-127, R-BTN-149, R-BTN-156, R-BTN-179, R-BTN-186, R-BTN-188, R-BTN-193.
  The event feed, foreign-claim route, workflow dispatch, mirror credentials and seal cursor are gone.
  Retention keeps the archive format and only prunes archived events, leaving the sequence watermark.
  The policy reader drops the retired ref writer without rewriting historical versions or hashes.
  Cutover, shadow mode and the database cleanup remain separate changes.

- **2026-12-05 — R-BTN-369: a host-set git base; R-BTN-139: no witness comment (B-505, B-506).** Rule changed:
  R-BTN-369 (`BATON_<FORGE>_GIT_URL`, set with the other two: a remote under it names the forge's repository,
  and the CLI builds its git URLs under it; it said "Git's own transport is the host's git configuration's (a
  `url.<base>.insteadOf` rewrite, a credential helper), which Baton neither sets nor reads"); R-BTN-144 (the
  runner removes the third variable too); R-BTN-139 (the CLI posts no comment to witness an output, a ticket
  close's included; the close posted one on its commit, which nothing has read back since R-BTN-139 stopped
  recovering outputs from comments). Scenarios S-BTN-387 and S-BTN-388 added, pending. A review of Fieldhouse's
  forge-gate tickets found that a git `insteadOf` rewrite to the gate makes `git remote get-url` print the
  gate's URL, so the CLI would misread every home it derives from a remote, and that the gate refuses the
  witness comment. The owner, 2026-12-05 (in a Claude Code session): "No rewrites, gate URLs" (checkouts name
  the gate, and the CLI maps it back), and "Baton stops posting (Recommended)".
- **2026-12-05 — R-BTN-369: a runner's host may route the CLI's forge requests (B-504).** Rule added: R-BTN-369
  (a host-set REST origin `BATON_<FORGE>_API_URL` and a token file `BATON_<FORGE>_TOKEN_FILE`, read at each
  request); rule changed: R-BTN-182 (the trusted runner's reads, which said only "Reads may use a separate URL",
  use R-BTN-369's settings, and send no credential to "the push URL", not "the gate"); R-BTN-144 (the runner
  removes both variables from what it hands its executor; class 4 masks the token file's content). Scenario
  S-BTN-386 added, pending B-504. The two variables apply only together, the base URL is `https` and may carry
  a path (a gate's `/api/v3`), pages are requested at it as at the forge's, and its rate headers count as the
  forge's, after an adversarial review of the first draft. Fieldhouse's forge gate holds a host's only
  forge credential, and a runner's own reads must reach it with a `reader` grant that expires within the hour,
  but the CLI read `GH_TOKEN` once and always sent a github.com repository's requests to `api.github.com`. The
  owner, 2026-12-05 (in a Claude Code session), choosing among a Baton change, a host-local relay and a
  unix-socket read level: "Baton change (Recommended)". The same session parked the gate's shared forge quota
  in `spec/proposals/hardening.md`: "Add concern to hardening proposals, do not address now".
- **2026-12-05 — R-BTN-199, R-BTN-74: Dibber's coordinator prints the whole ticket id (B-512).** Rules changed:
  R-BTN-199 (`--coordinator` prints a ticket kind's whole id, `<prefix>-<number>`, and another kind's number) and
  R-BTN-74 (a ticket is filed under the whole id the coordinator gives; the release pins a Dibber that takes it,
  0.6.0 or later, and `baton repo init` says when `.baton/baton.json` pins an older one); the decisions entry on
  Dibber's coordinator follows. Scenarios: S-BTN-234 (amended: the coordinator prints the whole ticket id) and S-BTN-189. Dibber 0.6.0 (DIB-41) takes a coordinator's whole id as it is
  and no longer compares a coordinated store's ids with its prefix, so the `R3-…` tickets pass `dibber check`. The
  owner, 2026-12-05, in a Claude Code session: "When used with Baton, Dibber gets ticket IDs from baton (including
  prefix), and takes the as they are, accepting anything the baton server provides (regardless of prefix)."
- **2026-12-05 — R-BTN-188: required merge checks wait on B-140 (B-501).** Rules changed: R-BTN-181 (proposed standard
  attestation types), R-BTN-183 (proposed exact-head check evidence), R-BTN-188 (the merge checks knob and preset
  writer handling) and R-BTN-189 (explicitly separates checks from guarantees). The cut check-runner has no
  replacement attestation writer: the merge runner will read successful protected-workflow runs for the exact head
  (B-140); guarantee conditions and policy approval authority are unchanged. The owner, 2026-12-05 (in a Claude Code
  session on bering), answering B-501's review question: "Wait for B-140".
- **2026-12-05 — R-BTN-131, R-BTN-24: a fix of a red tree that moved retests it without an agent (B-495).** Rules
  changed: R-BTN-24 (a claim's `previous_attempts` legs carry the `evidence` their finishing advance or end passed)
  and `create-pr`'s test gate under R-BTN-131 (`docs/standard-courses.mdx`). A `fix` after a red home gate now
  reads the red from Baton's record, the last finished `run-tests` run's marker, and compares the merge candidate
  with the tree that marker names. A different tree reaches `fixed` with `run-tests` next and starts no agent; the
  same tree runs the agent under B-231's check, which now holds whatever red markers the branch carries, so a
  hand-written marker naming another tree no longer switches it off. On 2026-12-04, B-380 (#617) and B-392 (#628)
  were held at `fixed` after the owner's decisions were pushed by hand, because the check compared the branch only
  with the stub's own merge. The same entry records an end that changed without one: B-347 (#460, 2026-11-27)
  moved B-231's no-push end from `cannot-finish:transient` to `cannot-finish:blocked`, held at once, and left the
  contract text and this history unchanged. Scenario S-BTN-380 covers it. The owner, 2026-12-05 (in a Claude Code
  session): D1 (a) of `spec/proposals/green-fix-routing.md`, and "Yes" to building B-495 by hand.
- **2026-12-04 — R-BTN-74: a file with Dibber's `page` marker is a page, not a ticket (B-482).** Rule changed:
  R-BTN-74 (the markdown source, and the project pages the sections check does not judge). Dibber marks a page
  `page: project` (its R-DIB-1); a file with an `id`, a `status` and no `page` is a ticket. Baton's two project
  pages said only the older `kind: project` with `status: active`, so `dibber check` read them as tickets and failed,
  and every ticket naming them warned (R-DIB-10). The markdown source now skips a file with a `page` key, and
  still skips the older `kind` marker; the pages carry both, for a source from before this change. The sections
  check exempts any page. This repository's ejected `.baton/tickets.mjs` gets the same filter. Unchanged: a file
  whose `kind` is set and is not `ticket` is still not a ticket, so a Dibber ticket carrying another `kind` (such as
  `kind: bug`) is still not posted. Scenario S-BTN-43 covers it. The owner, 2026-12-04 (in a Claude Code session):
  "yes, file the ticket and open the PR".
- **2026-12-04 — R-BTN-158: the clients' bearer transport and the local host's `https` origin are built (B-392).**
  Rules changed: R-BTN-158, R-BTN-159; S-BTN-124, S-BTN-125, G-BTN-145. B-300's review asked whether two of R-BTN-158's
  refusals should come ahead of B-46; the owner, 2026-12-04 (to the supervising session), chose B-392's option a:
  build them in B-392. The CLI (`send`, and `baton leg replay`'s run read) and the runner refuse, before sending, a
  bearer credential (an `Authorization` header, a registration token or a runner secret) to anything but `https` or
  loopback `http`, and follow no redirect with one; `baton server start` refuses a non-loopback `--host` without an
  explicit `https` `--origin`. R-BTN-158's *Bearer transport* bullet and *Binding*'s origin clause say so, S-BTN-125
  leaves the pending list, R-BTN-159's API-key bullet sends under that rule, and S-BTN-124's and G-BTN-145's text
  no longer call the client refusal unbuilt. The server's detection and revocation, the trusted proxy and the file
  modes stay B-46's. The same PR adds R-BTN-138, which B-300 amended, to the 2026-11-22 B-300 entry's `Rules changed:` line, so the stale-rule guard reads it.
- **2026-12-03 — R-BTN-131: a check the stub cannot complete is transient (B-470).** Rule changed: R-BTN-131 (a
  standard stub's failed forge or git read in a pre-report check ends the leg `error.transient` with the read and
  its error); scenario S-BTN-375 (B-470) covers it. On 2026-12-03 B-403's dependency verdict was refused with "could not read
  PRs": the stub's bare `catch` dropped the error and ended the leg `error.contract-output`, blaming the agent for a
  forge read, and Needs you offered only `retry`. The owner, 2026-12-03 (in a Claude Code session on bering), on
  filing it: "Yes".
- **2026-12-02 — R-BTN-131: a host may raise the test gate's bound (B-464).** Rule changed: R-BTN-131 (a bullet
  on the test gate's bound); scenario S-BTN-372 added. The `run-tests` gate's 1,800 s bound was a constant in the
  leg scripts, and vltava2 (4 vCPUs, also running E2B's own services) outlived it on five merge legs on
  2026-12-02, two of them running alone. The host's operator may now raise it, never lower it, with
  `BATON_RUN_TESTS_TIMEOUT_S`, up to the leg's five-hour ceiling. The owner, 2026-12-02 (in a Claude Code
  session on bering): "Let's introduce the option of having host-specific timeout overrides."
- **2026-12-01 — R-BTN-133: the wrapper is one file.** Since B-55 (2026-11-25) the built wrapper imported a
  second file; an executor hands a session the one file `brief.wrapper` names, so on E2B every claim failed and
  bering's CLI was held at `d78f5339` (2026-11-26). Now built as one file, with a test that runs it alone in a
  directory. The owner, 2026-12-01 (in a Claude Code session on bering): "Yes, do this now".
- **2026-12-01 — R-BTN-139: over REST, an unedited GitHub comment counts by its author (B-269).**
  Rule changed: R-BTN-139 (words that count, and the editors row of the adapter table). REST names no editor
  of a comment, and the row said timestamps were no evidence of one, so no comment could carry a verdict and
  B-269's seventh review blocked. A comment whose `updated_at` equals its `created_at` was never edited; the
  GraphQL adapter asked the same of the witnesses it counted (`lastEditedAt`). A review has no such pair, so its
  body is not text that counts. The owner, 2026-12-01, choosing this over counting by author alone or
  taking verdicts from Baton's record: "B-269: a". What GraphQL checked for outputs stays dropped (the entry below).

- **2026-12-01 — R-BTN-139 and R-BTN-96: over REST, a GitHub comment holds no output, and a run's requests are bounded (B-269).**
  Rules changed: R-BTN-139 (outputs on GitHub, and the editors row of the adapter table) and R-BTN-96
  (200 requests, or 500 where the host reports 5,000 an hour). B-269 moves the adapter off GraphQL, which
  Fieldhouse's forge gate refuses; REST does not say who edited a comment, and a large board's full read
  takes more than 200 requests. The owner, 2026-12-01, of dropping recovery of outputs held in comments
  (once no live ticket was found to depend on one) and of refusing such a board on a small quota:
  "yes to both". No course of this arena declared an output that day, and no ticket, commit on `main` or
  claim branch held a `Baton-Output` line.

- **2026-12-01 — R-BTN-58 and R-BTN-127: a re-grant keeps omitted fields; the operator CLI surface requires a version bump (B-409, [#518](https://github.com/immediately-run/baton/pull/518)).**
  Rules changed: R-BTN-58, R-BTN-127, R-BTN-4 (claim limit default applies to a new grant),
  and R-BTN-163 (delivery authority still requires an explicit opt-in, which re-grants preserve).
  The owner reported that the pinned 0.1.4 CLI answered “baton: --max-claims: not a flag of this command”.
  Re-grants preserve unnamed settings, allow exact-name capability edits, and report before and after.
  CI compares the `owner` and `admin` command and flag surface at unchanged versions; publishing remains a human act.
  The two implementation-stage spec reviews led to the cross-arena label restriction, local option coverage,
  main release check, alias rejection and scenario updates; the second added bundle parity, delimiter coverage,
  and clarified the gate's scope. [PR review round 1](https://github.com/immediately-run/baton/pull/518#pullrequestreview-6126554208) led to the pre-push baseline,
  strict local selector extraction and explicit empty-label validation. PR review round 2 closed the
  parenthesized dispatch gap and requested this shared history entry.
  Rounds 3 and 4 found nothing else in the code or the rules and asked only for this entry, which the
  leg that answers a review may not write; it lands ahead of the rule change, in its own PR.

- **2026-12-01 — R-BTN-184 and R-BTN-182: a done ticket's archive is a commit of its own (B-268).**
  Rules changed: R-BTN-184 (on the proposal page: the archive commit, its retry and its scenario),
  §12.9's accounting (the merge result is `ended_at_sha`) and R-BTN-182 (the archive push's retry).
  Fieldhouse's landing gate checks that the merge commit's tree is the clean three-way merge, which
  an archive move inside it breaks. #517 also proposed that the deployment's gate reserve the default
  branch against every writer until the archive lands. The owner, 2026-12-01, chose the "simpler rule":
  no reservation, so the retry is made on whatever the tip then is. The CLI half and its executable
  scenario stay B-268's, after B-140.

- **2026-12-01 — R-BTN-183 and R-BTN-188: the policy selects the trusted merge method (B-267).**
  Rules changed: R-BTN-188 (the proposed `merge.method` knob, and what applying a preset writes)
  and R-BTN-183 (the method the trusted runner's CLI uses; on the proposal page, the commit's
  parents and tree). Fieldhouse's landing gate needs a two-parent commit whose tree it can check
  against the clean three-way merge. The knob lets an arena require that shape without changing
  what may land. Unset, the trusted CLI's built-in `merge` applies, not forge settings or repository
  prose. Neither value changes a guarantee or the cooperative merge leg. The CLI half and its
  executable scenario stay B-267's, after B-140. The owner, 2026-12-01, of landing the spec part on
  its own branch and leaving B-267 behind B-140: "yes to all".

- **2026-11-30 — R-BTN-131: test before the first review and before merge (B-427).**
  The owner revised B-110: "Unit test execution must happen prior to merge, but … it doesn't
  have to happen for every single iteration of the fix review loop." A fix goes straight to the
  CI-waited review; Baton requires a recorded green gate on the exact head it merges.

- **2026-11-30 — R-BTN-182: a deployment gate may hold the trusted runner's forge credential (B-266).**
  Rules changed: R-BTN-182; §12.8's list of what is left to the deployment; R-BTN-180's note on which
  grants name a trusted leg's capability. Fieldhouse's landing gate holds the merge identity's
  credential and checks the shape of each push it gets from the trusted runner. The credential is
  then held by the runner's host or by a gate that serves that runner alone, and a host setting
  names where the runner's trusted writes go. Baton's guarantee is unchanged: no more actors can
  land a change, and the merge is judged as before. The CLI half and its executable scenario stay
  B-266's, after B-140. The owner, 2026-11-30, of splitting this amendment out of #504: "Split out".

- **2026-11-30 — R-BTN-121, R-BTN-107, R-BTN-131: a leg's model is its course's inference need, which the runner's executor resolves (B-429).**
  Rules changed: R-BTN-121 (a type `from: executor` counts only from the heartbeat's
  `executor.provides`), R-BTN-107 (the brief's `needs`, what an executor provides, `builtin`) and
  R-BTN-131 (`agent_command` names the harness; a `--model` in it is a fallback). This reverses
  B-167's "the course's choice of model is the repository's own". The owner, 2026-11-30: course legs
  should "record an abstract resource need like `inference:codegen-planning` for the implementation
  leg", and "the runner maps this to a specific harness and service". The owner chose, the same day,
  that `builtin` provides every inference need its courses' legs require and runs `agent_command` as
  written, so only a pinned executor resolves needs itself; and that B-429 builds the part of B-184
  its tests need (`executor.provides`), no more.

- **2026-11-28 — Where capability resolution went: a leg's capability needs, resolved on the runner's host (no rule changed).**
  Rules changed: none.
  The Decisions entry on capabilities matched by name said only what was rejected — "over a
  capability ontology and route choices evaluated in core" — and the context pages said only that
  Baton derives nothing and that "which model and key a leg uses is the course's choice". Read so,
  agents took the ontology to be rejected outright, and courses to name models, where the owner's
  intent of 2026-10-22 survives outside core: legs require high-level needs, and runners resolve
  them. The entry now says where resolution went, and the vocabulary gains *Capability need*, a
  general term the owner asked for: "this is not inference specific. requiring a certain amount of
  RAM, access to a certain repository on github, etc may follow the same pattern" (2026-11-28); it
  is named apart from R-BTN-76's resources and R-BTN-121's capability roles.
  - **The owner**, 2026-11-28, in a Claude Code session, after an amendment had missed it: "This
    is where the ontology comes in which can resolve an inference:codegen request to an
    llm:gpt-sol-6.2 capability. … the idea is that the task requests a high-level
    model-independent resource, which the runner resolves to a specific provider model. With
    LiteLLM there is another mapping, because llm:deepseek-v4.1-flash may be routered to the best
    provider depending on price and availability". And, asking why: "Note that this ontology issue
    is frequently missed in our discussions - is it written in a way that makes is difficult to
    discover for agents for some reason?" Then, on the session's diagnosis: "can you draft this?"
  - The retired Decisions text: "Chose capabilities matched by name, a runner deciding what its
    keys and tools amount to, over a capability ontology and route choices evaluated in core
    (R-BTN-174, R-BTN-98)."

- **2026-11-27 — A closed or dropped ticket releases its unconfirmed suspension (R-BTN-10; B-337).**
  Rules changed: R-BTN-10; §4.3's observation; G-BTN-44; S-BTN-18, S-BTN-262; S-BTN-326 added.
  The first accepted ticket-source snapshot observed after a suspension that shows its ticket
  closed (any `closed_as`) or dropped releases the still-unconfirmed suspension as
  `released:ticket-closed`, without counting a failed attempt; closure is never taken as proof of
  the suspended work, so it releases rather than confirms. A held rewrite or a confirm-only
  re-post does not decide ticket membership.
  - **The owner's ruling**, 2026-11-27, in a Claude Code session asked whether closure should
    release or confirm such a suspension, chose "Release on closure", the option described as
    "closure never counts as proof of the work", and asked for the PR (#456) to be merged.

- **2026-11-27 — The selector chooses the next leg (R-BTN-205; B-351).**
  Rules changed: R-BTN-205 (added, `specified B-352 B-353 B-354 B-355 B-356`), R-BTN-70,
  R-BTN-83, R-BTN-63, R-BTN-71, R-BTN-79, R-BTN-69, R-BTN-134, R-BTN-131, R-BTN-110, R-BTN-174,
  R-BTN-74, R-BTN-51, R-BTN-5 / R-BTN-34, R-BTN-88, R-BTN-39, R-BTN-33, R-BTN-50, R-BTN-61,
  R-BTN-76, R-BTN-75, R-BTN-120, R-BTN-99, R-BTN-116, R-BTN-89, R-BTN-163, R-BTN-167, R-BTN-9,
  R-BTN-72, R-BTN-106, R-BTN-133, R-BTN-4, R-BTN-10, R-BTN-127, R-BTN-184, R-BTN-64, R-BTN-40;
  §9.4's end body; §12.3's links, §13's
  `selection_verdicts` and `selection_wants`, §14's selection routes; S-BTN-47, S-BTN-312,
  S-BTN-174, S-BTN-188, G-BTN-42, G-BTN-43 and G-BTN-73; S-BTN-327 to S-BTN-333 added; four
  Decisions lines.
  What a ticket runs next is one function of its course's, the selector, which a runner runs
  through its executor over Baton's record and whose stored verdict — `run`, `wait` or
  `attention`, with the checks that decided it — takes the place of the holder's `next`, the
  station function's readiness, posted next legs and `not_before`, and `baton.missing-next`.
  Every rule that stated the old mechanism now states the new one; the status tokens name the
  tickets that build it.
  - **The owner's brief and constraints**, 2026-11-26, in a Claude Code session on bering: "I
    feel this is a key mechanic which is too challenging to grasp right now", and: "the logic for
    selecting the next leg of a ticket based on its current station should be entirely
    customizable."; "The leg may depend on many different prerequisites being met, some of which
    can be conveniently expressed as baton metrics readings. For example, we should not start a
    leg requiring a sandbox with more memory than what the host can allocate. we should not start
    a leg that requires access to the GitHub API if we have been rate limited temporarily.";
    "Like all custom logic, it should be straightforward how to sandbox this when Baton is being
    used in a more secure setup like the one Fieldhouse implements."; "it should be possible for
    a user to see why a particular leg was chosen in the dashboard or using the CLI."; "where no
    lag can commence, it should be clear when the next action of the ticket may be determined, or
    that the ticket needs human attention because the next leg cannot be calculated."; "the
    station function should not assume that Git is the communication channel between legs. This
    may often be the case, but this is definitely not guaranteed."
  - **The owner's rulings on the design**, 2026-11-26: a default selector, "Yes"; the `because`
    format, "JSON, can contain url to reason file or simple text in "reason " field"; the
    selector's budget, "not sure" — R-BTN-205 states 10 seconds, 256 MB, a 60-second want lease
    and 15 minutes untaken as its defaults, decided here (below), and B-357 measures them.
  - **The owner's rulings of 2026-11-27.** On where the design lives: "Since these proposals are
    necessary to get baton into a generally useable state, I would like you to include the
    changes in the specs and draft the necessary tickets for implementing them. Except of course
    spec provisions explicitly states as proposals whose implementation is deferred - these should
    be live outside from the spec along with other proposals." Nothing of this design is deferred,
    so the proposal page `spec/proposals/leg-selection.md` is removed and its scenarios moved
    into the tickets. On a verdict's reasons beside R-BTN-33: "Bounded text, an exception" —
    R-BTN-33 admits a verdict's `because` reasons and an `attention`'s reason, at most 128
    characters each, shown only as text. The owner had asked, the same day, "Ready to draft spec
    changes?"; the first draft (PR #462) wrote the design beside the old rules as "not built"
    notes, which review round one found against the spec-writing rules, and these two rulings
    answered the questions that raised.
  - **Readings.** R-BTN-76's advice-only reading binds core's gates: no gate reads a reading. The
    owner's second constraint says a leg may wait on prerequisites that readings express; that it
    does so only through its selector's `wait` is this design's reading of the constraint, not
    the owner's words. The B-146 deferral of a requirement core would evaluate stands.
  - **Decided here, not by the owner** — the conservative reading of the constraints, for the
    owner's review in the PR: the default selector's rules (claimable legs only, an arrival
    entry's leg, `start_leg`, a result's `not_before`, then course order); chaining in a claim only
    into the verdict's `run`; the response to a finishing arrival carrying the `ctx`; binding by
    the answered cause and the `ctx` digest, first valid verdict winning; a want leased to one
    runner for 60 seconds, under `protected` only to the trusted runner class; `ctx` limited to
    the ticket's own repository and to fleet totals; `host` (renamed from `needs`, which R-BTN-76
    already uses) with "declared at least asked"; `wait.until` capped at 400 days and a long
    `wait` raising `baton.stalled`; replay from the record position while the record is retained,
    through the local executor; re-verification at a claim by re-running the selector.
  - **Review round one** (2026-11-27): two fresh reviewers, one over PR #462 and one over PR #455
    after its merge, each given the diff. Every finding verified against the text and the code.
    Fixed:
    - in-claim chaining and the `ctx` timing, which left the finishing runner without its own
      arrival;
    - unbound verdicts: digest checks, first-wins, a want lease, the `until` cap and the
      stalled notice; the protected-path and trusted-class requirement in the rule and R-BTN-184;
    - every rule still stating the old mechanism — R-BTN-39's fact arrivals and reconcile
      conclusions, `reconciles.to` and `arrives.next`, R-BTN-72's result shapes and chaining,
      R-BTN-106's checks and verbs, the claim response's and the end body's `next`, the heartbeat's
      `git` view, R-BTN-79, rule 1, R-BTN-89, R-BTN-167, R-BTN-99, R-BTN-61, R-BTN-88, the board
      post's `stations` and the §15 rows;
    - the suspension rule, which queued a finished leg off the graph;
    - the sync, which the first draft told to post less than R-BTN-203, R-BTN-76 and `course_data`
      need;
    - `baton.selection-attention` defined twice, and conditions that never closed;
    - free text against R-BTN-33 and R-BTN-163, and `because` urls outside §12.3's links (the
      owner's ruling above);
    - the course file's missing `selector` and `host` fields, numeric matching, a default selector
      that could pick fact, reconcile or person legs, cross-repository exposure through `ctx`;
    - the MCP session claim wording, and statuses that did not match the text;
    - patch notes and plan text in rule bodies and Decisions; the vocabulary;
    - in B-351: its account of today's sources (the owner's route and adopt are not built; the
      exhausted retry seen today is the sync's `waiting_on: exhausted`; `inferred` is accepted but
      never produced; `not_before` was missing), its anchors (R-BTN-133 is §8.4), its Trust,
      Invariants and exit criteria, and the rulings it presented as the owner's.

    Not taken as found: that a `wait` reverses the advice-only ruling on readings — the owner's
    second constraint asks for exactly that, through the selector, and R-BTN-76 now says so.
  - **Review round two** (2026-11-27): a fresh reviewer over PR #462 at `57bc7c00`. Every finding
    verified against the text. Fixed:
    - chaining: R-BTN-63's `advance` now either finishes (`{reached, outputs}`, answered with the
      arrival's `ctx`) or starts (`{leg, verdict}`, the verdict's `run` with its `answers` and
      digest), so the holder selects before it starts the next leg; §9.1's bodies, the end
      body, R-BTN-71 and R-BTN-72's *Selecting* follow, and in-claim arrivals never fall to a want;
    - the claim-time re-check: the verdict posted with a `stale-board` release answers the
      offered position and is acted on;
    - waiting under a claim has one home, R-BTN-72 (with R-BTN-40's 30-minute bound moved into it),
      which R-BTN-40 and R-BTN-89 cite; `reselect` hands out a
      fresh `ctx` and admits one more verdict for the same arrival;
    - R-BTN-64's inference from one runner leg leaving a former end, now a want; open wants are
      withdrawn and remade on a course change;
    - `host` checked at the claim and the starting `advance` too, a missing declaration failing
      it, and the `host` case of `baton.selection-attention` closing when a runner that meets it
      registers or a later verdict replaces it;
    - no wants while a claim is active: causes are deferred to the holder, or become a want when
      the claim ends;
    - reconcile conclusions are holder arrivals (R-BTN-39);
    - `lease-lost` among R-BTN-205's refusals, the lessee wording in B-351's Trust, R-BTN-83's
      `next_source: baton` list completed, one selector tree (the verified tree at the claim's or
      want's commit) in R-BTN-205 and R-BTN-5 / R-BTN-34, §13's `ticket_next_legs` rewritten to
      the queued leg and core-held waits, S-BTN-312's leftover reopening sentence, B-352 on
      R-BTN-63, `selector`, `host` and `short_waits` validation in R-BTN-69 with B-353 owning
      `src/core/course.ts`;
    - B-120, which no session holds: its contradicted clauses rewritten in place rather than
      struck, and a migrated queued leg recorded `next_source: baton`, not `selector`.

    Main's #335 entry is kept below this one, and the Decisions line on readings now says both:
    advice to core's gates, a selector may wait on one, a requirement core evaluates deferred.
    Nothing was rejected.

    Decided here, not by the owner, for the owner's review in the PR:
    - **Waiting under a claim by `short_waits` alone**, not by a time window: the course declares
      which waits are short, and a window would let a selector hold a claim with a run of
      near-term `until`s.
    - **Holder verdicts are bound by the gates their claim passed**; the trusted-class
      requirement under `protected` applies to selection wants' lessees only, since a holder has
      already passed every gate to hold the claim.
    - **A migrated queued leg is `next_source: baton`**, the migration being Baton's own rule.
    - **A finishing `advance` and a starting one are separate requests**, the cost of one round
      trip per leg for a holder that sees its own arrival's `ctx` before choosing.
  - **Review round three** (2026-11-27): a fresh reviewer over PR #462 at `221e47d6`, which found
    the merge still blocked. The owner's rulings the same day, in a Claude Code session on bering:
    asked "After fixing them, what should happen?", "Fix, then a round four (Recommended)" — a
    round four beyond the three-round cap, at the owner's request, as #449 had; and asked "A
    claimant releasing at the claim-time re-check can post any verdict … How should that verdict
    be treated?", "It makes a want (Recommended)", the option reading "The release verdict
    replaces nothing; it makes a leased selection want with a fresh ctx, offered under `protected`
    to the trusted class only. Core also times waits under a claim and ends a claim at 30
    minutes." Every finding verified against the text. Fixed:
    - an `end` records no arrival that needs a selection: a holder finishing at an outcome sends
      the finishing `advance` first, then starts, suspends or releases with the verdict, or ends
      `done` at an end station (R-BTN-83, R-BTN-71, R-BTN-89, §9.4, §14); the end body's
      `verdict` is the one way to post a verdict before letting go, and `…/select` is removed;
    - the want lifecycle: one open want per ticket, withdrawn and remade on a new cause, withdrawn
      by a claim, a lapsed lease re-offering it with its `ctx` rebuilt; `selection_wants` state,
      `course_version`, `snapshot_sha` and the lease's `request_id`; when a runner asks for one
      (R-BTN-72, the heartbeat's `selection_wants`);
    - what a verdict answers, for all three causes, with `selection_handouts` keeping each
      cause's current digest, record position and admitted count;
    - the owner's release ruling, in R-BTN-205, R-BTN-5 / R-BTN-34, §9.4 and B-352/B-353, and
      core's own 30-minute bound on a wait under a claim (R-BTN-72), which no longer relies on
      the runner;
    - one refusal code, `not-eligible` with `rule_code` `not-selected`, in R-BTN-63 and R-BTN-72,
      and the verdict codes in §14's errors; an arrival clears the queued leg;
    - `waiting_on`'s labels owned by R-BTN-120 alone, §13 citing it;
    - the default selector at `start`: a `not_before` still ahead wins, then `start_leg`;
    - the holder's verdict bound by its claim's gates and core's 30-minute bound, stated in
      R-BTN-205;
    - R-BTN-33's exceptions, both stated text (an end's `detail` and a verdict's reasons), with
      the 128-character limit stated there once;
    - numbered rows S-BTN-327 to S-BTN-333, pending under B-352 and B-353 in
      `spec/scenarios-pending.json`, as R-BTN-30 admits for an open ticket that builds them;
    - this entry's *Readings* bullet, which put the design's reading in the owner's mouth.

    Nothing was rejected.

    Decided here, not by the owner, for the owner's review:
    - **Causes are deferred to the holder during a claim**, so a holder and a want never race.
    - **`reselect`**, a request that hands out a fresh `ctx` and admits one more verdict for the
      same arrival, so a holder waiting under its claim can select again.
    - **One open want per ticket**, so two verdicts from two runners never race for one ticket.
    - **Core's bound counts from the last arrival**, not from a first `short_waits` wait core
      cannot see: a claim that has neither started a leg nor ended 30 minutes after its last
      arrival is ended `released:short-wait`.
    - **While a re-check release's want is open, the queued leg is not offered**, so no runner
      reclaims into the same refusal; the release verdict itself is the owner's ruling above.
    - **`selection_handouts`**, one table for every `ctx` handed out, rather than columns on each
      cause's own table.
  - **Review round four** (2026-11-27, at the owner's request beyond the three-round cap): a fresh
    reviewer over PR #462 at `aec7fefa`, finding no security hole. Every finding verified against
    the text. Fixed:
    - `released:short-wait` in §9.4's one list of end reasons, not a failed attempt;
    - `reselect` replaces, not banks: each handout admits exactly one verdict, a `reselect` or a
      re-offered lease voids the cause's handout (§13's `state` `voided` and `voided_by`), and a
      verdict over a voided one is `stale-selection` (R-BTN-205, R-BTN-63, §14, S-BTN-329);
    - a fact arrival's next leg has one source, the course file's `arrives.next`: the sync's
      `std:arrival@1` names none (R-BTN-39, R-BTN-203; B-356 removes the attestation's `next`);
    - R-BTN-83's `next_source: baton` list without a person leg's expiry, which R-BTN-116 applies
      as an arrival followed by a want;
    - the heartbeat's `host` dimensions in §8.1's body table and §14's heartbeat row;
    - the open re-check release want is a gate: rule 1's `selection-pending`, `ready_tickets`'
      exclusions, and no claim withdrawing that want;
    - `not-queued` renamed `not-selected` under R-BTN-63 among the gates rule 1 lists;
    - §9.4's rule for an `end: done` covers a ticket the latest snapshot shows closed as done;
    - a suspension at `from` whose leg's `max_runs` is used makes a selection want instead of
      re-queueing it (R-BTN-71, R-BTN-83);
    - R-BTN-205's refusal order, `lease-lost` first, matching S-BTN-328;
    - R-BTN-72's status gains B-352; R-BTN-5 / R-BTN-34's second token names B-352 and B-353
      for the claim response's `ctx` and `verdict` and the runner's re-check;
    - the sentence on a suspension's or done end's `detail`, dropped in round one, restored in
      §9.4;
    - B-355's copy of the owner's "no lag can commence" made verbatim;
    - R-BTN-83's *Course changes* folded into R-BTN-64, its one home, which R-BTN-83 cites.

    Nothing was rejected.

    Decided here, not by the owner:
    - **The 128-character bound** on a verdict's reasons: the owner ruled "Bounded text, an
      exception" and named no length.
    - **The 10-second, 256 MB, 60-second and 15-minute defaults**: the owner said "not sure"; B-357
      measures them.
    - **A suspension at `from` with `max_runs` used makes a want**, rather than raising a condition
      of its own, so the course's selector decides as it does elsewhere.
  - **The vocabulary**, the owner's review, 2026-11-27: "vocab is mostly OK execpt home, which has
    been renamed to arena". The **Arena** entry names the arena a CLI command acts on the arena in
    force and keeps `--home` and `BATON_HOME` only as CLI names awaiting B-358's rename.
- **2026-11-26 — B-271 retires the checked model (R-BTN-68).** Supersede the 2026-10-14 decision
  to check a Quint model on the author's machine and against scenario traces. Use scenarios, real-core property tests,
  fake-forge course tests and contract checks to verify the implementation. Keep the four
  defects the model found as scenarios. New concurrency protocols begin with a design-time
  model, archived after the design is settled and never run as a gate.
- **2026-11-26 — Gating on a reading deferred (R-BTN-76, R-BTN-181).**
  Rules changed: none; the Decisions line on readings (§91) now says they are served as advice
  and that gating on one is deferred, where it said gate or advice was the requirement's choice.
  The 2026-10-30 brief let a course gate a leg on a reading ("eg: account funds"); the 2026-11-19
  ruling cut the `resource` prerequisite ("cut them"; R-BTN-76's lineage in this file: "readings
  stay, served as advice"), and did not say whether
  R-BTN-181's `requires.attestations` instance form, the same requirement written in full, may
  still bind as a gate (B-146's review round two, `docs/review/B-146-round-2.mdx`, raised it).
  The owner's ruling, 2026-11-26, in a Claude Code session on bering, answered that question:
  "Theoretically, it makes sense for readings to be an input to leg
  decisions, but I also don't think we'll need this for a while still." The instance form stays on
  the security proposal page, unbuilt, with S-BTN-181's funds, `count: 2` and latest-per-writer
  cases; B-146 builds work attestations only. It is ruled on when a course first needs it. Still
  true, and left as it is: R-BTN-181's built check of a policy's `readings` entries, which
  validates policy and gates no leg: it constrains a `readings` entry for the case a requirement on
  a reading would create, so nothing reaches past it if that is ruled in later.
  - **Review** (2026-11-27, PR #335): one fresh reviewer given the diff. Every finding verified
    against the text. Fixed: this Decisions line; the 2026-11-19 entry's silence, which the
    first wording called an open question; the quote's source; B-146's *Why*, which called the
    `resource` prerequisite removed while its code stands (B-291 removes it); a 2026-11-02 status line this ruling contradicts and a 2026-11-03 one the renumbered items
    made wrong, struck; item 3's reach, now work subjects
    only; the round-two review page's "returned changes", a comment review.
  - **Review round two** (2026-11-27, PR #335): one fresh reviewer over the fixes. Fixed: the
    2026-11-19 entry quoted, not inferred; "answered", not "asked"; why R-BTN-181's `readings`
    check stays; B-146's stale description and **Spec:** line; `prs:` emptied, since #335 lands
    the re-scope, not the work.
- **2026-11-26 — Two human gates, `protected` claims the custody one, `exec` streams, and "mark" leaves the vocabulary (R-BTN-189, R-BTN-185, R-BTN-107).**
  Rules changed: R-BTN-189, R-BTN-185, R-BTN-188, R-BTN-155, R-BTN-107, R-BTN-145, R-BTN-186,
  R-BTN-57, §12.1, §12.8; S-BTN-324, S-BTN-278, S-BTN-321, S-BTN-185, S-BTN-190, S-BTN-192, S-BTN-299; one Decisions entry; the linked proposals (people and
  dashboard, intervention sessions, conditions, data model and API, scenarios: S-BTN-100,
  S-BTN-197). From the code-against-spec review of 2026-11-24
  (`docs/review/code-vs-spec-review-2026-11-24.mdx`), whose owner decisions these are.
  - **Two human gates.** The owner, 2026-11-24, asked whether `human-gates` keeps a variant
    without hardware keys: "yes"; and, 2026-11-26, whether the `protected` preset claims it:
    "yes". R-BTN-189 again names two guarantees: `human-gates` (`approvers.members` and
    `approvers.policy` human-only, any `human_key`), resting on the custody §12.8 lists as not
    observed, as every guarantee rests on what that list excludes; and `human-gates-hardware`
    (the same, `human_key: hardware`, and a key that can meet it), which holds nowhere until
    FIDO attestation verification is built (R-BTN-185, B-136). `protected` holds all but
    `human-gates-hardware`; `protected-hardware` all six once a key can meet `hardware`.
    Legacy `human-gates` and `human-gates-hardware` compare by name, and a floor keeps its
    guarantee's name. This reverses the restructure's part 2 of 2026-11-02 (B-164: "Only
    protected-signed", `human-gates-hardware` absorbed into `human-gates`), the legacy
    comparison B-293's spec half wrote on 2026-11-22 ("Legacy `human-gates` (the weaker
    condition) … no migration successor"), and R-BTN-185's "no guarantee claims it as a human
    gate". What it loosens: under `human_key: any`, `protected` now claims a human gate that any
    agent session defeats which can use a human-only key or open a dashboard session (one Access or a
    `human_only` key's code opened, R-BTN-185): driving a signed-in browser; and, before the narrowing below, an
    administrator's one-time link minted with an administrator key, or, once owners' sessions are
    built (B-76), a sign-in code bound with an ordinary owner key. Baton cannot tell, which is why the promise names
    custody. A floor on `human-gates`, which from 2026-11-02 pinned `human_key: hardware`, now
    pins only the two lists: an `approvers.policy` approver can lower `hardware` to `any` without
    `floor-violated`, so a deployment that relied on the hardware meaning floors
    `human-gates-hardware` instead. Fieldhouse's R-FH-3 does (`FIELDHOUSE_SPEC.md`, its human
    gates), and follows in its own repository. The code is behind: B-136 (#331,
    2026-11-24) returns `false` for both guarantees (`src/core/policy.ts`), refusing
    custody-only gates; computing `human-gates` from the lists again is B-189's item 2, which already reads them,
    with `human-gates-hardware` held `false` until B-136's attestation is built; S-BTN-190's
    legacy cases are B-293's.
  - **Under `any`, a session proves a human only as strongly as its sign-in.** Review round one
    found the gap above. The owner first sent it, 2026-11-26, to the session writing the
    human-intent page (its principle in `docs/context/human-intent.mdx`, baton#449), which splits
    who drives a session (the owner, 2026-11-26, in that session: "Baton Dashboard UI: Human
    drive (policy may dictate hardware-key proof of this, but the assumption is that this is
    always a person)") from how strongly that is proven, and read it as the narrowing. Round two
    found that the narrowing revised the owner's ruling of 2026-11-23 (B-340: every person's
    session "however it was opened", with a per-act key touch under `hardware`). Asked with the
    three rulings side by side, the owner chose, 2026-11-26, "Narrow under `any` only": under
    `human_key: any` a session acts as `human` only when Cloudflare Access opened it (either of
    R-BTN-155's Access modes) or a code a `human_only` key binds; an ordinary key's one-time link
    or code proves only that key's role and satisfies no human-only list; a sign-in path not
    named proves no human, the proposed forge sign-in included (the owner, 2026-11-26, as
    baton#449 records it: "a forge signin doesn't prove human intent, because autonomous agents can
    also use forge credentials").
    Under `hardware` the ruling of 2026-11-23 stands: every session, each act with its touch.
    R-BTN-188's `human` entry and its session sentence, R-BTN-155, R-BTN-57, §12.1's rows, §12.8's
    custody bullet, S-BTN-278, S-BTN-321 and S-BTN-324 follow. No session acts as `human` today
    (`src/core/policy.ts`: a `human` entry matches only `human_only` owners and break-glass
    lines); B-340 builds it, its item 5 the sign-in's proof, and B-195 writes no `human` writer
    before it. Rejected: every session however opened, with `human-gates` under `any` resting
    on custody of every key that can open a session; and `protected` not claiming `human-gates`.
  - **The protection checker.** The owner, 2026-11-26, chose a grant role over a mark. B-189's
    amendment of 2026-11-24 had already retired the protection checker, grant roles and the
    checker mark, so nothing changes here.
  - **"Mark" is not a noun of Baton's.** The owner, 2026-11-26: "Marks are not present on the
    dashboard and cli. Is this a bit of vocabulary baton truly needs?", and, offered dropping
    it: "yes, drop it". The spec and the proposals called six things a mark, G-BTN-172's retired "brief mark" among them: a key's `human_only` (§12.1, R-BTN-57), the registry's `delegated` value (R-BTN-186,
    the people-and-dashboard and intervention-sessions proposals, S-BTN-100), whether the
    tenant is frozen (S-BTN-299), an outbox delivery report (the conditions and data-model
    proposals) and a grant's admitting the capability `intervener` (the intervention-sessions
    proposal). Each now names the property, value or report; none changes. A mark as a glyph on the
    dashboard (the tickets' "mode mark" and "state mark") is a different sense and stays: the owner,
    2026-11-26, "this is fine, let them stay". The verb ("marks the lease lost") stays.
  - **`exec` streams.** The owner, 2026-11-24, asked whether R-BTN-107's `exec` returns
    `{status, stdout, stderr}` or the streaming object the code returns: "streaming needs to be
    supported". `exec(handle, argv, {cwd, timeout_s, stdin, env, onStderr}) → {result, write,
    kill}`, as `src/runner/executor.ts` and Fieldhouse's E2B executor implement it; no executor
    implements the old shape, so `executor_api` stays 1.
  - **Review, round one**: two fresh reviewers given the diff and the impact list. Found: under
    `human_key: any` a session is a human, and a session can be opened by an administrator's
    one-time link today and, once B-76 builds it, by a code an ordinary owner key binds, so an
    agent holding no human-only key could pass `[human]` lists, a loosening the entry did not
    name (named above; how to close it is put to the owner); `human-gates-hardware` said it rested
    on no custody; "a key can meet `hardware`" had three readings (now a `human_only` owner key
    of the repository) and "held" read the policy's values only (now the whole cell, at the
    moment of computing); the *Decisions in full* entry still stated the reversed choice; floors
    on `human-gates` changing meaning, Fieldhouse's R-FH-3 among them; no "Not built" for
    `human-gates` while the code returns `false` (B-189 builds it; S-BTN-185 and S-BTN-190 say
    so); B-164's title and description, `docs/hardware-policy-upgrade.mdx`, and the vocabulary
    and product pages' "only a human-only key"; the custody list restated in a cell;
    `intervener`, a capability a grant admits, called a setting; five more noun uses of "mark";
    `exec`'s `status` on a kill or timeout, `env` overriding past R-BTN-144's filter, R-BTN-145's
    "the leg call returning", and the leg-log proposal reading a stdout `exec` does not stream;
    strikes that re-added the struck word. Each was checked against the text and fixed.
  - **Review, round two**: one fresh reviewer given the whole diff, round one's fixes and the
    impact list. Every round-one item was found fixed. Found: R-BTN-185's "Not built" said every
    session acts as `human` until B-340, where today none does; the narrowing revised the owner's
    2026-11-23 ruling without quoting a new one (put to the owner, who chose it for `any` only,
    above); restatements of "a session is a human" in R-BTN-188, R-BTN-155, §12.1, §12.8's
    custody bullet, S-BTN-278, S-BTN-321, the open questions, the security proposal and the
    context pages; B-195 writing `human` for every session before B-340 decides which act as
    one, an interim hole once B-76 builds owner sign-in codes, and B-213, B-338 and B-340's title
    and description; "over the policy" and `held` reading the policy's values only; this
    entry's loosening paragraph listing paths the narrowing closes; `exec`'s held stdin lines and
    the leg-log proposal's `onStdout` against `executor_api`; S-BTN-324 having no test; and
    G-BTN-172 missing from the mark count. Each was checked against the text and fixed.
  - **Review, round three** (the last): one fresh reviewer given the whole diff, round two's
    fixes and the impact list. Every round-two item was found fixed. Found: under `hardware` a
    `human_only` owner key's session matched `[human]` through its key, so no act it took needed
    the touch `human-gates-hardware` promises (now every act a `human` or human-only `key:` entry
    admits carries it); an ordinary key's session under `hardware` left untouched `human`
    attestations that would count after a lowering to `any` (now recorded with its role only);
    the touch's credential not bound to the act's repository (now its signing human-only key must
    own it at the act); "either Access mode", though the keyless mode opens no session (now only
    the `ACCESS_IDENTITIES` sign-in, the keyless mode acting as no `human`); "where its sign-in
    proves one" and §12.8's custody bullet false under `hardware`; the Decisions line,
    `docs/security-model.mdx`, the UX page, the intervention-sessions proposal and B-195's
    invariant; S-BTN-324 lacking the new cases; and this entry's "a session is a human" and
    missing §12.8. Each was checked against the text and fixed. Three rounds being the most a spec
    PR runs, round three's fixes were not reviewed again; the PR says so.

- **2026-11-26 — Terminology: the arena; the session's proposals (no rule changed).**
  Rules changed: none.
  The front gains a terminology note: the unit Baton coordinates — one ticket source, its
  configuration and everything Baton owns about its tickets — is an **arena** in the vocabulary
  (the owner, 2026-11-26: "repository" made Baton read as if it could serve only git-held
  tickets, while a ticket source may be a tracker such as Linear; "home" retires with it). The
  spec keeps writing it a registered repository, and a ticket's arena its home, until a rename of
  its own, staged with the API's and the CLI's names, the old names accepted meanwhile.
  Recorded beside it, as proposals and context, not rules:
  [human intent and autonomy](../docs/context/human-intent.mdx) (the key decides who drives,
  never the channel; Baton constrains agent-driven work, not people, never the lock or the
  record), [ticket ownership](proposals/ticket-ownership.md),
  [personal secrets and notification](proposals/personal-secrets.md), people for accountability and
  notification ([people and dashboard §5](proposals/people-and-dashboard.md#5-people-identities-and-the-roster)),
  interventions split by driver ([intervention sessions](proposals/intervention-sessions.md)), and
  what waits for unattended operation ([hardening](proposals/hardening.md)). Dibber, the git-native
  ticket format, lives in its own repository, [immediately-run/dibber](https://github.com/immediately-run/dibber).
  - **Round one** (2026-11-26, PR #449): three fresh reviewers — consistency, security,
    executability — given the diff and the impact list. Every finding checked against the text.
    - Found in all three: `human-operator` is a runner's own statement, so making such a runner
      human-driven let an agent create and claim at once. The owner: a runner is always
      agent-driven.
    - The session claim had no fence (the `pre-push` hook is a runner's) and its lease no runner
      row: an MCP session claim is requeued onto a fresh branch, a late push is outside work, and
      the CLI's attached-runner mode is the second form.
    - An unwritten ticket contradicted §9.1, R-BTN-5/34 and R-BTN-33: the owner allows Baton the
      start text, at most 1,024 characters, until the store has it; the claim answer carries it;
      under `tickets-approved` no leg runs before its hash is approved.
    - Whoever controls the notifier key list could read every secret, against the proposal's
      claim: stated as an accepted risk, its fix parked in the hardening proposal (the owner:
      premature before Baton runs unattended). Versions never reset; a re-encryption keeps the
      inner hash; channels are verified per secret version; secrets are set only by SSH keys.
    - "Interactive keys never satisfy the approver lists" was withdrawn: the owner ruled the key
      decides, never the channel; a token's proof is what a `human_only` or hardware list refuses.
      Interactive grants are short-lived OAuth grants, designed now rather than left to hardening.
    - A forge identity cannot say who drives (the owner): linked forge accounts attribute only;
      `human_identity` stays as the spec has it, and "several people's forge identities" was
      dropped.
    - People carry no authority (the owner: no RBAC in Baton, leave it to the forge): the
      contributor role became the roster, read from the forge; no groups, no `answerers`, no
      escalation steps. From the earlier users-and-groups proposal (#300, closed) the notifier's
      due read, `std:notified@1`, `baton.notifier-silent` and the attach code were kept.
    - Text: "autonomous" for credentials became **agent-driven** (an autonomous leg is R-BTN-195's);
      "dashboard sessions" built only for administrators; the terminology note on "home"; the
      Amends lists extended (R-BTN-53, R-BTN-130, R-BTN-163, R-BTN-5/34, §9).
  - **Round two** (2026-11-26): two fresh reviewers — consistency with executability, and
    security. Every finding checked against the text.
    - Both found the CLI form of a session claim was a runner, hence agent-driven by the page's own
      rule, and that its `ssh-agent` would hand queued legs the person's key. The owner: it is
      `baton session claim`, which holds the lease and the `pre-push` fence and runs no queued
      legs; a runner on a person's machine keeping its legs from the person's keys is hardening.
    - The interactive grant contradicted BATON_MCP_OAUTH_SPEC (a grant is an MCP key, as long-lived
      as one, approved only by owners): its §5, §7, §8 and G-BTN-157 are named as amended; an hour's
      token, a twelve-hour refresh cap, an hour idle; the consent's ticks a ceiling.
    - The roster could not be computed by a server that holds no forge credential, and a non-owner
      had no credential at all. The owner: people sign in with the forge, which verifies their
      account; the roster's source is the arena's choice (`roster.source`: `repo-writers` or
      `org-members`), read and posted by the sync as `std:roster@1`, fresh within 24 hours,
      re-checked at every start, claim and renewal; on plain git, the owners' people.
    - The owner kept "the key decides": governance acts outliving a session, and a person's key in
      an unwatched agent, are stated as accepted risk, and a key-signed proof level for governance
      acts goes to hardening.
    - Fixed in the text: approval is always a recorded `std:approval@1` of a defined hash, and
      `claim: true` is refused until it exists; an unwritten ticket's provenance carries no `human`; how an MCP
      session claim moves, which gates bind a person, the branch recorded per claim; agent-driven
      starts name their claim; ambiguous ids refused and a recovered id confirmed by an owner; one
      person per forge account, never a runner's; a notifier is a principal of its own, alone
      attesting deliveries, on a host that runs no legs; recipients limited to the arena's people;
      verification codes and webhook limits; replay to a fresh notifier and an administrator's
      first-key code stated as accepted risk.
  - **Round three** (2026-11-26, the last): one fresh reviewer over everything, after the branch
    took in main (members, R-BTN-204; owners' and members' sessions, R-BTN-155). Every finding was
    within the owner's rulings and is fixed in the text:
    - A forge sign-in's session carries no key's role — the roster's acts and their reads only —
      so taking over a forge account takes over no owner key; a person is created only for an
      account on some arena's roster or one an owner names; the forge OAuth is named a new outbound
      call and secret.
    - A ticket an agent-driven credential starts runs nowhere before a human approves its text
      wherever `tickets.created` is `proposed`, whatever the guarantees.
    - An interactive grant is not a delegated key: it writes as the new writer `person`; a session
      claim is bound to the person, so a fresh grant continues it; an approval names a written
      ticket's posted version or an unwritten one's text hash.
    - The CLI's `baton session claim` renews by `claim.renew`, and the `pre-push` holder query
      asked with a person's key answers for their own claims; a lapsed claim of either form is
      requeued the same way.
    - `std:roster@1` is written by the sync key or CI identity alone, never a runner's.
    - A runner's legs on a machine holding a person's keys can act as that person today: stated as
      accepted risk, its fix in hardening.
    - Smaller: owners' and members' sessions are not roster-gated; the notifier condition, the
      channels it reads for codes, rate limits on every channel; the intervention tail.
  - **After round three**, the owner's rulings: a session counts as `human` for a human-only list
    as R-BTN-185 is to rule once [#451](https://github.com/immediately-run/baton/pull/451) lands
    (under `human_key: any`, only one Cloudflare Access or a `human_only` key's
    code opened; under `hardware`, every session, each act with its touch), and a forge sign-in
    never proves a human: "a forge signin doesn't prove human intent, because autonomous agents can
    also use forge credentials". Dibber's R-DIB-2 now closes a ticket in place, which ticket
    ownership follows.
  - **The owner's answers to the open decisions**, 2026-11-26: an entry with no assignee notifies
    nobody and is shown on the dashboard only; removing a person deletes their sealed secrets; an
    MCP session claim's lease is 15 minutes by default; `requires` is store-owned, like course and
    tier; and `baton ticket request` with Baton unreachable fails loudly, never falling back to
    git-only legacy mechanics.
  - **Tracker identities**, the owner, 2026-11-26: a tracker account is verified by the tracker's
    own OAuth sign-in where it offers one, and otherwise linked by an owner of the arena; a
    matching email or a mapping the sync reads never verifies one.
  - **The last two open decisions**, the owner, 2026-11-26: `baton.ticket-missing` holds the
    ticket, with no legs working from the content they last read; and the courses that commit to
    the default branch gain reconcile legs before closure flips. The tracker writer (R-BTN-171) is
    recorded as a dependency of tracker sources, not a decision.
  - **Round four**, at the owner's request beyond the three-round cap: two fresh reviewers given the
    diff, one for consistency and executability, one for security. Every finding was verified
    against the text. Fixed:
    - R-BTN-185's narrowing is cited as [#451](https://github.com/immediately-run/baton/pull/451)'s
      amendment, not today's rule, and R-BTN-185 and R-BTN-188's `human` entry join the amends;
    - tiers, retired on 2026-11-23, are gone from ticket ownership;
    - an interactive grant never exceeds the session it came from: its authority-changing acts wait
      for the key's confirmation (R-BTN-155), it takes no key-only act, and it writes as its
      session's role where an entry names that role;
    - a human-driven intervention starts through `course.start` with a session claim; the leftover
      "no session satisfies a human-only list" lines follow R-BTN-185;
    - who holds a session claim (the roster, or an owner's or member's key), and rule 4 binding a
      session claim;
    - approval by a human-driven session's act: its advance carries the approval naming the blob id,
      bound once a post shows that version;
    - a reappearing ticket keeps an approval of its version; the unwritten ticket's hash covers its
      course and fields; `started_by` outlives the first write;
    - agent-driven starts are limited per claim, as R-BTN-187 limits a sync; human-driven starts are
      not, nor a person's claims (no ceiling, the owner);
    - a key is never both a person's and an agent's; every key attached is announced; each roster
      change is an event naming its poster;
    - an `unreachable` recipient is due again; webhooks connect only to the address checked;
    - anchors, `runner_pushers`' and the board's citations, the built list, the notifier's wording.
    Deferred to hardening: confirming accounts a roster adds, and revoking a first key attached from
    a forge session. Put to the owner: what a person on an `org-members` roster who cannot push to
    the config repository may do. The owner, 2026-11-27: everything the roster admits, unnarrowed;
    choosing `org-members` is the owners' statement that they trust every member that far.

- **2026-11-26 — A protected repository accepts a branch course source (R-BTN-134).**
  Rules changed: R-BTN-134 (*A branch source*). #395 left open whether a protected repository
  (R-BTN-188) should refuse branch sources. The owner's ruling, 2026-11-26: "No, the #395 warning
  is correct. The reason: even protected mode requires iterative course development, making this
  artificially difficult by requiring pinning to commits during development is counterproductive
  and invites worse workarounds or sidestepping baton." A branch source is accepted under every
  policy; the unpinned warning is the safeguard.
- **2026-11-26 — `baton repo init --check` re-scoped to sourced courses (R-BTN-134, S-BTN-105).**
  Rules changed: R-BTN-134 (*`baton repo init`* gains `--check`). B-281 built `--check` to
  compare a home's committed leg stubs (`.baton/courses/<id>/legs/<leg>.mjs`) with what the
  pinned CLI builds; B-139 then removed those home copies — a sourced course's home holds only its
  overrides, and the sync refuses any other file — so the check had nothing to compare. The
  owner's ruling, 2026-11-26: "Re-scope to B-139". `--check` now reports each file in a sourced
  standard course's home directory that is not a leg override, against the pinned source (a copy
  that differs, or an identical one `--prune` removes), and each committed
  `.baton/courses/standard-<id>/` source tree that differs from what the checkout builds.

- **2026-11-26 — Ticketed growth of the pending and inventory lists (R-BTN-30).**
  Rules changed: R-BTN-30; §90's account of `npm run check:api` (B-277 gave that check no rule of
  its own). The owner's ruling, 2026-11-26, "Allow ticketed growth": a spec PR may add a pending
  scenario (`spec/scenarios-pending.json`) or an API inventory exception
  (`scripts/check-api-exceptions.json`) "when the new entry names an open ticket that builds it",
  and "the entry is removed when that ticket's code lands". Until then both lists only shrank
  against the default branch (B-276, B-277), so a spec-only PR adding scenarios, routes or tables
  built by later tickets could not pass `check:spec` or `check:api`. A new pending entry is
  `{ "id": "S-BTN-<n>", "ticket": "B-<n>" }`; an inventory entry already maps to its ticket. An
  open ticket is a file in `tickets/`, not `tickets/archive/`, whose status is not `done`,
  `superseded` or `withdrawn`. Untagged growth still fails, as does a removal left undone.

- **2026-11-26 — A course source may follow a branch, with no trust check (R-BTN-134, S-BTN-317, S-BTN-325).**
  Rules changed: R-BTN-134 (*A source*, a new *A branch source* bullet, *`baton repo init`*);
  §4.4's `course_sources`; §13's `board_snapshots`; S-BTN-317; S-BTN-325 is new. B-315 asked for
  a branch in place of a pin (the owner, 2026-11-22: "it should be possible to specify a branch
  instead of a specific commit for the pin, which should trigger a warning but should be okay"),
  first built on the model B-139 replaced; B-139 made a source any repository, read from its own
  `.baton/courses/<course>/` at a pin verified on the default branch's ancestry. The owner,
  2026-11-26, on the two together: "As you say, there is no trust model when course is pinned to
  a branch. This is useful during development for fast iteration and should trigger a warning
  saying so." So a branch source of any repository is read at the branch's head with no
  default-branch ancestry check, every reader prints one warning saying it is unpinned and
  unchecked, and the sync records the commit it read (a claim keeps its own). B-315's
  CLI-repository-only rule, its home copy of the graph and its build of the branch's standard
  registry are gone. Pins keep B-139's rules.

- **2026-11-25 — Ticket files are Dibber's to write (R-BTN-74, R-BTN-199, S-BTN-189, S-BTN-234).**
  Rules changed: R-BTN-74, R-BTN-199, R-BTN-193 (its legacy list: the git-lock ticket commands are
  gone); §11's CLI table; S-BTN-189, S-BTN-199, S-BTN-234, S-BTN-241;
  the Decisions entry for `baton ticket new`. The owner, 2026-11-24: "the baton cli should not write
  ticket files, thats dibber's job", and in the same session: `baton tickets` keeps `next` and
  `check`, and the course legs that file or mark tickets go through `dibber` too (B-326). Dibber
  0.4.0 (DIB-33) takes a filing's number from a coordinator command, writes a whole ticket and a
  reader's own keys. `baton ticket new`, `claim`, `set` and `done`, with the PR filing,
  `--direct` and the `**Used by:**` reverse lines, are retired. What `claim` checked first —
  Baton's position (B-129), the holders, the dependencies and the rules re-read guard — is
  `baton ticket check <id> --claimable`, which writes nothing; a `rules re-read` note may be
  Dibber's Status line. `baton repo init` writes `.dibber/config.json` with Baton as its
  coordinator (`baton tickets next ticket-<prefix> --coordinator`: Baton's number or a refusal,
  never a scan), and a leg's `dibber` is the one its stub pins. A marker leg's close keeps
  writing its own keys: Dibber 0.4.0 cannot remove `next_leg` at an end, nor write a legacy-prefix
  ticket, so that move waits on Dibber.

- **2026-11-24 — The advance reply names the run's number (R-BTN-63, S-BTN-204).**
  Rules changed: R-BTN-63, §14's advance row; S-BTN-204. The owner, 2026-11-24, on the
  supervisor's report that the runner numbered a claim's runs 1, 3, 5: "Yes, fix now, and also
  think of ways we can systematically prevent these errors from happening in the first place."
  The runner handed each leg `ctx.run` from its own count — the earlier attempts' legs plus the
  claim's own — while each leg the claim finished had already joined the first list, so a
  claim's second review round reached 3 and the create-pr stub suspended it for `adjudicate`
  (B-322 and B-324 on 2026-11-24, Baton's history showing run 2). Baton already counted the
  runs, for `max_runs`, from its own record; the count had two homes. Now the `advance` that
  starts a run answers `run`, counted as `max_runs` counts it, and the holder hands that to the
  leg; a run an earlier claim abandoned is not one of them, as it never was for `max_runs`
  (the history row's `run`, R-BTN-81, still counts every row). B-335.
- **2026-11-24 — Trusted runners, untrusted legs: the runner-distrust machinery retires (R-BTN-180, R-BTN-189, §12.8; B-189).**
  Rules changed: R-BTN-180 (retitled *what lands on the default branch*), R-BTN-182, R-BTN-187,
  R-BTN-188, R-BTN-189, R-BTN-93, R-BTN-102, R-BTN-107, R-BTN-115, R-BTN-137, R-BTN-144,
  R-BTN-146, §12.1,
  §12.8's preamble and lists, §12.9, §3.2, §6.6 rule `floor`, §11's CLI table, §13, §14; S-BTN-55,
  S-BTN-190, S-BTN-295, G-BTN-87;
  nine Decisions entries (one merged into another); the linked proposals (security, checks and executors, conditions,
  courses, data model and API, intervention sessions, scenarios: S-BTN-120, S-BTN-136,
  S-BTN-180, S-BTN-182, S-BTN-183, S-BTN-187, S-BTN-191, S-BTN-193, S-BTN-197, S-BTN-237,
  G-BTN-140, G-BTN-156, G-BTN-165, G-BTN-166; leg conversations; rule `trusted`); the context
  pages product and vocabulary; `docs/security-model.mdx`. The owner, 2026-11-09: "no-runner-lands
  is a vestigial structure from when the runner was assumed to be untrusted because it executed
  repository code unsandboxed. This is not the case any longer, as we have transitioned to
  keeping the runner outside the sandbox"; and, of the forge, "responsibility of securing the
  forge also belongs to the Fieldhouse owner. Fieldhouse providing tooling goes above and beyond
  its own responsibility. It should not try to claim ownership for forge policy"; and, offered
  that plain Baton under `builtin` makes no security promise, "Ok". The owner, 2026-11-24, on
  review independence by domain: "This provision seems to be a vestigal structure from the time
  when baton's runner was executing within the sanbox. The runner is now a trusted component,
  executing on the host, and all course legs including implement and review are sandboxed (each
  leg receiving a blank-state separate sandbox). In addition, each leg receives transient
  local-only git and llm api keys which they can use to communicate with the local proxy backed
  by llm providers and the git forge. The contamination risk is therefore no longer something
  that warrants any extra complexity"; and, asked whether those proxies replace forge actions a
  runner performs for a leg, "Proxy replaces it"; and "if we have git and LLM proxies, I don't
  think reviews need a separate 3rd party api key. Every leg should get leg-duration keys to be
  used by sandboxed code." §12.8 assumed a runner may be compromised because it ran repository
  code in its own trust boundary. With every call into repository code going through an
  executor (R-BTN-107) and each leg holding only credentials confined to its claim, nothing a
  push or a leg writes reaches a runner's key or the merge credential, so the machinery that
  guarded against a runner goes. Retired: the guarantee `no-runner-lands`; the `refs.*`,
  `approvers.roles`, `outbox.git`, `outbox.forge-check` and `inputs.board` knobs and the refusals
  that read them; grant roles, domains and the checker mark, with *How runs compare*,
  `runner_grants.role`, `checker`, `domain` and `set_by`, and `claim_legs.domain`; the
  protection checker, its heartbeat `protection`, `repositories.protection_json` and
  `baton.unprotected`; `std:ran@1` and writer domains; the key span, a grant's `sync` flag,
  `baton.span-changed`, `--confirm-span` and `owner grant flags`; `baton.machine-post`; and §2's
  one machine key per tenant. What replaces them: §12.8 states the deployment's duty (no
  repository code in a runner's trust boundary; no leg credential reaching past its claim;
  every leg starting afresh; the forge admitting only the merge credential and the human
  identity to the default branch and tags), and says that under `builtin` Baton makes no
  security promise; the guarantees rest on a landing condition (`merge.trusted`,
  `tickets.created: proposed`, `paths.control` not `any`) in place of `no-runner-lands`;
  `independent-review` counts reviews, each its own `reads_only` run of the exact head, and
  compares no runner, key or domain; a trusted leg goes only to an SSH key's grant naming its
  capability exactly (rule `trusted`, proposed), which the owner names only where the host
  holds the leg's credential; `paths.control`'s `trusted-runner` value is
  renamed `approval`; R-BTN-107's brief carries the claim's scope and the ticket's branches, so
  an executor can confine a leg's forge reach; `baton repo protect --print | --check` is a tool
  a person runs, which no rule reads. `no_chain_from` stays a course rule no guarantee requires.
  The built code still has the retired knobs, `no-runner-lands` and the report store; B-189
  removes them, following every stored policy version whose `floors` names `no-runner-lands`
  with a new version logged `admin`. Decisions superseded, their text as it stood: "Chose that a
  domain that runs a branch's code is one of its writers, so reviewers read the change and never
  run it"; "Chose a grant's role and a domain label as the whole of a grant's trust, over a
  separate trust level, a model family or a separate-domain guarantee"; "Chose a separate
  protection checker, a trusted runner that merges nothing, over the merge runner holding a
  credential that can rewrite rulesets"; and the git proxy rejected in "Chose a protected
  default branch that only a deterministic merge runner and humans update, over a git proxy,
  per-worker forks or verified signatures", which a deployment may now run to confine its legs.
  Loosenings the change makes, each named per repository by B-189's migration: machine keys
  post the board where `inputs.board` excluded them; `refs.*` statements, which only the forge
  enforced, go; a floor on `no-runner-lands` is dropped; a repository floored on a guarantee
  that included it, broken today for want of a checker report, resumes claims if its landing
  condition holds; a policy whose `approvers.roles` was stricter than `approvers.members`
  loses the difference; `independent-review` keeps its name but no longer requires distinct
  domains, so a deployment floored on it accepts one key writing and reviewing; and with
  `outbox.git` gone any runner declaring the class delivers git entries. Review, round one: two fresh reviewers given the diff found R-BTN-144
  handing a leg the runner's credentials (now the executor's to replace, and a trusted leg
  requires no `credential:`); trusted legs routable through a wildcard, a `runner:`
  capability, a token's grant or an API key (rule `trusted` re-defined over capabilities); the
  forge clause of the duty unconditional while `cooperative` needs runners on the default
  branch (now under `merge.trusted`, and `merge.trusted` with `tickets.created: filed`
  refused); the guarantees no longer requiring `paths.control` not `any` or proposed tickets
  (the landing condition restores both); review supersession by runner key making a count of
  two unreachable for one key, and re-sampling a head (supersession by run id; a rejection at a
  head voids its approvals); forge jobs a leg's push starts left outside the duty; the
  no-promise statement limited to `builtin`; option 17 wrongly marked superseded; stale
  scenarios (S-BTN-55, S-BTN-182, S-BTN-183, S-BTN-193, G-BTN-87, G-BTN-156, G-BTN-166) and role,
  domain, span and refs text in §3, §14, five proposals and the context pages; an unknown floor
  name with no rule refusing it; and the placeholder this replaces. Each was checked against the
  text and fixed; the security model's dated supersession notes are kept, the page being a
  context page with dated rulings throughout. Round two, one fresh reviewer given the diff:
  rule `trusted` had no builder and two homes (B-140 builds it; R-BTN-180 cites the proposal);
  "ended without approving" could not be read from Baton's record and counted a crashed run
  (`approves: <station>` names the approving outcome; abandoned, released and reaped runs void
  nothing; "whose run started at `H`"); the migration named `repositories.protection_json`
  and `worker_grants` for the code's `protection_reports` and `runner_grants` and missed
  `model_family`; B-189 and this history disagreed on the heartbeat's `protection` (a 30-day
  sunset); three loosenings unlisted (above); R-BTN-182 and the dry run said "admits" for
  "names exactly"; R-BTN-159's SSH-only list lacked trusted legs; R-BTN-144 claimed no trusted
  credential reaches a leg under `builtin`; an ejected markdown source's deliveries writing the
  default branch under `merge.trusted` (now refused, and the duty's first clause names a source
  delivery's store credential); stale lines in B-137, B-141, B-146, B-147, B-163, B-199 and B-297;
  and S-BTN-182 cases that tested nothing. Each was checked and fixed. Round three, one fresh
  reviewer: the ejected-source refusal could not be built (Baton cannot tell an ejected source's
  store; replaced by a statement of the consequence); the duty's source exception did not cover
  a source's reads; `credential:` values a course requires were forbidden by the duty and handed
  over by R-BTN-144 (now the duty's named exception); part 7 did not hold a `runner:`-only
  trusted leg S-BTN-182 expects held; `reads_only` and `approves` had no home or builder (part 4,
  B-140); B-146 kept use-once consumption and SSHSIG signatures; R-BTN-182's absolute claim
  under `builtin`; and stale "admits" and "rewriting" wording. Each was checked and fixed.

- **2026-11-24 — Access sign-in refusals name the failed check (R-BTN-155, S-BTN-318).**
  Previously missing settings, missing or unverifiable assertions, and missing administrator
  bindings all drew the same message. Missing Worker settings caused the 2026-11-23 sign-in
  failure (B-319). The front now answers verification refusals itself; both binding failures
  still share one answer to avoid revealing whether the verified email has a line.

- **2026-11-23 — Every person role on the dashboard: members, sessions per role and per tab, a
  person on the dashboard a human (R-BTN-155, R-BTN-204, R-BTN-186, R-BTN-185).**
  Rules changed: R-BTN-155 (rewritten), R-BTN-186, R-BTN-181, R-BTN-116, R-BTN-129, R-BTN-127,
  R-BTN-57, R-BTN-159, R-BTN-16, the policy table's `attestations` default, §11's preamble,
  §12.1, §13.2, §14; S-BTN-308, G-BTN-57. Added: R-BTN-204, S-BTN-321, S-BTN-322, S-BTN-323,
  G-BTN-174, S-BTN-324; four open questions; one Decisions entry added. Also changed: S-BTN-124,
  S-BTN-185, S-BTN-250, S-BTN-270, S-BTN-276, S-BTN-278, S-BTN-279, R-BTN-185, R-BTN-188,
  R-BTN-191, §12.2, §12.8's deployment list, `human-gates`, three Decisions entries changed and
  one replaced, the linked proposals (people and dashboard, data model and API, security) and
  `docs/security-model.mdx`. The new ids and B-338–B-340 were taken by R-BTN-199's offline scan,
  the session holding no Baton key; the duplicate check at merge is their guard. The
  owner, 2026-11-23, on finding that the dashboard could not answer a person leg ("This page cannot
  answer it — an administrator's session answers no person leg"): "this is fundamentally
  incompatible with Baton's promise that MCP, CLI and the dashboard UI are all equivalent baton
  interfaces each self-sufficient and capable of accomplishing baton-related tasks", and "the
  dashboard should also be available for repo owners and regular users as well (naturally only
  allowing the actions these user types may perform)". The owner chose the regular user to be a
  repository member — a key an owner adds, which reads the repository and answers the person legs
  whose `asks` labels it holds — over a read-only viewer, forge read access and a runner
  operator; and chose "one session per browser tab / window — you should be able to sign in as a
  different role in a different tab. If you have several roles then you should need to pick one
  during the sign-in process (post authentication)", over one session holding every role. The
  promise was already R-BTN-186's first sentence; what broke it was that the dashboard carried
  only an administrator's key, so R-BTN-186 now says a surface carries each person's role and a
  role it cannot carry is a defect. One cookie stays (R-BTN-16): the browser's sessions are bound
  to it and each tab names its own in a header, which a cross-origin page cannot send. Replaced:
  the Decisions entry "a session's controls narrower than the CLI's: the tenant screens
  read-only, `ticket.route` and `ticket.adopt` the CLI's", which R-BTN-186 contradicts. Left open
  for the owner: human-only acts from a session and over MCP, confirmations without a terminal,
  members' Access lines, and MCP for administrators and members. Found and left to tickets: ten
  session routes have no key route and no CLI command — force-reap, clearing a fence, confirming
  or releasing a completion, confirming an adoption, resolving a scope finding, accepting a held
  post, cutover, a resync dispatch, a status request and wind-down — the same defect the other
  way (B-339). Review, round one: two fresh reviewers given the diff, one for consistency, one
  for security. Security found that "a session may do what its key may" let a session mint
  sessions, confirm its own acts, and mint API, registration and MCP credentials that outlive it,
  and take the tenant's export; that authority-changing acts lost their confirmation; that a
  cookie set once and a tab listing the browser's sessions let one tab reach another's role; that
  logout left the browser's other sessions; that `approvers.members` did not list members; and
  that a member's reach follows the course file's `asks` label. Fixed: R-BTN-186's key-only acts
  (opening or confirming a session, minting a bearer credential, export and import); R-BTN-155's
  confirmation of authority-changing acts by the key through another channel, CLI-only until one
  is built; a new cookie value at every sign-in, no session listing, `logout {all: true}`, and the
  browser named the security unit; the `approvers.members` row; R-BTN-204's statement that the
  label is as strong as the course file. Consistency found that the rules let a session do its
  key's writes but routed it only to `/v1/ui/*` and reads; that §14's *session* left six rows with
  no caller; S-BTN-270, S-BTN-278 and S-BTN-279 contradicting the amendment; the header rule
  breaking the condition redirect's page load; no sign-in for a member but Access; §12.2, R-BTN-191,
  `human-gates`, §13.2 and the design brief behind; facts stated in several places; and three
  more session-only acts. Fixed: R-BTN-155's *Where a session calls* (a session calls an action at
  its key route), with R-BTN-16, §12.1 and §14 rewritten to match; the header rule scoped to
  `/v1/` requests; each of the rest. The key-only acts and the key's confirmation of authority-changing
  session acts narrow the owner's promise, to keep a stolen session from outliving its key; asked
  whether to accept both, and whether to run a second review round, the owner answered "Yes and
  yes" (2026-11-23).
  The owner, 2026-11-23, on the open question of human-only acts from the dashboard: "I think a
  human using the dashboard should be considered a human." Asked which sessions, the owner chose
  every person's session — administrator's, owner's and member's, however it was opened — over a
  human-only key's session alone and over Access sign-ins alone, accepting that an agent holding
  an owner key and a browser can open a session by code and act as the human; and, where a
  repository's `human_key` is `hardware`, a security-key touch per human act, over the session
  alone, so `human-gates` stays true. R-BTN-185 now says so; R-BTN-181's `human` writer, R-BTN-188's
  `human` approver entry, R-BTN-57, §12.1, S-BTN-278, S-BTN-321, the Decisions entry on human-only
  credentials and the open question (now MCP's alone) follow; S-BTN-324 added; B-340 builds it.
  Review, round two (the owner: "yes" to a second round): the same two kinds of fresh reviewer, on
  the whole branch. Security found that the hardware touch could come from a software
  authenticator registered by any human-only key, was replayable and bound to no person, and that
  untouched `human` attestations would count after a switch to `hardware`; that §14 set the
  cookie only for a browser with none; that a cookie thief could rotate the victim out; that an
  administrator's session could freeze and seal the tenant unconfirmed; that id-taking `/v1/ui`
  routes had no repository scope; a stale administrator clause; and an existence oracle in the
  condition redirect. Fixed: the credential registered for one person's key by an owning
  human-only key meeting `human_key`, with attestation; a one-time two-minute challenge Baton
  issues (`POST /v1/ui/human-challenge`) with origin and relying-party checks; `touched`
  recorded, an untouched `human` counting only under `any`; a new cookie value at every sign-in
  and a replaced value in use ending the browser's sessions (`dashboard_cookies`); freeze, unfreeze
  and seal confirmed; id-taking `/v1/ui` routes scoped and foreign ids answered as unknown; the
  redirect only for `Sec-Fetch-Site` `same-origin` or `none`. Consistency found three scenarios the
  diff had not touched (S-BTN-185, S-BTN-276, S-BTN-250), approver entries patched rather than
  rewritten, a member reading grants through the new *session* default, three designs of the
  touch, the replaced cookie value specified two ways, B-76 contradicting itself, proposals
  behind, one writer class for two writers, revocation from a session, four more acts with
  commands but no key route (hold, unhold, expedite, Stop), the security model page, facts in
  several homes, and S-BTN-124's trigger. Fixed: each, R-BTN-188 now the one home of which session
  matches which approver entry and R-BTN-155 of when a request is a session's. A member reads the
  repository reads, the board and a leg's runs, but not the owners' grants or policy log — narrower
  than "reads everything" in the option the owner chose; asked, the owner accepted it ("your
  proposal is accepted on this", 2026-11-23).

- **2026-11-23 — Tiers retired (§6.6 gate 5, R-BTN-66).**
  Rules changed: R-BTN-5, R-BTN-9, R-BTN-34, R-BTN-35, R-BTN-50, R-BTN-58, R-BTN-66, R-BTN-74,
  R-BTN-114, R-BTN-117, R-BTN-127, R-BTN-159, R-BTN-179, R-BTN-196, the board post (§4.4), §6.6,
  §13.1–§13.4, §14; S-BTN-24, S-BTN-39, S-BTN-69, S-BTN-260, S-BTN-296, G-BTN-66; two Decisions
  entries; the linked proposals (checks and executors, data model and API, conditions, people
  and dashboard, scenarios); the context pages product, ux and vocabulary. The owner,
  2026-11-23: "If possible, I would like to get rid of tiers entirely." A tier (`routine`,
  `judgement`, `critical`, R3-1193) routed a ticket to a runner on a strong enough model line:
  gate 5 refused a runner whose ceiling, the lower of its declared `tier_ceiling` and its
  grant's `max_tier`, sat below the ticket's place on the repository's ladder. Every runner
  declared the default ceiling, `critical`; the runbook grants keys `--max-tier judgement`
  (`scripts/start-runner.sh`); no course read a tier. On 2026-11-23 six tickets filed as
  `normal` or `high`, off the ladder, showed "nobody can take it — above-tier-ceiling" until
  #388 moves them to `judgement`. Removed: gate 5 and its code `above-tier-ceiling`, the
  repository's `tiers` ladder, the heartbeat's `tier_ceiling` and `tier_ceilings`, the grant's
  and the proposed tokens' and check-runners' `max_tier`, a ticket's `tier` in the board post,
  in `ready_tickets` and in every read, the tickets list's `?tier=` filter, the board's
  `ready_by_tier`, staleness by a re-tier, and the runner's tier check at re-verification. A
  ticket sent to particular runners requires a capability, of a type a course declares
  (R-BTN-121), that those runners declare and are granted (§6.6 rule 4); declaring a new type
  is a course-file change, a control path (R-BTN-184). A `requires` clause is written in git
  like the tier was and binds as strongly as git does (R-BTN-66); the retired Decisions entry's
  condition, no runner above the VM level serving a repository that runners below it push,
  was the price of an unprotected tier and lapses with it. Removing `max_tier` widens every
  grant that set one below the top: such a key may take every ticket its capabilities fit. Gate
  numbers are stable, so 5 is left unused, as 6 and 12 are. Once the shipped sources stop
  posting it, a markdown ticket's `tier:` line is one of the fields its source ignores
  (R-BTN-74) and needs no edit. Review: two fresh reviewers given the diff (round one) found a
  surviving `tier_position` column, tier text in five linked proposals, an invalid capability
  in the ux example, a migration entry that described runner code that does not exist and
  named no order or end, the grants `max_tier` widens, and missing rule ids; each was checked
  against the text and code, and fixed.

- **2026-11-22 — Dashboard headers and destructive actions (B-300).**
  Rules changed: R-BTN-16, R-BTN-138, R-BTN-158, R-BTN-159; S-BTN-124, S-BTN-125, S-BTN-311, G-BTN-145. The shared front's session checks apply to API
  requests, not public navigations. The local host keeps `--host`; B-46 still owns the unbuilt
  network and file-mode protections. Stop now asks for confirmation rather than sending on the
  first click (supersedes Decision 3a for Stop). §12.2 lists the live confirmed actions and
  separates the unbuilt ones.
- **2026-11-22 — Owner-state moves and board posts (B-302).**
  Rules changed: R-BTN-88, R-BTN-11. Moves preserve repository policy chains, floors, the
  human-key register and other owner settings; both hosts previously accepted a move that left
  the policy read at `not-found`. §4.4 names the built station payload and §16.4 identifies the
  interim post. R-BTN-11 states the existing held-post alarm and the separate head update.

- **2026-11-21 — Sign-in through Cloudflare Access (R-BTN-155, R-BTN-57, S-BTN-308).**
  Rules changed: R-BTN-155, R-BTN-57, R-BTN-16, R-BTN-149, R-BTN-185, R-BTN-188; G-BTN-144, S-BTN-124. The
  owner approved it on 2026-11-21: a person Cloudflare Access has verified reaches a dashboard
  session without minting a link in a terminal (the dashboard's UX rules, rule 1). Authority stays
  with a key: `ACCESS_IDENTITIES` binds each email to one key, the deployment's to set, and the
  session is that key's and ends with its key or its line. Two adversarial reviewers with fresh
  context read the first draft. Both found that it contradicted R-BTN-57's single root of trust,
  the Decisions entry choosing keys over Access as identity, and ticket B-46's removal of every
  Access read; and that its one safeguard, an Access factor no agent session holds, is invisible to
  Baton and does nothing against an agent driving a browser already signed in. The owner chose
  (2026-11-21) to accept the Access configuration as a second root of trust and to require only an
  explicit click, not an assertion-age or factor rule; `docs/security-model.mdx` (reach 3) records
  the accepted risk. The draft's owner-key paragraph in the people-and-dashboard proposal was
  dropped until owners' sessions are designed (B-76). Rejected: Access alone, with no key (it would
  make the identity provider the only authority); signing in automatically when an assertion is
  present (logout would undo itself and any agent that opens the page would be signed in).
- **2026-11-21 — Work done outside Baton, modelled in each course (R-BTN-203, R-BTN-39, R-BTN-69, R-BTN-96, S-BTN-309).**
  Rules changed: R-BTN-39, R-BTN-69, R-BTN-74, R-BTN-96, R-BTN-110, R-BTN-188, R-BTN-191; R-BTN-203
  new. The owner, 2026-11-21: "baton *must* work well in a setup where only a portion of the
  organization is using baton"; outside work is found by the sync's code, not the server; "the
  codegen leg is not the only leg which may be completed outside baton"; and weak evidence starts a
  reconciliation course Baton manages, configurable like any course. B-166 had been delivered by
  four PRs on 2026-11-02 by sessions that never claimed it, and cost a runner's leg. Two
  adversarial reviewers with fresh context read the first draft and found it not buildable:
  evidence that lasted one sync and never reached the leg, a course switch the sync could not
  make (R-BTN-39), `returned` as an end that marked work done, `record` writing `prs:` and so
  closing partial work, a bare-id match that fires on most of this repository's commits, a hand
  merge closing from any station past the test gate, `arrives` undefined in R-BTN-69, and runners
  counting as reviewers. The owner then chose (2026-11-21): hand acts as separate fact legs the
  course file places (the courses proposal's design, over `arrives` on runner legs); mentions
  filtered rather than an explicit trailer; and a hand merge closing only where the course allows.
  The owner then went further (2026-11-21): "Baton's whole strategy is explicitly modeling
  processes that have been traditionally implicit via the coarse graph. This only works if
  transitions between stations that happen outside Baton are also modeled. So the reconciler legs
  need to be part of the course." So there is no reconciliation course: each course carries a
  reconcile leg (`reconciles: true`) whose edges say where evidence may move a ticket, which Baton
  queues in place of the queued leg while evidence waits (`ticket_evidence`,
  `reconcile_displaced`). A second review round found the reconcile leg could conclude a review,
  had no `max_runs` (so the standard courses failed R-BTN-69's cycle rule), lost the displaced leg
  when queued twice, and weighed evidence on a mere release; that runner verdicts still counted
  with `runner_pushers` unset; that a runner's machine key could forge arrivals; and that under
  `protected` the B-166 failure returned. The owner chose (2026-11-21): arrivals and evidence only
  from the sync key or the CI identity; no hand review while runner identities are unknown; a hand
  merge from `reviewed` closes whatever the verdict; a refused arrival becomes evidence. So
  `reconciles` maps each station it may conclude to its next leg, every reconcile and cyclic fact
  leg has `max_runs`, and evidence is weighed only by the leg's finishing position. Rejected: a
  separate reconciliation course entered and left by a position Baton parks (a move outside the
  graph); the server inferring closure from forge events (against R-BTN-35); closing on any
  mention. The owner then ruled on the round's first blocker, that the reconcile leg could skip
  review and the test gate (2026-11-21): Baton works under an open-world assumption. Actors
  outside it open, review and merge PRs and edit tickets; it gates only its own state; so almost
  any transition may happen outside Baton, and its job is to detect it and place the ticket. A
  factory needing strictness gates the forge events on Baton's state or disables them. So the
  standard courses' fact legs are broad (`merged-by-hand` from every station but the ends and `delivered`, a hand review
  on any head) and a reconcile leg may conclude any station the evidence shows, `merged`
  included; values #13 states the stance. A third review round found runners' own pushes and PRs
  counted as hand acts and deferred arrivals applied blind; a stale displaced-leg record after a
  station change; `pr-merged` vacuous for a ticket with no PRs; the per-verdict `next` with no
  shape in R-BTN-69; and unverified `at merged` conclusions. So runners' PRs and pushes are
  excluded (none found while `runner_pushers` is unset), a sync arrival under a claim is dropped
  and posted again by the next sync, the displaced record is cleared on any other station change,
  `pr-merged` needs a PR, `arrives.next` takes one leg per verdict, a fact leg with no runs left
  yields evidence, and a reconcile leg's merge or verdict is checked as the fact leg's would be.

- **2026-11-20 — A session's reads outside `/v1/ui/*`, the strip's ready count, V1's paged lists (R-BTN-16, R-BTN-155, S-BTN-243, S-BTN-254).**
  Rules changed: R-BTN-16, R-BTN-155.
  The V2 dashboard (BATON-UI-V2, merged 2026-11-20) reads the repository and tenant `GET`s §14
  lists a session on, and §12.1's principals row, R-BTN-16's Sessions clause and R-BTN-155's
  still said a session authenticates nothing outside `/v1/ui/*`; they now say what is built: a
  session reads those `GET`s and writes only under `/v1/ui/*`. `GET /v1/repositories`' `ready`
  counted the board's ready rows, so the strip read "ready 10" over a Tickets list of two; it
  now counts the rows the Tickets list calls `ready` (S-BTN-254). `GET
  /v1/ui/repositories/{repository}/tickets` and `…/runners`, V1's paged lists (B-287), had no
  caller once B-203 retired the rest of V1's reads and are removed with their §14 rows;
  S-BTN-243's dashboard case runs against the session's entity reads, and `repo.tickets`'
  `ETag` hashes the version runner activity does not move, as V1's ticket page did.

- **2026-11-19 — The spec cut to what is built, and each fact to one home (R-BTN-97, R-BTN-154, R-BTN-169, R-BTN-200).**
  Rules changed: R-BTN-97, R-BTN-154, R-BTN-169, R-BTN-200, R-BTN-39, R-BTN-74, R-BTN-91, R-BTN-107, R-BTN-117, R-BTN-123, R-BTN-124, R-BTN-128, R-BTN-129, R-BTN-130, R-BTN-131, R-BTN-133, R-BTN-134, R-BTN-135, R-BTN-146, R-BTN-155, R-BTN-161, R-BTN-162, R-BTN-165, R-BTN-168, R-BTN-171, R-BTN-180, R-BTN-182, R-BTN-183, R-BTN-184, R-BTN-188, R-BTN-192, R-BTN-198, R-BTN-201, R-BTN-106, R-BTN-114, R-BTN-115, R-BTN-153, R-BTN-181, R-BTN-185, R-BTN-187, R-BTN-191, R-BTN-11, R-BTN-83, R-BTN-94, R-BTN-99, R-BTN-100, R-BTN-126, R-BTN-193.
  The owner asked for a review of where the spec "could be simplified"
  (`docs/review/spec-simplification-review-2026-11-19.mdx`) and ruled on its five questions:
  unbuilt designs go to "proposal pages" until built; a shipped course's contract lives in
  "docs/standard-courses.mdx and the course directory"; the runner and the CLI stay in "BATON_SPEC
  since the runner and baton server interact heavily"; docs has cut over ("yes"); and the
  forge-check deliverer, per-run domains, the `resource` prerequisite and `executor.builtin:
  refused` are to go ("cut them"). Applied the same day: unbuilt text moved to `spec/proposals/`
  with its rule ids, each rule the code cites keeping its heading and what is built; per-run
  domains and `executor.builtin: refused` removed; R-BTN-97, R-BTN-154, R-BTN-169 and R-BTN-200
  retired; §15's rows cut to what each scenario establishes and the rules it tests, the scenarios
  and gates of unbuilt designs moved to `spec/proposals/scenarios.md`; Decisions cut to one line
  each, the former text under *Decisions in full*; rationale and procedure removed from rule
  bodies under *Removed by the simplification of 2026-11-19*. The mirror, the git lock, the
  check-runner and the `resource` prerequisite are built and keep their rules until their code is
  removed. S-BTN-225 named two scenarios; the retention one is S-BTN-244.
  Review, three rounds, each finding verified against the old text and the code before it was
  fixed. Round 1, six reviewers over the whole amendment: four built statements the rewrite had
  dropped were restored (the webhook's drop of the mirror's own pushes, R-BTN-73; the
  `session_hosts` default, R-BTN-113; the run-id format, R-BTN-63; what a heartbeat writes,
  R-BTN-196), about fifty unbuilt designs still stated as built were marked or moved, and the
  contradictions the split left between sections were removed; one finding was rejected
  (`ctx.replay` is built). Round 2, three reviewers over the fixes: about twenty findings, the
  one of weight that R-BTN-11's new sentence on a `force` post missed the owner's accept and the
  24-hour auto-accept. Round 3, one reviewer over those fixes: none wrong; six leftover mentions
  elsewhere corrected. Disagreements between the spec and the code that the text already had
  before this amendment were not resolved here: they are tickets B-288 to B-302. Live tickets
  were re-read in the same change: 70 edited, each clause the amendment contradicts rewritten or
  struck, each ticket that builds a moved design pointed at its proposal page.

- **2026-11-19 — SQLite polling reads (B-287, S-BTN-243, R-BTN-196, R-BTN-72).** R-BTN-196 now separates scheduling
  invalidation from telemetry after a busy runner's activity repeatedly cleared every idle
  runner's memo. R-BTN-72's automatic loop makes one unnamed claim request. Matching uses
  indexed normalized inputs and one transactionally maintained candidate projection, preserving
  gate checks and group ordering. Same-head snapshots use a server digest plus scheduling
  version to skip unchanged materialization while retaining observation reconciliation.
  Repository-scoped dashboard lists paginate and use indexed latest pointers; the aggregate
  endpoint remains compatible. Rejected a runner/ticket eligibility matrix and stored dashboard
  copies because their invalidation and write costs would outweigh this small projection.

- **2026-10-13 — approval.** The specification was approved after a claims-truth review and five
  adversarial and final review rounds (Review record), owned by project `baton`, items
  R3-1205–R3-1221. It moved the factory's live claim state off git into a Cloudflare Durable
  Object: fenced leases, sidecar heartbeats, reaping, confirmation of ends by later snapshots,
  activities and transcripts, a git mirror that never records the holder, and a one-way cutover
  (R-BTN-1–R-BTN-36). The owner named the system Baton and ruled that the home repository is
  authoritative ("git says that a ticket is claimed and when, Baton says by whom"). Rules
  introduced: R-BTN-1–R-BTN-36, including the retry policy R-BTN-23 (merged into R-BTN-122 by
  this rewrite).

- **2026-10-14 — §2a–§2f, §6.12, §6.13, §7.3 (owner direction).** Baton stopped being tied to one
  repository or one kind of work: registered repositories and courses (§2a, "course", "leg" and
  "station"; "work item" became "ticket"), the boundary between Baton and a course (§2b,
  R-BTN-50 — capacity, provider and model logic are the course's, never core's), hooks and probes
  with a trust model (§2c, R-BTN-51–R-BTN-54), courses that change without Baton (§2d, "a minimal
  core so projects and agents iterate on courses without changing Baton"; R-BTN-66: Baton does
  not replace or fortify git's security model), the course file (§2e), ticket sources and the
  CLI's defaults (§2f), the ticket as a course of legs that suspends at stations (§6.12), the
  runner (§6.13), Baton as an advisor that gates only safety (R-BTN-45), SSH-key identity
  (R-BTN-13), hosting on Cloudflare and locally (§3a, R-BTN-55–R-BTN-59), administration by
  deployment-anchored administrators and repository owners (§10.6, R-BTN-57, R-BTN-58),
  cooperative locks with detection (R-BTN-46) and a checked Quint model (R-BTN-68). The
  `roadmap-pr` course's provider logic moved to docs' `BATON_ROADMAP_PR_COURSE` with its gates
  G-BTN-28–30, -34, -45, -46, -48, -52 (and later -65). Reviewed adversarially six times the same
  day; the host moved from `workitems.immediately.run` to `baton.immediately.run`. Rules
  introduced: R-BTN-37–R-BTN-74. Retired: the lease-until-done-or-hand-off design, vendored
  `locate`, per-advance vouches, `required_tags` and the reference repository.

- **2026-10-15 — §2g–§2j (owner direction).** Blocks answered from an index (§2g: "it must be
  cheap to ask whether and why a ticket is blocked … and to be told on unblock"; R-BTN-75–R-BTN-80,
  decisions as a fourth kind of block, leg queue bounds as warnings, notices and couriers);
  positions, history, contracts and replay (§2h: "the edges of a graph connect nodes, not other
  edges"; R-BTN-81–R-BTN-85); child tickets, the capacity envelope and owner-state export (§2i:
  "tickets are sequential, children are the parallelism"; R-BTN-86–R-BTN-88); time on legs and
  the push doorbell (§2j, R-BTN-89–R-BTN-91). `/v1/worker/*` became `/v1/runner/*` with no alias
  (R3-1261). Rules introduced: R-BTN-75–R-BTN-91.

- **2026-10-16 — §2k, §2l (owner direction).** §2k: Baton runs without GitHub — forges, sync
  keys, pulled syncs, per-forge notifications and the `branch` course (R-BTN-92–R-BTN-97,
  R3-1253; "Baton should run equally on GitLab, Gitea or a plain shared git repository"). §2l,
  revised after two adversarial reviews the same day: Baton runs no repository code ("Baton only
  accepts and delivers state") — hooks retired, workers rank from fleet and instance views,
  claims name preferences and the accounts they bill, readings kept per instrument, a machine key
  trusted to sync and report, worker couriers, open-world claims and a passive plain git server
  (R-BTN-98–R-BTN-105). Retired: R-BTN-52, R-BTN-54, R-BTN-59, `hooks.js`, `HookRunner`, the hooks
  table, `hook-failed`, `hook-refused`, the recommendation cache, `launch-advice`, matching rule
  12, the three-phase claim, `allowed_instances`; scenarios S-BTN-29, S-BTN-35 and gates G-BTN-54,
  G-BTN-60.

- **2026-10-17 — §2m (owner direction).** The runner organizes a ticket's legs and sessions report
  to it (R-BTN-106); cloud sessions as runners (R-BTN-107); one envelope and named schemas for
  outputs and readings (R-BTN-108); station entry requirements (R-BTN-109); standard formats
  (R-BTN-110); signatures (R-BTN-111); declarative views (R-BTN-112); session links (R-BTN-113);
  check courses and the forge courier (R-BTN-114, R-BTN-115); person legs (R-BTN-116);
  registration tokens and API keys (R-BTN-117 — "requiring ssh for runner auth is not great");
  streaming over `wss://` (R-BTN-118 — "we don't need hand-rolled encryption for streaming logs");
  stopping a leg (R-BTN-119); prerequisites in one place (R-BTN-120); capability types
  (R-BTN-121); retry policies per leg (R-BTN-122); fresh context, the `epic` course and decision
  severities (R-BTN-123–R-BTN-125, after a comparison with Gas Town); a blocked edge (R-BTN-126 —
  "not a new station … simply a colored edge"); the noun-verb CLI and leg logs (R-BTN-127,
  R-BTN-128); one action registry and MCP (R-BTN-129, R-BTN-130). The specification moved from
  docs to this repository unchanged (R3-1252). The model check moved from CI to the author's
  machine (R3-1254).

- **2026-10-18 — §3b, §10.7 (owner direction).** §3b (built by B-45, revised after review gate
  rounds 1–5): a tenant is a Baton named by its origin and served only there; nothing crosses a
  tenant; many tenants later is a router (R-BTN-135); operator settings, secrets and
  administrators per tenant (R-BTN-136); a credential valid in one tenant, a runner bound to one
  origin (R-BTN-137); forge repositories named by immutable ids (R-BTN-138). §10.7 (after the
  security review, built by B-46): only pushers' writes count (R-BTN-139); code repositories as
  the owners' list and a branch-pattern grammar (R-BTN-140, R-BTN-141); bars name legs literally
  (R-BTN-142); runners run only default-branch code, scrub credentials and stop every process
  (R-BTN-143–R-BTN-145); multi-repository keys sync by opt-in (R-BTN-146); unfounded heads and
  tighten-only held posts (R-BTN-147); open-world gates (R-BTN-148); caps (R-BTN-149);
  observation takeover (R-BTN-150); bounded readings (R-BTN-151); views as data (R-BTN-152); merge
  checks from an exit status (R-BTN-153); MCP holds that only add (R-BTN-154); sign-in by a
  confirmed code, replacing one-time login links (R-BTN-155); CI-token and notification checks
  (R-BTN-156); tokens, roles and links (R-BTN-157); the App manifest, untrusted text, the local
  host and import (R-BTN-158). Owner decisions: a multi-repository key opts in, a check verdict is
  an exit status, MCP only adds a hold and stops a leg, the local host binds loopback, GitLab's
  "can push" is Developer (30).

- **2026-10-19 — §2n–§2p.** The `build-app` standard course (R-BTN-131, B-40). One primitive per
  kind of prerequisite (§2n, R-BTN-132, B-41 — the owner asked to "verify that we do not have a
  set of overlapping primitives for legacy reasons"): `blocked_by`, `operator_only` and the
  reserved `waiting_on` labels retired behind a dual-read window, fan-in moved to the leg. SSH or
  API keys at the holder's choice for administrators, owners and runners (R-BTN-159 — "use both
  ssh keys and api keys for authentication"). A leg runs in a checkout of its commit, in
  TypeScript or JavaScript with Node's own resolution (§2o, R-BTN-133, B-42). Courses are read
  from their sources and the CLI ships none (§2p, R-BTN-134, B-43 — "baton CLI should not assume
  it has the correct version of a course"). Retired: the CLI course registry, B-33's own-commit
  and byte-equal checks, `--eject stations`; S-BTN-105 and G-BTN-124 were reduced to their
  override half.

- **2026-10-20 — §2q (owner direction).** Conditions raised by any leg, typed, declared and of
  three dispositions, replacing error types (R-BTN-160); bound dynamically to handler courses whose
  tickets are files (R-BTN-161); a suspended leg that waits in its claim and then resumes with a
  restart (R-BTN-162); the debugger for unhandled conditions and core's own `baton.*` conditions
  (R-BTN-163); no notices for people (R-BTN-164); call legs with completion tables (R-BTN-165);
  choice stations settled by Baton's clock (R-BTN-166); timers (R-BTN-167); compensation and
  supersession (R-BTN-168); the standard handler courses (R-BTN-169); and a dual-read window
  (R-BTN-170). The owner's direction: delivering a question to a person is project-specific and
  must be "a course like any other"; adopt the Common Lisp and BPMN concepts "in one go". Retired:
  notices for people, personal channels, worker couriers and their pool, `remind_after`, severity
  routing, `error_types`, Baton-raised decisions (`baton:retries`, `baton:contract`,
  `baton:stalled`), `max_duration`, `max_ready_s`, `max_attempts_s`, the 72-hour stall decision,
  and hand-built spawn-and-fan-in; R-BTN-103 and R-BTN-80's notices for people. The same day the
  owner moved model checking off hosted CI entirely ("I want to run it locally") and made the
  full check weekly ("3 hours is absurdly long").

- **2026-10-20 — leg queues built (R3-1255).** `leg_queues` gained `max_queue`, the bound last
  judged, so a course file that lowers or raises a bound is a crossing like a ticket's; and
  `leg_queue_members` is keyed by ticket, each ticket counted in one queue. The queue-over payload
  names its `course`, since a leg name is unambiguous only within one.

- **2026-10-20 — this rewrite (owner direction).** The specification was rewritten "as if it were
  the only version": organized by concept with new section numbers, history moved to this file,
  and every concept no longer needed removed rather than annotated. Ids were kept; merged rules
  carry both ids in their heading (R-BTN-122 / R-BTN-23, R-BTN-76 / R-BTN-151). Changes of
  substance:
  - Baton gets no git or forge credential: its intended git writes — handler tickets of its own
    conditions and the withdrawals `baton.cancel` writes — go through an outbox that runners drain
    with the built-in leg `baton.write` (new R-BTN-171). This retires the `conditions` ticket source
    and `GET /v1/sync/choices`; a choice or timer settlement is held as an override until the
    station changes and the winning leg's run writes its marker.
  - Retries are the built-in default handler of `error` conditions; binding `error.<type>` to a
    course is an open question.
  - `baton.` replaces `baton:` in core condition names; every "listed under Needs you" is a
    `notify` condition `baton.<sub>`.
  - The handler course for warnings is `announce` (the disposition stays `notify`).
  - `select: "children"` is retired; fan-in over children is a call leg. `epic` is two call legs
    (`plan`, `replan`) with a `closed: true` completion; `baton.call-empty` is gone (a `spawned`
    end naming no children is refused).
  - The duplicate gate id G-BTN-145 for R-BTN-159 became G-BTN-155; new S-BTN-136 and G-BTN-156
    cover the outbox.
  - Retired: R-BTN-41 (to docs), R-BTN-164, R-BTN-170; transition machinery moved to
    **Migrations the implementation still carries**.

- **2026-10-20 — one evaluation per transaction built (B-49, baton#67).** baton#59's review found
  core's recount evaluating after the capability rows and again after the resource rows, so a
  ticket blocked on both whose fleet returned was logged `unblocked` and `blocked` again with a
  new `blocked_since`. R-BTN-77's lost answer now also silences a transition whose cleared rows
  include a lost one on the queued leg, whatever else cleared; S-BTN-45 gained ticket K.

- **2026-10-21 — leg logs in the owners' bucket (owner direction).** A git transcript
  repository grows without bound, since every clone carries every log, and a log cannot be deleted
  without rewriting history; a storage bucket is elastic. R-BTN-128 now has the runner write each
  `process`-mode run's masked output as create-only JSON-lines chunks, plus a closing `end.json`,
  to `<leg_log_root>/<repository>/<ticket>/<leg>/<run>-<claim>/`, where `leg_log_root` is an
  owners' `s3://` or `gs://` URI, or `file://` on the local host. Runners and readers use their own
  ambient credentials (the AWS default chain, Application Default Credentials). Baton stores only
  the run's directory: the owner's direction was "baton only needs to store the URI of a directory
  within a storage bucket (or local file path for a locally running instance)", and that it is
  "OK if logs cannot be viewed from the web app for now". `baton leg log -f` follows a running leg
  by polling for the next chunk, so the live relay through Baton (R-BTN-118: the `Stream` port,
  `/v1/ui/stream`, `/v1/runner/stream`, `/v1/stream`, the `watch`/`unwatch` rings) is retired,
  along with the `leg_logs` setting and pointer table, `leg_logs_repo`, the pointers on heartbeat,
  `advance` and `end`, and `leg-log-push-failed` (now `leg-log-write-failed`). None of it was built
  (B-9, B-23 and B-76 had not started).

- **2026-10-22 — §5.9 and §6.10: the capability ontology and choices (owner direction; B-104,
  B-105).** The owner: "credentials are capabilities: an anthropic api key is what enables a
  runner to execute an opus review", and "Baton should never store the credentials, but it needs
  to keep track of the ontology of how credentials map." Legs should require a high-level
  capability (`code-generation-llm`), while runners know which keys and harnesses they hold. The
  design went through these iterations, first in the tickets and then in this spec:
  1. **Positive Datalog over flat strings** (B-104 as filed). Each rule was a conjunction of
     capability names deriving one name. Closure ran server-side at matching, and every cycle
     was refused. The format was JSON with a documented 1:1 mapping to N3 ("let's not reinvent
     the wheel"; "JSON-with-N3-mapping sounds like a reasonable compromise").
  2. **A built-in ontology and value bindings.** The owner: "baton should come with a reasonable
     ontology built-in, any fact of which can be overridden on the repository level". Bindings
     (`coding model = claude opus 5.5`) became joining facts, and the owner's two-dimension rule —
     "capability:coding model → credential:provider offering coding model AND harness usable with
     coding model" — needed variables. The N3 mapping was promoted to the semantic reference.
  3. **ASP-Core-2 as the one language.** On standards risk the owner wanted "a uniform ontology
     language", because "complexity creeping in raises the risk that we start deviating from
     standards in ways which will prevent adoption". ASP-Core-2 covers derivation (Horn rules),
     guards (default negation) and preference (weak constraints), so N3 was demoted to an interop
     note. The runtime was split from conformance: the sync was to compile a graph and ordered
     lists, core was to run a ~50–100-line reachability and first-match evaluator, and clingo was
     to check conformance in CI.
  4. **Preferences** (B-105). The owner: prefer DeepSeek from DeepInfra during OpenCode Go's
     peak, falling back to OpenCode Go if DeepInfra is unavailable; and use Opus as the second
     reviewer "unless my Claude subscription is nearing its 5-hour limit", falling back to GLM.
     Ordered alternatives with guards were resolved at the claim and delivered as advice.
  5. **Readings as atoms, no provider vocabulary in core.** The owner: "I don't want Baton core to
     have to have hardcoded support for various model providers… A completely new model provider
     and model-choice logic implemented in a repo using baton, without any baton modifications."
     Instruments' readings, against schemas that extend a base capacity schema, became atoms that
     the guards read.

  An adversarial review of iterations 1–5 (Review record, 2026-10-22) found 36 issues, 12 of them
  blocking. Its verdict was that the direction was sound but the design was not executable: the
  fragment was never pinned down; a general join needed more than graph reachability; hysteresis
  needed state; fractions do not exist in clingo; readings belong to instances; and the safety
  boundaries (rule heads, bounds, strata, grant order, a derived route's credentials) were not
  drawn. The owner settled the four forks, and the rework wrote the result here as R-BTN-174 to
  R-BTN-177:
  - core runs a **bounded general evaluator**, about 300–400 lines, not compiled fixed shapes;
  - the language **grows only in directions ASP-Core-2 allows**, so a binding narrows by default
    negation inside the ontology and never through a preference;
  - **hysteresis reads a stored last demotion**;
  - **reading atoms come from administrators and instrument keys** unless a resource admits
    runners.

  Asked whether another Datalog extension had better TypeScript tooling, the rework found none
  that is a standard with preferences. So the conformance oracle became `clingo-wasm` in `npm
  test`, replacing a pip-installed clingo job. Rules introduced: R-BTN-174 to R-BTN-177;
  S-BTN-139 to S-BTN-154; G-BTN-159 to G-BTN-161. Amended: R-BTN-69 (a leg's `choices`), R-BTN-75,
  R-BTN-76 (`atoms_from`, a `std:` base), R-BTN-100, R-BTN-110 (`std:api-capacity@1`), R-BTN-121
  (`derived` types), R-BTN-144 (`via` and alternative credentials, `BATON_ADVICE`,
  `BATON_ROUTE`) and rule 4. The drafts' superseded ideas never entered this spec, and are
  recorded under Decisions in full: the N3 mapping, the compiled runtime and its line estimate,
  refusing every cycle, hard-coded functional bindings, guards that drop an alternative, fractional
  thresholds, and peaks read from provider tables.

  A second fresh review of the written sections (Review record, 2026-10-22, round 2) found 4
  blocking and 15 should-fix findings, and the sections were rewritten:
  - the gate stratum is made monotone by forbidding negation over anything that depends on
    `holds`, not only over `holds` itself;
  - the encoding's predicates are reserved;
  - the ontology is opt-in, through `.baton/ontology.json` naming a versioned built-in;
  - an alternative `needs` capabilities instead of naming a model and a credential, so core
    keeps R-BTN-50's boundary;
  - hysteresis is per runner;
  - the choice state and `blocked` hear only permitted sources;
  - stale derived sets are re-evaluated at a claim;
  - `via` is every holding a derivation rests on, independent of evaluation order;
  - a dead credential ends a leg through R-BTN-126;
  - the clingo assertions are corrected against clingo-wasm's actual output.

  A third fresh review (round 3) found 1 blocking and 15 should-fix findings. Most came from
  over-specification, and the fixes simplified the design rather than adding to it:
  - why-not and the credentials a derivation gives a leg now both read one **canonical proof**
    per atom. The evaluator is fully determined, so this is the instance that first produced the
    atom. It replaces a set-minimizing fixpoint and a backward walk, neither of which was well
    defined.
  - The gate bound no longer claims monotonicity of work: runtime gets twice validation's
    budget.
  - Choices are resolved at the `advance` that starts a leg, since a claim runs nothing.
  - Courses and the program are accepted in a fixed order, and a stale program cannot outlive a
    course change.
  - Program changes are rate-limited, and the alarm's budget is shared round-robin between
    repositories.
  - Field atoms come from the latest reading that carries a `detail`.

  A fourth review (round 4) raised two blockers that were design questions, and the owner
  settled both:
  - **Grants against derivation.** An agent could mark a type derived and derive a capability a
    grant withheld. The owner: "Runners can work on whatever they choose… Baton has no way to
    enforce worker activity. Deriving "vpn:corp" when a runner doesn't have it leads to
    self-sabotage… There are many other ways a runner could sabotage itself or the whole
    project." Derivation therefore stays past the grant.
  - **Credential scoping.** The design passed credentials to legs by proof and by choice, which
    contradicted R-BTN-144, since model-provider keys are kept for every leg. The owner: "Once
    the credentials are in the sandbox, an agent running in the sandbox will be able to access
    them even if the runner does not explicitly pass them to the agent. It seems
    counterproductive to build security theater for this. A better mitigation is to keep model
    provider credentials out of the runner's sandbox by using a bifrost or litellm proxy… but this
    is not baton's responsibility."

  So the ontology and choices pass no credential. Provider keys are plain `key:` labels, and the
  canonical proof serves only why-not. That removed the round's ordering and fallback findings
  with it. The other fixes:
  - course files' ontology parts and the program are accepted as one unit;
  - the evaluator's input is restricted to the program's constants;
  - guards read capabilities only through `has`;
  - a request's re-evaluations are capped;
  - the why-not walk is deduplicated;
  - `atoms_from` is judged per instance.

  After round 5 the owner stated Baton's responsibilities, and the statement was refined in
  discussion: "Baton is an advisory lock server and capability, instrumentation and message
  tracker. It does not enforce or directly verify work performed by runners, nor does it assign
  them permissions or capabilities." Pushed back on and agreed:
  - the lease stays authoritative for every worker that uses Baton;
  - grants and roles are access control over Baton's own state, not permission over the work;
  - adoption, not each worker's obedience, is the optional part.

  The owner added three points:
  - "human-operator is a self-proclaimed capability of a runner. Baton can't verify a runner is
    actually human-operated";
  - "gates protect the lock, not the work";
  - advice may lag but must be bounded: "post-sync the advice is expected to be up-to-date
    considering state the sync transferred (same for instrument readings, etc)". This became
    read-your-writes for each runner, and one alarm cycle for fleet-wide views.

  These are recorded in the resident context (`product.mdx`, values 12, `architecture.mdx`).
  The spec then carried them out:
  - `human-operator` is a runner's statement that grants admit, and rule 6 is retired;
  - R-BTN-45 says gates protect the lock;
  - the freshness bound became evaluation in the write's transaction, plus the reader's read
    after a program change, and an **alarm cycle** is defined.

  A review on Fable 5.1 (round 6) showed most of round 5 dissolving under the advisory model, and
  the owner settled the one design change it proposed: **derived types move from course files
  into `ontology.json`** ("move it as recommended"). The rewrite also:
  - evaluates derived sets with the write that changes them;
  - deletes §11.1's refusal of a heartbeat declaring an ungranted capability;
  - deletes `ontology_proofs`, computing why-not on read;
  - drops R-BTN-126's proof and choice checks;
  - lets advice carry a ranked list the leg falls through;
  - bounds the fixed predicates at acceptance, which was round 5's blocker;
  - caps `choices` per leg, gives `BATON_ROUTE` limits, and moves the refinement check to the
    CLI.

  Round 7 (Fable 5.1) found the seams of §6.11 and one blocker, which led to four owner
  decisions:
  - route choices are attached by the repository's own course entries, so a sourced standard
    course runs unchanged;
  - the advice concept is renamed "route choice", apart from R-BTN-166's choice stations;
  - the 5-minute window is dropped;
  - derived atoms are no longer checked against courses' `values`.

  The rewrite also:
  - makes sets current by an input digest, so a grant change evaluates nothing itself;
  - stores a crossed evaluation as `limited`;
  - fences seats through a pending reap;
  - lets `prefer` candidates carry their own bills;
  - makes `host` and `service` instances usable and billable.

- **2026-10-22 — §6.11: seats (owner direction; B-106).** The owner asked how a leg can say it
  needs "a singleton within the runner's VM", such as a Chrome MCP session one agent can use at
  a time, or a machine reachable over RDP by "a single client at a time". The owner: "specific
  capabilities used by the leg about to be completed should travel with the claim request: the
  runner in the vm is authoritative about this… if they make the claim first, the later claim
  can fail". Baton had the vocabulary, but billing was only a count: S-BTN-21 accepted a claim
  past `max_concurrent`.

  R-BTN-178 makes a bill a seat:
  - capacity per resource, which an `account` instance may override;
  - a `host` scope, so every runner on a VM names the same instance with no administrator step;
  - rule 11 (`instance-busy`), which is never a failed attempt;
  - seats held per leg rather than per claim. This was argued in discussion: a claim may run
    several legs and only one may need the device;
  - release at every end and reap;
  - recommendations that skip full instances.

  S-BTN-21 was rewritten and G-BTN-162 added. The 2026-10-14/16 rejection of reservations now
  names future capacity: a seat a running leg holds is a fact the runner states, not a forecast.

- **2026-10-31 — §3.4, §5.2, §5.8, §6.1, §6.8: the run-tests gate and the owner round (owner
  direction; B-110).** The owner, 2026-10-24: "I would like both the implement and fix legs to be
  followed by a run – test leg, which execute an NPM script to run deterministic tests and
  linting" and "I would like the course to explicitly specify that the third round of reviews
  should trigger a human in the loop request if they continue to find blockers." `create-pr`
  gained `run-tests` — a self-loop at `pr-open` and `fixed`, `max_runs` 30 (and `fix` 30 beside
  it, the review rounds staying at 3) — whose stub runs **no agent**: it executes `npm run
  <test_script>` (the course file's new field, default `test`) itself, bounded
  (`RUN_TESTS_TIMEOUT_MS`) and non-interactive as B-94 bounds git; green advances to `review`,
  red routes to `fix` — never back to `implement` — so no review round starts on red checks. The
  gate's state is the marker its close commits on the branch (`Baton-Tests: green|red`, a red
  marker naming the failing script's last lines; a marker commit changes no tree, so it is never
  a push and a content commit re-opens the gate), read by the fact adapter from the commits it
  already reads — git, so a plain-git repository (R3-1265) runs the gate identically with `gh`
  nowhere in sight. The loop's runs are counted from Baton's traversal record alone (§4's rule
  of the same day: "Baton's traversal record counts"), never from a forge. And the third round's
  blockers became the owner's: `adjudicate` queues `waiting` on the owner — no agent reproduces
  anything, the third pair of eyes is the person's — with the decision the sync posts carrying
  *"3 failed reviews — manual review or start a 4th round?"* to Needs you, until the owner
  answers `Baton-Adjudicated: merge|owner|round` as a trailer on a commit pushed to the branch
  (`merge` → merge ready; `owner` → parked; `round` → exactly one more review round, its run
  budget granted by §6.8's owner-granted runs, added for the purpose: `{runs: {leg, add}}` on
  the override surface, read at the advance that starts the leg). The forge-comment spelling of
  the adjudication (`<!-- baton:adjudicated merge|owner -->`) became one reader beside the
  trailer, not the record. R-BTN-120's `why` table gained nothing: the gate's waits are
  readiness, not blocks. S-BTN-43 gained the gate and the owner round; the model's course is
  docs' own `roadmap-pr`, untouched by this change.

- **2026-11-03 — review round one of PR #161 (B-110): §3.4, §5.8, §6.8, §11, §15** (two fresh
  reviewers, nineteen merged findings). Blocking, found by both: the gate ran and pushed in the
  runner's home checkout, not on the PR's head; a marker or an adjudication answer counted from
  any commit's trailers, so a fix agent could skip the gate or answer the owner's question; no
  surface sent the round's run grant; the decision carried no question. The owner ruled on
  three, 2026-11-03:
  - "Revert, re-pin after merge": the sync workflow's CLI pin and `.baton/baton.json`'s source,
    with the committed stubs regenerated at the moved pin, went back to main's values.
  - "Through Baton, not git": the owner's answer goes through Baton's authenticated owner
    surface, and a `Baton-Tests` marker counts only as an empty-tree commit carrying the nonce
    Baton issued to that run-tests claim, verified against Baton's record; commit trailers are a
    record only, never the authority.
  - "The answer carries the grant": an authenticated `round` answer itself grants exactly one
    more `review` run, with no separate grant step.

  Fixed, amending the rules in place:
  - **The gate runs on the PR's head.** The stub finds the ticket's one home PR branch by the
    branch patterns, fetches it, runs the script in a scratch worktree and makes the marker with
    `git commit-tree` on the tested head (`Baton-Tested`); the close only pushes it, never
    forced. Failures are told apart (a timeout or overflow red and named; npm that cannot start,
    or a kill the bound did not send, no verdict), the red body names the script, and the lease
    arithmetic is the close's one push (the run is the leg's own process).
  - **A marker is a record.** It counts only as an empty-tree commit on the head it names whose
    sha is the evidence Baton recorded for that claim's run-tests leg, read by the sync with its
    observation (`legs`); the gate's state is read by commit order, and a content commit carrying
    the trailers is a push. The `Baton-Adjudicated` trailer and, for `create-pr`, the
    adjudication comment line answer nothing.
  - **The owner answers through Baton.** The sync posts `review-rounds-<n>` with the question,
    the PR and the options; the owner's key answers on the ticket's owner route, which records
    the answer, applies the option's grant (each leg its own key) and hands the answer back in
    the observation (`answers`). The override route lost `runs`. The review stub suspends at
    `adjudicate` on a last round asking for changes rather than spend a fix.
  - **A gate that cannot reach the change asks the owner** (`run-tests-unreachable`, `skip`)
    rather than loop, for a ticket whose PRs are in other repositories or several at home.
  - The plain-git reading (`commitsOf`) now reads a fact with no commits from the checkout's own
    git. `fix`'s instructions gained the red-gate entry; `adjudicate`'s give the owner's command.
    R-BTN-131's PR-courses bullet and `docs/standard-courses.mdx` no longer give `create-pr` a
    comment-line adjudication, the table's `review` leaves `reviewed` too, and the retired marker
    courses' bullet the main merge kept is gone.

  Argued, not changed: the gate's routing reads git's markers, verified against Baton's record,
  not the traversal record's own placement, which waits on B-120 (the PR's Deviations). Open for
  the owner: R-BTN-116's person leg is the specification's one way to ask a person, and person
  legs are not built (B-161), so the owner's question rides the built posted-decision route.
  The owner then ruled on the three questions the fixes left open: a posted decision's question is
  one line of at most 200 characters ("Allow one short line", the one prose R-BTN-33 admits); the
  owner's answer waits for person legs ("Wait for B-161", so B-110 holds until B-161 lands, and the
  owner-resolve answer is interim on its branch only); and the owner may waive an unreachable gate
  ("Keep skip").

- **2026-10-29 — the standard courses serve the simpler end (owner direction).** The owner:
  "baton is a general tool designed to scale from single-user naive setups where security is an
  afterthought and automation and lock management is the primary concern to something like our
  software factory which has a specific threat model and real security guarantees which heavily
  influence its architecture and the courses it uses. We should put all the immediately run
  security and quality assurance work into fieldhouse and fieldhouse specific baton courses while
  baton should ship courses that don't rely on fieldhouse's specific architecture, and thus are
  simpler / aimed at less sophisticated users." R-BTN-131 gained the scope; §12.8's "the standard
  courses … under `protected` follow (a)" became the runner's harness mode (B-141), with the
  courses the deployment's (Fieldhouse FLDH-41); `docs/context/product.mdx` gained *From one
  machine to a factory*. §12.8's mechanisms stay in core; only the courses that use them move. The
  owner, on that reading: "this is perfect, your interpretation is correct."

- **2026-10-27 to 2026-10-28 — §12.8: the core guarantee (owner direction; B-124, B-127, B-130,
  B-136, B-137, B-139, B-140).** The owner kept push access to a home as the perimeter of a
  fleet, but asked for an explicit security model (`docs/security-model.mdx`) and an adversarial
  review of it, which found 21 problems, five critical: a push to `baton` deploys the server;
  docs held a repository secret with Administration write; every owner gate was passable by the
  owner's agent sessions; any runner key could post the board, so client-side checks were the
  attacker's; the CLI ran from a pushed checkout. Then it was found that `baton repo init` copies a
  sourced course's leg scripts into the home and runners run those copies, so the source pin bound
  nothing (B-139). The owner rejected verifying signatures on pushes that had already landed
  ("counterintuitive to how most software engineers reason about code") and a git proxy (an
  operational burden for getting started with Fieldhouse), and asked for "a protected main
  branch … a dedicated runner type, which runs only deterministic code … taking the merge approval
  logic out of GitHub and placing it into Baton", customisable per course. On courses: "As an
  initial step and before human in the loop support is built out, I think it makes sense to
  require these changes to be done outside of Baton." On tickets: "I would like to be able to
  create tickets in Baton the same way code can be created, but in this case a human approval is
  necessary." On surfaces: "I want the invoker's credentials (runner, repo owner, baton admin) to
  make the difference in which operations are available, not the channel." Rules introduced:
  R-BTN-180–R-BTN-187. The §12 summary gained three bullets; §12.1 the trusted runner and the
  owner's agent; §6.1 the attestation prerequisite; §13 the `attestations` table; §14 its route. The owner
  noted that "approvals come from Baton's records" means "baton must track a new type of state,
  which is human approval"; reading it, R-BTN-116's person leg, answered in git by "whoever can
  push", would have let a runner write its own human approval, so approvals became Baton records (now R-BTN-181's attestations): both kinds of
  approval Baton records bound to one commit, the human's signed by a human-only key. The owner then
  generalised it: "I don't think merge is the only scenario where this trust issue comes up …
  A binary go, no go on merges is not going to be enough … We could use this same type registry
  to record custom trusted state … And these bits of state may be used as a gate for sensitive
  course legs", with trusted services and Baton itself as writers, "attestation" as the name, and
  "Attestation can be modeled as a type of prerequisite for a leg." R-BTN-181 (attestations) and
  R-BTN-182 (trusted runners) replace the approvals rule. A third fresh review found the headline
  still did not hold (R1–R20, below); the owner then agreed to commits signed by runners' Baton
  keys, independence by trust domain, two forge identities, and stating plainly that a change
  persuading both reviewers' models lands, with two reviewers from different model families. A
  fourth review found the guarantee still failed (F1–F17): a writer's code ran in its reviewers'
  domains. The owner: signed authorship "might be a very strong addition for Fieldhouse, but I
  don't think this should be universally required for all users of the baton", so it became the
  opt-in `authorship: signed`, and §12.8 states each mode's guarantee separately; and, of "a domain
  that runs a branch's code is a writer, with reviewers never executing branch code and Baton keys
  moved to a host-side signer": "Yes, this makes sense to me." Values 12 and the architecture page
  gained the opt-in exception; R-BTN-35, -161, -165, -171 and -173 their notes. Then, on R-BTN-185: "I'm not
  sure the baton spec should require hardware keys, this sounds more like a fieldhouse
  hardening"; hardware backing became the deployment policy `human_key: hardware`, which
  Fieldhouse's R-FH-3 requires. Then: "a
  runner branch working on a specific ticket should be able to update its own ticket … to
  document the ticket's progression. And the ticket file is the right place to do this. It is
  easy to check that a runner authored branch is only modifying its own ticket file at merge
  time." R-BTN-184 allows append-only progress after the own ticket's `## Status` heading; the
  brief and frontmatter stay human-approved, since a brief reads as the owner's instruction.

- **2026-10-30 — §7.8, R-BTN-115, R-BTN-181: one outbox, and attestations that cover readings
  (owner direction).** The owner, to make Baton easier to onboard: "I think the outbox and the
  courier messages are essentially the same thing. And in the opposite direction, human
  attestation and instrument readings can also be generalized into a single thing, which differs
  only by the participant signing the attestation."
  - **One outbox.** The outbox (R-BTN-171) and `forge-check` notices (R-BTN-115) were the same
    mechanism twice: an effect Baton holds no credential for, claimed under a lease, applied once
    by its id, confirmed by reading it back, and late after a window. R-BTN-171 now holds every
    such effect as an outbox entry with a `kind` (`handler`, `withdraw`, `answer`,
    `forge-check`), whose order, confirmation and late window are columns of the kind; every
    entry is signed as notices were. Couriers, keys of their own registered with `--delivers git`
    or `forge-check`, deliver it through `/v1/courier/entries`. Retired with it: the built-in leg
    `baton.write`, `runner start --outbox`, the claim response's `outbox` list and the end's
    `written`, the `notices` table, `/v1/courier/notices/*` and `baton.forge-check-late` (now
    `baton.outbox-late` with `kind: forge-check`). States are `queued`, `claimed`, `delivered`,
    `skipped`, `confirmed` and `dropped` for every kind (`written` and `landed` before, `sent` for
    notices). A forge-refused push now holds the ticket `outbox-refused` instead of ending a
    runner's claim. `baton.cancel` no longer drains the `withdraw` entry: Baton queues it when
    the cancel ends. `runner:baton-legs` is declared by every runner that implements
    `baton.cancel`.
  - **Readings are attestations.** Asked whether a gate on a reading should be the course's to
    decide, the owner: "Why not leave this up to the course to decide what the gate should be for
    the leg? It could actually depend on a reading if we want (eg: account funds)." An attestation
    (R-BTN-181) is now about work or about a resource instance; a reading is the second (R-BTN-76).
    A requirement chooses `binds: gate | advice` and `missing: block | allow`, so a `resource`
    block gates where its requirement says so (R-BTN-75); `where` gained `gte` and `lte` and the
    block `failed-where`. Rule 1 refuses a `resource` or `attestation` row that binds as a gate,
    `ticket_blocks` gained `binds`, and `attestation` joined R-BTN-75's list of block kinds, from
    which it had been missing. Readings may be unsigned, and an unsigned one never counts toward a
    trusted leg.
  - **Writers in the course.** Told that writer classes had to stay out of git because a pushed
    course could accept a runner's own statement, the owner: "no because of branch protection, the
    changes would live on a branch that is never merged into main". Under `protected` a course
    file is a control path that lands only by a human (R-BTN-184); under `cooperative` gates bind
    cooperating runners only (R-BTN-46). So a requirement's `writers` is in the course file, and
    the `attestation_policies` owner setting is retired; the trusted runner still pins the keys
    it acts on (R-BTN-182).
  - **Who delivers is a policy.** The first draft fixed that runner keys never deliver and that
    a `git` courier runs as a trusted runner under `protected`. The owner: "I agree with the
    security content, but I want these decisions to be an explicit policy, stored by baton per
    repo which the repo owner can modify. The protected / cooperative dichotomy is too
    simplistic." R-BTN-171 gained the owner setting `outbox_policy`, with one entry per delivery
    class (`git`, `forge-check`). Each entry names its `deliverers` (`courier`, `runner`,
    `trusted-runner`), its `trust` (`any` or `trusted`) and a `min_release`. The default admits
    dedicated couriers only. Loosening the policy is a loosening change (R-BTN-186). R-BTN-180's
    guarantee for Baton's git writes now holds only while the `git` policy is at least
    `courier`/`trusted-runner`, `trust: trusted` and a templating `min_release`; anything looser
    is the repository's stated exception.
  - **Policy, not modes (R-BTN-188, R-BTN-189).** The owner, on that setting: "Outbox-policy is
    the wrong level of abstraction. We need a repo-level policy not just for the outbox, but also
    for all the other protected vs cooperative mode differences. These modes shouldn't be
    hardcoded into baton … Baton cannot assume all customization fits into predefined modes", and:
    "Fieldhouse and baton's most important interface is the baton policy enforcing fieldhouse's
    security guarantees." Then, deciding the open points:
    - deployment duties Baton cannot observe ("reviewers run no branch code", "reset a VM after
      it ran branch code") "don't have a place in baton per repo policy, therefore must live
      somewhere else";
    - `owner` and `human` are the only approver levels;
    - one versioned document with an append-only change log, trusted runners pinning the hash of
      the sections they enforce;
    - folded into this PR, with an adversarial review once drafted;
    - guarantee names beyond core Baton are defined in the Fieldhouse repository;
    - Baton enforces consumer floors.

    The result: R-BTN-188 holds every rule about authority and trust as a knob of one versioned
    policy document per repository, each knob with an order from strict to loose. The knobs cover
    approvers, the minimum `human_key`, grant defaults, the writers admitted to each ref class,
    protected and control paths, ticket approval, merge criteria, authorship, created tickets,
    outbox delivery, board posts, answers, and whose attestations and readings count.
    `cooperative`, `protected` and `protected-signed` are presets; no rule reads one. R-BTN-189
    defines nine core guarantees as conditions over the policy, floors that refuse any change
    breaking a guarantee they name, and a signed read, `--require` on runners and section pins on
    trusted runners. R-BTN-180 keeps trust levels and forge protection, read from the policy.
    R-BTN-183's merge criteria become `merge.*`. R-BTN-185's human gate becomes any action whose
    approver is `human`. Retired settings: `landing`, `authorship`, `protected_paths`,
    `machine_sync` and the draft's `outbox_policy`. Whose attestations count moved from the course
    file back into Baton (the policy's `attestations` and `readings`), since `paths.control` can
    now leave course files agent-writable. B-145 builds it.
  - **The first adversarial review of the policy** (two fresh reviewers, a security attack and a
    consistency pass) found that the draft's `protected` preset guaranteed less than the old mode.
    Fixed in the same PR:
    - **Looser.** A change that swaps one member for another was neither looser nor tighter, so
      it slipped through. Looser is now "admits anything the old value did not"; removing a
      protected pattern, and any incomparable value, are loosenings.
    - **Guarantees include what they rest on.** `tickets-approved`, `control-paths-human`,
      `independent-review` and `signed-authorship` now include `no-runner-lands`.
      `tickets-approved` and `independent-review` pin their types' writers. `no-runner-lands`
      covers `refs.other` and `merge.trusted`. Every guarantee is stated to hold against an
      injected owner's agent only together with `human-gates`.
    - **Deliverers.** `no-runner-lands` contradicted courier delivery to the default branch, so
      under it only trusted runners deliver git kinds. Couriers gained a trust level and trust
      domain. `min_release` is declared honesty, not a control.
    - **Tightening `approvers.trust`** now leaves cleared grants `untrusted`, not at the default.
      Only an owner key may do it, and null trust domains never count as distinct.
    - **Lock-outs.** A `human` approver, `human_key: hardware` or a `remove_by: human` floor now
      needs an owner's `human_only` key. Administrators meet a repository's `human` approvers
      with a `human_only` key, replacing the instance-wide rule.
    - **Signed reads** carry the repository, the tenant and a 10-minute `valid_until`, under the
      `baton-policy@1` signing namespace. Runners refetch on `guarantees_hash` too, so forge
      drift is seen.
    - **Protection reports.** Only trusted runners' reports feed `no-runner-lands`.
    - **Pins.** Trusted runners pin the whole policy and its floors.
    - **Readings** count per repository, through its `readings` entry. A gate under
      `signed: true` counts only signed readings, which the reading routes now carry.
    - **Re-checks.** Writer rules are checked again at every course snapshot, and a trusted leg
      may not take `missing: allow`.
    - **Export.** Policy versions and floors are exported, and an import never falls back to a
      preset.
    - **Declarations.** `released:policy` is declared, the presets got full value columns, and
      `tickets.created: proposed` now covers every outbox git kind.
    - **Stale references** in §13.6, S-BTN-123, the security-model page, the vocabulary, B-67,
      B-140 and B-145 are fixed.
  - **The second adversarial review** found that most round-one fixes held, the definition of
    "looser" and the lock-out check among them, but four holes remained. Fixed in the same PR:
    - **Control paths.** `no-runner-lands` did not constrain `paths.control`, so a runner's
      workflow change landed under the trusted runner's credentials. It now requires control
      paths a runner cannot land, proposed tickets, and `board-from-trusted` includes it.
    - **Repository code in delivery.** The trusted runner delivered through the repository's
      `.baton/tickets.mjs`. It now writes only from the CLI's templates and refuses an ejected
      source.
    - **Proposals that could never land.** Proposed tickets had no way to merge. A proposal now
      lands by a proposal merge, with one `std:approval@1` and no reviews.
    - **The protection credential.** The credential that reads GitHub's `bypass_actors` can
      rewrite the rulesets. It now belongs to a separate protection checker, never a workflow
      and never the merge runner.
    - **Smaller fixes:**
      - `refs/baton/*`, which GitHub rulesets cannot restrict, is outside every guarantee.
      - Runners pin the tenant signing key and check the tenant, and the read carries
        `floors_hash`.
      - Floors are judged on policy conditions alone, so a lapsed report never deadlocks a
        change, and the checker keeps checking while others stop.
      - A delegated key changes no policy, and an owner may restore the version its own
        tightening replaced within 24 hours.
      - Absent `attestations` and `readings` entries admit nothing, `readings` gains a `*`
        entry, and instruments leave `approvers.members`.
      - The first human-only key comes from `BATON_HUMAN_KEYS`, later ones from
        `/v1/human-keys`, and the last key a `human` approver needs cannot be revoked.
      - `trust_set_by`; unmarked grants are `untrusted` while `approvers.trust` is `human`;
        tightening onto a violation is refused.
      - Baton refuses a policy whose writes could never land.
    - S-BTN-191 and G-BTN-165 test the new rules.
  - **Two owner corrections, 2026-10-31.**
    - **No runner-side enforcement.** The owner: "untrusted runners execute within the sandpit
      virtual machine along with generated code, and as a result cannot be trusted to maintain
      the guarantees they promise to." `--require` is gone. While a floored guarantee is broken,
      Baton itself refuses every claim and advance on the repository (rule `policy`,
      `policy-broken`) and releases running claims (`released:policy`). The signed read serves
      trusted runners and audits only.
    - **One approver for every change.** The owner: "it seems simpler just to specify who may
      change the policy without making any distinction between whether the new values tighten or
      loosen the given setting." Gone: the strict-to-loose order, the definition of "looser",
      `approvers.loosen` (now `approvers.policy`, governing every change to the policy and its
      floors) and the owner's 24-hour restore. A delegated key is never an approver. Floors still
      refuse any change that breaks a guarantee they name.
    - **Approver lists.** The owner: "How about the list of approvers who may update policy is
      itself a policy configuration item?" Each `approvers.*` knob is now a list of `owner`,
      `human` and `key:<fingerprint>` entries. A change to a list is authorised by
      `approvers.policy` as it stands before the change. Baton refuses a list no live credential
      can satisfy, and refuses a revocation that would leave one. `human-gates` holds when every
      list is human-only. S-BTN-192 tests it.
  - **The third adversarial review** found that rounds one and two held. What remained were small,
    local defects. Fixed in the same PR:
    - **Approvers scoped to the repository.** `human` and `key:` match only owners of the
      repository, so a human-only key minted elsewhere carries no authority there.
      `/v1/human-keys` no longer makes owners. Owner removal and administrator revocation are
      refused when they would leave a list unsatisfiable (`unsatisfiable-approvers`).
      `BATON_HUMAN_KEYS` is the stated break-glass.
    - **The floor stop reaches every repository.** It covers every repository a ticket reaches,
      not only its home, and code-repository consents became an `approvers.members` action.
    - **Floor removal** needs a credential satisfying both `remove_by` and `approvers.policy`.
    - **Declarations completed.** The §14 rows carry every field the signed read binds. Each
      guarantee states its promise.
    - **Readings.** The `readings` row is repaired, and the `protected` preset no longer drops
      runner readings everywhere.
    - **Renames.** The new rule and release reason are now `floor` (`floor-broken`,
      `released:floor`), apart from rule 8's `policy`.
    - **Single approver for trust.** Trust attributes leave R-BTN-186's list for
      `approvers.trust`.
    - **Wording.** An outbox `failed` mark is declared as a mark, not a state. Stale wording is
      fixed in S-BTN-136, S-BTN-191, G-BTN-156, R-BTN-185, the decisions, the security-model page,
      B-64 and B-145.

- **2026-10-31 — R-BTN-190: leg state on a per-ticket side branch (owner direction).** Plain git
  repositories with no forge carry leg-to-leg state, such as review findings, as files. B-101 put
  them on the PR branch, deleted before the squash. The owner asked for a directory convention so a
  check could verify the deletion. The first draft reserved `.baton-legs/` on the work branch,
  outside the `.baton/` control directory, and had the merge runner strip it ("Strip as you
  recommended. `.baton-legs/` is fine").

  Two adversarial review rounds found that review commits after the review move the attested
  head. The draft's fix let attestations bind the tree without `.baton-legs`, and that rested on a
  leg's own claim that a commit was leg state only, which nothing trusted could check. Every repair
  needed a trusted verifier of each such commit, plus a protected landing ref for human merges.

  The owner then chose a side branch: "per-ticket side branch is fine". R-BTN-190 now says:
  - leg state lives on the ticket's work branch name plus `--legs`, inside `branch_pattern`,
    and nothing merges that branch;
  - its layout is `.baton-legs/<ticket>/<leg>/<claim nonce>/…`, with plain files and no names of
    harness configuration;
  - it is never checked out, and is read through `git cat-file` as quoted data;
  - counted reviews read none of it;
  - a work branch carrying an entry that folds to `.baton-legs` is refused at merge;
  - the branch is deleted when the ticket closes;
  - detection on the default branch is closed only by the protection checker's reading where one
    exists.

  The work-tree, leg-state-commit, strip and landing-ref text of the first draft never merged.

  The owner then narrowed it: "this is very unidiomatic for forges so we should only do this for
  plain git (make it a policy setting)". The new knob `leg_state` takes `forge` (the PR
  conversation, R-BTN-131) or `branch` (the side branch). Unset, it means `forge` on GitHub,
  GitLab and Gitea and `branch` where `forge` is `git`. `forge` is refused on a `git` repository.
  The work-branch refusal and the detection hold under either value.

  The owner then asked for a template: "There should be a plain git policy template." The
  `plain-git` preset is the `cooperative` column without what a repository with no forge cannot
  use: `leg_state: branch`, `inputs.board` without `ci-identity`, and no `forge-check`
  deliverers. It is a new `git` repository's default. `protected` and `protected-signed` applied to
  a `git` repository write the same three values, and Baton refuses the forge-only values there.

  **The final review round** found the side branch named inside `branch_pattern`. Every reader of
  that pattern would treat it as a work branch, the foreign-commit rule would reset it, and its
  name could collide with another ticket's branch. It also found that the layout regex rejected
  its own required path. Fixed in the same PR:
  - **A reserved namespace.** The branch moved to `baton-legs/<ticket id>`, an orphan history no
    `branch_pattern` may match, governed by a new `refs.legs` class.
  - **Not a write.** A push to it reports no range, triggers no foreign-commit reset, and makes no
    writer.
  - **The grammar** applies below `.baton-legs/<ticket id>/` only.
  - **Readers.** Adjudication joins the counted reviews in reading none of it.
  - **The runner's and the deployment's parts** are stated separately.
  - **Verdicts.** The `branch` course writes no verdict commits under `inputs.answers:
    attestation`.
  - **Folding** covers any segment at any depth.
  - **Detection's detail** lists only existing ticket ids.
  - **Declared fields:** `leg_state` on the claim response, `legs` in the checker's report, and
    `legs_landed` on the board post.

- **2026-10-31 — §5 R-BTN-69, R-BTN-131, §6 R-BTN-171, §9 end reasons, §12.8 R-BTN-180,
  R-BTN-190, §15 S-BTN-194 (owner direction): the standard courses under a protected default
  branch.** A design session on Fieldhouse's courses found that the marker courses (`bug-report`,
  `draft-ticket`, `decision`, `build-app`, `spec-to-tickets`) and `create-spec`'s interactive
  legs push the default branch at every close, which `no-runner-lands` forbids. R-BTN-180's
  proposal route covered only what a runner's action creates, and B-130's item 4 ("No course
  writes main directly") had been superseded without it. The owner: "This seems like a pretty
  serious issue. Please address this now."
  - **The route.** Under a protected default branch, machine state is Baton's course history, each
    leg's record goes on the leg-state branch, and each output a person must accept is one
    proposal: a `std:proposal@1` output, a new `propose` outbox kind that copies its blobs unparsed,
    and the proposal merge. `spec-to-tickets`' children are one proposal, and a `build-app` stage's
    approval is its proposal's.
  - **The policy chooses.** Where `refs.default_branch` admits `runner`, nothing changes and no
    approval is added.
  - **Early refusal.** A course declares `records` (`default-branch` or `policy`) and its
    proposal paths (`proposes`). Baton refuses a policy or registry that pairs a protected default
    branch with a `default-branch` course (`unlandable-course`). A protection refusal at a close
    ends `released:cannot-finish:policy` and raises `baton.unlandable`, and is never retried.
  - **Leg state** gains a second kind, the protected route's records and proposed files, held on
    the leg-state branch whatever `leg_state` says.

  Built by B-149.
  **Review, round one** (two fresh reviewers, the diff and the corpus only), found the route
  incomplete: station functions could not read course history (R-BTN-39 said "from git alone"),
  a proposal merge skipped R-BTN-183's path checks, so an approved proposal could land a control
  path, a course's last leg reached its end before its proposal landed, while closing the ticket
  deleted the blobs its copy needed, and several legs' writes, ticket-id allocation, rejection and
  `build-app`'s refine-then-approve had no rule. The first finding was a symptom of the next
  entry's unpropagated reversal, which is made first; the protected route is then reworked on it.

- **2026-10-31 — §2e R-BTN-35, R-BTN-39, §4 R-BTN-1, R-BTN-70, R-BTN-74, R-BTN-81, R-BTN-85,
  §4.3, §4.4, §5 R-BTN-63, R-BTN-69, R-BTN-71, R-BTN-83, R-BTN-131, §9 R-BTN-10, §13, §14,
  §15 S-BTN-18, S-BTN-34, S-BTN-47, G-BTN-59, G-BTN-73, §16 (owner direction): Baton is the
  one authority on a ticket's course history.** The owner's ruling of 2026-10-26 (B-120: "Git is
  authorative in everything *except* the ticket's course history") had reached values,
  architecture and Fieldhouse's decisions on 2026-10-28, but not the spec, which still replayed
  positions from git. The owner, 2026-10-31: Baton is the sole authority on ticket history;
  tickets in git may get per-leg amendments, but git need not hold the full history. On the
  owner's command to set a position, `adopt`: "this is a useful fallback if baton is down". The
  owner chose, the same day:
  - **git facts move a ticket only on declared legs** (person legs, `arrives: facts`), by an
    edge from Baton's station, over no fact ever moving one;
  - **the sync reads Baton's positions** in its observation, over station functions computing
    readiness for every station;
  - **regression detection retired** (`regressed_since`, `git.regressed`, `baton.regressed`,
    path-extension checks, the subs `position-replaced`, `route-overridden`, `regressed`,
    `off-graph` for paths and `path-rewritten`, and the `marker` and `inferred` next sources),
    a disagreement being `position-disagrees`, which the owner settles with adopt or a route,
    over keeping it as advice;
  - **confirmation by evidence**: an end's position stands at once, and the end is confirmed by
    the first snapshot after it that shows its named evidence, over dropping confirmation.

  The marker courses' closes (B-100) and `create-spec`'s interactive closes write no machine
  state. `baton repo migrate-markers` stays as the one-time transition it was. Built by B-120,
  rewritten as its build ticket. Review: pending.

- **2026-10-31 — §12.8 R-BTN-191 (new), R-BTN-181, R-BTN-187, R-BTN-188, §4.4, R-BTN-10,
  R-BTN-39, R-BTN-46, R-BTN-70, R-BTN-82, R-BTN-116, R-BTN-171, R-BTN-190, §15 S-BTN-187,
  S-BTN-193, S-BTN-195 (owner direction): one inbound path.** The 2026-10-30 unification had
  made readings attestations, but answers stayed git's by a separate knob and a courier's report
  was only a state change. Asked whether the sync could be an instrument's reading of the
  repository's state, then shown the answer (its facts yes, its ticket and course registries
  no), the owner: "yes, please!" Every statement Baton receives about the work is now an
  attestation, the writers `sync` and `courier` joining R-BTN-181's. The sync's readiness,
  arrivals, implied stations, outputs, markers and evidence are `std:git.*` attestations in the
  board post, accepted with it so no judgement mixes two runs; a person's answer is always a
  `std:decision@1`; a courier's delivery a `std:effect@1`. The board post keeps the ticket and
  course registries, with bars, decisions and `not_before` on each ticket. `inputs.answers` is
  retired: whether the sync's attestations count is an `attestations` entry. Built by B-120 (B-151, filed for it, was folded into B-120 in review round one).
  Review: pending.
- **2026-10-31 — §12.8 R-BTN-188, R-BTN-189, §15 S-BTN-183 (owner direction):
  `independent-review` without a model-family requirement.** The owner, moving the reference
  factory to one model for writing and reviewing: "I feel like having a stronger model generate
  and review code is the better trade-off in most cases", a hostile or compromised model being
  out of Fieldhouse's scope. `independent-review` now requires two reviews from trust domains
  other than the writers' and each other's; `merge.reviews.distinct` may still add
  `model_family`, and `protected`'s value is `{count: 2, distinct: [trust_domain]}`.

- **2026-11-01 — R-BTN-191, R-BTN-83, R-BTN-39, R-BTN-94, R-BTN-171, R-BTN-91, R-BTN-55,
  R-BTN-136, R-BTN-188, §12.7, G-BTN-83, S-BTN-195 (owner direction): four nouns at the
  boundary.** The owner asked whether every input could be an attestation and every outbound
  request a courier message, "to greatly simplify the core mechanics … for somebody not yet
  familiar with its concepts". Shown that commands (requests to change Baton's own state) and
  replies are neither, and the two places the spec did not yet fit: "Yes, add the model and make
  both changes."
  - **The model**, in `docs/context/architecture.mdx` and the vocabulary: Baton learns through
    attestations, is asked through commands, acts through couriers and answers in replies.
  - **A runner's report is an attestation.** An `advance` or end is a command carrying the
    holder's `std:arrival@1`, the same type as the sync's fact arrival (renamed from
    `std:git.arrival@1`), differing only in writer.
  - **Dispatch is an outbox kind.** A want queues a `dispatch` entry; a dispatch courier, rung on
    `GET /v1/courier/push`, delivers it; the GitHub App's key and the forge trigger tokens leave
    Baton, which now holds no credential that acts outside it. Retired from R-BTN-171: "The
    deployment's dispatch credentials (R-BTN-94) only start workflows; a forge that cannot scope
    one below write (a Gitea bot token) is a stated exposure of the deployment, held as a Worker
    secret and never in the database." Built by B-120 (the arrival) and B-152 (dispatch).
    Review: pending.

- **2026-11-01 — review round one of PR #150's parts 1–3 and 5** (two fresh reviewers, the diff,
  the corpus and `spec:impact`'s lists, part 4 out of scope). Blocking, found by both: an export
  lost every position and run count, since git could no longer rebuild them; confirmation by
  evidence could not be built (the sync was never told what to look for); `protected` no longer
  held `board-from-trusted` once `inputs.answers` was retired, and the condition was per leg in a
  policy keyed per type. Fixed:
  - **Export:** `ticket_stations`, the position history and `claim_legs` are owner state (R-BTN-88).
  - **Confirmation:** the observation lists the unconfirmed ends and their evidence; the sync
    attests `std:git.evidence@1`; an end naming none is confirmed by any later snapshot (R-BTN-8,
    R-BTN-10).
  - **Policy:** `protected` admits no `sync` for `std:arrival@1` or `std:decision@1`, and
    `board-from-trusted` checks exactly that; "Records, not git" became "read from git only by the
    sync"; a trusted leg acts only on what it re-checks; sync attestations supersede across the
    repository's two posting credentials.
  - **Arrivals:** idempotent by `ref`; only the queued leg (any armed leg at an unsettled choice
    station); `next` defaults to the first leg listed; a new ticket is placed before its first
    post is judged; readiness is keyed by `{station, path_len}`; a person leg arrives from a
    `std:decision@1` whose `option` chooses `reached` (`commit` optional).
  - **The standard courses' fact legs:** `create-pr`'s `reviewed-by-hand` and `merged-by-hand`;
    `create-spec`'s `converse` and `address` declare `arrives: facts` (R-BTN-131); adding
    `arrives: facts` is a loosening a machine post is flagged for.
  - **Adopt:** an `approvers.policy` credential or an administrator, never MCP; it writes the
    release and fence first, an `adopted` path entry, `--ran` runs, and supersedes an
    unconfirmed end.
  - **Dispatch:** one entry per repository and workflow, `tickets` merged, windows as
    `not_before`, `unblocked_dispatch` retired; confirmed only once delivered; no entry without a
    courier (`baton.dispatch-courier-missing`); the courier retries once and pins the workflows it
    may start; `outbox.dispatch` is `trusted` under `protected` and part of `no-runner-lands`; the
    App's key is written to the courier's host by `github-app create`, and the App's outbound
    calls are the courier's; R-BTN-73's webhook path queues entries; the security model's reach 0
    no longer lists the App key.
  - **Leftovers of the old model** in R-BTN-48, -62, -63, -64, -165, -166, §4.3, the test kit,
    `ticket_stations`, G-BTN-67, G-BTN-69, S-BTN-25, S-BTN-122, S-BTN-133 and S-BTN-188; a ticket
    at a removed station waits `course-changed` until adopted.
  - **Tickets:** B-151 folded into B-120, which also gets a migration from the newest of the
    snapshot row, `claim_legs` and an unconfirmed end's pair; B-152 depends on B-120 and waits
    for the owner's confirmation of the credential move; B-116, B-119 and B-137 noted.

- **2026-11-01 — review round two of PR #150's parts 1–3 and 5** (one fresh reviewer, the diff,
  round one's record and fresh `spec:impact` lists). It confirmed round one's export,
  confirmation inputs, `board-from-trusted`, readiness key, dispatch credential and ticket fold,
  and found:
  - **Blocking:** `create-pr`'s fact legs could never arrive, since round one let a fact arrival
    move only the queued leg, and a runner leg is queued where they leave. A fact leg or person
    leg now arrives whenever it leaves Baton's station and no claim is active, idempotent by
    `ref`; its default `next` must have runs left.
  - **Major:** no rule named who attests a fact arrival under `protected` — now the home's merge
    runner, as its `service:` key, from the forge it already reads (R-BTN-181); `claim_legs` could
    not hold adoption's runs or survive export — keyed by its own `id` with the ticket and a
    nullable claim; the adopt route's callers disagreed with R-BTN-39 and B-120 still built an MCP
    action — the route takes an `approvers.policy` approver and `ran?`, and `approvers.policy`
    lists adopt; `std:decision@1` had no idempotence key and `std:restart@1` no longer refined it —
    `ref` added, `std:restart@1` its own schema; §13 lacked `dispatch` — added to `outbox.kind`
    and `couriers.delivers`, a dispatch entry has no ticket, is confirmed by observation number,
    and a pin refusal raises `baton.dispatch-refused`; a tenant-wide dispatch courier is
    registered per repository under `approvers.members`.
  - **Minor:** the R-BTN-131 table (both courses' fact legs), leftovers in R-BTN-33, R-BTN-148,
    R-BTN-109, R-BTN-122 and the `kind` field, `std:arrival@1`'s `ref`, `ticket_stations`' path and
    `next_source`, the want's causes, and B-120's and B-152's drift.

- **2026-11-01 — review round three of PR #150's parts 1–3 and 5** (one fresh reviewer, the
  rounds' fixes as a delta, the last round the babysit skill allows). Nothing blocking. Fixed:
  - **A fact arrival on a held ticket:** an arrival now also waits while Baton holds the ticket
    (a call or `suspend` condition it is blocked on, a `cancel` or `outbox` override), deferred
    with its `ref` and applied when the hold ends, raising nothing; a call settles only at its own
    station (R-BTN-39, R-BTN-165).
  - **Import:** `pending_owner_state` holds course history (`station`, `history`, `run`), and a
    ticket with pending history is placed from it, not at `start` (R-BTN-88, R-BTN-39).
  - **R-BTN-5:** a claim is re-verified against Baton's position and git's readiness; where the
    ticket is never comes from git.
  - **Minor:** the `approvers.policy` row's cells; the `stale-board` parentheticals removed;
    R-BTN-116 no longer requires the queued leg; `std:decision@1`'s `ref` optional for a signed
    human answer; `claim_legs` readers (the `call` block's ref, `no_chain_from`, export); R-BTN-181's
    supersession exception for the sync; dispatch's routes, alarm, signed tuple, history events
    and courierless backstop; leftovers in R-BTN-171, the dashboard, G-BTN-75, S-BTN-67 and
    `ticket_stations`.
  - **Open, put to the owner:** under `protected` the merge runner cannot do the attesting round
    two gave it — a trusted runner runs no repository code, so it has no station function to read
    the fact legs with, no trigger beyond a queued `merge`, and a preset cannot name its key.

- **2026-11-01 — R-BTN-192 (new), R-BTN-69, R-BTN-131, R-BTN-181, R-BTN-188, R-BTN-191,
  R-BTN-91, §14, S-BTN-196 (owner direction): the fact reader.** Round three's open finding —
  under `protected` nothing could attest a fact arrival — put to the owner, who chose the built-in
  fact reader over confirming each human action or leaving fact legs inert. A fact leg names one
  of a closed set of forge facts (`arrives: {fact: pr-merged | pr-verdict | pr-opened |
  pr-pushed}`); the merge runner, in its fact-reader mode, reads them through the CLI's fact
  adapters for the tickets `GET …/fact-legs` lists, each minute and on a `facts` ring, and attests
  them as a `service:` key the owner names; `baton.fact-reader-missing` when none is named. Built
  by B-140; B-120 depends on it.

- **2026-11-01 — §5 R-BTN-69, R-BTN-131, R-BTN-165, R-BTN-190, §6 R-BTN-171, §12.8 R-BTN-180,
  R-BTN-181, R-BTN-183, R-BTN-188, R-BTN-189, R-BTN-192, §15 S-BTN-194, §16 (owner direction):
  the protected route reworked as one change per ticket.** Review round one had found the first
  draft (2026-10-31, above) incomplete. Its first finding, station functions unable to read
  course history, was closed by Baton owning course history (same PR). The rest is closed by
  replacing the route. The owner, 2026-10-31, chose that "a marker course's PR touching only
  ticket and output paths merges on the owner's `std:approval@1` alone", replacing
  `merge.reviews`. On 2026-11-01 the owner chose to rework part 4 in the same PR rather than strip
  it, and answered its three open questions, each with the recommended option:
  - `decision`'s packet approval carries the answer: "One action";
  - a `build-app` plan's children land in one change: "One PR per plan";
  - no agent-filed change, status-only included, merges without the owner: "No exemption".

  The route now:
  - **One work branch per ticket.** Each marker leg commits its record and outputs on the
    ticket's work branch, under its usual instructions, and the first opens the PR.
  - **The approval gate.** What follows an output waits on the owner's `std:approval@1` of the
    head; the change merges once, at the course's last approval, by a **ticket merge**
    (R-BTN-183). That merge takes the approval in place of `merge.reviews` and `merge.checks` and
    is limited to the ticket folder and the course's new `outputs` field (replacing `proposes`).
    It applies every other merge rule (paths, control paths, symlinks, leg state, continuity,
    authorship, foreign commits) and refuses `id-taken`. `std:approval@1` gains an optional
    `answer`. On this route `build-app`'s `plan` writes the children, and `file` returns them
    as already landed (R-BTN-165).
  - **The end waits for the merge.** The end arrival is deferred until the merge runner, which
    lists waiting tickets through the fact reader (R-BTN-192), attests the merge as `pr-merged`.
    After it, a leg's record is leg state where `leg_state` says.
  - **Refining** is the owner's own commits, attested by `pr-pushed`. `changes` re-queues the
    writer, and a cancel closes the PR unmerged.
  - **Removed:** `std:proposal@1`, the `propose` outbox kind, the second kind of leg state and
    the leg-state record path. The proposal merge (handler tickets and other template writes) now
    takes R-BTN-183's path, control-path and leg-state refusals, which the first draft's merge
    skipped.
  - **Guarantees.** `no-runner-lands` and `independent-review` state the ticket merge as their
    one approval-only route.

  Round one's findings, closed:
  - **(a) Path checks skipped:** the ticket merge and the proposal merge apply R-BTN-183's.
  - **(b) End before landing:** the end is deferred until `pr-merged`.
  - **(c) Close deleting the blobs a copy needed:** no copy remains; outputs are on the work
    branch.
  - **(d) Unruled writes, ids, rejection and refine-then-approve:** each leg's writes are on one
    branch; `id-taken`; cancel; the owner's commits and `changes`.

  Built by B-149 (rewritten); B-140 notes the proposal merge's path checks.

- **2026-11-01 — review round one of PR #150's reworked part 4** (two fresh reviewers, given the
  diff and the impact list and told to check the rules it did not touch). Both found the same two
  blocking problems:
  - **The end release was an arrival no leg declared.** `pr-merged` is a fact arrival R-BTN-39
    applies only on a leg declaring `arrives`, and "deferred" named no hold.
  - **The owner's refining commits had no attestation.** `pr-pushed` is an arrival, not a range,
    and R-BTN-183's foreign-commit and signed-authorship rules would reset or block them.

  The majors:
  - gates no course file declared;
  - `changes` with no edge;
  - a merge with no trusted leg or claim;
  - an approval whose `paths` covered only protected paths;
  - eligibility any course could claim by declaring `records: policy`;
  - `baton request` refusing the courses that post-merge legs file;
  - post-merge records deleted at close;
  - cancel with no actor;
  - an unbound decision answer;
  - stranded branches on a policy change;
  - `build-app`'s children unclaimable and unsettled;
  - stale counts of the git kinds.

  Fixed:
  - **A held position.** A gated arrival is held (`next_source: merge`, R-BTN-83, R-BTN-39), and
    the built-in trusted leg **`baton.ticket-merge`**, claimed and fenced as any trusted leg,
    merges and releases it. The R-BTN-192 ticket-merge list is withdrawn.
  - **Declared gates.** A leg field `lands` (`merge` on a runner leg, `stage` or `merge` on a
    person leg) marks the gates, and S-BTN-194 lists each standard course's.
  - **The approval.** It lists the owner's commits (`owner_commits`), which are exempt from
    foreign-commit resets and stand under signed authorship by its signature. It carries a
    general `answer` (R-BTN-116), which binds only to the head the gate waits on. Its `paths`
    cover every changed path on a ticket merge.
  - **Sending back and rejecting.** Sending a change back is the owner's `route`, allowed at a
    `merge` hold. Rejecting is the new `baton owner ticket cancel` (R-BTN-168), whose
    `baton.ticket-merge` `close` action closes the PR unmerged.
  - **Who may land this way.** The policy's new `merge.ticket_courses` (empty by default, the
    five marker courses under `protected`) decides which courses may land by ticket merge. A
    course with `lands` that it omits is `unlandable-course`. The ticket merge requires a `human`
    approval whatever `attestations` admits.
  - **Refusals.** The close refuses a push outside the ticket folder and `outputs`. Merge
    refusals are named, hold the ticket and raise `baton.ticket-merge-refused`.
  - **After the merge.** Filings are proposed (R-BTN-180), and the leg-state branch of a ticket
    closed on this route is kept.
  - **The route.** It rides the claim response and is fixed once the branch exists. A claim the
    policy tightened under is queued again on the new route.
  - **`build-app`'s children.** They carry `called_by: {leg}`, bound and evaluated at `file`'s
    `spawned` end.
  - **Corrected text:** the worked example, the attestations cell and the git-kind counts.

- **2026-11-01 — R-BTN-39, R-BTN-69, R-BTN-83, R-BTN-116, R-BTN-131, R-BTN-165, R-BTN-168,
  R-BTN-171, R-BTN-180, R-BTN-181, R-BTN-183, R-BTN-188, R-BTN-189, R-BTN-190, §9 end reasons,
  §15 S-BTN-194, §16 (owner direction): the protected route withdrawn from this PR, to B-149.**
  Review round two of the second draft (one fresh reviewer) found two blocking problems:
  - **A confirmation deadlock.** A gated end is never confirmed under R-BTN-10, and the merge
    cannot be claimed while it is unconfirmed.
  - **A plain answer skips the gate.** A plain `std:decision@1` answers a gated person leg, so a
    course could end before its change lands.

  It found eight majors besides: a post-approval push both voiding and resetting; unverified
  `owner_commits`; a cancel racing a claimed merge; post-merge outputs with no landing path; policy
  changes stranding branches; `independent-review` holding while code lands unreviewed;
  `build-app`'s children trusted from the runner's list; and person legs the course table does not
  name. Several trace to person and call legs that B-7, B-41 and B-62 have not yet built. The
  owner, asked whether to make a third draft in this PR or split it out, chose "Split part 4
  out": merge this PR with parts 1–3 and 5, and specify the route in its own PR. Everything the
  two drafts added is removed from the specification:
  - R-BTN-131's protected route;
  - the course fields `records`, `proposes`, `outputs` and `lands`;
  - `std:proposal@1`, and `std:approval@1`'s `answer` and `owner_commits`;
  - the `propose` outbox kind;
  - the `merge` hold and `baton.ticket-merge`;
  - `merge.ticket_courses`;
  - `unlandable-course`, `released:cannot-finish:policy` and `baton.unlandable`;
  - the owner cancel;
  - the leg-state branch's second kind;
  - S-BTN-194 and its Decisions entry.

  The specification states the marker courses as before this PR's part 4, except that their
  machine state is course history (part 1). B-149 is rewritten to carry the owner's rulings of
  2026-10-31 and 2026-11-01, the second draft as the starting text, and every open finding as its
  amendment's acceptance list.

- **2026-11-01 — §5 R-BTN-131, R-BTN-165, §12.8 R-BTN-180, §15 S-BTN-104, S-BTN-107,
  S-BTN-194, §16 (owner direction): the marker courses work on a PR under every policy.** After
  part 4 was withdrawn from PR #150, the owner: "The marker courses no longer need to commit to
  the main branch now that ticket history and claims are owned exclusively by Baton. We can
  always commit to a PR branch instead of the main branch."

  The owner agreed to take that one step further, making the marker courses end at a merge as
  `create-pr` does. Asked three questions, they chose:
  - **"Every policy":** one route, so a policy change mid-course changes nothing. This reverses
    the 2026-10-31 choice that the cooperative route needs no approval.
  - **"Answer, then merge":** `decision` is answered in Baton and then merged, two acts. This
    reverses the 2026-11-01 "One action" answer.
  - **"Each approval is a merge":** `build-app` has a PR per stage. Its merges replace
    `answer: <stage>`, and the plan's PR carries the plan's child tickets (the 2026-11-01 "One
    PR per plan").

  The amendment:
  - **R-BTN-131's marker courses.** Each leg commits on the ticket's open PR, opening one on
    `baton/<ticket id>-<leg>` when none is open.
  - **Fact legs.** Each course gains `pr-merged` fact legs: `land`, `build-app`'s `accept-*`,
    `ship` and `accept-fixes`. The owner's merge is the approval, and it moves the ticket.
  - **The owner's edits.** The owner refines with their own commits, which no merge leg
    governs, sends a drafting leg back with `route`, and rejects by closing the PR.
  - **`decision`** gains the named person leg `answer`.
  - **`build-app`.** Its `verify` writes `VERIFY.md` and its fix tickets on a PR, and a new call
    leg, `fix`, waits for the fixes once they land.
  - **R-BTN-165.** A call leg whose children a merged PR landed writes none. Baton derives the
    set from the landed tickets' `called_by`, refuses a different `spawned` list, and evaluates
    the completion at that end.

  This answers the second draft's open findings by removing their cause:
  - **(a), (b) and (e):** the end is the merge fact, as `create-pr`'s, and an answer moves only
    its own person leg.
  - **(c) and (d):** the owner merges by hand, so R-BTN-183's foreign-commit and signed-authorship
    rules, which are the merge runner's, are not involved.
  - **(f):** no leg runs after a merge it depends on without opening its own PR.
  - **(g):** a single route.
  - **(h):** no approval-only exception to `independent-review`.
  - **(i):** the derived set.
  - **(j):** the person and fact legs are named in the table.

  Built by B-149.

- **2026-11-01 — review round one of PR #154** (two fresh reviewers, the diff and the impact
  list). Blocking:
  - **An early merge.** A merge of an earlier marker PR, never applied while no fact leg waited,
    could later satisfy `land` while a newer PR stayed open.
  - **`status: done` hiding the arrival.** The merge closed the ticket, which then dropped off
    the fact reader's list before `pr-merged` arrived.
  - **Untouched rules contradicted.** R-BTN-165's note, R-BTN-180's proposed tickets,
    `paths.tickets` and three guarantees still promised approvals, reviews or signatures that a
    human's merge of a marker PR does not give.

  Majors:
  - the merged head bound to nothing, and other runners' commits;
  - no edge to send the last writing leg back;
  - branch names reused across runs, and "the open PR" undefined;
  - plain-git repositories without PRs;
  - which merge counts;
  - colliding ids with no one to refile;
  - the runner reading inputs from the default branch (R-BTN-5);
  - `decision`'s settled and re-ask paths;
  - the third failing `verify`;
  - gaps in the derived child set;
  - migration against R-BTN-64.

  The owner chose, when asked:
  - **"Branch + human merge"** for `forge: git`: the marker branch stands for the PR, and a
    first-parent merge commit is `pr-merged`.
  - **"Any non-runner merge"**: under `protected` only the human identity can merge, and under
    `cooperative` the spec promises no more than the refs do.

  Fixed:
  - **The marker branch.** A ticket has a current marker branch, `baton/m/<id>/<n>`, never
    reused and recorded with the position. A fact leg counts only a merge of that branch
    containing its reported head, made by no claim. R-BTN-25 continues only that branch.
  - **Closing in git.** The last writing leg sets `status: done` on the branch, and the fact
    reader keeps a ticket closed `done` on its list until the arrival applies, which a
    `cooperative` post applies before the closure.
  - **What a leg may change and read.** The close refuses paths outside the ticket folder and a
    restored `outputs` field. Runners read at the marker head (R-BTN-5).
  - **Unreported commits** are listed under `baton.marker-unreported`, never reset.
  - **Sending back.** Every writing leg before a fact leg also leaves its own station; a
    writing leg's `next` naming itself is refused.
  - **`decision`.** `prepare` may reach `carried` when the question is settled, and `carry-out`
    may return to `asked`. The answer reaches the next leg as its input `answer`, and only the
    default branch's `answer:` is attested.
  - **`build-app`.** A third failing `verify` reaches `stuck`, which the person leg
    `ship-anyway` resolves, and `fix` has the null outcome `unfixed`.
  - **R-BTN-165's italic note** is folded into its body, and it leaves `PATCH_NOTES_ALLOWED`.
    The children are read from the merge alone; one landed closed is `child-closed`, and they
    stay `waiting` on `parent` until bound.
  - **Rules restated:** R-BTN-180's proposed tickets, `paths.tickets`, R-BTN-184, and the
    guarantees `no-runner-lands`, `tickets-approved`, `independent-review` and
    `signed-authorship` now state what a human's merge by hand is.

- **2026-11-01 — review round two of PR #154** (one fresh reviewer, the diff and the impact
  list). Blocking:
  - **Continuity.** Commits no claim reported became the next leg's input, against R-BTN-183's
    continuity, which also opened cross-ticket injection, since any runner may push a
    per-ticket branch.

  Majors:
  - **The merge itself.** The merge's actor and paths were unchecked, and "only the human may
    merge" was false under `protected`.
  - **Merge methods.** Squash, rebase and fast-forward merges never counted.
  - **Carriers.** Nothing carried the current branch, Baton cannot read git for a merge's
    children, and core keyed on course names.
  - **Ends.** S-BTN-107 expected the removed `released:blocked`, and `stuck` never closed the
    ticket in git.
  - **Migration.** It could not run in the order B-149 gave it.
  - **`decision`.** Its settled route and `carry-out`'s side effects had no rule.
  - **Untouched text.** R-BTN-165's empty-set sentences, R-BTN-85's table, and R-BTN-120's
    `done`.
  - **`cooperative` closure.** A closed ticket could drop its arrival.

  Fixed:
  - **Continuity holds.** A leg starts only at the reported head. Unreported commits raise
    `baton.marker-unreported` and hold the next leg on the owner, who merges with them, accepts
    them (`baton owner ticket accept-head`) or rejects.
  - **The merge is checked.** Under `protected` the fact reader requires the human-only
    identity as the merge's actor and the merged diff within the items glob and `writes`;
    otherwise a `merge-refused` discrepancy, no arrival. A forge merge counts by the PR's head
    at merge, and a git merge by the first first-parent commit containing the head.
  - **Carriers and fields.** A course field `work_branch: per-ticket` (core keys on it) and
    `writes` (renamed from `outputs`, which R-BTN-82 already uses). `branch` on `std:arrival@1`,
    `positions` and `fact-legs`. `std:git.landed@1` for a merge's children.
  - **New discrepancies:** `branch-extra`, `merge-refused` and `child-closed`.
  - **Ends.** `verify` sets `done` at `stuck` too, and a git-closed ticket is done for dependants
    only at its end. Closed tickets stay listed until their arrival.
  - **`decision`.** A settled `prepare` queues `land`, and `carry-out` only records and files.
  - **Text.** S-BTN-107, R-BTN-35 and R-BTN-165's empty-set sentences now match.

- **2026-11-01 — §5 R-BTN-5, R-BTN-35, R-BTN-116, R-BTN-131, §12.8 R-BTN-180, §15 S-BTN-104,
  S-BTN-107, S-BTN-194, §16 (owner direction): one ticket, one PR, one merge.** Review round
  three of PR #154's per-ticket-branch draft found 2 blocking and 5 major problems:
  - **`accept-head`** recorded a head the owner never saw.
  - **A merge during a re-run** ended the course with the re-run's branch unmerged.
  - **On plain git**, another branch's merge counted.
  - **The fact reader** had no channel for unreported commits.
  - **The migration** broke R-BTN-64.
  - **`status: done`** was left on a re-run's branch.
  - **The landed-children attestation** had no clear writer.

  Every round had found new blocking problems, nearly all in machinery that existed only so one
  ticket could hold several approvals or work after its own merge. The owner: "There has been
  lots of work trying to accommodate these marker courses. Would it be possible to simplify the
  spec by eliminating this type of course entirely and tying every course to a ticket file in
  Git?" Asked whether to rewrite on "one ticket, one PR, one merge", the owner said "Yes".

  The rewrite starts again from the specification on `main`. What it keeps:
  - **Every standard course that writes work is a PR course.** Its legs commit on the ticket's
    branch, and the course ends at `merged`: by a runner's `merge`, or by the owner's
    `merged-by-hand` under `create-pr`'s existing rule.
  - **`bug-report`, `draft-ticket`, `decision` and `spec-to-tickets`** gain `merged-by-hand`
    and a send-back edge on their last writing leg. `decision` gains the person leg `answer`, a
    settled route and a re-ask route.
  - **`build-app`** becomes a parent ticket like `epic`. A call leg, `stages`, files one child
    per document on the new course `draft-doc` (`write`, then `merged-by-hand`), chained by
    `depends_on`. `file` and `verify` are as before.
  - **Reading and answers.** A leg reads its record at the branch's head (R-BTN-5), and a person
    leg's applied answer is its output `answer` (R-BTN-116).

  What it drops: the numbered per-ticket branch, merges partway through a course, the
  `work_branch` and `writes` fields, `accept-head`, `baton.marker-unreported`,
  `std:git.landed@1`, the restated guarantees and R-BTN-165's landed-children variant.

- **2026-11-01 — review round one of "one ticket, one PR, one merge"** (two fresh reviewers, the
  diff and the impact list). Both found the same two blocking problems:
  - **Closure.** Nothing closed a ticket in git after `merged-by-hand`, so `depends_on`, and with
    it every `build-app` stage after the first, never unblocked.
  - **A withdrawn stage deadlocked `build-app`.** Its later stages never closed.

  Majors:
  - **A false blanket rule.** "No leg … commits to the default branch" contradicted call legs'
    children under `filed` and the runner `merge` legs.
  - **`pr-merged` was unbound.** It was bound to no head, no time and no actor, and a forged
    `prs:` on the branch could satisfy it. Several of these gaps were already open in
    `create-pr`'s `merged-by-hand`.
  - **The owner's refining commits** met R-BTN-183's foreign-commit reset and continuity.
  - **Tickets written on a branch** under `proposed`, and the guarantees, were still worded as
    before.
  - **No plain-git reader** existed.
  - **The person leg's `answer`** had no output source.
  - **Ticket ids and folds** collided across branches.
  - **The migration** was mis-cited and incomplete.

  The owner chose, for `build-app`'s plan tickets under `proposed`, "Accept, batch later": keep
  the call-leg route (one approval per child) and file the batching as B-153. This reverses the
  2026-11-01 "One PR per plan" for now.

  Fixed:
  - **Closure.** The last writing leg sets `status: done` and archives the file on the branch, so
    the merge closes the ticket. The fact reader keeps it listed until the arrival applies.
  - **The withdrawn stage.** `stages` gains a fail-fast `abandoned` entry and a closing
    `stopped`.
  - **The blanket rule** is narrowed to records and outputs; call children follow
    `tickets.created`.
  - **`pr-merged`** requires the last attested head, a merge after waiting, and under a
    protected default branch the human identity (R-BTN-192). `prs:` is read from the default
    branch only.
  - **The owner's commits** are not reset while `merged-by-hand` alone waits, and `route` records
    them as the next leg's start (R-BTN-183).
  - **Ticket files and guarantees.** Ticket files written on a ticket's own branch are filed by its
    merge (R-BTN-180), and `paths.tickets`, `no-runner-lands`, `tickets-approved` and
    `independent-review` name the human's merge.
  - **Plain git.** A `--no-ff` merge commit whose second parent contains the head.
  - **Outputs and ids.** The person leg's `answer` is an output with no claim (R-BTN-82). New ids
    skip the open ticket branches, and `fold` writes only its own ticket (`duplicate_of:`).
  - **Text.** `bug-report`'s stations are written out; R-BTN-64's kit text and the standard
    courses' lead are corrected; S-BTN-107 and S-BTN-194 are extended.

- **2026-11-01 — review round two of "one ticket, one PR, one merge"** (one fresh reviewer).
  Blocking:
  - **A route made another runner's commit a leg's input.**
  - **A merge refused for timing stranded a ticket** closed in git at a non-end station.

  Majors:
  - **A closed ticket hid its own arrival.** The station function and the fact reader could not
    see a ticket its own merge closed.
  - **R-BTN-5 and R-BTN-131 named different read points.**
  - **No path check on a hand merge.**
  - **`file` read unrefined drafts** through `called`.
  - **Withdrawn and superseded record tickets kept open PRs.**

  Most of these were gaps in `merged-by-hand` itself, which `create-pr` already uses. The owner,
  asked, chose "Split the hardening out": B-154 now specifies `merged-by-hand` for every course.
  This PR's round-one additions to that rule are withdrawn, being incomplete:
  - `pr-merged`'s head, time and actor binding;
  - the exemption of the owner's commits from R-BTN-183;
  - `route` recording the branch head;
  - closed tickets kept listed;
  - the plain-git reading.

  The record courses now defer to `create-pr`'s rule.

  Fixed here:
  - **Reading.** The next leg reads at the branch's fetched head, finding the file by `id` once
    archived.
  - **Withdrawing.** It happens on the default branch, and every record writing leg declares the
    compensation `close-pr`.
  - **Closing.** Only the run that queues `merged-by-hand` sets `done` and archives; other
    outcomes leave the file live.
  - **`file`** reads `PLAN.md` at its snapshot.
  - **The default-branch rule** is limited to record courses, call children being no record.
  - **R-BTN-184** names the record courses' own archive move and the human's merge.
  - **The adapter** follows the forge.
  - **Scenarios.** S-BTN-107 and S-BTN-194 are trimmed to this PR's rules.

- **2026-11-01 — review round three of "one ticket, one PR, one merge"** (one fresh reviewer, the
  last round). Blocking:
  - **Every record PR carries `status: done`,** so its merge closes the ticket in git before
    Baton sees the arrival. This is B-154's gap, made routine here.

  Majors:
  - `build-app` had no way to close in git and no home for `VERIFY.md`.
  - Ticket ids could collide across an archived ticket and an open branch, stopping the sync.
  - B-149's migration could not hold changed legs in one file.
  - The new `document:` and `duplicate_of:` fields failed the close's own schema check.

  Fixed:
  - **B-149 depends on B-154,** stated in R-BTN-131 and B-149, and S-BTN-194's plain-git column
    defers to it.
  - **`build-app`** gains a record leg `report` (`VERIFY.md` and the request's close on its own
    branch) and `merged-by-hand` to `shipped`. `verify` reports `verified`. An `abandoned` or
    `stopped` request is listed until the owner withdraws it in git.
  - **Ticket ids.** Every allocator skips `archive/` and the open ticket branches' heads, and
    the sync's duplicate-id refusal is the backstop.
  - **The migration** adopts first and uses `renamed_from` legs.
  - **The new fields** are shaped and added to the shipped schema.
  - **`close-pr`** is one idempotent compensation per course on an ordinary runner.
  - **`answer:`** is never written on the branch.
  - **S-BTN-107** no longer expects PRs on stages that never ran.

  This was the third and last round the babysit skill allows. Its findings are fixed without
  another review, and what remains is for the owner.

- **2026-11-01 — the restructure, part 1: the core model (B-166; owner direction).** The owner,
  after the whole-spec review of 2026-11-01 (`docs/review/spec-simplification-review-2026-11-01.mdx`,
  tickets B-155 to B-165), asked whether to rewrite the spec from scratch "now that the design is
  more mature", took the review's decisions in the same session ("Can we go through the decisions
  together now?"), and had the spec rewritten part by part from them, the §15 scenarios as the
  oracle (B-166). This part rewrites §1, §4, §5, §6.4, §7 and §9 — tickets, courses, stations and
  legs, positions and course history, claims, leases and fences, person legs, conditions — from the
  text on `main` (`c7a9b66`), applying these rulings. The owner answered each question with the
  words in quotation marks; the sentence after each is the ticket's reading of that answer
  (B-155 to B-165 were filed by an agent and are unsigned, so the readings are claims, as
  `CLAUDE.md` says):
  - **B-158, the owner: "Remove it".** The ticket's reading: under `cooperative` Baton's state is
    a coordination record, not a boundary, and the adversary-only mechanisms are removed outright;
    `std:git.implied@1` stays as a dashboard hint only. R-BTN-39, R-BTN-46 and R-BTN-66 say so, and the vocabulary page
    with them. Removed: the `position-disagrees` discrepancy and its Needs-you listing (an arrival
    Baton does not apply is an `arrival-unapplied` history row on the ticket, raising nothing);
    the implied station as a discrepancy; held snapshots that "only tighten", their 24-hour
    acceptance, `behind_confirmed`, `head-replaced` and `baton.held-history`; `baton.station-jump`;
    `baton.machine-loosened`; marker attestations (`std:git.marker@1`), `markers_seen`, the
    `foreign-write` discrepancy and notice, and R-BTN-149's marker caps.
  - **B-161, the owner: "One primitive".** The ticket's reading: a person leg answered by a
    `std:decision@1` is the one way a course waits on a person; posted decisions become a ticket
    source's way to declare one; light questions are retired; `baton.*` conditions keep the
    resolve page. R-BTN-116 is the one
    primitive: the ticket source posts the queued person leg's **question** (`{id, url, severity,
    options}`) with the ticket; the answer is a `std:decision@1` from the person (CLI, dashboard,
    or, where the policy admits `sync`, from the ticket's `answer:` (a delegated key's reach is part 3's); expiry is the leg's
    `expires: {after_s, reached}`. R-BTN-78 (posted decisions, the `decision` block kind,
    `hitl.decision`, `ticket_decisions`) and R-BTN-173 (light questions, `refs/baton/questions/*`,
    `baton_held`, the `answers` route, `condition_answers`, the `answer` outbox kind,
    `model/lightQuestion.qnt`) are retired. A `suspend` handler course asks through a person leg,
    and the restart is the answer's `option` (R-BTN-161, R-BTN-162, R-BTN-169).
  - **B-155, the owner: "No ticket file"** (its second ruling, applied here because it lives in
    §7.3; the checks half stays with part 2). The ticket's reading: a delivery runner polls
    Baton's open conditions and delivers the resolve link; no handler ticket, outbox entry or
    withdrawal for Baton's own conditions; handler tickets remain for conditions a leg raises.
    R-BTN-163 says so; the `handler` outbox
    kind, bindings of `baton.*`, `announce` for `baton` and the flapping rule go with it.
  - **B-165, the owner: "Take review's default"**, for the review's smaller candidates in part 1's sections
    (each listed in the PR with what it loses): held positions and the eleven `next_source` kinds
    → three sources, `holder`, `baton`, `owner` (R-BTN-83); choice stations → a person leg's
    `expires` (R-BTN-166 retired); compensation legs and `baton.cancel` → a course's ordinary
    `cancel` leg (R-BTN-168 rewritten; `runner:baton-legs` gone); open-world claims → a closed
    world, a new ticket claimable after the first post that names it (R-BTN-104 and R-BTN-148
    retired, with `provisional` claims, `declared`, `tainted_branches`, `open_world_bars` and
    their three conditions); held snapshots and the unfounded-head protocol → a non-descendant
    post is `head-moved` and an administrator's forced Resync adopts a rewritten branch (R-BTN-11,
    R-BTN-147); retry knobs → `max_attempts`, `backoff_s` and `exhausted`, one owners' ceiling and
    one floor, `max_blocked` and `max_wait_s` constants (R-BTN-122); timers → `deadline_s` and
    `stalled_s`, the owner's `extend_to` and `cancel_at` gone (R-BTN-167, R-BTN-90). Seats,
    resource scopes, trust levels, presets and floors, attestation `uses` and the ontology are
    parts 2 and 4's.
  - **Kept as they were**, their ids and meaning: the lock and the lease (R-BTN-4, R-BTN-6,
    R-BTN-19, R-BTN-26), observation numbers and compare-and-set heads (R-BTN-62, R-BTN-11's
    first paragraph), git first and confirmation by evidence (R-BTN-8, R-BTN-10), the course file's
    graph and validation (R-BTN-69, R-BTN-70), contracts (R-BTN-82, R-BTN-108, R-BTN-109), calls
    (R-BTN-165), the standard courses' shape (R-BTN-131; `build-app` gains the person leg `decide`
    at a `stuck` station in place of the posted decision its third failing `verify` raised).
  - **Section numbers are unchanged.** §4.5 is "Reading the ticket", §6.4 "People", §7.5
    "Deadlines", §7.6 "Calls", §7.7 "Cancellation". Consequential edits reach §2.3 (caps), §3,
    §6.1, §6.2, §6.6–§6.9, §8, §10, §11.4, §12.3, §12.8 (one-word removals), §13 and §14; parts 2
    to 4 rewrite those sections.
  - **Retired:** R-BTN-78, R-BTN-104, R-BTN-148, R-BTN-166, R-BTN-173 (the tables below);
    scenarios S-BTN-25, S-BTN-85, S-BTN-87, S-BTN-133, S-BTN-138 and gates G-BTN-50, G-BTN-86,
    G-BTN-151, G-BTN-158. Changed scenarios and gates are listed in the PR. Code and tests that
    cite a retired id (`src/core/`, `model/`, `test/`) are warnings for the code tickets that
    delete the mechanisms.
  - **Tickets.** B-74 (light questions), B-63 (choice stations), R3-1271 (open-world claims) and
    B-78 (markers and foreign writes) are superseded with a map; B-65, B-77, B-61, B-11, B-38,
    B-66, B-56, B-55, B-62, B-46, B-21, B-57, B-7, B-116, B-120, B-150, B-36, B-42, B-60, B-64,
    B-5, B-43, B-79, B-125, R3-1259, R3-1263, R3-1265 and R3-1254
    carry a dated note; B-155, B-158, B-161, B-165 and B-166 record what this part built and what
    remains.

- **2026-11-01 — review round one of the restructure's part 1** (two fresh reviewers, the diff and
  the impact list). Both found the same blocking problems in the new `cancel` leg: a runner
  claiming it on a ticket withdrawn in git was released `stale-board` by R-BTN-5 and R-BTN-35, and
  its board rows were gone; its `done` end could be confirmed only by a closure the `withdraw`
  entry it waited for would produce. One found that `build-app`'s `decide` → `building` queued a
  `verify` whose `max_runs` were spent, that `max_blocked` was a constant in R-BTN-122 and an
  owners' setting in R-BTN-126 and §9.4, and that R-BTN-143 still promised `rewrite_held`; the
  other that the restart a raiser resumes with was no longer checked against the raise's
  `restarts`, that R-BTN-116 named MCP a `std:decision@1` writer against R-BTN-154, that a
  `std:decision@1` was not restricted to a person leg, that the forced Resync adopted no head and
  let the next poster pick one, and that R-BTN-191 still called an unapplied arrival a discrepancy.

  Majors from both: the owner's Cancel had been folded into R-BTN-168's cancellation without a
  ruling; nothing made a Baton-queued `cancel` leg `ready` or exempt from rule 3; R-BTN-83 made
  every `baton`-sourced leg a held override; the `?person=1` list had no shape for a person leg;
  a withdrawn `ask` settled at two moments and its own `retract` was redundant; `expires` used the
  retired word "armed" and did not say whether it defers; §2's alarm table kept `auto_accept_at`;
  S-BTN-13 expected a post the sync never makes; R-BTN-5 credited ticket commands with a sync want
  no rule records. Minors: leftovers of the removed outbox kinds (`skipped`, "the three git
  kinds", §12.8's handler and answer), `provisional` in the fleet view, "a decision id" in
  `conditions.ref`, the deadline stored twice, `baton.head-unfounded` raised for a founded head,
  the record courses' `end` lists lacking `closed`, retired words in the Decisions headings, no
  gate for the closed world, the history's ticket list and quoting, and the supersession maps'
  exit criteria.

  Fixed: the `cancel` leg is re-verified against Baton's record (R-BTN-5), a withdrawal never
  stales its claim (R-BTN-35), a `cancelling` ticket keeps its board rows (§13), the leg is `ready`
  once queued and exempt from the `cancelling` hold (R-BTN-69, rules 1 and 3, R-BTN-79), its `done`
  is confirmed by acceptance alone (R-BTN-10) and the `withdraw` entry is queued in the transaction
  that records it (R-BTN-168, R-BTN-171); `cancelling` replaces any earlier hold and an unlanded
  withdrawal keeps it. The owner's Cancel is a hold and a release again. A person leg's answer, an
  owner's route or an adopt starts the queued leg's run count again (R-BTN-63). `max_blocked` is the
  constant's name everywhere (5; a runner's bound 20). R-BTN-143's held-rewrite bullet is gone. The
  restart's `option` must be one of the condition's `restarts`, which are a handler's person leg's
  options until a question is posted; a `suspend` condition settles once (R-BTN-162, R-BTN-116). A
  `std:decision@1` names a person leg, its `reached` follows its `option`, its `id` is the posted
  question's; MCP is no longer named a writer (part 3's). The forced Resync names the head it adopts
  and the next post must descend from it (R-BTN-11). `expires` is set only with the person leg
  queued and fires under R-BTN-39's rules; a person leg has no `stalled_s`. R-BTN-83 names the four
  held cases. The conditions route gains `questions` entries and R-BTN-163 says what each entry
  carries. The `ask` course names no `cancel` leg. A raise that names a handler records a sync want;
  the closed world's minute is the forge's notification or a runner's poll, and G-BTN-167 states the refusal.
  `baton.head-behind` names a default branch reset behind the head. The deadline lives in
  `claims.deadline_at` alone. The record courses end at `merged` or, by `close-pr`, `closed`.
  Every leftover word was removed, and this entry quotes the owner's answers apart from the tickets'
  readings of them.

- **2026-11-01 — review round two of the restructure's part 1** (one fresh reviewer, the diff and
  the impact list, round one's fixes re-checked line by line). Every round-one finding was
  confirmed closed but R-BTN-169's MCP leftover and three sibling rules the `cancel` leg's fixes
  had not reached. Two blocking: after a forced Resync the head was already `sha`, so the sync
  posted a refresh or an advance against it, never the `parent_sha: null` first snapshot R-BTN-11
  judged the post as, and S-BTN-13 and S-BTN-121 could not both follow; and R-BTN-63's run-count
  restart was applied to "the leg it queues" while R-BTN-39 and adopt selected `next` only among
  legs with runs left, so `build-app`'s spent `verify` was never queued and nothing in §13 held the
  restart. Majors: R-BTN-72 and the heartbeat's `git` view told the runner of a `cancel` leg on a
  git-withdrawn ticket it had already been released; §4.3's materialization, R-BTN-147's
  `ticket-dropped` and R-BTN-85's `closed-under-claim` were not amended for the kept-live
  `cancelling` ticket; R-BTN-169 still named MCP a `std:decision@1` writer; S-BTN-127 answered a
  person leg that did not leave Baton's station; S-BTN-132 ran a `cancel` leg on a `review-pr`
  child whose course has none; S-BTN-136 expected a hold `outbox-unlanded` no transaction set; and
  `cancelling` as a `hold_reason` overwrote the owner's hold, survived in `kept_json` and came back
  unliftable on a returning id (S-BTN-39). Minors: R-BTN-5's file-absence check, a route arming no
  `expires`, the `questions` entry's fields, G-BTN-44's and `leg_queue_members`' cancel-leg clauses,
  "armed" in R-BTN-64 and S-BTN-37, and three history statements.

  Fixed: a forced Resync keeps the head `sha` and marks the board unmaterialized
  (`board_head.reset_at`); the next accepted post is materialized as a first snapshot whatever its
  `parent_sha`, every ticket written and the omitted live ones dropped, and `reset_at` clears
  (R-BTN-11, §4.3, R-BTN-143; S-BTN-13, S-BTN-121). A person's answer, an owner's route or an adopt
  selects `next` before the `max_runs` test and records the restart as `runs_from` on
  `ticket_stations`, exported with the course history (R-BTN-39, R-BTN-63, §13). A `cancel` leg's
  claim runs to its end under `closed: withdrawn` (R-BTN-72, the heartbeat's `git` view), its ticket
  is neither deleted at materialization nor dropped nor logged `closed-under-claim` (§4.3,
  R-BTN-147, R-BTN-85), and its file's absence releases nothing (R-BTN-5). MCP is gone from
  R-BTN-169 and R-BTN-181 defers the delegated key to part 3. S-BTN-127 answers after `open`
  reaches `waiting`, and R-BTN-162 says the in-claim path needs `open` run within `wait_s`;
  S-BTN-132's cancel case is a `draft-doc` ticket's `close-pr`; `outbox-unlanded` is gone from
  §6.8, §13.6 and S-BTN-136. `cancelling` is a flag (`ticket_overrides.cancelling_at`) beside any
  hold, read by rule 3, never in `kept_json`, cleared at the close (R-BTN-168, §6.8, §13.6,
  `leg_queue_members`, G-BTN-44). `expires` is set at a route that queues the person leg too
  (R-BTN-116); the `questions` entry carries `queued_at`, `severity?`, `posted_at?` (§14); "armed
  timers" are the stalled and expiry instants (R-BTN-64, S-BTN-37); and this entry's B-161 bullet,
  the R-BTN-104 row and the round-one record say what the text does.

- **2026-11-01 — review round three of the restructure's part 1** (one fresh reviewer, the last;
  the diff, the impact list, round two's fixes re-checked line by line: all sixteen closed in
  the spec, one leftover in a ticket note). One blocking: a `"replaces": "retry"` binding read a
  handler's restart that R-BTN-161 said an `interrupt` handler never produces and R-BTN-162
  formed only for `suspend` conditions, the `std:restart@1` output a handler once wrote having
  gone with the one primitive. Majors: R-BTN-35 still sent the reader to R-BTN-85 to log a
  disagreement about what Baton owns; the delivery runner polled `person=1`, which lists none of
  Baton's `notify` conditions, after `announce` lost `baton`; nothing refused an `advance`, a
  `next` or a route into the course's `cancel` leg; G-BTN-73 held every Baton- or owner-queued
  leg where R-BTN-83 held four; `runs_from` was a `claim_legs` id and could not restart a fact
  leg's count; a handler whose person leg's expiry reached a non-end station settled nothing.
  Minors: §4.3's garbled exceptions, the pipeline query and `kept_json` list missing or naming
  the cancel leg, a route leaving `expires` armed, `stalled_s` accepted on a person leg, `--ran`
  against the restart, a person leg `create-pr` does not have, in-claim retries by name, the
  timer key, `answer-invalid` as an event kind, G-BTN-152's `from_at` on a deadline, G-BTN-154's
  `dispatch`, the CLI's forced-resync route, R-BTN-147's "while the leg runs", the B-7 note,
  stale marks in the scratch impact list, and two table-1.4 constants decided here (scope).

  Fixed: a `"replaces": "retry"` binding is a `suspend` binding for R-BTN-161 and R-BTN-162 —
  its handler asks through a person leg whose options are `retry`, `route:<leg>` and `park`
  (R-BTN-122, R-BTN-161). R-BTN-35 names `arrival-unapplied` and sends only git's other facts to
  R-BTN-85. The delivery runner polls `?open=1` with `person=1` for what waits on a person and
  `type=baton` for Baton's notices, and sends each kind what it has (R-BTN-163). The `cancel`
  leg is refused `cancel-leg` as a holder's `next`, an `advance`'s leg or a route's (R-BTN-63,
  R-BTN-69, R-BTN-83, rule 1). G-BTN-73 names the four held cases. `runs_from` is a
  `ticket_history` id and counts runs and arrivals after it (R-BTN-63, §13); `--ran`'s runs are
  recorded before it (R-BTN-39). R-BTN-161's check requires the expiry to reach an end station
  (the `ask` shape) and R-BTN-162 settles on the expiry (R-BTN-116). A route that queues
  another leg clears `expires`; `deadline_s` and `stalled_s` sit on no person leg (R-BTN-69). §4.3,
  the pipeline, §6.8, §9.7, §9.9, §13.4, §13.8, G-BTN-152, G-BTN-154, R-BTN-11's CLI sentence,
  R-BTN-147 and `tickets/B-7.mdx` read as the findings asked. The two constants (`max_blocked`
  5, the 900 s wait) stay, declared to the owner as part 1's. The PR body's impact list carried
  the five marks already; the scratch copy was stale. No further round: what remains is the
  owner's (the PR body's list).

- **2026-11-02 — the owner's answer on part 1's open items.** Asked the seven questions the PR
  body listed, each with a recommended option, the owner answered: "I'll take your
  recommendations on the above." So, as rulings: `exhausted` stays in the retry policy
  (R-BTN-122); B-155's notification ruling is part 1's (R-BTN-163); `build-app` keeps
  `stuck`/`decide`; a person's answer, a route or an adopt restarts the queued leg's run count,
  recorded as `runs_from` (R-BTN-63); a cancelled ticket is a `cancelling` flag beside its hold,
  not a block kind (R-BTN-168); a `"replaces": "retry"` binding asks through a person leg
  (R-BTN-122, R-BTN-161); and `max_blocked` 5 and the 900 s wait are constants of this
  specification (R-BTN-126, R-BTN-162), two rows of table 1.4 taken before part 2 reads it. No
  candidate in the B-165 table was vetoed. The merge waits on the owner's word.

- **2026-11-02 — the restructure, part 2: security and policy (B-166; owner direction).** The
  second part of the rewrite the owner asked for after the whole-spec review of 2026-11-01
  (`docs/review/spec-simplification-review-2026-11-01.mdx`, B-155 to B-165; part 1 above). This
  part rewrites §12.8 whole (R-BTN-180 to R-BTN-192), §7.8 (R-BTN-171), §3.3 (R-BTN-94 and
  R-BTN-73's dispatch), §12.7, §10's R-BTN-115, §3.4's R-BTN-139 and §12.1 to §12.5, with the §13,
  §14 and §15 rows that name them, from the text on `main` (`72a7a68`), applying these rulings.
  The owner answered each question with the words in quotation marks; the sentence after each is
  the ticket's reading of that answer (the tickets are unsigned, so the readings are claims, as
  `CLAUDE.md` says):
  - **B-160, the owner: "Out of scope".** The ticket's reading: Baton's server is trusted; its
    compromise is recovered (B-125), not resisted. §12.8 opens with it. Removed: the Ed25519
    signature on outbox entries and `GET /v1/keys/signing`; the signed policy read, its
    `valid_until`, `kid`, `signature`, `tenant` and the three hashes in every claim response and
    heartbeat; the trusted runner's pins (`policy_pins`, `baton.policy-unpinned`, the pinned
    human-only keys and attestation key); R-BTN-143's `base_sha` roll-back check (a post naming an
    earlier head is `head-moved`, R-BTN-11; a never-posted older commit is admitted only from a
    poster `inputs.board` trusts); and, as a consequence the ticket did not list, the signature
    an attestation carried of its own (R-BTN-181): nothing outside Baton verifies one, so an
    attestation is authenticated by the request that posted it. `BATON_SIGNING_KEY` is gone.
  - **B-159, the owner: "Couriers into runners", and "Drop it".** The ticket's reading: couriers
    merge into runners; the dispatch courier is dropped and Baton holds the GitHub App key; the
    fact reader, the protection checker, check-runners, instruments and the mirror stay. A
    **deliverer** is a runner whose grant role the policy's `outbox` admits, declaring the classes
    it delivers in its heartbeat (R-BTN-171); the `courier` credential kind, the `couriers` table,
    `owner courier add`, `admin courier add`, `owner.courier.revoke`, the `/v1/courier/*` routes
    (now `/v1/runner/outbox/claim` and `…/outbox/{repository}/{id}`), the `courier` writer class
    and principal, and `outbox.*`'s `trust` and `min_release` are gone. The `dispatch` outbox kind,
    `delivered_observation`, `baton.dispatch-courier-missing` and `baton.dispatch-refused` are
    gone: Baton dispatches a wanted workflow itself after commit, with `BATON_GITHUB_APP_KEY` and
    the trigger tokens in `BATON_FORGE_SECRETS` (R-BTN-94, §2.1, §12.7), B-152's supersession
    written into the spec. The check App's key stays on the forge-check deliverer's host, never in
    Baton (R-BTN-115).
  - **B-164, the owner: "Only protected-signed", and "Remove until designed".** The ticket's
    reading: `protected` stops claiming `human-gates`; `signed-authorship` leaves the spec until a
    host-side signer is designed, continuity ranges staying. `human-gates` now holds only where
    every `approvers.*` list is human-only **and** `human_key` is `hardware`, absorbing
    `human-gates-hardware`; the preset that holds it is `protected-hardware`, the renamed
    `protected-signed` (R-BTN-189). `authorship`, `signed-authorship` and R-BTN-183's signed
    paragraph are gone; `independent-review` is `merge.reviews.count` over distinct domain labels,
    with no model family (item 4).
  - **B-155, the owner: "Forge checks suffice".** The ticket's reading: `protected`'s required
    checks are met by check runs from workflows on the protected default branch; the trusted
    executor becomes optional. R-BTN-183's checks paragraph and R-BTN-188's `merge.checks` row say
    so; `std:checks@1`'s writer is a check-runner's key the owner names, optional (R-BTN-181,
    R-BTN-115). B-155's item 6 is `PUT …/policy {dry_run: true}` (R-BTN-188).
  - **B-156, the owner: "Tighten, and undo own".** The ticket's reading: an MCP key may make any
    tightening and undo what it tightened itself; loosening others' limits, routing and adopting
    stay with owner keys. Written as R-BTN-186's one rule for a delegated key, since §12.8 is
    rewritten whole; R-BTN-130, R-BTN-154 and R-BTN-163's MCP words are part 3's.
  - **B-163** (folded into this part): `pusher` names R-BTN-139's sense (the facts' flag, the
    setting `pushers`, `baton.pushers-degraded`); `pr-verdict` under a policy admitting no `sync`
    arrival counts only the human-only identity's verdict (R-BTN-192); `course_sources` replaces
    `trusted_sources`; the vocabulary page names pusher, role, domain and trusted runner.
  - **B-165, the owner: "Take review's default".** For part 2's candidates (listed in the PR body
    with what each loses): a grant's **role** and **domain** label replace trust levels, trust
    domains, model family, `one_per_domain`, `default_trust` and `trusted_domain` (R-BTN-180;
    `approvers.trust` is `approvers.roles`; `trusted-domain-separate` is gone); `floors` is a knob
    of the policy document, named floors with `remove_by` and the floors route gone (R-BTN-189);
    attestation `uses: once`, `used_by` and compare-and-swap consumption are gone, approvals being
    bound by subject (R-BTN-181); `min_release`, `refs.baton`, `refs.legs` and `leg_state` are
    constants or follow the forge (R-BTN-180, R-BTN-190).
  - No rule, scenario or gate is retired. Changed §15 rows: S-BTN-50, -68, -123, -124, -126, -136,
    -180, -181, -183, -185, -186, -190, -191, -192, -193, -195 and the policy scenario, renumbered
    S-BTN-197 from a duplicate S-BTN-189 (the ticket commands keep S-BTN-189; B-145 cites the old
    number); G-BTN-83, -93, -144, -154, -156, -163, -164, -165, -166. One test file names a changed
    row: `test/integration/S-BTN-126.people-api-keys.test.ts` asserts that an API-key runner is
    refused at `/v1/courier/deliveries`, a route this part removes; it passes against the code on
    `main` and is retargeted to `/v1/runner/outbox/claim` when B-64 builds that route, so it is not
    changed here.
  - Outside the spec: `docs/context/vocabulary.mdx` (policy, role and domain, pusher, outbox and
    deliverer, reply), `docs/context/architecture.mdx` (the four nouns, floors, domains),
    `docs/security-model.mdx` (the ruling on reach 0, `pushers`), `scripts/check-spec.mjs`
    (`PATCH_NOTES_ALLOWED` empty: R-BTN-171's note is gone). Tickets: B-152, B-155, B-156, B-159,
    B-160, B-163, B-164, B-165 and B-166 record what this part wrote; B-64, B-5, B-6, B-145,
    B-147, B-140, B-120, B-124, B-135, B-46, B-8, R3-1208, R3-1263, B-157, B-119 and B-126 carry a
    dated note on what changed under them.

- **2026-11-02 — review round one of the restructure's part 2** (two fresh reviewers, the diff
  and the impact list; one on the text whole, one on the guarantees, the actors and the review's
  three journeys). Blocking, found by both: G-BTN-154 still named the `dispatch` outbox kind;
  S-BTN-181 and §6's prerequisite and block tables still expected use-once consumption; the
  Decisions line on `human-gates` said `protected` claims it, inverting the ruling and R-BTN-189.
  Blocking, one each: every preset carried `floors: []`, so an apply erased the floors in the same
  version that broke them, against G-BTN-164; S-BTN-192 expected `human-gates` held with no
  `human_key: hardware`; and §2.1 had "the Worker" make every dispatch while the trailing
  dispatch, the webhook backstop, the unblocked window and the seal fire from the object's alarm,
  and the local host has no Worker. Majors: R-BTN-46 still had trusted runners checking commit
  signatures; four `trusted (R-BTN-139)` uses survived in R-BTN-131; R-BTN-88 exported the removed
  `policy_floors`; the protection checker was a mark in R-BTN-180 and a third role in §13 and
  §14; nothing recorded the human-only identity's forge id that R-BTN-184 and R-BTN-192 compare
  against; a null-domain writer made `independent-review` vacuous; the no-secrets precondition
  was conditioned on `refs.*` admitting `runner`, which `protected` never does while runners still
  push pattern branches; nothing created the check App or stored its id; §12.1's rows omitted
  delivery, the fact reader, the checker's report and a check-runner's `std:checks@1`; the merge
  runner's grant could hold the check App's key; G-BTN-144, S-BTN-124 and R-BTN-129's `match`
  still said MCP never unholds; no row held a runner's `delivers` or the checker's report; "bound
  by subject, not consumed" was argued from merges alone; readings' signature lost its only
  definition; `human-gates` promised a hardware key while the break-glass line was not bound to
  `hardware`; a cancelled ticket on an ejected-source repository under `protected` looped
  `outbox-refused`; `human-merge` had no edge to `merged`; the architecture page still called
  `leg_state` a knob; and the history's "no test file cites them" was false. Minors: "calls no
  service", a CLI flag in R-BTN-180, "an untrusted runner" in two scenarios, the `attestations`
  columns' wording, an expedite counted as a tightening and no word on undoing a cancel, S-BTN-191
  expecting a refusal R-BTN-180 did not define, `owner` callers on `approvers.members` routes and
  two refusal codes missing from the table, a `nonce` with no purpose, a dangling "signature to
  R-BTN-33", `dry_run`'s "stop" undefined, the duplicate id S-BTN-189, and README's `courier`.

  Fixed: G-BTN-154, S-BTN-181, §6's tables and the Decisions line say what the rules say;
  S-BTN-192 runs under `hardware`. `floors` has no preset value, an apply never touches it, and a
  change is judged against the list in force before it (R-BTN-188, R-BTN-189). The host shell
  performs a dispatch through a new `Dispatch` binding (R-BTN-55), from a request or the alarm, on
  both hosts; the object records it and holds no credential (§2.1, R-BTN-94, §12.7). R-BTN-46
  names the chain of ranges; R-BTN-131 says `pusher` four times and `merged-by-hand` leaves
  `human-merge`, which the fact reader's `pr-merged` arrival moves (R-BTN-184). R-BTN-88 exports
  the document's `floors`. The checker is a `checker` mark on a `trusted-runner` grant, admitted to
  no `outbox` class and offered no leg, refused on a shared domain, a trusted claim or a delivering
  grant, its last report kept in `repositories.protection_json` and voided when the mark clears
  (R-BTN-180, §13, §14). The policy's `human_identity` knob names the human-only identity's forge
  id, required by `paths.control: human` and by a policy admitting no `sync` arrival (R-BTN-188,
  R-BTN-184, R-BTN-192). A chain with a null-domain writer never merges under `merge.reviews`
  (R-BTN-183). No repository-level secrets anywhere (R-BTN-180). `baton admin check-app create`
  makes the check App and the owner setting `check_app_id` records it (§12.7, R-BTN-66, §13.1,
  R-BTN-115). §12.1's rows name what each actor may do. A grant that delivers `forge-check` is
  offered no trusted leg and the reverse (R-BTN-115). G-BTN-144, S-BTN-124 and R-BTN-129's `match`
  follow R-BTN-186. `runners.delivers` holds the declaration; an API-key runner never delivers
  (R-BTN-171, R-BTN-159). A trusted leg's action is idempotent on its subject or names its run
  (R-BTN-181, R-BTN-182). R-BTN-76 defines a reading's signature (`baton-reading@1`). A break-glass
  line satisfies nothing where it does not meet `human_key`. A policy admitting only
  `trusted-runner` for `git` on an ejected-source repository is refused, and the hold's lift
  follows R-BTN-186 (R-BTN-188, R-BTN-171). `nonce` is an idempotency key; `dry_run` names what it
  lists; R-BTN-186 counts no expedite and undoes no cancel; `approvers.members` routes and the two
  refusal codes are in §14; the policy scenario is S-BTN-197; the architecture page and README
  read as the rules do. Noted for later parts: R-BTN-130's closed list and its italic note (part
  3), a runner's `delivers` flag in the CLI tree (part 3, B-157), readings' `signed` (part 4), and
  Fieldhouse's spec requiring guarantees Baton no longer defines (a follow-up ticket, B-166's
  status).

- **2026-11-02 — review round two of the restructure's part 2** (one fresh reviewer, the diff and
  the impact list; round one's 52 fixes re-checked line by line: 51 closed in the text, the ejected
  source closed at policy time only). Blocking: `protected` could not be applied as S-BTN-197 and
  S-BTN-191 expected, since the new `human_identity` row refused `paths.control: human` while the
  knob was null and neither scenario set it, and the row's `protected` column was neither a value
  nor "no value". Majors: `human_identity` was typed as a forge user id, so `protected` on a `git`
  repository was unbuildable; it was "set by `approvers.members`" though every policy change needs
  `approvers.policy`; `check_app_id` was a per-repository owner setting written by an
  administrator's command with no route, for an App that serves one tenant; the trailing dispatch
  had no row once the `dispatch` entry that held its window was gone; the run-scoped attestation
  subject round one added was excluded by the rule's own subject shape; lifting another's hold or
  a bar was a human's in R-BTN-186 and an `owner`'s in §14 and R-BTN-129's `match`; the
  ejected-source refusal looked one way only, a snapshot ejecting the source under `protected`
  reopening the `refused` loop; and R-BTN-171's deliverers and R-BTN-182's rule `trusted` did not
  carry the checker's and the forge-check deliverer's exclusions. Minors: `Dispatch` "from the
  alarm's `waitUntil`" in "the Worker shell" and S-BTN-195's "by the Worker"; a per-grant refusal
  of a per-runner `delivers` and an unchecked "shares no domain"; a null-domain grant markable
  checker; the roles-clearing clause omitting the mark; `floors` "not met now"; "untrusted runner"
  twice; no mechanical refusal of an API-key deliverer; README's courier keys; S-BTN-190's
  `policy` release reason; R-BTN-186 listing a cancel among the loosenings; `pr-verdict` under
  `cooperative` with a named fact reader never firing; "recorded as a discrepancy" by the fact
  reader; nothing handing the sync `check_app_id`; and two ticket notes contradicting the text.

  Fixed: `human_identity` is typed by forge (a forge user id, or on `git` the pusher identity the
  hook logs), has no preset value, is governed as every knob is, and its refusal is
  `invalid-params` naming it; S-BTN-197 and S-BTN-191 set it (R-BTN-188). `check_app_id` is an
  instance setting (`instance_settings`, `PUT /v1/admin/settings`) the admin command writes and
  the observation hands to the sync (§12.7, §13.1, §14, R-BTN-115, §4.3). `webhook_syncs` is keyed
  by repository and workflow and holds `window_until` and `trailing_wanted`, which the alarm reads
  (R-BTN-94, §13.2, §13.8). A work subject may carry the run, and a requirement asks for it with
  `run: this` (R-BTN-181). A lift of a hold or a bar is an `approvers.policy` approver's, in §14 and
  R-BTN-129 as in R-BTN-186. A snapshot that ejects the source while `outbox.git` admits only
  `trusted-runner` is refused `snapshot-rejected`, so a `protected` repository never ejects its
  source (R-BTN-188). The checker's and the forge-check deliverer's exclusions are stated where
  deliverers and rule `trusted` are defined, and `trusted` joins §6.6's gates (R-BTN-171,
  R-BTN-182, §6.6). `Dispatch` names the Durable Object class's wiring for the alarm (R-BTN-55);
  S-BTN-195 says the host shell. The forge-check exclusion is per runner (R-BTN-115); a null-domain
  grant is never marked checker, and clearing roles clears the mark (R-BTN-180, R-BTN-188).
  `floors` is judged "by the document after the change". "Untrusted runner" is gone. An API key's
  bearer never reaches `/v1/runner/outbox/*` (R-BTN-159, §14). `pr-verdict` is a pusher's where
  `sync` is admitted and the human-only identity's where not (R-BTN-192). Baton records a wrong-head
  `pr-merged` as a discrepancy (R-BTN-184). S-BTN-190, R-BTN-186, README, B-147 and B-157 read as
  the rules do. Noted again for later parts: R-BTN-130's closed list and its italic note (part 3),
  the CLI commands named here (part 3), readings' `signed` (part 4), and where `pushers`,
  `check_app_id` and `human_identity` live beside table 1.4 (part 4).

- **2026-11-02 — review round three of the restructure's part 2** (one fresh reviewer, the last;
  the diff, the impact list, round two's 23 fixes re-checked line by line and confirmed closed).
  No blocking finding. Majors: R-BTN-143 and S-BTN-123 said a post naming an older default-branch
  commit is refused `head-moved` by R-BTN-11, which checks only `parent_sha`, so the removed
  `base_sha` check had no replacement and `{sha: older, parent_sha: head}` moved the head
  backwards; an administrator matched no `approvers.*` entry yet granted and added owners through
  `/v1/admin/*` routes with no approver condition, past the gate `human-gates` promises; under an
  owner-tuned `outbox.git: [runner, trusted-runner]` on an ejected source a trusted-runner
  deliverer still looped the `refused` hold; and an apply wrote `attestations` whole, un-naming
  the fact reader's and a check-runner's `service:` keys. Minors: `check_app_id` reachable to
  `repo protect --print`/`--check` by no route and `--check` not verifying the required check's
  App; R-BTN-57 omitting `check_app_id` and `check-app create`; the grant `sync` flag's route an
  `owner`'s though R-BTN-186 calls it a loosening; "the author is trusted" in R-BTN-139; "by an
  owner" lift wording in R-BTN-171 and R-BTN-186 against §14's approver; the `webhook_syncs` stamp
  "written when sent" though the object writes in its transaction; "notification-caused"
  coalescing and an undefined "pending" for the mirror; `Dispatch` wired through the Worker for a
  request; R-BTN-102 omitting delivery; `BATON_HUMAN_KEYS` in no host table; who installs the
  check App; §6.6's pipeline not naming rule `trusted`'s columns.

  Fixed: a post whose `sha` was an earlier head is `head-moved` (`board_snapshots` holds every
  head), and R-BTN-143 states the residual — a never-posted older commit is admitted only from a
  poster `inputs.board` trusts (R-BTN-11, R-BTN-143, S-BTN-123, this entry). An administrator
  matches an `owner` entry and no other; `POST /v1/admin/grants` and `owner_keys_add` are
  `forbidden` where `approvers.members` is human-only and the key is no `human_only` key it admits
  (R-BTN-188, R-BTN-57, §14). On an ejected source Baton offers a git entry to no `trusted-runner`
  grant (R-BTN-171, S-BTN-136). An apply keeps every named `service:` entry in `attestations`
  (R-BTN-188, S-BTN-197). The policy read answers `check_app_id`, `--print` prints the required
  check by name and App id and `--check` verifies it (R-BTN-180, §14); R-BTN-57 names the setting
  and the command; `sync: true` is an `approvers.policy` approver's (§14); R-BTN-139 says pusher;
  lifts are "an approver on `approvers.policy`" everywhere (R-BTN-171, R-BTN-186); the stamp is
  written in the deciding transaction (R-BTN-73); every workflow's dispatches coalesce and the
  mirror's pending dispatch is its row's `trailing_wanted` (R-BTN-94); `Dispatch` is the Durable
  Object class's wiring for request and alarm alike (R-BTN-55); R-BTN-102 lists delivery;
  `HumanKeys` is a host binding (R-BTN-55, §2.2); the check App is installed per repository whose
  `checks` names a course (§12.7); the pipeline reads `role`, `checker` and `delivers` for a
  trusted leg (§6.6). No further round: what remains is the owner's, in the PR body — and, as the
  reviewer noted for later parts, R-BTN-130's closed list and `owner.mcp-key.create`'s callers
  (part 3), the CLI tree's new commands (part 3), README's notice-courier lines (part 3), readings'
  `signed` (part 4), where `pushers`, `check_app_id` and `human_identity` live beside table 1.4
  (part 4), and `fact-legs` filed under Administrator in §14 (part 3).

- **2026-11-02 — the owner's answer on part 2's open items.** Asked the nine questions the PR body
  listed, each with a recommended option, the owner answered: "I'll take your recommendations."
  So, as rulings: an attestation about work carries no signature of its own, readings excepted
  (R-BTN-181, R-BTN-76); the preset is `protected-hardware` (R-BTN-188); B-156's rule stands in
  R-BTN-186, R-BTN-130 and R-BTN-154 following in part 3; `pushers`, `baton.pushers-degraded`,
  `course_sources` and the `human_identity` knob are the names (R-BTN-139, R-BTN-188); `human-gates`
  requires `human_key: hardware` and binds the break-glass line and administrators to it
  (R-BTN-189, R-BTN-188); `approvers.roles` is the knob's name; `std:checks@1` stays an optional
  writer (R-BTN-115); the review rounds' additions stand — the `Dispatch` binding and the window in
  `webhook_syncs`, the earlier-head refusal and R-BTN-143's residual, `baton admin check-app create`
  and the instance's `check_app_id`, no API-key deliverer, idempotent trusted actions, the
  null-domain writer, no repository-level secrets, ejected sources offered to no trusted-runner
  grant, an apply keeping named `service:` keys; and a Fieldhouse spec PR follows this merge
  (B-166's status). No candidate in the B-165 table was vetoed. The merge waits on the owner's word.

- **2026-11-02 — the restructure, part 3: the surfaces (B-166, PR #163; owner direction).** The third
  part of the rewrite the owner asked for after the whole-spec review of 2026-11-01
  (`docs/review/spec-simplification-review-2026-11-01.mdx`, B-155 to B-165; parts 1 and 2 above).
  This part rewrites §11.3 whole (R-BTN-129, R-BTN-127, R-BTN-130 / R-BTN-154), R-BTN-155's head,
  §12.1's session and MCP rows, §14's callers and the rows that name a surface, and every rule that
  names a CLI command, from the text on `main` (`2cc9bc7`), applying these rulings. The owner
  answered each question with the words in quotation marks; the sentence after each is the
  ticket's reading of that answer (the tickets are unsigned, so the readings are claims, as
  `CLAUDE.md` says):
  - **B-156, the owner: "Tighten, and undo own".** Written as R-BTN-186's rule in part 2; this
    part makes R-BTN-130 / R-BTN-154 derive from it. An MCP key is a delegated key acting as
    `owner` on one repository, narrowed to the ids listed at minting; each registry entry carries
    a `delegated` mark (`true` for an owner read and a tightening, `own` for the undoing of the
    key's own tightening, `false` for the rest) that `check:actions` keeps equal to R-BTN-186,
    and `tools/list` is the key's ids whose mark stands. The closed list ("its only writes add a
    hold and stop a leg"), its italic note and the `mcp: true` flag are gone; `owner.mcp-key.create`
    is an `approvers.members` action (R-BTN-188), so a key dies with the credential that minted it.
    Decided under the ruling, as the ticket's reading of it: a delegated key writes no attestation,
    a `std:decision@1` moving a ticket as a route does (R-BTN-116, R-BTN-181), and resolves no
    condition, a restart closing what Baton or a leg raised — ending a block or another's hold,
    routing, or setting a `parked` hold the key's own test never matches (R-BTN-163); and R-BTN-186's
    "restart a leg it stopped" is gone, a stopped leg being claimable again at once (R-BTN-119). R-BTN-39, R-BTN-12, R-BTN-57,
    R-BTN-119, R-BTN-163, §12.1, §12.2 and §14 cite R-BTN-130 and R-BTN-186 in place of the list.
  - **B-157** (the review's finding 6 and section 2.1, folded into B-166 by the owner's
    direction). R-BTN-127's tree holds every command the specification names under one grammar —
    `baton <noun> <verb>`; under `owner` and `admin` a two-word verb `<thing> <act>` — and help
    at every level is generated from the registry's command table (R-BTN-129), so no command
    answers "not a flag of this command". Renamed, with `renamed:` exits as the twelve names
    before them (`baton run`, one of the twelve, survived in R-BTN-131 and is corrected there):
    `baton request` → `ticket request`; `baton tickets …` → `ticket …` (one noun for a ticket, whether the command
    reads Baton or writes git); `baton board` → `repo board`; `baton attest` → `attestation add` |
    `revoke`, with `decision answer` for the common case; `admin repos` → `admin repo list`;
    `admin revoke` → `admin key revoke`; `admin resync` → `admin repo resync`; `owner grants` →
    `owner grant list`; `owner key grant` and `owner key create --api` → `owner grant add`; `owner
    override` → `ticket hold` | `unhold` | `expedite` | `cancel`; `owner resolve`, `owner route`
    and `owner ticket adopt` → `ticket resolve`, `ticket route` and `ticket adopt` (the actions
    `owner.resolve` and `owner.grants.flags` are `ticket.resolve` and `owner.grant.flags`); `owner
    bars follow` → `owner bar follow`; `owner owners add | remove` → `owner owner add | remove`;
    `admin resource set` → `admin reading set`. Added, from parts 1 and 2: `owner grant role`, `owner grant
    flags`, `owner policy set | apply [--dry-run] | show | diff | log`, `repo protect --print |
    --check`, `repo policy`, `runner start --delivers`, `decision list [--all] [--watch]`,
    `admin check-app create`, `owner consent`, `owner sync-key`, `owner sync want`, `admin key
    hostname`, `admin settings set`, `human-key add | revoke` (R-BTN-185's route, which had no
    command), and a key route for `admin repo resync` (`POST /v1/admin/repositories/{repository}/resync`,
    destructive). Gone with B-159: `owner courier add`, `admin courier add`,
    `courier start`.
  - **B-165, the owner: "Take review's default"**, for the one candidate of this part's sections,
    table 1.1's last row: `dashboard` and `owner-session` are one principal, `session`, carrying
    its minting key's role, the role check living in `authorize` where it already was
    (R-BTN-129, R-BTN-155, §12.1, §14). What it loses: nothing; an entry's `callers` says which
    roles of a session it admits.
  - **§14.** `GET …/fact-legs` sits with the repository reads, its caller the fact reader; the
    outbox group is "Deliverers and instruments"; the callers legend names `session` and
    `delegated`; the `resolve`, `adopt`, `attestations`, `overrides`, `bars/{id}/lift`,
    `mcp-keys`, `/v1/actions` and `/v1/mcp` rows say what a delegated key reaches.
  - **B-155's item 5** (a cheaper adopt after a course rename) is R-BTN-64's already: Baton maps
    a renamed station or leg by `renamed_from` itself. R-BTN-39's adopt now says so; only a
    station or leg the new file lacks waits for an adopt.
  - No rule, scenario or gate is retired. Changed §15 rows: S-BTN-97, S-BTN-100, S-BTN-101,
    S-BTN-186 and S-BTN-192 (new cases), and by the renames alone S-BTN-58, -67, -131, -166, -172, -175, -189; G-BTN-117,
    G-BTN-121, G-BTN-144, and the OAuth spec's G-BTN-157. The test files that name a renamed command (`S-BTN-166.reads`,
    `S-BTN-172.ticket-check`, `S-BTN-175.request`, `S-BTN-189.ticket-commands`) test the built
    CLI and move with it in B-157's code item; none changes here.
  - Outside the spec: `spec/BATON_MCP_OAUTH_SPEC.md` (its grants are delegated keys under
    R-BTN-186; `session` for the owner role; the scopes), `docs/context/vocabulary.mdx` (action,
    session, delegated key), `docs/context/architecture.mdx` (one registry, one check),
    `docs/context/design-brief.mdx` (what an owner's session may do), and README's code map,
    which names R-BTN-163 in place of the retired notice couriers. The pages that teach the
    built CLI (README's usage, `docs/standard-courses.mdx`, `docs/runbooks/register-baton.mdx`)
    keep the built names until B-157's code item renames them. Tickets: B-155, B-156, B-157,
    B-165 and B-166 record what this part wrote; B-7, B-23, B-25, B-38, B-46, B-47, B-56, B-59,
    B-73, B-75, B-76, B-113, B-116, B-118, B-120, B-121, B-123, B-124, B-129, B-130, B-140,
    B-146, B-147, B-154, B-161 and R3-1266 carry a dated note on what changed under them.

- **2026-11-02 — review round one of the restructure's part 3** (two fresh reviewers, the diff
  and the impact list; one on the text whole, one on the actors, the guarantees and the review's
  journeys). Blocking, found by both: `park`, the one tightening this part added to the
  delegated set, could not be undone by the key that set it — R-BTN-163 records that hold as
  `parked`, not `mcp:<name>`, and on `baton.retries` / `baton.contract` a park closes a Needs-you
  entry on a hold the key never set; and the OAuth companion's G-BTN-157 still guaranteed "holds
  only added". Blocking, one: the OAuth consent route let any owner's session mint an MCP key
  while R-BTN-130 now requires an `approvers.members` approver, an agent-reachable path to a
  human-gated credential under `protected`. Majors: `park` alone was an argument check that
  `authorize(principal, action, target)` cannot make; §14 marked *delegated* on some rows and not
  on others; a wrapped `baton attest` survived in R-BTN-191; S-BTN-100 still tested the removed
  `mcp` flag; `admin repo resync` was a key-signed command with only a session route; the
  attestations row's "session" was ambiguous once a session has two roles; the dashboard's
  Needs-you entry "takes the answer" under `protected`, where a session's writer is refused; the
  OAuth confirmation code followed the name `leg.stop`, not the destructive effect, so
  `ticket.cancel` was grantable to a bearer unconfirmed; OAuth consent under a human-only
  `approvers.members` was impossible and unsaid; the grammar statement did not produce `admin
  freeze | seal | export | import | state` or the plurals; `POST /v1/human-keys` had no command.
  Minors: a stale `mcp: true` and a fixed three-scope challenge in the OAuth spec; R-BTN-116's
  "moves no ticket"; `check:actions` naming prose as its oracle; no `roles` field for a session
  caller and no `notes` for a noun's help; `keys.json` with no slot for a human-only key; four
  Calls/Signs-as mismatches (`repo protect`, `admin key hostname`, `admin resource set`,
  `GET /v1/actions`); `mcp_keys.minted_by`'s wording; an MCP name reusable after revocation; `baton
  run` listed as renamed twice; the administrator's session's "loses nothing" overstated; `ticket
  claim` beside Baton's claim.

  Fixed: `park` is out of the delegated set — a delegated key resolves no condition (R-BTN-186,
  R-BTN-129, R-BTN-130, R-BTN-163, §14, S-BTN-101, the vocabulary page), put to the owner as
  decision 4's reading. G-BTN-157 guards "loosening only a hold or bar it set itself", and the
  consent route admits only a session whose minting key is an approver on `approvers.members`,
  omitting human-only repositories from the picker and refusing them `forbidden` (OAuth §5,
  §11, §13, G-BTN-157; R-BTN-130). §14's legend says an *owner* row admits a delegated key
  wherever the mark stands, and the `release`, `bars` and `route` rows say so. R-BTN-191 names
  `baton decision answer`. S-BTN-100 tests the `delegated` mark and the example. `admin repo
  resync` calls a new destructive key route, `POST /v1/admin/repositories/{repository}/resync`
  (R-BTN-11, §12.2, §14). The attestations row admits "an owner session (writer `owner`)", and
  the Needs-you entry takes the answer where the policy admits an `owner` writer, else names
  `baton decision answer` (R-BTN-116, R-BTN-163, §11.4, the design brief). The confirmation
  code follows §12.2's destructive set (R-BTN-155, OAuth §5, §7, §11, G-BTN-157, the OAuth
  Decisions line). The grammar names one-word verbs on the instance or the caller's own session
  and the plural only where the act replaces or ends the set; `owner owners add | remove` is
  `owner owner add | remove` (`owner.owner.*`), `admin resource set` is `admin reading set`, and
  `human-key add | revoke` joins the tree (R-BTN-127, R-BTN-185, §12.2). The OAuth spec's
  challenge and §13 read as R-BTN-130 does; R-BTN-116 says "answers no person's leg"; R-BTN-129's
  list is the mark's definition and `check:actions` checks against it; a caller entry is
  `{principal, scope, roles?}` and a noun may carry `notes`; `keys.json` maps `human` where
  custody allows and approver rows try the list's roles; the four rows read as §14 does; an MCP
  name is unique among every row, revoked ones included; `baton run` is one of the first twelve;
  the B-165 note and the PR body say the administrator's session's stated power narrowed to the
  rows the dashboard draws, and that `ticket claim` is git's claim beside Baton's.

- **2026-11-02 — review round two of the restructure's part 3** (one fresh reviewer, the diff,
  the impact list and round one's two reviews; all 37 round-one findings re-checked line by line
  and confirmed closed). No blocking finding. Majors: the ground given for keeping
  `ticket.resolve` from a delegated key ("every restart lifts a hold or routes") was false
  against R-BTN-163's `baton.stalled` row, and decision 4 passed it to the owner; the OAuth
  consent test was on the session's key, which a `human_only` owner key satisfies under
  `[human]` while the parenthetical said no session does; `human-key.revoke` took `confirm:
  true` but was absent from §12.2, as `attestation.revoke` had been since part 2; the registry
  and §12.1 had no principal for a `human_only` key, so `human-key.add`'s `callers` could not be
  written; R-BTN-130's "unique … revoked ones included" contradicted the OAuth spec's "unique
  among live grants" and S-BTN-137; whether the dashboard's answer to a person leg needs a
  confirmation code was said nowhere. Minors: OAuth §13's row, S-BTN-137 and its Decisions still
  said `leg.stop` and "three scopes"; the mark's definition gave `GET /v1/actions` `true` while
  its row said never an MCP key; an administrator matches an `owner` entry, which R-BTN-130's
  `minted_by` sentence overlooked; a `park` survived in B-56's note; `human-key`'s noun family,
  `keys.json` slot and the body's `signature` were half-specified; R-BTN-16's write rule covered
  `/v1/ui/*` while a session now writes `POST …/attestations`; one action answered on two routes
  with one `http`; nothing listed MCP keys.

  Fixed: R-BTN-186 states the true ground (a restart closes what Baton or a leg raised — a
  block, another's hold, a route, or a `parked` hold the key's own test never matches), and
  R-BTN-129, R-BTN-130, the part-3 entry and the PR body cite it. The consent route admits a
  session that is itself an `approvers.members` approver as R-BTN-188 reads a session — an
  `owner` entry, or a `key:` entry naming a key not `human_only`, never `human` — the request's
  repository list is narrowed to those, and R-BTN-185 says a session minted by a `human_only`
  key is an owner's session, never `human` (OAuth §5, §11, §13, G-BTN-157; R-BTN-130).
  `attestation.revoke` and `human-key.revoke` are in §12.2. `human` is a principal (R-BTN-129,
  §12.1's new row), `human_only` a mark on an owner key or a key of no other role (§12.1), the
  `human-key` noun is the human-only identity's, `keys.json` maps `human: <file>`, and the
  body's `signature` is the new key's SSHSIG over its public line. An MCP name is unique among
  live keys and grants; a hold or bar records the key's id (`set_by`), and the `own` test is on
  the id, so a later key of the same name undoes nothing of a revoked one's (R-BTN-130, OAuth
  §7, S-BTN-101). The dashboard's answer to a person leg is an unconfirmed act, named with its
  reason (§11.4, R-BTN-163). OAuth §13, S-BTN-137 and the Decisions name the destructive set
  and the open challenge; the mark's definition names the mechanically absent actions;
  R-BTN-130 says an administrator mints none; B-56's note reads as the rule does; R-BTN-16's
  write rule covers every session write and is marked changed; `ui` may carry the dashboard's
  own route beside `http`, and the router serves both (R-BTN-129); the grants read lists
  `mcp_keys` (§14, R-BTN-130).

- **2026-11-02 — review round three of the restructure's part 3** (one fresh reviewer, the last;
  the diff, the impact list, round two's 14 fixes re-checked line by line and confirmed closed;
  the reviewer hit the account's rate limit once and resumed on the owner's "Retry"). One
  blocking: the `own` test keyed on "the key's row id" while §13's actor convention held
  `mcp:<name>` and §13.2's `mcp_keys` had no `id` and was keyed `(repository_id, name)`, so the
  data model forbade the name reuse S-BTN-101 tests or, relaxed, reopened the hole. Majors:
  R-BTN-188's `key:` entry said nothing of sessions though OAuth §5 and R-BTN-130 cited it for
  that; §11.4's "every other action needs its code" contradicted the OAuth spec's
  non-destructive approval, request, status and denial, and `ui.logout`; the `human`
  principal's `repository` scope "where it is an owner" shut out the break-glass key R-BTN-188
  calls the only recovery. Minors: `added_by` against `owner_bars.set_by`; whether an
  administrator key may carry the `human_only` mark, which R-BTN-57 and two §14 rows tested;
  R-BTN-155's not-confirmed sentence missing the answer §11.4 added; R-BTN-179 and §11.4 not
  naming `mcp_keys`; `/v1/ui/messages` absent from the `ui` list; one tree cell naming one route
  for four actions; two ticket notes carrying statements round two retired; §13 unmarked in the
  impact list.

  Fixed: an MCP key has an immutable `id`, never reused; `mcp_keys` is keyed by it, its name
  unique among live rows; the actor is `mcp:<id>` everywhere a column holds one and the `own`
  test is on it, `hold_reason: mcp:<name>` staying for display (R-BTN-129, R-BTN-130, §13's
  convention, §13.2, the OAuth spec's §7 and §9). R-BTN-188's `key:` entry admits a dashboard
  session the key minted when it is not `human_only`, and S-BTN-192 runs the case. R-BTN-155's
  list is the whole list of confirmed acts, §11.4 says so, and the not-confirmed sentence names
  the answer, the OAuth consent acts and `ui.logout`. The `human` principal's scope reaches every
  repository a break-glass line satisfies (R-BTN-129, §12.1). R-BTN-57 and the two admin rows
  say a human gate opens on the owner route, never with an administrator key. R-BTN-179 and
  §11.4 name `mcp_keys`; the `ui` list names `/v1/ui/messages` and its `match`; the tree cell
  names the four routes; B-156's and B-73's notes read as the rules do; the PR body marks §13.
  No further round: what remains is the owner's (the PR body's seven numbered items).

- **2026-11-02 — the owner's answer on part 3's open items.** Asked the seven items PR #163's
  body listed, each with a recommended reading, the owner answered: "I'll take your
  recommendations." So, as rulings: `baton tickets …` is `baton ticket …`, one noun for a ticket
  (R-BTN-74, R-BTN-127); `baton request` is `baton ticket request` (R-BTN-131); `baton attest` is
  `baton attestation add | revoke`, with `baton decision answer` for a person leg's answer
  (R-BTN-116, R-BTN-181); a delegated key writes no attestation and resolves no condition
  (R-BTN-186, R-BTN-130); R-BTN-186's "restart a leg it stopped" is gone; the registry's MCP mark
  is the per-action `delegated: true | own | false` (R-BTN-129); and the review's sign-in and
  confirmation-code ceremonies stay as R-BTN-155 says, candidate decisions for later. No candidate
  in the B-165 table was vetoed. The merge waits on the owner's word.

- **2026-11-02 — the restructure, part 4: the capability ontology moved out, and the last
  candidates (B-166; owner direction).** The fourth and last part of the rewrite the owner asked
  for after the whole-spec review of 2026-11-01 (`docs/review/spec-simplification-review-2026-11-01.mdx`,
  B-155 to B-165; parts 1 to 3 above), written from the text on `main` (`e7fee93`). The owner
  answered each question with the words in quotation marks; the sentence after each is the
  ticket's reading of that answer (the tickets are unsigned, so the readings are claims, as
  `CLAUDE.md` says):
  - **B-162, the owner: "Nothing; move it out".** The whole ontology moves to the runner side;
    core matches capabilities by name only; route choice lives in `rank.mjs` and course
    instructions. R-BTN-174 is rewritten (§5.9, "capabilities are the runner's statement"): rule 4
    reads declared ∩ grant by name, a runner decides for itself what the keys and tools it holds
    amount to and declares it — the CLI runner while a check that tests them passes (R-BTN-121) —
    and Baton derives nothing. §6.10 keeps its number as a paragraph: which model and key a leg
    uses is the course's (`rank.mjs`, R-BTN-98; instructions and `agent_command`, R-BTN-131), a
    new provider needing no change to Baton. Retired: R-BTN-175 (the language, its validation,
    bounds, evaluator and conformance), R-BTN-176 (the atoms) and R-BTN-177 (route choices,
    hysteresis, `meters`, `advice`, `taken`, `BATON_ADVICE`, `BATON_TAKEN`). Gone with them:
    `.baton/ontology.json`, the board post's `ontology`, course entries' `route_choices`,
    `runner_derived`, `ontologies`, `route_last`, `claim_legs.route_choices_json` / `taken_json`,
    `not-derived`, the derived sets' alarm cycle and R-BTN-50's ontology row. R-BTN-75, R-BTN-99,
    R-BTN-100, R-BTN-108, R-BTN-110, R-BTN-120's table, R-BTN-121, R-BTN-126, R-BTN-131, R-BTN-134,
    R-BTN-144's table, §6.6, §11.4, §13, §14 and G-BTN-5 follow. The code goes in B-167.
  - **B-165, the owner: "Take review's default"**, for each candidate this part's sections held:
    - *Seats, bills, capacity* (table 1.2): a capability with a capacity, its seats held by the
      claims whose running leg requires it, refused past capacity by rule 11 `capacity-full`
      (R-BTN-178 rewritten; an administrator's `baton admin capacity set`, `PUT
      /v1/admin/capacities`, `capability_capacity`). The review named rule 4; rule 11 keeps its
      number and its own refusal, since a full capability is not a missing one. `bills`,
      `claim_bills`, `instance-busy`, resource and instance capacities and the `host` scope go.
      What it loses: a runner billing several seats, or a chosen instance, per leg, and a Baton
      count of the claims spending an account (a claim's reports carry it, R-BTN-99); one
      machine's singleton becomes a lock the runners there share, each declaring the capability
      only while its check can take it.
    - *Resource scopes and `atoms_from`* (table 1.2): `service` and `account` only; every runner
      granted on a repository has the same usable instances; `uses`, `refused_uses`,
      `runner_instances`, the `runner` and `host` scopes, `atoms_from` and the administrator's
      7-day override go, an administrator's reading being one more instrument's (R-BTN-76,
      R-BTN-77, R-BTN-126). What it loses: a block for one runner alone, and an administrator
      pinning an instance's state against its instruments. `state` and `measure` kinds stay: the
      review's replacement did not name them.
    - *Readings' `signed`*: the reading's SSHSIG (`baton-reading@1`) and the `readings` knob's
      `signed` go; a reading is authenticated by its request like every attestation (R-BTN-76,
      R-BTN-181, R-BTN-188). The writers a trusted leg's readings admit post signed requests
      already. What it loses: a policy counting a runner's reading toward a gate only when posted
      with its SSH key rather than its API key.
    - *Table 1.4's owner settings*: `required_independence` removed (the course file's
      `no_chain_from`, as protected as the course, R-BTN-106); `trigger_workflows` removed (the
      forge dispatches only a workflow on the default branch that declares a manual dispatch,
      R-BTN-94); `report_horizon_h` a constant, 6 hours (R-BTN-99); `atoms_from` gone above. Kept,
      each naming a place or a choice that differs between deployments: `transcript_repos`,
      `artifact_buckets`, `leg_log_root`, `unblocked_trigger`, `weight`, `checks`,
      `check_runners`, `api_keys`. R-BTN-66 now says where three values beside its lists live:
      `human_identity` a policy knob, `check_app_id` an instance setting, `pushers` an owner
      setting that adds forge authors, its addition a loosening. What it loses: an owner adding
      a chain rule to a sourced course whose file lacks one; an administrator's allowlist of
      dispatchable workflows; a course keeping reports longer than 6 hours.
    - *The adoption actors* (table 1.1: the mirror key, shadow mode, legacy runners, adoption
      requests, cutover, `reap_after`, the `legacy` credential): §16 is an appendix that ends
      when docs retires its mirror, on which day it, every *adoption* mark in §13 and §14, the
      *adoption* rows of §15 (S-BTN-14, S-BTN-16, G-BTN-8, -9, -19, -22, -35, -41) and the
      mirror's places in R-BTN-73, R-BTN-88, R-BTN-93 and R-BTN-94 are deleted in one change.
      The mirror's columns, key role, route and drop rule carry the mark now. What it loses:
      nothing after docs retires its mirror.
  - Retired: R-BTN-175, R-BTN-176, R-BTN-177; S-BTN-139 to S-BTN-155; G-BTN-159, G-BTN-160,
    G-BTN-161 (the tables below). Changed §15 rows: S-BTN-21 and G-BTN-162 (capacity), S-BTN-45
    (an administrator's reading after a probe's), S-BTN-61 (no `uses`, no bill), S-BTN-63 and
    G-BTN-90 (no `required_independence`), S-BTN-91 (blocked for no runner until every instance
    is down), S-BTN-122 and G-BTN-142 (no bills), S-BTN-181 (no `signed`), G-BTN-5 (an ungranted
    capability), and by the *adoption* mark alone S-BTN-14, S-BTN-16, G-BTN-8, -9, -19, -22, -35,
    -41. Test files: `S-BTN-139.ontology`, `S-BTN-147.route-choices` and `S-BTN-147.runner-half`
    test retired rows and stay in `RETIRED_TESTS_ALLOWED` until B-167 deletes them;
    `S-BTN-45.block-edges` and `S-BTN-63.no-chain` test the built behaviour and change in B-168;
    S-BTN-21 has no test file yet (B-106).
  - Outside the spec: `scripts/check-spec.mjs`'s `RETIRED_TESTS_ALLOWED`; `docs/context/vocabulary.mdx`
    (capability; capacity and seat; the gate), `docs/context/architecture.mdx` (capabilities are
    names, matched). The pages that teach the built code (README's code map,
    `docs/runbooks/register-baton.mdx`, `docs/standard-courses.mdx`) follow B-167 and B-168.
    Tickets: B-167 and B-168 filed for the code; B-106 rewritten for a capability's capacity,
    with a map of its old items; B-104 and B-105 carry supersession maps of their spec half;
    B-162, B-165 and B-166 record what this part wrote; B-10, B-15, B-21, B-46, B-47, B-107,
    B-123, B-142, B-145, B-146, R3-1215, R3-1235, R3-1254, R3-1269 and R3-1272 carry a dated note.

- **2026-11-02 — review round one of the restructure's part 4** (PR #164; two fresh reviewers,
  given the diffs as patch files, the PR body with its impact list and eight owner items, and
  different angles: the whole text; the guarantees, actors and journeys). Reviewer A: 4 blocking,
  5 major, 10 minor; reviewer B: 1 blocking, 7 major, 6 minor, much of it the same finding twice.
  Findings: removed facts left in R-BTN-99 (the caller's `host` instances), §14 (the heartbeat's
  `uses` / `refused_uses`, the claim's `refused`), §13.7 (`instance_readings.signature` /
  `nonce`, `resource_fleet` counting runners), R-BTN-50 (a claim's billings) and G-BTN-88
  (billings); seats recomputed from the current course and ticket, so a mid-leg snapshot could
  seat two holders of an exclusive capability, and the claims counted unnamed; one tenant-wide
  pool keyed by a course-vocabulary name; the per-machine singleton's `check` unable to hold a
  lock through a leg; §16's end clause promising a one-change deletion over an incomplete list,
  the `refs.*` knobs' `mirror` writer among the gaps; `unblocked_trigger` able to name any
  dispatchable workflow, a deploy among them, without being a loosening; what a funds gate tests
  once the field reading was retired, and an administrator's writer class; S-BTN-20 assuming the
  retired `runner` scope; `full` without a source, a wake-up rule or a view bump;
  `launch-candidates` offering a full capability; R-BTN-75's per-runner resource blocks;
  S-BTN-19, S-BTN-44, S-BTN-21's lowering step; three Decisions lines; R-BTN-53's `unknown`;
  R-BTN-57 and R-BTN-66 not naming capacities; a capacity's name unvalidated; the architecture
  page's "alarm cycle"; no path from `rank`'s advice to a leg; the decision's claim that every
  trusted-reading writer signs its requests; B-167's "refused as unknown fields" breaking older
  CLIs; B-168 missing the built `worker` scope's registrations, `.baton/baton.json`'s
  `report_horizon_h`, the claim's `refused`, `resource_fleet` and the readings' columns.
  Fixed: R-BTN-99, §14, §13.7, R-BTN-50 and G-BTN-88 now state the new facts; seats are stored
  in `claim_seats` from rule 4's matched set (the ticket's clause and the leg's) at the claim
  and each `advance`, never changed by a later snapshot, the active and fence-pending claims
  counted, deleted at the end or the fence (R-BTN-178, §13, B-106); setting a capacity is the
  administrator's statement that the name is one thing tenant-wide, with the courses declaring
  its type printed for confirmation, a role, `credential:`, `runner:` or bare `human-operator`
  refused, and the shared pool named as the accepted cost; the CLI runner's `lock: <path>` on a
  capability holds the machine's singleton from claim to leg end (R-BTN-121, R-BTN-178);
  §16's end clause makes the inventory a search over *adoption* marks and the named terms, names
  the passages it returns, and retires the `mirror` writer with a policy schema version, and the
  remaining mirror columns, register fields, caller and route carry the mark; the unblocked
  trigger's workflow must declare the `tickets` input, and setting it is a loosening (R-BTN-94,
  R-BTN-186); a requirement on an instance takes each admitted reading as one attestation, the
  short form reads the state, and an administrator's reading is writer class `admin`
  (R-BTN-76); a runner's own spent subscription ends `blocked` on its capability; `full` reads
  `claim_seats`, writes no block, wakes no one, bumps `instances_version`, and `launch-candidates`
  leaves a full capability out; R-BTN-75, R-BTN-53, R-BTN-57, R-BTN-66, R-BTN-174 (wildcard
  grants), §6.10 (no Baton channel carries `rank`'s advice to a leg), S-BTN-19, S-BTN-20,
  S-BTN-21, S-BTN-44, G-BTN-162, the three Decisions lines and the readings decision's loss
  corrected; `docs/context/architecture.mdx`'s freshness bullet rewritten without the alarm
  cycle; a Migrations entry, "part 4's retired fields", ignores and logs the retired wire fields
  until no client sends them; B-106, B-167 and B-168 carry the rest. `docs/context/product.mdx`
  and values 12 still speak of "one alarm cycle"; they are the owner's words and are left for the
  owner.

- **2026-11-02 — review round two of the restructure's part 4** (PR #164; one fresh reviewer,
  given round one's two reviews, the round-one fix as a patch, the whole diff and the PR body).
  Of round one's 33 findings, 24 were confirmed closed and 9 partly closed. New: 3 major, 12
  minor. Findings: the CLI runner's `lock` taken before a claim but not before an `advance` into
  a leg requiring it, and released at different points by R-BTN-121 and R-BTN-178; a full
  instance requirement read two ways — by the instance's state, or reading by reading — with
  `count` met by one writer's two readings; §16 retiring the `refs.*` `mirror` writer through a
  "policy schema version" the spec does not define, reinterpreting stored versions without an
  approver; adoption passages the inventory search misses (§12.7's `mirror_workflow`, the
  heartbeat's `mode`, the webhook, seal and `events` rows); rule 11, step 4 and the why-not
  sentence not naming the ticket's clause or `claim_seats`; a fence-pending silent reap
  releasing seats at once; G-BTN-88's seat clause untested by S-BTN-61; the Migrations stop
  forgetting instruments and administrators; the trigger's input bound overstated and B-168
  having Baton read a workflow file; R-BTN-181's `nonce` on readings; `claim_seats` unnamed in
  the export and a seal passing over a fence-pending seat; the capacity confirmation listing the
  type's courses rather than the name's; a spent line's `capability` end looping; the vocabulary
  page; B-168's `uses` colliding with registration tokens'; the part-4 entry edited in place
  with round one's rows.
  Fixed: the lock is taken before a claim or an `advance` into a leg requiring it, the claim
  suspending rather than advancing without it, and held until the claim ends or leaves those
  legs (R-BTN-121, R-BTN-178, B-106); a full instance requirement ignores the state, `missing`
  meaning no admitted reading in force, `count` counting distinct writers' keys unless
  `distinct` names another field, with S-BTN-181's two new cases (R-BTN-76); the `mirror` value
  stays legal and inert in stored policy versions, omitted by `--print`, refused in a new
  version, marked *adoption* in R-BTN-188's table (§16); the five passages marked; rule 11 and
  step 4 read rule 4's set, the why-not sentence names `claim_seats`; a reap that is not
  fence-pending releases at once, the seats counted are `claim_seats`' rows, G-BTN-162 says so
  and covers the cross-repository count, G-BTN-88 loses its seat clause; the Migrations stop
  waits for every credential; the trigger's bound says what GitHub enforces and that the
  loosening gate is the bound elsewhere, and B-168 reads no workflow file; R-BTN-181 says a
  reading has no `nonce`; R-BTN-88 names `claim_seats` among what is not exported and the seal
  waits for no fence-pending claim; the confirmation lists the courses whose legs require the
  capability; a spent line's check must fail until it recovers (R-BTN-76); the vocabulary
  page's seat and the two capacities; B-168's exit criterion; the part-4 entry keeps its own
  rows, the corrections living in the review records.

- **2026-11-02 — review round three of the restructure's part 4** (PR #164; one fresh reviewer,
  the last, given round two's review, its fix as a patch, the whole diff and the rewritten PR
  body). Of round two's 15 findings, 13 were confirmed closed, C-3 closed in substance and C-2
  partly closed; of round one's findings round two left partly open, all closed but B-5 (the
  same point as C-2). New: 1 major, 8 minor, none blocking. Findings: a full instance
  requirement still read two ways — every reading in force, or a writer's latest — so a stale
  `measure` could open a funds gate against the same writer's newer reading, and "latest" not
  said per instance; R-BTN-181's `missing` naming `unknown` unqualified; §16's inert-`mirror`
  sentence deleted by the change it governs, in the present tense, with the `cooperative`
  column's default naming `mirror`; G-BTN-78 and S-BTN-50 not reflecting the seal's wait for
  fence-pending claims, which no ticket built; a claim answered for a `lock` leg the runner could
  not lock; no scenario for the lock; "running leg requires it" left in a Decisions line,
  R-BTN-178's recommendations bullet and B-106; R-BTN-94's "anything else is `invalid-params`"
  reading as Baton checking the workflow; B-168 claiming S-BTN-181, which needs B-146's store,
  and B-146's *Do not* line contradicting the spec; S-BTN-21 not testing a silent reap or a
  ticket-level seat.
  Fixed: for each usable instance and admitted writer's key, that writer's latest reading in
  force is one attestation, an older one never counting, `count` over the distinct keys that
  pass, with an S-BTN-181 case of an old 60 and a newer 30 (R-BTN-76); R-BTN-181's `unknown`
  applies to `requires.resources` alone; §16's sentence opens "On that day", makes the
  `cooperative` column the other three writers, names the knob in the refusal, and R-BTN-188's
  mark carries the inert value past the deletion; G-BTN-78 and S-BTN-50 test the seal's wait, and
  B-106 builds it; a claim answered for a `lock` leg it cannot lock ends `suspended` at once
  (R-BTN-121), with an S-BTN-73 case and B-106 items; the seat wording in the Decisions line,
  R-BTN-178 and B-106 now says stored from rule 4's set; R-BTN-94 leaves the input to the forge
  at dispatch; B-168 leaves S-BTN-181 to B-146, whose *Do not* line is noted void, with the
  requirement's reading; S-BTN-21 gains the silent reap and a ticket-level seat. The reviewer's
  verdict: with D-1 fixed, ready for the owner with only the PR's nine items open.

- **2026-11-02 — the security review's corrections** (PR #165,
  `docs/review/security-review-2026-11-02.mdx`). No owner ruling: each change makes two rules
  agree, or closes a gap in the direction the spec already took; the findings that need a design
  choice are tickets (B-170 to B-175). Changed: R-BTN-93's spliced first bullet is one sentence
  again (C1); the claim response loses `outbox?`, which no rule defined and R-BTN-171's own route
  replaces (C3); §2.3 names both forge-notification routes as outside the per-IP rule, and R-BTN-73
  caps their bodies at 26,214,400 bytes, refused `too-large` before any digest, with G-BTN-68 and
  the `too-large` row citing it (C4, S4); the pending sign-in cookie is `__Host-baton_pending`,
  matching the built session cookie (C5); §12's headline and R-BTN-15 say no push changes the
  state Baton holds for authority, the policy included, and name the attestations a push may move
  (C6); R-BTN-144's class 5 masks every bearer prefix Baton issues — `bps_`, `bds_` and the OAuth
  companion's `bmo_`, `bmr_`, `bor_` joining `brt_`, `bak_`, `bmcp_` — and R-BTN-84's replay
  keeps the provider's key only where R-BTN-144's allowlist names it (S1, in part; provider keys
  in leg output are B-170); R-BTN-114's `conclusions` map names exactly one `success` and one
  `failure` station, a change moving a station toward `success` (or removing or renaming a course's
  entry) is a loosening and the other way a tightening, R-BTN-153 sends a timeout to `failure`
  where no `neutral` is mapped, and R-BTN-188's sentence calls `checks` and its neighbours settings
  "kept outside the policy" rather than ones that "tune operation rather than trust" (S2); R-BTN-191's
  supersession names the machine key among the sync's posters (S6); R-BTN-16 sends
  `Cache-Control: no-store` on every authorized response and every response that sets a cookie or
  carries a sign-in code (U3). Scenarios S-BTN-42, S-BTN-68, S-BTN-98 and S-BTN-124 gain the
  cases; B-169 builds them. Not taken: S5 (the `protected` preset's `readings` row already tells
  owners to narrow what a gate reads, and instrument keys are administrator-registered); S8
  (counter checks refuse authenticators that report no counter, and a cloned key is a custody
  failure the deployment owns, §12.8); U2 (a leg is the sidecar's own OS user, which R-BTN-144
  already puts outside the boundary, and the fence's authority is Baton's holder query,
  R-BTN-26); the naming gotchas (renames cost more than they would save; §6.6 already marks rule
  12 unused).

- **2026-11-02 — review round one of the security review's corrections** (PR #165; one fresh
  reviewer, given the diff and the impact list). Findings: 4 major, 5 minor. Making an addition to
  `check_runners` a loosening put it under `approvers.policy` while §11, §14 and R-BTN-188 give
  registering a check-runner to `approvers.members`; R-BTN-153 sends a timeout to `neutral`, which a
  GitHub required check passes, and a map with no `neutral` left a timeout without a station;
  R-BTN-131's PR fallback named no branch, credential or `git`-forge outcome, and B-169 decided them
  beyond the spec with a scenario §15 lacked; forged notifications count in no failure bucket;
  the cap's unit, §2.3's dangling "capped instead", the `too-large` row and G-BTN-68; `no-store`
  missing `POST /v1/login`; every `checks` change gated, tightenings included, against the 2026-10-28
  decision that the brake stays easy; bookkeeping in this entry and B-169. Fixed: the
  `check_runners` clause dropped; the `failure` fallback; only a change toward `success`, or a
  removed or renamed entry, is a loosening; the cap in bytes, cited from §2.3, the `too-large` row
  and G-BTN-68; `no-store` on responses that set a cookie or carry a code; this entry and B-169
  corrected. Moved to tickets: the request command's fallback (C2, B-174: the PR reverts its
  R-BTN-131 and R-BTN-180 edits, so the two still disagree until B-174 lands) and the `neutral`
  pass (B-175). Not taken: counting forged notifications in a failure bucket, which §2.3 exempts on
  purpose ("CI tokens, App deliveries and forge notifications count in none") and the body cap now
  bounds.

- **2026-11-02 — the owner's rulings on the security review's tickets.** Asked to choose among
  the options B-170, B-171, B-174 and B-175 lay out, each with a recommendation, the owner
  answered: "I accept your recommendations". Changed: R-BTN-144 gains masking class 7 — every
  variable of the leg's environment whose name ends `_KEY`, `_TOKEN` or `_SECRET`, and every
  name `runner.json` `mask_env` lists — which archivers apply to transcripts and replay to its
  report, and the environment table's "kept" row cites it (B-170; rejected: a list alone, empty
  by default; leaving kept credentials unmasked); R-BTN-19 gains an administrator's fence clear,
  `claim.fence-clear` (`POST /v1/ui/claims/{id}/fence-clear`, destructive, confirmed, never
  delegated, logging `fence-cleared {admin}`), with §9.5, R-BTN-155's confirmed list, §12.2,
  §14 and G-BTN-14 naming it (B-171; rejected: bounding `fence_deadline` at two hours, which
  weakens the fence for every runner with a long lease); R-BTN-131's request command decides by
  the forge's answer — a protected-branch refusal pushes the commit to a side branch and
  opens a PR with the caller's forge credential (the branch, first inside `branch_pattern`, moved
  outside it on 2026-11-03, below) — and R-BTN-180 says the same, closing the contradiction (C2) PR #165 left open
  (B-174; rejected: reading the policy first); R-BTN-114's conclusions are `success`, `failure`
  and `timed_out`, with no `neutral`, R-BTN-153 sends a timeout or `exec` error to `timed_out`
  (else `failure`) and lets an agent reach only `failure` or `timed_out`, R-BTN-115 posts
  `timed_out` as GitHub's conclusion of that name (checks are GitHub only), and a
  loosening of `checks` is a station newly mapped to `success` or a removed or renamed entry
  (B-175; rejected: keeping `neutral` as an advisory conclusion; stating the gap). No `neutral`
  mapping was built, so no transition is carried. Scenarios S-BTN-4, S-BTN-68, S-BTN-98 and S-BTN-175
  gain the cases; G-BTN-93 names the set; four Decisions lines. B-5's agent-stations line is
  corrected. The four tickets now hold only their build halves.

- **2026-11-03 — review round one of the owner's rulings** (one fresh reviewer, given the diff and
  the impact list). Findings: 1 blocking, 2 major, 5 minor. Blocking: the request's side branch,
  inside the course's `branch_pattern`, made the request's own merged PR one of the new ticket's
  PRs, so `converse` arrived at once and R-BTN-25 continued the merged branch. Asked to choose, the
  owner answered "Outside pattern": the side branch is `baton-request/<ID>`, a `git` forge and any
  other refusal are reported in git's words, and S-BTN-175 checks that the merged request leaves
  the ticket with no PR. Major: S-BTN-68's two `checks` changes broke R-BTN-114's own validation
  (now a swap of `success` and `failure`, `forbidden`, and a dropped `timed_out`, accepted); the
  GitLab and Gitea delivery of `timed_out` contradicted R-BTN-115's "Checks are GitHub only"
  (dropped; R-BTN-114 says "a GitHub required check"). Minor, fixed: R-BTN-90 and §9.5 name the
  administrator's clear; the clear resolves `baton.fence-pending`, is drawn on the claim and on
  that condition, and is never a condition restart, with the `conflict` row; R-BTN-144's closing
  sentence says what masking covers, class 4 no longer repeats the AWS names class 7 matches, and
  the archiver's limit is named; B-175 and B-170 copy the spec's wording. Offered to the owner, not
  edited: credential names outside the three endings (`*_PASSWORD`, `PGPASSWORD`, `*_PAT`), which
  `mask_env` covers meanwhile.

- **2026-11-03 — review round two of the owner's rulings** (PR #167; one fresh reviewer, given
  the whole diff and the impact list). Findings: 5 major, 7 minor, none blocking. Major: G-BTN-20
  bound the process kill to `fence-cleared`, which an administrator's clear now reaches at once;
  the id allocators scanned only `branch_pattern` branches, so an open request PR's id could be
  handed out again; nothing stopped a `branch_pattern` matching `baton-request/*`; the clear's
  dialog understated the risk on a `session`-mode leg; the request command's forge was unnamed,
  though the command asks Baton nothing. Fixed: G-BTN-20 reads "before the runner reports
  `fenced`"; R-BTN-131's allocators scan `baton-request/*` heads and the command takes the next
  free id when the branch exists; R-BTN-190's validator refuses a pattern matching
  `baton-request/*`; the dialog names the `session`-mode case; the adapter is the one `--forge`
  names, else `github` for a `github.com` origin, and R-BTN-131 states the matched refusal
  messages. Minor, fixed: a request PR's merge by a human approves its ticket files (R-BTN-184,
  the `paths.tickets` row, `tickets-approved`); R-BTN-19's main sentence names the clear; a
  freeze does not refuse the clear, with an S-BTN-50 case; S-BTN-175's protected case, its
  missing exit status and the no-credential and existing-branch cases; B-170, B-171 and B-174
  match the spec; this history's 2026-11-02 entry no longer names the branch the round-one
  answer chose; R-BTN-183 counts a check run concluded `success`, never `neutral` or `skipped`,
  and B-175 changes the vendored `std:forge.check@1` enum in docs. Not taken: renaming the
  `baton-request/` prefix, which shares a string with the SSHSIG namespace `baton-request` but
  names a different thing in a different place.

- **2026-11-03 — more credential names, the sign-in preview and retirement.** The owner, asked
  whether masking should catch `*_PASSWORD`, `PGPASSWORD` and `*_PAT` by default: "Ok, please draft
  the spec change for this"; and, on B-172 and B-173 still holding their spec halves: "Please
  ensure all tickets required to implement the spec are ready to be picked up for
  implementation". Changed: R-BTN-144's class 7 adds names ending `_PASSWORD` or `_PAT` and the
  name `PGPASSWORD`, matched case-sensitively, with S-BTN-98's fixtures (B-170); R-BTN-155's
  sign-in binds in two steps — the login-links routes answer `{role, client_addr, age_s}` and bind
  nothing, the CLI asks `bind? [y/N]` with no `--yes`, and `{code, confirm: true}` binds — with
  §14's two rows and S-BTN-124's cases (B-172; the open question on `sk-`-only binding is
  untouched); R-BTN-47 gains *Retirement* (as round one below left it): final, in one transaction
  ending every session's reach, revoking MCP keys and OAuth grants with their tokens, requests and
  codes, sync and mirror keys, registration tokens, runner grants and check-runners, reaping
  active claims as a force-reap (fence-pending), dropping its outbox entries and deleting its
  wants and dispatches; every later call `not-found`, only its tombstone exported, a seed entry
  for it skipped, and the id never registered again; R-BTN-155, R-BTN-130, R-BTN-19, R-BTN-3,
  R-BTN-88's seal, §2.3's prune, R-BTN-140's consent, R-BTN-171 and the OAuth companion's §5,
  §7 and §9 cite it; new scenario S-BTN-198 (B-173).
  Two Decisions lines. Tickets: B-172 and B-173 now hold only their build halves; B-169's
  supersession item moved to B-146, which builds the store; B-175's vendored-enum item dropped
  (the read-back records GitHub's conclusions, `neutral` among them, and R-BTN-183 counts only
  `success`); B-140 and B-39 updated for R-BTN-183, R-BTN-184 and R-BTN-84.

- **2026-11-03 — review round one of the credential names, the sign-in preview and retirement**
  (one fresh reviewer, given the diff and the impact list). Findings: 4 blocking, 4 major, 4
  minor. Blocking: retirement sent its claims a `release` while revoking the grants their
  heartbeats need, so the message was never delivered and the claim never fenced; registration
  tokens and approved OAuth codes outlived it; "kept for export" contradicted R-BTN-88, which
  exports no events; a revoked mirror held the seal for good and the retired repository's wants
  kept dispatching. Major: the OAuth companion's lists of how a grant ends; the seed naming a
  retired id; B-76 still building a one-step owner bind. Minor: R-BTN-171's *Dropping*;
  `code_repos` consent lapsing on retirement; the preview's closing sentence and its
  failed-verification count; `_PAT` matching pattern variables; stale ticket dates. Fixed:
  claims reaped as a force-reap, fence-pending, and a heartbeat drops a retired repository's
  course instead of being refused; registration tokens, pending requests and codes revoked, the
  token exchange rechecking the repository; the export carries the tombstone alone; the seal
  and the event prune count live repositories only, and wants, trailing dispatches and the
  trigger are deleted; the companion's §5, §7 and §9; the seed skips and logs; R-BTN-171's
  *Dropping* names retirement; consent judged for a retired repository too; the preview
  sentence says the CLI previews, and a `not-found` is no failed verification; the `_PAT`
  cost stated; B-76 builds the owner's two steps and B-172 the administrator's; ticket dates.
  The `released:retired` end reason is withdrawn.

- **2026-11-03 — review round two of the credential names, the sign-in preview and retirement**
  (a new fresh reviewer, given the whole diff). Findings: 2 blocking, 2 major, 5 minor.
  Blocking: R-BTN-88's import refused the tombstone, since it holds no policy; the backstop,
  the mirror dispatch and later wants still dispatched for a retired repository. Major:
  revoking registration tokens revoked the credentials they registered, so a token-registered
  holder could not report `fenced`; whether the administrator's fence clear still reached a
  retired repository's claim was undecided. Minor: "each is fence-pending" overstated R-BTN-19;
  what a retired repository's owner rows confer; consents B gave could never be withdrawn;
  R-BTN-56 made retiring the owners' act; B-170 attributed case-sensitivity to the owner. Fixed:
  the export's `repositories` section and the import's policy check name the tombstone; one
  sentence puts a retired repository outside every rule that reads registered repositories
  (wants, dispatches, the alarm, the backstop, mirrors, the seal, the prune, limits, approver
  lists), with R-BTN-94, the backstop and R-BTN-93 saying so, and step 6 deletes its
  `webhook_syncs` rows, timers and consents; tokens are exhausted, not revoked; the fence clear
  is the named exception to `not-found`; a claim is fence-pending only where its runner is
  alive; owner rows confer nothing; R-BTN-56 says the owners have an administrator retire it;
  the attribution dropped. S-BTN-198 and B-173 follow.

- **2026-11-03 — review round three of the credential names, the sign-in preview and
  retirement** (a new fresh reviewer, the last round). Findings: 4 major, 2 minor, none blocking.
  Major: the alarm skipping a retired repository left its fence-pending claims with no deadline
  and no condition, and the seal both waited on them and did not count them; the holder queries
  fell under `not-found` while the former-path fence still relies on them; R-BTN-140's entry
  matched two repositories once the forge repository is registered again under a new id; B-173
  acted on stores no code has yet (MCP keys, OAuth, owner sessions, registration tokens,
  check-runners, consents, timers, the outbox), so it could not be picked up. Minor: "every
  dashboard session" took in the administrator's, who must still reach the clear; account
  instances kept listing the retired id. Fixed: the fence-pending claims are the one live part
  of a retired repository — the alarm's deadline and condition, the holder queries and the seal's
  wait reach them; the holder queries join the fence clear as exceptions to `not-found`;
  R-BTN-140 reads the live repository with that id, else a retired one whose entry never has
  reach; step 1 names owner sessions and keeps the claims on the administrator's dashboard;
  step 6 removes the id from account instances; B-173 builds retirement over today's stores and
  the "live repository" predicate, and each later store's step is noted in the ticket that
  builds the store (B-76, B-25, B-73, B-8, B-5, B-46, B-61, B-64), so every ticket can be picked
  up now. S-BTN-198 follows. B-172 is superseded into B-76, which builds the code sign-in flow
  for both roles: the two steps are built where the flow is.

- **2026-11-04 — the spec split into one file per section (B-179).**
  Rules changed: none.
  The owner, on the 7,500-line spec: "It's challenging for agents to work with such a large file";
  asked whether an index "pointing to the authoritative spec file for a list of topics" would help;
  and agreed the plan "keep cooperative, retire the legacy paths as planned, and then split the
  spec". `spec/BATON_SPEC.md` (blob `c6656dc`) moved into `spec/BATON_SPEC/`, one file per
  top-level heading — `00-front.md`, `01-…` to `16-…`, `90-load-bearing-assumptions.md`,
  `91-decisions.md`, `92-open-questions.md` — with no byte changed: the parts joined in name order
  have the old file's sha-256 (`ca8c0a92…5dd7849`), which `node scripts/spec-files.mjs --prove
  616e5d8 05b4945` shows. The only later edit is the front matter's two
  relative links, one directory deeper. `spec/BATON_SPEC.md` is now the generated index (`npm run
  spec:index`): each file, its subsections and the rules each defines, and every rule, scenario
  and gate id with its title and file; `check:spec` fails a stale index, a file in the directory
  that is not a part, or a part out of order or malformed, and
  reads the parts joined, as `spec:impact` does, which now names `file:line`. Ids and `§n.m`
  numbers are unchanged. B-179 asked for a hand-written topic table; review round one flagged the
  generated one as a deviation, and the owner ruled "Keep it generated" (2026-11-04).

- **2026-11-03 — R-BTN-193: git is never a lock or a counter.** The owner, after the process
  guards' third review round: "I understand that until the baton spec is fully realized, it may be
  beneficial to keep the pre-existing Git-based locking and sequencing mechanisms. However, I want
  the spec to be very clear that this is not how Baton is meant to be used. And it is merely a
  legacy to be phased out as soon as possible." R-BTN-193 states it beside R-BTN-1, names each
  legacy mechanism and the work that retires it (R3-1266 and B-120 for the git-lock ticket
  commands; B-176 for every next-free scan; the other repositories' own tools when they adopt
  Baton's), and R-BTN-74's ticket commands, R-BTN-131's allocators and R-BTN-31's numbering now
  say "legacy" where they are specified. The architecture page's allocator decision says the same.
  Logs and transcripts kept in git, which the owner named as a separate and less critical concern
  ("blob storage is a better candidate"), are not changed here.

- **2026-11-03 — R-BTN-74, R-BTN-127, R-BTN-31, §13: process guards against review-round
  thrashing (owner direction).**
  Rules changed: R-BTN-74, R-BTN-127, R-BTN-31, R-BTN-51, R-BTN-131.
  The owner: "I would like you to implement the process changes
  that prevent the sort of thrashing we are seeing now." The evidence was PRs #160 and #161, where
  six of the seven owner questions came from tickets, not code: tickets filed 2026-10-29 were
  built as written after later rulings (B-129 kept "listed under Needs you" after the 2026-11-01
  ruling, though a spec PR touched it on 11-02); tickets prescribed mechanisms that broke standing
  rules (B-129 had core read `prs`, against R-BTN-50 and R-BTN-33; B-110 asked Baton to store
  question text, against R-BTN-33); B-110 added two inputs read from git, commit trailers, with no
  word on who may write them (the security model's reach 3); long-lived branches collided on
  numbers (B-110 and B-107 both took migration 0028; B-129 and B-145 both took S-BTN-197); and
  restated rules drifted. Four guards follow. R-BTN-74: `ticket claim` refuses a ticket whose
  body cites a rule that a dated entry here amended after the ticket answered for it, until
  `--rules-reread`, which leaves a dated Status line; `ticket check` reports such tickets
  without failing. R-BTN-74: the skeleton gains `### Trust` and `### Invariants`, and
  `check.sections_since` (this repository: 2026-11-03) makes a ticket filed from that day without
  them a finding. The babysit skill brings in main when main changes `spec/` or `src/migrations/`
  and at least daily, and merges main before reviewing a PR more than a day behind. And a spec PR
  rewrites or strikes, in place, each live ticket clause an amendment contradicts. R-BTN-127's tree
  gains the claim's flag; R-BTN-31's new scenario and §13's migrations take the next free number
  at merge. S-BTN-189 and S-BTN-172 cover the commands and the check. Rejected: failing the check
  on stale tickets (most of this repository's live tickets cite a rule amended since they were
  filed, and every pull request would turn red at each ruling); requiring the new sections of
  tickets already filed.

  Review round one (two reviewers, fifteen findings merged) changed the guards. The first draft
  had a fifth: `ticket reserve` held migration numbers and scenario ids in `tickets/reserved.json`,
  and `check:spec` failed a number above a baseline the ledger did not hold. The reviewers found
  that the ledger never tied a number to its holder, that a branch could hand-edit its own copy,
  and that entries at or below the baseline and racing reservations went unchecked. The owner:
  "Wouldn't it be simpler to solve this if Baton also handed out ticket IDs?" — and B-176 files
  that: Baton hands out every identifier written to git from one sequence per repository and kind.
  The ledger, `reserve` and the check are removed, and until B-176 lands a migration or scenario
  number is the next free one at merge, the branch merging main first. A workflow change to give
  CI the whole history was proposed and declined: "These divergent systems must be resolved
  anyway." So the guards read git as a shallow clone gives it: `claim` runs `git fetch
  --unshallow` when a clone's boundary would date the ticket, and refuses naming the fix if it
  cannot; `check` skips the stale report with one line saying so, and lists as undetermined the
  tickets it cannot date for the sections check, never a finding. The stale reading had reset on
  any edit that was not a merge or a `tickets: …` commit, so the spec PR edits the skill asks for
  cleared it — B-129's own case; now a ticket answers for a rule only by the day it was filed (its
  `_filed` line, else its file's first commit, by author day) and by a later `rules re-read` note
  naming that rule, which a spec PR adds for the ids it handled. An entry amends only the ids its
  bold title names, not every id its text mentions, and `--rules-reread` takes those ids and
  refuses any other set, so it cannot be a reflex. The sections check had judged only tickets
  with a `_filed` line, which no hand-filed ticket has, and passed a heading left empty or holding
  the skeleton's placeholder; it now dates a ticket by its first commit and counts an empty or
  placeholder section as missing, and the skeleton's placeholders name no repository's ids or
  paths. R-BTN-51 names the `check` keys and cites R-BTN-74 for them; the same-day boundary (an
  entry the day of the ticket's answer is not after it) is stated.
  After the round, `tickets new` refuses an unfilled skeleton after the cutover instead of warning
  (`--trust` and `--invariants` fill it): a placeholder that reached the default branch would
  fail every open PR's `check:tickets` until someone filled it.

  Review round two (one reviewer, six findings) made each guard decidable where CI decides it.
  An entry here had amended only the ids its bold title names, and 53 of the 66 dated entries
  name none — the restructure's parts, the owner's rulings, every review round — so the stale
  report missed most amendments. The convention is now enforced going forward: `check:spec`
  fails an entry dated after 2026-11-03 whose title names no rule id and that has no `Rules
  changed: <ids>` line (or `Rules changed: none.`) directly under it, and the stale reading takes
  the ids of both; past entries are not rewritten, so entries dated on or before 2026-11-03 count
  only where their titles name ids, and R-BTN-74 says the report covers amendments from
  2026-11-04 on. CI's clone is depth 1, so the sections check had judged only tickets with a
  `_filed` line and listed every other one as undetermined; `check.sections_from_id` (here
  `B-176`) makes every ticket at or above that id carry a `_filed` line — a finding without one —
  and judges it by that line, so a new hand-filed ticket is decided in a depth-1 clone, while an
  older ticket without one is dated by its first commit as before. A request ticket and a child a
  leg files (`parent:`) are not judged — their course's legs write the work's own tickets — and
  `ticket request` writes the `_filed` line too (R-BTN-131). For the sections check a ticket is
  dated by the later of its `_filed` line and the first commit git shows, so a line copied from an
  older ticket cannot carry a new one past the cutover in a full clone. R-BTN-74 gains *What the
  guards trust*: the `_filed` line, the request tag, `parent:` and the `rules re-read` notes are
  claims the author writes, verified only by review, and a re-read note naming ids its author did
  not re-read is the author's false statement, which review catches, not the machine. B-176's
  `floor` reads the default branch and every open branch's head for every kind, as R-BTN-131's
  ticket scan does, with the duplicate check at merge as the backstop, and it cites §12.3 and
  `src/core/validate.ts` for validation, not R-BTN-16.
  Review round three (one reviewer) confirmed round two's six closures and found three problems in
  what round two added. B-176's PR filing had misread `ticket request` (it pushes first and opens a
  PR only on a protected-branch refusal, the B-174 Decision) and would have had two open filings
  rewrite one dependency's `**Used by:**` line; B-176 now has `new` open a PR first by the owner's
  "Yes" as a recorded departure for `new` alone, carry the new ticket only, and push and print a
  branch on a `git` forge. The `parent:` exemption claimed a leg's children were judged elsewhere,
  which `spec-to-tickets`' work tickets are not; children are now judged like any ticket, and the
  standard filing legs (`draft-ticket`, `bug-report`, `spec-to-tickets`' `decompose`) write both
  sections. The babysit skill names the `Rules changed:` line.
  An owner-approved fourth round (one reviewer) confirmed round three's six closures. R-BTN-193's
  legacy list named no work retiring the CLI's `claim | set | done` (R3-1266 retires only an old
  script), so B-178 is filed for it, after R3-1266; R-BTN-74 marks only `claim | set | done`'s
  push-retry and `new`'s next free id legacy, not `new` itself; the list cites R-BTN-131, R-BTN-31
  and §13 for the scans, not R-BTN-161, whose handler ids are not scanned. Machine-written children
  — a condition's handler ticket (`handles:`) and a call's child (`called_by:`) — are exempt from
  the sections check, and the filing legs write the `_filed` line. The transcript ticket first
  drafted here as B-177 moved to fieldhouse as FLDH-51, at the owner's word ("this belongs on
  fieldhouse, not baton core"), and was redesigned there as create-only objects keyed by session.

- **2026-11-03 — review round one of B-129's pickup** (PR #160; fresh reviewers, given the
  diff). Findings closed: a takeover skipped every frontmatter status check, so it overrode the
  git lock and parked or closed statuses as well as a false `available`; the board's `holders`
  left out legacy claims; "past its start" was judged from any station the path ever reached,
  not the current one; the history's `resume` read only the newest ended claim, so a review
  claim that pushed nothing hid the PR; the release's hand-off lacked what is left; a key
  problem was reported as Baton unreachable; the drop-PR refusal claimed a PR "still open" and
  could block `done`; `position-disagrees` fired on a release that kept its PRs and deduplicated
  against any discrepancy; a lease that had ended was reported as not ended. Fixed in R-BTN-74
  (the takeover overrides only a false `available`; the position is the board's ready station,
  else the newest reached; the key is judged first; the hand-off's lines are stated, with
  `set --note`; `done` is never refused), R-BTN-24 (the history read's `resume` across the
  ended claims, and who may read it), R-BTN-85's `position-disagrees` row (only when the posted
  `prs` lacks a PR Baton's record holds; both values carry the PR lists), R-BTN-127's CLI row
  (the flags are R-BTN-74's), the board and history route rows, and S-BTN-199.
  The reviewers also found that the ticket asks for the discrepancy under Needs you while the
  2026-11-01 ruling keeps position discrepancies off it. The owner ruled on 2026-11-03: "Keep
  your Decision" — the discrepancies list only, nothing adopted (R-BTN-85's row, Decisions).

  Review round two (one fresh reviewer) found round one's `position-disagrees` fix had core read
  the posted opaque `course.prs` and store both PR lists in the discrepancy, against R-BTN-50 and
  R-BTN-33. Reverted: the row fires on a posted `available` over a ticket the post places past its
  start, once per station, both values positions, so a release that kept its PRs logs it too —
  telling the two apart went to the owner, who ruled on 2026-11-03 to accept the extra entries
  ("Accept the extra entries"): no field for core, no reading of `prs`, until R3-1266 moves the
  claim onto Baton. Also closed: with no local course file the start was still
  any reached row (now the standard course's, R-BTN-131, else undetermined, R-BTN-74); a release
  not past its start without `--note` lacked its subject and `PR` lines (every release writes
  them, R-BTN-74); the 2026-10-15 Decision still said Baton's state is never a discrepancy (it
  names the git-lock `status:` exception, and the 2026-11-03 entry keeps only its own choice);
  the ticket commands copied the API-key shape and `send`'s key dispatch (one copy, in
  `cli/sign.mjs`); and R-BTN-24 restated the history route row and *reader* (it cites them).
  Review round three (one fresh reviewer) found round two's standard-course fallback ignored the
  repository's `default_course`, so a ticket at a build-app repository's start was taken over;
  an adjudicator reproduced it, and the owner chose "Fix, one more fresh round": the start now
  follows `default_course`. It also found core reading `display.status` (R-BTN-33) and resume
  records' `branches` and `prs` (R-BTN-50) against rules saying core reads neither; the owner
  ruled "Write narrow exceptions", each now in its rule, and R-BTN-85's row cites R-BTN-74 for
  "past its start".
  S-BTN-199's row follows.

- **2026-11-06 — B-183: opaque ticket versions.**
  Rules changed: R-BTN-5, R-BTN-11, R-BTN-34, R-BTN-62, R-BTN-74, R-BTN-84, R-BTN-147
  (R-BTN-35's rewording to "the ticket source is the truth about tickets" is B-183's decision
  (a), which the owner took on 2026-11-09 and is recorded in its own entry, with value 1's edit).
  Each posted ticket gains `version`, an opaque
  string of 1–128 characters of `[A-Za-z0-9._:+/=-]` whose meaning is the ticket source's own,
  compared by Baton for equality only (values 4: no ordering, no clock); a stable `key`
  (default the ticket's `path`), by which a dropped-and-replaced ticket is `renumbered`
  (first-class `renumbered` event, actor `sync`); and the
  board names its `source` — `markdown` or `custom`, and how it reads: `versions: "pinned"` (at
  a version) or `"current"` (as it is now), a declaration exporting `read(id, {version})`
  accordingly — refused at load without one — run on the runner like its other exports. The
  version contract is stated
  (R-BTN-74): a version changes exactly when something a runner reads of the ticket changes, and
  a digest of what `read` returns, optionally prefixed by the store's own stamp, is recommended
  over a timestamp alone. The markdown source is pinned by the ticket file's blob id at the
  posted commit — a blob id, not the commit's sha, so an unrelated commit changes no version —
  and behaves exactly as before; a ticket whose file is not at the commit is posted with no
  version at all, never a present-but-empty string §12.3 would refuse. A refresh may now add,
  close or change any ticket whose version
  differs from the row Baton holds, `version` an input of `row_hash` (R-BTN-11) — but only a
  body read at the head it refreshes: the post carries `read_sha`, the commit its tickets were
  read at, and a `confirm-only` re-post from a checkout behind the head (or an older CLI's post
  naming none) changes no ticket row, never rolling the cache back (review round 1); a refresh
  overtaken while its rows were hashed is refused by the new-head path's re-checks; the
  observation
  returns each live ticket's last accepted version for the source's own staleness judgement, and
  `tickets(ctx)` reads its store after the number (R-BTN-62's obligation on the source); the
  claim answer names the ticket's version and the source's way of reading, and the runner
  re-verifies by it before any leg runs (R-BTN-5, R-BTN-34); replay records the version and the
  digest of what `read` returned (R-BTN-84); a `custom` source with `versions: "current"` posting
  to a repository whose floors include `tickets-approved` is refused `invalid-params`, naming
  the guarantee (R-BTN-184). Scenarios S-BTN-206 and S-BTN-207.
- **2026-11-07 — §12.9 (new), R-BTN-73, R-BTN-106, §13, §14, §15** (B-134, OWASP ASI10 hole 7).
  Rules changed: R-BTN-73, R-BTN-106.
  A leg's scope — its ticket's home and `repos:` — is carried in the claim answer, audited at
  each leg's end by the runner from its own git (a cooperative aid, not a control: it runs inside
  the trust domain it audits), and cross-checked by Baton against the forge's push deliveries
  for the owners' `worker_pushers` logins (the control). `scope-exceeded` findings (reported
  with the claim) and `unclaimed-write` findings (a push no active claim covers) are listed
  under Needs you until an owner resolves each; `scope_policy: hold` holds the ticket. R-BTN-73
  states the one thing besides the want a delivery produces; R-BTN-106 states the leg-end audit.
  `code_repos` (R-BTN-140) is not built yet, so until it is the scope holds every `repos:` entry
  that resolves to a forge path on the home's forge host, as R-BTN-92 reads a short name.
  S-BTN-202's row follows.

- **2026-11-08 — R-BTN-24, R-BTN-63, R-BTN-69, R-BTN-81, R-BTN-106, R-BTN-123, R-BTN-128, R-BTN-144,
  R-BTN-180, R-BTN-181, R-BTN-183, R-BTN-188, R-BTN-189, §13, §14, §15** (B-185, B-187).
  Rules changed: R-BTN-24, R-BTN-63, R-BTN-69, R-BTN-81, R-BTN-106, R-BTN-123, R-BTN-128, R-BTN-144,
  R-BTN-180, R-BTN-181, R-BTN-183, R-BTN-188, R-BTN-189.
  From the owner's design session on runner placement and leg isolation. The owner asked "Does
  each leg attempt have a unique execution id?" and agreed to a first-class one ("Yes"): every run
  gets an opaque `run_id` minted at its start (R-BTN-63), carried by the history, the resume
  record and the run list, exported as `BATON_RUN_ID` and `BATON_SESSION_ID` (R-BTN-144, R-BTN-123),
  and keying leg-log paths under the tenant's host (R-BTN-128). The owner then ruled, for Fieldhouse: "I don't think it makes sense for the
  initial iteration of fieldhouse to claim guarantees against a compromised runner if the leg
  processes are sandboxed. That may come later if necessary." Offered a choice between counting
  review independence by a label the runner reports per run, a second dispatcher on its own key,
  or dropping the domain rule, the owner answered "yes" to the first; and asked that Baton "be
  completely agnostic regarding how runner sandbox legs, if at all". So a policy may list grants whose domain is per run
  (`domains.per_run`, R-BTN-180): their runs carry single-use labels Baton compares and never
  interprets; `std:wrote@1`, `std:ran@1` and `std:review@1` carry the grant's domain and the run's
  label as separate fields (R-BTN-181), a labelled run's attestations superseding only their own
  label's, and independent review compares them (R-BTN-183) — a label counting only under a
  repository that listed the credential, and two runs by one runner key always one domain; `no_chain_from` (R-BTN-106) refuses a listed
  credential only within one claim or against its unlabelled runs. A run carries its grant's domain and its label as separate fields,
  and a labelled run and any unlabelled run on the same domain count as one, whichever key made
  either, so listing or un-listing never makes a grant independent of
  itself; only an `approvers.policy` change lists a credential, never a trusted-runner, checker or
  domainless one, and its dry run names what the change disables (R-BTN-188). Review: round 1 (two fresh
  reviewers) found the cross-version self-review, the inert `no_chain_from` and the leg-log
  directory in the claim reply; round 2 (one) the same-host second key and B-187's drift; round 3
  (one) that a listed key's second review would supersede its first, that a multi-repository
  ticket's labels counted under a policy that never listed the key, `no_chain_from` admitting an
  un-listed key on its old label, and re-domaining as a way to self-independence. All fixed before
  merge. `independent-review` counts labelled runs as their own domains, and §12.8's outside list
  says it does not withstand a compromised runner of a listed credential or a leg that can act as
  it (R-BTN-189).
  S-BTN-204 and S-BTN-205's rows follow.

- **2026-11-09 — R-BTN-189, §12.8, §15** (B-187).
  Rules changed: R-BTN-189.
  The first draft of the 2026-11-08 entry added a weaker `independent-runs` beside an
  `independent-review` that never held with a listed credential. After a runner-trust audit the
  owner accepted collapsing it ("I accept all recommendations"): the split rested on a leg being
  able to act as its runner. `independent-review` counts labelled runs as their own domains; the
  `domains.per_run`-empty condition and the floor case are gone; S-BTN-205 follows.
- **2026-11-11 — §2.1's one alarm is kept by every request** (B-229).
  Rules changed: R-BTN-9.
  After the reaper's fix was deployed the twelve claims stayed held, and a live tail showed no
  alarm firing at all while requests kept arriving. The alarm was set only by a start that found
  none, so one the platform had stopped firing was never set again. Every start, and a request
  at most once a period, now sets a missing or more than two periods overdue alarm for the next
  period.

- **2026-11-11 — R-BTN-6 and §9.5's reaping** (B-229).
  Rules changed: R-BTN-6.
  On 2026-11-10 the board still listed twelve claims of `oc-vltava2-vm0` whose leases had ended
  between 2026-10-30 and 2026-11-06, and claim 123 on B-150 outlived vltava2's runner until it
  was ended by hand. The alarm ran the reaper and every other step of its tick in one
  transaction, so any step that threw rolled back every reap, every minute; and a restarted
  runner, a new session with a new state file, never saw the claim its predecessor left. The
  reaps now commit on their own, each claim's apart, and a failing tick names its step; a runner
  that starts ends what its host's earlier sessions still hold once their leases are lost.

- **2026-11-10 — §8.3's immediate stop** (B-227).
  Rules changed: R-BTN-72.
  The first leg vltava2 ran through the E2B executor did not take an immediate stop: the
  standard stubs never passed `ctx.signal` to their agent, so no release reached a safe point,
  and the hard stop killed the runner's call but left the session — the sandbox ran on, its
  agent spending its model key, and the claim held. The stubs now stop their agent on the
  release, and the hard stop stops the session. Retired text: "a leg child that will not take
  the release has its whole group killed after ten seconds (the lease-loss mechanism)".

- **2026-11-10 — R-BTN-96** (B-226).
  Rules changed: R-BTN-96.
  The sync had posted no board since 2026-11-07: its GraphQL read of fieldhouse#16 and #17's head
  check suites was refused (`Resource not accessible by personal access token`), and any error
  failed the sync. GitHub offers fine-grained tokens no Checks permission, and public baton read
  without it. The owner, 2026-11-10: "I would very much prefer to use fine-grained personal access
  tokens instead of creating a GitHub app. Because anybody using Baton would then need to create a
  GitHub app." An answer whose errors all refuse check suites now stands, and that repository's
  checks are its heads' Actions workflow runs. Retired text: "an answer with `errors` fails the
  sync."

- **2026-11-11 — R-BTN-131: a fix from the gate's red must push** (B-231).
  Rules changed: R-BTN-131.
  B-167's fix legs on vltava2 reached `fixed` four times without a commit, and each time the
  `run-tests` gate tested the unchanged tree again and recorded red, up to the course's 30 runs.
  A `fix` run from `pr-open` or `fixed` now reads the ticket's PR branch heads before its agent
  and after; unchanged, the leg fails (`cannot-finish:transient`, a counted attempt, so R-BTN-122's
  backoff and hold reach the owner) instead of reporting a fix. From `reviewed` nothing changes:
  a fix may answer a review's findings without a push. The other candidates were rejected: the
  gate comparing its tested tree with its last red marker's (a station-function change for the
  same signal), and a fix leg's own time ceiling (R-BTN-167's leg deadline already bounds a leg).

- **2026-11-11 — R-BTN-131: a run-tests run that never reached the tests is no verdict** (B-230).
  Rules changed: R-BTN-131.
  On vltava2 every `run-tests` gate of B-167 ran in a leg checkout without `node_modules` and
  ended `sh: 1: vitest: not found` (exit 127), which the gate recorded as `Baton-Tests: red`: five
  red markers sent fix legs after code that was never tested, until the ninth ran into the
  executor's leg timeout. B-168's gate then outlived the 240 s bound, red again. R-BTN-131 now says
  what the gate's verdict is: the script's own exit. Dependencies declared and none installed, the
  shell's 126 or 127, npm's missing script, and a run that outlives the bound fail the leg
  (`cannot-finish:transient`, a counted attempt) with no marker. The bound is a setup failure,
  not red, because a hung test is caught by the runner's per-test timeouts as a failure the
  script reports; a whole run that outlives the bound says the environment or the bound is short,
  which no fix leg can change. Retired text (the stub's): "a timeout or output overflow is red
  too, named" — output overflow stays red.

- **2026-11-09 — R-BTN-182, §12.8** (B-184).
  Rules changed: R-BTN-182.
  The owner: "I don't want the merge leg to be different from the other legs for the plain baton
  scenario. For field house, we already have sandboxing, so it requires no special custom
  infrastructure beyond potentially a dedicated sandbox Docker image. Even that might be
  unnecessary." A trusted leg's `run.mjs` override runs as any leg's code does, by the runner's
  own means; the `bubblewrap` requirement and the refusal where no sandbox exists are retired
  (they were never built). It still may only add refusals, R-BTN-183 applied afterwards. That the
  override cannot reach the trusted runner's credential joins §12.8's list of what the deployment
  must make true. Retired text: "It runs in a sandbox with no network, no credential, a private PID
  namespace and `/proc`, the computed diff as its only input, a fixed time, and no checkout, `.git`
  or home directory (`bubblewrap` or an equivalent on Linux; where none is available the override
  is refused, not run unsandboxed)."

- **2026-11-09 — R-BTN-35, values 1** (B-183).
  Rules changed: R-BTN-35.
  B-183 (opaque ticket versions, baton#190) asked the owner to settle values 1 and R-BTN-35, which
  named git as the truth about the work although a tracker may now be the ticket source. The owner
  chose the recommended wording: "The ticket source is the truth about tickets and git about the
  code and its evidence; Baton holds what no write may decide." `docs/context/values.mdx` value 1 and
  R-BTN-35 now say so; a git-only repository reads exactly as before. Retired text: R-BTN-35's
  title "the home repository wins, except about what Baton owns" and "About anything else, git is
  authoritative: every other ticket fact Baton holds (its existence, filter fields, closure) is a
  cache of the head snapshot". The owner also waived B-183's seventh scenario (replay against a
  moved version), which moves to B-190 with replay itself.

- **2026-11-09 — R-BTN-3, R-BTN-19, R-BTN-51, R-BTN-72, R-BTN-98, R-BTN-106, R-BTN-107, R-BTN-113,
  R-BTN-114, R-BTN-119, R-BTN-121, R-BTN-123, R-BTN-124, R-BTN-126, R-BTN-128, R-BTN-131,
  R-BTN-133, R-BTN-134, R-BTN-144, R-BTN-145, R-BTN-153, R-BTN-155, R-BTN-174, R-BTN-180, R-BTN-181, R-BTN-182,
  R-BTN-183, R-BTN-189, §6.6, §8, §9.2, §11, §12, §13, §14, §15** (B-184, the leg executor).
  Rules changed: R-BTN-3, R-BTN-19, R-BTN-51, R-BTN-72, R-BTN-98, R-BTN-106, R-BTN-107, R-BTN-113,
  R-BTN-114, R-BTN-119, R-BTN-121, R-BTN-123, R-BTN-124, R-BTN-126, R-BTN-128, R-BTN-131,
  R-BTN-133, R-BTN-134, R-BTN-144, R-BTN-145, R-BTN-153, R-BTN-155, R-BTN-174, R-BTN-180, R-BTN-181, R-BTN-182,
  R-BTN-183, R-BTN-189.
  From the owner's design session on runner placement, 2026-11-08: "Ideally, baton does not
  dictate the host, runner, leg process isolation policy: a single-user completely non-isolated
  baton setup would not benefit from having this complexity within baton, while the full
  fieldhouse software factory may require a highly complex and frequently evolving
  architecture", and "Perhaps the 'start a leg' hook should be something that can be
  reimplemented in each repo's `.baton/`"; Baton is to be "completely agnostic regarding how
  runners sandbox legs, if at all". The session's answer: the hook may live in `.baton/`, but
  whether a runner believes it is the runner's host's call, since the hook creates the sandbox
  and a push that replaced it would be reach 1 (`docs/security-model.mdx`) — the precedent being
  a host's `BATON_AGENT_WRAPPER` winning over a repository's `agent_wrapper`. R-BTN-107 is
  rewritten as the executor rule (the same id): one versioned interface (`executor_api: 1`:
  `start`, `stop`, `end`, `exec`, `salvage`) keyed by run id, four sources the host picks
  (`builtin`, `home`, `home-signed`, `pinned`), every call into repository code by `exec` in a
  session of its kind, executor data Baton never reads or stores, the heartbeat's `executor`
  block in place of `isolation`, and three opaque strings on the run's record. `session` and
  `attached` become executors Baton ships. The per-leg channel (R-BTN-106) carries only the leg
  verbs. On 2026-11-09 the owner settled two choices B-184 left to this amendment: check legs
  require `checks:withheld-credentials`, a capability only an executor's `provides` declares
  (R-BTN-114, R-BTN-121), so a `builtin` runner runs none; and a leg's agent command is the first
  present of the home's per-leg setting, the course file's per-leg `agent_command`, the home's
  top-level `agent_command` and the `--harness` fill (R-BTN-131) — the top-level value is a
  permanent default, never removed, which supersedes B-184 item 6's "dual-read window". The
  trusted leg's override (R-BTN-182, the owner's 2026-11-09 choice recorded above) now names the
  executor it runs through; §12.8's list says its isolation is the deployment's. Decided in the
  drafting and flagged for the owner's approval: a silence reap of a claim whose leg runs under
  any executor but `builtin` stays fence-pending until the executor's `stop` returns (R-BTN-19,
  as `session` mode's was); the `pinned` digest's canonical listing and a directory-only bundle;
  executor data bounded at 4 KB, checked by the sync and stripped from the posted course file;
  the wrapper reading `ctx` from stdin and writing its result on stdout's last line; the run
  strings' shape (1–256 printable ASCII without spaces); `--sessions` and `--attached` kept as
  selectors of the shipped executors. Retired text: R-BTN-107's three modes — "`process`
  (default): legs are the runner's child processes, as its OS user", "`attached`: `baton runner
  start --attached` runs in the background inside an agent session's own container …", "`session`:
  the runner starts one cloud session per agent leg through a session provider … The provider
  adapter is runner code; core knows only the mode's name" — and "A leg that must run in `session`
  mode requires the built-in capability `runner:session` (R-BTN-133), which only a runner started
  in `session` mode declares"; R-BTN-133's `runner:` value `session`; R-BTN-114's "Check legs
  require `runner:session` (R-BTN-107): no `process` or `attached` runner takes one"; R-BTN-153's
  "a fresh sandbox … through the provider method `exec` … A runner whose provider has no `exec`
  takes no verdict leg"; R-BTN-123's provider `contextUse(sessionId)`; R-BTN-3's "`vm`
  (Firecracker)" (the host `kind` stays, a label no rule reads); R-BTN-180's domain as "a label
  naming the host or VM the grant's process runs in"; §9.2's and `no_chain_from`'s "containers
  sharing one key" (said of credentials); R-BTN-69's refusal of `isolation` "which is the
  capability `runner:session`" (the field stays refused); the wrapper's `<ctx.json> <out.json>`
  files; the heartbeat's `isolation`, `runners.isolation` and the run list's `mode`.
  `docs/context/architecture.mdx`'s *Parallelism is horizontal* no longer prescribes Firecracker
  sandboxes packing several runners under cgroups, nor says a sandbox is one domain; *Who decides
  what* gives a threat to "the deployment, the forge or the credential proxy". No id is retired.
  S-BTN-208–S-BTN-213 and G-BTN-168 are new; S-BTN-4, -64, -78, -88, -123 and G-BTN-14, -90
  follow.

- **2026-11-12 — R-BTN-131: the stub concludes for an agent that will not exit or never ends** (B-108).
  Rules changed: R-BTN-131, R-BTN-72.
  The B-86 incident (2026-10-22): an implement agent finished its work, pushed, opened its PR,
  wrote its ticket record — and never exited, so the stub waited five hours on an exit that never
  came while every health signal stayed green. The owner, the same day: "the runner is responsible
  for detecting that the agent has completed its work and wont exit. The baton server has no role
  in this," and the numbers: "leg timeout: 5 hours, idle timeout: 15 minutes." An agent's
  completion is now its exit **or its silence**, whichever comes first: the stub's wait ends at the
  earliest of the agent's exit, fifteen minutes of quiet across every activity signal the stub can
  see (its stdout, streamed and timestamped; the wrapper's log's mtime; the harness's own store,
  keyed by the working directory, no session id) and five hours of the leg — the one
  duration-based conclusion, a chatty agent that never converges cannot idle past it. Idle is
  silence on all the signals: a live one anywhere vetoes the conclusion (a harness CLI may
  legitimately print nothing on stdout until it exits — the stdout-silence trap, the db the true
  signal that night), and before the ceiling a working agent is never touched. Either bound
  concluding is the same act — SIGKILL to the child, the received stdout as the agent's output,
  the checks judging the work as it stands — recorded in the leg's result as
  `agent_concluded_idle` (with the quiet signals) or `agent_concluded_absolute`; Baton is told
  none of it. R-BTN-72 gains the runner's liveness line: while a leg runs, each beat logs its
  duration and the age of its newest activity signal, so a wedge forms in the log instead of
  silence. The briefing's exit sentence (2026-10-22) and B-84's exit contract stand beside it —
  prevention and detection.

- **2026-11-12 — R-BTN-133, §4.4: the keyless control record is held to the walk** (B-127).
  Rules changed: R-BTN-133.
  B-127's review round 3, reproduced by its adjudication: a stored signed-control record
  rewritten to `{read: <the claim's snapshot>, key: null, unsigned: []}` passed the runner's
  check — a keyless read equal to the snapshot was taken as the pre-adoption baseline before the
  walk comparison ran — and the leg ran the pushed `agent_command`. The keyless shape is now
  held to the walk like the keyed one: honest only as the snapshot itself while the walk there
  finds no change to the group, since a group with changes is either signed or names no signed
  version. Two smaller amendments from the same round: the claim's record pairing is stored on
  every claim whatever the setting (a claim made with it off and replayed after it was turned
  on used to pair the old snapshot with the moved board's record, and the runner refused the
  honest claim), and while the owner key register has moved since the record was computed — the
  record's `keys` against Baton's own — a refusal releases the claim as a stale board,
  unpenalised, instead of a counted `cannot-finish:spec`; every check still runs against the
  register as it stands, so nothing more loads. The reviewer's other remedy, walking under the
  record's own keys, was not taken: the post names those keys, and a post naming fewer could
  roll a group back to an older owner-signed commit.

- **2026-11-13 — R-BTN-194 added, R-BTN-73 amended: every ticket carries who last wrote it** (B-126).
  Rules changed: R-BTN-194, R-BTN-73.
  The security model's option 9 (reach 3; the owner, 2026-10-27): each ticket is served with
  `last_written_by: {pusher, pusher_id?, commit, at}` — the pusher of the newest commit that
  changed its file, read from Baton's own record of the App's push deliveries over the range a
  post accepts, never the post's account and never the commit author — in the board read, the
  dashboard's ready rows, the recommendations, the claim answer (whose runner prints it at the
  claim) and a new ticket read, `GET /v1/repositories/{repository}/tickets/{ticket}`, which
  `baton ticket show` prints first. A change no recorded delivery accounts for (missing, pruned,
  past the recording bounds, or a forge that sends none) is `pusher-unknown`. The signer half is
  B-127's existing brief mark `{signed, signer?, commit}`, served beside it, not a second field.
  R-BTN-73's GitHub push now also records `sender.id`, `sender.login`, `ref`, `before`, `after`
  and each commit's changed paths, bounded (30 commits, 600 paths) and kept 24 hours
  (`push_deliveries`, §13). **Descoped** (the owner, 2026-11-13): B-126 as filed also asked for
  a `control-changed` notice when a non-owner's push changes a control input, with an
  owner-identities route (`baton owner identity add`) and a `control_paths` setting to serve it;
  all of it is dropped, for under `cooperative` Baton carries no foreign-write notice (the
  owner's 2026-11-01 ruling, R-BTN-66, "Remove it"), and B-127's opt-in `unsigned-control`
  notice (`require_signed_control`) is the detection for a repository that wants it. Provenance
  is information only: nothing is refused, held or noticed. Scenario S-BTN-220.

- **2026-11-09 — §11.4, R-BTN-129, R-BTN-155, R-BTN-163, R-BTN-16, §12.1, §12.3, §5.5, §15**
  (B-191, the V2 dashboard, filed 2026-11-13).
  Rules changed: R-BTN-129, R-BTN-155, R-BTN-163, R-BTN-16.
  The owner handed the Claude Design mockup
  ([`docs/design/baton-dashboard-v2.html`](../docs/design/baton-dashboard-v2.html), self-contained; its
  overview in [`baton-dashboard-v2-overview.png`](../docs/design/baton-dashboard-v2-overview.png))
  over on 2026-11-09: "I want the V2 API to be organized along the same concepts as the REST
  API, CLI and MCP. Under that assumption the dashboard becomes a walk down the same tree the
  URLs already draw — sign in, pick a repository, and every screen after that is one entity.
  Every screen = one entity's REST reads, with its controls the registry actions placed there
  by `ui.view` — so 'what I see' and 'what I can do' come from the same definition." §11.4's
  view list becomes that tree — `/`, `/login`, the repository screens under
  `/repositories/{repository}` and the administrator's tenant screens — each screen one
  sentence carrying over the view it retires (Running and Ready to Board and Tickets, Needs you
  to Conditions, Timeline to the runner page, Instances and Capacity to `/instances` and
  `/capacities`, Discrepancies to Sync, the Courses view to the course screens and the ticket
  page), and seven rules stated once there: the entity-reads-and-`ui.view` rule; the overview
  strip (running now · ready · needs you, and the mode where not cut over); the 10-second
  `If-None-Match` polling, paused while the page is hidden, the confirmation-code dialog alone
  at 5 seconds for its two minutes; the refusal wording ("This repository is not yours or does
  not exist" with a link to `/`; "No such ticket" — one component, one wording);
  target-dependent controls drawn only on the read's `allowed` word, computed by `authorize`
  with the session as principal, the app never reading the policy; the ticket state vocabulary —
  `unconfirmed`, `running`, `waiting-person`, `held`, `blocked`, `backing-off`, `suspended`,
  `ready`, `closed`, in that precedence — and the Tickets tabs (Blocked counting a held ticket,
  Closed meaning the last 24 hours), the same words on the vocabulary page; and Stop as one
  click, R-BTN-155's confirmed list unchanged. R-BTN-129's `ui` becomes
  `{view: [<screen id>…], route?}` — a screen id being `root`, `tenant/<segment>` or
  `repository/<segment>[/{param}]`, held in one data file (`src/core/screens.ts`) the front, the
  client router and `check:actions` read, `view` set only on session-callable entries,
  `check:actions` failing a `view` naming no screen or an entry no session can call and listing,
  never failing, a screen no control names — and `GET /v1/actions` answers a session its entries
  as the registry holds them, minus `delegated`, with `ui`, a delegated key staying
  `unauthenticated` there. §12.3's rendering sentence is stated for the built React bundle:
  every value a text node; a schema'd value through R-BTN-112's `ui` renderer, its schema
  fetched from `GET …/schemas` (B-217); any other blob pretty-printed JSON; `src/dashboard/**`
  using no markup-parsing API, React the only code that touches the DOM; one bundle, no script,
  style, font or data from another origin; the client applying the server's own link rule from
  `src/shared/links.mjs` with `web_base`, `link_hosts` and `session_hosts` from the read. §5.5's
  `ui` renderer and §11.4 cite it. R-BTN-163's Resolve page moves to
  `/repositories/{repository}/conditions/{condition}` — the `resolve_url` of
  `GET …/conditions` — with `GET /conditions/{condition}` answered by a `302` when the core
  finds the id among the session's repositories and the shell otherwise (sign-in signed out,
  `not-found` for none and another repository's alike). R-BTN-16's Access paragraph lists the
  tree's page paths and states that a session's reads outside `/v1/ui/*` are authenticated by
  Baton alone (B-192); §12.1's dashboard-session row follows, and its public row names the
  shell's three assets. §15: S-BTN-76's `ui` column reads "text node", G-BTN-13 reads "the
  dashboard's source never uses a markup-parsing API", and S-BTN-221 — *the screen draws only
  its caller's actions* — is new, its API half B-204's and its DOM half B-207's (in B-193's
  `ui` project).
  The nine choices B-191's Decision needed packet carried were the owner's, 2026-11-09 ("I take
  your recommendations"; 7: "we don't need staging at all", 8 and 9: "your recommendations"),
  each now a Decisions line: the tenant screens read-only naming the CLI command, the tenant's
  export staying the CLI's; route and adopt the CLI's alone; Stop one click;
  `GET /v1/admin/state` keeping its shape (B-216); the held post's Accept kept on Sync (B-201);
  the markup-API source test over ESLint; no staging check in this project — B-216 checks
  production, the only deployment, per the one-instance decision above; a per-tenant request
  counter with a 5-minute mean (B-202), R-BTN-87 standing as written; runners grouped by
  hostname, per R-BTN-3. The owner's choices beside them: React and TypeScript replace the
  brief's dependency-free rule; V2 replaces V1 outright; the timeline is per runner; the
  mockup's unbuilt elements are a Decisions line with their reasons. The old view names go to
  the Migrations below; the brief (`docs/context/design-brief.mdx`) was checked against the
  amended §11.4 and its drift fixed.
- **2026-11-14 — R-BTN-195 added; R-BTN-69, R-BTN-107, R-BTN-113, R-BTN-160, R-BTN-161, R-BTN-163 amended: a person is asked into the leg's session.**
  Rules changed: R-BTN-195, R-BTN-69, R-BTN-107, R-BTN-113, R-BTN-160, R-BTN-161, R-BTN-163,
  and the leads of §6.4 and §7.
  The owner, on how a leg asks for human input: the native harnesses already handle a person
  in the loop well, so Baton hands the person to the harness rather than mediating, and "we need
  to remove concepts". A leg may be declared `autonomous` (deterministic code, or an agent that
  succeeds or fails): it never asks, and fails with the new non-retryable `error.needs-person`;
  live debugging is not an option. Any other leg may raise the new standard type `interact`
  while its run has a session link and a `deadline_s`. Baton sets the condition's `url` from the
  run's stored session link; no binding applies and no handler ticket is filed; the condition is
  on Needs you and a delivery runner sends it from Baton's list with the ticket, leg and link and
  none of the leg's text. "The user may choose to end their interaction with the agent harness
  web ui, which leaves open a future interaction request invoked by the same leg during its
  execution": Baton tracks nothing of the interaction, and a later raise in the run supersedes the
  open one. A joinable session ends at the result posted on its channel, and the runner then stops
  it. R-BTN-113 lets the session link be a page the runner serves that leads to the session (the
  owner: "The link should point to a runner on the tailnet with the ticket, leg and run id in the
  url. The runner could then redirect or include the harness web ui via iframe"). §6.4 and §7 now
  say a course waits on a person one way, a person leg. Before the PR merged, an adversarial review
  moved delivery from a handler ticket bound to `announce` to Baton's list: under
  `tickets-approved` a handler ticket is only proposed and nothing would have sent it (the owner:
  "read from Baton's list"). Left out of the first version and listed as possible later work in
  FIELDHOUSE_SPEC §5.1: a question with a menu that the delivery runner delivers and the person
  answers without joining the session, and hibernating a long-waiting leg, revived when the
  person loads the leg page or answers. Scenario S-BTN-222.

- **2026-11-15 — R-BTN-126, R-BTN-121, R-BTN-76: a leg's block is a request the runner confirms
  (owner direction).** Found live: the zai coding plan's weekly limit ran out, every agent call
  failed at once, and one runner spent an attempt on seven tickets in six minutes, each
  `released:cannot-finish:transient`. The owner asked that the runner notice the provider's limit,
  verify it by trusted means and tell Baton, because "the sandboxed implementation leg is the first
  to notice that we are out of tokens, but we can't take its reading at face value (it's
  sandboxed, potentially compromised code)". Before this change R-BTN-126 forwarded what the leg
  said: a `capability` end was the runner's statement made on the leg's word, and a `resource`
  end's `reading` came from the leg, so compromised leg code could post an `available: false`
  reading of an account instance for up to 24 hours and block every repository it serves. Now a
  leg's `capability` request ends blocked only when that capability's own `check`, run by the
  runner after the leg stops, in a directory the runner owns and bounded to 60 seconds, fails; a
  passing check or none is a counted failed attempt. A `resource` request still stands as a need,
  as before, but carries a reading only from a runner check bound to the instance, and nothing a
  leg sends is forwarded. `runner.json` gains `instance`: a check that tests one account alone
  reports that account's `state` reading while it fails, at most an hour at a time and renewed,
  and any runner whose bound check passes while the instance reads `unavailable` posts
  `available: true` (never over an administrator's or an instrument's reading), so one
  misconfigured runner cannot hold the fleet off for long. A failed check keeps running and its
  capability is declared again at the first pass at least `every_s` later; one run per capability
  is in flight at a time; a name the executor provides is blocked only by the executor's own end.
  Blocked `capability` ends still count toward `max_blocked`: a runner whose check fails stops
  claiming, so a ticket is bounced only by checks that pass while the provider is spent, which is
  why a bound check must test the quota itself. Runners each holding their own subscription that
  run out one after another can still hold a ticket `blocked-exhausted` after five such ends in a
  day; that case was accepted. A runner reading's `until` is clamped to its one-hour end and
  renewed while the check fails, so a weekly limit stays read as `unavailable` without a
  reading that outlives its writer's evidence.
  Considered and rejected: the owner's first sketch, a leg-raised condition whose bound
  deterministic handler course verifies the claim and posts the reading. No disposition ends a leg
  without spending an attempt (`interrupt` is `cannot-finish`, `notify` goes on, `suspend` is
  closed to autonomous legs), and a handler is a ticket filed in git, synced and claimed, so other
  runners would keep failing for as long as that takes. The owner's other two points needed no
  new mechanism: a leg requires an ability (`capability:code-generation-llm`, R-BTN-174) and falls
  back between providers within its run (§6.10, R-BTN-122); a capability block clears when the
  check passes again, and a resource block when the reading lapses or a passing runner counters
  it. An adversarial review before the PR found the first draft contradicting the rule's own
  "never a retry" sentence, turning reading-less resource ends into counted failures, leaving the
  check's working directory open to the leg, and letting one runner's failing check block the
  fleet for a day; a second round found an unbounded exemption from `max_blocked`, counter-posts
  overriding administrators, and an executor confirmation with no interface, and a third a
  reading with a far reset that the one-hour bound would refuse; each is fixed above.
  Scenarios S-BTN-223 and S-BTN-224, gate G-BTN-169.
- **2026-11-15 — §13's event indexes: the dashboard's event windows read through an index** (B-235).
  Rules changed: none; §13's index list.
  On 2026-11-14 production passed Cloudflare's free-tier limit of 5,000,000 Durable Object
  `rows_read` a day at 21:41Z, and every runner call failed until the 00:00Z reset. Each
  10-second poll of `GET /v1/ui/state` scanned the never-pruned event log three times for its
  `bars-mismatch`, `unsigned-control` and `discrepancy` windows (≈ 3 × the events, ~9k of a
  ~14.4k-row poll on a production-sized state). Migration 0049 adds `events_by_kind_at`
  `(kind, at)` and the windows read in its order, `at` then `seq` — the log's order, since every
  event is written at the core's clock. It also restores `events_unsigned_control`, made by 0040
  and lost when 0043 rebuilt `events` with only its four other indexes (0048's rebuild repeated
  the list); §13 now names the event indexes and says a rebuild recreates them all. One of
  B-235–B-243, the owner's 2026-11-15 plan to bound what each read costs.

- **2026-11-15 — §13's dashboard and sync indexes, §11.4's polling: the dashboard reads in joined queries, a sync post reads its tickets once, and a hidden dashboard does not poll** (B-240, B-241, B-242's UI half).
  Rules changed: none; §13's index notes, §11.4's polling rule.
  On 2026-11-14 production passed Cloudflare's free-tier limit of 5,000,000 Durable Object
  `rows_read` a day. `GET /v1/ui/state` ran about 676 statements a poll on a production-sized
  state — per active claim its events and activities, per alive worker its claims, per claim its
  activities, per activity its transcript, per blocked ticket its blocks — and scanned the claims
  for the timeline's window, the unconfirmed completions and the pending fences. It now runs
  about 65, the same however many claims, activities and blocked tickets, each list in the order
  it was served; migration 0055 adds `claims_by_ended`, `claims_unconfirmed_by_end`,
  `claims_fence_pending`, `transcripts_by_claim` and `next_legs_waiting`. A board post read
  each ticket's course, station, next legs, bars, needs, decisions and answers one query at a
  time (3,165 statements for a 180-ticket refresh that wrote 4 rows); it reads them once per
  repository and judges its unjudged leg runs through 0055's `claim_legs_unjudged`, so an
  unchanged ticket costs no statement and writes nothing, as before. The dashboard polls only
  while its page is visible, and backs off to 60 seconds while the answers are unchanged. One
  of B-235–B-243, the owner's 2026-11-15 plan to bound what each read costs.

- **2026-11-16 — R-BTN-127 amended, S-BTN-225 added: the CLI's home in force (B-121).**
  Rules changed: R-BTN-127.
  The CLI switches between home repositories — docs, fieldhouse, baton — through
  `~/.config/baton/homes.json`, beside `keys.json`, `origins.json` and `runner.json`:
  `{default?: <name>, homes: {<name>: {origin, repository, checkout?}}}`, the name matching a
  repository id's pattern and defaulting to the repository id. `baton home list | use <name> |
  add [<name>] --repository <id> [--origin <url>] [--checkout <path>] | remove <name> | show`
  manage it, local commands that call no server. The home in force — `--home <name|path>` (a
  value containing `/` or naming an existing directory is a path, read as its checkout), then
  `BATON_HOME`, then the file's `default` — supplies the repository a command's omitted
  `<repository>` names and the one a bare ticket id is read in, and the origin a missing
  `--url`/`BATON_URL` calls; a positional `<repository>` or a qualified ticket id always wins
  over all three, and a bare ticket id resolves in the home in force (the owner's proposal of
  2026-10-27, taken because "the default" should mean what it says), the
  unique-among-the-key's-repositories reading applying only when no home is in force. A home
  whose origin differs from `--url`/`BATON_URL` exits 2 naming both, never guessing across
  origins (R-BTN-56); with homes and none in force, a command that needs a repository exits 2
  listing them, never picking one. `baton run` and `baton runner start` keep their `--home`: a
  name resolves to its home's `checkout`, and a home with no `checkout` exits 2 naming the
  home. A home is a convenience, never a boundary: it grants nothing, and every request is
  still signed and checked as without it. The ticket filed its scenario as S-BTN-171; that id
  had been taken by the dependency-cycle refusal (B-166 part 3, 2026-11-02), so it lands as
  S-BTN-225.

- **2026-11-16 — R-BTN-74 amended, S-BTN-226 added: a pathless ticket's file for its legs (B-252).**
  Rules changed: R-BTN-74. B-183 let a `custom` source post tickets with no `path`, but the legs
  still read the ticket from `ctx.ticket.path` in the checkout: a pathless ticket's `repos:` was
  lost to the implement stub's PR verification, which then looked only in the home, and its
  agent got an empty `BATON_TICKET_FILE`. When the claim's re-verification read returns the
  ticket as a string, the runner now writes it, mode 0600, into the claim's scratch directory
  and hands legs its path as `ctx.ticket.file`, which the CLI's stubs read for `repos:` and name
  in `BATON_TICKET_FILE`; a pathless source's `read` should therefore return the ticket as
  markdown with the markdown source's frontmatter keys. The markdown source's tickets carry a
  path and get no `file`.

- **2026-11-16 — R-BTN-131 amended, S-BTN-230 added: the run-tests gate on PRs outside the home
  (B-255).** Rules changed: R-BTN-131. The `create-pr` gate tested only the home repository's one
  PR branch and asked the owner (`run-tests-unreachable`, `skip`) about any ticket with a PR
  elsewhere — so a `git` home whose tickets all open PRs on a code repository (B-182) waited on
  the owner after every `implement`, per ticket. A PR in a `repos:` repository is now gated by
  its own CI, the checks the forge already reports on its head: green passes, a concluded red
  queues `fix`, running or none reported waits on `ci`. A ticket with PRs at home and elsewhere
  needs both the home marker and the other PRs' CI green. The run-tests stub with no home branch
  and such a `repos:` suspends without a marker, and the fix stub's push check (B-231) skips such
  a ticket. Several home PRs still ask the owner, and an earlier `skip` still waives the gate. The scenario is S-BTN-230 and the ticket B-255: S-BTN-227 and B-253 were taken on main
  (B-254, and the CLI-pin ticket) while this branch was in review.

- **2026-11-17 — R-BTN-197 added, R-BTN-127 amended, S-BTN-227 added: Baton states the client
  versions it serves (B-254).**
  Rules changed: R-BTN-197 (new), R-BTN-127 (`admin settings set --recommended-client`).
  The owner, 2026-11-17: "What do you think of having the Baton server communicate the minimum
  expected client version? I think this would allow runners and users interacting with the server
  using the CLI to update at their own pace." Until now a client learned that the server had moved
  past it only from a refusal of a request shape (on 2026-11-16, 0.1.3 lacked `admin settings set`
  and an owner fell back to `--dev`). Every CLI request now carries `Baton-Client`, every response
  `Baton-Client-Versions` with a `min` the deployed code sets and a `recommended` an administrator
  may raise; below `min` is one refusal, `client-too-old`, decided before the signature; below
  `recommended` a warning and a Needs-you row per runner. The gap between the two is the pace:
  `min` rises only 14 days after `recommended` reached it, which also bounds dual-read windows
  such as B-68's. Rejected: one required version (strands every runner at each deploy), and a CLI
  that updates itself on Baton's answer (a version number in a response would then choose the code
  run on a host, against B-138 and FIELDHOUSE_SPEC R-FH-3). Not in the course versions:
  `min_runner_version` (R-BTN-65) and a source's `min_cli` (R-BTN-134) gate a course's legs, not
  the API.
- **2026-11-17 — R-BTN-72 amended, S-BTN-228 added: the runner says when its CLI is not a pinned
  commit (B-253).**
  Rules changed: R-BTN-72. The owner, on bumping bering's runner to a newer CLI: "I think pinning
  to a branch should be possible during active development (perhaps baton should issue a
  warning)." A runner's start now says how its own CLI is pinned — the checkout's commit, and
  whether a tagged release, a detached commit or a branch tip — warning on a branch with
  `baton: running from branch <name> at <sha> — not a pinned commit`, and every heartbeat
  carries the same as its `profile`'s `cli: {commit, ref, pinned}`: stored opaque on the runner
  (§13.3's `profile_json`, this change's migration), shown on the Workers view, and gated on by
  nothing — reported, never refused, so a runner never stops for what its CLI runs from. A
  released copy reads the commit `dist/build.json` names and is unpinned only when that build
  was dirty. Fieldhouse's R-FH-3 keeps the host side's development exception. The scenario is
  S-BTN-228: S-BTN-227 was taken on main by B-254 while this branch was in review, and the
  number is the next free one at merge.

- **2026-11-17 — R-BTN-4, R-BTN-6, R-BTN-20, R-BTN-58, R-BTN-72, R-BTN-90 and R-BTN-113 amended, S-BTN-229 added: a
  runner holds several claims (B-188).**
  Rules changed: R-BTN-4 (one active claim per ticket; per runner, the lower of its declared
  `concurrency` and its grant's `max_claims`), R-BTN-6 (an earlier session's state file names
  claims), R-BTN-72 (claims side by side, each in a clone of its own and running its legs one at
  a time; per-claim state and reattachment within the lease), R-BTN-113 (`session_urls` by
  claim), R-BTN-58 (the grant carries `max_claims`, set by whoever grants the key, as its capabilities
  are; B-188 had it on R-BTN-180's role route, which is not built); the heartbeat's `fenced` is a
  list, and `legs_finished` names each run's claim, since a run's seq is numbered within its
  claim. B-188 (the owner, 2026-11-08: "each runner executing several tickets' legs in
  parallel") planned the change; the owner returned to it on 2026-11-17: a leg blocked by an
  interaction request or a rate limit should not stop the runner's other work; one runner per
  host should own one queue and one view of the host's resources for the sandbox lifecycle to
  come; a team running every sandbox in the cloud should need one runner talking to E2B. Lanes —
  several runner identities inside one process, each holding one claim — were considered and
  rejected ("I don't want lanes"): a lane is an identity that stands for nothing (one process, one
  key, one host), and anything judging independence by runner identity would read two lanes of
  one process as two runners. The lease stays the runner's: it says the process is alive, a stuck
  leg is a deadline's (R-BTN-167, R-BTN-90), and reaps and fences were already per claim. Baton
  counts claims, never host resources. `docs/context/architecture.mdx`'s *Parallelism is
  horizontal* is amended with it (B-188 item 8).

- **2026-11-13 — §4.3 R-BTN-199, §4.2 R-BTN-74, §4.6 R-BTN-86, §5.8 R-BTN-131 and R-BTN-190,
  §7.2 R-BTN-161, §7.6 R-BTN-165, §13, §14, §15 R-BTN-31 and S-BTN-189**
  (B-176, filed 2026-11-03).
  Rules changed: R-BTN-31, R-BTN-74, R-BTN-86, R-BTN-131, R-BTN-161, R-BTN-165, R-BTN-190;
  R-BTN-199 added.
  Baton hands out every identifier that concurrent branches write to git — the owner's
  2026-11-03 question "Wouldn't it be simpler to solve this if Baton also handed out ticket
  IDs?", and the follow-up: "check the spec for any other situation where identifiers were
  written to Git without being assigned by a baton. This is a classic case where central
  coordination by baton can make it much easier to choose non-colliding IDs." The collisions
  that prompted it: B-110 and B-107 both took migration 0028, B-129 and B-145 both took
  S-BTN-197 (2026-11-02/-03), and `baton ticket new` pushed every filing to `main`, redeploying
  the server each time. R-BTN-199 states the whole shape once (§4.3, beside the observation
  counter it generalises, R-BTN-62): one per-repository, per-kind sequence,
  `POST /v1/repositories/{repository}/sequences/{kind}/next` → `{kind, number}`, the number
  `max(stored, floor) + 1` with the caller's floor capped 10 000 above the stored number, each
  take a `sequence` event (a refused floor's too, with the floor and no number; a remote the
  floor cannot read is an error, never a floor of 0 — round 1 of its review); the CLI names the
  kinds (`ticket-<prefix>`, `rule`, `scenario`,
  `gate`, `migration` — the request id resolved as the request ticket's own, so the `ticket`
  sequence serves it) and computes every floor from one scan: the default branch and every open
  branch's head. Cited, not restated, where the filers live: R-BTN-74's `new` (whose landing
  becomes a PR on the reserved `baton-ticket/<id>` by default, `--direct` keeping the push and
  falling back to the PR on a protected refusal — the owner's "Yes" to filing in a PR, recorded
  as its own Decisions line beside B-174's, whose order `request` keeps), R-BTN-86's spawned
  children, R-BTN-165's call children, R-BTN-161's handler tickets (whose `.c<n>` ids were
  already Baton's), R-BTN-131's allocator paragraph (Baton first, the scan the fallback that
  says itself), R-BTN-190's reserved namespaces (`baton-ticket/*` beside `baton-legs/*` and
  `baton-request/*`), R-BTN-31's scenario numbers and §13's migration numbers (`baton ticket
  next scenario` / `next migration`; the next-free-at-merge dance kept as the no-Baton
  fallback). §13 gains the `sequences` row, the `sequence` event kind and the `runner:<fp>`
  actor (a take from a CLI or a delegated key, no runner session behind it); §14 the route;
  S-BTN-234 walks it, and S-BTN-189's `new` invocations became `--direct`'s. R-BTN-193's legacy
  list lands its promised retirement for every next-free scan. **Deviation carried in the
  implementation, not the spec**: the CLI's forge detection builds the GitHub adapter alone
  (`gh pr create`); GitLab and Gitea origins file as a `git` forge does — the branch pushed and
  printed — until B-174 builds their adapters. The rule id and scenario are R-BTN-199 and
  S-BTN-234: R-BTN-198 and S-BTN-231 to S-BTN-233 were taken on main while the branch was open.
- **2026-11-17 — R-BTN-131 and §9.4 amended, S-BTN-231 added: a failed leg keeps what its agent
  last said (B-256).**
  Rules changed: R-BTN-131 (a stub's failure after its agent ran names the agent's last lines),
  §9.4 (a `cannot-finish:transient` end of a failed leg carries the failure's last line as
  `detail`). On 2026-11-16 seven implement legs on one runner ended "the implement agent exited
  0, but no open PR …", released `cannot-finish:transient`: the stub kept the agent's output only
  on a non-zero exit, and the leg's sandbox was killed with the claim, so nothing said why. Two of
  them (B-228's) had pushed a branch whose commit said the ticket was already delivered — the
  instructions' "stop with an error", which an agent's exit 0 cannot carry. Now every failure
  after the agent ran quotes the last twenty lines of its two streams, or says it printed
  nothing; the runner logs it masked, as it always logged a non-zero exit's; and the end's
  `detail` is its last line, masked, free text, at most 200 characters — the one place Baton
  holds it, stored and shown, never read, as every `detail` is. Rejected: parsing the output
  for a provider's refusal to choose the end (the output is the agent's, never read for
  decisions beyond the answer line); a provider's exhaustion stays R-BTN-126's confirmed blocked
  end (B-21, B-245). The standard `implement` instructions now say why in the last lines
  whenever the leg stops without a PR; an "already delivered" answer that spends no attempt is
  B-257's.
- **2026-11-17 — R-BTN-131, R-BTN-72 and R-BTN-62's observation amended, S-BTN-232 added: a
  ticket already delivered (B-257).**
  Rules changed: R-BTN-131 (`create-pr` gains the station `delivered`, the person leg `confirm`
  and the end `confirmed`; `implement` reaches `pr-open` or `delivered`), R-BTN-72 (a suspension
  carries `detail`, stored with the finished run's evidence on its history row), and the sync
  run's observation (§4.3, §14) names `legs`, now with each run's `reached`. B-228 had been
  implemented by the commit that filed it (8565aa7); three implement legs found it on `main`, and,
  following their contract, opened no PR and pushed note-only branches
  (`claude/B-228-already-on-main`, `claude/B-228-already-delivered`) — and each was released
  `cannot-finish:transient`, a failed attempt, looping toward a hold while the truth was "done, a
  person should confirm". The agent now answers `delivered <sha> <evidence>`; the stub accepts it
  only for commits on the default branch as origin has it, the leg reaches `delivered` (an
  outcome, so no attempt is spent, R-BTN-122), and the end carries the commit as its evidence and
  the line as its detail — in Baton, not on a branch made to carry a note. The station function
  places the ticket from Baton's record of the run's `reached`, never from git, so no pusher can
  park a ticket at `delivered`; a person confirms (`confirmed`, an end) or sends it back
  (`filed`). Only the person's answer or a merged PR closes the ticket. Rejected: a decision
  posted by the sync on `filed` (R-BTN-78), which would leave the leg a failure and the ticket at
  a station that says nothing happened; a closing marker on the default branch, which a pusher
  could write and which is the note branch again; letting the stub's check close the ticket,
  which would make an agent's word plus an ancestry check a closure; and Baton itself checking
  ancestry, which it cannot (it holds no git) — the stub checks what it reads, as `verify: 'pr'`
  does for `pr-open`. `confirm`'s `max_runs` 3 is the bound R-BTN-69 asks of the cycle `filed →
  delivered → filed`, every pass of which is a person's. The ticket file's `status:` stays the
  person's to set (`baton tickets done`), as for any ticket closed by hand.

- **2026-11-17 — R-BTN-198 added; R-BTN-5, R-BTN-35, R-BTN-69, R-BTN-72, R-BTN-81, R-BTN-91,
  R-BTN-106, R-BTN-107, R-BTN-119 and R-BTN-127 amended; S-BTN-233 added: leg events, what Baton
  tells a running leg (B-260).**
  Rules changed: R-BTN-198 (new, §7.10), R-BTN-5 (points to R-BTN-198 for the check at a newer
  version), R-BTN-35 (a new version of a held ticket leaves the claim alone), R-BTN-69 (the leg
  field `on_ticket_changed`), R-BTN-72 (`ctx.on`, `ctx.events`, `ctx.readTicket`), R-BTN-81 (the
  `ticket-changed` row), R-BTN-91 (the ring kind `ticket`), R-BTN-106 (`baton leg events`,
  `baton leg ticket`), R-BTN-107 (the brief names them), R-BTN-119 (the leg is told `release`
  with its reason before the stop), R-BTN-127 (the CLI tree); also §4.2's version contract,
  §6.9's `release`, the heartbeat's claim fields (§8.1, §14), §9.4's `released:ticket-changed`,
  which joins the closed end reasons R-BTN-67 refuses as a bar's reason, and §13's history kind.
  The owner, 2026-11-15, asked whether the condition concept could be reused "for the other
  direction: when baton must signal an event to the leg being executed", naming two cases: "a
  ticket's body is updated in git (or another issue tracker system such as linear) while the
  ticket is under claim by a runner and a leg of the ticket is being executed", and "the running
  leg of a ticket is canceled by the user on the baton web ui". Until now a version change under
  a claim was progress, not staleness (R-BTN-35), and the leg ran to its end on the text it read;
  a stop reached a leg only as an abort with reason `release`. The owner's answers to the
  session's five questions: the name **leg event** ("leg event is fine"), not condition, since
  no binding, handler, Needs-you entry or quota applies to an event whose only handler is the
  leg; `continue` as the default ("continue as default is fine"), so no existing course changes;
  under `continue` the leg is told and chooses ("can we notify the agent of the update and let it
  decide if it wants to re-read the ticket body or not?") — the session's proposal had been no
  mid-leg reading at all, so a ticket rewritten after the claim's checks could not reach a
  running agent; the answer keeps that safety by having the runner re-verify the version (source
  read, closure, tier) before the leg may read it, and handing the leg no ticket text unasked; a
  leg's own push to its ticket raises nothing, proven only for the markdown source ("ok"); and
  `release` changes nothing about the stop ("ok"). Readiness is not re-checked when a moved
  version is read, mid-leg or before the next leg, since the leg's own pushes move it and
  R-BTN-63 leaves it to the holder. Rejected: reusing condition rows and bindings inbound; pushing the
  new body to the agent; releasing every claim whose ticket changed; and a validator reservation
  of the event types, unneeded since leg events are never condition types. Not in this change: how
  quickly a tracker's edit reaches Baton (no want is recorded for it, R-BTN-94). The rule id,
  scenario and ticket are R-BTN-198, S-BTN-233 and B-260: R-BTN-197, S-BTN-230 to S-BTN-232,
  B-235, B-258 and B-259 were taken on main while the branch was open.
  Review round 1: two fresh reviewers, one on consistency, one on security and buildability.
  Their findings, each checked against the text, changed the rule:
  - the heartbeat now carries the `snapshot_sha` every check needs (both reviewers), and the
    sha is checked on the default branch;
  - the mid-leg read shows the version's `brief` and `last_written_by` first, as the claim does
    (R-BTN-194), so a mid-leg edit never looks more trusted than the claim's text;
  - a version that changes `repos`, `course` or `requires` is refused, so a read never widens a
    claim;
  - the scenario case of a re-tiered read was impossible, since R-BTN-35 ends that claim, and the
    tier and closure checks left the read for the same reason;
  - the check before the next leg no longer re-checks readiness, which R-BTN-63 leaves to the
    holder, and it now updates the versions the runner tracks, so no spurious event follows;
  - `restart` stops the leg at once, not at an undefined safe point;
  - Baton accepts `released:ticket-changed` only after a logged change, so it is not a free
    unpenalised exit;
  - the own-change test covers every commit in the range and the claim's whole window, and is
    named cooperative, as the scope audit is;
  - delivery has one cursor per run, and a `release` wins over a version change in the same
    heartbeat;
  - sessions poll, since the executor interface pushes nothing;
  - the `cancel` leg and `changes` tickets are exempt, and refusals are named (`moved`,
    `bounds-changed`, `unreadable`, `unknown-version`);
  - the event types stay unreserved, with condition and leg event types stated as separate
    namespaces;
  - B-260 lost the decisions it held: a signature line, refusal codes, the stub's message and
    the brief now live in the rule, or were cut.

  Review round 2: one fresh reviewer. Its findings, checked against the text:
  - a leg could still leave unpenalised by pushing a trivial edit to its own ticket and
    releasing for it. Now the runner refuses the reason from a run it handed no change, and the
    end must name a logged version;
  - `max_runs` is optional off cycles, so it bounded nothing for most legs. The validator now
    requires it beside `restart`;
  - the premise that a snapshot ending the claim covers closure was false (`closed: done` is not
    stale), so closure and tier are checked again (`closed`);
  - a forged version could name any blob, so a markdown version must be the blob at the sha;
  - `unreadable` before a leg ends the claim `cannot-finish:transient`, not `stale-board`, so
    B-232's claim walk cannot come back;
  - the logging follows R-BTN-62's ordering;
  - a context refresh re-hands the newest event;
  - the queue stays readable through `close` and `handoff`, and stops with no message hand
    nothing;
  - `restart` during a condition wait blocks as R-BTN-162 says;
  - the heartbeat fields and the release clause are cited, not restated;
  - R-BTN-5's pointer moved to the end of its bullet, where it no longer reads as adding
    readiness;
  - B-260 lost its bar migration and agent hook, which the spec does not hold.
  Review round 3, the last: one fresh reviewer. Its findings, checked against the text:
  - Baton logged a change only for a post observed after the claim, while the runner reacted to
    every heartbeat version. And a change logged just before an `advance` could be handed to the
    next leg. Either way a correct `released:ticket-changed` end was refused. Now Baton logs
    every accepted post that moves a held ticket's version. The `advance` that starts a run
    names its `ticket_version`, and the end is accepted against that.
  - The end body had no field for the version it must name; `ticket_version` was added to §9.4
    and §14.
  - A version closed `done` defers to R-BTN-72's `done` end, mid-leg and before a leg.
  - `off-branch` is a named refusal.
  - The order with R-BTN-5 is stated: its check at the claim's version, then R-BTN-198.
  - R-BTN-194's list of where provenance is served includes the heartbeat and `baton leg
    ticket`.
  - The exemption of `cancel`-leg and `changes` claims covers Baton's half too.
  - An end answering a `release` Baton sent with the reason `ticket-changed` (an owner bar set
    before the reason was closed) is accepted as that release. R-BTN-67 checks bar reasons when
    a bar is written.
  - Versions may reach an agent. The "never a version" clause was dropped: a version is an
    opaque §12.3 string from the same writer as the ticket's body, which the leg may read
    anyway, so it carries nothing the body does not.

  Three rounds is the most the review takes, so nothing ran after these fixes.
  Kept after review: a `restart` run counts toward `max_runs`, which every `restart` leg must
  now declare. A reviewer called that bound the damage, since forged versions or an editor
  flipping a ticket can spend it, and proposed a named condition at exhaustion. Not taken: the
  ticket is held for a person as at any leg's bound, and not counting the run would let such
  edits restart a leg without limit. A flip back to the version last verified restarts nothing.

- **2026-11-18 — §14's `/v1/ui/state` row amended, S-BTN-235 added: the dashboard poll's ETag
  (B-242).**
  Rules changed: §14's `GET /v1/ui/state` row. The dashboard's own state read answers a strong
  `ETag` — R-BTN-196's `state_version` (B-237's counter, one primary-key row), the caller, and
  a coarse clock bucket — built after the principal is decided and before the read runs, so a
  poll whose `If-None-Match` names it answers `304` with no body having read the version row
  alone: measured on a production-sized state (180 tickets, ~600 claims, ~3k events) with
  workerd's `SqlStorageCursor.rowsRead`, the unchanged poll reads 3 rows — the version, the
  session and the request's own upkeep — against the full read's ~8.2k. The bucket is five
  minutes: liveness moves no version (R-BTN-196), yet the state shows what the clock decides
  (alive, stalled, `reap_at`, the time windows), so the clock is folded in coarsely — a lease
  is never under 15 minutes, and liveness lags at most a bucket, a third of that floor, far
  inside the scale it decides; within a bucket a steady heartbeat changes nothing. A minute
  first, corrected in this PR's review: §11.4 doubles a screen's poll interval while unchanged
  to at most 60 seconds, and a bucket at the cap lands every backed-off poll in the bucket
  after its tag's — a full read each poll, the `304` never taken, the ETag inert at the one
  cadence it is for — so the bucket sits above the cap, and `CLOCK_BUCKET_MS`'s comment says
  it stays there. The caller is an input so one session's `304` is
  never another's; `*` matches nothing (it asks whether the resource exists, not whether this
  caller holds today's answer) and the weak `W/` spelling matches, as a poller may echo one. The
  incident: production passed Cloudflare's free-tier 5,000,000 `rows_read`/day on 2026-11-14 and
  15, `GET /v1/ui/state` alone reading ~14.4k rows a 10 s poll. B-242's UI half — polling only
  while visible, backing off while unchanged — served V1's dashboard and retired with it
  (B-193); V2's polling layer (B-221) is specified to the same shape in §11.4. The ETag itself
  is built by one helper (`src/core/stateVersion.ts`) every polled read reuses — B-205's, for
  each of V2's session-readable GETs, whose convention this row states for the one route that
  has it today. The scenario is S-BTN-235.

- **2026-11-19 — R-BTN-66, R-BTN-133, R-BTN-194, R-BTN-107, R-BTN-140, R-BTN-188, R-BTN-189,
  R-BTN-184, R-BTN-183, R-BTN-182, R-BTN-198, R-BTN-47, R-BTN-92, R-BTN-96, R-BTN-139, R-BTN-141,
  R-BTN-26, R-BTN-13, R-BTN-12, R-BTN-73 / R-BTN-95 and §12.9 amended; S-BTN-218 and S-BTN-219
  retired; S-BTN-116, S-BTN-209, S-BTN-220, S-BTN-233, G-BTN-136 and G-BTN-168 amended;
  S-BTN-239, S-BTN-240 and G-BTN-172 added: no commit signature is verified (B-263, B-264).**
  Rules changed: R-BTN-66 (the owner-signed control inputs and `require_signed_control` are
  gone), R-BTN-133 (the runner verifies no signature and loads from the claim's snapshot),
  R-BTN-194 (the brief mark is gone; `last_written_by` carries `human`, decided when it is
  recorded, and a brief is the owner's only where it is true), R-BTN-198 and §8.1's heartbeat
  (the handed ticket carries no `brief`), R-BTN-13 (no `git`-namespace signature), R-BTN-12
  (`EXPEDITE` is never a signed input), R-BTN-107 (no `home-signed` source; `builtin` is
  refusable by policy, sidecars with it), R-BTN-182 (the one executor a policy may refuse a
  trusted leg is `builtin`), R-BTN-183 (a merge leg's end names the merge result), R-BTN-140 (reach by name: a list-less home's, under the policy's
  `repos.unlisted`), R-BTN-47, R-BTN-92, R-BTN-96, R-BTN-139, R-BTN-141, R-BTN-26 and
  R-BTN-189 (each says "with reach" and cites R-BTN-140 where it said `code_repos`),
  R-BTN-188 (the knobs `repos.unlisted` and `executor.builtin` and their dry run), §12.8's
  list of what lies outside every guarantee (the deployment's forge gate; a session on the
  human identity's forge credential), R-BTN-184 (the floor gains the rest of `.github/**`,
  both other `CODEOWNERS` places and Codex's configuration, names agent and package
  configuration at any depth, and states how a glob matches), R-BTN-73 / R-BTN-95 and §12.9
  (the `out-of-course` finding), §4.4's board post (no `brief`, no `control`) and §4.3's
  observation (`repos_unlisted`), §6.6's rule table (rule `executor`, and "with reach" in
  rules 13 and `floor`), §13 and §14 (the fields that carried the record; `scope_findings`;
  `stops.runners` and `stops.unreached`).
  The adversarial review of 2026-11-18 (`spec/review/`) found that `require_signed_control`
  promised more than it verified: R-BTN-66 named agent configuration, goals and `EXPEDITE`
  among the inputs that count only when owner-signed, while only the four groups a runner
  loads were verified (its SEC-3), and a merge could carry unsigned bytes past the first-parent
  walk (its SEC-1). The owner's answer was to ask what the signature was for: "do we need
  signature verification at all if we have controls in place to prevent untrusted commits to
  main in the first place?" In the deployment that needs the protection, no leg holds a forge
  credential: its writes pass a host-side gate, the merge runner's included, and board posts
  come from a trusted process ("I don't think commits need to be signed as the board goes into
  baton's db, not git"). What a signature still stopped was an agent session on a human's
  forge credential, and the owner ruled that out of the model: "this is an unsupported
  scenario in the 'protected' mode implemented in fieldhouse. Think of it as a 'break glass'
  emergency option where an incident necessitates circumventing the normal factory workflow,
  thus protections like siganture verifiction don't make sense." On whether to keep the
  mechanism for `cooperative` homes: "Retire it everywhere. cooperative then openly means 'no
  protection for control paths', and the spec loses a large mechanism."
  So the spec verifies no commit signature. The brief mark goes with it: Baton records who last
  pushed a ticket's file with `human`, true only for the policy's human identity, and a quote
  is the owner's only there. A break-glass change is made visible and never
  refused — the `out-of-course` finding, whose Needs-you line the owner worded ("Emergency
  interactive session … this session was *not* a normal Fieldhouse process"; "'an interactive
  session' is fine, no need to name the harness"). Two more of the review's findings were
  decided with it, each as a policy knob because the owner wanted the restriction for the
  protected case alone ("agreed for the fieldhouse case (cooperative case needs no git proxy
  in the first place, so in that case this is unenforced)"): `repos.unlisted` settles the
  review's FND-2 — R-BTN-140's by-name reading for a home with no list, against R-BTN-47's
  "reach nothing" — by keeping that reading exactly as the code has it under `by-name` and
  ending it under `none`; and `executor.builtin` lets a policy refuse the one executor that
  keeps nothing apart. Neither knob is a guarantee's condition, so no stored floor breaks when
  a deployment gains them. What the deployment makes true — the gate, per-leg credentials, what
  each kind of leg may write — is its own specification's, named in §12.8's list. The code
  that verified signatures stays until B-263 removes it, and its two scenario tests stay under
  `RETIRED_TESTS_ALLOWED` until then; B-264 builds the knobs, `human` and the finding.
  Review, round 1 (three fresh reviewers given the diff and the impact list: residue, security,
  implementability; 27 findings, each checked against the text, none refuted). Fixed: the
  brief rule's `tickets-approved` disjunct let a policy applied later vouch for words written
  before it, and no leg could decide the rule, so Baton computes `human`; `by-name` as first
  drafted reached every unlisted entry of every home, and is the list-less home's reading
  again; rule `executor` applied at an advance with no stated outcome, and is the claim's
  alone; R-BTN-107 still said no knob reads `source`; S-BTN-233 still expected the brief mark;
  the rule table was cited as §6.9; `.gitmodules` had been added to the floor against
  R-BTN-183's outright refusal and is out again; the deployment's gate, read literally,
  refused every leg of a `**` repository and is the forge-executed paths alone; the finding's
  paths are judged by the floor's outright globs, so a `**` repository raises nothing for its
  ordinary merges; one finding per head; an owner resolves one only once listed.
  Round 2 (two fresh reviewers: the new mechanisms, and whole-amendment consistency; 18
  findings, none refuted). The finding's accounting was wrong twice over. Round 1's "any open
  trusted claim" and round 2's first repair ("an arrival naming one of the delivery's
  commits") each let a session on the human's credential hide a push behind any ticket's PR,
  while the merge runner's own large merges were listed as emergencies. It is now a record
  naming the delivery's head: a trusted leg's reported end, or a `pr-merged` arrival (round 3
  took out a further condition, below). The delivery-chain-gap finding
  could not be accounted and fired on webhook reordering; it is gone, and what the finding
  does not see is listed in §12.9. `human` was computed at each read, so naming a human
  identity later vouched for earlier pushes; it is decided when the record is made. Reach by
  name could put a protected, unconsenting repository in a cooperative home's scope; it now
  needs that repository's own `by-name`. The floor's grammar left nested agent and package
  configuration outside it; those entries are any-depth. Five rules still defined reach as
  `code_repos` membership, S-BTN-116 tested the opposite of S-BTN-240, a Decisions line still
  said "no exception", and the seven re-read notes did not parse.
  Round 3 (one fresh reviewer, the last round the process allows; 7 findings, one high, none
  refuted). Round 2 had made the human's merge account only when it "left `human-merge` with
  no discrepancy against the presented head": Baton records neither the presented head nor
  the head a merge merged, a forge's merge commit never equals a PR's head, and the station's
  name is the course's word, not core's — so the honest landing of a control path would have
  been listed as an emergency every time. The condition is gone: a named fact reader's
  `pr-merged` arrival naming the delivery's head accounts, from any station, and §12.9 says
  what that costs. No rule made a merge leg report its merge commit; R-BTN-183 now does. A
  cooperative home with reach to a protected repository could account that repository's
  findings with its own trusted runner; a record now counts only from a runner granted
  `trusted-runner` on the pushed repository, or the fact reader its own policy names. Round
  3's repairs were not themselves reviewed.
  Left open, for the owner. `human` says who landed a ticket's last change, not who wrote each
  line: a runner-written quote in a pull request the human merges reads as the human's, and a
  ticket change the merge runner lands with the human's `std:approval@1` reads as a claim. The
  finding shows a control-path push that is no ticket's merge; a change pushed onto a ticket's
  branch, or beneath its merge commit, and merged by hand is not shown, so it serves an honest
  emergency and not a session that hides. Findings are listed only on the dashboard. A forced push back to
  an older head, and a push whose delivery never arrives, raise nothing.
- **2026-11-19 — R-BTN-200 and R-BTN-201 added; R-BTN-1, R-BTN-33, R-BTN-35, R-BTN-69, R-BTN-74,
  R-BTN-85, R-BTN-86, R-BTN-88, R-BTN-115, R-BTN-161, R-BTN-165, R-BTN-168, R-BTN-171, R-BTN-188
  and R-BTN-189 amended; S-BTN-237, S-BTN-238, G-BTN-170 and G-BTN-171 added: a ticket source as
  a reader and a writer, a store that shows Baton's positions, and launchers.**
  Rules changed: R-BTN-200 (new, §4.7), R-BTN-201 (new, §8.3), R-BTN-74 (the ticket source is a
  reader and an optional writer; `show` and `note`; `source.writes` in the post, §4.4; `read`
  returns no status or note, and the version contract excludes the writer's own writes; the
  markdown source writes `[file, withdraw]`, `changes` is a reader alone), R-BTN-1 (tickets live
  in the ticket source's store, git by default), R-BTN-33 (core reads `display.status` for
  R-BTN-200 too; the dashboard links a ticket with a `path`), R-BTN-35 (a ticket gone from its
  source), R-BTN-69 (the station field `display_status`), R-BTN-85 (the subs
  `display-unconfirmed` and `display-unwritable`), R-BTN-86, R-BTN-161 and R-BTN-165 (children
  and handler tickets are written to the ticket source, not git; a raise on a source with no
  `file` fails), R-BTN-88 (tickets rebuilt from the ticket source and git; source entries not
  exported), R-BTN-168 (a cancel on a source with no `withdraw` waits for the store's closure),
  R-BTN-171 (the source kinds — `source-show`, `source-note` and a custom source's `withdraw` —
  and the `source` class; ordering per class; a queued `withdraw` drops the ticket's queued
  source entries; refusal and lateness of `source-show` and `source-note` are R-BTN-200's; the
  withhold caveat), R-BTN-188 (the knob `outbox.source`; an ejected source needs a deliverer on
  `outbox.source`, no longer on `outbox.git`), R-BTN-189 (`tickets-approved` needs the markdown
  source), R-BTN-115 (`forge-check` is the one kind written to the forge outside git); also the §4
  lede, R-BTN-127's `runner start` row, §13 (`board_head.source_writes`,
  `tickets.display_refresh`, `outbox.kind`, `fields`, `delivered_ref`, the late clock), §14's
  heartbeat and outbox claim, G-BTN-154, G-BTN-156, and the Decisions on git as the home of
  ticket content, the two exceptions to core reading opaque values, and the outbox.
  Driven by an adopter persona: an organization that plans in Linear, talks in Slack and runs
  agents in Claude Code on the web sessions, prompted by a comparison with a software-factory
  proposal that used an issue tracker as the human view and a controller that starts hosted
  sessions. The owner's rulings: tickets may live outside git ("yes", 2026-11-19) — git stays
  the ledger for the work's evidence, the ticket source becomes the ledger for tickets, and the
  context pages (`architecture.mdx`, `vocabulary.mdx`, `product.mdx`) say so; Baton steers and
  the tracker shows (option A, 2026-11-18), status moves made in the tracker steering a few
  commands later (option B, not specified here); the source's interface named as a reader and
  a writer (the owner's proposal, 2026-11-18); a status a person sets in the store shown again
  by a generic core rule rather than left until the next move or caught by tracker code ("b",
  2026-11-19), which narrows nothing in 2026-11-01's ruling, since a refresh catches no pusher;
  and a launcher outside Baton for hosted sessions ("a is fine", 2026-11-18). The markdown
  source exports no `show`, since a status written into git for people to read would bring back
  the status-in-git pattern R-BTN-193 retires. Rejected: the executor starting hosted sessions,
  since a session started by a provider's trigger offers no `stop` or `end` (R-BTN-107's
  contract); launches queued as outbox entries, since Baton would decide when work runs
  (R-BTN-45); R-BTN-85's `position-disagrees` as the drift signal, since it reads the markdown
  source's `available` alone. A tracker source stays off `protected` with no new knob:
  `outbox.source` admits no deliverer there, and an ejected source needs one (R-BTN-188); and
  `tickets-approved` now requires the markdown source, whose tickets are files a human lands.
  Slack as a notice channel needs no amendment: a delivery runner sends Needs you by any channel
  and core names none (R-BTN-163). Answers taken in Slack, through the tracker, are a later
  amendment. Design: `docs/plans/duvo-persona-integrations.mdx`.
  Review: two adversarial reviews of the first draft, one for consistency and one for mechanism,
  found, among others, that a refused or late status write held the ticket and raised a
  condition; that the snapshot a move's own sync started read the store before the show was
  delivered and posted a false drift and note; that a value the reader never posts back looped
  forever; that the recommended `<updatedAt>:<digest>` version moved on the source's own
  writes; that `show` could close a ticket and an unordered `withdraw` could be undone by a
  later show; that a tracker source's `withdraw` was still a git write; that nothing bounded a
  launcher's repeat starts or kept the hint out of the agent's prompt; that `interact` still
  waits under a claim a paused session cannot hold; and that R-BTN-1, R-BTN-35, R-BTN-86,
  R-BTN-88, R-BTN-161 and a Decision still placed tickets in git. Each is fixed above: judging
  only snapshots observed after the delivery, three unconfirmed deliveries then a Sync-screen
  discrepancy, refused or late source writes dropped, `read` free of status and notes, `show`
  refusing a closing value, `withdraw` dropping queued source entries in the same class, the
  launcher's own start record, an API key for agent-readable sessions, and suspend at once on a
  host that pauses.

- **2026-11-19 — the spec holds the current state only: every date, quotation of the owner and
  replaced choice moved out of the section files into this history.**
  Rules changed: none.
  The owner, 2026-11-19, of Fieldhouse's spec and then of this one ("Baton's spec: it mixes
  history into the spec text the same way" — "address these remaining concerns"): "Please
  separate spec text (which only contains the current version of the spec, not deprecated claims
  for history, no corrections) and the spec history file (a separate file which contains the
  lineage of the current spec file's contents)." `docs/context/spec-writing.mdx`'s rule 4
  already said so — "Current state only. Dates, rationale and rejected alternatives go to
  `spec/BATON_SPEC_HISTORY.md`. A Decisions entry is one line and cites the rules it decides" —
  and the section files did not keep it: 191 of the Decisions lines carried the date of the
  decision, often the owner's words and sometimes "Reversed …" or "amended …"; some twenty
  rules carried "(the owner, date)" or a quotation; the open questions told which had closed.
  No rule changes meaning. What changed:
  - **§ Decisions**: each line keeps the choice, what it was chosen over, its reason and the
    rules it decides; the dates, the owner's words, ticket ids naming who asked, "Reversed …",
    "amended …" and "which the history keeps" are gone.
  - **Rules** in §1, §2, §3, §4, §5, §7, §8, §10, §12, §15 and §16 lose their inline
    attributions and quotations; §8's list of a leg's environment says no `IR_BATON_*` alias
    exists, in place of when the aliases were removed.
  - **§ Open questions** drops the note of two items that are no longer open and the dates of
    the others.
  - **The front** carries today's date as its Updated line.
  - **Dates that stay**, because each is a fact a rule states: the front's Updated line, the
    span of §3's cron measurement, the cutoff dates `check:spec` reads (§4), and the MCP protocol revisions.
  - **`npm run check:spec` now fails lineage in the spec text** — a calendar date outside those
    stated facts, or the owner quoted (`lineage` in `scripts/check-spec.mjs`, with a unit
    test) — so the separation is kept by a check, not by care.
  Everything removed is kept verbatim under *Lineage moved out of the spec, 2026-11-19*, below
  the Decisions in full. No review round was run: the change removes words and adds a check.

- **2026-11-18 — §3.1 R-BTN-47, §4.2 R-BTN-74, §4.4, §6.1 R-BTN-120 and §11.3's owner routes
  amended; S-BTN-241 added: dependencies on another repository's tickets (B-113).**
  Rules changed: R-BTN-47 (*Relations stay home* relaxed for `depends_on` alone, with the
  visibility-and-consent clause), R-BTN-74 (the markdown source posts qualified ids as written;
  `baton ticket check` and the ticket commands take them), §4.4 (the post's judgment of a
  qualified `depends_on` — unregistered and unknown targets refused, consent, the cross-board
  cycle, the sync's dependencies read), R-BTN-120 (a qualified prerequisite resolves against the
  target's board, as for a local one), §11.3 (the owner route
  `POST /v1/owner/{repository}/dependency-consents`). Until now a wait on another repository's
  ticket could only be written as prose (a `**Waits on:**` line), so nothing stopped a claim
  before the other repository's work was done; a file URL was considered and rejected — a done
  ticket moves to `archive/`, so the URL breaks exactly when the dependency is met. The owner,
  2026-10-25, asked for a dependency that is not just a local id, and Baton already names
  tickets by their qualified id (`docs:R3-1205`), so `depends_on` takes it. `parent` (so
  `blocked_by`) stays home, and an unqualified id stays local. Visibility is judged over the
  principals a board reaches — its owner keys and runner grants, an administrator's lowering
  nothing — so a dependency on an equally visible target (the same owners, the instance's usual
  shape) asks for nothing, and one on a less visible target needs the target repository owners'
  consent, recorded as R-BTN-140's cross-repository consent is (its `code_repo_consents` table
  itself still waits on its own ticket; `dependency_consents` is migration 0062). Round 1 of
  its review closed a hole at the centre: a one-board cycle any of whose edges was spelled
  self-qualified escaped both checks — the one-board graph keyed bare local ids, and the
  cross-board walk detected the loop but skipped it as one board's own — so a self-qualified
  edge now reads as its local id in the one-board graph (`checkPayload` takes the posting
  repository's id), and everywhere else that reading belongs: the sync's dependencies read
  answers a self-qualified id against the posting repository's own board (a checkout whose
  `repos` map names no id of its own — no origin to match, or a `.git` suffix on the map's
  value — no longer fails its run on one), `baton ticket claim` reads one from the same
  checkout's archive and status, never a depth-1 clone of the repository's own remote, and
  `baton ticket check` checks one as a local id. Round 1 also made the walk's bound real
  (`BOARDS_MAX`, written as a refusal but never thrown, could be walked past within a pass)
  and the read's `url` honest: null for a closed target, whose file the archive moved along a
  path no closing keeps, rather than a guessed `tickets/<id>.mdx`. The ticket is
  B-113; fieldhouse FLDH-27's wait becomes `depends_on: [baton:B-111, baton:B-112]` when the CLI
  release carrying this is pinned.

- **2026-11-18 — §13's Runners view indexes: the Runners view reads one query per list, however
  many runners were ever registered (B-250).**
  Rules changed: none; §13's index notes.
  Following B-235–B-243 (the owner's 2026-11-15 plan to bound what each read costs after
  production passed Cloudflare's free-tier limit of 5,000,000 Durable Object `rows_read`/day on
  2026-11-14 and again on 2026-11-15), the dashboard's Runners view — `runnersView`, served by
  `GET /v1/ui/state`'s `runners` — ran about six queries for *every* runner row ever
  registered, reaped ones included (R-BTN-3 keeps the rows): the latest transcript (a UNION
  over `transcripts` and `pending_transcripts`), `runner_capabilities`, the runner's declared
  courses, its active claims, its newest open activity and its latest `status_report` — about
  1.9k statements a poll (~3.6k rows_read) on the B-240 harness with 300 old runner rows. It
  now reads one query per list — eight statements whatever the fleet's size — each covering a
  set bounded without the runners' count: the declarations (R-BTN-149's retention prunes a
  runner unseen 30 days), the active claims (`claims_active_by_runner`) and open activities
  (`activities_open`) through their partial indexes, the status reports through migration
  0063's partial `messages_reports`, and the transcripts and pending transcripts each walked
  once — what the per-runner reads already walked in sum, a latest-per-runner read being
  keyable by nothing but the runners registered, the very count this stops paying. The served
  `runners` JSON is unchanged: a test compares it with what the per-runner reads built, re-run
  as they were, across ties (two claims claimed at one instant, two open activities started
  and received at one instant, a transcript re-reported under a second claim at the same
  instant, two transcript pointers of one heartbeat's instant told out of lexical order beside
  a pending pointer at that instant — the latest-transcript fold keeps the union read's own tie
  rule: a linked pointer before a pending one at one instant, the lexicographically least
  `(repo, path, claim_id)` within one table, the order its autoindexes fed the per-runner
  read's sorter), fallbacks (an older pending pointer), a lapsed
  lease with the claim still held, a reaped runner, a course no repository registered, and 300
  unseen runners; on the Cloudflare host the view's reads measure 362 rows on that harness
  state, inside the ticket's 500-row target. Migration 0063 also adds `runners_by_hostname` —
  the view's own served order — without which the `ORDER BY hostname, id` sort reads every row
  twice on the Cloudflare host; the timeline's lanes read stays pinned to `runners_live`
  (0052), whose selective walk the new name-ordered index would otherwise displace.

- **2026-11-19 — §8.3 R-BTN-202: a runner's local queue, and local orders while Baton is
  unreachable (B-248).** Rules introduced: R-BTN-202; scenario S-BTN-242. §14's advance and end
  bodies take `local_order`. The owner filed B-248 on 2026-11-15, after the second day the Durable
  Object's read quota took Baton down and every runner sat idle for about ten hours; on 2026-11-19
  Baton's write quota took it down again. The ticket proposed a git lock — the marker
  `baton tickets claim --offline` writes — before an offline order. The owner ruled it out on
  2026-11-19: "I don't want the git based lock to remain as a fallback because then anyone trying
  to understand lock state must take it into account (who knows which client has temporary issues
  reaching the baton server...). Instead, I think we should print a warning stating that there is
  no guarantee that another runner is not executing the very same ticket's pending leg. And then
  just let the runner do its thing. It should keep trying to reach the baton server." The owner
  chose, the same day, to report the offline result through an ordinary claim and advance rather
  than a new route. The ticket's other safeguards — refusing an order the last snapshot showed
  held, on hold or outside the grant — need a snapshot the runner does not keep; Baton's claim on
  return judges each instead. The provenance rides the `advanced` event (or the end's) rather
  than an event kind of its own: a new kind rebuilds `events`, a write of every row. The branch
  first also kept Baton's recommendations as a queue, so an idle runner asked less often; B-287
  (#297), merged the same day, made the runner's claim one unnamed request with no
  recommendations read, so the queue holds only orders and an offline order names its leg.

- **2026-12-10 — §11.4 R-BTN-155: a dashboard session lives 12 hours, by the owner's ruling
  (B-296).** Rules changed: none in substance; R-BTN-155 already says 12 hours, and R-BTN-16's
  cookie sentence cites it. The spec said 4 hours before the 2026-11-19 simplification, which wrote
  down what the code did; B-296 asked the owner to choose. The owner, 2026-12-10, in the
  supervisor's session: "B-296, the session lifetime: 12 hours is good". Two test comments that
  still said 4 hours now say 12; `SESSION_MS` is unchanged. PR #785, which would have made new
  sessions 4 hours, is closed unmerged.

## Retired requirements

| Id | Title | Retired by | What replaced it |
|---|---|---|---|
| R-BTN-17 | mirror preconditions | B-492 | No mirror writes to git. |
| R-BTN-41 | the review queue is bounded | this rewrite (2026-10-20) | `roadmap-pr`'s ranking code, in docs' `BATON_ROADMAP_PR_COURSE`; core counts `max_queue` (R-BTN-79) |
| R-BTN-52 | hooks narrow and order; they never grant | R-BTN-98 (2026-10-16) | workers rank (`rank.mjs`); recommendations are gates plus the default order |
| R-BTN-54 | the trust model, stated | R-BTN-98, R-BTN-102 (2026-10-16) | Baton runs no repository code; the machine key's trust (R-BTN-102); R-BTN-66 |
| R-BTN-59 | local hooks: the same interface, trusted code | R-BTN-98 (2026-10-16) | nothing: the local host runs no hooks |
| R-BTN-80 | notices: Baton queues requests for people; couriers deliver them | R-BTN-164 (2026-10-20) | conditions and handler courses (R-BTN-160–R-BTN-163, R-BTN-169); the forge-check notice lifecycle moved into R-BTN-114 and R-BTN-115 |
| R-BTN-103 | worker couriers deliver from a pool | R-BTN-164 (2026-10-20) | a courier is a runner with a capability, running a handler course (R-BTN-161) |
| R-BTN-118 | a running leg's output streams to its viewers and is never stored | R-BTN-128 (2026-10-21) | `baton leg log -f` follows the run's chunks in the owners' log location; the dashboard shows no live output |
| R-BTN-162 | a suspended leg waits, then resumes with a restart | the complexity review's ruling 1 (2026-12-08), B-564 | nothing: a leg asks a person by ending into a person's leg or by `interact` (§7.2); the built `short_waits` stays (R-BTN-72) |
| R-BTN-164 | Baton queues no notices for people | this rewrite (2026-10-20) | one line in §7's introduction; `baton decision list` in R-BTN-163 |
| R-BTN-170 | the window | this rewrite (2026-10-20) | **Migrations the implementation still carries**, below |
| R-BTN-78 | posted decisions block, and are not resources | B-166 part 1 (2026-11-01, B-161 "One primitive") | the queued person leg's question, posted by the ticket source (R-BTN-116); `hitl.decision`, the `decision` block kind and `ticket_decisions` go with it |
| R-BTN-104 | open world: a claim may name a ticket Baton has not seen | B-166 part 1 (2026-11-01, B-165's review default) | a closed world: a ticket is claimable after the first post that names it, which the forge's notification or a runner's poll makes a minute away (R-BTN-5) |
| R-BTN-148 | open-world settlement, misdeclared claims, tainted branches | B-166 part 1 (2026-11-01, B-165's review default) | nothing: no provisional claim, no author gate, no taint |
| R-BTN-166 | a choice station: the first leg ready wins | B-166 part 1 (2026-11-01, B-165's review default) | a person leg's `expires: {after_s, reached}` (R-BTN-116); no general race between legs |
| R-BTN-173 | light questions: answered in the claim, or promoted to git | B-166 part 1 (2026-11-01, B-161 "One primitive") | the plain path: a handler ticket written git first, asked through its person leg, the restart formed by Baton from the answer (R-BTN-161, R-BTN-162, R-BTN-169) |
| R-BTN-175 | the ontology language, its validation and its bounds | B-166 part 4 (2026-11-02, B-162 "Nothing; move it out") | nothing in core: a runner decides what the keys and tools it holds amount to and declares it, its check testing them (R-BTN-121, R-BTN-174); `src/core/ontology.ts`, the translator, the grammar and the conformance suite go in B-167 |
| R-BTN-176 | the atoms a route choice reads | B-166 part 4 (2026-11-02, B-162) | nothing in core: the course's `rank.mjs` and leg instructions read the instance and fleet views (§6.10, R-BTN-98, R-BTN-99) |
| R-BTN-177 | route choices: advice on how a leg runs | B-166 part 4 (2026-11-02, B-162) | §6.10's paragraph: which model and key a leg uses is the course's; no `advice`, `taken`, `BATON_ADVICE`, `BATON_TAKEN` or `route_last` |
| R-BTN-97 | a sync off a CI sandbox | the simplification review (2026-11-19) | nothing: a duty of the operator on a host Baton cannot observe |
| R-BTN-154 | the second id on R-BTN-130's heading | the simplification review (2026-11-19) | R-BTN-186 (what a delegated key reaches); the MCP design is in `spec/proposals/people-and-dashboard.md` |
| R-BTN-169 | the standard handler courses `ask`, `deliver` and `announce` | the simplification review (2026-11-19) | unbuilt; the text is in `spec/proposals/conditions.md` |
| R-BTN-200 | the store shows Baton's position | the simplification review (2026-11-19) | unbuilt; the text is in `spec/proposals/tickets-and-sources.md` |

R-BTN-23 (retry policy) is not retired: it is merged into R-BTN-122, whose heading carries both
ids. R-BTN-21, R-BTN-27, R-BTN-42, R-BTN-43 and R-BTN-49 are the `roadmap-pr` course's own rules,
defined in docs' `BATON_ROADMAP_PR_COURSE` (check-spec's `COURSE_IDS`).

## Retired scenarios and gates

| Id | What it tested | Retired by | Note |
|---|---|---|---|
| G-BTN-9 | mirror commits parse with the repository’s readers | B-492 | No mirror commits. |
| G-BTN-41 | mirror notes do not identify holders | B-492 | No mirror notes. |
| S-BTN-29 | hooks and probes | R-BTN-98 (2026-10-16) | G-BTN-84 covers no repository code in Baton |
| S-BTN-35 | a claim during a hook call | R-BTN-98 (2026-10-16) | the one-transaction claim stays (G-BTN-1, G-BTN-2) |
| S-BTN-46 | a decision reaches its owner through personal couriers | R-BTN-164 (2026-10-20) | `test/integration/S-BTN-46.decision-reaches-owner.test.ts` tests retired behaviour; S-BTN-131 replaces it |
| S-BTN-60 | worker couriers and the pool | R-BTN-164 (2026-10-20) | `test/integration/S-BTN-60.worker-couriers.test.ts` tests retired behaviour |
| S-BTN-68 | the merge check posted from confirmed ends and the owners' conclusions map | B-502, B-503 | Check courses and conclusion publishing retired; S-BTN-393 covers the retired settings. |
| S-BTN-70 | watching a leg over Baton's relay | R-BTN-128 (2026-10-21) | S-BTN-99 covers following a running leg from the log location |
| S-BTN-90 | decision severities routed to couriers, reminders | R-BTN-164 (2026-10-20) | ordering by severity survives in S-BTN-131 |
| S-BTN-135 | the window | this rewrite | migration (R-BTN-170) |
| G-BTN-54 | hook sandboxing | R-BTN-98 (2026-10-16) | G-BTN-84 |
| G-BTN-60 | gates re-checked after a hook call | R-BTN-98 (2026-10-16) | one transaction per claim |
| G-BTN-72 | one notice per courier per open decision, reminders, pool copies | R-BTN-164 (2026-10-20) | G-BTN-154 |
| G-BTN-93 | only a confirmed end queues a successful required check, using the owners' conclusions map | B-502, B-503 | No check is queued. |
| G-BTN-95 | leg output relayed only from the holder to authorized same-origin viewers | R-BTN-128 (2026-10-21) | G-BTN-118, G-BTN-119 |
| G-BTN-103 | only check-runner keys claim check tickets | B-502, B-503 | Check-runner is not a live principal. |
| G-BTN-110 | notices carry severity; per-severity routing | R-BTN-164 (2026-10-20) | — |
| G-BTN-28–30, -34, -45, -46, -48, -52, -65 | the `roadmap-pr` course's own logic | moved 2026-10-14 | docs' `BATON_ROADMAP_PR_COURSE` §7 |
| S-BTN-25 | two runners on one ticket: markers under a foreign nonce, `foreign-write`, `baton.station-jump` | B-166 part 1 (2026-11-01, B-158) | Baton reads markers only for outputs (R-BTN-82); the fence layers cover cooperating runners (S-BTN-2, -4) |
| S-BTN-85 | in-claim retries | B-166 part 1 (2026-11-01, B-165) | a leg that tries again loops in its own script (R-BTN-122) |
| S-BTN-87 | timers on attempts and readiness: `first_attempt`, `ready` | B-166 part 1 (2026-11-01, B-165) | the stalled notice is S-BTN-134's and S-BTN-10's; no budget timer |
| S-BTN-133 | a choice station | B-166 part 1 (2026-11-01, B-165) | a person leg's expiry: S-BTN-67, S-BTN-129 |
| S-BTN-138 | a light question | B-166 part 1 (2026-11-01, B-161) | S-BTN-127, S-BTN-128 cover the plain path |
| G-BTN-50 | markers carry their claim's nonce; a foreign one logs `foreign-write` | B-166 part 1 (2026-11-01, B-158) | — |
| G-BTN-86 | an unknown ticket is claimable only at its `start_leg`, provisionally | B-166 part 1 (2026-11-01, B-165) | S-BTN-58: `not-eligible` until a post names it |
| G-BTN-151 | a choice settles to the first leg whose prerequisites hold | B-166 part 1 (2026-11-01, B-165) | G-BTN-152's `expires` instant; G-BTN-90 |
| G-BTN-158 | a light question settles once, in the claim or from git | B-166 part 1 (2026-11-01, B-161) | G-BTN-147 |
| S-BTN-139 | the ontology's closure over holdings | B-166 part 4 (2026-11-02, B-162) | `test/integration/S-BTN-139.ontology.test.ts` tests retired behaviour until B-167 deletes it (`RETIRED_TESTS_ALLOWED`); declared capabilities are S-BTN-92's and G-BTN-5's |
| S-BTN-140 | a program refused | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-141 | bindings narrow | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-142 | the grant before the closure | B-166 part 4 (2026-11-02, B-162) | an ungranted capability never counts: G-BTN-5 |
| S-BTN-143 | matching on derived capabilities | B-166 part 4 (2026-11-02, B-162) | matching by name: S-BTN-74, S-BTN-92 |
| S-BTN-144 | why not, for a derived type | B-166 part 4 (2026-11-02, B-162) | `not-declared` and `not-granted`: S-BTN-74 |
| S-BTN-145 | the environment is R-BTN-144's under the ontology | B-166 part 4 (2026-11-02, B-162) | R-BTN-144's own scenarios |
| S-BTN-146 | derived sets' freshness and bounds | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-147 | a codegen route choice | B-166 part 4 (2026-11-02, B-162) | `test/integration/S-BTN-147.route-choices.test.ts` and `S-BTN-147.runner-half.test.ts` test retired behaviour until B-167 deletes them (`RETIRED_TESTS_ALLOWED`) |
| S-BTN-148 | a reviewer route choice with hysteresis | B-166 part 4 (2026-11-02, B-162) | the course's ranking: S-BTN-27 |
| S-BTN-149 | who steers a route choice (`atoms_from`) | B-166 part 4 (2026-11-02, B-162, B-165) | — |
| S-BTN-150 | atom shapes | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-151 | refinement of `std:api-capacity@1` for route choices | B-166 part 4 (2026-11-02, B-162) | schema refinement stays R-BTN-108's |
| S-BTN-152 | strata and reserved names | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-153 | route-choice delivery and overrides | B-166 part 4 (2026-11-02, B-162) | a mid-run unusable provider: S-BTN-20, S-BTN-91 |
| S-BTN-154 | route-choice limits and conformance | B-166 part 4 (2026-11-02, B-162) | — |
| S-BTN-155 | the ontology's merge and acceptance | B-166 part 4 (2026-11-02, B-162) | — |
| G-BTN-159 | the gate stratum is monotone in granted holdings | B-166 part 4 (2026-11-02, B-162) | G-BTN-5 |
| G-BTN-160 | the evaluator agrees with clingo, bounded by counts | B-166 part 4 (2026-11-02, B-162) | — |
| G-BTN-161 | a route choice's advice never refuses, identifiers only | B-166 part 4 (2026-11-02, B-162) | G-BTN-49 |
| S-BTN-218 | owner-signed briefs and the control record | the 2026-11-19 amendment | nothing: no brief mark and no `control` record; `test/integration/S-BTN-218.signed-briefs.test.ts` tests retired behaviour until B-263 deletes it |
| S-BTN-219 | `require_signed_control` | the 2026-11-19 amendment | nothing: no commit signature is verified; `test/integration/S-BTN-219.require-signed-control.test.ts` tests retired behaviour until B-263 deletes it |
| S-BTN-14 | adoption's mirror preconditions | the simplification review (2026-11-19) | no test; S-BTN-16 is the mirror's remaining row |
| S-BTN-205 | per-run domains | the simplification review (2026-11-19) | the mechanism was removed from the spec |
| G-BTN-8 | adoption, proved only by S-BTN-14 | the simplification review (2026-11-19) | |
| G-BTN-22 | adoption, proved only by S-BTN-14 | the simplification review (2026-11-19) | |

Parts retired from surviving rows: S-BTN-105 and G-BTN-124 keep only the override half (the rest
became S-BTN-110 and G-BTN-129, 2026-10-19); S-BTN-95 and G-BTN-115 lost the legacy
`provider-exhausted` mapping; S-BTN-97 and G-BTN-117 the twelve old command names; S-BTN-108 the
second repository's window case; S-BTN-110 the B-33-form move; S-BTN-134 and G-BTN-152 the
phase-1 translation; G-BTN-154 "after phase 4"; S-BTN-132 the empty call's `baton.call-empty`;
S-BTN-49, G-BTN-76 and G-BTN-127 the `children` selector and the parent's provisional `spawned`
block; G-BTN-87 delivery as a worker courier; G-BTN-120 S-BTN-60's half. The second G-BTN-145 (API
keys, R-BTN-159) is G-BTN-155. The schema review (2026-10-20) retired S-BTN-64's and S-BTN-123's
`isolation` refusal (now rule 4's `missing-capability`), S-BTN-68's course-file `checks` proposal,
G-BTN-127's `run` selector and G-BTN-152's "timing" qualifier (every retired course field is
refused). The 2026-11-19 amendment retired S-BTN-209's `home-signed` case, S-BTN-220's
and S-BTN-233's brief mark, and G-BTN-168's `home-signed` host.

The simplification of 2026-11-19 moved the scenarios and gates of unbuilt designs to `spec/proposals/scenarios.md`; they are not retired and keep their ids.

## Old § → new §

| Old | New |
|---|---|
| header, status line, Reads first | spec header; history (this file) |
| 1. Why this exists | §1 |
| 2. What lives where | §1; §4.1 |
| 2a. Repositories and courses | §3.1, §5.1; names and etymology: history |
| 2b. The boundary | §1 (R-BTN-50); its "what moves" table: history |
| 2c. Hooks, probes and the trust they imply | retired (hooks); probes §6.3; trust §1 (R-BTN-66), §12 |
| 2d. Courses change without Baton | §5.7; §1 (R-BTN-66) |
| 2e. Stations and legs: the course file | §5.2, §5.3 |
| 2f. Ticket sources and the CLI's defaults | §4.1, §4.2 |
| 2g. Blocks | §6.1–§6.4; queues §5.4; notices §10 (forge-check only) |
| 2h. Positions, history, replay | §5.3, §5.5, §4.7, §9.8 |
| 2i. Child tickets, the capacity envelope, export | §4.6, §2.3, §4.8 |
| 2j. Time on legs | §6.5, §7.5; the doorbell §8.1 |
| 2k. Forges, sync keys and pulled syncs | §3 |
| 2l. Baton serves state; workers decide | §1 (R-BTN-98), §6.6, §6.7, §8.2, §4.5, §3.3; worker couriers retired |
| 2m (intro), 2m.1 The runner as organizer | §8.3 |
| 2m.2 Typed outputs | §5.5 |
| 2m.3 Session links, checks and couriers | §8.5 (session links), §10 |
| 2m.4 Registering without a user's key | §8.2, §11.1 |
| 2m.5 Watching and stopping a running leg | §8.5 |
| 2m.6 A leg's prerequisites | §6.1; capability types §5.6 |
| 2m.6a Retries per leg | §7.4 |
| 2m.6b Fresh context, a planning course, urgent decisions | §8.4 (R-BTN-123), §5.8 (`epic`), §7 (severity, R-BTN-125) |
| 2m.6c A prerequisite can fail during a leg | §6.2 |
| 2m.6d The CLI as a command tree, and a leg's log | §11.3, §8.5 |
| 2m.6e One registry of actions | §11.3 |
| 2m.7a The wire, the settings and the interfaces | §14, §13, §2.1 |
| 2m.7 What core gains | §13, §14 |
| 2m.8 Scenarios and gates | §15 |
| 2n. One primitive per kind of prerequisite | §6.1; its window: history |
| 2o. A leg runs in a checkout of its commit | §8.4 |
| 2p. A course is what its source names | §5.1 |
| 2q. Conditions … compensation | §7 |
| 2q.1 Scenarios and gates | §15 |
| 3. The service | §2.1 |
| 3a. Hosting | §2.1 |
| 3b. Tenancy | §2.2 |
| 3b.1 Scenarios and gates | §15 |
| 4. Data model | §13 |
| 5. Workers | §8.1 |
| 6.1 The lock, 6.2 Claiming | §9.1 |
| 6.3 Holding, 6.4 The sidecar, per harness | §9.2 |
| 6.5 Ending a claim | §9.4 |
| 6.6 Reaping | §9.5 |
| 6.7 Confirming completions | §9.6 |
| 6.8 Transcripts, 6.9 Activities | §9.9 |
| 6.10 Attempts, retries and the automatic hold | §9.7, §7.4 |
| 6.11 Resuming | §9.8 |
| 6.12 The ticket as a course | §5.3, §9.3 |
| 6.13 The runner | §8.3 |
| 7.1 Board sync | §4.3, §4.4 |
| 7.2 Matching | §6.6 |
| 7.3 The `roadmap-pr` course's provider logic | docs' `BATON_ROADMAP_PR_COURSE` |
| 8. Ticket overrides: expedite and hold | §6.8 |
| 9. Messages | §6.9 |
| 10.1 Principals | §12.1 |
| 10.2 Worker secrets | §8.1, §12 |
| 10.3 The sync principal | §3.2 |
| 10.4 Untrusted text | §12.3 |
| 10.5 Same-site with the product | §12.4 |
| 10.6 Administration | §11.1, §11.2 |
| 10.7 Hardening within a tenant | by rule: §3, §4, §5, §6, §8, §10, §11, §12 (R-BTN-139–R-BTN-158) |
| 11. API | §14 |
| 12. The git mirror | §16.3 |
| 13. Rollout | §16.1, §16.2 |
| 13a. Integration tests | §15 |
| 14. The dashboard | §11.4 |
| 15. What this amends | history (Changelog); open items §2.1, §16.2 |
| 16. Load-bearing assumptions; Depends-on-today | Load-bearing assumptions |
| 16. Must-establish | §15 (Gates) |
| Decisions & rejected alternatives | Decisions (one line each); in full below |
| Open questions | Open questions (current ones) |
| Review record | below |

## Migrations the implementation still carries

Each entry is a transition the specification no longer describes. The code keeps the old form
working until the stated condition holds, then removes it.

- **Writer `session` for stored policies (2026-12-08, B-328).** Migration 0200 records
  `session_writer_at`; a policy version stored before it admits a session claim's
  `std:arrival@1` wherever it admits `sync` (`Policies.admitsSessionArrival`), as the
  `cooperative` preset of that time would have named `session` had it existed. Removed once every
  live arena has stored a policy version since, or the owner rules each arena's stored policy.
- **Posted owner questions move to `decide` (2026-12-06, owner-question routing, D6).** A
  migration moves each open posted decision on a live `create-pr` ticket — `review-question-<n>`,
  `fix-question-<n>`, `review-rounds-<n>` and `run-tests-unreachable` — to `decide` queued at
  the ticket's station, which `decide` leaves (`pr-open`, `reviewed`, `fixed`, `adjudicated`). The moved question is
  Baton's own (R-BTN-116): id `decide-<n>`; a review question's built from the review run's
  output (`source: output`), the others with `source: migrated`, `decide`'s `label` as text. A review question's options become `fix-<i>`,
  `review-rounds`' `round` and the fix question's `review` become `retest`, `merge` becomes
  `accept`, and `fix` stays `fix`; `owner` and `park` have no counterpart and are left out.
  For `run-tests-unreachable`, replace `skip` with an ordinary `retest` option. The
  migration offers no `waive-tests` and grants no waiver: only a `run-tests` output
  naming the exact heads can offer that option ([B-529](history/B-529.md)).
  An answered decision is
  history and moves nothing: a ticket an earlier `park` answer held stays held. The sync stops
  posting `stations[].decisions`, and core refuses a post carrying one (§4.4) only once every
  sync posting to it runs a CLI that posts none: Baton's own sync is pinned (`baton-sync.yml`) to
  a CLI that still posts them, and that pin waits for the forge reader to fit its budget (the
  proposal's *The sync pin*), so B-524's refusal ships after the pin moves; `ticket_decisions` then holds core's
  own decisions alone (R-BTN-163).
- **Runner-distrust state (2026-11-24, B-189).** A heartbeat's `protection` is accepted and
  ignored, never refused, until no request has carried it for 30 days, then refused
  `invalid-params`. A migration drops the `protection_reports` table (the spec's
  `repositories.protection_json`), closes every open `baton.unprotected` with a logged reason,
  and drops `runner_grants`' `trust_level`, `trust_domain`, `role`, `trust_set_by` and
  `model_family` after one release in which nothing reads them (the couriers' go with B-293's
  removal of couriers); an owner-state import accepts an older export carrying a
  grant's role, domain or mark and ignores them. Every floor naming `no-runner-lands` or the
  code's `trusted-domain-separate`, in a `policy_floors` row or a version's `floors`, is dropped
  by one new policy version per repository, made by the migration rather than an approver,
  logged `admin` with both hashes, the knobs dropped, and whether the repository's floors were
  broken before and hold after; stored versions and their hashes are never rewritten. A stored
  version with `merge.trusted` and `tickets.created: filed` stays in force but is named in that event, and the next change to it must
  fix it, the refusal applying then. Stored
  `paths.control: trusted-runner` reads as `approval`, and the retired knobs in a stored
  version are ignored when it is read, until the next version drops them.

- **Tier fields from older clients (2026-11-23).** The server changes first: gate 5, the
  re-tier release in `staleBoard` and the tier reads go before any CLI or sync stops sending a
  tier, since an old server counts an untiered ticket as the top tier and refuses it to a capped
  grant. A board post's ticket `tier`, a heartbeat's `tier_ceiling` and `tier_ceilings`, a
  grant's `max_tier`, a repository registration's or change's `tiers` and the tickets list's
  `?tier=` are then accepted and ignored, never validated (a refused heartbeat would get a live
  runner reaped), each logging one `deprecated-field` event per credential and field per day.
  Stop when no request has carried one for 30 days: they are then refused `invalid-params`. The
  stored `max_tier` values are dropped, widening those grants (the changelog entry); an owner
  who relied on one re-scopes the key by capability before the deploy. A migration drops
  every tier column: the repository's `tiers`, the grant's `max_tier`, the runner's
  `tier_ceiling` and `tier_ceilings`, the ticket's `tier` and `tier_position`, and
  `ready_tickets.tier_position`. What still carries the
  rule goes with it: the vendored decision library's rule 5 (`isEligible`, `fitsTier`, `TIERS`,
  docs-owned, then `npm run vendor`), `src/core/gates.ts`, the failed-rule order in
  `src/core/claims.ts`, the trace checker's re-tier release, `ticketPr.mjs`'s `tier` control
  field, the Quint model's rules 4–7, the `--tier`, `--max-tier` and `--tiers` flags,
  `scripts/start-runner.sh`'s grant line, and the README's and `docs/security-model.mdx`'s tier
  text.

- **One claim per runner on the heartbeat (B-188, 2026-11-17).** The heartbeat answer keeps
  `claim` — the runner's oldest active claim, or null — beside `claims`, and reads the bare
  `session_url`, `leg_finished: <seq>` and a single `fenced` object as the runner's one claim's
  (a bare `session_url` from a runner holding several is dropped and logged), until no
  registered runner runs a CLI before B-188.

- **The V1 dashboard's views (B-191, 2026-11-09; retired by B-203 and B-216, 2026-11-20).**
  §11.4's screens replaced its view list outright; no view name is kept as an alias. The
  retired names, each with the screen that replaced it, as R-BTN-127 lists retired commands:

  | V1's view | what replaced it |
  |---|---|
  | Needs you | Conditions, `/repositories/{repository}/conditions` — the open conditions, the queued person legs and, under "Also waiting", the repository's listings (`GET …/needs-you`); the instance-wide listings on State, `/state` (`GET /v1/admin/tenant`); an adoption on Sync, where it is confirmed |
  | Running, Ready | Board `/repositories/{repository}/board` and Tickets `…/tickets`, one state word a ticket |
  | Runners | `…/runners`, and a runner's page `…/runners/{runner}` |
  | Timeline | the runner's page, its window of claims and activities |
  | Courses | `…/courses` and `…/courses/{course}`; a ticket's position on its page `…/tickets/{ticket}` |
  | Instances | `/instances`, with `/resources` and `/capacities` beside it |
  | Capacity | State, `/state` |
  | Limits | the credential screens (`…/grants`, `…/owners`, `…/sync-keys`), Governance (`…/policy`, `…/settings`, `…/bars`, `…/consents`) and `/resources` for the probe keys |
  | Discrepancies | Sync, `…/sync`, with the held posts |
  | Resolve, as the bare path `/conditions/{condition}` | `/repositories/{repository}/conditions/{condition}`; the bare path keeps answering with a `302` (R-BTN-163) |

  V1 itself — `src/ui/` (`index.html`, `app.css`, `app.js`), polling `GET /v1/ui/state` — went
  with B-193's shell. B-203 retired that route, its registry entry `ui.state` and its §14 row,
  and `POST /v1/ui/claims/{id}/resolve` (replaced by `…/confirm` and `…/release`, B-222), once
  every key of the state's `needs_you` had a home (S-BTN-305's ledger: nothing V1 listed is
  lost). The function that built its answer stays, renamed `stateView()` (B-216, Decision 4a),
  and serves `GET /v1/admin/state` to an administrator's key alone, its shape unchanged
  (S-BTN-170). Nothing of this transition is carried any longer: the entry stays as the record
  of the names. Two paged lists V1's successor never called, `GET
  /v1/ui/repositories/{repository}/tickets` and `…/runners` (B-287, S-BTN-243), are still
  served; they go when their scenario is restated on `GET /v1/repositories/{repository}/tickets`
  and `…/runners`.

- **Part 4's retired fields (B-166, 2026-11-02).** The board post's `ontology` and course
  entries' `route_choices` and `report_horizon_h`, the heartbeat's `uses`, the claim's and a
  `prefer` entry's `bills`, the advance's and end's `taken`, and a reading's `nonce` and
  `signature` are accepted and ignored, each logging one `deprecated-field` event per credential
  and field per day, so a CLI or `.baton/baton.json` older than B-167 and B-168 keeps syncing and
  claiming. Stop when no snapshot, and no request from any credential — runners', instruments'
  and administrators' alike — has carried one for 30 days: they are then refused
  `invalid-params`.

- **R-BTN-132's window (prerequisite primitives).** The board post's `blocked_by` and
  `operator_only`, and the `waiting_on` labels `dependencies`, `children` and `owner`, are still
  read: `blocked_by` as whole-ticket `ticket` blocks, `operator_only` as `human-operator` in
  rule 4, the labels as before, each logging one `deprecated-field` event per repository and
  field per day; a repository still posting them is listed for its owners. The default source,
  docs' `tickets.mjs` and the standard courses write only the new forms (`depends_at`,
  `requires.tickets`, person legs). Stop when no registered repository's snapshot carries an old
  form: the board-post validator then refuses them, and a migration stops storing
  `tickets.depends_on`, `tickets.blocked_by` and `tickets.operator_only`. `S-BTN-107` and
  `S-BTN-104`'s tests still assert `waiting_on: owner|children`; they change when `build-app` and
  `decision` move to person and call legs.
- **R-BTN-170's window (conditions).** Phase 1: the course validator reads `error_types` as
  `interrupt` conditions (`retryable` kept), `max_duration` as an interrupting `start` timer
  (with R-BTN-90's `leg_finished` re-arm to 40 minutes), `max_attempts_s` as an interrupting
  `first_attempt` timer holding `budget-spent`, and `max_ready_s` as a non-interrupting `ready`
  timer raising `baton.ready-late`, logging `deprecated-field`; notices for registered personal
  channels and worker couriers keep being queued beside the conditions. Phase 2: the standard
  courses move as new versions replaying their in-flight tickets (R-BTN-48) — `create-pr` and the
  others gain `error.no-answer`, `epic` moves onto calls. Phase 3: repositories still on an old
  form are listed. Phase 4, last: notices for people stop, courier keys registered with `--asks`
  are revoked (a key with no other registration is deleted), the heartbeat's `couriers` is
  refused, and the validator refuses the four old fields. Stop at phase 4.
- **The `ROLES` window (R-BTN-121).** A course file that declares no `capability_types` is read
  with its untyped capability names expanded through the vendored `ROLES` in `vocabulary.mjs`,
  and a grant's type-less legacy capability (`agent-venue`) satisfies it. A course leaves the
  window when an accepted snapshot first carries its file with types. Stop when no registered
  course reads through `ROLES` (the **Courses** view shows it): remove `ROLES`.
- **Bearer-key migration (R-BTN-117).** The bearer tokens and `BATON_KEYS` seed keys the code
  accepted become API-key credentials, granted on each repository they heartbeated or claimed on
  in the 30 days before, with the capabilities they declared there and `accepted_at` set to the
  migration's time (B-8); a seed key so granted on two or more repositories lands at span 2 with
  sync off; each grant is raised for its owners to confirm or revoke. Stop accepting bearer
  tokens and `BATON_KEYS` once the migration has run.
- **Renamed CLI commands (R-BTN-127).** The twelve old top-level names (`baton why`, `run`,
  `test-course`, `init`, `sync`, `mirror`, `spool`, `inbox`, `blocked`, `replay`, `register`,
  `start`) exit 2 printing only a "renamed:" line naming the replacement. Remove them once no
  caller uses them (B-23 updated the known callers). The restructure's part 3 (2026-11-02) adds
  the second set, handled the same way: `baton request`, `baton tickets …`, `baton board`, `baton
  attest`, `admin repos`, `admin revoke`, `admin resync`, `admin resource set`, `owner grants`,
  `owner key grant`, `owner key create`, `owner override`, `owner resolve`, `owner route`, `owner
  ticket adopt`, `owner bars follow` and `owner owners add | remove` (their replacements in
  R-BTN-127's table); B-157's code item renames the
  built commands and their callers (`npm run check:tickets`, fieldhouse's `npm run ticket`, the
  skills and workflows that call them).
- **`provider-exhausted` (R-BTN-126).** Until every course's `min_worker_version` is past the CLI
  version that ships R-BTN-126, Baton accepts `released:provider-exhausted` and records it as a
  `blocked` end: with exactly one account instance in the worker's `uses` serving a resource in
  the leg's `leg_needs`, a `resource` prerequisite naming that need plus, unless the worker has
  an unavailable reading of it in force (never shortened), a one-hour `available: false` reading;
  with none or several, no reading, counted toward `max_blocked` unless the worker's own
  unavailable reading of a serving instance is in force. Every such end counts toward the
  worker's blocked-ends threshold.
- **B-33's source form and the `pr` course (R-BTN-131, R-BTN-134).** A repository with a home
  copy of a course file naming `github/<owner>/<name>/<commit>/<course>` is refused naming
  `baton repo init`, which moves it in one commit, keeping its instructions and override.
  `--course pr` is refused naming `create-pr`, and init moves a `pr` repository onto
  `create-pr`. Stop when no registered repository is on either form.
- **Forge ids for older rows (R-BTN-138, R-BTN-92).** A repository registered before forge ids
  were required verifies by path and is raised until `repo identify` stores its ids
  (`forge_ids_seen`, `conflict` naming the ids seen, `confirm`); the backfill of `forge`,
  `web_base` and `remote` for existing rows. Stop when every registered forge repository has its
  ids.
- **The `conditions` source to the outbox (R-BTN-163 → R-BTN-171).** R-BTN-163 as amended on
  2026-10-20 had a fourth CLI ticket source post a fileless handler ticket
  `baton.<sub>.<condition_id>` for each open bound core condition, and choice settlements were
  read by syncs from `GET /v1/sync/choices`. If either was built, keep accepting such posts —
  superseding each ticket when its condition closes — and keep answering the route, until every
  runner on the repository declares `runner:baton-legs` and the CLI version that drops them is
  every sync's.
- **Notices for people to conditions (R-BTN-80, R-BTN-103, R-BTN-164).** Until R-BTN-170's phase
  4 the code keeps the `decision` and `queue-over` notice kinds (a `queue-over` notice per `owner`
  courier, payload `{course, leg, depth, max_queue, intake}`, with `queue-over`, `course-closed`
  and `course-opened` events — R3-1255), personal channels (couriers with
  `asks` and severities, `remind_after`), worker couriers (heartbeat `couriers`,
  `refused_couriers`, the `pool` credential, `worker_couriers`, the grant's and token's
  `courier` flag and role), and `GET /v1/courier/decisions`. After it they are dropped; only
  `forge-check` notices remain.
- **The docs deployment's own migration** of `skills_version` to each course's `version`, with
  the `Skills-Version:` trailer as an alias (R-BTN-22), belongs to docs' `BATON_DOCS_DEPLOYMENT`.
  Cutover itself — shadow reports, the legacy-claim import and adoption — stays in the
  specification (§16.1).
- **"Worker" is "runner" (2026-10-20, owner).** The spec names every process that can execute a
  leg a runner — an interactive runner (an agent harness session, through its sidecar) or a CLI
  runner (`baton runner start`). The code still uses the old names; rename them through a
  dual-read window: the tables `workers`, `worker_grants`, `worker_capabilities`, `worker_tags`,
  `worker_courses`, `worker_instances`, `worker_reports` and the index
  `worker_instances_by_instance` (→ `runners`, `runner_*`); the columns `worker_id`,
  `from_worker_id`, `to_worker_id` and `min_worker_version`; the credential kind `worker`; the
  header `X-Worker-Secret` and the trailer `Min-Worker-Version`; the query `?worker=me`; the
  refusal `worker-reaped`. A runner accepts both header names until every runner sends the new
  one.

- **Course fields the schema review removed (R-BTN-69, 2026-10-20).** Until every registered
  course file has moved, the course validator reads them, logging one `deprecated-field` event
  per repository, course and field per day and listing the course for its owners:
  - a leg's `isolation: "session"` as `runner:session` added to its `requires.capabilities`
    (the code's `graph.ts`/`gates.ts` rule `isolation` and `course.ts`'s check implement the old
    form today);
  - a leg's `call: {course: <id>}` as `spawns.course` when `spawns` names none, and refused when
    they differ; `call: {condition: <type>}`, if built, keeps resolving through the bindings as
    before;
  - `retry.non_retryable` as before: each listed type is not retried on that leg, ending with
    its declared class;
  - a `requires.tickets` entry with `select: "run"`, if built, as before;
  - course-level `checks` is ignored (it never bound).

  `build-app`'s `file` and `verify` move onto call legs as a new course version replaying its
  in-flight tickets (R-BTN-48); S-BTN-107's test still asserts `waiting_on: children` until then.
  Stop when no registered course file carries any of these: the validator then refuses them
  (R-BTN-69, S-BTN-134).

## Resolutions made in the rewrite

Where the amended text contradicted itself, or left a gap the single-version text had to fill, the
rewrite chose as follows (the later amendment won unless noted). Grouped by the new section that
states the result.

### §1, §2, §16

1. **What a tenant holds** (R-BTN-135) listed "notices, decisions". It now lists conditions,
   timers and notices; notices are forge-check only.
2. **`transcript_repos` home.** Old §2a put it in `.baton/baton.json`; R-BTN-66 makes it an
   owner setting in SQLite. SQLite wins.
3. **Grant `courier` flag.** It is dropped from R-BTN-66's settings (plan item 2).
   - `keys.json` keeps a `courier` role, for the forge courier.
   - **W6/W7 (R-BTN-146 and §14):** drop `courier` from `PUT …/grants/{fp}/flags` and from
     `GET …/grants`.
   - `machine_sync` was missing from the old settings table. It is added.
4. **Requests and the hook.** Old §3 said a request awaits at two points. It awaits only at the
   signature check. R-BTN-87's latency budgets drop "plus the hook", and R-BTN-55's
   serialization row releases only at the signature check.
5. **The envelope and the hard caps.** R-BTN-87's "nothing is refused past 100%" stands
   against R-BTN-149's caps at twice the envelope. The text says both: the envelope refuses
   nothing, and the caps do.
6. **The alarm list** is rewritten against §7. It now covers timers, a choice's `after_s`,
   `retry_after`, owner bar start and end, and R-BTN-171's 24-hour outbox check.
   - Notice reminders are gone.
   - `max_duration` deadlines are gone; they are timers now.
7. **R-BTN-149's "Deadlines" bullet** (`leg_finished` re-arm once per seq, `extend_to` at most
   7 days ahead) is left to R-BTN-90 (W5 states both).
8. **"Listed under Needs you"** in my rules became these conditions:
   - `baton.regressed` (R-BTN-35, 30 minutes);
   - `baton.foreign-write` (R-BTN-46);
   - `baton.capacity` (R-BTN-87);
   - `baton.too-large` and `baton.write-budget` (R-BTN-149).

   If anyone keeps a central list of `<sub>` names, add these.
9. **R-BTN-37 (vendoring) is the current state.** R3-1237 is still `available`, and
   CLAUDE.md enforces the manifest check.
   - The vendored set is taken from `src/shared/manifest.json`. It includes `batonSync.mjs`,
     which the old text did not name.
   - The target is one sentence.
10. **R-BTN-32's names.** The old names were `lib/baton.mjs` and docs' `baton-now.mjs`.
    - Clients use `batonNow()`, in `src/shared/baton.mjs`.
    - The core uses `this.now`, and tests set it with `setClock` (CLAUDE.md).
    - The "`pre-push` always asks Baton" second line belongs to fencing. W6 (§9) states it.
11. **Who sets cutover** (R-BTN-28). It is an administrator, through a confirm code
    (R-BTN-155), not "the owner on the dashboard".
12. **Foreign git claims with no Baton claim** are imported as legacy only during the cutover
    step, and reverted after it (§10.7.5's correction).
13. **Mirror dispatch** ("after each claim, release, reap") is now a want (R-BTN-94).
14. **"Baton gets no git or forge credential"** (plan) against R-BTN-55's `ForgeSecrets`
    dispatch credential and the GitHub App's installation tokens.
    - I kept both as dispatch adapters, which trigger workflows and never write git.
    - §1 says Baton writes no git itself (R-BTN-171).
    - **W2 (R-BTN-94) / integrator:** confirm the dispatch adapters stay.
15. **R-BTN-46's "the mirror's revert is the one place Baton writes git over another writer"**
    moved to §16.3. It now says "a writer for Baton", since Baton itself writes no git.
16. **R-BTN-56 and R-BTN-138** both said one Baton per repository is not checked across
    tenants. R-BTN-56 now holds it alone. **W2:** do not restate it in R-BTN-138.

### §3, §4

1. **Forge-path uniqueness.** R-BTN-92 says unique per forge host; the column is `UNIQUE` across
   hosts and R-BTN-138's held rename uses "on any host". Wrote: unique among the tenant's live
   repositories (across hosts). W8: schema should match.
2. **App deliveries' reach.** R-BTN-73 maps a delivery to repositories "whose tickets name the
   repo"; R-BTN-140/156 limit reach to `code_repos`. Wrote: a delivery wants its own repository
   and each registered repository whose `code_repos` lists it, by id.
3. **R-BTN-104 "none is a failed attempt"** vs R-BTN-148's `misdeclared` row: only `misdeclared`
   is a failed attempt.
4. **`declared.cli`.** Review record 2-A-3 says a `declared.cli` other than the last accepted
   post's is `invalid-params`; R-BTN-148's own text says any is accepted at the claim. Rule text
   wins.
5. **R-BTN-62's 10-minute outstanding-number rule** vs R-BTN-150: R-BTN-150's renew (≤ every
   2 min), 5-min idle takeover by another credential, 10-min same credential, 30-min absolute.
6. **R-BTN-86 "Baton closes nothing"** vs R-BTN-168: children with `lifetime: parent` are
   superseded.
7. **R-BTN-85 `spawned-unposted`'s git value "the posted `blocked_by`"**: `blocked_by` is
   retired; the value is the posted children. `choice-lost` added as the one sub git does not win.
8. **R-BTN-88 export sections**: dropped `couriers` and `ticket_decisions (source: baton)`;
   added open `conditions`, `ticket_timers` and outbox entries not `landed` — **assumption**,
   see below. Not exported now also lists sync wants (R-BTN-94).
9. **R-BTN-147** "raises `max_duration`" → "a timer lengthened or removed".
10. **R-BTN-96 / R-BTN-139 / old §10.3**: "repositories its tickets change / `repos:`" →
    `code_repos` (R-BTN-140).
11. **R-BTN-11** "dashboard and witness digest ask the owner" → raises `baton.held-history`.
12. **§11's observation response** lacked `provisional` (§2l's API list adds it) — included.

### §5

1. **Schema location.** R-BTN-108 put course schemas at `.baton/schemas/<course>/`, but R-BTN-134
   makes a course directory self-contained, with no home copies for sourced courses. I put them
   at `schemas/<name>@<n>.json` inside the course directory. This was plainly a slip, since
   §2p never updated R-BTN-108.
2. **Choice settlements and the sync.** R-BTN-70 said "at a choice station the posted queued leg
   is the settlement Baton holds", via `GET /v1/sync/choices`. The plan retires that route. In
   R-BTN-83, all Baton-decided positions are now one "held positions" bullet: an override that
   wins until the station changes, written to git by the queued leg's own run. Its kinds match
   W5's `next_source` values: `route`, `retry`, `choice`, `timer`, `cancel`, `outbox`.
3. **The `exhausted` leg** was held "as a route override" in R-BTN-167. To match §7, I used
   `next_source: retry`.
4. **R-BTN-112's renderer audiences.** "A courier's text/email" is now the CLI, the `forge-check`
   summary, and a handler course's text or mail. There are no couriers for people.
5. **R-BTN-121's "legacy name holds the file".** The legacy-name case is dropped (window). A role
   naming `human-operator` or another role still holds the file.
6. **`epic` (R-BTN-124), as the integrator resolved it.**
   - `plan` (`filed`) and `replan` (`planned`, `max_runs` 2) are both call legs over
     `create-pr`, with the table `built` ← `{"of": "all", "done": true, "next": "integrate"}`,
     then `planned` ← `{"of": "all", "closed": true, "next": "replan"}`.
   - `replan` may file no child and reach `abandoned` as an ordinary outcome, not a settlement.
   - `integrate` (`built` → `integrated`) is an agent leg.
   - It relies on R-BTN-165's new completion `"closed": true`, which §7 adds.
   - The old text put children on "the home's `default_course`"; the call is over `create-pr`,
     as R-BTN-165 says.
   - **W5:** R-BTN-165's `epic` example must match this. **W9:** S-BTN-132's epic part must
     match too.
7. **Standard handler courses.** Following plan item 13 and §7, these are `ask`, `deliver` and
   `announce` (not `notify`). They are listed in R-BTN-131's table, defined in R-BTN-169.
8. **"Needs you" sites** in my rules now raise `baton.<sub>`. Some sub names are mine; **W5 /
   integrator, please add them to §7's table of core conditions if it has one:**
   - `baton.course-refused`: a course file fails validation, including R-BTN-108 schema
     refusals and R-BTN-142 `renamed_from` collisions;
   - `baton.course-held`: a file held for bars (R-BTN-142);
   - `baton.required-bar`: R-BTN-67;
   - `baton.bars-mismatch`: R-BTN-63;
   - `baton.regressed`: the 30-minute regression (old §2e);
   - `baton.input-version`: beside `baton.input-missing` (R-BTN-82).

   I also used the existing names `baton.course-changed`, `baton.queue-over`,
   `baton.output-invalid`, `baton.contract`, `baton.retries` and `baton.call-empty`.

### §6

1. **Resource `detail` schema subset**: R-BTN-76 had its own keyword subset (no `pattern`,
   `$ref`, `format`; ≤4 KB, 5 levels); R-BTN-108 (later) says the shared validator validates
   readings' `detail`. Later wins: the resource schema is "R-BTN-108's subset"; R-BTN-76's list
   dropped. Integrator: confirm R-BTN-108 (§5) states the subset once.
2. **Probe reporting**: R-BTN-76 said `allowed_instances`; R-BTN-101 (later) says any registered
   instance. Later wins; `allowed_instances` not mentioned. "Probe" is called "instrument key";
   routes kept `/v1/probe/readings`, `POST /v1/admin/probes`.
3. **Bills outside `uses`**: R-BTN-100 "dropped and returned in `refused`" vs R-BTN-151 "refused".
   Resolved as dropped and returned in `refused`; the claim proceeds.
4. **`baton:` decision-id reservation** → reserved prefix is `baton.`; a posted decision id
   beginning `baton.` is dropped and logged. `ticket_decisions` has no `source: baton` rows.
5. **Core conditions write no block rows**: `baton.retries`/`baton.contract` sit on a hold and
   `baton.stalled` on a posted wait, so they need no `decision`/`condition` row. Stated in
   R-BTN-75's "Not blocks" bullet.
6. **`select: children` retired** (plan item 7): the `spawned` end's provisional `ticket` rows
   (R-BTN-86/R-BTN-132) have nothing left to attach to, so they are gone; provisional rows come
   only from `blocked` ends (`ticket`, `decision`, `condition`). The `series` course's `retire`
   leg no longer fan-ins over runs; "stopping" is withdraw the pending run, then retire.
   Integrator: check §4 (R-BTN-86) and §15 (S-BTN-49, S-BTN-51, S-BTN-108/G-BTN-127) agree.
7. **`allow_empty`** applied to any empty selection (`run`, or every ticket skipped as withdrawn),
   since `children` is gone.
8. **Unmeetable ticket entries**: old "listed under Needs you" for no-parent/unknown posted id,
   and the series' withdrawn-run case, merged into one condition `baton.prerequisite-unmet`
   (also raised when a withdrawn ticket leaves an entry unmet — a mild generalisation).
9. **Which blocks refuse an advance**: old text: `ticket` refuses a claim only; `decision` claim
   and advance; `retry` claim and advance (R-BTN-122). `condition`/`call` were unstated; I made
   them refuse claim and advance like `decision`. Kept `ticket` claim-only (faithful). Owner may
   want per-leg `ticket` rows to refuse an advance too — flag for Open questions.
10. **Rule 6** (`operator_only`) folded into rule 4 per R-BTN-132; rule 6 kept as a numbered
    row "(in rule 4)" because code cites rule numbers (`src/core/gates.ts`, `claims.ts`);
    rules 11 and 12 stated "unused", numbers stable. Refusal codes taken from `GATE_CODES` in
    `src/core/gates.ts` (`not-ready`, `claimed`, `held`, `missing-capability`,
    `above-tier-ceiling`, `not-granted`); code still has `operator-only` (target drops it).
11. **Rule 1 at advance** now lists `condition` and `call` rows; SQL predicate generalised to
    "no refusing row on `q` or the whole ticket" (subsumes rule 1's decision and rule 10).
12. **`found`**: "rows a blocked end causes are during-run" generalised to every row a `blocked`
    end writes (incl. `condition`, `call`).
13. **Person legs**: kept the old mechanism that the ticket source posts an open decision on a
    queued person's leg, so the person is listed (posted decisions are on R-BTN-163's floor) and
    reached (`hitl.decision`). Plan item 3 is stated as an intro to §6.4.
14. **Recommendation fields**: R-BTN-45 says "with reasons"; R-BTN-99 (later) removes `score`,
    `reasons`, `advice`. Later wins: Baton's advice flags only (`expedite-bound`, `wip-bound`).
    Advice-flag names taken from code (`expedite-bound`) and R-BTN-98 (`wip-bound`).
15. **Recommendation cache** drops (R-BTN-77, R-BTN-89) removed: R-BTN-98 retired the cache.
16. **`launch-candidates`**, `?all=1` kept under R-BTN-99/§6.6; the hooks-era gate row, rule 12,
    §7.3 roadmap-pr provider logic and rule 1's `claimOrder` detail dropped.
17. **Legacy `released:provider-exhausted`** mapping (R-BTN-126) dropped as transition machinery
    (plan item 8); history should list it.
18. **`budget-spent`** moved from a `retry` `why` value to a hold reason (shown under `other`),
    since `max_attempts_s` is a timer (R-BTN-167).

### §7

1. **The `baton.stalled` default timer vs non-interrupting timers raising `notify` types.**
   R-BTN-167 says a non-interrupting timer raises a `notify` type. Its default timer raises
   `baton.stalled`, which R-BTN-163 makes `suspend` with restarts. Resolution: the default timer
   is the one stated exception.
2. **`max_duration`'s 60 s–7 d range vs a timer's `after_s` of 60 s–30 d.**
   - `after_s` is 60 s–30 d.
   - The owners' ceiling on an interrupting `start` or `first_attempt` timer defaults to 7 days.
     This continues max_duration's 7-day validation bound and `max_attempts_s`'s 7-day ceiling.
   - `extend_to` and `cancel_at` are at most 7 days ahead.

   All of these are stated in the section.
3. **`extend_to` with no `max_duration`.** The rule reads "refused when the claim has no
   deadline". The deadline is the instant of the interrupting `start` timer (`deadline_at`).
4. **The `conditions` ticket source and `GET /v1/sync/choices` are retired** (plan / R-BTN-171).
   - Handler tickets for core conditions, `hitl.decision` included, are real files written by
     the outbox. They are no longer fileless tickets with id `baton.<sub>.<condition_id>`. That
     id form survives only for conditions on a repository or worker; ticket-level ones use
     `<local id>.c<n>`.
   - Choice settlement: no sync read. The override is held until the station changes, and the
     winner's run writes its marker.
   - The supersession trigger "its source stopped posting it" applies only to the `changes`
     source (check tickets, no file).
5. **The `baton.cancel` "runner capability" feature was unspecified** (R-BTN-133 allows only
   `runner:leg-trees`). I defined **`runner:baton-legs`**, required by both `baton.cancel` and
   `baton.write`. **W3/W6 (owner of R-BTN-133): add `baton-legs` to the CLI-defined `runner:`
   values the kit and sync accept.**
6. **"Handled as owner-cancel" vs a new end reason.** The claim ends `released:superseded`, not
   a failed attempt. **W6 (§9 end reasons table): add `superseded` (not a failed attempt).**
7. **Course `notify` vs disposition `notify`.** The course is renamed `announce` everywhere
   (plan item 13).
8. **When conditions close.** This was not stated before. It is needed for "Needs you = open
   unhandled conditions":
   - interrupt conditions close at raise, or when the handler closes if bound;
   - unbound leg-raised notify conditions close at raise (`recorded`);
   - core `baton.<sub>` conditions close when their cause ends.
9. **Severity (R-BTN-125).** Kept only as condition data and debugger order.
   - Posted decisions may still carry `severity`, which `hitl.decision` takes. W4/W2: keep
     `severity?` in `decisions[]` of the board post.
   - `baton.contract` stays `high`, the other core conditions `normal`.
10. **Floor default types.** The old text named "a floor of types never retried" but no default
    list. I stated core's `capability`, `spec` and `contract-input` (their §6.10
    non-retryability). Check this if §9 states otherwise.
11. **`exhausted` leg `next_source`.** The old text gave none. I chose `next_source: retry`, the
    timer leg `timer` (existing) and the outbox leg `outbox` (new).
12. **A call leg's in-claim `wait_s`** was unspecified ("may wait as R-BTN-162 does"). I gave it
    a leg field `wait_s`, default 0, bounded by `max_wait_s`.
13. **`select: "children"`** is not mentioned (plan item 7 retires it). Calls use
    `select: "run"`.
14. **`hitl.decision`** is raised by core although `hitl` is not core-only. It is stated as such
    in the standard-types table.

### §8, §9

1. **`superseded` stop.** Old R-BTN-168 (and §7's copy): "handled as owner-cancel: stop at the
   safe point, push, no hand-off". Old R-BTN-119: owner-cancel stops the leg *at once*
   (SIGINT/SIGTERM/SIGKILL), then `close` and `handoff`. Resolved in R-BTN-119: `requested`,
   `owner-cancel` and `superseded` all stop at once; `close` runs; `handoff` is skipped for
   `superseded` only. **Integrator: §7 R-BTN-168 still says "stops at the safe point"; change
   it to "stops the leg as R-BTN-119 does, without a hand-off".**
2. **Interrupting timer with a `leg`**: not a failed attempt (R-BTN-167 implies it; old §6.10
   was silent). Stated in the end table.
3. **`leg-timeout` reap** counts as the `leg-timeout` end does (so not when the timer names a
   leg). Old text said "is a failed attempt" unconditionally, before timers had `leg`.
4. **Token TTL**: old R-BTN-117 said ≤ 90 days, default 30d; R-BTN-157 says ≤ 30 days, default
   7 days. R-BTN-157 wins. Token role `courier` dropped (personal couriers retired; forge
   couriers are owner-registered SSH keys), so `--role worker` only.
5. **Admin/owner key kinds**: old R-BTN-117 said they stay SSH; R-BTN-159 (later) lets them hold
   API keys. 159 wins; R-BTN-117 no longer says it.
6. **R-BTN-146 / R-BTN-102**: courier flag, delivery, `refused_couriers`, "syncs and delivers"
   all removed (R-BTN-164). Rule is sync opt-in only. `GET …/grants` should no longer list a
   `courier` flag — **W8/W7: drop `courier` from grants and `PUT …/grants/{fp}/flags`.**
7. **Masking list**: R-BTN-128's set and R-BTN-144's additions merged into one numbered list in
   R-BTN-144; R-BTN-128 cites it. R-BTN-118's "a durable log is never Baton's" is reconciled
   with R-BTN-128: Baton keeps pointers only.
8. **Worker vs runner**: R-BTN-3 says a worker is one agent session; the runner hosts the
   sidecar. Stated: a runner is one worker; its leg sessions are children, not workers.
9. **The `runner:` capability for built-in legs**: per the integrator, `runner:baton-legs`
   (W5's choice) is a CLI-defined value beside `leg-trees` in R-BTN-133, required by
   `baton.cancel` and `baton.write`.
10. **R-BTN-26/7 generic wording**: `claim.sh set --status` became "a tool that writes a
    ticket's status to git"; `claude/<item-id>-*` became "a ticket's branch". The holder route
    `GET /v1/runner/tickets/{ticket}/holder` and exit 10 `not-holder` kept.
11. **Activity kind for an in-claim retry**: the old text says "each one is an activity" but
    names no kind. I named it **`in-claim-retry`** (core kind). Integrator/W5: confirm, and cite
    it from R-BTN-122.
12. **Name clash** `resume record` (R-BTN-24) vs `ctx.resume` (R-BTN-162): kept both; one
    clause in R-BTN-24 separates them.
13. **Unacked-release reap (2 h / 15 min)** is stated once, in §9.5 Reaping (and the end table).
    **W4 (§6 messages): cite §9.5 instead of restating the 2-hour reap.** W5's R-BTN-90 states
    the 15-minute `leg-timeout` reap too; that duplicates §9.5 — integrator may cut either.
14. **"Flagged on the dashboard"** (unconfirmed completion 6 h, undone completion) became
    `baton.unconfirmed`.

### §10–§12

1. **R-BTN-16's one cookie vs R-BTN-155's pending cookie** → two cookies, both `__Host-`,
   host-only, `Secure`, `HttpOnly`, `SameSite=Strict`: session `__Host-baton_session` (≤4 h; the
   name is from `src/core/http.ts`) and pending `__Host-baton-pending` (2 min; the spec's name).
   The underscore/hyphen mismatch is kept as found — B-46 may align the names. R-BTN-16's "12
   hours" → 4 hours (R-BTN-155).
2. **R-BTN-155's touch-key confirmation vs admin API keys (R-BTN-159)** → the later rule wins:
   any administrator key, SSH or API, binds sign-in codes and confirms dashboard actions. §11.4
   states that the confirmation protects against a same-user process only with a touch-required
   key. Candidate owner decision (not taken): refuse `admin.confirm` and code binding to API-key
   administrators.
3. **R-BTN-157's token role `courier`** → dropped: personal couriers are retired, forge couriers
   are owner-registered SSH keys. W6 agrees (`--role worker`). G-BTN-144's "worker or courier
   only" needs the same edit (W9).
4. **R-BTN-129 scopes `asks` (courier labels) and `instances` (probe allowed instances)** →
   dropped: courier labels are retired, and an instrument key reports on any registered instance
   (R-BTN-101). `owner.courier.revoke` stays (forge couriers).
5. **Dashboard actions (§14 vs R-BTN-155).** `cancel` is listed as dashboard-alone: it is a hold
   plus a `release`, both in R-BTN-155's unconfirmed class; as `ticket.cancel` it is destructive,
   so the dialog sends `confirm: true`. **Gap filled:** resolving a condition from the dashboard
   (`owner.resolve`, R-BTN-163) is added to the confirmed list — it changes authority (a `retry`
   resumes work). Flag for review.
6. **Check-head supersession** (R-BTN-114/153 "supersedes every claim") is written with R-BTN-168's
   release reason `superseded`. Flag if W5/W6 intended another reason.
7. **Forge-check notice retention.** R-BTN-80's "closed" state and `closed` answer belonged to
   decision notices; dropped. A sent `forge-check` notice is deleted after 7 days (R-BTN-80 kept
   sent notices while their decision was open — no decision exists for a check). Assumption.
8. **`api_keys: false`** refuses API-key workers and MCP keys (R-BTN-117, R-BTN-130), not owner or
   administrator API keys (which would lock owners out). Admin/owner API keys have no TTL or idle
   expiry; they last until revoked or removed. Both readings are my resolution of text written
   before R-BTN-159.
9. **Check-runner credential kind** was never stated; written as an SSH key (like the forge
   courier and sync keys, which guard what agents must not reach). Flag.
10. **R-BTN-163's dashboard resolve** and R-BTN-127's table: `owner resolve`, `leg raise`/`await`,
    `runner accept-grant`/`decline-grant`, `key create` and `decision list` (conditions route,
    signed by owner, granted worker or administrator) are in the CLI table; the "Was" column and
    the "renamed:" old-name behaviour are dropped (transition, plan item 8).
11. **§10.4 hook caps** (4 KB advice, 1 MB module) and `blocked_by` refs dropped (hooks retired;
    `blocked_by` is window machinery). The `ROLES` "legacy name" in R-BTN-157 dropped (window).
12. **Constant-time comparison** is stated once for every bearer secret and MAC (§12.1),
    generalizing R-BTN-156's and R-BTN-159's statements.

### §13, §14

1. **`leg_logs.claim_id`** was declared TEXT but references the INTEGER `claims.id`. It is an
   integer (§13's convention: `claim_id` is an integer).
2. **`dashboard_sessions`.**
   - Keyed by `id_hash` of the whole cookie, against R-BTN-135's `bds_<id>_<secret>`. I keyed it by
     `id` with a `secret_hash`, so failure buckets can name the id.
   - "+12 h" against R-BTN-155's 4 h: I used ≤ 4 h.
   - `login_codes` is likewise keyed by the `id` of the pending sign-in `bps_<id>_<secret>`.
3. **`mcp_keys` id.** R-BTN-130 makes a key `bmcp_` plus 32 base32 bytes, with no id part.
   R-BTN-135's failure buckets name "the `<id>` of a `bmcp_` bearer". I keyed the table
   `(repository_id, name)` with a unique `key_hash`.
   - **Integrator:** either give MCP keys the `bmcp_<id>_<secret>` form (R-BTN-130, §11) or drop
     `bmcp_` from R-BTN-135's bucket ids.
4. **`course_schemas`.** The spec says keyed `(repository_id, id, version)`; the code keys
   `(repository_id, id)`, where `id` is `<course>:<name>@<n>` and so includes the version. I used
   the code's form, which carries the same information.
5. **`notices.kind`.** The CHECK allowed only `decision` and `queue-over`, yet the table serves only
   `forge-check`. The kind column is gone: every notice is `forge-check`.
   - The columns are per-notice fields: `sha`, `name`, `seq`, `check_id`, and the signed body in
     `payload_json`.
   - States are `queued`, `claimed` and `sent`. `closed` was a decision-notice state, so the error
     code `closed` is dropped too.
   - `channel` is dropped from `POST /v1/courier/notices/{id}`; it was a personal channel's label.
     Restore it if the forge courier needs a label.
6. **`hold_reason`.**
   - The CHECK lacked `budget-spent` (R-BTN-167) and `mcp:<name>` (R-BTN-154). Both are added.
   - `non-retryable:<class>` becomes `non-retryable:<type>`, since a class is now a condition type.
7. **`repositories.retry`.** The column comment still had R-BTN-23's `{backoff_ms, max_failed}`.
   It is described only as "the default policy, its ceilings and floors (R-BTN-122)". W5 owns the
   shape.
8. **`events.kind`.**
   - Dropped: `hook-failed` and `queue-over` (the latter is now `baton.queue-over`, logged as a
     `condition` event).
   - Added: `condition`, `choice-settled`, `call-settled`, `superseded`.
   - Kept: `attempts-exhausted`, because the code writes it.
   - `shadow-conflict`, `foreign-claim`, `cutover` and `adopted` are tagged *adoption*.
9. **`ticket_blocks.kind`, `messages.kind`, `next_source`.** Each CHECK now lists every later value.
10. **Credentials.**
    - `credentials.kind` gains `check-runner`. R-BTN-114 gives check-runners their own key role,
      and `check_runners` references a credential.
    - The `pool` row and `allowed_instances` are gone.
    - The kind names `worker` and `probe` stay, as the code uses them; the table says what each
      means.
11. **`worker_grants.courier`** and the grant-flag route's `courier` are dropped (worker couriers
    are retired). `GET …/grants` no longer returns `courier`.
12. **Registration-token roles.** These were `worker` or `courier`. A courier token registered a
    personal courier, which is retired, and forge couriers are owner-registered SSH keys. The role
    is `worker` only.
    - **Integrator / W6:** R-BTN-157's text should say so.
13. **`claims.advice_json`** is retired with course advice. R-BTN-100's `rationale` is kept as
    `claims.rationale_json` (≤ 4 KB, opaque, exported with the claim).
14. **`ticket_decisions.source`** (`baton` rows) is gone; Baton's own decisions are conditions.
    `pending_owner_state.kind` is now `override` | `condition`, replacing `decision`.
    - **W2:** R-BTN-88's export sections should carry open core conditions instead of
      `ticket_decisions (source baton)`. W2's 04.md line ~395 already lists conditions, timers and
      the outbox.
15. **`tickets.depends_on`, `blocked_by` and `operator_only`** are not stored (R-BTN-132).
16. **`POST /v1/admin/probes`** drops `instances[]`, since `allowed_instances` is retired
    (R-BTN-101).
17. **`POST /v1/owner/{repository}/tickets/{ticket}/resolve`.** Its old wire shape was
    `{decision: 'baton:retries', answer, leg?}`, which §2q never restated.
    - I defined `{restart, condition_id?}`, with `condition_id` required when the ticket has more
      than one open condition taking a restart.
    - `restart` is `retry`, `route:<leg>`, `park` or a declared restart id.
    - **The code is still on the old shape.**
18. **§2m.7a's path forms.** It wrote `/v1/runner/advance` and `/v1/runner/end`. The code and the
    old §11 use `/v1/runner/claims/{id}/advance|end`, and so does §14.

### §15

1. **G-BTN-82 vs R-BTN-102.** G-BTN-82 said "a worker key is never a sync's"; R-BTN-102 says a machine key may sync. G-BTN-82 now says "a machine key the repository lets sync". S-BTN-55 now has the machine key post with `machine_sync` off.
2. **G-BTN-69 vs R-BTN-134.** G-BTN-69 said "defaults in the CLI"; R-BTN-134 says the CLI ships no course. The default *ticket source* is the CLI's, and the course is `create-pr`, read from its source.
3. **G-BTN-57 and G-BTN-12 vs R-BTN-155.** Both gates still described the one-time login link. Sessions now come from a sign-in code that an administrator key confirms (R-BTN-155).
4. **`select: children`.** The selector is retired (plan), which affects four rows:
   - S-BTN-49 and G-BTN-76 drop the parent's provisional `spawned` block, matching W4 #6 and W2. An open child blocks its parent only through a call.
   - S-BTN-72 now uses `parent` and `depends_at`.
   - S-BTN-108 uses a call leg.
   - S-BTN-51's series retires once its pending run is withdrawn, with no fan-in, matching W4.
5. **`epic` (integrator).** `epic` is now two call legs, `plan` and `replan`, with `built` ← all done, then `planned` ← all closed.
   - S-BTN-89, S-BTN-132 and G-BTN-109 match this.
   - `baton.call-empty` is gone: a `spawned` end naming none is refused (S-BTN-132, G-BTN-150).
6. **The `max_duration` family.** S-BTN-52 now uses an interrupting `start` timer of 1,800 s. S-BTN-87 uses a `first_attempt` timer (`budget-spent`) and a `ready` timer (`baton.ready-late`). S-BTN-134 and G-BTN-152 say the old fields are refused.
7. **S-BTN-84 and G-BTN-106.** `error_types` are now declared `interrupt` conditions. An untyped error is `error.transient`.
8. **The legacy `provider-exhausted` half** is dropped from S-BTN-95 and G-BTN-115 (migration). G-BTN-44's list of ends that are not failed attempts drops it too.
9. **G-BTN-70 and refusing blocks.** I wrote "every kind but `resource` refuses". W4 #9 says `ticket` rows refuse a claim but not an advance. If W4's §6 states that, the integrator should tighten G-BTN-70 to "refuses as R-BTN-75 says".
10. **G-BTN-144 tokens** are "worker only", because W7 dropped the token role `courier`.
11. **Condition sub names.** I used W2's, W4's and W5's names where they gave them: `baton.prerequisite-unmet`, `baton.capability-missing`, `baton.head-replaced`, `baton.queue-over`, `baton.output-invalid`, `baton.check-mismatch`, `baton.check-unattested`, `baton.repo-not-listed` and `baton.outbox-late`. Elsewhere a row says "raised". The integrator may want exact subs there, e.g. for S-BTN-25's `foreign-write` and S-BTN-95's worker.
12. **S-BTN-97 and G-BTN-117** lose the twelve old command names (migration). The cases that remain are about the current command tree.

### Integration

- **R-BTN-17** is the mirror's precondition rule and is defined once, in §16 (it was drafted in §9 too).
- **`epic`'s `replan`** waits on the replacements it files because `replan` is itself a call leg; the
  completion option `"closed": true` (every child closed, done or withdrawn) was added to R-BTN-165 for
  it, and `baton.call-empty` was dropped: a `spawned` end naming no children is refused.
- **A refused push in `baton.write`** ends `released:blocked` on `runner:baton-legs`, not
  `cannot-finish:capability`, which would have held the ticket.
- **A superseded claim** stops as R-BTN-119 does, without a hand-off.
- **Delivery runners** use capabilities `channel:push` and `channel:email` (not `courier:*`), so
  "courier" names only the forge courier.
- **Core conditions on no ticket, repository or worker** (`baton.sign-in-burst`,
  `baton.bearer-over-http`) sit on the tenant.
- **The ticket-id rule** cited by §4 and §6 is stated in §12.3 (Identifiers).
- **"Worker" is retired as a term** (owner, 2026-10-20: "worker is used for so many other things, it's
  an overloaded term"). Every process that can execute a leg is a **runner**: an **interactive
  runner** (an agent harness session through its sidecar) or a **CLI runner** (`baton runner
  start`). "Worker" remains only for the Cloudflare Worker that hosts Baton. Identifier renames
  are listed under migrations.
- **Call legs never wait in their claim.** Baton learns a call's children only from the end that
  carries `spawned`, so an in-claim wait could never settle; the call leg's `wait_s` was dropped.
- **Who drains the outbox.** A runner declares `runner:baton-legs` only when started with
  `--outbox`, its operator vouching for push access; a refused push is a misconfiguration, ending
  `released:cannot-finish:capability` with the ticket held and `baton.retries` naming the runner.
  (A drafted alternative, ending blocked on the capability, was rejected: `runner:` capabilities
  have no check, so the runner would re-declare at once and loop into `blocked-exhausted`.)
- **"Baton holds no git credential"** means it never uses one to write git. The deployment's
  dispatch credentials start workflows only; a Gitea bot token, which Gitea cannot scope below
  write, is a stated exposure held as a Worker secret (R-BTN-94, R-BTN-171).
- **Moving a Baton** (R-BTN-88) also carries `check_runners`, `mcp_keys`, `instance_settings` and
  unexpired `registration_tokens`, which the old export list predated.
- **A call leg reaches an end without a settlement** (`epic`'s `replan` → `abandoned`) through a
  `null` entry in its completion table (R-BTN-165).

### Schema review (2026-10-20)

An adversarial review of the course-file schema for overlapping concepts (owner approved all
changes):

1. **`call: {condition}` removed, then `call` itself** (R-BTN-69, R-BTN-111, R-BTN-165): no course
   or scenario used the condition form, and its completion table could not name the stations of a
   course a binding chooses; a call leg is `kind: call` with `spawns` naming the courses it calls.
2. **`isolation` merged into `requires.capabilities` as `runner:session`** (R-BTN-107, R-BTN-133,
   §6.6, R-BTN-104, R-BTN-114, R-BTN-147; S-BTN-64, S-BTN-123, G-BTN-90): rule `isolation` is
   rule 4; a session-only leg with no session runner now shows a `capability` block.
3. **`retry.non_retryable` removed** (R-BTN-122, R-BTN-160): `retryable` on the declaration alone
   decides, which removes the undefined class of a retryable type made non-retryable per leg.
4. **Course-file `checks` removed** (R-BTN-69, R-BTN-114, §5.7; S-BTN-68): an inert copy of the
   binding owners' setting; the kit prints a check course's end stations instead.
5. **`select: "run"` removed from `requires.tickets`** (R-BTN-120, R-BTN-86, R-BTN-165; G-BTN-127,
   S-BTN-108): undefined outside a call; `build-app`'s `file` and `verify` became call legs
   (R-BTN-131; S-BTN-107, G-BTN-126).
6. **An interrupting timer with `leg` on a choice station's leg is refused** (R-BTN-167, R-BTN-69,
   §5.7; S-BTN-134): it was a kit warning, and the claim that it "says the same thing" as
   `after_s` was wrong — a timer yields to git (`route-overridden`), a choice does not
   (`choice-lost`).
7. **Gap (a), `max_blocked`** is the owners' bound alone, not a "ceiling" over a course value
   (R-BTN-122).
8. **Gap (b), attempts and the `first_attempt` budget reset when the leg reaches an outcome**, as
   well as on a hold lift, so loops do not accumulate failures across passes (R-BTN-122,
   R-BTN-167, §9.7, §13; S-BTN-6, S-BTN-87, G-BTN-107).
9. **Gap (c), `renamed_from` carries every per-leg record** — attempts, timers, blocks, needs, next
   legs, posted bars, held positions (R-BTN-64, §13; S-BTN-37, G-BTN-64).
10. **Gap (d), overriding core's default timer** is a leg timer `{after_s, from: "arrival",
    interrupting: false, raise: "baton.stalled"}`, one per leg (R-BTN-167; S-BTN-134).
11. **Gap (e), contradictory timers are refused** by the validator and the kit: interrupting with
    `raise`; non-interrupting with `leg` or without `raise` (R-BTN-167, R-BTN-69, §5.7;
    S-BTN-134, G-BTN-152).
12. **Gap (f), a choice leg's `after_s`** takes a timer's range (60 s–30 d) and is held in
    `ticket_timers` from the ticket's arrival at the station, exported, restarting only when the
    station changes (R-BTN-166, R-BTN-167, R-BTN-120, §13; S-BTN-50, S-BTN-133, G-BTN-151).
13. **Gap (g), R-BTN-147** raises `baton.machine-loosened` for a dropped `stream: false`, and a held
    post may add one (S-BTN-121).
14. **Gap (h), `spawns.course`** may name several courses or `"*"`; `build-app` calls over `"*"`,
    with completions using `done`, `withdrawn` or `closed` (R-BTN-111, R-BTN-165, R-BTN-131).
15. **Gap (i), a person's leg's decision carries the leg's `asks`**: Baton stores the course's
    value and logs `asks-mismatch` when the post differs (R-BTN-116, §13; S-BTN-67, G-BTN-90).

### Adversarial review (2026-10-20), adv-3.md

§8–§10 (runners, claims, checks).

- F1 (major) fixed: a fence-reap stores `fence_deadline` (reap + lease timeout) and the alarm clears the fence then, whatever the runner does; only the silence reap sets `reaped_at`; `baton.fence-pending` at 30 min (R-BTN-19, §9.5, R-BTN-90, §13; S-BTN-4, G-BTN-14).
- F2 (major) fixed: every reap of a claim running a `session`-mode leg is fence-pending, `fenced` only after the provider confirms the interrupt, else the deadline; layer 1 interrupts the child; the unreachable-child residual stated (noticed as `foreign-write`, R-BTN-46) (R-BTN-19, §9.2).
- F3 (major) fixed: both holder queries take `session_name` and the runner secret and answer relative to that runner; asked by the key alone, every active claim counts as another's (§9.2, §14).
- F4 (major) fixed: the claim response's `base_sha` must be an ancestor of `snapshot_sha` (no roll-back, R-BTN-143); a check's `check_command` is read from the default branch's fetched tip (R-BTN-153); a machine key's `head_unfounded` post is held (R-BTN-147); S-BTN-123.
- F5 (major) fixed: a `check_runners` row stands in for a grant (capabilities, `max_tier`; rules 4, 5, 7), the hostname binds at `check-runner add --name`; powers restated in §12.1; `not-queued` and `check-runner` named as gates (§6.6, §13, §14; G-BTN-103).
- F6 (major) fixed: a supersession (a changed `check.sha` included) marks a completed-unconfirmed claim `superseded_at`: never confirmed, concludes nothing, no attempt, no longer rule 3 (R-BTN-168, R-BTN-114, §9.6, §13; S-BTN-68).
- F7 (major) fixed: the courier reads the sha's runs and skips a notice when a higher `seq` is posted; read-back raises `check-mismatch` on a stale newest run and re-queues the highest notice (R-BTN-115; S-BTN-68). The proposed refusal of a mark after the lease lapsed is not taken: with the pre-post read a late mark is harmless, and refusing it would only re-deliver.
- F8 (major) fixed: `baton.station-jump` is raised on any accepted post, not only a machine key's, for an arrival with no `claim_legs` row (person legs and settlements excepted); a suspension is confirmed only when arrivals beyond its expected path are such legs (R-BTN-147, R-BTN-71, R-BTN-10; S-BTN-25). The marker-nonce variant is not added; these two cover it.
- F9 (minor) fixed: delivered, unacknowledged messages are re-sent on every heartbeat and acted on once per id (§6.9, §8.1).
- F10 (minor) fixed: the sidecar fences on the lowest timeout in force at `last_ok` or declared since (R-BTN-9).
- F11 (minor) fixed: a resume-named branch is continued only if it matches this ticket's current or previous `branch_pattern` (R-BTN-25).
- F12 (minor) fixed: the claim nonce is declared public; dropped from masking and the state-view exclusion (R-BTN-144, §9.1, §13).
- F13 (minor) fixed: the runner drains its spool before `end`, a grace-period close carrying `resume` rewrites `resume_json`; `previous_attempts` capped at the newest 10 plus `previous_attempts_total` (R-BTN-24, §14).
- F14 (minor) fixed: claim idempotency is keyed by `(runner_id, request_id)` (§9.1, §13; G-BTN-2).

### Adversarial review (2026-10-20), adv-1.md

§1–§4 (what Baton is, deployments, repositories and forges, tickets and the board).

- M1 (major) fixed: "founded" means the head and `new` lie on one line; a `new` strictly behind the head (a lagging fetch) posts nothing and releases its number with `behind`; after 30 minutes behind (`board_head.behind_since`, `behind_confirmed`) the sync posts a force post, which is held; only a diverged or absent head is `head_unfounded`; a force post naming an accepted snapshot's sha is never adopted at once (§4.3, R-BTN-147, §13, §14; S-BTN-121, G-BTN-141).
- M2 (major) fixed: accepting a held row (administrator or alarm) only sets `accepted_at` and drops the repository's other held rows; the next force post of that sha with a newer observation is adopted with its own board; the alarm accepts only the newest held row; a held row whose sha an accepted post `contains` is dropped; the alarm row is in §2.1 (R-BTN-11, §4.4, §13; S-BTN-121).
- M3 (major) fixed: the tighten-only list names the real fields — `stations[].bars` only grow, `decisions` only added, `next[].state` only `ready`→`waiting`, plus tier, `requires`, `depends_at`; a held post's `closed` is ignored and its omissions drop nothing; R-BTN-62's refresh takes positions and markers (R-BTN-62, R-BTN-147; S-BTN-121).
- M4 (major) fixed: R-BTN-33 lists the opaque blobs as the other inline values with §12.3's caps and states core cannot keep prose out of them; the markdown source no longer posts `prs` or `answer` — they are sync-local `fields` station functions read (R-BTN-33, R-BTN-74, §5.8).
- M5 (major) fixed as the owner decided (decision 3): no inherited holds; R-BTN-66 states that a hold binds a ticket id only as firmly as git keeps it, pointing to R-BTN-12's residual-risk text and the listing of the old id's held `closed` row.
- M6 (major) fixed: markers are never refused; past 20 per ticket or 20,000 in all the sync posts the newest and lists the cut tickets in `markers_truncated`; markers gate nothing (R-BTN-149, §4.4; S-BTN-122).
- M7 (major) fixed: "author gate" defined (the `requires` and tier gates over `declared`); a claim settling at `start` with a posted-state gate failing ends `stale-board`, no failed attempt, branch tainted when the settling post is at the claim's sha (R-BTN-104; S-BTN-121, G-BTN-59, G-BTN-141).
- M8 (major) fixed: the longest matching id wins a branch, in the fact adapter, station functions, the local branch check and the branch-holder query; an unposted child's branch maps to its parent until its first snapshot (R-BTN-141; S-BTN-49).
- m1 (minor) fixed: a post is `stale-observation` unless its number was issued to the posting credential (R-BTN-62; S-BTN-122).
- m2 (minor) fixed: `POST /v1/sync/observation {release, behind?}` gives a number back on every no-post exit; a lapse is a number voided for idleness or age, never posted or released (R-BTN-150, R-BTN-139, §14; S-BTN-122).
- m3 (minor) fixed: the open-world bar is per ticket, for every key; `open_world_bars` is keyed by ticket with the setting credential as a column (R-BTN-148, §13).
- m4 (minor) fixed: §2.1's idempotency promise is limited to claims' `request_id`; every other write names how a retry is safe; §2.3's retry keeps a `request_id` only where the route takes one.
- m5 (minor) fixed: admission at `/v1/sync/*` takes a sync key's or a machine key's signature (§2.3).
- m6 (minor) fixed: §1's runner definition, R-BTN-94's "Who answers a want", R-BTN-97's "a machine", and `cloudflare:*` in §2.1 and G-BTN-56.
- m7 (minor) fixed: a push is dropped only when its pusher is the repository's `mirror_pusher` and its author email the mirror's; an email alone drops nothing (R-BTN-73, R-BTN-47, §13, §14, §16.3; S-BTN-56).
- m8 (minor) fixed: a heartbeat's declaration and report writes count against a per-credential daily budget (50,000); past it the lease is kept and the changes dropped (`declarations: 'quota'`) (§2.3, R-BTN-149; S-BTN-122).
- m9 (minor) fixed: `branch` verdict commits carry `Baton-Claim: <nonce>` and are posted as markers, so an unclaimed verdict logs `foreign-write` and still counts (R-BTN-96, §4.4; S-BTN-54).

### Adversarial review (2026-10-20), adv-2.md

§5–§7 (courses; prerequisites, blocks and advice; conditions).

- B1 (blocker) fixed as the owner decided (decision 1): R-BTN-163's owner-signed-commit answers removed; a `baton.*` condition is answered only through `baton owner resolve`, an owner's or administrator's dashboard session, or an MCP key allowed `owner.resolve`, never through git; a bound handler only delivers a deep link to the dashboard's Resolve page `/conditions/<condition_id>` (`resolve_url` in `std:condition@1`; §11.4); R-BTN-63's traversal record kept; Decisions line revised; B-75 rescoped (S-BTN-131).
- M1 (major) fixed: a light question's text is pushed before the report as a parentless commit holding `question.md` on `refs/baton/questions/<local id>/<commit sha>`; the report carries the `question` pointer, Baton stores only it, and a promoted ask's body is its text (R-BTN-160, R-BTN-161, R-BTN-173, R-BTN-171, §13, §14; S-BTN-138, G-BTN-146).
- M2 (major) fixed: a Baton-held ticket's children are Baton-held — its `spawned` end carries `{local_id, course, input?}`, Baton creates them, and they are never `spawned-unposted` (R-BTN-173, R-BTN-86; S-BTN-138).
- M3 (major) fixed: R-BTN-5's git re-verification applies to claims with a ticket file; built-in legs and fileless tickets (Baton-held, `changes` checks) are re-verified against Baton's record (R-BTN-5, R-BTN-173).
- M4 (major) fixed: a promoted ask's frontmatter carries `baton_position: {station, path}`, which the CLI's station-function library reads as closing markers, so it is posted at `waiting` and `open` is not re-run; the row, arrival instants and `deliver` child are kept; `baton_held` clears when the entry lands (R-BTN-173, R-BTN-171, §13; S-BTN-138).
- M5 (major) fixed: R2 generalised to every `suspend` condition — any end of a waiting claim other than the consuming one, and any reap (`leg-timeout` included), writes a non-provisional `condition` block (R-BTN-162, R-BTN-173; S-BTN-128, G-BTN-147).
- M6 (major) fixed: R-BTN-83's held positions name the built-in legs' clearing events (`outbox`: the snapshot posting the ticket, or posting it withdrawn or closed; `cancel`: withdrawn or closed) and that they report no position (R-BTN-83, R-BTN-12, §13; G-BTN-73).
- M7 (major) fixed: a `written` entry is never handed out again; the ticket then waits Baton-side on `outbox`; an entry not `landed` after 3 snapshots holds the ticket `outbox-unlanded` and raises `baton.outbox-late`; lifting the hold re-queues it (R-BTN-171, R-BTN-12, §13; S-BTN-136).
- M8 (major) fixed: an entry handed to a claim is `claimed`; a claimed `handler` entry whose condition closes is dropped but its row kept until the claim ends, a reported write being followed by a `withdraw`; dropping a handler entry drops its `answer` entries; an unreported held entry returns to `queued` (R-BTN-171, §13; S-BTN-136).
- M9 (major) fixed: a completion table's last non-null entry must be `{"of": "all", "closed": true}`, so every call settles; the validator and `baton course test` refuse one without (R-BTN-165; S-BTN-132).
- M10 (major) fixed: rule 1's advance form refuses on a `ticket` row on the leg or the whole ticket; R-BTN-75's `ticket` row binds advances (§6.6, R-BTN-75; S-BTN-72).
- M11 (major) fixed: a core `notify` condition re-raised within an hour of the same one closing, or past 20 `handler` entries a repository an hour, files no handler and is unhandled, counting `reraised` / `outbox-throttled` (R-BTN-163; S-BTN-131).
- M12 (major) fixed: the board post carries top-level `bindings` (the repository scope); runner- and tenant-level core conditions are never bound (§4.4, R-BTN-163, §13; S-BTN-131).
- m1 (minor) fixed: legs may not raise or declare `baton`, `baton.*` or `hitl.decision`; the raise route answers `invalid-params` (R-BTN-160, §14; G-BTN-146).
- m2 (minor) fixed: a handler id over 64 characters becomes `c<condition_id>`; `.c<n>` and `c<n>` ids are reserved (the markdown source skips such a file without `handles`); a handler write never overwrites a foreign file (`cannot-finish:spec`, or `outbox-collision`) (R-BTN-161, R-BTN-171).
- m3 (minor) fixed: a ticket leaving a leg's station or closing with a settled, unrecorded light answer writes the closed ask with its answer through the outbox (R-BTN-173; S-BTN-138).
- m4 (minor) fixed: `answered_by` is a channel's opaque id (`<channel>:<id>`), shown as reported by a claim via a channel, never a verified identity (R-BTN-173, §13).
- m5 (minor) fixed: `resume` is a list everywhere with `answered` in its outcomes; the end's `written` carries `skipped`; R-BTN-69 lists `light` and `answers`; the `replaces` binding form is given; `human-operator` is a bare built-in capability (R-BTN-162, R-BTN-161, R-BTN-69, R-BTN-121, R-BTN-171, §9.1, §14).
- m6 (minor) fixed: each finished compensation is recorded in `claim_legs` and a later `baton.cancel` skips it (R-BTN-168; S-BTN-132).

### Adversarial review (2026-10-20), adv-4.md

- B1 (blocker) fixed, per owner decision 2: owner dashboard sessions integrated — principal `owner-session` (scope: the repositories its minting key still owns; never an administrator) in R-BTN-129; `dashboard_sessions` gains `role`, `key_fingerprint`, `repositories`, and `login_codes` a `role` set by `POST /v1/login {role}`, so a code binds only through its own role's route; `POST /v1/owner/login-links`, `POST /v1/owner/confirm`, `POST /v1/owner/sessions/revoke` and `POST /v1/ui/conditions/{condition}/resolve` added to §14, the owner resolve route no longer lists sessions, administrator-only `/v1/ui/*` routes marked *admin session*; confirmation only by the minting key; one confirmed-action list for both roles (Stop, cancel and resolve one click; OAuth `leg.stop` approval confirmed); a session dies with its minting key's role; §11.2, §11.4, §12.1, G-BTN-57, G-BTN-144 updated; S-BTN-124 extended; B-76 and B-73 updated.
- B2 (blocker) fixed, per owner decision 3: a ticket leaving the board (closed or dropped) keeps its `ticket_overrides` row and `leg_attempts` in `closed_tickets.kept_json` (new `closed_as: dropped`), restored when the id returns; §13's cascade enumerated; the residual risk of a re-filed new id stated, with the old id's held row listed on Courses (R-BTN-12, R-BTN-147, §4.4, §13; S-BTN-39 extended).
- M1 (major) fixed: `admin.key.revoke` removes an owner key from every repository (ending its sessions and MCP keys) and refuses an administrator's key, which ends only by leaving `BATON_ADMIN_KEYS` (R-BTN-57, R-BTN-159, §14; S-BTN-32).
- M2 (major) fixed: consents live in `code_repo_consents`, written only by the consenting repository's owner route or an administrator's `code_repo_consents_add`; owners write `code_repos` paths only, Baton owns `repo_id` and `former_paths` (R-BTN-140, §13.1, §14; S-BTN-116).
- M3 (major) fixed: only a bearer whose secret fully verifies is revoked over `http`; others are refused and counted (R-BTN-158; S-BTN-124).
- M4 (major) fixed: G-BTN-57 now says a machine key's grant may sync and post readings for instances listing a granted repository, never holding the instrument, sync-key or mirror role.
- M5 (major) fixed: `adoption_requests` table; `adopt` answers `{pending: true}` until the named runner's request is confirmed (`{runner_id}`); legacy runners exempt from `(hostname, session_name)` uniqueness and from lease expiry, `reap_after` in the alarm list (§16.1, §13, §14; S-BTN-16).
- M6 (major) fixed: the owner routes added; §13 and §14 include `BATON_MCP_OAUTH_SPEC` §12–§13 by reference until B-73 folds them in; the raise's `handler_id` was already in §14.
- m1 fixed: the mirror's `after` is clamped to the last `seq` returned (§16.3, §14).
- m2 fixed: `accept` takes `{confirm_span?}`, else `conflict` listing the repositories (§14).
- m3 fixed: `owner.sync-key.revoke` (and `owner.sessions.revoke`) in §12.2.
- m4 fixed: a never-accepted pending grant's key holds no role; `conflict` names no role; administrator lines checked by `baton admin keys set` and at load (`baton.admin-key-conflict`) (§12.1, §13.2; S-BTN-32).
- m5 fixed: Access covers only the dashboard's pages, `POST /v1/login` and `/v1/ui/*` (R-BTN-16).
- m6 fixed: `/v1/ui/messages` takes only `release` and `status_request`, the release's holder checked (§14; S-BTN-124).
- m7 fixed: MCP rate limits count in the tenant's object.
- m8 fixed: `bmcp_` keys, which have no id, count only in the (origin, client IP) bucket (§2.3).
- m9 fixed: Open questions lists confirmation by keys a same-user process can reach; the MCP id flag is closed by m8.
- m10 fixed: `reading-refused` and `invalid-pointer` added to `events.kind`; `answer-unsigned` no longer exists (owner decision 1).
- m11 fixed: §16.3 cites §12.3 and R-BTN-17 for the lint, and writes R-BTN-12's hold Status note.
- m12 fixed: G-BTN-117 signs as the first role in `callers` the user holds a key for.
- m13 fixed: API keys also reach `GET /v1/stream` and `GET /v1/actions` (R-BTN-159).
- m14 fixed: G-BTN-55 cites S-BTN-30 and S-BTN-126.

## Decisions in full

- **Operational evidence for people and agents** (2026-12-29, owner; R-BTN-1, R-BTN-33,
  R-BTN-79, R-BTN-130). The private observer can rank supported checks on aggregates.
  Answering a follow-up such as “what blocked this attempt, and has that changed?” can
  require a particular run, the revision it tested and an external log. Put effort into
  preserving and connecting those facts. The reader chooses how to investigate and
  interprets the outcome. Keep deterministic detection running without a client.
  Freeze expansion of the private model while testing [read-only MCP investigation](proposals/operational-evidence.md).
  Retiring the observer requires a separate decision after comparison on real incidents.

- **A per-repository capability ontology in one named fragment of ASP-Core-2, evaluated in core**
  (2026-10-22, owner; R-BTN-174, R-BTN-175). Holdings are labels and the ontology maps them, so
  core learns no provider and stores no credential. The alternatives rejected:
  - **Capability names alone**, the state before this change: every runner must declare every
    altitude a leg might require.
  - **A flat conjunct-of-strings rule format** cannot express the owner's join over a model
    class.
  - **Compiling rules at the sync to fixed shapes** (reachability plus first-match, the third
    iteration). Core could then run only what the shapes allow, which contradicts "model-choice
    logic implemented in a repo".
  - **A solver in the Worker** (clingo-wasm: megabytes against the size budget, a cold start per
    isolate, NP machinery for a polynomial need) or **beside it** (a sidecar: core egress, and
    infrastructure Baton needs beside it).
  - **N3 as the semantic reference.** It has no stratified negation or preference, and the
    second iteration's promotion of it was reversed by the third.

  The evaluator is general but bounded by counts, never time. Validation runs it on the gate
  stratum's maximal input, which bounds every runner's evaluation because the stratum is
  monotone in holdings. Its result is stored per runner when its inputs change, never computed
  at a claim, so one repository's program cannot stall a tenant's claims. Interpreting a
  program this total is not running repository code, as interpreting a course file is not. Only
  cycles through negation are refused: positive recursion is transitivity, and refusing it, as
  the first iteration did, would have refused the generic transitive rule. The grant bounds the
  holdings before the closure, because bounding the derived set after it would remove every
  derived capability under concrete grants.
- **The language grows only by ASP-Core-2 constructs** (2026-10-22, owner; R-BTN-175). The owner:
  "I want to ensure we are growing ontology language in the direction ASP core two allows us to
  grow. This means I do not want to have workarounds using preferences for logic that belongs in
  the ontology." Positive rules are monotone, so a binding beside an unconditional rule could
  never narrow it. Narrowing is therefore default-with-exception, and functional bindings are an
  integrity constraint in the built-in ontology rather than hard-coded validation. Rejected: folding
  bindings into one-alternative choices, which would make a gate's narrowing depend on advice;
  and keeping bindings as a separate gate mechanism beside choices.
- **Choices as ASP-Core-2 weak constraints, evaluated as first-match** (2026-10-22, owner;
  R-BTN-176, R-BTN-177). Availability is hard and guards are soft. The fourth iteration's
  "skip failed guards, take the first" could not make DeepInfra's outage outrank OpenCode Go's
  peak: a dropped alternative cannot serve as the fallback. Positions are a strict order, so the
  optimum is unique and conformance compares one projected atom, never full answer sets.
  Hysteresis reads the last demotion, stored per (repository, choice, alternative). Two
  thresholds over one stateless reading cannot tell which applies. The rejected alternative was
  an instrument that debounces, which would move hysteresis out of the ontology and into every
  instrument. Fractions are fixed-point integers (clingo has no other numbers), and reading
  atoms are typed by predicate, so the evaluator and clingo never compare across types. Atoms
  are keyed by instance, since readings belong to instances, with R-BTN-76's precedence choosing
  one speaking reading. Peaks are repository rules over `now`, not core's provider tables.
- **Readings steer advice only from administrators and instrument keys unless a resource admits
  runners** (2026-10-22, owner; R-BTN-176). An instrument that may report for an account can
  steer every listed repository's routing with in-schema lies (a quota reported as full keeps
  draining it). Admitting runners is a recorded trust decision per resource. Readings never reach
  a gate, so the harm is bounded to advice. Rejected: atoms from every reporter the spec already
  accepts.
- **Derivation is not bounded by the grant** (2026-10-22, owner; R-BTN-174). A capability gate
  matches what a runner can do, and Baton cannot make a runner do anything (R-BTN-66), so a
  program that derives an ability the runner lacks harms only that runner, which is offered legs
  it cannot finish. Authority is not derived: grants, `human-operator` and `runner:` stay outside
  the ontology. Rejected: intersecting D(H) with the grant, and an owner setting that lists the
  derivable types. Both would treat a statement of ability as a grant of authority.
- **The ontology passes no credential** (2026-10-22, owner; R-BTN-144, R-BTN-174, R-BTN-177).
  A credential inside the runner's sandbox is reachable by the agent whether or not the runner
  sets it in the leg's environment, so scoping it per leg is theater. Keeping provider keys out
  of the sandbox, behind a proxy, is the real mitigation, and it lies outside Baton. Rejected:
  passing credentials by canonical proof and by a choice's available alternatives, the rounds
  2–3 design.
- **`clingo-wasm` in `npm test` as the conformance oracle** (2026-10-22, owner; R-BTN-175). The
  owner would replace ASP-Core-2 only with "a different data log extension that addresses our
  needs with better TypeScript compatible tooling". Nemo, Soufflé, Logica and Mangle each bring a
  dialect that is not a standard, none can express the preferences, and none ships better
  TypeScript tooling. Their stratified-negation engines are in Rust, C++, Python or Go. No npm
  Datalog engine with stratified negation was found. `clingo-wasm` (Clingo compiled to
  WebAssembly, an ES module on npm) makes the oracle an ordinary test that contributors run.
  Rejected: a pip-installed clingo CI job, which brings Python into a TypeScript repository and
  an oracle nobody runs locally.

- **Leg logs in the owners' bucket, read with the reader's own credentials** (2026-10-21, owner;
  R-BTN-128, retiring R-BTN-118). Objects cannot be appended to, so a run is many create-only chunks
  and a reader follows it by polling for the next one, which works on S3, S3-compatible stores and
  GCS alike. The rejected alternatives: **the git transcript repository** chosen on 2026-10-17,
  because it grows without bound and cannot delete; **Baton-presigned URLs** (per object, tied to
  the claim) and **Baton-minted scoped credentials**, either of which would make Baton hold a bucket
  key, against keeping Baton free of content and of others' credentials; **long-lived
  service-account key files** on runners; **vendor append objects** (S3 Express One Zone, GCS
  appendable objects, Azure append blobs), each tied to one provider; **a multipart or resumable
  upload finished at leg end**, unreadable while the leg runs; and **keeping the relay through
  Baton for live viewing**, which the owner gave up along with web-app viewing for now.
- **Conditions bound dynamically to courses, over delivery policy in core** (2026-10-20, owner;
  R-BTN-160 to R-BTN-164). How a person is reached — which channel, how many tries, when to
  escalate, when to give up — is a project's, not Baton's, and differs between projects. The
  rejected alternatives: richer courier settings in core (a policy language Baton would own
  forever); a `decisions` ticket source that posts one delivery ticket per open decision (kept
  only for core's own conditions, which Baton cannot write to git for); and handler course ids
  written into each course (every repository with its own notifications would fork the standard
  courses). Common Lisp's condition system and BPMN's escalation events were adopted with their
  names, so readers have a precedent.
- **Bindings are git's, with no owner setting** (2026-10-20, owner; R-BTN-161). An
  instant-answer handler gives nothing push does not already give, since a person's answer is
  anyone's who can push (§10.7.5). The rejected alternative was an owner setting like check
  conclusions (R-BTN-114); those are owners' because a forge outside the repository trusts them,
  which is the line kept: special treatment only where something outside the repository trusts
  Baton's output.
- **A short wait in the claim, then a suspension** (2026-10-20, owner; R-BTN-162). A quick
  answer keeps the session's context, which matters when a leg is interrupted often; a long one
  holds nothing. Rejected: always suspending (a restart per question), and holding the claim for
  as long as a person takes (a runner slot idle for days).
- **Baton's clock decides a race; ties go to course order** (2026-10-20, owner; R-BTN-166).
  Rejected: workers' clocks (untrusted), and default-branch order (total, but brings git order
  into a settlement Baton must make before git shows it). An answer committed just before a
  deadline but synced after it loses; a course adds grace to `after_s`.
- **A withdrawn handler resumes with the default restart** (2026-10-20, owner; R-BTN-162).
  Rejected: leaving the leg blocked and listed, which helps no one when the person who could
  answer chose to withdraw the question.
- **No core expiry rule for questions** (2026-10-20, owner; R-BTN-166, R-BTN-169). An earlier
  draft gave a person's leg `answer_within`; a choice station's `after_s` says the same with no
  rule of its own, and expiry fails closed only as the raising course routes it — a course could
  route `unanswered` to "proceed", which is no new power, since the course is git's.
- **Parallelism stays in child tickets** (2026-10-20, owner; R-BTN-165, R-BTN-166). BPMN's tokens
  and its OR-join inside one process were rejected: several positions in one ticket would undo
  the one-holder lease, the fence and git-first records (R-BTN-4, R-BTN-86).
- **One amendment, not several** (2026-10-20, owner): conditions, calls, choices, timers and
  compensation change the course file and Baton's semantics together, and one change is cheaper
  for every course than five in a row.

- **Either kind of key, for people and workers alike** (2026-10-19, owner; R-BTN-159). SSH
  keys reveal nothing reusable on the wire, so a break-in or a captured request never lets
  anyone impersonate the holder later, but they cost the user `ssh-keygen`, an agent and a
  signing step; an API key is a shared secret, easy to hold and as easy to lose. The owner
  chose to let each holder trade one for the other rather than fix it per role. Superseded the
  same day's first ruling, "I only want to use ssh keys for runner authentication", which kept
  workers on signatures. Rejected: an Access service token as an administrator's key (it makes
  administration depend on Cloudflare, which §10.5 keeps optional, and a local Baton has no
  Access); keeping Access in front of `/v1/admin` and `/v1/owner` and adding a service token to
  the CLI (two secrets per user). Production bypasses Access on those paths, as on `/v1/sync`
  and `/v1/runner`, and keeps it on the dashboard.
- **Chose a Cloudflare Durable Object over SQLite on the owner's Raspberry Pi**
  (2026-10-13): cloud sessions cannot reach a home tailnet without exposing it, and a Pi is a
  single point of failure on home power and network.
- **Chose to move only the lease, not the lifecycle**: status, PRs, packets and ticket content
  stay in git, where PRs, reviewers, the reconciler and docs' process measurements already read them.
- **Chose the lease timeout as a worker property** over a per-claim duration (2026-10-13,
  owner): the worker knows how it fails, and every claim it holds fails the same way; clamped
  to 15 minutes – 24 hours.
- **Chose sidecar heartbeats plus fencing** over agent-thread heartbeats: long tool calls block
  the agent thread; fencing (R-BTN-6/7) is what makes reaping safe when a worker is alive but
  unreachable, partitioned or hung.
- **Chose a lease that lasts until done or a hand-off** over ending it at `in-review`
  (2026-10-13 review): the session still works the ticket through the review gate and the merge.
  *Superseded 2026-10-14 by the next entry.*
- **The ticket is a course of legs, and suspending it is the point** (2026-10-14,
  owner; §6.12): provider windows bind drafting and reviewing at different times, so an
  ticket must be able to wait at a step boundary until the line its next step needs has
  tokens, then resume. One session per ticket stays the norm. **Git and the PRs are the
  source of truth for leg progress as for the ticket** (owner): Baton replays them on
  every snapshot and is disregarded on a conflict.
- **Legs are stateless at their boundaries** (2026-10-14, owner): the PR branch,
  reviews and threads are each leg's input and output, so any session can run any
  leg; a session's context only saves re-reading. What git does not carry goes in a
  hand-off document on the primary PR (R-BTN-44), not a file on the branch, which would be
  reviewed and merged. **Rejected (same day):** a lease per leg with reviews run by
  seat-model workers and a 10-minute affinity — it optimised handing steps to *other*
  workers, which buys little when workers share accounts; and build/gate/land stages, too
  coarse for a review's own budget.
- **Baton advises on scheduling and gates only safety** (2026-10-14, owner; R-BTN-45):
  it does not know any provider's exact capacity at a given time, and a worker may know
  better, so recommendations are sorted advice and the worker decides. The lease, the
  ticket's readiness and holds, grants, its `requires` and tier, barred tags (for
  `roadmap-pr`, the owner's suspensions and reviewer independence), a hook's refusal, the
  course version and the retry backoff stay gates — each protects
  correctness or the owner's explicit say, not tokens. **Rejected:** Baton as the
  gatekeeper of capacity (the same day's earlier draft, rules 11–12 refusing).
- **Named the process a course and its steps legs** (2026-10-14, owner; §2a *Names*): the
  relay's own word for a segment that ends in a hand-off; *workflow* and *activity* were
  taken in this spec by GitHub Actions workflows and §6.9's activities. **Rejected:**
  track and lap — a lap is another trip round the same loop, not a distinct step — and
  any wider metaphor for workers, claims or tickets.
- **Baton serves many repositories and many courses, and knows no course's logic**
  (2026-10-14, owner; §2a): tickets live in registered repositories and name their course;
  each course is defined by its home repository's skills and replayed by its sync, and
  Baton generalises only leases, the course file's stations and legs, suspension and barred tags. **Rejected:** Baton interpreting `roadmap-pr` (an earlier draft vendored
  `locate` into Baton) — it would tie every new course to a Baton deploy.
- **SSH keypairs for machine identity** (2026-10-14, owner; R-BTN-13 as amended): Baton keeps
  only public keys, no reusable secret travels (RFC 9421 signatures with a nonce and a
  5-minute window), and private keys can live in hardware. *(Revised the same day after
  review:)* Ed25519, P-256 and their FIDO `sk-` forms, because the Mac's Secure Enclave holds
  only P-256; the signature an SSHSIG over the RFC 9421 base, so every ssh-agent and hardware
  key can make it, with a namespace and `@authority` covered, so a request signature can
  never stand in for another use of the key, nor a local Baton's request for
  production's. **Rejected:** keeping bearer
  tokens (a leaked token works for anyone until revoked) and per-session keys for now (a
  machine's sessions share its user and agent anyway; an SSH certificate per session stays
  possible).
- **One codebase, two hosts** (2026-10-14, owner; §3a): portable logic behind small
  interfaces, Cloudflare in production, a Node host for development and self-hosting, one
  Baton per repository. Production stays on Cloudflare. **Hooks run everywhere**
  (R-BTN-59): locally first planned in `workerd` inside a Firecracker microVM per repository, the sandbox
  the fleet already uses. *(Superseded the same day: local hooks are trusted and run in plain
  `workerd`, R-BTN-59.)* **Rejected:** turning hooks off locally (the owner wants no local
  limitation).
- **Keys in SQLite; administrators anchored in the deployment** (2026-10-14, owner; §10.6):
  administrators are SSH keys in the `BATON_ADMIN_KEYS` secret (or `--admin-keys` locally),
  because whoever controls the deployment already controls Baton; they register repositories
  and probes through a signed admin API, and each repository's owners grant worker keys for
  that repository only. Getting started is a deploy, one secret and a few CLI commands.
  **Rejected:** keys committed to git, even signed (ties identity to one repository's history
  and adds ceremony per machine); Cloudflare Access as the administrator's identity (an extra
  service to set up, and a second root of trust beside the account itself); writing the
  Durable Object's SQLite through Data Studio (no CLI, bypasses validation).
- **Provider capacity is course logic** (2026-10-14, owner; §2b, §7.3): providers, usage,
  forecasts, suspensions and model advice are `roadmap-pr`'s, computed in its hook from opaque
  inputs; core keeps leases, generic gates (now including tags, R-BTN-60) and passes data
  through. **Rejected:** core forecasts and model ranking (the earlier same-day draft).
- **Local hooks are trusted** *(superseded 2026-10-16: no hooks, R-BTN-98)* (2026-10-14, owner; R-BTN-59): a local Baton is for development
  and CI, so it runs hooks in plain `workerd` for interface parity, not isolation.
- **Even the gates are a protocol, backed by detection** (2026-10-14, owner; R-BTN-46):
  Baton cannot refuse a push, and GitHub cannot tell workers that share a token apart, so a lock binds only
  cooperating workers. The claim's nonce in each marker lets the sync notice two workers on
  one ticket; git still wins and the owner decides. **Rejected** (owner, 2026-10-14):
  Baton verifying signed commits and markers, a required `baton/lease` status check, and
  per-worker GitHub identities — each would have Baton replace or fortify git's security
  model, and whoever can push is a legitimate user (R-BTN-66).
- *(2026-10-14: the decisions on budget forecasts, exhaustion, provider suspensions and model
  advice moved with that logic to `BATON_ROADMAP_PR_COURSE`.)*
- **Chose ancestry over timestamps** for snapshot order: commit times come from each
  pusher's clock. *(2026-10-14: completion confirmation moved to observed legs, R-BTN-10,
  and what a sync saw is ordered by Baton's observation numbers, R-BTN-62 — never by a
  clock.)*
- **Chose GitHub OIDC for the sync** over a stored secret: agents can push workflows to
  branches, and a branch workflow cannot mint a `main`-bound token.
- **Chose one active claim per worker**, matching `next-roadmap-item`.
- **Chose activities over a free-text `stage`** (2026-10-13, owner): a typed, timed table is
  what a per-worker timeline needs. Skill-declared phases plus hook-observed actions, not one
  activity per tool call.
- **Chose transcript pointers reported by the archivers** over paths derived by convention:
  the opencode archiver is outside the repo and the Claude hook's convention has changed.
- **Git never records who holds a ticket** (2026-10-13, owner; R-BTN-36): the mirror keeps
  `in-progress` and the claim time for git readers, without the holder.
- **GitHub wins on every ticket fact** (2026-10-13, owner; R-BTN-35); Baton owns only the live
  lease. **Filter fields are a table, not a blob**: `tickets` and `ticket_requires`,
  so matching is one indexed query (§7.2); the per-snapshot JSON copy was dropped.
- **Filter fields in Baton, content in git** (2026-10-13, owner, made explicit): Baton keeps
  only what matching filters on (R-BTN-33); a worker fetches the ticket from git when its
  checkout lacks it (R-BTN-34).
- **Named the system Baton** (2026-10-13, owner). The host was first
  `workitems.immediately.run` (owner's choice of domain, the same day), the name and the
  hostname differing on purpose. **Moved to `baton.immediately.run`** (2026-10-14, owner)
  when "work item" gave way to "ticket": the old hostname named the roadmap's term.
- **The unit Baton hands out is a ticket** (2026-10-14, owner; §2a *Names*): "work item"
  was the docs roadmap's word and too generic for a product concept; each course says what
  a ticket is in its repository (for `roadmap-pr`, one roadmap item). **Rejected:** race
  (collides with race conditions in a lock spec), entry, relay, bib, task (Claude Code and
  opencode task tools), job (GitHub Actions jobs) and item.
- **Integration scenarios are part of every Baton roadmap item** (2026-10-13, owner): the failure modes
  that matter — timeouts, retries, poisoned tickets, reaps, disabled providers — are
  interactions, which only a driven, fake-clock suite can prove (R-BTN-29–31).
- **Adopted three ideas from Temporal** (2026-10-13, owner): a retry policy with backoff, a
  bounded attempt count and non-retryable failure classes (§6.10); worker versioning by a
  skills version (R-BTN-22); and recorded activity results as a resume record, with
  idempotent side effects (§6.11). **Not adopted:** deterministic replay (a skill read by an
  LLM cannot be replayed — the resume record is the useful part), and running Temporal
  itself (only its task-queue layer would be used; the Durable Object is that layer).
- **One file per Claude session, named by its start day** (2026-10-13, owner): midnight must
  not split a session's transcript.
- **Rejected a `settled` claim status** (2026-10-13, owner): `confirmed_at` carries it.
- **Rejected expedite as a message** (2026-10-13, owner): it is a property of the ticket.
- **Rejected releasing a dead worker's claim by message** (2026-10-13, owner): the owner reaps.
- **Rejected a git fallback** (R-BTN-18): two lock servers allow two holders.
- **Rejected provider availability as a matching filter in v1**: the session's model is fixed
  when it starts. *(2026-10-14: still not a filter — availability is now advice, R-BTN-45 —
  and the premise is to be re-checked by the R3-1210 spike, R-BTN-49.)*
- **Baton acts only on its own vocabulary; courses post data** (2026-10-14, owner;
  R-BTN-50): anything that needs to know what a leg means is course code in the
  home repository; Baton evaluates generic predicates — readiness, edges, run limits, barred tags —
  over what the course posts *(work-in-progress bounds, once listed here, left core the same
  day: they are the course's hook's advice, R-BTN-41; a leg's queue bound returned 2026-10-15 as
  a course-file property core counts, advice only, R-BTN-79)*, and a boundary test keeps it that
  way. Already-built roadmap knowledge in
  Baton (rule 8's matrix, the `review-capacity` hold, fixed step kinds) moves out in its
  own item, after cutover if need be, since moving it changes no behaviour.
- **Hooks run in Baton, sandboxed; probes run outside it, with the secrets** *(superseded
  2026-10-16 for hooks by "Baton runs no repository code" below)* (2026-10-14,
  owner; §2c): request-time course logic is repository JavaScript in a Dynamic Worker
  with no network or bindings, whose output can only narrow and order what the gates allow
  and carry advice; provider knowledge that
  needs keys comes from probes (the Pi) that post readings Baton stores unread. The trust
  model is the one GitHub Actions and git hooks use, stated in R-BTN-54: writing to a
  registered repository's default branch means running code in its hook sandbox.
  **Rejected:** a probe's recommendation passed straight to workers (it cannot see claims
  made since its reading, so it would overbook a line); scraping a logged-in web console.
- **Revisions after the 2026-10-14 adversarial review** (Review record):
  - **A claim is stale only when git takes the ticket away or its leg back to `not-yet`**
    (R-BTN-35): a leg turning `done` or `waiting` is the holder's own progress. **Rejected:**
    "stale when the leg is no longer `ready`", which released every claim at its first push.
    *(Superseded the same day: since the fifth review a claim is ended stale only when the
    ticket is taken away, and a path that goes backwards is flagged, not acted on — §2e,
    R-BTN-35.)*
  - **Gates are re-checked after the hook, in one transaction** *(moot 2026-10-16: no hook call,
    so the whole decision is one transaction, R-BTN-98)* (R-BTN-52): a Durable Object
    serialises only between awaits, and a hook call is one. **Rejected:** holding the object
    for the hook's duration (not possible on Cloudflare) and calling hooks only from the
    alarm (stale advice at every request).
  - **Repositories merge by weight, courses by place in their own order** (R-BTN-61): scores
    from different hooks are not comparable. **Rejected:** normalising scores across hooks.
  - **Grants carry capabilities, per repository** (R-BTN-58); `human-operator` is the
    administrator's; hostnames are unique. **Rejected:** capabilities on the global key,
    which let one repository's owner set them for every repository.
  - **The administrator key is separate and out of agents' reach** (R-BTN-57).
  - **The skills version is each course's version** (R-BTN-22), and the reference repository
    is gone (§2a): nothing fleet-wide was left for it to post.
  - **One GitHub App dispatches every repository's workflows** (§10.3) rather than a token
    per repository.
  - **The roadmap-pr course's provider logic is its own spec**
    (`BATON_ROADMAP_PR_COURSE`), and its reviewer independence bars the seats from
    writing rather than the author from reviewing. **Kept, though the reviewer suggested
    cutting them:** `launch-advice` (the one place a launcher can ask which model to start
    on) and repository `weight` (one integer, needed the day a second repository arrives).
- **Stations, legs and the course file** (2026-10-14, owner; §2e): a ticket rests at a
  **station** and a **leg** takes it to the next; each course's whole state machine is one
  file, `course.json`, a closed set of stations and legs that Baton validates (reachable,
  able to finish, loops bounded) but never interprets. Within a claim Baton checks only that
  an `advance` is an edge, under its run limit, with the gates holding, and takes the
  holder's word for which edge git supports; syncs confirm ends, Baton ends a claim stale only when the
  ticket is taken away, and a path that goes backwards is flagged for the holder. **Rejected:** every leg instance pre-posted with positions (it cannot express loops
  such as review → fix → review), per-advance vouches confirmed by later syncs (the source of
  most defects in three review rounds), guards in the file (they would make it a workflow
  language; conditions stay git facts the sync evaluates), YAML (parser surprises; a course
  may still write YAML and have its sync convert it), and "state", "stage", "checkpoint" or
  "milestone" for the station.
- **A runner and per-leg scripts** (2026-10-14, owner; R-BTN-72): `baton run` asks Baton for
  the next leg and runs that leg's script, `legs/<leg>.mjs`, loaded per claim from the
  snapshot so course changes need no worker restart; the course file decides which legs may
  follow, and a leg names the next only where the graph branches. **Rejected (same day,
  owner):** one per-course worker module — the graph is the course-level logic, so a module
  above the legs adds nothing. Interactive sessions keep working through the same API.
- **External resources: instruments report, Baton records; per Baton, by instance**
  (2026-10-15, owner; R-BTN-76): a worker or a probe that can see a provider, an API or a disk
  posts a reading — an envelope core reads, a `detail` checked against the resource's schema —
  and every reading lapses. **Rejected:** Baton running the checks itself (they need the
  network, which the hook sandbox does not have, and the workers' own credentials — a GitHub
  limit is per token or IP, a provider's per account); readings scoped to a repository (they
  come from keys, and one account serves every repository); a failed check blocking forever
  (lapsed readings are `unknown` and fail open).
- **Human decisions are a block of their own** (2026-10-15, owner; R-BTN-78), not an external
  resource: they do not lapse, must not fail open, and no worker knows better.
- **Blocks are stored rows with an index, and unblocking is an event** (2026-10-15, owner;
  R-BTN-75–77): "is it blocked, and on what" and "what is blocked on this" are each one index
  read, so dashboards, runners and agents can ask freely. **Rejected:** computing blocks on
  each read (a pass over the board and the fleet per question); resource blocks as a gate (a
  worker's own key may be fine — advice, R-BTN-45); a hook export run on unblocking (hooks do
  no I/O; the repository's workflow does what it needs); re-deriving dependencies from
  `depends_on` and Baton's closures (review gate round 1: it disagreed with the course's own
  rules for superseded and archived tickets — the posted `blocked_by` is the course's answer).
- **A leg's queue bound is a warning** (2026-10-15, owner; R-BTN-79): a ticket always enters
  its queued leg's queue, and a queue over its `max_queue` raises a `queue-over` notice.
  **Rejected:** a refusing bound (git is anyone's, advice never refuses, a bounded loop could
  deadlock); advisory `queue` blocks on the legs feeding a full station (the first draft, in
  review rounds 4–6); admission blocks holding a ticket outside a full queue — a second, hidden
  queue no one counts. A course with a leg over its bound **closes its intake** — new tickets
  are not recommended while the ones in flight drain — as advice; **rejected:** a refusing
  intake gate (throughput is not safety, and git starts tickets regardless).
- **Leg completion names a position, and Baton keeps pointers, not content** (2026-10-15, owner;
  R-BTN-81–84, R-BTN-33 amended): a leg names the station it reached and the leg it queues,
  written to git first; Baton keeps a running history and the URIs and digests of each leg's
  inputs and outputs, so legs can be type-checked and replayed. **Rejected:** inferring the
  next leg from a station with one leg out (a later course change makes it ambiguous); naming
  only the next leg (edges join nodes; the outcome is a station); storing inputs and outputs
  (R-BTN-33); an event-sourced, replayable log (course code is not deterministic and git is
  the truth); Baton validating content (it never fetches — the worker does, and fails the leg).
- **Every disagreement with git is logged before git wins** (2026-10-15, owner; R-BTN-85): a
  discrepancy row with both values, so it can be reviewed later. **Rejected:** holding git's
  version until reviewed (git is the truth, and Baton is a cache).
- **Tickets are sequential; child tickets are the parallelism primitive** (2026-10-15, owner;
  R-BTN-86). **Rejected:** concurrent legs within one ticket (sets of positions, per-leg leases,
  a new core invariant and formal model).
- **One Baton per team, not sharded** (2026-10-15, owner; R-BTN-87): a stated, load-tested
  envelope; beyond it, another Baton. **Rejected:** sharding one Baton by repository.
- **Owner state is exported, not mirrored to git** (2026-10-15, owner; R-BTN-88): owner limits
  live in SQLite so no commit can change them, and an export restores them. **Rejected:**
  writing owner state to a git repository (agents could then change it).
- **The function that places a ticket is `locate`** (2026-10-15, owner): it was `legsOf`, which
  undersold what it returns — station, path, queued leg and next legs.
- **Requests for people leave Baton through couriers** (2026-10-15, owner; R-BTN-80): Baton
  queues a notice per courier; a courier claims, delivers and marks it sent — the instrument
  pattern in reverse. **Rejected:** Baton sending mail or push itself (credentials and I/O in
  core, one channel per operator); one shared notice per decision (the first courier to claim
  would hide it from every other channel); answering through Baton (git holds the answer, by the
  decision's own protocol).
- **Ticket sources and courses are per repository, with defaults in the CLI** (2026-10-14,
  owner; R-BTN-74): a markdown ticket source and a `pr` course let a repository start with
  no code of its own, and either is replaced by adding one file. **Rejected:** a ticket
  format built into core (it would put a repository's conventions in Baton) and no default
  at all (every repository would write a sync before its first ticket).
- **Webhooks trigger syncs** (2026-10-14, owner; R-BTN-73): GitHub App events from every
  installed repository dispatch the sync, so stations refresh within about a minute; the
  Action still computes them from git. **Rejected:** building stations in Baton from webhook
  payloads. *(After the sixth review, owner-approved:)* Baton reads exactly the payload
  fields that drop its own feedback (`workflow_run.path`, a push's `pusher.name` and
  `head_commit.author.email`) besides the repository, and sends one trailing dispatch after
  a suppressed burst. **Rejected:** reading nothing and living with the feedback loop (the
  fifth review's B4), and `check_suite` deliveries, which add a permission for what
  `workflow_run` and the schedule already cover.
- **Bars are per course** (2026-10-14, owner-approved after the sixth review; R-BTN-67): an
  owner or required bar names a course or `*`, so a rule meant for `roadmap-pr` never bars
  another course's legs of the same name. **Rejected:** per-repository bars (the fifth
  revision).
- **A checked model of the core** (2026-10-14, owner; R-BTN-68): a Quint model, model-checked
  before merge and checked against every scenario's trace, before cutover. *(Amended
  2026-10-17, owner: checked on the author's machine, not in CI — R-BTN-68.)*
- **Revisions after the second review, and for courses that change without Baton**
  (2026-10-14, owner direction; §2d):
  - **Trust the holder's evidence** (owner). *(Superseded the same day by the course file,
    below: the per-advance vouches and their confirmation are gone.)*
  - **Observations are numbered by Baton** (R-BTN-62), and confirmation reads observed legs
    (R-BTN-10): commits order the home repository, nothing orders what a sync saw in PRs.
  - **Usage stays with the repository it was posted to** (owner: the Pi's readings are for
    docs' `roadmap-pr` only; another repository is a separate post). **Rejected:** a
    fleet-wide usage view across repositories.
  - **A minimal core so courses can evolve, by agents too** (owner): work-in-progress
    bounds, retry constants, tiers, the resume record's content and every docs function
    leave core; a course has a `min_worker_version` beside its `version`, a test kit, its
    own stats and a hook interface that grows. **Rejected:** core-defined course
    vocabularies of any kind.
  - **Agents can change anything in git; what they must not change lives in SQLite**
    (owner, R-BTN-66): owner bars and required bars (R-BTN-67), the tier ladder, the retry
    policy and the transcript repositories are Baton settings set by owners' and
    administrators' keys. **Rejected:** an owner-only policy file in git, and treating a
    reviewed PR on `.baton/**` as a protection — an agent can write the PR and run the review.
  - **Baton does not fortify git's security model** (owner, R-BTN-66): whoever can push is a
    legitimate user; Baton checks no commit or marker signature, and relies on no branch or
    path rule. **Rejected:** foreign-write attribution by SSH-signed commits (an earlier
    revision) and Baton reading GitHub itself to verify them.
  - **Dropped:** `required_tags` (a machine runs several models) and the "reference
    repository"; owner keys join administrator keys outside agents' reach.

- **Chose time as git data, not Baton's schedule** (2026-10-15, owner: recurring jobs as
  courses): a queued leg's `not_before` is written to git by the ticket file or the closing
  marker, and Baton only compares it with its clock; schedules (cron and time zone) stay in leg
  scripts. Recurring jobs are a series of child tickets, each run writing the next
  (R-BTN-89). *(Rejected: a looping timed leg, which grows the path for ever; a worker-less
  wait leg Baton completes, which moves a ticket without git.)*
- **Chose a course-set leg deadline enforced by release and fence** (2026-10-15, owner): Baton
  cannot stop a worker, so it takes the claim away; a timeout is a failed attempt (R-BTN-90).
- **Chose pulled syncs over dispatch, and sync keys over CI identity alone** (2026-10-16, owner:
  Baton should run as well on GitLab, Gitea or a plain git server as on GitHub): Baton records
  that a sync is wanted and any runner — a cron loop, a CI schedule, a `post-receive` hook —
  asks for it with one signed request, so Baton needs no forge credential to make a sync
  happen; dispatch survives as an optional push per forge (R-BTN-94). A sync key works on every
  forge and on none, where OIDC exists only on GitHub and GitLab (R-BTN-93). *(Rejected:
  client-side `pre-commit`/`post-commit` hooks — they fire before anything is shared and would
  put the sync's credential within agents' reach (§2k); a long-lived bearer token per
  repository — R-BTN-13 withdrew bearer tokens.)*
- **Chose a WebSocket doorbell over server-sent events and over push delivery** (2026-10-15,
  owner: only if it suits Cloudflare): hibernating sockets cost nothing idle; a ring only
  shortens the wait for the heartbeat, which stays the one delivery and fence path (R-BTN-91).

- **Baton runs no repository code; workers rank** (2026-10-16, owner; §2l, R-BTN-98): request-time
  course logic runs on the worker, from a fleet and an instance view Baton serves, and may call
  an LLM or any service the worker can reach. A strict sandbox kept hooks from anything
  interesting while still exposing an attack surface, and everything else that acts —
  claimants, instruments, couriers — already ran outside Baton. It also removes the
  three-phase claim, the recommendation cache, `hook-failed` and the local hook runtime.
  **Rejected:** hooks as a service the repository hosts and Baton calls (Baton calling
  arbitrary URLs — reach, latency and availability it would own); a looser sandbox with
  network access. **Cost accepted:** workers may rank by different versions of the code, and
  a stale or self-serving one can take a leg another would have left; all of it is advice.
- **Peers see each other; shared accounts are per Baton** (2026-10-16, owner; R-BTN-99,
  R-BTN-101): every worker granted on a repository reads its peers' claims, profiles and
  reports, and every account's readings and billings are shared across repositories, with a
  ticket shown only to keys granted on its repository.
- **Measurements, not forecasts, are shared** (2026-10-16, owner; R-BTN-100, R-BTN-101): Baton
  keeps every instrument's reading and counts the claims billing each account; estimates stay
  in the worker's ranking code. **Rejected:** forecast by reservation and `factory_share`
  (`BATON_ROADMAP_PR_COURSE` §4 as first written) — estimates vary 55× for `implement`,
  cannot be checked, and agents would learn to report low ones; a per-instance spend ledger
  with estimates. **Cost accepted:** advice no longer stops sending work to an account once the
  work already started there is forecast to fill it; the billing count and the readings catch
  most of that, and the provider's limit is the truth.
- **A self-loosening post is noticed, not stopped** (2026-10-16, owner; R-BTN-102): an agent that
  loosens a ticket's gates with its own board post and then claims it is listed under **Needs
  you**, not refused. "If we see rampant abuse in the future we can address it then."
  **Rejected for now:** refusing a claim or a settlement whose looser gates came only from the
  claimant's own key's post.
- **Repository weight does not arbitrate shared capacity** (2026-10-16, owner): Baton is advice
  among parties that trust each other, so first come takes an account's room; fairness logic
  can come later. `weight` still orders one worker's merged list (R-BTN-61).
- **A machine key is trusted with everything a machine does** (2026-10-16, owner; R-BTN-102):
  work, sync, readings, delivery — none required. It reverses "one role per key" for machine
  keys only. **Cost accepted, stated in R-BTN-102:** any agent on a granted machine can post a
  board matching no commit; posts record their credential, the harmful ones are listed under
  **Needs you**, and owners may turn `machine_sync` off. **Kept:** owner and administrator keys
  never machine keys (R-BTN-57, R-BTN-66); the mirror stays with sync keys and CI tokens (one
  writer of its cursor). *(Revised after the 2026-10-16 reviews: the first draft said this added
  no trust, and let machine keys mirror and report on any instance.)*
- **Worker couriers deliver from a pool** (2026-10-16; R-BTN-103), personal channels each keep
  their own copy, which is what guarantees a person hears; confirmed by the owner the same day.
  **Rejected:** a copy per worker courier — every notice once per worker.
- **Open world for unknown tickets, at entry legs** (2026-10-16, owner; R-BTN-104): a lagging
  view must not stop work git allows. Settled only by a post containing the claim's commit, and
  ended when an author's gate fails, as R-BTN-5 would release it *(revised after the 2026-10-16
  reviews: the draft logged a failed gate and kept the claim, and settled on any later post)*. **Rejected:** open world for known tickets with stale
  state (§6.7's reclaim protection reads Baton's own records, and the worker can sync, then
  claim); open world at any leg (required bars are enforced against posted bars).
- **A plain git server is passive** (2026-10-16, owner; R-BTN-105): workers sync, so no
  `post-receive` hook, spool or sync key is required on the server. **Kept:** the server's own
  `receive.deny*` settings and `git-shell`, which are git's, not Baton's.
- **The course file travels with every sync** (2026-10-16, owner; R-BTN-69, R-BTN-105): read from
  the commit the post names, never a working tree. **Rejected:** a hash with the body only on
  change — a few KB per course is not worth the second path.

- **The runner organizes legs; a session reports to it, never to Baton** (2026-10-17, owner;
  R-BTN-106): the session needs no claim credential, and every move is checked once, where the
  claim lives. A bounded run is the runner's own discipline; `no_chain_from` is a gate, because
  independence is owed to the owner, not chosen by the worker.
- **Cloud sessions as runners, two modes** (2026-10-17, owner; R-BTN-107): `attached` is cheap
  and its isolation advisory, said so and shown; `session` keeps the claim out of every agent
  session. Rejected: giving a child session a scoped claim token — a credential in the child is
  what `session` mode exists to avoid.
- **One envelope, named schemas, refinement checked both ways** (2026-10-17, owner; R-BTN-108):
  validating against the base as well as the refinement is the guarantee a base's consumer
  needs; the static refinement check is sound but conservative. Rejected: full JSON Schema
  (`anyOf`, `oneOf`, conditionals) — refinement becomes undecidable in practice and validation
  unbounded.
- **Entry requirements on stations, not legs** (2026-10-17, owner; R-BTN-109): what must hold
  on arrival is the station's meaning, whichever leg arrives. Baton checks presence and inline
  values; the sync checks pointers, so Baton still never fetches.
- **Standard formats are a library, not core** (2026-10-17, owner; R-BTN-110, R-BTN-50): core
  stays course-agnostic; a `std:` id is a string to it.
- **Views are data; Baton renders** (2026-10-17, owner; R-BTN-112): a course shipping rendering
  code would be repository code running in Baton or in every viewer (R-BTN-98).
- **Checks run as courses; the merge check is delivered by a forge courier and signed by Baton**
  (2026-10-17, owner; R-BTN-114, R-BTN-115): Baton holds no credential of the check App; the
  signature and the read-back make a check Baton never issued visible; branch protection pinned
  to a dedicated check App makes a status context, or Baton's own App, insufficient. Who may
  report a check is a key role the owners register, and its conclusions are an owner setting,
  so the key that wrote a change never reports its check (review gate round 1, baton#43).
  Rejected: the worker courier pool for checks — any worker could then withhold or post its own
  change's check; check tickets claimable by work keys — the same, one step earlier.
- **A leg never waits on a delivery** (2026-10-17; R-BTN-116): "sent" is a courier's word; a leg
  waits on an effect git or the forge shows.
- **API keys beside SSH keys** (2026-10-17, owner: "requiring ssh for runner auth is not great,
  users should be able to fall back to regular api keys"; R-BTN-117): reverses the 2026-10-14
  choice of signatures only, for workers and personal couriers, with the cost stated in the rule;
  owner, administrator, sync, instrument and forge-courier keys stay signed.
- **A leg's output streams over TLS and is never stored** (2026-10-17, owner: "we don't need
  hand-rolled encryption for streaming logs if we use standard wss://"; R-BTN-118): Baton sees
  the frames as it relays them, so R-BTN-33 is amended to relaying, not storing. Rejected:
  end-to-end encryption to the viewer — more machinery than a stream nobody stores needs. Each
  stream has its own object, so the doorbell stays a ring.
- **A leg's prerequisites in one place, answered in one call** (2026-10-17, owner; R-BTN-120):
  the five kinds existed under five names and two scopes; they are now one `requires` per leg,
  stored as the blocks they already were, and `baton why` answers every one. Another ticket may
  be required `at` a station (where it is now) or to have `reached` one (owner: both). Rejected:
  a separate decision field — a person's answer the next leg needs is a person's leg and an
  entry requirement (R-BTN-116, R-BTN-109).
- **Capability types belong to the course file** (2026-10-17, owner; R-BTN-121): a VPN, a
  database, a credential or an authenticated harness is what a course's legs need, so the
  course declares the type and its value pattern, and the runner checks what it declares.
  Chose each course file over the repository's `baton.json` (owner); two courses may define one
  type differently, and the dashboard shows it. Rejected: keeping `ROLES` in docs' vendored
  library — core would keep one deployment's vocabulary.
- **Capability types declared by the arena** (2026-12-15, owner; R-BTN-121): the 2026-10-17
  choice of each course file over `baton.json` is reversed. A name is granted per arena and
  counted per tenant, yet defined per course, so two courses defining it differently needed two
  confirmation prompts to adjudicate (complexity review C4, B-551). The arena declares a type once
  in `.baton/baton.json`; a course may still declare one only as the arena does, until B-641
  refuses course declarations once the shipped bundles and every arena have moved. Still not a
  core vocabulary: the arena, not core, defines the types.
- **One registry of actions; Baton serves MCP** (2026-10-17, owner; R-BTN-129, R-BTN-130):
  the REST API, the CLI, the dashboard and MCP are surfaces of one list, checked by one
  function. The owner chose today's roles and scopes over named permissions, a remote MCP
  endpoint over a local `baton mcp`, and every route in the registry. What MCP may reach is a
  closed allowlist, reads and three narrow writes (review gate round 1), because an open rule let
  a key add owners or loosen limits. Rejected: a local stdio
  server only, which hosted agents cannot reach; giving MCP the owner's own key, which would
  put a person's key in an agent's hands. An MCP key is a narrowed, expiring owner grant
  instead.
- **The CLI is a tree of nouns and verbs; a leg run's output is saved to git** (2026-10-17,
  owner; R-BTN-127, R-BTN-128): `baton leg log` and every other leg command under `baton leg`,
  as `git remote …` groups a remote's. The owner chose to save each run's output now, in the
  repository's transcript repos and never in Baton, and to rename the old commands outright.
  Saving is opt-in per repository (`leg_logs: true`; review gate round 1), because it widens who
  can read a leg's output to the transcript repository's readers. Rejected: aliases for the old
  names (owner: nothing has shipped widely, so the break is cheap); verb-first commands (`baton log <ticket> <leg>`), which scatter one object's
  operations across the top level; storing logs in Baton, which R-BTN-33 forbids and which
  would make Baton hold content.
- **A prerequisite that fails during a leg blocks the leg's edge** (2026-10-17, owner; R-BTN-126):
  "not a new station in the course graph … simply a colored edge". A blocked end spends no
  attempt but is bounded by the owners' `max_blocked` (a legacy end is exempt only when the
  worker's own unavailable reading already lowers the leg for it), and an error that names a prerequisite
  is never retried; a resource that fails for one worker blocks the edge for the fleet only
  when no other worker has a usable instance (review gate round 1). Rejected: a `blocked`
  station in each course — a course would need one per leg, and the ticket's station must be
  where its work is; treating capacity as a retryable error — it spends attempts on something
  no attempt can fix; waiting in the claim — it holds a lease another leg could use (§6.12).
- **Retries per leg, typed by the course, bounded by the owners** (2026-10-17, owner; R-BTN-122):
  Temporal's retry policy, error types and timeouts apply to legs as to activities. A backoff
  is a prerequisite (owner), so a leg waiting for its next attempt is never offered and `baton
  why` says so. Courses declare and type their errors; owners hold the default, the ceiling
  and the floor, because a course file is in git. Rejected: retry policies only per
  repository (today's) — one failing leg spent every leg's attempts; letting the course's
  policy override the owners' — an agent could raise `max_attempts` without bound.
- **A fresh context under the same claim; a planning course instead of a coordinator; urgent
  decisions** (2026-10-17, owner; R-BTN-123 to R-BTN-125), each taken from Gas Town where it fits
  Baton's model: the runner refreshes a session whose context is filling, as Gas Town's Witness
  does, without losing the lease; planning is a course the CLI ships *(a course directory since 2026-10-19, §2p: the CLI ships none)*, not an agent in core;
  severity routes and orders decisions. **Not built:** asking a predecessor session — a course
  leg's feature, to build when a course needs it, on top of the worker saving a leg's session
  (owner). Rejected from Gas Town: a merge queue (the forge's), steps inside a leg (the station
  is Baton's unit of durability), federation (one Baton per team) and agents supervising agents
  (Baton's alarm, leases and fencing).
- **Stopping a leg is the runner's, asked through Cancel** (2026-10-17, owner; R-BTN-119): the
  existing release path is authenticated and logged; a viewer's stream never controls.
- **One tenant per Baton, named by its origin; many tenants later as a router** (2026-10-18,
  owner; R-BTN-135 to R-BTN-138): build for one tenant now so a deployment can later serve
  parties who do not trust each other with no interface changed and no trust promise taken
  back. The origin already binds every credential, so a tenant needs no id on the wire, and
  the router later maps a host to a tenant's object, each a Baton as this spec describes.
  Rejected: a tenant id in every path or a signed header (it changes every route and
  signature now, for nothing the origin does not already give); one shared object with a
  `tenant_id` column (one tenant's load stalls the rest, and every query must remember the
  filter); routing signed requests by a global key directory (a public key is public, so
  global uniqueness lets one tenant squat another's key and reveals where a key is
  registered, P7); sharing provider accounts or scheduling across tenants (federation,
  rejected 2026-10-17). Accepted cost: Baton cannot see a key granted in two tenants; the
  runner refuses one, and the rule is one machine key per tenant.
- **Hardening within a tenant** (2026-10-18, owner, after the security review; R-BTN-139 to
  R-BTN-158). R-BTN-66 stands: whoever can push is a legitimate user, and Baton fortifies
  nothing in git. What changed is that people **without** push, a board post, and one
  repository's key gain nothing more.
  - **Owner decisions, 2026-10-18:**
    - a key granted on several repositories syncs and delivers only where each grant opts in
      — option (a) of three, over refusing outright and over visibility only;
    - a check's verdict is a command's exit status, over keeping the model's verdict with the
      injection risk stated;
    - MCP writes are a hold that only adds and `leg.stop`, over keeping expedite set-only;
    - the local host binds loopback by default, `--bind` overrides it, and TLS is the
      operator's (an nginx proxy, Tailscale serve);
    - on GitLab, Developer (30) can push, over Maintainer (40).
  - **Kept, not relitigated:**
    - 2026-10-16's self-loosening post stays noticed, not stopped: R-BTN-147 and R-BTN-148
      refuse nothing it kept open.
    - The course file still travels with every sync. Refusing machine-key course-file changes
      was rejected, since on a plain server machine keys are the only sync. Loosening is
      listed instead.
    - R-BTN-101's 31-day `measure` stays, since monthly spend needs it. An administrator's
      clear is the remedy.
    - `replay_safe` keeps its default; replay's environment allowlist makes it safe.
  - **Rejected:**
    - signatures on markers or commits, again (R-BTN-46);
    - a per-worker forge identity;
    - Baton fetching git to check ancestry — the runner checks it, and Baton only notices.
- **One primitive per kind of prerequisite** (2026-10-19, owner; R-BTN-132). R-BTN-86's
  whole-parent fan-in was right when it was written (review gate round 1): a ticket block was
  whole-ticket and nothing could bind one leg. R-BTN-120 made per-leg ticket rows, and kept
  `blocked_by` only so no source had to move at once. Kept: the source's authority over which
  dependencies are open (R-BTN-75), now expressed by which `depends_at` entries it posts.
  Rejected: renaming the ticket's `requires` to `capabilities` (a wire rename for every source,
  for a name each reader already sees beside its owner); dropping `waiting_on` (the forge
  effects `review-pr` and CI wait on have no kind, and should not get one in core); translating
  `depends_on` to every leg (it would change in-flight tickets' behaviour, which have only ever
  waited at the start).
- **A leg runs in a worktree at its commit, with Node's resolution** (2026-10-19, owner, §2o,
  R-BTN-133) over: **bundling each leg with esbuild at claim time** — a compiler inside the
  runner, a second resolver whose answers can differ from Node's, and a published CLI that
  needs esbuild at run time; **running legs in the home checkout's working tree** — it may be
  on a feature branch or carry uncommitted edits, which R-BTN-34 and B-33 rule out;
  **scratch files with `NODE_PATH` or a symlinked `node_modules`** — ES module resolution
  ignores `NODE_PATH`, and the home checkout's `node_modules` reflects its working tree, not
  the commit; **a loader such as `tsx`** — a runtime dependency for what Node 22.18 does
  natively; **`--ignore-scripts`** — the commit is already trusted with the worker's rights,
  and native modules need their scripts; **a new tree per claim** — an install per claim,
  where reuse by commit costs one per commit. *(Round 2 on PR 57:)* **installing from the
  repository root** (owner, 2026-10-19: no) — the home tree's commit moves with every push, so a
  site or monorepo would pay a full install per claim and per sync; only the course directory
  and `.baton/` are install roots, cached by lockfile digest; **pnpm and Yarn** — Yarn's
  Plug'n'Play leaves nothing for Node to resolve and pnpm's hard links defeat the read-only
  bits, while npm ships with Node; **raising `min_worker_version` to keep older runners off** —
  rule 9 compares the course version a worker reads from its own checkout, which an older runner
  has once it pulls, so the gate is a built-in `runner:` capability; **trusting a commit Baton
  was posted** — Baton checks a post's parent, not its ancestry, so the runner checks ancestry
  itself on every claim.
- **The tree is read-only after its install** (2026-10-19, §2o): trees are shared by every claim
  at a commit, so a writable tree would let one leg change what a later one runs. Advisory, as
  R-BTN-106's isolation is, and said so.
- **A course is what its source names, and the CLI ships none** (2026-10-19, owner, §2p,
  R-BTN-134) over: **the CLI's registry, with sources held to the CLI's own commit** (B-33) — a
  published CLI is no git checkout and cannot tell its commit, and a course fix needed a CLI
  release; **a stored `@main` or tag** — a name would stop meaning one graph (B-33's reason
  stands; `--source` and init resolve a ref to a commit before writing); **copying the source's
  files into `.baton/` and checking them byte-equal** — two copies of one truth, and a CLI that
  must hold the original to compare; **trusting any fetchable commit** — GitHub serves a fork's
  commits through the parent's URL, hence the reachability check; **keeping `--eject stations`**
  — it was already refused for every sourced course, and owning a course is a copy.
  *(Round 2 on PR 57:)* **sandboxing a source's `sync.mjs`** (a child without the OIDC
  variables, sources installed with `--ignore-scripts`) — the owner chose, 2026-10-19, to trust
  the pin and state its reach plainly, as a pinned action's: a source runs with the sync job's
  full environment, `id-token: write` included; **fetching a commit by its id** — forges differ
  on allowing it, and on GitHub a fork's commit answers; a blobless fetch of the default branch
  is checked instead; **copying `entry.json`'s fields into the home** — they would go stale when
  the source moves, so they are merged at read time; **course directories that import their
  repository** — a sparse tree could not run them and owning a course would not be a copy, so
  shared code is copied in by the source repository's own script.

- **One deployed instance: production, no staging** (2026-11-09, the owner; §2.1, §15,
  R-BTN-56; B-224, B-225). The owner: "A home repo can be associated with one baton server. In
  the case of the baton, fieldhouse and immediately-run/hq home repos that is the production
  baton instance at baton.immediately.run. This leaves the staging instance with no connected
  repos, no data, and no reasonable way to test anything — might as well get rid of it
  entirely." Rejected: keeping `baton-staging` as a smoke target after each deploy (it registers
  no repository, so the smoke runs prove nothing a CI run does not), and gating production on
  staging's health (the gate is the test job). The scenarios run in CI on both hosts; the
  envelope is read from production's own `capacity` log (R-BTN-87); the load test runs on the
  local host (R3-1258). The owner's answer to BATON-UI-V2's Decision 7 ("we don't need staging at
  all") is the same ruling.

- **The leg executor: how a leg runs is the runner host's choice** (2026-11-08 and 2026-11-09,
  the owner; R-BTN-107, R-BTN-114, R-BTN-131; B-184). Rejected: Baton's closed list of modes
  (`process`, `attached`, `session`), which made isolation a Baton concept a single-user setup
  pays for and a factory outgrows; a repository-selected start hook every host obeys, which a push
  could replace at the runner's level (reach 1); repository code (`close`, `handoff`, `rank.mjs`,
  the ticket source) left in the runner's own process; a built-in `runner:session` for check legs
  in place of a name the executor states; and a course-only `agent_command` with the home's value
  read through a window, which would have broken every home that customizes a sourced course's
  command.

**Moved from § Decisions, 2026-11-19.** The simplification of that day
(`docs/review/spec-simplification-review-2026-11-19.mdx`) reduced every Decisions entry to one
line that cites its rules. Each entry below is a Decisions entry as it stood before, in full: its
opening words in bold, then its dates and attribution (from *Lineage moved out of the spec,
2026-11-19*, below), then the rest of its text — the reasoning, the rejected alternatives and
what it loses. Rule ids are as they stood that day. An entry that left Decisions altogether says
so in its last sentence; several entries here may stand behind one line there.

- **Chose Baton as the only lock and the only counter** (2026-11-03, the owner, "I want the spec
  to be very clear that this is not how Baton is meant to be used. And it is merely a legacy to be
  phased out as soon as possible."; R-BTN-193, R-BTN-4, R-BTN-74, R-BTN-131). Its lease decides
  who holds a ticket, its sequences which number is next — and git as the record of the work
  alone, over git as a lock (a status pushed, a refused push as the mutex) or a counter (the next
  free number by a scan): the git-based mechanisms that exist are legacy, kept only until the work
  that retires each lands, and nothing new is built on them (R-BTN-193, R-BTN-4, R-BTN-74,
  R-BTN-131).
- **Chose standard courses that assume no particular deployment and serve the simpler end of
  Baton's range** (2026-10-29; R-BTN-131). With a factory's security and quality-assurance courses
  kept by that factory, over standard courses that carry every factory's guarantees: Baton scales
  from a single user's naive setup to a factory whose threat model shapes its architecture, and
  only the mechanisms are common to both (R-BTN-131).
- **Chose a protected default branch that only a deterministic merge runner and humans update**
  (2026-10-28; R-BTN-180, R-BTN-182, R-BTN-183). With merge criteria in Baton, over a git proxy,
  per-worker forks, or accepting unsigned pushes and verifying signatures: protected branches are
  what engineers already reason with and every forge has one, and the merge decision belongs in
  deterministic code (R-BTN-180, R-BTN-182, R-BTN-183).
- **Chose to keep Baton cooperative on one trusted machine and leave enforcement to the
  deployment** (2026-10-28; R-BTN-180). Over requiring a merge runner, proxy or sandbox
  everywhere: Baton must stay usable for a small project run locally (R-BTN-180).
- **Chose that courses and leg logic change outside Baton for now** (2026-10-28; R-BTN-184). By a
  human's push or merge, and that tickets are created through courses and land only with a human
  approval, over letting the merge runner land either alone (R-BTN-184).
- **Chose human-only credentials for every human gate** (2026-10-27; R-BTN-185; 2026-11-01, the
  owner, "Only protected-signed"; R-BTN-189). Over gates that accept the owner's account: an
  owner's agent sessions hold that account (R-BTN-185). Chose that `human-gates` is claimed only
  where `human_key` is `hardware`, so `protected` does not claim it and `protected-hardware` holds
  it, over a guarantee that holds by definition over the policy while a human-only key sits where
  an agent can use it (R-BTN-189). Reversed by the owner on 2026-11-24 and 2026-11-26: two human
  gates, `human-gates` resting on custody and claimed by `protected`, and `human-gates-hardware`
  on a verified key (this file's changelog, 2026-11-26).
- **Chose to require of a human-only key only that it is used for nothing else and kept where no
  agent session can use it** (2026-10-29; R-BTN-185). Leaving hardware backing, PIN and touch,
  attestation and the derived code to a deployment's `human_key: hardware` policy, over requiring
  hardware keys of every Baton user (R-BTN-185).
- **Chose authority by credential, not channel** (2026-10-27; 2026-11-01, the owner, "Tighten, and
  undo own"; R-BTN-186). Over MCP's closed list, keeping credential management and the protected
  settings out of every delegated key; a delegated key may tighten and undo its own tightenings,
  never loosen another's (R-BTN-186).
- **Chose to let a claim's branch append its leg's progress to its own ticket's `## Status`
  section without a human approval** (2026-10-28; R-BTN-184). Over routing every ticket-file
  change through one: the ticket file is the right place for a leg's record, and append-only to
  one known path is checkable at merge, as one-line plain-text entries (R-BTN-184).
- **Chose attestations, typed facts a trusted writer makes (a human-only key, an owner key, a
  trusted service, or Baton from events it verified) as a kind of leg prerequisite** (2026-10-28;
  R-BTN-181; 2026-11-01, the owner, B-165's review default and "Out of scope"; R-BTN-181). Over
  approvals specific to merging or facts read from git, where any pusher can write a verdict or a
  person leg's answer: merging, branch deletion and sensitive API calls all need trusted state,
  and a go or no-go is not enough (R-BTN-181). Chose an attestation bound by its subject and
  authenticated by the request that posted it, over a use-once consumption and a signature of its
  own: an approval names its blobs at a commit, and nothing outside Baton verifies it (R-BTN-181).
- **Chose continuity — one unbroken chain of attested commit ranges, a foreign commit resetting
  the branch — as the whole of authorship** (2026-10-28 and -29; 2026-11-01, the owner, "Remove
  until designed"; R-BTN-183). And removed signed authorship until a host-side signer is designed:
  a runner's own key would sign whatever a hostile leg on its host wrote (R-BTN-183).
- **Chose to state each guarantee separately and let the repository choose** (2026-10-29; §12.8).
  Over one guarantee every user must meet (§12.8); each is a condition over the policy, not a
  mode.
- **Chose a grant's role (`runner`, `trusted-runner`) and a domain label as the whole of a grant's
  trust** (2026-10-28 and -29; 2026-11-01, the owner, B-165's review default; R-BTN-180,
  R-BTN-183). Independence by domain label, over a trust level separate from the role, one grant
  per domain, a model family and a separate-domain guarantee: labels Baton cannot verify earn no
  knob of their own (R-BTN-180, R-BTN-183).
- **Chose two forge identities, a human-only identity that administers protected repositories and
  an everyday one for the owner's agent sessions with no administrative role** (2026-10-28;
  R-BTN-180, R-BTN-185). Over gates on one account the sessions hold (R-BTN-180, R-BTN-185).
- **Chose to state that a compromised runner whose change persuades both reviewers' models lands
  it** (2026-10-28; R-BTN-183; 2026-10-31 and 2026-11-01, the owner; R-BTN-189). Over claiming
  review as a security gate (R-BTN-183). Chose `independent-review` to require two reviews from
  distinct domains and nothing about model families: a factory may judge one stronger model
  writing and reviewing the better trade, a hostile model being outside its threat model
  (R-BTN-189).
- **Chose to gate only the loosening of a limit behind a human, leaving holds and bars open to
  every owner credential** (2026-10-28; R-BTN-186). MCP included, over gating both directions: the
  brake must stay easy (R-BTN-186).
- **Chose trusted runners, holding the only credential able to perform a sensitive leg's action
  and re-checking its attestations against Baton's record when they act** (2026-10-28; R-BTN-182;
  2026-11-01, the owner, "Out of scope"; R-BTN-182, R-BTN-189). Over gates in Baton alone: a gate
  stops a claim, not a runner holding a credential (R-BTN-182). Chose that a trusted runner trusts
  Baton — no pinned keys, no policy hash, no signed read — since a compromised Baton is out of
  scope (R-BTN-182, R-BTN-189).
- **Chose that ticket `tier` is not a protected input, on the precondition that no runner above
  the VM level serves a repository runners below it push** (2026-10-27; R-BTN-184: a ticket's
  frontmatter is a ticket change, never a control path). The decision reopens if that precondition
  fails (R-BTN-184: a ticket's frontmatter is a ticket change, never a control path).
- **Chose provenance alone for B-126** (2026-11-13, the owner, applying the 2026-11-01 ruling
  "Remove it"; R-BTN-194, R-BTN-66). Each ticket served with who last pushed its body — over the
  `control-changed` notice it was filed with (a notice when a non-owner's push changes a control
  input, with recorded owner forge identities and owner-added control paths): under `cooperative`
  Baton carries no foreign-write notice (R-BTN-194, R-BTN-66).
- **Chose to verify no commit signature anywhere** (2026-11-19, the owner; R-BTN-66, R-BTN-133,
  R-BTN-194, R-BTN-107). Who may land a path is the policy's, enforced by the forge and the
  deployment, and who wrote one is the forge's pusher record — over owner-signed control inputs, a
  signed brief mark and a `home-signed` executor source, a brief being the owner's only where the
  pusher record, judged when it was made, names the human identity: with no leg holding a forge
  credential, the signature guarded only a session on a human's credential, which is break-glass
  (R-BTN-66, R-BTN-133, R-BTN-194, R-BTN-107).
- **Chose to make a break-glass change visible, as an `out-of-course` finding on a control-path
  push whose head neither a trusted leg's end nor a ticket's merge by hand names** (2026-11-19,
  the owner; §12.9). And to refuse nothing, over a gate an incident would have to defeat; and to
  carry it only where the policy protects control paths (§12.9).
- **Chose two policy knobs, `repos.unlisted` and `executor.builtin`** (2026-11-19, the owner;
  R-BTN-140, R-BTN-107, R-BTN-188). Over one rule for every repository: a `cooperative` home that
  lists no code repository keeps resolving `repos:` by name, and runs `builtin`; a `protected` one
  reaches only its list and refuses `builtin`, sidecars with it; neither is a guarantee's
  condition, so no stored floor breaks when they arrive (R-BTN-140, R-BTN-107, R-BTN-188).
- **Chose to run checks only on the repository's own branches** (2026-10-20; R-BTN-114). Over a
  sandbox for forks' code: a leg's logic cannot be both generally useful and safely sandboxed
  (R-BTN-114).
- **Chose to answer a `baton.*` condition only through Baton's own authenticated surfaces (`baton
  ticket resolve`, an owner's or administrator's dashboard session; never a delegated key)**
  (2026-11-01, the owner, "No ticket file"; 2026-10-20, revised the same day; R-BTN-163,
  R-BTN-63). A delivery runner reading Baton's own list and sending the resolve link with no
  handler ticket, outbox entry or withdrawal, over an owner-signed commit the agent-changeable
  sync would have to verify; and Baton's own traversal record over the posted path for every
  count; so that agents rewriting git can neither clear a hold nor buy runs (R-BTN-163, R-BTN-63).
- **Chose no core default timers per tier** (2026-10-20; R-BTN-167). Timers are the course's, and
  `baton.stalled` already flags a leg nobody takes (R-BTN-167).
- **Chose to leave reviewer-independence seats and tags as cooperative checks** (2026-10-20;
  R-BTN-60, R-BTN-66). Without Baton recording reviewer seats or verifying a session's model,
  unless misuse is seen (R-BTN-60, R-BTN-66).
- **Chose a Cloudflare Durable Object** (2026-10-13; §2). Over SQLite on a home server: cloud
  sessions cannot reach a home network without exposing it, and one machine is a single point of
  failure (§2).
- **Chose the ticket source as the home of every ticket's content and closure** (2026-11-19, the
  owner, "yes"; R-BTN-74; 2026-10-13, 2026-10-15; reversed for course history 2026-10-26 and
  2026-10-31, the owner; R-BTN-33, R-BTN-35, R-BTN-39). Git by default, an issue tracker where the
  repository's source reads one (R-BTN-74) — git as the home of the work's evidence, and Baton as
  the one authority on the lease, each ticket's course history and position, attestations and
  owner state, over git as the only source of truth: a push must not be able to rewrite where a
  ticket is or how it got there (R-BTN-33, R-BTN-35, R-BTN-39).
- **Chose a ticket that is a course of legs and can suspend at a station** (2026-10-14,
  2026-10-31; R-BTN-39). Over one lease for its whole life: legs need provider capacity at
  different times; Baton records each leg's progress, and git and the PRs hold its evidence
  (R-BTN-39).
- **Chose legs stateless at their boundaries (the branch, reviews, threads and a hand-off
  comment)** (2026-10-14; R-BTN-44). Over a lease per leg with affinity: any session can run any
  leg (R-BTN-44).
- **Chose commit ancestry and Baton's own observation numbers** (2026-10-13; R-BTN-10, R-BTN-62).
  Over commit timestamps to order snapshots: commit times are each pusher's clock (R-BTN-10,
  R-BTN-62).
- **Chose to log every disagreement with git, both values, and to adopt git's value** (2026-10-15,
  2026-10-31, 2026-11-01, 2026-11-03; R-BTN-85, R-BTN-39). What Baton owns is never in a
  discrepancy, since git never writes a position and an arrival Baton does not apply is recorded
  on the ticket and raises nothing — except the git-lock `status:`, whose `available` over a
  ticket placed past its start is B-129's `position-disagrees`, logged with nothing adopted
  (R-BTN-85, R-BTN-39).
- **Chose a mirror that records a claim's status and time without the holder** (2026-10-13;
  R-BTN-36). (R-BTN-36). *Removed from § Decisions: legacy: the mirror goes with its code
  (R-BTN-193); R-BTN-36 states what it records.*
- **Chose no git fallback after cutover** (2026-10-13; R-BTN-18). Two lock servers allow two
  holders (R-BTN-18). *Removed from § Decisions: adoption is over (the owner, 2026-11-19, ruling
  4); R-BTN-18 states it.*
- **Chose a minimal core that acts only on its own vocabulary** (2026-10-14; R-BTN-50). Over
  course posted data, with course logic in each home repository, over core interpreting courses: a
  new course must not need a Baton deploy (R-BTN-50).
- **Chose Baton as an advisor that gates only correctness and the owner's explicit say (the lease,
  readiness, holds and prerequisites, grants, capabilities and tier, barred tags, course version,
  person legs, `no_chain_from`)** (2026-10-14; R-BTN-45; amended 2026-11-02, B-166 part 4: a
  provider's capacity stays advice, and exclusive use of a capability is a gate, R-BTN-178). Over
  Baton as gatekeeper of capacity (R-BTN-45, R-BTN-178).
- **Chose that Baton runs no repository code and runners rank (`rank.mjs`, from the fleet and
  instance views)** (2026-10-16; R-BTN-98). Over hooks sandboxed in Baton or hosted: a strict
  sandbox was useless and still an attack surface; runners ranking with different code is
  accepted, since it is all advice (R-BTN-98).
- **Chose provider usage, forecasts and model advice as course logic** (2026-10-14, 2026-10-16;
  R-BTN-60, R-BTN-100, R-BTN-101; amended 2026-11-02, B-166 part 4: a claim's billing counts went
  with bills, a claim's reports carrying what it spends). With only measured readings and the
  claims' own reports shared, over core forecasts or reservations of future capacity: estimates
  are unverifiable and agents would learn to report low; a seat a running leg holds now is not a
  forecast (R-BTN-178) (R-BTN-60, R-BTN-100, R-BTN-101).
- **Chose cooperative gates over signed commits, a required lease check or per-runner forge
  identities** (2026-10-14, reaffirmed 2026-10-18; the detection of foreign markers that backed
  them was dropped 2026-11-01, R-BTN-46, R-BTN-66). Baton does not fortify git's security model,
  and whoever can push is a legitimate user (R-BTN-46, R-BTN-66).
- **Chose to keep what agents must not change** (2026-10-14; R-BTN-66, R-BTN-67). Owner bars,
  required bars, tiers, retry bounds, transcript repositories — as Baton settings set by owner and
  administrator keys, over an owner-only file in git: an agent can write the PR and run the review
  (R-BTN-66, R-BTN-67).
- **Chose one validated `course.json` per course, a closed graph Baton validates but never
  interprets** (2026-10-14; R-BTN-69, R-BTN-70). With advances checked as edges, over vouches,
  guards or YAML. Deadlines, expiries and completion tables are not guards: they read Baton's own
  clock and child stations, not git (R-BTN-69, R-BTN-70).
- **Chose a runner that runs one script per leg in a worktree at the claim's commit** (2026-10-14,
  2026-10-19; R-BTN-72, R-BTN-133). With the graph as the course logic, over one per-course runner
  module (R-BTN-72, R-BTN-133).
- **Chose one runner per checkout serving every course it declares** (2026-10-22; B-103,
  R-BTN-72). Its heartbeat carries them all, the claim answer's `course_id` chooses what it loads
  — its claims each running one leg at a time, over one runner and one clone per course
  (R-BTN-72).
- **Chose a leg that names the station it reached and the leg it queues** (2026-10-15, 2026-10-31;
  R-BTN-81, R-BTN-83). Recorded by Baton after its evidence is pushed, over inferring the next leg
  (R-BTN-81, R-BTN-83).
- **Chose validation against both a schema and its base, with a conservative static refinement
  check** (2026-10-17; R-BTN-108). Over full JSON Schema: refinement would be undecidable
  (R-BTN-108).
- **Chose a course pinned to a source commit reachable from its default branch** (2026-10-19;
  R-BTN-134). Read from one directory, with `sync.mjs` trusted as a pinned action is, over a CLI
  registry, moving refs, copies checked byte-equal or a sandboxed `sync.mjs`; the CLI ships no
  course (R-BTN-134).
- **Chose a read-only worktree per commit, installed with npm from the course directory or
  `.baton/` and cached by lockfile digest** (2026-10-19; R-BTN-133). The runner checking ancestry
  itself, over bundling, the home working tree or loaders (R-BTN-133).
- **Chose planning as an ordinary course (`epic`)** (2026-10-17; R-BTN-124). Over a coordinator
  agent in core, and no merge queue, steps inside a leg, federation or agents supervising agents
  (R-BTN-124).
- **Chose child tickets as the only parallelism** (2026-10-15, 2026-10-20; R-BTN-4, R-BTN-86,
  R-BTN-165). Over several positions in one ticket (BPMN tokens, an OR-join): one holder, the
  fence and git-first records depend on one position (R-BTN-4, R-BTN-86, R-BTN-165).
- **Chose one active claim per ticket, and per runner up to the lower of its declared
  `concurrency` and its grant's `max_claims`** (2026-11-08 and 2026-11-17, the owner: "I don't
  want lanes"; R-BTN-4, R-BTN-58, R-BTN-72). Each claim in a clone of its own under the runner's
  one lease, over one claim per runner and over lanes (several runner identities inside one
  process), so a waiting leg holds only its own claim and one runner per host owns the host's
  queue, resources and sandboxes (R-BTN-4, R-BTN-58, R-BTN-72).
- **Chose a runner-declared lease timeout, clamped to 15 minutes – 24 hours** (2026-10-13;
  R-BTN-9). Over a per-claim duration (R-BTN-9).
- **Chose a closed world: a ticket is claimable only after a post names it** (2026-11-01, the
  owner, B-165's review default; R-BTN-5, R-BTN-73, R-BTN-105). Which the forge's notification or
  a runner's poll makes about a minute away, over open-world claims settled by a later post
  (R-BTN-5, R-BTN-73, R-BTN-105).
- **Chose one way to ask a person** (2026-11-01, the owner, "One primitive"; R-BTN-116, R-BTN-161,
  R-BTN-169). A person's leg, answered by a `std:decision@1`, its question posted by the ticket
  source, its expiry a field of the leg — over posted decisions as a block kind, `hitl.decision`,
  light questions and choice stations (R-BTN-116, R-BTN-161, R-BTN-169).
- **Chose a blocked edge (`released:blocked`, no attempt spent, bounded by `max_blocked`, blocked
  once every usable instance is `unavailable`)** (2026-10-17; R-BTN-126; amended 2026-11-02, B-166
  part 4: every runner granted on a repository has the same usable instances, so the block is the
  same for each). Over a `blocked` station or treating capacity as an error (R-BTN-126).
- **Chose a leg's capability block as a request the runner confirms with that capability's own
  check** (2026-11-15, the owner; R-BTN-126, R-BTN-121, R-BTN-76). Run outside the leg, and a
  resource reading only from a runner check bound to the account, short-lived and countered by any
  passing runner over another runner's reading but never over an administrator's or instrument's,
  over trusting the leg's report under any executor or confirming it through a bound condition's
  handler course (R-BTN-126, R-BTN-121, R-BTN-76).
- **Chose `not_before` written to git, with schedules in leg scripts and recurring jobs as series
  of child tickets** (2026-10-15, 2026-10-20; R-BTN-89, R-BTN-167). Durations Baton measures on
  its own clock are timers, never a schedule (R-BTN-89, R-BTN-167).
- **Chose, under `cooperative`, to call what Baton owns** (2026-11-01, the owner, "Remove it";
  R-BTN-39, R-BTN-46, R-BTN-66). Positions, course history, holds, bars, run counts — a
  coordination record, and to carry no mechanism whose only purpose is to catch a pusher going
  round it: no position discrepancy on Needs you, no implied-station comparison, no held snapshots
  that tighten, no loosening notice on a machine-key post, no marker attestations or foreign-write
  notice. Under `protected` the same state is a boundary, enforced by the forge and the trusted
  runners (R-BTN-39, R-BTN-46, R-BTN-66).
- **Chose to list B-129's `position-disagrees` only on the dashboard's Sync screen** (2026-11-03,
  the owner, "Keep your Decision"; R-BTN-85, R-BTN-39; 2026-11-03, the owner, "Accept the extra
  entries"; R-BTN-85; 2026-11-03, the owner, "Write narrow exceptions"). (§11.4) over listing it
  under Needs you as the ticket asked: position discrepancies stay off Needs you (R-BTN-85,
  R-BTN-39). Chose to let that discrepancy fire on every posted `available` past the start, a
  release that kept its PRs included, over telling the two apart by a field the ticket source
  posts for core or by core reading `prs` (R-BTN-50, R-BTN-33): the extra entries are a dashboard
  list that adopts nothing, and they end when R3-1266 moves the claim onto Baton (R-BTN-85). Chose
  two narrow exceptions to core reading nothing opaque, each written in its rule, over posting the
  git-lock status as a filter field and serving resume records whole for the CLI to prune:
  `display.status` for `position-disagrees` beside `display.project` (R-BTN-33; R-BTN-200 reads it
  too), and a resume record's `branches` and `prs` for the history read (R-BTN-50, R-BTN-24).
- **Chose to prune a purged ticket's claims, legs and activities with R-BTN-149's retention**
  (2026-11-15; R-BTN-149, B-238; 2026-11-15; B-236). Each claim once nothing else names it and it
  is not held, over keeping every claim forever: an open ticket still reads its own (R-BTN-24,
  R-BTN-106), and a table that only grows makes every read over it grow too — production has
  passed the platform's daily read limit (R-BTN-149). Chose to test a live runner as `last_seen_at + lease_timeout_ms > now`, R-BTN-9's lease rearranged, so the live set is a range of one index
  and never a read of every session R-BTN-3 keeps.
- **Chose a ticket source made of a reader and an optional writer** (2026-11-18, the owner's
  proposal; R-BTN-74; 2026-11-19, the owner, "b"; R-BTN-200, R-BTN-171). `file`, `withdraw`,
  `show`, `note`, each declared — over one module whose exports mix both directions, so each store
  says what it can write and an organization that plans in its own tracker adopts Baton without
  moving its tickets (R-BTN-74). Chose to keep the store showing Baton's position — a
  `source-show` on each move and on each drift, at most one in flight, with one note at the first
  drift — over leaving a status a person set until the next move, or letting a status set in the
  store steer: it refreshes a view, catches no pusher, moves nothing and stays off Needs you
  (R-BTN-200, R-BTN-171).
- **Chose conditions that the repository binds to handler courses (Common Lisp conditions, BPMN
  escalations)** (2026-10-20; R-BTN-160, R-BTN-161, R-BTN-163). Over delivery policy in core or
  handler ids in each course: how a person is reached differs per project, and standard courses
  must not be forked to change it (R-BTN-160, R-BTN-161, R-BTN-163).
- **Chose bindings held in git with no owner setting** (2026-10-20; R-BTN-161). A person's answer
  is already anyone's who can push (R-BTN-161).
- **Chose to refuse a post that does not descend from the head (`head-moved`) and to adopt a
  rewritten default branch only by an administrator's forced Resync** (2026-11-01, the owner,
  B-165's review default; R-BTN-11, R-BTN-147). Over held snapshots accepted after 24 hours or by
  acceptance (R-BTN-11, R-BTN-147).
- **Chose a course's ordinary `cancel` leg, queued by Baton when a ticket is cancelled**
  (2026-11-01, the owner, B-165's review default; R-BTN-168). Over compensation legs run in
  reverse path order by a built-in leg: every shipped course had one compensation (R-BTN-168).
- **Chose retries as the built-in default handler of `error`** (2026-10-20; R-BTN-122). Over a
  retry course — failures Baton detects have no runner present to run course code (R-BTN-122).
- **Chose per-leg retry policies, typed by the course as `interrupt` conditions and bounded by the
  owners' default** (2026-10-17; R-BTN-122). Ceiling and floor, with a backoff as a prerequisite,
  over per-repository policies (R-BTN-122).
- **Chose an outbox for git writes, check runs and ticket-store writes** (2026-10-20; R-BTN-171;
  2026-11-01, the owner, "Out of scope" and "Drop it"; R-BTN-94, R-BTN-171, §12.7). Delivered by
  runners that hold the credential, over giving Baton a git credential or the check App's key: the
  merge check must be a gate Baton cannot satisfy, and a runner that writes git is already trusted
  with the repository (R-BTN-171). Chose, on putting a compromised Baton out of scope, that Baton
  holds the GitHub App key and the forge trigger tokens and dispatches workflows itself, over a
  dispatch courier, signed entries and a published signing key: Baton already decides which commit
  every runner runs (R-BTN-94, R-BTN-171, §12.7).
- **Chose one outbox for git writes, check runs and ticket-store writes** (2026-10-30; 2026-11-01,
  the owner, "Couriers into runners"; R-BTN-171, R-BTN-115). Delivered by runners the policy's
  `outbox` admits by role, over a courier key role of its own and over a `baton.write` leg runners
  claim beside a separate notice queue: both kinds are an effect Baton holds no credential for,
  claimed under a lease, applied once by its id and confirmed by reading it back, and what differs
  (order, who may deliver, the late window) is a column of the kind (R-BTN-171, R-BTN-115).
- **Chose readings as attestations about a resource instance, with gate or advice the
  requirement's choice** (2026-10-30; R-BTN-181, R-BTN-76). Over readings that only advise and
  attestations that only gate: a leg may need a provider's funds as surely as a review (R-BTN-181,
  R-BTN-76).
- **Chose two resource scopes, `service` and `account`, every runner granted on a repository
  having the same usable instances** (2026-11-01, the owner, B-165's review default; R-BTN-76).
  Over `runner` and `host` scopes, a runner's declared `uses` and `refused_uses`, an
  administrator's reading that overrode the instruments' for 7 days, and `atoms_from`: what one
  runner can reach is its own business, declared as a capability or suspended on (R-BTN-40), and
  an administrator's reading is one more instrument's (R-BTN-76). What it loses: a block for one
  runner alone, and an administrator pinning an instance's state against its instruments.
- **Chose readings authenticated by the request that posts them, like every other attestation**
  (2026-11-01, the owner, B-165's review default; R-BTN-76, R-BTN-181, R-BTN-188). Over an SSHSIG
  of their own (`baton-reading@1`) and the `readings` knob's `signed`: nothing outside Baton
  verifies a signature (§12.8), and the writers a trusted leg's readings admit — instruments,
  administrators, named `service:` keys — are named credentials whose request authenticates them
  (R-BTN-76, R-BTN-181, R-BTN-188). What it loses: a policy counting a reading toward a gate only
  when posted with an SSH key rather than an API key — an administrator's API-key reading now
  counts toward a trusted leg's requirement.
- **Chose one versioned policy document per repository, whose knobs presets fill** (2026-10-30;
  R-BTN-188). Over landing modes Baton hard-codes: `cooperative` and `protected` are two points in
  a wider space, a repository may want a runner to commit to main and yet keep a human gate on its
  merges, and a deployment such as Fieldhouse needs to state exactly what it relies on
  (R-BTN-188).
- **Chose guarantees as named conditions** (2026-10-30; 2026-11-01, the owner, B-165's review
  default; R-BTN-189). Over the policy, with the policy's own `floors` list Baton enforces and a
  plain read, over a deployment checking settings itself and over named floors with their own
  approver: the policy is the interface through which Baton enforces a deployment's guarantees, a
  deployment defines its own guarantees in its own specification, and one approver list for one
  document is enough (R-BTN-189).
- **Chose whose attestations count, and the merge criteria, as policy** (2026-10-30; R-BTN-181,
  R-BTN-188). Over course files: once `paths.control` is a knob, a course file is only as
  protected as the policy makes it. Other trusted legs' requirements stay in course files,
  re-validated against the policy at every course change (R-BTN-181, R-BTN-188).
- **Chose a separate protection checker, a trusted runner that merges nothing and runs as no
  workflow** (2026-10-30; R-BTN-180). Over the merge runner holding the credential that reads
  GitHub's `bypass_actors`, which can also rewrite rulesets (R-BTN-180).
- **Chose to leave `refs/baton/*` outside every guarantee on GitHub** (2026-10-30; R-BTN-180).
  Whose rulesets cover only branches and tags, and to read nothing from it that a trusted leg acts
  on (R-BTN-180).
- **Chose a `plain-git` preset, the `cooperative` values without what needs a forge (no CI
  identity, no forge checks) and a new `git` repository's default** (2026-10-31, the owner;
  R-BTN-188). With the protected presets adapting the same two values on a `git` repository
  (R-BTN-188).
- **Chose the forge's PR conversation for leg state wherever there is a forge** (2026-10-31, the
  owner; 2026-11-01, B-165's review default; R-BTN-190). And the side branch where there is none,
  decided by the repository's `forge` and by no knob, over a side branch everywhere or an owner's
  choice: on a forge the conversation is where reviewers and humans already look (R-BTN-190).
- **Chose a per-ticket leg-state branch, never merged, for state one leg hands the next where
  there is no forge** (2026-10-31, the owner; R-BTN-190). Over files on the work branch deleted or
  stripped before the squash: on the work branch, telling leg-state commits from work needs a
  trusted verifier at every step, and review commits move the attested head; a side branch keeps
  the work branch free of it and works on plain git. Counted reviews read none of it (R-BTN-190).
- **Chose approver lists in the policy itself (`owner`, `human`, `key:<fingerprint>`)**
  (2026-10-31, the owner; R-BTN-188). Authorised by the list in force before a change, over a
  fixed choice of approver class, so a repository can name exactly who may change it (R-BTN-188).
- **Chose one approver list for every policy change, `approvers.policy`** (2026-10-31, the owner;
  R-BTN-188). Over classifying each change as a tightening or a loosening: who may change the
  policy is simpler to state and to audit than an order on every knob, and floors still refuse any
  change that breaks a guarantee they name (R-BTN-188).
- **Chose that Baton stops a repository whose floored guarantee breaks** (2026-10-31, the owner;
  R-BTN-189). Refusing claims and releasing running ones, over runners that refuse to claim when
  told a guarantee is broken: an ordinary runner shares its sandbox with the code it builds and
  cannot be trusted to keep a guarantee it promises (R-BTN-189).
- **Chose guarantees that include the guarantees they rest on (`tickets-approved` includes
  `no-runner-lands`)** (2026-10-30; R-BTN-189). Over guarantees computed from their own knobs,
  after the first adversarial review of the policy (R-BTN-189).
- **Chose to keep deployment duties Baton cannot observe (review legs run no branch code, a domain
  reset after branch code, where keys live) out of the policy and out of Baton's guarantees**
  (2026-10-30; §12.8). They are the deployment's to state and enforce (§12.8).
- **Chose three sources of a queued leg (`holder`, `baton`, `owner`)** (2026-11-01, the owner,
  B-165's review default; R-BTN-83, R-BTN-122, R-BTN-167, R-BTN-90). A retry policy of
  `max_attempts`, `backoff_s` and `exhausted` under one owners' ceiling and floor, and two clocks
  on a leg (`deadline_s`, `stalled_s`) with a person leg's `expires`, over eleven `next_source`
  kinds, nineteen retry and timer numbers and the owner's `extend_to` and `cancel_at` (R-BTN-83,
  R-BTN-122, R-BTN-167, R-BTN-90).
- **Chose a state version every write moves, liveness excepted, and a per-runner in-memory memo of
  "nothing eligible" until it moves or a clock deadline passes** (2026-11-15; R-BTN-196, B-237).
  Over a cheaper candidate query alone: idle runners beating every 2 minutes each read ~6k rows a
  beat and took the free tier's 5,000,000 `rows_read` a day in production; the memo is lost with
  the object, and is never an answer computing would not give (R-BTN-196).
- **Chose one executor seam — every leg and every call into repository code through a versioned
  module whose code the runner's host picks (`builtin`, `home`, `pinned`), Baton recording its
  source, digest and `provides` and matching only names — over a closed list of isolation modes in
  the spec** (2026-11-08, the owner; R-BTN-107). Baton prescribing placement, or a
  repository-selected hook a host did not opt into; cloud sessions and attached sessions are
  executors Baton ships, still never a child holding a scoped claim token (R-BTN-107).
- **Chose a check leg's withheld credentials as the capability `checks:withheld-credentials`**
  (2026-11-09, the owner; R-BTN-114, R-BTN-121, R-BTN-107). Of a type declared `"from":
  "executor"` that only an executor's `provides` can declare, over the retired built-in
  `runner:session` or a name a grant or `runner.json` could declare, so a `builtin` runner never
  runs a check leg (R-BTN-114, R-BTN-121, R-BTN-107).
- **Chose a leg's agent command as the first present of the home's per-leg `.baton/baton.json`
  setting** (2026-11-09, the owner; R-BTN-131). The course file's per-leg `agent_command`, the
  home's top-level `agent_command` (a permanent default) and the `--harness` fill, over a
  course-only field with the home's value read through a window (R-BTN-131).
- **Chose a noun-verb CLI renamed outright** (2026-10-17; R-BTN-127; 2026-11-02, B-166 part 3,
  B-157). Over aliases (R-BTN-127); and one tree holding every command the specification names,
  with help generated from the registry's command table, over commands defined where each rule
  happens to name them.
- **Chose writing each leg run's output as create-only chunks to an owners' bucket (`s3:`, `gs:`)
  or local directory** (2026-10-21, owner; R-BTN-128). Read there with the reader's own
  credentials and Baton keeping only the directory, over a git transcript repository,
  Baton-presigned URLs or Baton-minted credentials, vendor-specific append objects, and relaying
  output through Baton (R-BTN-128).
- **Chose one action registry from which REST, the CLI, the dashboard and a remote MCP endpoint
  derive** (2026-10-17, 2026-10-18; R-BTN-129, R-BTN-130, R-BTN-154; 2026-11-01, the owner,
  "Tighten, and undo own"; 2026-11-02, B-166 part 3). MCP reaching reads, `ticket.hold` (add only)
  and `leg.stop` through a narrowed, expiring owner grant (R-BTN-129, R-BTN-130, R-BTN-154); then,
  the closed list retired, an MCP key as a delegated key reaching what R-BTN-186 admits, marked
  per action in the registry.
- **Chose check courses whose verdict is a command's exit status** (2026-10-17, 2026-10-18;
  2026-11-01, the owner, "Forge checks suffice"; R-BTN-114, R-BTN-153, R-BTN-183). Posted under a
  dedicated check App by a runner holding its key, over a work key reporting its own check; and
  the forge's own check runs from the protected default branch as enough for `merge.checks:
  required`, a `std:checks@1` from a named check-runner being optional (R-BTN-114, R-BTN-153,
  R-BTN-183).
- **Chose either an SSH key (signatures) or an API key (a bearer) for every administrator**
  (2026-10-19; R-BTN-13, R-BTN-159). Owner and runner, the holder making the trade, over one kind
  per role (R-BTN-13, R-BTN-159).
- **Chose owner dashboard sessions with a role of their own (`owner-session`)** (owner decision,
  2026-10-20; R-BTN-155, R-BTN-129; 2026-11-02, B-166 part 3, the review's default under B-165).
  Scoped to the repositories the minting owner key still owns and dying with that role, sign-in
  codes bound per role and confirmations by the minting key, over an administrator-only dashboard
  or a session acting as an administrator (R-BTN-155, R-BTN-129); then one `session` principal
  carrying its key's role in place of `dashboard` and `owner-session`, the role check living in
  `authorize` where it already was.
- **Chose to keep a ticket's holds, cancel, attempts and backoff when it leaves the board and
  restore them if its id returns** (owner decision, 2026-10-20; R-BTN-12). Accepting that a ticket
  re-filed under a new id carries no hold, which owners see as the old id's closed row with its
  hold (R-BTN-12).
- **Chose one machine key that may work, sync and report readings** (2026-10-16, 2026-10-18;
  R-BTN-102, R-BTN-146). A key granted on several repositories syncing only where each grant opts
  in, over one role per machine key (R-BTN-102, R-BTN-146).
- **Chose a merge's `pull_request` delivery to dispatch its repository's own sync** (2026-10-24;
  R-BTN-73, B-89). And the alarm to dispatch one when the webhook path's last send is 10 minutes
  stale, over GitHub's `schedule` alone: three hours of a `*/15` cron ran nothing, and 14 runs in
  51 hours is not a backstop (R-BTN-73).
- **Chose GitLab Developer (30) as the role that can push** (2026-10-18; R-BTN-139; 2026-11-01,
  B-163; R-BTN-139, R-BTN-192). (R-BTN-139). Chose `pusher` as the one word for a forge author
  whose words count, `trusted` being kept for the runner role, over one word for six senses
  (R-BTN-139, R-BTN-192).
- **Chose a Quint model checked on the author's machine and against every scenario's trace**
  (2026-10-14, 2026-10-20; R-BTN-68). Per PR by `model:pr` and weekly by `model:full`, over hosted
  CI or tests alone (R-BTN-68).
- **Chose capabilities matched by name** (2026-11-01, the owner, "Nothing; move it out", B-162;
  R-BTN-174, R-BTN-98). A runner deciding for itself what the keys and tools it holds amount to,
  the course choosing which model and key a leg uses in `rank.mjs` and its instructions — over a
  capability ontology and route choices evaluated in core: the core is small and knows no course
  (values 3), and every capability already rests on the runner's own statement (R-BTN-174,
  R-BTN-98).
- **Chose a capacity on a capability, its seats stored when a leg starts for the claims whose
  leg's rule-4 set requires it and refused past capacity by rule 11** (2026-11-01, the owner,
  B-165's review default; R-BTN-178, R-BTN-121). Over seats on resource instances billed by the
  runner and a `host` resource scope: a thing a leg uses one client at a time is already a
  capability the runners that reach it declare, and one machine's singleton is a lock in the
  runner's configuration (R-BTN-178, R-BTN-121). What it loses is a runner billing several seats,
  or a chosen instance, per leg.
- **Chose, of the owner settings the whole-spec review called constants** (2026-11-01, the owner,
  B-165's review default; R-BTN-66). To drop three — `required_independence` (a course file's
  `no_chain_from` says the same, as protected as the course — a `domains.per_run` listing now
  relaxes it across claims, R-BTN-106), `trigger_workflows` (the forge dispatches only a
  default-branch workflow that declares a manual dispatch with the trigger's `tickets` input, and
  setting `unblocked_trigger` is a loosening), `report_horizon_h` (6 hours, a constant) — and keep
  the rest, each naming a place or a choice that differs between deployments: `transcript_repos`,
  `artifact_buckets`, `leg_log_root`, `unblocked_trigger`, `weight`, `checks`, `check_runners` and
  `api_keys` (R-BTN-66). `human_identity` is a policy knob and `check_app_id` an instance setting;
  `pushers` stays an owner setting.
- **Chose an adoption appendix that ends when docs retires its mirror** (2026-11-01, the owner,
  B-165's review default; §16). Shadow mode, cutover, legacy runners, adoption requests,
  `reap_after` and the git mirror, marked *adoption* wherever the core tables carry them — over
  keeping them among the core's rules: no repository but docs needs them (§16). *Removed from §
  Decisions: adoption is over (the owner, 2026-11-19, ruling 4).*
- **Chose `human-operator` as a runner's own statement, admitted by grants like any capability**
  (2026-10-22; R-BTN-121, R-BTN-58). Over an administrator-only grant: Baton cannot verify a
  person (R-BTN-121, R-BTN-58).
- **Chose to skip an owner key an administrator revoked when the seed names it** (the owner,
  2026-10-27; R-BTN-47, B-91 round six). Over stopping the start: a revocation after the seed was
  written (a rotation, a leaked key) must not take the whole instance down until `wrangler.toml`
  changes; the repository it leaves with no owner is named in `seed_owners`. A key that holds
  another role or is no key still stops the start, as a broken seed (R-BTN-47).
- **Chose the CLI's reads to return the dashboard's own queries behind the signed principal**
  (2026-10-24; B-90). With no new core query and no browser session, over a second read model: one
  answer per fact (R-BTN-1, R-BTN-179).
- **Chose one ticket, one PR, one merge for every standard course that writes work**. Its legs
  commit on the ticket's branch, the course ends at `merged` (a runner's `merge` or the owner's
  `merged-by-hand`), and a course needing several approvals is several tickets (`build-app` a
  parent of one `draft-doc` child per stage). Rejected, for the former marker courses: committing
  to the default branch (forbidden under a protected default branch); proposals copied from a
  leg-state branch; a ticket merge on a separate approval; and a numbered per-ticket branch with
  merges partway through a course. Each needed new machinery, and review found each incomplete.
  Accepted costs: a PR to merge per ticket under `cooperative` too; `decision` answered in Baton
  and then merged; `build-app` a family of tickets (R-BTN-131, B-149).
- **Chose Baton as the one authority on a ticket's position, git facts moving a ticket only on
  legs that declare it (`arrives: {fact: …}`, person legs) and only by an edge from Baton's
  station** (2026-10-31, the owner; R-BTN-35, R-BTN-39, R-BTN-10). Over git replaying positions or
  no fact ever moving a ticket. The sync reads Baton's positions in its observation, over station
  functions computing readiness for every station; there is no regression detection, a
  disagreement being a discrepancy the owner settles with adopt; and confirmation checks an end's
  evidence, not its position (R-BTN-35, R-BTN-39, R-BTN-10).
- **Chose every statement Baton receives about the work, whoever states it** (2026-10-31, the
  owner; R-BTN-191). To be an attestation whose writer the policy admits per type, over a board
  post that carried readiness, arrivals, outputs and markers as its own fields beside
  attestations, a person's answer read from git or Baton by a separate knob, and a delivery as a
  state change only. The sync becomes the writer `sync`, a delivery the deliverer's
  `std:effect@1`; a run's attestations are accepted with its post, so no judgement mixes two runs;
  a person's answers travel in the `attestations` entries (R-BTN-191).
- **Chose four nouns for everything that crosses Baton's boundary** (2026-11-01, the owner;
  R-BTN-191). Attestations (statements about the world, weighed by writer), commands (requests to
  change Baton's own state, accepted or refused by its gates), outbox entries (effects, delivered
  by runners) and replies — over one noun per direction: a command is not evidence, and a reply is
  not an effect. A workflow dispatch is Baton's own call, the one effect it makes with a
  credential of its own (R-BTN-94). A runner's report of where its leg reached is the holder's
  `std:arrival@1`, the same type as the sync's fact arrival, carried by the command that moves the
  lease (R-BTN-191).
- **Chose, under a policy admitting no `sync` arrival, a fact reader** (2026-11-01, the owner;
  R-BTN-192). The merge runner reading a closed set of forge facts (`pr-merged`, `pr-verdict`,
  `pr-opened`, `pr-pushed`) through the CLI's own adapters, as a `service:` key the owner names —
  over an owner's confirmation per human action or fact legs inert until adopted: a human's merge
  or a spec conversation should cost the owner nothing more (R-BTN-192).
- **Chose to mask, besides the credentials the runner knows, every kept variable whose name ends
  `_KEY`** (the last three added 2026-11-03, the owner; 2026-11-02, the owner, B-170; R-BTN-144).
  `_TOKEN`, `_SECRET`, `_PASSWORD` or `_PAT` or is `PGPASSWORD`  and every name `runner.json`
  `mask_env` lists, over a list alone (empty by default, so protecting nothing) or leaving kept
  credentials unmasked: a provider key is masked without core or the runner naming a provider
  (R-BTN-144).
- **Chose an administrator's confirmed fence clear** (2026-11-02, the owner, B-171; R-BTN-19).
  Over bounding `fence_deadline`: the person who knows the machine is dead takes the risk for one
  ticket, and the fence stays whole for every runner that declared a long lease (R-BTN-19).
- **Chose to let `baton ticket request` decide between a push and a PR by the forge's answer**
  (2026-11-02, the owner, B-174; R-BTN-131, R-BTN-180; 2026-11-03, the owner). Over reading the
  policy first: it stays a repository command, usable by a person with push and no Baton key
  (R-BTN-131, R-BTN-180); and its side branch `baton-request/<ID>`, outside every
  `branch_pattern`, over one inside it with exceptions in the PR courses and R-BTN-25, so the
  request's own PR is never the new ticket's.
- **Chose `timed_out` over `neutral` for a check command's timeout or `exec` error** (2026-11-02,
  the owner, B-175; R-BTN-114, R-BTN-153). And no `neutral` at all, over posting a timeout as
  `failure` beside an advisory `neutral` or stating the gap: a GitHub required check passes on
  `neutral`, so a change that hung its own tests landed (R-BTN-114, R-BTN-153).
- **Chose a two-step sign-in bind** (2026-11-03, B-172, written at the owner's request;
  R-BTN-155). The code's row previewed (role, client address, age), then bound only on an explicit
  yes the CLI takes no `--yes` for — over one call that binds at once: the address is the one
  defence against a relayed code, and it must be read before anything binds (R-BTN-155).
- **Chose a final retirement that ends everything scoped to the repository** (2026-11-03, B-173,
  written at the owner's request; R-BTN-47). Sessions' reach, MCP keys and OAuth grants with their
  codes, sync, mirror and runner keys and registration tokens, active claims (fenced as a
  force-reap), outbox entries, wants and dispatches — exports only its tombstone and never
  re-registers its id, over a reversible flag each surface interprets: nothing scoped to it can
  come back to life (R-BTN-47).
- **Chose process guards in the ticket commands and checks** (2026-11-03, the owner, "I would like
  you to implement the process changes that prevent the sort of thrashing we are seeing now.";
  R-BTN-74, R-BTN-31). Over reviewers catching the same faults round by round: a claim refused
  while its ticket cites a rule amended since the ticket was filed or last re-read it, unless the
  claimer names the ids it re-read, over a failing check, so a ruling never turns every older
  ticket's pull request red; and `### Trust` and `### Invariants` required of tickets filed from a
  cutover day over a sweep of the tickets already filed (R-BTN-74, R-BTN-31).
- **Chose migration and scenario numbers taken as the next free one at merge** (2026-11-03, the
  owner, "Wouldn't it be simpler to solve this if Baton also handed out ticket IDs?"; R-BTN-31,
  §13). The branch merging main first, until Baton hands every identifier out (B-176), over a
  ledger of reservations in git: a ledger with git as the lock moved the race onto a file a branch
  could edit by hand, and Baton is the allocator (R-BTN-31, §13).
- **Chose per-run domains, which the policy lists and Baton compares without interpreting**.
  Counted by `independent-review` itself, over a second dispatcher on its own key for reviews,
  dropping the domain rule for a sandboxing deployment, or a separate weaker guarantee (R-BTN-180,
  R-BTN-183, R-BTN-189). Baton stays agnostic about whether runs are kept apart; §12.8's list says
  what a labelled review cannot withstand. *Removed from § Decisions: per-run domains were cut
  (the owner, 2026-11-19, ruling 5).*
- **Chose to run a trusted leg's override as any leg's code is run**. Through the runner's
  executor, the deployment keeping it from the trusted runner's credential, over Baton sandboxing
  it with `bubblewrap` or refusing it without a sandbox (R-BTN-182, §12.8). Baton stays agnostic
  about isolation, `builtin` being the one executor a policy may refuse (R-BTN-107); keeping the
  override from the credential is a deployment duty (§12.8).
- **Chose the ticket source as the truth about tickets and git about the code and its evidence**.
  Over calling a tracker a cache git does not hold (R-BTN-35, R-BTN-74). The markdown source keeps
  every ticket in git, so a git-only repository reads exactly as before; this refines, for other
  ticket sources, the entry choosing git as the home of every ticket's content.
- **Chose one deployed instance, production at `baton.immediately.run`**. Over keeping a staging
  Worker beside it (§2.1, §15, R-BTN-56). The scenarios run on the local host and in the Workers
  runtime project; the envelope is read from production's own `capacity` log (R-BTN-87); B-224
  removes the deployment, B-225 the Cloudflare resources. *Removed from § Decisions: a deployment
  choice, not a spec decision.*
- **Chose to keep R-BTN-105's plain repository**. Over SSH with `git-shell` as the single-machine
  runbook's home remote, over allowing a `file://` or absolute-path `remote` on a local host bound
  to loopback (B-182's decision, option (a)): slightly fiddly once — a second OS user for the
  runners' keys — and no spec change; a later ticket can loosen it if (a) proves too awkward in
  practice (R-BTN-105, `docs/runbooks/local-home.mdx`). *Removed from § Decisions: a runbook
  choice, not a spec decision.*
- **Chose the V2 dashboard as a walk down the entity tree**. Sign in, pick a repository, one
  entity per screen, its controls the registry actions `ui.view` places there — over standalone
  console screens, so what a session sees and what it can do come from one definition (R-BTN-129,
  §11.4).
- **Chose React and TypeScript with a build step**. One bundle built from this repository, loading
  nothing from another origin — over the dashboard's dependency-free rule (§12.3, §11.4).
- **Chose Board, Tickets, Conditions and the overview strip**. Over Running, Ready and Needs you
  as screens: the task answers stay one glance away on the strip, and every screen is one entity
  (§11.4). *Removed from § Decisions: a dashboard V2 project choice.*
- **Chose V2 replacing V1 outright at `/`, no transition**. Over a gradual one: nobody uses the V1
  dashboard (§11.4). *Removed from § Decisions: a dashboard V2 project choice.*
- **Chose the timeline per runner on its page** (2026-11-09, the owner; §11.4). Over a fleet-wide
  one (§11.4). *Removed from § Decisions: a dashboard V2 project choice.*
- **Chose runners grouped by hostname as R-BTN-3 says**. The state each card's mark — over grouped
  by state as the mockup draws them (R-BTN-3, §11.4). *Removed from § Decisions: a dashboard V2
  project choice; R-BTN-3 states the grouping.*
- **Chose to build none of the mockup's elements for which no fact exists**. Schemas (no read
  exists; B-54's renderers), Providers and Suspensions (B-142 retired their tables; availability
  is a reading on `/instances`), Accept history (R-BTN-85 adopts git's value at once), Stream
  stdout/stderr (R-BTN-128: a log is its directory), the runner's model (R-BTN-3 names none) and
  "Workers" (B-68: runners) (§11.4). *Removed from § Decisions: a dashboard V2 project choice.*
- **Chose the tenant screens read-only, each naming the CLI command that changes it**. Over the
  brief's controls: nothing changes authority from a cookie, and the tenant's export stays the
  CLI's alone (R-BTN-155, §11.4).
- **Chose `ticket.route` and `ticket.adopt` to stay the CLI's, named as text on the ticket page**.
  Over session actions for them (R-BTN-83, R-BTN-39, §11.4).
- **Chose Stop as one click — the session's release message, no dialog, no code, `confirm: true`
  staying the CLI's and the owner route's — over a confirm dialog**. (R-BTN-155, §11.4).
- **Chose to keep `GET /v1/admin/state`'s shape, built by one named core function with each
  section equal to the matching entity read's first page at the same instant**. Over retiring it
  with `ui.state`: a terminal keeps one request (R-BTN-57, R-BTN-179, S-BTN-170). *Removed from §
  Decisions: a dashboard V2 project choice; R-BTN-179 states the read.*
- **Chose to keep the held board post's Accept on Sync, unconfirmed**. It accepts a post the sync
  already made — over auto-accept alone (§11.4). *Removed from § Decisions: a dashboard V2 project
  choice.*
- **Chose one unit test over `src/dashboard/**` refusing the markup-parsing APIs**. Over ESLint
  scoped to the dashboard (§12.3, G-BTN-13). *Removed from § Decisions: a dashboard V2 project
  choice.*
- **Chose no staging check in this project**. B-216's post-merge check runs against production,
  the only deployment anyone uses — over checking the deploy on staging or deploying staging
  first: this project checks nothing on staging, and the staging instance itself goes with the
  one-instance decision above. *Removed from § Decisions: a deployment choice, not a spec
  decision.*
- **Chose a per-tenant request counter with a 5-minute mean**. Over amending R-BTN-87 to live
  counts alone, so the envelope's figures are shown as stated (R-BTN-87, §11.4). *Removed from §
  Decisions: a dashboard V2 project choice; R-BTN-87 states the envelope.*
- **Chose `baton ticket new` PR-first**. The filing branch `baton-ticket/<id>` asked of the forge
  before any push to the default branch, `--direct` keeping the push — over B-174's order (push
  first, PR on the forge's refusal) for `new` alone: the id is unique before any push once Baton
  hands it out, so the branch can be the filing, and a person — and `check:tickets` — sees the
  ticket before it lands (R-BTN-74, R-BTN-199). `baton ticket request` keeps B-174's order
  unchanged.
- **Chose a person joining the leg's own agent session in its harness's UI** (2026-11-14, the
  owner: "we need to remove concepts"; R-BTN-195, R-BTN-69, R-BTN-107). Asked by an `interact`
  condition carrying the run's session link and sent from Baton's list by a delivery runner, with
  autonomous legs that fail rather than ask, over pausing, hibernating or answering such requests
  in Baton (R-BTN-195, R-BTN-69, R-BTN-107).
- **Chose a floor and a recommendation of client versions, stated by Baton on every response and
  set by the deploy** (2026-11-17, the owner: "would allow runners and users interacting with the
  server using the CLI to update at their own pace"; R-BTN-197). With a floor that rises only
  after 14 days' notice and clients that never update themselves, over a single required version
  or an auto-updating CLI, so runners and people update at their own pace (R-BTN-197).
- **Chose to keep a failed leg's last output** (2026-11-17; R-BTN-131, §9.4, B-256). The agent's
  last lines in the leg's failure and the runner's log, its last line masked as the end's `detail`
  — over keeping nothing on an agent's exit 0 or parsing that output to choose the end: a sandbox
  is gone with its claim, and an agent's words are shown, never read (R-BTN-131, §9.4).
- **Chose leg events — typed events Baton tells a running leg, sharing the condition type grammar:
  `ticket.changed`, on which the leg's course continues (the default; the leg may read the new
  version once the runner has re-verified it) or restarts the claim, and `release` with its reason
  — over reusing conditions for the inbound direction** (2026-11-15, the owner: "can we notify the
  agent of the update and let it decide if it wants to re-read the ticket body or not?";
  R-BTN-198, R-BTN-35, R-BTN-119). Pushing ticket text to a running agent, or letting every edit
  end the claim (R-BTN-198, R-BTN-35, R-BTN-119).
- **Chose a launcher outside Baton that ranks `launch-candidates` and starts sessions by its
  host's own means** (2026-11-18, the owner, "a is fine"; R-BTN-201, R-BTN-45, R-BTN-98,
  R-BTN-107). Handing each a hint its runner claims with `prefer`, over an executor that starts
  hosted sessions or launches queued in Baton's outbox: a hosted session started by a trigger
  offers no stop and no end to an executor, and a queued launch would make Baton decide when work
  runs; the lease, not the launcher, stops a session (R-BTN-201, R-BTN-45, R-BTN-98, R-BTN-107).

- **The owner's five rulings on the simplification review** (2026-11-19, the owner; R-BTN-106,
  R-BTN-107, R-BTN-180, R-BTN-183, R-BTN-188, R-BTN-189, R-BTN-193). Asked the five questions the
  review's findings turned on (`docs/review/spec-simplification-review-2026-11-19.mdx`, *The
  owner's rulings*), the owner ruled:
  1. "**Unbuilt designs leave the normative spec** for proposal pages until they are built."
  2. "**A shipped course's contract lives in `docs/standard-courses.mdx` and the course's
     directory**, not in the spec."
  3. "**The reference runner and the CLI stay in BATON_SPEC**, 'since the runner and baton server
     interact heavily'."
  4. "**docs has cut over.** §16's adoption text can go."
  5. "**Cut** the forge-check deliverer, per-run domains, the `resource` prerequisite and
     `executor.builtin: refused`."

  The numbered lines are the review page's record of the rulings; the words inside the single
  quotes in ruling 3 are the owner's. Per-run domains and `executor.builtin: refused` existed only
  in the spec and left it the same day, with the two Decisions entries that chose them ("Chose
  per-run domains …" and the `executor.builtin` half of "Chose two policy knobs …", both above).
  The `checks` map, the exit-status verdict, the `outbox.forge-check` knob and the `resource`
  prerequisite are built (no check-runner is), as
  are the mirror and the git lock's `position-disagrees`: their rules stay until a ticket removes
  the code with them. The Decisions entries about the mirror, the cutover and the adoption
  appendix left with ruling 4, and the entries that recorded choices of the dashboard V2 project
  and of the reference deployment left as project choices, not spec decisions; all are above.
- **Chose a runner-side queue of the host user's orders, run without a claim only while Baton is
  unreachable and reported through an ordinary claim on its return, with a warning that another
  runner may be running the same leg, over a git lock beside it or runners idle through an
  outage** (2026-11-19; R-BTN-202, R-BTN-193, R-BTN-72): a git lock is a second place to read who
  holds a ticket, and the gates in force on return judge the result (R-BTN-202, R-BTN-193,
  R-BTN-72).
- **The owner's five rulings on Dibber versions across arenas** (2026-12-15, the owner, in a
  Claude Code session; R-BTN-74, R-BTN-199, R-BTN-376; [the proposal](proposals/dibber-versions.md)).
  Each was ruled one by one, each as recommended:
  - **D1, where the pin lives: `.dibber/config.json`**, read by Dibber, Baton's legs and the
    arena's own checks alike, over `.baton/baton.json` with Dibber reading Baton's file: a
    Dibber store without Baton can pin too, and Dibber needs no knowledge of Baton's files.
    `.baton/baton.json`'s `dibber` stays a fallback, and `baton tickets check` names the two
    disagreeing.
  - **D2, an exact version over a semver range:** CI, legs and people run the same bytes; a range
    lets a person's newer Dibber write what the leg's would not.
  - **D3, the floor refuses:** a coordinator `next` answers `dibber-too-old`, and an arena whose
    pin is below `min` is offered no claim, over warnings only. `next` is the one call every
    filing makes, `min` starts at `0.0.0`, and it rises only after 14 days at `recommended` and
    once every arena's pin meets it. The review turned the ruled "end a leg" into the claim gate:
    the same refusal, without a hold on each ticket.
  - **D4, a coordinator protocol number of its own**, over deriving the answer's form from the
    `Dibber-Client` version: Dibber stores without Baton, and other coordinators, read the same
    exchange, and a number says what changed. DIB-41's whole ids would have been protocol 2,
    served beside 1, so a Dibber before 0.6.0 would have kept filing.
  - **D5, a newer major `spec` fails the sync and a newer minor posts with a notice**, over
    warning on both or failing on both, following Dibber's R-DIB-15: a minor version only adds.
    An older major fails too, since R-DIB-15 migrates such a store before it is read.

  Rejected besides: **one Dibber for every arena in lockstep** (a Dibber release becomes a
  fleet-wide deploy, and one arena's schema could block the rest) and **Baton installing or
  updating Dibber** (the central service would choose code that runs in every arena, as
  R-BTN-197 already refuses for Baton's own CLI).

## Lineage moved out of the spec, 2026-11-19

What the 2026-11-19 entry "the spec holds the current state only" removed from the section
files, verbatim. For a Decisions line: the line's opening words, then the text removed from it.
For a rule: the file, the words before the removed text, then the text.

**From § Decisions (`91-decisions.md`):**

```text
- Chose Baton as the only lock and the only counter — its lease decides who hold …
    (2026-11-03, the owner, "I want the spec to be very clear that this is not how Baton is meant to be used. And it is merely a legacy to be phased out as soon as possible."; R-BTN-193, R-BTN-4, R-BTN-74, R-BTN-131)
- Chose standard courses that assume no particular deployment and serve the simp …
    (2026-10-29; R-BTN-131)
- Chose a protected default branch that only a deterministic merge runner and hu …
    (2026-10-28; R-BTN-180, R-BTN-182, R-BTN-183)
- Chose to keep Baton cooperative on one trusted machine and leave enforcement t …
    (2026-10-28; R-BTN-180)
- Chose that courses and leg logic change outside Baton for now, by a human's pu …
    (2026-10-28; R-BTN-184)
- Chose human-only credentials for every human gate, over gates that accept the  …
    (2026-10-27; R-BTN-185)
- Chose human-only credentials for every human gate, over gates that accept the  …
    (2026-11-01, the owner, "Only protected-signed"; R-BTN-189)
- Chose to require of a human-only key only that it is used for nothing else and …
    (2026-10-29; R-BTN-185)
- Chose authority by credential, not channel, over MCP's closed list, keeping cr …
    (2026-10-27; 2026-11-01, the owner, "Tighten, and undo own"; R-BTN-186)
- Chose to run a sourced course's code from its source, the home referring to Ba …
    (2026-10-28; R-BTN-134, B-139)
- Chose to let a claim's branch append its leg's progress to its own ticket's `# …
    (2026-10-28; R-BTN-184)
- Chose attestations, typed facts a trusted writer makes (a human-only key, an o …
    (2026-10-28; R-BTN-181)
- Chose attestations, typed facts a trusted writer makes (a human-only key, an o …
    (2026-11-01, the owner, B-165's review default and "Out of scope"; R-BTN-181)
- Chose continuity — one unbroken chain of attested commit ranges, a foreign com …
    (2026-10-28 and -29; 2026-11-01, the owner, "Remove until designed"; R-BTN-183)
- Chose that a domain that runs a branch's code is one of its writers, so review …
    (2026-10-29; R-BTN-183)
- Chose to state each guarantee separately and let the repository choose, over o …
    (2026-10-29; §12.8)
- Chose a grant's role (`runner`, `trusted-runner`) and a domain label as the wh …
    (2026-10-28 and -29; 2026-11-01, the owner, B-165's review default; R-BTN-180, R-BTN-183)
- Chose two forge identities, a human-only identity that administers protected r …
    (2026-10-28; R-BTN-180, R-BTN-185)
- Chose to state that a compromised runner whose change persuades both reviewers …
    (2026-10-28; R-BTN-183)
- Chose to state that a compromised runner whose change persuades both reviewers …
    (2026-10-31 and 2026-11-01, the owner; R-BTN-189)
- Chose to gate only the loosening of a limit behind a human, leaving holds and  …
    (2026-10-28; R-BTN-186)
- Chose trusted runners, holding the only credential able to perform a sensitive …
    (2026-10-28; R-BTN-182)
- Chose trusted runners, holding the only credential able to perform a sensitive …
    (2026-11-01, the owner, "Out of scope"; R-BTN-182, R-BTN-189)
- Chose that ticket `tier` is not a protected input, on the precondition that no …
    (2026-10-27; R-BTN-184: a ticket's frontmatter is a ticket change, never a control path)
- Chose provenance alone for B-126 — each ticket served with who last pushed its …
    (2026-11-13, the owner, applying the 2026-11-01 ruling "Remove it"; R-BTN-194, R-BTN-66)
- Chose to verify no commit signature anywhere — who may land a path is the poli …
    (2026-11-19, the owner; R-BTN-66, R-BTN-133, R-BTN-194, R-BTN-107)
- Chose to make a break-glass change visible, as an `out-of-course` finding on a …
    (2026-11-19, the owner; §12.9)
- Chose two policy knobs, `repos.unlisted` and `executor.builtin`, over one rule …
    (2026-11-19, the owner; R-BTN-140, R-BTN-107, R-BTN-188)
- Chose to run checks only on the repository's own branches over a sandbox for f …
    (2026-10-20; R-BTN-114)
- Chose to answer a `baton.*` condition only through Baton's own authenticated s …
    (2026-11-01, the owner, "No ticket file")
- Chose to answer a `baton.*` condition only through Baton's own authenticated s …
    (2026-10-20, revised the same day; R-BTN-163, R-BTN-63)
- Chose no core default timers per tier: timers are the course's, and `baton.sta …
    (2026-10-20; R-BTN-167)
- Chose to keep dependencies within one repository (2026-10-20; R-BTN-120). - Ch …
    (2026-10-20; R-BTN-120)
- Chose to leave reviewer-independence seats and tags as cooperative checks, wit …
    (2026-10-20; R-BTN-60, R-BTN-66)
- Chose a Cloudflare Durable Object over SQLite on a home server: cloud sessions …
    (2026-10-13; §2)
- Chose one codebase with Cloudflare in production and a Node host for developme …
    (2026-10-14; R-BTN-55, R-BTN-56)
- Chose the ticket source as the home of every ticket's content and closure — gi …
    (2026-11-19, the owner, "yes"; R-BTN-74)
- Chose the ticket source as the home of every ticket's content and closure — gi …
    (2026-10-13, 2026-10-15; reversed for course history 2026-10-26 and 2026-10-31, the owner; R-BTN-33, R-BTN-35, R-BTN-39)
- Chose a ticket that is a course of legs and can suspend at a station over one  …
    (2026-10-14, 2026-10-31; R-BTN-39)
- Chose legs stateless at their boundaries (the branch, reviews, threads and a h …
    (2026-10-14; R-BTN-44)
- Chose a claim that goes stale only when git takes the ticket away over "stale  …
    (2026-10-14; R-BTN-35)
- Chose commit ancestry and Baton's own observation numbers over commit timestam …
    (2026-10-13; R-BTN-10, R-BTN-62)
- Chose to log every disagreement with git, both values, and to adopt git's valu …
    (2026-10-15, 2026-10-31, 2026-11-01, 2026-11-03; R-BTN-85, R-BTN-39)
- Chose a mirror that records a claim's status and time without the holder (2026 …
    (2026-10-13; R-BTN-36)
- Chose no git fallback after cutover: two lock servers allow two holders (2026- …
    (2026-10-13; R-BTN-18)
- Chose a minimal core that acts only on its own vocabulary over course posted d …
    (2026-10-14; R-BTN-50)
- Chose Baton as an advisor that gates only correctness and the owner's explicit …
    (2026-10-14; R-BTN-45; amended 2026-11-02, B-166 part 4: a provider's capacity stays advice, and exclusive use of a capability is a gate, R-BTN-178)
- Chose that Baton runs no repository code and runners rank (`rank.mjs`, from th …
    (2026-10-16; R-BTN-98)
- Chose provider usage, forecasts and model advice as course logic, with only me …
    (2026-10-14, 2026-10-16; R-BTN-60, R-BTN-100, R-BTN-101; amended 2026-11-02, B-166 part 4: a claim's billing counts went with bills, a claim's reports carrying what it spends)
- Chose cooperative gates over signed commits, a required lease check or per-run …
    (2026-10-14, reaffirmed 2026-10-18; the detection of foreign markers that backed them was dropped 2026-11-01, R-BTN-46, R-BTN-66)
- Chose to keep what agents must not change — owner bars, required bars, tiers,  …
    (2026-10-14; R-BTN-66, R-BTN-67)
- Chose owner and required bars that name a course (or `*`) over per-repository  …
    (2026-10-14; R-BTN-67)
- Chose one validated `course.json` per course, a closed graph Baton validates b …
    (2026-10-14; R-BTN-69, R-BTN-70)
- Chose a `version` per course, with `min_runner_version` and a test kit, over a …
    (2026-10-14; R-BTN-22, R-BTN-65)
- Chose a runner that runs one script per leg in a worktree at the claim's commi …
    (2026-10-14, 2026-10-19; R-BTN-72, R-BTN-133)
- Chose one runner per checkout serving every course it declares — its heartbeat …
    (2026-10-22; B-103, R-BTN-72)
- Chose a leg that names the station it reached and the leg it queues, recorded  …
    (2026-10-15, 2026-10-31; R-BTN-81, R-BTN-83)
- Chose pointers and digests of leg inputs and outputs, validated by the runner, …
    (2026-10-15; R-BTN-82, R-BTN-84)
- Chose validation against both a schema and its base, with a conservative stati …
    (2026-10-17; R-BTN-108)
- Chose entry requirements on stations over requirements on legs (2026-10-17; R- …
    (2026-10-17; R-BTN-109)
- Chose a shared `std:` schema library over formats defined in core (2026-10-17; …
    (2026-10-17; R-BTN-110)
- Chose declarative views Baton renders over course-shipped rendering code (2026 …
    (2026-10-17; R-BTN-112)
- Chose capability types declared in each course file, checked by the runner, ov …
    (2026-10-17; R-BTN-121)
- Chose replaceable per-repository ticket sources, with default sources in the C …
    (2026-10-14; R-BTN-74)
- Chose a course pinned to a source commit reachable from its default branch, re …
    (2026-10-19; R-BTN-134)
- Chose a read-only worktree per commit, installed with npm from the course dire …
    (2026-10-19; R-BTN-133)
- Chose planning as an ordinary course (`epic`) over a coordinator agent in core …
    (2026-10-17; R-BTN-124)
- Chose child tickets as the only parallelism over several positions in one tick …
    (2026-10-15, 2026-10-20; R-BTN-4, R-BTN-86, R-BTN-165)
- Chose one active claim per ticket, and per runner up to the lower of its decla …
    (2026-11-08 and 2026-11-17, the owner: "I don't want lanes"; R-BTN-4, R-BTN-58, R-BTN-72)
- Chose a runner-declared lease timeout, clamped to 15 minutes – 24 hours, over  …
    (2026-10-13; R-BTN-9)
- Chose sidecar heartbeats with fencing over heartbeats from the agent thread (2 …
    (2026-10-13; R-BTN-6, R-BTN-7, R-BTN-19)
- Chose reaping (the alarm for a silent runner, a force-reap for a hung one) ove …
    (2026-10-13; R-BTN-19)
- Chose `confirmed_at` over a `settled` claim status (2026-10-13; R-BTN-10). - C …
    (2026-10-13; R-BTN-10)
- Chose expedite as a property of the ticket over a message (2026-10-13; R-BTN-1 …
    (2026-10-13; R-BTN-12)
- Chose typed, timed activities over a free-text stage (2026-10-13; R-BTN-24). - …
    (2026-10-13; R-BTN-24)
- Chose transcript pointers reported by archivers over paths derived by conventi …
    (2026-10-13; R-BTN-20)
- Chose a closed world: a ticket is claimable only after a post names it, which  …
    (2026-11-01, the owner, B-165's review default; R-BTN-5, R-BTN-73, R-BTN-105)
- Chose stored, indexed block rows and an `unblocked` event over computing block …
    (2026-10-15; R-BTN-75, R-BTN-77)
- Chose one way to ask a person — a person's leg, answered by a `std:decision@1` …
    (2026-11-01, the owner, "One primitive"; R-BTN-116, R-BTN-161, R-BTN-169)
- Chose readings posted by instruments that lapse to `unknown` and fail open ove …
    (2026-10-15; R-BTN-76, R-BTN-101)
- Chose runners seeing their peers' claims and shared account readings per Baton …
    (2026-10-16; R-BTN-99, R-BTN-101; amended 2026-11-02, B-166 part 4: billings left with bills)
- Chose first come, first served for an account's room over weighting it by repo …
    (2026-10-16; R-BTN-61)
- Chose to merge repositories by `weight` and courses by place in their own orde …
    (2026-10-14; R-BTN-61)
- Chose `max_queue` as a warning that closes a course's intake as advice over a  …
    (2026-10-15; R-BTN-79)
- Chose a blocked edge (`released:blocked`, no attempt spent, bounded by `max_bl …
    (2026-10-17; R-BTN-126; amended 2026-11-02, B-166 part 4: every runner granted on a repository has the same usable instances, so the block is the same for each)
- Chose a leg's capability block as a request the runner confirms with that capa …
    (2026-11-15, the owner; R-BTN-126, R-BTN-121, R-BTN-76)
- Chose one `requires` per leg, stored as blocks and answered by `baton leg why` …
    (2026-10-17, 2026-10-19; R-BTN-120, R-BTN-132)
- Chose `not_before` written to git, with schedules in leg scripts and recurring …
    (2026-10-15, 2026-10-20; R-BTN-89, R-BTN-167)
- Chose, under `cooperative`, to call what Baton owns — positions, course histor …
    (2026-11-01, the owner, "Remove it"; R-BTN-39, R-BTN-46, R-BTN-66)
- Chose the course file to travel with every sync over a hash with the body only …
    (2026-10-16; R-BTN-69)
- Chose owner state exported and imported, not mirrored to git, where agents cou …
    (2026-10-15; R-BTN-88)
- Chose one Baton per team at a stated, load-tested envelope over sharding (2026 …
    (2026-10-15; R-BTN-87)
- Chose to list B-129's `position-disagrees` only on the dashboard's Sync screen …
    (2026-11-03, the owner, "Keep your Decision"; R-BTN-85, R-BTN-39)
- Chose to list B-129's `position-disagrees` only on the dashboard's Sync screen …
    (2026-11-03, the owner, "Accept the extra entries"; R-BTN-85)
- Chose to list B-129's `position-disagrees` only on the dashboard's Sync screen …
    (2026-11-03, the owner, "Write narrow exceptions")
- Chose to prune a purged ticket's claims, legs and activities with R-BTN-149's  …
    (2026-11-15; R-BTN-149, B-238)
- Chose to prune a purged ticket's claims, legs and activities with R-BTN-149's  …
    (2026-11-15; B-236)
- Chose a ticket source made of a reader and an optional writer — `file`, `withd …
    (2026-11-18, the owner's proposal; R-BTN-74)
- Chose a ticket source made of a reader and an optional writer — `file`, `withd …
    (2026-11-19, the owner, "b"; R-BTN-200, R-BTN-171)
- Chose conditions that the repository binds to handler courses (Common Lisp con …
    (2026-10-20; R-BTN-160, R-BTN-161, R-BTN-163)
- Chose bindings held in git with no owner setting: a person's answer is already …
    (2026-10-20; R-BTN-161)
- Chose a short wait in the claim, then a suspension, over always suspending or  …
    (2026-10-20; R-BTN-162)
- Chose to resume a withdrawn handler's leg with the default restart (2026-10-20 …
    (2026-10-20; R-BTN-162)
- Chose to refuse a post that does not descend from the head (`head-moved`) and  …
    (2026-11-01, the owner, B-165's review default; R-BTN-11, R-BTN-147)
- Chose a course's ordinary `cancel` leg, queued by Baton when a ticket is cance …
    (2026-11-01, the owner, B-165's review default; R-BTN-168)
- Chose retries as the built-in default handler of `error` over a retry course — …
    (2026-10-20; R-BTN-122)
- Chose per-leg retry policies, typed by the course as `interrupt` conditions an …
    (2026-10-17; R-BTN-122)
- Chose a deadline enforced by a release and then a fence, a timeout being a fai …
    (2026-10-15, 2026-10-20, 2026-11-01; R-BTN-90, R-BTN-167)
- Chose an outbox for git writes, check runs and ticket-store writes, delivered  …
    (2026-10-20; R-BTN-171)
- Chose an outbox for git writes, check runs and ticket-store writes, delivered  …
    (2026-11-01, the owner, "Out of scope" and "Drop it"; R-BTN-94, R-BTN-171, §12.7)
- Chose one outbox for git writes, check runs and ticket-store writes, delivered …
    (2026-10-30; 2026-11-01, the owner, "Couriers into runners"; R-BTN-171, R-BTN-115)
- Chose readings as attestations about a resource instance, with gate or advice  …
    (2026-10-30; R-BTN-181, R-BTN-76)
- Chose two resource scopes, `service` and `account`, every runner granted on a  …
    (2026-11-01, the owner, B-165's review default; R-BTN-76)
- Chose readings authenticated by the request that posts them, like every other  …
    (2026-11-01, the owner, B-165's review default; R-BTN-76, R-BTN-181, R-BTN-188)
- Chose one versioned policy document per repository, whose knobs presets fill,  …
    (2026-10-30; R-BTN-188)
- Chose guarantees as named conditions over the policy, with the policy's own `f …
    (2026-10-30; 2026-11-01, the owner, B-165's review default; R-BTN-189)
- Chose whose attestations count, and the merge criteria, as policy over course  …
    (2026-10-30; R-BTN-181, R-BTN-188)
- Chose a separate protection checker, a trusted runner that merges nothing and  …
    (2026-10-30; R-BTN-180)
- Chose to leave `refs/baton/*` outside every guarantee on GitHub, whose ruleset …
    (2026-10-30; R-BTN-180)
- Chose a `plain-git` preset, the `cooperative` values without what needs a forg …
    (2026-10-31, the owner; R-BTN-188)
- Chose the forge's PR conversation for leg state wherever there is a forge, and …
    (2026-10-31, the owner; 2026-11-01, B-165's review default; R-BTN-190)
- Chose a per-ticket leg-state branch, never merged, for state one leg hands the …
    (2026-10-31, the owner; R-BTN-190)
- Chose approver lists in the policy itself (`owner`, `human`, `key:<fingerprint …
    (2026-10-31, the owner; R-BTN-188)
- Chose one approver list for every policy change, `approvers.policy`, over clas …
    (2026-10-31, the owner; R-BTN-188)
- Chose that Baton stops a repository whose floored guarantee breaks, refusing c …
    (2026-10-31, the owner; R-BTN-189)
- Chose guarantees that include the guarantees they rest on (`tickets-approved`  …
    (2026-10-30; R-BTN-189)
- Chose to keep deployment duties Baton cannot observe (review legs run no branc …
    (2026-10-30; §12.8)
- Chose three sources of a queued leg (`holder`, `baton`, `owner`), a retry poli …
    (2026-11-01, the owner, B-165's review default; R-BTN-83, R-BTN-122, R-BTN-167, R-BTN-90)
- Not adopted: BPMN tokens and parallel gateways inside one ticket, BPMN as a fi …
    (2026-10-20; R-BTN-160–R-BTN-168)
- Chose a state version every write moves, liveness excepted, and a per-runner i …
    (2026-11-15; R-BTN-196, B-237)
- Chose sessions that report moves to their runner over sessions holding a claim …
    (2026-10-17; R-BTN-106)
- Chose one executor seam — every leg and every call into repository code throug …
    (2026-11-08, the owner; R-BTN-107)
- Chose a check leg's withheld credentials as the capability `checks:withheld-cr …
    (2026-11-09, the owner; R-BTN-114, R-BTN-121, R-BTN-107)
- Chose a leg's agent command as the first present of the home's per-leg `.baton …
    (2026-11-09, the owner; R-BTN-131)
- Chose a runner that refreshes a filling session under the same claim over losi …
    (2026-10-17; R-BTN-123)
- Chose stopping a leg through the authenticated release path over control from  …
    (2026-10-17; R-BTN-119)
- Chose a noun-verb CLI renamed outright over aliases (2026-10-17; R-BTN-127); a …
    (2026-10-17; R-BTN-127)
- Chose a noun-verb CLI renamed outright over aliases (2026-10-17; R-BTN-127); a …
    (2026-11-02, B-166 part 3, B-157)
- Chose writing each leg run's output as create-only chunks to an owners' bucket …
    (2026-10-21, owner; R-BTN-128)
- Chose one action registry from which REST, the CLI, the dashboard and a remote …
    (2026-10-17, 2026-10-18; R-BTN-129, R-BTN-130, R-BTN-154)
- Chose one action registry from which REST, the CLI, the dashboard and a remote …
    (2026-11-01, the owner, "Tighten, and undo own"; 2026-11-02, B-166 part 3)
- Chose a leg that waits on an effect git or the forge shows over waiting on "se …
    (2026-10-17; R-BTN-116)
- Chose check courses whose verdict is a command's exit status, posted under a d …
    (2026-10-17, 2026-10-18; 2026-11-01, the owner, "Forge checks suffice"; R-BTN-114, R-BTN-153, R-BTN-183)
- Chose either an SSH key (signatures) or an API key (a bearer) for every admini …
    (2026-10-19; R-BTN-13, R-BTN-159)
- Chose administrator keys anchored in the deployment's secret and owner and run …
    (2026-10-14; R-BTN-57)
- Chose owner dashboard sessions with a role of their own (`owner-session`), sco …
    (owner decision, 2026-10-20; R-BTN-155, R-BTN-129)
- Chose owner dashboard sessions with a role of their own (`owner-session`), sco …
    (2026-11-02, B-166 part 3, the review's default under B-165)
- Chose to keep a ticket's holds, cancel, attempts and backoff when it leaves th …
    (owner decision, 2026-10-20; R-BTN-12)
- Chose capabilities on each repository's grant over capabilities on the key (20 …
    (2026-10-14; R-BTN-58)
- Chose one machine key that may work, sync and report readings, a key granted o …
    (2026-10-16, 2026-10-18; R-BTN-102, R-BTN-146)
- Chose a pulled sync (Baton records a want; any runner pulls it) and a sync key …
    (2026-10-16; R-BTN-93, R-BTN-94)
- Chose forge webhooks that only trigger a sync over stations built from payload …
    (2026-10-14; R-BTN-73)
- Chose a merge's `pull_request` delivery to dispatch its repository's own sync, …
    (2026-10-24; R-BTN-73, B-89)
- Chose a passive plain git server, synced by runners (2026-10-16; R-BTN-105). - …
    (2026-10-16; R-BTN-105)
- Chose a hibernating WebSocket doorbell over server-sent events or push deliver …
    (2026-10-15; R-BTN-91)
- Chose one tenant per Baton, named by its origin, with a router for many tenant …
    (2026-10-18; R-BTN-135–R-BTN-138)
- Chose loopback binding by default for the local host, TLS being the operator's …
    (2026-10-18; R-BTN-158)
- Chose GitLab Developer (30) as the role that can push (2026-10-18; R-BTN-139). …
    (2026-10-18; R-BTN-139)
- Chose GitLab Developer (30) as the role that can push (2026-10-18; R-BTN-139). …
    (2026-11-01, B-163; R-BTN-139, R-BTN-192)
- Chose a Quint model checked on the author's machine and against every scenario …
    (2026-10-14, 2026-10-20; R-BTN-68)
- Chose driven, fake-clock integration scenarios in every behaviour change over  …
    (2026-10-13; R-BTN-29–R-BTN-31)
- Chose capabilities matched by name — a runner deciding for itself what the key …
    (2026-11-01, the owner, "Nothing; move it out", B-162; R-BTN-174, R-BTN-98)
- Chose a capacity on a capability, its seats stored when a leg starts for the c …
    (2026-11-01, the owner, B-165's review default; R-BTN-178, R-BTN-121)
- Chose, of the owner settings the whole-spec review called constants, to drop t …
    (2026-11-01, the owner, B-165's review default; R-BTN-66)
- Chose an adoption appendix that ends when docs retires its mirror — shadow mod …
    (2026-11-01, the owner, B-165's review default; §16)
- Chose `human-operator` as a runner's own statement, admitted by grants like an …
    (2026-10-22; R-BTN-121, R-BTN-58)
- Chose to skip an owner key an administrator revoked when the seed names it, ov …
    (the owner, 2026-10-27; R-BTN-47, B-91 round six)
- Chose the CLI's reads to return the dashboard's own queries behind the signed  …
    (2026-10-24; B-90)
- Chose Baton as the one authority on a ticket's position, git facts moving a ti …
    (2026-10-31, the owner; R-BTN-35, R-BTN-39, R-BTN-10)
- Chose every statement Baton receives about the work, whoever states it, to be  …
    (2026-10-31, the owner; R-BTN-191)
- Chose four nouns for everything that crosses Baton's boundary — attestations ( …
    (2026-11-01, the owner; R-BTN-191)
- Chose, under a policy admitting no `sync` arrival, a fact reader — the merge r …
    (2026-11-01, the owner; R-BTN-192)
- Chose to mask, besides the credentials the runner knows, every kept variable w …
    (the last three added 2026-11-03, the owner)
- Chose to mask, besides the credentials the runner knows, every kept variable w …
    (2026-11-02, the owner, B-170; R-BTN-144)
- Chose an administrator's confirmed fence clear over bounding `fence_deadline`: …
    (2026-11-02, the owner, B-171; R-BTN-19)
- Chose to let `baton ticket request` decide between a push and a PR by the forg …
    (2026-11-02, the owner, B-174; R-BTN-131, R-BTN-180)
- Chose to let `baton ticket request` decide between a push and a PR by the forg …
    (2026-11-03, the owner)
- Chose `timed_out` over `neutral` for a check command's timeout or `exec` error …
    (2026-11-02, the owner, B-175; R-BTN-114, R-BTN-153)
- Chose a two-step sign-in bind — the code's row previewed (role, client address …
    (2026-11-03, B-172, written at the owner's request; R-BTN-155)
- Chose a final retirement that ends everything scoped to the repository — sessi …
    (2026-11-03, B-173, written at the owner's request; R-BTN-47)
- Chose process guards in the ticket commands and checks over reviewers catching …
    (2026-11-03, the owner, "I would like you to implement the process changes that prevent the sort of thrashing we are seeing now."; R-BTN-74, R-BTN-31)
- Chose migration and scenario numbers taken as the next free one at merge, the  …
    (2026-11-03, the owner, "Wouldn't it be simpler to solve this if Baton also handed out ticket IDs?"; R-BTN-31, §13)
the domain rule for a sandboxing deployment, or a separate weaker guarantee (202 …
    (2026-11-08, the owner: "yes", to the per-run label over the first two; 2026-11-09, the owner: "I accept all recommendations", collapsing the weaker `independent-runs` the first draft added, since its split rested on a leg being able to act as its runner; R-BTN-180, R-BTN-183, R-BTN-189)
sandbox (2026-11-09, the owner: "I don't want the merge leg to be different from …
    (2026-11-09, the owner: "I don't want the merge leg to be different from the other legs for the plain baton scenario"; R-BTN-182, §12.8)
calling a tracker a cache git does not hold (2026-11-09, the owner, choosing B-1 …
    (2026-11-09, the owner, choosing B-183's recommended wording: "The ticket source is the truth about tickets and git about the code and its evidence; Baton holds what no write may decide."; values 1, R-BTN-35, R-BTN-74)
beside it (2026-11-09, the owner: "A home repo can be associated with one baton  …
    (2026-11-09, the owner: "A home repo can be associated with one baton server … This leaves the staging instance with no connected repos, no data, and no reasonable way to test anything — might as well get rid of it entirely"; §2.1, §15, R-BTN-56)
in practice (2026-11-12, B-182; R-BTN-105, `docs/runbooks/local-home.mdx`). - Ch …
    (2026-11-12, B-182; R-BTN-105, `docs/runbooks/local-home.mdx`)
screens, so what a session sees and what it can do come from one definition (202 …
    (2026-11-09, the owner, handing over the mockup; R-BTN-129, §11.4)
nothing from another origin — over the dashboard's dependency-free rule (2026-11 …
    (2026-11-09, the owner; §12.3, §11.4)
(2026-11-09, the owner; §11.4). - Chose V2 replacing V1 outright at `/`, no tran …
    (2026-11-09, the owner; §11.4)
dashboard (2026-11-09, the owner, "the transition doesn't need to be smooth"; §1 …
    (2026-11-09, the owner, "the transition doesn't need to be smooth"; §11.4)
- Chose the timeline per runner on its page over a fleet-wide one (2026-11-09, t …
    (2026-11-09, the owner; §11.4)
grouped by state as the mockup draws them (2026-11-09, the owner; R-BTN-3, §11.4 …
    (2026-11-09, the owner; R-BTN-3, §11.4)
"Workers" (B-68: runners) (2026-11-09, the owner; §11.4). - Chose the tenant scr …
    (2026-11-09, the owner; §11.4)
CLI's alone (2026-11-09, the owner; R-BTN-155, §11.4). - Chose `ticket.route` an …
    (2026-11-09, the owner; R-BTN-155, §11.4)
over session actions for them (2026-11-09, the owner; R-BTN-83, R-BTN-39, §11.4) …
    (2026-11-09, the owner; R-BTN-83, R-BTN-39, §11.4)
staying the CLI's and the owner route's — over a confirm dialog (2026-11-09, the …
    (2026-11-09, the owner; R-BTN-155, §11.4)
with `ui.state`: a terminal keeps one request (2026-11-09, the owner; R-BTN-57,  …
    (2026-11-09, the owner; R-BTN-57, R-BTN-179, S-BTN-170; B-216 builds it)
already made — over auto-accept alone (2026-11-09, the owner; §11.4; B-201 files …
    (2026-11-09, the owner; §11.4; B-201 files its row)
scoped to the dashboard (2026-11-09, the owner; §12.3, G-BTN-13). - Chose no sta …
    (2026-11-09, the owner; §12.3, G-BTN-13)
one-instance decision above (2026-11-09, the owner, "we don't need staging at al …
    (2026-11-09, the owner, "we don't need staging at all"; B-216)
alone, so the envelope's figures are shown as stated (2026-11-09, the owner; R-B …
    (2026-11-09, the owner; R-BTN-87, §11.4; B-202 builds it)
sees the ticket before it lands (2026-11-03, the owner, "Yes", to filing new tic …
    (2026-11-03, the owner, "Yes", to filing new tickets in a PR before merge "now that they get ids from baton"; B-176; R-BTN-74, R-BTN-199)
- Chose a person joining the leg's own agent session in its harness's UI, asked  …
    (2026-11-14, the owner: "we need to remove concepts"; R-BTN-195, R-BTN-69, R-BTN-107)
- Chose a floor and a recommendation of client versions, stated by Baton on ever …
    (2026-11-17, the owner: "would allow runners and users interacting with the server using the CLI to update at their own pace"; R-BTN-197)
- Chose to keep a failed leg's last output — the agent's last lines in the leg's …
    (2026-11-17; R-BTN-131, §9.4, B-256)
- Chose leg events — typed events Baton tells a running leg, sharing the conditi …
    (2026-11-15, the owner: "can we notify the agent of the update and let it decide if it wants to re-read the ticket body or not?"; R-BTN-198, R-BTN-35, R-BTN-119)
- Chose a launcher outside Baton that ranks `launch-candidates` and starts sessi …
    (2026-11-18, the owner, "a is fine"; R-BTN-201, R-BTN-45, R-BTN-98, R-BTN-107)
- Chose to state each guarantee separately and let the repository choose, over o …
    ; since 2026-10-30 each is a condition
- Chose one active claim per ticket, and per runner up to the lower of its decla …
    Reversed 2026-10-13's one claim per runner.
- Chose a closed world: a ticket is claimable only after a post names it, which  …
    Reversed 2026-10-16's choice.
- Chose one way to ask a person — a person's leg, answered by a `std:decision@1` …
    Reversed 2026-10-15's and 2026-10-20's choices.
- Chose, under `cooperative`, to call what Baton owns — positions, course histor …
    Reversed 2026-10-16's and 2026-10-18's choices.
- Chose to list B-129's `position-disagrees` only on the dashboard's Sync screen …
    the 2026-11-01 ruling keeps position discrepancies off Needs you
- Chose to prune a purged ticket's claims, legs and activities with R-BTN-149's  …
    production passed the platform's daily read limit on 2026-11-14
- Chose a ticket source made of a reader and an optional writer — `file`, `withd …
    , so 2026-11-01's ruling stands
- Chose a state version every write moves, liveness excepted, and a per-runner i …
    on 2026-11-14 and 15;
- Chose capabilities matched by name — a runner deciding for itself what the key …
    It reverses the ontology and route-choice decisions of 2026-10-22, which the history keeps.
- Chose a capacity on a capability, its seats stored when a leg starts for the c …
    It replaces the seats on instances chosen 2026-10-22, which the history keeps; what it loses is
- Chose one ticket, one PR, one merge for every standard course that writes work …
    The owner, 2026-11-01: "Would it be possible to simplify the spec by eliminating this type of course entirely and tying every course to a ticket file in Git?"
- Chose Baton as the one authority on a ticket's position, git facts moving a ti …
    regression detection is retired, a disagreement being
- Chose every statement Baton receives about the work, whoever states it, to be  …
    `inputs.answers` is retired into the `attestations` entries
```

**From the rules and the open questions:**

```text
01-what-baton-is.md: … es no git itself (R-BTN-171). The division of labor is fixed
    (the owner, 2026-10-22)
01-what-baton-is.md: … by scanning branches, is not how Baton is meant to be used
    (the owner, 2026-11-03)
02-deployments.md: … and a staging instance would hold nothing and test nothing
    (B-224; the owner, 2026-11-09)
03-repositories-and-forges.md: … QLite or an export: Baton's server is trusted with them
    (§12.8; the owner, 2026-11-01, "Drop it":
04-tickets-syncs-board.md: … written on the `**Requires:**` line. - **The landing**
    (B-176, the owner, 2026-11-03: "Yes" to filing new tickets in a PR)
05-courses.md: … e server learns the leg ended as it learns every leg,
    by the claim's end — the owner, 2026-10-22)
07-conditions.md: … ket, queues no outbox entry and withdraws nothing for it
    (the owner, 2026-11-01)
07-conditions.md: … **Deliverers are runners.** No key role exists for delivery
    (the owner, 2026-11-01, "Couriers into runners")
08-runners.md: … 's death always leaves a line:** on SIGTERM, SIGINT, SIGHUP
    (B-109: a closed terminal's hangup, found live 2026-10-24)
08-runners.md: … ment holds.** The `BATON_*` names below are the only names:
    the transition's `IR_BATON_*` aliases were removed by the release that closed B-97 (2026-10-22),
10-checks.md: … ns from the protected default branch suffice without it
    ("Forge checks suffice", the owner, 2026-11-01; R-BTN-183)
12-security.md: … ver in the object (§2.1). Baton's server is trusted with it
    (§12.8, the owner, 2026-11-01: a compromised
12-security.md: … y-model.mdx`), is recovered by B-125's runbook, not resisted
    (the owner, 2026-11-01, "Out of scope")
12-security.md: … ranges says; commits carry no signature Baton requires
    (the owner, 2026-11-01, "Remove until designed": a host-side signer
12-security.md: … e, concluded `success` at `H` (never `neutral` or `skipped`)
    ("Forge checks suffice", the owner, 2026-11-01)
12-security.md: … nting, and may **tighten, and undo its own tightenings**
    (the owner, 2026-11-01)
15-verification.md: … able. **The report is advisory, never a merge requirement**
    (the owner, 2026-11-06: a report costs
16-adoption.md: … is bypassed; R-BTN-188's mark carries this past the deletion
    (the owner, 2026-11-01, B-165's review default)
92-open-questions.md: … estions." --- ## Open questions - **§12.8's remaining items
    (the fifth adversarial review, 2026-10-29)
92-open-questions.md: … er holds" would need defining per kind (requests, commits);
    the signer is not designed, and `authorship: signed` left the specification with it (2026-11-01).
92-open-questions.md: … job restores the npm cache the test job saved: tracked
    in B-135 item 3 (the owner, 2026-10-29), so the deploy job restores no cache. (B-110 and the standard `review.md` running tests in a review leg are no longer open: the standard courses are written for the `cooperative` preset (R-BTN-131, 2026-10-29), and the courses that must not run branch code in a review are the deployment's.)
```

### Removed by the simplification of 2026-11-19

Rationale, dates and procedure taken out of the section files when the review of 2026-11-19 (`docs/review/spec-simplification-review-2026-11-19.mdx`) was applied. Unbuilt designs moved to `spec/proposals/`, not here.

#### From the editor of conditions's sections

##### R-BTN-12 (owner state outlives the board)

A ticket re-filed under a new id is a new ticket and carries no hold: a hold binds a ticket only
as firmly as git keeps its id, and that residual risk is accepted. Owners see it on the
dashboard's course screens and by `baton.ticket-dropped`. (Removed from the rule body 2026-11-19.)

##### R-BTN-178 (seats)

Seats keep cooperating workers from colliding; they confine nothing (values 12): Baton cannot know
what a runner really uses. One pool per tenant is the accepted cost of counting seats by
capability name; a repository that must not share a pool uses a name of its own. One machine's
singleton (a browser session one agent at a time may drive) is the runner's own business: its
capability carries a `lock` in the runner's configuration (R-BTN-121) and Baton counts nothing
per host. (Removed from the rule body 2026-11-19.)

##### R-BTN-167 (`stalled_s`)

`stalled_s` was a per-leg field (default 259,200 s, 60 s to 30 days) that no course used; the
code holds the stalled time as a constant of 72 hours, and the spec now says so (2026-11-19).

##### §6.6 (the gates)

Rule 6 is retired (`human-operator` is a runner's own statement, checked by rule 4 like any
capability, R-BTN-121) and rule 12 was never used; the table no longer carries either row. Rule
`executor` (`executor-refused`) went with `executor.builtin: refused` (the owner, 2026-11-19).

##### R-BTN-76 (the `resource` prerequisite and block)

The owner ruled on 2026-11-19 that the `resource` prerequisite and block are to be removed
(no course lists a resource in `requires.resources`; readings stay, served as advice). The rule
body says "To be removed (the owner's ruling)" without the date, because `check:spec` refuses a
calendar date in a section file.

#### From the editor of foundations's sections

##### foundations — text removed from §1–§3 that may be a decision's only record

##### R-BTN-97 (retired)

A machine that is neither a CI sandbox nor a runner either runs the sync as an unprivileged user
in a container holding no credential but the sync key and reaching only Baton's origin and the
forge, or runs `baton repo sync --defaults-only` (R-BTN-134). This is the operator's obligation;
Baton cannot see which runner posts, and a sync key's reach bounds the harm to one board.

##### R-BTN-73 / R-BTN-95 — the merge dispatch and the webhook path's backstop (B-89)

The merge trigger fires when the workflow's `schedule` does not: 14 runs of a `*/15` cron in 51
hours (2026-10-22T10:22Z to 2026-10-24 13:34Z), gaps of 2–5 hours, measured on the workflow's own
history. The delivery names only `repository.full_name`, so the pull request's base branch is not
read: a merge into another branch of the same repository sends the same sync. It is dispatched
whether or not the repository has cut over: the reason for holding a sync back (the mirror writes
git after the cutover) does not hold for a sync that carries no mirror write. The backstop's
comparison is strict (`last_dispatch_at` under `now` less 10 minutes), so a stamp is never due on
the tick that wrote it; the alarm is armed for `last_dispatch_at + SYNC_STALE_MS`. A row exists
only where the App's deliveries led the path to a repository. The schedule adds independence of
the App and is not assumed to fire.

##### R-BTN-73 — the mirror's own pushes (never built; `mirror_pusher` is in no code)

While the repository has a mirror, a push whose pusher is the repository's `mirror_pusher` — the
forge account the mirror pushes as, set by the administrator with the mirror — and whose head
commit's author email is the mirror's is dropped, so a mirror write never triggers a sync. An
author email alone, which any pusher can set, drops nothing. R-BTN-47 listed `mirror_pusher`
among a repository's fields.

##### R-BTN-66 — why two values are not owner settings

The human-only identity, `human_identity`, is a knob of the policy (R-BTN-188), since only a trust
rule reads it; the check App's id, `check_app_id`, is an instance setting (§12.7), one App for the
tenant. `pushers` stays an owner setting although it says whose words count (R-BTN-139): it lists
forge authors, so adding one is a loosening that `approvers.policy` governs (R-BTN-186).
R-BTN-66 also carried a hand-kept list of every owner and administrator setting, replaced by a
citation of §13.

##### R-BTN-2 — was "cutover requires Workers Paid"

Workers Free allows 100,000 Durable Object requests and 100,000 SQLite rows written a day and
fails further operations until 00:00 UTC. A deployment holding a cut-over repository runs on
Workers Paid, because a quota outage then stops all claiming.

##### R-BTN-37 — vendoring procedure

The shared modules are `baton.mjs`, `vocabulary.mjs`, `sessionUsage.mjs` and `batonSync.mjs`,
shared with docs; `npm run vendor` re-copies them from a sibling `docs` checkout, and the suite
also checks against the sibling's current files where one exists. R3-1237 moves core's decision
library into `src/core/` and ends the vendoring of provider tables.

##### §2.1 — the instance

immediately.run's own instance is `https://baton.immediately.run` (provisioned by R3-1208), the
only deployed instance; deployed by a GitHub Action on `main`. A staging instance would hold
nothing and test nothing.

##### R-BTN-96 — how the GitHub adapter reads

It lists PRs over REST and reads live tickets' PRs over GraphQL, at most 25 PRs a query per
repository (head-commit check runs through check suites, latest run per check; commit dates;
reviews; issue comments); an overflowing first page or a head read at another commit is read over
REST in full. A fine-grained token on a private repository cannot read check suites (B-226).
Built: B-29, B-35, B-226.

##### R-BTN-98 — the sidecar's leg-run record (not found in code)

The sidecar writes one record per leg run (ticket, leg, run, claim nonce, estimate, measured
tokens and spend per model, wall time, peak disk) beside the transcript.

##### §2.3 — write-budget estimate

Each signed request writes two rows (a `request_nonces` insert and its prune 11 minutes later). A
ring adds at most one heartbeat. A condition's raise is two writes and its settlement one. At the
envelope that is about 330,000 row writes a day.

#### From the editor of people's sections

##### History removed by editor "people" (§11 and the OAuth companion), 2026-11-19

##### R-BTN-127 — the renamed commands

The command table of R-BTN-127 replaced these names: `baton request`, `baton tickets …`,
`baton board`, `baton attest`, `baton admin repos`, `baton admin revoke`, `baton admin resync`,
`baton admin resource set`, `baton owner grants`, `baton owner key grant`, `baton owner key
create`, `baton owner override`, `baton owner resolve`, `baton owner route`, `baton owner ticket
adopt`, `baton owner bars follow`, `baton owner owners add | remove`. The rule said they "exit 2
with a `renamed:` line naming the new command until no caller uses them (the history's
Migrations), as the twelve names before them did. No alias stays." The `renamed:` line is not
built; the CLI as built still answers several of the old names (`baton board`, `baton tickets`).

##### R-BTN-13, R-BTN-57, R-BTN-155 — key custody advice (removed: Baton cannot enforce it)

- R-BTN-13: "A machine keeps its key as well as it can: in a hardware key, a Secure Enclave
  P-256 key, or, for a cloud environment, the secret `BATON_KEY`."
- R-BTN-57: "An administrator key is out of every agent's reach. It is a key of its own, never
  added to an ssh-agent that agent sessions can reach, and preferably touch-required
  (`ed25519-sk`), so no process signs with it unattended. `baton admin` signs with the key file
  (`-i`). Owner keys are kept out of agents' reach the same way, because they grant keys and add
  owners." Also: "Durable Objects Data Studio is not used, and a local operator who edits the
  SQLite file bypasses validation at their own risk."
- R-BTN-155, "What the confirmation protects": "A same-user process can read a browser's cookie
  jar, so a session is the browser profile's; the confirmation keeps a stolen session from an
  authority-changing act only while the minting key needs a touch. An API-key or plain SSH key
  that a same-user process can reach confirms as well, which is why R-BTN-57 keeps administrator
  and owner keys out of agents' reach."
- R-BTN-159: "A signature leaves nothing reusable in a captured request; an API key works for
  whoever reads it until it is revoked. That is the holder's trade."

##### R-BTN-155 — built against the rule as written

At this edit the code signs an administrator in by a one-time link (`POST
/v1/admin/login-links`, 5 minutes) and keeps a 12-hour session (`src/core/admin.ts`); the rule
described sign-in by a confirmed code, owners' sessions, a 4-hour session and confirmation
codes, none of them built. §11.4 now states the built behaviour and the design is in
`spec/proposals/people-and-dashboard.md` §3.

##### BATON_MCP_OAUTH_SPEC — Decisions, with their dates and rationale (as they stood)


- Chose standard OAuth consent on Baton's dashboard, the owner signed in (R-BTN-155) in the
  browser that started the request, over the first draft's design, in which the page showed an
  eight-character code, an owner approved it with `baton owner mcp-key approve` and the owner
  key, and the page collected the redirect by polling `POST /v1/oauth/requests`. That design
  handed the authorization code to whoever polled, so any HTTP client could open a request,
  send an owner its code, and redeem the approval with its own verifier: device-code phishing,
  against which redirect-URI checks and PKCE protected nothing. Consent in the browser that
  asked sends the code only to the client's registered redirect in that browser. It costs an
  owner's dashboard session at consent and the delegation of a grant to a non-owner (owner
  decision, 2026-10-20; R-BTN-172 §5).
- Chose a static consent page whose same-origin `fetch`es carry the `SameSite=Strict` session
  cookie over relaxing it to `Lax` or adding a consent cookie: the cross-site navigation carries
  no authority, and R-BTN-16's two cookies stay the only ones (2026-10-20; R-BTN-172 §6).
- Chose approval of `read` and `ticket.hold` without R-BTN-155's confirmation code, and
  `leg.stop` only with it (since 2026-11-02, every destructive id — `ticket.cancel` with it —
  and the approving session's key an `approvers.members` approver; B-166 part 3): a session already reads and holds without confirmation, an owner on a
  phone can then connect Claude, and the grant's longer life is bounded (90 days, 7 idle days),
  listed with `client_addr` and revocable. The cost is that a stolen session can mint a read and
  hold grant that outlives it, the exposure R-BTN-155 already accepts for an API-key owner
  (2026-10-20; R-BTN-172 §5).
- Chose the expected re-consent cadence: a connection used weekly lives to its lifetime (30 days
  by default, 90 at most), one idle 7 days or whose minting key is rotated ends, and re-consent
  is one browser approval, from a phone where its browser is signed in (2026-10-20; R-BTN-172 §7).
- Chose a grant that is an `mcp_keys` row created at the code's first redemption, its tokens
  naming it by an immutable `id`, over OAuth grants with an authority of their own or a grant
  minted at approval: one authorization path, one listing, one revocation, and no orphan grants
  from unredeemed approvals (2026-10-20; R-BTN-172 §7).
- Chose a challenge naming all three scopes and consent defaulting to `read`, over a `read`
  challenge, which no Claude client widens, and over granting what the client asks: the owner,
  not the client, adds `ticket.hold` and `leg.stop`; no step-up challenge, so no `403` reveals a
  tool (2026-10-20; R-BTN-172 §2, §7). Since 2026-11-02 the challenge names `read` and every id
  R-BTN-186 admits to a delegated key, and the owner adds each write the client asked for
  (B-166 part 3).
- Chose opaque access tokens looked up on each call over JWTs: Baton is its own resource server,
  and revocation is immediate (2026-10-20; R-BTN-172 §8).
- Chose refresh families with 60-second siblings over strict single use, which a timed-out
  refresh would turn into a lost grant, and over a grace window that silently kills a
  successor, which hides a theft inside the window (2026-10-20; R-BTN-172 §8).
- Chose that only a successful redemption consumes a code, and only the correct verifier
  revokes on reuse, so a leaked code is no kill switch (2026-10-20; R-BTN-172 §8).
- Chose Client ID Metadata Documents first and dynamic registration kept, bounded, for older
  clients; public clients only (2026-10-20; R-BTN-172 §3).
- Chose exact redirect URIs an administrator lists, loopback always allowed, over allowed hosts,
  which admit any open redirect or observable page on them (2026-10-20; R-BTN-172 §4).
- Chose no CORS: browser-page MCP clients cannot connect; Claude's clients are servers and
  native apps (2026-10-20; R-BTN-172 §2).
- Chose that `api_keys: false` makes OAuth clients re-consent rather than resume, since a client
  discards a refresh token answered `invalid_grant` (2026-10-20; R-BTN-172 §9).


##### BATON_MCP_OAUTH_SPEC — revision note, client observations and open questions removed

- "Revised 2026-10-20 after its adversarial review: consent moved from an owner key approving a
  code to standard OAuth consent on Baton's dashboard."
- Observations of one client's behaviour, removed from the rules (B-73's manual check owns
  them): Claude Code reaches a loopback origin, hosted Claude does not; Claude uses Client ID
  Metadata Documents when the metadata advertises them and `none`, and falls back to dynamic
  registration; Claude Code's document is `https://claude.ai/oauth/claude-code-client-metadata`
  (fetched 2026-10-20: `http://localhost/callback` and `http://127.0.0.1/callback`, no
  `Cache-Control`); hosted Claude's callback is `https://claude.ai/api/mcp/auth_callback` and
  may move to `claude.com` (support article 11503834; the slug-less link returned `404` on
  2026-10-20); Claude waits 30 s on a refresh (10 s and 30 s timeouts); hosted Claude calls from
  one egress range, `160.79.104.0/21`, which is why the token limit is sized for a team behind
  one address and the token endpoint counts no per-IP failure; Cloudflare's `fetch` reaches
  public addresses only (to be confirmed for Cloudflare-proxied hosts); where Cloudflare Access
  fronts the dashboard it is bypassed on `/v1/mcp`, `/v1/oauth/*` and `/.well-known/*`.
- Accepted risk, removed as rationale: "An owner's session can make the Worker `GET` a public
  `https` URL; that blind fetch is accepted."
- Sources removed: Anthropic, "Authentication for connectors"
  (https://claude.com/docs/connectors/building/authentication) and "Lazy authentication for MCP
  servers" (https://claude.com/docs/connectors/building/lazy-authentication). The MCP revision
  cites draft -00 of the Client ID Metadata Document; nothing relied on differs in -02.
- Open questions removed (unverified client behaviour, for B-73's manual check):
- **Consent inside Claude's browsers.** Unverified: how long hosted Claude's popup, the mobile
  apps' authentication session and Claude Code's loopback listener wait while an owner signs in,
  and whether the mobile session shares the system browser's cookies (an ephemeral one would
  need a sign-in every time). B-73's manual check records what it finds.
- **Hosted Claude's client document.** Its URL and contents are unverified; a URI it lists outside
  `oauth_redirect_uris` is ignored, not fatal.

#### From the editor of security's sections

##### History removed from §12 (editor "security", 2026-11-19)

##### §12.7 the check App
- Why the check App's key is never in Baton's secret sink and branch protection names it, never the dispatch App: "the merge check is a gate against Baton as much as against any token" (R-BTN-115). Removed from §12.7 as rationale; it is the one separation kept against a compromised Baton, beside "Baton's server is trusted".

##### R-BTN-188 (the repository policy)
- "Three values that were knobs are constants": `refs/baton/*` open to every writer (GitHub cannot restrict it), `baton-legs/*` open to `runner`, `trusted-runner` and `human`, and where leg state lives follows where the PRs the course reads live (R-BTN-190). The rule now states the first two in R-BTN-180 *Refs* without the lineage. (`src/core/policy.ts` still carries `refs.baton`, `refs.legs` and `leg_state` as knobs.)
- `human_identity` (B-182): it names one identity, so a human's merge or verdict on a code repository on another host cannot be told from a pusher's; per-host human identities were left to a later ticket. The refusal stays in the rule; the "later ticket" note was removed.
- Break-glass: "so `human-gates` promises what it says" — the reason a `BATON_HUMAN_KEYS` line that does not meet `hardware` satisfies nothing on a repository that requires it.
- `protected` does not claim `human-gates` because under `human_key: any` a human-only list is a promise about key custody (now stated once, in R-BTN-185).

##### R-BTN-189
- Why Baton enforces a broken floor itself and never by asking runners: "an ordinary `runner` grant may share its host with the code it builds, so a check it promised to make proves nothing."
- Why nothing is signed: "the read is signed by nothing and pinned by nobody"; an attestation "carries no signature of its own, since nothing outside Baton verifies one"; "the claim response carries no roll-back check"; recovery of a compromised Baton is B-125's runbook (reach 0 of docs/security-model.mdx).

##### R-BTN-183 (moved to spec/proposals/security.md)
- Commits carry no signature Baton requires: "a host-side signer is not designed, and a runner's own key would sign whatever a hostile leg on its host wrote."

##### R-BTN-186
- The argued cases removed from the delegated-key rule: an expedite reorders and tightens nothing, so it stays the owner's; a cancel is undone by no one, its `cancel` leg running its course (R-BTN-168); a stopped leg needs no undoing, being claimable again at once (R-BTN-119); an answer moves a ticket (R-BTN-116). Provenance: B-124, B-156.

##### Ruling 5 (removed outright, not moved)
- Per-run domains: the `domains.per_run` knob, run labels (`run_label` on `advance`, the `run_labels` table), the refusals `label-missing`, `label-unlisted`, `label-reused`, `label-unexpected`, and the labelled-run clauses of *How runs compare*, supersession and the `std:wrote@1`/`std:ran@1`/`std:review@1` values.
- `executor.builtin: allowed | refused`, its dry-run `stops.runners`, and "the one executor a policy may refuse a trusted leg is `builtin`".

##### Deployment duties removed from §12.8 (now one "not observed" list)
- R-BTN-180 *Secrets and privileged jobs* and *The everyday forge identity*; R-BTN-185 *Two forge identities* and the key-custody sentence; R-BTN-182's install by tarball and shrinkwrap and "its credential is human-level"; R-BTN-183 "Baton records this; the deployment makes it true" (no command execution in review legs, domain reset); the checker's placement ("never as a workflow and never beside a merge runner"); the per-forge protection how-to (personal accounts, GitLab Free deploy keys, gitolite, the App's permissions, Enterprise audit log); the advice to put `**` in `paths.protected` for a deployed default branch; the worked example (a course that turns a merged spec into tickets).

#### From the editor of tickets's sections

##### §16 Adoption — text removed 2026-11-19 (docs has cut over)

###### §16 preamble, §16.1 'What the cutover does' and Preconditions, §16.2 rollout table, §16.3 mirror workflow details (as they stood at 088026b9)

**This section is an appendix with an end.** Everything in it serves one migration: a
repository that coordinated its claims through git before Baton — the reference deployment's
docs — moving onto Baton, and readers of that repository's git claims while they still read
git. The shadow mode, the cutover, legacy runners, `reap_after` and adoption requests (§16.1),
and the git mirror with its `mirror` key, workflow and pusher (§16.3, R-BTN-93) are its
whole content. The baton repository uses none of it and no new repository needs it. It ends when
docs retires its mirror: on that day one spec change, which the history records, deletes this
section and every passage elsewhere that serves only it. The inventory is not a list kept here
but a search: everything marked *adoption* (§13, §14, §15), and every passage the impact list
`npm run spec:impact -- R-BTN-28 R-BTN-17 --term mirror --term cutover --term cut-over --term
legacy --term shadow --term adoption` returns — among them R-BTN-1's, R-BTN-2's, R-BTN-18's and
R-BTN-36's sentences on the mirror and cutover, R-BTN-15's `#mirror` audience, R-BTN-73's drop
rule, R-BTN-88's seal, R-BTN-93's `mirror` role, R-BTN-94's mirror wants and
`baton.mirror-late`, R-BTN-149's prune below `mirror_acked_seq`, the mirror's claim note
(R-BTN-4, R-BTN-144) and Status notes (R-BTN-12, §12.3), §11.4's cutover and adoption controls,
the `mirror` principal (§12.1, R-BTN-129) and R-BTN-68's cutover precondition, each read and
deleted or rewritten. On that day the `mirror` value of the `refs.*` knobs (R-BTN-180,
R-BTN-188) stays legal in the stored policy versions and admits no credential, since no `mirror`
key or identity remains (R-BTN-93); `baton repo protect --print` omits it, a new version naming
it is refused `invalid-params` naming the knob, and the `cooperative` column becomes the other
three writers — so no stored version changes meaning and no approver is bypassed; R-BTN-188's
mark carries this past the deletion.

A repository registered with no git claim protocol of its own starts cut over and needs
nothing here. A repository that already coordinated through git — the reference deployment,
docs, with its `claim.sh` — moves to Baton in steps, and may keep a git mirror for readers
that predate Baton. What a cutover changes in docs' own text is in docs'
`BATON_DOCS_DEPLOYMENT` §15.
  - **After it** the git claim tool reads the mode from `GET /v1/runner/mode?repository=`
    (`{mode, cutover_at?}`; the heartbeat carries `mode: {<repository>: shadow | cut-over}`)
    on every run and keeps a local sticky marker (`~/.cache/immediately-run/baton/cut-over`)
    that nothing removes, so a checkout that has seen cutover never claims through git again,
    reachable or not. For docs, `scripts/data/baton.json` carries `"cut_over": true` as a
    hint for a fresh clone, and CI flags any commit that changes it, and any claim commit the
    mirror did not author.
- **What the cutover does**, in order:
  1. **Drain.** The fleet's sessions stop before the flag and restart from a pulled checkout
     after, so none runs a pre-cutover claim tool; one the drain missed is reverted by the
     mirror (§16.3) and stopped by its owner.
- **Preconditions.** Workers Paid (R-BTN-2); the repository's owner bars and required bars set
  (R-BTN-67); the checked model and its trace check green (R-BTN-68); the load test passing at
  the envelope (R-BTN-87); every registered forge repository's immutable ids stored
  (R-BTN-138); legs live with their scenarios green (§15).

###### 16.2 The reference deployment's rollout

| Step | What runs | Exit | Ticket |
|---|---|---|---|
| 1. Read-only view | board sync and dashboard at `https://baton.immediately.run`; no runners, no claims | for each tier, the ready order the Tickets screen shows equals the course's own claim order on the same snapshot | R3-1208, R3-1209 |
| 2. Shadow | sidecars heartbeat; git claims are reported (§16.1) | one week in which every git claim has a Baton claim; `shadow-conflict` events and the reaps the alarm would have made are reviewed against the git-side reaper's; `locate` is recorded for every live ticket against what sessions did | R3-1216 |
| 3. Cutover | §16.1 | verified | R3-1220, R3-1221 |
| 4. Consumers | docs' git-side stale-claim sweep retires (the alarm reaps); its buffer and in-review sweeps stay, asking Baton's holder query (R-BTN-7) before acting | — | — |
A **mirror** is optional, per repository: a workflow (`mirror_workflow`, or a `mirror`-role
sync key, R-BTN-93) that writes Baton's claim events into git for readers that predate Baton. The
baton repository runs none, and work on Baton writes nothing to the docs repository, whose
tickets concern the other immediately.run projects; docs keeps its mirror for those tickets until
its readers read Baton's API, and then retires it.
- **One commit per ticket transition**, authored `Baton mirror <baton-mirror@immediately.run>`
  (with `mirror_pusher`, the identity R-BTN-73 recognises to drop the mirror's own pushes) with the event's time as
  author date (`GIT_AUTHOR_DATE`). For docs: subjects `roadmap: claim <id>` and
  `roadmap: <id> → available`, and the note `_claimed <date> — <repos> (claim <nonce>)._`.
  Nothing names the holder (R-BTN-36).
- Only claims that start at the course's start leg are mirrored; a claim resuming a suspended
  ticket, its advances and its end write nothing. An `override` setting expedite adds the
  `EXPEDITE` tag, and a `held` event writes a Status note naming its `hold_reason`, removed when
  the hold is lifted (R-BTN-12); neither changes the status.
- **Export.** Events, and each ended claim's activities and transcript pointers (runners named
  only by claim id), are appended as JSON in a fenced block to the repository's export file
  (docs: `content/plans/baton/claim-events.mdx`); the fence is a backtick run one longer than
  any in its text, at least three, and the mirror lints the file before pushing (§12.3,
  R-BTN-17).

##### R-BTN-74 — rationale removed from the ticket commands and the check (as it stood at 088026b9)

  - **What the guards trust.** The `_filed` line, `tags: [request]` and the `rules
    re-read` notes are claims the ticket's author writes in git, which anyone who can push can
    write (`docs/security-model.mdx`, reach 3); the check and the claim read them and verify
    nothing about them beyond their form, and review is what verifies them. A `_filed` line dated
    falsely, a tag written to escape the sections check, or a re-read note naming ids
    its author did not re-read is the author's false statement, which review catches, not the
    machine. The guards prevent the honest mistake — a ticket built as written after a ruling, a
    filing without its sections — and claim no more.
        The dependencies' `**Used by:**` lines are not written by a PR filing — nothing reads
        them — so two open filings that name one dependency never share a write target;
        `--direct` keeps today's one commit pushed straight to the default branch, each
        dependency's `**Used by:**` line gaining the new id once (the reverse mention), and a
        push the forge refuses as protected falls back to the PR — decided by the forge's
        answer, never by reading the policy, the B-174 Decision's order with the one departure
        its own Decisions entry records: for `new` alone, PR-first.
  - **A flag reaches a workflow with its CLI's pin.** The workflow passes a repository's pinned
    CLI only flags that CLI knows: a new flag (an outcome word, a retry) ships in the CLI, and a
    repository's workflow passes it only after `baton repo init` moves the pin to a CLI release
    that carries it. Until then the annotation alone keeps a run that posted nothing from looking
    posted — the old CLI's `busy` is still exit 0.


## Review record

*(2026-10-14 — the amendment at `295ca61b` was reviewed adversarially by a fresh agent:
NOT READY, with 4 blocking, 13 major and 2 minor findings, open decisions and suggested
cuts. Resolved in the revision that follows it:)*

| Finding | Resolution |
|---|---|
| B1 the author-family bar on review legs stops one session finishing a ticket | bars by the claimant only; `roadmap-pr` bars seats' families from `fix`/`merge`; a review with no runnable seats is `waiting` (R-BTN-60; course spec §6; G-BTN-48, -59; S-BTN-17, -33) |
| B2 "stale when not ready" releases claims at their own pushes | stale only on a taken-away ticket or a `not-yet` leg (R-BTN-35; G-BTN-59; S-BTN-34) |
| B3 hook awaits break serialisation | three phases, gates re-checked in one transaction after the hook; both hosts interleave alike (§3, R-BTN-52, R-BTN-55; G-BTN-60; S-BTN-35) |
| B4 cross-repository merge undefined; limit before weight; no rank when suspended | R-BTN-61; per-group limit; every ticket with a ready leg ranked (§7.1, §7.2; G-BTN-61; S-BTN-26) |
| M5 tags self-reported | said so; grants may require tags (R-BTN-60, R-BTN-58) |
| M6 the gate's inputs are agent-pushable | path rule widened to `.baton/**`; the residual risk of imported board code stated (§10.3) |
| M7 owners escalate through global credentials | capabilities per grant, `human-operator` administrator-only, unique hostnames, `conflict` (R-BTN-58, R-BTN-13; S-BTN-32) |
| M8 administrator key in agents' ssh-agent | separate, touch-required key, refused in any other role (R-BTN-57) |
| M9 Ed25519 cannot live in the Secure Enclave | P-256 and `sk-` keys (R-BTN-13, §6.4) |
| M10 incomplete signature profile | `@authority`, empty-body digest, fingerprint `keyid`, SSHSIG namespaces (R-BTN-13; S-BTN-30) |
| M11 three board payloads | one normative board post (§7.1); `.baton/**` in the triggers |
| M12 schema vs prose | `course_json`, per-repository `held_snapshots` and events, event kinds, `hold_reason`, step kinds, `leg_key`, comments, actors, login links and sessions (§4) |
| M13 rule numbers with old meanings | renumbered references; `qualifyingPair` is docs code (§7.2, course spec §6) |
| M14 superseded text | frontmatter, §2, §2a, §6.12, §10.2, §13a, §15, Decisions, Open questions cleaned; §7.3 moved |
| M15 hook refusals bypassed by naming a ticket; the impossible push-to-sync refusal | hooks run on every claim (§2c, §6.2); scheduled suspensions instead (course spec R-BTN-21) |
| M16 multi-repository branch names, dispatch and skills version | `branch_pattern` and the branch-holder query (§6.3); a GitHub App (§10.3); course version (R-BTN-22) |
| M17 the live view crosses repositories | hook input scoped to its repository; probes bound to repositories; `reasons`/`advice` capped and labelled (R-BTN-52, R-BTN-53, R-BTN-54) |
| m18 scenarios contradict rules; m19 dangling references | S-BTN-8, -10, -11, -20, -24, -28 fixed; blob caps in §10.4; R-BTN-39 defined; §5 heartbeat settings |
| Open decisions | hook limits, module format and re-posting (R-BTN-51/52); `score`'s type; cache invalidation; `launch-advice` input (§11); `key_pattern` and positions (R-BTN-51); `hook-failed` events; "at the time" (R-BTN-46); credential ids; login links; seat ranking through advice (course spec §5) |
| Cuts | §7.3 split out; the reference repository dropped; `launch-advice` and `weight` kept (Decisions) |

*(2026-10-14 — a second fresh reviewer read `b8774978`, both specs: NOT READY, 4 blocking,
9 major, 5 minor. Resolved together with the owner's direction that courses must evolve
without Baton (§2d):)*

| Finding | Resolution |
|---|---|
| B1 legs never refresh from PR activity; snapshots ordered by docs commit only | the sync always runs its courses (§7.1); R-BTN-62 observations; R-BTN-63 the holder vouches at `advance` (G-BTN-62, -63; S-BTN-17, -36) |
| B2 suspensions can never be confirmed by ancestry | R-BTN-10 by observed legs; `ended_at_sha` an optional pointer (§4, §6.5, §6.7; G-BTN-6, -44) |
| B3 R-BTN-5 releases released or reaped tickets | R-BTN-5 checks the claim's leg in git for every claim (S-BTN-36) |
| B4 the re-check refuses the holder; rule 9 strands held claims | `advance` re-checks only the gates that bind a holder, excluding its own claim; rule 9 at claims only; R-BTN-65 (§7.2; G-BTN-63) |
| M5 the forecast's inputs are missing | ended claims' reports for `report_horizon_h`; probe readings per repository (owner) (R-BTN-52, R-BTN-53; course spec §2, §4) |
| M6 course code still vendored | R-BTN-37: vendoring is a migration state; results posted instead; boundary test over all of `src/`; `qualifyingPair` split (course spec §6) |
| M7 other awaits | §3 names the two awaits; `request_id` and nonce in the phase-3 transaction; the local queue serialises the alarm (R-BTN-55) |
| M8 no replay cache for administrators and owners | `request_nonces` by fingerprint (§4; G-BTN-55) |
| M9 cloud containers share a key | a key registers a name, an environment's for its containers (R-BTN-13, §5, §6.4) |
| M10 owner keys reachable; `required_tags` unworkable | one role per key, owners out of agents' reach (R-BTN-57); `required_tags` dropped |
| M11 `implement` while `in-progress`; legacy legs | R-BTN-5 (`implement` ready while `available` or `in-progress`); legacy claims in the first leg (§4) |
| M12 branch collisions | `{repository}` required in every pattern once a second repository registers (R-BTN-51) |
| M13 cookie tossing; login CSRF | `__Host-` cookie; Origin and JSON rule on `/v1/login` (R-BTN-16) |
| m14–m18 | one `course_id`; `expedite` column; `evidence` dropped; SQL orders resume first, one row per ticket; grants stored expanded; `handed-off` a detail; G-BTN-44 wording; R-BTN-54 and the App's reach stated; management read-only on the dashboard; Advice view input; `gatesFor` gone; hooks not `protocol_files`; course-owned activity kinds; cutover per repository |
| Overreach | `required_tags` cut; S-BTN-31 runs a parity subset locally; probes kept — the owner's Pi is the reason |

*(2026-10-14 — a third, focused reviewer read `ba6d7005`: NOT READY, 3 blocking, 7 major.
Resolved with the owner's directions that agents can change anything in git (R-BTN-66) and
that Baton does not fortify git's security model:)*

| Finding | Resolution |
|---|---|
| B1 `done` ends never confirmed (the closure is seen before the end) | `closed_tickets` kept after the rows go; `done` confirmed from the recorded closure or absence (R-BTN-10; S-BTN-40) |
| B2 the stale rule kills vouched claims; syncs post stale checkouts under new numbers | no `not-yet` staleness while a vouch is unconfirmed (R-BTN-35); number first, then fetch; no post from a strict ancestor (§7.1, R-BTN-62) |
| B3 vouched rule 1 has no positions and fails open | the sync posts every reachable leg with its bars; `advance` takes the next posted leg; `waiting` or unposted legs refused (R-BTN-63) |
| M4 one vouch slot; vouches after a release | `claim_vouches` rows that outlive the claim; claimable again only after a later observation (§6.7) |
| M5 held histories stall observations | held posts refresh legs; held rows record their observation (R-BTN-62) |
| M6 sync liveness; partial acceptance | an Actions `concurrency` group; posts accepted or refused whole (§7.1) |
| M7 the forecast's inputs | reports keyed per bucket; worker-level reports to every granted repository's hooks; `advance` carries course data (R-BTN-52; course spec §2) |
| M8 renamed legs strand tickets | `released:course-changed`; renames must raise `min_worker_version`, enforced by the test kit (R-BTN-64) |
| M9 core still fixes tier names, harnesses, reviewer parenting | ceilings per repository; harness a label; parents named by the reporter (§4, §5, §6.9) |
| M10 agents can disable course gates and detection | owner: agents can change anything in git, and Baton does not fortify git's security — owner limits live in SQLite (R-BTN-66/67); commit and marker signature checks withdrawn (R-BTN-46); `min_worker_version` defaults to `version` unless a trailer says why (R-BTN-65) |
| m11–m15 | leftovers removed; per-repository cutover in schema and API; counter semantics (last handed out, strictly greater); `POST /v1/sync/observation`; `leg: unknown`, `bars` and `vouches` in the heartbeat; `vouch-flagged` events; evidence pushed before `advance` |

*(2026-10-14 — a fourth reviewer read `4e5ab93f`: NOT READY, 2 blocking, 8 major, 5 minor.
Resolved together with the owner's course file of stations and legs (§2e), the runner
(§6.13) and webhooks (R-BTN-73):)*

| Finding | Resolution |
|---|---|
| B1 `advance` cannot skip a conditional leg; unposted legs stall it | the course file: an `advance` names any leg leaving the claim's station, loops included; no positions, pre-posted legs or vouches (R-BTN-63, R-BTN-69) |
| B2 the sync cannot see owner bars | `POST /v1/sync/observation` returns them; setting or lifting a bar dispatches a sync; hooks receive them (§7.1, R-BTN-52, R-BTN-67) |
| M3 a claim-only bar applied at advances | only `claim+advance` bars join at an advance (§7.2) |
| M4 required bars hit legs posted ahead; M5 their grammar and renames | required bars name a leg, apply when it leaves the station or is advanced into, and a course file that drops their leg is held (R-BTN-67) |
| M6 the course-change end contradicted itself | `released:course-changed` everywhere; `renamed_from` carries claims over (R-BTN-64) |
| M7 suspensions had no resume record | every end writes one (R-BTN-24) |
| M8 the query lacked "a sync since the last end" | in the SQL (§7.2) |
| M9 leftovers | tag evasion stated as undetected; S-BTN-11, `required_tags`, `.baton/baton.json` fields, the trailer name and `release-tagged` fixed or removed |
| M10 owner-bar plumbing | heartbeat bars carry `legs`, `applies` and times; `reason` a short id that is the release reason; `release_holders` follows `legs`; §10.1 lists bars and settings |
| m11–m15 | tiers posted by name, stored by position, the ceiling a parameter; admin API sets `tiers`, `weight`, `cut_over`; `closed_tickets` needs a newer observation and is cleared when a ticket returns; accepting a held history accepts its newest post; the owner's expedite override is not cleared by git |

*(2026-10-14 — a fifth reviewer read the stations revision at `0d4ef0e4`: NOT READY, 4 blocking,
11 major, 5 minor. Resolved:)*

| Finding | Resolution |
|---|---|
| B1 `advance` moved the claim to a station the work had not reached | a claim is at the last station reached; `advance` finishes the running leg and starts the next; an end names the station really reached, `reached` saying which (R-BTN-63, R-BTN-71, §11) |
| B2 `max_runs` double-counted after a sync | runs counted from the claim's `start_path` plus its own `claim_legs` (R-BTN-63, §4) |
| B3 required bars refused one-session work | the holder passes `bars` with an `advance`; required bars check posted plus declared bars, and a later snapshot lacking them is listed (R-BTN-63, R-BTN-67) |
| B4 webhooks re-triggered the sync | the sync's and mirror's own events are ignored; deliveries deduplicated; one dispatch per repository per 30 s (R-BTN-73) |
| M5 no webhook endpoint or principal | `POST /v1/github/webhook` in §3, §3a, §10.1, §11; App installation on code repositories by owners |
| M6 off-graph by station | a new path must extend the old by edges, or go backwards (§2e) |
| M7 confirmation in loops | station and path length together (R-BTN-71, R-BTN-10) |
| M8 staleness by path | a claim is ended stale only when the ticket is taken away; a backwards path is flagged to the holder and, after 30 minutes, the owner (§2e, R-BTN-35) |
| M9 the holder could not see readiness | claim, heartbeat and `advance` responses carry the latest snapshot's next legs (R-BTN-70, §11) |
| M10 runner gaps | the first leg is the first ready leg; a release aborts at a safe point with a hand-off; a course change ends `released:course-changed`; `handoff` required (R-BTN-72) |
| M11 leg sessions as children | `IR_BATON_PARENT` and `IR_BATON_STATE`: the runner's state file read-only for fence and bars, its spool for activities; leg skills never claim, advance or end (R-BTN-72, §6.8) |
| M12–M14 required-bar grammar, overclaim, S-BTN-37 | one form `{leg \| *, except?, tag_prefix}` following `renamed_from`; its limits stated; S-BTN-37 removes a leg and its station together |
| M15 legacy claims | start at the posted station with the posted path (§4, §13) |
| m16–m20 | leftovers removed; the gate table splits claim and advance; the toy course defined; `claim_legs.evidence` and a per-station board summary; the SQL's limit follows the default order |

*(2026-10-14 — a sixth reviewer read the fifth revision at `068e76e6`: NOT READY, 1 blocking,
8 major, 9 minor. Resolved, with the owner's approval of reading two named webhook payload
fields and of course-scoped bars:)*

| Finding | Resolution |
|---|---|
| B1 the webhook self-filter read payload fields "nothing but repository and event name" forbade | the fields read are listed — `repository.full_name`, `workflow_run.path`, a push's `pusher.name` and `head_commit.author.email`; `check_suite` dropped; the mirror's commit identity fixed (R-BTN-73, §10.1, §12; G-BTN-62, -68; S-BTN-42) |
| M2 the 30-second dispatch limit dropped a burst's tail | one trailing dispatch when the window closes, sent by the alarm (R-BTN-73, §3; S-BTN-42) |
| M3 the runner suspended on every `waiting` leg, CI included | `short_waits` in `course.json`; the runner keeps the claim up to 30 minutes on them (R-BTN-69, R-BTN-40, R-BTN-72; G-BTN-67; S-BTN-41) |
| M4 renames half-specified | requested and stored names resolved through `renamed_from`, runs counted under the resolved name, `claims.station`/`leg` rewritten on acceptance (R-BTN-64, §4, §11; G-BTN-63, -64; S-BTN-37) |
| M5 removing `adjudicate` would hold the file through the required bar's `except` | a missing `except` entry is dropped; only a missing named `leg` holds the file (R-BTN-67; G-BTN-66; S-BTN-37) |
| M6 bars per repository, not per course | `course` (or `*`) on owner and required bars — schema, API, heartbeat, CLI (R-BTN-67, §4, §10.6, §11; G-BTN-66; S-BTN-39) |
| M7 S-BTN-17 lacked merge bars; the runner's single edge dropped a result's `bars` | the advance into `merge` carries `bars`; the runner passes a result's `bars` on the single edge (R-BTN-72; S-BTN-17, -41) |
| M8 a suspension with git ahead of the claim was never confirmed | confirmed when the posted path extends the expected path by edges (R-BTN-71, R-BTN-10; G-BTN-44, -63) |
| M9 the backwards path was underspecified | backwards = shorter than git showed before; `claims.regressed_since` and how it clears; `git.regressed` and the path in the heartbeat; the runner aborts and suspends; a regressed suspension is confirmed by any later snapshot (§2e, §4, §11, R-BTN-72; G-BTN-59, -63; S-BTN-34, -41) |
| m10 holder-declared bars never compared with the sync's | `bars-mismatch` event and **Needs you** (R-BTN-63, §4, §14) |
| m11 overclaim | widening an exempt leg added to what a required bar cannot catch (R-BTN-67) |
| m12 the gate table and the advance gates omitted required bars and holder `bars` | both added (§7.2, rule 8) |
| m13 the runner released on `max-runs` | it suspends (R-BTN-72) |
| m14 default order: prose and SQL disagreed | expedite first in the prose, `id` tie-break in the SQL (§7.2; G-BTN-47) |
| m15 leftover wording | §7.1's off-graph rule by paths; "at each boundary" (×2) and the frontmatter's "suspend at a boundary" now stations; §2b's row by station and path; G-BTN-63's clause |
| m16 legacy adoption | `adopt` returns the station and next legs; the adopter's first `advance` re-enters its leg (§13, §11) |
| m17 GitHub App permissions and installation | read-only Contents, Pull requests and Issues beside Actions: write; installed by an organisation owner, not a Baton owner (§10.3, R-BTN-73, §10.6) |
| m18 webhook route budget | exempt from the per-IP limit; `webhook_deliveries` in the write budget (§3) |
| m19 a course-specific `claim.sh set --note` in core's §9 | the release leaves its course's hand-off document (§9) |

*(2026-10-14 — the formal review gate (R3-1228), round 1, on `1dae3316`: two blind reviewers,
A (17 findings: 1 blocking, 11 should-fix, 5 nit) and B (14: 7 should-fix, 7 nit), 5 shared
by the blind matcher — 26 distinct. Resolved, with the owner's directions that a Baton's
origin is configuration and that creating its GitHub App takes one command:)*

| Finding | Resolution |
|---|---|
| A0 (blocking) the matching SQL ignored the owner's expedite override | ordered by tag or override (§7.2 SQL, R-BTN-61, the default order) |
| A1 holds not re-checked at an advance | rule 3's hold check joins the advance re-checks (§7.2) |
| A2 = B1 hooks never received owner bars; the cache ignored them | owner bars in the hook input; bar changes and starts drop the cache (R-BTN-52) |
| A3 the live view could not show what a held claim spends | each active claim's ticket, its leg's course fields and its latest advance data (R-BTN-52) |
| A4 `{repository}` mandatory vs collisions failing safe | one rule: optional, collisions fail safe; the previous pattern stays matched (§2c, §4, §6.3; G-BTN-51) |
| A5 = B2 short `repos:` names vs `owner/name` | the sync posts `owner/name` (§7.1) |
| A6 = B4 the per-group limit before barred tags and refusals | rule 8's posted bars in the SQL; the query pages past refusals (§7.2) |
| A7 owners' overrides had no route | `POST /v1/owner/{repository}/overrides/{ticket}`, `set_by` `owner:` (§8, §10.1, §11, §4) |
| A8 = B11 per-kind detail schemas with no source; one organisation pinned | one generic detail rule; PR URLs of the ticket's repositories (§10.4) |
| A9 the `Origin` check named one host | each instance's `BATON_ORIGIN` (§3a, R-BTN-15, R-BTN-16, §14), with the owner's direction that Baton runs at any origin |
| A10 probes posting to other repositories | refused (R-BTN-13; S-BTN-30, G-BTN-54) |
| A11 two Decisions entries stated reversed rules | marked superseded (Decisions) |
| A12 a table row outside the table | indented (§7.2) |
| A13 the owning-item range | R3-1228–R3-1248 (§13) |
| A14 "a course outside every grant" | "a course of a repository no grant covers" (R-BTN-13; G-BTN-5) |
| A15 bar reasons and message senders | `reason` in heartbeat bars; `owner:`, `alarm`, `server` senders (R-BTN-67, §4, §11) |
| A16 = B13 the PR body described an old revision | rewritten against the head |
| B0 "the one unsigned route" | the Worker's checks named per route and credential (§3, R-BTN-73) |
| B3 markers "new since the parent" with a stateless sync | the sync posts all markers; Baton keeps `markers_seen` (R-BTN-46, §4, §7.1) |
| B5 the heartbeat after a ticket's own archive | `git: {closed}`; the runner ends `done` (§11, R-BTN-72) |
| B6 dashboard actions the spec relied on | Resync, adoption, unconfirmed completions, cutover — administrators' (§14, §11) |
| B7 the webhook self-filter by path alone | keyed on repository and path (R-BTN-73) |
| B8 `advice_overridden` vs `advice-overridden` | one spelling, the event kind's |
| B9 an owner bar's reason could be a closed release reason | refused (R-BTN-67) |
| B10 ids without a grammar | repository and local id patterns; the JSON path quoted (§4, §7.2) |
| B12 R3-1228's Spec line | updated on `main` |
| (owner) every Baton registers its own GitHub App | `baton admin github-app create`, GitHub's App manifest flow (§10.6) |

*(2026-10-14 — review gate round 2, one fresh reviewer on `0a5e9b94`: every round-one fix
confirmed, 7 new findings (4 should-fix, 3 nit), four of them opened by round one's fixes.
Resolved on the head that also adds R-BTN-74 (§2f, the owner's direction on ticket sources):)*

| Finding | Resolution |
|---|---|
| r2-0 the flat detail rule refused R-BTN-24's `resume` object | one nested `resume` key allowed (§10.4, R-BTN-24) |
| r2-1 paging past refusals had no cap | at most 4 pages per group per request, in order; the hook cache keyed by page (§7.2, R-BTN-52) |
| r2-2 the OIDC audience was an origin in one place and a host in others | `aud` is `BATON_ORIGIN` verbatim and `baton_url` the same string (R-BTN-56, R-BTN-13, §15) |
| r2-3 the App id had nowhere to live | `BATON_GITHUB_APP_ID`; how the installation token is minted (§3a) |
| r2-4 the previous branch pattern missing in three places | current or previous in §6.3 and §11; when the slot clears; a second change refused while it is held (R-BTN-51) |
| r2-5 the stats route outside the front door's list | `/v1/repositories/*` among the signed prefixes (§3) |
| r2-6 the first snapshot would flag every older marker | the first accepted snapshot only seeds `markers_seen` (R-BTN-46; G-BTN-50) |

*(2026-10-14 — review gate round 3, one fresh reviewer on `687b8082`: round two's fixes
confirmed but one (r2-4), 12 findings (1 blocking, 6 should-fix, 5 nit), most in the new §2f.
Resolved; the blocking one was then checked by a fresh adjudicator at the fixed head, as the
gate's last round requires:)*

| Finding | Resolution |
|---|---|
| r3-0 (blocking) the `pr` course read only open PRs, so a merged ticket went back to `filed` | open or merged PRs; every PR merged is `merged`, the end station; several PRs by the least advanced; closed unmerged counts as none (R-BTN-74) |
| r3-1 GitHub refuses approve/request-changes on one's own PR | a `<!-- baton:verdict … -->` line in a comment counts as a verdict; the `review` stub ends with one (R-BTN-74; S-BTN-43) |
| r3-2 a red check left `review` waiting forever | `review` is ready once checks finish, red or green; no checks counts as finished (R-BTN-74) |
| r3-3 the `pr` course file both absent and scaffolded | always in git, written by `baton init`; only the station function and ticket source are CLI defaults (R-BTN-74, R-BTN-51) |
| r3-4 `course_data` and tickets' opaque course had no source | `stations(ctx)` returns `course_data`, posted per course; `tickets(ctx)` returns each ticket's `course` (R-BTN-74, §7.1, R-BTN-52) |
| r3-5 two sync implementations | docs adopts `npx baton sync`; `batonSync.mjs` and `baton-sync.mjs` retire (§7.1, §15, R-BTN-74) |
| r3-6 round 2's previous-pattern fix needed branch names no snapshot posts | `previous_branch_pattern` lives in `baton.json`, posted with the registry and read by the local check; the course drops it (R-BTN-51) |
| r3-7 `@authority` vs the origin's host | the origin's authority, port included when not default (R-BTN-13) |
| r3-8 duplicate ids, unmapped names, `tags`, `default_course` | a duplicate or unmapped name fails the sync; `tags` a list; `default_course` defaults to `pr` (R-BTN-74) |
| r3-9 a non-`pr` course would get `pr`'s station function | only `pr`; any other course without `sync.mjs` fails the sync (R-BTN-74) |
| r3-10 the boundary test's classification of `src/defaults/` | exempt from the word scan, never imported by `src/core/` (§2b, §3; S-BTN-43) |
| r3-11 the PR body | updated to the head |

*(2026-10-15 — the blocks amendment (§2g, docs#213), review gate round 1 on `2d2e884e`: A (11
findings: 2 blocking, 7 should-fix, 2 nit) and B (10: 9 should-fix, 1 nit), 6 shared by the
blind matcher — 15 distinct. Resolved:)*

| Finding | Resolution |
|---|---|
| A0 = B7 (blocking) dependency blocks re-derived from `depends_on` and closures disagreed with docs; a third store | `ticket` blocks are the posted `blocked_by`; `ticket_deps` dropped (R-BTN-75, §4) |
| A1 (blocking) the resource exclusion sat in the gate query a claim re-runs | applied to recommendations only, after the gate query (§7.2, R-BTN-75) |
| A2 = B6 the fleet's capability counts ignored liveness and grants | "live" defined; liveness, grants and revocations change the counts (R-BTN-75) |
| A3 = B2 probes had no route or binding for resources | `POST /v1/probe/resources`, names registered per probe; readings stay opaque (R-BTN-76, §11) |
| A4 = B3 a worker's `until` uncapped; no precedence; no deletion | capped at 24 h, rate-limited; an owner's state wins; available unneeded rows deleted, 500 per repository (R-BTN-76) |
| A5 a resource name in a URL path | in the body (§11) |
| A6 = B1 `unblocked_workflow` outside the settings, the owner route and §10.3's dispatch scope | added to each; one JSON input `tickets` (R-BTN-66, §10.1, §10.3, §11, R-BTN-77) |
| A7 the recommend cache outlived block changes | a block change drops it (R-BTN-52, R-BTN-77) |
| A8 = B8 substitution for an unavailable line nothing performs | `needs` follows suspension substitution only; a rate-limited line blocks (course spec §6) |
| A9 the `repository?` field and the name rule | field dropped; the name rule in R-BTN-76 |
| A10 R-BTN-50's table | a row for blocks, resources and needs |
| B0 the long-poll as a third await | held in the Worker, re-asking the object (R-BTN-77) |
| B4 indexes not repository-scoped; no `ticket_requires` index by name | repository-scoped indexes; `requires_by_name` (§4) |
| B5 write amplification | one message per idle worker per heartbeat; the write budget (§3) |
| B9 S-BTN-44's gaps; the `resource` event | the scenario covers every source, the cap, precedence, isolation, `worker=me`, liveness and Needs you; `resource` logged on each change |

*(2026-10-15 — blocks, review gate round 2 on `04884eda`: round one's fixes confirmed; 10
findings (6 should-fix, 4 nit), three opened by round one's fixes. Resolved:)*

| Finding | Resolution |
|---|---|
| r2-0, r2-1 the Worker-held long-poll could not re-ask the object (replay check) and would cost thousands of requests a day | dropped: the `unblocked` message reaches an idle worker at its next heartbeat, at no extra request (R-BTN-77, §11, S-BTN-44) |
| r2-2 a ticket posted requiring a capability whose count was already zero got no row | the snapshot writing `ticket_requires` writes that ticket's capability rows (R-BTN-75) |
| r2-3 an owner's state with no end silenced reports for good; deletion erased owner rows | an owner's `until` is required, at most 7 days; owner rows in force are never deleted (R-BTN-76) |
| r2-4 the 500-row cap had no behaviour and could be filled with junk | worker reports apply only to names some posted leg needs; at the cap a new name is refused `quota` (R-BTN-76) |
| r2-5 `/v1/tickets/*` outside the Worker's signed prefixes | the route moved under `/v1/repositories/{repository}/tickets/{ticket}/blocks`; §3 names the routes there (§3, §11) |
| r2-6 the index before its table | moved after it; the join through `tickets` scopes it (§4) |
| r2-7 the alarm's new duties | listed in §3 |
| r2-8 §10.1's probe row | names resource availability |
| r2-9 the PR body | updated to the head |

*(2026-10-15 — blocks, review gate round 3 on `2ee50e63`: round two's fixes confirmed but one
(r2-3, half done); 4 findings (3 should-fix, 1 nit), none blocking. Resolved, with one more
change the formal model's review found (baton#10):)*

| Finding | Resolution |
|---|---|
| r3-0 `unblocked` messages fanned out to every past worker and never expired | alive idle workers only; the alarm expires them when liveness ends (R-BTN-77) |
| r3-1 the message's shape and the runner's duty | `{tickets: [...]}`, at most 20, updated in place; an idle `baton run` asks for recommendations on it (§9, R-BTN-77) |
| r3-2 the owner resource row still had `until?` | required, at most 7 days (§11) |
| r3-3 a silent probe could leave a name unavailable for good | the worker's default and cap apply to probes (R-BTN-76, §11) |
| (model) two overlapping sync runs could post an older reading under a higher number | Baton refuses a new number while one is outstanding (`sync-busy`); an old one is voided (R-BTN-62) |

*(2026-10-15 — external resources and decisions (`ce50cf50`), a fresh gate, round 1 (ids 4-A-n,
4-B-n): 23 findings after matching (1 blocking, 18 should-fix, 4 nit). Resolved, with the
owner's queue bounds (R-BTN-79) added in the same revision:)*

| Finding | Resolution |
|---|---|
| 4-A-0 = 4-B-0 (blocking) an account instance could serve one resource | `instance_serves`, many to many; the admin API takes `serves[]`; one reading sets every served resource; served resources share a schema (R-BTN-76, §4, §11) |
| 4-A-1 = 4-B-3 any granted worker could declare, and report on, any account | an account instance lists the repositories whose workers may use it; others are refused `forbidden` (R-BTN-76, §4) |
| 4-A-2 = 4-B-4 one readings row could not hold the administrator's precedence | an administrator's and an instrument's row per instance; an instrument reading during an administrator's is stored `overridden` (R-BTN-76, §4, §11) |
| 4-A-3 the fleet counts' triggers missed liveness, grants, registration and the snapshot | the same triggers as `fleet_capabilities`, plus registration; a snapshot writing `leg_needs` writes the rows (R-BTN-76) |
| 4-A-4 an unavailable reading's `until` never ended it | it lapses at `until` if sooner; the alarm fires then (R-BTN-76, §3, §4) |
| 4-A-5 recommendations ignored the asking worker's own instances | recommendations drop legs blocked for that worker (§7.2, R-BTN-75) |
| 4-A-6 the query ignored a leg's decision | the ready-leg `EXISTS` excludes it; rule 1 reworded (§7.2) |
| 4-A-7 an `advance` did not check decisions | in an advance's gates and the gates table (§7.2, R-BTN-45, R-BTN-78) |
| 4-A-8 = 4-B-10 Needs you lacked unknown instances | added, with open decisions (§14, R-BTN-75) |
| 4-A-9 = 4-B-13 §10.1 and the gates table not amended | the Worker, administrator and owner rows; a gates row for dependencies and decisions (§10.1, R-BTN-45) |
| 4-A-10 = 4-B-7 decision fields and `needs` unvalidated; the decision table's role | rules for `id`, `asks`, `url` (GitHub URLs of the ticket's repositories, else dropped), unknown legs on the whole ticket, `needs` by the name rule; decision blocks derive from `ticket_decisions` (R-BTN-78, §10.4) |
| 4-A-11 the course spec had the sync substituting seats with a function it cannot call | the sync posts the latest seats marker's models (course spec §6) |
| 4-A-12 = 4-B-12 an orphan schema comment; R-BTN-53's title | deleted; retitled; R3-1236's cites updated on `main` (§4, R-BTN-53) |
| 4-A-13, 4-A-14, 4-A-15 `blocked`'s description, `worker=me`, the cache's trigger | decisions named; `resource` blocks per worker; readings and lapses drop the cache (§11, R-BTN-75, R-BTN-52) |
| 4-B-1 the fleet block was vacuously true with no live worker | written only while a live worker has a usable instance; `other` lists `no-instance` (R-BTN-76) |
| 4-B-2 "blocked" was ticket-wide while rows were per leg | blocked: a whole-ticket row, or a row on every next leg; the events are its transitions (R-BTN-75) |
| 4-B-5 the `detail` schema's dialect and size | a named keyword subset, no `$ref`, `pattern` or `format`, 4 KB, 5 levels (R-BTN-76) |
| 4-B-6 the `unblocked_workflow` input was unbounded | 100 entries then `{truncated}`; validated ids; read with `fromJSON` (R-BTN-77) |
| 4-B-8 "one index" overstated; the unfiltered query unbounded | which answers are index-only restated; `worker_instances_by_instance`; 100 per page (R-BTN-75, §4, §11) |
| 4-B-9 S-BTN-44 did not cover G-BTN-70 | S-BTN-45 covers the edges; G-BTN-70 cites both (§13) |
| 4-B-11 the course spec still had the Pi's readings per repository | instance readings of the shared account (course spec §2) |

*(2026-10-15 — round 2 on `f32de3da` (ids 5-A-n): round one's fixes confirmed but two that
opened gaps; 12 findings (8 should-fix, 4 nit), none blocking. Resolved, with the owner's
notices and couriers (R-BTN-80) added in the same revision:)*

| Finding | Resolution |
|---|---|
| 5-A-0 "blocked" stored nowhere; the index-only claim false | `tickets.blocked_since` and `tickets_blocked`; the cost bullet says what each answer reads (R-BTN-75, §4) |
| 5-A-1 "every next leg has a row" vacuous with no next leg | at least one next leg; a held ticket is not blocked, and a claim changes it silently (R-BTN-75) |
| 5-A-2 a refused `uses` entry failed the heartbeat | dropped and returned in `refused_uses` (R-BTN-76, §11) |
| 5-A-3 "usable" ignored the instance's repositories | usable per repository (R-BTN-76) |
| 5-A-4 queue triggers missed fences, confirmations, course changes and late joiners | added; a joiner gets its rows in its own transaction (R-BTN-79) |
| 5-A-5 a claimed ticket's queue rows | removed silently with the claim; `advice-overridden` computed from `leg_queues` (R-BTN-79, R-BTN-75) |
| 5-A-6 the feeder index unscoped | `leg_queue_members`, keyed by repository, course and leg (§4) |
| 5-A-7 S-BTN-45's all-bounded variant | bounds and waiting tickets for `merge` and `adjudicate`; three rows per feeder ticket |
| 5-A-8 the decision URL a prefix test | checked after decoding, no dot segments, backslash, userinfo or port (R-BTN-78) |
| 5-A-9 `max_queue`'s range | 1 to 10,000 (R-BTN-79) |
| 5-A-10 the write budget | queue and notice writes counted (§3) |
| 5-A-11 the PR body | updated to the head |

*(2026-10-15 — round 3, the last, on `04f80a95` (ids 6-A-n): nine of round two's resolutions
confirmed, three completed here; 10 findings (6 should-fix, 4 nit), none blocking, so no
adjudication. Resolved:)*

| Finding | Resolution |
|---|---|
| 6-A-0 R-BTN-77 still fired on the first and last row | the events are `blocked_since`'s transitions; a claim clears it silently (R-BTN-77, G-BTN-70) |
| 6-A-1 "held" undefined in R-BTN-75; the grouping | defined once as rule 3's claim checks, cited by R-BTN-79; "not held and either … or …" (R-BTN-75) |
| 6-A-2 couriers missing from the signed prefixes and G-BTN-55 | added (§3, G-BTN-55) |
| 6-A-3 `inbox --all` used a route couriers cannot call; the role rule | `GET /v1/courier/decisions`; one role per key, `conflict` otherwise (R-BTN-80, §11) |
| 6-A-4 adding and revoking a courier across repositories | any repository's owners may add an existing courier key; a revoke removes only their registration and closes its notices; the credential goes with its last registration or by an administrator (R-BTN-80) |
| 6-A-5 a courier added later missed open decisions | queued at once on adding or a new `asks` (R-BTN-80, S-BTN-46) |
| 6-A-6 `remind_after` against deletion | 1 hour to 7 days; a sent notice is kept while its decision is open (R-BTN-80, §4) |
| 6-A-7 the alarm's scan | `notices_alarm` on (state, `not_before`), which holds the lease's end while claimed (§4) |
| 6-A-8 G-BTN-37's range | S-BTN-1…46 |
| 6-A-9 `closed` not a listed code; foreign and stale marks | `closed` listed; another courier's notice `forbidden`; a lapsed lease's mark accepted (§11, R-BTN-80) |

*(2026-10-15 — the owner then revised §2g's design: external resources with instances and
instrument readings replace the per-repository resource table (R-BTN-76, R-BTN-53), and human
decisions become a fourth kind of block (R-BTN-78). The revision goes through a fresh review
gate.)*

*(2026-10-13 — the draft at `01be1e04` was reviewed by two fresh-context agents: one on the
truth of its claims about existing code, one adversarially on the design. Every finding is
resolved above; this table maps them.)*

| Finding | Resolution |
|---|---|
| Claims: counts, witness liveness, claim order and expedite bound, `ROLES` unexpanded, note nonce, `none`/null requires, `OP` via tag, hourly usage, `claimedAt`/timelines read subjects, `next-available.sh` comparison | §1, §3, §7.2, §7.3, §12, §16 (fixed in `7235d14e`, carried here) |
| B1 mirror overwrites `in-review` with `available` | R-BTN-17 preconditions; G-BTN-8 |
| B2 "finish what you hold" vs reaping | R-BTN-6 fencing, R-BTN-18 |
| B3 snapshot order by committer time | R-BTN-11 ancestry CAS |
| M4 confirmation by the wrong evidence; orphaned `in-progress` | R-BTN-10 ancestry + status; cutover import (§13) |
| M5 lease ends before the work | §6.5: lease until done or hand-off; `in-review` an activity (§6.9) |
| M6 identity not bound | R-BTN-14 worker secret; R-BTN-13 capability allow-lists |
| M7 reaped session carries on | heartbeat returns the claim; R-BTN-7 fenced `claim.sh` |
| M8 hung harness pins an item | owner force-reap of any claim; unacked release reaped at 2 h |
| M9 cutover orphans; flag location; stale clones | §13 import, flag on `origin/main`, CI check |
| M10 claim not idempotent | `request_id`; one active claim per worker |
| M11 sync token power | R-BTN-15 OIDC; R-BTN-5 re-verify |
| M12 free text into git and the UI | §10.4 |
| M13 quota estimate and abuse | §3 write budget, rate limit, R-BTN-2 paid plan at cutover |
| M14 claim times for docs' process measurements | §12 author dates; §13 measurement-source row and export |
| M15 decisions left open | §6.4 sidecar, §11 API and errors, §12 mirror semantics, §13 shadow ingest |
| M16 commit volume | §1 honesty note; open question |
| m17 amendments | §15 |
| m18 data model | `usage_reports.provider_id`, running totals for two hours, `tier_ceiling` default, `session_name` required, CHECKs, "dead" = `reaped_at` |
| m19 same-site and Access | R-BTN-16 |
| m20 stale board, expedite bound, `human-operator` | R-BTN-5, §7.2 rule 2, R-BTN-13 |
| **Round 2** (re-review of `7724de2b`): B1 the cutover import violates the schema and locks legacy holders out | one legacy worker per item, `reap_after`, `kind: legacy` lease exemption, `adopt` (§13); G-BTN-19 |
| R2-B2 R-BTN-7 fences non-holder writes (witness, decision answers, Verify unblock, after a hand-off) | R-BTN-7 refuses only against a live holder or a fence-pending reap; G-BTN-16 |
| R2-M3 one lost first response locks a session out | sidecar-generated secret, idempotent first contact, re-key (R-BTN-14); G-BTN-17 |
| R2-M4 fencing covers only status writes; a hung agent can push after a force-reap | R-BTN-19 fence-before-re-issue; pre-tool hook denies push/merge/create/reconcile (§6.3); G-BTN-14/15 |
| R2-M5 false force-push alarms, shallow checkout, no bootstrap, indefinite freeze | §7.1 posts `origin/main` not the trigger, drops ancestors, `fetch-depth: 0`, null-parent bootstrap, 24-hour auto-accept; G-BTN-18 |
| R2-M6 confirmations stall; status equality too strict | `/end` dispatches a sync; any state past `in-progress` confirms (R-BTN-10) |
| R2-M7 agents can edit the sync workflow on `main`; the mirror fails `job_workflow_ref`; undeclared dispatch credential | both workflows named; honesty note and path-restricted push rule before cutover; Actions-write-only dispatch token (§10.3) |
| R2-M8 a stale clone does not obey the flag | nonce in the claim response and R-BTN-5; the mirror reverts or imports foreign claims (§12) |
| R2-m9 the secret is not a same-uid boundary; first heartbeat read as unauthenticated; two secret channels | §10.2 says what it is; token on every call; header only (§11) |
| R2-m10 a locally lost lease stays active on the server | the sidecar ends it `released:lease-lost` on reconnect (§6.3) |
| R2-m11 per-IP limit, legacy row values, shadow refusals | unauthenticated-only IP limit (§3); legacy credential and secret (§13); `shadow-conflict` events (§13) |
| **Round 3** (final pass on `f732142c`): R2-B1 wording — R-BTN-7 vs a legacy holder | R-BTN-7 names "another, non-legacy worker" |
| R2-M4 a tool call already running when the lease is lost can still push or merge | sidecar terminates running tool process groups before `fence-cleared`; git `pre-push` hook (§6.3); G-BTN-20 |
| R3 anyone can adopt a legacy claim by its public session name | adoption needs owner confirmation (§13) |
| R3 a re-key can clear a fence early; a refused heartbeat left the lease live locally | R-BTN-14 and R-BTN-19: re-key never clears a fence; refused heartbeat marks the lease lost; G-BTN-21 |
| R3 the foreign-claim race releases the legitimate holder | R-BTN-5 keeps the claim on a foreign nonce; mirror overwrites the foreign note; drain before cutover; pre-flag `claim.sh` stated as revert-only (§12, §13); G-BTN-22 |
| R2-M7 residual risk | the path-restricted push rule is a cutover precondition (§10.3, §13) |
| **Additions review** (activities and transcripts): B a late close or stale spool entry for an ended claim marks the next claim's lease lost | 10-minute close-only grace; a `claim-ended` refusal concerns only its claim (§6.9) |
| `orient` impossible with `claim_id NOT NULL` | `orient` alone may have no claim; linked to the next (§4, §6.9) |
| hook pairs unkeyed and unreliable; killed calls closed `succeeded` | `call_id`; denied calls open nothing; open activities close `abandoned`; matchers tested; our scripts self-report (§6.9); G-BTN-27 |
| one worker can rewrite another's activities | primary key `(worker_id, id)`; parent must share worker and claim (§4, §6.9) |
| no safe path for transcript paths; one state file, many writers | archivers append to the spool; the sidecar is the only state-file writer and drains on exit; orphan spools drained by the next sidecar (§6.8, §6.9) |
| headless `claude -p` reviewers become phantom workers | `IR_BATON_PARENT` child sessions start no sidecar; child transcripts land on the parent's activity (§6.8); G-BTN-26 |
| minors: `detail_json` vs the brace rule; reviewer parenting; budget; links | per-kind schema (§10.4); newest open round (§6.9); budget (§3); links open the file (§6.8) |
| **Suspension review**: `review-pr-claude` catalogued by its orchestrator pin | explicit `reviews_on:`/`bills:` frontmatter (§7.4); G-BTN-30 |
| substitution revives Kimi and can swap reviewer A mid-gate | substitutes only from agents seated today; seats fixed at round one (§7.4) |
| `no-new-work` strands in-flight items at the gate | spawns allowed for claims taken before the suspension (§7.4 item 2–3) |
| `awaiting-review-capacity` had no way back | `released:` with the item `available`, matching rule 8, blocked adjudicator writes its own packet (§7.2, §7.4) |
| a prefix did not resolve to one account | prefix → accounts map, one account per prefix per heartbeat, unresolved = suspended (§7.4); G-BTN-30 |
| **Final review** (fresh reviewer, CHANGES REQUIRED): F1 fence checks trusted a sidecar-only flag | R-BTN-26: every check computes the lease from the wall clock; `pre-push` asks Baton for item branches; 30 s heartbeat timeout; G-BTN-20 cases |
| F2 rule 8 could not compute "a qualifying pair exists" | R-BTN-27: the matrix as data, `familyOf`, one `qualifyingPair` used by rule 8 (per worker) and the gate; three-loop backstop; G-BTN-34 |
| F3 the cutover flag was an agent-editable file | R-BTN-28: one-way server state, sticky local marker, CI guard on the hint; `not-cut-over` defined; G-BTN-35 |
| F4–F11 minors: release vocabulary, counting policy and reset, `held` event and note, API rows, rule 9 split, R-BTN-18 cite, bump enforcement, §2 label | §6.5 closed list; §6.10; §8; §11; §7.2 rules 9–10; §3; R-BTN-22; §2 |
| **Final review, round 2** (CHANGES REQUIRED): M the fake clock had no seam, and an env-var seam would bypass the fence | R-BTN-32: one `batonNow()`, no env var, a test-only offset file gated on a loopback test-harness sidecar, an injected DO clock; `pre-push` always queries Baton after cutover; SIGSTOP sleep; G-BTN-38 |
| minors: staging trust of the test key; R-BTN-19's reason; `review-capacity` hold and loop reset; R-BTN-26 circularity; post-hoc CI checks; author family vs claimant; the `baton` project | §13a; §6.6; §4, §7.4; R-BTN-26; R-BTN-22/28; R-BTN-27 author families; R-BTN-31 |
| **Final review, round 3**: APPROVE WITH NITS — N1 the lease-lost `pre-push` refusal covered `docs/main`, blocking a fenced session's note; N2 a proxied test-harness sidecar could register | §6.3 layer 3 limited to item branches; R-BTN-32 `test_harness` flag refused from non-test credentials |

*(2026-10-15 — §2h, positions, history, contracts and replay (docs#214), review gate round 1 on
`1efc90e0` (ids 1-A-n, 1-B-n): 23 findings after matching (5 blocking, 15 should-fix, 3 nit).
Resolved:)*

| Finding | Resolution |
|---|---|
| 1-A-0 = 1-B-8 a schema violation was `cannot-finish:spec`, non-retryable, yet said to count toward backoff | a class of its own, `contract`: an output's is a failed attempt, an input's raises `baton:contract` (R-BTN-82, §6.10) |
| 1-A-1 = 1-B-5 (blocking) the next snapshot closed every Baton-raised decision; `baton:` ids unreserved | a snapshot rewrites only `source: sync` rows; the prefix is reserved; `park` and re-raising stated (R-BTN-78, §4) |
| 1-A-2 = 1-B-6 (blocking) `baton:stalled` made advice a gate | raised only for a leg posted `waiting` 72 hours (`waiting_since`), closing when it is `ready`; advice never raises one (R-BTN-78) |
| 1-A-3 = 1-B-3 the re-route had no storage | `ticket_overrides.route_leg`, `route_station`, cleared when the station changes (R-BTN-83, §4) |
| 1-A-4 = 1-B-7 the runner, claim and recommendations still used every ready leg | the queued leg alone; a first advance into another is `not-queued`; G-BTN-67, S-BTN-41 (§6.13, §7.2, §11) |
| 1-A-5 = 1-B-4 `start_leg` required in one place, optional in another | always required; `next_source: course` (R-BTN-69, R-BTN-83, §4) |
| 1-A-6 = 1-B-0 (blocking) `git:` URIs could name any repository; foreign markers' outputs reached legs | URIs limited to the ticket's repositories, paths validated; outputs only from markers of the ticket's claims (§10.4, R-BTN-82) |
| 1-A-7 = 1-B-2 `artifact_buckets` undefined | a repository column its owners set (§4, §10.1) |
| 1-A-8 = 1-B-13 no retention or bounds for history and pointers | the alarm's 90-day deletion; `detail_json` ≤ 2 KB; 10 rows per candidate to hooks; the write budget (R-BTN-81, §3, §4) |
| 1-A-9 the `queue-over` payload had nowhere to live | `notices.payload_json`; the courier response's shape; `intake` replaces `oldest_since` (R-BTN-79, §4, §11) |
| 1-A-10 = 1-B-14 G-BTN-70 and S-BTN-45's G case used the old "blocked" | the queued-leg definition; G's queued leg named |
| 1-A-11 the history API lacked `run` and `snapshot_sha`, which replay reads | added; replay reads inputs from `leg_run_inputs` (§11, R-BTN-81, R-BTN-84) |
| 1-A-12 S-BTN-47 expected Baton to refuse what the runner catches first | the runner suspends; a direct advance is refused `off-graph` |
| 1-A-13 = 1-B-11 R3-1233 and R3-1234 kept the old `locate` shape and marker | updated (items) |
| 1-A-14 R3-1255 depended on unbuilt queued legs | R3-1257 filed to build §2h; R3-1255 depends on it |
| 1-A-15 R3-1255's exit criterion named an untested intake case | the intake test added |
| 1-B-1 marker fields unescaped | percent-encoded values; `locate` decodes before validating (§10.4) |
| 1-B-9 (blocking) `input-version` refused at the advance, looping claim, refusal and suspension | stored `waiting` before the leg is offered; the advance refusal a backstop with no failed attempt (R-BTN-82) |
| 1-B-10 `course-changed` had no writer and clashed with snapshot validation | Baton stores it on course-file and snapshot acceptance, which does not refuse for it (R-BTN-83) |
| 1-B-12 replay's no-write promise was unenforceable for agent legs | git and forge credentials withheld; the provider key kept (R-BTN-84) |
| 1-B-15 several marker writers per leg run | one closing marker per run carries the position and outputs (R-BTN-83) |
| 1-B-16 the `path` comment and `next_source`'s default | `[{leg, reached}]`; no default, `course` added (§4) |
| 1-B-17 inputs stored twice | the history's `inputs` row names `leg_run_inputs` rows (R-BTN-81) |

*(2026-10-15 — round 2 on `4f8f4bfd` (ids 2-A-n): round one's resolutions confirmed but four not
carried through and one that opened two defects; 14 findings (2 blocking, 11 should-fix, 1 nit).
Resolved, with the owner's discrepancy log (R-BTN-85) added in the same revision:)*

| Finding | Resolution |
|---|---|
| 2-A-0 (blocking) one `contract` class, told apart only by `detail`; the input case unheld and counted | two reasons core reads: `contract-output` (a failed attempt) and `contract-input` (held at once, not counted, `baton:contract`) (R-BTN-82, §6.5, §6.10, §4) |
| 2-A-1 (blocking) `route <producer>` impossible | the producer is re-run in git, then `retry`; Baton never moves a ticket backwards (R-BTN-82, R-BTN-78) |
| 2-A-2 `park` and `retry` on `baton:stalled` assumed a hold | stated per decision: `retry` restarts its clock, `park` sets an owner hold `parked` (R-BTN-78) |
| 2-A-3 the input waits were lost on the next snapshot | re-applied in every transaction that writes the ticket's next legs (R-BTN-82) |
| 2-A-4 outputs could not be tied to their marker; the rationale overclaimed | outputs posted with `ref` and `claim_nonce`; `claim_id` required; a filter against workers' mistakes, not commenters (R-BTN-82, R-BTN-46) |
| 2-A-5 agent legs pushed the closing marker before validation; `replay_safe` refused them | the runner writes the closing marker from the validated result; `locate` ignores invalid pairs; `replay_safe` is about side effects beyond git and the forge (R-BTN-83, R-BTN-82, §6.13) |
| 2-A-6 no `run`/`snapshot_sha` columns; no route returned replay's inputs | columns added; history `inputs` rows carry their joined inputs (§4, §11) |
| 2-A-7 the 90-day deletion rescanned every closed ticket | `closed_unpurged` index, `purged_at`, `run_inputs_by_ticket` (§4, R-BTN-81) |
| 2-A-8 `start_leg` missing from the example and the acceptance checks | added to both (R-BTN-69) |
| 2-A-9 the hook input still said 50 history rows | 10 per candidate, at most 50 candidates (§2c) |
| 2-A-10 G-BTN-73/74, §14 and R-BTN-70's sources stale | brought in line |
| 2-A-11 Baton decisions' notices never closed | closed in the transaction that closes the decision (R-BTN-80) |
| 2-A-12 the age key used every ready leg | the queued leg's `ready_since` (§7.2) |
| 2-A-13 the PR body | updated |

*(2026-10-15 — round 3, the last, on `347c6962` (ids 3-A-n): ten of round two's resolutions
confirmed, two completed here and one that opened the blocking finding; 10 findings (1 blocking,
8 should-fix, 1 nit). Resolved, the blocking finding then adjudicated:)*

| Finding | Resolution |
|---|---|
| 3-A-0 (blocking) a runner that knows no course could not write the closing marker | the leg script's `close(ctx, result)` writes it where the course's convention puts it, called only after validation; for `roadmap-pr`'s review, the verdict marker from the agent's result (R-BTN-83, §6.13) |
| 3-A-1 a `contract-input` hold also raised `baton:retries` | excluded (R-BTN-78) |
| 3-A-2 clearing the hold outside resolve left the decision open | any owner act that clears the hold closes the decision and its notices (R-BTN-78) |
| 3-A-3 a give-up naming another leg never reached git; the edge test undefined for give-ups | `close` writes it too; one edge test for both (R-BTN-83) |
| 3-A-4 R-BTN-85's triggers and its relation to existing events undefined | seven triggers, each a `sub`; a discrepancy accompanies the existing events; a history kind (R-BTN-85, §4) |
| 3-A-5 Baton could not log a marker `locate` ignored | posted in the station's `ignored` (§7.1, R-BTN-83) |
| 3-A-6 S-BTN-47 never overrode a value Baton held | a reported position a person's approval overrides, and a route cleared by a station change |
| 3-A-7 replay withheld the credentials it needs to read and ran on `main`'s tree | read-only credentials kept, write-capable withheld; the leg's `head_sha` checked out (R-BTN-84, §4, §11) |
| 3-A-8 whether Baton-stored waits raise `baton:stalled` | sync-posted waits only (R-BTN-78) |
| 3-A-9 R3-1257 stale | updated (items) |

The adjudicator found 3-A-0 reproduced at `347c6962` and fixed at `b56736e7`; its six follow-ups (the test kit's exports, §6.12's evidence markers and the `baton:close` kind, `close` failing, the order of `close` and `handoff`, two wordings, the `pr` course's stubs) are folded in after it.

*(2026-10-15 — §2i (docs#215), review gate round 1 on `a8b90729` (ids 1-A-n, 1-B-n): 20 findings
after matching (6 blocking, 13 should-fix, 1 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 1-A-0 (blocking) a dependency cycle through R3-1251 | R3-1253 no longer depends on R3-1251 (items) |
| 1-A-1 = 1-B-1 (blocking) fan-in given to `locate` and one leg | the ticket source adds open children to `blocked_by`; the default does; whole-ticket (R-BTN-86, R-BTN-74) |
| 1-B-2 the parent offered before the sync posted its children | the leg reports `spawned`, which blocks the parent provisionally (R-BTN-86, §11) |
| 1-A-2 = 1-B-3 `parent` unvalidated; a whole snapshot refused for one file | same repository, local id; self, cycle, depth over 5 edges dropped and logged `parent-invalid`; unknown stored as orphaned; no snapshot refused (R-BTN-86) |
| 1-A-3 = 1-B-4 closed children unlisted | `closed_tickets.parent` (§4) |
| 1-A-4 R-BTN-33 and R-BTN-74 field lists | `parent` added |
| 1-A-5 (blocking) no procedure to move a Baton | freeze, drained export, import, keep or change the origin, source retired (R-BTN-88, §11) |
| 1-A-6 (blocking) dropped claims stranded `in-progress` tickets; the event sequence restarted | export refused while a claim is active; `events_seq` exported and continued (R-BTN-88) |
| 1-A-7 (blocking) ticket-scoped rows imported before their tickets existed | `pending_owner_state`, applied when the ticket first appears (R-BTN-88, §4) |
| 1-A-8 history said to be rebuilt | stated as lost unless `--with-history` (R-BTN-88) |
| 1-A-9 = 1-B-9 format, digest and "empty" undefined; atomicity, schema versions, `cutover_at` | the document's sections, SHA-256 over RFC 8785 JSON, verified; empty defined; one transaction; same schema version; `cutover_at` in `repositories` (R-BTN-88) |
| 1-B-5 (blocking) worker secret hashes were not exported | `workers` exported (R-BTN-88) |
| 1-A-10 S-BTN-50 compared worker-dependent state too early | compared after the heartbeat and the reading |
| 1-A-11 = 1-B-7 no latency budget, mix, window or burst unit; nothing past 100% | p99 budgets per route, the mix per minute, 5-minute means, 100 in 5 seconds; advisory past 100% (R-BTN-87) |
| 1-B-8 20 requests a second not derived | stated as owner targets with the derived mix and row writes (R-BTN-87) |
| 1-A-12 `capacity` without window or transitions; Needs you | logged on crossing each way; in Needs you (R-BTN-87, §14) |
| 1-A-13 = 1-B-0 §13, §13a and the owning items not amended | load test in §13's preconditions and §13a; R3-1258 owns §2i; the status header names §2h–§2i |
| 1-B-6 the staging load test needed test keys | driver-generated keys an administrator registers, and a real sync credential (R-BTN-87, §13a) |
| 1-B-10 several Batons per worker had no mechanism | one worker session, sidecar and state file per Baton (R-BTN-87) |
| 1-A-14 no `spec-edited` provenance trailers | carried from this commit on |

*(2026-10-15 — §2i (docs#215), review gate round 2 on `9167fb26` (ids 2-A-n): 11 should-fix.
Resolved:)*

| Finding | Resolution |
|---|---|
| 2-A-0 `parent` local in R-BTN-86, qualified in S-BTN-49 and §4 | local id in the file; Baton qualifies it with the posting repository and stores that; S-BTN-49 writes `parent: T` |
| 2-A-1 `spawned` on an `advance` did not stop the holder | `spawned` on an `end` only; the spawning holder ends its claim (R-BTN-86, §11) |
| 2-A-2 a stale snapshot replaced the provisional blocks | kept until the first accepted snapshot observed after the end, as R-BTN-10 (R-BTN-86; S-BTN-49) |
| 2-A-3 the dropped child's discrepancy had no `sub` | `spawned-unposted` added to R-BTN-85's triggers |
| 2-A-4 `spawned` unbounded and unvalidated | at most 50, the ticket-id rule, never the parent (`invalid-params`); a live id blocks the same way (R-BTN-86, §11) |
| 2-A-5 the export's `workers` subset and a `required_bars` section | every §4 column; `last_seen_at` imported as 0; `required_bars` inside `repositories` (R-BTN-88) |
| 2-A-6 the frozen source logged events after the export | the export seals the source: `sealed` is the last event, then no events, no alarm, no syncs (R-BTN-88, §4) |
| 2-A-7 freeze one-way and unstored | `unfreeze` until the export; `baton_settings` `frozen_at`, `sealed_at`; exports are moves, backups are the storage's (R-BTN-88, §4, §11) |
| 2-A-8 R3-1220 did not depend on the 2026-10-15 items | R3-1251 and R3-1253–R3-1258 added to its `depends_on` (items) |
| 2-A-9 the staging load test needed 20 real repositories and an administrator | staging: the worker load and one real sync; the 20-repository board load locally; R3-1258 requires `human-operator` (R-BTN-87, §13a) |
| 2-A-10 200,000 history rows below the mix's steady state | derived: about 11,500 rows a day, near 1,000,000 under 90-day retention; the load test seeds it (R-BTN-87, §13a) |

*(2026-10-15 — §2i (docs#215), review gate round 3 on `685e2dfa` (ids 3-A-n): 11 findings
(1 blocking, 9 should-fix, 1 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 3-A-0 (blocking) the seal cut the mirror off from the drain's last events | the seal waits for every mirror's acknowledged cursor (`repositories.mirror_acked_seq`) and dispatches the laggards (R-BTN-88, §4; S-BTN-50) |
| 3-A-1 `closed_tickets` neither exported nor named lost | exported (R-BTN-88; S-BTN-50) |
| 3-A-2 one decision per ticket in `pending_owner_state` | `key` (the decision id) in the primary key (§4; S-BTN-50) |
| 3-A-3 no code for a frozen or sealed refusal | `frozen`, and `sealed` (503, retryable, never a re-key) (§11; S-BTN-50) |
| 3-A-4 a `GET` sealed the source; re-export unspecified | `POST /v1/admin/seal`; the export only from a sealed source, repeatable and identical (R-BTN-88, §11) |
| 3-A-5 the Cloudflare budgets unmeasured at the envelope's size | staging seeded by a synthetic `--with-history` import and one real repository posting a 5,000-ticket board (R-BTN-87, §13a) |
| 3-A-6 `spawned` with `done` or `released:` unspecified | `suspended:` and `released:` write the blocks; `done` with `spawned` is refused (R-BTN-86, §11; S-BTN-49) |
| 3-A-7 row writes omitted `request_nonces` | about 330,000 a day with the nonces, about 10 million a month (R-BTN-87, §3) |
| 3-A-8 R3-1258 untagged `OP` | tagged (items) |
| 3-A-9 S-BTN-50 said "frozen" | sealed |
| 3-A-10 the PR body stale | rewritten to the spec at this commit |

*(2026-10-15 — §2j (docs#216), review gate round 1 on `d9d92682` (ids 1-A-n, 1-B-n): 20 findings
after matching (2 blocking, 13 should-fix, 5 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 1-A-0 (blocking) a due `time` wait called an unblocking with no block row | the alarm queues `unblocked` with `cleared: [{kind: 'time'}]`, no workflow dispatch; `time` listed under R-BTN-75's `other` (R-BTN-89) |
| 1-A-1 (blocking) the deadline ran on through the wait under the claim | the heartbeat's `leg_finished` clears it when the leg's script returns (R-BTN-90, §11; S-BTN-52) |
| 1-A-2 `not_before` missing from the leg result and the `next` entries | `not_before?` in R-BTN-72's result and in every `next` entry (§11) |
| 1-A-3 two sources for `not_before` | the station's wins; the ticket's applies at `start` only when the station posts none (R-BTN-89) |
| 1-A-4 = 1-B-0 `not_before` unvalidated and silent | RFC 3339, at most 400 days ahead, else dropped and logged `not-before-invalid` under Needs you; waits shown on the dashboard (R-BTN-89, §4) |
| 1-A-5 = 1-B-5 the stored `time` state undefined | `waiting` on `time` only over a posted `ready`, re-applied in every write and by the alarm; `time` reserved; `ready_since` = `not_before`; `not_before` cleared; the due index on the predicate (R-BTN-89, §4) |
| 1-A-6 = 1-B-2 §6.10 excluded and counted the reap | actor `alarm:leg-timeout`, counted; the exclusion and §6.6 amended |
| 1-A-7 the deadline route's bounds | `extend_to` refused with no deadline or once the release is queued, current leg only; `cancel_at` within 7 days (R-BTN-90, §11) |
| 1-A-8 no trailing ring | a trailing ring at the second's end, through the alarm (R-BTN-91; S-BTN-53) |
| 1-A-9 = 1-B-1 the upgrade did not identify the worker | `session_name` in the signed query and `X-Worker-Secret`, checked as a heartbeat is; closed when the worker stops being alive (R-BTN-91, §11; S-BTN-53) |
| 1-A-10 G-BTN-37's range | S-BTN-1…53, the last three not cutover preconditions |
| 1-A-11 the model change unowned | R3-1259 changes `model/` in its PR (items) |
| 1-A-12 = 1-B-3 §3's alarm and write budget; latency | the new alarm duties; the alarm set early to the earliest pending instant; rings in the write budget (§3) |
| 1-A-13 R3-1259's tests | the 30-minute boundary, `writeSuccessor`'s branches, `max_duration`'s bounds (items) |
| 1-A-14 §9's reasons and R-BTN-78's waits | `leg-timeout` and its 15 minutes in §9; `time` in R-BTN-78 |
| 1-A-15 auto-response pair and local framing | `ping`/`pong` every 30 seconds; the `ws` package locally (R-BTN-91, R3-1260) |
| 1-B-4 the successor's branch, idempotency and window | the default branch, before the run's closing commit; id from the series and its instant; nothing written twice (R-BTN-89; S-BTN-51) |
| 1-B-6 `extend_to` worded two ways | one wording, as 1-A-7 |
| 1-B-7 the ring's state lost on hibernation | in the socket's attachment (R-BTN-91) |
| 1-B-8 helpers in the test kit | in the leg-script module `baton/leg` (R-BTN-89) |

*(2026-10-15 — §2j (docs#216), review gate round 2 on `d384d579` (ids 2-A-n): 11 findings
(1 blocking, 5 should-fix, 5 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 2-A-0 (blocking) the result's `not_before` never reached Baton | `not_before?` on `end`; the provisional queued leg waits on `time` from it (R-BTN-89, §11; S-BTN-51) |
| 2-A-1 `leg_finished` waited for the next heartbeat | sent at once, out of cadence; withdraws a still-pending `leg-timeout` release (R-BTN-90; S-BTN-52) |
| 2-A-2 the successor id moved on a late retry | from the run's number, `<series>-<n+1>` (R-BTN-89; G-BTN-79) |
| 2-A-3 invalid values failed open; schedules unbounded | fail closed: `waiting` on `not-before-invalid` under Needs you; `NOT_BEFORE_HORIZON_DAYS` enforced by `nextFire` and `writeSuccessor` (R-BTN-89) |
| 2-A-4 the cache and the recipients | the alarm drops cached recommendations; only workers the ticket would pass the gates for (R-BTN-89, R-BTN-52) |
| 2-A-5 R3-1259 missed `locate`, the ticket source and the responses | added (items) |
| 2-A-6 the bound measured from a counter | from Baton's `now` at acceptance (R-BTN-89) |
| 2-A-7 S-BTN-53's hibernation outcome unobservable | state recovered from `deserializeAttachment` after re-instantiation |
| 2-A-8 reconnect in lockstep | full jitter, reset after a minute open (R-BTN-91) |
| 2-A-9 `cancel_at` lapsed silently | lapses with the claim, logged and shown (R-BTN-90) |
| 2-A-10 a re-posted past instant | stored as NULL; `ready_since` kept (R-BTN-89) |

*(2026-10-15 — §2j (docs#216), review gate round 3 on `0e473dfb` (ids 3-A-n): 11 findings
(8 should-fix, 3 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 3-A-0 a retried run overlapped its successor | the successor's `depends_on` names the current run (R-BTN-89; S-BTN-51, G-BTN-79) |
| 3-A-1 a foreign file at the successor's id stopped the series silently | matched by `parent` and `run`, else `cannot-finish:spec`; likewise an id the rule refuses (R-BTN-89; S-BTN-51) |
| 3-A-2 S-BTN-52 never reached the withdrawal | W0b after its deadline, release pending; W0c delivered, standing |
| 3-A-3 the lapse tested in the wrong scenario | moved to S-BTN-52 and G-BTN-80 (R3-1259) |
| 3-A-4 `not-before-invalid` missing from two lists | added to R-BTN-78's and §14's |
| 3-A-5 `not-before-invalid` against a posted wait | overrides a posted `ready` only (R-BTN-89) |
| 3-A-6 the withdrawal's representation | `expired` with `withdrawn: 'leg-finished'`, a `leg-timeout` event `{withdrawn: true}`; `alarm:leg-timeout` in the actor list (R-BTN-90, §4) |
| 3-A-7 nothing bounded the claim after `leg_finished` | the deadline re-armed to now + 40 minutes (R-BTN-90; S-BTN-52, G-BTN-80) |
| 3-A-8 the horizon constant's authority | one module, imported by `src/validate.ts` (R-BTN-89; R3-1259) |
| 3-A-9 `not_before` on an end without `next` | refused, as with `done` (§11) |
| 3-A-10 the PR body stale | rewritten to the spec at this commit |

*(2026-10-16 — §2k (docs#217), review gate round 1 on `43baa266` (ids 1-A-n, 1-B-n): 29 findings
(4 blocking), 21 after matching. Resolved in the revision that follows:)*

| Finding | Resolution |
|---|---|
| 1-A-0 = 1-B-0 the want's clearing rule compared a number with a time and lost a want raised mid-run | `sync_wanted_after` holds the counter's value at the latest want; only a post numbered strictly above it clears (R-BTN-94; S-BTN-56, G-BTN-83) |
| 1-A-1 = 1-B-2 a verdict compared with the head's author could never count; ordering, merge detection unstated | verdicts are empty commits with `Baton-Verdict` and `Baton-Reviewed: <sha>`; first-parent walk; a branch needs a commit off the default branch; `merged` by a `Baton-Ticket` trailer on the default branch (R-BTN-96) |
| 1-B-1 `post-receive` ran only on the default branch | runs on a push to any ref (R-BTN-94) |
| 1-B-3 identity-based independence spoofable and against `pr`'s shared-identity choice | dropped, as for `pr`; a repository needing independence writes its own course (R-BTN-96) |
| 1-A-2 a branch at main's tip `merged` at once; several branches; squash merges | a branch counts only with a commit off the default branch; least advanced; the trailer survives a squash and a deleted branch (R-BTN-96) |
| 1-A-3 "a plain repository needs nothing else" | it needs the cron loop for wants no push carries (R-BTN-94) |
| 1-A-4 = 1-B-11 the mirror had no pulled want; the seal assumed `mirror_workflow` | the mirror's want is its unread events; `GET /v1/sync/wanted` answers per role; the seal waits for every mirror (R-BTN-94, R-BTN-88) |
| 1-A-5 one forge path on two forges collided | unique per forge host; another host's repository named by `web_base` (R-BTN-92, §4) |
| 1-A-6 = 1-B-9 "under the `web_base`" was a bare prefix | one link rule: WHATWG parse, host and port, whole leading segments, no dot segments, userinfo or encoded `/`; `web_base` validated (R-BTN-92, R-BTN-78, §10.4) |
| 1-A-7 GitLab `id_tokens` roles, key set, `sync_workflow` | the audience names the role; key set at `<issuer>/oauth/discovery/keys`; `ci_identity` (R-BTN-93, §4) |
| 1-A-8 = 1-B-10 notify secrets in the object; code repositories' notifications | forge secrets in the Worker secret `BATON_FORGE_SECRETS`, verified in the Worker; code repositories post to a home repository's route (R-BTN-95, §3, §3a) |
| 1-A-9 = 1-B-6 `sync_keys` outside `credentials`; the role count | a `credentials` row of kind `sync` plus `sync_key_repositories`, so one-role, revoke and export reach it; one key may serve several repositories (R-BTN-93, §4) |
| 1-B-7 the export omitted sync keys; secrets after import | exported with `credentials`; forge secrets are the deployment's, never exported (R-BTN-88, R-BTN-94) |
| 1-A-10 = 1-B-8 `sync_workflow` NOT NULL; `remote` backfill; GitLab and dispatch settings | `sync_workflow` nullable; the migration's backfill stated; `ci_identity`, `dispatch`, `unblocked_trigger` columns (§4) |
| 1-A-11 `--defaults-only` through `npx` ran the checkout's CLI | runs only from a CLI installed outside the checkout, refusing otherwise (R-BTN-97) |
| 1-A-12 a `git` repository named by its `remote` broke `git:` URIs and `?repo=` | a `git` repository has an administrator-chosen `owner/name`-shaped forge path (R-BTN-92) |
| 1-A-13 = (part of 1-B-8) the unblocked trigger off GitHub | `unblocked_trigger` of the `dispatch` shape; R-BTN-77, the settings table and the owner route amended |
| 1-A-14 = 1-B-5 GitHub-only sentences left; 1-B-4 the `pr` station function's scope | a reading rule in §2k; §2c, §3, §6.8 and G-BTN-23, R-BTN-78, R-BTN-74, §7.1 and §11 amended in place |
| 1-B-12 scenarios missing; S-BTN-55's other-repository case could not arise | S-BTN-56 (GitLab and Gitea, `id_tokens`, the mid-run want, a failed dispatch, links, `--defaults-only`); `?repository=` on multi-repository keys |
| 1-B-13 a sync key unbound to a branch; "writes nothing"; R-BTN-97 unchecked | said so: posts still checked against the default branch (R-BTN-11); only the nonce is written; R-BTN-97 is the operator's obligation |

*(2026-10-16 — §2k (docs#217), review gate round 2 on `60281ded` (ids 2-A-n): 13 findings (1
blocking, 11 should-fix, 1 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 2-A-0 (blocking) S-BTN-54 still barred the head's author from reviewing | the case is now a verdict naming an older content commit (S-BTN-54) |
| 2-A-1 a sync key as a plain CI secret is readable by any branch's runs; R-BTN-11 checks only ancestry *(closure corrected 2026-10-18 by R-BTN-156: a protected variable reaches every protected ref)* | the key must be a secret only default-branch runs can read (GitHub environment, GitLab protected variable); the ancestry overclaim removed (R-BTN-93) |
| 2-A-2 GitLab tokens unchecked for `ref_type` | `ref_type` must be `branch` (R-BTN-93) |
| 2-A-3 the Worker lacked each repository's forge and issuer; an `iss` could name any URL | `BATON_FORGE_SECRETS` entries carry `forge` and `gitlab_issuer`; only listed issuers are fetched; the object matches `ci_identity.issuer` (R-BTN-94) |
| 2-A-4 a `post-receive` sync refused `sync-busy` lost the push | the hook records a want first (`POST /v1/sync/want`) (R-BTN-94, §11) |
| 2-A-5 the mirror's want stayed true after a complete run | only events of kinds the mirror writes; a run ends with a read at its final cursor (R-BTN-94) |
| 2-A-6 an owner could join another repository's sync key | only an owner of both, else `conflict`; the administrator may (R-BTN-93) |
| 2-A-7 the unblocked trigger's credential and target | the repository's own dispatch credential and target; owners pick only the workflow (R-BTN-94) |
| 2-A-8 which repository the `branch` course reads | the home repository only (R-BTN-96) |
| 2-A-9 lookups by forge path alone | every lookup names its forge host; GitHub's token and App deliveries look among `github.com` repositories (R-BTN-92) |
| 2-A-10 Gitea's PR path | `/pulls/<n>` (§10.4) |
| 2-A-11 the PR body stale | rewritten to this revision |
| 2-A-12 `invalid-params` missing from `verifySync`; the App's secret; §6.8; the owner row | added; the App uses `BATON_GITHUB_APP_KEY`; "access to the transcript repository"; the duplicate removed |

*(2026-10-16 — §2k (docs#217), review gate round 3, the last, on `b92b492c` (ids 3-A-n): 15
findings (1 blocking, 11 should-fix, 3 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 3-A-0 (blocking) a sync key serving several repositories sat where one repository's code runs and could post another's board | one repository and role per sync key (`sync_keys`, one row per key); `?repository=` and its `invalid-params` withdrawn; round 1's 1-A-9 resolution narrowed (R-BTN-93, §4, §11; S-BTN-55) |
| 3-A-1 the `post-receive` hook runs as the pusher and held the push open | the hook only touches a spool file the sync account watches; that loop records the want and runs the sync (R-BTN-94) |
| 3-A-2 "has a mirror" undefined on GitLab | `ci_identity.mirror`; "has a mirror" defined for the seal and Needs you (R-BTN-93) |
| 3-A-3 `sync_wanted_after` before the first number, and across an import | 0 before any number; wants are not exported, an import clears them (R-BTN-94) |
| 3-A-4 whether a held post clears the want | an accepted or held post clears it; the hold is listed on its own (R-BTN-94) |
| 3-A-5 a `Baton-Ticket` trailer anywhere in history | the default branch's first-parent history only (R-BTN-96) |
| 3-A-6 the cross-host `repos:` form reached no other rule | withdrawn: a ticket's repositories share its home's forge host (R-BTN-92, §7.1) |
| 3-A-7 the forge path's grammar | given: segments, counts per forge, case-insensitive (R-BTN-92) |
| 3-A-8 the admin change route lacked the new fields | `remote`, `web_base`, `ci_identity`, `dispatch`, the workflows and sync keys; never `forge` or the forge path (§11) |
| 3-A-9 Gitea's dispatch token reaches every repository its user writes | a bot user with write access to that repository only (R-BTN-94) |
| 3-A-10 GitLab and Gitea own-work fields | the accepted events and fields per forge named; no pipeline or workflow-run events, so no sync loop (R-BTN-95) |
| 3-A-11 a transcript repository's forge | `<forge>:<web_base>` entries (§6.8) |
| 3-A-12 `merged` versus "no branch" | `merged` judged first (R-BTN-96) |
| 3-A-13 §10.1 lacked the notify and want routes; stale `unblocked_workflow`; "GitHub wins" | rows added; renamed; the reading rule covers "GitHub wins" |
| 3-A-14 a GitHub repository without the App had no notification path | the notify route takes a GitHub repository webhook under the repository's own secret (R-BTN-95) |

*(2026-10-18 — §3b tenancy, review gate round 1 on `eba7dd8` (ids 1-A-n security, 1-B-n
consistency): 35 findings (5 blocking, 17 should-fix, 13 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 1-A-0, 1-B-1 (blocking) per-claim stream objects named by claim id collide across tenants | every Durable Object named under its tenant, `'<tenant id>/stream/<claim id>'`; `Stream` added to the ports; R-BTN-118 and §2m.7a annotated (R-BTN-135) |
| 1-A-1 (blocking) the commands that write deployment secrets are the operator's in a shared Worker | one secret sink chosen by configuration — `wrangler`, `file`, later `operator` — so commands and powers stay; R-BTN-57 annotated (R-BTN-136) |
| 1-B-0, 1-A-5 (blocking) no per-origin runner configuration; a pusher could redirect a machine's origin | `runner.json` `origin`, `BATON_URL` beside `IR_BATON_KEY`, a checkout with another `baton_url` refused, `origins.json`, per-origin `keys.json`; stated as no boundary (R-BTN-137) |
| 1-B-2, 1-A-6 (blocking) `repo identify` and the ids had no wire contract; the path could not change | ids on the §11 register and change bodies, required for new forge repositories, replaced only with `confirm`; once stored the ids decide and a verified rename updates the path; `repo identify` is the change action's command; scope line corrected (R-BTN-138) |
| 1-A-3, 1-B-3 rate limits crossed tenants and counted unverified keyids | keyed by tenant and credential, verified requests only; per-IP keyed by host and IP; §3 annotated |
| 1-A-4, 1-B-6 caps could cost a lease; `too-large` misused; one-shot commands; retries | no cap on lease upkeep and no reaping while capped (P5); storage caps `quota`; retries re-signed; one-shot commands exit within 60 seconds; §6.3 annotated; Baton's own clients only |
| 1-A-2 the signed `forge-check` notice named no tenant; `keys/signing` mis-documented | `origin` and `forge_repo_id` signed; §11 row lists keys by `kid`; a check App serves one tenant (R-BTN-136) |
| 1-A-7 routing by host unstated; `workers.dev` and preview URLs | served only at its origin from today, URL host only, comparisons against the configured origin, `workers_dev`/`preview_urls` off (R-BTN-135) |
| 1-A-8 tenant id reuse; how the object knows its tenant | ids never reused, retirement deletes storage, `baton_settings.tenant_id`, a mismatch `forbidden` (R-BTN-135) |
| 1-B-4 ids not unique; rename stranded | `forge_host` column and a unique index among live rows; a rename onto a retired row's path refused and listed (R-BTN-138, §4) |
| 1-B-5 a mismatched delivery: refused or ignored | ignored and logged `forge-id-mismatch`, never matched by path; `unauthenticated` for CI tokens only (R-BTN-138) |
| 1-B-7, 1-B-8, 1-A-15 R-BTN-87 and R-BTN-56 unannotated | R-BTN-87: one machine key per Baton; R-BTN-56: the repository's promise, not checked across tenants |
| 1-B-9 move and App creation: operator or administrator | a move is the operator's provisioning plus the administrator's R-BTN-88 steps; App creation through the sink (R-BTN-136) |
| 1-B-10 the secret list inaccurate | every R-BTN-55 port and `Config` key is the tenant's; `BATON_SIGNING_KEY` named; the check App recast as the owners' (R-BTN-136) |
| 1-B-11, 1-A-13 Needs you, notification fields, private repositories | §14 annotated; GitLab `project.id`, Gitea `repository.id`/`owner.id` named; `GITHUB_TOKEN`/`GITLAB_TOKEN`/`GITEA_TOKEN` or `--forge-ids` |
| 1-B-12 frontmatter date; no owning ticket | `updated: 2026-10-18`; B-45 filed and named in the status line |
| 1-B-13, 1-B-14, 1-A-11 TENANCY_SPEC misquoted; origin vs authority; scheme | reworded: routed by host, every credential binds it; tenants differ by authority; multi-tenant `https` only |
| 1-B-15, 1-B-16 bearer secrets after a move; owner ids change on transfer | "unless R-BTN-88 moved it"; re-identify with `confirm` |
| 1-B-17 gates a local scenario cannot prove | G-BTN-131 split out, proved by a static check and a unit test of the Cloudflare shell |
| 1-B-18 Decisions placement | moved after the 2026-10-17 entries |
| 1-A-9 staging described two ways | §13 corrected: its own Worker, hostname and secrets |
| 1-A-10 account-wide usage on the dashboard | per-tenant counters only, and Workers Paid, when several tenants share (R-BTN-135) |
| 1-A-12 S-BTN-111 read like an oracle | refused exactly as a random key and a random session are |
| 1-A-14 "no cache" forbade sharing an issuer's key set | public, issuer-scoped caches excepted |

*(2026-10-18 — §3b tenancy, review gate round 2 on `b8f2735` (ids 2-A-n): every round-1
resolution verified in the text; 19 findings (3 blocking, 9 should-fix, 7 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 2-A-0 (blocking) the `operator` sink let an administrator key add administrators | the operator's store authenticates the tenant's account (login and second factor), never a Baton key; no Baton credential adds an administrator in any deployment (R-BTN-136) |
| 2-A-1 (blocking) "keeps its lease" against G-BTN-4 and the alarm | an unaccepted heartbeat still runs `timeout − 4 min`; lease upkeep has its own bucket and no cap; the reaping suspension withdrawn (R-BTN-135, §6.3) |
| 2-A-2 (blocking) the sink's commands did not exist; write-only secrets cannot be merged | `baton admin keys set --file` and `baton admin forge-secrets set --file`, whole values from a file the administrator keeps (R-BTN-136) |
| 2-A-3 a rename left `web_base` and `remote` on a takeable path | rewritten in the rename's transaction; a non-derived `remote` listed under Needs you (R-BTN-138) |
| 2-A-4 rename collisions contradicted the "passes" rule and had no way out | the token passes with the old path kept and the repository listed; an administrator's `confirm`ed path change, on any row, resolves it (R-BTN-138, §11) |
| 2-A-5 `job_workflow_ref` after a rename | checked against the token's own repository claim, matched by id (R-BTN-138) |
| 2-A-6 cookies ignore ports | tenants differ by host; two local hosts use two hostnames; S-BTN-111 runs on `127.0.0.1` and `127.0.0.2` (R-BTN-135) |
| 2-A-7 an issuer-keyed cache could be poisoned by one tenant's key-set URL | caches keyed by the exact URL fetched (R-BTN-135) |
| 2-A-8 signed junk escaped every limit | a failure bucket by origin, keyid and IP, refused in the Worker beyond 60 a minute; per-tenant caps count only verified requests (R-BTN-135, §3) |
| 2-A-9 the CLI and runner default to immediately.run's Baton | no default origin; exit 2 without one (R-BTN-137, S-BTN-112) |
| 2-A-10 B-45 built pieces of B-5 and B-9 | B-45 ships the naming helper; B-5 and B-9 gain the notice fields and the stream name |
| 2-A-11 seeds without ids | a seed may carry them; one without is path-only and listed (R-BTN-138) |
| 2-A-12, 2-A-13 the handshake's home, header and local id | `src/shell/`, `x-baton-tenant` stripped then set, absent refused, the local id `baton` (R-BTN-135) |
| 2-A-14 reaping suspended while capped | withdrawn with 2-A-1 |
| 2-A-15 id hygiene | `^[1-9][0-9]{0,19}$`, `Number.isSafeInteger`, duplicates `conflict` (R-BTN-138) |
| 2-A-16 the `baton_url` refusal's scope and claim | the home checkout only; reworded to what it stops (R-BTN-137) |
| 2-A-17 `repo identify` could record a squatter's ids | ids from the last path-verified token (`forge_ids_seen`), else the forge's full name and creation date confirmed (R-BTN-138, §4) |
| 2-A-18 the notice fields' null case and the courier's check | null in the path-only window; the courier refuses a foreign `origin` or a mismatched id (R-BTN-136) |

*(2026-10-18 — §3b tenancy, review gate round 3, the last, on `691a440` (ids 3-A-n): every
round-2 resolution verified in the text, two incomplete; 15 findings (1 blocking, 7
should-fix, 7 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 3-A-0 (blocking) the failure bucket let anyone on a shared IP lock a key out, heartbeats included | over its limit, the Worker verifies the bucket's requests against a cached public key and refuses only failures; a verifying request is never refused; S-BTN-114's flood comes from the runner's own IP (R-BTN-135, §3) |
| 3-A-1 upkeep bypassed storage caps; its bucket had no size | 30 a minute plus 30 per live claim; only the lease part is exempt, payloads over a cap dropped and logged `payload-dropped` (R-BTN-135) |
| 3-A-2 a rename let stale checkouts' `pre-push` miss the fence | `former_paths`, resolved by `?repo=` only (R-BTN-138, §4) |
| 3-A-3 `forge_ids_seen` could record a squatter's ids unseen | first and latest seen ids, a change listed; the CLI resolves by id and shows the forge's name and creation date; Baton stores explicit ids only if they equal the latest seen, else `conflict` (R-BTN-138) |
| 3-A-4 "no default origin" left out `baton_url`; docs not listed | `baton repo *` in a checkout takes `baton_url`; the runbook and README added to B-45 (R-BTN-137) |
| 3-A-5 "logged" undefined; Worker logs are the operator's | renames, path changes and identifies are `admin` events with `detail.action`, mismatches `discrepancy` events; `tenant-mismatch` an operator log (R-BTN-135, R-BTN-138) |
| 3-A-6 a held rename kept clones on a takeable path; retired rows held paths | retired rows' paths tombstoned; a held rename holds the repository's tickets (`rename-held`) until resolved; the `confirm`ed path change applies the rewrite (R-BTN-138) |
| 3-A-7 B-9's dependency on B-45 | `depends_on: [B-2, B-45]` |
| nits | the scope list's fields; local origins `localhost` and `127.0.0.1`; the local shell runs the same checks; the courier refuses a null `forge_repo_id`; the per-IP rule as a Workers rate-limit binding; §11's `conflict` names forge ids; the alarm waits for `tenant_id` |

*(2026-10-18 — §3b tenancy, a fourth look at round 3's fixes, on `b69bc0c` (ids 4-A-n),
asked for by the owner after the gate's three rounds: 14 findings (1 blocking, 11 should-fix,
2 nit). Where a round-3 mechanism drew the finding, the fix removes mechanism rather than
adding it. Resolved:)*

| Finding | Resolution |
|---|---|
| 4-A-0 (blocking) dropping an upkeep call's payload broke entry requirements, children and gates, invisibly | withdrawn: no cap refuses an upkeep call or drops anything it carries; upkeep is bounded by its own bucket and item caps, the storage cost stated (R-BTN-135) |
| 4-A-1 the object's full check of a forwarded request unstated | the Worker's check is a filter, never an authorization; the object verifies every forwarded request in full, a revoked key included (R-BTN-135) |
| 4-A-2 random keyids bypassed the failure bucket | a second bucket by origin and IP across ids; over either, the Worker checks against a snapshot of the whole credential set, so a random id costs no fetch (R-BTN-135) |
| 4-A-3 bearer credentials had no failure check | buckets keyed by a bearer's `<id>`; the snapshot carries bearer hashes (R-BTN-135) |
| 4-A-4 the negative cache refused a newly granted key | the snapshot is re-fetched at most every 5 seconds on a miss (R-BTN-135) |
| 4-A-5 rings and shared cloud keys filled the upkeep bucket | +1 per live session; ring-triggered heartbeats coalesced to one every 10 seconds; the bound cited as one claim per worker (R-BTN-135) |
| 4-A-6 `payload-dropped` undefined | withdrawn with 4-A-0 |
| 4-A-7 former paths missed the fence for code repositories; several matches | `?repo=` and `repos:` match current and former paths, for the fence only, several matches failing safe (R-BTN-138) |
| 4-A-8 the tombstone against the validator, import and existing rows; unbounded former paths | the validator and import accept a tombstone only on a retired row; the migration rewrites retired rows; a retired `web_base` unread; the latest 10 former paths (R-BTN-138, §4) |
| 4-A-9 `rename-held` was no rule, `forbidden` killed leases, active claims kept the old path | §7.2 rule 13 at a claim only, `not-eligible`, over the home and `repos:`; active claims sent a `requested` release; a later non-colliding rename clears it (R-BTN-138) |
| 4-A-10 `repo identify` could deadlock on a squatter's or another repository's ids; the CLI could not read seen ids | differing ids refused `conflict` naming the seen ids, which the CLI resolves by id and shows; the choice sent with `confirm: true`; a `confirm`ed path change clears them (R-BTN-138) |
| 4-A-11 a mismatch as a `discrepancy` broke R-BTN-85; a row per refused request | no event per mismatch: a counter in `forge_ids_seen`, updated at most once a minute, listed under Needs you; the actor of a rename event is `sync` (R-BTN-138) |
| 4-A-12 `baton repo *` read `baton_url` from the working tree | read at the synced commit; a runner's or worker's sync skipped when it differs from the runner's origin (R-BTN-137) |
| 4-A-13 S-BTN-113 contradicted the tombstone; new behaviours untested; G-BTN-134's wording | S-BTN-113 rewritten with a live collision, the fence by former path, `rename-held` and identify's `conflict`; S-BTN-114 adds random ids, bearer junk and rings; G-BTN-134 reworded |

*(2026-10-18 — §10.7 hardening, review gate round 1 on `88c4639` (ids 1-A-n security, 1-B-n
consistency): 44 findings (3 blocking, 31 should-fix, 10 nit). Resolved:)*

| Finding | Resolution |
|---|---|
| 1-A-0 (blocking) a real off-branch commit as Baton's head froze the board and stalled every runner | the sync checks the head is reachable from the default branch; `head_unfounded` covers absent and off-branch heads; step 4's "post nothing" only for a founded head; S-BTN-121 adds a real branch commit (R-BTN-147) |
| 1-B-0 (blocking) §4 not amended | a dated §4 block: the columns, `tainted_branches`, `open_world_bars`, `login_codes`; new events as `admin` events; the nonce TTL 11 minutes |
| 1-B-1 (blocking) the verdict leg needed undefined architecture | `check_command` on the leg; R-BTN-107's provider gains `exec(argv, {cwd, timeout_s}) → {status}`; 0 → success, other → failure, timeout → neutral; the cost stated (R-BTN-153) |
| 1-A-1 rollback and the never-expiring cache | no strict ancestor of the newest verified sha; the cache only for a held rewrite's head, flushed on acceptance; the runner's own ref (R-BTN-143) |
| 1-A-2 the last editor laundered markers | author and every editor trusted; unedited only where editors are unknown (R-BTN-139) |
| 1-A-3 a transient permission failure dropped every verdict | an erroring read aborts the run; only a known lack of scope degrades; per-run cache; GitLab `read_api` (R-BTN-139) |
| 1-A-4 former paths and spelling in `code_repos` | entries resolved to ids; consent by id through `code-repo-consents`; former paths mapped by id, fence only; a PR's base id must be listed (R-BTN-140) |
| 1-A-5 a tainted branch's PR could merge | `tainted_branches`; station functions ignore them; `merge` and `fix` refuse them (R-BTN-148) |
| 1-A-6 `misdeclared` punished honest drift and enabled griefing | only for commit-determined sources at the declared CLI, settled by the sync key, CI or the claimant itself; another machine key's post ends `stale-board` with no penalty; the bar per ticket (R-BTN-148) |
| 1-A-7 another repository's grant switched A's flags off | span counts only repositories whose course the key declared in the last 7 days (R-BTN-146) |
| 1-A-8 observation takeover barred the honest sync | renewal; being voided is not lapsing; the bar never applies to the sync key or CI (R-BTN-150) |
| 1-A-9 caps let one credential lock a repository; heartbeat contradiction | writes charged per credential first, owners, administrators, sync key and CI never refused by the total; held rows per credential; a first heartbeat is not upkeep; 200 sessions a day (R-BTN-149) |
| 1-A-10 an agent could shim the verdict command | the command runs first in a fresh sandbox at `check_sha`; `exit_status: 0` required; `min_worker_version` (R-BTN-153) |
| 1-A-11 one check App across repositories | `courier add --delivers forge-check` refuses an App installed on others' repositories (R-BTN-153) |
| 1-A-12 two truths on MCP holds | R-BTN-129 matches by field and value, four actions; §10.1's row; S-BTN-101 extended |
| 1-A-13, 1-B-2 the old sign-in flow and missing rows | R-BTN-57's link flow withdrawn, the token path removed; §11 note and new rows; §4 `login_codes` |
| 1-A-14 sign-in lockout by address; the cookie jar | drop the oldest row, never refuse; `--trusted-proxy`; 4-hour sessions; destructive dashboard actions confirmed by a signed code; the cost stated (R-BTN-155) |
| 1-A-15 bearers in clear on a LAN | a non-loopback `http` origin refuses every bearer credential (R-BTN-158) |
| 1-A-16 custom station functions | the CLI drops untrusted markers and outputs whatever function runs; docs' `locate` named for B-46 (R-BTN-139) |
| 1-A-17 to 1-A-24 nits | re-key signed by the name's credential; reserved `credential:` names; exact tag and pid start time; the `asks` cost stated; shared-bot warning; check tickets dropped without ids; the machine-key-only rewrite cost stated; GitLab trigger variables |
| 1-B-3 §10.1 stale | the administrator, MCP and owner rows corrected |
| 1-B-4 §6.5 and §6.10 | `off-branch` and `misdeclared` added; `misdeclared` counts, `off-branch` does not |
| 1-B-5 §7.1 | a dated note; markers trusted only |
| 1-B-6 §14 | a dated note listing the new Needs-you items |
| 1-B-7 settings unbuildable | R-BTN-66 table rows; `trigger_workflows` the administrator's; the consent route |
| 1-B-8 commands without actions | `owner.bars.follow`, `admin.sessions.revoke` (destructive), `ui.logout`, `admin.confirm`, `owner.grants.list`, `owner.grants.flags`, `owner.code-repo.consent`, with routes |
| 1-B-9 `rank_advice`/`rank_launch` undefined | course-file keys naming R-BTN-108 schema ids; absent, advice and launch dropped (R-BTN-152) |
| 1-B-10 `rank.mjs` in the runner's process | runs in a child (R-BTN-144, R-BTN-98 noted) |
| 1-B-11 the masking window and key blocks | hold from `BEGIN` to `END` or 16 KB; token alphabets given (R-BTN-144) |
| 1-B-12 amended targets without notes | R-BTN-98, R-BTN-137, R-BTN-138, §6.3, §6.4, §6.8, §8 noted; §10.4's URI sentence flipped |
| 1-B-13 S-BTN-123 against R-BTN-114 | the ticket restarts on the new head |
| 1-B-14 sibling tickets | B-5, B-9 and B-25 amended; B-46 names B-25, the server pieces and the migration |
| 1-B-15 to 1-B-18 nits | R-BTN-67's "silently"; R-BTN-129 by value, `forbidden` without a rule; the §2k 2-A-1 row qualified and noted; `claim.sh`'s list, G-BTN-145's GitLab sources, editors, ids, the clone credential |

*(2026-10-18 — §10.7 hardening, review gate round 2 on `589d7d8` (ids 2-A-n, 2-B-n): every
round-1 resolution checked in the text, three not holding; 21 findings (3 blocking, 11
should-fix, 7 nit). Where a round-1 mechanism drew the finding, the fix replaces it with a
simpler rule. Resolved:)*

| Finding | Resolution |
|---|---|
| 2-A-0 (blocking) span by declared courses let a key sync every repository it held a grant for, unflagged | withdrawn: a grant to a key already granted elsewhere is pending until the key's holder accepts it (`runner.grant.accept`); span counts active grants; at span 2 or more the flags bind on every repository, the first included and keys that never heartbeat (R-BTN-146) |
| 2-A-1 (blocking) the no-rollback watermark refused honest claims | withdrawn; older default-branch code until the next honest sync is a stated cost (R-BTN-143) |
| 2-A-2 (blocking) renewal let a holder keep a number for ever | a 30-minute total life; the sync key or CI voids another's number at once; held past 15 minutes is listed (R-BTN-150) |
| 2-A-3 misdeclaration needed facts no post carried, and a fake `cli` dodged it | the post names `source: {kind, cli}`; a `declared.cli` other than the last accepted post's is `invalid-params` (R-BTN-148, §7.1, §11) |
| 2-A-4 an editors read error dropped verdicts | it aborts the run, as a permission read does; the GitLab/Gitea wording fixed; member lists read once per run (R-BTN-139) |
| 2-A-5 eviction still locked the administrator out | a row whose cookie has polled is never evicted; the cost stated; the CLI reports evictions; bursts listed (R-BTN-155) |
| 2-A-6 the bearer refusal keyed on the origin | keyed on the connection's peer: neither loopback nor the trusted proxy (R-BTN-158) |
| 2-A-7 `exec` only for cloud sessions | `process` mode runs the command itself in a fresh clone at `check_sha`; `attached` takes no verdict leg; an `advance` into success needs `exit_status` too (R-BTN-153) |
| 2-A-8 confirmation codes underspecified | 8 characters, two minutes, single use, bound to session, action and parameters, `action_confirmations`; the three `/v1/ui` routes answer `202 {confirm_code}`; the CLI prints the action first (R-BTN-155, §4, §11) |
| 2-A-9 R-BTN-135 still said heartbeats were never refused | a first heartbeat is not upkeep there too; the 201st is `quota` (R-BTN-135, R-BTN-149) |
| 2-A-10 the runner cannot know `merge` and `fix` | it refuses to check out or push a tainted branch for any leg (R-BTN-148) |
| 2-A-11 consent judged only at addition | judged at every use; withdrawable (R-BTN-140) |
| 2-B-0 §4 and prose disagreed, with gaps | `login_codes` in the flow; `end_reason`; `worker_grants.accepted_at`, `write_budgets`, `observation_lapses`, `action_confirmations` |
| 2-B-1, 2-B-2, 2-A-12 to 2-A-15 nits | `head_unfounded` in B-46, R-BTN-11's note and G-BTN-141; R-BTN-86's body; "selected repositories" and a re-check per delivery; one fetch by sha before declaring a head absent; `check_sha` must be the change's `refs/heads/*` head; GitLab and Gitea member lists once per run |

*(2026-10-18 — §10.7 hardening, review gate round 3, the last, on `1bdbf73` (ids 3-A-n): round
2's resolutions checked, most holding; 21 findings (1 blocking, 10 should-fix, 10 nit).
Resolved:)*

| Finding | Resolution |
|---|---|
| 3-A-0 (blocking) refusing a `declared.cli` other than the last post's refused honest claims during upgrades | any `cli` is accepted; the penalty only when the settling post's `cli` equals it; otherwise `stale-board` with the per-ticket bar and the taint (R-BTN-148) |
| 3-A-1 the first grant needed no acceptance | every fingerprint grant is pending until `runner.grant.accept`; a token registration is acceptance; `runner.grant.decline`; `accept-grant` prints what loses sync and needs `--confirm` (R-BTN-146) |
| 3-A-2 `accepted_at` undefined | set at first activation, cleared on a re-grant after a revoke, backfilled by the migration; revoking others never activates; the deploy-time cost stated, with `baton owner grants list` (R-BTN-146, B-46) |
| 3-A-3 `process`-mode `exec` contradicted R-BTN-114 | withdrawn: verdict legs keep `isolation: session`, credentials withheld (R-BTN-153) |
| 3-A-4 the branch check had no data | `check.head_ref` (a filter field, §4); a moved branch ends `stale-board` (R-BTN-153) |
| 3-A-5 the sync lacked the owner state its trust needs | the observation response carries `trusted_identities`, effective `code_repos` and `tainted_branches`; §7.1 step 2 fetches the registered branch (§11, §7.1) |
| 3-A-6 the sync key and CI could void each other in a loop | the immediate void never applies between them, and a CI identity is one credential (R-BTN-150) |
| 3-A-7 eviction with every row polled | the oldest polled row with no bound code is dropped (R-BTN-155) |
| 3-A-8 confirmation covered three actions | also hold lifts and expedite, completion confirm and release, adoptions and release messages; the `sk-` dependency stated (R-BTN-155) |
| 3-A-9 the tickets lagged | B-46 lists rounds 2 and 3's additions and the full migration; B-5 the session floor, `head_ref` and `exit_status` on `advance` |
| 3-A-10 round 2 had no scenarios | S-BTN-121 to S-BTN-125 extended |
| nits | the 30-minute age voids only at another's request and is not a lapse, `observation_issued_at`, the machine-key-only cost; flags kept for a later rise; S-BTN-120's code; §11 pending, `confirm_span`, `withdraw`, `dry_run`; the `exec` bullet restructured; the tainted `pre-push` hook cooperative; §14's list; the sync's per-credential budget exempt; rule 13's wording; the Cloudflare host refuses bearers on plain `http` |

The gate's three rounds are done. Round 3's fixes have not been reviewed again.

*(2026-10-18 — owner-requested reviews of the last unreviewed fixes: §3b's round-4 fixes
(`27e579e`, ids 5-A-n) and §10.7's round-3 fixes (`30de996`, ids 4-A-n), read against the
renumbered, merged text. Neither found anything blocking: §3b 9 should-fix and 6 nit, §10.7 11
should-fix and 7 nit. Both confirmed the tenancy claim holds. Resolved:)*

| Finding | Resolution |
|---|---|
| 5-A-0 a former path let one repository refuse another's pushes | a former path matches only while no live repository holds it; `former_paths_remove` (R-BTN-138) |
| 5-A-1 identify stored a squatter's ids when first and latest differed | unconfirmed only when none were seen or the ids equal both; else `conflict` naming both (R-BTN-138) |
| 5-A-2 unregistered code repositories had no former paths | `code_repos` entries keep their own, updated from id-matched deliveries, matched by id once stored (R-BTN-138, R-BTN-140) |
| 5-A-3 renames detected only from CI tokens | an id-matched delivery or notification with a new path is a rename too (R-BTN-138) |
| 5-A-4, 5-A-5 rings could fill the upkeep bucket and delay Cancel | a bucket per live claim, which idle sessions never spend; `rate-limited`; the sidecar coalesces; `release` rings never coalesced (R-BTN-135) |
| 5-A-6, 5-A-7 failure buckets for sessions and CI; refusing fresh credentials | sessions and sign-ins carry an id; CI tokens, deliveries and notifications are their own filter; a miss forwarded within one a second while the re-fetch waits (R-BTN-135) |
| 5-A-8 identify's row and error body | §11's row amended; `conflict` carries `seen: {first, latest}` |
| 5-A-9 to 5-A-14 nits | §3's note; §14's list; the snapshot keyed by origin and named among the deployment's; `baton_url` precedence and the mirror, init and spool; the last 5 mismatching ids, written at most once a minute; G-BTN-133's wording |
| 4-A-0, 4-A-1, 4-A-15 settlement outcomes ambiguous; honest issue edits tainted | one table: only markdown at the claim's sha bars and taints; issue or row drift, a later sha and another machine key's post do neither; the cost stated (R-BTN-148) |
| 4-A-2, 4-A-13, 4-A-17 `head_ref` never reached the runner; no want on a moved head | `check_head_ref` in the claim response, `head_ref` in the board note and B-5; a sync want (R-BTN-153) |
| 4-A-3, 4-A-4 §11 listed three confirmed routes; Stop needed a terminal | §11 lists every confirmed route; setting a hold, Stop and `release` messages are not confirmed; §14 says what the dashboard does alone (R-BTN-155) |
| 4-A-5 the plain-`http` refusal could not stop the leak | clients refuse to send bearers over non-loopback `http`; the server detects and revokes (R-BTN-158) |
| 4-A-6, 4-A-7 getting started left the machine idle; accept needed a worker secret | the example shows `accept-grant`; heartbeats carry `pending_grants`; accept and decline are machine-key-only, with §11 rows (R-BTN-146, §10.6) |
| 4-A-8 API-key and migrated grants would stay pending | active at creation, and B-8's migration writes `accepted_at` (R-BTN-146, B-8) |
| 4-A-9, 4-A-10 an agent could decline another repository's grant; a declined first grant fixed the hostname | decline returns an active grant to pending, logged and listed; the hostname binds at first acceptance; the acceptance cost restated (R-BTN-146) |
| 4-A-11, 4-A-12, 4-A-14, 4-A-16 nits | no check passes on any runner until a provider gains `exec`, which B-5 adds; scenarios, gates and B-25 extended; the two-machine-key livelock stated; R-BTN-58's and R-BTN-102's banners |

These fixes are not reviewed again.

*(2026-10-22 — the owner commissioned an adversarial review of the ontology design, as tickets
B-104 and B-105 then stood after iterations 1–5 of the changelog, from a fresh session: 36
findings, 12 blocking. The review is kept verbatim in
`docs/review/opus-ontology-review-2026-10-22.mdx`. Resolved in the rework that wrote §5.9 and
§6.10; B means blocking:)*

| Finding | Resolution |
|---|---|
| 1 B — N3 still the deliverable | ASP-Core-2 is the language (R-BTN-175); N3 rejected (Decisions in full) |
| 2 B — nobody builds the clingo check | the conformance suite is R-BTN-175's, extended by R-BTN-177; built under B-104 |
| 3 the fragment named three ways | one sentence, in R-BTN-175 |
| 4 a duplicated block | the drafts' text; not carried over |
| 5 "variables in predicate positions" | first-order, variables in argument positions (R-BTN-175's terms) |
| 6 B — which cycles are refused | only cycles through negation, on the predicate graph; positive recursion allowed (R-BTN-175) |
| 7 B — a 50–100-line runtime cannot join | a bounded general evaluator, about 300–400 lines, parsing in core (R-BTN-175; owner) |
| 8 B — fractions against clingo's integers | `int` atoms only, fixed point (`remaining_permille`); non-integers form no atom (R-BTN-176) |
| 9 type mismatch in comparisons | variables typed by their binding literal; ill-typed comparisons refused (R-BTN-175, R-BTN-176) |
| 10 names are not ASP constants | quoted-string constants, `V_` variables, no gringo-only syntax; ternary typed field atoms (R-BTN-175, R-BTN-176) |
| 11 B — hysteresis needs state | `choice_last` read as `was_demoted`, an input fact (R-BTN-177; owner) |
| 12 B — the examples do not flip; soft against hard | guards soft, availability hard; the examples reordered (R-BTN-177; S-BTN-147, -148) |
| 13 the capability gate confused with provider state | `has(K)` and `blocked(R)` through `meters`, two hard filters (R-BTN-177) |
| 14 optimal answer sets flake | a strict order, a unique optimum, `route/2` compared by projection (R-BTN-177) |
| 15 clingo accepts more than ASP-Core-2 | the strict-syntax test; `#show` kept out of the translation (R-BTN-175) |
| 16 B — readings belong to instances | instance-keyed atoms through `usable`, one speaking reading (R-BTN-176) |
| 17 B — no schema composition; immutable schemas | `x-baton-base` refinement, checked at registration; `refines/2` (R-BTN-76, R-BTN-176) |
| 18 nested fields, arrays, booleans, null, partial readings | dotted paths, and the list of what forms no atom (R-BTN-176) |
| 19 an administrator step; credential to resource | stated: an administrator registers, the repository supplies `meters` (R-BTN-176, R-BTN-177) |
| 20 a lapsed reading flips the decision | `unknown(I)`; fails open as R-BTN-76 does; the fail-closed idiom (R-BTN-176; S-BTN-148) |
| 21 malicious instruments | administrators and instrument keys by default, `atoms_from: any` opt-in, advice only (R-BTN-176; owner) |
| 22 B — the grant intersected after the closure | the closure of (declared ∩ grant) (R-BTN-174; S-BTN-142) |
| 23 B — rule heads unrestricted | gate-stratum rules 1–2, checked on the maximal input (R-BTN-175) |
| 24 B — no evaluation bounds | counted bounds, the maximal-input check, stored results, alarm batches (R-BTN-174, R-BTN-175) |
| 25 readings feeding gates | gate-stratum rule 3 (R-BTN-175; S-BTN-152) |
| 26 which snapshot governs | the default branch's head, the previous program kept on refusal, the stored set re-read at each advance (R-BTN-174) |
| 27 advice text as an injection path | identifiers only; text composed by the dashboard (R-BTN-177) |
| 28 B — a derived route strips its credential | `via` and the available alternatives' credentials kept (R-BTN-144, R-BTN-174, R-BTN-177) |
| 29 `credential:` pattern; types undeclared | environment-variable names; `derived` types declared in the course file (R-BTN-121) |
| 30 bindings cannot narrow; bindings against preferences | default negation, the built-in idiom (R-BTN-175; owner) |
| 31 two override granularities, no `id` | every entry has an `id`; retract and replace by id; the sync merges (R-BTN-174, R-BTN-175) |
| 32 the why-not algorithm unspecified | the canonical choice (R-BTN-174; S-BTN-144) |
| 33 an override cannot be detected | `BATON_ROUTE`, `route` on advance and end, `advice-overridden` (R-BTN-177) |
| 34 pins encode an invariant; null advice | invariants are `exclude_when` or barred tags; no advice leaves the leg's own default (R-BTN-177) |
| 35 a second naming scheme (`model_name`) | a binding's value is the capability string (R-BTN-175) |
| 36 advice goes stale in long legs | a snapshot per leg, not refreshed (R-BTN-177) |

*(2026-10-22, round 2 — a second fresh reviewer read §5.9 and §6.10 as first written, with every
rule they touch, against the code: 4 blocking, 15 should-fix, 8 nits. Resolved in the rewrite
that followed:)*

| Finding | Resolution |
|---|---|
| 1 B — `derived(K) :- target(K), not safe.` escapes the maximal-input check | no negated literal in the gate stratum names a predicate depending on `holds`; derived atoms must match their type's `values`; G-BTN-159 restated (R-BTN-175; S-BTN-140) |
| 2 B — the encoding's predicates are not reserved | reserved, stratified together with the program, and never named by guards (R-BTN-175, R-BTN-177; S-BTN-152) |
| 3 B — the built-in is refused where its types are undeclared | the ontology is opt-in through `.baton/ontology.json`, naming a built-in by version (R-BTN-174; S-BTN-143) |
| 4 B — `model` and `credential` fields put provider words in core | an alternative lists the capabilities it `needs`; R-BTN-50's table gains the ontology's words (R-BTN-177, R-BTN-50) |
| 5 hysteresis shared across runners | `choice_last` keyed by runner (R-BTN-177; S-BTN-148) |
| 6 `atoms_from` bypassed through `state` and `blocked` | the choice state and `blocked` hear permitted sources only; `unknown(I)` folded into `state` (R-BTN-176; S-BTN-149) |
| 7 one repository's program can exhaust the tenant's object | gate bounds 200,000 matches and 5,000 atoms, the choice bound 50,000, and an alarm budget per turn (R-BTN-174, R-BTN-175) |
| 8 rule 4 reads a stale set | stale sets are re-evaluated in the claim's or advance's transaction; fleet counts recounted once (R-BTN-174; S-BTN-146) |
| 9 `via` depends on evaluation order | every holding some derivation rests on, from the fired instances (R-BTN-174; S-BTN-145) |
| 10 preflight unspecified | R-BTN-121's `check`, and R-BTN-126's `released:blocked` on a holding in `via`, not a failed attempt (R-BTN-174, R-BTN-126) |
| 11 grants cannot narrow derived capabilities | stated: grants bound holdings; the CLI warns, and derived capabilities are shown beside the grant (R-BTN-174) |
| 12 the program depends on the CLI's version | the built-in is versioned and named by the file; a published version never changes (R-BTN-174) |
| 13 courses and the ontology judged in no stated order | a three-step joint acceptance; courses must agree on `derived` (R-BTN-174) |
| 14 merging choices under-specified | one id namespace; a reused choice id replaces the whole choice; the merged program is capped too (R-BTN-174, R-BTN-175) |
| 15 types of mixed positions undefined | per-position inference; a mixed position refused (R-BTN-175) |
| 16 the clingo assertions are vacuous or wrong | `run(text, 0, …)`; `Models.More` `"no"`; the none-available case `SATISFIABLE`; both clingo info notices allowed (R-BTN-175, R-BTN-177) |
| 17 refinement checking absent from resource registration | registration checks a `std:`-only `x-baton-base` with R-BTN-108's check; `refines` defined over the base chain (R-BTN-76, R-BTN-176) |
| 18 the advice is stored nowhere; routes unvalidated | `claim_legs.advice_json` and `route_json`; an invalid route is dropped and logged `route-invalid`, never refused (R-BTN-177; S-BTN-153) |
| 19 why-not reads derivations that do not exist | computed over the maximal evaluation's fired instances, as a least fixpoint (R-BTN-174; S-BTN-144) |
| 20–27 nits | negative integer constants admitted; `not` and variable spelling constrained; `runner:` capabilities in H; sourced courses' choices; empty `needs`; scenario setups stated; `isEligible`'s vendored change and `choice_last` cleanup; the architecture page records that the ontology is data core interprets |

*(2026-10-22, round 3 — a third fresh reviewer read the rewritten §5.9 and §6.10 and ran clingo
on the encoding, which it confirmed valid and equal to first-match: 1 blocking, 15 should-fix,
8 nits. Resolved:)*

| Finding | Resolution |
|---|---|
| 1 B — why-not's min-of-unions fixpoint can oscillate | replaced by the canonical proof the deterministic evaluator records, one row per atom (R-BTN-174; S-BTN-144) |
| 2 `via` follows cycles and depends on "fires" | replaced by the canonical proof's holdings; the choice's alternatives supply other routes (R-BTN-174, R-BTN-177; S-BTN-145) |
| 3 match bounds are not monotone in H | the evaluator, rounds and a match are defined; runtime gate evaluations get twice validation's budget (R-BTN-175) |
| 4 claim-time resolution against R-BTN-63 | resolved at each `advance` that starts a leg; stored in `claim_legs.choices_json` (R-BTN-177; S-BTN-153) |
| 5 a dead choice credential cannot block | R-BTN-126 accepts a credential a choice gave the leg (R-BTN-126, R-BTN-177) |
| 6 credentials under `limit` or `none-available` | none from the choice; a default that needs a credential lists it in `requires` (R-BTN-177) |
| 7 acceptance order contradicts itself and R-BTN-69 | three ordered steps; R-BTN-69 cites the program in force after the post (R-BTN-174; S-BTN-155) |
| 8 a refused program can leave an invalid one in force | the previous program survives only if it still validates, else none (R-BTN-174; S-BTN-146) |
| 9 no wire field, digest or layout entry | §4.4's `ontology` field; core computes the RFC 8785 digest; R-BTN-51 lists the file; merge scenario S-BTN-155 |
| 10 why-not has no answer shape | `not-derived` with `needs`, `missing` and `chain`; the fleet form; the direct declaration offered (§6.2, R-BTN-174) |
| 11 `instances_json` unbounded | `ontology_proofs`, one small row per atom, at most 5,000 (§13) |
| 12 one repository can load the tenant | a program change at most every 5 minutes; a round-robin alarm budget; only changed rows written; 256 derived capabilities; re-evaluation committed apart from the claim (R-BTN-174) |
| 13 core both reads and never reads `detail` | R-BTN-50 and R-BTN-108 name the one exception (R-BTN-176) |
| 14 a newer reading without `detail` erases the fields | the field reading is the latest that carries a `detail` (R-BTN-176; S-BTN-148) |
| 15 the model and vendored `isEligible` | both receive H ∪ D(H) as the runner's capabilities; the evaluation sits outside them (R-BTN-174) |
| 16 advice reads stale sets | stated as advice that may lag; only rule 4 is guaranteed fresh (R-BTN-174) |
| 17–24 nits | every string constant held in the maximal evaluation; S-BTN-140's impossible case dropped; empty warnings filtered; `meters/2` reserved in shape; needs checked against types and R-BTN-144; hysteresis's per-runner claim narrowed; `choices_json` and the new variables' aliases; retention of `choice_last` and `runner_derived`, the fleet view's derived capabilities, the condition's closing, no gate re-derivation in a choice, ground facts, and §5.8's sentence |

*(2026-10-22, round 4 — a fourth fresh reviewer, who confirmed the fragment, the evaluator's
rounds, the canonical proof's well-foundedness and the choice encoding against clingo: 2
blocking, 12 should-fix, 6 nits. Resolved:)*

| Finding | Resolution |
|---|---|
| 1 B — course files can derive past a grant | the owner: a capability states ability, not authority; derivation stays past the grant (R-BTN-174; Decisions in full) |
| 2 B — R-BTN-144 contradicts credential delivery | the owner: no credential scoping; the ontology and choices pass none; provider keys are `key:` labels (R-BTN-144 unchanged, R-BTN-174, R-BTN-177; S-BTN-145) |
| 3 joint acceptance can leave a course with an undefined choice | the program and course files' ontology parts are accepted or refused as one unit, consistent by construction; the 5-minute window defers the whole unit (R-BTN-174; S-BTN-155) |
| 4 course changes do not re-validate the program | a course's ontology part belongs to the unit; changing derived types or `values` marks sets stale (R-BTN-174) |
| 5 R-BTN-126 contradicts itself | its Invalid bullet defers to the `capability` bullet (R-BTN-126) |
| 6 the canonical proof depends on open orders | fact, `holds`, merge-position and later-round orders fixed (R-BTN-174, R-BTN-175) |
| 7 guards over gate predicates undefined | guards may not depend on `holds` or `derived`; holding-independent predicates evaluated at acceptance (R-BTN-176) |
| 8 the no-advice fallback forces `requires` | moot: choices pass no credential |
| 9 the alarm budget cannot fit an evaluation; claims unbounded | evaluations always finish and the turn stops starting new ones; at most two re-evaluations per request (R-BTN-174; S-BTN-146) |
| 10 runtime H unbounded | the input is H restricted to the program's constants (R-BTN-175; S-BTN-146) |
| 11 why-not's chain exponential | a deduplicated, linear walk; `not-derivable` when no proof exists (R-BTN-174) |
| 12 `atoms_from` per resource, atoms per instance | a runner's reading is permitted only when every resource the instance serves admits runners (R-BTN-176) |
| 13 derived needs get no credentials | moot |
| 14 S-BTN-154 tests the claim | it tests the advance |
| 15–20 nits | the suite in vitest's Node project and the `Models.Optimal` cast; "one optimal answer set" with the encoding; a strict-syntax parser written from the grammar; path and instance-id length; S-BTN-148 aligned; merge edge cases fail the sync; guard rules obey the limits; the condition closes on acceptance; a route against `null` advice; declared-or-derived rules; `not-derivable` |

*(2026-10-22, round 5 — a fifth fresh reviewer confirmed the formal core against clingo: the
fragment, stratification, the gate stratum's monotonicity, the canonical proof and the choice
encoding's equivalence with first-match. It found 1 blocking, 17 should-fix and 7 nits, all in
bounds and seams. **Not yet resolved**, and B-104 and B-105 are back in review until they are:)*

| Finding | Status |
|---|---|
| 1 B — acceptance-time evaluation of holding-independent predicates (and constraints) is unbounded | open |
| 2 an absent `ontology` field: "none" (§4.4) or "the one in force" (R-BTN-174) | open |
| 3 R-BTN-126 checks a dead holding against a proof only the maximal evaluation stores; derived needs are not admissible refs | open |
| 4 a dead holding without a real `check` is re-declared at the next heartbeat | open |
| 5 a choice may need a `credential:` capability the leg will not receive | open |
| 6 R-BTN-126 re-evaluates every repository's set in one end | open |
| 7 candidate selection reads stale sets; "rule 4 never reads a stale set" overstated | open |
| 8 resource blocks attach to the leg, not the alternative; runner-scope resources cannot steer a choice under `atoms_from: admin` | open |
| 9 the 5-minute window loses a revert to the program in force, and has no store for waiting course files | open |
| 10 removing a course is outside unit acceptance | open |
| 11 merge errors fail the whole sync instead of refusing the unit | open |
| 12 proof and derived-row writes escape the write budgets | open |
| 13 the match budgets are not checked against R-BTN-87's latency budgets | open |
| 14 rule 4 is `gatesFor` (src/core/gates.ts), which re-checks the grant per need, not `isEligible` | open (verified) |
| 15 S-BTN-142 and S-BTN-146 rely on heartbeats §11.1 refuses | open |
| 16 S-BTN-143's block cannot appear while a direct declarer is live | open |
| 17 repository rules over core atoms, and `meters`, can depend on `holds` at choice time | open |
| 18 derived-set bookkeeping for non-live runners, empty sets and `runner_derived_state` | open |
| 19–25 nits | open: R-BTN-120's prose, S-BTN-146's wording and test seam, S-BTN-144's fact order, the runtime bound's sufficiency, route-file lifetime, a program change mid-claim, S-BTN-148's lapse |

*(2026-10-22, round 6 — a review on a different model (Fable 5.1) read the sections against the
new resident context (values 12) and round 5's open list: 1 blocking, 9 should-fix, 1
simplify, 6 nits. It reclassified eight of round 5's findings. Resolved in the rewrite that
followed, which also closed round 5; dispositions below:)*

| Finding | Status |
|---|---|
| 1 B — lazy derived sets cannot meet the freshness bound (advice no older than the reader's last accepted write); flapping declarations saturate the alarm | open; proposed fix: evaluate D(H) in the transaction of the write that changes H; this drops the per-request cap, the `prefer` pass-over and `runner_derived_state` |
| 2 "one alarm cycle" is not what the alarm budget delivers after a program change | open |
| 3 "only the guard rules" omits repository rules over core atoms (`ocg_peak`, `near_limit`) | open (same seam as round 5 #17) |
| 4 a leg's `choices` uncapped: 500 choices × 50,000 matches per advance | open |
| 5 refinement check placed in core, which holds no `std:` schema bodies | open; proposed: the CLI checks, core stores chain names |
| 6 `derived` in course files breaks sourced courses; `values` ambiguous across courses | open; proposed: declare derived types in `ontology.json` |
| 7 the fleet view's `ETag` omits `runner_derived` changes | open |
| 8 a dead choice holding costs a whole claim | open; proposed: advice carries the ranked available list, and the leg falls through |
| 9 `BATON_ROUTE` is agent-written, with no size or parse rule | open |
| 10 §11.1 refuses a heartbeat declaring an ungranted capability, which polices a statement | open; proposed: delete the refusal (resolves round 5 #15) |
| 11 Simplify — `ontology_proofs` stores what a read can recompute | open |
| 12–17 nits | open: the same-digest sentence; `exclude_when` called an invariant; `gatesFor`, not `isEligible`; untyped positions and reflexive "depends on"; S-BTN-147 and S-BTN-153 set-ups; R-BTN-120's prose |
| Round 5 re-read | #3 cut (any declared capability is an admissible `ref`); #4 a runner-side nit; #5 smaller (refuse a `credential:` need `requires` does not name); #7 subsumed by 1; #8 a runner's own `runner`-scope instance always permitted; #12 halved by 11; #15 resolved by 10; the rest stand |

*(Dispositions of rounds 5 and 6, 2026-10-22, in the rewrite after the owner's decision on
derived types:)*

| Finding | Resolution |
|---|---|
| R5 1 B — unbounded acceptance-time evaluation | fixed predicates and constraints are evaluated within the maximal evaluation, under its bounds, and stored as `fixed_json` (R-BTN-175) |
| R5 2 absent `ontology` field | absent means none; a merge error posts `ontology: {error}` (R-BTN-174; S-BTN-155) |
| R5 3, 4, 5 dead holdings and `credential:` needs | any declared capability is an admissible `ref`; the CLI stops declaring a reported-dead holding for its session; needs are never `credential:` (R-BTN-126, R-BTN-177) |
| R5 6 one end re-evaluating many sets | bounded by the runner's grants and the per-evaluation bound, in the end's transaction (R-BTN-174) |
| R5 7, R6 1 B, R6 2 stale sets; the freshness bound; the alarm's real bound | evaluation in the write's transaction and at the reader's read after a program change; an alarm cycle defined as back-to-back turns, with fleet views recounted when it ends (R-BTN-174; S-BTN-146) |
| R5 8 resource blocks per leg | moot for choices: advice ranks alternatives and the leg falls through; a runner's own `runner`-scope instance always steers its advice (R-BTN-176, R-BTN-177) |
| R5 9, 10, 11 the window, removed courses, merge errors | a revert discards the waiting unit, which is stored with its course files; removal belongs to the unit; a merge error refuses the unit, not the sync (R-BTN-174) |
| R5 12, R6 11 write amplification; `ontology_proofs` | proofs computed on read and memoised; only changed `runner_derived` rows, counted against R-BTN-149 (R-BTN-174) |
| R5 13 latency budgets | the load test runs evaluations at the bounds (R-BTN-175, G-BTN-77) |
| R5 14, R6 14 `gatesFor`, not `isEligible` | named; the grant is checked against H, never D(H) (R-BTN-174) |
| R5 15, R6 10 refused heartbeats | §11.1's refusal of an ungranted capability deleted; G-BTN-5 narrowed |
| R5 16 S-BTN-143 | the declarer leaves too |
| R5 17, R6 3 choice-time rules | the choice stratum defined; none of it depends on `holds` or `derived` (R-BTN-176) |
| R5 18 bookkeeping | non-live runners are evaluated at their next heartbeat; rows go 30 days after last live, or with the grant (R-BTN-174) |
| R6 4 uncapped `choices` | at most 8 per leg, one evaluation per advance (R-BTN-177) |
| R6 5 refinement in core | the CLI checks; core stores the chain (R-BTN-176) |
| R6 6 `derived` in course files | moved to `ontology.json` (owner); condition 4 checks every course declaring the type (R-BTN-174, R-BTN-175) |
| R6 7 the fleet view's `ETag` | a `runner_derived` change bumps `fleet_version` (R-BTN-99) |
| R6 8 a dead choice holding ends the claim | advice carries `ranked`; the leg falls through (R-BTN-177) |
| R6 9 `BATON_ROUTE` | created empty per leg, one entry per choice, ≤ 4 KB, never fails an end (R-BTN-177) |
| R5 19–25, R6 12–17 nits | R-BTN-120's prose; S-BTN-146's test seam through the test bindings; the same-digest sentence replaced by unit equality; `exclude_when` filters advice; untyped positions and reflexive "depends on"; S-BTN-147, S-BTN-148 and S-BTN-153 set-ups; a route against `null` advice stored; `choice_last` not written on a refused advance; rule 4 at an advance is intended, as for a lost declaration |

*(2026-10-22, round 7 — Fable 5.1 again, over §5.9, §6.10 and §6.11 after the rewrite. It
confirmed the formal core with clingo and checked several round 5–6 dispositions in the text:
1 blocking, 13 should-fix, 2 simplify, 8 nits. The owner accepted the four recommendations
(route choices belong to the home's course entries; "route choice" renames the advice concept;
both simplifications), and the rewrite resolved every finding as below:)*

| Finding | Status |
|---|---|
| 1 B — a sourced course's home cannot add `choices`; a standard course listing them is refused without an ontology | route choices live in the home's course entry (`route_choices`), never a course file or a source's `entry.json`; standard courses list none (R-BTN-177, R-BTN-134; S-BTN-155) |
| 2 `human-operator` in G-BTN-57, S-BTN-32 and the vendored `ROLES` | G-BTN-57 and S-BTN-32 amended; the vendored `ROLES` entry is a docs-first change named in B-104 |
| 3 seats released at a fence-pending reap | held until `fence-cleared` or the fence deadline (R-BTN-178; G-BTN-162) |
| 4 a claim's own seats counted | seats held by claims other than this one (R-BTN-178) |
| 5 one `bills` for every `prefer` candidate | `prefer: [{ticket_id, leg?, bills?}]` (R-BTN-100, R-BTN-178) |
| 6 `service` bills dropped | bills are any usable instance (R-BTN-100) |
| 7 `host` missing from R-BTN-76 | added to usable instances and to who reports (R-BTN-76) |
| 8 claim-time seats; rule 11 missing from §6.6; no `why` | a claim's seats are for the leg it is for, until its first advance; rule 11 in the claim and advance re-runs and pipeline step 4; `busy` in R-BTN-120's table |
| 9 no channel for a dead holding | a `BATON_ROUTE` entry's `dead` (R-BTN-177) |
| 10 what a runner bills | specified in R-BTN-178 |
| 11 a crossed evaluation retried at every read | stored empty and `limited` under its input digest (R-BTN-174) |
| 12 a grant change evaluating many runners | sets are current by input digest; a grant change evaluates nothing itself, and reads and the alarm cycle catch up (R-BTN-174; S-BTN-146) |
| 13 G-BTN-5 against derivation past the grant | narrowed to holdings (G-BTN-5) |
| 14 "choice" names two things | renamed "route choice" (`route_choices`, `route_last`); vocabulary amended (R-BTN-177) |
| 15 Simplify — condition 4's `values` check | dropped; a non-matching atom is inert (R-BTN-175) |
| 16 Simplify — the 5-minute window | dropped with `pending_json`; a unit is judged at each post (R-BTN-174) |
| 17–24 nits | grant changes covered by the input digest; the constant alphabet already had `_` (no change); alarm instants added, `capacity` in `POST /v1/admin/instances`, the `{error}` form in §4.4, capacity changes never take back a seat; the holder named only where the asker is granted, `host` instances in the instance view; `seat` off R-BTN-50's banned list; cloud runners use `runner` scope; R-BTN-69's choices check gone with the field, and holds-dependent predicates outside the gate stratum refused; `missing` split from `ungranted` |

*(2026-10-22, round 8 — Fable 5.1, after round 7's rewrite. It confirmed the formal core and the
hysteresis rules with clingo and found round 7's dispositions in the text: 1 blocking, 7
should-fix, 1 simplify, 7 nits, none a design question. Resolved:)*

| Finding | Resolution |
|---|---|
| 1 B — route choices' `needs` were checked against course files that standard courses lack | needs are shape-checked only; the unit no longer reads course files beyond legs' existence (R-BTN-174, R-BTN-177; S-BTN-155) |
| 2 the rename reached two choice-station references | restored in R-BTN-120 and R-BTN-12 |
| 3 "route" named the owner's re-route and the leg's report | the report is `taken` (`BATON_TAKEN`, `taken_json`, `taken-invalid`) |
| 4 "entry kept at its previous version" | only the `route_choices` field keeps its previous value (R-BTN-174) |
| 5 the `gatesFor` claim | stated as B-104's amendment, `isEligible` docs-first (R-BTN-174) |
| 6 a `dead` holding stale at the advance reporting it | removed in that advance's or end's transaction (R-BTN-177; S-BTN-153) |
| 7 seat statements | G-BTN-162 bounds admission; a silent reap releases at the reap, a fence-pending one after the fence (R-BTN-178) |
| 8 one read evaluating many repositories | no write evaluates; a claim, advance or why-not evaluates its one repository, a recommendation at most two, leaving out legs of repositories not yet current (R-BTN-174) |
| 9 Simplify — the input digest over all of H | over H restricted to the program's constants (R-BTN-174) |
| 10–16 nits | `route_choices_json`; `meters` placement; the instance view and §11.4's runners view; an empty `demote_when` refused, a leg absent from the course refused, needs outside the constant syntax refused; R-BTN-75 recounts derived rows when sets become current; the `derived` list never names `credential`, `runner` or `human-operator`; capacity-less resources billed for ranking |

The owner accepted round 8's verdict without a further review (2026-10-22); B-104 and B-105 returned to `available`.

*(2026-10-28 — §12.8 at `f378ec3` (with the security model and B-122–B-140) was reviewed
adversarially by a fresh agent: the shape right, the headline ("one compromised runner cannot land
a change alone") not yet delivered; 17 new findings (N1–N16 and N8a), 3 critical; of the 21 findings of the
security model's own review (2026-10-27), 3 closed, 17 partly closed, 1 open. Resolved in the
rewrite around attestations and trusted runners:)*

| Finding | Resolution | The next review's verdict |
|---|---|---|
| N1 a reviewer pushes to the branch and approves its own commit; "every key that wrote that head" is not computable | `std:wrote@1`: Baton attests each head a writing leg reports; a merged head and every commit since the merge base must be one; independence is computed over that chain, from a review claim that started at the head (R-BTN-181, R-BTN-183) | partly |
| N2 required checks are attacker-controlled | commit statuses never read; checks only as `std:checks@1` from the trusted executor running protected course data, or check runs from a workflow file on protected main with main's blob; checks named as no security gate (R-BTN-183) | partly |
| N3 merge-runner-landed code runs with main-only secrets; baton's `src/` unprotected | every path a deploying or releasing workflow executes is protected; for `baton` that is the whole repository, so every merge there needs a human (R-BTN-184, R-BTN-180) | partly |
| N4 the floor misses executed and authority paths; `tickets/**` is not every home's | the floor is computed per repository: `imports`, the ticket source's items path and the goal path, `.github/actions/**` and workflow-local `uses`, a per-harness list (`.mcp.json`, opencode), CODEOWNERS, authority paths (R-BTN-184) | partly |
| N5 renames, symlinks, gitlinks, case; source pins at any ancestor | `diff-tree --no-renames` from main's tip to the merge result plus `merge-base --all`; modes 120000 and 160000 and `.gitmodules` refused; `p` and `p/`, case-folded, NFC; pins at first-parent or release-tag commits only (R-BTN-183, R-BTN-134) | resolved |
| N6 `legs/merge.run.mjs` runs repository code with the credential | may only add refusals, in a child without credential, network, clock or environment; the CLI's rules apply after (R-BTN-182) | partly |
| N7 the merge credential's power, placement and per-forge identity | stated as human-level for what it may do; never on the owner's machine under `protected`; GitHub bypass only a dedicated App without Administration, never Actions, a role, a team or Dependabot; GitLab Free by deploy key; plain git needs pusher identity and no file access (R-BTN-182, R-BTN-180) | partly |
| N8 the human gate: dashboard cookie, self-registered keys, the browser, protected settings | WebAuthn per act on the dashboard; a `human_only` key registered only by an existing one, bootstrapped out of band, hardware-attested where possible; no agent tool on the human's browser or desktop; every protected setting and the message of the day are human gates; the owner's agent is a principal; trusted runners pin `human_only` keys themselves (R-BTN-185, R-BTN-182) | partly |
| N8a own-progress exception: unapproved instructions, link definitions, the heading, the mirror | appended entries are one plain-text line each, no link, definition, heading, HTML, MDX, fence or backtick; the last `## Status` line, LF, outside fences, present at the base; none takes no progress; bytes at the end, no renames, exact path; the archive move by the merge runner; the mirror writes nothing to main under `protected` (R-BTN-184, R-BTN-180) | partly |
| N9 environment reviewers gate every run | reviewers only on deploy and release environments; trusted runners' and the sync's environments limited to the default branch, unattended (R-BTN-180) | resolved in the spec |
| N10 tags and other refs | runners create and update only `branch_pattern` refs; rulesets on tags too; `repo protect` prints both (R-BTN-180) | resolved |
| N11 R-BTN-184's protected list a subset of R-BTN-66's | R-BTN-186 lists every R-BTN-66 setting, the grant `sync` flag and `untrusted` mark, `landing`, `protected_paths` and writer policies | partly |
| N12 git-sourced verdicts and trailers still move tickets; squash forges trailers | under `protected`, stations a trusted leg acts on come from attestations; the merge runner writes its own commit message; a human's merge is a `sender.id` that is not a trusted runner's (R-BTN-187, R-BTN-183, R-BTN-184) | partly |
| N13 `cooperative` default; `landing` unchecked | `untrusted` grants are refused on `cooperative` repositories; the sync and trusted runners compare the forge's protection with `repo protect` every run and stop on a difference (`baton.unprotected`) (R-BTN-180) | partly |
| N14 inconsistencies | R-BTN-46, R-BTN-66 and R-BTN-116 amended; §14 route added; §12.1 rows corrected (no runner secret as a boundary); rule `trusted` keeps ordinary runners off trusted legs. Fieldhouse's Axiom 4 and R-FH-11 remain the owner's to amend in Fieldhouse | partly |
| N15 push deliveries capped or missing | compared with the forge's compare range; truncated or missing deliveries, and more than three tags at once, fail closed (R-BTN-187) | resolved |
| N16 the signature over itself; unsigned review approvals; imports | signed over every other field; review attestations are `baton`-written and never a human gate; an import drops every attestation; the R-BTN-33 exception named (R-BTN-181) | partly |

*(2026-10-28 — §12.8 at `2e3bfa7` was reviewed adversarially by a third fresh agent: the headline
did not yet hold, one compromised runner could still land a change alone; N1–N16: 4 resolved, 12
partly, 1 not (Fieldhouse's Axiom 4, since amended in fieldhouse#7); 20 new findings. Addressed in
the revision that follows, with the owner's four decisions. The fourth review judged these
resolutions 1 resolved (R15), 7 mostly and 12 partly; the table below says what was done, and the
fourth round's table what remained:)*

| Finding | Resolution | The next review's verdict |
|---|---|---|
| R1 the `std:wrote@1` chain has no continuity: a planted commit is laundered through an honest fixer | runners sign every commit with their Baton key; a writing claim reports its start head, which must be the last attested head, and the CLI refuses any other tip (`baton.foreign-commit`); the merge needs an unbroken chain of attested ranges, each commit signed by its leg's key (R-BTN-183; the owner's decision) | partly |
| R2 independence by key, several keys per host | trust domains: one grant per domain per repository, set by a human gate; independence over domains (R-BTN-180, R-BTN-183; the owner's decision) | partly |
| R3 the everyday account keeps admin rights; the check cannot see bypass actors | two forge identities, the everyday one with no administrative role; GitHub needs an organisation and a human-only team; the check uses a read-only App with Administration read; changes between runs fail closed; a human's merge is the human-only identity's sender only (R-BTN-180, R-BTN-184, R-BTN-185; the owner's decision) | partly |
| R4 bootstrap, credential management and writer policies rooted in agent credentials | administrators are `human_only`; credential management, trust domains, the `trusted` mark, owner-key removal and writer policies are human gates; trusted runners pin writer classes and `service` keys (R-BTN-182, R-BTN-185) | mostly |
| R5 a touch or a WebAuthn assertion on a machine agents drive | PIN and touch, FIDO attestation against an allowlist; the CLI shows the fields and requires a derived code typed on an undriven terminal; the dashboard only prepares approvals unless its authenticator is attested and pinned (R-BTN-185) | partly |
| R6 the headline overclaims | the guarantee and what it does not cover are stated; two reviewers of different model families; `protected_paths: ["**"]` for deployed main (§12.8 preamble, R-BTN-183; the owner's decision) | partly |
| R7 the override exfiltrates through `reasons`; isolation unspecified | Linux namespace without network or credential, the diff as only input, a fixed time; `reasons` from a closed list (R-BTN-182) | mostly |
| R8 `.npmrc` and the Actions cache | trusted runners install by tarball integrity outside any checkout without package configuration; privileged jobs restore no cache and run with a read-only `GITHUB_TOKEN`; `.npmrc`, `.yarnrc*`, `.envrc` protected (R-BTN-180, R-BTN-182, R-BTN-184) | partly |
| R9 the outbox and call legs still write main | under `protected` only a trusted runner drains the outbox, from templates; call-leg children and promoted questions are held in Baton until approved (R-BTN-180; notes on R-BTN-165, R-BTN-171, R-BTN-173) | partly |
| R10 no revocation; uniqueness blocks re-attestation; signature over mutable fields | `DELETE` revokes (a human gate for `human` types); a new attestation supersedes; the signature covers canonical JSON of fixed fields with a nonce, namespace `baton-attestation@1`; consumption by compare-and-swap, restored only on a provable forge refusal (R-BTN-181, R-BTN-182) | partly |
| R11 own-progress entries forgeable and injectable | leg and nonce must equal the claim's, time within its span; a character whitelist without URLs, 300 bytes, 20 entries; the base ends in LF; readers show entries as the leg's data (R-BTN-184) | mostly |
| R12 `untrusted` optional; R-BTN-187 contradicts R-BTN-180 | every grant is untrusted unless marked `trusted`; one sync rule, in R-BTN-180 (R-BTN-180, R-BTN-187) | partly |
| R13 any runner can force-push any ticket's branch | foreign pushes raise `baton.foreign-push` and hold the ticket rather than re-running legs; per-claim forge credentials remain B-131 (R-BTN-183) | partly; worse in cost |
| R14 the floor partly not computable | what Baton can compute is listed; the rest is declared by the owner; a repository with any workflow using an environment or secret is `**` until narrowed; ticket sources declare their globs (R-BTN-184) | mostly |
| R15 holds and bars human-gated and taken from MCP | only loosening is gated; any owner credential, MCP included, may add holds and bars (R-BTN-186) | resolved |
| R16 `owner`-class attestations and runner-supplied subjects | the validator refuses a trusted leg on an `owner`-only type; trusted legs' subjects come from Baton-held values and always include the ticket (R-BTN-181) | partly |
| R17 the checks executor runs PR code beside its key | the executor's sandbox holds no credential; the key signs outside from the exit status; one `service` key per type (R-BTN-181) | mostly |
| R18 Baton-written facts trusted wholesale; imports strand work | `baton` attestations are signed with Baton's attestation key, which trusted runners pin; after an import, work re-attests by re-running its writing and review legs (R-BTN-181, R-BTN-182) | partly |
| R19 per-forge feasibility | the check and the human-merge signal are specified for GitHub, GitLab, Gitea and plain git (the pusher log) (R-BTN-180, R-BTN-184) | partly |
| R20 stale references | the history's references corrected; `where` defined; §13 tables and columns, §14's revoke route and §15's scenarios S-BTN-180–187 added. B-128, B-140 and the security model are updated in baton#133, the spec in baton#134 | partly |

*(2026-10-29 — §12.8 at `cda30b2` was reviewed adversarially by a fourth fresh agent: the guarantee
did not hold, not ready to merge as a proposal, but close; of R1–R20, 1 resolved, 7 mostly, 12
partly (among them R3, whose read of GitHub's bypass actors needs write access to the ruleset, and
whose audit log exists only on Enterprise Cloud); 17 new findings. Addressed in the revision that
follows, with the owner's decisions on F1 and on signed authorship:)*

| Finding | Resolution | The next review's verdict |
|---|---|---|
| F1 a writer's code runs in its reviewers' and fixers' domains, ending their legs or reading their keys | a domain that runs a branch's code is one of its writers (`std:ran@1`); reviews are `reads_only` legs that load agent configuration from the default branch and run nothing; tests run only in the trusted executor; Baton keys sit outside domains that run branch code, behind a host-side signer in Fieldhouse's profile (R-BTN-181, R-BTN-183; the owner's decision) | not resolved |
| F2 the exclusion understates the risk | stated exactly: a compromised runner that is one reviewer needs to persuade the other (§12.8) | partly |
| F3 the `trusted` mark makes `cooperative` unusable | the trust level (`trusted`, `untrusted`) is separate from the trusted-runner role; under `cooperative` grants are `trusted` by default (R-BTN-180) | mostly |
| F4 the outbox and handler tickets still write ticket files to main | the outbox never writes a ticket file under `protected`; handler tickets, call children, promoted questions and supersession replacements are held in Baton until approved, in batches (R-BTN-180; notes on R-BTN-161, -165, -171, -173) | partly |
| F5 signed commits do not fit API keys, session isolation, WIP pushes, merges from main, rebases, B-101 | signing is the opt-in `authorship: signed`; under it, SSH keys only and session legs sign through their runner; a leg's own intermediate pushes are its range; commits reachable from main are outside every range; a rebase replaces the range; B-101's review files are written by the trusted runner (R-BTN-183) | partly |
| F6 the human-merge path is not gated | `human-merge` shows the computed view of the head (chain, reviews, checks, diff); a merge of anything but the presented head is a discrepancy; `**` applies only where a workflow uses a deploy or release secret (R-BTN-184) | partly |
| F7 a tree binding voids approvals whenever main moves | approvals bind paths and blobs, checked against the merge result's blobs; main moving voids one only if it changes an approved path (R-BTN-181, R-BTN-183) | mostly |
| F8 supersession forbids two reviews; revoked keys keep counting | supersession is per writer; an attestation counts only while its writer's key is unrevoked (R-BTN-181) | not resolved |
| F9 approval queues bypassed in practice | batch approval for held tickets; the queue stays the cost the owner accepted under Fieldhouse Axiom 4 | partly / not |
| F10 contradictions with values 6 and 12, the architecture page, R-BTN-35, Fieldhouse Axiom 6 | protections read from git and the forge, never deliveries (values 6); values 12 and the architecture page state the opt-in exception and one grant per sandbox; R-BTN-35's note; Fieldhouse's profile rule (fieldhouse) carries the host-side signer under Axiom 6 | partly |
| F11 runners can edit GitHub releases | a release is the signed tag and the package's provenance, never the forge's release object (R-BTN-180) | partly |
| F12 the CLI's dependencies come from the registry | the release ships `npm-shrinkwrap.json`, so every dependency is pinned (R-BTN-182) | mostly |
| F13 foreign-push detection cannot see signatures; clearing costs a ceremony | the trusted runner finds foreign commits from git, resets the branch, and raises `baton.foreign-commit`, an `owner` resolution (R-BTN-183) | partly |
| F14 the model family is self-declared | set on the grant with its trust level, a human gate; a review leg runs only that family (R-BTN-183) | partly |
| F15–F17 the validator's "alone"; `refs/baton/*`; `baton request`; the unpinned base; the key's machine; instance-wide administrators; the sandbox's needs | the validator refuses any `owner`-writable type on a trusted leg; `refs/baton/*` only for trusted runners and humans; `baton request` opens a PR under an untrusted credential; the base pinned by compare-and-swap; the human-only key only on a machine no agent drives; `human_only` administrators only on instances with a `protected` repository; `bubblewrap` with PID namespace and `/proc`, refused where unavailable (R-BTN-180–R-BTN-185) | mostly / mostly under `hardware`, not under `any` / mostly |

*(2026-10-29 — the fifth adversarial review, of §12.8 at `da402e7` with fieldhouse `4ba731a`, found
the strongest guarantee still failed and the amendment not ready, but narrower: F1 and F8 not
resolved, 9 partly, 6 mostly (the column above), and new findings N1–N11 of its own. With the
owner's agreement the amendment was finished as a proposal, not reviewed a sixth time in full:
supersession keyed by the attested key (F8, N4); proposed tickets on branches, unclaimable and
unread until approved, holding only filter fields (N3); the `protected` row split into what the
forge enforces against any runner and what holds against mistakes only; the `human_key` qualifier
and exclusion (N6); mode switches resetting ungated settings (N5); `std:wrote@1` no longer
asserting signatures Baton cannot see (N10); F1 and N1 stated as the deployment's to enforce, which
Fieldhouse does (R-FH-3; review legs without command execution, VM resets); the host repository
writable by the human-only identity only (N2, fieldhouse#7); the rest recorded under Open
questions.)*
