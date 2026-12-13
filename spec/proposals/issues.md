---
title: "Proposal — issues: errors grouped, kept where they happen, and alerted by courses"
description: "Every failure is written down on the host where it happens, grouped by a correctable fingerprint into an issue Baton counts, and routed by an alert course the repository edits like any other; the alert path proves itself on a schedule, a fallback target and an outside watcher cover it when it cannot, and every message is bounded and accounted for."
---
# Proposal — issues: errors grouped, kept where they happen, and alerted by courses

**Status:** scheduled — [B-472](../../tickets/B-472.mdx) and its successors (§14)

The owner decided §13 on 2026-12-04. Its parts join BATON_SPEC §7 (conditions and Needs you), §8
(runners), §5 (the course file, R-BTN-69), §4 (issue tickets, R-BTN-74) and §2 (the alarm and the
tenant's objects, R-BTN-87) when built.

This page holds designs. Nothing here binds Baton as built. The owner's brief, 2026-12-03
(in a Claude Code session on bering):

- errors grouped "like Sentry", alerting on "a sharp rise or when an error class proves to be
  persistent, not just a transient condition";
- "the notification chain … configurable the same way courses are … easy for users to tailor";
- grouping that is "critical and imprecise by nature", with "a way to provide feedback" when
  errors are wrongly combined or wrongly split;
- error tickets Baton registers even when the issue store cannot be reached;
- "everything that is to know about the error and its context is persisted, at least locally";
- "a health check of sorts that Baton is still capable of alerting";
- integration testing, verification and monitoring front and center; no silent failure modes;
  guarantees against notification floods; an escalation and channel workflow that is "very
  obvious (but may require an agent)".

The owner, 2026-12-04 (in a Claude Code session), accepted §13's decisions as recommended. The
owner's decisions of 2026-12-04 and 2026-12-05, recorded with the Baton-created tickets proposal's
quotes, add:

- an issue ticket's file syncs its fields like any other ticket's (§5.4);
- that proposal's one-firing tickets are **jobs**;
- an edit to an `alert-factory` episode's file that would quieten it is shown and not taken
  ("agreed");
- an edit that ends an episode resolves its issue as `withdrawn` (§5.4);
- an edit that would quieten any other episode is taken only when a human pushed it (§5.4);
- requiring a human landing for a narrowing of the alert policy goes to the
  [hardening list](hardening.md), "but don't build anything yet" (§7.5).

## 1. Why

Between 2026-12-02 and 2026-12-03, on one factory:

- B-403's dependency verdict was refused with "could not read PRs"; the error behind it was
  dropped, the end blamed on the agent, and Needs you offered `retry`.
- B-404's and B-462's review questions to the owner ended `contract-output` on a runner older than
  the code that posts them, and were lost.
- `main` went red twice; several tickets failed alike, and a person learned of it only because a
  supervising agent read the runner's log every half hour.

Each failure was visible somewhere, to someone reading the right file. None reached the owner by
itself.

## 2. Principles

1. **Write it down where it happened, first** (§4). Whatever fails next, the record exists.
2. **Baton counts; records stay on the host.** Baton holds identities, counts, times and pointers,
   never a record's text (R-BTN-33).
3. **Grouping is correctable** (§6). It is computed in one place, from fields, by rules a person
   or an agent can change, and every correction becomes a test.
4. **What happens next is a course, and its policy is data** (§7). The thresholds, channels and
   escalation steps are a block in the course file that Baton evaluates; a course may add code,
   which runs on a runner, never in core (R-BTN-205).
5. **Alerting never depends on what it reports.** No leg of the alert path waits on the issue
   store, and no failure of the alert path is reported through it (§7.6).
6. **Silence is never evidence of health.** Every part of the alert path proves itself on a
   schedule, health is the **age** of the last proof, and that age is always on screen (§10).
7. **Bounded by construction, and accounted for.** No timeline of failures, in any number of
   repositories, sends more than §9 allows to any one destination, and every decision not to send
   is recorded and shown (§9.5).

## 3. Terms

| Term | Meaning |
|---|---|
| **occurrence** | One failure seen once by one component: a local record (§4) and its report to Baton (§5.1). |
| **fields** | The typed, filter-only description of an occurrence that Baton groups by (§5.2). |
| **atom** | Baton's counter for one combination of fields and variant (§5.3). Counts live on atoms and never move. |
| **issue** | A set of atoms that grouping rules say are one error, in one repository (§5.3). |
| **episode** | One pass of an issue through its alert course: from its first occurrence, or a regression, to resolution. Each episode is one issue ticket, a Baton-created ticket (§5.4). |
| **canary episode** | A second kind of episode: a job of a canary parent, from its fire time to its sends, on its course's `alert.canary` issue (§10.1). |
| **canary parent** | A parent the arena's `.baton/baton.json` declares, with no ticket (the Baton-created tickets proposal, §5.1), that fires a course's canary (§10.1). |
| **alert course** | A course whose tickets are issue tickets, with an `alert` block of policy (§7). |
| **channel** | A way to reach a person (ntfy, email, a webhook): a leg script on an alert runner (§8). |
| **destination** | What a channel sends to: a topic, an address, a URL. Budgets are kept per destination (§9.2). |
| **canary** | The hourly proof that a notifying alert course's real path delivers: its canary parent and the canary episodes it fires (§10.1). |
| **fallback target** | The one destination Baton sends to itself, with no runner, when the alert path cannot be trusted (§10.2). |
| **outside watcher** | A service outside Baton that alerts when Baton stops reporting that it is well (§10.3). |

## 4. The local error record

### 4.1 Who writes one

Only the **runner process** writes records (and a receiver its own, below), beside its local queue
(R-BTN-202) and outside every leg session, so no leg can write, delete or plant one. The stub (for the agent and its checks),
the executor, the git and forge proxy and the sync hand their failures to it over the runner's
local channel (R-BTN-106) with the same fields. A sandbox's failure is written by the runner that
started it. A receiver (the Baton-created tickets proposal, §6) is a process of its own, beside no
runner: it writes its own records and reports them with source `receiver`, following §4.2 to §4.4
as a runner does: records in the directory its host's configuration names, the ring (it refuses
to start without one), and `records` health and `durable` in its heartbeat. Its report queue
(§4.4) holds reports, never triggers, so it still queues nothing that proposal's §6.2 forbids. Its
fields are those of §5.2 with `leg` empty and `course` the jobs' course, or empty for a failure
tied to no parent (a broker connection lost); the parent's id is never a field, and goes in the
record. Baton's server reports its own failures as occurrences with source `core` (§5.1); their
text stays in the deployment's log.

### 4.2 What it holds

One JSON file per occurrence, at `<records>/<day>/<occurrence id>.json`, where `<records>` is
beside the runner's local queue unless the host's operator moves it. Records do not depend on
Baton's grouping, which needs Baton (§5.2): the host keeps them by a **local key**, a hash of the
fields it computes itself, so it can trim and list them with Baton down. The occurrence id is a ULID
the runner makes. The file holds:

- the fields (§5.2) and the normalised message the `detail_hash` was computed from;
- the error: its class, message, stack or exit code and stderr tail, the request that failed (its
  method, target, status and request id), and which retry it was;
