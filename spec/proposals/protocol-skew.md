---
title: "Proposal — version skew between legs, runners and Baton"
description: "A runner older than the legs it ran lost three owner questions as the agent's fault. Name every message legs and runners exchange, compute each leg's needs from what its runtime uses and each runner's declarations from its code, match them with the runner capabilities Baton already has, stop blaming the agent for its runner's age, and test against the previous runner before merge."
---

# Proposal — version skew between legs, runners and Baton

**Status:** scheduled — [B-477](../../tickets/B-477.mdx), [B-478](../../tickets/B-478.mdx), [B-479](../../tickets/B-479.mdx)

[B-476](../../tickets/archive/B-476.mdx) is built. Decisions D1 to D4 taken on 2026-12-03 (the
owner accepted every recommendation). Drafted on 2026-12-03 from the protocol-skew handoff
([#612](https://github.com/immediately-run/baton/pull/612),
`docs/plans/handoff-2026-12-03-protocol-skew.mdx`) and revised after three adversarial reviews.
Nothing here amends BATON_SPEC until a ticket lands it.

## What happened

- **The loss.** On bering, by the handoff's account, the `review` legs of B-404, B-462 and B-365
  each put a question to the owner, and each claim ended `released:cannot-finish:contract-output`. That end is a failed
  attempt that holds the ticket for an owner decision
  ([§9.4](../BATON_SPEC/09-claims.md#sec-9-4); `nonRetryableClass` in `src/core/attempts.ts`).
  The questions survived only in the leg's transcript archive (R-BTN-20).
- **The cause.** Bering's runner ran CLI `8cfa45d9` (2026-12-01; package version `0.1.5`).
  B-437 ([#529](https://github.com/immediately-run/baton/pull/529), merged as `b3b9123` on
  2026-12-02) added `std:review-question@1` to `src/shared/std.mjs`. The runner resolves every
  `std:` id from its **own** copy of that file (the `schema` resolver in `src/runner/home.ts`), so the old
  runner did not know the id. The leg scripts came from `main` at each claim's snapshot, so they
  already emitted it.
- **Where it failed.** The `review` leg declares no outputs. The standard runtime adds the
  question as an undeclared output when the review asks (`reviewQuestionOutput`,
  `src/defaults/review-question.ts`, called from `src/defaults/stub-runtime.ts`), which `declaredOutputFault` (`src/core/contracts.ts`) allows. The old
  runner's own output check (`checkLegOutputs`, `src/runner/contracts.ts`) then found no schema
  for the id: `unboundedAt` reported it unknown, and the runner threw
  `output review-question must be given by pointer`, a message that names neither the schema nor
  the runner's age. It ended the claim `contract-output` (`src/runner/claimRun.ts`, line 1109 at
  `8cfa45d9`). Baton never saw the output, and it would have
  accepted it, since it deploys from `main`.
- **The other direction.** A runner **ahead** of Baton meets the same verdict by another path:
  Baton refuses an unknown `std:` id `output-invalid`, and `refusalKind` maps that to
  `contract-output` (`refusalKind`, `src/runner/protocol.ts`). That settle in `claimRun.ts`, and the
  refused-end path in `finish`, drop Baton's message, the class of fault
  B-470 fixes for the dependency verdict.
- **A silent sibling.** B-437 also added `offered_leg` to the `ctx.claim` the runner builds
  (`claimRun.ts`), and `fix` reads it to find the owner's answer (`stub-runtime.ts`). On
  `8cfa45d9` the key is missing, so `fix` would have read no answer and gone on as if the owner
  had not spoken, with no fault anywhere. (The decision answers' new fields did reach the legs:
  the runner passes Baton's list through whole.)

The owner's diagnosis, as the handoff quotes it: mechanisms like asking questions within legs
"are not tested, and so they surface as contract violations in production", and "We can't
assume all workers and the baton server are upgraded atomically … but we can likely improve
detection."

## What the gates in place measure

Three checks exist, each comparing a different thing, and each is named here for what it
compares (B-553 renames the built names). None caught this, and two could not have.

- **`course-too-old`: the course version the runner's checkout names against the course's floor**
  (rule 9, [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7); built as `min_runner_version` and the
  refusal `stale-skills`). The runner declares the `version` its
  **arena's checkout** names (`src/runner/main.ts`, `explicitCourses`), not anything about its own
  code. Bering refreshes its checkout of the arena at every claim, so it would have declared create-pr's newest
  version even if B-437 had raised `min_runner_version`. The rule says so itself: "It gates a
  course's protocol, never runner features, which are `runner:` capabilities (R-BTN-133)."
- **`client-too-old`: the client's package version against Baton's `min`**
  ([R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3)). `Baton-Client` carries the package version, and a working-tree build adds `+dev` with no commit.
  `8cfa45d9` and every later commit up to the next bump report `0.1.5+dev`, and `min` is
  `0.0.0` (`MIN_CLIENT`, `src/core/http.ts`).
- **`missing-capability`: what a leg requires against what the runner declares** (rule 4;
  `runner:` capabilities, [R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4)). This is the right
  mechanism. A runner declares `runner:<feature>` from its own code, rule 4 refuses a
  claim or an `advance` that lacks a required one (`src/core/gates.ts`), and Baton leaves such
  legs out of its recommendations. `runner:claim-evidence` works this way today
  (`src/runner/sidecar.ts`, create-pr's `archive` leg). B-437 needed a `runner:` requirement on
  `review` and `fix`, and nobody typed one.

**So the gap is not a missing gate. Both sides of the declaration were maintained by hand, and
the hand forgot.** This proposal keeps the gate Baton has and computes both sides of it. When it
lands, `course-too-old` retires: a course's protocol is its legs' computed needs, so rule 9,
`min_runner_version` and `stale-skills` go (B-553). It adds no fourth check a person sees:
whatever a runner, a course file or Baton lacks is shown as `missing-capability`, naming the
entry and the side that lacks it.

## The design

### 1. One protocol manifest

`src/shared/protocol.mjs` names every message legs and runners exchange, as `name@version`:

- **what a leg sends:** each `std:` schema a leg may emit or read (the schemas stay in
  `src/shared/std.mjs`); each result field the runner reads, those of `LegResult` and the extras
  it reads today (`conclusion`, `claimRun.ts`); each channel request (`raise`, `status`,
  `output`, `done`, `release`, `suspend`, R-BTN-106);
- **what a leg receives:** each `ctx` key the runner builds itself (`claim.offered_leg`,
  `reads_only`, `can_interact`, `passes`, …). A value the runner passes through from Baton's
  answer whole (`decision_answers`) is Baton's message, not the runner's: it gets fixtures
  (part 6) and no runner capability, since every runner already passes it.

Each entry has a JSON Schema and a `since`: `baseline`, or the manifest version that added it.
**The baseline is what the fleet's oldest runner speaks, not what `main` speaks when the manifest
lands.** The first manifest takes it from the last commit before B-437 (`b3b9123^`), so B-437's
two entries, `std:review-question@1` and the `ctx.claim.offered_leg` key, are non-baseline from
the start: landing the manifest takes `review` and `fix` from every runner that predates it, and
those legs wait until runners are upgraded. That wait is the protection; marking B-437's entries
baseline would leave bering's runner exactly as exposed as it was. A test checks the TypeScript types that carry
these messages against the schemas; where a type is an open record today (`ChannelRequest`), the
ticket narrows it first. **A changed message is a new entry, never a silent addition:** the
runner's channel refuses unknown result fields (`unexpected field in channel result`), and a
field one side starts sending is useless to a reader that ignores it.

The runner–Baton HTTP API keeps R-BTN-197's semver plus fixtures (part 6), with one change:
Baton's refusals carry B-548's one envelope (a class, one `reason` word from one list, one
`retry_at`), added beside today's `code` and `rule_code` before any code changes, because a
runner meeting a `rule_code` it does not know rethrows and is reaped (`finish`, `claimRun.ts`). The handoff's "Baton states
its API features and a runner refuses to start against one that lacks them" is not taken: one
Baton deploys from `main` for the whole fleet, so it is the side that moves first (part 6's
rollout order), and the one case where it lags, a runner ending with a reason Baton does not
know yet, falls back in place (part 4).

### 2. Needs and declarations are computed

- **The capability name.** A non-baseline entry's capability is
  `runner:<kind>:<name>.<version>`, with `kind` one of `std`, `result`, `channel` and `ctx`, and
  `_` written as `-`: `runner:std:review-question.1`, `runner:ctx:claim-offered-leg.1`. The
  course pattern (`src/core/course.ts`) refuses `@` and `_`; a test checks every entry's name
  against it and the heartbeat's (`src/core/validate.ts`).
- **A runner declares every non-baseline entry its code speaks** (decision D4). The list comes
  from the manifest the runner was built with and from nothing else: no course file, no refresh of
  the arena's checkout, no pinned source. Reading the arena's course files instead would fail for an arena
  whose course is a pinned `source:`, since the runner resolves those only when the pin is its
  own commit (`builtInSource`, `src/defaults/sync.ts`), and a busy runner refreshes its checkout
  only when idle. The list grows by one capability per protocol change; a test fails once the
  manifest holds more than 32 non-baseline entries, and folding them into a new baseline is then
  an owner decision with its own ticket. Baton's API does not change.
- **A leg's needs come from its runtime, not from its course file.** A course file says little:
  `review` declares no outputs, yet emits a `std:` output, and `fix` reads a `ctx` key. The
  schema id is a constant (`REVIEW_QUESTION_SCHEMA`, `src/core/validate.ts`), and `ctx` is
  spread into helpers, so a scan of the source would miss both. The guarantee is made by type
  instead, with a lint rule behind it, since casts can defeat a type. In the standard runtime
  (`src/defaults/`) the leg's `ctx` type carries no manifest key: a leg reads one only through
  `protocolCtx(leg, name)`, and every output leaves through one `protocolOutput(leg, id, value)`.
  A lint rule refuses a read of a manifest `ctx` key, or a use of a `std:` id constant, outside
  the accessor module. Both accessors look the entry up in a table beside the runtime that lists
  each leg's entries. Under test they throw for an entry the leg's row omits, and the whole
  `npm test` suite records which entries each leg used, so a test fails on any that its row
  omits. In production they log the entry and go on: throwing there would end the claim
  `cannot-finish:spec`, an immediate hold, after the agent's work is done, the same loss this
  proposal sets out to remove; the stamp and the runner's pre-start check gate production
  instead.
- **A `ctx` entry says where it is built.** The runner builds `ctx` on three paths, a claim, an
  offline order (R-BTN-202) and a replay, and today the last two leave `offered_leg` out. Each
  `ctx` entry lists the paths that build it, and a test builds `ctx` on each path and checks it.
- **The generator writes it everywhere the scripts go.** Building the leg bundles
  (`src/defaults/stubs.ts`) stamps each bundle's first line with its leg's entries
  (`// baton-protocol: …`). The capabilities go into the TypeScript built-in course graphs
  (`src/defaults/course-pr.ts` and its siblings, where `runner:claim-evidence` is typed today),
  from which the `standard-*` trees are rendered, and into the arena's hand-kept
  `.baton/courses/create-pr`. The rebuild of that copy overlaps B-473 (#613), which proposes the
  same command; whichever lands second uses the other's.
- **Any course is checked.** `baton course test` reads each leg script's stamp, adds the `std:`
  schemas the course file declares together with their bases (`x-baton-base`, followed through
  `baseChain`), and fails when the course file lacks a capability for a non-baseline entry. A
  script with no stamp, and an arena override that the runtime hands `ctx` whole
  (`<leg>.run.mjs`), is reported as unchecked, by name; that is a warning, since an arena's own
  scripts may never use the standard runtime.
- **The CLI says which build it is.** A working-tree build sends
  `Baton-Client: baton/<version>+dev.<12-hex commit>`. Build metadata takes no part in
  precedence (`src/shared/versions.mjs`), so R-BTN-197's comparison does not change.

### 3. Matching: rule 4, no new gate

A leg that requires `runner:std:review-question.1` is offered only to a runner that declares it
([§6.6](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6) rule 4, at claim and at
`advance`; R-BTN-133; [R-BTN-174](../BATON_SPEC/05-courses.md#sec-5-9)). **A runner that
predates the manifest declares none of these, so it never takes such a leg, nor advances into
one.** The protection does not need the old runner to have the new code, and because B-437's
entries are non-baseline (part 1), it covers bering's runner.

What rule 4 does not cover, a runner with this change checks itself, and an older runner does
not:

- **Offline orders** (R-BTN-202) start a leg without a claim. A runner checks the leg's stamp
  against what it speaks, and against the `ctx` entries that path builds, before it runs one,
  and leaves the order queued when it lacks an entry.
- **Course scripts that are not legs** (`select`, `rank`, station functions, and the sync's
  bundled course code) run ungated. The runner checks their stamps as it loads them, and treats
  one it cannot speak as it treats that script failing today, logging the entry it lacks.
  (`close` and `handoff` come from the leg's own bundle, so its stamp covers them.) The sync runs
  from a pinned workflow, so its skew is the workflow pin's.

### 4. Unknown is not the agent's fault

B-476 built this part. A person sees it as `missing-capability` (part 1's family, not a fourth);
B-553 folds the built names `released:unsupported`, its `unsupported` field and
`baton.unsupported` into that family.

- **The runner checks before it runs.** Before the claim's first `advance` into the leg, a
  runner whose code lacks an entry the bundle's stamp names, or whose start path does not build
  a `ctx` entry it names, does not run the leg. It ends the claim `released:unsupported`, with
  the entry in a bounded `unsupported` field of the end and its own `Baton-Client` in the
  `detail`. No run was recorded, so there is nothing to give back. This happens only when a
  course file lacks a requirement its script's stamp has: a declaration gap.
- **What stays the script's fault.** An output whose `std:` id is in neither the runner's
  library nor the stamp is a script fault, so a typo stays `contract-output`.
  `released:unsupported` is not in `SCRIPT_RELEASE_REASONS`, so a script cannot end with it. Its
  stamp can still name an entry nobody knows, and turn an immediate hold into retries that end
  in a hold: the stamp is repository code, reviewed like the rest.
- **Baton names what it lacks.** When Baton refuses an output whose `std:` id its library lacks,
  the refusal keeps `rule_code: output-invalid` and names the id (built as the field
  `unsupported`; in B-548's envelope, the reason `missing-capability` with the id). A runner with
  this change reads it and ends `released:unsupported`. An older runner sees the code it knows.
- **The work is kept.** On that refused path the leg has run, and a released end carries no
  outputs. The runner appends the refused outputs to the run's spool before it ends, so the
  transcript archiver writes them (R-BTN-20), and `baton.unsupported` points at that archive
  entry. Baton holds the pointer, never the content.
- **An older Baton.** A runner that ends `released:unsupported` against a Baton that refuses the
  reason (`checkEnd`, `invalid-params`) ends `released:cannot-finish:transient` with the same
  `detail` instead of rethrowing.
- **Every refusal keeps its cause.** Both places that end `contract-output` on a refusal, the
  `advance` settle and the refused end in `finish`, carry Baton's message as the `detail`.
- **How it is counted** (decision D2). `released:unsupported` counts as a failed attempt of the
  retried class (`countsAsFailed` names it, since it does not start `cannot-finish:`): a
  backoff, then the hold at the third (R-BTN-23), never `contract-output`'s immediate hold. On
  the refused path the leg's run stays counted for `max_runs` (R-BTN-63): giving it back would
  need a new column that `legsRan` skips, and the retry bound already stops a loop. Baton raises
  `baton.unsupported`, naming the runner, its client build and the entry. Attempts count per
  ticket, not per runner, so nothing keeps the same runner from failing all three; the hold then
  carries `baton.unsupported`, which says the course file lacks a need its script has, and that
  is the fix.

### 5. Skew is visible

- **The block says what to upgrade.** When no live runner declares a protocol capability that a
  ready leg needs, the ticket already gets a capability block
  ([§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2)). The block's text names the
  message (`std:review-question@1`), says a runner build lacks it, and lists the live runners
  granted on the repository with their client builds. No new condition is needed: the handoff's
  `baton.unservable` is this block.
- **Runners show their build.** The runner cards (`src/dashboard/screens/runners`) show each
  runner's client build and the protocol capabilities it declares, and mark a runner that lacks
  one a ready ticket needs. Today a runner's `client_version` shows only on Needs you, and only
  below `recommended`.
- **No folding step yet.** A runner declares every non-baseline entry it speaks, so an arena
  pinned to an older Baton commit keeps working, and nothing needs folding until the list nears
  part 2's bound. A requirement that lands while a claim is held is met at the next `advance`:
  rule 4 refuses it, and the claim suspends rather than fails.

### 6. Checks before merge

All of these run offline, with no production access and no credential in CI (decision D3).

- **Contract fixtures per `name@version`.** Each manifest entry has valid and invalid
  fixtures. The runner's checks, Baton's validators and the standard runtime each accept every
  valid fixture of every entry they speak and refuse each invalid one.
- **The kit's computed needs** (part 2) fail a course file that lacks one.
- **A previous-runner skew scenario.** The test takes the whole `src/` and `cli/` trees from the
  commit before this one on `main`: `HEAD^1` when `HEAD` is a merge commit (as CI's PR checkout,
  already `fetch-depth: 2`, and a push to `main` both are), else the merge base with
  `origin/main` when that ref exists, else it skips and says why. Taking only `src/runner` would
  test nothing: the runner imports `src/shared`, where B-437's schema lived. It bundles that old
  tree as its own bundle against the current `node_modules`, as S-BTN-41 bundles the runner
  today, and runs it against this commit's Baton and this commit's `create-pr` bundles, with the
  arena's course over plain git. It is never offered, and never advances into, a leg that needs
  an entry it does not declare, and none of its claims ends `contract-output` for a message it
  does not know. On a PR that adds an entry, this is the test
  that same-commit tests cannot be; where nothing is added, it still guards the runtime against
  the runner it replaces.
- **`npm run check:skew`** prints the entries a change adds and the legs each new need lands
  on, and warns that runners must be upgraded before those legs run. The scenario runs inside
  `vitest`, so CI's `test:no-quint` runs it with no `.github/` change; printing `check:skew` in
  CI would be one, and that is the owner's step.
- **Rollout order**, written in `DEVELOPMENT.md`: Baton, then runners, then legs. Matching makes
  the wrong order wait, not fail.

### 7. Later: a protocol canary

A runner proves the protocol paths at start and daily with a Baton-created ticket
([#610](https://github.com/immediately-run/baton/pull/610)) before it takes real work. Nothing
else here sees a **change of meaning** that keeps a message's shape. Until the canary exists,
such a change needs a hand-declared `runner:` feature, as `runner:claim-evidence` is. Rule 9
could not carry it: it reads the arena's checkout, not the runner's code.
The canary is not ticketed here: it waits for Baton-created tickets.

## What changes in the spec

| Rule | Change | Ticket |
|---|---|---|
| [§9.4](../BATON_SPEC/09-claims.md#sec-9-4) end reasons | add `released:unsupported` with its bounded `unsupported` field: the runner's code lacks an entry the leg's stamp names, or Baton's refusal names an id it lacks; the claim rests where the leg started; a failed attempt of the retried class | B-476 (the end, Baton's refusal), B-477 (the stamp) |
| [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3) | add `baton.unsupported` to core's conditions | B-476 |
| [§14](../BATON_SPEC/14-api.md) refusal body | the id Baton lacks beside `rule_code: output-invalid` (built as `unsupported`), and B-548's envelope | B-476, B-548 |
| [R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3) | a working-tree build appends its commit as build metadata | B-476 |
| [R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4) | protocol capabilities, the one home of the name form: the runner declares every non-baseline entry its manifest has, and checks stamps before a leg, on offline orders and on scripts that are not legs | B-477 |
| [R-BTN-82](../BATON_SPEC/05-courses.md#sec-5-5) | a leg's protocol needs, from its script's stamp and its declared schemas, are R-BTN-133's; the kit checks them | B-477 |
| [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7), [§6.6](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6) rule 9 | retire rule 9, `min_runner_version` and `stale-skills`: a course's protocol is its legs' computed needs (R-BTN-133) | B-477, B-553 |
| §6.6, §9.4, [R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3) | the version checks named for what they compare: `client-too-old` and `missing-capability`, the `unsupported` end, field and condition shown in the latter | B-553 |
| [§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2) capability rows | a protocol capability's block names the message and the runners lacking it | B-478 |
| [§11.4](../BATON_SPEC/11-people.md#sec-11-4) runner cards | client build and protocol capabilities | B-478 |
| §15 scenarios | contract fixtures; the previous-runner skew scenario | B-479 |

Each amendment runs `npm run spec:impact` on the ids it touches, as
[spec writing](../../docs/context/spec-writing.mdx) requires. Core changes in four places (the
refusal's field, the new end's counting, the new condition and the block's text), and its
matching does not change.

## Decisions

The owner, 2026-12-03, in the session that drafted this proposal: "D1-d4: you recommendations are accepted". Each
decision below took its option (a); the other options stay as the rejected alternatives. The
tickets are written to these answers, and each answer remains reversible: changing one changes
only the ticket named.

- **D1 — where a leg's needs are written** (B-477). **(a, decided)** The generator writes
  them into every course file that ships its bundles, and the kit fails a file that lacks one:
  the course file still says everything a leg needs. (b) Core reads the stamps at sync and adds
  the needs itself: nobody writes them, but core learns to read leg scripts, which
  [value 3](../../docs/context/values.mdx) keeps out of core: it would know course scripts. Reversible.
- **D2 — how `released:unsupported` is counted** (B-476). **(a, decided)** As a retried
  failed attempt (backoff, then the hold at the third), with `baton.unsupported` naming the
  cause: no new state, and it cannot loop; the same runner may spend all three attempts, and the
  hold names the course file's gap. (b) Not counted at all, with a runner-local record
  that keeps that runner off the leg until it restarts: no backoff for an upgraded runner, but
  new runner state, and a restart without an upgrade loops once more. (c) The handoff's
  suspension in place: the same runner can take the leg again at once. (d) R-BTN-126's
  `released:blocked` with a capability prerequisite, which is no failed attempt and drops the
  capability from the runner: it fits a holding the runner lost, but in a declaration gap the
  leg requires no capability to drop, so core would learn protocol entries. Reversible.
- **D3 — whether CI reads the live fleet** (B-479). **(a, decided)** No. CI runs offline
  checks and the previous-runner scenario, and Baton shows the live gap after the sync (part 5).
  (b) CI reads the runners from Baton with a read-only key and names the runners to upgrade
  before merge, which puts a credential in CI and needs a `.github/` change, both the owner's.
  Reversible.
- **D4 — what a runner declares** (B-477). **(a, decided)** Every non-baseline entry its
  code speaks, bounded by a test at 32 and folded by an owner decision when it nears that: no
  API change, no course reading, and it works for pinned sources and busy runners. (b) Only the
  entries its arena's course files require, as the first draft had it: a shorter list, but a
  runner resolves a pinned `source:` course only at its own commit, so arenas on pinned sources
  would never be offered the legs. (c) The heartbeat answer lists what the arena's courses
  require: correct, but an API change. Reversible.

## Silent failures, and the test that catches each

| What goes wrong | Today | After | Test |
|---|---|---|---|
| A leg's runtime emits a `std:` schema its runner's library lacks | `contract-output` with a message about pointers; the agent blamed, the ticket held | never offered to that runner (part 3); on a declaration gap, `released:unsupported` before the leg runs | the previous-runner scenario; unit: a stamp entry the runner lacks |
| A leg reads a `ctx` key an older runner does not build (`claim.offered_leg`) | the owner's answer ignored, with no fault | never offered to that runner | the suite-wide accessor record; the previous-runner scenario |
| A runtime path uses an entry its leg's row omits | silent until production | the accessor throws in every test that reaches the path; the lint refuses a read around it | the suite-wide accessor record; the lint |
| A start path does not build a `ctx` entry the leg reads (`offered_leg` on an offline order or a replay) | the leg runs without it | the runner does not start the leg | unit: `ctx` built on each path |
| A course file lacks a need its script's stamp has | silent | `baton course test` fails | unit: the kit on a fixture course |
| A schema inherits a new `std:` base | silent | its course's legs need the base's capability | unit: the kit follows `x-baton-base` |
| Baton lacks a `std:` schema a newer runner or leg uses | `output-invalid`, then `contract-output` with no `detail` | `output-invalid` with `unsupported`, then `released:unsupported`, the outputs in the archive | integration: an advance with an unknown `std:` id |
| A refusal ends `contract-output` | its message is dropped | the message is the `detail` | unit: both settle paths carry it |
| Two runners on different commits report `0.1.5+dev` | indistinguishable | the commit is in the build metadata | S-BTN-227's runner half |
| An offline order runs a leg its runner cannot speak | the result is lost | a runner with this change leaves the order queued | unit: an order whose stamp names a missing entry |
| No live runner speaks what a ready leg needs | a capability block naming only a capability | the block names the message and the runners to upgrade | integration: the block's text and runner list |
| A change of meaning with the same shape | silent | a hand-declared `runner:` feature, then the canary (part 7) | none automatic: the residual risk |
| An older runner meets a course script that is not a leg | ungated | still ungated for that runner | none: the residual risk |

## How this would have caught B-437

1. Had the manifest existed, B-437 would have added `std:review-question@1` and the
   `ctx.claim.offered_leg` key as new entries. As it is, the first manifest takes its baseline
   from before B-437 (part 1), so both are non-baseline from the start: the same outcome.
2. B-437's runtime emits the question through `protocolOutput('review', …)` and reads
   `offered_leg` through `protocolCtx('fix', …)`. Each throws in every test that
   reaches it until the table lists the entry. The generator then stamps the bundles and writes
   `runner:std:review-question.1` into `review`'s requirements and
   `runner:ctx:claim-offered-leg.1` into `fix`'s, in the built-in graph and the arena's
   `create-pr`. Had the generator not run, B-477's test that the course files match the computed
   needs would have failed the PR's `npm test`.
3. The previous-runner scenario runs the runner from the commit before B-437's, which does not declare the
   new capabilities: it is never offered `review` or `fix`, and the scenario passes.
   `check:skew` warns that runners must be upgraded before these legs run.
4. After merge and sync, bering (`8cfa45d9`, which predates the manifest) declares no protocol
   capability. So does every runner older than the manifest, so `review` and `fix` wait for
   upgraded runners: that is the cost of the rollout, stated in `DEVELOPMENT.md`. It keeps running every other leg, and `review` and `fix` go to an upgraded
   runner. If none is live, each ticket shows a capability block naming `std:review-question@1`
   and bering's build.
5. No `review` runs on a runner that cannot carry its question, so none is lost, and no agent
   is blamed. The supervising session restarts bering on a
   newer commit, as it did on 2026-12-03.

## Order

1. [B-476](../../tickets/archive/B-476.mdx): unknown is not the agent's fault (part 4). It pairs with
   B-470.
2. [B-477](../../tickets/B-477.mdx): the manifest, computed needs and declarations, and
   matching (parts 1 to 3).
3. [B-478](../../tickets/B-478.mdx): skew made visible (part 5).
4. [B-479](../../tickets/B-479.mdx): checks before merge (part 6).

B-476 depends on nothing. B-477 depends on B-476, whose end its pre-start check uses. B-478
depends on both (B-476's build in the block text, B-477's capabilities), and B-479 on B-477.
The owner accepted D1 to D4 on 2026-12-03, and the tickets are `available`.
