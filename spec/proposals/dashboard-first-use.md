---
title: "Proposal: a dashboard and CLI with one public vocabulary"
description: "Show what happened, what happens next and who can act. Specify command spellings, evidence, counts, navigation and accessible controls."
---
**Status:** proposed; tickets: [B-719](../../tickets/B-719.mdx), [B-720](../../tickets/B-720.mdx), [B-721](../../tickets/B-721.mdx), [B-722](../../tickets/B-722.mdx), [B-723](../../tickets/B-723.mdx), [B-724](../../tickets/B-724.mdx), [B-725](../../tickets/B-725.mdx), [B-726](../../tickets/B-726.mdx), [B-727](../../tickets/B-727.mdx), [B-728](../../tickets/B-728.mdx), [B-729](../../tickets/B-729.mdx), [B-730](../../tickets/B-730.mdx), [B-731](../../tickets/B-731.mdx), [B-732](../../tickets/B-732.mdx), [B-733](../../tickets/B-733.mdx).

The [dashboard information architecture](../../docs/context/ux.mdx) describes where each
task belongs and how to explain a decision. The [walkthrough](../../docs/review/dashboard-first-use-2026-12-27.mdx) found that someone
familiar with CI could mistake a routine handoff for a failure and an administrator override
for the next required step. The first screenful of a ticket should let that person decide
whether to wait, investigate or act. The same words must work at a terminal.

## 1. Public vocabulary

The public names below apply together to the dashboard, accessible names, CLI grammar,
help, examples, errors, prompts and human-readable summaries. The right column names
existing implementation concepts; [the core vocabulary](../../docs/context/vocabulary.mdx)
continues to define them. This is a presentation and CLI contract. Internal identifiers,
action IDs, route segments, storage, environment variables, configuration keys, event
codes, JSON, tab-separated output and machine protocols keep their present meanings and
spellings. Preserve user data verbatim, including an actual workflow or step named `leg`.

| Public term | CLI input in the affected grammar positions | Implementation and meaning |
|---|---|---|
| Workflow | `workflow show`, `workflow test`, `--workflow`, `--workflow-commit`, `--follow-workflow-branch` | `course`, `course.json`, `course_id`, `--course` and related flags. A versioned process. |
| Stage | `--stage`, `--eject stages` | `station`, `--station`, `--eject stations`. Where a ticket stands between steps. |
| Step | `step log`, `step replay`, `step stop`, the remaining `leg` verbs, `--step`, `--steps`, `--max-steps` | `leg`, `next_leg`, `--leg`, `--legs`, `--max-legs`. A transition, including a check that returns to the same stage. |
| Step run | `step runs` where supported; `--run` and `--run-id` retain their meanings | One execution of a step. Keep retries, run number and attempt budget distinct. |
| Assignment | `admin assignment confirm`, `release`, `reclaim`, `fence-clear`; `--max-assignments` | `claim`, `claim_id`, `admin claim …`, `reap`, `--max-claims`. One lease can span several steps. |
| Assigned runner / assigned person | `ticket hold ID --stop-assigned-runner`, `--release-assigned-runners` for runner-specific options | A `holder` can be a runner or a person's session. `--stop-holder` and `--release-holders` address runner work. A person has no runner to stop. |
| High priority | `ticket high-priority ID` and `--clear` | `ticket expedite`, `expedite`. Change the override; an inherited priority may remain. |
| Request status / Finish and exit | `runner request-status ID`, `runner finish-and-exit ID` | `runner status`, `runner wind-down`. A message to the runner. |
| Overview | `overview show REPO` | `board REPO`, the `repo.board` read of ready tickets and holders. |
| Inbox | `inbox list REPO` | Use the existing `repo.needs-you` read. `decision list` reads a different set and retains its own contract while supported. |

