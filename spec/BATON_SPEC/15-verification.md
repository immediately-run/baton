---
title: "15. Verification: the model, the harness, scenarios and gates"
description: "BATON_SPEC — 15. Verification: the model, the harness, scenarios and gates."
---
## 15. Verification: the model, the harness, scenarios and gates

- **R-BTN-29 (the harness).** `status: built` `test/integration/` runs the real Worker and Durable Object locally
  on a fake clock the test advances: R-BTN-32's injected clock, plus a `clock-offset` file the
  test sidecars honour (G-BTN-38). It drives:
  - a local bare git repository per arena, with fixture tickets, so the sync and the
    CLI run as plain Node on real history;
  - simulated runners: the real runner, sidecar, harness hooks and activity reporter under a
    scripted fake harness that can be paused, killed and resumed, so fencing, spools and
    process-group kills run for real;
  - stub reviewer agents, fake OIDC tokens signed by a test key, and test keys of every
    R-BTN-13 type, trusted only by the test bindings in `vitest.config.ts` and never by the
    deployed Worker;
  - fixture courses, among them a toy course with no reviews (S-BTN-28).
- **Where it runs.** `npm test` runs on every PR and nightly on `main`. Every scenario runs in
  the Workers runtime and again on the local host; none runs against a deployed Worker.
- **The load test.** `npm run test:load` drives R-BTN-87's envelope on the local host in CI. It
  fails on any error or any route over its latency budget, and reports the figures it reached
  (G-BTN-77).
- **R-BTN-30 (scenarios are tested or pending by name).** `status: built B-276` Each `S-BTN-<n>` scenario has a test
  under `test/` that names its id in the filename or a literal test or suite title, or has its own
  `spec/scenarios-pending/S-BTN-<n>.json` file. `npm run check:spec` checks both and
  refuses a pending entry the default branch (its previous tip on a push to that branch) lacks,
  unless the file contains the id of the open ticket that builds it, as a JSON string (`"B-<n>"`):
  a ticket file in `tickets/`, not `tickets/archive/`, whose status is not `done`, `superseded`
  or `withdrawn`. Only inherited entries may contain `null` instead. So a spec change may add
  a scenario its ticket builds later. When a scenario gains a test or is retired, delete its file. A gate
  `G-BTN-<n>` is an invariant the implementation must establish, proved by the scenarios or
  tests its row names. Every scenario that has a test passes on the hosts it runs on (G-BTN-37).
- **R-BTN-31 (scenarios are part of drafting).** `status: built` Every ticket that changes Baton's behaviour
  names, under **Tests**, the scenarios it adds or makes pass. A new scenario's number comes from
  `baton tickets next scenario` (R-BTN-199), taken before the branch names it anywhere. Its file,
  `spec/scenarios/S-BTN-<n>.md`, lands in the same change, and the ticket's exit criteria require
  `npm test` green with it. A behaviour change without a scenario is incomplete. Legacy, removed with its
  code (R-BTN-193): a session without Baton takes the next free number at merge.
- **R-BTN-68 (the core is a checked model).** `status: partly B-48 B-50 B-51`
  - The core's state machine — claims, fencing, stations and legs, observations, ends and their
    confirmation, bars and gates — is a Quint model (`model/baton.qnt`), with the sync's output
    nondeterministic within its contract, so its properties hold for every course.
  - Safety: one live holder per ticket; no end confirmed by an earlier observation;
    observations only increase; a claim goes stale only when git takes the ticket back; every
    gate holds at claim and advance. Liveness: every end is confirmed or flagged; every fence
    clears; a ready leg with an eligible idle runner is eventually taken.
  - Every scenario's event log is checked against the model. A change to a requirement the
    model cites changes the model in the same PR.
  - CI and the deploy check only the `@impl`/`@model` links (`npm run model:links`); hosted CI
    runs no Quint. A PR that changes what the checks read carries `npm run model:pr`'s report
    for its head when a machine to run it is available. The report is advisory, never a merge
    requirement: the CI job `model-report` is red only for a pasted report that shows a failed
    check.
  - `npm run model:full` (simulation, witnesses, model-drawn traces, the proof, the scenario
    traces) is run by hand. Running it weekly as a Baton series is not built (B-50).

### Scenarios

