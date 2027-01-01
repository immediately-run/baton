---
title: "Proposal: course-defined delivery requirements"
description: "Distinguish repositories used for a task from changes and observations needed to finish it."
---

# Course-defined delivery requirements

**Status:** proposed for discussion; tickets: none yet.

**Decision requested:** let the course distinguish what a ticket concerns,
what a worker may access, where a change must land and what proves the outcome.
Keep existing `create-pr` tickets and their delivery requirements unchanged.

## One SDK, three different tasks

[IR-180](https://github.com/immediately-run/hq/blob/8ba6c590/tickets/IR-180.mdx)
asked for a live check of an SDK feature. The ticket names `sdk` and records
the observations in [HQ #318](https://github.com/immediately-run/hq/pull/318).
Under [R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2) that HQ
merge alone cannot establish delivery across both repositories. The
[stabilization replay](../../docs/plans/factory-stabilization.mdx#phase-2--verify-a-successful-landing-without-a-second-write)
keeps that constraint.

| Prescribed work | Required changes | Other evidence for completion |
|---|---|---|
| Implement an SDK feature and update its HQ record | SDK and HQ PRs | Parent verifies required checks and reviews on both |
| Verify an existing SDK release and record the result | HQ record PR only | Admitted observations for the specified SDK version and environment; confirmation where required |
| Investigate a suspected SDK defect | Only the findings record the course requests | Findings or a linked follow-up accepted under the course |

## Where the decision belongs

1. **Scope.** The ticket names the systems involved. Resolve aliases to canonical
   repositories. Access still requires the arena's grants, policy and deployment
   controls. Naming a repository grants no read, write or publication rights.
2. **Obligations.** Before execution, the versioned course and approved inputs
   determine which changes, observations and decisions are required. The arena
   may strengthen those requirements. Show details only to readers with access
   to the target. A consented [cross-arena dependency](../BATON_SPEC/03-repositories-and-forges.md#sec-3-1)
   alone exposes only title and state. Missing or ambiguous scope
   blocks selection until the authorized decision is recorded.
3. **Evidence.** Give the verification parent its own obligations. Its `create-pr`
   child still records a qualifying hand merge regardless of review verdict under
   R-BTN-203. Preserve its fact and reconciliation paths. When required review
   evidence is absent the parent stays blocked even if the child is done.
   The course reader checks every
   mapped PR and required destination, including open siblings and unread
   repositories ([B-692](../../tickets/B-692.mdx)). Bind observations to the
   subject version, environment, time window and admitted writer. An empty
   observation or a mere mention cannot establish success.
4. **Outcome.** Use distinct end stations such as `verified` and `defect-found`.
   Ordinary `depends_on` accepts either done end. For confirmed success,
   post two `depends_at` entries for the same ticket and consumer leg. Require
   both `done: true` and, in the separate entry, `at: ["verified"]` under
   [R-BTN-120](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-1).
   Require fresh observations for current health; a past visit only proves history.
   Keep the [production delivery course](production-delivery.md) responsible
   for rollout and health. A repository change can still use `create-pr`
   as a child with its existing gates.

## Compatibility and failure cases

Prefer a separate verification course for the first trial. Keep the existing
`prs:` and `repos:` mapping for legacy work. Never infer a weaker requirement
from a `VERIFY` tag, PR description, deleted branch or absent PR. An unexpected
linked change requires scope review before closure. A scope change during a
run invalidates the old assessment; preserve prior evidence and history.
Require explicit authorization for any reduction and reassess outstanding
claims, publications and dependencies before admitting the change.

Replay the three examples with a runner and with external evidence. Remove
one SDK merge from the first, substitute an older SDK observation in the
second and report a negative finding in the third. The report can proceed
after `defect-found`; expansion must wait. Reach `verified` without confirmation,
then release that unconfirmed end. Expansion must stay blocked throughout.
Repeat with confirmed success and require one release of the dependency.
Test a hand merge without approval
and a consented dependent whose reader lacks target access. Verify that no
evidence or obligation details cross that boundary. Repeat after changing an
alias, adding an open sibling, withdrawing
a decision and replaying a stale observation. Require identical outcomes on
both backends, no implicit grants and no duplicate closure. Rollback must
preserve unresolved obligations or stop affected work for a forward repair.