The Overview migration belongs to the scoped reads ticket alone. This proposal replaces
only the `repo board` destination in [B-157](../../tickets/B-157.mdx); its remaining
tree work stands. At promotion reconcile [§12.1](../BATON_SPEC/12-security.md#sec-12-1)
and §11.3 together and record that disposition on B-157. Retire whichever spelling is
then active. Keep `workflow test --board FILE`: this is the [§4.4 board post](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-4)
with `tickets` and `stations`, a different concept. Test replay of a nonempty path and
reject an Overview response as input instead of silently replaying zero tickets.

Use the grammar in force when building. The new Inbox command reads the caller's open
entries including posted decisions, conditions and questions, with diagnostics separate.
Never route this through a courier, send notifications or claim anything. CLI permissions
can differ from browser permissions. Test equal coverage for equivalent scope and evidence,
including a posted decision without a condition. Other rows change only the corresponding
supported positions; they don't introduce a missing operation. Include compound flags, generated
examples, templates and command trees in the inventory. Distinguish the noun *assignment*
from the verb *claim* (take an assignment); `--claimable` still tests whether work can be
claimed. GitHub Actions workflows and their flags keep their own meaning. Do not translate
an arbitrary option ID such as `park`, a capability, a path, a literal argument following
`--`, a JSON key, a branch, or text in a ticket. Show the real ID beside a human label
when it is needed as input.

Explain retained terms in context. A **condition** (`--condition ID`) is a recorded
issue or notice. Each **resolution option** (`restart`) keeps its exact argument:
for example, `park` followed by what it pauses. **Assignment expiry** is the renewable
lease deadline. **Priority** includes the scheduling rank and any inherited urgency;
**minimum steps to an end** explains `to_end`, the shortest possible path across all
outcomes. A branch or loop can take longer. These descriptions go in the vocabulary lookup.
Where a value is a user-defined name or protocol code, put the exact input alongside
the explanation. Do not introduce a second command spelling for the same option.

Include **hold** (a pause that prevents a ticket being offered to runners) and **backoff**
(a delay before another attempt) in the shared definitions. Explain the effect of a
resolution option in the context of its condition. A lookup for `retry` alone cannot
tell a reader which effect applies. Use the same definition control for optional help
by touch, keyboard and pointer.

**Parity gate.** Maintain one reviewed table of public concepts in shared source. Give each
an implementation reference, display term, one-sentence meaning and the applicable
command/flag/value positions or an explicit display-only reason. Reference the existing
command metadata; keep one dispatcher and one authorization path. Generate or check the
mapping in the spec and core vocabulary against this table. Put a short mapping comment
at each non-obvious presentation or parsing boundary, for example “Public step = leg;
next_leg is queued, claim.leg is running”. No requirement to rename locals or rewrite
historical documents. Update current examples, comments describing the user contract and
the owning specification text in the implementing change.

For **every** new UI term with a corresponding input, a test must exercise that spelling
through the shipped CLI parser, including applicable flag names and enumerated values.
Help alone is insufficient. Support `baton vocabulary show <term>` for concepts without
input positions too: accept the displayed singular, plural and multiword label (quoted,
case-insensitive) and the implementation name; show meaning, mapping and available syntax.
Lookup reads local metadata only; it grants no access. Normal help still respects action
discovery. Treat a future rename as incomplete until dashboard, CLI and mapping tests agree.

**Migration.** Follow [§11.3](../BATON_SPEC/11-people.md#sec-11-3) and the
[CLI decision](../BATON_SPEC/91-decisions.md): one canonical spelling per operation.
Prepare the table and tests first. Cut each related group over together with the corresponding
CLI capability, including help, completions where shipped, scripts, generated launchers,
operator version checks and caller fixtures. Old syntax exits nonzero with the replacement
before dispatch. Keep sensitive arguments out of diagnostics. Never globally substitute argv
or run an old command under a different meaning. Retain the release guard, client version
policy, signed requests, prompts, output schemas and exit behavior of each migrated operation.
Inventory pinned consumers and document upgrade and rollback before activation. A deployment
with incompatible callers keeps its matching UI/CLI pair until upgraded. No change to
the separate arena migration (B-358), registry project (B-422) or policy on aliases.

## 2. Ticket summary and history

Take the primary state and secondary reasons from [§11.4](../BATON_SPEC/11-people.md#sec-11-4).
Show a sentence using those facts, the assigned actor and current step if running, last
recorded stage, next queued step if known, who can clear each impediment and the relevant
permitted control or link. Keep the precise values available. Do not derive a different
state from the latest event or a stage name.

| Example input | First information to show |
|---|---|
| IR-300, `unconfirmed`, `fixed`, latest `run-tests` finished, `review` next | “The runner reported finishing run-tests. Waiting for a sync to confirm the report. Next step: review.” Link to Sync. Explain any separate block. |
| Same ticket, `ready`, ready position 8 | “Ready for review · #8 in the repository queue.” No completion override. |
| Running `implement`, next field also `implement` | “Running implement · runner #123 · 55 min.” Avoid predicting a second run. |
| Waiting for a person, held or blocked | Show whose input, hold reason or required dependency and its target. Keep simultaneous causes visible. |
| Backoff, sync wait or no selection | Show known retry time, missing observation or absence of a queued step. Never invent an ETA. |
| Closed or missing data | State the recorded outcome and time, or identify what couldn't be loaded. Never treat missing data as success. |

Separate a reported end from verified evidence ([§9.6](../BATON_SPEC/09-claims.md#sec-9-6)).
`suspended:fixed` can be a handoff. Never infer test success, a merge, an owner decision
or a unique route from it. Use the workflow's label where supplied, with the exact ID.
Show queue position only from a matching scoped order; otherwise link to that queue.

Put the validated source link and any already authorized structured evidence links by
the title. Explain unavailable source or evidence. No ticket body or PR list ingestion,
URL mining from messages, new forge calls or reliance on GitHub. Give distinct labels to
the current session link, ticket source, evidence and logs. A missing session is neutral.
Group adjacent repeated events by step, outcome and cause, showing times and count; retain
individual events, actors, failures, last messages when recorded, exact timestamps, run
IDs, durations and details. Don't collapse intervening decisions. Use “Ended at” and
“Outcome”. Put raw data and CLI help behind named disclosures.

## 3. Actions and Inbox

**Actions.** Put effects before activation, readable without hover. Keep common actions
near the relevant reason. Show the current local priority and any inherited source;
offer one explicit set or clear action. Separate Hold (pause future work) from the
optional request to stop the current step, shown only for an active runner assignment.
For a person's session show the assigned person where visible, omit runner controls and
offer a release request only when authorized for that session assignment (`to_claim_id`
and ticket ID). Never invent a runner ID or fall back from one target kind to the other.
Test both kinds, unknown identity and reassignment between kinds before submit. Describe
Stop as a request, Finish and exit as draining, and Reclaim as an exceptional administrator
operation. Explain what happens to the lease, fencing and eligibility; never promise a
process has stopped. Group exceptional actions separately. For an unconfirmed end, show
the pending evidence and default wait path. Confirm accepts the recorded end without
waiting for sync evidence. Release discards that completion as a basis for moving on
and allows work to be offered again, subject to eligibility. Neither overrides other holds.
Name the exact ticket, assignment and effect before any destructive confirmation.

Preserve registry controls, role and target checks, additional proof, confirmation codes
and refusal behavior. On refresh keep unrelated edits and keyboard focus; if the target,
authorization, options or action scope change, invalidate the old preview and require
review again. Cancelling sends nothing. Explain a stale refusal and refresh; never retry a
write silently. Where the server only accepts a ticket-scoped request, describe the
target as the holder at processing time. Never promise that a browser preview locks it
to the runner on screen. Keep assignment-specific overrides bound to the exact ID.

**Resolution options (B-726).** In the Inbox and on a direct link to a condition, keep
each action, its visible explanation and its exact option ID in one group. Put the button
beside its explanation or immediately below it on narrow screens. Associate the explanation
with the button for screen readers. A list of descriptions followed by a separate list of
buttons makes readers match the two by position. Give each button an outcome and identify
its ticket when several are in view. Keep the existing authorization and confirmation rules.

**Worked example: condition 2621 on B-720.** The page showed “Retries exhausted” above
`non-retryable:blocked`, followed by “Apply retry” and “Apply park”. The same condition
type covers two different causes ([R-BTN-122](../BATON_SPEC/07-conditions.md#sec-7-4)).
Use the recorded reason for the heading. Reserve “Retries exhausted” for an actual attempt
limit. With the observed fields, a reader arriving directly could see:

> **B-720 is paused — the runner reported a blocker**
>
> Baton stopped retrying automatically. Leaving this page keeps the decision open and
> B-720 paused. Next queued step: `run-tests`. **13 tickets are waiting on B-720.**
>
> Open for 9 hours · Normal urgency · You can answer here.
> No further failure details available here.
>
> **View ticket history** · **View waiting tickets**
>
> **What would you like to do?**
>
> **Allow another attempt** (`retry`) — Close this decision, remove the pause, reset the
> failed-attempt count and clear any retry delay. A runner can take B-720 again once
> its other requirements are met.
>
> **Keep paused** (`park`) — Close this decision and leave B-720 paused. You can lift
> the pause later from the ticket page.

Before the choices, show the recorded failure detail and last message when the authorized
data ties them to this failure. If only the classification is known, say “No further
failure details available here” and link to the ticket history. The queued step need
not be the failed step. Keep the condition ID, type, raw reason and timestamps available
under **Technical details**. Never infer that the blocker is fixed or highlight a
recommended choice from the waiting count. When another automatic attempt is scheduled,
show that fact instead of reusing this example's waiting text.

Use the effects for the actual condition ([R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3)).
For a stalled selection, label `retry` **Restart the waiting period** and explain that it
resets the clock. Preserve the supplied text for unfamiliar options. A session without
permission still needs to know who can act, where known.

**Counts.** Keep the existing aggregate `needs_you` as **Inbox · N open** across cards,
navigation and strip. It links to the full open set. Compute **You can act here** only
where the complete caller-specific read, controls and link policy are available. Use the
same classification as the rendered entries, including posted decisions, conditions and
person questions. The other filters are **Action elsewhere**, **Information** and
**Permission unknown**. Keep closed history separate, diagnostics outside the tally, and
unknowns visible. Don't turn a partial result into an exact count or fetch each repository
to personalize the landing page. In the walkthrough fixture, 45 open and 22 actionable
must lead to those respective sets.

Show cause, urgency, age, audience, number of waiting tickets and the effects of permitted
choices before expanded diagnostics. Give known kinds readable explanations and retain
the prefix filter alongside a type chooser. Show the real option token and its effect
for this condition: `retry` on a stall resets its clock; elsewhere it may clear backoff.
Explain why an automatic retry stopped when a manual option remains. Preserve grouping,
severity order, deep links, filter state and the unfiltered batch restriction in §11.4.
Never widen a filtered selection. Preserve preview, confirmation and per-ticket failures.

For waiting-ticket impact see [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3)
and [§11.4](../BATON_SPEC/11-people.md#sec-11-4).

## 4. Finding and understanding work

**Shell and start.** Retain [the screen registry](../../src/core/screens.ts), authorized
deep links and the [UX tasks](../../docs/context/ux.mdx). Keep Overview, Inbox, Tickets,
Workflows and Runners prominent. Group Queue health and Sync under Monitoring, with
context links from queue and freshness. Separate repository Settings from system
Administration. Include reachable “How Baton works” help with the public vocabulary,
a ticket example and exact CLI forms. Keep the scope picker, global ticket jump and
local title filter distinct. Label counts in consistent order. Make hidden navigation
discoverable, reveal the active destination and preserve direct-entry refusal behavior.
On a new page start at its heading; honor anchors after asynchronous load, restore browser
history position, and avoid moving focus or scroll on polling and same-page filtering.

When a repository has no tickets, show what is known about the last sync, workflow,
eligible runners, ticket source and first recorded execution. Provide a next step and
responsible role for each gap. Link to available source instructions. No assumption of a
local ticket writer, or proof of setup from an online runner alone. Distinguish loading,
error, no access, no matches, idle with history and a genuinely empty repository.

**Overview and Tickets.** Lead with decisions and shared delays, then running work and
what can start. Keep ordinary dependency waits distinct from incidents. Explain Blocked's
membership and label the rolling window “Closed in last 24 hours”. Separate “Priority”
(including inherited source and own rank), “Queue #” or “Runner offer #” (advisory),
“Stage → next step” and “Requires”. Explain the selected runner, window and missing
position; sorting details including `to_end` go under “How ordering works”. Explain
requirements in context without interpreting arbitrary capability strings. Keep counts,
filters, paging, session links and the actual server order. On Queue health lead with
the affected ticket, step, age and known current reason. Label historical observations
as past samples, with IDs and breakdowns under details. Explain failed soak checks,
units and coverage gaps before technical counters.

**Runners.** Use a consistent server-issued runner number plus a short label in lists,
pickers, prompts, timelines and detail. Preserve full ID, host and session on expansion;
never target a write using a label or truncated UUID. Distinguish online, granted,
eligible, active, idle and historical counts. Show elapsed run time separately from
renewable assignment expiry and any hard deadline. No completion gauge for time left.
Differentiate silence, missing telemetry and a reported fault. Format past observations
relative to server time; handle skew without negative ages or “last seen in …”. Retain
real future deadlines. Give timeline segments equivalent labeled rows, outcomes, times,
durations, log availability and target-specific detail controls.

**Workflows.** Explain purpose, version, start and all possible ends, queue depth,
ready subset, stalled work, thresholds and what resumes intake. Link directly to the
highest-priority visible entry when known. Separate path, performance and configuration.
Show a compact path only when supported by the graph; otherwise start with a textual
stage/step list including alternatives. Preserve the full graph, focus selection, checks,
loops, rework, outside transitions and off-graph data. Keep legend and scroll controls
beside the graph. Every truncated name is recoverable by keyboard. Charts have textual
figures, units, window, denominators, missing samples and partial-hour indications.

## 5. Monitoring and settings

Keep the entity names where they match CLI nouns; add purpose and scope beside them.
Group related links without combining read permissions. Lead with effective values and
their consequences; keep exact keys, commands, technical references and raw payloads
available on demand. Retain existing read-only restrictions.

| Pages | Required distinction |
|---|---|
| Sync and repository cards | Who assigns work; accepted source update vs outstanding request, delay and dispatch error. Label what Resync requests. Explain held history, unknown discrepancies, observed vs recommended vs supported CLI versions. A recommendation alone doesn't imply a downgrade. |
| Access, Policy, Rules | Actor, scope and permissions before fingerprints; required floors vs optional guarantees and consequences; operational defaults, units, restrictions and dependency consents. “Unset” must not invent a default. |
| Attestations | What was reported, by whom, about what and until when. Offer known types plus exact input, preserve unfamiliar types and show raw values safely. |
| Registry, Instances, Resources, Capacities | Active vs retired scope; distinguish a service from its instances and health reports. Use an example of a shared concurrency limit, separate from a runner limit or system target. |
| Instance settings, State, Sessions | Global vs resource settings; distinguish dashboard sign-ins from runner and step sessions. Explain frozen and sealed states. Show measured value, denominator, window, enforcement and actual percentage above 100%, including a textual overage when the bar is full. Handle missing or zero denominators without division. |

## 6. Verification and delivery

| Work | Builders in dependency order within each row |
|---|---|
| Waiting-ticket impact | B-719 |
| Public terms, workflow grammar, operator grammar, Overview and Inbox reads | B-720 → B-721 → B-722 → B-723 |
| Ticket evidence and interventions | B-724 → B-725 |
| Inbox, navigation and queue views | B-726 → B-727 → B-728 |
| Runners and workflow paths | B-729 and B-730 |
| Sync, governance and system settings | B-731, B-732 and B-733 |

Start with B-719 and B-720 independently. The ticket files record dependencies across rows.

Use deterministic local fixtures and the real CLI and dashboard. Apply these checks to each
affected slice, in addition to the examples above:

- Keyboard-only operation, visible focus, labeled controls, accessible names for repeated
  actions, equivalent text for graphics, no essential hover or color cue. Check light and
  dark themes, 4.5:1 normal text contrast, 3:1 large text and meaningful controls, and
  WCAG 2.2 AA target size or spacing. Test 375 px, 1191 × 733 and reflow at 320 CSS px.
  Keep horizontal movement local to genuinely two-dimensional data with an accessible alternative.
- Exercise restricted sessions, expired actions, hostile labels, unsafe links, partial and
  missing data, changed polls and old payloads. Keep text-only rendering, terminal escaping,
  host checks, scoped caches and polling budgets. No new authority or stored ticket content.
- For B-726, reproduce the B-720 example locally on both Inbox and condition detail.
  Compare a reported blocker, exhausted attempts and a stalled selection. Check the effect
  associated with each focused button and its submitted ID even when option order changes.
  At phone width, verify that each explanation stays with its control and that a reader
  can distinguish waiting, retrying and parking without opening help. Include a missing
  failure message and a session that can only read.
- Give each behavior a scenario under [§15](../BATON_SPEC/15-verification.md#sec-15).
  Check existing coverage before adding IDs. Promote each implemented part to its owning
  section, update related command tables, examples and comments, point the
  [UX guide](../../docs/context/ux.mdx) to the promoted material, check citations, remove
  the promoted text and leave the walkthrough as historical evidence.

Test a pinned CLI from the preceding version with old arguments and its own fixtures,
and the new package with both spellings. New grammar has one dispatch path. An obsolete
invocation cannot send a request, read a signing key or mutate a checkout. Test repeated
flags, mixed spellings, misplaced flags, similarly named literal operands and a denied
write. Check the packed operator surface as well as local source. Preserve existing
caller restrictions on git checkouts. Any raised minimum version follows R-BTN-197,
including notice; no filing here authorizes publishing, a deployment or changing that floor.
Record external consumer prerequisites separately from the local acceptance tests.

Roll out in this order: establish the shared vocabulary and check; migrate workflow,
stage and step together; migrate assignment and operator commands; migrate Overview and
add Inbox. Switch each public label across its consumers with its CLI support. Until
then, use the existing term with a plain explanation. Independent improvements to counts,
navigation, ordering or layout must consume the active labels. Keep the table in the
owning specification once promoted so later tickets can refer to it after this page retires.

Build on B-654 through B-661. Preserve their responsive layout, linkable filters, existing
summary reads and recovery paths. B-544 and B-546 own changes to resolution and state
semantics; consume the supported contract at implementation time. B-665 through B-672
own changes to dependency analysis. This work displays that analysis. No change here
requires rewriting the graph engine, the scheduler, the identity model or the ticket source.
