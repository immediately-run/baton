---
title: "Proposal: executors and the runner designs not built"
description: "Proposed executor and runner designs for BATON_SPEC §8 and §9, including cloud sessions, execution requirements, context refresh, recovery and leg logs."
---
**Status:** scheduled — [B-186](../../tickets/B-186.mdx), [B-12](../../tickets/B-12.mdx), [B-46](../../tickets/B-46.mdx), [B-47](../../tickets/B-47.mdx), [B-770](../../tickets/B-770.mdx), [B-771](../../tickets/B-771.mdx), [B-772](../../tickets/B-772.mdx), [B-773](../../tickets/B-773.mdx), [B-774](../../tickets/B-774.mdx), [B-775](../../tickets/B-775.mdx), [B-776](../../tickets/B-776.mdx), [B-777](../../tickets/B-777.mdx), [B-778](../../tickets/B-778.mdx), [B-779](../../tickets/B-779.mdx), [B-780](../../tickets/B-780.mdx)

Its parts move into BATON_SPEC §8 or §9 when built.

Each part below names the rule of [BATON_SPEC §8](../BATON_SPEC/08-runners.md),
[§9](../BATON_SPEC/09-claims.md) it would extend. Every rule id
stays defined in its section, where the built part of the rule is stated; here it is written
`R-BTN-n (proposed)`. Where a part repeats a sentence that is built, the section's statement is
the rule.

## 2. The executor (R-BTN-107, proposed)

Built, and stated in §8.3: the interface (`start`, `exec`, `stop`, `end`, and a `salvage` that
returns null), the `builtin` and `pinned` sources, and every call into repository code going
through `exec`. A runner started with `--executor home` refuses to start. Of an executor, Baton's
server records what it `provides` (the heartbeat's `executor: {provides}`, §8.3) and nothing else:
a heartbeat carries no `source`, `digest` or `api`, and an `advance` no `executor_digest`,
`environment` or `instance`. As designed, `brief` also holds the leg's input
URIs, the hand-off document, the leg's instructions and its agent command (R-BTN-131), and how the
session reads its leg events (R-BTN-198); and `end`'s `result` is the session's
`baton-leg-result` block or the agent's last line, which the runner checks as R-BTN-106 checks a
move.

### 2.1 `salvage`

- `salvage(handle) → {sha, ref} | null` captures the session's uncommitted work (B-186; it
  returns null until B-186 is built), run before the executor tears the session's environment
  down, on every end where that environment still exists; an executor whose environment
  outlives the leg, as `builtin`'s does, may leave it to the runner.

### 2.2 The `home` source

- **`home`**: the arena's `.baton/executor.mjs` at the claim's `snapshot_sha` (R-BTN-143); for
  a session with no claim (`rank`, `source`, `sync`), at the head of the default branch the
  runner verified, as `rank.mjs` is read (R-BTN-98). It runs at the runner's level, so a host
  chooses it only where the repository and the host are one trust domain.

### 2.3 The proposed `session` and `attached` executors

