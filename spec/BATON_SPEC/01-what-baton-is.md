---
title: "1. What Baton is"
description: "Baton orchestrates a software factory."
---
## 1. What Baton is

Baton orchestrates a software factory. It coordinates the implementation of prescribed
work by handing **tickets** to **runners** under fenced leases. The
[product scope](../../docs/context/product.mdx#where-baton-starts) guides which
capabilities belong in Baton. Core is independent of the courses it coordinates.

Baton is the source of truth (R-BTN-35). The ticket source holds each ticket's file and git the
work's evidence; a change made there after Baton last read it reaches Baton with the next sync,
which updates Baton's record. What no push may decide (claims and leases, each ticket's course
history and position, attestations, owner settings and grants) no snapshot overwrites; a sync
reaches it only through Baton's own rules (R-BTN-35). A ticket
follows a **course** whose logic is code in its arena's config repository; Baton knows only the course's
contract (§5), runs no repository code (R-BTN-98) and writes no git itself (R-BTN-171). The
**runner** launches its leg processes, stops them and notices when they are stuck; **Baton**
collects information (the sync, readings, claims) and recommends legs. Nothing else supervises a
leg's process. One Baton is one tenant (§2).

**Execution.** Arenas on one server have their own policies (R-BTN-188).
Legs have stateless boundaries (R-BTN-38); the host chooses the executor
(R-BTN-107). See [what the deployment must enforce](12-security.md#sec-12-8)
and the [proposed ways to use cloud sessions](../proposals/checks-and-executors.md#sec-2-3).

**Completion.** A course defines its end stations (R-BTN-70). A merge establishes
neither deployment nor the effect of a change in production. For the distinction
between delivery, bounded operational verification and longer-term evaluation, see
[where a course ends](../../docs/context/product.mdx#where-a-course-ends).

**Operational evidence.** People and agents can reconstruct progress from Baton's record
and consult the sources in R-BTN-1 for facts held elsewhere. Baton detects conditions and
measures outcomes (R-BTN-79, R-BTN-163). The reader interprets them. A reported explanation
has its writer's standing (R-BTN-181); a diagnosis grants no permission (R-BTN-186).
The [proposed investigation reads](../proposals/operational-evidence.md) extend how readers
can follow this record within R-BTN-33's storage limits.

**Names.** A **ticket** is the unit Baton hands out, `<repository id>:<local id>` to Baton
(R-BTN-47). A **course** is the process it follows: **stations**, where a ticket rests and a
hand-off is written, joined by **legs**, one step each (§5). A **claim** is a runner's lease
on one ticket, running its legs one at a time; a runner may hold several (§9, R-BTN-4). A
**suspension** ends a claim `suspended:<station>` (R-BTN-71). A **runner** is a process that
claims and runs legs (§8). The **sync** reads git and posts the arena's **board** (§4).
**Blocks** say why a leg cannot start (§6). **Conditions** are raised by legs or Baton and
resumed by a **restart** (§7). "Workflow" means only a CI workflow; "activity" only a record of
§9.

- **R-BTN-1 (one home per fact).** `status: built` Each fact has one authoritative home; a copy elsewhere is
  derived and says so.

  | The ticket source (R-BTN-74) and git: the arena's config repository, and the repositories and PRs its course reads | Baton |
  |---|---|
  | tickets: bodies, Status notes, ids, statuses, withdrawal, tags; closure, where the store names no coordinator | each live ticket's filter fields (R-BTN-33), copied from the ticket source at each sync (R-BTN-35); each ticket's course history and position (R-BTN-39); closure, in a Dibber store that names Baton as its coordinator (R-BTN-74) |
  | leg evidence: commits, branches, PRs, checks, reviews, closing markers, hand-off documents, a person's answer in git | claims, leases, activities, history, events; attestations (R-BTN-181) |
  | `.baton/`: courses, ticket source, station functions, ranking code; course data | the course registry and each course's opaque data, as posted |
  | transcripts | pointers to them |
  | | runners, messages, readings; keys, grants, owners, settings, bars (R-BTN-66); overrides; conditions, timers and the outbox (§7) |

- **R-BTN-193 (git is never a lock or a counter).** `status: partly B-176 B-178 B-289` Baton is the one place concurrent writers are
  serialized: who holds a ticket is Baton's lease (R-BTN-4), and a number that must be unique
  across concurrent branches is one Baton hands out (R-BTN-199). Git records the work; it never
  decides who holds something or which number is next.
  - Nothing new uses git as a lock or a counter. A ticket or amendment proposing one is a change
    to Baton, not in it, and goes to the owner.
  - **Legacy, removed with its code.** What remains of coordinating through git is marked legacy
    where it is specified, is never extended, and leaves with the work that retires each: the
    next-free scans of git (B-176, B-178); the cutover, which serves an arena that
    coordinated its claims through git before Baton (§16, B-566); and every passage elsewhere that
    serves only one of these. A collision one still produces is caught by the sync's duplicate-id
    refusal (R-BTN-74, R-BTN-147) or at merge.

- **R-BTN-33 (Baton holds filter fields, never content).** `status: partly B-352 B-483 B-486` Per live ticket Baton stores what
  matching (§6) and the dashboard's lists read (the `tickets` columns, §13), the position it holds
  (R-BTN-39), and an opaque `display` object of which core reads only `project`, for the ticket's
  row, and `status`, by equality (R-BTN-85). It never stores a body, Status notes, exit
  criteria, a PR list or other prose; the dashboard links each ticket that has a `path` to its
  file on the forge.
  - It may hold **pointers and digests, never content**: evidence pointers, input and output URIs
    and digests (R-BTN-82, R-BTN-83), a leg run's log directory (R-BTN-128), session pointers (which may themselves be credentials) and a session's Spotter target (R-BTN-113), transcript pointers, and
    the credential id that answered a condition (R-BTN-163). A leg's
    output never passes through Baton (R-BTN-128); the one inline output value is R-BTN-108's.
  - **Opaque blobs** are the other inline values, capped by §12.3: course fields and course data,
    profiles, reports, `rationale`, a reading's `detail`. Core never reads them, so it cannot stop
    a course from putting prose in one; doing so breaks this rule, and the CLI's default sources
    and standard station functions post none.
  - **The exceptions: bounded display text.** Baton stores the following short texts and shows
    them only as text (§12.3):
    - An end's `detail`, at most 200 characters (§9.4).
    - A selection verdict's `because` reasons and an `attention`'s reason, at most 128 characters
      each (R-BTN-205).
    - A person's leg's question text, at most 300 characters per text field (R-BTN-116).
    - A person need's text, at most 128 characters (R-BTN-120).
    A selector or runner that puts ticket content in a reason breaks this rule as an opaque
    blob's prose does.
  Personal state is not ticket content: the people records, channels, preferences and sealed
  ciphertext are stored separately (§13.2; R-BTN-206, R-BTN-207, R-BTN-208).
- **R-BTN-35 (Baton is the source of truth; a newer change in the ticket source or git updates it at the next sync).** `status: built` Baton's
  record is the truth about every ticket it holds. It owns each ticket's course history and
  position (R-BTN-39), claims and leases, attestations (R-BTN-181), owner state (R-BTN-66), and a
  ticket's closure in a store that names Baton as its coordinator (R-BTN-74), and no snapshot
  overwrites them. A sync reaches them only through rules of Baton's own, each in its owning
  section; among them: the staleness below; confirmation by observation (R-BTN-10); where a
  ticket starts and an imported position is placed (R-BTN-39, R-BTN-88); fact arrivals and
  evidence, which can queue the reconcile leg (R-BTN-39, R-BTN-203); a course change (R-BTN-64,
  R-BTN-83); hold lifts and renumbering (R-BTN-12, R-BTN-147); the sync's own attestations and
  the records Baton writes from the sync's facts (R-BTN-191, R-BTN-181, R-BTN-82); an unposted
  child's drop (R-BTN-86); and, on the legacy interim path until B-352, a posted `next_leg`
  that fills or replaces the queued leg. Every other ticket fact it holds
  (existence, filter fields, version, a withdrawal) is changed in the ticket source, never by
  Baton: a change made there after Baton last read it updates Baton's record when the next
  snapshot carrying it is accepted, every accepted snapshot being newer than the last
  (R-BTN-62); a **Resync** that forces one is [proposed](../proposals/tickets-and-sources.md).
  Where a snapshot disagrees with Baton's record of one of these facts, Baton takes the
  snapshot's value, and logs a discrepancy where R-BTN-85 names one. A runner acts on the
  ticket as its source has it (R-BTN-5, R-BTN-34).
  - **Staleness.** A snapshot observed after a claim's latest claim or `advance` (R-BTN-62) that
    shows the held ticket `closed` as `withdrawn` ends the claim `released:stale-board` with a
    `release` to the holder. A held ticket dropped without `closed` is R-BTN-147's.
  - **Progress is not staleness.** Facts lagging the holder, a verdict over facts the latest snapshot has
    not caught up with, a station or leg the course file lacks (R-BTN-64) and a new version of a held
    ticket (R-BTN-198) leave the claim alone.
  - A ticket gone from its source loses its `tickets` row; its claims, events and course history
    stay.
- **R-BTN-39 (where a ticket is: Baton's course history).** `status: partly B-352` Baton is the one authority on a
  ticket's course history (R-BTN-81) and on its position: its station, its path (the legs run,
  each with the station it reached) and its queued leg (R-BTN-83). No ticket file, marker, PR or
  snapshot places a ticket; a note a leg adds to its ticket is evidence for people, never a
  position. A leg's runs and a ticket's arrivals are counted from this record (R-BTN-63).
  - **Where a ticket starts.** A ticket a snapshot posts for the first time stands at its course's
    `start`, unless an import holds its position (R-BTN-88), placed in the transaction that
    accepts the post, before that post's attestations are judged; a selection want is made for it
    (R-BTN-205), where the default selector takes `start_leg`.
  - **Removal from the board** drops the ticket's board row (its filter fields, R-BTN-33), not its position. A later post for the same
    ticket resumes from that record, not from `start` or the posted hint.
  - **Who moves a ticket.** Only these, each along an edge of the course file from Baton's current
    station: the holder's arrival, carried by its finishing `advance` or an `end: done` at an end
    station (R-BTN-63, R-BTN-71,
    R-BTN-83); a fact arrival; and Baton's own settlements and the legs it queues (R-BTN-116,
    R-BTN-122, §7), the reconcile leg it queues (below). The owner's route (R-BTN-83) is not built.
  - **The station function** (R-BTN-74) is handed each live ticket's position as Baton holds it
    and never sets one. A station its facts imply is shown as `implied_station` on the ticket
    view. It is not a reason to flag or stop a running leg.
  - **A fact arrival** is an arrival on a leg no claim runs: a person's leg's, from its answer, a
    `std:decision@1` (R-BTN-116); and a fact leg's (`arrives`, R-BTN-69), from the sync's
    `std:arrival@1` (R-BTN-203) or the policy-named fact reader's (R-BTN-192). Baton applies an arrival
    in the transaction that accepts the attestation when all hold: the policy admits its writer
    for the type (R-BTN-191); the leg leaves Baton's current station, queued or not; `reached` is one of its
    outcomes; no claim is active on the ticket; and Baton holds the ticket for nothing else (§7).
    It makes a selection want (R-BTN-205); the fact leg's next leg is the course file's
    `arrives.next`, which the default selector takes, and an attestation names none. Baton logs a `fact-arrival` history row and keeps the `ref`.
    - An arrival whose `ref` Baton has applied for this ticket is accepted and moves nothing.
    - An arrival that fails only because a claim is active or Baton holds the ticket is kept with
      its `ref` and applied when the hold ends, if it still meets every other condition — except
      the sync's `std:arrival@1` meeting an active claim, which is recorded `arrival-unapplied`
      (once per `ref`) and not kept: the facts may change under a claim, so the next sync posts it
      again if its fact still holds. One meeting only a hold is kept and applied as above.
    - A sync `std:arrival@1` on a fact leg with no runs left (R-BTN-63) is kept as a piece of `fact`
      evidence (below), not applied.
    - Any other arrival is recorded for people, not as outside-work evidence: Baton logs an `arrival-unapplied` history row with
      the attestation and its own position, shown on the ticket's view (§11), and raises nothing.
      The owner's commands that would settle the disagreement, a route and adopt, are not built
      (B-120, B-572).
  - **Evidence and the reconcile leg.** Baton keeps each `std:evidence@1` the policy admits
    (R-BTN-203) as a piece of the ticket's evidence, once per `ref`. A sync `std:arrival@1` refused
    only because the policy admits no `sync` writer for it is kept the same way, as `merged-early`
    when it is a `pr-merged`, else as a `fact` piece naming its leg. In every transaction that
    changes a ticket's station, queued leg, claim, execution, hold or evidence, Baton queues the reconcile leg
    (`reconciles`, R-BTN-69) leaving the ticket's station when all hold: execution is factory
    (R-BTN-12); evidence is unweighed; no
    claim is active and nothing holds the ticket; the leg has runs left (R-BTN-63); and the queued
    leg is not a person leg, a suspended leg, nor one an owner's route, a retry's `exhausted` leg
    or an expiry placed (R-BTN-83). It replaces the queued leg, and Baton records the displaced leg
    with the station it was queued at. A reconcile leg already queued at that station keeps the
    record and only gains the evidence; any change of the ticket's station or queued leg that the
    reconcile leg's own queueing or finish did not make (a fact arrival at the same station
    included) clears the record, and the next queueing records afresh. A reconcile leg with no
    runs left, or ended `exhausted` by its retries, puts the displaced leg back and clears the
    record. History row `reconcile-queued`.
    The reconcile leg runs like any leg. Its finishing position is one of its outcomes (R-BTN-69):
    `unchanged` at the station it left, which queues the displaced leg again (`next_source:
    baton`); or a station of its `reconciles.to`, the one it left included, an arrival in the
    claim that the holder selects for as for any (R-BTN-205), its `ctx` naming that entry's leg,
    which the default selector takes. A conclusion naming
    a merge or a verdict is checked by its stub as the fact leg's fact would be (the PR is the
    ticket's, merged, on the default branch; the verdict is on its head). Only that finishing
    position marks the evidence its claim carried as weighed and clears the record; a claim ending
    any other way leaves both. Evidence that cannot be handed to a reconcile leg waits, unweighed,
    on the ticket read (§14). Nothing yet lets a person settle it by hand: the owner's route and
    adopt are not built (R-BTN-83, B-120, B-572).
  - **Adopt**, the owner's command that sets a position for legs done outside Baton, is not built
    (B-120): [the ticket-adopt proposal](../proposals/ticket-adopt.md).
- **R-BTN-8 (git first).** `status: built` For every `completed` end, `suspended:` included, the runner pushes
  the leg's evidence and hand-off first and may pass `ended_at_sha` (a commit sha, or the URL
  of the comment or review that ended the leg), the evidence confirmation looks for
  (R-BTN-10); an end that passes none is confirmed without it.
  A status change under a held claim is an activity (`status-write`), not an end.
