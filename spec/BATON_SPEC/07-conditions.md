---
title: "7. Conditions"
description: "A leg that cannot go on alone (it needs a person, it hit an error or it has something to report) raises a condition."
---
## 7. Conditions

A leg that cannot go on alone (it needs a person, it hit an error or it has something to report)
**raises a condition**. Baton records it and lists the open ones under **Needs you**, and raises
conditions of its own the same way. This section also defines **retries** and the **deadline** on
a run.

Not built, and specified in the [conditions proposal](../proposals/conditions.md): calls,
cancellation, the outbox and the `ticket.changed` leg event.

Not built either, each a design its rule below still states:

- `reraised` (R-BTN-163): a recurrence is recorded as a new entry.
- The per-leg `retry` policy, its `exhausted` leg, `backoff`, and the `retry`
  prerequisite with `baton leg why` (R-BTN-122). The one policy is the owners' `retry` setting,
  `{backoff: {first_s, factor, cap_s}, max_failed}`: the arena backoff and the failed attempt that holds.

Built and retiring, each noted where it is stated: `hitl` and a course's `suspend` declarations
(R-BTN-160, B-564); the dependency suspension and `baton.dependency` (R-BTN-71, R-BTN-163,
B-564); the ends `released:provider-exhausted` and `released:provider-suspended` (§9.4, B-549).

### 7.1 Raising a condition

