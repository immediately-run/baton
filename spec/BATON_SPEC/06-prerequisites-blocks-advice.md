---
title: "6. Prerequisites, blocks and advice"
description: "A leg starts when its prerequisites hold."
---
## 6. Prerequisites, blocks and advice

A leg starts when its prerequisites hold. Baton stores each unmet one as a block, answers "why
not" from that index, gates claims on the blocks safety needs, and advises on the rest.

Not built, each a design its rule below still states:

- R-BTN-75: the `retry` kind and the `found` and `provisional` columns of
  `ticket_blocks`. A backoff is a stored `retry_after`, which rule 10 reads.
- R-BTN-126: the `ticket` blocked end, `LegError`'s prerequisite option and `baton leg release
  --blocked`. A `released:blocked` end names a `capability` and nothing else.
- §6.6: rule 13, the `trusted` rule and the `wip-bound` flag.

### 6.1 Prerequisites

- **R-BTN-120 / R-BTN-132 (a leg's prerequisites, one way in for each kind).** `status: partly B-10 B-352` `status: partly B-41` A leg can start
  when every prerequisite holds. This is the one list of prerequisite and block kinds:

  | Kind | Declared by | Holds when | Block `ref` | `why` when unmet |
  |---|---|---|---|---|
  | station | the leg's `from` (R-BTN-69) | the ticket is at one of them | no block: only legs leaving the ticket's station are offered | `not-at`, with where the ticket is |
  | `ticket` | the leg's `requires.tickets`; the ticket's posted `depends_at` | the selected tickets are where the entry says | `<ticket>@at:<station>,…`, `@reached:…`, `@done`, `@withdrawn` or `@closed` | `not-at`, `not-reached`, `not-done`, `not-closed` (with where the other ticket is), `withdrawn`, `no-parent`, `unknown-ticket` |
  | `need` | the ticket source posts `outside_needs` (R-BTN-74), or the running leg suspends with `needs` | the sync observed the exact release, or an admitted writer acknowledged the person need | one-based index, kind and text | the unmet need text |
  | `capability` | the leg's `requires.capabilities`; the ticket's posted `requires` clause (every leg); a `run` verdict's `requires` (that run, R-BTN-174) | the runner declares each and is granted it (rule 4, R-BTN-174) | the capability | `no-live-runner`; with `runner=me`, `not-declared` or `not-granted`; `full`, with the claims holding the seats where the asker may see them (R-BTN-178) |
  | `retry` | the leg's `retry` policy (R-BTN-122) | `retry_after` has passed | the leg; `until` = `retry_after` | `backing-off`, with `until` and `attempt: <n> of <max>` |
  | time | `not_before` (R-BTN-89) | Baton's clock passes it | no block: a stored `waiting` state | `time`, with `not_before`, under `other` |
  | `attestation` | `requires.attestations` | R-BTN-181 | type and requirement ordinal | R-BTN-181 |
  | `condition` | core, raising `baton.no-progress` or `baton.dependency` on the whole ticket (R-BTN-163) | an owner resolved it, its cause ended, or another leg is queued than the one it says has no runs left | the condition's id | the condition's type, with its restarts |

  ```json
  "deploy": { "from": ["approved"], "to": "deployed",
    "requires": {
      "tickets":      [{ "select": "parent", "reached": ["planned"] }],
      "capabilities": ["deployer", "db:orders:rw"] } }
  ```

  - **Ticket entries.** `select` is `parent` (optional `course`, else the leg's own) or
    `posted` (the ticket's posted `depends_at: [{ticket, at | reached | done, leg?}]`; `leg`
    binds one leg of this ticket, absent every leg); the validator refuses any other `select`.
    Each entry has exactly one of `at: [<station>…]` (a selected ticket is at one now), `reached:
    [<station>…]` (its path contains one), `"done": true` (closed `done` at any end station, kept
    as `closed_tickets.final_station` and `final_path`), `"withdrawn": true` or `"closed": true`
    (closed either way). A withdrawn ticket meets only `withdrawn` and `closed`;
    `"skip_withdrawn": true` drops it from the selection instead. An empty selection holds only
    with `"allow_empty": true`. Entries select tickets of the same arena (R-BTN-86); a
    posted `depends_at` entry may name another arena's ticket by its qualified id (§3.1),
    resolved against that arena's board under §3.1's visibility and consent rule. Baton
    evaluates entries from the stations and paths it stores. `baton course test` checks that each
    named station exists in the selectable course.
  - **The ticket source posts its dependency predicates.** It may omit satisfied dependencies
    subject to the sync acceptance checks in §4.4. Baton keeps no second dependency store.
    The default markdown source translates `depends_on: [<id>]` to
    `{ticket: <id>, done: true, leg: <start_leg>}` and `waits_for: [<id>]` to
    `{ticket: <id>, done: true}`. Either list posts qualified ids as written, resolved by the
    sync's dependencies read (§4.4). A new `waits_for` on an accepted post gates the next leg,
    not a leg already running. `parent` is a link, never a block.
  - **Outside needs.** A ticket posts at most 32 ordered entries, each with `kind` and nonempty
    plain `text` limited to the person-need bound in R-BTN-33 for either kind. For a `release`
    the text is `<source>:<name>@<version>`: `npm` with a package and exact version,
    `go` with a module path and exact `v`-prefixed version, or `repo` with an arena id and
    exact release tag. The legacy `<package>@<version>` means `npm`. Unknown sources, ranges
    and overlong text are refused. A release entry carries a boolean `met`; what confirms it
    is R-BTN-74. A `person` entry cannot post `met`.
    `baton owner need met <repository> <ticket> <index> [--] <text>` acknowledges a current `person`
    entry by its one-based index and exact text. Use `--` before the single text argument to
    pass flag-shaped text literally. If that index no longer names a person need
    with that text, Baton refuses `conflict`. The command uses the policy's writer admission for
    a direct person's answer (R-BTN-181, R-BTN-188); it logs the act and refreshes the block
    immediately. An accepted post which removes, moves or
    changes the entry clears the acknowledgement; a repeated identical post does not.
  - **A leg posting outside needs (S-BTN-72).** A suspension in place that requeues the running
    leg can carry a nonempty `needs: [{kind, text}]` on its result and end, with the same list and
    text bounds but no `met` or arrival evidence. Baton appends new needs unmet to that ticket
    only, leaves existing entries and acknowledgements in place, and refuses an end that adds
    none or would exceed the list bound. The end writes the needs and whole-ticket blocks
    together, with no closing marker, completion outputs, sync confirmation or attempt spent.
    The active claim supplies the position and completed path even if the board has not caught
    up. The ticket read shows
    each need and the leg and run that posted it. A later authoritative sync carrying the
    ticket's explicit `outside_needs` (an empty list included) replaces the effective list;
    omission does not replace a list with leg-posted entries. A leg-posted person need raises
    the notice in R-BTN-163. The observation gives the sync the outstanding leg releases
    (`leg_releases`). The sync uses the same exact-version registry lookup and posts the ones
    it finds (`met_leg_releases`); Baton verifies registered arena releases itself, as it does
    for source entries (R-BTN-74). An accepted ticket read applies the resulting facts only to
    retained leg-posted releases, not to source entries or person needs.
  - **Unmeetable entries fail closed.** A `parent` entry with no parent, a `posted` id Baton
    has not seen, or an entry a withdrawn ticket leaves unmet keeps its block and raises
    `baton.prerequisite-unmet`. When an accepted snapshot's ticket prerequisites form a cycle
    (selected tickets as edges), Baton keeps every block and raises `baton.prerequisite-cycle`
    naming the tickets.
  - **Capabilities** are stored expanded through R-BTN-121's `capability_roles`; no role name is
    stored. `human-operator` is an ordinary capability in `ticket_requires`, which a runner
    declares and a grant admits, or a session claim meets, counted where R-BTN-121 counts it
    (R-BTN-372); a source translates its own word for it into the clause. The ticket's clause and a leg's `requires.capabilities` join for that leg.
  - **`waiting_on`** names only a wait no kind covers: the failing `check` ids of a `wait`
    verdict (R-BTN-205) — an author's push, CI's `short_waits`, a forge effect — shown under
    `other`. A verdict naming `dependencies`, `children`, `owner` or `policy` as a check is a
    failed selection. Baton stores a verdict's label prefixed `course:` and reserves `time`, `not-before-invalid`, `input-missing`, `input-version`,
    `course-changed`, and `policy` for an unmet required bar (R-BTN-67).
  - **Why a leg cannot start.** `GET
    /v1/repositories/{repository}/tickets/{ticket}/prerequisites[?leg=<leg>][&runner=me]`
    (default the queued leg) and `baton leg why <ticket> [<leg>]` return `{leg, ready,
    prerequisites: [{kind, ref, met, why, since?, until?, url?, found?}]}`, every prerequisite
    met or not, with `why` as the table gives it and what R-BTN-75 lists as `other`. It reads the
    blocks index, never the board. A runner key granted on the arena, its owners and a
    dashboard session may ask; the dashboard's **Ready** (§11) shows it for a ticket no runner is
    eligible for.
    `baton leg why --runner-state FILE` uses the session secret from that runner's private
    state file and asks as `runner=me`; without the option the command keeps the fleet view.

### 6.2 Blocks

- **R-BTN-75 (blocks are stored, not recomputed).** `status: partly B-352 B-582` A block is one unmet prerequisite, a row of
  `ticket_blocks` (arena, ticket, leg or `''` for the whole ticket, `kind`, `ref`, `since`,
  `until`, `found`, `provisional`, `binds`) written in the transaction that causes it, so asking
  reads one arena-scoped index. The kinds and their `ref` are R-BTN-120's table.
  - **Where a row sits.** On its leg; on the whole ticket for a `depends_at` entry without `leg`
    and for the ticket's `requires` clause, outside needs and a `condition` (R-BTN-163).
  - **What a row refuses.** Every row refuses a claim and an advance into its leg, and a
    whole-ticket row every leg (rule 1), with two differences: a `capability` row refuses only
    each runner lacking the capability (rule 4); a `retry` row refuses as `backing-off` (rule
    10).
  - **When rows are written.** A `ticket` row is rewritten when a referenced ticket's station or
    path, or an entry's selection, changes (index `ticket_dependents`); a `capability` row when
    the fleet count crosses zero (below); a `retry` row by a failed attempt (R-BTN-122); a `condition` row when its condition is raised, and
    deleted when it closes.
  - **Claimed and blocked.** A ticket is **claimed** while it has an active claim, a completed claim
    not yet confirmed, or a fence-pending reap (rule 3's claim checks; R-BTN-79 uses the same
    definition). It is **blocked** when not claimed and it has a whole-ticket row or a row on its
    queued leg (R-BTN-83); rows on other legs do not block, and a ticket with no queued leg is
    not blocked. Baton evaluates this once per transaction, after the last row change, into `tickets.blocked_since`.
  - **Provisional rows.** A `ticket` row written by a `blocked` end carries `provisional` = the
    commit that wrote its fact to git. It refuses a claim and an advance into its leg and keeps
    the leg out of recommendations, but does not count toward `blocked_since`. The first accepted
    snapshot whose head contains the commit (the observation response's `provisional`, §4.3)
    replaces it with what it shows; a row not so confirmed within 1 hour, or not shown, is
    dropped and logged `prerequisite-unconfirmed`.
  - **Not blocks.** `other` lists what else keeps a ticket from being offered: a hold (§6.8)
    with its `hold_reason`, a `wait` verdict (its `waiting_on` labels or its time), awaiting
    selection (R-BTN-205), a queued person leg with its
    question (R-BTN-116), owner bars on every live runner's tags (R-BTN-67), an unconfirmed end
    (R-BTN-10). Core's `baton.retries`, `baton.contract` and
    `baton.stalled` (R-BTN-163) write no row: a hold or the verdict's wait already keeps the ticket.
  - **Capability rows follow a count.** `fleet_capabilities` counts, per (arena,
    capability), the live runners that declare and are granted it (R-BTN-174); a `runner:`
    capability needs the declaration only (R-BTN-133). On a course with operator legs,
    `human-operator` has no row: it counts only there (R-BTN-121), where a session claim or a
    join request may meet it (R-BTN-372, R-BTN-374), so no count of runners blocks it. Rows are rewritten only when a count
    crosses zero, for the tickets requiring the capability; a snapshot writing a ticket's
    `ticket_requires` writes its rows in the same transaction. One runner's answer is rule 4,
    computed on the spot. After a capability block has stood for 24 hours, the alarm raises
    one arena `baton.capability-missing` naming the capability. It closes when no aged block
    for that capability remains. A protocol capability block (R-BTN-133) explains the missing
    message by its canonical id when known, or identifies an unknown protocol capability by its
    exact ref. It names the arena's visible live runners that do not declare it and their
    reported client builds (R-BTN-197), or saying when a build was not reported. It tells a
    runner operator to upgrade a listed runner, or to bring a supporting runner online if none
    is listed. Queue health (R-BTN-79) and open `baton.capability-missing` notices carry that same
    explanation at read time, without waiting for another alarm.
    The explanation changes neither the stored block nor the gate.
  - **`found`.** A row a `blocked` end writes is `during-run`; every other row, including one
    present at the claim's start, is `before-start`.
  - Rows and the messages they cause count against the write budget (§2).

- **R-BTN-77 (blocked and unblocked are events; unblocking wakes work).** `status: partly B-26 B-49 B-559`
  - Setting `blocked_since` logs `blocked`; clearing it other than by a claim starting logs
    `unblocked` `{ticket, cleared: [{kind, ref}]}`, the rows whose removal cleared it, in the
    same transaction. A claim's end is never an unblocking; an end leaving the ticket blocked
    (a backoff it starts, a dependency found while claimed) logs `blocked`, which wakes no one.
    Every `unblocked` follows a `blocked`.
  - **On `unblocked`** Baton queues, for each live idle runner granted on the arena that the
    ticket would now pass the gates for, one `unblocked` message (§6.9), updated in place while
    pending, at most 20 tickets (oldest dropped), expired by the alarm when the runner stops
    being live; an idle `baton runner start` then attempts a claim (R-BTN-72). Baton records a
    sync want (R-BTN-94). For external execution (R-BTN-12), record the event without
    waking a runner, requesting a sync or queuing a dispatch. On takeover remove this
    ticket from pending wakes and dispatches, preserving other tickets and idle alerts.
    A wake already delivered grants no right to claim.
  - **The unblocked trigger** goes with workflow dispatch (B-559). Built today, Baton also
    dispatches the arena's `unblocked_trigger` (R-BTN-94) when set, with one input
    `tickets`, a JSON array of `{ticket, cleared}`: one dispatch per 30 seconds per arena
    plus a trailing one, at most 100 entries then `{truncated: n}`. Every id and `ref` in it has
    passed §12.3's untrusted-text rules.

- **R-BTN-126 (a prerequisite that fails during a leg blocks that leg's edge).** `status: partly B-21` The ticket stays
  at the station the leg leaves; no station is added.
  - **The end.** The runner pushes the work so far, `handoff` writes the hand-off (R-BTN-44), and
    the claim ends **`released:blocked`** with `prerequisite: {kind, ref}`. In that transaction:
    - `capability` — `ref` a capability the runner declared and says it lost (R-BTN-174), an
      account that cannot serve included (R-BTN-72). This is the runner's own statement, which Baton
      never checks. Baton removes it from the runner's declared set and updates `fleet_capabilities`, so rule 4 refuses this runner at
      once. The runner declares it again once its check passes (R-BTN-121), or, for a name its
      executor `provides`, once the executor states it again (R-BTN-107).
    - `ticket` (`ref` in R-BTN-120's form, same arena) — the leg writes the `depends_at`
      entry to git first and the end carries `commit`; Baton writes a provisional row
      (R-BTN-75).
  - **Invalid.** A bad kind or `ref`, a capability the `capability` bullet does not admit, or a
    `ticket` end without `commit`: Baton records `released:cannot-finish:transient` (a failed
    attempt) in the same transaction and answers `invalid-prerequisite`. The runner makes the
    same checks first.
  - **Not failed.** A valid `blocked` end is not a failed attempt, not a run for `max_runs`
    (R-BTN-69), and starts no backoff.
  - **Re-offer.** A capability end for a capability reported withdrawn on the heartbeat, with
    no arrival, completion evidence or spawned tickets, does not set an `end_observation` wait;
    another runner may take the leg on the same snapshot.
  - **How a leg says so.** A script throws `LegError(type, message, {prerequisite, instance?,
    commit?})`; a session sends `baton leg release --blocked --kind <kind> --ref <ref>
    [--instance <i>] [--commit <sha>]` on the local channel (R-BTN-106). An error naming a
    prerequisite is a request for a blocked end, never retried in the claim, and the runner never
    waits in the claim for a prerequisite to return.
  - **The runner confirms a leg's `capability` request** after the leg's session stops and
    before `handoff`: the leg names a capability it requires, and that capability's `check` runs
    (R-BTN-121). A failing check confirms the request, and the claim ends blocked on it. A
    passing check, or a name with no check configured, does not: the claim ends
    `released:cannot-finish:transient`, a failed attempt (R-BTN-122), and the leg log records
    the request. A name the runner's executor `provides` has no runner check; only an end the
    executor itself makes blocks on it (R-BTN-107). A `ticket` request needs no check: a
    snapshot confirms it.
  - **Drawn as an edge.** Every course view (**Courses**, a ticket's path, `baton leg why`)
    draws each leg as an edge in one state — `ready`, `running`, `blocked` (each unmet
    prerequisite's kind, `since`, `until`, `found`), `backing-off` or `not-queued` — never as a
    station, in colour and a text label (§11). In the course graph, a check tag is another
    rendering of that same leg and state (R-BTN-69). The interactive course map
    (S-BTN-457) names each leg, station and state in words. Forward legs use chips,
    checks and rework use tags with local counts. Station pills show resting work
    separately from admitted occupancy over high (R-BTN-79); on legacy courses use
    the busiest bounded outgoing queue with local work, breaking ties in file order.
    Its ratio changes tint at 80% and 100%. The queue warning still requires excess.

- **Asking about blocks** (R-BTN-75).
  - `GET /v1/repositories/{repository}/tickets/{ticket}/blocks[?runner=me]` → `{blocked,
    blocks: [{kind, leg?, ref, since, until?, found}], other}`; `runner=me` makes `capability`
    blocks the asking runner's.
  - `GET /v1/repositories/{repository}/blocked?on=<kind>:<ref>[&transitive=1]`, `kind` one of
    `ticket`, `capability`, `condition` → the tickets blocked on it with their blocks; with no
    `on`, every blocked ticket grouped by kind and `ref`, 100 per page with a cursor.
    `transitive=1` follows `ticket` blocks up to 5 levels.
  - Any key granted on the arena, its owners and administrators may ask; CLI `baton
    ticket blocked <ticket>` and `baton ticket blocked --on <kind>:<ref>`.
  - Each question reads one index (G-BTN-70).

### 6.3 External resources and readings

- **R-BTN-76 / R-BTN-101 / R-BTN-151 (external resources, their instances and readings).** `status: partly B-352` `status: built` `status: built` A
  resource is anything outside Baton that a course reads the state of: a provider's capacity, an
  API's rate limit, disk on a shared server. A **reading** is an attestation about one of its
  instances: R-BTN-181 owns its writers and authentication, and this rule adds what is particular
  to resources. A reading's `type` is its resource's schema id and its value is `{available?,
  until?, detail}`. Readings are stored once per tenant; an arena reads only those its
  policy's `readings` entry admits (R-BTN-188). Readings are advice to core: no gate reads one.
  A course makes a leg wait on one through its selector, which is handed the readings its
  `selector.readings` names and may return a `wait` (R-BTN-205). A requirement over an
  instance's readings that core would evaluate is proposed in the
  [security proposal](../proposals/security.md).
  - **Registered** by an administrator: `baton admin resource add <name> --scope
    account|service --schema <file>` (R-BTN-127), `name` matching `^[a-z][a-z0-9:._/-]{0,79}$`,
    the schema (R-BTN-108's subset) its readings' `detail` must satisfy. The schema may name a
    `std:` schema, and only a `std:` schema, as its `x-baton-base`; registration refuses a
    refinement R-BTN-108's check cannot prove. Core compares names and reads the envelope;
    `detail` means what the course says.
  - **Instances.** `service`: one, itself. `account`: one per account, registered by an
    administrator with every resource it serves (`instance_serves`) and the arenas whose
    runners may use it; its resources share one `detail` schema, and one reading of it is the
    state of each; one listing several arenas takes only resources whose schema holds
    numbers, booleans and `enum` strings. Instances and readings are one tenant's (R-BTN-137).
    An arena's **usable** instances of R are the `service` instance and the account
    instances that serve R and list the arena; every runner granted there has the same
    ones. What only one runner can reach is a capability of that runner (R-BTN-121), not a
    resource.
  - **Who reports.** A runner credential (machine key or API key, R-BTN-117), `POST
    /v1/runner/readings`: any account instance listing an arena its key is granted on —
    sharing an account trusts every listed arena's runners. A probe key (`POST
    /v1/admin/probes`, with a label), `POST /v1/probe/readings`: any registered instance. An
    administrator, `baton admin reading set <instance> …` (R-BTN-127), `POST /v1/admin/readings`:
    any registered instance, as one more source, writer class `admin`.
  - **Readings** name their `detail`'s schema (≤ 4 KB, R-BTN-108's validator). A `state`
    reading `{instance, available, until?, valid_for_s, detail?}` has `valid_for_s` ≤ 24 hours
    (default 1 hour), ≤ 1 hour from a runner credential, and `until` no later than its end; an
    unavailable reading with `until` lapses at the earlier of the two. A runner posts one on
    meeting a limit (the reset as `until`) and on succeeding after one (R-BTN-121). A `measure`
    reading carries `detail` only, `valid_for_s` ≤ 31 days, and never affects state. A runner
    session posts at most one reading per instance a minute. During the R-BTN-197 client
    transition, every reading route also reads the legacy `valid_for` in seconds;
    `valid_for_s` wins if both are supplied.
  - **Kept per source.** Per instance: the latest reading of each source — an
    administrator, a runner session by its `runners` row, or a probe key — each lapsing on
    its own; at most 8 sources per credential, a ninth replacing that credential's oldest.
    All readings in force are served, each with its writer (R-BTN-99); core never sums them.
  - **State**: the most recently observed `state` reading in force, else `unknown`. Each change
    is a `resource` event.
  - **Clearing.** `POST /v1/admin/readings {instance, clear: {source?}}` ends readings of both
    kinds from one source or all, logged.
  - **Advice only.** Baton stores readings and serves them (R-BTN-99) for a course's `rank.mjs`.
    A reading neither blocks a leg nor leaves it out of Baton's recommendations. Syncs do not
    post resource `needs`.
  - **An account that runs out** makes the runner that uses it withdraw the need (R-BTN-72).
    Runners on other hosts sharing that account read its state from `/v1/runner/instances`:
    their host config's capability entry names the registered instance as `account`. They
    withdraw on `unavailable` and restore after a reading reports recovery or, once the
    unavailable reading lapses with no reading in force, after a local probe confirms recovery.
    The local check or executor must also allow the capability. No claim gate reads the account state.

### 6.4 People

- **R-BTN-116 (a person's leg: how a course waits on a person).** `status: partly B-352 B-521 B-522 B-523 B-564` A leg may be `"kind":
  "person"` with `"asks": <label>` (who answers; matches `^[a-z][a-z0-9-]{0,31}$`). No runner is
  offered it or may claim or advance into it (rule `person`), and no claim ever runs it: the ticket
  waits unclaimed while it is queued, and the leg may also arrive while another leg is queued
  (R-BTN-39), so a person's answer counts while a runner's leg waits.
  - **Asking.** A runner leg asks a person in one of §7.2's two ways. A `hitl` raise and a
    dependency suspension (`suspend_output`, R-BTN-71) retire (not built, B-564).
  - **Queued by a leg's result.** A runner leg's finishing `advance` may name, as its `next`, a
    person's leg leaving the station it reached (R-BTN-63). Baton queues it in the transaction
    that accepts the arrival, `next_source: baton` (R-BTN-83), and never offers it to a runner.
    No other leg a result names is queued (R-BTN-72), but a completed end's `next` (§9.4).
    For a suspension that itself finishes a runner leg (R-BTN-71), a named person continuation
    takes precedence. Without one, Baton queues a person leg in place of the reported `next`
    if exactly one person leg leaving the reached station binds to an inline output of that run.
    The same transaction builds the question; an unbound or ambiguous output does not reroute the end.
  - **The question.** A queued person's leg is listed under **Needs you** from the moment it is
    queued (R-BTN-163). While it is queued, the ticket source may post its **question** with the
    ticket (§4.4): `{id, url?, severity?, options?: [{id, reached}]}` — an id for the question
    (§12.3's decision-id rule, not beginning `baton.`), where git holds its text (`url`, under
    R-BTN-92's link rule for a repository with reach, R-BTN-140), its severity (R-BTN-125) and
    its options, each naming the outcome in the leg's `to` it chooses. When no options are
    posted, the leg's own `options` from the course file (`[{id, reached}]`, each `reached` in
    its `to`) are the options; a leg that declares none offers each outcome under its own name.
    Baton stores the question in `ticket_questions`, logs `question-posted` once per id, and
    shows it on the leg's Needs-you entry; a question posted for a ticket whose queued leg is
    not a person's is dropped and logged `question-dropped`. If the ticket loops back to the same
    leg, its previous answer stays in history and does not close the new question. The entry
    also offers `park`, which holds the ticket (R-BTN-12; not built, B-544).
  - **A question from a leg's output.** A person's leg may declare `"question_from"`, a list of
    `{"leg": <producing runner leg>, "output": <name>, "option"?: <id>, "scoped_option"?: <id>}`.
    An older entry without a `leg` is inert. When the person leg becomes queued, Baton builds
    its question from the first entry matching the arrival run's recorded leg and an output it
    returned inline (R-BTN-108), of schema
    `std:review-question@1` for an entry with an `option` and `std:owner-question@1` for one
    without. The output's `finding` and `question` are the question's text. An entry with an
    `option` replaces that option with one option per entry of the output's `options`,
    `<option>-<i>` (from 1), each reaching the named option's outcome, granting what it `grants`
    (R-BTN-63), and shown with the entry's
    text, the output's `recommended` entry marked. A `scoped_option` entry instead uses
    `std:head-question@1` and requires `answer_source: person`. It names a declared option shown
    and accepted only for that inline question. The applied answer's `ref` names the output and
    run and includes the SHA-256 digest of the sorted head list serialized as JSON. The leg's
    text never adds an option or chooses an outcome: the course does. When that run
    returned none of the named outputs inline in its schema, Baton builds no question from it.
  - **Which question.** A queued person's leg has at most one question, the first that applies:
    the `detail` of the end whose `error.needs-person` queued the leg (R-BTN-195); the one Baton
    builds from an output (above); "what next?" for an arrival left with nothing queued or a
    person's leg an `attention` queued (R-BTN-83); else the one the ticket source posts. Baton's own has the id `<leg>-<n>`, `n` counting the
    times the leg has been queued on the ticket (§12.3's decision-id rule), no `url`, and the
    leg's own options, the output replacing one only in the question built from it. Baton records it in `ticket_questions` with
    its source and the run whose output or end holds its text, serves that text from the record,
    drawn as text (§12.3), and stores no copy (R-BTN-33). A question the ticket source posts
    while Baton's is in force is dropped and logged `question-dropped`.
  - **The answer** is a `std:decision@1` attestation (R-BTN-191), `{id, leg, option, reached,
    ref?, answered_by?, commit?}`: `leg` a `kind: person` leg leaving Baton's station, `option` one
    of its options, `reached` the outcome that option names, `id` the question's when one is
    posted or built. When a direct answer omits `id` and there is no question id, Baton uses
    `<leg>-<n>` from its recorded visit count, or 1 when no visit is recorded. It is written by a person R-BTN-181's *A person's answer* admits, through `baton
    decision answer` (R-BTN-127) or the dashboard's Needs-you entry — or attested by the sync from the answer the ticket shows (the markdown
    source's `answer:` field, R-BTN-74), where the policy's entry admits `sync` and the leg does
    not set `"answer_source": "person"`. A leg that sets it requires a direct answer and an
    answer from sync leaves the question open. Under
    `protected` the entry admits `human` alone, so an answer in git does not count there
    (R-BTN-191). An answer naming a leg that is not a person's, an `option` the leg does not
    offer, a `reached` other than the option's, or an `id` other than the question's is
    refused `invalid-params`; the sync's is dropped and logged `answer-invalid`. The same applies
    if the completed answer fails its output schema (R-BTN-108), including plain `std:decision@1`.
  - **Applied as an arrival.** For the reached station's
    [`entry` (R-BTN-109)](05-courses.md#sec-5-5), Baton first checks that it requires no output
    other than `answer` and that any schema it requires is a bounded `std:decision@1` or a
    bounded refinement of it. If either structural check fails, a direct answer is refused
    `not-eligible` (rule `entry`); the sync's is dropped and logged `answer-invalid`.
    If the entry passes those checks, the completed answer is validated as above.
    The accepted answer is the leg's arrival under R-BTN-39's rules. The applied answer
    is the leg's output `answer` (R-BTN-82), recorded with no claim, which a later leg may declare
    as an input, `required: false` where a route can skip the person leg. Baton logs
    `question-answered` with the option and `answered_by`, and the question is closed.
  - **Expiry.** A person's leg may carry `"expires": {"after_s": <n>, "reached": <outcome>}`
    (60 s–30 d). The instant is set when the person leg becomes the queued leg — at the verdict
    that queues it (R-BTN-205), at the result that names it, at an end that leaves an arrival
    with nothing queued (R-BTN-83), at an `error.needs-person` that queues it (R-BTN-195), or at a route that queues
    it (R-BTN-83) — that moment, by Baton's clock, plus `after_s`; a person leg that is
    not the queued leg has no instant, and a route that queues another leg clears it. It restarts
    as R-BTN-167 says. At the instant, if the leg is still queued and unanswered, Baton applies
    the arrival at `reached` itself (R-BTN-83) under R-BTN-39's rules, a selection want following
    it (R-BTN-205) —
    deferred while a claim is active or Baton holds the ticket, applied when the hold ends — and
    logs `question-expired`; an answer attested after the expiry applied is unapplied
    (R-BTN-39).
  - A leg never waits on a delivery, only on an effect: an answer attested in Baton, an answer in
    git the sync reads, or a forge effect. How a person learns of the question is a
    deliverer's (R-BTN-163, R-BTN-209), never core's. The leg's `asks` is authority to
    answer, not destination routing.

### 6.5 Waiting for a time

- **R-BTN-89 (a ticket may wait for a time).** `status: partly B-352 B-353` A ticket's selection may wait
  until an instant: a `wait` verdict's `until` (R-BTN-205), before which no leg is queued.
  - **Where a time comes from.** A selector decides it. It sees a leg result's `not_before?`
    (R-BTN-72), which the runner reports with the arrival on the finishing `advance` (R-BTN-63),
    and, for a ticket at `start` with an empty path, the ticket file's
    `tickets[].not_before` (R-BTN-74), both as `ctx.position.not_before`; the default selector
    waits until it. Baton never computes one; a schedule is the leg script's or the selector's.
  - **Validated, failing closed.** RFC 3339 with `Z` or a numeric offset, at most 400 days after
    `now` (R-BTN-32) at acceptance. A failing result `not_before` is logged `not-before-invalid`,
    raises `baton.not-before-invalid` and is not handed to the selector; a failing `until` is a
    failed selection (R-BTN-205). A value at or before `now` is no wait.
  - **Stored.** The verdict's `until` is stored with it. A time wait raises no condition; the
    dashboard shows "waiting until …" and lists pending waits on **Courses**.
  - **Asked again at the instant.** Recommendations have no leg to offer while it waits. Claim,
    heartbeat and advance responses carry the verdict's `until`; whether a holder waits under its
    claim is R-BTN-72's. At `until` the alarm makes a selection want, or, under an active claim, leaves it to the holder
    (R-BTN-205), queues R-BTN-77's `unblocked` message with
    `cleared: [{kind: "time", ref: <until>}]` and rings it, but calls no trigger.
  - **Recurring work.** The [conditions proposal](../proposals/conditions.md) points from the
    earlier series design to its proposed replacement: schedule parents and their jobs in the
    [Baton-born tickets proposal §5.4](../proposals/baton-born-tickets.md#54-schedules-the-selector-gives-the-times-baton-keeps-them).

### 6.6 Matching: gates and advice

Baton recommends and the runner decides (R-BTN-45): a gate refuses a claim or advance; advice
never refuses, and acting against it is accepted and recorded `advice-overridden`.

- **The gates.** Rule numbers are stable. Each rule applies where its At column says. A refusal
  is the code shown, else `not-eligible` with `rule` and `rule_code`.

  | Rule | Holds when | At | Refusal |
  |---|---|---|---|
  | 1 | Claim: a leg is queued (R-BTN-83: a `run` verdict, a route, Baton's own transition or a completed end's `next`), a snapshot was accepted after the ticket's last end (R-BTN-10), no selection want a re-check release made is open on the ticket (`selection-pending`, R-BTN-205), and no row that refuses (R-BTN-75) is on that leg or the whole ticket. Advance: the new leg is the ticket's queued leg or the `run` of the verdict the advance carries (R-BTN-63, R-BTN-205), and no person's leg is queued (R-BTN-116, else `not-selected`), an edge from the claim's station within its run limit, with no row that refuses on it or the whole ticket | claim, advance | `blocked` with the blocks; else rule 1 (`not-ready`, `not-selected`, `selection-pending`, or R-BTN-63's codes) |
  | 2 | *(advice)* expedite lane: while 2 active claims hold expedited tickets (an own expedite, R-BTN-12, or an inherited one, R-BTN-370), other expedited tickets lose their expedite place and carry `expedite-bound` | — | — |
  | 3 | Factory execution, no other active, completed-unconfirmed or fence-pending claim on the ticket; no hold (§6.8) | claim; advance: execution and hold | `externally-managed`, `claimed`, `held` |
  | 4 | `capabilitiesOf(ticket.requires ∪ leg.requires.capabilities ∪ verdict.requires) ⊆ declared ∩ grant(repository)`, matched by name or, for an at-least type, by value (R-BTN-174); `runner:` counts once declared (R-BTN-133); the ticket's `human-operator` only where R-BTN-121 counts it; a session claim's set is R-BTN-372's, and a runner's claim naming an open join request meets `human-operator` for the requested leg's run where its grant admits it, as recommendations and `launch-candidates` count it while the request is open (R-BTN-374); no clause is met by all | claim, advance | `missing-capability` |
  | 7 | The key holds a grant for the ticket's arena (R-BTN-58); a session claim's caller is admitted by R-BTN-372 instead | claim, advance | `not-granted` |
  | 8 | Tags meet none of the leg's posted barred tags, the owner bars in force for its course or `*` (at an advance those with `applies: claim+advance`) and, at an advance, the holder's `bars`; required bars met by posted bars joined with the holder's `bars` (R-BTN-60, R-BTN-67) | claim, advance | `barred-tag`; rule 8 `policy` |
  | 9 | The runner declares the course at `min_runner_version` or later (R-BTN-22, R-BTN-65); not applied to a session claim (R-BTN-372) | claim | `stale-skills` |
  | `runner-protocol` | The runner's heartbeat declares the queued leg's kind and every `std:` schema named by its outputs (R-BTN-82) or reached through `$ref` or `x-baton-base` (R-BTN-108) | runner claim | `not-eligible`, with `missing_protocol` naming the missing kind or schemas |
  | 10 | No `retry` block on the leg | claim, advance | `backing-off` with `until` |
  | 11 | Every capability with a capacity in rule 4's set for the leg has a seat no other claim holds (R-BTN-178) | claim, advance | `capacity-full`, naming the holders where the caller may see them |
  | `leg-full` | A new assignment has a slot (R-BTN-79) | claim, advance | `not-eligible`, with `flow` naming the leg, slots held and limit |
  | `station-pressure` | The local producer and admission checks pass (R-BTN-79) | claim, advance | `not-eligible`, with `flow` naming the leg and paused stations |
  | publication | No unresolved publication overlaps the admitted scope (R-BTN-377) | claim, advance | `not-eligible`, with `publication-outstanding` or `publication-scope-unknown` and no details of the conflicting operation |
  | 13 | No repository of the ticket (its arena's config repository, or a `repos:` entry with reach, R-BTN-140) has a held rename (R-BTN-138) | claim | `rename-held` |
  | `person` | The leg is not a person's (R-BTN-116) | claim, advance | `person` |
  | `sessions` | A session claim's leg says `"sessions": "allow"`, and the arena's policy admits writer `session` for `std:arrival@1` (R-BTN-372, R-BTN-188) | claim, advance | `sessions` |
  | `floor` | Every guarantee a floor names holds on every repository the ticket reaches: its arena's config repository and each `repos:` entry with reach (R-BTN-140, R-BTN-189) | claim, advance | `floor-broken` |
  | `dibber` | The arena's last accepted `source.dibber` names no pin below R-BTN-376's `min`; arena-wide, session claims included | claim | `dibber-pin` |
  - **Ready list.** The read names the refusal of the runner that reached furthest in the
    claim gates, including rule 1's final `awaiting-sync` check. The list of eligible runners
    also applies the offer filters (including closed intake and stopped arenas).
    A ready leg waiting on the snapshot clause is shown as `awaiting-sync` rather than `ready`,
    below the other ticket-local impediments. Needs you shows the last sync time and its failure
    when reported (R-BTN-62).

  Rules `chain` (R-BTN-106), `isolation` (R-BTN-107), `entry` (R-BTN-109), `not-selected`
  (R-BTN-63) and `selection-pending` (R-BTN-205) are gates too; `trusted` is proposed (R-BTN-182). `isEligible`, in the shared decision
  library (R-BTN-37), is the reference for every rule; the SQL is tested against it (G-BTN-40).

  The `runner-protocol` gate only takes offers away: the declaration cannot satisfy a grant,
  a capability, or the course-version gate. Courses supply their own nonstandard schemas;
  the runner need not declare those. A refusal leaves the ticket ready and is counted per runner
  by queue health (R-BTN-79), not as an attempt, hold or stored block (S-BTN-338). The board's
  ready read names each live runner this gate would refuse and what it lacks, even when another
  runner is eligible.

- **Refusal envelope (S-BTN-44).** Claim, advance and heartbeat refusals, including refused
  entries, use `class`, `reason`, and optional `retry_at` (Unix epoch milliseconds). Omit
  `retry_at` when there is no known retry instant. The same reason names the same cause in
  prerequisite explanations and idle reports. Explanations still carry their more specific
  prerequisite details; a reason never grants access to those details (R-BTN-179).
  An idle gate bucket keeps its legacy total and up to five ticket samples. When reasons or
  retry times differ within the bucket, `breakdown` gives one count per reason and, where
  known, the earliest `retry_at` and a distinct `latest_retry_at`. A single-reason bucket
  also carries that reason's envelope directly.

  | Class | Reasons |
  |---|---|
  | `race` | `not-ready`, `claimed`, `awaiting-sync`, `not-queued`, `not-selected`, `gone`, `off-graph`, `claim-ended`, `not-holder`, `leg-timeout`, `no-eligible-ticket` |
  | `waiting` | `blocked`, `backing-off`, `runner-backing-off`, `transcript-pending`, `rate-limited` |
  | `capacity` | `capacity-full`, `leg-full`, `station-pressure`, `max-claims`, `quota` |
  | `policy` | `held`, `externally-managed`, `arena-not-granted`, `capability-not-granted`, `barred-tag`, `policy`, `sessions`, `chain`, `isolation`, `person`, `unsigned-control`, `floor-broken`, `not-cut-over`, `frozen`, `forbidden`, `unauthenticated`, `not-checker`, `intake` |
  | `incompatible` | `missing-capability`, `runner-protocol`, `no-live-runner`, `stale-skills`, `client-too-old`, `dibber-pin`, `max-runs`, `entry`, `output-invalid`, `input-missing`, `input-version` |
  | `invalid` | `invalid-params`, `not-found`, `too-large`, `session-taken`, `runner-reaped`, `run-deadline`, `conflict` |
  | `unavailable` | `unavailable`, `internal`, `sealed` |

  `arena-not-granted` is the absence of an arena grant. `capability-not-granted` is a
  declared capability the grant does not admit; a capability not declared or not understood
  is `missing-capability`. An `intake` entry describes an offer filter, not a claim gate.
  The envelope changes no decision, status or evidence. The legacy fields remain until the
  R-BTN-197 floor admits only clients that can read the envelope without them.

- **Matching** reads only `tickets` and Baton's tables (R-BTN-33). Candidates are one row per
  ticket, per (arena, course) group in the default order, 50 per group per page, merged by
  R-BTN-61. They are read by index from the `ready_tickets` projection (§13.4), each next page
  continuing by keyset in the same order, and matched against the runner's holdings on each
  arena, computed once per request. The projection only filters candidates: every gate
  above still runs on each. Recommendations omit legs that rule 11 would refuse and apply
  R-BTN-79's intake rules independently of expedite-lane availability. A full lane removes
  ordering priority only. A claim checks its one candidate again in the committing transaction.

- **The default order** within a group: (1) expedite — `EXPEDITE` tag or override (R-BTN-12),
  within the lane's bound, and the expedite a dependency target inherits in the place R-BTN-370
  gives it; (2) an open join request on the queued leg (R-BTN-374); (3) fewer legs to an end
  (`to_end`, R-BTN-69); (4) the sync's `rank`, or the lower one a dependency target inherits
  (R-BTN-370); (5) the queued leg's `ready_since`, oldest first; (6) ticket id. `baton tickets order --ready`
  prints the authenticated runner's `recommendations?all=1` in the served order, with each key and
  the R-BTN-61 weight and group place. The Board and Tickets reads show the rank (the inherited one
  where R-BTN-370 gives one, marked as inherited) and, for ready
  tickets, the offered position when a runner session is proved. A dashboard session may
  select a live runner visible in its arena (`offer_runner`): administrators see the
  actual merged positions of this arena's tickets, while scoped sessions see a separate
  arena-only order that does not reveal gaps from other arenas. If the selected
  runner is unavailable, the read identifies that and falls back to its arena view.
  Without a proved or selected runner, Tickets and
  the dashboard Board label the arena queue position after ticket-state precedence;
  `baton board` and the raw Board read instead expose `posted_position` in the posted-ready
  set, which can include a held or claimed ticket. Neither ordinal is an eligibility claim.

- **R-BTN-370 (waiting on a ticket; a dependency target takes its waiting tickets' urgency).** `status: specified B-543`
  - **Waits on.** A live ticket **waits on** another live ticket of its own arena while a
    `ticket` prerequisite indexed from a posted `depends_at` entry or from a leg's
    `select: "posted"` (R-BTN-120; `ticket_dependents` rows with selector `''` or `posted:<n>`,
    §13) names it and its block is in force on the whole ticket or on its queued leg (R-BTN-75);
    a provisional row (R-BTN-126) makes no wait until a snapshot posts its entry, and another
    arena's ticket (§3.1) makes none. The other ticket is a **dependency target**.
  - **Chains.** A ticket waits on a target through a chain of waits too. Every walk over waits
    (here and in R-BTN-163) follows chains of at most 16 waits, counted as edges, skips a ticket it
    has already visited, goes breadth-first by chain length with ties by ticket id, and visits at most
    1,000 tickets; where it stops short it reports
    `truncated`, and what it did not visit lends and lists nothing.
  - **Urgency.** A target takes the lowest `rank` of its own and that of every ticket that waits
    on it through some chain on which no ticket but the target has a hold (R-BTN-12), and it
    **inherits expedite** when one of those has its own expedite. `to_end`, `ready_since` and the
    id stay its own. An inherited expedite is an expedite for rule 2: it shares that lane and its
    bound, so a target past the bound loses the place and carries `expedite-bound` as an own one
    does, and within the lane, in the default order (above) and R-BTN-61's merge, a ticket's own
    expedite orders before an inherited one. A push that tags a waiting ticket `EXPEDITE` thus
    gains no more than tagging the target would. Inheritance is kept in `inherited_urgency` (§13),
    writes no override, tag or ticket file, no gate reads it, and it orders nothing that is not a
    dependency target. Where a key came from is the waiting ticket with the lowest `rank`, then the
    lowest id.

- **Recommendations.** `GET /v1/runner/recommendations[?limit=n]` returns the merged list
  without claiming; `GET /v1/runner/next` is its first entry. Each entry has the ticket, its
  queued leg in `legs` (a list of one), the course's opaque posted fields, the hand-off document
  and Baton's advice flags (`expedite-bound`; `wip-bound` when the leg is over `max_queue`,
  R-BTN-79). The course's own order and advice are the runner's (`rank.mjs`, R-BTN-98).
  `?all=1` returns every gate-passing candidate across all pages, at most 500, then `truncated:
  true`.

- **R-BTN-373 (the operator work a person could take now).** `status: specified B-330`
  `GET /v1/repositories/{repository}/operator-work` (`operator-work.list`) answers an owner or
  member of the arena, by its key, a dashboard session or a person's MCP credential carrying it, and
  an administrator. It lists the arena's queued operator legs (R-BTN-121) that a session claim by
  the person would pass every gate for, judged by `isEligible` (R-BTN-37) with the person as the
  claimant, and, for an owner or administrator, those a join request could name (R-BTN-374); in
  the default order above. Each entry names the ticket, its title, the leg, the station,
  `ready_since`, whether it is expedited, `open_to` (`session`, `request` or both, for this
  caller), the ticket's assignee where its store posts one (proposed: [ticket
  ownership](../proposals/ticket-ownership.md)), shown and never a filter, and its live join
  request or null. `?blocked=1` adds the operator legs that fail another gate, each with `rule`
  and `rule_code` as the ready list names them. `mine` lists the caller's own live session claims
  and join requests. Any other caller is `forbidden`. The read claims nothing.

### 6.7 What a runner ranks from

- **R-BTN-99 (the views a runner ranks from).** `status: partly B-352` Read-only, signed by a machine key alone (no
  runner secret). Each answers with an `ETag`, so an unchanged poll costs a `304`. The tag
  uses the view versions, the key's grant set and UTC hour, and changes at relevant lapses,
  backoff deadlines and bar starts or ends.
  - **`GET /v1/runner/fleet?repository=<id>`** (key granted there): every active claim (ticket,
    station, leg, the leg's opaque course fields, the latest `advance`'s `course` data,
    `claimed_at`; the runner's hostname, tags, opaque profile and the capabilities its grant here
    admits, R-BTN-174); each claim's reports, and those of claims ended within the last 6 hours;
    runner-level reports naming this arena; the **board summary** (tickets per station; per
    leg ready and waiting counts, queue depth, `max_queue`, intake, R-BTN-79); owner bars in
    force or scheduled; each course's `course_data` (§4). Peers granted on an arena read
    each other's claims, profiles and reports. A heartbeat posts up to 16 reports, each at most
    4 KB of opaque JSON. Baton retains the newest 16 keys per runner and claim or arena,
    keeping arena reports for six hours from receipt and claim reports until six hours after
    the claim ends. A claim report can be posted only by its current holder.
  - **`GET /v1/runner/instances`**: every `service` instance, every account instance listing
    a granted arena, with state, every reading in force (source, `observed_at`,
    `lapses_at`, `kind`, `detail`); and every capability with a capacity (R-BTN-178), with the
    claims holding its seats, fence-pending ones included (leg, `claimed_at`, arena; hostname
    and ticket only where the key is granted).
  - **`GET /v1/runner/launch-candidates`**: per granted arena, the legs passing the gates no
    runner decides (lease, selection, holds, backoff, blocks, a full capability), in the default
    order with their course fields, for a launcher's `rank` with `runner: null` (R-BTN-98).

- **R-BTN-152 (what a view serves is data).** `status: partly` Profiles, reports, readings' `detail`, course
  fields, resume records and hand-off documents in a view reach a model only as quoted data. A
  runner-level report names an arena the key is granted on, and the fleet view serves only
  those naming its own. The runner checks `rank`'s return: `order` names only the given
  candidates; `advice` and `launch` validate against the course file's `rank_advice` and
  `rank_launch` schema ids (R-BTN-108), dropped when it names none; on any failure, Baton's order.

- **R-BTN-100 (a claim names its preferences).** `status: built` `POST /v1/runner/claim` takes `request_id`
  and at most one of `ticket_id` and `prefer: [{ticket_id, leg?}]`. Baton tries up to 50 known
  tickets in order, using the same gates as a named claim, and grants the first passing entry
  in the same transaction. If none passes it answers `no-eligible-ticket` with
  `refusals: [{ticket_id, code, rule?}]`. An ungranted ticket gets rule 7 without an existence
  check. With neither selector, Baton claims its first recommendation.

  `rationale` is optional opaque JSON of at most 4 KB. Baton stores it in the claim's
  `advice_json` and ticket history (including exports with history), never ranks on it and
  never includes it in the fleet view. The dashboard shows it as escaped text. A claim against Baton's advice (such as the expedite bound) records `advice-overridden`; changing the order does not.

### 6.8 Execution and owner overrides

- **R-BTN-12 (execution, expedite and hold).** `status: partly B-75` A ticket is expedited when its snapshot carries `EXPEDITE`
  or its override says so; the override stays until an owner clears it, whatever later snapshots
  show.
  - **External execution.** Baton tracks the ticket's source status, history, dependencies
    and outside work (R-BTN-203). Closure follows R-BTN-74 and satisfies the same dependencies.
    No runner or session may claim or start a leg, even by name. Skip legacy import and
    refuse adoption. Readiness reports `externally-managed`. Omit the ticket from offers,
    launcher demand, wake-ups, factory queues, station pressure and queue health warnings.
    Defer new questions about exhausted runner legs until return, when Baton checks
    the run limits again. Existing unanswered blockers retain their ordinary rules.
    Keep the course position for a possible return. Existing claims retain their seats and
    fences. Preserve the history of actual runs; passive changes create no runner activity.
  - **Baton alone holds execution.** A new ticket defaults to factory unless reserved
    external when allocating its id (R-BTN-199). Before the first sync the reservation
    excludes the id without creating a live ticket. Git cannot initiate or cancel a transfer.
    A confirmed owner or administrator command on a live ticket sets the exclusion and
    requests `owner-stop` for the current claim alone in the same transaction. If a
    claim wins first it is that holder; if the takeover wins first the claim fails.
    Repeat takeover returns the same reservation without duplicating a stop. A running
    holder may end its claim; the exclusion prevents any further leg start.
    While a claim is active or a fence pending, report the handover as pending. Verify
    that handover has finished in Baton before working outside. No command fences an
    independent actor at the forge. The recorded actor identifies who reserved work.
    The reservation does not arbitrate between multiple outside workers.
  - The exclusion survives source edits, omission, closure and reopening, retries,
    lifting holds and instance moves (R-BTN-88). It has no timeout. Once handover has
    finished and the outside worker has stopped, an owner or administrator can return a
    live ticket to factory execution immediately through the API. Name the current
    `reservation_id`, a fresh opaque identifier for each exclusion. It conveys no
    authority. Refuse missing, stale or already released reservations, including delayed
    retries after a second takeover. The CLI reads the id before returning the ticket;
    the dashboard uses the displayed reservation. No sync is required
    for the transfer. Re-evaluate the ordinary gates and outstanding evidence in that
    transaction. A return does not lift a hold, satisfy a prerequisite or reset the
    course. Record each change as an `override` naming actor, ticket and execution.
    A source closure or disappearance cannot delete an exclusion. Repository purge
    removes the arena's reservations and sequences.
  - A **hold** means "do not hand this ticket out" (rule 3), with `hold_reason` `owner`,
    `mcp:<name>`, `parked` (R-BTN-163), `attempts-exhausted` or `non-retryable:<class>`
    (R-BTN-122). **Hold** leaves a running leg alone unless `stop_holder: true` is requested
    with confirmation (§12.2). In the same transaction, Baton sets the hold and queues a
    `release` for the current claim, if any, with reason `owner-stop` (§9.4). Delivery
    and reaping for that release apply only to that claim. A pre-upgrade `owner-cancel`
    message without a claim id is not delivered or used to reap. The hold stands after the
    holder releases. Hold from a Needs-you entry uses the same override
    (not built, B-544).
  - Owners set and clear both with `POST /v1/repositories/{repository}/tickets/{ticket}/overrides` or `baton
    ticket hold | unhold | expedite` (R-BTN-127), as does the dashboard; a delegated key
    sets a hold and lifts only its own (R-BTN-186). Lifting a hold resets the leg's attempt
    count (R-BTN-122).
  - Each change is logged `override`; each hold also `held` with its `hold_reason`.
  - An accepted snapshot that shows a source closure or places the ticket at an end station
    lifts a non-owner hold and closes its `baton.no-progress` and `baton.dependency` conditions. The lift records the snapshot's SHA and
    observation and queues no work. An `owner` hold stays until an owner or operator lifts it.
  - `ticket_overrides` also holds the queued leg Baton or the owner chose, until the station
    changes: an owner's route, a retry policy's `exhausted` leg, a person leg's expiry
    (R-BTN-83).
  - **Owner state outlives the board.** When a ticket leaves the board, closed or dropped
    (R-BTN-147), its `ticket_overrides` row (a hold with its reason, expedite, a re-route) and
    its `leg_attempts` are kept in its `closed_tickets` row, and restored when a post returns the
    same id: an unsettled hold stands and a backoff not yet over blocks again. In a store that
    names Baton as its coordinator, a ticket Baton closed from its end station stays closed when
    a live post returns it, and its owner state stays kept (R-BTN-74).
    Baton's traversal record (R-BTN-63) stays with the claims. A ticket re-filed under a new id
    is a new ticket and carries no hold (only a renumbering at the same path does, R-BTN-147).
    The dashboard's course screens (§11.4) list every closed or dropped ticket that keeps a
    hold, with its reason, beside the new ticket.

### 6.9 Messages

- **Kinds.** `release` `{ticket_id, reason}`; `status_request`; `status_report`, a reply
  (`in_reply_to`) `{activity, text}` with the current activity (§9); `unblocked` `{tickets:
  [{ticket_id, cleared}]}` (R-BTN-77); `wind-down` — an owner's ask that a worker drain: the
  runner sets the same flag `SIGTERM` does (its current leg completes, its claim ends at the
  boundary with its hand-off, it exits without claiming again), acknowledges the message, and a
  second wind-down changes nothing.
- **Delivery is a poll.** A heartbeat response returns pending messages and marks them
  `delivered` in the same transaction, and returns again every delivered message not yet
  acknowledged, so a lost response loses none; the runner acts on a message `id` once, then
  acknowledges. A ring (R-BTN-91) only prompts that heartbeat.
- **`release`.** The runner stops the leg as R-BTN-119 describes, leaves its work in git with
  the hand-off (R-BTN-44),
  ends the claim `released:<reason>` (§9) and acknowledges. A delivered `release` unacknowledged
  for the §9.5 acknowledgment window is reaped by the alarm with a fence (R-BTN-19);
  R-BTN-90 gives the attempt accounting for `leg-timeout`.
- **Expiry.** A reaped runner's `pending` and `delivered` messages become `expired`.

### 6.10 How a leg runs: the course's choice

Which model a leg uses, through which key, and how it reacts to a reading is course code
(R-BTN-98): core resolves no route and carries no advice from `rank` to a leg.

### 6.11 Capacity: exclusive use of a capability

- **R-BTN-178 (a capability with a capacity has that many seats).** `status: built` A capability that takes one
  client at a time, or a few, is given a capacity; Baton then holds its seats as it holds a
  ticket's lease.
  - **Capacity.** An administrator sets it for the tenant: `baton admin capacity set
    <capability> <n>` (1–64) or `--clear` (R-BTN-127), `PUT /v1/admin/capacities`, logged as an
    `admin` event. The capability is one expanded `<type>:<value>`, never a role, a
    `credential:` or `runner:` capability or the bare `human-operator` (`invalid-params`). A
    capability with no capacity has unlimited seats. A lower capacity never takes back a held
    seat and applies to the next claim or `advance`.
  - **One pool per tenant.** Seats are counted across every arena of the tenant
    (R-BTN-137), so a course in any arena that requires the capability occupies its seats.
    Setting or clearing a capacity asks for no confirmation.
  - **A claim holds a seat** on each capability with a capacity in the set rule 4 matched for
    the leg it starts (the ticket's `requires` clause and the leg's `requires.capabilities`), at
    the claim and at each `advance`. Baton stores the set in `claim_seats` in that transaction,
    and a later snapshot never changes it. The seats counted are the rows of `claim_seats`. A
    session claim holds none (R-BTN-372).
  - **Taking a seat.** A claim or `advance` that needs a seat on a capability whose every seat
    other claims hold is refused by rule 11. A claim's own seat never counts against it. The
    refusal is never a failed attempt. The
    holders' hostnames and tickets are named only where the caller's key is granted on the
    holder's arena (R-BTN-99).
 Claims are serialized in the tenant's object, so the first
    to take a free seat holds it.
  - **Releasing.** An `advance` rewrites the claim's `claim_seats` for the leg it starts, and
    the claim's end deletes them. A reap releases its seats at the reap unless the fence is
    pending, in which case the seats are released at `fence-cleared` (R-BTN-19).
  - **Seats are no blocks.** A leg rule 11 would refuse is not recommended (§6.6) nor listed in
    `launch-candidates` (R-BTN-99), and `baton leg why` answers `full` for it. Seats write no
    block row and send no `unblocked`: an idle runner finds the leg at its next claim attempt
    (R-BTN-72).