- **R-BTN-18 (no git fallback).** `status: built` One lock server per arena (R-BTN-56): a session that
  cannot reach Baton does not claim, and one whose lease is lost (R-BTN-6) stops.
- **R-BTN-36 (git never records the holder).** `status: retiring B-289` Baton does not write
  its claim holders to git (R-BTN-193).
- **R-BTN-45 (Baton advises; its gates protect the lock, not the work).** `status: built` Baton **recommends**,
  the runner **decides**. Recommendations (R-BTN-61) list the legs a runner may take in Baton's
  default order with Baton's own advice (§6) and the course's opaque fields and hand-off. The
  runner claims one, another ticket it may take, or none. Advice never refuses: a claim against
  Baton's advice is accepted and logged `advice-overridden`. Only the gates — §6's matching
  rules — refuse, at claim and `advance`. A gate is the lock's answer to a cooperating worker,
  never enforcement of the work, which Baton neither does, verifies nor confines. A rule every
  runner must obey is a barred tag or a bar (R-BTN-60, R-BTN-67).
- **R-BTN-46 (gates bind cooperating runners).** `status: built B-46` Baton cannot refuse a push, comment or status
  write, and checks no commit or signature; fencing (§9) catches mistakes, not an uncooperative
  runner. What an arena's policy adds is R-BTN-66's. Every closing marker carries
  `claim=<nonce>`, so a person reading a PR can tell which claim wrote what; Baton reads markers
  only for the outputs they list (R-BTN-82), keeps no record of who else pushed to a ticket's
  branch and raises nothing about it.