- **R-BTN-160 (conditions: typed, declared, raised by any leg).** `status: partly B-55 B-523 B-564`
  - **Type.** A condition is a typed event that a running leg raises. Its type matches
    `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$` and is at most 64 characters long. The dots form a
    hierarchy: `warning.flaky-test` is a `warning`, so a declaration for `warning` covers it.
  - **Standard types**:

    | Type | Disposition | Raised by |
    |---|---|---|
    | `warning` | `notify` | any leg |
    | `interact` | `notify` | a leg (R-BTN-195) |
    | `error` | `interrupt` | any leg; core's classes are `error.transient`, `error.capability`, `error.spec`, `error.blocked`, `error.contract-output`, `error.contract-input` and `error.needs-person` (R-BTN-195) |
    | `baton` | per sub (R-BTN-163) | core only |

    Any leg may raise a standard type, or a subtype of one, without declaring it. `baton` and
    `baton.*` are core's alone: the validator refuses a course declaring them and Baton refuses a
    leg's raise of them (`invalid-params`). A leg may narrow what it may raise: `"conditions": []`
    allows none and `"conditions": ["warning"]` allows only warnings.
  - **Retiring** (B-564). Built and going: the standard type `hitl` (disposition `suspend`, any
    leg); a course type's `suspend` disposition and its `wait_s` (0 to 900, read by nothing); a
    leg's `suspend` raise, listed under Needs you with a `url` kept only under R-BTN-92's link
    rule, which closes only when its arena is retired (R-BTN-47); and the validator's
    refusal of an autonomous leg naming a `suspend` type.
  - **Declaring.** A course declares its own types in the course file (R-BTN-69):
    `"conditions": {<type>: {"disposition": "interrupt" | "notify",
    "restarts": {<id>: <description>}, "default": <id>, "retryable": <bool>, "description":
    …}}`. Only `disposition` is required, and a subtype may instead inherit it from its nearest
    declared or standard ancestor. A restart id matches §12.3's decision-id pattern. A leg that
    needs a person asks as §7.2 says, never by a condition that waits.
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
    | `suspend` | core's `baton.*` alone (R-BTN-163): the condition stays open under Needs you until it is resolved or its cause ends |
    | `notify` | The raise is recorded and returns at once, and the leg goes on |

  - **Reported before it takes effect.** The runner reports each raise with `POST
    /v1/runner/claims/{id}/conditions` and the body `{type, disposition, restarts?, default?,
    severity?, url?}`.
    - The body holds filter fields only (R-BTN-33), never the subject or the body, which stay
      with the runner.
    - Baton takes the disposition from the standard table and the course's declarations, never
      from the report. It refuses a raise from a claim running no leg (`invalid-params`).
    - An `interact` condition's `url` is Baton's own (R-BTN-195). No other condition carries one.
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
- **R-BTN-195 (an interaction request asks a person into the leg's session).** `status: partly B-234 B-523 B-459 B-332` A leg that wants
  a person raises `interact`; the person joins the leg's agent session in its harness's own UI,
  and everything they and the agent say passes there, never through Baton.
  - **Autonomous legs.** A leg declared `"autonomous": true` (R-BTN-69) never asks for a person:
    it may raise no `interact`. The validator refuses `autonomous` beside a `conditions` list
    naming it, and on a person leg. When the leg cannot go on without a person, it raises `error.needs-person` (R-BTN-160),
    its trace in the leg log (R-BTN-128). The executor's brief carries the flag as a hint
    (R-BTN-107). An autonomous leg is view only: a join to its session is `view` (R-BTN-113).
  - **A leg that needs a person routes to one.** A leg may declare `"needs_person": <leg>`, a
    person's leg (R-BTN-116) of the same course. Its `error.needs-person`, raised in a run that
    started where that person's leg leaves, ends the claim `released:cannot-finish:spec` as
    R-BTN-160 says, resting at the run's departure (§9.4), but it is no failed attempt and sets
    no hold: the retry policy never sees it (R-BTN-122), and Baton queues the person's leg in
    the transaction that accepts the end, `next_source: baton` (R-BTN-83), in place of the leg
    that raised it. The end carries the error's `message` as its `detail`, cut to 200
    characters (§9.4), and that `detail` is the question (R-BTN-116). Raised in any other run,
    or by a leg that declares no `needs_person`, it is a non-retryable failure as R-BTN-122
    says.
  - **The raise.** A run that serves a join request raises it as R-BTN-374 says. `interact` is refused on the channel with the reason when the leg is
    autonomous, has no `max_duration` (R-BTN-167), or its run has no session link Baton holds
    (R-BTN-113). Baton sets the condition's `url` to that link, `claim_legs.session_url`, and
    ignores any the runner sends. A run holds one open `interact` at a time: a new raise closes
    the open one (outcome `superseded`).
  - **Delivery.** The condition is listed under Needs you with its link until it closes, and a
    delivery runner sends it from Baton's list (R-BTN-163).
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

### 7.2 Asking a person

A leg asks a person in one of two ways. It ends, and a person's leg holds the question: a
finishing `advance` that queues one (R-BTN-63), or `needs_person` (R-BTN-195); the person's leg
is R-BTN-116's. Or it raises `interact`: a person joins its session, and Baton waits on nothing
(R-BTN-195). No condition a leg raises waits for an answer.

- **R-BTN-161 (no handler course).** `status: built` Baton binds no condition to a course and
  files no handler ticket: a condition is listed under Needs you and answered there (R-BTN-163);
  a leg asks a person only as §7.2 says.

### 7.3 Needs you and Baton's own conditions

- **R-BTN-163 (Needs you: open conditions, waiting people, and core's own).** `status: partly B-56 B-57 B-195 B-352 B-524 B-543 B-564 B-487`
  - **Needs you**, which the dashboard's Conditions screen draws (§11.4), lists, until each
    closes:
    - every open condition, with its type, restarts, default, detail and `url`;
    - every queued person's leg, with its question (R-BTN-116);
    - every open decision a ticket's sync posted (§13's `ticket_decisions`), with its question
      and what each option does. The ticket's page draws the same decision.

    An administrator's session answers a posted decision only with an option that grants runs or
    holds the ticket, acts its role already has, and the record names the administrator. Every
    other option, one that waives a review for example, is the owner's word: it takes an owner
    key (R-BTN-57), and the page shows the command instead of a button.

    Entries are ordered by severity, then by age. No rule outside §7 has its own Needs-you
    listing: a rule raises a condition `baton.<sub>`. The computed sync diagnostics
    (R-BTN-94) are listed alongside them, not as stored conditions.
  - **A wait reaches a person through its stuck end.** A ticket that waits on another (R-BTN-370)
    is no Needs-you entry for that wait (R-BTN-120's `baton.prerequisite-*` aside): its block
    shows it blocked on its target. A ticket's **entries** here are its open conditions and its
    queued person's legs. Arena notices belong to no ticket.
    A ticket is **stuck for a reason of its own** while it has a hold (R-BTN-12, any
    `hold_reason`) or an entry other than `baton.dependents-on-hold`; such a ticket is a **stuck
    end**, and a ticket is **stuck** while it is one or waits, through a chain R-BTN-370's walk
    follows, on one. Nothing else makes a ticket stuck: an unmet outside need without an open
    condition and another arena's ticket are reported by R-BTN-120's prerequisites read, not here.
    - **The waiting tickets go on the nearest stuck end.** Each entry on a stuck end carries
      `waiting`: the tickets whose chain reaches it passing no other stuck end, with their count,
      up to 50 ids, and `truncated` where R-BTN-370's walk stopped short (the count then a lower
      bound). The Inbox, conditions list and individual condition read use this same projection.
      An evaluated empty set is `waiting: {count: 0, ids: []}`. Closed conditions, arena
      notices and entries outside a stuck end omit `waiting`, even when another condition
      on the same ticket is open. A ticket waiting on several targets is listed under each stuck end one of its chains
      meets first, and on each of that end's entries. The ticket read names a waiting ticket's
      nearest stuck ends in `stuck_on` (§14). Both are computed when read, the stuck ends once per
      read, from the dependency index, the holds, the open conditions and the queued person's
      legs, never stored.
    - **A hold alone.** A stuck end with a hold, no other entry and a ticket in its `waiting` has
      `baton.dependents-on-hold`, a `notify` on it, unless the hold is `parked` or was kept by an
      owner's `park` on a condition of the ticket (the tables below) and no ticket in its `waiting`
      started waiting — its block's `since` (R-BTN-75) — after that park; so a park answers for the
      waiters it could have listed, and a later one is asked about. Its restarts are `unhold`, which lifts the hold as R-BTN-12's
      does, and `park`, which sets `hold_reason: parked`. Baton evaluates it once per transaction,
      after the last row change, in each transaction that changes the ticket's hold or entries or
      a wait on a chain ending at it, and closes it when it no longer applies.
  - **Core's own conditions** (`baton.*`) are raised by Baton in the transaction
    that finds the cause. They sit on the ticket, arena or runner concerned, or on the tenant
    when none applies.
    - **`baton.person-need`** is a `notify` on the ticket, raised when a leg posts a person need
      (R-BTN-120). It carries the posting leg and run, need index and text, and is listed by the
      person filter for delivery. It closes when the need is acknowledged, the source replaces
      the leg's declarations, or the ticket leaves the board. The need itself owns the block.
    - **`baton.unsupported`** is a `notify` on the ticket, raised at the unsupported end
      (§9.4). It names the runner, its client build and the unsupported entry, and links the
      refused outputs' archive when reported (R-BTN-20). It does not impose a hold or backoff;
      the retry policy owns both (R-BTN-23).
    - **`baton.retries`, `baton.contract` and `baton.stalled`** have disposition `suspend` on the
      whole ticket and no default, so they never resolve themselves. An owner resolves one with
      `retry` or `park`:

      | Condition | Raised when | `retry` | `park` |
      |---|---|---|---|
      | `baton.retries` | the retry policy holds the ticket (R-BTN-122) | clears the hold and the backoff | closes the condition and keeps the hold; nothing is raised again while it stands |
      | `baton.contract` | a leg's input fails its schema, holding the ticket `non-retryable:contract-input` (R-BTN-82); its producer is re-run in git, then `retry` | as above | as above |
      | `baton.stalled` | a ticket's selection has waited (a `wait` verdict, R-BTN-205) for the stalled time (R-BTN-167); it closes by itself when a verdict queues a leg | closes it and restarts the clock | sets an owner hold `hold_reason: parked` and closes it |

      Any owner act that clears the hold under a `baton.retries` or `baton.contract` condition
      closes the condition, R-BTN-12's unhold included.
    - **`baton.no-progress` and `baton.dependency`** are core's other `suspend` conditions, each
      on the whole ticket with no default, open until an owner resolves it or its cause ends.
      While open it holds a `condition` block (R-BTN-120), the question about a leg without runs
      left only while that leg is queued. Core alone raises them; no sync post or course names
      either (§4.4).

      | Condition | Raised when | Restarts |
      |---|---|---|
      | `baton.no-progress` | a ready queued runner leg has used its `max_runs` (R-BTN-63) | `grant` restarts that leg's count (R-BTN-63); `park` sets an owner hold `hold_reason: parked` |
      | `baton.no-progress` | two consecutive ended claims suspend at the same station with unchanged accepted station, path, queued leg, waits, open conditions and answers, bars and restarts of a run count (§13's `run_restarts`); suspensions waiting on a check or fact (R-BTN-72, R-BTN-205) do not count | `retry` allows one more claim (another unchanged suspension raises it again); `park` sets an owner hold `hold_reason: parked` |
      | `baton.dependency`, retiring (B-564) | a dependency suspension (R-BTN-71), its `ref` the target ticket; its cause ends when the target reaches an end station or its source shows it closed | `depend`, `go-on` and `park`, as R-BTN-71 says |

      The question about a leg without runs left stays open, under the same id, while that leg
      has no runs left and the ticket rests at that station, whichever leg is queued. Another
      runner leg the sync queues at the station (stale tests queue the gate again) is offered
      meanwhile. A question about that other leg replaces it.

      A `baton.no-progress` names the station, the leg and, for a repeat, both claim ids. A
      change to the compared state closes a repeat and lifts only its own block. Raising it spends no
      run or round and restarts no count. Unaccepted posts, runner explanations and changes
      outside Baton's record do not change the comparison. Both are listed under Needs you as
      every open condition is, and answered as *Resolving* says.
    - **`baton.missing-next`** is a ticket `notify` (R-BTN-83) with no default. It offers
      `queue:<leg>` for each runner or person leg leaving the current station with runs left
      (R-BTN-63); fact legs and reconcile legs are queued by their own rules (R-BTN-203).
      The answer queues that leg at the same station through the normal gates and closes the
      notice; `park` holds the ticket as `parked` (R-BTN-12) and closes the notice while the hold stands.
    - **Every other core condition** is a `notify` condition `baton.<sub>`, where `<sub>` is the
      reason the rule that raises it names. Every rule that raises one names it; nothing else
      lists them.
      - It carries a `detail` of identifiers and numbers only (§12.3). Arena notices have a
        null `ticket_id`. The upgrade backfills standing causes, with age-based capability
        notices raised by the first eligible alarm.
      - It closes when its cause ends, including the queue-health advisory (R-BTN-79). One raised within an hour of an earlier one of the same
        `(type, ticket, ref)` closing is the same entry, its `detail` counting the raises
        (`reraised`).
      - **`baton.old-form`** (B-563, courier retirement) is one arena-level warning evaluated
        on the alarm. Its detail counts distinct registered personal courier keys
        (`personal-courier`) and distinct runner sessions whose latest accepted heartbeat in
        the last day supplied `couriers`, even an empty list (`runner-heartbeat`). A session
        counts in the arenas its key is still granted on. Revoked keys do not count. It closes
        when neither form remains and is removed with the courier.
      - `baton.runner-faulting` is one notice per runner key in each arena with an
        attributed end (R-BTN-122); a leg outcome on the key closes its notices. On attribution
        or recovery, Baton evaluates `baton.fleet-faulting` in those arenas: one notice
        when at least two different keys have unresolved bursts in the arena's window
        measured from now, closed otherwise. Both notices group only that arena's
        validated end reasons and error types, most frequent first, never error messages.
  - **Resolving.** A `baton.*` condition is answered only through Baton's own authenticated
    surfaces: `baton ticket resolve <ticket> <restart>` (R-BTN-127), or an owner's or
    administrator's dashboard session on the condition's resolve page,
    `/repositories/{repository}/conditions/{condition}` (§11.4), the registry action
    `ticket.resolve` (R-BTN-155); never a delegated key (R-BTN-130). `GET
    /conditions/{condition}` is answered by the front with `302` to the resolve page when the core
    finds the id among the session's arenas; otherwise it serves the shell, which shows
    sign-in to the signed-out and `not-found` for no such id and for another arena's alike.
    Nothing in git is read for a `baton.*` condition, and Baton files no ticket for it.
  - **Legacy delivery runners (until R-BTN-58's notifier cutover).** How a person learns of an entry is a delivery runner's: any runner, or
    a process with a key granted on the arena, that polls the list and sends each entry it
    has not yet sent by whatever channel it has, outside Baton. An `interact` entry is sent as its
    ticket, leg and `url`, and nothing the leg wrote. Core records delivery only from a notifier
    (R-BTN-209). The delivery poll for session capabilities (R-BTN-113) is
    `GET …/conditions?open=1&type=interact`, which includes open interaction subtypes. Only a
    runner key explicitly authorized for delivery on that arena by its grant approver
    (R-BTN-188) gets the capabilities in this poll. Set `deliver_interactions: true` when
    writing the grant (R-BTN-58); `false` means no delivery authority. General reader access and
    runner-declared capabilities never authorize delivery. An arena with no delivery
    runner has the dashboard and the CLI. The proposed notifier takes delivery over
    (R-BTN-209).
  - **Reading the list.** `GET /v1/repositories/{repository}/conditions` lists the arena's
    conditions, filtered by `open=1`, a `type` prefix and `ticket`, 100 per page with a cursor.
    Any key granted on the arena, an owner of it or an administrator may read it. The
    registry action is `condition.list`. `baton decision list` (R-BTN-127) prints what waits on a
    person; it marks nothing, and `--watch` asks once a minute.

- **R-BTN-207 (verified channels and personal preferences).** `status: specified B-486`
  A person administers their own channels and preferences (R-BTN-206).

  Each channel kind says what the person supplies:

  | Channel | The person supplies | Secret? | Sent with |
  |---|---|---|---|
  | ntfy, a public server | the topic | **yes**: knowing it is posting to it | nothing else |
  | ntfy, with access control | the topic | no: an address | the notifier's write-only account |
  | Slack | their Slack user id | no: an identifier | the team's bot token |
  | Email | their address | no, but personal data | the team's SMTP |
  | A personal webhook | its URL | **yes** | nothing else |

  **Verification binds the destination in one arena.** The binding is the person, channel,
  sending arena, current channel revision and, for a secret-backed channel, the version of the
  live secret referenced by that revision in that arena (R-BTN-208). No live secret means no
  binding for a secret-backed channel. A new channel starts unverified. Baton assigns a fresh
  channel revision when its kind, destination identifier or secret reference changes, or when
  the channel is deleted and recreated at the same id. That invalidates pending codes and
  verification for that channel across arenas. Replacing or deleting the referenced secret
  invalidates them only in that secret's arena; rewrapping the same bundle does not.

  The arena's notifier mints a code — eight Crockford base32 characters, valid fifteen minutes —
  registers its hash for the binding, and sends it only after Baton accepts the registration.
  A stale binding or a second outstanding code for the same binding is refused `conflict`.
  The person confirms with their SSH key, naming the arena and channel. Baton checks only that
  person's challenge for the current binding in the named arena, with at most five tries per code,
  and records success for that binding alone. The pending routes are in §14.

  Notices and tests use only the current verified binding for the sending arena. A test request
  names the arena and uses the test queue in R-BTN-209. Due work carries the binding to the
  notifier. Before sending a queued notice or test, the notifier checks that the current
  due projection still lists the work for the same binding.
  If it fetches a secret, the fetched version must match the binding, in addition to the checks in
  R-BTN-209. Stale work is dropped, never redirected to a replacement or another arena.

  **A webhook is sent with care.** A notifier posts only to an `https` URL, resolves its host once,
  refuses an address in a private, loopback or link-local network, connects only to the address it
  checked, follows no redirect, and sends at most a
  few requests a minute to one webhook. Verification sends on every channel, email included, are
  limited the same way.

  **Preferences.**

  A person's own settings, plain text, self-serve: which events (interaction requests, person legs
  waiting on them, their tickets closing, conditions on tickets they started) go to which channels,
  and quiet hours. The CLI is R-BTN-127; a dashboard page is deferred. No one else edits them.

- **R-BTN-209 (recipient resolution and notification delivery).** `status: specified B-487`
  - **Recipient.** Resolve the ticket's assignee through verified linked identities (R-BTN-206),
    only to a person on the repository's roster (R-BTN-66) or a person holding one of its owner
    keys. Labels govern answers (R-BTN-204), not recipients. An assignee that cannot be resolved
    to one of the repository's people gets no personal notification. A queued labelled person leg
    on an unassigned ticket appears in Needs you (R-BTN-163) and yields no due event delivery:
    neither a personal notification nor a shared-channel send. Other Needs-you entries with no
    destination are shown rather than sent.
  - **Teams.** A team pulls from Needs you or receives one notification on a shared channel;
    a leg's label does not select a shared channel. Baton never fans an entry out by team
    membership. This rule specifies no escalation.
  - **Notifier.** An external process signs with an SSH runner key whose grant carries the
    notifier duty explicitly authorized by the arena's approvers (R-BTN-58, R-BTN-188).
    R-BTN-58 retires `deliver_interactions` without promoting any legacy grant to the duty.
    The duty does not authorize leg claims. The notifier runs no legs,
    sends no runner heartbeat, and keeps its key and provider credentials on a host that runs no
    legs. General runner grants and declared capabilities grant no notifier access.
    A delivery never answers a leg or closes the entry it notified (R-BTN-116).
  - **Events.** Interaction requests, queued person legs and other open conditions use their
    Needs-you entry ids (R-BTN-163); the condition-on-a-ticket-you-started preference matches only
    when the resolved recipient is its recorded starter. A ticket-source closure (`done` or
    `withdrawn`, not `dropped`; §4.4) also produces due work even without a Needs-you entry.
    Baton records one closure id and the last observed assignee when the live ticket closes,
    before discarding the live row. Repeated closed snapshots do not create more work; reopening
    removes the old closure from due work, and closing again gets a new id. Historical closures
    without a live-to-closed transition produce no work. Closure notices do not appear in Needs you.
  - **One read, no cursor.** `GET /v1/needs-you?due=1` answers notification work from those
    events across the arenas the notifier serves, resolving eligible recipients and preferences,
    and projecting only current verified destination bindings in each event's arena (R-BTN-207).
    Quiet hours defer work; no matching route means no send.
    A current `told` attestation suppresses further sends to that person for that event in that
    arena, not a later closure of the same ticket. A notifier keeps no cursor: it
    reads, sends, attests, and reads again a minute later; a restart or a second notifier needs no
    place carried over, and two that race may both send. The one thing it keeps on its host is the
    highest version it has seen of each secret (R-BTN-208).
  - **Test sends.** Baton gives each accepted test request a fresh id and stores it against the
    current verified binding in the named arena (R-BTN-207). The due read lists pending tests
    separately from events, with their request ids and bindings, only while the binding is current.
    Test sends use the same send limits as notices.
    After the provider accepts a test send, a currently authorized notifier for that arena
    acknowledges that request id (§14). Baton atomically removes only the matching pending
    request in the authenticated arena; acknowledging an absent id there is a no-op. Once
    acknowledged, the test is absent from subsequent polls, including after notifier restart.
    A failed send is not acknowledged and may retry while the binding is current.
    Invalidated requests are discarded, never rebound. A race or crash
    before Baton accepts the acknowledgement can result in a duplicate send. Test completion
    changes neither channel verification nor any event's delivery attestations, retry state or
    silent-notifier timing; tests do not themselves produce those attestations or conditions.
  - **The notifier's word.** For each event it worked, a notifier attests `std:notified@1`
    (R-BTN-110, R-BTN-181), using the event's id as `entry`. Needs you shows who was told for its
    own entries.
  - **A silent notifier is a condition.** Where the arena lists a notifier key, an event unattested
    for 15 minutes after becoming due raises `baton.notifier-silent` on the arena. A recipient attested only
    `unreachable` is due again after 15 minutes, then hourly, so a channel the person fixes is used;
    Needs you shows them unreachable meanwhile for its own entries.
  - **Channels awaiting verification** are read too, by the same notifier, only to send their codes;
    nothing else is sent to them.

  For a channel that needs a secret, the notifier also:

  1. **Fetches** the person's sealed secret for that arena.
  2. **Decrypts** it with its notifier key.
  3. **Checks the signature** against the person's SSH keys as Baton lists them, and checks every
     field: the instance and the arena are its own, the person is the recipient, the name is the
     channel's, the purpose admits notifications, the bundle's hash is `inner_hash`, and the inner
     version equals the outer one and is not lower than the highest it has recorded for that
     person, repository and name, which it keeps on its host. A failed check drops the secret,
     sends nothing on that channel, and for event delivery lists the person as `unreachable`.
  4. **Sends**, with the team's channel credential where the channel needs one, and keeps the
     plaintext in memory only for the send.

### 7.4 Retries

- **R-BTN-122 / R-BTN-23 (retries: the default handler of `error`).** `status: partly B-11 B-523 B-549` `status: partly B-11` The retry policy handles
  every `interrupt` condition but an `error.needs-person` that R-BTN-195 routes to a person's leg.
  - **State.** Attempts are counted **per ticket and leg**, with §9's rules for what counts as a
    failed attempt, in `leg_attempts`: arena, ticket, leg, `attempts`, `retry_after` and
    `last_error_type`. The row resets — `attempts` to 0, `retry_after` cleared — when a run of the
    leg reaches one of its outcomes (a finishing `advance` or an `end: done` reporting it, or a fact arrival of it)
    and when a hold is lifted.
  - **Executor failures.** Host placement and setup ends do not spend a retry (§9.4). If the
    same runner next ends the same ticket and leg host-side after a recovery probe or another
    ticket's session reached `ready`, it reports `released:cannot-finish:transient` instead.
    A successful leg clears that runner's record for the ticket and leg.
  - **Policy.** A leg may carry a retry policy:

    ```json
    "retry": {"max_attempts": 3, "backoff": {"first_s": 3600, "factor": 4, "cap_s": 14400}, "exhausted": "<leg>"}
    ```

    `max_attempts` is how many failed attempts the leg gets before exhaustion; `backoff` sets how
    long after a failed attempt the leg is offered again; `exhausted`, optional, a leg leaving
    the same station that Baton queues instead of holding the ticket. A leg with no policy takes
    the arena's default policy. Whether a type is retried is its declaration's `retryable`
    (R-BTN-160) and the owners' floor; a leg that must not retry a type raises a non-retryable
    type of its own, or sets `max_attempts` 1. A leg that tries again inside its own run loops in
    its script; Baton counts nothing for it.
  - **Backoff.** For step `n` starting at 1, the nominal delay is `min(cap_s, first_s * factor^(n-1))` seconds.
    Retry waits multiply this delay by a uniform factor in [0.9, 1.1] and round to whole milliseconds.
    A replay of the same decision uses the same sample. The arena retry setting accepts
    endpoints from 60 to 2592000 seconds, including fractional seconds, `cap_s` at least
    `first_s`, a finite positive `factor`, and
    `max_failed` from 1 to 10. Its default is 3600 seconds, factor 4, cap 14400 seconds, and a hold
    on the third failure. The leg's `retry_after` is now plus the computed delay. Until then the leg's `retry` prerequisite is
    unmet (R-BTN-120): a claim or `advance` into the leg is refused `backing-off` (§6.6), and
    `baton leg why` shows `attempt: <n> of <max>`. The alarm clears the block at `retry_after`,
    and `unblocked` follows (R-BTN-77). A backoff on one leg does not stop the ticket's other
    legs. An account that cannot serve is never a retry: the runner withdraws the need (R-BTN-72,
    not built, B-549).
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
  - **Runner faults (S-BTN-336).** The arena's `runner_faults` owner setting (R-BTN-66)
    is `{tickets, window_s}` (2 to 100 distinct tickets, 1 to 86400 seconds); `null` or no
    setting uses 3 tickets in 900 seconds. Each retryable `released:cannot-finish:*` end
    uses its own arena's setting to test a rolling window ending now. The window counts
    distinct tickets across all arenas on the key, including already attributed ends
    that still fall in the window. If it qualifies, Baton keeps the ends in history but removes
    their charges, recomputes automatic retry state from surviving charges and lifts any
    exhaustion hold that no longer follows from them, recording the burst on the correction.
    Where the surviving charges no longer support an exhaustion, the timed retry it was given is
    an ordinary attempt. A renumbered ticket (R-BTN-147) is counted, and corrected at its
    present id, over the claims of every id it has had, as is its displaced leg's delay; its claims keep theirs. Owner actions, an answered retry decision among them, and non-retryable
    failures retain their normal handling.
  - **Runner admission.** A re-key (R-BTN-117) carries the key's fault state and open notice to
    the new key. The admission backoff uses `first_s: 300`, `factor: 2`, `cap_s: 3600`,
    with one step per new burst. A qualifying window with no already attributed ends is
    a new burst, as is one that meets the threshold on ends at or after the last admission
    deadline alone. Other qualifying ends are credited without extending the backoff. Until
    that deadline, new claims on the key are refused `runner-backing-off` with `until`;
    existing claims may continue. An accepted leg outcome clears admission backoff and
    resets its delay: the next qualifying end starts at five minutes again. Neither pending
    nor attributed ends leave the window on an outcome. The notices follow R-BTN-163.
  - **Owners' bounds.** The owners' `retry` setting, a Baton setting (R-BTN-66), bounds every
    policy: a ceiling on `max_attempts` and a floor under the initial delay,
    applied field by field as the stricter of the course's policy and the owners' bound. The
    defaults, which an arena with no setting has:

    | Bound | Default |
    |---|---|
    | default policy | the arena default above |
    | ceiling `max_attempts` | 10 |
    | floor `first_s` | 60 |
    | floor types, never retried | core's `capability`, `spec`, `contract-input` |

    - `baton course test` warns where the bounds cut a course's policy back, and the course's
      view shows the policy in force.
    - The floor binds hard on core's built-in types. A course's own type is retried as its
      declaration says, so `baton course test` warns when a floor type is not declared. An owner
      who needs a hard bound sets `max_attempts` 1.

### 7.5 Deadlines

- **R-BTN-167 (two clocks on a leg: a deadline on its run, and the stalled notice).** `status: partly B-60 B-61 B-352`
  - **`max_duration`**, optional on a leg (60 to 604,800 seconds): how long one run may take. The clock
    starts at the `advance` that starts the run, by Baton's clock, and the instant is the claim's
    `deadline_at` (R-BTN-90). A leg with no `max_duration` has no deadline: Baton relies on the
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
  - **Arming.** The `advance` that starts a leg with `max_duration` sets the claim's
    `deadline_at` to now plus `max_duration`. The next `advance` and the claim's end clear it.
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
    - A delivered `leg-timeout` release left unacknowledged for the §9.5 acknowledgment window is reaped by the
      alarm with a fence, actor `alarm:leg-timeout` (R-BTN-19), and counts as the `leg-timeout`
      end would.
  - The heartbeat response (§14) and the dashboard's claim row carry `deadline_at`.

### 7.6 Calls

- **R-BTN-165 (a call leg runs a course and waits for it).** `status: specified B-62` Not built: the validator refuses
  `"kind": "call"`. A leg that files children declares `spawns` (R-BTN-111) and reports them
  (R-BTN-86); a ticket that waits for other tickets does so by a `ticket` prerequisite
  (R-BTN-120). The design is in the [conditions proposal](../proposals/conditions.md).

### 7.7 Cancellation

- **R-BTN-168 (supersession, lifetime and the cancel leg).** `status: specified B-65` Cancel
  means withdrawing the ticket, not setting a hold (R-BTN-12). A ticket its source posts
  withdrawn closes `withdrawn` (R-BTN-74); Baton supersedes no ticket and queues no `cancel` leg.
  The validator accepts a `spawns` declaration's `"lifetime": "parent" | "station"` and nothing
  reads it. The design is in the [conditions proposal](../proposals/conditions.md).

### 7.8 The outbox

- **R-BTN-377 (publisher operation receipt).** `status: built` Baton has an internal store for
  publisher-initiated writes. It queues nothing and makes no forge calls. Within one Baton's
  store (R-BTN-135), the operation key is arena incarnation, originating ticket lineage and
  operation ID, independent of display numbers and reusable as an outbox identity. A target is
  the canonical forge, host, stable repository ID and full ref supplied by the course. The receipt is indexed by
  that resource and by every affected ticket lineage.

  Prepare checks live authority and records the immutable actor, run and claim or manual turn,
  reservation, generation, expiry, policy and evidence revisions, and the exact candidate.
  The candidate digest is SHA-256 over a JSON array of forge, host, repository ID, full ref,
  expected base, approved head, commit and tree, in that order. Authorized readers can recover
  those identifiers. Neither the reservation nor the operation ID is proof of authority.

  Prepare and dispatch check for overlapping outstanding writes in their transactions; several
  preparations can coexist. From `prepared` (revision 1), only a live dispatch or retirement can
  win. Dispatch rechecks current authority through the transactional reservation check and
  commits `outstanding` (revision 2) before granting permission; it refuses to run in an enclosing
  transaction. If cancellation, preemption through cancellation, or expiry wins first, the state
  is `cancelled` (revision 2). If
  dispatch wins first, none of them clears the outstanding write. A lost reply before commit
  leaves the preparation; a lost reply after commit leaves an outstanding write without
  reusable permission. Repeating an identical preparation returns state only; changed inputs
  under the same key are refused. Terminal keys remain for deduplication.

  Resolution is R-BTN-381. Broader admission guards are not connected. No public write API or
  live sender uses the store.

- **R-BTN-381 (publication readback and escalation).** `status: built` Dispatch requires an
  authorized responder and a future deadline. The publisher can report reply loss once to make
  the initial check due immediately; otherwise the first check is due within five seconds.
  The course starts a check on reply loss and resumes from persisted due times on startup and
  subsequent polls. It bounds each source read to ten seconds and submits its scoped observation
  as a currently admitted reader (R-BTN-96). An arena-authorized resolver checks the expected
  revision, scope and observation time in the settlement transaction. An observation can be at
  most one minute old, cannot predate dispatch and cannot be future dated. A read older than the
  current revision or a newer observation can only add safety facts or freeze, not settle or
  spend a retry. Each read attempt is counted at most once. Core does no forge reads.

  Only exact delivery or definitive non-delivery releases the publication receipt's guard.
  Non-delivery requires an authoritative rejection or a durable cancellation before send by
  the sole publisher, with a fence against late completion in either case. Unavailable history,
  a missing receipt, a timeout and an in-flight send do not prove non-delivery. A conflicting
  observation freezes the target and affected work for review. Scoped positive and fenced-negative
  facts survive inconclusive and competing reads and also freeze the target if they contradict
  across observations. Delivery settles only with an admissible handoff through R-BTN-203 in the
  same transaction, using an authorized service writer independent of the reader's authority.
  If the ordinary handoff is refused, the verified facts are retained without settling delivery.
  Replays do not give another arrival, and a fresh
  dispatch needs a fresh identity and the ordinary checks. The audit records resolver, reader,
  times, outcome and opaque evidence reference, never a raw response.

  Uncertain checks back off exponentially from five seconds, capped at five minutes and twelve
  checks; stopping checks does not stop resolution. At the deadline, or immediately on conflict,
  Baton raises `baton.publication-recovery` at the ordinary Needs-you notification boundary
  (R-BTN-163, R-BTN-209). The core tracks the deadline before the dispatch grant commits,
  so the periodic alarm can escalate even if the publisher did not arm an earlier wakeup.
  Startup recovers the deadline from the persisted receipt. A notice, its acknowledgement and deadline
  expiry do not resolve a write. The owning repository's owner key can read redacted status with
  `baton owner publication-recovery`: age, last observation, next check, responder and deadline,
  identified by an opaque operation reference. No endpoint accepts raw forge responses.

- **R-BTN-171 (the outbox).** `status: specified B-65 B-152` Not built: Baton queues no outbox entry and no runner delivers one.
  The arena policy's `outbox` section is checked and stored (R-BTN-188). The design is in
  the [conditions proposal](../proposals/conditions.md).

### 7.9 Leg events

- **R-BTN-198 (leg events: what Baton tells a running leg).** `status: specified B-260` Not built: the runner
  stops a leg as R-BTN-119 says and hands it no event. The design of the
  `ticket.changed` and `release` events is in the
  [conditions proposal](../proposals/conditions.md).
