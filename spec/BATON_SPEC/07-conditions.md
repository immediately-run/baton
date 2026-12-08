---
title: "7. Conditions"
description: "A leg that cannot go on alone (it needs a person, it hit an error or it has something to report) raises a condition."
---
## 7. Conditions

A leg that cannot go on alone (it needs a person, it hit an error or it has something to report)
**raises a condition**. Baton records it and lists the open ones under **Needs you**, and raises
conditions of its own the same way. This section also defines **retries** and the **deadline** on
a run.

Not built, and specified in the [conditions proposal](../proposals/conditions.md): bindings and
handler tickets, the suspend wait and its restart, calls, cancellation, the outbox, the standard
handler courses and the `ticket.changed` leg event.

Not built either, each a design its rule below still states:

- `reraised` (R-BTN-163): a recurrence is recorded as a new entry.
- The per-leg `retry` policy, its `exhausted` leg, `backoff_s` and its jitter, and the `retry`
  prerequisite with `baton leg why` (R-BTN-122). The one policy is the owners' `retry` setting,
  `{backoff_ms: [<ms>…], max_failed}`: a list of backoffs and the failed attempt that holds.
- The name `deadline_s` (R-BTN-167, R-BTN-90, R-BTN-195): the course file's key is
  `max_duration`, with the same bounds.

### 7.1 Raising a condition

- **R-BTN-160 (conditions: typed, declared, raised by any leg).** `status: partly B-55 B-523`
  - **Type.** A condition is a typed event that a running leg raises. Its type matches
    `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$` and is at most 64 characters long. The dots form a
    hierarchy: `hitl.spec-contradiction` is a `hitl`, so a declaration for `hitl` covers it.
  - **Standard types**:

    | Type | Disposition | Raised by |
    |---|---|---|
    | `hitl` | `suspend` | any leg |
    | `warning` | `notify` | any leg |
    | `interact` | `notify` | a leg (R-BTN-195) |
    | `error` | `interrupt` | any leg; core's classes are `error.transient`, `error.capability`, `error.spec`, `error.blocked`, `error.contract-output`, `error.contract-input` and `error.needs-person` (R-BTN-195) |
    | `baton` | per sub (R-BTN-163) | core only |

    Any leg may raise a standard type, or a subtype of one, without declaring it. `baton` and
    `baton.*` are core's alone: the validator refuses a course declaring them and Baton refuses a
    leg's raise of them (`invalid-params`). A leg may narrow what it may raise: `"conditions": []`
    allows none and `"conditions": ["warning"]` allows only warnings.
  - **Declaring.** A course declares its own types in the course file (R-BTN-69):
    `"conditions": {<type>: {"disposition": "interrupt" | "suspend" | "notify",
    "restarts": {<id>: <description>}, "default": <id>, "wait_s": <n>, "retryable": <bool>, "description":
    …}}`. Only `disposition` is required, and a subtype may instead inherit it from its nearest
    declared or standard ancestor. A restart id matches §12.3's decision-id pattern, and
    `wait_s` is 0 to 900.
  - **Error types are `interrupt` conditions.**
    - `retryable` decides whether the retry policy retries the type, for every leg; no policy
      overrides it (R-BTN-122).
    - A course type's class is `transient` when retryable and `spec` otherwise. A core class is
      its own. `error.needs-person` is `spec`.
    - An exception the script does not type is `error.transient`.
  - **Signature.** A course's signature (R-BTN-111) lists the conditions its legs may raise: its
    own types and, unless a leg narrows them, the standard ones. `baton course test` prints the
    signature.
  - **Raising.** A session in a leg calls `baton leg raise <type> --subject … [--body <file>]
    [--restarts <json>] [--default <id>] [--severity …]` on the local channel (R-BTN-106). A
    script's `run(ctx)` uses the same channel through `await ctx.raise(type, options)` and
    receives the answer or an exception with the refusal. The options are `subject`, `body?`,
    `restarts?`, `default?` and `severity?`. A script can also throw `LegError(type, message)`
    from `@immediately-run/baton/leg` to raise an `interrupt` type, with the message on the end
    rather than in the report. This works in `run` or `close`; a typed close interrupt stops
    closing without retrying it or reporting the proposed position. The runner checks a raise as
    it checks a move:
    - the type is well formed, standard or declared, and allowed to the leg;
    - the leg's `autonomous` and the `interact` checks pass (R-BTN-195);
    - `restarts` map ids to descriptions. The raise takes the restarts from the nearest
      declaration that names them, or supplies a subset with the same descriptions. A standard
      type or subtype with no declared restarts may supply its own. `default` names an offered
      restart; an omitted default takes the
      declaration's default if it is offered;
    - `severity` is valid (R-BTN-125).
  - **Dispositions.**

    | Disposition | What follows the raise |
    |---|---|
    | `interrupt` | The leg ends `released:cannot-finish:<class>` with `error: {type, message}`, `message` free text under §12.3. R-BTN-122's retry policy routes the ticket, or R-BTN-195 a routed `error.needs-person`. |
    | `suspend` | The raise is recorded and returns; the condition stays open under Needs you (R-BTN-163), and nothing waits on it |
    | `notify` | The raise is recorded and returns at once, and the leg goes on |

  - **Reported before it takes effect.** The runner reports each raise with `POST
    /v1/runner/claims/{id}/conditions` and the body `{type, disposition, restarts?, default?,
    severity?, url?}`.
    - The body holds filter fields only (R-BTN-33), never the subject or the body, which stay
      with the runner.
    - Baton takes the disposition from the standard table and the course's declarations, never
      from the report. It refuses a raise from a claim running no leg (`invalid-params`).
    - A `suspend` condition's `url` points to where git holds the question and is kept only under
      R-BTN-92's link rule. An `interact` condition's `url` is Baton's own (R-BTN-195). No other
      condition carries one.
    - Baton answers with a `condition_id` and writes the `conditions` row, a `condition`
      activity on the raising run and a `condition` row in the ticket's history (R-BTN-81)
      in one transaction.
    - A claim may hold at most 20 open conditions, and a ticket may raise at most 200 a day.
      Past either limit the request is refused with `quota`.
  - **Closing.** A condition is open until it closes:

    | Condition | Closes when |
    |---|---|
    | `interrupt` | it is raised |
    | leg-raised `notify` | it is raised (outcome `recorded`) |
    | `interact` | its run ends, or the run raises `interact` again (R-BTN-195) |
    | `suspend` | its repository is retired (R-BTN-47) |
    | core `baton.<sub>` | the cause the owning rule names ends |
    | core `baton.retries`, `baton.contract` or `baton.stalled` | per R-BTN-163 |

