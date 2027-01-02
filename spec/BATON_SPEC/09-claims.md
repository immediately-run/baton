---
title: "9. Claims"
description: "A claim is a fenced lease on one ticket."
---
## 9. Claims

A claim is a fenced lease on one ticket. Baton owns it outright, as it owns the ticket's course
history and position (R-BTN-39); the ticket's content and closure are git's (R-BTN-35). A claim
is `active` until it ends `completed`, `released` or `reaped`.

### 9.1 The lock and claiming

Publisher operation receipts (R-BTN-377) are separate from claims and do not renew them or
replace the sender's fence (R-BTN-6).

For R-BTN-380, charge each runner claim from grant until it stops counting under
R-BTN-4, including setup, chained legs, waits, and the interval awaiting reap.
Session claims and unadopted legacy claims belong to no runner key. A transfer to
another key settles both keys and begins outside occupancy for the new holder,
without transferring balance. Re-keying a session under the same credential does
not change attribution. Count an open claim on installation or legacy adoption
from first observation, not from its historical start.

- **R-BTN-4 (the lock).** `status: partly B-352 B-580 B-582` At most one `active` claim per ticket, enforced by a partial unique
  index. A claim holds one ticket through a run of its legs. A new runner's claim must fit both
  ceilings, each counting active claims across every arena (a session claim fits R-BTN-372's
  instead):
  - the runner's **`concurrency`**, counting only claims held by that runner. Its heartbeat
    declares it (§8.1): an integer from 0 to 32, default
    1, the runner's own statement of what its host can run, which its host may change while it
    runs (R-BTN-375). Zero takes no new claims;
  - the claiming key's **ceiling**, `max_claims`, counting active claims held by all runners
    of the key in every arena. A claim still counts after its runner's lease times out until the
    claim ends or is reaped (§9.5): an unreaped session can still renew its lease, so elapsed time
    alone does not free room. This is the owners' bound on what one key holds. It is one
    number per key, kept on its credential (§13.2) and set as R-BTN-58 says: 1 to 32, default 32
    (a key a registration token registers starts at the token's, R-BTN-117). A grant says only
    what the key may do in its arena and holds no ceiling of its own. A key no grant binds (a
    bearer or seed key) has 1, which no command changes; a seed key an administrator's grant
    first binds (R-BTN-58) keeps 1 until its ceiling is set.

  A claim past that bound is refused `not-eligible`, rule `max-claims`, checked in the claim's
  own transaction; the refusal names each ceiling it is past and the numbers of each (§14). Lowering a
  ceiling does not end existing claims; new claims wait for room under both ceilings. The
  heartbeat answer (§8.1) and the arena's runner read (§14) show both ceilings and the claims
  they count, as each serves them. Baton counts claims, never a host's resources. Each claim keeps
  its own nonce, legs, stop (R-BTN-119), end, reap and fence, and one claim's release or
  failure touches no other; the lease that keeps them all is the runner's (R-BTN-9).
- **Claiming** (unnumbered). `POST /v1/runner/claim` with a client-generated `request_id` and
  an optional `ticket_id`. A ticket
  Baton has not seen is `not-eligible` (`unknown-ticket`) until a post names it (R-BTN-5).
  - Without `ticket_id`, Baton returns the first eligible ticket in its default order (the first
    recommendation, R-BTN-45, R-BTN-61), skipping a leg whose `human-operator` only an open join
    request would meet; such a claim names no request. With `join_request`, the claim serves
    that request (R-BTN-374), and the response carries it. With `ticket_id`, that ticket if every gate passes, else
    `not-eligible` naming the failed gate. Advice never refuses: a claim against it is accepted
    and logged `advice-overridden`.
  - Every gate is re-checked in the one transaction that commits the claim. A repeated
    `request_id` from the same runner returns the original result, so a lost response never
    yields a second ticket; idempotency is keyed by `(runner_id, request_id)`.
  - **The response**, stated here once, carries `claim_id`, `ticket_id`, `course_id`,
    `course_version`, `station`, `legs` (the queued leg, R-BTN-83), `verdict` (the selection
    verdict that queued it, if any), and the `ctx` for the offered position with its `answers`
    and `ctx_digest`, to re-verify it by (R-BTN-205), `path`, `nonce` (6
    hex, public: written in markers), `snapshot_sha`, `default_branch` (R-BTN-143),
    the ticket's `version`, `ticket_source?` and `last_written_by?` (R-BTN-194),
    `brief?` (R-BTN-194), `scope` (§12.9), `leg_state?` (R-BTN-188), `handoff_url?`, `previous_attempts`
    (R-BTN-24), and on a reconcile leg `evidence: [{ref, kind}]` and `displaced` (R-BTN-39).
  - The runner then reads the ticket from git and re-verifies it (R-BTN-34, R-BTN-5).
- **Coordinated claiming (R-BTN-380).** A key's controller reads advice across its roster via
  §14. Advice is not a reservation. Only the authenticated winning runner and incarnation can
  submit the matching intent. In the claim transaction Baton verifies the generation, round,
  scope, deadline, version and recomputed choice, then checks the normal gates and ceilings.
  The claim, occupied-time witness, signed-control pairing and terminal receipt commit together.
  A changed decision closes stale without a claim or attempt. A single-member scope can select
  in the commit transaction. An empty round can be closed after rechecking the original scope;
  a member with a passing offer that lost is not empty. A receipt is not a lease; recovery uses
  the holder's existing claim and fence. Ordinary claims, preference lists and advice overrides
  retain their contract. Soak distinguishes a coordinated grant and its winner from ordinary
  merged positions and never reports it as an ordinary inversion.
- **One claim runs a run of legs** (unnumbered). A claim runs as many legs as it can.
  - The claim authorizes its offered leg under R-BTN-79. A later start checks station
    pressure and slots in the advance transaction. A refused chain leaves the prior run
    intact: its holder can still finish or suspend with the arrival and evidence.
  - **Built advance request.** `POST /v1/runner/claims/{id}/advance` takes `leg` to start a
    run. If a leg is already running, include `reached` to finish it in the same call. To
    finish and queue a person's leg (R-BTN-116), send `reached` and `next` instead of `leg`;
    this starts no run. Baton checks the edge and the gates before moving the claim.
    A request finishing a run can carry `evidence`, `outputs`, `scope_exceeded` (§12.9),
    `session_url` (R-BTN-113) and `local_order` (R-BTN-202). One starting a run can carry
    `bars` (the tags the holder bars from it, R-BTN-63), `head_sha`, `run_inputs` (R-BTN-84)
    and `start_before` (a start deadline in UTC epoch milliseconds, R-BTN-106).
    Either can carry `course`, at most 4 KB, which Baton accepts and never reads.
    Advance and end ignore unknown body fields, regardless of the client version once
    admitted by R-BTN-197. See §14 for the built replies.
  - **Planned selector contract (not built).** R-BTN-63 specifies separate finishing and
    starting calls for R-BTN-205. A finishing reply hands out `ctx`, `answers` and
    `ctx_digest`, and a start after an arrival carries the `verdict` bound to that handout.
    The planned starting reply includes Baton's advice flags; the course's own advice is
    `rank.mjs`'s (R-BTN-98). The live endpoint does not consume selector verdicts or return
    selector handouts or advice flags.
- **R-BTN-38 (legs are stateless at their boundaries).** `status: built` Each leg reads its input from, and
  leaves its output in, the ticket's repositories and their changes. Nothing a leg needs travels
  through a session's context, so any session can run any leg whose input is in place. What git
  does not carry goes in the hand-off document (R-BTN-44).

- **R-BTN-372 (a person's own session may hold a claim).** `status: partly B-331 B-338` A
  **session claim** is a claim a person holds from their own session instead of a runner. It is
  human-driven: its acts are the person's.
  - **Who may hold one.** A person holding an owner's or member's key of the ticket's arena
    (R-BTN-58, R-BTN-204), signing with it or through their MCP credential (driver `person`);
    and, once the roster is built, a person acting through their roster-scoped MCP credential
    (R-BTN-66, R-BTN-130). Until
    then the person is the key: the claim's person, `chain` (R-BTN-106) and the ceiling below
    read its fingerprint. This admission takes rule 7's place (§6.6). A runner key, a delegated
    key (R-BTN-186) and a dashboard session are `forbidden`: a dashboard holds no checkout to
    work the leg in, the mechanical reason R-BTN-186 asks for. An owner's agent (R-BTN-185)
    signing with the owner's key holds one as the owner, as it does every owner act. A person
    holds at most 2 session claims at once, whatever R-BTN-4's limits (`not-eligible`, rule
    `max-claims`).
  - **Which legs.** A leg whose course says `"sessions": "allow"` (R-BTN-69), else
    `not-eligible` with rule `sessions` (§6.6), at the claim and at every advance.
  - **The gates.** §6.6's gates bind as for a runner's claim, with these differences, which its
    rows for rules 4, 7 and 9 cite: rule 7 is the admission above, rule 9 does not apply, and rule
    4's set is `human-operator` and every capability of a type
    declared `"from": "executor"` (R-BTN-121), and no other. Rule 11 does not apply: a person's
    capabilities take no seat. Rule `isolation` (R-BTN-107)
    reads the claim as `attached`. `chain` counts the person once, whichever form the claim
    takes.
  - **Its moves** are a runner's: `advance`, `end`, `handoff` and raising a condition (R-BTN-160), checked as a runner's are (the
    edge, the run limit, the gates, the outputs and entry requirements, R-BTN-108, R-BTN-109).
    Its report of where its leg reached is the holder's `std:arrival@1`, carried by its finishing
    `advance` or `end` as a runner's is (R-BTN-39), with writer `session` (R-BTN-181), which only
    a session claim's move carries; an attestation the person's key posts outside the claim is
    judged by the writer list as any other (R-BTN-191). A move that
    carries no verdict leaves the next leg to a selection want (R-BTN-205). `baton session
    release` ends it `released:requested`. Its answer to the claim carries the brief: the
    ticket's path and title, the leg, the hand-off (R-BTN-24), the names of the outputs the leg
    returns, its branch (R-BTN-25) and its scope (§12.9), with the claim's `snapshot_sha` and the
    paths of the leg's instructions and output schemas there, which the person's client reads
    from git as a runner does (R-BTN-143); Baton reads no file for it.
  - **Its lease** is renewed by every call on the claim and by `claim.renew {claim_id}`. The
    claim names its length, `lease_timeout_s`, clamped as R-BTN-9 clamps a runner's. Every answer on
    the claim carries the claim's state and its pending messages (a release, a stop, R-BTN-119),
    which are addressed to the claim rather than a runner. The call that delivers an owner's
    release or a stop ends the claim `released:requested` in its transaction; the work stays on
    the branch. At the leg's run deadline Baton ends the claim `released:leg-timeout` itself, a
    failed attempt as R-BTN-90 says, with no release to deliver. Its reap is never fence-pending
    (R-BTN-19).
  - **From the person's CLI**, `baton session claim` (R-BTN-127) signs with the person's own key,
    holds the lease with a small process that calls `claim.renew` and serves the leg's channel
    (R-BTN-106) in the checkout, checking each move as a runner does before it forwards it, and
    installs R-BTN-26's `pre-push` fence there, whose holder query answers the person's key.
    The process is no runner, and nothing it runs reaches the person's key.
  - **Over MCP**, with the person's MCP credential (driver `person`, proposed: people §2),
    taking the claim and its moves are tools (R-BTN-130). A forge sign-in session may consent
    to the roster claim scope ([OAuth companion §5](../BATON_MCP_OAUTH_SPEC.md#5-consent));
    only an MCP credential approved for that scope may use it to hold the claim.
  - **A lapse.** A session claim whose lease lapses is reaped (§9.5) with actor `alarm:session`,
    never a failed attempt (§9.4), and its leg is requeued; the next claimant continues the
    ticket's branch (R-BTN-25), and its claim answer names the head the lapsed claim's last move
    reported. A claim over MCP runs no fence, so a push its session makes after the lapse is not
    refused. A next claimant that finds the branch's head elsewhere raises `error.needs-person`
    (R-BTN-195) rather than build on it; R-BTN-203 finds such a push only where its table does.
  - **The checks a runner's stub makes.** The CLI's holder process makes the runner's leg-end
    scope audit (§12.9). Over MCP none is made: the ticket's schema is checked by the sync, and
    §12.9's cross-check covers the person's pushes only where the arena's owners name the
    person's forge login in `runner_pushers`, which also keeps that person's hand acts from
    R-BTN-203's findings.

### 9.2 Holding: the lease and the fence

- **R-BTN-6 (fencing).** `status: built` The sidecar records `last_ok`, the time its last accepted heartbeat
  left. The lease is **lost** when `now − last_ok ≥ lease_timeout − 4 min`, and the sidecar then
  marks it lost in its state file. A lost lease, or a heartbeat response that no longer lists the
  claim, means the session no longer has the claim. On reconnecting, a sidecar whose lease
  was lost ends the claim `released:lease-lost` itself. A runner that starts does the same for
  its host's earlier legacy sessions: every other legacy state file that still names claims whose lease is
  lost by that file's own reading has each claim ended `released:lease-lost` with that
  session's secret, and the file's claims cleared. A file whose lease still holds is a live
  runner on the host and is left alone; a refusal clears the file, and Baton out of reach
  leaves it for the next start. A named CLI installation (§8.3) recovers its own store;
  neither its store nor a retired import source is scanned as another legacy session.
  The named installation applies R-BTN-9's persisted bound before using a recovery heartbeat;
  a successful reply does not authorize an old claim whose local fence already elapsed.
  - A heartbeat refused `session-taken`, `runner-reaped` or `forbidden` marks the lease lost at
    once. `rate-limited` and `quota` do not: the sidecar backs off and retries, but an unaccepted
    heartbeat never renews `last_ok`.
- **R-BTN-26 (every fence check computes the lease itself).** `status: partly B-338` The lease-lost flag is a
  shortcut. Each harness hook and the `pre-push` hook computes R-BTN-6's condition from the
  state file and the **wall clock** (never a monotonic clock), and treats the lease as lost when
  it holds or when the flag is set. When the state file is missing or unreadable while the
  session works a ticket (its git branch matches a course's current or previous
  `branch_pattern`, R-BTN-51), it asks Baton's holder query instead and refuses when Baton
  cannot be reached. The sidecar also checks on its own timer.
- **Independent guard for recoverable executor calls** (unnumbered, S-BTN-384, R-BTN-107).
  The host selects and authenticates a guard outside the replaceable controller, with custody of
  any non-transferable locks. Arm the environment before dispatch with its own expiry at or before
  the earliest of the local fence, leg and stop deadlines. The guard keeps a wall-clock timer of
  its own. Losing either controller or guard does not extend authorization; the environment still
  fences without either process. This does not grant, renew or settle a Baton claim.
  - The authenticated supervisor transfers with a compare-and-swap on the current session and
    generation. Revocation of the previous generation is immediate. The candidate may observe or
    request a safety stop; other mutations wait until the authenticated executor confirms it has
    fenced the prior generation. Check ownership at the effect, not merely when queuing a request.
    Delayed calls, inputs, acknowledgements, timer changes and stops from stale peers are refused.
  - The guard can shorten, but not extend, the armed bound. Cancellation or expiry is terminal;
    neither a pending transfer nor a later executor acknowledgement reverses it. Stop and
    acknowledgement obey R-BTN-145. A lost stop reply or vanished process id is not proof of death.
    The guard retains lock custody until the bound executor confirms the session is stopped; the
    deployment must enforce expiry and retain or reconcile custody independently after guard loss.
    Loss of stop delivery or guard contact must fail closed within R-BTN-145's bound even when
    the armed lease or leg deadline is later.
- **Three fence layers** (unnumbered), each applying R-BTN-26:
  1. On a lost lease the sidecar terminates every process group the harness started for a tool
     call still running; a CLI runner stops the leg (R-BTN-145).
  2. A pre-tool hook denies `git push`, the forge's change-create and merge commands and
     status-changing writes, naming the ticket; the prompt-submit hook adds the notice to an idle
     session's next turn. The agent records what exists in notes (not fenced) and stops.
  3. A git `pre-push` hook in every workspace checkout refuses a push to a ticket's branch from a
     session whose lease on that ticket is lost. For every push to a ticket's branch, whatever the
     local lease says, it also asks `GET /v1/runner/branch-holder?repo=<owner/name>&branch=<name>`
     (the machine key, with `session_name` and the runner secret when the state file has them)
     and refuses when another live runner holds a ticket the branch maps to, a reaped claim on
     one is fence-pending, or Baton cannot be reached. Pushes to the default branch are not
     refused here.

  The holder queries (this one and R-BTN-7's) answer `held_by_other` relative to the runner the
  request names; asked by the key alone, Baton counts every active claim as another's, since
  several runners may share one credential, but for a person's key its own session claims, which
  are its holder's (R-BTN-372); a person's key is also answered `held_by_you`, whether they hold a
  live session claim on a ticket the branch maps to, and their session's `pre-push` hook refuses
  a push to a branch that maps to tickets unless it is true, so a lapsed claim's push is refused. Baton maps a branch to tickets through every
  course's current or previous `branch_pattern`, among tickets whose arena's config repository or
  `repos:` entries reach that repository (R-BTN-140), naming only tickets of arenas granted to the
  key, or for an owner's or member's key the arenas it owns or belongs to, and following former
  paths (R-BTN-141). A branch that maps to tickets of two arenas
  sharing a local id is refused if either is claimed; a course whose ids may collide puts
  `{repository}` in its pattern.
- **R-BTN-7 (status writes are fenced against holders).** `status: built` A tool that writes a ticket's status
  to git first asks `GET /v1/runner/tickets/{ticket}/holder` and is refused (`not-holder`, exit
  10) only when another runner's active claim holds the ticket or a reaped claim on it is
  fence-pending. With no active claim the write proceeds.

### 9.3 Suspending and handing off

- **R-BTN-40 (suspend, don't wait on the lease).** `status: partly B-47 B-274 B-353` The holder decides whether to go on. It
  **suspends** at the station it reached — writes the hand-off, makes sure its last leg left its
  evidence, ends `suspended:<station>` (R-BTN-71) — when a gate or `max_runs` refuses its
  `advance`, when advice says a line the next leg needs is short and it has no better evidence,
  when its selection verdict is not a `run` it may take and R-BTN-72 does not let it wait under
  the claim, or when it must stop for its own reasons. The ticket then waits unclaimed
  and is recommended again, to any eligible runner. A suspension is a completed end, never a
  failed attempt.
- **R-BTN-44 (the hand-off document).** `status: built` Every suspension or release — except a lost lease —
  leaves a hand-off document, written by the leg script's `handoff(ctx)` for a
  successor with none of this session's context: what is done and where; what the next leg
  must do; decisions made and alternatives rejected, with reasons; what the environment needed
  that git does not hold; open questions. The course prescribes its sections and where it lives;
  for a course with changes, a comment on the ticket's primary change carrying a `baton:handoff`
  marker (station it rests at, leg last run), or, before any change exists, the claim's note and
  the branch's top commit message. The station function never reads its prose. A resuming
  session reads the newest hand-off and the resume record (R-BTN-24) first.

### 9.4 Ending a claim

A claim ends with `POST /v1/runner/claims/{id}/end`. Its body, stated here once: `end_reason`,
`reached`, `verdict?`, and as applicable `spawned` (R-BTN-86), `outputs` (an `end: done`
finishing its running leg at an end station only), `detail`, `ended_at_sha` (R-BTN-8; a completed end's only),
`finished_self_loop`, `next` (below), `error` (an `interrupt`'s `{type, message}`, R-BTN-160),
`unsupported` (below), `prerequisite` (R-BTN-126), `scope_exceeded` (§12.9), `session_url`
(R-BTN-113) and `local_order` (R-BTN-202). An end whose `error` is a routed `error.needs-person`
carries its `message` as `detail`, cut to 200 characters (R-BTN-195).

- **`finished_self_loop`** may only be `true`, on a suspension carrying `ended_at_sha` at the
  claim's current station. It reports a completed run when the running leg has that station as
  an outcome in the current graph. If only the pinned graph had that self-loop and the station
  and leg still exist in the current graph, Baton accepts an ordinary suspension at the claim's
  station (R-BTN-71), without recording the run as finished, even if the leg now leaves a
  different station. If a course change removes the running leg or its station before this end,
  Baton refuses the report as `off-graph` and the runner retries as a `released:course-changed`
  end under R-BTN-64, without the flag or completion evidence. Other reports of a loop are refused.
  A finished self-loop leaves its next leg to the end's `next` (below), else to a selection want
  (R-BTN-205): its holder had no `ctx` to select with, so R-BTN-83's arrival left with nothing
  queued does not apply to it.
- **`next` on a completed end** — a finished self-loop or a suspension at an outcome — names a
  runner leg leaving the station the claim rests at with runs left (R-BTN-63), which Baton
  queues in the end's transaction, `next_source: holder` (R-BTN-83), recording the `next` in
  the position's history row; one that names any other leg — a person's, a fact or reconcile
  leg (R-BTN-69, R-BTN-39), one not leaving that station or one with no runs left — is ignored
  and logged, and the end is then one with no `next`, subject to R-BTN-116's person continuation
  for a suspension that finishes a runner leg. A verdict
  the end carries for the arrival, a person's leg queued under R-BTN-116, an owner's route
  and Baton's own transitions (R-BTN-83) come first, and the runner `next` is then ignored and
  logged; R-BTN-83's arrival left with nothing queued applies
  only to an end with neither and no `next`. A holder could instead report the self-loop as a finishing `advance`
  and post a `run` verdict for any such leg (R-BTN-205), so the `next` gives it no reach it lacks. This is
  the interim until the standard courses' selectors ship (B-356), which retires it: a selector
  then chooses the next leg, as `create-pr`'s does after a red conflict marker (R-BTN-131).
- **An end records no arrival that needs a selection** (R-BTN-83). A suspension or release
  rests at the running leg's departure station (R-BTN-71), or at the station the claim's last finishing `advance`
  reached; an `end: done` finishes the running leg at an end station, follows a finishing
  `advance` that reached one, or ends a claim on a ticket the latest snapshot shows closed as
  done (R-BTN-10).
- **`verdict`** is how a holder posts a selection verdict before it lets the ticket go, the one
  way (R-BTN-205, R-BTN-72): on a suspension or release at an outcome, the verdict answering the
  last arrival; on a `stale-board` release at the claim's re-check, the verdict answering the
  offered position, which core records and acts on by a want (R-BTN-5 / R-BTN-34). Each carries
  its `answers` and `ctx_digest`. An `end: done` at an end station carries none.
- `detail` is free text of at most 200 characters under the untrusted-text rule (§12), stored
  and shown, never read; R-BTN-33 names it among its exceptions. A `detail` on a suspension or a
  done end is the end's `detail`, stored on the claim and on the finished run's history row
  beside its evidence (R-BTN-81). A claim the runner releases `cannot-finish` because its leg
  failed carries the failure's last line, masked (R-BTN-144). When a standard agent stub reports
  a failed check or agent exit (R-BTN-131), that line gives the stub's finding first and the
  agent's last non-blank stdout line second, or the finding alone when there is no stdout.
  The stub masks both before clipping either, marks each cut and gives both room within the
  detail limit. Stderr stays in the log. A designated diagnostic, such as a transient check
  refusal, a PR-head recovery or a `.baton/` hand-off, keeps its own detail.
- A `released:unsupported` end carries `unsupported`, the message's `name@version` (at most
  112 ASCII characters, using letters, digits, dot, underscore and hyphen in the name, an
  optional schema namespace, and a decimal version of at most six digits), and the runner's
  `Baton-Client` in `detail`. A script cannot choose this end. On a stamp incompatibility
  (R-BTN-133), the runner names the entry and ends before the leg's first advance, recording no
  run. On a refusal identifying an
  unsupported output (§14), the runner spools the refused outputs (R-BTN-20) and ends without
  outputs or completion evidence. If Baton refuses this end with `invalid-params`, the runner
  ends `released:cannot-finish:transient` with the same `detail`. A runner that encounters an
  unknown `std:` schema locally names the id and says it does not know it; without evidence of
  support being required, this remains a contract fault.
- An output contract refusal on a finishing advance or end carries Baton's message in the
  settling end's `detail`, masked (R-BTN-144) and bounded as above. Retrying a parked end
  settles the same refusal with the original run and masking context.
- Repeating the same end is answered `ok`; a different end on an ended claim is refused
  `claim-ended`.

**End reasons.** This is the one list; other sections cite it. An API 2 session failure is
classified by the host's lifecycle observations, not the exception text or time elapsed. A
failure after `ready` is handled as a leg failure unless the executor reported `lost`. A
host-side end's detail names the last setup phase or `lost`, the step if supplied, and the loss
reason when present, masked and bounded as above. For an abandoned run the detail is on its
history row. R-BTN-122 governs a repeated host-side end.

| End | Status | When | Failed attempt |
|---|---|---|---|
| `done` | `completed` | the course's last leg is done: the ticket is at an end station, or the latest snapshot shows it closed as done | no |
| `suspended:<station>` | `completed` | the holder stops at the station reached (R-BTN-40, R-BTN-71) | no |
| `released:stale-board` | `released` | re-verification from git fails (R-BTN-5, R-BTN-34); the ticket was withdrawn or dropped from the board (R-BTN-147) | no |
| `released:off-branch` | `released` | the runner cannot verify that the registered default branch contains the claim snapshot (R-BTN-143) | no |
| `released:host-placement` | `released` | a session failed before `placed` and `ready`, or API 1 reported a placement failure (R-BTN-107); the claim rests where the leg started | no |
| `released:host-setup` | `released` | a session failed after `placed` but before `ready`, or the executor reported `lost` after `ready` (R-BTN-107); the claim rests where the leg started | no |
| `released:host-check` | `released` | a host check prevented the leg from running (R-BTN-107); the claim rests where the leg started | no |
| `released:unsupported` | `released` | the reader does not support a required protocol entry; the claim rests where the leg started, and a run already started still counts for `max_runs` (R-BTN-63) | yes, retried (R-BTN-23) |
| `released:cannot-finish:transient` | `released` | the environment failed; also an untyped exception, a retryable course `interrupt` type, a `close` that failed three times (R-BTN-72), a session that could not be reattached, an invalid blocked end (R-BTN-126) | yes |
| `released:cannot-finish:contract-output` | `released` | a leg's output failed its schema, its station's entry (R-BTN-82, R-BTN-109), or its course's output contract; held at once | yes |
| `released:cannot-finish:capability` | `released` | the ticket needs what no eligible runner holds; the ticket is held at once, `non-retryable:capability` | yes |
| `released:cannot-finish:spec` | `released` | the ticket or its course contradicts itself; also a non-retryable course `interrupt` type; R-BTN-122 holds it `non-retryable:spec`, or R-BTN-195 routes a routed `error.needs-person`, holding nothing | as R-BTN-122 counts |
| `released:cannot-finish:blocked` | `released` | the leg reports a refusal it cannot remedy by retrying; held at once (R-BTN-122) | yes |
| `released:cannot-finish:contract-input` | `released` | an input failed its schema; held at once, raises `baton.contract` (R-BTN-82) | no |
| `released:lease-lost` | `released` | the holder's lease lapsed (R-BTN-6) | yes, once per distinct runner per ticket and leg |
| `released:blocked` | `released` | a prerequisite failed during the leg, or the account behind a capability it uses cannot serve, the runner's or its executor's end (R-BTN-126, R-BTN-72, R-BTN-107) | no |
| `released:leg-timeout` | `released` | the running leg's deadline passed (R-BTN-167, R-BTN-90) | yes |
| `released:requested` | `released` | an owner's release message, Stop leg, the runner's own stop signal (R-BTN-119, R-BTN-72), a session claim's `session release` (R-BTN-372) | no |
| `released:owner-stop` | `released` | Hold and stop the holder (R-BTN-12) | no |
| `released:floor` | `released` | a guarantee a floor names broke on an arena the ticket reaches, and Baton released the claim (R-BTN-189) | no |
| `released:provider-suspended` | `released` | retiring (B-549): a release message reports that the leg's provider account was suspended | no |
| `released:provider-exhausted` | `released` | retiring (B-549): the leg reports that its provider account was exhausted | no |
| `released:<bar reason>` | `released` | an owner bar that releases holders, with that bar's `reason` (R-BTN-67) | no |
| `released:course-changed` | `released` | the leg left the course under the claim: an `off-graph` refusal or a heartbeat `station: unknown` (R-BTN-64) | no |
| `released:short-wait` | `released` | core ended a claim that neither started a leg nor ended 30 minutes after its last arrival (R-BTN-72); the arrival's selection becomes a want (R-BTN-205) | no |
| reaped, actor `alarm` | `reaped` | the runner was silent past its lease timeout (§9.5) | yes |
| reaped, actor `admin:<fingerprint>` | `reaped` | an administrator's force-reap | no |
| reaped, actor `alarm:unacked-release` | `reaped` | a delivered `release` unacknowledged for 2 hours | no |
| reaped, actor `alarm:session` | `reaped` | a session claim's lease lapsed (R-BTN-372) | no |
| reaped, actor `alarm:leg-timeout` | `reaped` | a delivered `leg-timeout` release unacknowledged for the same 2 hours | as `leg-timeout` |

- Baton writes `released:floor` directly when it releases a claim under R-BTN-189. Explicit
  acceptance as a runner end reason is not built ([B-299](../../tickets/B-299.mdx)). The
  parser classifies a runner's `released:floor` as an owner-bar reason, so the end route
  rejects it unless the arena has a bar with reason `floor`.
- The `cannot-finish` classes are core's built-in `interrupt` types `error.<class>` (R-BTN-160);
  a course's own `interrupt` type travels in `error`. What a failed attempt or a non-retryable
  class triggers is R-BTN-122's.
- **A release** pushes the work done so far, then `close`, then `handoff` (R-BTN-72), except as
  R-BTN-119 and R-BTN-44 say. A holder told to release (a `release` message, §6) stops as
  R-BTN-119 describes, ends `released:<reason>` and acknowledges. `owner-cancel` is read
  as `owner-stop` on legacy release requests and ends until R-BTN-197's `min` reaches the
  first client release supporting Hold-and-stop. The two spellings are equivalent for
  retrying an already-recorded end; the recorded reason is not rewritten.
- Every end records a sync want (R-BTN-94).

### 9.5 Reaping and the fence

- **Reaping** (unnumbered). Baton tracks the exact last service time in memory, from requests
  reaching an unsealed Baton's routes (other than sync-wanted polls) and committed reaper turns.
  It persists a timestamp sample at most once per alarm period and marks it uncertain once,
  on the first newer service in that window. After a restart, an exact sample gives the gap
  exactly; an uncertain one, or one that predates this tracking, bounds it between the time
  since the end of the sampling window and the time since the sample. When the gap certainly
  exceeds the runner's lease, Baton gives its active non-legacy claims a full lease from
  recovery; when it only may exceed it, the grace is capped at one sampling period from
  recovery, so a dead runner's claim is reaped at most that late and a held claim has that long
  to deliver its end. Baton applies either before serving the request or running the reaper.
  That grace applies to silence
  reaping. The alarm reaps once a full lease has passed since the later of the runner's
  `last_seen_at` and the claim's recovery, if any; a session claim's lease runs instead from its
  last call or renewal (R-BTN-372). Recovery does not record a heartbeat or
  change a pending fence. A silence reap makes the claim `reaped` and its pending and delivered
  messages become `expired`. A reap that finds the runner silent sets `reaped_at` only if
  no other claim still holds (R-BTN-4, R-BTN-19). The
  alarm also reaps a claim whose delivered `release` stays unacknowledged for the end table's
  time (§9.4). The reaps commit on their own, before the rest of the alarm's tick: a reap whose
  end cannot be written is passed over, the tick then fails naming that claim after its other
  work, and the next tick tries it again. An administrator may force-reap any active claim from
  the dashboard (`POST /v1/ui/claims/{id}/reap`, confirmed per R-BTN-155), shown the runner's
  last-seen and last-activity times. The next claimant concludes from what git holds and the
  resume record.
- **R-BTN-19 (fence before re-issue).** `status: partly B-79` A claim reaped while its runner was **alive** — a
  force-reap (a retirement's included, R-BTN-47), an unacknowledged-release reap, a `leg-timeout`
  reap — is `fence_pending` with its `fence_incarnation`. A session claim's never is
  (R-BTN-372): no sidecar reports a fence for it, and the CLI's `pre-push` computes the lease
  itself (R-BTN-26). Such a reap sets no `reaped_at`: the runner's next
  heartbeat is answered without the claim, so it can report the fence. A silence reap is not
  fence-pending: every check of that runner already computes the lease as lost.
  - The ticket is not claimable until one of three things. That incarnation's sidecar, with its
    pre-reap secret, heartbeats, is told it no longer holds the claim, and reports it in
    `fenced` (§8.1) — the lease marked lost and its running tool processes terminated; Baton
    logs `fence-cleared`. Or an administrator clears it. Or the runner's last heartbeat is
    older than its lease timeout, or exactly that old; the alarm clears the fence and logs
    `fence-cleared {by: 'timeout'}`. A re-key does not itself clear a fence (R-BTN-14).
  - **Not built ([B-79](../../tickets/B-79.mdx)):** a fixed `fence_deadline` independent of later
    heartbeats and the `baton.fence-pending` condition after 30 minutes.
  - **An administrator's clear.** An administrator may clear a pending fence at once
    (`claim.fence-clear`, `POST /v1/ui/claims/{id}/fence-clear`, destructive and confirmed per
    R-BTN-155, never delegated): the ticket is claimable and its seats free (R-BTN-178), and
    Baton logs `fence-cleared {admin:
    <fingerprint>}`. It is its own action, never a condition restart, and a freeze does not
    refuse it (R-BTN-88). The control is drawn for an administrator only. The dialog shows the
    runner's last-seen time and says what the clear
    gives up: a process the old incarnation still runs can push until its own lease check fails,
    and the next claimant's re-read of git (R-BTN-25) is then the only protection.

### 9.6 Confirming an end

- **R-BTN-10 (confirmation by observation).** `status: partly B-352` A completed end is **unconfirmed** until a
  snapshot observed after it is accepted (R-BTN-62), so the next selection is made over facts
  read after the end. The end's position stands from the moment Baton records it
  (R-BTN-39); confirmation checks its evidence, not where it put the ticket. The first accepted
  ticket-source snapshot observed after a suspension that shows its ticket closed (any `closed_as`)
  or dropped releases the still-unconfirmed suspension, regardless of evidence. Baton records
  `released:ticket-closed` and logs `released` by `sync` with the observation and original end's
  reason and evidence. This does not count as a failed attempt. A held rewrite or a confirm-only
  re-post does not decide ticket membership.

  Otherwise the end is confirmed by the first accepted snapshot whose observation began after
  the end and that:
  - for an end that named `ended_at_sha` (R-BTN-8), a commit or a URL, carries the sync's
    `std:git.evidence@1` for that claim and that evidence with `found: true` — the
    observation's `unconfirmed` list (§4.3) tells the sync which ends wait and what each named.
    It looks for a commit in the home, then in each repository the ticket names in `repos:`,
    and in no other; while the home lists no code repository, only in those under its own
    owner. The sync says `found: false` only where git or the forge answers that the
    object does not exist, for a commit in every one of them, and nothing for evidence it did
    not look at; where git places the ticket is never evidence;
  - for an end that named none, is accepted at all;
  - for `done`, shows the ticket closed as done (`closed_tickets`) or absent, whatever it named.

  Baton sets `confirmed_at` and logs `confirmed`; the sync posts nothing extra.
  An observation lists `evidence` in `required_features` when its `unconfirmed` list is nonempty.
  The sync declares the protocol features it answers in the post's `sync_features`, beside its
  version (`source.cli`). Missing or malformed declarations are read as none. The arena's
  Sync screen shows the last recorded post's CLI version (or that it was not reported) beside
  Baton's recommendation (R-BTN-197). It warns if that post answered an observation requiring
  `evidence` without declaring it. The declaration never affects acceptance or confirmation.
- **Claimable again** (unnumbered). A ticket is claimable only after a snapshot observed after
  its last recorded `end_observation` (R-BTN-126), and never while a completion is unconfirmed. A
  completion unconfirmed 6 hours after `ended_at` (its named evidence attested `found: false`
  or never attested) raises the ticket’s `notify` condition `baton.unconfirmed` on the alarm, with the claim id as its ref and in its detail.
  This does not change confirmation; the condition closes when the end is confirmed or released.
  An administrator may confirm or release it from
  the dashboard (R-BTN-155); a row without a ticket page offers those controls in the list itself.

### 9.7 Attempts

- **Failed attempts** (unnumbered). A claim end counts as a failed attempt exactly where the end
  table says. The count is kept **per ticket and leg** (`leg_attempts`, R-BTN-122), against the
  leg the claim was running or starting, and is the number of failed claims ended after the
  later of the ticket's newest hold-lift `override` event and the leg's last run reaching one
  of its outcomes. What a failed attempt triggers is R-BTN-122's.

### 9.8 Resuming and replaying

- **R-BTN-24 (the resume record).** `status: built` On every claim end, a suspension included, Baton writes the
  claim's `resume_json` from its activities (the runner drains its spool before calling `end`,
  and a close accepted in §9.9's grace that carries `resume` rewrites it): every `resume` object
  an activity's detail carried (the one nested key allowed, §12), the last activity and its
  outcome, the legs run, the end reason and detail, and the transcript pointers. Core reads no
  particular activity kind.
  - The claim response for a ticket with earlier ended claims carries `previous_attempts`,
    newest first, each `{claim_id, status, end_reason, detail, ended_at, ended_at_sha?, resume, legs, arrivals_after?}`,
    `arrivals_after` listing in order any outside arrivals `{leg, ref?}` between that
    attempt and the next claim on the recorded path. They do not count as runs by
    the claimant. Match the exact recorded reference when checking a hand verdict.
    `legs` naming each run's `run_id` (R-BTN-63) and, for a run that finished or gave up with
    one, the `evidence` its advance or end passed. The proposed `BATON_RESUME` data file is not
    built (R-BTN-144). The claim response and leg context also carry `person_answer` when the
    current question has an applied answer: its leg, option, answer time and writer.
  - The ticket history read (R-BTN-81) serves the records pruned to its *reader*, so a claim
    through git continues the change (R-BTN-74).
- **R-BTN-25 (idempotent side effects).** `status: built` Every side effect is keyed by the ticket so a later
  attempt finds the earlier one's work: before creating a branch the claimant continues an
  existing remote branch matching the course's `branch_pattern` (current or previous) for this
  ticket, including one the resume record names — a resume record naming any other branch is
  ignored; before opening a change it reuses an open one from that branch. The activities that
  push or open a change record the branch and change in their detail's `resume`.
- **R-BTN-84 (any leg run can be replayed).** `status: built B-42` `baton leg replay <ticket> <leg> [--run <n>]
  [--against <sha>]` re-runs one recorded run on a runner, without a claim and writing nothing to
  Baton.
  - It reads the run from the ticket's history (snapshot sha, contract version) and its inputs
    with digests from `leg_run_inputs`; a run's inputs record the ticket's `version` and the
    digest of what the source's `read` returned, so a replay fetches the ticket as the run read
    it. Against a `current` source whose version has since moved, replay reports the mismatch
    and refuses; a `pinned` source's version names the bytes themselves. It clones with a
    read-only credential the course's scripts at that sha (which must pass R-BTN-143) and the
    ticket's code at the run's `head_sha`; fetches the inputs and fails on a digest mismatch.
  - It runs `run(ctx)` with `ctx.replay` set, in R-BTN-144's replay environment. The runner does
    not call `close` and records what it would have written.
  - Outputs and would-be writes go to a local replay report, masked as R-BTN-144 masks a leg's
    output; `--against <sha>` compares them with a run of the scripts at that sha on the same
    inputs. A leg with `"replay_safe": false` is refused. Replay reproduces code and inputs, not
    outputs.

### 9.9 Activities and transcripts

- **Activities** (unnumbered). An activity is one thing a runner does under its claim, drawn on
  the dashboard's timeline: `POST /v1/runner/activities` with `{id, claim_id, parent_id?, kind,
  seq?, label?, source, call_id?, started_at, ended_at?, outcome?, detail?}` (detail and label
  under §12's rules).
  - **Kinds** are the claim's course's leg names (R-BTN-134), `other`, or one of core's:

    | Kind | Recorded by | When |
    |---|---|---|
    | `condition` | Baton, on `POST /v1/runner/claims/{id}/conditions` | a leg raises a condition (R-BTN-160) |

  - **Sources.** `skill`: a skill marks a phase with `baton-activity start <kind> [--seq N]
    [--label …]` and `baton-activity end <id> --outcome <o>`. `hook`: harness hooks start and end
    an activity for the commands the course's matchers select, keyed by the harness's tool-call
    id in `call_id`; the post-tool or failure event closes it `succeeded` or `failed`, a denied
    call opens none, and one whose post event never comes stays open until the claim ends. Other
    tool calls are not activities.
  - **Parenting.** The reporter names `parent_id`; core infers none. A `parent_id` naming another
    runner's or claim's activity is refused.
  - **Before a claim.** An activity started with no claim is stored without `claim_id`, checked
    against the step kinds of the courses the runner declares, and linked to its next claim.
  - **Delivery.** Reporters append to the spool (§8.1); activity ids are per runner, so a retry
    is an upsert and no runner touches another's rows.
  - **Ending.** When a claim ends, its open activities close `abandoned` at `ended_at`. For 10
    minutes after, updates that only close its activities are accepted; later updates, and any
    that would open an activity on it, are refused `claim-ended`, which never marks the current
    lease lost.
  - The **current activity** is the newest open one; the heartbeat and a `status_report` (§6)
    return it. `started_at`/`ended_at` are the runner's clock and order activities within a
    claim; `received_at` is Baton's. No lease logic reads activity times.
- **R-BTN-20 (the archiver reports what it wrote).** `status: built` A harness's transcript archiver appends each
  `(repo, path, pushed_at)` it pushes to the session's spool; the sidecar reports it on the next
  heartbeat. Baton never derives a path by convention, and keeps every path a session reports;
  the dashboard links the newest.
  - A child session (a reviewer, a runner's leg session) has no sidecar and is no runner
    (R-BTN-72); its archiver appends to the parent's spool with `role: subagent` and its
    activity id when available (see R-BTN-144 for `BATON_ACTIVITY`). An in-process subagent has no transcript of its
    own.
  - A path links to the claim it names (`claim_id`), else its activity's, else the runner's one
    claim. A path that names neither, from a runner holding several claims or none, links to the
    runner's next claim. A path pushed across several claims links to each. The dashboard shows
    `claimed_at` beside the link.
  - A runner spools refused outputs (§9.4) as masked JSON text in a JSONL record with `claim_id`,
    `refused_run` and `outputs_json` in `<BATON_STATE>.<run_id>.refused.jsonl`, separate from
    the heartbeat spool. The host can run `baton archive-refused STATE_VIEW RUN_ID TENANT_HOST TRANSCRIPT_REPO GIT_REMOTE`
    from its archiver, using an allow-listed transcript repository and its Git remote. It
    publishes the masked file under the tenant host and run id (R-BTN-63) and only then
    queues a pointer with `claim_id` and `refused_run`. Baton links it to that runner's
    unsupported end (R-BTN-163). A pointer for the runner's still-running matching run is
    deferred (`transcript-pending` in the heartbeat's `transcripts_refused`); the sidecar
    keeps that entry for the next beat. No other end gets the pointer.
  - **Validation.** `repo` is in the claim's arena's `transcript_repos` (owners'
    setting, R-BTN-66): a GitHub `owner/name` or `<forge>:<web_base>` (`github`, `gitlab`,
    `gitea`), never an arena's config repository (`invalid-params`). `path` matches
    `^[A-Za-z0-9._/-]{1,256}$` with no `..` segment. Links are only the base followed by the
    forge's file path (`/blob/HEAD/`, `/-/blob/HEAD/`, `/src/branch/HEAD/`) under R-BTN-92's link
    rule. Baton holds pointers, never content; reading needs the viewer's own access. An archiver
    under a runner masks per R-BTN-144.
