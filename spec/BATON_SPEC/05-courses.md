---
title: "5. Courses"
description: "A course is the process a ticket follows: a graph of stations, where a ticket rests, and legs, the work that takes it from one station to the next."
---
## 5. Courses

A course is the process a ticket follows: a graph of **stations**, where a ticket rests, and
**legs**, the work that takes it from one station to the next. Changing a course is a commit,
effective at the next sync, with no Baton deploy. Core knows a course's names and edges and
nothing of what they mean (R-BTN-50).

Designs for this section that are not built are on the proposal page
[courses](../proposals/courses.md).

### 5.1 Course directories and sources

- **R-BTN-134 (a course is what its source names).** `status: partly B-43 B-353` The CLI holds the machinery that reads any
  course; a course is files in a repository.
  - **The course directory** is the config repository's `.baton/courses/<course>/`: `course.json`
    (R-BTN-69), a script and an instruction file `legs/<leg>.md` for each leg (R-BTN-133), and optionally
    its station function `sync.mjs` (R-BTN-74), its selector `select.mjs` (R-BTN-205; absent,
    the default selector), `rank.mjs` (R-BTN-98), `schemas/<name>@<n>.json`
    (R-BTN-108) and leg overrides (R-BTN-131). A standard course (R-BTN-131) with no `sync.mjs`
    runs the CLI's station function for it; any other course without one fails the sync.
  - **A source** is `courses[].source` = `<provider>/<namespace>/<repository>/<ref>/<course>`:
    `<ref>` is a full lowercase 40-hex commit (pinned) or a Git branch name using only
    `[A-Za-z0-9._/-]`, without `..` (unpinned); it never names a tag. `github` is the only
    provider. The short `id` is the name tickets, rows, rule 9 and branch patterns use. A course
    with no `source` is the arena's own. A fetched source's course directory is
    `.baton/courses/<course>/` in the source repository. A CLI may use its own bundled standard
    course when the repository and commit match exactly. Otherwise the reader fetches the
    source's default branch and verifies that the pin is a commit on its ancestry, including
    when the reader already has the commit. It never fetches by commit id.
  - **A branch source** has no trust check: no reader checks its commit against the source's
    default branch, so the course is whatever anyone who can push to that branch puts there. It
    is for development, and a protected arena (R-BTN-188) accepts one too: the warning is the
    safeguard, not a refusal, because course development is iterative everywhere and a forced pin
    per change invites workarounds that leave Baton out. A runner opts into this mode under
    R-BTN-72. Every reader of one — `baton repo init`, `baton course show`, the sync
    and a runner's claim — prints `baton: warning: course <id> follows branch <branch> of
    <owner>/<name> (resolved to <sha10>): unpinned, no trust check — for development only; pin a
    commit for production` (`init`, which reads no commit, omits the commit), and the sync
    workflow annotates the sync's line. Each sync fetches that exact branch, uses the commit
    returned by that fetch, and posts nothing if the branch cannot be resolved. The snapshot records `{branch, sha}` per unpinned course in
    `course_sources`. A refresh that does not apply the registry refuses branch-derived placements
    whose registry differs from the one in force; only a refresh read at the arena's current head
    may update its resolutions. A claim retains its own `course_source: {branch, sha}` from the
    snapshot at allocation. Readers of that claim use only that commit, checked against the
    named branch's ancestry, or fail without falling back to another commit. The Sync read
    shows each course's `{branch, sha}` with the same warning. A pin keeps every rule of the
    bullet above.
  - **One settings override point.** An arena lists a course by `id` and optional `source`,
    adding only the settings it explicitly overrides. The defaults come from `course.json`:
    `version`, `min_runner_version`, `branch_pattern`, `previous_branch_pattern`, `protocol_files`,
    `facts` and `test_rerun`. Arena fields replace defaults of the same name. Only `flow`
    below can override scheduling fields on the graph. `entry.json` is ignored, and the sync names it as unused if present.
    `step_kinds` is the graph's leg names, never a setting. A course entry declaring it or `skill`
    is refused by name. The arena can still supply leg instructions and run overrides (R-BTN-131);
    any other file in its sourced course directory fails the sync, naming the path.
  - **Readers name a commit.** The sync reads `.baton/` at the commit it posts
    (R-BTN-105). The runner selects course bytes under R-BTN-72; for ticket reads it uses the
    claim's `snapshot_sha` (R-BTN-143). Re-verification reads at the commit it verifies
    (R-BTN-5), so a read and its verification at the same commit use the same bytes.
    Station functions and ticket sources run through the wrapper (R-BTN-133) in a read-only
    worktree of that commit, never in `ctx.checkout`.
  - **`baton repo init`** (R-BTN-127) writes a standard course's `courses[]` entry with the source
    at the CLI's own commit, and the sync workflow, which pins the CLI by version.
    `--course <id> --source-branch <branch>` instead follows that branch without changing the
    workflow pin. Re-run with
    a newer CLI it moves the pin and each pinned source together, never a branch source, and rewrites none of a sourced
    course's files in the config repository: the newer course arrives through its source. It
    writes an arena override only when requested (`--override` or `--instructions`), never
    overwriting one. `--prune` compares existing files against the current pins, removes identical copies and reports differing
    files without changing the pins. `--check` writes and runs nothing: it reports each file in a
    sourced standard course's directory in the config repository that is not a leg override —
    against the pinned source, with the CLI at that pin — and each committed
    `.baton/courses/standard-<id>/` source tree that differs from what the checkout builds, and exits nonzero on any finding or a pin
    it cannot check. With no `--course` it takes `default_course`, else `create-pr`.
  - **Arena scheduling.** A `courses[]` entry may set `flow.stations` by station id
    (`high_watermark`, `low_watermark`) and `flow.legs` by leg id (`max_concurrency`,
    `max_per_host`, `pressure_returns`). Sync, course test and course diff apply those fields to the
    local or sourced graph before validation. Unknown ids and other fields are errors.
    R-BTN-79 governs admission. Source files and runner permissions are unchanged.
  - **`baton repo init --check --diff BASE HEAD [--course ID]`** reads only committed Git
    snapshots, resolving listed courses as the sync does without running their code. It compares all
    listed courses unless one is named, using one observed head per unpinned branch per comparison.
    It prints changes to the course version and minimum runner version, start and end, and each
    leg's capabilities and work requirements, run, duration and queue bounds, departure and
    outcome stations, and contract version. It includes resolved station watermarks,
    concurrency limits, pressure returns and `test_rerun.after_no_push`. No change to
    those fields prints nothing. For a PR
    changing `.baton/`, CI compares the target with the merge candidate and requires the exact
    result in a `text` code block under `## Resolved course diff` in the description recorded
    by the triggering event, even when the block is empty. Editing the description alone does
    not trigger the check or change its result; a rerun of the same event still reads the old
    description. The standard `create-pr` merge leg leaves a home PR changing `.baton/`
    to a person and quotes the independently computed block in a PR comment referenced in the
    hand-off reason (S-BTN-447).
  - **Trust.** Naming a source adopts its code with the rights of where it runs: the station
    function in the sync job's environment, leg scripts on runners (R-BTN-133).

### 5.2 The course file

