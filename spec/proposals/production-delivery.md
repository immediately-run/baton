---
title: "Proposal — a course for production delivery"
description: "Call create-pr, follow the resulting revision into production and check its health before closing delivery. Evaluate longer-term outcomes separately."
---

# A course for production delivery

**Status:** scheduled — [B-761](../../tickets/B-761.mdx), [B-762](../../tickets/B-762.mdx), [B-763](../../tickets/B-763.mdx), [B-764](../../tickets/B-764.mdx), [B-765](../../tickets/B-765.mdx), [B-766](../../tickets/B-766.mdx), [B-767](../../tickets/B-767.mdx), [B-768](../../tickets/B-768.mdx), [B-769](../../tickets/B-769.mdx)

The [product direction](../../docs/context/product.mdx#where-a-course-ends) is settled:
keep `create-pr` focused and compose it into a larger course for production work.
Give the called course a child ticket and let the parent stay on its own course.
The mechanics below are proposed. No shipped course, default, permission or
closure rule changes here.

## One ticket for each course invocation

Keep each ticket on its own course throughout a call. When a delivery needs a
repository change, create a child on `create-pr`. The child owns its branch, PR,
review rounds and merge result. The delivery ticket owns the production outcome.
A failed deployment leaves the merged child's history intact.

The same delivery course can itself be called. For example:

```text
Release ticket
  ├─ Delivery ticket for checkout
  │    └─ create-pr ticket for the checkout fix
  └─ Delivery ticket for search
       └─ create-pr ticket for the search fix
```

Each delivery ticket is a child in one call and a parent in another. The release
waits for the delivery outcomes. If both PRs merge but search rolls back, only
checkout has a verified deployment. The release can make that distinction without
knowing how either delivery used `create-pr`. Both `delivery` and `create-pr`
use the same definitions here as when started directly.
See [how calls compose](conditions.md#sec-3).

For a team that starts checkout delivery directly, the tickets might look like this:

| Ticket | Work | Example outcome |
|---|---|---|
| D-40 | Deliver the checkout fix | The intended revision reaches production, the failing journey works and the bounded health checks pass. |
| D-41, child of D-40 | Implement the change on `create-pr` | The PR merges. D-40 still needs evidence of the revision to deploy. |
| D-42, linked evaluation | Measure checkout completion over the next month | The team evaluates the result against the baseline. This can finish after D-40, even if the hypothesis proves false. |

Use ordinary legs within D-40 for steps that share its lifecycle. A separate course
is worth calling when the work has an independent result, can be retried separately
or already has a course the team trusts. A deployment retry of the same artifact
stays on D-40. A code correction requiring a new PR gets another child. Reuse an
existing child when retrying the same filing after an interrupted response.

With separate tickets, two independent changes can proceed in parallel while the
parent retains its position. [R-BTN-86](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-6)
gives each ticket one position and at most one holder at a time. This design concerns
composition only. It imposes no new restriction on course upgrades, adoption or
corrections to a ticket's course.

## Which tickets appear in the tracker

The top-level ticket remains the requester's record in the ticketing system. Each child
needs a Baton identity, but the team may need a different policy for publishing
it to the ticket source. For the same example:

| Source | What the requester sees | What Baton coordinates |
|---|---|---|
| Dibber, with child files | The delivery ticket and an editable `create-pr` child file naming its parent. | Both tickets, with separate claims, histories and end stations. |
| Linear, with internal children | One high-level delivery issue. No Linear subissue is required for each PR. | The imported parent and a Baton-only `create-pr` child linked to it. |

These are choices for a deployment. The tracker brand alone should never select
one. In both cases the PR belongs to the child. Merging it leaves the parent open
for deployment and verification. A sync that lists only the Linear parent must
leave its internal child alone. If a team later publishes that child, match it by
its existing identity so the next sync updates the same ticket.

**How this would work.** Today's spawning rule requires the source record first.
The [call proposal](conditions.md#sec-3) describes that path.
[Baton-created tickets §4.5](baton-born-tickets.md#sec-4-5) proposes the internal
path, including how to retry the same invocation, approve the child and read a
stable version of the work. Neither path permits a failed source write to change
the publication policy.

Keeping a child inside Baton changes where its ticket lives. Its branch, commits,
PR and checks remain on the forge. The parent still needs independently verifiable
evidence of what merged. A report from the runner alone cannot replace that evidence.

## What the parent waits for

Child tickets exist today. A `parent` link alone does not make the parent wait.
Current courses can use [ticket prerequisites](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-1).
The validator still refuses [`kind: call`](../BATON_SPEC/07-conditions.md#sec-7-6).
The proposed delivery course would wait for the children of a particular invocation
without holding a runner claim.

1. **Agree on the evidence.** Prescribe the target environment, release identity,
   functional check, health limits, minimum exposure, observation deadline and who
   handles exceptions. Identify any outcome that needs a longer evaluation.
2. **Call `create-pr`.** Wait for the required children. A closed or withdrawn child
   alone cannot authorize deployment. Check the actual outcome and resolve the
   intended revision from authoritative forge or release evidence. If a change was
   already delivered, verify that evidence before deciding which steps remain.
3. **Deploy or observe deployment.** Use the team's authorized deployment process.
   Record which artifact reached which environment and when. A successful build
   cannot establish that the artifact served traffic. An observation grants no
   permission to deploy or roll back.
4. **Verify and monitor.** Check the intended behavior and watch operational limits
   for the agreed interval. Release the claim while waiting. A failing check calls
   for the prescribed response; collect fresh evidence after remediation. At the
   deadline, route missing, stale or insufficient evidence to an explicit decision.
   Never infer success from silence.
5. **Finish delivery.** Close the parent on the course's confirmed delivery outcome.
   Report a stopped or reverted rollout distinctly from success. Preserve a link to
   longer-term evaluation without making it a condition of delivery. Work that
   requires the evaluation can depend on that result separately.

Monitoring systems retain raw telemetry. The course should use evidence references
and bounded observations within [R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1).
No production credentials or logs belong in a ticket's hand-off to a child.

## What downstream work requires

Use completion alone when any finished attempt will do. Under
[R-BTN-120](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-1), `done: true`
matches a ticket closed as done at **any** end station. The default Markdown source
uses that test for `depends_on`. A withdrawal does not satisfy it.

When work requires a specific outcome, require the corresponding station or
equivalent verified evidence. For example, suppose the courses distinguish these
end stations:

| Consumer | Prerequisite | What stays blocked |
|---|---|---|
| Write up the experiment | D-42 is `done` | The report waits for a conclusion, positive or negative. |
| Expand the rollout | D-42 is at `favorable` | A negative or inconclusive result leaves expansion blocked. |
| Use the delivered fix | D-40 is at `verified` | Ending at `reverted` or `stopped` leaves this work blocked. |

These are illustrative station names. A source could post
`{ticket: "D-40", at: ["verified"]}` in `depends_at`. A `reached` test looks anywhere
in the path and could match a step before a rollback. Even a successful final station
records a past observation. When an action requires the revision to **still be live**,
check fresh deployment evidence before acting.

## Before implementation

- Wire the [call preflight contract](../BATON_SPEC/05-courses.md#sec-5-5-call-preflight)
  into [§4.5](baton-born-tickets.md#sec-4-5) and supply an authorized reader for a
  versioned tracker brief.
- Specify how to reconcile a cancelled parent with a child that has already
  merged. Cancellation alone gives no authority to revert the change.
- Define the evidence contract for a release containing several changes, a partial
  rollout and a revision superseded during observation. A later healthy release
  cannot by itself prove an earlier revision was healthy.
- Choose which parts ship as a reusable course and which adapters and thresholds
  each deployment supplies. Keep the CLI default unchanged.