- **R-BTN-125 (severity).** `status: built`
  - **Values.** A condition carries `severity`: `critical`, `high` or `normal`. The default is
    `normal`.
  - **Who sets it.**
    - A leg sets it on the raise.
    - A person leg's question may carry `severity` (R-BTN-116), which its Needs-you entry takes.
    - Core conditions are `normal`, except `baton.contract`, which is `high`.
  - **What it does.** Severity is data for the order of the Needs-you list (R-BTN-163). It routes
    nothing and gates nothing.
- **R-BTN-195 (an interaction request asks a person into the leg's session).** `status: partly B-234 B-523 B-459` A leg that wants
  a person raises `interact`; the person joins the leg's agent session in its harness's own UI,
  and everything they and the agent say passes there, never through Baton.
  - **Autonomous legs.** A leg declared `"autonomous": true` (R-BTN-69) never asks for a person:
    it may raise no `interact` and no `suspend` type, `hitl` and its subtypes included. The
    validator refuses `autonomous` beside a `conditions` list naming any of them, and on a person
    leg. When the leg cannot go on without a person, it raises `error.needs-person` (R-BTN-160),
    its trace in the leg log (R-BTN-128). The executor's brief carries the flag as a hint
    (R-BTN-107). An autonomous leg is view only: a join to its session is `view` (R-BTN-113).
  - **A leg that needs a person routes to one.** A leg may declare `"needs_person": <leg>`, a
    person's leg (R-BTN-116) of the same course. Its `error.needs-person`, raised in a run that
    started where that person's leg leaves, ends the claim `released:cannot-finish:spec` as
    R-BTN-160 says, resting at the run's departure (§9.4), but it is no failed attempt and sets
    no hold: the retry policy never sees it (R-BTN-122), and Baton queues the person's leg in
    the transaction that accepts the end, `next_source: baton` (R-BTN-83), in place of the leg
    that raised it. The end carries the error's `message` as its `detail`, cut to 200
    characters (§9.4), and that `detail` is the question (R-BTN-116). No binding (R-BTN-161)
    replaces this routing. Raised in any other run,
    or by a leg that declares no `needs_person`, it is a non-retryable failure as R-BTN-122
    says.
  - **The raise.** `interact` is refused on the channel with the reason when the leg is
    autonomous, has no `deadline_s` (R-BTN-167), or its run has no session link Baton holds
    (R-BTN-113). Baton sets the condition's `url` to that link, `claim_legs.session_url`, and
    ignores any the runner sends. A run holds one open `interact` at a time: a new raise closes
    the open one (outcome `superseded`).
  - **Delivery.** No handler ticket is filed. The condition is listed under Needs you with its
    link until it closes, and a delivery runner sends it from Baton's list (R-BTN-163).
  - **Baton tracks nothing of the interaction itself.** The raise returns at once and the leg
    goes on. Baton does not learn when the person joins, answers or leaves. It records each join
    it mints (R-BTN-113) in `leg_joins`: the person, the claim, its run and leg, the mode and the
    time, never any part of the join or a word said. A join minted is not a connection made;
    Spotter's log says who connected. The person may close
    the harness's UI at any time; the leg runs on, and may raise `interact` again later in the
    same run. A refresh (R-BTN-123) starts a new session, whose link the next heartbeat reports,
    and ends the person's conversation in the old one.
  - **The leg ends by its result.** A joinable session does not exit when its agent is done:
    the leg ends when the result is posted on its channel (R-BTN-106), and the runner then stops
    the session (R-BTN-107), a person in it or not. At the run's deadline it ends as a failed
    attempt (R-BTN-90).

### 7.2 Handlers

- **R-BTN-161 (bindings choose a handler course; the handler is a ticket).** `status: specified B-58` Not built. No binding
  applies and no handler ticket is filed, so every leg-raised condition is only recorded and
  listed (R-BTN-160, R-BTN-163).
  The design is in the [conditions proposal](../proposals/conditions.md).
- **R-BTN-162 (a suspended leg waits, then resumes with a restart).** `status: specified B-59` Not built. A `suspend` raise
  is recorded and returns (R-BTN-160); nothing waits on it and no claim resumes from it. The
  design is in the [conditions proposal](../proposals/conditions.md).

### 7.3 The debugger and Baton's own conditions

- **R-BTN-163 (the debugger: unhandled conditions, waiting people, and core's own).** `status: partly B-56 B-57 B-195 B-352 B-524 B-543`
  - **Needs you is the debugger.** **Needs you**, which the dashboard's Conditions screen draws
    (§11.4), lists, until each closes:
    - every open condition, with its type, restarts, default, detail and `url`, but a
      `baton.dependency`, which reaches Needs you only as *A dependency wait* (below) says;
    - every queued person's leg, with its question (R-BTN-116).

    Entries are ordered by severity, then by age. No rule outside §7 has its own Needs-you
    listing: a rule raises a condition `baton.<sub>`.
  - **Core's own conditions** (`baton.*`) are raised by Baton, with no leg, in the transaction
    that finds the cause. They sit on the ticket, repository or runner concerned, or on the tenant
    when none applies.
    - **`baton.unsupported`** is a `notify` on the ticket, raised at the unsupported end
      (§9.4). It names the runner, its client build and the unsupported entry, and links the
      refused outputs' archive when reported (R-BTN-20). It does not impose a hold or backoff;
      the retry policy owns both (R-BTN-23).
    - **`baton.retries`, `baton.contract` and `baton.stalled`** have disposition `suspend` on the
      whole ticket and no default, so they never resolve themselves. An owner resolves one with
      `retry` or `park`:

      | Condition | Raised when | `retry` | `park` |
      |---|---|---|---|
      | `baton.retries` | the retry policy holds the ticket (R-BTN-122), or a leg's blocked ends are exhausted (R-BTN-126) | clears the hold and the backoff | closes the condition and keeps the hold; nothing is raised again while it stands |
      | `baton.contract` | a leg's input fails its schema, holding the ticket `non-retryable:contract-input` (R-BTN-82); its producer is re-run in git, then `retry` | as above | as above |
      | `baton.stalled` | a ticket's selection has waited (a `wait` verdict, R-BTN-205) for the stalled time (R-BTN-167); it closes by itself when a verdict queues a leg | closes it and restarts the clock | sets an owner hold `hold_reason: parked` and closes it |

      Any owner act that clears the hold under a `baton.retries` or `baton.contract` condition
      closes the condition, R-BTN-12's unhold included.
    - **`baton.no-progress` and `baton.dependency`** are core's other `suspend` conditions, each
      on the whole ticket with no default, holding a `condition` block (R-BTN-120) until an
      owner resolves it or its cause ends. Core raises both, `baton.dependency` on a leg's dependency suspension
      (R-BTN-71); no sync post or course names either (§4.4): a course asks a person through a person's leg (R-BTN-116).

      | Condition | Raised when | Restarts |
      |---|---|---|
      | `baton.no-progress` | a ready queued runner leg has used its `max_runs` (R-BTN-63) | `grant` restarts that leg's count (R-BTN-63); `park` sets an owner hold |
      | `baton.no-progress` | two consecutive ended claims suspend at the same station with unchanged accepted station, path, queued leg, waits, open conditions and answers, bars and restarts of a run count (§13's `run_restarts`); suspensions waiting on a check or fact (R-BTN-72, R-BTN-205) do not count | `retry` allows one more claim (another unchanged suspension raises it again); `park` sets an owner hold |
      | `baton.dependency` | a dependency suspension (R-BTN-71), its `ref` the target ticket; its cause ends when the target reaches an end station or its source shows it closed | `depend`, `go-on` and `park`, as R-BTN-71 says |

      A `baton.no-progress` names the station, the leg and, for a repeat, both claim ids. A
      change to the compared state closes it and lifts only its own block. Raising it spends no
      run or round and restarts no count. Unaccepted posts, runner explanations and changes outside Baton's
      record do not change the comparison. A `baton.no-progress` is listed under Needs you as every
      open condition is; both are answered as *Resolving* says.
    - **A dependency wait asks a person only through a stuck target.** An open
      `baton.dependency` is no Needs-you entry of its own: its `condition` block shows the ticket
      blocked on its target, and its restarts stay answerable on its resolve page. A ticket is
      **stuck** while it has a hold (R-BTN-12, any `hold_reason`), has an open condition or a
      queued person's leg on it other than a `baton.dependency` and `baton.dependents-on-hold`, is
      on a cycle of waits (R-BTN-120's `baton.prerequisite-cycle`), or waits (R-BTN-370) on a
      stuck ticket; nothing else makes a ticket stuck. The ticket that ends a stuck chain — stuck
      for a reason of its own — is its **stuck end**.
      - **One entry per stuck end.** Each Needs-you entry on a stuck end lists in `waiting` the
        tickets that wait on it, directly or through the chain, with their count and up to 50 ids.
        A stuck end with a hold and no other entry has `baton.dependents-on-hold`, a `notify` on
        it carrying that `waiting`, closed when the hold lifts or nothing waits on it.
      - **The waiting ticket points to it.** Each `baton.dependency` whose ticket waits on a stuck
        end carries those ends' ids in `detail.stuck_on`, up to 50.
      - **A wait that does not move.** A `baton.dependency` whose ticket is not stuck is listed
        under Needs you as itself once the stalled time (R-BTN-167's length) has passed since the
        later of its raise and the last station change of its chain's far end — the ticket its
        waits, followed as R-BTN-370 says, end at — until that ticket moves again; so a chain held
        up by what makes no entry — a far `not_before`, an outside need, no runner — still reaches
        a person, once per waiting ticket, and a stuck chain only through its stuck end. A far end
        that keeps moving without ending is bounded by its own run limits and `baton.no-progress`,
        which make it stuck.

      `waiting` and `stuck_on` are computed when Needs you or the condition is read, from the
      blocks index, the open conditions and the holds, never stored in `detail_json`; each is
      ids and a count only (§12.3).
    - **Every other core condition** is a `notify` condition `baton.<sub>`, where `<sub>` is the
      reason the rule that raises it names. Every rule that raises one names it; nothing else
      lists them.
      - It carries a `detail` of identifiers and numbers only (§12.3).
      - It closes when its cause ends, including the queue-health reports (R-BTN-75, R-BTN-72). One raised within an hour of an earlier one of the same
        `(type, ticket, ref)` closing is the same entry, its `detail` counting the raises
        (`reraised`).
      - `baton.runner-faulting` is one notice per runner key in each repository with an
        attributed end (R-BTN-122); a leg outcome on the key closes its notices. On attribution
        or recovery, Baton evaluates `baton.fleet-faulting` in those repositories: one notice
        when at least two different keys have unresolved bursts in the repository's window
        measured from now, closed otherwise. Both notices group only that repository's
        validated end reasons and error types, most frequent first, never error messages.
  - **Resolving.** A `baton.*` condition is answered only through Baton's own authenticated
    surfaces: `baton ticket resolve <ticket> <restart>` (R-BTN-127), or an owner's or
    administrator's dashboard session on the condition's resolve page,
    `/repositories/{repository}/conditions/{condition}` (§11.4), the registry action
    `ticket.resolve` (R-BTN-155); never a delegated key (R-BTN-130). `GET
    /conditions/{condition}` is answered by the front with `302` to the resolve page when the core
    finds the id among the session's repositories; otherwise it serves the shell, which shows
    sign-in to the signed-out and `not-found` for no such id and for another repository's alike.
    Nothing in git is read for a `baton.*` condition, and Baton files no ticket for it.
  - **Delivery runners.** How a person learns of an entry is a delivery runner's: any runner, or
    a process with a key granted on the repository, that polls the list and sends each entry it
    has not yet sent by whatever channel it has, outside Baton. An `interact` entry is sent as its
    ticket, leg and `url`, and nothing the leg wrote. Core names no channel and records no
    delivery. The delivery poll for session capabilities (R-BTN-113) is
    `GET …/conditions?open=1&type=interact`, which includes open interaction subtypes. Only a
    runner key explicitly authorized for delivery on that repository by its grant approver
    (R-BTN-188) gets the capabilities in this poll. Set `deliver_interactions: true` when
    writing the grant (R-BTN-58); `false` means no delivery authority. General reader access and
    runner-declared capabilities never authorize delivery. A repository with no delivery
    runner has the dashboard and the CLI.
  - **Reading the list.** `GET /v1/repositories/{repository}/conditions` lists the repository's
    conditions, filtered by `open=1`, a `type` prefix and `ticket`, 100 per page with a cursor.
    Any key granted on the repository, an owner of it or an administrator may read it. The
    registry action is `condition.list`. `baton decision list` (R-BTN-127) prints what waits on a
    person; it marks nothing, and `--watch` asks once a minute.

### 7.4 Retries

- **R-BTN-122 / R-BTN-23 (retries: the default handler of `error`).** `status: partly B-11 B-523` `status: partly B-11` The retry policy handles
  every `interrupt` condition but an `error.needs-person` that R-BTN-195 routes to a person's leg.
  - **State.** Attempts are counted **per ticket and leg**, with §9's rules for what counts as a
    failed attempt, in `leg_attempts`: repository, ticket, leg, `attempts`, `retry_after` and
    `last_error_type`. The row resets — `attempts` to 0, `retry_after` cleared — when a run of the
    leg reaches one of its outcomes (a finishing `advance` or an `end: done` reporting it, or a fact arrival of it)
    and when a hold is lifted.
  - **Executor failures.** Host placement and setup ends do not spend a retry (§9.4). If the
    same runner next ends the same ticket and leg host-side after a recovery probe or another
    ticket's session reached `ready`, it reports `released:cannot-finish:transient` instead.
    A successful leg clears that runner's record for the ticket and leg.
  - **Policy.** A leg may carry a retry policy:

    ```json
    "retry": {"max_attempts": 3, "backoff_s": 3600, "exhausted": "<leg>"}
    ```

    `max_attempts` is how many failed attempts the leg gets before exhaustion; `backoff_s` how
    long after a failed attempt the leg is offered again; `exhausted`, optional, a leg leaving
    the same station that Baton queues instead of holding the ticket. A leg with no policy takes
    the repository's default policy. Whether a type is retried is its declaration's `retryable`
    (R-BTN-160) and the owners' floor; a leg that must not retry a type raises a non-retryable
    type of its own, or sets `max_attempts` 1. A leg that tries again inside its own run loops in
    its script; Baton counts nothing for it.
  - **Backoff.** After a failed attempt, the leg's `retry_after` is now plus `backoff_s`,
    multiplied by a uniform factor in [0.9, 1.1]. Until then the leg's `retry` prerequisite is
    unmet (R-BTN-120): a claim or `advance` into the leg is refused `backing-off` (§6.6), and
    `baton leg why` shows `attempt: <n> of <max>`. The alarm clears the block at `retry_after`,
    and `unblocked` follows (R-BTN-77). A backoff on one leg does not stop the ticket's other
    legs. A provider at capacity ends the leg `released:provider-exhausted` (§9.4), never a
    retry: it counts no attempt, raises nothing, and the leg waits the growing backoff R-BTN-76
    states.
  - **Exhaustion.** When the failed attempts reach `max_attempts`, or when the type is
    non-retryable:
    - Baton holds the ticket (`hold_reason` `attempts-exhausted` or `non-retryable:<class>`),
      logs the reason and raises `baton.retries` (R-BTN-163). For a non-retryable failure, the
      decision shows the validated end detail or error message, falling back to the class.
    - When the policy names `exhausted`, Baton instead queues that leg (`next_source: baton`),
      held until the station changes (R-BTN-83), and raises nothing. A non-retryable type always
      holds.
    - `contract-input` holds at once, is not an attempt and raises `baton.contract`.
    - `lease-lost` counts once per distinct runner.
    - An unanswered `attempts-exhausted` hold on a live ticket becomes eligible for one
      automatic retry when its age reaches the owner setting `exhausted_retry_s` (whole seconds,
      1–2592000, default 86400, R-BTN-66). The alarm lifts the hold, records the retry, resets the
      attempts and makes the failed, still-queued leg available through the usual gates. The
      retry decision stays open until the leg succeeds, the ticket closes (R-BTN-12), or an owner
      answers it. A counted failure of that retry holds immediately and cannot time out again.
      An owner's `park` ends the decision and keeps or sets a hold; `retry` restarts the normal policy.
  - **Runner faults (S-BTN-336).** The repository's `runner_faults` owner setting (R-BTN-66)
    is `{tickets, window_s}` (2 to 100 distinct tickets, 1 to 86400 seconds); `null` or no
    setting uses 3 tickets in 900 seconds. Each retryable `released:cannot-finish:*` end
    uses its own repository's setting to test a rolling window ending now. The window counts
    distinct tickets across all repositories on the key, including already attributed ends
    that still fall in the window. If it qualifies, Baton keeps the ends in history but removes
    their charges, recomputes automatic retry state from surviving charges and lifts any
    exhaustion hold that no longer follows from them, recording the burst on the correction.
    Where the surviving charges no longer support an exhaustion, the timed retry it was given is
    an ordinary attempt. A renumbered ticket (R-BTN-147) is counted, and corrected at its
    present id, over the claims of every id it has had, as is its displaced leg's delay; its claims keep theirs. Owner actions, an answered retry decision among them, and non-retryable
    failures retain their normal handling.
  - **Runner admission.** A re-key (R-BTN-117) carries the key's fault state and open notice to
    the new key. A first burst backs off the key for five minutes; a new burst
    doubles that delay up to one hour. A qualifying window with no already attributed ends is
    a new burst, as is one that meets the threshold on ends at or after the last admission
    deadline alone. Other qualifying ends are credited without extending the backoff. Until
    that deadline, new claims on the key are refused `runner-backing-off` with `until`;
    existing claims may continue. An accepted leg outcome clears admission backoff and
    resets its delay: the next qualifying end starts at five minutes again. Neither pending
    nor attributed ends leave the window on an outcome. The notices follow R-BTN-163.
  - **Owners' bounds.** The owners' `retry` setting, a Baton setting (R-BTN-66), bounds every
    policy: `{max_attempts, backoff_s}`, a ceiling on the first and a floor under the second,
    applied field by field as the stricter of the course's policy and the owners' bound. The
    defaults, which a repository with no setting has:

    | Bound | Default |
    |---|---|
    | default policy | `max_attempts` 3, `backoff_s` 3600 |
    | ceiling `max_attempts` | 10 |
    | floor `backoff_s` | 60 |
    | floor types, never retried | core's `capability`, `spec`, `contract-input` |

    - `baton course test` warns where the bounds cut a course's policy back, and the course's
      view shows the policy in force.
    - The floor binds hard on core's built-in types. A course's own type is retried as its
      declaration says, so `baton course test` warns when a floor type is not declared. An owner
      who needs a hard bound sets `max_attempts` 1.

### 7.5 Deadlines

- **R-BTN-167 (two clocks on a leg: a deadline on its run, and the stalled notice).** `status: partly B-60 B-61 B-352`
  - **`deadline_s`**, optional on a leg (60 s to 604,800 s): how long one run may take. The clock
    starts at the `advance` that starts the run, by Baton's clock, and the instant is the claim's
    `deadline_at` (R-BTN-90). A leg with no `deadline_s` has no deadline: Baton relies on the
    lease (R-BTN-9) and the owner's Stop (R-BTN-119). A person leg carries none.
  - **The stalled time** is 72 hours, a constant: how long a ticket's selection may wait (a
    `wait` verdict, R-BTN-205) before Baton raises `baton.stalled` on the ticket (R-BTN-163). The
    clock counts from the first `wait` verdict at the ticket's station, only while its latest
    verdict is a `wait` — not while Baton itself holds the ticket or a claim runs it — and
    restarts when the ticket's station changes.
  - **A person leg's `expires`** (R-BTN-116) is the one other instant Baton holds per leg; a
    person leg has no stalled time.
  - Baton fires the `stalled` and `expires` instants from the alarm, once each. They are owner
    state (R-BTN-88): an instant restarts only when the ticket's station changes, never when a
    Baton moves. A deadline lives in its claim alone and dies with it.

- **R-BTN-90 (the deadline in a claim).** `status: built B-60` Baton cannot stop a runner. It takes the claim away and
  tells the runner to stop, and fencing makes a runner that ignores it harmless (R-BTN-19,
  R-BTN-26).
  - **Arming.** The `advance` that starts a leg with `deadline_s` sets the claim's `deadline_at`
    to now plus `deadline_s`. The next `advance` and the claim's end clear it.
  - **Finishing is not the end.** When the script's `run` returns, the runner sends an immediate
    heartbeat out of its cadence with `legs_finished: [{claim_id, seq}]`, the run's claim and its
    `claim_legs.seq`, before validation, `close` and any wait under the claim. The heartbeat
    processes it before it delivers messages:
    - a `leg-timeout` release still pending for that leg is withdrawn (the message set `expired`
      with `withdrawn: 'leg-finished'`, a `leg-timeout` event logged with `{withdrawn: true}`); a
      release already delivered stands;
    - a `deadline_at` still armed is re-armed to now plus 40 minutes, once per leg run
      (R-BTN-149).
  - **At the deadline.**
    - The alarm queues the holder a `release` with reason `leg-timeout` and logs `leg-timeout`.
    - The runner aborts the leg at its next safe point, writes its hand-off and ends
      `released:leg-timeout`, a failed attempt (R-BTN-122).
    - A delivered `leg-timeout` release left unacknowledged for 15 minutes is reaped by the
      alarm with a fence, actor `alarm:leg-timeout` (R-BTN-19), and counts as the `leg-timeout`
      end would.
  - The heartbeat response (§14) and the dashboard's claim row carry `deadline_at`.

### 7.6 Calls

- **R-BTN-165 (a call leg runs a course and waits for it).** `status: specified B-62` Not built: the validator refuses
  `"kind": "call"`. A leg that files children declares `spawns` (R-BTN-111) and reports them
  (R-BTN-86); a ticket that waits for other tickets does so by a `ticket` prerequisite
  (R-BTN-120). The design is in the [conditions proposal](../proposals/conditions.md).

### 7.7 Cancellation

- **R-BTN-168 (supersession, lifetime and the cancel leg).** `status: specified B-65` Not built. A ticket its source posts
  withdrawn closes `withdrawn` (R-BTN-74); Baton supersedes no ticket and queues no `cancel` leg.
  The validator accepts a `spawns` declaration's `"lifetime": "parent" | "station"` and nothing
  reads it. The design is in the [conditions proposal](../proposals/conditions.md).

### 7.8 The outbox

- **R-BTN-171 (the outbox).** `status: specified B-64 B-152` Not built: Baton queues no outbox entry and no runner delivers one.
  The repository policy's `outbox` section is checked and stored (R-BTN-188). The design is in
  the [conditions proposal](../proposals/conditions.md).

### 7.9 Standard handler courses

No handler course ships. The design of `ask`, `deliver` and `announce` is in the
[conditions proposal](../proposals/conditions.md).

### 7.10 Leg events

- **R-BTN-198 (leg events: what Baton tells a running leg).** `status: specified B-260` Not built: the runner
  stops a leg as R-BTN-119 says and hands it no event. The design of the
  `ticket.changed` and `release` events is in the
  [conditions proposal](../proposals/conditions.md).