The [product goal](../../docs/context/product.mdx#from-one-machine-to-a-factory)
is to use any resource that meets the work's requirements. B-47 proposes two
executors pinned to the running release's copy and digest. The commands below
are proposed. Support for a particular cloud provider depends on an adapter
and on what the host allows.

- **`session`** (`baton runner start --sessions <provider>`): start a cloud
  session for each agent leg. Read its `baton-leg-result` block and check the
  move through the runner's channel rules.
- **`attached`** (`baton runner start --attached`): the agent session hosting
  the runner, for example an existing Codex or Claude session, asks for each
  eligible agent leg with the blocking `baton leg next` and reports on the
  channel. This executor never refreshes that session (§3).

Under either design a runner configured `builtin` or `pinned` ignores an arena's
`.baton/executor.mjs` and logs the choice once per claim.

**One session can do a whole course** when every leg permits it and the
environment can fulfill every contract. Keep the runner responsible for the
lease, the per-leg channel, checking moves and stopping work. An autonomous
session works under the runner's grant. A person's [session claim](../BATON_SPEC/09-claims.md#sec-9-1)
is a different way to work, limited by R-BTN-372. The host must support a
runner's duties for as long as it claims work. A chat window alone is insufficient.

For `create-pr`, the runner still invokes the deterministic test gate. A
session's assertion that tests passed cannot replace it. A single conversation
cannot supply blind parallel passes or a fresh reviewer by rereading itself.
Provide the required separate contexts or leave that work to another eligible
executor. Only an authorized person can answer a person leg. A gate that
requires independent evidence keeps that requirement through a retry, an
`advance`, a course call and a change of runner.

**Check each leg separately.** Reuse is an optimization. Keep the hand-off,
outputs, history and attribution for each run (R-BTN-38, R-BTN-44). Before
continuing, recheck eligibility and keep prior context only where the next
leg may see and use it. If a cloud session ends, use the normal release or
lease-loss and fencing rules. Another eligible runner must be able to start
from the recorded work, reconciling external effects first. Work never saved
may need repeating. A session must not carry a previous leg's authority or
another arena's private context into the next leg.

**Requirements and evidence (proposed extension).** A course
states what its result requires. Arena policy may add constraints. Apply both
at admission and check the evidence required for the result to count. Neither
the caller nor a scarce resource can waive either. Rank eligible options by
preferences such as cost, quota, model diversity and checkout reuse. A team
might reserve its only eligible reviewer for review. A preference alone never
blocks a leg.

| What the arena needs | What to establish |
|---|---|
| Fresh review context | The reviewer starts with the revision and permitted inputs, without the writer's private conversation. |
| Different model family | Compare the family actually used for review with those used to write and fix the change under review. |
| Isolated `run-tests` | The trusted execution environment separates the test run from the writer and its mutable workspace and identifies the revision tested. |
| Separate credential | Compare the acting credentials. `no_chain_from` already checks the named legs on the same ticket (R-BTN-106). |
| Separate administration | Establish who controls the execution environments. Two credentials can belong to one operator. |

These properties are independent. Distinguish self-review, a runner's declaration,
an observation by an accepted instrument and an unknown. Bind evidence to the
run and change it describes. A strict arena must wait and identify the missing
evidence if it cannot establish a required property. A cooperative arena can
accept a declaration and must show its source. A capability name only steers
matching (§2.6). Even two distinct review runs under the
[trusted merge proposal](security.md) do not establish different model families.

The deployment enforces isolation and credential confinement. Under
[§12.8](../BATON_SPEC/12-security.md#sec-12-8), handing legs to the session hosting
the runner gives no security guarantee. Keep that runner and its credentials
separate from work relying on those guarantees. Starting a new cloud session
alone cannot prove isolation either.

Before implementation, define how a course and an arena express each requirement,
which writers can establish it, and how to bind their evidence to all relevant
attempts, including earlier writers and review passes. Test the same course on
one server in two arenas: exhaust the alternate review model's quota, allow a
disclosed fallback in one and keep the strict review blocked in the other.
Then remove the first session between legs and finish from the hand-off.


### 2.4 Executor data

- **Executor data, opaque to Baton.** A leg's `executor` in its course file (R-BTN-69) and the
  arena's `.baton/baton.json` `legs.<course>.<leg>.executor` (R-BTN-51) are each a JSON object
  of at most 4 KB as serialized; the runner passes both to `start` as `{course, arena}`, and how
  they combine is the executor's. Baton defines no key in it. The sync refuses a value that is
  not an object or is over the bound, naming the leg, validates both against the JSON schema
  the arena's `executor_schema` names, if it names one (R-BTN-108's validator), and posts the
  course file without them, so Baton never holds executor data (R-BTN-33); the runner reads them
  at the claim's snapshot. An executor validates its own keys and treats the data as untrusted
  input: what it may grant is bounded by its host's configuration, never by the data.

### 2.5 A leg the executor cannot honour

- **An executor that cannot honour a leg** ends it one of two ways. Where the leg requires one
  of the executor's `provides` names and that is what failed, `released:blocked` with kind
  `capability` and that name as `ref` (R-BTN-126): no failed attempt, and the runner states the
  name again only once its executor reports it can honour it. Otherwise the leg ends
  `released:cannot-finish:transient`, as any leg that could not start.

### 2.6 The declaration and the run's record

- **The runner declares; Baton records and matches.** The heartbeat's `executor` is `{source,
  digest, api, provides: [<name>…]}`: `source` one of `builtin`, `home`,
  `pinned`; `digest` the SHA-256 of the code loaded (absent for `builtin`); `api` the
  interface version; `provides` the capability names the executor states. `provides` are
  matched like declared capabilities (R-BTN-174) and are, like them, the runner's word: a name
  beginning `runner:` is refused `invalid-params` (those come only from the runner's own code,
  R-BTN-133), no name is derived from `source`, and no policy knob reads `provides` — a course may
  require a name, which only steers matching. Core reads `source` only to tell `builtin`,
  whose legs are the runner's children, from any other executor, when it fences a silence reap (R-BTN-19). A capability of a type
  its course declares `"from": "executor"` counts only from `provides` (R-BTN-121).
- **The run's record.** The `advance` that starts a run carries `executor_digest`,
  `environment` (what the leg ran on, such as an image digest; it may repeat across runs) and
  `instance` (the executor's unique handle for this run, even when the hosting
  session is reused), each 1–256 characters of printable
  ASCII without spaces. Baton validates their shape (`invalid-params`), stores them on
  `claim_legs`, shows them on the run list and the runner page (§11.4), and never reads them.

The heartbeat also carries `delivers`, the outbox classes the runner delivers (R-BTN-171).

### 2.7 The fence under an executor other than `builtin` (R-BTN-19, proposed)

A session under an executor other than `builtin` may make no lease checks of its own. So every
reap of a claim running a leg under such an executor is fence-pending, a silence reap included,
and the runner reports `fenced` for it only once the executor's `stop` has returned. An
administrator's clear of such a fence gives up protection until the executor's `stop` returns.
A session the runner cannot reach before `fence_deadline` is not fenced: its later pushes are not
noticed (R-BTN-46), and the next claimant re-reads git before it writes (R-BTN-25).

## 3. Context refresh (R-BTN-123, proposed)

- R-BTN-123 (proposed): a leg hands off to a fresh session when its context fills. A fresh session may
  one day ask the session it replaced about its work; that may prove useful and is not built. A
  leg may declare
  `"max_context": <fraction>` (0.1–0.95) and `"max_refreshes"` (default 3; capped by the owners'
  `retry` ceiling, R-BTN-122).
  - Context use is reported on the leg's channel (R-BTN-106) by `baton leg yield --context
    <fraction>` or `ctx.yield(fraction)`, under every executor (R-BTN-107) — the proposed
    `session` executor reports its cloud session's use there from the provider's reading.
    Nothing reported means never refreshed (logged once per session); legs under the proposed
    `attached` executor are never refreshed (logged once per leg).
  - A yield marks a point between steps and is answered `refresh: true | false`. Once the latest
    use passes the fraction, the next yield answers `true` and the runner: (1) stops the session
    — under `builtin` it fires `ctx.signal` with reason `context`, waits for `run` to return
    (result discarded) and stops the process group as R-BTN-119 does after 30 s; under any other
    executor, `stop(handle, 'context')`; (2) calls `handoff(ctx)` with `ctx.reason: 'context'`;
    (3) starts a fresh session on the same leg under the same claim, briefed with the hand-off and
    the inputs, its session id `<run_id>.r<n>` (`BATON_SESSION_ID`) — under `builtin` by calling
    `run(ctx)` again with `ctx.refresh: {n, handoff}`, under any other executor by `start` keyed by
    that session id; (4) records activity `context-handoff` with both sessions' links and session
    ids — for a session whose brief carries no claim (R-BTN-107), this record is where the session
    id lives (R-BTN-113's rule; a failing link is dropped).
  - A refresh is not a run for `max_runs`, not a failed attempt, and never lets the lease lapse.
    Past `max_refreshes` the runner suspends at the leg's `from`.

## 4. The doorbell (R-BTN-91, proposed)

- R-BTN-91 (proposed): the doorbell: a ring, while the heartbeat stays the truth. A runner may hold a
  WebSocket, `GET /v1/runner/push?session_name=<name>`.
  - The upgrade is authenticated as a heartbeat: signed by the machine key with the query in
    the signature (or its API key), carrying `X-Runner-Secret`; refusals (`unauthenticated`,
    `forbidden`, `session-taken`, `runner-reaped`) replace the upgrade. One socket per runner; a
    new one closes the old.
  - Baton sends `{ring: [<kind>]}` after the transaction that queued something commits; kinds
    are `release`, `status_request`, `wind-down` (B-109), `unblocked`,
    `facts` to a fact reader (R-BTN-192), `outbox` to a runner that delivers the class
    queued (R-BTN-171), and `ticket` to the holder of a ticket whose version moved (R-BTN-198). The runner heartbeats at
    once. At most one ring per runner per second; kinds suppressed within the second go in one **trailing ring** at its end, set by the alarm.
  - Delivery, acknowledgement, the lease and the fence stay on the heartbeat; its 2-minute
    cadence is unchanged, and a ring adds at most one heartbeat.
  - On Cloudflare the socket uses the Hibernation API (`ctx.acceptWebSocket(ws, [<runner id>])`);
    the last ring's time and the suppressed kinds live in `serializeAttachment`. The runner
    sends `ping` every 30 s, answered `pong` by `setWebSocketAutoResponse` without waking the
    object; a ring is a synchronous `ws.send` on `ctx.getWebSockets(<runner id>)`. Runners
    reconnect after a deploy with full-jitter backoff (random ≤ 1 s, cap doubling to 5 min,
    reset after a minute open). The local host uses the `ws` package behind R-BTN-55's `Push`.
  - Baton closes the socket when the runner is reaped, re-keys, stops being alive, or its key is
    revoked, and when the Baton seals.

## 5. Grant acceptance (R-BTN-146, proposed)

Built: a grant is active from its creation, and `GET /v1/owner/{repository}/grants` lists a
repository's grants.

- R-BTN-146 (proposed): a grant takes effect when the key's holder accepts it.
  - Every grant of an SSH key by fingerprint is **pending** and gives nothing until the holder
    runs `baton runner accept-grant <repository>` (key alone, no runner secret; action
    `runner.grant.accept`). The heartbeat response carries `pending_grants`, and
    `baton runner start` prints the accept command for each. Registering with a repository's
    token (R-BTN-117) is acceptance; a grant to an API-key credential is active at creation.
  - `baton runner decline-grant <repository>` (`runner.grant.decline`) revokes a pending grant
    or returns an active one to pending, and raises `baton.grant-declined` on that repository.
  - A hostname binds at the key's first acceptance; a first grant declined or never accepted
    releases it. `accepted_at` is set at first activation and cleared by a re-grant after a
    revoke; revoking other grants never activates a pending one.
  - `GET /v1/owner/{repository}/grants` lists each key's hostname and other repositories
    (pending marked).

Registration tokens are in [R-BTN-117](../BATON_SPEC/08-runners.md#sec-8-2). Showing a runner's
registration token id in the dashboard is proposed.


## 6. Further leg channel verbs (R-BTN-106, proposed)

The built verbs and bounded runs are in R-BTN-106. The remaining verbs are:

- `baton leg release --blocked --kind <kind> --ref <ref> […]` (R-BTN-126).
- `baton leg yield [--context <fraction>]` (R-BTN-123).
- `baton leg events`, `baton leg ticket` (R-BTN-198).
- `baton leg next` (the `attached` executor, R-BTN-107).

## 7. The launcher (R-BTN-201, proposed)

- R-BTN-201 (proposed): a launcher starts sessions; Baton reserves nothing for them. A **launcher** is
  a process outside Baton, run by the deployment, that starts runner sessions when there is work
  for them. It reads `GET /v1/runner/launch-candidates` (R-BTN-99) with a machine key, orders them
  by the course's `rank.mjs` with `runner: null` (R-BTN-98), and starts each session it decides
  on by whatever its host offers — a provider's session trigger, a VM, a process — handing the
  session, as a hint, the ticket and leg it ranked first. Baton records no launch.
  - **The launcher bounds itself.** It keeps its own record of the starts it made whose session
    has not yet claimed, and launches again for a candidate only after that record expires; it
    bounds its concurrent starts by its host's limits, which Baton does not know. It runs
    `rank.mjs` as R-BTN-98 says, through an executor, never in the process that holds its start
    credentials.
  - **The session decides.** The started session's runner reads the hint as a ticket id and a
    leg alone, and never hands it to the agent; it claims with `prefer` naming that ticket
    (R-BTN-100) and, refused, claims what else it is offered, or ends. Nothing is reserved for a
    launch, and a hint is never a grant.
  - **The lease stops it.** A launcher needs no way to stop a session: a session whose lease
    lapses — ended, paused by its host or lost — is fenced (R-BTN-6) and reaped (§9.5).
  - **Credentials stay with the launcher.** The launcher holds what its starts need, Baton none
    (R-BTN-53). Where the agent in a session can read the session's runner key, as in a hosted
    agent session, that key is an API key (R-BTN-159), so the session never syncs or delivers,
    and its grant admits no trusted leg's capability (R-BTN-182), on the repositories the
    deployment scopes it to.
  - **A session its host may pause.** Its runner declares the lowest lease timeout (R-BTN-9). A
    leg there that needs a person ends with `error.needs-person`, so a person leg holds the
    question (R-BTN-195), and never raises `interact`, whose session stays running for the
    person.

## 8. Leg trees (R-BTN-133, proposed)

Built, and stated in §8.4: the wrapper, its bounds, and the `runner` capability type. Today a
leg's script is an `.mjs` file. The whole rule as designed:

- R-BTN-133 (proposed): a leg runs in a read-only checkout of its commit. R-BTN-143 runs first; an
  off-branch sha is never checked out or installed.
  - **Leg trees** are sparse, detached, non-cone git worktrees: the arena's config repository at
    `snapshot_sha` with only `/.baton/` (`ctx.snapshot.tree`), and, for a sourced course, the
    source repository at its commit with only the course directory (R-BTN-134). The course
    directory (`ctx.course.dir`) is the script's module root.
  - **Layout.** The runner writes `{"private": true}` to `<git dir>/baton/package.json` (and
    refuses to start if it cannot). A tree lives at `<git dir>/baton/trees/<provider>/<namespace>/
    <repository>/<commit>-<first 12 hex of SHA-256(path)>` with stamp `<path>.ready`; the runner
    holding the lock on the arena's checkout (R-BTN-131) is its single writer. Trees are reused at the same
    key; the last 3 per repository are kept and the rest removed when a claim ends (restore write
    bits, `git worktree remove --force`, `git worktree prune`). Every runner git command passes
    `-c core.hooksPath=/dev/null -c core.fsmonitor=false`.
  - **Verified on every use**: stamp present; ancestry re-checked against the just-fetched branch
    head; clean — `git status --porcelain --ignored=matching --untracked-files=all` lists only
    the install roots' `node_modules` links. A failing tree is removed and remade; a tree
    without its stamp is never used. A symlink resolving outside the tree (other than those
    links) or a submodule entry ends `released:cannot-finish:spec` naming it.
  - **Install roots** are the course directory and the arena tree's `.baton/`; one whose
    `package.json` declares `dependencies` is installed with `npm ci --omit=dev --no-audit
    --no-fund`, run by the executor's `exec` in an `install` session (R-BTN-107), and needs `package-lock.json` or `npm-shrinkwrap.json`; no `workspaces`; the
    repository root is never one. `pnpm-lock.yaml`/`yarn.lock`, dependencies without a lockfile,
    or a `file:` dependency on a directory end `cannot-finish:spec`. Install `EUSAGE` or a package
    missing from the lockfile is `spec`, `ENOSPC` is `capability`, anything else `transient`.
  - **Dependency cache** at `<git dir>/baton/deps/<digest>/`, linked as the root's
    `node_modules`; digest = SHA-256 of, newline-joined in order: the lockfile's SHA-256,
    `package.json`'s SHA-256, `process.versions.modules`, `process.platform`, `process.arch`, the
    npm version. After install its write bits are cleared and a stamp `<digest>.ready` holds the
    SHA-256 of its file list and contents, re-checked before each leg (mismatch: reinstall). A
    digest goes with the last kept tree linking it.
  - **Read-only.** After preparation the runner clears write bits on every file and directory
    (never following links), then writes the stamp. Leg caches go under a scratch directory or
    `$TMPDIR`.
  - **Preparation** (fetches, `git worktree add`, install, the write-bit walk) runs as async
    children in their own process groups under the fence: a lost lease kills them at once, a stop
    follows R-BTN-119 without `close` or `handoff`, and `--prepare-timeout <duration>` (default 15
    min) kills them and ends `released:cannot-finish:transient`.
  - **Languages.** `<ext>` ∈ `mjs js cjs mts ts cts`; Node decides the module format. TypeScript
    runs by Node's type stripping: the runner requires Node ≥ 22.18 and refuses older, naming
    the version; erasable syntax only (no `enum`, value namespaces, parameter properties,
    `import =`/`export =`); relative imports name their extension; type-only imports use
    `import type`; no `tsconfig` `paths`; dependencies ship JavaScript. Two scripts for one leg
    fail the kit and end `cannot-finish:spec`.
  - **The wrapper** `legProcess.mjs`, the CLI's own, which the executor makes available where
    its sessions run, runs every call into a script — `run`, `close`, `handoff`, a ticket source's
    exports (R-BTN-74) and R-BTN-134's `tickets`, `stations`, `rank` — as `node legProcess.mjs
    <call> <script>`, `<call>` naming the export it calls: `run` in the leg session the executor's
    `start` begins, every other call by the executor's `exec` in a session of its kind
    (R-BTN-107). It reads `ctx` as JSON from the first line of stdin (under `run`, each later
    line is an abort reason for `ctx.signal`) and writes `{ok, result | ref | url, error?,
    aborted?}` as JSON on the last line of stdout. Its cwd is `ctx.checkout`, `NODE_OPTIONS` and
    `NODE_PATH` removed; no repository code loads in the runner. Under `builtin` every call is a
    child detached in its own process group. `close` and `handoff` are bounded at 2 minutes
    each, then killed as a failure. A resolve hook (`module.registerHooks`) maps `@immediately-run/baton/leg` to the running CLI's
    module and refuses, naming the specifier, any resolution outside the claim's trees, their
    linked digests and R-BTN-134's `imports`. `LegError` is recognized by the brand
    `Symbol.for('baton.LegError')`, never `instanceof`.
  - **`@immediately-run/baton/leg`** exports `LegError`, `writeMarker`, `commentOnPr`,
    `yieldContext`, `nextFire`, `writeSuccessor`, `NOT_BEFORE_HORIZON_DAYS`, `CLI_VERSION`. It
    carries no course meaning.
  - **The `runner` capability type** (built in, beside `human-operator`, R-BTN-121):
    `runner:<feature>`, declared only by a runner from its own code (a runner config naming one
    refuses to start), counted as granted to every runner key. Values are the CLI's:
    `leg-trees`, declared also by sidecars of interactive sessions; kit and sync refuse others,
    an executor's `provides` never names one (R-BTN-107), and a course may not declare a type named `runner` or `human-operator`.
    A course lists `runner:leg-trees` in `requires` of every leg whose script is not `.mjs`,
    imports the leg module, or whose course directory or `.baton/` declares dependencies, and of
    every leg of a sourced course; kit and sync refuse it otherwise, naming the leg. Baton
    refuses a claim or `advance` by a runner not declaring a required `runner:` capability (rule
    4) and omits such legs from its recommendations.
  - **Test kit** `baton course test <repo root> <course>` loads scripts through the same wrapper
    and hook, installs each install root itself (`--omit=dev`) into its own cache and resolves
    only from there, and fails on duplicate scripts, a missing `runner:leg-trees`, or an
    unresolvable import, naming the specifier. Its CI job runs on `pull_request` with a read-only
    token, no `id-token` and no `BATON_SOURCE_TOKEN`, never on `pull_request_target`.

## 9. Stopping what leaves the process group (R-BTN-145, proposed)

Built: `builtin` kills the process group of every call of a leg. The design also tags and scopes
the leg's processes, with the leg environment's `BATON_LEG=<claim id>.<leg>.<run>`:

within 30 s; the executor's `stop` keeps this (R-BTN-107). Under `builtin` each leg runs with
`BATON_LEG=<claim id>.<leg>.<run>`, and the runner signals the leg's process group and every visible process
whose environment carries exactly that value (`/proc/<pid>/environ`), comparing start times so
a reused pid is never signalled. Where `systemd-run --user --scope` exists each leg runs in its
own scope, and the runner stops the scope. A process that clears its environment and leaves its group and scope survives (a hostile leg, R-BTN-46).

## 10. Leg logs (R-BTN-128, proposed)

Built: the column `claim_legs.leg_log_dir`, and the masking of a leg's output (R-BTN-144).

- R-BTN-128 (proposed): a leg run's output is written to the owners' log location; `baton leg log` reads it there.
  - **Opt-in.** Owners' setting `leg_log_root` (R-BTN-66, default unset, which turns logs off):
    `s3://<bucket>[/<prefix>]` or `gs://<bucket>[/<prefix>]`, and on the local host also
    `file://<absolute path>`. The bucket matches `^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`; a prefix or
    path follows R-BTN-20's path rule. A `file:` root on the Cloudflare host, or any other form, is
    refused `invalid-params`.
  - **The run's directory.** While a root is set, each `advance` reply that starts a run carries
    `leg_log: {dir}`, where `dir` is
    `<root>/<tenant host>/<repository id>/<local ticket id>/<leg>/<run_id>/` (R-BTN-63; the prefix
    keeps tenants sharing a bucket from colliding, not from writing each other's logs: who may
    write a bucket is its owners'). `baton leg log` also reads a run written before run ids, under
    `<root>/<repository id>/<local ticket id>/<leg>/<run>-<claim id>/`. Baton records it as
    `claim_legs.leg_log_dir` and keeps nothing else about the log: no file names, sizes or
    digests. The runner writes a run only when the reply that started it named a directory.
  - **What.** Runs whose executor streams the leg's output (R-BTN-107): `builtin` does; the
    proposed `session` and `attached` executors stream none, their session's transcript being its
    log; a `"stream": false` leg writes none. The runner reads the stderr `exec` streams (`onStderr`, R-BTN-107) and the stdout `result` carries when the call ends (streaming stdout needs an `onStdout` beside `onStderr`, which this design adds to R-BTN-107 when it is built, as an optional option so `executor_api` stays 1), and writes JSON-lines
    frames `{seq, at, stream: "stdout" | "stderr", text}`, `seq` counting from 0 across the run;
    `text` is the masked bytes (R-BTN-144) as UTF-8 (invalid bytes → U+FFFD), ≤ 8 KB per frame,
    cut between code points.
  - **Chunks.** Frames go to `<dir>/<n>.jsonl`, `n` six digits from `000000`. A chunk is written
    1 s after its first frame or at 256 KB, whichever comes first; an idle leg writes nothing.
    Every write is create-only — `If-None-Match: *` on `s3:`, `ifGenerationMatch=0` on `gs:`,
    `O_CREAT | O_EXCL` on `file:` — so no chunk is ever rewritten. When the run ends (completed,
    stopped or released), the runner writes `<dir>/end.json` last: `{claim, leg, run, run_id, chunks,
    frames, bytes, gaps, truncated, ended_at}`. A runner that dies writes no `end.json`.
  - **Credentials.** The runner writes with the credentials its own environment provides: on
    `s3:` the AWS default chain (environment, profile, web identity, instance role), with
    `AWS_ENDPOINT_URL_S3` for an S3-compatible store such as R2 or MinIO; on `gs:` Application
    Default Credentials; on `file:` the runner's user. Baton holds, mints and signs no bucket
    credential, and none passes through Baton or the runner's state file. Retention, encryption
    and who can read are the bucket's or directory's owners' (a lifecycle rule, an IAM policy).
  - **Failure.** A failed write is retried with backoff, ≤ 5 times over 10 min; up to 8 MB of
    unwritten frames are buffered, beyond which the oldest become one `{gap: <n>}` frame. A final
    failure records activity `leg-log-write-failed` and stops writing that run; it never delays or
    fails the end. At 50 MB per run one `gap` frame is written and writing stops.
  - **Trust.** Under `builtin` (R-BTN-107) a leg runs as the runner's user and can reach the
    same credentials, so it can write into its own directory: a leg log is a diagnostic, not
    evidence.
  - **`baton leg log <ticket> [<leg>] [--run n] [-f] [--transcripts] [--json]`** reads
    `GET /v1/repositories/{r}/tickets/{t}/legs/{leg}/runs` (per run: claim, runner, the
    executor digest, environment and instance, start, end, session link, `log_dir`, transcript pointers), then reads `log_dir` itself with the
    user's own credentials, found as the runner finds its own. It prints chunks in order from
    `000000` and stops at the first missing one. With `-f` on a run without `end.json` it then
    polls for the next chunk, every 1 s backing off to 10 s while none appears, and stops at
    `end.json`, or when the run record has ended and no chunk has appeared for 30 s. A missing
    `seq` prints `[gap]`. A run that streamed nothing prints its session link and transcript
    pointers, and `--transcripts` also prints the run's agent transcripts from their pointers.
    With nothing to print it prints the run record and why (no `leg_log_root`, `stream: false`,
    nothing written yet); a read failure prints the record and "cannot read `<dir>`: `<reason>`"
    and exits 1. Every path strips terminal escapes and C0/C1 controls except newline and tab.
    The dashboard shows `log_dir` as text, never as a link, and reads no log.
