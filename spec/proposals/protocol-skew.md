---
title: "Proposal — version skew between legs, runners and Baton"
description: "A runner older than the legs it ran lost three owner questions as the agent's fault. Name every message legs and runners exchange, compute each leg's needs from what its runtime uses and each runner's declarations from its code, match them with the runner capabilities Baton already has, stop blaming the agent for its runner's age, and test against the previous runner before merge."
---

# Proposal — version skew between legs, runners and Baton

**Status:** proposed, not built. Drafted on 2026-12-03 from the protocol-skew handoff
([#612](https://github.com/immediately-run/baton/pull/612),
`docs/plans/handoff-2026-12-03-protocol-skew.mdx`) and revised after two adversarial reviews.
The four tickets are [B-476](../../tickets/B-476.mdx), [B-477](../../tickets/B-477.mdx),
[B-478](../../tickets/B-478.mdx) and [B-479](../../tickets/B-479.mdx). Nothing here amends
BATON_SPEC until a ticket lands it.

## What happened

- **The loss.** On bering, the `review` legs of B-404, B-462 and B-365 each put a question to
  the owner, and each claim ended `released:cannot-finish:contract-output`. That end is a failed
  attempt that holds the ticket for an owner decision
  ([§9.4](../BATON_SPEC/09-claims.md#sec-9-4); `nonRetryableClass` in `src/core/attempts.ts`).
  The questions survived only in the leg archive.
- **The cause.** Bering's runner ran CLI `8cfa45d9` (2026-12-01; package version `0.1.5`).
  B-437 ([#529](https://github.com/immediately-run/baton/pull/529), merged as `b3b9123` on
  2026-12-02) added `std:review-question@1` to `src/shared/std.mjs`. The runner resolves every
  `std:` id from its **own** copy of that file (`src/runner/home.ts`, `schema()`), so the old
  runner did not know the id. The leg scripts came from `main` at each claim's snapshot, so they
  already emitted it.
- **Where it failed.** The `review` leg declares no outputs. The standard runtime adds the
  question as an undeclared output when the review asks (`src/defaults/stub-runtime.ts`,
  `reviewQuestionOutput`), which `declaredOutputFault` (`src/core/contracts.ts`) allows. The old
  runner's own output check (`checkLegOutputs`, `src/runner/contracts.ts`) then found no schema
  for the id: `unboundedAt` reported it unknown, and the runner threw
  `output review-question must be given by pointer`, a message that names neither the schema nor
  the runner's age. It ended the claim `contract-output` (`src/runner/claimRun.ts`, line 1109 at
  `8cfa45d9`, 1110 at the time of writing). Baton never saw the output, and it would have
  accepted it, since it deploys from `main`.
- **The other direction.** A runner **ahead** of Baton meets the same verdict by another path:
  Baton refuses an unknown `std:` id `output-invalid`, and `refusalKind` maps that to
  `contract-output` (`src/runner/protocol.ts`, line 159 at the time of writing). That settle,
  and the refused-end path in `finish` (line 1832), drop Baton's message, the class of fault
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

Three mechanisms exist. None caught this, and two could not have.

- **Course versions (rule 9,
  [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7)).** The runner declares the `version` its
  **home checkout** names (`src/runner/main.ts`, `explicitCourses`), not anything about its own
  code. Bering refreshes its home at every claim, so it would have declared create-pr's newest
  version even if B-437 had raised `min_runner_version`. The rule says so itself: "It gates a
  course's protocol, never runner features, which are `runner:` capabilities (R-BTN-133)."
- **Client versions ([R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3)).** `Baton-Client`
  carries the package version, and a working-tree build adds `+dev` with no commit.
  `8cfa45d9` and every later commit up to the next bump report `0.1.5+dev`, and `min` is
  `0.0.0` (`MIN_CLIENT`, `src/core/http.ts`).
- **`runner:` capabilities ([R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4)).** This is
  the right mechanism. A runner declares `runner:<feature>` from its own code, rule 4 refuses a
  claim or an `advance` that lacks a required one (`src/core/gates.ts`), and Baton leaves such
  legs out of its recommendations. `runner:claim-evidence` works this way today
  (`src/runner/sidecar.ts`, create-pr's `archive` leg). B-437 needed a `runner:` requirement on
  `review` and `fix`, and nobody typed one.

**So the gap is not a missing gate. Both sides of the declaration were maintained by hand, and
the hand forgot.** This proposal keeps the gate Baton has and computes both sides of it.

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

Each entry has a JSON Schema and a `since`: `baseline` for everything in the manifest's first
version, or the manifest version that added it. A test checks the TypeScript types that carry
these messages against the schemas; where a type is an open record today (`ChannelRequest`), the
ticket narrows it first. **A changed message is a new entry, never a silent addition:** the
runner's channel refuses unknown result fields (`unexpected field in channel result`), and a
field one side starts sending is useless to a reader that ignores it.

The runner–Baton HTTP API keeps R-BTN-197's semver plus fixtures (part 6), with one change:
Baton's refusals add fields rather than codes (part 4), because a runner meeting a `rule_code`
it does not know rethrows and is reaped (`finish`, `claimRun.ts`).

### 2. Needs and declarations are computed

- **The capability name.** A non-baseline entry's capability is
  `runner:<kind>:<name>.<version>`, with `kind` one of `std`, `result`, `channel` and `ctx`, and
  `_` written as `-`: `runner:std:review-question.1`, `runner:ctx:claim-offered-leg.1`. The
  course pattern (`src/core/course.ts`) refuses `@` and `_`; a test checks every entry's name
  against it and the heartbeat's (`src/core/validate.ts`).
- **A runner declares what its code speaks, among what is required.** As it already does for
  `runner:claim-evidence` (`src/runner/sidecar.ts`), the runner reads the course files its home
  checkout holds, whenever rule 9 refreshes them, and declares the protocol capabilities they
  require that its code speaks. The list stays as short as what is in use, and Baton's API does
  not change.
- **A leg's needs come from its runtime, not from its course file.** A course file says little:
  `review` declares no outputs, yet emits a `std:` output, and `fix` reads a `ctx` key. The
  schema id is a constant (`REVIEW_QUESTION_SCHEMA`, `src/core/validate.ts`), and `ctx` is
  spread into helpers, so a scan of the source would miss both. The guarantee is made by type
  instead. In the standard runtime (`src/defaults/`) the leg's `ctx` type carries no manifest
  key: a leg reads one only through `protocolCtx(leg, name)`, and every output leaves through
  one `protocolOutput(leg, id, value)`. Both look the entry up in a table beside the runtime that
  lists each leg's entries, and throw `error.spec` for an entry the leg's row omits, in tests and
  in production alike. The whole `npm test` suite records which entries each leg used, and a
  test fails on any that its row omits.
- **The generator writes it everywhere the scripts go.** Building the leg bundles
  (`src/defaults/stubs.ts`) stamps each bundle's first line with its leg's entries
  (`// baton-protocol: …`) and writes the matching capabilities into that leg's
  `requires.capabilities` in every course file that ships the bundle: the `standard-*` trees and
  the home's hand-kept `.baton/courses/create-pr`.
- **Any course is checked.** `baton course test` reads each leg script's stamp, adds the `std:`
  schemas the course file declares together with their bases (`x-baton-base`, followed through
  `baseChain`), and fails when the course file lacks a capability for a non-baseline entry. A
  script with no stamp, and a home override that the runtime hands `ctx` whole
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
one.** The protection does not need the old runner to have the new code.

What rule 4 does not cover, a runner with this change checks itself, and an older runner does
not:

- **Offline orders** (R-BTN-202) start a leg without a claim. A runner checks the leg's stamp
  against what it speaks before it runs one, and leaves the order queued when it lacks an
  entry.
- **Course scripts that are not legs** (`select`, `rank`, station functions, and the sync's
  bundled course code) run ungated. The runner checks their stamps as it loads them, and treats
  one it cannot speak as it treats that script failing today, logging the entry it lacks.
  (`close` and `handoff` come from the leg's own bundle, so its stamp covers them.) The sync runs
  from a pinned workflow, so its skew is the workflow pin's.

### 4. Unknown is not the agent's fault

- **The runner checks before it runs.** At a leg's start, a runner whose code lacks an entry the
  bundle's stamp names does not run the leg. It ends the claim `released:unsupported`, with the
  entry and its own `Baton-Client` in the `detail`. This happens only when a course file lacks a
  requirement its script's stamp has: a declaration gap.
- **What stays the script's fault.** An output whose `std:` id is in neither the runner's
  library nor the stamp is a script fault, so a typo stays `contract-output`.
  `released:unsupported` is not in `SCRIPT_RELEASE_REASONS`, so a script cannot end with it. Its
  stamp can still name an entry nobody knows, and turn an immediate hold into retries that end
  in a hold: the stamp is repository code, reviewed like the rest.
- **Baton names what it lacks.** When Baton refuses an output whose `std:` id its library lacks,
  the refusal keeps `rule_code: output-invalid` and adds `unsupported: "<id>"`. A runner with
  this change reads the field and ends `released:unsupported`. An older runner sees the code it
  knows.
- **Every refusal keeps its cause.** Both places that end `contract-output` on a refusal, the
  `advance` settle and the refused end in `finish`, carry Baton's message as the `detail`.
- **How it is counted** (decision D2). `released:unsupported` counts as a failed attempt of the
  retried class (`countsAsFailed` names it, since it does not start `cannot-finish:`): a
  backoff, then the hold at the third (R-BTN-23), never `contract-output`'s immediate hold. The
  run its `advance` recorded is given back, so it spends none of the leg's `max_runs`
  (R-BTN-63). Baton raises `baton.unsupported`, naming the runner, its client build and the
  entry. An upgraded runner takes the leg after the backoff.

### 5. Skew is visible

- **The block says what to upgrade.** When no live runner declares a protocol capability that a
  ready leg needs, the ticket already gets a capability block
  ([§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2)), with `baton.unclaimable`
  after 15 minutes and `baton.capability-missing` after 24 hours. The block's text names the
  message (`std:review-question@1`), says a runner build lacks it, and lists the live runners
  granted on the repository with their client builds. No new condition is needed: the handoff's
  `baton.unservable` is this block.
- **Runners show their build.** The runner cards (`src/dashboard/screens/runners`) show each
  runner's client build and the protocol capabilities it declares, and mark a runner that lacks
  one a ready ticket needs. Today a runner's `client_version` shows only on Needs you, and only
  below `recommended`.
- **No folding step.** Since a runner declares only what its home's course files require, an
  entry that no course file requires any more drops out of every declaration by itself. Runners
  never stop declaring an entry they speak while a course file requires it, so a home pinned to
  an older Baton commit keeps working. A requirement that lands while a claim is held is met at
  the next `advance`: rule 4 refuses it, and the claim suspends rather than fails.

### 6. Checks before merge

All of these run offline, with no production access and no credential in CI (decision D3).

- **Contract fixtures per `name@version`.** Each manifest entry has valid and invalid
  fixtures. The runner's checks, Baton's validators and the standard runtime each accept every
  valid fixture of every entry they speak and refuse each invalid one.
- **The kit's computed needs** (part 2) fail a course file that lacks one.
- **A previous-runner skew scenario.** The test takes the runner's source from the commit
  before this one on `main`: `HEAD^1` when `HEAD` is a merge commit (as CI's PR checkout and a
  push to `main` both are), else the merge base with `origin/main` when that ref exists, else it
  skips and says why. It bundles that `src/runner` in-process against the current
  `node_modules`, as the runner tests do today, and runs it against this commit's Baton and a
  fixture course over plain git. It is never offered, and never
  advances into, a leg that needs an entry it does not declare, and none of its claims ends
  `contract-output` for a message it does not know. On a PR that adds an entry, this is the test
  that same-commit tests cannot be; where nothing is added, it still guards the runtime against
  the runner it replaces.
- **`npm run check:skew`** prints the entries a change adds and the legs each new need lands
  on, and warns that runners must be upgraded before those legs run. Wiring it into `.github/`
  is the owner's step.
- **Rollout order**, written in `DEVELOPMENT.md`: Baton, then runners, then legs. Matching makes
  the wrong order wait, not fail.

### 7. Later: a protocol canary

A runner proves the protocol paths at start and daily with a Baton-born ticket
([#610](https://github.com/immediately-run/baton/pull/610)) before it takes real work. Nothing
else here sees a **change of meaning** that keeps a message's shape. Until the canary exists,
such a change needs a hand-declared `runner:` feature, as `runner:claim-evidence` is.
`min_runner_version` cannot carry it, because rule 9 reads the home, not the runner's code.
The canary is not ticketed here: it waits for Baton-born tickets.

## What changes in the spec

| Rule | Change | Ticket |
|---|---|---|
| [§9.4](../BATON_SPEC/09-claims.md#sec-9-4) end reasons | add `released:unsupported`: the runner's code lacks an entry the leg's stamp names, or Baton's refusal names an id it lacks; the claim rests where the leg started; a failed attempt of the retried class, its run given back | B-476 (Baton's refusal), B-477 (the stamp) |
| [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3) | add `baton.unsupported` to core's conditions | B-476 |
| [§14](../BATON_SPEC/14-api.md) refusal body | `unsupported: "<id>"` beside `rule_code: output-invalid` | B-476 |
| [R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3) | a working-tree build appends its commit as build metadata | B-476 |
| [R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4) | protocol capabilities, the one home of the name form: the runner computes its declarations from the manifest, among those its home's course files require, and checks stamps on offline orders and on scripts that are not legs | B-477 |
| [R-BTN-82](../BATON_SPEC/05-courses.md#sec-5-5) | a leg's protocol needs, from its script's stamp and its declared schemas, are R-BTN-133's; the kit checks them | B-477 |
| [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7) | rule 9 reads the home's course version and sees no runner code; runner needs are R-BTN-133's | B-477 |
| [§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2) capability rows | a protocol capability's block names the message and the runners lacking it | B-478 |
| [§11.4](../BATON_SPEC/11-people.md#sec-11-4) runner cards | client build and protocol capabilities | B-478 |
| §15 scenarios | contract fixtures; the previous-runner skew scenario | B-479 |

Each amendment runs `npm run spec:impact` on the ids it touches, as
[spec writing](../../docs/context/spec-writing.mdx) requires. Core changes in four places (the
refusal's field, the new end's counting, the new condition and the block's text), and its
matching does not change.

## Decisions for the owner

Each has a recommendation. The tickets are written to the recommendation, and a different
answer changes only the ticket named.

- **D1 — where a leg's needs are written** (B-477). **(a, recommended)** The generator writes
  them into every course file that ships its bundles, and the kit fails a file that lacks one:
  the course file still says everything a leg needs. (b) Core reads the stamps at sync and adds
  the needs itself: nobody writes them, but core learns to read leg scripts, which
  [value 4](../../docs/context/values.mdx) keeps out of core. Reversible.
- **D2 — how `released:unsupported` is counted** (B-476). **(a, recommended)** As a retried
  failed attempt (backoff, then the hold at the third), with `baton.unsupported` naming the
  cause: no new state, and it cannot loop. (b) Not counted at all, with a runner-local record
  that keeps that runner off the leg until it restarts: no backoff for an upgraded runner, but
  new runner state, and a restart without an upgrade loops once more. (c) The handoff's
  suspension in place: the same runner can take the leg again at once. Reversible.
- **D3 — whether CI reads the live fleet** (B-479). **(a, recommended)** No. CI runs offline
  checks and the previous-runner scenario, and Baton shows the live gap after the sync (part 5).
  (b) CI reads the runners from Baton with a read-only key and names the runners to upgrade
  before merge, which puts a credential in CI and needs a `.github/` change, both the owner's.
  Reversible.
- **D4 — how the declared list stays short** (B-477). **(a, recommended)** Runners declare only
  the protocol capabilities their home's course files require, as `runner:claim-evidence` is
  declared today: no folding step, no API change, and nothing breaks for a home pinned to an
  older Baton. (b) Runners declare every entry they speak, with a heartbeat bound and a hand-run
  fold; that needs releases that retire old clients, which the fleet's `+dev` builds do not mark.
  Reversible.

## Silent failures, and the test that catches each

| What goes wrong | Today | After | Test |
|---|---|---|---|
| A leg's runtime emits a `std:` schema its runner's library lacks | `contract-output` with a message about pointers; the agent blamed, the ticket held | never offered to that runner (part 3); on a declaration gap, `released:unsupported` before the leg runs | the previous-runner scenario; unit: a stamp entry the runner lacks |
| A leg reads a `ctx` key an older runner does not build (`claim.offered_leg`) | the owner's answer ignored, with no fault | never offered to that runner | the suite-wide accessor record; the previous-runner scenario |
| A runtime path uses an entry its leg's row omits | silent until production | the accessor throws `error.spec`, in every test that reaches the path | the suite-wide accessor record |
| A course file lacks a need its script's stamp has | silent | `baton course test` fails | unit: the kit on a fixture course |
| A schema inherits a new `std:` base | silent | its course's legs need the base's capability | unit: the kit follows `x-baton-base` |
| Baton lacks a `std:` schema a newer runner or leg uses | `output-invalid`, then `contract-output` with no `detail` | `output-invalid` with `unsupported`, then `released:unsupported` | integration: an advance with an unknown `std:` id |
| A refusal ends `contract-output` | its message is dropped | the message is the `detail` | unit: both settle paths carry it |
| Two runners on different commits report `0.1.5+dev` | indistinguishable | the commit is in the build metadata | S-BTN-227's runner half |
| An offline order runs a leg its runner cannot speak | the result is lost | a runner with this change leaves the order queued | unit: an order whose stamp names a missing entry |
| No live runner speaks what a ready leg needs | a capability block naming only a capability | the block names the message and the runners to upgrade | integration: the block's text and runner list |
| A change of meaning with the same shape | silent | a hand-declared `runner:` feature, then the canary (part 7) | none automatic: the residual risk |
| An older runner meets a course script that is not a leg | ungated | still ungated for that runner | none: the residual risk |

## How this would have caught B-437

1. B-437 adds `std:review-question@1` to the library and `offered_leg` to the runner's
   `ctx.claim`, and the manifest adds both entries with `since: 2`.
2. B-437's runtime emits the question through `protocolOutput('review', …)` and reads
   `offered_leg` through `protocolCtx('fix', …)`. Each throws `error.spec` in every test that
   reaches it until the table lists the entry. The generator then stamps the bundles and writes
   `runner:std:review-question.1` into `review`'s requirements and
   `runner:ctx:claim-offered-leg.1` into `fix`'s, in `create-pr` and `standard-create-pr`. Had the generator not run,
   `baton course test` on the PR would have failed.
3. The previous-runner scenario runs the runner from the commit before B-437's, which does not declare the
   new capabilities: it is never offered `review` or `fix`, and the scenario passes.
   `check:skew` warns that runners must be upgraded before these legs run.
4. After merge and sync, bering (`8cfa45d9`, which predates the manifest) declares no protocol
   capability. It keeps running every other leg, and `review` and `fix` go to an upgraded
   runner. If none is live, each ticket shows a capability block naming `std:review-question@1`
   and bering's build, and `baton.unclaimable` follows at 15 minutes.
5. No question is lost and no agent is blamed. The supervising session restarts bering on a
   newer commit, as it did on 2026-12-03.

## Order

1. [B-476](../../tickets/B-476.mdx): unknown is not the agent's fault (part 4). It pairs with
   B-470.
2. [B-477](../../tickets/B-477.mdx): the manifest, computed needs and declarations, and
   matching (parts 1 to 3).
3. [B-478](../../tickets/B-478.mdx): skew made visible (part 5).
4. [B-479](../../tickets/B-479.mdx): checks before merge (part 6).

B-478 and B-479 depend on B-477. B-476 depends on nothing; the pre-start stamp check (part 4)
is B-477's, which makes the stamps.