- **R-BTN-53 (runners and probes hold the secrets; Baton stores what they report).** `status: partly B-483 B-486` What a course
  needs and cannot learn from git — a provider's remaining quota, a service's health — is
  learned outside Baton by a runner or a probe key with its own secrets and posted as
  readings (R-BTN-101). The credentials used to take those readings never enter Baton. The deployment holds the
  OAuth client secrets for identity verification (R-BTN-57). A personal secret for notification
  enters Baton only as sealed ciphertext (R-BTN-208). A reading nobody renews lapses to `unknown`,
  which blocks only a requirement with `missing: block` (R-BTN-76, R-BTN-181).
- **R-BTN-50 (core acts only on its own vocabulary).** `status: partly B-352` `src/core/` may name only:

  | Concept | Core |
  |---|---|
  | arena, ticket, course id and version | registers, keys, matches declaring runners |
  | station, leg, a ticket's station and path, its selection verdict and `waiting_on`, run count; timer, call leg, person leg, cancel leg | validates course files, leases a run of legs, checks edges, recommends, arms, settles, fires |
  | runner, capability, tag; lease, fence, reap, attempt, backoff, hold, expedite, suspension | the safety gates and the default order |
  | grant, owner, administrator, credential | who may do what |
  | block, `depends_at`, resource, instance, a reading's envelope | keeps rows, answers queries, gates or advises (R-BTN-75) |
  | condition (type, disposition, restart), supersession, outbox entry | records, routes, resumes (§7) |
  | a claim's preference list; a capability's capacity and the seats claims hold | takes the first passing, counts seats (R-BTN-100, R-BTN-178) |
  | opaque blobs (R-BTN-33); hand-off, resume record, input and output pointers | stores and returns, validated against a named schema; never reads, except a path in a value that an attestation requirement's `where` tests (R-BTN-181), and a resume record's `branches` and `prs`, which the history read prunes the records to (R-BTN-24) |

  Everything else — PRs, reviews, providers, models, rate limits — is course vocabulary: a
  mechanism that must know what a leg or profile *means* is course code. A **boundary test**
  enforces it: its list of course words may not appear in `src/core/` outside contract-test
  fixtures, beyond an exceptions list that only shrinks; `src/defaults/` is exempt and never
  imported by `src/core/`; the toy course `chore` runs the generic scenarios (S-BTN-28).