- the context: repository, ticket, course, leg, claim, run, session id and link (R-BTN-113);
- the versions: CLI commit, executor image digest, course version, host;
- the host's state: memory, HugePages, load, free disk on the records volume;
- the leg log's tail (R-BTN-128), at most 64 KiB, and the archive path of the whole log.

Everything is masked by R-BTN-144's list before it is written. A record is at most 256 KiB; the
tail is cut first. **A record's text never leaves the host**: not in a message (§8), not in the
issue ticket (§5.4).

### 4.3 Written first, never lost silently

- **Order.** The runner writes and flushes the record, then reports the occurrence, then the
  failing work retries or ends. A record that cannot be written never stops the work.
- **When a record cannot be written** (disk full, permission, a missing volume), the runner appends
  one line (atom, occurrence id, write error) to a **ring file** of 1 MiB it pre-allocated at start,
  on tmpfs where the records volume is copy-on-write. A runner that cannot allocate the ring refuses
  to start, naming the path. The heartbeat carries `records: {ok, last_failure_at, ring_lines,
  free_bytes, durable}`, and Baton opens `alert.records-failing` for the host when `ok` is false.
- **Durability.** At start a runner declares whether its records survive the host (`durable`).
  A sandbox host, or a VM that is thrown away, is `durable: false`, and the dashboard says so beside
  every pointer to it. A host unseen for 24 hours has its pointers marked `lost`, and Baton opens
  `alert.records-lost` naming the host and the issues that pointed to it.
- **Retention.** Per local key the host keeps the first 5 and the latest 20 records, and a `count.json`
  of every occurrence's id and time, trimmed past 10,000 lines with a trimmed count kept. All
  records together are capped (default 1 GiB, the operator's setting). Past the cap, the local keys
  with the most occurrences keep their first and latest records and the rest keep `count.json`
  only; the heartbeat reports how many keys were trimmed so.
- **Where an investigator starts.** `baton records list [--issue …] [--fields …] [--since …]` and
  `baton records show <occurrence>` read the host's records with no network. Every pointer on the
  dashboard names the host and path. A person or an agent outside Baton needs only the host.

### 4.4 Reported, or queued until Baton answers

The runner reports each occurrence (§5.1). While Baton is unreachable (R-BTN-202's meaning), it
keeps reports in its local queue and sends them when Baton answers, marked `queued: true` with
their original time. The queue holds at most 10,000 reports; past that it keeps the first and
latest per local key and a count of the rest, sent as `dropped: n` with the batch. The heartbeat carries
the queue's depth and the dropped count.

## 5. Issues in Baton

### 5.1 Reporting occurrences

`POST /v1/repositories/{repository}/occurrences` takes up to 100 reports, each
`{id, fields, host, at, queued?, ticket?, run?, record_path}`, all filter fields. A runner key
granted on the repository may report; Baton reports `core` occurrences in the transaction that
finds them. A report is idempotent by `id`. Every field goes through `src/core/validate.ts`.

- **`source` is bounded by the caller.** `core` and `alert` come only from Baton itself; `receiver`
  only from a key whose grant carries the duty `receiver:<parent>` (the Baton-created tickets
  proposal, §5.3); every other runner key may name only `runner`, `executor`, `proxy`, `stub` or
  `sync`. A report naming any other `source` has it replaced by `invalid` (below). So a leg that
  reads its runner's key (`docs/security-model.mdx`, reach 7) can add ordinary issues, bounded by
  §5.5's rate and caps, but can never open a source-`alert` issue or reach the fallback target
  except through `alert.overflow`, `alert.report-invalid` and a storm, each one issue.

- **Baton never refuses an occurrence for its content.** A field that fails validation is replaced
  by `invalid`, the occurrence is counted, and Baton opens `alert.report-invalid` naming the field
  and the reporter's version. Only an unauthenticated call or a spent quota (§5.5) is refused.
- **One clock** (R-BTN-32). Baton counts a live report in the bucket of its receive time. A
  `queued` report is counted in the bucket of its `at`, clamped to no earlier than the receive time
  less the queue's maximum age and no later than the receive time, and it is left out of every rate
  term (§7.2). A reconnecting host's backlog therefore keeps its persistence and never fakes a rise.

### 5.2 Fields and the fingerprint

The reporter sends **fields**; **Baton** groups. Every runner, whatever its version, is grouped
the same way, and a correction (§6) applies at once to every reporter. While Baton is down nothing
is grouped: the host keeps its records by its local key (§4.2) and queues its reports (§4.4), which
Baton groups when it receives them.

- **The fields**: `source` (`runner`, `executor`, `proxy`, `stub`, `sync`, `receiver`, `core`, `alert`),
  `course`, `leg`, `end_reason`, `error_type`, `key`, `status` (an HTTP status or exit code) and
  `detail_hash`.
  - `key` identifies the failing operation and its class: `forge-read:list-prs:5xx`,
    `push:refused:rules`. It matches `^[a-z0-9][a-z0-9:._-]{0,63}$`. Every report call in Baton's
    own code passes one; a lint in the test suite refuses a call site that does not.
  - `detail_hash` is a keyed hash (the key per tenant, served to runners with their grant) of the
    message after normalising: numbers, hex runs, base64 runs, ids, paths, URLs and times replaced
    by placeholders. The report names the normaliser's version (`n1`) beside it, and Baton
    compares hashes only within one version. The record keeps the normalised text, so a person
    sees what was hashed. The message never leaves the host. A bump of the normaliser ships with
    a migration of the grouping corpus (§6.4) and of the rules that name hashes' sources (§6.1).
  - `course` and `leg` are the names R-BTN-64 resolves, so a rename is not a new error.
- **The base fingerprint** is `fp1:` and a hash of `source`, `course`, `leg`, `end_reason`,
  `error_type` and `key`. `status` and `detail_hash` are the **variant**.
- **Never a field:** a ticket, run, claim or PR number, a SHA, a host name, a time. A `key`
  containing the reporting ticket's id or a hex run of 7 or more becomes `invalid` (§5.1).

### 5.3 Atoms and issues

- An **atom** is one base fingerprint and one variant. Baton keeps, per atom: `first_seen`,
  `last_seen`, `count`, a count of occurrences on distinct tickets (the first 50 ticket ids kept),
  hosts, running sums for the last minute, hour and day, sparse per-minute buckets for 24 hours and
  per-hour buckets for 30 days, and pointers to its first 5 and latest 20 occurrences. A base
  fingerprint has at most 50 atoms; occurrences past that count on its `other` atom.
- An **issue** is a set of atoms. With no grouping rule, an issue is every atom of one base
  fingerprint. Grouping rules (§6) change which atoms belong to which issue. **Counts never move
  between issues: an issue's counts are the sum of its atoms'**, so a merge, a split and an undo
  are consistent by construction.
- An issue shows its **variants**: its atoms, each with its count, first and last seen and one
  pointer. That is what a split is chosen from (§6).
- **State:** `open` or `resolved`. A muted issue is open and says so (§7.4).

### 5.4 Episodes: the issue tickets

- The first occurrence of an issue, and the first after it resolved, starts an **episode**: an
  issue ticket, registered by Baton in that transaction, with an id from R-BTN-199's allocator in
  the repository's issue series, on the course the binding names (§7.1). The previous episode's
  ticket is linked; a regression is a new episode marked `regressed`. Each episode runs its course
  once, so no leg needs more runs than its course allows (R-BTN-63).
- **Issue tickets are Baton's for their whole life** (§13, decision 1). They are Baton-created tickets
  that are not jobs: they have no parent (the Baton-created tickets proposal, §3 and §4). The
  sync never creates or drops one, and closes one only when a withdrawal is pushed into its file,
  whose `status` is otherwise `orchestrator` (the Baton-created tickets proposal's decision 10, its
  §4.2); a board post that lacks it leaves it live. Like any
  Baton-created ticket it is read from Baton's record, not through R-BTN-74's `read`, with Baton's
  version `v<n>` (that proposal, §4.1): its fields, counts and record pointers as they stand. The
  version moves when a field or a stage changes, never on a count, so a report never fails a
  holder's re-verification (R-BTN-34).
- **Canary episodes** (§10.1) are jobs of their canary parent, with the job's id (that
  proposal, §4.1), never one from the issue series. They are never written to the issue store,
  whatever their course's `record` says: a canary is synthetic, and an hourly file per course is
  the churn that proposal exists to avoid (its §1). They are never surfaced or listed under Needs
  you; the Alerts screen shows them as the course's health (§10.1).
- **Its file syncs its fields like any other ticket's** (the Baton-created tickets proposal's decision
  8, its §4.2). Baton writes the file from its record. After that, a pushed change to a field the
  ticket source owns (its title, `course`, `tags`, `requires` and the rest) updates Baton at the
  next sync that sees the file changed, as it would for a ticket first filed there. Its counts and
  episode history are not fields: the file shows them as they stood when it was written, and an
  edit to them changes no station and no count. Grouping never reads a ticket's fields (§5.2, §6),
  so no edit regroups an occurrence.
