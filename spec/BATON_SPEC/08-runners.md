---
title: "8. Runners"
description: "A runner is any process that can execute a leg; it registers by heartbeat and holds claims (§9)."
---
## 8. Runners

A **runner** is any process that can execute a leg; it registers by heartbeat and holds claims
(§9). There are two kinds, on the same API: an **interactive runner**, an agent harness session,
through its sidecar; and a **CLI runner**, `baton runner start`, which runs a ticket's legs as
scripts. Where a rule has a runner call a leg script's `run`, `close` or `handoff`, check a move or
open a leg's channel, it is the CLI runner, through its executor (R-BTN-107). For supervised
CLI replacement see [the operator procedure](../../docs/runner-state.mdx#supervised-cli-upgrades).
Remaining designs are in [checks and executors](../proposals/checks-and-executors.md)
and [recovery across runner upgrades](../proposals/runner-upgrades.md).

### 8.1 Runners, heartbeats and the doorbell

- **R-BTN-3 (a runner exists from its first heartbeat).** `status: built` A runner is created by its first
  authenticated heartbeat and never deleted. It is one interactive session or one CLI runner.
  Several sessions on one host are several runners; the dashboard groups them by hostname. A CLI
  runner's leg sessions (R-BTN-107) are not runners.
  - **Identity** is `(hostname, session_name)`: `hostname` is the name the key is registered
    under (R-BTN-13); `session_name` is the harness's session id, `^[A-Za-z0-9_.:-]{1,128}$`. A
    repeat heartbeat from the pair is the same runner only with that runner's secret (R-BTN-14).
  - **Alive** = `reaped_at IS NULL AND now − last_seen_at < lease_timeout_ms`. A reaped runner
    (§9.5) is dead: its calls are refused `runner-reaped` until it re-keys (R-BTN-14), which
    starts a new incarnation of the same runner holding no claim.
- **R-BTN-9 (the runner declares its lease timeout).** `status: partly B-352` `lease_timeout_s` on each heartbeat,
  clamped to [900, 86400], default 900. The CLI accepts `--lease-timeout-s` in that range
  (whole seconds, S-BTN-454). Omission preserves a saved lease. A longer lease delays
  automatic recovery after host loss. The sidecar fences (R-BTN-6, R-BTN-26) on the lowest of
  the value in force at `last_ok` and every value it has declared since, so a heartbeat that
  lowers the timeout and loses its response never leaves Baton reaping on a shorter lease than
  the fence's. A named installation commits that minimum before sending a reduction;
  on reply it checks the previous fence before committing a renewal (S-BTN-454).
- **The heartbeat** (unnumbered). The sidecar (or CLI runner), never the agent, sends
  `POST /v1/runner/heartbeat` every **2 minutes**, each request with a **30-second** timeout.
  A CLI runner (R-BTN-72) can override that cadence with `--beat-every-ms`, a whole number
  of milliseconds, at least 50. This does not change the lease timeout or request timeout.
  This is the one statement of its body and its answer.

  | Body field | Value |
  |---|---|
  | `hostname`, `session_name` | the runner's identity (R-BTN-3) |
  | `secret_hash`, `rekey` | on first contact or a re-key (R-BTN-14) |
  | `harness` | a name the runner declares, `^[a-z0-9][a-z0-9-]{0,63}$`; Baton records it as a label and derives no capabilities or behavior from it |
  | `kind` | `vm`, `local` or `cloud`: a label no rule reads |
  | `model_id` | optional; a label no rule reads |
  | `executor` | optional, a CLI runner's: `{provides: [<capability>…]}` (R-BTN-107) |
  | `capabilities` | the declared capabilities, roles and holdings (R-BTN-121, R-BTN-174) |
  | `withdrawn` | `[{capability, reason, probe_at}]`, each capability the runner stopped declaring because the account behind it cannot serve; at most 192 distinct names, `reason` untrusted free text up to 200 characters (§12.3), `probe_at` epoch milliseconds (R-BTN-72) |
  | `tags` | optional (R-BTN-60) |
  | `lease_timeout_s` | R-BTN-9 |
  | `concurrency` | R-BTN-4, R-BTN-375 |
  | `courses` | `[{repository, course, version}]`, declared under [R-BTN-22, Rule 9](05-courses.md#sec-5-7) |
  | `protocol` | the CLI's `{leg_kinds, output_schemas}` for the `runner-protocol` gate (§6.6); lists of at most 32 kind names and 128 standard schema ids |
  | `isolation` | optional: `attached`, `process` (the default) or `session`. Retiring with its rule (B-553), the one place Baton reads how a leg is kept apart (R-BTN-107): a claim or `advance` into a leg whose course file sets `"isolation": "session"` by a runner declaring anything else is refused `not-eligible`, rule `isolation` |
  | `profile` | optional: a JSON object of at most 4096 characters serialized, stored and never read (R-BTN-72) |
  | `last_activity_at` | optional: the runner's newest activity (R-BTN-72), in integer epoch milliseconds. Baton drops a malformed sample, one that predates the named runner session's registration, or one ahead of Baton's clock by more than R-BTN-13's clock allowance. A dropped or omitted sample leaves the last report in place and does not refuse the beat. |
  | `session_urls` | `[{claim_id, url}]` (R-BTN-113) |
  | `session_joins` | `[{claim_id, mux, aud}]`, each running leg's Spotter target (R-BTN-113) |
  | `legs_ready` | `[{claim_id, seq, ready_at}]` (R-BTN-107) |
  | `legs_finished` | `[{claim_id, seq}]` (R-BTN-90) |
  | `fenced` | `[{claim_id, terminated: true}]`, one entry per fenced claim (R-BTN-19) |
  | `transcripts` | at most 50 transcript paths (R-BTN-20) |
  | `couriers` | retiring with the courier (B-563): the arenas and `asks` it delivers notices for |
  | `test_harness` | R-BTN-32 |

  The ordinary executable leg has kind `runner` for this declaration; person and fact legs
  are not executable by runners. A heartbeat omitting `protocol` gets the fixed rollout baseline
  (`runner` and the standard schema versions shipped when B-584 was implemented), never a
  newly added standard schema. An explicit empty list declares no support in that list.

  - A runner holding one claim may send `session_url`, `session_join`, `leg_finished` and one
    `fenced` object in place of the four lists. Spooled activities go in their own call before the beat (§9.9).
  - A refused `transcripts` or `couriers` entry and a dropped session link or Spotter target
    (R-BTN-113) are named in the answer and never refuse the heartbeat, since a refused heartbeat
    would get a live runner reaped. A malformed `session_urls`, `legs_ready` or `legs_finished` entry is dropped
    unnamed. A `transcripts` or `couriers` list over its bound, and a malformed `fenced`, is
    `invalid-params`.
  - **The answer** carries `runner_id`, `incarnation`, `lease_timeout_s` (as clamped),
    `grant: {capabilities}` (R-BTN-72), `claims`, `messages`, `bars` (the owner bars in force,
    R-BTN-67), `stale_courses` (R-BTN-22), `selection_wants` (how many open selection wants it may take, R-BTN-205),
    `key: {max_claims, held}` (its key's ceiling and the active claims all the key's runners hold in
    every arena, R-BTN-4; not built, B-582) and `server_time`.
    - The server still emits the legacy `mode` map (per arena `shadow` or `cut-over`);
      the runner ignores it (R-BTN-28), and it goes with cutover (B-493).
    - `claims` lists the runner's active claims, empty when it holds none — each with its id,
      ticket, station, leg, nonce, `deadline_at`, Baton's position (`station`, `path`,
      `next_leg`), the ticket as the latest accepted snapshot holds it (`version`,
      `snapshot_sha`, `last_written_by`, R-BTN-194), the ticket's latest selection verdict
      (R-BTN-205), that snapshot's `git` view (`closed: done | withdrawn`, or `unknown`) and its
      current `activity` (§9.9). When the heartbeat presents the verified runner secret, each
      entry also includes its `request_id`, and the running leg's `run_id` and `seq` when a run
      exists. These recovery identities are omitted from replies to registration retries that
      do not present the secret. A listed claim the runner's state does not hold is ended by the
      runner `released:lease-lost`, never left to idle (R-BTN-6).
    - `messages` are the pending messages (§6), marked `delivered` in the same transaction, and
      the delivered ones not yet acknowledged, re-sent until they are (§6.9).
  - Every runner call updates `last_seen_at` and the runner's `client_version` (R-BTN-197). Lease
    upkeep has its own rate bucket and no per-tenant cap (R-BTN-135).
- **R-BTN-14 (runner secrets).** `status: built` The sidecar generates a random 256-bit secret and sends its
  SHA-256 on the first heartbeat for a new `(hostname, session_name)`; Baton stores the hash and
  every later runner call presents the secret in `X-Runner-Secret`, signed or API-key alike
  (R-BTN-159).
  - A retried first heartbeat with the same hash is idempotent. The same pair with another
    secret is refused `session-taken`, unless it is a **re-key**: a heartbeat with `rekey: true`
    and a new hash, signed by the runner row's own credential, accepted only when the runner has
    no active claim or has been reaped. A re-key clears `reaped_at`, increments `incarnation` and
    logs `rekeyed`. It never clears a fence of an earlier incarnation (R-BTN-19).
  - A sidecar never re-keys while its state file says it holds a claim; it first marks the
    lease lost (R-BTN-6).
  - The secret separates sessions against accidents only: sessions of one OS user can read each
    other's files. The boundary between machines is the key.
- **R-BTN-91 (the doorbell).** `status: specified R3-1260` Not built: a runner learns of a queued message at its next
  heartbeat. The design, a WebSocket on which Baton rings a runner to heartbeat at once, is in
  [the proposal page](../proposals/checks-and-executors.md).
- **The sidecar** (unnumbered). An interactive session's harness starts a sidecar at session
  start and stops it at session end; it heartbeats, holds the session's state and runs the fence
  (§9.2), and exits when the harness process is gone. A CLI runner hosts the sidecar itself.
  - **Legacy state file** `~/.cache/immediately-run/baton/<session>.json`, mode 0600: runner id,
    secret, active claims with their nonces, run ids and executor handles, `last_ok`, lease-lost
    flag. Only the sidecar writes it. This remains the interactive sidecar contract and the
    unnamed CLI runner's format. For a named CLI installation, see §8.3.
  - **Spool.** Every reporter (the activity CLI, harness hooks, archivers) appends one JSON line
    under 4 KB to the session's spool file and returns at once. The sidecar posts the spool
    within 5 s and on every heartbeat, and drains it before exit; a spool left by an ended
    session is drained by the next sidecar on that host, using the ended session's state file.
  - **Credentials** are the machine key (R-BTN-13). No key, no sidecar, no claim. A CLI runner
    heartbeats under `--hostname`, else `BATON_HOSTNAME`, else its host's name.

- **The cloud launcher** (S-BTN-475). `scripts/cloud-runner.sh` removes `GIT_CONFIG_COUNT` and
  its indexed key and value variables before preflight and launch. It points `GIT_CONFIG_GLOBAL`
  at a file it writes in its runner cache, copying only `user.name` and `user.email` from the
  container's global Git configuration, with Git's normal global precedence and includes
  resolved in the runner checkout. It leaves the host's `runner.json` alone if supplied.
  It appends `--disable-warning=UNDICI-EHPA` to `NODE_OPTIONS` without changing proxy variables.
  It defaults `BATON_RUN_TESTS_TIMEOUT_S` to 3600 if unset, subject to the gate's bounds (§5.8).
  `--check` runs preflight under the same settings, prints the launch settings without secret
  values (R-BTN-144), and leaves no launcher files behind. Temporary staging does not dirty
  the runner's working tree, even if `TMPDIR` points into it.

### 8.2 Keys and grants

- **R-BTN-102 (a machine key is trusted with everything a machine does).** `status: built` A machine key
  (credential kind `runner`, SSH) may, on each arena where it holds a grant (R-BTN-146),
  with ordinary signed requests:
  - **work** (R-BTN-58);
  - **sync** — `/v1/sync/*` with `?repository=<id>` in the signed query, role `sync` only, no
    runner secret;
  - **report readings** (R-BTN-101).

  A granted SSH runner needs no additional policy opt-in. Accepted and held snapshots record
  the posting credential (`posted_by`); acceptance events include it. A machine key is never
  an owner or administrator key. API-key runners (R-BTN-159) work and report readings but
  never sync.
- **R-BTN-146 (an arena's grants).** `status: built` A grant is in force from its creation until it
  is revoked. `GET /v1/owner/{repository}/grants` lists the grants in force on the arena. The
  holder's acceptance of a grant is not built
  ([proposal](../proposals/checks-and-executors.md)).
- **R-BTN-117 (registration tokens).** `status: partly B-580` An approver on `approvers` (R-BTN-188) mints an
  arena-scoped token in their tenant. Its only role is `runner`. It has at most 100 uses
  (default 1), and a lifetime of at most 30 days (default 7). It is returned once as
  `brt_<id>_<secret>` with a 256-bit secret; Baton keeps only its SHA-256 and scope.
  - A registration creates an SSH or API-key runner (R-BTN-159). Its grant is accepted on
    creation and takes its arena and capabilities from the token; it never
    includes `human-operator`. The key's ceiling (R-BTN-4) is the token's `max_claims`, set when
    it is minted (`--max-claims`, within R-BTN-4's range), else 1. A name already held by a live credential is a conflict. A
    holder authenticating with the current key can re-key its own name under the same token
    without using another registration. The replacement carries the current grant on the token's
    arena, including any owner's narrowing, the key's ceiling and the original absolute expiry. A revoked
    grant cannot be restored by re-keying.
  - The registered key expires after its `grant_ttl` measured from initial registration (default:
    the token TTL, at most 90 days), seven days without an authenticated call, or revocation of
    the token, whichever comes first.
    Retirement exhausts the arena's tokens without revoking the keys they registered
    (R-BTN-47).
  - Each registration is an `admin` event. The eleventh registration for a token within a
    day records `baton.token-burst`.

### 8.3 The runner

- **Local CLI installations** (unnumbered, B-650). `baton runner start --instance NAME`
  uses `$XDG_STATE_HOME/baton/runners/NAME/state.sqlite` (default state home
  `~/.local/state`). The name is a local, path-safe identifier. The store binds the Baton
  origin, credential identity, hostname and canonical home checkout. The first launch's session
  name persists across subsequent launches. A mismatch, incompatible schema, unreadable state,
  missing secret or competing writer refuses startup before a heartbeat. Installations sharing
  a credential recover their own session, not each other's.
  - One sidecar holds an exclusive OS lock and writes a versioned SQLite database in WAL mode
    with full synchronization and foreign keys enabled. State changes and schema migrations
    commit transactionally. The database holds private claim, run, pending-end, cleanup and
    lease records; large artifacts and the spool remain files. The session secret is kept in a
    separate private file, referenced by the database. Machine credentials stay outside the store.
    The private directory is mode 0700 and private files are mode 0600, without links.
  - `--import-session --session ID` selects one legacy snapshot under the checkout and
    installation locks. The operator confirms its original binding, which legacy JSON does
    not record. The sidecar validates the selected state and commits it with an import marker
    before replacing the old path with a retirement marker. A restart completes that cutover
    without importing again or moving the spool. The old path cannot start that legacy session
    or be swept as another live snapshot. Privileged `--runner-state` readers accept the SQLite
    path, not its hook view. See the [operator guide](../../docs/runner-state.mdx) for first drain,
    backup and rollback. This does not transfer a live call to a new process.

- **R-BTN-72 (the runner).** `status: partly B-47 B-274 B-352 B-353 B-521 B-552 B-559 B-582` `baton runner start` is a generic runner loop. It hosts the
  sidecar, heartbeats, claims up to R-BTN-4's bound, and runs each
  claim's legs one at a time, claims side by side, each leg by **the script for that leg**; then
  it advances, suspends or ends as the script's result, the course file, R-BTN-40 and the end
  table (§9.4) say. It knows no course: it serves every course its config repository checkout
  declares. It alone starts its legs, through its executor (R-BTN-107), stops them and notices they
  are stuck; while a leg runs, each beat logs the leg's duration and the age of its newest activity
  signal. The beat uses the newest signal since that leg began: the executor's session activity
  (R-BTN-107), the last drained stderr line, and, only under `builtin`, the local wrapper log
  and harness stores. Without a signal it logs `newest activity not seen (<executor source>)`.
  It sends the newest of those same signals across live legs as `last_activity_at`. The signal
  is advisory: neither the log nor the reported activity affects the lease. A live claim reads
  `stalled` when more than two hours have elapsed since the later of its start and the runner's
  last reported activity, using the claim's start alone when no activity was reported.
  When a refused advance is settled as a suspension, the suspension log line names the
  refusal's rule code (or the refusal code if absent) and message, masked under R-BTN-144.
  With room for another claim — fewer claims than R-BTN-4's bound, and the host's own judgement
  that it can start one — it attempts an unnamed claim when a heartbeat carries `unblocked`, else
  at its own interval (R-BTN-77). When its host raises its concurrency (R-BTN-375) it attempts
  as soon as the heartbeat declaring the new value is answered, one claim after another, until it
  holds the new number or an attempt is refused or finds nothing. Each attempt is one claim request and reads no
  recommendations, which are for a caller choosing work (§6.6). Before each unnamed claim
  attempt, and when a heartbeat answer's `selection_wants` count is above zero, it asks `POST
  /v1/runner/selections` for a selection want (R-BTN-205) and answers one before it claims. A claim that waits (R-BTN-40, R-BTN-195) holds only
  its own place, never the runner's other claims.
  - **Restart requested.** With `--restart-when-behind`, at a claim boundary with no claims
    held, the runner compares its loaded CLI checkout commit with its branch's local tracking ref.
    If strictly behind, it logs why and takes the graceful drain path, exiting `75` instead
    of taking another claim. Without the flag it keeps claiming. Released and detached CLIs
    have no tracking branch to check. Updating the CLI, choosing the executor pin and launching
    another process belong to the host.
  - **Course directory** (R-BTN-69, R-BTN-134):

    ```
    .baton/courses/<course>/
      course.json            # stations and legs
      sync.mjs               # run by the repository's sync
      rank.mjs               # optional; run on the runner (R-BTN-98)
      select.mjs             # optional; the selector, run on the runner (R-BTN-205)
      legs/<leg>.mjs         # one script per leg
      legs/<leg>.run.mjs     # optional repository replacement for the leg's run (R-BTN-131)
    ```

  - **A leg script** exports `run(ctx)`; `handoff(ctx)`, which writes the hand-off document
    (R-BTN-44) and returns its URL; and `close(ctx, result)`, which writes the leg's closing
    marker (R-BTN-83) from the validated result and returns its `ref` — by name or on the
    default export. The test kit fails a course whose file names a leg with no script, whose
    `legs/` holds a script for no leg, or whose script lacks one of the three.
  - **`ctx`** carries: the ticket (id, path, arena, and a pathless ticket's `file`,
    R-BTN-74); the claim (id, nonce, the station the leg leaves); the leg and its run number;
    `replay` (R-BTN-84); the newest hand-off document and the resume record (R-BTN-24); advice;
    Baton's position and the ticket's latest selection verdict (R-BTN-205); `checkout` (working directory); the
    `session` token the previous leg returned; and an `AbortSignal` whose reason is `release`
    (including a course change). A lost lease stops the session without sending
    an abort reason. Apart from that signal it is JSON: it carries no
    function, and a leg raises a condition on its channel (R-BTN-106).
  - **First leg** is the queued leg the claim response names (R-BTN-83), started by the first
    `advance`; a first `advance` into any other leg is refused `not-eligible`, `rule_code`
    `not-selected` (R-BTN-63).
  - **The result** always carries where the leg rests: `{reached, not_before?, outputs?,
    session?, bars?, next?}`, `{suspend: true, reached, detail?, next?}`, `{end: 'done', reached, detail?}` or
    `{release: <reason>, reached}`. `reached` is an outcome station of the leg, or its `from`
    when given up; the script names any `bars` it chose (R-BTN-63) and, as its next leg, at most a
    person's leg leaving `reached` (R-BTN-116), which it sends on the finishing `advance`
    (R-BTN-63); a suspension's `next` is §9.4's interim; any other `next` a result carries is
    ignored and logged. A `reached` that is not an outcome of the leg is a
    script bug: the runner suspends at the leg's `from`.
  - **Selecting.** After each arrival whose `advance` queued no person's leg (R-BTN-63), the runner runs the course's selector — its `select.mjs`,
    or the default selector (R-BTN-205) — through the wrapper over the `ctx` the finishing
    `advance` answered with (R-BTN-63), and sends the verdict itself: the next leg is never left
    to a want while the claim is active. A `run` it may take — within its bounds, every gate and
    the verdict's `requires` met (R-BTN-174) — is started with `advance {leg, verdict}`; any other `run`, an
    `attention`, or a `wait` it does not wait out goes with the suspension or release at
    `reached`, in the end body (§9.4).
  - **Waiting under the claim.** A holder waits under its claim, rather than suspending
    (R-BTN-40), only when every failing check of a `wait` verdict is one of the course's
    `short_waits` (R-BTN-69). It renews its lease meanwhile and, each heartbeat or when the wait's
    `until` comes, asks `reselect` (R-BTN-63) and selects again over the fresh `ctx`. Every other
    `wait` ends the claim at `reached`, the verdict in the end body (§9.4). Core bounds the wait:
    a claim that has neither started a leg nor ended **30 minutes** after its last arrival is
    ended by core, `released:short-wait`, and the arrival's selection is a want (R-BTN-205).
  - **The runner writes nothing to git itself.** The leg's `close` writes the closing marker and
    the leg leaves its own evidence (R-BTN-8). On a suspension or release the runner calls
    `close`, then `handoff`, so the hand-off can cite the position. A failing `close` is retried
    twice; then the runner reports nothing for the leg and ends
    `released:cannot-finish:transient`. A lost lease aborts the leg and writes no hand-off.
  - **The declaration defaults to the grant.** `--capabilities` narrows, never enables. Without
    it the runner declares the heartbeat answer's `grant.capabilities`: the capabilities the
    key's grants give it on the arenas its declared courses are in (§5.6), `none` left
    out, and for a bearer or seed key, which no grant binds, its credential's allow-list. Its
    first heartbeat declares nothing, and it follows the grant as it moves, without a restart.
    A runner whose declaration lacks a capability a leg of its course requires, or whose grant
    allows nothing, logs that once at startup.
  - **An account that cannot serve withdraws the need.** When the account
    behind a capability the runner declares is exhausted or suspended, the runner stops
    declaring that capability, sends it in `withdrawn` with the reason and when it probes next
    (R-BTN-9), and declares it again once a probe passes: the
    capability's `check` (R-BTN-121), or, for a name its executor `provides`, the executor
    stating it again (R-BTN-107). A leg in flight on it ends `released:blocked` on that
    capability (R-BTN-126), so another runner that declares it can take the leg; when none
    does, the leg waits on its `capability` block (R-BTN-120). An account several hosts share
    is also reported as a reading (R-BTN-76).
  - **Sync wants** (not built, B-559). A runner answers a sync want standing on an arena it
    serves (R-BTN-94) by running that arena's sync through its executor (R-BTN-107) and posting
    with its machine key (R-BTN-102), and accepts the machine-key board (R-BTN-203). An arena that
    needs `std:decision@1` or outside-work attestations read from git keeps a CI or cron sync
    holding the sync key (R-BTN-93), never on a runner host; its runners may answer the want as
    well.
  - **The CLI says what it is.** Every heartbeat's `profile` carries `cli: {commit, ref,
    pinned}`, the runner's own statement of its CLI checkout, reported and never gated on. A
    runner started from a branch tip logs a warning.
  - **Bounded git, and signals.** Every git call the runner makes is bounded and
    non-interactive, so a stalled remote fails the leg within the bound and never holds a claim.
    SIGTERM, like the `wind-down` message, drains: the legs in flight complete, their claims end
    at the leg boundary, and the runner exits. SIGINT, SIGHUP and a second SIGTERM release every
    leg in flight at its next safe point — each hand-off written, each claim ended
    `released:requested` — and a leg that does not take it has its call killed after ten
    seconds and its session stopped (R-BTN-107), waited on for at most ten more.
    On any of these, an uncaught exception or an unhandled rejection, the runner logs every
    claim it holds with its leg in flight and the time of its last answered beat.
  - **Leg sessions** a script starts get the leg environment (R-BTN-144). They start no sidecar
    and register no runner; their harness hooks read the state view for the fence, owner bars
    and claim, and append activities and transcript paths to the runner's spool; their skills
    never claim, advance or end.
  - **A checkout per claim, reattached after a restart (R-BTN-4).** Every claim works in a
    checkout of its own — a separate clone with its own git directory, never a worktree sharing
    refs; the runner keeps as many clones as it may hold claims and reuses them across claims.
    It persists, per claim, the claim id, the run id and the executor's handle in its state
    file. Restarted within its lease it resumes with its persisted secret — no re-key — and
    reconnects to each claim's still-running session through the executor's `reattach`; a
    session it cannot reach ends its claim `released:cannot-finish:transient`. Past the lease
    its claims are reaped (§9.5).
  - **Supervised installations (S-BTN-454).** A host that owns the home lock, private
    SQLite writer and executor sessions can expose `baton runner upgrade --instance NAME
    --target PATH`. Only host-approved bundles are eligible. The supervisor pauses admission,
    checks the retained commits and original calls, commits a new controller generation and
    fences the previous controller. Its successor authenticates to Baton and reconciles the
    saved slots before admission. A failed start gets one attempt with the previous approved
    build against the current records. The original lease and dispatch bounds still apply.
    A recovered session runs its remaining hooks with the wrapper supplied at allocation,
    even when the successor CLI is in another directory. A new session uses the current CLI's wrapper.
    Ordinary runners, API 1 and installations requiring machine locks must drain.
  - **Interrupted operations in a named installation (S-BTN-454).** Commit the claim
    request before asking Baton; install the slot and clear its intent together. If the reply
    was lost, observe the original request in the authenticated claim list and settle it without
    dispatching a leg. On startup, process a held claim's release before attaching and never
    attach to a claim omitted from the reply. A saved end and a cleanup handle are separate
    obligations: delivery of one is not acknowledgement of the other. Recovery settles claims
    and delivers saved ends without waiting for cleanup stops. A recovered slot retains the
    original invocation's leg filter, maximum leg count and dispatch cutoff.
  - **Receipt recovery fixture (S-BTN-454).** A host that injects a receipt reader records
    allocation, call and advance intent before dispatch. To use a completed call's result,
    the runner matches both Baton's current claim and run and the executor's exact operation
    and session. A channel ending is saved before acknowledging it and remains usable for the
    verified run after its session stops. A verified completion is consumed without invoking
    the leg again. On the still-current run, settlement can reuse a saved or verified successful
    close, or a successful hand-off following a saved successful close, without invoking those
    hooks again. An answered chaining advance into a kept session saves the successor phase
    in the same commit, including the original advance send time. Recovery verifies the
    successor with Baton before resuming the kept phase; it does not send the advance again.
    An authenticated heartbeat advertises `operation_receipts` per claim. Advances and
    condition reports may include an `operation_id` UUID. The holder can look up that
    exact request until the claim ends. Conflicting reuse is refused. A recovered arrival
    verifies the station and reuses the saved close before completing the hand-off.
    A channel `interact` may supply a stable `question_id` UUID across retries. The runner
    maps it to a private report UUID per run and saves the answer before acknowledging it.
    An unresolved boundary is parked, not replayed; later omission, release or lease loss
    still settles a parked claim without dispatch.
    This seam does not provide live replacement or change legacy executors' reattach contract.
  - **Loading.** The runner uses the claim answer's `course_id`, but reads its graph, scripts
    and instructions from a fixed commit, with home instructions and run overrides from the
    fixed home commit. Pinned mode refuses historical generated local launchers that would read
    course files from the ticket snapshot. For the CLI's own repository the default pin is the
    CLI commit. The operator may set `--course-commit` (or `BATON_COURSE_COMMIT`) to another
    full commit in the home repository. Other arenas use that setting for their own courses
    or use the source declarations in the home's startup commit (R-BTN-134). Pinned mode
    requires each served source to name a commit, so the version declaration and the loaded
    course do not resolve a moving source independently. The start log names the course
    commits beside the CLI commit. `--follow-course-branch` follows the home snapshots for
    development and permits branch sources, warning at every claim that reads an unpinned course.
    These choices do not bypass owner-signed control or
    change the claim's ticket snapshot (R-BTN-34).
- **R-BTN-106 (a session reports to its runner; the runner checks every move).** `status: partly B-47 B-353`
  - **The leg's channel.** The runner serves one channel per leg and authenticates a call by the
    channel it arrived on; the leg's session finds its address in `BATON_SOCKET`. The interface
    names an address, not a transport: the transport is the executor's (R-BTN-107). It carries
    JSON lines, wrapped by the CLI's `baton leg` verbs, which act on that leg only and exit 2
    "not inside a leg" elsewhere. `status` returns the leg, station, declared capabilities,
    deadline and whether it can refresh. `output <name> --uri <uri> [--digest <digest>]` or
    `output <name> --value <json>` stages or replaces the named output using its declared schema.
    `done --reached <station>`, `suspend --reached <station>` and
    `release --reason <reason>` report one ending; a valid ending consumes the channel's result
    slot. `raise` reports a condition (R-BTN-160). Raw `advance` and `end` are not channel verbs.
    A script may return its result directly instead. Further verbs are in
    [the proposal page](../proposals/checks-and-executors.md).
  - **A bounded run.** `baton runner start --legs <leg,…> [--max-legs <n>] [--until <instant>]`
    claims and chains into only the named legs. `legs` on an unnamed claim narrows its normal
    selection to the listed queued leg names atomically (one to fifty names). A runner starts at
    most `n` legs per claim (default 8), and none at or after `until`. A verdict whose `run` is
    outside these bounds
    suspends at `reached` with the hand-off and the finished leg's outputs. The runner passes
    `until` as `start_before` (Unix milliseconds) on an advance; Baton refuses without recording
    a start if its clock has reached that instant. The runner checks its own clock before dispatch
    too. Local queue orders do not supersede a leg list.
  - **Leaving when idle.** With `--exit-when-idle-s <seconds>` (0 to 86400) the runner takes the
    graceful drain path and exits `0` once Baton has had nothing for it to claim for that long.
    The time runs from Baton's first answer that nothing is claimable and starts again when a
    claim is granted, a request fails, or no request is made because placement is paused. A
    refusal because Baton is frozen (R-BTN-88) or the arena is not cut over is such an answer. A
    refused local order (R-BTN-202) is not, nor is an answer to a request made while the runner
    held a claim. When the time is up the runner asks once more, and leaves only if that answer
    grants nothing either; `0` leaves at the first such answer. It never leaves while it holds a
    claim, has one to recover, or has an end that Baton has not acknowledged. The log says how
    long it was idle. With `--until`, whichever comes first applies. Without the flag the runner
    keeps asking.
  - **The session never talks to Baton**; the runner makes every Baton call.
  - **The runner checks each channel move** using the same graph checks as for a script's result: `reached` an outcome of the
    leg, each output valid against its schema, every entry requirement
    of `reached` met (R-BTN-109). A failing move is answered on the channel with the reason and
    may be corrected until the leg's deadline; nothing reaches Baton until it passes. Then
    `close`, `handoff` where it suspends or releases, and `advance` or `end`. A blocked release
    on a capability or resource is a request the runner confirms with its own check (R-BTN-126).
  - **The leg-end scope audit** (§12.9): at each leg's end, after its `close` and `handoff` have
    run, the runner reads from its own git of the config repository checkout the remote refs the
    leg's window moved, and names a push only where the window's reflog says `update by push`. Each
    is mapped to the repository its remote points at (the whole forge path), and the pushes outside
    the claim answer's `scope` are reported with the `advance` or `end` that finishes the leg. Baton
    judges them against the scope, never the runner.
  - **`no_chain_from: [<leg>…]`** on a leg (course file): Baton refuses a claim or `advance` into
    it, `not-eligible`, rule `chain`, by a **credential** that has run any named leg on this
    ticket, in this claim or another (`claim_legs` → claim → runner → credential; a run with no
    claim is skipped; runners sharing one credential count as one). The runner suspends instead.
- **R-BTN-107 (the executor: how a leg runs is the runner host's choice).** `status: built` A CLI runner starts
  every leg, and runs every call into repository code, through its **executor**: a module with a
  versioned interface whose code the runner's host chooses. Baton is agnostic about isolation: it
  names no sandbox, VM, container or cgroup, defines no key an executor reads, and keeps no ranking of
  executors. The deployment keeps the work apart (§12.8); the execution requirements resolver below
  checks the policy on evidence, not the environment itself. Every
  other rule of this spec is written against the interface. The runner keeps everything Baton
  knows of: the heartbeat, claim, lease and fence, its key, the check of every move (R-BTN-106)
  and the masking of what the executor streams (R-BTN-144). The parts of the executor design not
  built are in [the proposal page](../proposals/checks-and-executors.md).

  <a id="execution-requirements"></a>

  **Execution requirements and evidence (S-BTN-506).** The version 1 contract is implemented as
  a pure resolver, not a live course field, policy setting, executor API, or gate. An absent
  block imposes no new obligation. Existing matching, authorization and course contracts still
  apply, including the default `create-pr` test gate and its review instructions (R-BTN-131).

  Each resolver input is scoped to one target leg or one delegated result, after selection by
  the caller from the applicable course and arena policy. A block has `version: 1`, optional
  `requirements` (a map of the dimensions below), and optional ordered `preferences`. Each
  dimension names its minimum `source`; only `instrument` may include an `instruments` list
  of 1–32 writer ids, each 1–128 characters drawn from `a-z`, `A-Z`, `0-9`, `.`, `_`, `:`,
  `/`, and `-`. These lists restrict admission, never authorize a writer. A block may list at
  most four preference entries. Limits apply before deduplication. Validate the course, then the
  arena, then each bound block in order, before intersecting them. For each block, an integer
  version other than 1 is `unsupported-version` before any v1 field validation; malformed
  blocks, missing or non-integer versions, and unrecognized fields are `invalid-layer`.

  | Dimension | Required property and comparisons | Minimum source choices | Enforcement |
  |---|---|---|---|
  | `context_freshness` | Starts from the revision and permitted inputs, without the private context of contributing writers, disallowed earlier reviews or other blind passes. A permitted synthesis pass can read its designated inputs. | Identified `declaration` or `instrument` | Executor/deployment controls context; Baton can bind acceptance to admitted evidence. |
  | `model_family` | The families actually used for the result do not overlap those used by any contributing author or fix attempt, including delegated contributions. Opaque routing is unknown. | Identified `declaration` or `instrument` | Execution/provider observes model selection; Baton can bind acceptance to admitted evidence. |
  | `isolation` | The run is isolated from writers and their mutable workspaces and the environment identifies the revision used. A process, checkout or session restart alone proves none of this. | `instrument` | Deployment enforces isolation and credential confinement under §12.8; Baton can bind acceptance to admitted evidence. |
  | `credential_separation` | Acting credentials differ from those of the contributing runs or passes to be kept separate. Multiple runners on one credential count as one. Existing `no_chain_from` is its own rule (R-BTN-106). | `baton` from authenticated claim/run history | Baton binds the recorded acting credential, not access to other credentials on a host. |
  | `administrative_control` | The result's execution environment and those of the compared contributors have separate controllers. Multiple credentials under one controller do not establish this. | `instrument` | Deployment separates control; Baton can bind acceptance to admitted evidence. |

  Intersect the current course minimum, current arena restrictions and any binding obligations
  already attached to this result. Omission does not override another layer. In a dimension,
  instrument evidence satisfies a declaration minimum; the stricter minimum and the intersection
  of explicit instrument lists win. An empty intersection is `incompatible-requirements`.
  Preferences are advice (R-BTN-45), not part of a bound obligation: compare eligible options in
  arena order then course order, dropping duplicates. A known match sorts before an unknown or
  missed preference at each position. The names are `different_model_family`, `lower_cost`,
  `more_quota`, and `reuse_checkout`; report misses as fallback, never as refusal.

  | Check | Decision |
  |---|---|
  | No binding dimensions | The resolver adds no gate, even for an older path or missing declarations. |
  | Binding dimension on a path without version 1 support | `unsupported-path`; no downgrade to advice or silent fallback. |
  | Admission with no available path to acceptable proof for a binding dimension | `proof-unavailable`; a runner's capability name is not a proof path. A passing admission is not proof of the result. |
  | Result with no complete comparison set | `unknown-comparisons`. An empty or omitted set is not proof; do not omit unknown contributors to make a set pass. |
  | Result compared to the same run and pass in the same arena | `self-review`, even if a finding claims independence. Separate runs alone prove none of the five properties. |
  | No acceptable finding for an exact comparison | `missing-proof`. |
  | Acceptable findings disagree at the strongest available source tier | `conflicting-proof`. |
  | Strongest acceptable findings show the property does not hold | `requirement-not-met`. |
  | Every binding comparison has positive evidence | Acceptance identifies the source and writer used for each comparison. |

  A finding is a typed verdict for one dimension and an exact pair of work subjects (arena,
  ticket, course and version, leg, run, attempt, pass and revision), admitted under the consuming
  arena's current policy version. Evaluate each subject pair; an instrument proves only the
  property it observed. Admission, writer identity, validity and the complete comparison sets
  come from trusted orchestration and history, not the reporter. Keep declarations attributed
  to the reporting runner and distinguish them from independent instruments accepted by policy
  (R-BTN-188); requested models, capabilities, and unauthenticated or expired evidence are not
  findings. A declaration counts only for a dimension and minimum accepting it. No proof
  here changes §12.8's assumptions or makes a shared runner/leg environment a security boundary.

  Resolve anew at transitions. On successful admission of a direct leg, trusted orchestration
  records the effective minimum against the result the leg owes, before execution starts. It
  supplies that server-owned minimum as a bound layer at result acceptance and on any retry or
  replacement for the same result. Each successful retry admission records the newly intersected
  minimum for that result and keeps its contributing history, but does not inherit findings about
  another run. If a bound minimum is expected but its record is missing, refuse rather than
  treating it as empty.
  An `advance` resolves the next leg's own constraints. For each result it consumes, separately
  recheck that result against its bound minimum and the current constraints for that result;
  carry the bound minimum for any result it still owes. Do not copy a bound minimum from an
  unrelated result onto the next leg. Each level of a call binds the effective minimum to the
  applicable delegated result and intersects it with the child's own minimum and restrictions.
  A settled child is not necessarily an acceptable result. Policy or course changes add current
  restrictions to the already bound minimum; removing a restriction does not erase the bound
  obligation. Old evidence can count only if re-admitted for the exact subjects under the
  current policy; a lost, revoked or
  missing proof source cannot pass by virtue of a previous decision. No transition or call
  transfers a role, grant, credential, trust boundary or authority.

  - **Forge routing.** Every executor supplies its session's forge route using only the three
    R-BTN-369 variables for routing, not a trusted runner's push setting. An executor that keeps
    §12.8's duty supplies session-scoped values for each forge routed by the deployment, so the
    stub need not fall back to an inherited forge token. `builtin` copies any configured ordinary
    route variables from its own process environment; it shares the host's trust boundary.
  - **The interface**, `executor_api: 2` (API 1 is also accepted):
    - `start({brief, executor, inputs, channel, onEvent}) → handle` starts a session. `brief` holds the
      session's kind, the ticket, the leg, the checkout and the paths the session reads, the
      leg environment (R-BTN-144), the claim's scope (§12.9), the ticket's branches — its
      course's `branch_pattern` with the ticket's id in place, and its leg-state branch
      (R-BTN-190) — and, as hints, whether the leg is `autonomous` (R-BTN-195)
      and `reads_only` (R-BTN-183). For a leg it also holds `needs`: the `inference:*`
      capabilities the leg requires, after role expansion, which the executor resolves.
      When the leg declares `passes` (§5.2) and this run makes more than one, it also holds
      `passes`, the number of passes this run makes, so the executor can resolve and provide
      each pass's model by its ordinal (B-433); Baton names no model or harness for a pass.
      A claimed session's `course` is the id of the loaded course, and its `scope` is the list
      of forge paths from the claim answer, unchanged. For a claimed leg, `trusted` and
      `reads_only` are booleans from the loaded course's leg declaration (R-BTN-182, R-BTN-183).
      A session without a claim carries only the config repository's forge path
      in `scope` (an empty list if the config repository has no forge path). No field is derived from the
      checkout's ticket file. These additions are optional in API 1: older runners may omit them.
      `builtin` and `home` ignore them; a `pinned` executor may read them but supplies none of
      them back to the runner. The claim id, runner secret and Baton credentials are not brief fields;
      credential inheritance is governed by R-BTN-144. `channel` is the address of the leg's
      channel (R-BTN-106). A handle may name
      the session's link and its Spotter target, `join: {mux, aud}`, which the runner reports as
      R-BTN-113 says.
    - Only API 2 receives `onEvent`. The executor's code on the runner host calls it with
      its own observations, never a message from code in the session. Events carry `kind`,
      `at` (epoch milliseconds) and an optional short `step` label. `placing` begins resource
      allocation; `placed` confirms it; `workspace` confirms the checkout at the snapshot with
      the brief's paths and wrapper. `ready` means all non-repository infrastructure, including
      required credentials and gateway checks, is ready and no repository code has run. It is
      emitted once, before `start` returns a usable handle; no setup event follows it. `started`,
      `exited` (with `status`) and `stopped` (with `reason`) report calls and session termination
      as observed by the executor. After readiness, `lost` (with `reason`) can report an external
      session loss. API 1 sends no events and uses the legacy start and wrapper checks below.
      The next heartbeat after a leg session becomes ready reports `legs_ready` by held claim
      and run sequence. Baton sets the running row's `ready_at` once and returns it in ticket
      history and the runs read (§14). Reports for other claims or runs do not write it.
    - `exec(handle, argv, {cwd, timeout_s, stdin, env, onStderr}) → {result, write, kill}` runs
      a command where the session runs and returns at once, while it runs: `result` resolves to
      `{status, stdout, stderr}` when it ends, `status` null when the call did not exit by itself
      (killed, past `timeout_s`, or never started); `write(line)` adds a line to its stdin after
      the `stdin` text, stdin staying open until the call ends (an executor that cannot stream
      stdin may hold the lines, which then never reach the command, and R-BTN-119's stop ends
      the call by `kill()`; a `write` after the end is ignored); `kill()` stops the call's
      processes; `onStderr(line, frame?)` receives each stderr line as it arrives, `frame` the
      line ending when supplied; `env` sets variables over the session's for this call, part of
      what the runner hands the executor (R-BTN-144), filtered as the brief's environment is,
      naming no variable outside the leg environment.
    - `stop(handle, reason)` stops the session. The executor chooses how to stop it;
      R-BTN-145 governs the total time, including the runner's handling before this call.
    - `end(handle) → {status, result}` waits for the session's end. A session that does not exit
      when its agent is done, one a person can join, ends at the result posted on its channel,
      after which the runner calls `stop` (R-BTN-195).
    - `salvage(handle)` returns null.
    - `activity(handle) → {at, name} | null`, optional in APIs 1 and 2, reads the latest activity
      the executor has observed in that session without waiting on the session. `at` is integer
      epoch milliseconds, `name` a short source label; `null` means none observed. `builtin`
      observes output from its own children. This is advice for R-BTN-72, not a health probe.
    - `reattach(saved, onEvent?) → handle | null`, optional, reconnects to a session a runner started
      before it restarted (R-BTN-72). API 2 receives `onEvent` to resume
      reporting `lost` on that allocation; readiness is not reported again.
    - **Recoverable calls (S-BTN-384).** An API 2 executor may separately offer the private
      `recovery` interface with capability `live-replacement` and a list of supported formats.
      The host requires a common format, a complete interface and the independent guard in
      §9.2 before offering replacement. Format 1 binds an opaque, versioned handle to the
      session id; requests and replies bind the session and the guard's generation. Neither
      `reattach` nor a name in `provides` establishes this support; `builtin` is ineligible.
      Refusal leaves the original call supervised without a replacement.
      - `allocate` and `dispatch` record the original request by session id and by call id within
        that session, respectively. Exact replay returns the same allocation or call; conflicting
        replay is refused. `lookup` and `call` recover lost replies by those ids. Null establishes
        absence, not ambiguity. Keep active, kept and cleanup-only handles distinct; a parked or
        cleanup-only handle does not dispatch a new call through the recovery interface.
      - `call` returns running, a retained completion, or an acknowledged tombstone. Retain the
        exact completion independently of the controller until `acknowledge`, sent only after the
        runner commits the result and next phase. Replaying acknowledgement is harmless; a
        tombstone does not permit a second launch. `input` accepts a contiguous sequence per call
        starting at one. Exact duplicates are harmless; gaps and changed duplicates are refused.
      - Preserve the leg channel address or buffer for authenticated reconnection. `next` resumes
        stdout, stderr, channel messages and API 2 loss from a contiguous session cursor, starting
        at zero before the first event. Reattach never emits a second readiness event. Loss is the
        last event and may be observed on a kept session without an active call. Check authenticated
        peer, generation, handle format, session and call identity, event order and bounded lengths
        before accepting input or replies. Format 1 bounds the opaque handle to 4 KiB, input and
        event text to 64 KiB, and each inline result stream to 1 MiB (UTF-8 bytes). Recovery handles,
        control endpoints and credentials are host-private. The contract and disposable test
        executor and supervised CLI activation are covered by disposable fixtures.
        Production hosts must provide isolation, approvals and independent execution custody.
    - `placementHealth() → {ready, freeSlots?}`, optional, reports whether the host can place
      another session before the runner claims. A reported zero free slots also means no
      placement capacity. An API 1 `start` failure for host placement may carry `code: 'HOST_PLACEMENT'`.
    - `authenticationHealth(needs, signal) → boolean`, optional, verifies executor-side request
      authentication without a leg. An executor that reports a pre-leg authentication refusal
      (`start` throws with HTTP `status` 401 or 403, or `exec` reports `result.authStatus`)
      supplies this check for recovery. An idle start does not prove that the rejected request
      now authenticates; without the check, an authentication pause does not clear on its own.
      The pinned factory's host context supplies `withKeyFile(path, request)`: use it at the
      gateway or provider request boundary. It reads the configured file, rereads on 401 or 403,
      and retries the request once. It reports only the status and file, not credential material
      or response bodies. It never retries a session or leg.

    A leg session's handle is keyed by its session id (R-BTN-123), and any other session's by one
    the runner mints, `<kind>-<random>`, recorded only in the runner's log.
    If the successor waits, the runner keeps the finished leg's session for its own hand-off
    and records its handle in the same private state as a running leg's (S-BTN-210). A restart
    on the same live claim reattaches to the kept session without replaying the finished leg.
    An observed loss or an unreachable kept session on restart ends the claim
    `released:cannot-finish:transient`, logging the session id without running its hand-off.
    A drain or release during the wait settles the claim at that boundary, using only the kept
    session for its hand-off, and stops the session. Once the hand-off is over, the runner
    retains a private cleanup handle until stop is confirmed or reattach reports the session
    gone. On restart it uses that handle only for cleanup, even if the claim already ended.
    The runner bounds restart cleanup for each handle, including the lookup and any stop,
    and retains the handle on timeout while continuing to settle other records and replay saved ends.
  - **Placement and setup health (B-336, B-454, B-426).** A host-side lifecycle failure (§9.4), an API 1 placement failure (including a known sandbox placement or
    memory refusal from a legacy executor), or an unavailable placement check, stops new claims.
    Only for API 1 does the runner read the executor's start error, including a structured error's
    string `message`, never session output.
    The runner logs the pause once, declares zero concurrency (R-BTN-4), and probes on backoff
    until the failed checks recover, then declares the value its host last set (R-BTN-375). A fresh `placementHealth` check, when supplied, covers API 2
    failures before placement. For other API 2 host-side lifecycle failures, including placement
    failures without the hook, the runner starts a probe session of the failed kind to `ready`
    and stops it. API 1 placement recovery still requires a start and stop for each refused kind,
    in addition to the capacity check when supplied. Placement and start probes run no repository
    code and pass no leg environment, channel or forge proof.
    Each capacity, start and stop wait has a 30-second bound and ends immediately when the runner
    drains or stops, including on a signal. If a probe start returns a handle after the runner has
    stopped waiting for it, the runner calls `stop` on that handle. Other held claims are not stopped.
  - **Repeated API 1 host checks (B-365).** Two consecutive claim ends for the same host check
    (source execution, wrapper startup, executor start or executor authentication) pause claims
    using the placement backoff and heartbeat above. The pause clears only after the failed
    check passes without a claim. A source execution probe reads through the source at the
    arena's latest posted snapshot in the same R-BTN-144 environment as the claim-time source
    session, without a claim or channel. Claim-time verification stays pinned under R-BTN-74. A
    start probe carries the failed kind's snapshot and fresh scratch paths, and a wrapper probe
    loads only the runner wrapper. Probe starts use only the config repository's scope, with no
    claim proof or leg channel. A failed probe stop is retried on the same handle before another
    allocation or any resumption. Authentication status is diagnostic; 401 and 403 do not split the
    streak for the same check. A claim-time read that reports the ticket absent or at another
    version is still staleness.
  - **What an executor provides.** An executor states `provides`, the capability names it can
    honour; the heartbeat carries them as `executor: {provides}`, at most 64, and Baton stores them
    and matches them by name as it does declared capabilities (R-BTN-174). A name beginning
    `runner:` is refused `invalid-params`, and the runner refuses a bundle stating one. A pinned
    executor that provides an inference need resolves it itself; one that does not is offered no
    leg requiring it.
  - **An executor withdraws what it provides.** When the account behind a name
    it provides cannot serve, the executor signals the runner to stop providing that name, with
    the reason and when it probes next, and signals again to provide it once the account serves;
    `onCapabilityChange(listener)` registers a host listener. After updating `provides`, the
    executor calls it with a heartbeat withdrawal entry (R-BTN-9) or, on recovery, just the
    capability name. The runner re-reads `provides` on each signal, not only at load, and withdraws or declares
    the need as R-BTN-72 says. A leg in flight on the name ends `released:blocked` on that
    capability (R-BTN-126), an end the executor itself makes, since the runner has no check for
    a name its executor provides during a leg.
  - **Operator preflight (B-370).** `baton doctor --role runner` checks the pinned executor and
    the arena's grant without a heartbeat or claim. An executor may supply
    `checkProvides(name, signal)` for an exact name it provides, returning pass, fail or no
    result. Otherwise the CLI may use its authentication or placement probe for the corresponding
    name. A non-executor capability uses its host check (R-BTN-121) when configured. A name with
    no applicable check is `unchecked`. Given `--capabilities`, preflight checks only the granted
    names in that list and those the executor provides, so a runner that will take no agent leg
    need not have an agent. Preflight changes no grants and follows R-BTN-144.
    For `create-pr` the builtin check reads the checkout's `origin` repository through `gh api`
    and tries a dry-run push there; both must succeed. What `gh` says about its stored token
    decides nothing, since a proxy may add the real credential. An `origin` that names no
    repository `gh` can read, or a host `gh` holds no login for, leaves the read `unchecked`. A
    failed `llm-call` names the program tried and whether it was missing, timed out, exited with
    an error or gave another answer, never what it printed. When the operator names a
    `--harness` and the checkout's `agent_command` runs another program, the `runner config` row
    says so, whatever the grant holds.
  - **The source is the runner host's choice**: `runner.json` `executor`, or `baton runner start
    --executor <source>`, never a repository file.
    On a digest mismatch the refusal gives the replacement pin command. It also names the
    commit that produced the pinned digest if the local build checkout recorded it in
    the `baton-executor-builds` Git notes namespace as a note containing the single
    `sha256:<digest>` line.
    - **`builtin`** (the default, no configuration): every call is a detached child of the
      runner in its own process group, as the runner's OS user, stopped by signals to the group;
      the channel is a Unix socket in the runner's state directory, mode 0600; it offers no
      `reattach`. It resolves no inference need: it runs `agent_command` as written, `--model`
      included, so it provides every inference need the legs of the courses it serves require.
      `builtin` keeps nothing apart. A leg can read the runner's state and key
      files, use its ssh-agent, act for any claim its runner holds and write wherever the
      runner's user can, and a process that leaves its group outlives its leg's stop. So under
      `builtin` every separation this spec gives a leg — the fence, the leg environment and
      masking (R-BTN-144), the stop (R-BTN-145), a claim's own checkout — binds only a
      cooperating leg (R-BTN-46). Whether a leg can reach the runner's credentials under any
      other executor is that executor's, never Baton's.
    - **`pinned:<path>@sha256:<digest>`**: a bundle on the host, a directory whose entry point is
      its `executor.mjs`. Its digest is the SHA-256 of its canonical listing: for each regular
      file, ordered by its path relative to the bundle (`/`-separated, compared bytewise), the
      line `<path>`, a NUL byte, the file's SHA-256 in lowercase hex and a newline; a symlink or
      any other non-regular entry refuses the bundle. The runner loads it only when the digest
      matches, else refuses to start, and resolves its imports only inside the bundle and to
      Node's built-ins.
  - **Every call into repository code goes through `exec`**, in a session of the call's kind,
    never in the runner's own process: `leg` (the leg script's `run`, `close` and `handoff`, and
    a course's `legs/<leg>.run.mjs` override, R-BTN-131); `rank` (`rank.mjs`, R-BTN-98);
    `source` (the ticket source's exports, where a runner calls them, R-BTN-74); `sync` (a
    course's `sync.mjs`, where a runner runs the sync); and `install`. The kind is a word in
    `brief`; Baton says nothing about how a session of any kind runs. A call that takes `ctx` is
    an `exec` of the wrapper (R-BTN-133).
  - The claim end when a session cannot start follows the end reasons table (§9.4).
- **R-BTN-123 (a run's session id).** `status: built` A leg run's session id is `<run_id>.r<n>` (R-BTN-63), `n`
  counting the run's context refreshes from 0. Refreshing a leg into a fresh session when its
  context fills is not built ([proposal](../proposals/checks-and-executors.md)), so `n` is 0.
- **R-BTN-113 (a leg run carries its session's link).** `status: built B-459` A heartbeat may carry `session_urls`,
  one link for each claim's running leg, and `advance` or `end` a `session_url` for the leg it
  finishes. A link must be `https`, at most 512 characters, without userinfo, with its host in
  the instance's `session_hosts` (an administrator's setting, default `claude.ai`, §12.7), else
  it is dropped, never a refused call; only the reason, not any part of the supplied address, is
  logged or returned. It is stored on `claim_legs.session_url` (latest wins while running). An
  executor (R-BTN-107) may report the session's link or a runner-hosted leg page that leads to it.
  - **A session link may carry a bearer capability.** The read dispatcher (R-BTN-129) discloses
    it only to authorized owner and administrator dashboard sessions (R-BTN-155) and to the
    runner incarnation whose claim reported it, verified by its key and current runner secret
    (R-BTN-14). A re-key does not inherit links, and a link predating incarnation tracking is
    not disclosed to runner keys unless reported anew.
    Other readers get `session_url: null` and `session_link: true`
    when a link exists (`false` when absent). An `interact` condition uses `url` for the same
    field and also discloses it in its delivery (R-BTN-163).
  - The link never goes into events, ticket history, logs, error messages or the admin state
    export. The dashboard labels it **Open leg page**, validates it by its link rule, and opens
    it with `rel="noreferrer"` and the referrer policy of R-BTN-16.
  - **A run reports its Spotter target.** A heartbeat may carry, beside the links,
    `session_joins: [{claim_id, mux, aud}]`: the target of a leg served by Spotter, the leg's ACP
    multiplexer, its `mux` Spotter's `mux_id` (at most 128 of `[A-Za-z0-9._-]`) and its `aud` the
    run's nonce (64 lowercase hex). A malformed target is dropped and named in
    `session_join_dropped`, never a refused call; a valid one on one of the reporter's own claims
    is stored on `claim_legs.session_mux` and `session_aud` (latest wins while running). The
    target is a pointer (R-BTN-33), and a claim: a lying runner gets joins its own Spotter
    accepts, for its own run.
  - **A person opens the session with a join, which names them.** `leg.join`
    (`POST /v1/ui/claims/{claim}/join`, a dashboard session's alone) mints a join for the
    claim's running leg, which a caller may mint only if the link above is disclosed to them. A
    join is a compact JWS in Spotter's format: the header is exactly `{"alg":"EdDSA","kid":…}`;
    the claims, serialized with their keys sorted, are `sub` (the session's person,
    `admin:<key fingerprint>` for an administrator's, at most 256 bytes), `mux` and `aud` as
    reported, `mode` (`view` on a leg its course declares `autonomous`, R-BTN-195, else
    `steer`), `iat` from Baton's clock (R-BTN-32), `exp` (`iat` plus 600) and `jti` (128 random
    bits in hex). The answer is `{ok, url, join, mode, expires_at}`. A claim with no running leg
    the caller may read is `not-found`, a leg that reported no target `conflict`, and an instance
    with no signing key `unavailable`.
  - **The signing keys** are the secret `BATON_LEG_JOIN_KEYS` (§2): a JSON array of one or two
    Ed25519 private JWKs `{kty: "OKP", crv: "Ed25519", kid, d, x}`, the first signing and a second
    still served through a rotation. A malformed value is `unavailable` and never quoted.
    `GET /v1/leg-join/keys`, with no credential, serves their public halves as
    `{keys: [{kid, x}]}`; a runner host copies them into Spotter's `join_keys`, and Spotter
    verifies a join locally, never calling Baton.
  - **A join is a bearer capability for ten minutes and one connection** (Spotter spends its
    `jti`). It goes nowhere the link may not, and Baton keeps no part of it, only R-BTN-195's
    record. A read that discloses a running leg's link to a dashboard session carries
    `session_join: true` when the leg reported a target (`false` to every other reader). Open leg
    page then mints a join on a click and opens the link with the join in its fragment,
    `#spotter-join=<jws>` (after an `&` when the link has a fragment), which no server or
    referrer sees; a leg with no target, or a refused mint, opens the link alone.
- **R-BTN-374 (a join request: a person asks for an operator leg to be run for them to join).** `status: specified B-332`
  A **join request** asks that a runner run a ticket's queued operator leg (R-BTN-121) with the
  person who asked joining its session.
  - **Who asks.** `leg.request` is an owner's or administrator's dashboard session's that acts as
    `human` (R-BTN-185), and no other caller's: the request leads only to a join, which is a
    dashboard session's alone, as `leg.join` is (R-BTN-113), the mechanical reason R-BTN-186
    asks for. `leg.request.withdraw` is the requester's or an owner's.
  - **What it may name.** The ticket's queued leg, when it is an operator leg (else
    `invalid-params`) and passes every gate that does not depend on which runner claims: all of
    §6.6's but rules 4, 7, 9, 11, `chain` and `isolation`; else it is refused with that gate's
    refusal. A ticket has at most one live request, `open`, `claimed` or `served` (`conflict`,
    naming it).
  - **Its life.** A request is `open` until a runner's claim names it (`claimed`), the run reports
    its session link (`served`), the requester or an owner withdraws it (`withdrawn`), or an hour
    passes with no claim (`expired`), read from Baton's clock (R-BTN-32). It is `ended` when its
    claim ends, and, while open, when its ticket closes, is claimed without naming
    it, or its queued leg changes or stops being an operator leg. Only filter fields are kept
    (R-BTN-33).
  - **Advice while it is open.** The leg takes the join-request place in §6.6's default order and
    in R-BTN-61's merge, `launch-candidates` marks it (R-BTN-201), and a recommendation and a
    claim answer name it in `join_request`. None of this is a gate (R-BTN-45).
  - **The claim that serves it.** A runner serves the request by naming it in its claim
    (`join_request`), which it does only when it can run a session a person can join; a claim
    naming a request that is not open, or is for another ticket or leg, is refused `not-open`. For that
    claim's run of the requested leg alone the request stands for the runner's declaration of
    `human-operator` (R-BTN-121), which its grant must still admit (R-BTN-58); an
    advance into any other leg meets rule 4 without it. The runner raises `interact`
    (R-BTN-195) as soon as its run reports a session link. A run that ends without reporting one
    ends the request with it, and its end counts as any end does (R-BTN-122).
  - **The request's page.** `leg.request` answers the request's id and the address of its page
    at once. Its read gives the request's state and its claim's, and to the requester's dashboard
    session the claim's `session_link` and `session_join` as R-BTN-113 discloses them to that
    session, so Open leg page appears there once the run has reported its link or
    target.
- **R-BTN-201 (a launcher starts sessions; Baton reserves nothing for them).** `status: partly B-332` A **launcher** is
  a process outside Baton, run by the deployment, that starts runner sessions when there is work
  for them. Baton records no launch and reserves nothing for one: a started session claims as
  any runner does. A session whose lease lapses is fenced (R-BTN-6) and reaped (§9.5), so a
  launcher needs no way to stop one. The read a launcher would use, `GET
  /v1/runner/launch-candidates`, which marks a leg an open join request names (R-BTN-374), and a
  claim's hint naming the ticket a session was started for, are not built; the design is in
  [the proposal page](../proposals/checks-and-executors.md).
- **R-BTN-202 (a runner's local queue; local orders while Baton is unreachable).** `status: built B-248` A runner keeps a
  local work queue for its config repository checkout, on its host and outside every leg session,
  so no leg can write it. It holds the **orders** the host's user gives with `baton queue add <repository>:<id>[@leg]` (`baton queue list`,
  `baton queue remove`). Baton is **unreachable** when a call does not reach it or it answers 5xx.
  - **While Baton answers, an order is a claim attempt.** The runner claims its oldest order
     by name before an unnamed claim (R-BTN-72), through every gate. A refusal of the ticket
     drops the order. `runner-backing-off` (R-BTN-122) is about the key, so the order or saved
     offline result stays queued for another try.
  - **While Baton is unreachable every order waits**, even one naming a leg. Only a
    successful claim allocates a slot (R-BTN-79). The optional `@leg` is displayed in
    the local list; the claim selects the leg. Upgrade all runners before relying on
    limits; earlier clients could start offline.
  - **Results saved by earlier runners** are reported through a claim. When Baton answers again the
    runner claims the ticket. When the claim's queued leg is the one run offline, from the same
    station, the first `advance` starts it and the runner finishes it from the kept result
    without running it again; the call that finishes it carries `local_order: {by, ran_at}`,
    recorded on its event and deciding nothing, and the course goes on. A claim offered another
     leg runs that leg and reports nothing of the offline one; a refusal of the ticket drops
     the kept result. Whatever the offline leg pushed stays in git.

- **R-BTN-375 (a running runner's concurrency changes live).** `status: partly B-582` A
  CLI runner's host changes the runner's `concurrency` (R-BTN-4) while it runs, with no restart:
  `baton runner concurrency <n> [--session <name>]` sets it, within R-BTN-4's range, and
  without `<n>` prints it. An interactive runner's sidecar offers no such change.
  - **The channel is a local socket.** The runner serves a Unix socket beside its state file
    (§8.1), `~/.cache/immediately-run/baton/<session>.sock`, mode `0600`, and only while that
    directory is owned by the runner's OS user and neither group- nor world-accessible, and no
    directory above it is writable by a user other than that one or root. Who can use it is
    §12.8's. When that does not hold, or the path is
    longer than the platform allows, the runner serves no socket, logs why once and runs on.
  - **One request, one answer.** The socket serves one connection at a time. A connection
    carries one JSON line of at most 1 KB, `{"v": 1, "get": "concurrency"}` or `{"v": 1,
    "set": {"concurrency": <n>}}`; the runner answers one JSON line and closes it, and closes
    within 5 seconds a connection that has sent no complete line. Any other request, version or
    value is answered with an error and changes nothing.
  - **Finding the runner.** At start the runner removes a socket file of its session that no
    process answers; one that answers belongs to another process of the session, and the runner
    serves no socket and logs so. At exit it removes its own. The command finds the runner by
    `--session`, which may be omitted while one socket in the directory answers. It exits 0
    with the answer; 1, changing nothing, when several answer (listing their sessions) or none
    does; and 2 for a malformed value.
  - **Baton learns it from the heartbeat.** On a change the runner heartbeats at once with the
    new value (§8.1), at most once in 10 seconds, a later change riding the next beat, and
    R-BTN-4 applies to it as to any declared concurrency, a lowered one included. Raised, the
    runner claims as R-BTN-72 says.
  - **A pause keeps the set value.** While the runner declares zero for a placement or host
    check pause (R-BTN-107), a change sets the value it declares when the pause clears, and the
    answer says the runner is paused.
  - **It lasts until the runner exits.** Each start declares the start command's
    `--concurrency`, or R-BTN-4's default. `runner concurrency` writes no file a later start
    reads; the command's answer says the value lasts until the runner exits and names the start
    value.
  - **The runner says what bounds it.** It logs one line at start, at each change of its
    concurrency and when its key's ceiling changes, with the key's ceiling and claims from the
    last heartbeat answer's `key` (§8.1): `concurrency 1; key ceiling 32, key holds 4`. The
    socket's answer carries the same: the value set, the value declared, and the key's ceiling
    and claims.

### 8.4 Where and how a leg runs

- **R-BTN-143 (a runner runs only code the default branch holds).** `status: partly B-46 B-57` Before reading any file at
  the recorded `snapshot_sha`, `baton leg replay` checks `git merge-base --is-ancestor <snapshot_sha>
  refs/baton/<repository>/default`, its own ref of the **registered** default branch Baton
  names, not a branch selected by the checkout. On failure it makes one bounded fetch
  into that ref and checks again. A second failure refuses replay. `--against <sha>` may select
  another commit to run; the check is on the recorded sha.
  - The runner checks no second ancestry: Baton's record of the head is trusted (§12.8).
  - Before reading any file at a claim's snapshot, `baton runner start` makes the same check against the registered default
    branch from the config repository's remote. On a second failure it reads nothing there and ends
    `released:off-branch` (§9.4).
  - **Not built:** the `baton.off-branch` condition ([B-46](../../tickets/B-46.mdx)) and the
    off-branch sync want ([B-57](../../tickets/B-57.mdx), R-BTN-94).
- **R-BTN-133 (repository code runs through the wrapper).** `status: partly B-42 B-353` R-BTN-143 governs snapshot reads. No repository
  code loads in the runner's process.
  - **The wrapper** `legProcess.mjs`, the CLI's own, built as one file that needs nothing beside
    it, which the executor makes available where its sessions run, runs every call into a script — `run`, `close`, `handoff`, a ticket
    source's exports (R-BTN-74), R-BTN-134's `tickets`, `stations`, `rank`, and a selector's
    `select` (R-BTN-205) — as `node
    legProcess.mjs <call> <script>`, `<call>` naming the export it calls, by the executor's
    `exec` (R-BTN-107). It reads `ctx` as JSON from the first line of stdin (under `run`, each
    later line is an abort reason for `ctx.signal`) and writes `{ok, result | ref | url, error?,
    aborted?}` as JSON on the last line of stdout. Its cwd is `ctx.checkout`. `close` and
    `handoff` are bounded at 2 minutes each, then killed as a failure.
  - **The `runner` capability type** (built in, beside `human-operator`, R-BTN-121):
    `runner:<feature>`, declared only by a runner from its own code and counted as granted to
    every runner key. A course may not declare a type named `runner` or `human-operator`. Baton
    refuses a claim or `advance` by a runner not declaring a required `runner:` capability (rule
    4) and omits such legs from its recommendations.
  - **Protocol manifest.** The runner's code names its leg messages as versioned entries:
    standard schemas, result fields, channel requests and runner-built context fields. Each entry
    has a schema and names the baseline or the manifest version that introduced it; each context
    entry names the start paths that can build it, and whether its producer is conditional.
    A reply passed through whole is not a runner message.
    A changed message needs a new entry. For a non-baseline entry the capability is
    `runner:<kind>:<name>.<version>`, where kind is `std`, `result`, `channel` or `ctx`, and
    underscores and nested context separators become hyphens. The runner declares all of its
    non-baseline entries from the manifest it was built with, never from a course file or pin.
  - **Protocol stamp.** A stamped script has `// baton-protocol:` on its first line, followed by
    its space-separated entry ids. Standard bundles stamp the entries listed for their leg by
    the runtime's accessor table; R-BTN-82 checks the corresponding course needs. A `?` prefix on a
    context entry marks a read with a fallback if the path does not build it. It still requires
    the runner to know the entry and contributes the same capability. The runner checks the stamp
    as text before it starts a leg. An unknown entry or a required context entry unavailable on
    that start path ends a claim as in §9.4 before its first advance; when finishing another
    leg, the runner suspends with that work recorded before starting the incompatible continuation.
    An offline order (R-BTN-202) stays queued, and a replay refuses the stamped leg. No stamp
    means no pre-start check. For `select`, `rank` and station scripts, an entry the reader lacks
    is reported by name and treated like a script load failure. The leg's stamp covers its
    `close` and `handoff`.
  - **Leg trees** — a verified, read-only checkout of the claim's commit that a leg's scripts
    and their installed dependencies load from, gated by `runner:leg-trees` — with scripts in
    TypeScript and the leg module `@immediately-run/baton/leg`, are not built
    ([proposal](../proposals/checks-and-executors.md)).
- **R-BTN-144 (a leg's environment, and the one list of what is masked).** `status: partly B-46 B-504 B-531`
  - **The runner's own credentials.** The reference runner captures `BATON_KEY`,
    `BATON_KEY_FILE` and `BATON_TOKEN` for its own requests and removes them from its environment
    before starting children. Neither leg sessions nor host checks inherit them. Removing a key
    file's path from the environment does not prevent a leg from reading it if its executor
    permits it. The runner removes its
    `BATON_<FORGE>_API_URL`, `BATON_<FORGE>_TOKEN_FILE` and `BATON_<FORGE>_GIT_URL` (R-BTN-369),
    and `BATON_TRUSTED_PUSH_URL` (R-BTN-182), from what it hands every executor. The executor
    supplies the session's forge routes under R-BTN-107.
  - **What a leg's environment holds.** The runner inherits host variables, including git,
    forge and model-provider credentials and `SSH_AUTH_SOCK`, and sets these leg values:

    | Variable | Value |
    |---|---|
    | `BATON_PARENT` | the CLI runner's runner id |
    | `BATON_STATE` | path of the runner's filtered JSON hook view |
    | `BATON_SOCKET` | the address of the leg's channel (R-BTN-106) |
    | `BATON_RUN_ID` | the run's `run_id` (R-BTN-63) |
    | `BATON_SESSION_ID` | the run's session id (R-BTN-123) |
    | `BATON_AGENT_COMMAND` | command from `--harness`, a fallback when snapshot settings name no agent command |
    | `BATON_VERBOSE` | `1` when the runner is verbose |
    | `BATON_DEFAULT_BRANCH` | the claim's default branch, when supplied |

    A leg treats the hook view as read-only. For a named CLI installation the view is an
    atomically published allowlist of runner and claim identifiers and lease fields, not private
    state. Readers still apply R-BTN-26. Mode `0600` does not isolate the private store from a
    same-user leg with filesystem access; output masking does not limit file access.

    This is the environment the runner hands its executor (R-BTN-107). Under `builtin` it reaches
    the leg with the routing described in R-BTN-107. An executor that keeps §12.8's duty passes the leg none of the runner's
    credentials but the `credential:` values listed, which the owner chose to hand that leg: in
    place of the kept ones it gives the leg credentials confined to the claim's
    `scope` and `branches` that end with the leg. A trusted leg requires no `credential:`
    capability (R-BTN-182), so no `credential:` row ever carries a trusted runner's credential;
    under `builtin` the kept row can, and does, which is one reason Baton promises nothing there.
    **Not built:** `BATON_ACTIVITY` for child activities (R3-1214, §9.9), `BATON_RESUME` for a
    path to earlier claimants' text, and scoping `credential:<NAME>` variables to the leg's
    `requires` ([B-46](../../tickets/B-46.mdx)). The latter includes refusing course declarations
    of reserved environment names.
  - **Masking.** The runner replaces matches with `***`. Classes 1, 2 and 5–7 and the forge token
    file in class 4 are built; class 7 can cover values from other classes when their environment
    names match.
    1. the runner secret (the claim nonce is public and authenticates nothing);
    2. the runner's Baton credentials (`BATON_KEY`, the contents of the file `BATON_KEY_FILE`
       names, `BATON_TOKEN`, an API key);
    3. the value of every declared `credential:<NAME>` variable, given to the leg or not — not built ([B-46](../../tickets/B-46.mdx));
    4. the git and forge tokens the runner holds. The content of the file `BATON_<FORGE>_TOKEN_FILE`
       names (R-BTN-369) is read afresh when the runner loads masking values. Dedicated masking of
       other git and forge tokens is not built ([B-131](../../tickets/B-131.mdx));
    5. by pattern, every bearer prefix Baton issues or reserves — `brt_`, `bak_`, `bmcp_`, `bps_` and `bds_`
       (§12.1), and `bor_` (`BATON_MCP_OAUTH_SPEC` §12), and the retired `bmo_` and `bmr_` until
       B-73 — followed by `[A-Za-z0-9_-]*`;
    6. by pattern, every `-----BEGIN … PRIVATE KEY-----` … `-----END … -----` block, replaced
       whole: after a `BEGIN` line output is held until the `END` line or 16 KB, then the whole
       held run is masked;
    7. by name, the value of every variable of the leg's environment whose name ends `_KEY`,
       `_TOKEN`, `_SECRET`, `_PASSWORD` or `_PAT`, or is `PGPASSWORD`, each compared exactly as
       the environment spells it, and of every variable `runner.json` `mask_env` names. The mask
       set is computed at leg start from the runner values in classes 1–2 and the environment
       the leg is given for class 7.

    Masking runs on the byte stream, holding back the longest literal's length minus one byte.
    A class 7 value under 8 bytes is not masked (logged once). A credential under a name class 7
    does not match is masked only once `mask_env` names it. An archiver running under a runner
    (`BATON_PARENT` set) masks classes 5, 6 and 7 in transcripts before pushing (R-BTN-20),
    computing class 7 from its own environment.
  - **Replay** (R-BTN-84) builds its environment from an allowlist: `PATH`, `LANG`, `TZ`,
    `TERM`, an isolated `HOME`, the read-only clone credential `runner.json`
    `replay_clone_credential` if configured, and names in `runner.json` `replay_env` or `--env`.
    `builtin` uses only explicitly allowlisted R-BTN-369 routes as its session route source
    during replay. `BATON_TRUSTED_PUSH_URL` is never allowlisted.
- **R-BTN-145 (every process a leg starts is stopped with it).** `status: partly B-184 B-9` Every process the leg started
  must be gone within 30 s of the runner receiving a stop or release or detecting a lost lease,
  or of the runner exiting or the leg call ending (its `result` resolving). This is an end-to-end bound, including
  any grace period and executor cleanup (R-BTN-107). The `builtin` executor kills the call's
  process group on exit or when asked to stop. **Not built:** enforcement of the end-to-end
  bound for release and for processes outside the call's group (B-184, B-9).
- **R-BTN-119 (stopping a running leg).** `status: partly B-9` Baton kills nothing; it asks the runner.
  - A `release` reaches the runner on a heartbeat. It sends one abort line to the running leg
    call, if attached, and gives the leg a safe point to stop. The reference runner starts its
    30-second grace timer when a poll sees the pending abort, not at receipt of the release.
    If the leg is still running when the timer expires, the runner kills the active call, if
    any, and awaits the executor's `stop` (R-BTN-107). The timer does not bound the preceding
    poll delay or the subsequent cleanup, so it does not enforce R-BTN-145's deadline.
    There is no separate signal ladder for `requested`, `owner-stop` or `floor`.
  - If Baton has already ended the claim, the lost-claim path stops the leg without a hand-off
    (R-BTN-6). Otherwise the runner settles the release (§9.4).
  - The owner or administrator requests Stop with `baton leg stop` (R-BTN-127) or from the dashboard.
    Stop alone neither sets a hold nor withdraws the ticket.

### 8.5 A running leg's output

- **R-BTN-128 (a leg run's output).** `status: built B-22 B-23` A leg's output is masked (R-BTN-144) before it leaves the
  runner, and goes to the runner's own log. `claim_legs.leg_log_dir` is null on every run:
  writing a run's output to an owners' log location, and `baton leg log`, which reads it there,
  are not built ([proposal](../proposals/checks-and-executors.md)).
