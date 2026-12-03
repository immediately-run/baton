---
title: "Proposal — version skew between legs, runners and Baton"
description: "A runner older than the legs it ran lost three owner questions as the agent's fault. Name every message at the leg–runner boundary, compute what each leg requires from the course file and match it with the runner capabilities Baton already has, never blame the agent for a message its runner does not know, and test skew before merge."
---

# Proposal — version skew between legs, runners and Baton

**Status:** proposed, not built. Drafted on 2026-12-03 from the protocol-skew handoff
([#612](https://github.com/immediately-run/baton/pull/612),
`docs/plans/handoff-2026-12-03-protocol-skew.mdx`). The four tickets are
[B-476](../../tickets/B-476.mdx), [B-477](../../tickets/B-477.mdx),
[B-478](../../tickets/B-478.mdx) and [B-479](../../tickets/B-479.mdx). Nothing here amends
BATON_SPEC until a ticket lands it.

## What happened

- **The loss.** On bering, the `review` legs of B-404, B-462 and B-365 each put a question to
  the owner, and each claim ended `released:cannot-finish:contract-output`. That end is a failed
  attempt that holds the ticket for an owner decision
  ([§9.4](../BATON_SPEC/09-claims.md#sec-9-4); `nonRetryableClass` in `src/core/attempts.ts`).
  The questions survived only in the leg archive.
- **The cause.** Bering's runner ran CLI `8cfa45d9` (2026-12-01, before
  [#529](https://github.com/immediately-run/baton/pull/529) merged as `b3b9123`). B-437 added
  the schema `std:review-question@1` to `src/shared/std.mjs`. The runner resolves every `std:`
  id from its **own** copy of that file (`src/runner/home.ts`, `schema()`), so the old runner
  did not know the id. The leg scripts came from `main` at each claim's snapshot, so they
  already emitted it.
- **Two paths, one verdict.** An unknown `std:` id fails the runner's own output check
  (`checkLegOutputs` in `src/runner/contracts.ts`, ending at `src/runner/claimRun.ts:1110`), or,
  if it gets past that check, Baton refuses it with `rule_code: output-invalid` and
  `refusalKind` (`src/runner/protocol.ts:159`) maps that to `contract-output`. Either way the
  agent is blamed for its runner's age. The refusal path also drops Baton's message
  (`claimRun.ts:1268` settles with no `detail`), the class of fault B-470 fixes for the
  dependency verdict.

The owner's diagnosis, as the handoff quotes it: mechanisms like asking questions within legs
"are not tested, and so they surface as contract violations in production", and "We can't
assume all workers and the baton server are upgraded atomically … but we can likely improve
detection."

## What the gates in place measure

Three mechanisms exist. None of them caught this, and two could not have.

- **Course versions (rule 9,
  [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7)).** The runner declares the `version` its
  **home checkout** names (`src/runner/main.ts`, `explicitCourses`), not anything about its own
  code. Bering refreshes its home at every claim, so it would have declared create-pr's newest
  version even if B-437 had raised `min_runner_version`. Rule 9 measures how fresh the home is,
  and the rule itself says so: "It gates a course's protocol, never runner features, which are
  `runner:` capabilities (R-BTN-133)."
- **Client versions ([R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3)).** `Baton-Client`
  carries semver, and a runner built from a working tree sends `+dev`, with no commit. Every
  commit between two releases reads as the same client.
- **`runner:` capabilities ([R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4)).** This is
  the right mechanism. A runner declares `runner:<feature>` from its own code, rule 4 refuses a
  claim that lacks a required one, and Baton leaves such legs out of its recommendations.
  `runner:claim-evidence` works this way today (`src/runner/sidecar.ts`, create-pr's `archive`
  leg). B-437 needed a `runner:` requirement on `review`, and nobody typed one.

**So the gap is not a missing gate. The declaration was maintained by hand, and the hand
forgot.** This proposal keeps the gate Baton has and computes both sides of it.

## The design

### 1. One protocol manifest

`src/shared/protocol.mjs` lists every message at the leg–runner boundary as `name@version`:

- every `std:` schema (the library in `src/shared/std.mjs` stays where it is; the manifest
  names its ids);
- the four result shapes (`LegResult` in `src/runner/protocol.ts`) and the fields each carries;
- the channel's requests (`raise`, `output`, `done`, `release`, `suspend`, R-BTN-106).

Each entry has a JSON Schema, and the TypeScript type is checked against it by a test, so the
schema and the type cannot drift. Each entry also has a `since`: `baseline` for everything the
manifest's first version holds, or the manifest version that added it. **A version is
additive only where the reader ignores what it does not know.** The runner's channel refuses
unknown result fields (`unexpected field in channel result`) and Baton's validators are strict,
so on this boundary every new field or schema is a new `name@version`, never a silent addition.

The runner–Baton HTTP API stays under R-BTN-197's semver and is covered by fixtures (part 6), not
by named messages per endpoint (decision D5).

### 2. Requirements and declarations are computed

- **A runner declares what its code speaks.** For each non-baseline manifest entry it speaks,
  the runner declares a `runner:` capability, `runner:` + the id with `:` and `@` written as `.`
  (`runner:std.review-question.1`). It declares only those Baton accepts too: the heartbeat
  answer lists the non-baseline ids Baton's own library holds, so a runner ahead of Baton takes
  no leg whose result Baton would refuse.
- **A leg's requirement comes from its course file.** A leg requires the `runner:` capability
  of every non-baseline `std:` schema it declares as an input or output (R-BTN-82), and of the
  result shapes and channel requests its script's runtime uses. The standard courses' runtime
  (`src/defaults/stub-runtime.ts`) is built against one manifest version, which the generator
  stamps on each leg bundle's first line.
- **Who writes it** (decision D1): the generator that regenerates the standard trees
  (`src/defaults/stubs.ts`) writes the computed `runner:` capabilities into each leg's
  `requires.capabilities` in `course.json`. `baton course test` computes the same set for any
  course, generated or hand-written, and fails when the course file lacks one. Core is
  unchanged: it matches what the file says, as it does now.
- **The CLI says which build it is.** A working-tree build sends
  `Baton-Client: baton/<version>+dev.<12-hex commit>`. Semver build metadata takes no part in
  precedence, so R-BTN-197's comparison does not change.

### 3. Matching at claim: rule 4, no new gate

A leg that requires `runner:std.review-question.1` is offered only to a runner that declares
it ([§6.6](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6) rule 4; R-BTN-133;
[R-BTN-174](../BATON_SPEC/05-courses.md#sec-5-9)). **A runner that predates the manifest
declares none of these, so it never takes such a leg.** The protection does not depend on the
old runner having the new code. `min_runner_version` stays a manual floor for changes of
meaning that no message shape shows.

The heartbeat carries at most 64 capabilities (`src/core/validate.ts`). The manifest holds at
most 24 non-baseline entries, and the kit fails past that. Entries fold into a new baseline as
releases retire old clients (decision D4).

### 4. Unknown is not the agent's fault

- **At the runner.** An output whose `std:` id the runner's library lacks, a result field it
  does not know, or a channel request it does not know ends the claim `released:unsupported`
  (decision D2). The runner does not count it as a failed attempt, keeps the leg's raw result
  (masked, bounded) in the hand-off, and puts the unknown `name@version` and its own
  `Baton-Client` in the end's `detail`.
- **At Baton.** An output whose `std:` id Baton's library lacks is refused
  `rule_code: unsupported`, separate from `output-invalid`, which keeps meaning a value that
  fails a schema Baton knows. `refusalKind` maps `unsupported` to `released:unsupported`.
- **Every refusal keeps its cause.** A `contract-output` settle carries Baton's refusal message
  as its `detail`, as B-470 does for the dependency verdict.
- **Baton raises `baton.unsupported`** on the ticket, naming the runner, its client build and
  the message, and holds the ticket until a person lifts the hold. With requirements computed,
  this end means a declaration gap or a runner that lies, so it should be rare and loud.

### 5. Skew is visible

- **The block says what to upgrade.** A ticket blocked on a `runner:` protocol capability
  already gets a capability block when no live runner declares it
  ([§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2)), `baton.unclaimable`
  after 15 minutes and `baton.capability-missing` after 24 hours. The block's text names the
  message (`std:review-question@1`), says it is a runner build that lacks it, and lists the
  live runners granted on the repository with their client builds. No new condition is needed:
  the handoff's `baton.unservable` is the capability block already there.
- **Runners show their build.** The runner cards (`src/dashboard/screens/runners`) show each runner's client build and the
  protocol capabilities it declares, and marks a runner that lacks one a ready ticket needs.
- **Folding.** A non-baseline entry folds into the baseline once R-BTN-197's `min` is a release
  that speaks it (decision D4). Raising `min` already needs 14 days of notice, so no runner that
  Baton still serves lacks a folded entry.

### 6. Checks before merge

All of these run offline, with no production access and no credential in CI (decision D3).

- **Contract fixtures per `name@version`.** Each manifest entry has valid and invalid
  fixtures. The runner's checks, Baton's validators and the standard runtime each accept every
  valid fixture of every entry they claim, and refuse the invalid ones.
- **The kit's computed requirements** (part 2) fail a course file that lacks one.
- **An N-1 skew scenario.** The last released `@immediately-run/baton` CLI's runner runs
  against this commit's Baton and standard courses. It must never be offered a leg that
  requires an entry it does not declare, and none of its claims may end `contract-output` for a
  message it does not know. This is the test that same-commit tests cannot be.
- **`npm run check:skew`** prints the entries a change adds and the requirement each puts on
  which legs, and warns when no released CLI speaks an entry a leg now requires: such legs wait
  until a runner is upgraded. Wiring it into `.github/` is the owner's step.
- **Rollout order**, written in `DEVELOPMENT.md`: Baton, then runners, then legs. Matching makes
  the wrong order wait, not fail.

### 7. Later: a protocol canary

A runner proves the protocol paths at start and daily with a Baton-born ticket
([#610](https://github.com/immediately-run/baton/pull/610)) before it takes real work. This
catches changes of meaning that no shape shows. It is not ticketed here: it waits for
Baton-born tickets.

## What changes in the spec

| Rule | Change | Ticket |
|---|---|---|
| [§9.4](../BATON_SPEC/09-claims.md#sec-9-4) end reasons | add `released:unsupported`: the runner or Baton does not know a message the leg used; the claim rests where the leg started; not a failed attempt | B-476 |
| [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3) | add `baton.unsupported` to core's conditions, holding the ticket | B-476 |
| [§14](../BATON_SPEC/14-api.md) error codes | `unsupported` as a `rule_code` on an `advance` or end refusal | B-476 |
| [R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3) | a working-tree build appends its commit as build metadata | B-476 |
| [R-BTN-133](../BATON_SPEC/08-runners.md#sec-8-4) | protocol capabilities: the runner computes its `runner:` declarations from the manifest, within what Baton accepts | B-477 |
| [R-BTN-82](../BATON_SPEC/05-courses.md#sec-5-5) | a leg requires the `runner:` capability of each non-baseline schema it declares; the kit checks it | B-477 |
| [R-BTN-22](../BATON_SPEC/05-courses.md#sec-5-7) | rule 9 reads the home's course version; a leg's protocol needs are R-BTN-133's, and `min_runner_version` covers only changes of meaning | B-477 |
| §14 heartbeat answer | lists the non-baseline protocol ids Baton accepts | B-477 |
| [§6.2](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-2) capability rows | a protocol capability's block names the message and the runners lacking it | B-478 |
| [§11.4](../BATON_SPEC/11-people.md#sec-11-4) runner cards (`src/dashboard/screens/runners`) | client build and protocol capabilities | B-478 |
| §15 scenarios | contract fixtures; the N-1 skew scenario | B-479 |

Each amendment runs `npm run spec:impact` on the ids it touches, as
[spec writing](../../docs/context/spec-writing.mdx) requires.

## Decisions for the owner

Each has a recommendation. The tickets are written to the recommendation, and a different
answer changes only the ticket named.

- **D1 — who writes a leg's requirement** (B-477). **(a, recommended)** The generator writes it
  into `course.json`, and the kit fails a course file that lacks one; core is unchanged.
  (b) Core derives the requirement from a course's declared `std:` schemas when it accepts the
  file, so nobody writes it, but core learns a mapping and the course file no longer says
  everything a leg needs. Reversible.
- **D2 — what an unknown message ends as** (B-476). **(a, recommended)** `released:unsupported`,
  not a failed attempt, the ticket held with `baton.unsupported`: rare by construction, loud, and
  no loop. (b) The handoff's suspension in place: the same runner can take the leg again and
  fail the same way. (c) A per-runner exclusion from the leg until its client build changes: no
  person needed, but new core state. Reversible.
- **D3 — whether CI reads the live fleet** (B-479). **(a, recommended)** No. CI runs offline
  checks and the N-1 scenario, and Baton reports the live gap after the sync (part 5).
  (b) CI reads the runners from Baton with a read-only key, naming the runners to upgrade before
  merge, but that puts a credential in CI and needs a `.github/` change, both the owner's.
  Reversible.
- **D4 — when an entry folds into the baseline** (B-478). **(a, recommended)** When R-BTN-197's
  `min` is a release that speaks it, reusing its 14-day notice. (b) After N days with no use in
  Baton's records, as the handoff proposed, which needs a new usage record. Reversible.
- **D5 — the runner–Baton HTTP boundary** (B-477). **(a, recommended)** It stays under
  R-BTN-197's semver plus fixtures. Baton deploys from `main` and is usually the newest party,
  and the runner's parsers of its replies already ignore unknown fields (`src/runner/replies.ts`). (b) A named
  `name@version` per endpoint, which is more to maintain for a boundary that has not failed
  this way.

## Silent failures, and the test that catches each

| What goes wrong | Today | After | Test |
|---|---|---|---|
| A leg emits a `std:` schema its runner's library lacks | `released:cannot-finish:contract-output`, the agent blamed, the ticket held | never offered to that runner (part 3); if it gets through, `released:unsupported` and `baton.unsupported` | unit: `checkLegOutputs` with an unknown `std:` id; the N-1 scenario |
| Baton lacks a `std:` schema a newer runner or leg uses | `output-invalid`, then `contract-output` | refused `unsupported`; the runner declares only what Baton accepts | integration: an advance with an unknown `std:` id answers `unsupported` |
| A leg needs a runner feature and nobody declares the requirement | silent until production | the generator writes it; the kit fails a course file that lacks it | unit: the kit on a fixture course missing one |
| `min_runner_version` raised, or not, for a runner-code change | no effect: rule 9 reads the home | protocol needs are matched as capabilities; rule 9 is for changes of meaning | the N-1 scenario |
| A refused `contract-output` drops Baton's reason | the end has no `detail` | the refusal message is the `detail` | unit: `advance`'s settle carries it |
| Two runners on different commits both send `+dev` | indistinguishable | the commit is in the build metadata | S-BTN-227's runner half extended |
| A new optional field in a leg result | the old runner refuses the whole result as malformed | a new field is a new entry with a requirement | fixtures: an old reader given a new entry's fixture is never offered it |
| No live runner speaks what a ready leg needs | (once required) a capability block whose text names only a capability | the block names the message and the runners to upgrade | integration: a block's text and runner list |
| A runner ahead of Baton | its results refused as invalid | it does not declare what Baton lacks | integration: the heartbeat answer's list narrows the declaration |
| A change of meaning with the same shape | silent | still silent; `min_runner_version` by hand, then the canary (part 7) | none automatic: the residual risk |

## How this would have caught B-437

1. B-437 adds `std:review-question@1` to the library, and the manifest gives it `since: 2`.
2. `review` declares the output `review-question` with that schema, so regenerating the
   standard trees writes `runner:std.review-question.1` into its `requires.capabilities`. Had
   the generator not run, `baton course test` on the PR would have failed.
3. The N-1 scenario runs the last release's runner: it is never offered `review`, the test
   passes, and `check:skew` warns that no released CLI speaks the entry.
4. After merge and sync, bering (`8cfa45d9`, which predates the manifest) declares no
   `runner:std.*` capability. It keeps running every other leg, and the `review` legs go to an
   upgraded runner. If none is live, each ticket shows a capability block naming
   `std:review-question@1` and bering's build, and `baton.unclaimable` follows at 15 minutes.
5. No question is lost and no agent is blamed. The supervising session restarts bering on a
   newer commit, as it did on 2026-12-03.

## Order

1. [B-476](../../tickets/B-476.mdx): unknown is not the agent's fault (part 4). Small, and it pairs
   with B-470.
2. [B-477](../../tickets/B-477.mdx): the manifest, computed declarations and matching (parts 1 to 3).
3. [B-478](../../tickets/B-478.mdx): skew made visible (part 5).
4. [B-479](../../tickets/B-479.mdx): checks before merge (part 6).

B-478 and B-479 depend on B-477; B-476 depends on nothing.