Each scenario is its own file, [`spec/scenarios/S-BTN-<n>.md`](../scenarios/), a page that says
what the scenario establishes and names the rules it tests; its frontmatter names the section it
is grouped under and its place there. The test file is the script: setups, values and refusal
codes are there and in the rules, not here (R-BTN-30). No committed file lists every scenario:
`npm run spec:index` generates the table, grouped by section, into the index, and `npm run
check:spec` refuses a scenario row here, a file whose title names another id than its file name,
and an id in two files. Scenarios for designs that are not built are in
[the proposed scenarios](../proposals/scenarios.md).

### Pending retirement

B-290 owns the final removal of the merge-check design. The old scenario is retained here
for its gate references, not as evidence in the active scenarios table.

| Scenario | Former invariant | Rule |
|---|---|---|

### Gates

Each gate is an invariant, the rule that owns it, and the scenarios or tests that prove it.

| Gate | Must hold | Proved by |
|---|---|---|
| **§1** | | |
| G-BTN-49 | Advice never refuses and its override is recorded; R-BTN-45's gates always refuse | S-BTN-24 |
| G-BTN-53 | `src/` names no course vocabulary outside a shrinking exceptions list (R-BTN-50) | S-BTN-28 |
| G-BTN-59 | A claim goes `stale-board` only when its ticket is taken back; a backward placement neither flags nor stops its holder (R-BTN-35) | S-BTN-17, -34 |
| G-BTN-84 | Baton loads, stores and calls no repository code (R-BTN-98) | S-BTN-57 |
| **§2** | | |
| G-BTN-56 | `src/core/` imports no `cloudflare:*` module (R-BTN-55) | S-BTN-31 |
| G-BTN-77 | At R-BTN-87's envelope no request errs and every route is within its latency budget; the capacity warning is logged and raised at R-BTN-87's threshold | load test |
| G-BTN-131 | Core takes no tenant id; the shell uses one object naming helper and replaces the inbound tenant header (R-BTN-135) | `test/unit/boundary-host.test.ts`, `test/unit/tenant.test.ts`, `test/integration/B-440.tenant-boundary.test.ts` (both hosts) |
| G-BTN-142 | Caps refuse oversize items, never lease upkeep (R-BTN-149) | S-BTN-122 |
| **§3** | | |
| G-BTN-11 | A sync's CI token from a branch or another workflow is refused (R-BTN-156) | tests |
| G-BTN-51 | Everything is per arena: a sync credential reaches only its own, and a branch collision refuses the push while either ticket is held (R-BTN-47) | S-BTN-26 |
| G-BTN-61 | Recommendations merge arenas in R-BTN-61's order, the limit per group, every ready ticket ranked | S-BTN-26 |
| G-BTN-68 | A webhook is verified before it is read, and an over-size body refused before any digest; dispatch is rate-bound and never for Baton's own events (R-BTN-73) (changes with B-559) | S-BTN-42 |
| G-BTN-82 | Every sync authenticates through one verifier, and revocation acts at the next request (R-BTN-93) | S-BTN-55, -56 |
| G-BTN-83 | A want is cleared only by a post numbered above it; Baton's database and exports hold no forge credential; links are drawn only under `web_base` (R-BTN-94, R-BTN-92) | S-BTN-56 |
| G-BTN-125 | A ticket's PRs across repositories are read as one change within the request budgets of R-BTN-96 | S-BTN-106, S-BTN-396 |
| G-BTN-135 | No verdict, approval or marker from a non-pusher counts, failing closed (R-BTN-139) | S-BTN-115 |
| G-BTN-136 | Reach beyond the arena is `code_repos` alone; input digests are verified before a leg runs (R-BTN-140) | S-BTN-116 |
| G-BTN-145 | CI tokens pass only for the runs R-BTN-156 names; an import re-validates; the local host binds loopback by default and a non-loopback bind needs an `https` origin; clients send bearers only over `https` or loopback `http` (R-BTN-158); unsafe file-mode refusal is not built | S-BTN-125 |
| **§4** | | |
| G-BTN-7 | A post whose `parent_sha` is not the head is refused `head-moved`; a `force` post is held, never adopted unaccepted (R-BTN-11) | tests, S-BTN-13 |
| G-BTN-18 | An older push's sync never moves the head back (R-BTN-11) | S-BTN-13 |
| G-BTN-39 | `tickets` holds no body or note (R-BTN-33); only changed rows are rewritten; a runner missing the snapshot commit fetches once, else releases `stale-board` (R-BTN-5) | tests |
| G-BTN-42 | The station function gives each fixture ticket the facts its repositories and PRs imply, and the course's selector the leg those facts and Baton's record select; Baton overrides it only by R-BTN-83's held positions | S-BTN-17, -18 |
| G-BTN-62 | A post is accepted whole only above the last observation number, and only a greater number judges an end or staleness (R-BTN-62) | S-BTN-36, -40 |
| G-BTN-69 | With no ticket source or station function in the config repository, the CLI's defaults post the board; the default source is the CLI's, never core's (R-BTN-74) | S-BTN-43 |
| G-BTN-73 | A result's position is recorded when it is reported and no snapshot replaces it; the next leg is never inferred from a station but a person's leg R-BTN-83 queues, and is otherwise selected or a person's leg a result names (R-BTN-83, R-BTN-116, R-BTN-205) | S-BTN-47 |
| G-BTN-75 | Every disagreement between git and a Baton value is logged as a discrepancy in the accepting transaction, never delaying it; what Baton owns is never one (R-BTN-85) | S-BTN-47 |
| G-BTN-76 | One holder, one position; children are tickets with a same-arena `parent`, and an open child blocks its parent only through a call (R-BTN-86) | S-BTN-49 |
| G-BTN-78 | Freeze is undoable until seal; an export is exactly R-BTN-88's sections and repeatable; an import is one transaction into an empty Baton | S-BTN-50 |
| G-BTN-141 | A rewritten default branch is never adopted by a post that is not `force` nor by a `force` post before its history is accepted, whoever posts it (R-BTN-11) | S-BTN-13 |
| G-BTN-167 | A ticket no accepted post names is never claimed, provisionally or otherwise (R-BTN-4) | S-BTN-58 |
| **§5** | | |
| G-BTN-32 | Below `min_runner_version` a runner gets no new claim but keeps and advances its own (R-BTN-22) | S-BTN-15 |
| G-BTN-36 | A `protocol_files` change without a `version` bump fails CI (R-BTN-22) | tests |
| G-BTN-58 | Core matches tags and never interprets one (R-BTN-60) | S-BTN-33 |
| G-BTN-63 | An `advance` needs an edge from the station, room under `max_runs`, every holder gate and the holder's word (R-BTN-63); an invalid course file is refused and the previous kept (R-BTN-69) | S-BTN-17, -34, -37, -40 |
| G-BTN-64 | A rename carries a claim and every per-leg record over; a removal ends `course-changed`, never failed (R-BTN-64) | S-BTN-37, -38 |
| G-BTN-66 | Bars and the retry policy come only from Baton's settings (R-BTN-66, R-BTN-67) | S-BTN-39 |
| G-BTN-71 | A queue over its bound warns and closes the course to new work as advice; nothing is held or refused (R-BTN-79) | S-BTN-45 |
| G-BTN-74 | Baton stores contract pointers and digests only; replay writes nothing (R-BTN-82, R-BTN-84) | S-BTN-48 |
| G-BTN-91 | One validator module serves every part (R-BTN-108) | S-BTN-65 |
| G-BTN-92 | An invalid posted pointer is never resolved (R-BTN-109) | S-BTN-66 |
| G-BTN-97 | A leg is offered only when every prerequisite holds; each unmet one is a block row on the leg | S-BTN-72, -74 |
| G-BTN-98 | A capability is of a declared or built-in type, and declared only while its check passes (R-BTN-121) | S-BTN-73 |
| G-BTN-104 | Cycles keep their blocks and are raised; a withdrawn ticket meets only `withdrawn` and `closed`; `reached` reads a closed ticket's final path | S-BTN-82 |
| G-BTN-100 | Renderers escape or text-set every value and link only to allowed hosts (R-BTN-112); the dashboard's is `src/dashboard/`, drawn as text nodes and held there by the source gate (`test/ui/source-gate.test.ts`) | S-BTN-76 |
| G-BTN-102 | Schemas are per arena, and refused outside R-BTN-108's subset | S-BTN-79 |
| G-BTN-123 | A standard course needs no course code (R-BTN-131) | S-BTN-104 |
| G-BTN-173 | A review stub's read-only agent gets branch data, never branch tools or configuration (R-BTN-183) | S-BTN-320 |
| G-BTN-124 | A leg's run override replaces only its run, never its `close` (R-BTN-134) | S-BTN-105 |
| G-BTN-126 | A `build-app` leg never starts on an unapproved document, and `verify` never while a child is open | S-BTN-107 |
| G-BTN-129 | The CLI holds no course; a course is read from one directory at one default-branch commit (R-BTN-134) | S-BTN-110 |
| G-BTN-137 | Bars name legs literally (R-BTN-142) | S-BTN-117 |
| **§6** | | |
| G-BTN-10 | For one course, matching's order equals the course's claim order filtered by the matching rules | fixture boards |
| G-BTN-40 | The matching query and `isEligible` agree on every fixture | fixture boards |
| G-BTN-47 | Recommendations follow the default order and pass every gate (R-BTN-99) | S-BTN-22 |
| G-BTN-70 | Blocks are written in the transaction that changes their cause and read from one index (R-BTN-75); a transition messages and dispatches once (R-BTN-77) (changes with B-559) | S-BTN-44, -45 |
| G-BTN-79 | `not_before` comes only from git, validated; a `time` wait raises nothing (R-BTN-89) | S-BTN-51 |
| G-BTN-85 | A `prefer` claim is one transaction (R-BTN-100) | S-BTN-57 |
| G-BTN-88 | Only `state` readings set an instance's state; the view counts seats across arenas but shows tickets and hosts only where granted (R-BTN-76, R-BTN-99, R-BTN-178) | S-BTN-61 |
| G-BTN-111 | The runner's ranking and the course's selector use readings as advice; no gate reads them and they do not suppress Baton offers (R-BTN-76) | S-BTN-91 |
| G-BTN-112 | A `capability` blocked end drops the capability at once (R-BTN-126) | S-BTN-92, -223 |
| G-BTN-113 | A `ticket` blocked end's row is provisional until a snapshot holds its commit (R-BTN-126) | S-BTN-93 |
| G-BTN-114 | An unconfirmed or invalid block request is a counted `cannot-finish:transient`; a confirmed one is never retried in the claim (R-BTN-126) | S-BTN-93, -94, -223 |
| G-BTN-116 | Views draw legs as edges, their state in colour and text | S-BTN-96 |
| G-BTN-162 | Seats held on a capability never exceed its capacity, counted across every arena; a held seat is fixed when its leg starts; a seat refusal is never a failed attempt (R-BTN-178) | S-BTN-21 |
| G-BTN-163 | Every rule about authority is a knob of one versioned policy per arena; no rule reads a preset; no list is left that no live credential can satisfy (R-BTN-188) | S-BTN-197, -192 |
| G-BTN-164 | A change that would break a floored guarantee is refused whoever asks; while one is broken Baton itself refuses claims and advances, relying on no runner's check (R-BTN-189) | S-BTN-190 |
| **§7** | | |
| G-BTN-31 | Only listed ends are failed attempts (R-BTN-122) | S-BTN-5, -6, -7 |
| G-BTN-80 | A deadline fires once per run, as a failed attempt followed by a fenced reap (R-BTN-90) | S-BTN-52 |
| G-BTN-107 | The retry policy in force is, field by field, the stricter of the course's and the owners' (R-BTN-122) | S-BTN-6 |
| G-BTN-146 | For unbound raises, the runner checks and reports before the raise takes effect. Baton records the condition, activity and history on the raising run without storing the subject or body, and refuses a leg's raise of `baton` or `baton.*` (R-BTN-160). | S-BTN-130, S-BTN-131, S-BTN-222; [runner tests](../../test/integration/S-BTN-222.runner-half.test.ts) and [report-route tests](../../test/integration/S-BTN-222.interact.test.ts) |
| G-BTN-148 | A binding of a condition is inert (R-BTN-161, R-BTN-163) | S-BTN-131 |
| G-BTN-149 | Open conditions and queued person legs stay on Needs you until closed; Baton files no ticket and queues no entry for its own conditions (R-BTN-163) | S-BTN-131 |
| G-BTN-152 | A stalled or expiry instant fires once per arrival at its station (R-BTN-167, R-BTN-116) | S-BTN-67 |
| G-BTN-154 | Baton queues nothing for a person; a workflow dispatch is Baton's own call, never an outbox entry (R-BTN-94) (changes with B-559) | S-BTN-131 |
| **§8** | | |
| G-BTN-5 | A heartbeat without its session's secret is refused; a key cannot claim another hostname or an ungranted arena's course; an ungranted capability never counts (R-BTN-14, R-BTN-174) | hostile-key tests |
| G-BTN-17 | A retried first heartbeat is idempotent; a re-key revives a reaped, claimless runner (R-BTN-3) | tests |
| G-BTN-67 | The runner knows no course and holds a claim only through short waits (R-BTN-72) | S-BTN-41 |
| G-BTN-87 | A granted machine key may sync and is never an owner or administrator key (R-BTN-102) | S-BTN-59, -61 |
| G-BTN-89 | A session's move reaches Baton only after the runner checks it (R-BTN-106); this gate does not isolate the runner secret from the session (R-BTN-144) | S-BTN-62, -78 |
| G-BTN-90 | `no_chain_from`, executor-provided capabilities and person legs refuse claims and advances alike | S-BTN-63, -64, -67 |
| G-BTN-94 | A token-registered credential stays within the token's scope and dies with it (R-BTN-117) | S-BTN-69 |
| G-BTN-96 | A release stops the leg's process group (R-BTN-119) and reports none of its output; enforcement of the end-to-end bound in R-BTN-145 is pending | S-BTN-71 |
| G-BTN-99 | A bounded run claims nothing outside its bounds (R-BTN-72) | S-BTN-75 |
| G-BTN-101 | A session link is kept and disclosed only within R-BTN-113's bounds, and a join to its session is minted only for a caller it is disclosed to | S-BTN-77, S-BTN-310, S-BTN-403, S-BTN-405 |
| G-BTN-168 | A CLI runner runs every leg and every call into repository code through the executor its host chose, never in its own process; Baton stores no executor data and matches `provides` by name only (R-BTN-107) | S-BTN-208, -209, -210, -211, -212, -213 |
| G-BTN-169 | A leg's capability request ends blocked only when the runner's own check confirms it (R-BTN-126); a bound check posts its own reading through the readings endpoint, separately from any blocked end (R-BTN-76) | S-BTN-223, -224 |
| G-BTN-172 | The landing account comes from the forge's pusher record alone, its label decided once against the protected mapping; neither it nor the posted brief mark establishes the brief's authority, its authorship or who drove a session (R-BTN-194) | S-BTN-220 |
| G-BTN-118 | Leg logs go only to the directory Baton named, create-only and masked, never delaying the end; Baton holds no bucket credential (R-BTN-128) | S-BTN-98 |
| G-BTN-119 | `leg log` serves a run only to its arena's owners and administrators (R-BTN-128) | S-BTN-99 |
| G-BTN-128 | Not built: verified read-only leg trees (R-BTN-133) and default-branch ancestry verification for live claims (R-BTN-143) | S-BTN-109 |
| G-BTN-138 | Not built for `baton runner start` (B-299): a runner reads nothing at a claim snapshot off the registered default branch (R-BTN-143) | S-BTN-118 |
| G-BTN-139 | Leg output is masked for the built classes in R-BTN-144; its credential inheritance constraints are not built | S-BTN-119 |
| **§9** | | |
| G-BTN-1 | Of two concurrent claims for one ticket exactly one succeeds; a claim past R-BTN-4's bound is refused | tests |
| G-BTN-2 | A repeated `request_id` returns the original claim only to the runner that sent it (R-BTN-4) | S-BTN-1 |
| G-BTN-3 | A claim is reaped at its runner's clamped timeout, not before (R-BTN-9) | fake clock, around each bound |
| G-BTN-4 | A sidecar that cannot heartbeat marks the lease lost before the timeout (R-BTN-26) | tests |
| G-BTN-6 | A completion is confirmed only by a later-observed snapshot showing it (R-BTN-10) | tests |
| G-BTN-14 | A fenced claim is not re-issued until `fence-cleared`, (R-BTN-19) | S-BTN-4 |
| G-BTN-15 | With the lease lost, the harness's pre-tool hook denies pushes, merges and status writes (R-BTN-6) | tests |
| G-BTN-16 | A non-holder's status write succeeds with no live holder and is refused with one (R-BTN-7) | tests |
| G-BTN-20 | A lost lease kills the tool call's process group before the runner reports `fenced`; `pre-push` refuses even with a crashed sidecar, after sleep or under a hung heartbeat (R-BTN-6) | S-BTN-2, -3, -4 |
| G-BTN-21 | A re-key never clears a fence; a refused heartbeat marks the lease lost (R-BTN-19, R-BTN-26) | tests |
| G-BTN-23 | A transcript repository outside the allow-list, and a path with `..`, are refused (R-BTN-20) | tests |
| G-BTN-24 | Activities upsert; another runner's ids are refused; `claim-ended` never marks the lease lost | tests |
| G-BTN-25 | A harness hook records an activity without blocking; offline, the spool keeps it | tests |
| G-BTN-26 | A session with `BATON_PARENT` starts no sidecar or runner; its transcript lands on the parent's activity | tests |
| G-BTN-27 | Harness hook matchers recognise pushes, PR creates and merges, and reviewer spawns in compound lines | tests |
| G-BTN-33 | A claim response carries earlier claims' resume records (R-BTN-24) | S-BTN-5, -23 |
| G-BTN-38 | No environment variable changes Baton's clock; `clock-offset` is honoured only by a loopback test-harness sidecar (R-BTN-32) | tests |
| G-BTN-43 | A starting `advance` moves to the next leg in one transaction whenever the gates pass; a refusal changes nothing (R-BTN-63) | S-BTN-17 |
| G-BTN-44 | An end is confirmed under a greater observation by the evidence test in R-BTN-10, never by the posted station; a still-unconfirmed suspension whose ticket a later ticket-source snapshot shows closed or dropped is released, not confirmed; every end writes a resume record and every self-release a hand-off (R-BTN-10, R-BTN-24) | S-BTN-18, -20, -23, -36, -40, -326 |
| **§11** | | |
| G-BTN-55 | Every keyed call is a signed request by a registered key within R-BTN-13's bounds, or the holder's API key (R-BTN-159) | S-BTN-30, -126 |
| G-BTN-57 | One role per key; owners act only on their arena and never remove the last owner; members only read and answer their labels on theirs; a dashboard session acts only as its key's role on its key's arenas (R-BTN-57, R-BTN-58, R-BTN-204, R-BTN-155) | S-BTN-32, -124, -313, -314 |
| G-BTN-117 | Every command the specification names is in R-BTN-127's tree, signing as the first role its caller holds a key for; CI rejects operator CLI surface drift at an unchanged version (R-BTN-127) | S-BTN-97 |
| G-BTN-144 | A delegated key loosens only what it tightened (R-BTN-186); a key-role session opens and ends only as R-BTN-155 allows; a forge sign-in carries no role, and a person's MCP credential cannot substitute for proof of a human (R-BTN-130, R-BTN-185; not built, B-483, B-485); registration tokens register runners only (R-BTN-117) | S-BTN-124, S-BTN-308, S-BTN-69 |
| G-BTN-155 | An API key never syncs or reports as a probe (R-BTN-159) | S-BTN-126 |
| G-BTN-174 | Every surface carries every person role: each action an administrator, an owner or a member may call with its key, a session of that key's role may call through the dashboard, unless the registry names a mechanical reason or a key-only act; no session takes a key-only act, and every session write has a key and CLI equivalent or a named session-only reason (R-BTN-186, R-BTN-155) | S-BTN-323 |
| **§12** | | |
| G-BTN-12 | A dashboard write without a same-origin `Origin`, a JSON body and a session is refused (R-BTN-16) | tests |
| G-BTN-13 | Free text with markup or control characters is refused; the dashboard's source (`src/dashboard/**`, the source gate) uses no markup-parsing API, and its screens draw a hostile value as text (§12.3) | tests, S-BTN-76 |
| **§15** | | |
| G-BTN-37 | Every scenario in the table that has a test passes on its hosts (R-BTN-30) | `npm test` |
| **§16** | | |
| G-BTN-19 | Legacy (R-BTN-193): the cutover import makes one legacy runner per ticket, adopted only after an administrator confirms (R-BTN-28) | S-BTN-16 |
| G-BTN-35 | Legacy (R-BTN-193): cutover is one-way; a checkout that saw it never claims through git (R-BTN-28) | S-BTN-16 |