- **An edit that quietens an open episode** (§7.5 lists them) is announced as a narrowing.
  - **Only a human's is taken** (the owner, 2026-12-05). It is taken only when R-BTN-194 records
    `human: true` for the file's last change. Otherwise it is shown and not taken, and reported to
    the fallback target once per ticket and change. That covers a runner's push, `pusher-unknown`,
    and a change in a tracker with no recorded pusher. This amends R-BTN-194's "provenance is
    information, never a gate" for this one case. A leg that can push (`docs/security-model.mdx`,
    reach 3) cannot quieten an alert.
  - **On an `alert-factory` episode** it is never taken, even from a human, as a mute or a rule
    naming it is refused (§6.1, §7.4). It is reported as above (the owner, 2026-12-05).
  - **An edit that ends it, once taken** (a withdrawal, or a `course` with no `alert` block),
    resolves its issue as `withdrawn` (the owner, 2026-12-05). The ticket is closed or goes on as an
    ordinary ticket on its new course, and the issue's next occurrence starts a new episode marked
    `regressed`. An issue is never left open with no episode to resolve it.
- **Its file in the issue store is written after, and nothing waits for it.** Every alert course
  declares `"record": "always"` (the Baton-created tickets proposal, §4.2), which every episode
  follows (canary episodes are not written, above): R-BTN-69's validator refuses a course with an `alert` block and any other
  `record`, so a repository's own alert course cannot leave its episodes unwritten. Any runner with the
  repository's write access writes it, as a side task, through the ticket source's `file(ticket)`
  export, one of the writing exports R-BTN-74 leaves to the
  [tickets and sources proposal](tickets-and-sources.md). The body holds the fields, counts, episode history and record pointers, from
  Baton's record, **never a record's contents**: the ticket source may be read by everyone with
  the repository. Baton records `stored_at` when a snapshot shows the file. An episode not stored
  after 6 hours raises `baton.ticket-unwritten` (the Baton-created tickets proposal, §4.2), routed
  to the fallback target (§7.6).

### 5.5 What Baton accepts

- A repository may report 600 entries a minute and a tenant 1,200 (an entry carries a count, §5.6).
  Past either, Baton still adds each entry's count to its atom from the batch, keeps no pointers,
  answers `throttled`, and opens `alert.throttled` once an hour. Reports are aggregated per atom
  within a batch before any write.
- A repository may open 30 issues an hour and hold 250 open, and a tenant may hold 1,000 open
  episodes, so no one repository can fill the tenant's. Past the rate, new atoms count on
  `alert.overflow`, routed to the fallback target, until the rate falls.
- **Past an open cap**, a new issue or a regression is counted and listed and starts no episode; it
  counts on `alert.overflow` while it waits. As the open count falls, waiting issues start their
  episodes, oldest first, one per place freed, each if it is still open.
- **A reserve no other episode takes.** Episodes on `alert-factory`, and canary episodes, are
  counted on a reserve of their own, 50 per tenant, and never on the caps above, so filling a cap
  (binding many issues to `report`, say) never holds a factory alert or a canary (§9.3). Past the
  reserve, an `alert-factory` issue waits as above and the fallback target is told once.
- **Episodes and jobs are capped apart.** Open episodes count toward this section's caps, never
  toward the Baton-created tickets proposal's 1,000 open jobs per tenant (its §8.2). A canary episode counts on the reserve, not there, and canary
  fires are outside that proposal's tenant trigger rate (its §8.1): one an hour per course
  (§10.1). So a flood of triggers never stops an issue registering or a canary firing, and a flood
  of issues never refuses a trigger (principle 5). Together they take at most 2,050 of R-BTN-87's
  5,000 live tickets.
- A resolved issue's buckets are kept 30 days; its atoms' running totals for good.
- **Export.** R-BTN-88 gains `atoms`, `issues`, `grouping_overrides` and `send_outcomes` (§9.5), beside
  the Baton-created tickets proposal's `created_tickets`, which holds the episodes (its §4.4).
- Occurrence reports join the tenant capacity envelope (R-BTN-87) and `npm run test:load`.

### 5.6 Reporting never overloads Baton

The worst failures, a red `main` or a forge outage, make every runner fail at once, and a failing
Baton makes them fail more. Reporting must not turn that into load on the object that serves
claims and heartbeats: every request to a tenant is served in order by one object
([BATON_SPEC §2](../BATON_SPEC/02-deployments.md), R-BTN-87).

- **A runner sends counts, not occurrences.** It aggregates locally by local key (§4.2): at most one
  report batch every 10 seconds, each entry a local key with its fields, `count`, first and last
  time and one sample occurrence id. Ten thousand failures a minute on one runner are six requests a
  minute. A batch holds at most 100 entries and 64 KiB; the rest wait for the next.
- **A circuit breaker for Baton's own trouble.** While any call to Baton has answered 5xx,
  `rate-limited` or not at all in the last minute, the runner sends no reports: it records and
  aggregates locally, and probes once a minute with a single batch. Failures to reach Baton are
  recorded with key `baton:unreachable` and reported once Baton answers. An overloaded Baton never
  receives more reports because it is overloaded.
- **It honours `rate-limited`** (R-BTN-135) with `retry_after_s` and jitter, keeping the reports
  queued (§4.4).
- **Ingest is isolated from claims** (§13, decision 8). Occurrence reports go to a separate
  **ingest object** per tenant, never to the object that serves claims, heartbeats and syncs. It
  also counts the Baton-created tickets proposal's trigger requests (its §8.1). A
  flood of reports can slow issues; it cannot delay a lease. The ingest object tells the coordinator
  only what changes a ticket (an episode registered, a stage reached), in the batches that carry
  accepted triggers (that proposal, §8.1): at most one batch a second, holding triggers, episode
  changes or both.
