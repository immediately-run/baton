---
title: "Proposal: verify once and land the tested candidate"
description: "Choose verification authorities per arena, measure duplicate CI and protect the tested base across claims."
---

# Verify once and land the tested candidate

**Status:** proposed for discussion; tickets: none yet.

**Decision requested:** should an arena be able to accept an isolated factory
test for a specified suite, subject to the same evidence requirements as a
forge run? Evaluate that choice alongside one landing at a time per target.
Keep the [stabilization rehearsal](../../docs/plans/factory-stabilization.mdx)
on its current checks and limits. This proposal authorizes no change to CI,
credentials, deployment or publication.

## What counts as a pass?

The course names the required checks and minimum evidence for each. The arena's
[versioned policy](../BATON_SPEC/12-security.md#sec-12-8) can restrict eligible
writers and require additional checks or independent domains. Apply both sets
of constraints. The deployment enforces isolation. Baton checks the admitted
writer and subject; the course reader interprets the test and forge evidence.
Keep provider and forge logic outside core.

| Example arena | Evidence for the full suite | If the preferred verifier is unavailable |
|---|---|---|
| Ordinary GitHub project | Current required Actions run | Wait for CI |
| Factory accepting either of two independent providers | Qualifying isolated factory run or equivalent Actions run | Request full CI once if allowed |
| Isolated factory on plain git | Approved test supervisor for the exact candidate | Wait for the supervisor |
| Arena requiring two independent results | Both designated results from distinct domains | Wait for the missing result |

Preserve current behavior for unenrolled work. A course requiring a particular
forge check still requires it. Distinguish an unavailable result from a known
failure: block a red candidate and use ordinary remediation. A second provider
cannot erase a failure. Never treat a generic `skipped` check as proof.

## Experiments and dependencies

Use the [HQ verification plan](https://github.com/immediately-run/hq/blob/cf5921a8/plans/factory-verification-and-landing.mdx)
for the trial protocol and [B-439's feasibility analysis](verified-pr-test-reuse.md)
for GitHub constraints. These are separate comparisons. Stages 3, 4 and 6
stay in disposable environments until stage 5 is proved for the affected path
and the owner approves activation. Full CI remains the default throughout.

The numbers label comparisons. Build prerequisites first. For the split course,
resolve B-684, B-680 and B-698 before B-685, then B-685 and B-692 before B-686.
B-687 needs B-603 and B-685; B-688 needs B-686. Respect B-683 and all Fieldhouse
prerequisites. B-688 and B-690 stay blocked pending reviewed restoration of
external dependencies. Trial B-607's single-claim alternative separately.

1. **Compare authorities.** For the same candidate, collect both providers'
   outcomes, runtime and install profile, case selection, exclusions, timeouts
   and independent checks. Record what was available when CI had to decide.
   Include a deliberately broken change, a partial run and a revoked writer.
   Require clean equivalent runs and no unexplained disagreements. A late
   result cannot save a job already running.
2. **Isolate the verifier.** Use the [Fieldhouse adapter proposal](https://github.com/immediately-run/fieldhouse/blob/2a956c75907a263bd6c26851a8d994119b65ec16/tickets/FLDH-147.mdx)
   and [execution evidence](checks-and-executors.md#sec-2-3). An independent
   supervisor selects and measures the candidate and pins the recipe. A fresh
   sandbox executes it without publisher credentials, an attestation key or
   writable caches shared with the implementer. The supervisor observes the
   complete run. Reject self-reports, waived gates, partial reruns, loss of
   isolation and late results after cancellation.
3. **Keep the approved head unchanged.** Compare today's green marker with
   [B-687](../../tickets/B-687.mdx) using full CI in both arms. Replace the
   marker's trigger as well as its evidence. On head, base or decision changes
   ensure checks cover the exact current candidate, including after a missed
   event. Coalesce duplicate notifications. Exercise every reader of the old
   marker, including fix and close. A prior red still needs resolution.
4. **Measure conditional execution.** Start with one approved PR in the
   config repository. Keep ordinary external, multi-repository and control
   changes on existing gates. A protected decision independent of PR code
   records which suite ran or which evidence satisfied it. Omit only the
   covered suite. Retain independent static, provenance, packaging, review,
   deployment and release checks. On a miss use the arena's permitted path
   above. A fallback needs its own current passing evidence.

   For Baton, follow [B-439's independent gates](verified-pr-test-reuse.md):
   run `check:static`, `check:knowledge`, typecheck, `check:tickets`, the ticket
   PR view, `check:package` and the operator release guard inside `test:no-quint`
   independently. Run the standalone ticket renderer whenever the suite is
   omitted. Break each gate on both paths and require refusal. Include the
   proposed full-suite fallback on ticket-only misses in the cost comparison.
   Keep today's ticket-only exemption until separate approval.
5. **Prove safe publication.** Follow the [shared operation design](https://github.com/immediately-run/hq/blob/cf5921a8/factory/proposals/README.md)
   and [B-688](../../tickets/B-688.mdx). Connect [B-679](../../tickets/B-679.mdx)
   to admission, identity and recovery in [B-680](../../tickets/B-680.mdx),
   [B-681](../../tickets/B-681.mdx) and [B-682](../../tickets/B-682.mdx).
   Require one authorized dispatch and enforce current destination, candidate,
   approval and permission at the write. A publisher executes no branch code.
   On a lost reply stop conflicting dispatches, including after expiry or
   restart. Resolve delivery from verified history or prove definitive rejection
   before a new attempt. Escalate ambiguity. Never infer rejection from silence.
6. **Protect the base across claims.** Compare concurrent starts with one
   bounded turn per canonical repository and destination ref, first with full
   CI. Then repeat with each qualified verification change separately.
   Keep implementation, review and pre-review testing parallel. Defer batching,
   bisection and speculative testing pending a separate capacity decision.

## Evidence at the point of use

Bind a final result to the arena, ticket lineage, immutable repository identity,
PR where applicable, target ref, ordered base and head, candidate commit and tree,
ref generations, recipe, policy and course revisions, approval round, run,
verifier, completion time, expiry and any landing turn. Check the authorized
writer and current subject again at admission. Reject cross-arena evidence,
withdrawn approval, a newer pending or failed attempt, changed inputs, lost
history or a ref restored to an earlier SHA. A pre-review pass cannot satisfy a
post-review requirement. Record the evidence consumed for the operation once.

**Test two publication contracts separately.** B-688 requires the exact tested
commit. Reject a replacement commit even with identical parents and tree.
B-439's native GitHub route permits different commit metadata only with the
same ordered base and head parents and exact tested tree. Reject squash, rebase
and changed parents on that route. Require enforcement before publication on
every competing path. A readback cannot prevent a wrong write.

**Open blocker:** GitHub's native merge request can compare the head while the
PR target changes to another branch at the same commit. A successful check or
an earlier read cannot enforce the destination. Reproduce this race and approval
dismissal on a disposable forge. Until the [publication guarantee](verified-pr-test-reuse.md#unresolved-github-landing-gate)
is demonstrated, keep conditional execution off. A successful test grants no
right to publish.

## Who gets the next turn?

[B-607](../../tickets/B-607.mdx) describes a seat for one claim. A suspended
test releases that seat before the publishing claim starts. Follow the
[landing decision](https://github.com/immediately-run/hq/blob/cf5921a8/factory/proposals/landing-coordination.md)
for the longer interval:

- Resolve the complete target set before admission. Across participating arenas
  and aliases, reserve the target before reading the final base. Hold it through
  the isolated test, CI, fenced handoff, publication and verification
  ([B-685](../../tickets/B-685.mdx), [B-686](../../tickets/B-686.mdx)).
  Reclassify changed scope before dispatch. Defer overlapping sibling work.
- Waiting consumes no sandbox or failed attempt. Skip requests that cannot
  finish within the remaining budget. Bound draft waits and retests. Keep
  unrelated targets moving ([B-684](../../tickets/B-684.mdx), [B-689](../../tickets/B-689.mdx)).
- Include routine manual writers. Record emergency displacement and revalidate
  after outside writes ([B-690](../../tickets/B-690.mdx)). An expired unused turn
  can be released. An unresolved dispatch survives the turn and any override.

## Decision after measurement

Compare matched cohorts using the [delivery timeline](../../docs/plans/factory-stabilization.mdx#delivery-timeline).
Report confirmed deliveries, approval-to-closure percentiles, open queue age,
time to drain, invalidated minutes, verifier capacity, Actions job-minutes and
actual billed cost separately. Include failures, rescues, retries and unfinished
work. Attribute savings from removing a push separately from omitting a suite.
The [historical replay](https://github.com/immediately-run/hq/blob/cf5921a8/factory/proposals/landing-replay.mjs)
models attempts. Its shorter CI duration is a sensitivity test.

Require zero stale or unauthorized publications, duplicate sends and missed
failures. Sparse matches or incomplete attribution leave the benefit unproved.
On regression stop new admissions, preserve outstanding operations, reconcile
them and restore the previous checks. Require fresh full runs where prior skips
remain green. Repeat affected qualification windows before expansion.