- **R-BTN-66 (agents can change anything in git; what they must not change lives in Baton).** `status: partly B-483 B-331 B-485`
  An agent can change every byte of an arena's config repository — `.baton/`, the sync,
  requirements, computed bars and leg states, reviews. Baton does not
  replace or fortify git's security model: whoever can push, or is a pusher (R-BTN-139), is a
  legitimate user of this tenant (R-BTN-137). What is computed from git binds only as strongly as
  git, and so does a ticket's identity (R-BTN-12).
  - **What lives in Baton.** Every limit owners hold against agents is Baton state, set only by
    an owner's or administrator's key (R-BTN-57, R-BTN-58) and never read from git: keys, grants
    and capabilities; holds, cancels and expedite (§6); every owner and administrator setting of
    an arena (§13, each defined by the rule that reads it); and the arena's policy
    (R-BTN-188), which holds every rule about authority and trust. What a delegated key may
    change of them is R-BTN-186's.
  - **The roster.** A repository's roster is the people who may start a course there (`course.start`)
    and hold a session claim. Its membership comes from the source, not a list editable in Baton:
    - **Its source** is the arena's setting `roster.source`: `repo-writers`, the default,
      the forge accounts that can push to the config repository; or `org-members`, the members of the
      forge organisation that owns it. Choosing `org-members` is the owners' statement that they trust
      every member of the organisation as far as the roster reaches — creating and claiming at once,
      non-proposal starts, setting `requires` and the assignee — whether or not that member can push
      to the config repository; no act is narrowed for them.
    - **The sync posts it.** Baton holds no forge credential for reading membership, so the arena's sync,
      which does, reads the list for the arena's registered forge repository ID (R-BTN-138) and
      posts it as an attestation, `std:roster@1` (R-BTN-110, R-BTN-181). If the ID is absent or
      does not match, the sync posts the board without refreshing the roster. Each roster change is an event in the arena's
      history naming the credential that posted it and the accounts it added or dropped.
    - **Fresh, or nothing.** The latest roster counts for 24 hours. Every `course.start`, session
      claim and renewal is checked against it; an older roster raises `baton.roster-stale` on the
      arena and those acts are refused `unavailable` until a newer one arrives. A person dropped from
      the roster can renew no session claim from the next post on.
    - **Only people.** The roster gates people acting without a key's role; runners are gated by
      their grants, as today. A session or grant an owner's or member's key opened is not
      roster-gated, so a stale roster refuses it nothing.
    - The roster adds no key role and is separate from repository members (R-BTN-204).
    - **Plain git**, with no forge to ask: the roster is the arena's owners' people, unless the git
      host posts `std:roster@1` itself with a `service:` key the policy admits.
    - **Built:** the authenticated source setting, sync and roster read. The owner grants read
      exposes roster freshness as `roster.state`. A failed forge roster read does not renew the
      roster or stop the ticket board from syncing. Forge sign-in (B-483), `course.start` and
      keyless session claim admission and renewal (B-331, B-485) must use that read at their
      own authorization boundaries; key-role claims do not use it.
  - **What stays in git**, where agents may improve it: course files,
    `branch_pattern`, `min_runner_version`, station functions, ranking code. They are protected
    paths (R-BTN-184), landed as the policy's `paths.control` says.
  - **What that state is worth depends on the policy.** Under `cooperative` the owner trusts
    whoever can push, and a pusher can re-file a held ticket under a new id, change a ticket's
    `course:` or edit the course file. Baton's limits, positions and counts are then a
    **coordination record**: they keep cooperating workers from colliding, make every count
    deterministic and give the owner one place to steer, and Baton carries no mechanism whose only
    purpose is to catch a pusher who goes round them. Under `protected`, where control paths and
    ticket files land only by a human (R-BTN-184) and the forge admits only the writers the policy
    names (R-BTN-180, R-BTN-183), the same state is a **boundary**.
- **R-BTN-98 (Baton runs no repository code; runners rank).** `status: built` Baton calls and stores no course
  code. It decides every gate and its default order (§6), merged across groups (R-BTN-61);
  every judgement that needs a leg's or profile's meaning runs on the runner.
  - A course's own ranking — `rank.mjs` in its course directory, run by the runner over Baton's
    recommendations and views — is not built, and no runner runs one:
    [the proposal](../proposals/courses.md).
  - Estimates stay on the runner; Baton stores no estimate or forecast.