- **R-BTN-69 (the course file).** `status: partly B-353 B-354` `course.json` in the course directory is the course's whole
  state machine, in a schema core owns, and its settings (R-BTN-134). The sync posts the graph
  and the effective registry settings with every board (§4); the runner loads the file for its
  selected course commit (R-BTN-72).
  `drawn_as` is display-only: no transition reads it.

  ```json
  { "start": "filed", "start_leg": "implement", "end": ["merged"], "short_waits": ["ci"],
    "stations": { "filed": {}, "pr-open": {}, "reviewed": {}, "fixed": {}, "merged": {} },
    "legs": { "implement": {"from": ["filed"], "to": "pr-open"},
              "review": {"from": ["pr-open", "fixed"], "to": "reviewed", "max_runs": 3},
              "fix":    {"from": ["reviewed"], "to": "fixed", "max_runs": 2},
              "merge":  {"from": ["reviewed"], "to": "merged"} } }
  ```

  Station and leg ids match `^[a-z][a-z0-9-]{0,39}$`. Each field's meaning, range and default
  are its rule's:

  | Field | On | Meaning | Rule |
  |---|---|---|---|
  | `start` | course | the one start station | R-BTN-69 |
  | `start_leg` | course | the leg the default selector takes at `start`; its `from` includes `start`; always present | R-BTN-205 |
  | `selector` | course | `{readings: [<resource>]}`: the readings handed to the selector (R-BTN-205); optional | R-BTN-205 |
  | `end` | course | non-empty list of end stations; a ticket at one is done | R-BTN-70 |
  | `short_waits` | course | `check` ids of a `wait` verdict a holder waits on under its claim instead of suspending (R-BTN-205) | R-BTN-72 |
  | `stations`, `legs` | course | maps of id → station, id → leg | R-BTN-69 |
  | `conditions` | course | declared condition types | R-BTN-160 |
  | `capability_types`, `capability_roles` | course | the capability types its legs may require, and named lists of capabilities | R-BTN-121 |
  | `operator_legs` | course | the runner legs a person works, where a ticket's `human-operator` counts | R-BTN-121 |
  | `starts_from` | course | `request`: the course is entered by a request ticket | R-BTN-131 |
  | `test_script` | course | an npm script name a course's own legs read; core stores it unread | — |
  | `label` | station, leg | display text | — |
  | `renamed_from` | station, leg | the earlier name this one carries over | R-BTN-64, R-BTN-142 |
  | `entry` | station | outputs any leg arriving here must have produced | R-BTN-109 |
  | `from` | leg | the stations it leaves | R-BTN-69 |
  | `to` | leg | its outcome station, or a list of them | R-BTN-83 |
  | `reported_outcomes` | ordinary runner leg | non-empty list of its outcome stations that report work done elsewhere, omitted from the runner route for `to_end` | R-BTN-69 |
  | `drawn_as` | leg | `forward` (default): a node with arrows from its `from` stations and to its `to` stations; `check`: a ↻ tag on each `from` station, where the ticket can stay (R-BTN-126). When omitted, a view may infer a check if there is no forward pair | R-BTN-69 |
  | `kind` | leg | absent: run by a runner; `person`: a person answers | R-BTN-116 |
  | `reconciles` | leg | `{to: {<station>: <next leg> \| null}}`: a reconcile leg, run by a runner, which Baton queues when the ticket has evidence of work done outside Baton (R-BTN-39, R-BTN-203). It declares no `to`: its outcomes are each of its `from` (concluding `unchanged`, with the displaced leg next) and each station of `reconciles.to`, with that entry's next leg (`null` at an end). It needs `max_runs`; at most one reconcile leg leaves a station; it is never `start_leg` and never a selector's `run`; the leg an entry names is what the default selector takes after that conclusion (R-BTN-205). Not on a fact or `kind: person` leg | R-BTN-39, R-BTN-203 |
  | `arrives` | leg | `{fact: <kind>, verdict?, next?}`, a fact leg: no claim runs it; it arrives when the sync attests its fact (R-BTN-203); exactly one outcome; `verdict` (`approve` or `changes`) narrows a `pr-verdict`; `next` is a leg leaving its outcome (none at an end), or on a `pr-verdict` leg `{approve, changes}`, one per verdict, and is what the default selector takes after that arrival (R-BTN-205). Its arrival is a run of the fact leg itself (R-BTN-63). A fact leg is never `start_leg`, never another leg's `next`, and never a selector's `run` (R-BTN-39, R-BTN-205). Not on a `kind: person` leg | R-BTN-39, R-BTN-203 |
  | `asks`, `expires` | leg | for `kind: person`: who answers, and when and where the leg arrives unanswered | R-BTN-116 |
  | `answer_source` | leg | for `kind: person`: require a direct answer | R-BTN-116 |
  | `options` | leg | for `kind: person`: `[{id, reached, grants?}]`, its options when the ticket source posts none; `grants` lists runner legs of the course; each `id` unique (§12.3's decision-id rule) and each `reached` in its `to` | R-BTN-116 |
  | `question_from` | leg | for `kind: person`: an ordered list of `{leg, output, option?, scoped_option?}`, the producing legs and outputs its question may be built from | R-BTN-116 |
  | `max_runs` | leg | how often one ticket may run it without a person | R-BTN-63 |
  | `max_queue` | leg | queue depth that raises a warning | R-BTN-79 |
  | `high_watermark`, `low_watermark` | non-end station | pause and resume new producers | R-BTN-79 |
  | `max_concurrency` | runner leg | simultaneous assignments, including sessions | R-BTN-79 |
  | `max_per_host` | runner leg | simultaneous assignments across runners with the same registered hostname, within `max_concurrency` | R-BTN-79 |
  | `pressure_returns` | ordinary runner leg | outcomes that only return to their own departure for pressure accounting | R-BTN-79 |
  | `version`, `inputs`, `outputs` | leg | its contract | R-BTN-82 |
  | `suspend_output` | runner leg | `{name, schema}`: opt in to an owner dependency question without completing the leg; retiring (B-564) | R-BTN-71 |
  | `replay_safe` | leg | `false` when it has side effects outside git and its forge | R-BTN-82, R-BTN-84 |
  | `requires` | leg | prerequisites: `{capabilities, tickets}`, its one requirement list, a numeric need included (R-BTN-121) | R-BTN-120 |
  | `max_duration` | leg | how long one run may take before Baton takes the claim back | R-BTN-167, R-BTN-90 |
  | `conditions` | leg | narrows the condition types it may raise (`[]`: none) | R-BTN-160 |
  | `autonomous` | leg | `true`: the leg never asks for a person | R-BTN-195 |
  | `sessions` | runner leg | `allow`: a person's session may claim it; refused on a `trusted` leg or one with `"isolation": "session"` | R-BTN-372 |
  | `needs_person` | runner leg | a person's leg of the course that its `error.needs-person` queues | R-BTN-195 |
  | `reads_only` | runner leg | Boolean; `true` starts the agent in a read-only review workspace | R-BTN-183 |
  | `trusted` | runner leg | Boolean; carried to the executor as a declaration | R-BTN-107, R-BTN-182 |
  | `passes` | runner leg | `{count: 2..4, on: "first-run" \| "every-run"}`: the run makes `count` blind passes in parallel inside its one session, then one merge pass; `first-run` makes them on run 1 only, later runs making one. Absent: one pass (B-433) | R-BTN-131, R-BTN-107 |
  | `spawns` | leg | the courses of the children it files, and what it provides them | R-BTN-111 |
  | `no_chain_from` | leg | legs whose credential may not take this one on the same ticket | R-BTN-106 |

  - **Validation.** Baton accepts a file only if:
    - `start` names one station, `end` names at least one, and no leg leaves an end;
    - every `from` and `to` names a station;
    - `drawn_as`, if present, is `forward` or `check`; `check` requires every `from` station
      in `to` and is refused on a person, fact or reconcile leg;
    - every station is reachable from `start` through any outcome, and an end is reachable from
      every station;
    - every cycle contains a leg with `max_runs` or a `kind: person` leg that sets
      `"answer_source": "person"` and no `expires`, so each of its runs waits on a person
      (R-BTN-116);
    - `start_leg` names a leg whose `from` includes `start`;
    - every `inputs.from` names a leg and one of its outputs;
    - `selector.readings` names resources (R-BTN-76), at most 16; each `short_waits` entry is a
      `check` id, `^[a-z][a-z0-9:._-]{0,63}$`;
    - each field passes its own rule in the table.

    An unknown field is refused. A file that fails keeps the previous one in force, and the
    refusal is shown to the owner with its violations; with no earlier file in force the post
    is refused without applying its board. A refused file or schema raises `baton.course-refused`
    in the arena, with the course id and refused version, until a file is accepted or the
    course leaves the registry.
  - **Distance to an end (`to_end`).** Count the fewest legs from the station to any end,
    following only runner legs and omitting their `reported_outcomes`. Fact legs and person
    legs are not claimed, and reconcile legs only record outside work; none shortens that route.
    For a station with no such route, use the fewest legs to any end over the full graph instead.
    This changes no outcome or transition. The sync's course loader warns, without refusing the
    file, when all non-end stations share the same distance.
  - **Edges carry no conditions.** Which outcome a leg reached is a git fact the station
    function evaluates (R-BTN-39), never part of the file. Parallel work inside a leg is the
    leg's own business; parallel tickets are children (R-BTN-86).

### 5.3 Where a ticket is, and how it moves

- **R-BTN-70 (where a ticket is, and what it may do next).** `status: partly B-352 B-356` Baton holds every ticket's
  **station**, **path** and **queued leg** with its `next_source` (R-BTN-39, R-BTN-83), and its
  latest **selection verdict** (R-BTN-205). A ticket at an end station is done. What it may do
  next is the verdict's: a `run` queues a leg, which matching offers (§6.6 rule 1); a `wait`
  leaves no leg queued until it is asked again; an `attention` queues the station's person's leg
  where the course has one (R-BTN-83), else leaves none until a person acts.
  Core never computes a verdict and never offers a leg no verdict, owner, Baton transition or
  completed end's `next` (§9.4) queued. With the ticket the sync posts the barred tags of each leg it knows them for
  (`ticket_bars`, per leg name); core keeps the bar rows of the newest accepted run, writing only
  the rows that changed. The claim response, every heartbeat and every `advance` response show
  the holder Baton's station, path, queued leg and latest verdict.
- **R-BTN-83 (a leg ends at the station it reached; the selector queues the next).** `status: partly B-352 B-353 B-521 B-522`
  - **Outcomes.** A leg's `to` lists its possible outcomes; which one a run reached is the
    holder's report, its evidence in git.
  - **The arrival.** Every finishing leg reports the station it `reached`, one of its outcomes,
    and its outputs (R-BTN-82), with the finishing `advance` (R-BTN-63); the next leg it may name
    is a person's leg alone (R-BTN-116). An arrival clears the queued leg until a verdict, a route, Baton's own transition or a completed end's `next` (§9.4) queues one,
    so no leg runs again without one. An `end` records no arrival that needs a selection: it
    rests at the leg's `from` when it gives up, follows a finishing `advance`, or, `done`,
    finishes the running leg at an end station. Nothing is inferred from a station having one
    leg out: the next leg is a selection's (R-BTN-205), at every station but an end, unless the
    arrival queued a person's leg (R-BTN-116) or the claim left it with none (below).
  - **An arrival left with nothing queued.** When a holder ends its claim at an arrival at a
    station that is not an end, with no leg queued and no verdict answering that arrival, a failed
    selection included (R-BTN-205; §9.4), or when a verdict at a station that is not an end is an
    `attention` (R-BTN-205), whether it answers an arrival or a selection want,
    Baton queues the person's leg (R-BTN-116) leaving that station that has runs left
    (R-BTN-63), the first the course file lists when it declares more than one, in the transaction that accepts the end or the verdict,
    and the arrival needs no selection. Its question is R-BTN-116's: "what next?", with the
    leg's own options, unless an earlier source in *Which question* applies. Where the course
    declares no such leg, a holder's end leaves the arrival's selection a want (R-BTN-205) and
    Baton raises `baton.missing-next` on the ticket (R-BTN-163), closed when a leg is queued or
    the ticket leaves the station, and an `attention` raises `baton.selection-attention`
    (R-BTN-205), as it does where every such leg has used its runs. A finished self-loop is not such an arrival: §9.4 says what it queues. An end core makes itself (`released:short-wait`, a lapsed lease)
    leaves the arrival's selection a want, as R-BTN-72 and R-BTN-205 say.
  - **Evidence first, then reported** (R-BTN-8). The runner validates the arrival and the
    outputs (R-BTN-82), then calls the leg script's `close(ctx, result)`, which writes the run's
    evidence in the course's convention, then reports with `advance`, `end` or a suspension.
  - **Recorded at once.** The reported arrival is the holder's `std:arrival@1` attestation
    (R-BTN-191), carried by the finishing `advance`, or by an `end: done` at an end station, and
    signed by that request's own
    signature (R-BTN-13). Baton records it as the ticket's position in the transaction that
    accepts the request. No snapshot confirms or replaces it (R-BTN-39); evidence in git is for
    people, never read as a position.
  - **`next_source`** says who queued the leg: `selector` (a `run` verdict, R-BTN-205), `baton`
    (a transition of Baton's own, under the rule that makes it: a suspension at a leg's `from`
    with runs left, R-BTN-71; a reconcile leg and its `unchanged` conclusion's displaced leg,
    R-BTN-39; a fresh question, R-BTN-64; a retry policy's `exhausted` leg, R-BTN-122; a person's
    leg a finishing `advance` names, R-BTN-116, one an end that leaves an arrival with nothing
    queued queues, one an `attention` queues, R-BTN-83, or one a leg's `error.needs-person` queues, R-BTN-195), `holder` (a
    completed end's `next`, §9.4) or
    `owner` (a route, or an adopt, R-BTN-39). The
    reason is in the position's history row. An owner's route and Baton's own transitions stay
    queued until the ticket's station changes, whatever a later verdict says.
    The interim finishing `advance` that queues a person's leg (R-BTN-116) records a `baton`
    override alongside the position. A course rename carries the override forward. Any other
    change to the ticket's station or queued leg clears it without clearing other overrides: an
    arrival or answer that leaves that station or consumes that queue, or a course change that
    queues another leg or makes the station an end (R-BTN-64). The finishing row names the kind,
    and the override is exported (R-BTN-88).
  - **Route** (not built: [the proposal](../proposals/data-model-and-api.md#other-reads-and-owner-routes)).
    `baton ticket route <ticket> <leg>` (R-BTN-127) queues any leg leaving Baton's
    station for the ticket, `next_source: owner`, restarting its run count (R-BTN-63);
    `{clear: true}` returns the choice to the selector. Both are logged `re-routed`.
  - **The queue is the queued leg.** A ticket waits in exactly one queue, its queued leg's
    (R-BTN-79), and matching rule 1 offers that leg alone. A queue is not a reservation: whoever
    claims passes every gate then. A person leg (R-BTN-116) may arrive while another leg is
    queued; it is never claimed.
  - **Course changes** to a queued leg and an open want are R-BTN-64's. A queued leg stored
    waiting on `course-changed` raises one arena `baton.course-changed` per course and leg,
    closed when the last such wait clears.
- **R-BTN-205 (the selector chooses the next leg).** `status: specified B-352 B-353 B-354 B-355 B-356 B-521 B-522`
  Which leg a ticket runs next, from the station Baton holds, is one function of the course's,
  judged over Baton's record, but for a person's leg (R-BTN-116) and a completed end's `next`
  (§9.4). Who may claim or advance it stays the gates' (§7.2): a verdict is
  never a gate, and nothing that protects work is a selector's to decide.
  - **The selector.** `select.mjs` in the course directory (own or the source's, R-BTN-134)
    default-exports `select(ctx)` → a verdict. It is pure: it reads `ctx` alone, with no network,
    no write and no clock but `ctx.now`, and runs through the wrapper (R-BTN-133) in a read-only
    worktree of the verified tree at the claim's or the want's commit (R-BTN-143). It is bounded at 10 seconds and 256 MB a call.
  - **The default selector**, the runner's own code run through the wrapper as any selector is,
    serves a course with no `select.mjs`. It considers only the legs a claim may run from the
    station, as R-BTN-39's default does: no fact, reconcile or person leg, and none whose
    `max_runs` the ticket has used, counted as R-BTN-63 says. With a `not_before` in `ctx` (R-BTN-89) still ahead, it waits
    until then. Otherwise: at `start` it takes `start_leg`; after a fact arrival or a reconcile
    conclusion, the leg that entry names (`arrives.next`, `reconciles.to`); else the first such
    leg in the course file's order. With none, its verdict is `attention`.
  - **Its input is Baton's record.** Core builds `ctx` from the ticket's own arena's record
    alone; nothing in it is read from git by the selector:
    - `position`: the station, the path, the runs of each leg since its count last restarted
      (R-BTN-63), the last arrival's
      leg, `not_before` and, for a fact or reconcile arrival, the leg its entry names;
    - `outputs`: each earlier run's outputs (R-BTN-82, R-BTN-108): inline values, and pointers
      Baton never fetches;
    - `facts`: what fact sources attested of the ticket (R-BTN-191), the git sync among them;
    - `readings`: those `course.json`'s `selector.readings` names, in force (R-BTN-76);
    - `dependencies`: the stations of the tickets it depends on, in that arena;
    - `fleet`: per capability, how many live and how many registered runners granted on the
      arena have it (R-BTN-174), at least each value for an at-least type (R-BTN-121) —
      totals, never a runner;
    - `now` (R-BTN-32).

    What decides a branch is an inline output: a pointer's content is outside the selector's
    reach.
  - **The verdict** is one of:
    - `{run: <leg>, requires?}`: `leg` leaves the station; `requires` lists capabilities this run
      needs beyond the leg's (R-BTN-174);
    - `{wait: {until?, on?}}`: when to ask again, at `until` (at most 400 days ahead, as
      R-BTN-89 bounds a time) or when one of `on` changes (an output, a fact type, a reading, a
      dependency); a `wait` naming neither, or naming a later `until`, is a failed selection;
    - `{attention: <reason>}`: no leg can be chosen without a person.

    Each carries `because`: JSON, a list of the checks made, each `{check, ok, reason?, url?}` —
    `check` an identifier, `reason` simple text, `url` a pointer to a reason file in R-BTN-82's
    schemes, checked and never fetched. `reason`, and an `attention`'s reason, are bounded and
    shown as R-BTN-33's exception says; the list is at most 4 KB.
  - **What a verdict answers.** Core hands out a `ctx` for one **cause**, and the verdict names
    it in `answers` with the `ctx` digest: an arrival (its history row's id), a claim's offered
    position (the claim's id), or a selection want (its id). Each `ctx` handed out is a
    **handout**, which admits exactly one verdict; core keeps its digest and the record position
    it was built at. A `reselect` (R-BTN-63), or a want's lease re-offered, voids the cause's
    handout and issues a new one. Core checks a verdict in this order and refuses the first that
    fails: a want's verdict from a runner not holding its lease (`lease-lost`); a cause that is
    withdrawn or answered (`not-open`); a digest that is not the cause's current handout's,
    a voided one's included (`stale-selection`); a handout already answered (`duplicate`). The
    first valid verdict wins. A `run`
    whose leg does not leave the station, a malformed verdict, a crash or a timeout is a
    **failed selection**.
  - **Core acts on it** in the transaction that accepts it, recording the verdict, its cause, its
    digest and record position, the course version and the key that posted it: a `run` queues its
    leg, `next_source: selector`; a `wait` is stored, and asked again at its `until` or when a
    trigger changes; an `attention` queues the station's person's leg as R-BTN-83 says, and raises
    `baton.selection-attention` only where the course has none with runs left; a failed selection raises
    `baton.selection-failed` and is asked again on the course's retry backoff (R-BTN-122), except
    one a holder's end carries, which R-BTN-83 settles and which raises nothing. Each
    condition carries the check id and links the verdict. `baton.selection-failed` and an
    `attention`'s `baton.selection-attention` close when a verdict queues a leg, an owner routes
    one, or the ticket reaches an end. A `wait` lasting longer than the stalled time raises
    `baton.stalled` (R-BTN-167).
  - **Who runs it.** Core runs no arena code.
    - **The holder, for every arrival in its claim.** The finishing `advance` names no next leg
      but a person's, after which the arrival needs no verdict (R-BTN-63, R-BTN-116); core
      answers it with the `ctx` for that arrival (R-BTN-63). The holder's runner runs the
      selector and sends the verdict with the `advance` that starts the verdict's `run`, or with
      its suspension or release (§9.4). While the claim is active, every other cause — a fact, a
      reading, a dependency, a `wait`'s time — is deferred to the holder, who sees it at its next
      arrival or `reselect`; no want is made. A holder's verdict is bound by the gates its claim
      passed, and its wait under the claim by core's 30-minute bound (R-BTN-72).
    - **At a claim**, the claim response carries the `ctx` for the offered position, for the
      runner's re-check (R-BTN-5 / R-BTN-34). A verdict posted with the `stale-board` release
      that the re-check causes replaces nothing: core records it and makes a selection want for
      the ticket with a fresh `ctx`. While that want is open no claim of the ticket is accepted
      (§6.6 rule 1, `selection-pending`), and no claim withdraws it.
    - **A selection want** is made for every cause outside a claim: a new ticket, a fact
      arrival, Baton's own settlement, a course change (R-BTN-64), a `wait`'s time or trigger, a
      session claim whose client ran no selector (R-BTN-372), a re-check release
      (above), and, when a claim ends, an arrival it left without a verdict that R-BTN-83 leaves to
      a selection or a cause deferred after its last one. A ticket has at most one open want: a new cause while one is open
      withdraws it and makes a new one with a new `ctx`, and a claim starting on the ticket
      withdraws it — except a re-check release's want, which no claim can start under (above).
    - **The want's lease.** A want is offered to one runner at a time, for a lease of 60 seconds:
      a live runner granted on the arena whose declared courses include the ticket's, and
      under `protected` one of the policy's trusted runner class (R-BTN-182). A lease that lapses
      re-offers the same want with its `ctx` rebuilt from the record then, and a verdict must
      carry that current digest. A want untaken for 15 minutes shows as awaiting selection, with
      its age.
    - Under `cooperative` a verdict is a coordination record, as a position is (§1): it keeps
      runners from colliding and says why, and carries no mechanism whose only purpose is to
      catch a runner that lies.
  - **Seeing why.** `baton ticket why <ticket>` (R-BTN-127) prints the latest verdict, its
    `because`, its `until` and triggers or its `requires`, the course version and the posting key;
    `--replay` rebuilds the `ctx` from Baton's record at the verdict's record position, while
    that record is retained (R-BTN-88), runs the selector through the local CLI's executor and
    says whether the verdict is the same. The ticket's dashboard view shows the same, and the
    board each ticket's verdict kind: queued, waiting (until when, on what), awaiting selection,
    or needs attention.
- **R-BTN-63 (an advance follows an edge, on the holder's word).** `status: partly B-185 B-274 B-352 B-353 B-521 B-552` A claim **is at** a station
  — the last one it reached — and may be **running** one leg.
  - When claimed, it is at the ticket's station as Baton holds it (recorded as `start_path`) and
    runs nothing.
  - With the R-BTN-205 selector (not built; see §9.1 for the live request), an `advance` either
    finishes or starts, never both:
    - `advance {reached, outputs?, next?}` finishes the running leg at `reached` — one of its
      outcomes, else refused `off-graph` — records the position, and answers with the `ctx` for
      that arrival (R-BTN-205). A `next` names a person's leg leaving `reached`, else the advance
      is refused `off-graph`; Baton queues it in the same transaction (R-BTN-116), and that
      arrival needs no selection: the holder sends no verdict for it and ends the claim at
      `reached` (R-BTN-71);
    - `advance {leg, verdict?}` starts `leg`: the claimed queued leg, with no `verdict`, as the
      claim's first `advance`; after an arrival, the `run` of the `verdict` it carries, which
      answers that arrival with its `ctx` digest. It starts `leg` if it leaves the claim's
      station, the ticket's runs of it, counted as below, are fewer than its `max_runs`, and every
      holder gate holds (§6), rule 4 over the verdict's `requires` included (R-BTN-174); a `leg` that is neither the
      queued leg nor the verdict's `run` is refused `not-eligible` with `rule_code`
      `not-selected` (§6.6), and a refused verdict refuses the `advance` with its own code
      (R-BTN-205).

    Every leg a claim runs has its own starting `advance`. Baton records each leg a claim starts
    and finishes (`claim_legs`).
  - **`reselect`** (`POST …/claims/{id}/reselect`) answers the claim's last arrival with a new
    handout and a fresh `ctx`, voiding the earlier one (R-BTN-205); a holder waiting under its claim
    (R-BTN-72) asks it when it selects again.
  - **Every run has a run id.** The `advance` that starts a run, and an adoption that adds one,
    mints its `run_id` through the core's clock (R-BTN-32) and random source (`r_` and a
    26-character ULID). It is opaque and unique in the tenant: readers compare it only for
    equality, and order comes from `started_at` and `seq`. Anything a runner writes outside Baton where another tenant could
    also write is keyed by the tenant's host (R-BTN-135) and the run id.
  - **Baton's traversal record counts.** A ticket's runs of each leg and arrivals at each
    station are counted from Baton's own record, under resolved names (R-BTN-64). `max_runs`,
    attempts and retries (R-BTN-122) read these counts, so rewriting a ticket's history in git
    changes neither its position nor its counts. The `advance` that starts a run also answers
    its number, `run`: the ticket's runs of that leg, this one included, as `max_runs` counts
    them; the holder hands it to the leg rather than counting them itself. `max_runs` bounds the runs made without a
    person, so a ticket's runs of a leg count from the newest restart of that leg's count
    (§13's `run_restarts`): an owner's route or an adopt restarts the count of the leg it
    queues; a person leg's answer (R-BTN-116) restarts the count of each leg its option
    `grants`; and `baton.no-progress`'s `grant` restarts the count of the leg
    it names (R-BTN-163). Every reader of a run count — this gate, the `run` an `advance`
    answers, `ctx.position`, the default selector (R-BTN-205) and the soak's starts past
    `max_runs` (R-BTN-368) — counts from that restart. The
    traversal record itself is never erased.
  - The holder pushes a leg's evidence before the `advance` that finishes it, and may pass, on
    the `advance` that starts the next leg, `bars`, tags it bars from the new leg, which only add
    to the posted bars (retiring, B-552). A later snapshot posting that leg's bars without a tag
    the holder declared is the discrepancy `bars-mismatch` (R-BTN-85) and raises
    `baton.bars-mismatch`; the sync's reading binds from then on.
  - Baton does not check a leg's state: which leg comes next is the selector's verdict
    (R-BTN-205), and which station a run reached is the holder's word. An `advance` is checked
    against the newest snapshot's course file.
- **R-BTN-71 (a suspension rests at a station).** `status: partly B-352 B-353 B-522 B-564` A claim that stops ends
  `suspended:<station>`: the outcome its running leg reached if that leg finished, else the
  station it started that run at; any other station is refused. Baton records the station as the
  ticket's position at once; the end is confirmed as R-BTN-10 says. A suspension at the run's
  departure records no arrival and queues that leg again (`next_source: baton`) if it still leaves
  that station (R-BTN-64) and the ticket has runs of it left (R-BTN-63); §9.4 defines how an end
  reports a finished self-loop instead. A ready leg with its
  run allowance used is not offered (R-BTN-163); the
  selection want for that case is R-BTN-205's. A suspension at an outcome follows
  that arrival's finishing `advance` (R-BTN-63) and carries the holder's verdict for it (§9.4),
  unless that `advance` queued a person's leg (R-BTN-116); without either, a `next` the end
  names is queued as §9.4 says, and without one R-BTN-83's arrival left with nothing queued
  applies.
  The next claimant starts at Baton's station.
  - **Dependency suspensions** (retiring, B-564). An ordinary, non-autonomous runner leg may
    declare `suspend_output: {name, schema: "std:ticket-dependency@1"}` (R-BTN-110). This is separate from
    its completed-run outputs. The running leg may suspend at its current station with itself next,
    no end evidence, and only the declared output. Baton checks that the target is another live
    ticket in the same arena. It raises `baton.dependency` (R-BTN-163) without finishing the run,
    and offers no leg until an owner resolves it, or the target reaches an end station or its source shows it closed (R-BTN-163). `depend` requires the dependency already
    declared in the synced ticket; `go-on` allows retry and prevents another dependency suspension
    for that target; `park` holds the ticket until unparked. Neither the output nor an answer edits
    the ticket source.
  - **The dependency question** (not built, B-564). A leg that finds its ticket cannot be built
    before another ends by `needs_person` (R-BTN-195), its `detail` naming the other ticket. The
    course's person leg `dependency` (`"asks": "owner"`, `"answer_source": "person"`, R-BTN-116)
    has two outcomes in its `to`: `depend`, a station whose onward leg declares
    `requires.tickets: [{"select": "posted", "done": true}]` (R-BTN-120), and `go-on`, the asking
    leg's departure, from which that leg runs again. `depend` waits only on a posted dependency:
    the person adds it to the ticket in its source before answering, Baton offers `depend` only
    while the synced ticket posts a `depends_on`, and refuses it `invalid-params` otherwise; Baton
    edits no ticket file. `park` is the Needs-you entry's (R-BTN-116).
- **Disagreement, not movement.** A ticket moves only along edges. A snapshot whose facts
  disagree with Baton's position moves nothing: its arrival is recorded unapplied (R-BTN-39),
  and the selector sees the facts (R-BTN-205); the owner's adopt and route that would settle it
  are not built.

### 5.4 Legs are queues

- **R-BTN-79 (legs are queues; a course may bound them, as a warning).** `status: partly B-352 B-543` Leg L's **queue**, per
  arena, is the tickets of L's course whose queued leg is L (blocked or not) and that are
  in factory execution (R-BTN-12) and not claimed (R-BTN-75). Baton keeps its depth in `leg_queues`, in every
  transaction that changes it.
  - A leg's `max_queue` (1–10,000) is a **warning threshold**: a ticket always enters its
    queue. Depth above it raises `baton.queue-over`, closed when the depth is back within it.
    The arena condition carries `course`, `leg`, `depth` and `max_queue`; the courier notice
    still issues on the crossing. Core never holds, refuses or reorders for it.
  - **Legacy intake.** Without station watermarks an arena's course is `closed` while any of its legs is over `max_queue`
    and `open` otherwise (logged `course-closed`, `course-opened`). While closed,
    recommendations leave out its new tickets (at `start` with an empty path or only
    unchanged reconciliation loops). This is advice
    (R-BTN-45): a claim of a new ticket by id is accepted and recorded `advice-overridden`, and
    an expedited ticket (R-BTN-12), or a target that inherits expedite (R-BTN-370), is still
    recommended.
  - **Continuations under closed legacy intake (S-BTN-45).** Keep offering the exact
    next leg for an admitted ticket's last failed attempt with a retry delay, the
    alarm's one released retry of the same leg at the same station with its decision
    still open, or Baton's reconciliation of unweighed evidence with a displaced leg.
    Scan past the usual candidate horizon when paused filings would hide such work.
    All claim gates, synchronization, delays and attempt limits still apply. Restoring
    the displaced leg after an unchanged reconciliation gives it no exception.
  - **Station feedback (S-BTN-459).** A non-end station can set `high_watermark` (integer
    1–10,000) and, with it, `low_watermark` (integer from zero to one below high, default
    high minus one). Count each admitted live ticket once at its recorded source until
    arrival, including blocked, held and running work. A filing enters on its first successful
    claim; a path also proves admission. Release, retry and returning to the start keep
    admission. Ends and external tickets (R-BTN-12) contribute zero. At each committed change pause producers at or above
    high, resume at or below low, and preserve the previous decision in between.
  - **Local gate.** With any watermark, `max_queue` still warns but no longer determines
    intake. Check the selected leg's distinct possible destinations, excluding its own
    source. A runner leg may list `pressure_returns`, a nonempty subset of stations
    in both `from` and `to` that it reaches only when departing there. Exclude these
    from pressure checks including deadlock detection. This declaration changes no
    allowed arrival. Check the start itself for a new admission even if listed. Any paused target defers this
    start, including named and expedited work. A previously authorized start and its
    arrival stand even above high. Person and fact arrivals can likewise exceed high.
    No place is reserved. The course summary closes only if all pending entry legs are
    paused (use `start_leg` if none are pending). A busy leg is independent of intake.
    A course with watermarks or leg limits can scan past the usual candidate horizon
    to find work behind a paused queue. Intake transitions refresh outstanding queue
    notices and log `course-closed` or `course-opened` once per committed change.
  - **Leg slots.** A leg run under a claim may set `max_concurrency` (integer 1–10,000).
    One pool per arena, course and leg covers every departure, runner and session. A claim
    takes its offered slot transactionally, keeps it at first advance, and exchanges it
    atomically at each chained start. Finish without starting another run or end to
    release it; a fence-pending reap retains it until clearance. Count existing assignments
    through renames and reductions. A reduced limit prevents new assignments until room
    returns. Omitted limits are unbounded. Capability seats remain independent.
    A leg with `max_concurrency` may additionally set `max_per_host` (integer from
    one through that limit). All runners on the same registered hostname share
    this allowance within the pool. Hostless person sessions count only against
    the overall pool. Check the overall limit first. If only the host is full,
    `leg-full` carries `scope: host` and the host's count and limit. Use the same
    assignment lifetime and rename rules for both checks. A sync using the
    setting requires `host-leg-limit` in the server's `supported_features`.
  - **Deadlock detection.** In one arena, follow live prerequisite blocks on the selected
    action and its paused targets. Treat active work, external waits and fences as possible
    releases. A holder can finish independently of its next slot. Repeatedly remove tickets
    that could move and credit their releases; remove each station with at most its low
    watermark left. Report closed cyclic components of the remainder separately from their
    upstream waiters. Within each, the oldest admitted member waiting only on pressure
    (station change time, then id) may claim across that pause. Reassess after each move.
    All other gates still apply. Without such a member, check for a separate pause
    still draining. If none can drain, resolve a prerequisite or raise the relevant
    thresholds to release the wait. Raising only high leaves a previous pause in place
    between watermarks: set low at or above the current occupancy to resume immediately.
    `course.show` exposes `entries`, `deadlocks`, `detection_incomplete`, station `occupancy`,
    watermarks and `paused`, and leg `slots_held`, `max_concurrency` and any `max_per_host`. The alarm opens
    `baton.deadlock` while a group persists or the check is incomplete (over 5,000 live
    positions or 20,000 wait edges). An incomplete check grants no exception.
    This snapshot cannot guarantee eventual progress.
  - **Example configuration.** A station with `{"high_watermark": 8, "low_watermark": 5}`
    stops new producers at eight admitted tickets and resumes at five. Giving a leg
    leaving that station `{"max_concurrency": 2}` lets two claims drain it at once.
    Both claims still count there until their arrivals commit.
  - Every leg's depth, bound and the intake state are in the fleet view (R-BTN-99), the
    dashboard's **Courses** view (§11) and the arena's stats (§5.7).
  - **Recovery (S-BTN-289).** Holds remain in the queue. The Courses view counts them
    separately from ready, waiting and backing off; an independent block still appears.
    For each over-limit queue show its excess, the current warning's age, holds by reason,
    and the course's stalled runs. Distinguish the queued leg from the last attempt.
    For a single home PR, sync can compare the current merge tree with the last
    recorded failed final gate. Report an inconclusive comparison as unknown.
    The comparison informs investigation only. Lifting a hold alone leaves depth unchanged. A person can review individual decisions
    or confirm an exact selection of open retry decisions (R-BTN-122).
  - **Operational measurements (S-BTN-289).** Count entries into and exits from each
    queue with membership changes. Count an entry after a recorded run of that leg on
    that ticket and course as a return. A claim can remove a ticket without starting
    or finishing a run. Show finished runs and their most frequent recorded next legs
    separately. Reconstruct hourly depth from
    the current count and recorded deltas only within observed history. Estimate the
    time to the limit only for a single over-limit legacy queue after three complete
    hours of net drainage with finishes in each and no subsequent growth. Withhold
    the estimate when the held tickets alone exceed the limit.
  - **Station waits (S-BTN-289).** Observe committed queue visits by station and next
    leg. Changing state keeps the arrival time; changing route ends the visit.
    Attribute each instant once, in order: held, person leg, gate blocked on the
    ticket or selected leg, retry delay, ready, otherwise waiting. Deadlines split
    time even without writes. Ready describes queue state before intake, capacity
    and runner checks. Compare ready ticket-hours in equal halves of the observed
    interval. Count arrivals, departures and time in the window, including unfinished
    waits. Show the oldest observed age at window end and the peak age during
    the window, including departures. For departures with known
    arrival, report the full visit's median and nearest-rank 90th percentile and
    sample size. An existing queue at installation has unknown arrival and contributes
    only observed time, age and any departure. Report run time overlapping the window
    independently, including ongoing and chained runs, starts, extra starts of the
    same ticket on that route, abandonments and runs active at window end.
  - Explain sampled offers per visible live runner using the claim gates, checking
    compatibility independently of runner and key ceilings. Distinguish zero
    concurrency from occupied slots and show mixed capability, protocol and
    permission gaps together. Preserve the representative
    refusal on the ticket read. Show recent retry and park decisions with later
    claims, runs, station changes, renewed holds, reconciliation and closure. Compare
    finishes on those tickets over equal periods without attributing causation.
  - On full course reads group held examples by hold reason, last leg, independent
    gate and next check. Use only a unique, current work head for PR signals. The
    optional sync ticket field `recovery: {head, checks, review, merge}` carries
    check state, verdict on that head and conflict state. Ignore it unless authorized
    work evidence matches, the reading is at most 30 minutes old and it is at least
    as recent as the last attempt. Show unknowns explicitly. Compare subsequent
    finishes and renewed holds for retries of the same queue and reason among its
    newest 100 decisions in seven days. Stop counting at the ticket's next retry or
    park decision, even on a different queue. These counts may overlap. Offer a prevention
    ticket draft for recurring failures.
  - **Private queue observer.** A deployment may enroll one arena for read-only investigation. On alarms at most once
    per minute, send the private observer up to eight incidents, largest excesses first.
    In remaining slots consider up to 32 other queues with old claims, failure holds
    or paused admission. Flag incomplete coverage. Exclude ticket ids, free text and
    runner identities. Investigate on a stalled claim on that leg, a renewed failure after retry,
    three matching failure signals, 15 minutes fully held and idle with intake closed,
    or 30 minutes without a departure with intake closed.
    When the observer advertises support, a warning open for at least an hour can
    also prompt investigation of these aggregates:
    - Ready work without an automatic offer across the full visible live fleet.
      Check up to four ready tickets per queue, excluding person legs. Distinguish
      compatible sessions at their claim limits from offers excluded by intake.
    - At least two current members with no recorded leg start since their latest
      retry decision at least an hour ago, among the arena's most recent 100
      resolved retry or park decisions in 24 hours.
    - Two complete measured UTC hours within the warning with at least two returns
      in total, a drop of at least half from at least two finishes, or no net
      drainage in either hour or the current partial hour.

    An administrator session may request a fresh assessment with a focus,
    once a minute per incident. Only priority applies without a held group.
    Distinguish the manual cooldown from daily and rolling budget refusals when
    the observer reports them. Show only recognized reasons and bounded counts.
    Never infer exhaustion from a missing result. Do not retry a refusal automatically.
    Reuse unchanged evidence. Dashboard reads spend no inference budget.
    For held work the observer compares attempts, runners, revisions or outcomes
    over at most 20 groups, then ranks up to five. An automatic investigation
    may select one supported queue check in place of a group ranking.
    Charge each call, including failures.
    Only an administrator session sees that suggestion, labelled unverified with sources,
    uncertainty and a check, for matching current evidence. Show the check for the
    largest excess with a suggestion alongside the course's deterministic next step.
    The private observer
    ranks checks whose predicates hold for the snapshot. It ignores generated prose and
    abstains on an unknown choice or citation. Reviewed cases record a diagnosis,
    intervention, observed outcome, verdict and evidence references. Only matching,
    unexpired and unwithdrawn cases for this arena, course and leg may inform the
    ranking. Withdrawing a case retains its history. Observation and suggestion
    grant no action and have no part in allocation, authorization or retry policy.
    The [proposed MCP investigation](../proposals/operational-evidence.md) uses ordinary
    evidence reads independently of this observer and its administrator-only suggestions.
  - **Private supervision (S-BTN-289).** An operator can project a full current course
    read to counts for one tenant, instance, arena, course version, leg and local host.
    An optional trusted reader polls only that production course by authenticated GET.
    It refuses redirects and sends only projected measurements or a scoped failure
    over a private channel. A failure immediately withholds advice until a newer read.
    The brief distinguishes held pressure and net departures from admission under
    station watermarks. A separate local monitor accepts only that scope. It needs
    no Baton credential and records no ticket or runner
    identity. It checks queue pressure, offer coverage, returns, finishes, course stalls
    and retry outcomes independently of local memory and filesystem headroom.
    A partial fleet cannot establish lack of capacity. Missing observations and gaps
    break consecutive readings and never establish recovery. Two consecutive healthy
    readings close an occurrence. The supervising session sees fixed checks and past
    verdicts only while current supporting evidence is fresh. An operator may separately
    inspect reviewed symptoms, provenance and outcomes in the same scope. The monitor
    has no control or publication rights. Voluntary interruption counts and measured
    effort stay outside retrieval. This local path sends nothing to the model.
  - **Queue health.** A ready, unclaimed leg with a recorded queue age of at least 15 minutes
    appears in its arena's queue-health report. The report shows its age and the refusal codes
    with counts for this queue episode, also grouped by runner. Baton counts exclusions at the
    offer, not inferred from later runner declarations. If no runner has asked, counts are empty.
    A claim or departure from the queue ends the episode. The report includes the arena's live
    runners; it identifies a runner only where the arena's runner read shows it (R-BTN-3).
    Protocol block explanations come from R-BTN-75.
    At each alarm, Baton raises one `baton.queue-health` advisory for each arena with any such
    leg and closes it when none remains (R-BTN-163). Nothing gates or reorders on this report.

### 5.5 Contracts, schemas and views

A course has the same signature whether a ticket starts independently or as
another ticket's child (R-BTN-111, R-BTN-86). The parent relation belongs to the
tickets. See [the proposed call semantics](../proposals/conditions.md#sec-3).

- **R-BTN-82 (leg contracts: declared inputs and outputs, as pointers, checked by the runner).** `status: built`
  - **A contract** is optional, per leg: `version` (an integer, raised whenever its inputs or
    outputs change meaning); named `outputs`, each with a `schema` (`<id>@<version>`, R-BTN-108)
    and `required` (default true; false allows omission, not a different schema);
    named `inputs`, each reading one leg's output (`from: "<leg>.<output>"`) with the producer
    versions it `accepts` (default: the producer's current) and `required` (default true).
  - **Protocol needs.** `requires.capabilities` includes the protocol capabilities (R-BTN-133)
    computed from the leg's stamp and from the standard schemas its inputs and outputs name,
    including through their base chains. The standard renderer writes the needs; `baton course
    test` names each leg and missing capability. An unstamped script or an override that receives
    the entire context is reported as unchecked, not refused for lack of a stamp.
  - **Outputs** are envelopes (R-BTN-108). A pointer `uri` is `git:<owner>/<name>@<commit>:<path>`,
    `git:<owner>/<name>#blob=<sha>`, an `https://` URL on the config repository's forge, or
    `s3://<bucket>/<key>?versionId=…`; one not content-addressed carries `digest`
    (`sha256:<hex>`). Each URI ≤ 1 KB; ≤ 16 outputs per leg run. Baton checks scheme, shape and
    R-BTN-92's link rule, never fetches, and records each with the course version, leg, contract
    version, claim and source (`holder`, or `sync`).
  - **Git first, confirmed by the sync.** The run's evidence lists the outputs; the sync attests
    each as `std:git.output@1` with its `ref` and `claim_nonce` (R-BTN-191). An output is
    recorded only if its nonce names a claim on the ticket; any other is dropped and never
    resolved as an input. The one output no claim records is a person leg's `answer`, the
    applied `std:decision@1` (R-BTN-116). Markers by non-pushers are never outputs (R-BTN-139).
  - **Inputs are resolved by Baton.** At the `advance` that starts a leg, Baton returns each
    input: the latest recorded output of its producer for this ticket, with the producer's
    versions; the inputs given are recorded in the ticket's history (R-BTN-81). A queued leg
    with a required input missing or of an unaccepted producer version is stored `waiting` on
    `input-missing` or `input-version` and raises the `baton.` condition of that name; the
    `advance` refuses one `not-eligible`, with no failed attempt.
  - **The runner checks contents.** The runner fetches each input (a `git:` or `https://` URI
    only from a repository with reach, R-BTN-140), verifies its digest and validates it before
    the leg's script runs, and validates each output after it returns, before reporting. An
    output violation ends the claim `released:cannot-finish:contract-output`, a failed attempt
    under the retry policy (R-BTN-122). An input violation, a digest mismatch included, ends it
    `released:cannot-finish:contract-input`, not a failed attempt: the ticket is held at once
    (`hold_reason: non-retryable:contract-input`) and raises `baton.contract`, whose `detail`
    names the input, the schema, and the producing leg and version.
  - The [production delivery evidence contract](../delivery-evidence.md) defines course-side
    meaning for its versioned evidence. It does not extend the runner's output envelope or
    grant any new pointer reach.
- **R-BTN-108 (one envelope, named schemas, one validator).** `status: partly B-521` Leg outputs and readings
  are one mechanism.
  - **Core owns the envelope.** A leg output is `{name, schema: "<id>@<version>", uri?,
    digest?, value?}`: `uri` and `digest` (R-BTN-82), or an inline `value` of at most 4 KB
    serialized, never both. A reading keeps R-BTN-76's envelope and names its `detail`'s schema
    in `schema`. Core reads the envelope only; a requirement's `where` test over a reading's
    `detail` is proposed ([security](../proposals/security.md)).
  - **An inline value is bounded.** Baton stores a `value` only when its schema chain sets
    `additionalProperties: false` on every object and a `maxLength` ≤ 256 on every string
    (the R-BTN-33 question text bound for the `question` and `finding` fields of
    `std:review-question@1` and `std:owner-question@1`);
    anything else goes by pointer. Stored values are course data, in the owner-state export
    (R-BTN-88).
  - **Names.** `std:<name>@<n>` is the standard library's (R-BTN-110); a course's are
    `<course>:<name>@<n>`, at `schemas/<name>@<n>.json` in its course directory, posted with the
    course file at every sync, each with its SHA-256 digest. A version is **immutable**: a
    posted schema whose digest differs from the one Baton holds for the same id and version is
    refused, with its course file. Baton keys schemas by (arena, id, version). A sync posts
    only its own courses' schemas, never a `std:` id. `$ref` and `x-baton-base` resolve among
    the same arena's schemas and `std:`.
  - **Refinement.** A schema may name one base, `"x-baton-base": "<id>@<version>"`. A value is
    valid when valid against its schema **and** every schema up its base chain. `baton course
    test` checks statically that each schema refines its base: the same or narrower `type`;
    every base `required` still required; shared properties refining recursively; a new property
    only where the base's `additionalProperties` allows; `enum` a subset, `const` equal, bounds
    equal or tighter, `pattern` equal. An unproven refinement is reported with its keyword.
  - **The subset.** JSON Schema 2020-12 restricted to `type`, `properties`, `required`,
    `additionalProperties`, `items`, `prefixItems`, `enum`, `const`, `minimum`, `maximum`,
    `exclusiveMinimum`, `exclusiveMaximum`, `minLength`, `maxLength`, `minItems`, `maxItems`,
    `pattern`, `format` (`date-time`, `uri`), `$ref` to a named schema, `title`, `description`,
    `x-baton-base`, `x-baton-view`; ≤ 32 KB, ≤ 16 levels. Anything else is refused at the sync
    with its course file, as is a `$ref`/`x-baton-base` cycle.
  - **`pattern`** uses the validator's own linear-time engine: literals, `\`-escapes, `.`,
    classes (`[a-z]`, `[^…]`, `\d`, `\w`, `\s`), `^`, `$`, groups, alternation, `?`, `*`, `+`,
    `{n}`, `{n,m}` with m ≤ 1000; no back-reference, look-around, lazy or possessive
    quantifier, flag or Unicode property; ≤ 512 characters; the expanded automaton ≤ 4,096
    states (R-BTN-149). Outside the grammar is a schema error. The same engine reads capability
    `values` (R-BTN-121).
  - **One validator**, `src/shared/schema.mjs`, with no dependency, is imported by the server,
    the CLI and runner, the sync and `baton course test`.
- **R-BTN-109 (station entry requirements).** `status: built B-53` A station may name what any leg arriving at it
  must have produced: `"entry": [{"output": <name>, "schema": "<id>@<version>"}, …]`.
  - **Baton checks presence and identity** at an `advance` or `end` whose `reached` is the
    station: an output of that name whose schema is the required one or refines it (by the
    posted base chains), with the posted digest; an inline `value` is validated in full. Unmet
    is refused `not-eligible` (rule `entry`), which the runner treats as
    `released:cannot-finish:contract-output`.
  - **The sync checks pointers:** it fetches each `uri` output from git or the forge, validates
    it, and posts whether each is valid with the ticket. An invalid output is the discrepancy
    `output-invalid` (R-BTN-85), is never resolved as an input, and raises
    `baton.output-invalid`. Baton never fetches.
  - **An `std:arrival@1` fact** is checked the same way when its attestation is accepted
    (R-BTN-39).
  - **A person's answer** follows [R-BTN-116](06-prerequisites-blocks-advice.md#sec-6-4): a direct
    answer that fails its output schema is refused `invalid-params`; one whose station `entry`
    fails R-BTN-116's structural checks is refused `not-eligible` (rule `entry`).
  - A leg whose work is only a side effect arrives at a station with no `entry`, or with one
    `std:effect@1` requirement.
- **R-BTN-110 (standard output formats are a shared library, not core).** `status: partly B-356 B-487 B-521` Baton ships beside its
  CLI a library of `std:` schemas, each with a view (R-BTN-112); to core a `std:` id is a string
  with a digest.

  | Schema | Fields |
  |---|---|
  | `std:git.commit@1` | `{repository, sha}` |
  | `std:git.file@1` | `{repository, commit, path, blob?}` |
  | `std:forge.change@1` | `{repository, number, url, head_sha, state}` |
  | `std:forge.comment@1` | `{url, change?, author?}` |
  | `std:forge.check@1` | `{repository, sha, name, conclusion, check_id?}` |
  | `std:object@1` | `{uri, digest, media_type, size}` |
  | `std:url@1` | `{url}`, under R-BTN-92's link rule |
  | `std:effect@1` | `{kind, ref?, at}` |
  | `std:roster@1` | `{host, source, members: [<forge user id>]}`, the arena's roster (R-BTN-66); IDs are decimal strings, never logins |
  | `std:notified@1` | `{entry, told: [<person>], unreachable: [<person>]}`, delivery results with no channel or address (R-BTN-209; not built, B-487) |
  | `std:decision@1` | `{id, leg, option, reached, ref?, answered_by?, commit?}`, a person's answer (R-BTN-116) |
  | `std:head-question@1` | `{question, heads}`: a person's question with a bounded list of named commit heads for a scoped option (R-BTN-116) |
  | `std:review-question@1` | `{finding, question, options, recommended}`: bounded display text and the zero-based index of the recommended option; see [the standard courses](../../docs/standard-courses.mdx) |
  | `std:owner-question@1` | `{question, finding?}`: bounded display text, a leg's question for a person's leg whose options are the course's (R-BTN-116) |
  | `std:ticket-dependency@1` | `{ticket, evidence}`: a local ticket id and bounded one-line evidence of a missing prerequisite; retiring with `suspend_output` (B-564) |
  | `std:host-flaky@1` | `{host, files: [{file, seconds}]}`: isolated test reruns that passed |
  | `std:arrival@1` | `{leg, reached, next?, ref?}`: a leg's arrival at one of its outcomes (R-BTN-39, R-BTN-191) |
  | `std:evidence@1` | `{ref, kind}`: work a ticket may have had done outside Baton, `kind` `merged-early` or `mention` (R-BTN-203); Baton also keeps a refused arrival as `fact` (R-BTN-39) |
  | `std:git.implied@1`, `std:git.output@1` | the sync's attestations (R-BTN-191) |
  | `std:git.evidence@1` | `{claim, evidence, found}`: whether git or the forge shows the evidence an unconfirmed end named, `evidence` exactly as the observation listed it — the sync's attestation (R-BTN-10, R-BTN-191) |
  | `std:api-capacity@1` | `{window_s, remaining_permille, resets_at_min?}`, integers: a quota's window, what remains of it in ‰, and its reset in epoch minutes. The library's one open schema, so a resource's schema refines it by adding fields |

  A course extends one by refinement. A published `std:` version never changes; a new field is
  a new version.
- **R-BTN-111 (a course's signature).** `status: built` A course's **input** is its `start` station's `entry`;
  its **output** is each end station's; its signature also lists the conditions its legs may
  raise (R-BTN-160). `baton course test` prints it, and the arena's stats carry it per
  course.
  - **`spawns`.** A leg that files children declares `"spawns": {"course": <id> | [<id>…] |
    "*", "provides": [<output>…]}`: the course its children run, several, or `"*"` for any
    course the arena lists other than its own. The kit checks that what it provides meets
    each such course's input; a child filed on another course is a script fault. The file also
    accepts `lifetime` (`parent` or `station`), which nothing acts on yet.

  <a id="sec-5-5-call-preflight"></a>

  **Call preflight (B-751).** The pure version 1 contract below does not add course file
  keys, a policy write API, a source write, or any new path to creating a ticket.

  The calling leg's registered declaration is `{version: 1, creation, later_publication}`.
  `creation` is `source-first` or `internal`; the remaining flag is a boolean. An absent
  declaration means source-first with no later publication. The arena restriction is
  `{version: 1, creation, allow_later_publication, require_file_merge, record_on_failure,
  forbid_descendant_publication}`. Its default is `source-only` with all flags false.
  Unknown keys and versions are refused. Baton supplies the arena restriction and the
  inherited prohibition; neither is ticket input.

  | Leg requests | `source-only` | `either` | `internal-only` |
  |---|---|---|---|
  | Source first | Allow | Allow | Refuse |
  | Source first with later publication | Refuse | Refuse | Refuse |
  | Internal, no later publication | Refuse | Allow | Allow |
  | Internal, with later publication | Refuse | If allowed by the arena | If allowed by the arena |

  - File merge and record-on-failure both require the source-first path, even if later
    publication would otherwise be allowed. An internal-only restriction with either
    requirement is itself invalid. Source failure never switches the path.
  - An inherited prohibition refuses source creation and later publication. Pass it to
    descendants unchanged; an arena can also set `forbid_descendant_publication` to add it
    to the child's descendants without changing this child's path. Whether the caller has
    a source record is immaterial.
  - The checked result pins the path and the applicable flags. Recheck against current
    restrictions before any effect. A valid plan for later publication confers no authority
    to publish; that act needs separate authorization. Dispatch, binding and admission are
    not part of this validator (R-BTN-165).

  A call's version 1 input descriptor has exactly `{version, course, course_version,
  parent_brief_version, reader_ref, content_digest, fields}`. The course and its version
  must match the selected target. The reader reference must match the authorized one
  supplied by Baton; it and the parent brief version are opaque tokens of 1–128 ASCII
  letters, digits, dots, underscores or hyphens, beginning with a letter or digit. Neither
  is an endpoint or credential. `content_digest` is `sha256:` followed by 64 lower-case
  hexadecimal digits. The number of approved fields has the same limit as the ordinary
  start station's `entry` (64). Each field is `{name, schema, digest}` with a distinct
  contract name, a known versioned schema and a digest in the same format.
  Required field names and schema identity or refinement come from the target's ordinary
  start signature (R-BTN-109); any additional fields are bound to the digest too. There
  are no inline values or ticket text (R-BTN-33). The reader and byte/schema verification
  stay outside this check (R-BTN-98).

  The input digest is SHA-256 over canonical JSON of that descriptor with its fields
  sorted by name. The invocation digest is SHA-256 over canonical JSON of
  `{version: 1, slots: [{slot, input_digest}, …]}`; use 1–32 slots with distinct opaque
  tokens and checked descriptor digests, in request order. Canonical JSON sorts object
  keys and preserves array order (R-BTN-188). Neither digest is an approval on its own.
- **R-BTN-112 (declarative views; Baton's renderers).** `status: built B-54` A schema may carry `x-baton-view`:
  `{title?, summary?, fields?: [{label, pointer, as, unit?, max?, tones?}]}`, ≤ 4 KB and ≤ 24
  fields.
  - `title` and `summary` are templates where `{<JSON Pointer>}` is replaced by the value as
    text; nothing else is interpreted. `as` is `text`; `number` (with `unit`); `time` (RFC 3339,
    shown relative and absolute); `gauge` (against `max`); `status` (a string mapped by `tones`
    to `ok`, `warn`, `bad` or `info`); `table` (an array of objects, ≤ 50 rows, columns the
    first row's keys, cells as text); `link` — a link only when it passes R-BTN-92's link rule
    for the ticket's repositories or its host is in the instance's `link_hosts` (R-BTN-157),
    else text.
  - **One renderer per channel** in the shared library: `plain`, `html` (every value escaped,
    inline styles only, no script, image or remote resource) and `ui` (the dashboard, under
    §12.3's rendering rule). Courses never ship rendering code.
  - **Fallback:** the value's own schema's view, else the nearest up its base chain, else a
    generic rendering of keys and values two levels deep, truncated.
  - Core events are rendered by core's templates, each with one slot for the course's view of
    the relevant value.

### 5.6 Gates a course can set: tags, bars and capabilities

- **R-BTN-60 (tags: the one generic gate a course can set).** `status: partly B-552` A runner's heartbeat carries
  `tags`, course-defined strings (`family:<name>`); every posted leg carries `barred_tags`. Core
  refuses a claim or `advance` with `barred-tag` when the runner's tags meet the leg's barred
  tags — those posted, joined by the owner bars in force on that leg (R-BTN-67) — without knowing
  what a tag means.
  - A course bars by what the **claimant** of a leg is, never by what a subagent it spawns
    will be.
  - Tags are self-reported and bind cooperating runners only (R-BTN-66).
  - A tag matches `^[a-z0-9-]+:[A-Za-z0-9._/-]{1,96}$`; at most 32 per runner; free text under
    §12.3.
  - B-552 renames tags to **labels**, which also carry what the heartbeat sends today as `kind`
    and `model_id` (§8) (not built).
- **R-BTN-67 (owner bars and required bars).** `status: partly B-552` Two rules over tags, set only by owners
  (R-BTN-66).
  - **An owner bar** is `{course, tag, legs, applies: 'claim' | 'claim+advance', starts_at,
    ends_at?, release_holders, reason}`. `course` is a course id or `*`; named `legs` need a
    named course; empty `legs` is every leg. `reason` is a short id that becomes the release
    reason `released:<reason>` (an open set) and may not be one of the closed end reasons (§9),
    so an owner bar's release is never a failed attempt. While in force its tag joins the
    barred tags of the matching legs of the arena's tickets on that course, at claims only
    or at claims and advances. With `release_holders`, when the bar starts the alarm sends
    `release` to every holder whose runner carries the tag and whose claim is running or about
    to run a matching leg. The heartbeat response, the sync's observation and the fleet view
    (R-BTN-99) carry the bars in force. Setting or lifting one is an `admin` event and
    records a sync want (R-BTN-94).
  - **A required bar** (retiring, B-552, with what R-BTN-142 refuses for it) is
    `{course, leg, except?, tag_prefix}`: `course` an id or `*`; `leg` a
    leg name (only under a named course) or `*`, every leg but those in `except`. When a leg it
    covers leaves a ticket's station, or a claim advances into it, and its bars — posted, joined
    at an advance by the holder's `bars` (R-BTN-63) — hold no tag with the prefix, the leg is
    stored `waiting` on `policy`, the advance is refused (`not-eligible`, `policy`), the board
    still moves, and `baton.required-bar` is raised; so is a posted snapshot lacking the prefix
    for a leg a claim ran on the holder's `bars`.
- **R-BTN-142 (bars and renames).** `status: built` Bars name legs literally, as stored.
  - **Refused files** (R-BTN-69): two stations, or two legs, with the same `renamed_from`; a
    `renamed_from` naming a name the file still uses; a leg's `renamed_from` naming a station or
    a station's naming a leg; and a file that has no leg an owner's required bar names, under
    that name or as a `renamed_from`, until an owner changes or drops the bar.
- **R-BTN-121 (capability types are declared by the arena or the course file).** `status: partly B-354 B-642` A capability is
  `<type>:<value>`, compared as a string, or the built-in bare `human-operator`.
  - **The arena may declare its types** once, as `capability_types` in `.baton/baton.json`
    (R-BTN-51), a control input (R-BTN-184), in the shape below. A course file may still declare
    a type, but only as the arena declares it: where the arena declares types, a course declaring
    a type the arena lacks or defines differently is refused, naming the type. A declaration a
    sync posts, once accepted, stays in force until a later sync posts another: a sync whose
    `.baton/baton.json` no longer declares `capability_types` posts none, its courses are checked
    against their own declarations, and the declaration in force still decides which types come
    from the executor (clearing it: not built, B-642).
  - **The course declares its roles, and its types where the arena declares none:**

    ```json
    "capability_types": {
      "vpn":        {"description": "a tunnel to a named network", "values": "^[a-z0-9-]{1,32}$"},
      "credential": {"description": "a named secret in the runner's env", "values": "^[A-Z0-9_]{1,64}$"} },
    "capability_roles": {"deployer": ["vpn:corp", "credential:DEPLOY_TOKEN"]}
    ```

    A type id matches `^[a-z][a-z0-9-]{0,31}$`; `values` is a pattern in R-BTN-108's engine. A
    numeric need is a type declared `"compare": "at-least"`, whose values are whole numbers: a
    requirement `memory-mb:8192` is met by a runner that has `memory-mb:<n>` with `n` at least
    8192 (not built, B-354). A type declared `"from": "executor"` stands for what a runner's executor does: a capability of
    it counts for a runner only when its heartbeat's `executor.provides` names it (R-BTN-107),
    never from what the runner or its grant declares, though the grant still has to admit it
    (R-BTN-58). The rule holds for the type throughout an arena that declares it so, or, while
    the arena declares no types, any of whose courses does. A role expands to its list once; roles do
    not nest. Baton accepts the file only if every capability a leg lists, after expansion, is
    of a declared type with a matching value — the arena's, where it declares types — or is built-in. A role naming `human-operator` or
    another role holds the file (R-BTN-157); so does a role named a vocabulary name — a
    capability, `human-operator` or `none`. A course may not declare a type named `runner` or
    `human-operator`.
  - **Built-ins:** `human-operator`, the claimant's own statement that a person works the leg —
    a runner's that a person operates it, a session claim's (R-BTN-372), or, for the one claim
    that serves it, a join request's (R-BTN-374) — and the type `runner` (R-BTN-133).
  - **Operator legs.** A course may name the runner legs a person works,
    `"operator_legs": [<leg>, …]`. With none named, its start leg is its operator leg when that
    leg qualifies, and it has none otherwise. Baton accepts the file only if each named leg is a
    runner leg of the course, not `autonomous`, not `trusted`, with a run deadline (R-BTN-167),
    `"sessions": "allow"` (R-BTN-372) and, where it narrows its `conditions` (R-BTN-160), one
    admitting `interact` (R-BTN-195). `"operator_legs": []` names none. A ticket's `human-operator`, whether its tags carried
    `OP` (§4.2) or its `requires` names it, counts at rule 4 (§6.6) only at its course's
    operator legs; on a course with none it counts at every leg. The scope is the course's:
    nothing of it is posted or stored with the ticket. For the proposed `credential:<NAME>` environment scoping,
    see R-BTN-144.
  - A course's types and roles are served with its course file and shown on the **Courses**
    view, which lists every type two courses define differently; the arena's types are served
    beside the courses (§14).
  - **The runner declares what it has** when it starts. A capability it declares with a lock
    file is one that a single runner on the machine may use at a time: the runner declares it
    only while it holds the file's exclusive lock, and takes the lock before it claims, or
    advances into, a leg requiring the capability (R-BTN-178).
  - A host may configure checked capabilities in its runner configuration. The runner runs
    the check at start, before claiming, and periodically while idle. Only a passing check
    contributes its capability to the runner’s declaration.
  - **Grants** list capabilities (R-BTN-58) and may name `<type>:*`, never a role: the CLI
    expands roles from the latest accepted snapshot, and before signing `<type>:*` prints every
    course defining the type and asks to confirm when their definitions differ (R-BTN-157).

### 5.7 Changing a course

- **R-BTN-22 / R-BTN-65 (course versions).** `status: built` `status: built` Each course entry carries two integers.
  - **`version`** is bumped by any commit that changes how a runner must behave on the course —
    any file in its `protocol_files`.
  - **`min_runner_version`** is raised only when a runner on an older version would misbehave;
    a change to `rank.mjs` raises it only when the course needs every runner to rank alike
    (R-BTN-98).
  - **Rule 9.** The runner declares each course's `version` from the configuration commit
    chosen at startup (R-BTN-72). In the home-branch development mode the next heartbeat
    instead declares the list refreshed after bringing the checkout to a snapshot (R-BTN-34).
    An ahead, diverged or edited checkout keeps its last good list in that mode.
    A runner declaring a ticket's course below `min_runner_version` gets no
    new claim on it (`stale-skills`).
    Rule 9 is checked at a claim, never at an `advance`, so a
    held claim finishes under its protocol. It reads the home's course version, not the runner's
    code. Runner features use R-BTN-133.
- **R-BTN-64 (in-flight tickets survive a course change).** `status: partly B-352` Where a ticket is, is Baton's
  (R-BTN-39), so a new course file must accept every live ticket's station and queued leg, or
  map them by `renamed_from`.
  - **Renames.** A renamed station or leg carries `renamed_from`. When Baton accepts the file it
    rewrites, in one transaction, every active claim's `station` and `leg` and every per-leg
    record keyed by an old name (§13) to the new names, and from then on resolves every old
    name it meets to the station or leg whose `renamed_from` names it. Runs count toward
    `max_runs` under the resolved name; attempts, backoffs, expiry instants, blocks and held
    positions carry over unchanged.
  - **Removals.** A claim whose station or leg the new file lacks, even under a rename, keeps
    its lease; its heartbeat says `station: unknown`; the session finishes or abandons the
    work, writes its hand-off and ends `released:course-changed` — not a failed attempt, needing
    no confirmation — and the ticket waits `course-changed` until the owner adopts it at a
    station the new file has (R-BTN-39). Removing a station or leg must raise
    `min_runner_version`.
  - A ticket keeps no record of the course version it started under: its course history is the
    record (R-BTN-39).
  - If a former end reached by a person's answer becomes an intermediate station, Baton makes a
    selection want for the ticket there (R-BTN-205), provided the new course still admits the
    recorded answer's source. If the source is no longer admitted and the answer's preceding
    station still admits the person leg, Baton queues a fresh question there (`next_source:
    baton`). The historical answer remains in the record.
  - **Queued legs and open wants.** A renamed queued leg resolves through `renamed_from`. A
    queued leg that the course in force does not have leaving that station is unqueued, raises
    `baton.course-changed` and makes a selection want under the new course (R-BTN-205). A ticket
    with no claim at a station the new file lacks waits `course-changed`, with no selection,
    until the owner adopts it (R-BTN-39). A leg added later changes no queued leg. A selection
    want open when the new file is accepted is withdrawn, and a new one made under the new
    course; a verdict answering the withdrawn want is refused `not-open`.
- **The test kit.** `baton course test <repository root> <course>` (R-BTN-127), run by a config
  repository's CI on a PR that changes `.baton/` (R-BTN-133), starts a local Baton, posts the
  PR's board with the proposed `.baton/` and needs no production access. It fails when:
  - the file fails R-BTN-69's validation, or a field's own rule;
  - a live ticket's position no longer stands on the graph and no `renamed_from` maps it, or a
    station or leg is removed without a raised `min_runner_version` (R-BTN-64);
  - a contract cannot be met: a required input's producer does not lie on every route from
    `start` to each of the consumer's `from` stations, its version is not in `accepts`, a schema
    is missing, invalid or does not refine its base, an `entry` cannot be met by every arriving
    leg, or a `spawns` does not meet a named course's input (R-BTN-82, R-BTN-108, R-BTN-109,
    R-BTN-111);
  - an override or a leg script breaks R-BTN-131 or R-BTN-133;
  - a stub's `close` accepts what it should not: a leg that claims a PR must fail an agent that
    exits 0 with no PR;
  - a generic scenario fails against the course (§15, S-BTN-28).

  It warns where the owners' bounds cut a course's retry policy (R-BTN-122), and prints the
  signature (R-BTN-111) and the capability types and roles (R-BTN-121).
- **A course can see how it performs.** `GET /v1/repositories/{repository}/stats`, readable by
  any key granted on the arena (R-BTN-58), returns over a window: per station and leg, how
  long tickets waited and legs ran; claims by end and detail; suspensions by station and what
  they waited on; `off-graph` transitions; each course's signature and queue depths against
  bounds. Aggregates and ids only.

### 5.8 The standard courses

The [proposed production delivery course](../proposals/production-delivery.md)
would call `create-pr` and continue through deployment, verification and monitoring.
It is not among the shipped courses.

- **R-BTN-131 (the standard courses).** `status: partly B-28 B-356 B-464 B-521` A standard course is one the baton repository ships
  with the CLI, under `src/defaults/`: `create-pr` (the default), `review-pr`, `bug-report`,
  `draft-ticket`, `decision`, `build-app`, `create-spec` and `spec-to-tickets`. An arena
  scaffolds one with `baton repo init --course <id>` and needs no course code of its own.
  "Standard" names where they live, not a privilege: core imports nothing from them
  (R-BTN-50), and the CLI reads them as any course. They assume no particular deployment and
  run under every preset.
  - **Their contract is not here.** What each standard course does — its graph, its legs, the
    facts it reads and the lines it writes — is stated in
    [the standard courses](../../docs/standard-courses.mdx) and the course's own files. The
    bullets below bind the CLI and the runner for every course.
  - **Their selectors.** A standard course whose stations have more than one leg out ships its
    own `select.mjs` (R-BTN-205), choosing over the inline outputs its legs return and the
    facts the sync attests; the others use the default selector.
  - **Mapped PR coverage.** The course reader reads the home and every mapped repository on
    its registered forge, verifying pinned identities, including the home's when pinned, and
    reading each default branch and all pages of PRs. It maps explicit PR references in the
    target forge's PR form and same-repository branch matches; a fork needs an explicit reference.
    Missing repositories, pages or explicit PRs do not count as empty lists. With full coverage,
    a mapped open PR is `open`; a complete set of default-branch merges under R-BTN-203 is
    `merged`; the remaining fully read sets are `incomplete`. With partial coverage, a mapped
    open PR in a fully read repository is still known open. This report is not proof of
    operation delivery. Its digest summarizes the default branches and mapped PR facts, not
    the time or identity of the reader. A mapping revision binds the ticket, repository reach and
    coordinates, branch patterns and explicit references. The course sends only the bounded
    summary (R-BTN-181), never the raw list, ticket text or forge credentials.
  - **Request courses.** A course whose file carries `starts_from: request` is entered by
    `baton request "<one sentence>" --course <course>` (R-BTN-127); no other course is.
    The command files one ticket (R-BTN-74's source): the id from R-BTN-199's allocator, the
    sentence as `title` and `description`, `status: available` and `tags: [request]`. It pushes
    it as one commit to the default branch, from a throwaway worktree, retrying on a moved
    head. Where the forge refuses the push because the branch is protected, it pushes the same
    commit to `baton-request/<ID>` (R-BTN-190) and opens a PR from it with the caller's forge
    credential; with no credential, on a `git` forge, or on any other refusal it reports git's
    own words and exits non-zero. It refuses a course `.baton/baton.json` does not list.
  - **The agent command.** A leg's stub runs the config repository's `.baton/baton.json` `agent_command`,
    else the command of the harness `baton runner start --harness` names. The runner passes it
    to every executor in `brief` (R-BTN-107). The command names the harness and its arguments,
    not a model: the course chooses a leg's inference needs (R-BTN-121), and the runner's
    executor resolves them to a model. A `--model` in the command is a fallback, used only by an
    executor that resolves no needs. An arena's `agent_wrapper` — or
    `BATON_AGENT_WRAPPER` in the leg's environment, which wins — is one more command whose
    words precede the agent's; Baton builds nothing in its place.
    A `reads_only` leg instead uses the restricted invocation in R-BTN-183.
    - The spawn has no shell: each command string splits into words as `sh` would, with no
      substitutions, and runs with the ticket id, the leg and the checkout appended. Stdin is
      closed; stdout and stderr are captured.
    - The environment carries `BATON_COURSE`, `BATON_LEG`, `BATON_TICKET_FILE` and
      `BATON_INSTRUCTIONS` (the leg's instruction file at the claim's snapshot), and
      `BATON_ANSWER` on a leg whose result depends on the agent's answer.
    - The command's exit is the agent's completion. A stub may also conclude an agent that
      stays silent or outlives the leg's ceiling: it kills the agent and judges the output
      received as it would an exit's. The bounds are the course's.
      Silence is every signal quiet: the agent's stdout, the wrapper's log, the harness's
      store and, where the stub can read it, CPU used by the agent's process tree, since a
      tool the agent runs may work for long minutes without a line or a write.
    - The answer is the last line of the agent's output that begins with one of the course's
      values as a whole word, with at most one PR URL after it. No such line fails the leg.
    - A stub whose leg claims a PR verifies it on the forge before it reports a position: an
      opened PR open, a merged change every PR of the ticket merged and none open. It does not
      retry the agent or turn a failed verification into an arrival. A verification the stub
      cannot complete, because a forge or git read failed, ends the leg `error.transient` with the
      failed read and the error it returned; only a read that answered and disproves the leg's
      claim ends it `error.contract-output`. This holds for every check a standard stub makes
      before it reports, the dependency suspension's check that the leg left no work (R-BTN-71)
      included (B-470).
    - A standard stub retries a push rejected with a known forge server error twice, with waits,
      pushing the same commit each time. If those attempts fail with a server error, the leg
      ends `cannot-finish:transient` (§9.4). Policy, permission and unknown rejections are not
      server errors. When the forge verifies there is no required open PR, the stub first
      preserves unpushed commits on the checkout's matching ticket branch at `origin`, using
      the leg's existing access and never forcing. A successful push does not satisfy the PR
      contract. A server failure exhausting the recovery attempts names the commit and branch.
    - A run of a leg with `passes` (§5.2) that makes more than one (B-433) starts the command
      once per pass, in parallel, in the run's one session: each pass has `BATON_PASS` (its
      ordinal, from 0), `BATON_REVIEW_MODE=pass` and `BATON_PASS_OUTPUT`, the file it writes its
      findings to, as a JSON list, posting nothing. No pass's inputs name another's. When every
      pass has ended, the stub runs the command once more with `BATON_PASS=0`,
      `BATON_REVIEW_MODE=merge` and `BATON_PASS_OUTPUTS` naming every pass's file. The merge
      alone posts, and its answer is the run's one answer. A pass that fails, or leaves no
      list, fails the run and no merge runs. The idle watch and the ceiling cover every pass.
      Which model a pass uses is the executor's, by its ordinal (R-BTN-107).
  - **`create-pr`'s test gate** (B-427). Run `run-tests` before the first review and before
    merge, after approval or the owner's `merge` answer. Before first review, a recorded green
    result still counts for unchanged home PR content when the default branch moves. A new
    content push reopens that gate, and review still waits for mapped PR CI. Red queues `fix`
    without spending a review round. A fix reaching `fixed` queues the next review with its usual CI wait.
    With `test_rerun.after_no_push: true`, a normally completed no-push fix of a
    recorded red at `reviewed` may stay there and request a full `run-tests` once
    per failed tree (S-BTN-380). Require a single mapped home PR, the recorded
    marker at its tip before preparation, the same base and candidate tree, and
    the unchanged prepared remote head. Exclude owner instructions, conflicts
    and shared default failures. Count completed fix self-loops in Baton's history;
    unreadable prior evidence grants no retry. A repeated no-push fix is blocked.
    Preserve approval only on the prepared head and its subsequent recorded
    empty gate markers. A content push after the handoff requires a new review.
    For a new hand approval after the handoff, check the exact recorded
    arrival reference and its reviewed head. A later unrecorded verdict
    cannot substitute for that review.
    The merge stub
    refuses a home PR without a recorded green pre-merge gate on its live head and default
    branch; a push seen after its empty evidence marker invalidates the gate. The stub
    fast-forwards the exact tested default tip to a merge commit with the recorded tree and
    the recorded PR tip as its second parent. A moved default tip refuses the write. The
    write does not lease the PR branch. A test waiver applies only before the first review.
    Keep the selected home forge across the agent call. Require a single
    unchanged Git destination for both fetch and push when landing the
    tested candidate and checking its ancestry.
    After the stub pushes this merge, if the only open home PR still has the
    selected number, repository, branch, head and base, repeat the home forge
    read after 2, 5, 10 and 20 seconds at most, stopping on cancellation or a
    changed result. Never repeat the agent or push for this check. Require the
    forge to identify that exact PR and merge commit, verify default-branch
    ancestry and apply the usual checks to every sibling before reporting success.
    Other repositories use their own CI. A merge outside Baton is not gated by Baton.
  - **Repository test command.** The standard create-pr gate reads `test_command` from
    the pinned repository’s `.baton/baton.json`, using the verified `agent_command` revision
    when signed control applies. Its first string names the executable and
    each remaining string is one literal argument. The leg rejects an empty array, blank
    entries, non-string entries, NUL and line breaks. It invokes the command without a shell.
    When absent, the leg runs `npm run <test_script>` (default `test`). Only npm invocations
    use npm dependency setup. Isolated file reruns require `npm run <script>`.
  - **Checks that do not count.** `ignored_checks` in the home repository's `.baton/baton.json`
    is an array of check names. A check with one of these names neither holds nor fails a PR, at
    home or in another repository; every other check still counts. A name matches exactly: the
    check run's name on GitHub, the status's `name` on GitLab and its `context` on Gitea. If no
    other check has registered, the PR still waits. The sync and the legs read the same list. The
    legs read it at the verified `agent_command` revision when signed control applies. Blank or
    padded names, control characters and any other shape are refused. Where a token cannot read
    check runs and the sync reads workflow runs instead, nothing is ignored.
  - **The test gate's bound is the leg's, or the host's when larger** (B-464). A standard leg's
    test command and any `npm ci` are bounded at 1,800 s, the
    leg's own bound. The runner host's operator may raise it, never lower it, with
    `BATON_RUN_TESTS_TIMEOUT_S` (whole seconds) in the environment the leg inherits, as with
    `BATON_AGENT_WRAPPER`; an arena cannot set it. A value below the leg's bound, past
    the leg's five-hour ceiling, or not a positive whole number is ignored, and the runner says
    so at its start, as the leg does on its stderr. The runner prints a value in force beside its
    banner. A run that outlives its bound names the bound and its source, the leg or the host.
    The bound only lengthens a wait: it never skips a test or changes a verdict.
    The same bound applies to each isolated rerun of the test gate.
  - **Overrides replace `run`, never `close`.** A config repository's `legs/<leg>.run.<ext>` exports
    `run(ctx, standard)`; the leg script loads it as R-BTN-72 specifies and calls it instead
    of its own `run`, keeping its own `close`. Its position must be an edge. An override keeps
    the leg's contract `version`.
  - **A runner serves every course its arena declares**, each at its version (rule 9 per
    course); `--course <id>` narrows that to one, and a course the arena does not declare is
    refused at startup. So is an arena held by another live runner. The claim answer's
    `course_id` names the ticket's course, which the runner loads as R-BTN-72 specifies.
    A claim runs one leg at a time.
- **R-BTN-190 (leg state).** `status: built B-101 B-149` State one leg hands the next that must never reach the default
  branch, such as review rounds and their answers, goes where the PRs the course reads live.
  Every claim response says where, as `leg_state`, and no policy knob chooses it: `forge` when
  the config repository is on a forge or the claimed ticket's course reads PR facts, and `branch` otherwise.
  - Under `forge` the rounds are the PR's conversation, on whichever forge holds the PR.
  - The branch namespaces `baton-legs/*`, `baton-request/*` and `baton-ticket/*` are reserved:
    the course validator refuses a `branch_pattern` that matches one, so no reader of
    `branch_pattern` sees such a branch and no work branch's name collides with one.
- **R-BTN-124 (the planning course, `epic`).** `status: specified B-13` Not built: `epic` is on the proposal page
  [courses](../proposals/courses.md).

### 5.9 Capabilities are the claimant's statement

- **R-BTN-174 (capabilities are matched by name; what a runner has is its own statement).** `status: partly B-354` Core
  matches the capabilities a ticket and its leg require against what a runner declares, by name,
  or by value for an at-least type (R-BTN-121); a grant's `<type>:*` admits every value of the type. A runner's capabilities for
  an arena are its declared ones and its executor's `provides` (R-BTN-107) that its grant
  there admits (R-BTN-58), together with its declared `runner:` capabilities (R-BTN-133); a
  session claim's are R-BTN-372's. Rule
  4 reads them (§6.6), `fleet_capabilities` counts them (R-BTN-75). Baton checks no declaration: a runner that declares a capability it lacks is
  only offered legs it cannot finish (R-BTN-66).
  - **A run's own requirements.** A `run` verdict's `requires` (R-BTN-205) joins the leg's
    capabilities for that run: Baton stores them as the leg's `capability` rows while it is
    queued (R-BTN-75), and rule 4 matches them at the offer, the claim and the `advance` that
    starts the leg (not built, B-354).