- **Refused cheaply, before any work.** The front checks each key's report budget (default 12
  batches a minute) before the request reaches either object, and answers `rate-limited` without
  parsing the body. A key that keeps exceeding it after `rate-limited` is a source-`alert` issue,
  `alert.reporter-abusive`, naming the key and its version; its reports are refused for an hour.
  Its claims are not affected.
- **Grouping costs a constant per entry, not per occurrence.** An entry's fields are validated and
  hashed once; the atom is found by that hash (cached); its running sums are updated by the entry's
  count; the wake terms of its issue are evaluated once per batch. A batch is bounded work, and
  §12.1's load test sets its budget.
- **Core's own occurrences** are counted in memory and written by the alarm, once a minute, never
  in the transaction of the request that found them.

## 6. Grouping feedback

Grouping is imprecise by nature. Two mistakes are possible, and both are corrected the same way:
by a **grouping rule** in `.baton/grouping.json`, reviewed by PR like a course file, posted by the
sync as data, and applied by Baton.

### 6.1 Rules

Rules are written on **fields**, never on hashes, so a renamed leg or a normaliser bump cannot
leave them matching nothing:

- **Split, for two errors in one issue.**
  `{"split": {"key": "forge-read:*"}, "by": ["status"]}` makes one issue per value of the field;
  `{"split": {"key": "forge-read:*"}, "where": {"status": 404}}` breaks out one variant, and the
  remainder stays the old issue, with its station. A rule that would make more than 20 issues is
  refused at sync.
- **Merge, for one error in several issues.**
  `{"merge": [{"key": "push:refused:rules"}, {"key": "push:refused:protected"}]}` makes the
  matching issues one, under the oldest one's id.
- **Undo** is removing the rule. Grouping returns to what it was, for the counts already received
  as well, since counts live on atoms (§5.3).
- **Composition.** Merges apply before splits. One atom is named by at most one rule. The validator
  refuses chains and cycles. At most 500 rules per repository.
- **What a rule may not touch.** `alert.*` issues and issues bound to `alert-factory` cannot be
  named by a rule. A merge across issues bound to different courses is refused unless its result
  is bound to the most urgent of them.
- **A grouping file that fails validation** at sync keeps the last valid rules in force and opens a
  source-`alert` issue: never a silent fall back to the default grouping, which would regroup
  everything at once.
- **Quick, before the PR lands.** `baton issues split|merge … --now`, an owner's act under a human
  key (R-BTN-194), applies the rule in Baton at once as an override, shown on every issue it
  touches, and opens the PR that makes it permanent. An override is checked as the rule would be at
  sync (the 20-issue limit, the open caps of §6.2), and refused where the rule would be. The
  override ends when the PR's rule arrives at sync, or after 24 hours.
- **A rule gone stale** (it has matched nothing for 7 days while occurrences of its fields' source
  still arrive) is listed on the Alerts screen and named in the daily digest.

### 6.2 What a correction does to an issue's course

A correction changes which issue an occurrence belongs to. It must neither lose an alert nor
repeat one.

- **Split.** Each new issue's episode starts at the station the old one had reached, with its
  acknowledgement and its last send time. Nothing is sent for occurrences counted before the split.
  A new issue sends only when an occurrence **after** the split takes it past a stage it has not
  reached (§7.2). The old issue resolves as `split`, linking to the new ones.
- **Merge.** The merged issue's episode takes the most advanced station of those merged, the
  latest send time, no acknowledgement unless every one was acknowledged, and no mute unless every
  one was muted. Counts that cross a
  stage only because they were summed send at most one message, and only if no merged issue had
  sent at that stage. The others resolve as `merged`, linking to it.
- **Undo** follows the same two rules in reverse.
- **Issues a rule creates** do not count toward a storm (§9.3) or the hourly issue rate (§5.5). They
  count toward the open caps: a rule whose issues would pass one is refused at sync, as one that
  would make more than 20 is (§6.1).
- **Every correction is itself announced** as a policy change (§7.5): one message, naming the
  issues before and after.
- **Checked after it lands.** For 24 hours after a rule takes effect, Baton compares what happened
  with the prediction in its PR (§6.4), and sends one message naming the issues the rule created or
  resolved and any divergence from the prediction.

### 6.3 Noticing a wrong grouping

Baton suggests corrections; it never applies one by itself. The Alerts screen lists suggestions,
each with its evidence:

- *maybe too coarse*: an issue whose newest variant is most of the last hour's count, or whose
  variants have separate time ranges;
- *maybe too fine*: issues that share a `detail_hash`, or that fail on the same tickets within the
  same minute, repeatedly;
- *a normaliser leak*: a field that fills its variant cap (§5.3) within an hour.

A new variant of an open issue also wakes its course (`new_variant`, §7.2), the first occurrence
on the `other` atom included, and lapses an acknowledgement (§7.4), so an acknowledged issue does
not hide a second error. Suggestions open for 24 hours are named in the daily digest. A dismissal,
given with a reason, lasts 30 days, or until the evidence doubles.

### 6.4 Giving the feedback

- **On an issue's page**, or `baton issues split <issue> --by detail_hash` / `--variant <value>`,
  and `baton issues merge <issue> <issue>…`. Each writes the rule and opens a PR whose body shows
  the issues before and after, with counts, and every send the change would have altered over the
  last 30 days (§12.3). No agent is needed; an agent may be asked instead ("these two are the same
  forge outage").
- **Against the full records**: `baton records regroup --rules <file>` runs on a host over its
  records and prints the grouping the rules would give beside the current one.
- **Every correction becomes a test.** The split or merge PR proposes the records' normalised
  examples, masked, for the repository's **grouping corpus**, labelled same or different. An owner
  reviews each entry before it merges: the corpus is in git, and masking is not yet complete
  (R-BTN-144). `baton course test --grouping`, in the repository's own CI, checks that the
  normaliser, the base fingerprint and the rules group the corpus as labelled; Baton's own suite
  runs the corpus of its standard components (§12.1).

## 7. Alert courses

### 7.1 Binding

`.baton/baton.json` names which course handles which issues; the sync posts the resolved binding
to Baton as data, as it posts course files, so core reads no git:

```json
"issues": {
  "default": "alert",
  "match": [
    {"source": "core", "key_prefix": "fleet", "course": "alert-factory"},
    {"error_type": "error.transient", "course": "alert-infra"},
    {"error_type_prefix": "warning", "course": "report"}
  ]
}
```

Fields match exactly unless named `_prefix`. The first matching entry wins, else `default`.
`baton repo init` writes this binding and the four standard alert courses (§7.3); core names no
course. An issue registered before any binding is known is `unbound`: it is counted, listed, and
routed to the fallback target. `baton alerts show` prints, for each kind of issue, the course it
resolves to and the line that says so.

### 7.2 The policy is data in the course file

An alert course's `course.json` carries an `alert` block (an addition to R-BTN-69's course file),
validated with it and evaluated by Baton on each occurrence:

```json
"alert": {
  "channels": ["ntfy", "email"],
  "surface": {"any": [{"count": 3}]},
  "notify":  {"any": [{"count": 6}, {"in": "1h", "count": 10}]},
  "escalate": [{"after": "2h", "channel": "email"}],
  "remind": {"every": "24h", "times": 7},
  "resolve": {"quiet": "24h"}
}
```

