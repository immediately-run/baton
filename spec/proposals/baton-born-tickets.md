---
title: "Proposal — Baton-created tickets: definitions in git, jobs in Baton, payloads in a content store"
description: "Tickets created from starts, triggers, issue occurrences and course calls. A delivery course can call create-pr without requiring a second issue in the tracker."
---
# Proposal — Baton-created tickets: definitions in git, jobs in Baton, payloads in a content store

**Status:** scheduled — [B-508](../../tickets/B-508.mdx), [B-509](../../tickets/B-509.mdx), [B-510](../../tickets/B-510.mdx), [B-511](../../tickets/B-511.mdx), [B-751](../../tickets/B-751.mdx), [B-752](../../tickets/B-752.mdx), [B-753](../../tickets/B-753.mdx), [B-754](../../tickets/B-754.mdx), [B-755](../../tickets/B-755.mdx), [B-756](../../tickets/B-756.mdx), [B-757](../../tickets/B-757.mdx), [B-758](../../tickets/B-758.mdx), [B-759](../../tickets/B-759.mdx), [B-760](../../tickets/B-760.mdx)

The original decisions are in §12. The [course-call extension](#sec-4-5)
has its own implementation sequence in §13.
When built, the designs join:
- [BATON_SPEC §4](../BATON_SPEC/04-tickets-syncs-board.md#sec-4) (tickets and the ticket source);
- [§5](../BATON_SPEC/05-courses.md#sec-5) (the selector, R-BTN-205; outputs, R-BTN-82);
- [§6.5](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-5) (waiting for a time, R-BTN-89);
- the other sections §11 amends: [§1](../BATON_SPEC/01-what-baton-is.md#sec-1),
  [§2.3](../BATON_SPEC/02-deployments.md#sec-2-3), [§7](../BATON_SPEC/07-conditions.md#sec-7),
  [§9.1](../BATON_SPEC/09-claims.md#sec-9-1), [§11](../BATON_SPEC/11-people.md#sec-11), and the data
  model ([§13](../BATON_SPEC/13-data-model.md#sec-13)) and API ([§14](../BATON_SPEC/14-api.md#sec-14)).

It replaces the recurring series (R-BTN-89) the conditions proposal once held, and holds the one design
for a ticket Baton creates: the [ticket-ownership proposal](ticket-ownership.md)'s `course.start`
creates one too, and cites §4 for it. Tickets: R3-1259 (to be
re-scoped) and B-50. The issues proposal (`spec/proposals/issues.md`) is amended to match (§11), in
[#605](https://github.com/immediately-run/baton/pull/605) and
[#639](https://github.com/immediately-run/baton/pull/639).

This page holds designs. Nothing here binds Baton as built. The owner, 2026-12-03 (in a Claude Code
session on bering):

- "What if we said that tickets always live in baton and may or may not have an associated entry
  in the issue tracker? … the parent issue that defines the schedule of the recurring ticket
  would live in the issue tracker, but the instances when it runs every hour would be tracked in
  baton only."
- "this same pattern could work for instances where the ticket isn't triggered every hour, but
  upon a different recurring action. For example, an incoming HTTP request or a message broker
  message."
- "It's the start of a natural generalization of Baton from a software factory to a more general
  workflow orchestration and execution system". And: "write the Baton-born tickets proposal, with a
  content store for payloads."

The owner, 2026-12-04 and 2026-12-05 (in a Claude Code session), deciding §12:

- decisions 1 to 7 accepted as recommended;
- on decision 8, "Tickets first created in baton should behave identically to tickets
  [that] originate from the issue tracker. In other words, creation order should not make a
  difference. If a ticket was created in [Baton] and later, it appears in the. Dibber issue
  tracker as a filing [then] it should sync it's fields like any other ticket.";
- on decision 9, "job";
- on decision 10, "Dibber when used with baton specifies status value to be 'orchestrator'";
  and, asked whether a `done` pushed into the store should go untaken on every ticket Baton
  coordinates: "Dibber uses status: orchestrator when used with baton, so this never occurs.
  For issue trackers like linear, I agree";
  and, asked on 2026-12-05 how Baton tells such a tracker apart: "It depends on the issue
  tracker[.] linear is always assumed to be adjustable by actors outside of baton, therefore by
  the open world assumption, any changes to linear should be taking as input by baton[;] if the
  linear change is not allowed by an existing edge in the course graph then a condition shall be
  raised[.] in the case of Dibber, we don't need to assume that it may carry state that must be
  sent with baton when in conflict because the status of tickets should not be included in ticket
  files when used with baton";
- on the issues proposal's `alert-factory` episodes, that an edit to an episode's file which would
  quieten it is shown and not taken: "agreed". On 2026-12-05 the owner also chose, for that
  proposal: an edit that ends an episode resolves its issue as `withdrawn`; an edit that would
  quieten any other episode is taken only when a human pushed it; and requiring a human landing
  for a narrowing of the alert policy goes to the [hardening list](hardening.md), "but don't build
  anything yet".

It builds on R-BTN-35 as amended the same day
([#607](https://github.com/immediately-run/baton/pull/607)): Baton is the source
of truth, and a newer change in the ticket source or git updates it at the next sync.

## 1. Why

- **Frequency.** The series design (R-BTN-89) writes each run's ticket file to the
  default branch. An hourly canary is 24 commits a day per repository, each a sync and a CI run.
- **Tickets Baton must start itself.** The issues proposal's episodes start when an error happens,
  which may be when the ticket source cannot be reached.
- **Factory checks.** A deployment notification can start a verification job without
  writing another file in git.
- **One request, several courses.** A team may want a single Linear issue for a
  delivery even when the work needs a separate `create-pr` ticket in Baton.

## 2. Principles

1. **Definitions in git, jobs in Baton.** What may happen is in git, changed by a reviewed
   commit, and only the default branch counts (R-BTN-143). That covers a course, a parent and its
   trigger, and their bounds. Each firing is a **job**: a ticket Baton creates and owns.
2. **Baton holds no content** (R-BTN-33, unchanged). A job's input and outputs are in a
   **content store** the deployment provides. Baton holds their digests and pointers.
3. **Baton computes no schedule** (the owner's ruling of 2026-10-15, kept). A parent's selector
   computes fire times; Baton compares them with its clock (R-BTN-32).
4. **Baton holds no outside credential** (architecture, *One outbound path for effects*). Broker,
   webhook and store credentials stay on the receiver and runner hosts that need them.
5. **Every trigger is accounted for.** Each trigger key ends with exactly one **final outcome**
   (§8.4), shown on the parent. Refusals made before a key is read are counted.
6. **Bounded from the start, inside the envelope.** Rates, open jobs, overlap, backlog, payload
   size and retention have defaults and ceilings before any trigger kind ships. Their sum stays
   inside R-BTN-87's capacity envelope (§8).
7. **A trigger's input is data, never authority.** Whoever can send a webhook can make a job
   start. Nothing in the payload can change what the job is allowed to do, and a job
   from outside is marked so (§6.4).

## 3. Terms

| Term | Meaning |
|---|---|
| **Baton-created ticket** | A ticket Baton creates from a start (`course.start`), a trigger (§5), an issue occurrence or a course call (§4.5). Its ticket-source record is optional. |
| **Called child** | A ticket created by a course call. Its parent is the invoking ticket (R-BTN-86). The child may itself invoke another course. |
| **file** | A ticket's file or record in the ticket source (R-BTN-74). Optional for a Baton-created ticket. |
| **trigger parent** | In the trigger sections, “parent” means the definition of a trigger and the jobs it makes (§5). It is a ticket in the ticket source, or an **arena parent** declared in `.baton/baton.json` (§5.1). |
| **job** | A Baton-created child of a parent (R-BTN-86): one firing. ("Run" stays core's word for one execution of a leg, R-BTN-63.) |
| **trigger** | What starts a job: a fire time, an HTTP request, a broker message, or a person's start (§5.2). |
| **trigger key** | The idempotency key of one trigger, scoped to its parent and source (§5.3). |
| **receiver** | A process that accepts HTTP requests or broker messages and asks Baton for jobs. It runs no leg (§6). |
| **payload** | A job's input in the content store, named by a `std:content@1` pointer (§7). |
| **outcome** | What became of one trigger key (§8.4). |

"Job" is the owner's word (§12, decision 9), chosen over "instance", which already names a
resource's instance (R-BTN-76, `resource_instances`). Other senses stay their owners' words: a
forge's CI job, a sync job (R-BTN-133), a cron job on another host. R-BTN-89 calls the broader
topic "recurring work" (§11). `vocabulary.mdx` is to tell them apart.

The issues proposal's episodes are **Baton-created tickets but not jobs**: Baton starts them
from occurrences, with ids from the issue series, and no parent. A canary episode is the one
exception: it is a job of its canary parent, an arena parent (the issues proposal §10.1, and §11 here).

## 4. Baton-created tickets

### 4.1 Created and owned by Baton

- **Created by Baton** in one transaction, from a person's start (`course.start`, the
  ticket-ownership proposal), a trigger (§5), an occurrence (the issues proposal)
  or a call requesting an internal child (§4.5). For a called child, §4.5 supplies
  the key, admission, input and evidence rules.
- **One idempotency key.** For a call, Baton derives the key from the invocation
  and child slot (§4.5). For starts and triggers, Baton keeps the caller's `key`
  with the digest of the request's body: a start's for 24 hours, scoped to its caller; a
  trigger's for its parent's `key_window`, scoped to its parent and source (§5.3). The same key
  with the same digest answers the first outcome and creates nothing; with another digest it is
  `refused: key-conflict`, never a `duplicate`.
- **Ids.** A start or called child takes the arena's next ticket id (R-BTN-199). A job's id is the parent's id, `.j` and the job's number, for example
  `B-50.j12`. When that would pass the ticket-id rule's 64 characters (§12.3), the id is the
  parent's id cut to 40 characters, `_`, the first 8 hex characters of the parent id's SHA-256,
  then `.j<n>`, which leaves 13 digits for `n`. Every character is one the rule admits.
- **Numbers.** Baton numbers a parent's jobs itself, in the transaction that creates one, from
  a per-parent sequence of R-BTN-199's kind `job-<h>`, `h` the first 16 hex characters of the
  parent id's SHA-256 (a kind is lower-case and at most 32 characters, so it cannot hold the id
  itself). No caller takes the number. Its floor is the highest job number of that parent
  among the files the last accepted snapshot posted (§4.2), so a fresh Baton never reissues a
  number a recorded file holds.
- **Reserved ids.** Baton refuses a board post carrying a ticket id that matches `.j<digits>$`
  and is not a ticket Baton created, with `refused: reserved-id`; a recorded file (§4.2)
  is posted under its own id. A migration lists any existing ids of that form for the owner
  before the rule is enforced.
- **Known when created.** Creation does not bypass approval or any claim gate.
  Baton has seen it from the transaction that creates it, so R-BTN-5's
  "a ticket Baton has not seen cannot be claimed" holds without a board post: a claim of it is not
  refused `unknown-ticket` (§9.1), and the runner does not release it `stale-board` for a missing
  file.
- **A ticket like any other.** It has a course, a position, a history, claims, leases and
  conditions. Its fields are filter fields only (R-BTN-33): those the parent declares, those its
  trigger supplies (§5.3), and a start's own (`depends_on`, `parent`, and from a human-driven
  caller `requires` and the assignee).
- **A start's text.** A start also carries its title and description, at most 1,024 Unicode code
  points together, which Baton holds until a post shows the ticket's file, or, with no file, until
  the ticket is closed: the one exception to R-BTN-33 (the ticket-ownership proposal's decision 10).
- **What a runner reads.** For a called child see §4.5. Otherwise, until a post shows its file, a Baton-created ticket is read from
  Baton's record, not through the ticket source's `read` (R-BTN-74): its start text, the parent's
  body (from the parent's file at the claim's snapshot; none for an arena parent) and its fields.
  Its claim response names no `path` and carries that record; the leg's stub writes it as the
  ticket's text, `BATON_TICKET_FILE` names the copy, and the runner reads no file from the default
  branch (R-BTN-5). After, it is read as any ticket is (decision 8). A job's payload pointer rides
  every claim answer for it.
- **Withdrawing it before its file.** Until a post shows its file, the store has no copy, so
  withdrawal is Baton's: an owner cancels it (`ticket.cancel`, R-BTN-168). After, it is
  the store's (the ticket-ownership proposal, *Closure*).
- **Its provenance is never a human's word.** Its `last_written_by` (R-BTN-194) carries no
  `human`; Baton records beside it who started it and who drove the start
  (`started_by: {person | runner | trigger, driver}`), served beside `last_written_by` for the
  ticket's life, so a `**Brief:**` line in start text an agent-driven credential wrote never
  reads as a person's, even after a person edits the file.
- **Its version** is Baton's `v<n>` until a post shows its file, and the file's after (R-BTN-74):
  `n` starts at 1 and rises in the transaction that changes a field Baton holds for the ticket. An
  episode's counts are not fields, so a report never moves its version (the issues proposal, §5.4).
  Until the file, R-BTN-34's re-verification checks it against Baton's record.
- **`ticket.changed`** (the [conditions proposal](conditions.md#6-leg-events), §6, R-BTN-198). A Baton-created ticket with no file
  has none: only Baton changes it. Once it has a file, it is told as any ticket is (§4.2, decision
  8): a snapshot that moves its version under a claim logs and rings `ticket.changed` to the holder.

### 4.2 Its file is optional, and nothing waits for it

For a course call, §4.5 determines whether a child may have a source record.
An internal child must never trigger the writer or an overdue-file condition.

- **When a file is written.** A course may declare
  `"record": "never" | "on-failure" | "always"` (default `never`). A start's course that wants the
  store to hold its tickets declares `always`.
- **One writer.** A runner writes the file, as a side task, through the ticket source's
  `file(ticket)` export, one of the writing exports R-BTN-74 leaves to the
  [tickets and sources proposal](tickets-and-sources.md); for a tracker it also writes Baton's id
  on the issue. No leg waits on it, and no leg writes it as its work. Writing it creates no
  ticket: what admits the ticket is its start (`tickets.created`, R-BTN-188; the ticket-ownership
  proposal's *Approval*).
- **One overdue condition.** A ticket whose `record` calls for a file that no post has shown 6
  hours after it was due raises `baton.ticket-unwritten` on itself, closed when a post shows the
  file or the ticket is withdrawn (§9, row 12). It is the only one: an issue ticket raises it too.
- **An exception for canaries.** A canary episode (the issues proposal, §10.1) is never written,
  whatever its course's `record` says, so it never reaches row 12 (the issues proposal, §5.4).
- **After it is written.** The file is the ticket source's. A later change there to a field the
  ticket source owns (R-BTN-35) updates Baton at the next sync. No file, and no change to one,
  moves a position (R-BTN-39), and none changes what Baton's own record holds.
- **Creation order makes no difference** (§12, decision 8). Once a Baton-created ticket has a file,
  issue tickets included, its fields sync as any ticket's do. A change in the file to a field the
  ticket source owns (`title`, `course`, `tags`, `requires`, `depends_on`, `needs`, `not_before`,
  `order`, `repos`) updates Baton at the next sync, as it would for a ticket first filed there.
- **What stays Baton's**, as for any ticket (R-BTN-35): the position and history, claims and
  leases, and an episode's counts, which are not fields (§4.1). So do a Baton-created ticket's `id`
  and, for a job, its `parent`: Baton made them, and a job re-parented by an edit would escape its
  parent's overlap and generation bounds (§5.1, §8.2). What the file says of any of these is shown,
  never taken.
- **Only a changed file is read.** Baton takes the file's fields when its version (its blob, R-BTN-74)
  differs from the one Baton last wrote or took, so a file left as it was never undoes a change
  Baton made since. A field Baton changes later is written to the file by the same side task.
- **Quieting an episode.** The issues proposal says what an edit that would delay or stop an open
  episode does (its §5.4 and §7.5).
- **Status and closure** are any ticket's, whoever created it (§12, decision 10): the
  ticket-ownership proposal's *Closure* and evidence rule. In a Dibber store that names Baton, a
  recorded file says `status: orchestrator` and stays put when Baton closes the ticket; the store
  writes only a withdrawal (B-557).
- **The sync never creates a Baton-created ticket, and closes one only by a withdrawal in its
  file.** A board that posts a recorded file changes only what the ticket source owns (R-BTN-35,
  above). A board that leaves out a ticket whose file no post has shown changes nothing; once a
  post has shown it, absence is any ticket's (`baton.ticket-missing`, the ticket-ownership
  proposal's *Absence*).

### 4.3 Outputs without git

- R-BTN-82 confirms an output from git, through the sync, with a claim nonce, and R-BTN-83 keeps the
  evidence in git. A job with no file has neither.
- **A job's outputs are `std:content@1` pointers** (§7). The leg's holder attests them at the
  end, and the runner checks each digest against the store before the end is posted. Baton
  records them at the end, and R-BTN-109's entry checks and selectors read them as they read
  confirmed outputs.
- **Trust consequence.** Without a sync's confirmation, a job's outputs are as trustworthy as
  the runner that held it. A course whose outputs another repository's work depends on declares
  `"record": "always"`, so they are confirmed from git as usual.

### 4.4 Durability and export

- **Jobs live only in Baton.** Losing Baton's state fails closed (the owner, 2026-10-28): the
  parents and their definitions survive in git, but open jobs are lost and are not restored
  from git. A course whose jobs must not be lost declares `"record": "always"`, or writes its
  effects where it can find them again.
- **Export.** R-BTN-88 gains these sections:
  - `created_tickets`: Baton-created tickets with their history, pointers, and start text where
    Baton still holds it; for calls, include the invocation, input digest, child
    identity, publication policy and settlement, including after child closure;
  - `trigger_keys`: keys within their window, with digest and final outcome;
  - `fire_lists`;
  - `trigger_outcomes`;
  - `backlogs`.

  An import restores them, so a broker's redelivery after a move is still a `duplicate`.

### 4.5 Children created by a course call

The [delivery course](production-delivery.md) illustrates the fourth creation
path. A Linear issue asks for a checkout fix. The delivery ticket stays on its
course while a child runs `create-pr`. The child has a Baton id, its own claims,
branch, PR and history. The caller waits without a claim, then verifies what
landed before deployment. The parent stays open through production checks.

**Choose one creation path before starting work.** The arena's policy and the
calling course must agree on whether to publish a child. Pin that choice to the
invocation. A caller cannot turn off a required publication or approval.
An internal ticket can make a further call under the same rules. Evaluate the
publication constraints on every call, preserving any prohibition on publishing
the request's descendants. The absence of a tracker record for the caller does
not change the called course's signature.

| Path | Who creates the child | What a later sync does |
|---|---|---|
| Source first, e.g. an editable Dibber child | The spawning leg files it through the ticket source as in the [call design](conditions.md#sec-3). | Imports the child and reads later edits under the usual source rules. |
| Baton only, e.g. a Linear project that forbids subissues | Baton creates the child when it accepts the spawning leg's end. No tracker write, even on failure. | Omission of the child is expected. The parent still syncs normally. |

Reject an incompatible combination before creating anything. For example, an
internal call cannot satisfy a requirement to publish on failure or a policy
that requires a human to merge a ticket file. A source outage never switches
the path. If publication is later authorized separately, bind the record to the
existing child before applying §4.2. A matching title or an unverified id in a
tracker issue cannot establish that binding.

**Create once.** The runner proposes the declared inputs. Baton verifies the
current holder, the parent's position, the permitted `spawns` courses and their
input contracts, arena limits and creation policy. In the transaction accepting
the end, record the parent, spawning leg and run, allocate each child, link it to
that invocation and put the caller at its wait. Reject the whole end on a failed
check. Never expose a claimable child without the corresponding parent record.
An internal child is already known; the `spawned-unposted` check for source
filings cannot drop it.

The identity of a request is the arena, parent ticket, spawning leg, run and
child slot within that run. Bind the ordered child list and its inputs to a digest.
After a lost reply, recover the accepted result and child ids before starting
another run. An authorized replay with the same inputs returns those ids, even
after a child closes. Different inputs for the same invocation conflict. A
deliberate new invocation, such as a second PR to correct a regression, gets a
new run. Retain the binding through the parent's lifetime and any permitted
replay period. If it can no longer be proved, refuse replay.

**What the child may do.** A call carries the actual initiating actor and driver.
Admission applies [the approval rules](ticket-ownership.md#approval-under-protected)
to the child independently. Bind its typed input references and digests, including
the version of the parent brief, to the approved fields. A runner resolves that
input through an authorized reader, checks the digest and supplies the usual local
ticket text. Keep the body outside Baton (R-BTN-33). A later edit to the Linear
issue cannot silently change the approved work. Missing or changed inputs stop
the leg until reconciled and approved as required. No child inherits a claim,
credential or permission to deploy from its parent.

**What settles the call.** The [completion table](conditions.md#sec-3) selects
only that invocation's children. Apply the same settlement and cancellation rules
on both paths. A `create-pr` child is ordinary PR work. The forge and sync still
establish the relevant PR, revision and merge evidence; §4.3's job-output shortcut
does not apply. If the deployment cannot observe that evidence for an internal
ticket, block the dependent action. A closed child alone proves no successful
delivery. Withdrawal, refusal and an already delivered change need explicit
handling in the calling course.

**Recovery checks for implementation.** Import and withdraw a source-backed child
before its parent enters the wait. With all children already closed, check that
the parent settles once on entry without another child event. Exercise a lost end reply, a changed
parent brief, an omitted child across repeated syncs, a rejected approval and a
completed PR followed by a failed rollout. Export and restore the invocation and
child together. After a restore, reconcile the recorded revision with the forge
before resuming. If the binding or evidence is lost, stop for reconciliation;
never recreate a PR or repeat a deployment just because the tracker has no child.

## 5. Parents and triggers

### 5.1 A trigger parent

A trigger parent is either:

- **a ticket in the ticket source** whose course file declares a trigger; or
- **an arena parent**: one the arena's `.baton/baton.json` declares under `parents`, with no
  ticket. Its id is the key it is declared under, by the ticket-id rule (§12.3), and Baton refuses a
  board post carrying a ticket with that id, `refused: reserved-id`, as it does a job's
  (§4.1), so its jobs' ids (`<parent id>.j<n>`) never collide. The issues proposal's canary
  parents are arena parents (§11).

The trigger definition declares `jobs` and has no legs. For a ticket, the kit
validates this definition in the course file (R-BTN-69). This is what
[B-508](../../tickets/B-508.mdx) calls a “parent course”. It defines when to
start work. The course named by `jobs.course` runs that work and may itself
call other courses subject to §6.4. A course call uses `spawns` (§4.5) and
needs no trigger definition.

```json
"jobs": {
  "course": "model-check",
  "trigger": {"kind": "schedule", "cron": "0 3 * * 1", "tz": "Europe/Paris"},
  "fields": ["suite"],
  "overlap": "skip",
  "backlog": {"max": 0},
  "on_hold": "defer",
  "max_payload": "1MiB",
  "key_window": "7d",
  "retention": {"jobs": 100, "failed_days": 30},
  "expect_every": "8d"
}
```

- **`course`** is the jobs' course, which the arena declares. A trigger's payload must meet that
  course's start-station `entry` (R-BTN-111). The kit checks the pair at sync.
- **`trigger`** holds the trigger's data. A parent ticket may override `cron` and `tz` through
  filter fields of the same names, so two parents on one course can have two schedules.
- **`fields`** names the filter fields a job may carry, from the parent or the trigger.
- **`overlap`** is one of:
  - `skip`: a trigger while a job is open is not started;
  - `queue`: it waits, up to `backlog.max`;
  - `{"parallel": n}`, with n at most 20.

  The default is `skip` for schedules and `queue` for the rest.
- **`backlog.max`** is the triggers held in Baton while overlap blocks them, at most 1,000. Past it,
  the oldest is dropped with its outcome.
- **`on_hold`** sets what a held parent does with a trigger:
  - `defer` (the default): the trigger is not taken, so a receiver answers 503 or leaves the message
    unacknowledged (§6.2), and a fire time waits;
  - `refuse`: the trigger is refused `held` and its outcome recorded.

  Closing the parent refuses every trigger `closed` and leaves open jobs to finish.
- **`key_window`** is how long a trigger key is remembered: at least 2 days and the broker's
  maximum retention (§6.2), at most 30 days. (`too-old`, §5.3, refuses a trigger older than the
  window less a day, so a shorter window would refuse everything.)
- **`expect_every`** is how often a trigger is expected. A parent with no trigger for longer is
  **overdue** (§9). It is required unless `"expect_every": "never"`, which the parent's page shows
  as a standing marker.
- **A change takes effect at the next sync.** A parent's change (a new course version, R-BTN-64, or
  a new parent ticket version) voids its stored fire list and its open selection. Fires stop until
  a new verdict arrives, and the parent shows `schedule-pending` (§9, row 15).
- **Open jobs follow a course change** as any ticket does (R-BTN-64): no job records the
  course version it started under. When a course change makes wants for open jobs, Baton
  paces them, at most 50 a minute per course.

### 5.2 Trigger kinds

| Kind | Who fires | What Baton receives |
|---|---|---|
| `schedule` | Baton's alarm, at the times the parent's selector gave (§5.4) | nothing from outside |
| `http` | a receiver (§6) | a trigger request with the payload's pointer |
| `message` | a receiver (§6) | the same |
| `manual` | a person: `baton job start <parent> [--input <file>]`, or the parent's page | the same; the CLI puts the input in the store |

### 5.3 The trigger request

`POST /v1/repositories/{repository}/parents/{parent}/triggers` carries
`{key, source, first_seen_at, fields?, input?: <std:content@1>}`.

- **`key`.** It is required, and scoped to `(parent, source)`:
  - for a message, the broker's message id;
  - for HTTP, derived from signed material (§6.1);
  - for `manual`, made by the CLI;
  - for a scheduled fire, the instant itself.
- **Only final outcomes, and `queued`, are remembered** with the key (§4.1). A repeated key within
  `key_window` answers its final outcome, or `queued` while it waits (§8.4). Transient answers
  (`deferred`, `capacity`, `rate-limited`) are never remembered, so a redelivery is decided
  afresh. A `key-conflict` also reports an occurrence.
- **`first_seen_at`** is the receiver's statement of when the trigger arrived, recorded as the
  receiver's, not Baton's (R-BTN-32). A trigger older than `key_window` minus one day is
  `refused: too-old`, so a redelivery past the window never makes a second job.
- **`fields`** are checked against the parent's `fields` and through `src/core/validate.ts`.
- **Who may send one.**
  - A runner key whose grant carries the duty `receiver:<parent>` (R-BTN-58; a duty as the
    security proposal's part 6 defines it), for that parent only.
  - For `manual`, a person R-BTN-181 admits for the label the trigger declares (an owner, a
    member whose `answers` hold it, R-BTN-204, or a human-only key),
    `{"kind": "manual", "asks": <label>}` (a label as R-BTN-116's `asks`; a trigger definition has no
    person leg to carry one).
  - Never a delegated key (R-BTN-186), and never a runner that holds a claim.
- **The answer is the outcome** (§8.4) and, when a job started, its id. Results are never
  returned in the answer. A job's course reports them through its own legs, for example a
  callback through the outbox.

### 5.4 Schedules: the selector gives the times, Baton keeps them

- **The verdict.** A schedule parent's selector (R-BTN-205) runs on a runner, as every selector
  does. Its `ctx.jobs` holds the parent's `{trigger, last_fired_at, stored_until}`. Its
  verdict is `{"wait": {"until": <t>}, "jobs": {"at": [<instant>, …]}}`:
  - up to the next 100 fire times within 30 days, computed with `nextFire(cron, tz, after)`, which
    the default selector calls;
  - `until` at the point where a quarter of the list remains, when Baton asks for the next verdict.

  A parent's wait never raises `baton.stalled` (R-BTN-167). The parent itself is never claimed.
- **Firing.** At each stored instant the alarm starts a job, with no runner needed. The
  trigger key is the instant, so an alarm that retries never fires twice.
- **The alarm is bounded.** It starts at most 100 jobs in a tick, oldest instant first. The rest
  carry over to the next tick with `delay_s`, and count toward the tenant's rate (§8.1).
- **Late and missed fires.** A fire within `grace` of its instant (5 minutes by default) is
  `started` with `delay_s`. One later than that is `missed`, with one outcome row for a run of
  consecutive missed instants and their count. After an outage, if the parent declares
  `"catch_up": "one"`, one job starts for the missed instants, marked `caught_up: n`. The
  default is `none`.
- **A list that runs out.** A list that runs out because no runner answered makes the parent
  overdue (§9) at its next expected fire, so a schedule never stops without a word.

## 6. Receivers

### 6.1 What a receiver is

- **What it holds.** A receiver is started with `baton receive <parent>…`, with a runner key whose
  grant carries the duty `receiver:<parent>` for each parent. It holds the broker's or the webhook's
  credential and the content store's write credential; Baton holds neither.
- **What it runs.** It declares no course and runs no leg. It runs on a host that runs no agent leg,
  as a notifier's host does ([personal secrets](personal-secrets.md#the-parts)). It heartbeats like a runner (R-BTN-3), and writes
  and reports its own failures as the issues proposal's §4.1 says (source `receiver`).
- **HTTP.** It listens on the address the host's configuration gives. For each request, in order:
  1. it refuses a body over the parent's `max_payload`, by Content-Length, before reading it;
  2. it checks the signature with the parent's webhook secret, which is on the host. The signature
     must cover a timestamp within 5 minutes and the body, and the trigger key is the digest of
     the signed material. A parent may declare `"signature": "none"` only explicitly, and its page
     then says so;
  3. it applies a local per-parent rate, the parent's front rate (§8.1);
  4. it validates the payload against the jobs' course start `entry`. An invalid payload is
     answered with `refused: invalid-payload` and recorded, and nothing is written to the store;
  5. it writes the payload to the store (§7);
  6. it sends the trigger request, and answers the sender per §6.2's table.

  Objects whose trigger was then refused are removed by the store's lifecycle rule.
- **Message.** It subscribes with the host's broker credentials, then runs steps 4 to 6 for each
  message and acknowledges it per §6.2's table.

### 6.2 Acknowledged only on a final outcome; the broker is the queue

- **Receivers queue nothing.** A receiver acknowledges a message, or answers an HTTP request with
  2xx, only when Baton has recorded a final outcome. Otherwise the sender or the broker keeps the
  trigger: a webhook sender retries, and a broker redelivers. A receiver's disk is never the only
  copy of a trigger.
- **The key makes a retry safe.** A crash after Baton recorded the outcome but before the
  acknowledgement redelivers the trigger, and its key answers `duplicate`.

| Baton's answer | Final? | HTTP | Message |
|---|---|---|---|
| `started`, `duplicate` | yes | 202, with the job id | ack |
| `skipped`, `dropped`, and `refused` for any reason but `capacity` (§8.4) | yes | 202 (409 for `key-conflict`) | ack |
| `queued` | not final, but held and remembered by Baton; it ends `started` or `dropped` | 202 | ack |
| `deferred` (parent held), `refused: capacity` | no | 503, `Retry-After` | nack, with backoff |
| `rate-limited` (at the front) | no | 429, `Retry-After` | nack, with backoff |
| Baton unreachable | no | 503 | no ack |

- **The key window and the broker.** A receiver reads its broker's maximum retention at start. It
  refuses to start, and reports why, when that retention exceeds the parent's `key_window`.

### 6.3 A receiver that is down

A parent has `receiver-down` (§9) when every receiver for it has been unseen for 5 minutes, or
when none has registered by 5 minutes after the parent goes live. This is shorter than
R-BTN-9's shortest lease, 900 seconds, because a receiver holds no claim. `expect_every` catches a
receiver that is up but receives nothing.

### 6.4 The payload is data, and an outside job is marked

- **The payload is input, nothing more.** It is input to the job's legs. It never names a leg,
  a course, a grant, a credential or a capability. A leg's brief hands it over as data (security
  model, *Authority and data*), as it does a ticket's body, and an agent leg reads it as untrusted
  text.
- **Jobs of `http` and `message` parents are marked `origin: external`.** The policy
  (R-BTN-188) may restrict the courses and runner classes that serve them. Such a job
  needs `"external_may_spawn": true` on its course to file children (R-BTN-86),
  request internal children (§4.5) or send trigger requests. Its chains are
  bounded by R-BTN-149's generations.

## 7. The content store

- **Provided by the deployment.** It is an S3-compatible bucket, or, for a single host, a directory.
  Each repository configures one store id. A pointer whose `store` is any other id is refused by
  Baton and by every runner. Objects are keyed `<arena>/<digest>`.
- **Content-addressed and write-once.** A `std:content@1` pointer is
  `{store, digest, size, media_type, key_id?}`, all filter fields.
  - The digest is of the stored bytes: the ciphertext when encrypted. A dashboard digest then
    confirms nothing about a payload's contents.
  - R-BTN-82 already admits `s3://…?versionId` output pointers proven from git. `std:content@1`
    adds the store id and the key id, and is admitted without git (§4.3).
- **Encrypted in every bucket store.** Receivers and runners encrypt with the arena's payload key,
  held on the hosts like any runner secret. It is masked from legs (R-BTN-144, which depends on
  B-299). The pointer names the key's id, and Baton never holds the key.
  - **Rotation:** old key ids are kept for the longest retention.
  - **A lost key** ends a read as `undecryptable`, final, with an issue.
  - **A single-host directory** may be unencrypted.
- **Bounded.** A payload is at most 1 MiB by default; a parent may set up to 32 MiB.
- **Retention.**
  - The store's lifecycle rule deletes objects after an age the deployment sets. It must be at least
    the parents' longest retention, checked at configuration and at each receiver's start.
  - Baton marks a pointer `expired` past that age. It never fetches or deletes an object itself.
- **Reading.** The runner fetches a payload with its own credential, verifies the digest, decrypts
  it, and hands it to the leg as a file. A leg never holds the store's credential or the key.
- **A payload that cannot be read:**
  - **the store unreachable:** the leg ends `error.transient` with the store's error, retried by
    R-BTN-122's policy;
  - **a digest mismatch:** `contract-input` (R-BTN-82), held at once, with an issue naming the
    pointer;
  - **expired or undecryptable:** final, with an issue.

## 8. Bounds

R-BTN-87's envelope (20 requests a second, 5,000 live tickets per tenant) is shared with claims and
heartbeats. Triggers take at most a tenth of its request rate (120 a minute of 20 a second, §8.1)
and a fifth of its live tickets (1,000 open jobs of 5,000, §8.2), and the issues proposal's
reports and episodes take their own share (its §5.5 and §5.6).

### 8.1 Rates, counted outside the object that serves claims

- **Rates.**
  - Per parent: 30 trigger requests a minute by default, 120 at most.
  - Per tenant: 120 a minute, alarm starts included, except canary fires (one an hour per alert
    course, the issues proposal §5.5).
- **Where they are counted.** Trigger requests are counted and refused `rate-limited`, with
  `retry_after_s` (R-BTN-135), at the front. The counts are kept in the tenant's **ingest object**,
  the one the issues proposal's reports use (its §5.6 and decision 8), not in the object that
  serves claims and leases. A refused request costs no body read and no turn of that object.
- **Batching.** The ingest object passes accepted triggers to the coordinator in batches, at most
  one batch a second.

R-BTN-87 is amended to count trigger requests in its envelope.

### 8.2 Jobs in flight

- Overlap and backlog per parent (§5.1).
- **Open jobs per tenant: at most 1,000, inside the 5,000.** Past that, triggers
  answer `refused: capacity`, which is transient (§6.2), and the parent shows it. The issues
  proposal's episodes, Baton-created tickets that are not jobs (§3), are capped apart (its §5.5),
  and a canary episode counts there, not here, though it is a job.
- Jobs count toward R-BTN-149's caps like any ticket. A job is one generation below its
  parent.

### 8.3 Retention

- A parent keeps its last `retention.jobs` jobs in full, with their histories (default
  100, at most 1,000), and failed ones for `failed_days` (default 30).
- Older jobs leave their counts, per day, by outcome and end station, for a year.
- Trigger keys are kept for `key_window`.

### 8.4 Outcomes, states and flags

**Final outcomes**, exactly one per trigger key:

| Outcome | Meaning |
|---|---|
| `started` | a job was created |
| `duplicate` | the key was already final |
| `skipped` | blocked by overlap |
| `dropped` | the backlog was full |
| `missed` | a fire time passed by more than its grace |
| `refused: <why>` | `closed` (the parent was closed), `held` (held with `"on_hold": "refuse"`), `invalid-payload`, `invalid-field`, `key-conflict`, `too-old` or `unknown-store`; `capacity` is the one transient reason (below) |

- **State:** `queued`. Its key ends as `started` or `dropped`.
- **Flags on `started`:** `late` (the receiver's `first_seen_at` is past the parent's `max_delay`,
  1 hour by default), `delay_s`, `caught_up`.
- **Transient answers are counted per parent and minute, never per key:** `deferred`,
  `refused: capacity`, and front `rate-limited`.

The parent's page lists final outcomes, with counts per hour and day, and the transient counts
beside them.

## 9. Monitoring and silent failures

Every row is shown on the parent's page, and reported as an occurrence to the issues proposal, so it
reaches a channel. Failures for a canary parent or for any ticket on an alert course, episodes
included, are source `alert` and go to the fallback target only, never starting an episode (the
issues proposal §7.6), so a failing alert path cannot feed itself. A canary parent's overdue (rows
1 and 4) and `missed` (row 19) are shown and not reported: the canary's health age tells them (the
issues proposal §10.1), so one outage is told once.

| # | Failure | Detected by | Test |
|---|---|---|---|
| 1 | A schedule's list runs out because no runner extends it | `expect_every`: overdue | `jobs-schedule.test.ts` |
| 2 | Baton's alarm stops firing | not by Baton itself (the alarm computes overdue): the issues proposal's outside watcher (§10.3) | `jobs-schedule.test.ts` |
| 3 | A receiver is down, or never registered | `receiver-down` (§6.3) | `jobs-receiver.test.ts` |
| 4 | A receiver is up but nothing arrives (a wrong URL, a lost subscription) | `expect_every`: overdue | `jobs-receiver.test.ts` |
| 5 | A webhook sender is refused for its signature | the receiver's count of refused requests, reported | `jobs-receiver.test.ts` |
| 6 | Triggers are dropped by a full backlog | `dropped` outcomes | `jobs-bounds.test.ts` |
| 7 | Triggers are rate-limited or deferred for long | the transient counts for 10 minutes | `jobs-bounds.test.ts` |
| 8 | Jobs fail repeatedly | their ends, grouped by the issues proposal | `jobs-failures.test.ts` |
| 9 | Jobs never finish | R-BTN-167's deadline and stalled notice | `jobs-failures.test.ts` |
| 10 | The store is unreachable, or a payload corrupt, expired or undecryptable | §7's ends, then an issue naming the pointer | `jobs-store.test.ts` |
| 11 | The store's lifecycle is shorter than the retention | the check at configuration and at the receiver's start | `jobs-store.test.ts` |
| 12 | A file is never written | `baton.ticket-unwritten` (§4.2) | `jobs-record.test.ts` |
| 13 | The same payload arrives under a new key, past the window or from a sender's bug | `started` flagged `same_payload_as`, from `(parent, digest)` kept for the retained jobs | `jobs-keys.test.ts` |
| 14 | `key-conflict` | the outcome, reported | `jobs-keys.test.ts` |
| 15 | A fire list voided and not refreshed | `schedule-pending` past 10 minutes | `jobs-schedule.test.ts` |
| 16 | Extending a schedule fails (the selector throws) | a failed selection (R-BTN-205) | `jobs-schedule.test.ts` |
| 17 | Alarm starts carried over for more than 10 ticks | the carry-over count | `jobs-bounds.test.ts` |
| 18 | A parent is closed, held or removed | one occurrence at the change; triggers counted while it lasts | `jobs-parent.test.ts` |
| 19 | Missed fires | `missed` outcomes | `jobs-schedule.test.ts` |

The parent's page always shows:
- its next fire times or its receivers;
- the age of its last trigger against `expect_every`;
- open jobs;
- outcomes per hour and day, with the transient counts;
- failures.

## 10. Verification

- **Fault injection: one test per row of §9**, on both hosts (R-BTN-55), with:
  - the clock set by `setClock`;
  - a fake content store that refuses, corrupts, expires or times out;
  - receivers that crash between storing, sending and acknowledging;
  - a fake broker that redelivers, including past `key_window`.
- **Properties, over random trigger timelines:**
  - every trigger key ends with exactly one final outcome;
  - no two jobs share a key within its window;
  - `overlap` and `backlog.max` hold at every instant;
  - rates hold in every window;
  - a receiver crash at any step yields one job or a recorded refusal, never two jobs and
    never silence;
  - a held parent with `defer` loses no message.
- **Load.** A parent receiving 10,000 webhooks a minute leaves claims' and heartbeats' latency
  within R-BTN-87's budgets, and refused requests cost no body read and no coordinator turn.
- **End to end.**
  - B-50's weekly check as the first schedule (§13);
  - the alert canaries as arena parents;
  - a webhook receiver against a local HTTP sender as the first `http` parent.

## 11. What this changes

- **R-BTN-69**: the trigger definition declares `jobs` and no legs (§5.1).
- **R-BTN-74**: the ticket source holds the files of tickets that have one. A Baton-created ticket may
  have none, and until a post shows one is read from Baton's record, not through `read`, with
  Baton's version (§4.1). One writer, `file(ticket)`, writes the file a course's `record` asks for
  (§4.2).
- **R-BTN-33**: a start's text is its one exception (§4.1).
- **R-BTN-194**: `started_by` beside `last_written_by` (§4.1).
- **R-BTN-160, R-BTN-163**: `baton.ticket-unwritten` (§4.2).
- **R-BTN-5, R-BTN-34**: a Baton-created ticket is claimable from its creation, with no post; its
  claim response names no `path` until a post shows its file; till then its runner reads it from
  Baton's record and re-verifies it against that record, by Baton's version (§4.1). The Decisions entry "a closed world, a ticket claimable
  only after a post names it" gains the same exception.
- **R-BTN-35**: a Baton-created ticket's existence, fields, version and closure are Baton's, changed
  without the ticket source; a recorded file's source-owned fields still win at the next sync, when
  the file changed, and a withdrawal in it closes the ticket (§4.2).
- **R-BTN-203, for every ticket** (§12, decision 10): the ticket-ownership proposal's evidence rule
  carries it.
- **§4.2's markdown source**: its `status` row names Dibber's `orchestrator` (R-DIB-6), live,
  which a recorded file carries and keeps when Baton closes the ticket (§4.2; B-557).
- **§9.1's claim response**: no `path` for a Baton-created ticket no post has shown; its record
  (§4.1) and its payload pointer.
- **R-BTN-108, R-BTN-82's schemes**: the `std:content@1` envelope and its pointer (§7).
- **R-BTN-127, R-BTN-129**: `baton job start`, `baton receive` and the trigger route, as
  registry entries (§5.3, §6).
- **R-BTN-82, R-BTN-83**: a job's outputs are attested by its holder and digest-checked, not
  confirmed from git (§4.3).
- **R-BTN-86, R-BTN-111, R-BTN-165**: §4.5 extends calls to children with no
  source record, including their input, reporting and settlement. The restrictions on
  jobs with `origin: external` apply to both creation paths (§6.4).
- **R-BTN-87, R-BTN-149**: the envelope counts trigger requests, and a tenant-wide cap, the 1,000
  open jobs answering `refused: capacity`, joins R-BTN-149's per-repository caps (§8). §2.3's
  *Admission*, whose rate limits are not built, gains the front's trigger rates (§8.1).
- **R-BTN-88**: the new export sections (§4.4).
- **R-BTN-199**: a per-parent kind, `job-<h>`, which Baton takes itself (§4.1).
- **R-BTN-205**: a schedule selector's verdict carries `jobs` beside `wait`, and its `ctx` carries
  `jobs` (§5.4).
- **R-BTN-167**: a parent's wait raises no `baton.stalled` (§5.4).
- **R-BTN-89**: a series becomes a schedule parent, whose jobs
  are Baton-created. S-BTN-51 and G-BTN-79 ("`not_before` comes only from git") and the Decisions
  entry that chose `not_before` in git change with it; a fire time is not a `not_before`.
  `writeSuccessor` is not built; `nextFire` stays, in the selector. R3-1259 is re-scoped to this.
  R-BTN-89, the conditions proposal and the Decisions entry use "recurring work" for the
  broader topic, so "job" keeps one meaning (§3).
- **The ruling of 2026-10-15.**
  - Its first half stands in part: Baton computes no schedule, and only compares times with its
    clock; the cron and time zone are data in git (the trigger definition or ticket, §5.1), and fire
    times are computed by the selector. But fire times are no longer written to git: Baton stores
    the selector's list (§5.4).
  - Its second half is replaced: recurring work was to be a series of child tickets written to git,
    and "a worker-less wait leg Baton completes, which moves a ticket without git" was rejected.
    Jobs are created and moved by Baton, without git.
- **The context pages**, by the owner's PR:
  - [values](../../docs/context/values.mdx):
    - #1, "every ticket lives in its ticket source";
    - #6, "Webhooks only trigger syncs": Baton's own HTTP surface still takes webhooks only for
      syncs, and triggers reach Baton only through receivers;
  - [architecture](../../docs/context/architecture.mdx): "Not a durable-execution engine", and
    *The source of truth*;
  - `vocabulary.mdx` (parent, job, receiver, trigger) and `compared-to-temporal.mdx`.
- **The issues proposal**, amended to match ([#605](https://github.com/immediately-run/baton/pull/605), [#639](https://github.com/immediately-run/baton/pull/639)):
  - its canary (§10.1) is an arena parent per bound alert course that notifies, whose fire times come from a
    selector as in §5.4, not from Baton's alarm alone. A canary never started, because no runner
    extended the list, is already `failing` by its age;
  - episodes are Baton-created tickets, not jobs, except a canary episode, which is a job
    of its canary parent;
  - decision 1 is a case of §12's decision 1;
  - its ingest object also counts triggers (§8.1), and its episode changes ride the same batches;
  - open episodes, canary episodes included, are capped apart from jobs, and canary fires are
    outside the tenant trigger rate (its §5.5, and §8.1 and §8.2 here);
  - a canary episode is never written to the issue store, whatever its course's `record` says (its
    §5.4);
  - a receiver reports its own failures with source `receiver` (its §4.1);
  - an issue ticket's file syncs its fields as any ticket's does (§12's decision 8). An edit that
    would quieten an open episode is announced as a narrowing and, if it ends the episode, resolves
    its issue as `withdrawn`. On an `alert-factory` episode it is shown and not taken (its §5.4 and
    §7.5).

## 12. Decisions

The owner decided all ten on 2026-12-04 and 2026-12-05 (the quotes at the top of this page). What
follows each *Decided* is the owner's ruling. A *Consequence* is what this proposal draws from it,
and is open to review like any other text here.

1. **Every ticket lives in Baton; a file is optional** (§4). Open jobs are lost if Baton's
   state is lost, and `"record": "always"` keeps them. *Accepted.*
2. **The 2026-10-15 ruling's second half is replaced** (§11). *Accepted.*
3. **Job outputs are attested, not confirmed from git** (§4.3). *Accepted.*
4. **The content store** is the deployment's, content-addressed, encrypted in buckets, with Baton
   holding pointers only (§7). The alternatives were storing payloads in Baton or on receivers.
   *Accepted.*
5. **Receivers hold all outside credentials, run no leg, and queue nothing** (§6). The alternative
   was an HTTP endpoint on Baton itself. *Accepted.*
6. **The numbers** in §5, §6, §7 and §8, and the shares of the envelope, as starting defaults,
   revisited after the first load test. *Accepted.*
7. **Scope.** The [software factory decision](../history/software-factory-scope.md)
   supersedes the original “software first” direction. Justify a trigger with a
   factory need, such as checking a rollout or responding to a regression. The
   scheduling, receiver and ticket identity designs remain available for those uses.
8. **Edits to a Baton-created ticket's file** (§4.2). *Decided: creation order makes no difference.*
   Once a Baton-created ticket has a file, an issue ticket's included, the fields the ticket source
   owns sync as any ticket's do. Baton's own record (position, history, claims, leases, an
   episode's counts) stays Baton's, as for any ticket. The rejected alternatives were ignoring
   every edit to an issue ticket's file, and taking only a title and tags. *Consequences:* `id` and
   a job's `parent` stay Baton's; a field is taken only from a changed file; a recorded ticket is
   told `ticket.changed` (§4.1, §4.2); the issues proposal's handling of an edit that quietens an
   episode (its §5.4, §7.5), of which the owner ruled only that an `alert-factory` episode's is not
   taken.
9. **The word.** *Decided: "job"* (§3), not "instance", which R-BTN-76's resource instances
   already use.
10. **Status in the store** (§4.2). *Decided: it depends on the store.* In a Dibber store that names
    Baton, a recorded file says `status: orchestrator` (R-DIB-6). It carries no status for Baton to
    reconcile, and closing a ticket as done is Baton's record alone. In a tracker that people change
    outside Baton (Linear, say), every status change is input, under the open world. It moves the
    ticket when an edge of its course takes it. Otherwise it raises a condition. This holds for
    every ticket there (§11). A withdrawal stays the store's word.
    *Consequence:* no ticket source is refused for lacking `orchestrator`, and none declares
    anything: the source's kind says which case it is.

## 13. Order of building

1. **Baton-created tickets and manual jobs.** §4.1–4.4 (`course.start`'s tickets among them), the trigger request (§5.3) with `manual`,
   outcomes (§8.4), the bounds and the ingest object (§8), retention and export. The parent's
   page. The issues proposal's first build ticket (B-472) builds the ingest object too: whichever
   of the two lands second reuses the object the first built, and adds its own counts to it.
2. **Schedules.** The verdict, the stored fire list, the bounded alarm, overdue, `missed` (§5.4).
   The first user is B-50's weekly model check, then the alert canaries.
3. **The content store.** `std:content@1`, encryption, the CLI's `--input`, leg access, outputs
   (§4.3) and the store's failures (§7). This depends on B-299 (masked variables).
4. **Message receivers**, then **HTTP receivers** (§6).
5. **Files** (`on-failure`, `always`) through the ticket source (§4.2).

**Course calls (§4.5).** The publication contract and source-first path
come first (B-751 through B-753). Internal creation, approval, versioned
reading, recovery and forge evidence follow (B-754 through B-758). B-759
enables internal calls once cancellation and settlement work on both paths.
B-760 covers a separate decision to publish an existing child. The trigger
work above does not enable these paths.

## 14. An example: a weekly check and a webhook

1. **The arena** declares a course and its schedule:
   - `model-check`, the jobs' course: legs `run`, `report`;
   - `weekly`, a schedule definition with
     `"jobs": {"course": "model-check", "trigger": {"kind": "schedule", "cron": "0 3 * * 1", "tz": "Europe/Paris"}, "expect_every": "8d"}`.
2. **The ticket source** holds `B-50.mdx` on course `weekly`. After the merge and the next sync,
   a runner's selector returns the next 100 Mondays at 03:00. Baton starts `B-50.j1` on the first,
   and a runner claims its `run` leg like any other.
3. **A webhook.**
   - The arena declares an HTTP trigger `on-deploy`, with
     `"trigger": {"kind": "http"}, "expect_every": "never"`, and the ticket `OPS-3` on it.
   - The owner grants a runner key the duty `receiver:OPS-3`, and starts `baton receive OPS-3` on a host
     with no agent legs, with the webhook secret and the store credential in that host's
     environment.
   - Each signed POST becomes `OPS-3.j<n>`, answered 202 with its id.