- **Stages** are `surface`, `notify`, each `escalate` step, and `resolve`. An episode passes each
  once, in order; a stage reached sends at most one message (`notify`: on the first channel;
  `escalate`: on the step's channel).
- **Terms**, each **edge-triggered**: it holds when the episode's counts cross it, once.
  - `{"count": n}`: the episode's occurrences reach n.
  - `{"in": w, "count": n}`: n within the window w (1 minute to 24 hours).
  - `{"rate_vs": w, "factor": f, "min": n}`: the last hour's count is f times the hourly mean over
    w (up to 30 days), and at least n.
  - `{"seen_for": d, "quiet_under": q}`: persistence: occurrences for at least d with no gap longer
    than q. A burst that stops, as an integration hiccup or a deploy does, never reaches it.
  - `{"new_variant": [fields]}` and `{"regressed": true}`.
  Each term is evaluated from the atoms' maintained sums, in constant work per term.
- **Escalation** is a finite list of steps, each taken when the episode is not acknowledged after
  `after`. After the last, `remind` repeats on the last channel at most `times` times; after that,
  one message to the fallback target says the issue was never acknowledged.
- **Resolution** is `quiet`: no occurrence for that long. Acknowledgement never resolves.
- **A course may add code.** A course with a `select.mjs` receives `ctx.issue` (counts, sums,
  variants, state, acknowledgement, mute, outcomes) and returns the next stage or a wake made of the
  same terms, which Baton evaluates; Baton wakes the selector at most once a minute per episode.
  Waiting on a wake is not R-BTN-167's stalled wait. An alert course with no selector is fully
  checkable by Baton (§10.4); one with a selector is checked by its own tests (§12.1).

### 7.3 The standard alert courses

`baton repo init` writes four courses that share their legs and differ only in their `alert`
blocks:

| Course | For | Surface | Notify | Escalate | Resolve |
|---|---|---|---|---|---|
| `alert` | a ticket's work stops | 3 occurrences | 6 | after 2 h unacknowledged | quiet 24 h |
| `alert-infra` | transient failures | seen 2 h (gaps under 30 min), or 5× the day's hourly mean with at least 10 | seen 6 h (gaps under 30 min) | after 4 h | quiet 6 h |
| `alert-factory` | `main` red, every runner faulting, no runner, `alert.*` health | 1 | 1 | after 1 h | quiet 1 h |
| `report` | warnings | 10 | never | never | quiet 7 days |

Their legs are `notify`, `escalate` and `remind` (channel legs, §8). A surfaced episode is listed
under **Needs you** from Baton's record while it is open, with its counts and why it surfaced
(§10.6). Every leg is a script leg with no agent. A repository may add a leg with an agent (a
triage leg that reads the records and drafts a fix ticket) and pays for it.

### 7.4 Acknowledging and muting

- **Who.** An acknowledgement or a mute is a signed-in owner's act on the dashboard, or
  `baton alerts ack` / `baton alerts mute` under a key Baton's record marks `human: true`
  (R-BTN-194). A link in a message opens that page and does nothing by itself, so a mail scanner
  that follows links acknowledges nothing. A delegated or runner key can do neither.
- **Acknowledging** stops the episode's escalation and reminders. It ends, by default after
  24 hours, and lapses at once on `new_variant`, a regression, or a rate step of 5×.
- **Muting** stops an issue's sends; it is still counted, listed and stored. A mute requires an
  end: a time at most 30 days ahead, and optionally a count of at most 10,000. `alert.*` issues
  and issues bound to `alert-factory` cannot be muted.

### 7.5 Changes to the policy

Anyone who can push can change an alert course, a binding or a grouping rule, and so can make
alerting quieter. So:

- every change to the **effective policy** (any line `baton alerts show` prints) is announced,
  once, on both the old and the new policy's first channel, with the difference;
- a change that removes a channel, raises a threshold, lengthens an escalation, or binds issues
  to a course that does not notify is a **narrowing**. It is announced like any change. Requiring
  a human landing for one is on the [hardening list](hardening.md) (*Alert policy*), not built
  (the owner, 2026-12-05);
- the daily check (§10.4) runs on the new policy from its first day.

An issue ticket's file can quieten one episode (§5.4). For an open episode, a pushed change is a
narrowing when it gives the episode:

- a `course` with no `alert` block, or one that notifies later or on fewer channels;
- a `requires`, `depends_on` or `needs` that no runner or fact meets, including `tags` that post
  as a requirement (`OP` → `human-operator`, R-BTN-74's markdown source) no alert runner
  declares (§8);
- a later `not_before`;
- a withdrawal (`withdrawn`, `superseded`, `deferred`, or the store's word for one).

It is taken only when a human pushed it, and never on `alert-factory` (§5.4). Taken or not, it is
announced as above, once, naming the ticket, the change and its pusher (R-BTN-194's
`last_written_by`). An edit that ends the episode, once taken, resolves its issue (§5.4).

### 7.6 Failures of the alert path itself

Everything that fails inside the alert path has source `alert`, and is **never bound to an alert
course**: it goes to the fallback target (§10.2) and the Alerts screen. The source-`alert` issues
that are not failures (the canary, a storm and a policy change) are routed by §15's table, never by
the binding. That covers a failed or
malformed selection, a channel that fails (§8), an exhausted escalation, an episode not stored
(§5.4), a held issue ticket, a canary not delivered (§10.1), and every failure the Baton-created
tickets proposal reports (its §9) for any ticket on an alert course, episodes included (a failed
selection, R-BTN-167's stalled notice) or for a canary parent (`schedule-pending`, a failed
selection, carried-over starts). A canary parent's overdue and `missed` are not reported: the
canary's health age covers them (§10.1), so one outage is told once. And the synthetic issues in
§15's table. On issue tickets, the Baton-created tickets proposal's `baton.ticket-unwritten` (its
row 12, a file never written; §5.4 here), R-BTN-205's `baton.selection-failed` and R-BTN-122's
`baton.retries` are reported with source `alert`, never `core`, and never twice. Nothing in the alert path can report a failure through
itself.

## 8. Channels and delivery

- **A channel is a leg script** with the capability `channel:<name>` (R-BTN-121). The standard
  ones are `ntfy`, `email` (with `credential:SMTP_URL`) and `webhook`; a repository adds one as it
  adds any leg.
- **Channel legs and destinations are the alert runner's.** Channel legs run on an **alert
  runner**: a runner key whose grant declares only the alert courses, so alert legs never wait
  behind agent work for a slot (R-BTN-4), on a host that runs no agent and holds no notifier key,
  beside the team's channel credentials. The notifier sends Needs-you messages itself and runs no
  leg ([personal secrets](personal-secrets.md#the-parts)). Two delivery paths remain, the alert
  runner's channel legs and the notifier's messages; whether they become one is the owner's to
  decide. The alert runner's configuration holds, per
  channel, the real destination and a **test destination** on the same server and credential (it
  refuses to start when they differ in host). Credentials never reach Baton (R-BTN-144).
- **Retries.** Each channel leg declares `retry: {max_attempts: 3, backoff_s: 60, exhausted:
  "<next>"}`: the next channel in the list, and after the last, the fallback target. A channel leg
  never holds an issue ticket.
- **At least once, counted honestly.** A channel leg finishes when the channel accepted the message
  (an HTTP 2xx, SMTP 250) and records the channel's message id. Each message carries Baton's outcome
  id as an idempotency key where the channel has one. A leg retries only after a definite refusal;
  an attempt that may have been delivered (a timeout, a lease lost after the request) is recorded
  as `sent?` and counted against every budget (§9) as a send.
- **What a message says.** The issue's title from its fields, its counts, first and last seen, the
  term that sent it, the hosts and paths of its records, and a link to its page. **Never a record's
  text**: a message leaves the factory.

## 9. Bounds

All windows are rolling. Numbers are defaults; a course may set lower ones, and the owners'
settings set the ceilings shown.

### 9.1 What cannot multiply

- A recurrence counts on an atom; it writes no ticket, no git and no message.
- An episode passes each stage once and sends at most one message per stage (§7.2). Escalation and
  reminders are finite lists. A course's selector is woken at most once a minute per episode.
- New issues are capped per repository (§5.5), so a fingerprint that is too fine cannot open
  thousands of episodes.

### 9.2 Per destination, across the tenant

Every message is charged to its **destination** (a topic, an address, a URL), across every
repository and course that uses it:

| Budget | Default | Ceiling |
|---|---|---|
| ordinary messages | 20 an hour, 100 a day | 60, 500 |
| `alert-factory` messages, a separate reserve | 6 an hour | 12 |
| the digest, its own slot | 1 an hour | 1 |
| policy-change announcements (§7.5), a separate reserve | 6 a day | 12 |

A message past its budget is folded into the next **digest**, which names every issue it holds
whose first message it would have been, and summarises the rest ("14 more: …"). No message waits
past the next hourly digest.

### 9.3 Storms

When more than 10 issues open in a repository within 10 minutes, or more than 20 across the
tenant, Baton opens `alert.storm` (to the fallback target and the `alert-factory` channels) and
holds the `notify`, `escalate` and `remind` messages of every **ordinary** issue in it. While it
lasts:

- `alert-factory` issues are never held; they are only budgeted (§9.2);
- the storm sends at most one message an hour, naming the issues opened since its last;
- every issue is still counted, listed and surfaced; storing (§5.4) is held too;
- a storm older than 2 hours sends again to the fallback target.

It ends after 30 minutes with fewer than 2 new issues, with one summary message.

### 9.4 The fallback target and the watcher

The fallback target sends at most 1 message per 15 minutes and 12 per rolling day; past that, one
last "fallback exhausted" message, and the outside watcher's ping says so (§10.3).

### 9.5 Every decision is accounted for

Each time an episode reaches a stage that sends, Baton records exactly one **send outcome** (a
canary episode, one per channel, §10.1): `sent` (with
the message id), `sent?`, `digested`, `held-storm`, `held-budget`, `muted`, `acknowledged` or
`failed`, with the term behind it. An escalation that queues a person's leg (R-BTN-116) is sent
through the same channel legs, never through a delivery path that records nothing. The issue's
page shows every outcome. This is the first property the tests check (§12.1).

## 10. When alerting itself is broken

### 10.1 The canary

- Each bound alert course that notifies, in each repository, has a **canary parent**: a parent the
  arena's `.baton/baton.json` declares (the Baton-created tickets proposal,
  `spec/proposals/baton-born-tickets.md`, §5.1) whose selector gives its fire times, so Baton
  computes no schedule. `baton repo init` declares one for each standard course that notifies (all
  but `report`), named `canary-<course>`, with `"expect_every": "2h"`. A binding that names a notifying course with no canary
  parent keeps the last valid binding in force and opens a source-`alert` issue, as an invalid
  grouping file does (§6.1). A course that never notifies has no canary: it sends nothing to prove.
- **Hourly, fixed by Baton.** The interval is one hour. A canary parent's verdict whose fire times
  are not one hour apart is a failed selection (R-BTN-205), so a pushed selector cannot thin the
  canary or widen its health bound. Baton checks the spacing; the selector still computes the times.
- **A canary episode** starts at each fire time: a job of that parent (§5.4), on its course's
  `alert.canary` issue (§15), which is never resolved or muted. Its counts are a **synthetic
  timeline** held on the episode, never on the atom, ending at the episode's start, so it is in
  place at the first evaluation. Per term of the course's `notify` stage: for `count`, that many
  occurrences; for `in`, that many within the window; for `rate_vs`, the window's mean and the
  factor times it, at least `min`, in the last hour; for `seen_for`, occurrences spaced half
  `quiet_under` apart over the span; for `new_variant`, a new variant; for `regressed`, a resolved
  previous episode. It touches no atom, bucket, budget or storm. The course's own terms are
  evaluated over it, so the binding, the stage evaluation, a selector if the course has one, the
  channel leg, the alert runner and the channel's server are all exercised.
- It crosses `surface` and `notify` at once and sends `notify` on **each** of the course's channels,
  to each channel's test destination (§8), which shares the real destination's server and
  credential: one send outcome per channel (§9.5). It ends once every channel has one. It never
  surfaces to a person, escalates or reminds, and it ends within the delivery bound, so the parent's
  default `"overlap": "skip"` (that proposal, §5.1) never skips the next hour's fire.
- The canary is charged to its own budget (one an hour per course and channel), not to §9.2's, and
  is exempt from the storm hold and from §9.1's per-stage rule: it proves the path ordinary messages
  take without taking their budget.
- **Health is age.** For each course and channel: `proven` with the time of the last delivered
  canary, and `failing` when that is older than twice the hour plus the delivery bound
  (15 minutes), whatever was registered. A canary that is never started, because the alarm failed
  or no runner extended the fire list, is therefore failing too.
- The health is at the top of every dashboard screen, always: "alerting last proven 23 min ago".
  `failing` goes to the fallback target.

### 10.2 The fallback target

- The deployment configures one fallback target (an ntfy URL or a webhook) as a secret. Baton's
  host shell sends to it after the alarm's transaction commits, through one `Outbound` interface on
  both hosts (§13, decision 2). No runner, course, git or channel leg is involved.
- It is sent to only for: alert-path health `failing` (§10.1); no alert runner live for 30
  minutes in a repository with an alert binding; B-547's queue-health entry or `baton.fleet-faulting`
  open for 30 minutes; any source-`alert` issue (§7.6); a storm (§9.3); an unbound issue (§7.1);
  and an `alert-factory` episode at the end of its reminders.
- **Every send's result is health.** A failed send makes the fallback `failing` at once. It also
  sends a test message on configuration, on every deploy, and weekly.
- A deployment without a fallback target, or whose fallback target shares a host with any channel
  destination or the outside watcher, shows a standing warning on every screen: one outage there
  would silence all of them.

### 10.3 The outside watcher

Nothing inside Baton can report Baton down. Every 5 minutes Baton's host shell, through the same
`Outbound` interface, pings a deployment-configured URL (a healthchecks.io-style check, or a cron
job on another host) with the age of the oldest proof (§10.1) and `fallback: ok | failing |
exhausted`. The watcher alerts when the pings stop, or when they report an age past its bound or a
fallback not `ok`. The runbook names one watcher and how to set it up. A deployment without one
shows a standing warning.

### 10.4 The daily policy check

A canary proves one crossing per course. To prove the rest, Baton replays the **golden timelines**
(§12.1) through every alert course's effective policy each day: a single failure, a slow leak, a
burst that stops, a persistent failure, a regression, a storm, and 10,000 occurrences in a minute.
Each must produce the outcomes the course's own `expect` file states. A course with a selector
names the timelines its tests cover instead. A mismatch is a source-`alert` issue.

### 10.5 On the host

A runner that has reached neither Baton nor any of its channels for 15 minutes runs the host's
`BATON_LOCAL_ALERT_CMD`, if set, with the records directory and the latest record's path, at most
once an hour. At start the runner prints whether it is set. Its records hold everything either
way.

### 10.6 What a person sees without being told

The **Alerts** screen and Needs you show, always: the alert path's health and age per course and
channel, the fallback target's and the watcher's state, every open surfaced episode, grouping
suggestions (§6.3), and every standing warning (§10.2, §10.3, §4.3's non-durable hosts). Nothing
here depends on a message being sent.

## 11. Silent failure modes

Each row is a way the system could fail without anyone hearing of it, what detects it, who is
told, and the test that injects it (§12.1).

| # | Failure | Detected by | Told by | Test |
|---|---|---|---|---|
| 1 | Records cannot be written | the ring; `records.ok` | `alert.records-failing` | `alerts-records.test.ts` |
| 2 | A host with records is lost | unseen 24 h | `alert.records-lost` | `alerts-records.test.ts` |
| 3 | No runner reaches Baton | no heartbeat | B-547's queue-health entry, then the fallback | `alerts-fallback.test.ts` |
| 4 | One runner is unseen past its lease with work claimed | its lease | an `alert-infra` issue on the host | `alerts-runner.test.ts` |
| 5 | Baton is down | the watcher's missing pings | the outside watcher | `alerts-watcher.test.ts` |
| 6 | Baton's alarm stops starting canaries | proof age | the fallback; the watcher's age | `alerts-canary.test.ts` |
| 7 | A grouping too coarse hides a new error | `new_variant`; a suggestion | the course; the Alerts screen | `alerts-grouping.test.ts` |
| 8 | A grouping too fine floods | the issue cap; a suggestion | `alert.overflow`, the storm | `alerts-grouping.test.ts` |
| 9 | A correction regroups wrongly | the PR's before-and-after; the corpus; the check after it lands | review; the corpus test; one message | `alerts-grouping.test.ts` |
| 9a | A grouping rule goes stale, or the grouping file is invalid | no matches for 7 days; validation at sync | the daily digest; the fallback target | `alerts-grouping.test.ts` |
| 10 | A selector throws or never wakes | a failed selection; the canary | the fallback | `alerts-selector.test.ts` |
| 11 | No runner declares the alert courses, or a want waits 5 min | the canary; the want's age | the fallback | `alerts-delivery.test.ts` |
| 12 | A channel's credential expires | channel failures; the canary | the next channel, then the fallback | `alerts-channel.test.ts` |
| 13 | The real destination is wrong, or unread | the weekly attention check to the real destination (§12.4) | the dashboard, then the fallback | `alerts-attention.test.ts` |
| 14 | The canary passes but a real term is broken | the daily policy check (§10.4) | the fallback | `alerts-policy-check.test.ts` |
| 15 | A pushed change quietens alerting | the policy-change announcement (§7.5) | both policies' channels | `alerts-policy-change.test.ts` |
| 16 | An issue is muted or acknowledged and forgotten | their required ends and lapses | the course, at the end | `alerts-ack.test.ts` |
| 17 | An acknowledgement is forged by a link or a key | human key only; links do nothing | refused | `alerts-ack.test.ts` |
| 18 | A persistent low-rate failure resolves | a quiet span; a new episode on recurrence | `regressed` | `alerts-episodes.test.ts` |
| 19 | The fallback target is wrong or exhausted | every send's result; the weekly test | the watcher | `alerts-fallback.test.ts` |
| 20 | Baton throttles a flood | the throttle count | `alert.throttled` | `alerts-limits.test.ts` |
| 21 | A storm hides a factory failure | `alert-factory` is never held | its own channels | `alerts-storm.test.ts` |
| 22 | The issue store stays unreachable | not stored after 6 h | the fallback | `alerts-store.test.ts` |
| 23 | A report is malformed | its field becomes `invalid` | `alert.report-invalid` | `alerts-report.test.ts` |
| 24 | A host's queue overflows | the `dropped` count | the issue's count; the heartbeat | `alerts-queue.test.ts` |
| 25 | A backlog fakes a rise | `queued` reports leave rate terms | nothing is sent | `alerts-queue.test.ts` |
| 26 | An issue registers before a binding is known | `unbound` | the fallback | `alerts-binding.test.ts` |
| 27 | A budget holds a new issue | the digest names it | the next digest | `alerts-budget.test.ts` |
| 28 | Reports overload Baton during a factory-wide failure | runner aggregation; the circuit breaker; the front's budget; the separate ingest object | `alert.reporter-abusive`; claim latency unchanged | `alerts-load.test.ts` |
| 29 | A runner ignores `rate-limited` | the front's per-key budget | `alert.reporter-abusive` | `alerts-load.test.ts` |

## 12. Verification and monitoring

Most of this system runs only after something else has failed, so ordinary use never exercises it.
It is built test-first, every test runs on both hosts (R-BTN-55), and the live factory is exercised
on a schedule.

### 12.1 Tests

- **One fault-injection test per row of §11**, with Baton's clock set by `setClock`, fake channels
  that accept, refuse, time out after accepting, or hang, a records volume that can be made
  unwritable, and runners that can be stopped. Each asserts who was told, and within what time.
- **Properties**, over random timelines across several repositories and channels:
  - no destination exceeds any budget in any window, `sent?` included;
  - every stage reached has exactly one send outcome, a canary's `notify` one per channel (§9.5);
  - nothing is sent for an acknowledged or muted episode unless an acknowledgement lapsed;
  - injected timeouts produce no more physical sends than the budget counts;
  - no recurrence registers a second episode while one is open;
  - a split, a merge and their undo leave every atom's count unchanged, send nothing for counts
    before them, and lose no stage an issue had reached;
  - an issue ticket stays live across a board post that lacks it;
  - after any pushed edit to an episode's file, no issue is open without an open episode or one
    waiting on a cap (§5.5); no edit to an `alert-factory` episode's file, and no quietening edit
    without `human: true`, changes an episode's stages;
  - a canary and a real issue on the same course run the same `notify` leg, with the same inputs
    but the destination.
- **Grouping**: for any history of rules, the sum of issues' counts equals the sum of atoms', and
  replaying the history from the atoms gives the same issues; overrides end as stated (§6.1).
- **The grouping corpus** (§6.4), by `baton course test --grouping`: every labelled pair groups
  as labelled; a change to the normaliser or the base fingerprint that regroups any of it fails
  until the corpus or the change is fixed.
- **Golden timelines** (§10.4), with each standard course's `expect` file.
- **Load** (`alerts-load.test.ts` and `npm run test:load`): fifty runners in a failure storm, each
  failing ten thousand times a minute while Baton answers 5xx for part of it. Claims' and heartbeats'
  p99 latency stays within the envelope's (R-BTN-87); report requests stay within the runners'
  budgets; one runner that ignores `rate-limited` is refused at the front and named; each batch
  stays within its work budget.

### 12.2 Monitoring

The Alerts screen (§10.6) also shows: occurrences a minute, open issues and episodes, outcomes by
kind over 24 hours, and per runner its records health, durability, queue depth and dropped counts.

### 12.3 The workflow: who is told, and when

It must be obvious, and it may be done by an agent.

1. **See it.** `baton alerts show` (and the Alerts screen) prints the effective policy: for each
   kind of issue, its course, each stage's terms, the channels in order, their destinations as the
   alert runner reports them, the budgets, and the file and line that set each.
2. **Change it.** The policy is the `alert` block (§7.2). For example, to be emailed after 3 forge
   failures in an hour: add `{"key_prefix": "forge", "course": "alert-forge"}` to the binding, and
   copy `alert` to `alert-forge` with `"channels": ["email"]` and `"notify": {"any": [{"in": "1h",
   "count": 3}]}`, and declare its canary parent in `baton.json` (§10.1).
3. **Try it.** `baton alerts simulate` replays the golden timelines, or the last 30 days of a real
   issue (at its buckets' granularity), through the working tree's policy, and prints what would
   be sent, when and why, beside what was sent.
4. **Test a channel.** `baton alerts test <channel>` sends one message through the real path to
   the test destination and prints the channel's receipt.
5. **Ship it.** A PR; its body carries the simulator's before-and-after (the `alert` courses' check
   adds it). After merge the announcement (§7.5) and the next canary prove it.

**Or ask for it in a sentence:** `baton ticket request "email me after 3 forge failures in an
hour" --course create-pr`. The agent does steps 2 to 5, and review reads the before-and-after.

A new channel is a leg script and two lines of the alert runner's configuration (its real and
test destinations); the runbook shows the `ntfy` channel as the worked example.

### 12.4 Attention and drills

- **Attention.** Once a week, for each channel, Baton sends one message to the **real** destination
  asking a person to acknowledge it on the dashboard (§7.4). Baton can prove acceptance, not
  attention: an unacknowledged week shows a standing warning, and two go to the fallback target.
- **Drills.** `baton alerts drill <kind>`, an owner's act under a human key, injects a marked failure
  in a live factory: a channel refusing, the alert runner stopped, a records volume full, the
  fallback target unreachable. It expects the response of its §11 row within its time and reports
  pass or fail; every message it causes is marked as a drill. The runbook schedules one a month,
  rotating the kinds; each result is an entry in `docs/lessons.mdx`.

## 13. Decisions

The owner accepted all eight as recommended on 2026-12-04. What decision 1 says of the file follows
the Baton-created tickets proposal's decisions 8 and 10 as decided:

- the file's fields sync;
- a withdrawal pushed into it closes the ticket;
- on `alert-factory`, an edit that would quieten an episode is not taken;
- on any other episode, it is taken only when a human pushed it;
- an edit that ends an episode resolves its issue as `withdrawn`.

The last three are the owner's of 2026-12-05. The list of what counts as a narrowing (§7.5) follows
from them, and is open to review.

1. **Issue tickets are Baton's for their whole life** (§5.4): registered by Baton, never created
   or dropped by the sync, closed by it only on a withdrawal pushed into its file (the Baton-created
   tickets proposal's decision 10), written to the issue store after and never moved by it. This
   changes "every ticket and its body live in the ticket source"
   ([architecture](../../docs/context/architecture.mdx), *The ledger and the cache*). It is one
   case of the Baton-created tickets proposal's decision 1 (#610): episodes are Baton-created tickets
   with no parent, canary episodes are jobs of a canary parent (§10.1), and the ingest object
   (§5.6) also counts that proposal's trigger requests. An issue ticket's file syncs its fields
   like any other ticket's (that proposal's decision 8, §5.4 here). Episodes and jobs are capped
   apart (§5.5).
2. **Baton sends two things itself** (§10.2, §10.3): the fallback message and the watcher's ping,
   from the host shell after the alarm commits, through one `Outbound` interface on both hosts.
   Today its only outbound act is a workflow dispatch.
3. **A new writer**: occurrence reports from runner keys and core (§5.1).
4. **Grouping is Baton's**, from fields the reporter sends and rules in git (§5.2, §6).
5. **Alert policy is data Baton evaluates** (§7.2), an addition to the course file.
6. **The numbers**: the defaults in §4, §5.5, §7.3, §9 and §10, and the ceilings in §9.2, as
   starting values, revisited after B-472's load test.
7. **Scope**: issues per repository; storms and destination budgets across the tenant.
8. **A second object per tenant** (§5.6): the ingest object serves occurrence reports, and the
   Baton-created tickets proposal's trigger requests, apart from claims, so ingest cannot delay a
   lease. Today one Durable Object serves a tenant (R-BTN-87), which this amends.

## 14. Order of building

No `notify`, `escalate`, `remind` or channel leg ships before §9's bounds, §9.5's outcomes, the
fallback target, and §12.1's tests for them.

1. **Records and issues** (B-472): §4, §5 except §5.4's episodes and §5.5's open caps and reserve,
   which only hold episodes (§5.6's protections included, from the start), and the
   Alerts screen's issue list, variants and records health. The runner writes records; Baton
   groups and counts. The ingest object is the one the Baton-created tickets proposal's step 1 also
   builds: whichever lands second reuses it and adds its own counts.
2. **Grouping feedback**: §6. Before any channel: a grouping that cannot be corrected would make
   every later notification noisy or blind.
3. **The fallback target and the outside watcher** (§10.2, §10.3), covering B-547's queue-health entry,
   `baton.fleet-faulting` and the records alerts before any course exists.
4. **Alert courses without channels**: the binding, the `alert` block, episodes, surfacing,
   acknowledging and muting, the simulator, the golden timelines and the daily check. Depends on
   Baton-created tickets (the Baton-created tickets proposal's step 1), since episodes are
   Baton-created.
5. **Channels and the bounds**: §8, §9 and the canary (§10.1). The canary depends on schedules (that
   proposal's step 2).
6. **The workflow and drills**: §12.3's commands, the request path and §12.4.

## 15. Synthetic issues and what this replaces

| Issue | Source | Key | Routed to |
|---|---|---|---|
| `alert.canary` | `alert` | `canary:<course>` | its course, to test destinations (§10.1) |
| `alert.records-failing`, `alert.records-lost` | `alert` | `records:failing`, `records:lost` | the fallback target |
| `alert.report-invalid` | `alert` | `report:invalid` | the fallback target |
| `alert.throttled`, `alert.overflow` | `alert` | `limits:throttled`, `limits:overflow` | the fallback target |
| `baton.ticket-unwritten` on an issue ticket | `alert` | `store:late` | the fallback target |
| `alert.storm` | `alert` | `storm` | the fallback target and the `alert-factory` channels |
| `alert.policy` (a policy change, §7.5) | `alert` | `policy:changed` | the old and new policy's first channels |
| B-547's queue-health entry, `baton.fleet-faulting`, `baton.runner-faulting`, `baton.sync-late` | `core` | `fleet:<sub>`, `sync:late` | by the binding (`alert-factory` by default) |

The `baton.*` conditions stay conditions; each is also reported as a `core` occurrence, so it can
reach a channel. This replaces the Needs-you `urgency` drafted on 2026-12-03 (#604) and
`baton.recurring`, and, when step 5 is built, the legacy notice path (B-67); the courier is removed
(B-563).
