---
title: "Proposal: verify that another runner can use a leg's outputs"
description: "Standard checks for Git and forge outputs, bounded course constraints, and the missing merge trees on B-590, B-596 and B-627."
---

**Status:** proposed for adversarial review; tickets: none yet. No behavior changes until adopted.

## Decision under review

Can the next leg start on another machine after the producing checkout has been destroyed?
[R-BTN-38](../BATON_SPEC/09-claims.md#sec-9-1) already requires that boundary. This proposal
gives the runner a way to check it for declared Git and forge outputs.

**A successful handoff means that a fresh runner with the declared read access could obtain
the promised object, or reproduce it exactly from published inputs, at verification time.**
The runner checks again before dispatch. The generic guarantee ends at reproducibility;
putting a derived object in the checkout that will read it is a separate course obligation.
A hash in JSON tells the consumer what to look for. It gives Git no reason to transfer the object.

The runner ships the verification code. The course selects checks through versioned output
types and a closed set of constraints. An arena can require those checks through policy.
There is no repository-supplied verifier hook.

## 1. Incident: three missing Git trees at merge

On December 27–28, 2026, Baton runners on bering and vltava2 reported `fatal: bad object`
in `create-pr` merge. All three tickets exhausted their attempts. Bering's logs alone show
failures in three different runner clones. The failure needs no particular executor: switching
clones is enough. See [the incident record](https://github.com/immediately-run/hq/pull/450)
and [the reproduction notes](https://github.com/immediately-run/baton/pull/1087).

`run-tests` merged the default tip into the PR in a scratch worktree. It pushed an empty
marker commit on the original PR head. The marker's message recorded `Baton-Tested`,
`Baton-Tested-Base` and `Baton-Tested-Tree`. Fetching that commit brings its parent and
the parent's tree. The scratch merge is outside that history. [The control-path check](https://github.com/immediately-run/baton/blob/732e512425774ff8cc54bcb6cc5d40e14769f52c/src/defaults/stub-runtime.ts#L615-L627)
tried to diff the recorded tree against the base before
[the landing code](https://github.com/immediately-run/baton/blob/732e512425774ff8cc54bcb6cc5d40e14769f52c/src/defaults/pr-merge-candidate.ts#L33-L46)
reconstructed it. Even PRs changing no control files failed before the merge agent ran.

All three used base `732e512425774ff8cc54bcb6cc5d40e14769f52c`. IDs below are abbreviated
for reading; the linked commits carry the full inputs.

| Ticket | Green marker | Tested parent | Missing tree | Diff under `.baton/` after reconstruction |
|---|---|---|---|---|
| [B-590 #1037](https://github.com/immediately-run/baton/pull/1037) | [4fe1e7f4e](https://github.com/immediately-run/baton/commit/4fe1e7f4e64d7882ab768bcbadb88947a2774174) | `29eef2e58` | `16b191cc0` | `courses/create-pr/course.json` |
| [B-596 #926](https://github.com/immediately-run/baton/pull/926) | [e5eb40193](https://github.com/immediately-run/baton/commit/e5eb40193db5d496b7f530af0734455531cc95de) | `7e272e62b` | `1e6870091` | None |
| [B-627 #937](https://github.com/immediately-run/baton/pull/937) | [bae39cdba](https://github.com/immediately-run/baton/commit/bae39cdbac8e3ddf41d92e11e416aec087d39750) | `d4265644b` | `8ced18db7` | None |

In an empty bare repository, fetching the markers and base left all three trees absent.
`git --no-replace-objects diff --name-only --no-renames BASE TREE -- .baton` exited 128.
`git merge-tree --write-tree TESTED BASE` returned the exact missing ID in each case.
Repeating the diff then gave the results above. A linked worktree can hide the defect because
it shares Git objects with the producer.

**Two obligations follow.** A producer promising a *published tree* would have failed
verification. A producer promising a *reconstructible tree* could have passed all three
times. The consumer must still reconstruct the tree in the object database used by its
first diff. A producer-only check would have missed this bug. The immediate ordering fix
and its regression tests can ship independently of this proposal.

## 2. Who checks what

Proposed extensions to [R-BTN-82, R-BTN-108–110](../BATON_SPEC/05-courses.md#sec-5-5)
and [R-BTN-106, R-BTN-107 and R-BTN-133](../BATON_SPEC/08-runners.md).

| Actor | Authority and limits |
|---|---|
| Baton core | Checks the pinned declarations, versions, required names, schema relationships, entry requirements, policy and the authenticated report's binding to the run. Does no forge I/O and executes no course code. |
| Runner | Uses a release-owned library to validate data and obtain independent observations within the claim's reach. Derives the required checks from the accepted contract before starting the leg. |
| Course author | Chooses the output type, can narrow its schema and add supported constraints. Can write an ordinary leg to judge custom business rules, such as whether a fix addresses each finding. That leg's verdict has its ordinary writer's authority. |
| Deployment | Isolates credentials, runner code and verification state from the leg. Chooses which runner installations it trusts. |

Treat the course, schemas, Git contents, marker text, executor output, `close` result and
hand-off as untrusted data. No validator loads a module, command, template, binary or
credential helper named by the arena. A course cannot select a validator by file path,
override a standard check, return `verified: true` in its place or increase its read access.
Custom verification legs run through the usual executor and obtain no extra privilege.

**Limit of the claim.** Under [§12.8](../BATON_SPEC/12-security.md#sec-12-8) a `builtin`
leg can share its runner's OS identity. A fresh directory there detects accidental local
dependencies; it provides no protection against a hostile process with the same authority.
Even an isolated leg can publish an unrelated but real commit. Existence proves neither
authorship, review, test execution nor permission to land. A dishonest runner can lie about
its observations. A deployment needing independent evidence must require an independently
authorized writer and isolation; the holder's report cannot satisfy that requirement.

## 3. Declaring a check

Proposed `course.json` fragment for the branch-producing outcome of a runner leg. The
`verification` field, `when` and `constraints` below are new. The version is illustrative.

```json
{
  "version": 2,
  "verification": "portable@1",
  "outputs": {
    "fix": {
      "schema": "std:git.branch@1",
      "required": true,
      "when": ["fixed"],
      "constraints": {
        "repository": "home",
        "branch": "mapped-pr",
        "head_changed": true,
        "descends_from": "start-head"
      }
    }
  }
}
```

An example envelope from a leg with that declaration:

```json
{
  "name": "fix",
  "schema": "std:git.branch@1",
  "value": {
    "repository": "acme/widget",
    "ref": "refs/heads/claude/T-7-fix",
    "sha": "0123456789abcdef0123456789abcdef01234567"
  }
}
```

1. `verification` covers the leg's declared outputs. §5 selects inputs by their source.
   `when` is a nonempty set of declared outcome
   stations, defaulting to all. It selects by Baton's validated arrival, never by a flag in the
   result. An output outside its outcomes is forbidden. `required: false` permits omission
   only; a present output is always checked. Station entry requirements still apply to every
   incoming edge. Reject inconsistent declarations at course sync.
2. Resolve the declared schema and its immutable `x-baton-base` chain. Validate the value
   against each schema and apply every standard check in that chain, once per type, in
   base-first order. A refinement can add checks only. The runner must reject substitution of
   an undeclared name, schema or duplicate output. A `git:` pointer to JSON requires both a
   remote read of the JSON and the checks on its decoded value. Inline values get the same
   checks. An arbitrary field called `sha` has no implied meaning.
3. Version one permits standard artifact types as whole outputs or bases. Reject a nested
   `$ref` to a checked artifact type in this mode; declare a separate named output instead.
   Custom schemas without a standard artifact base receive structural validation only.
   Course inspection must label these as such. They cannot satisfy a required standard type.
4. The table below is the complete constraint language for v1. All predicates are conjoined.
   Unknown keys, wrong types, duplicates, unsupported combinations, recursive references and
   missing declared sources fail course validation. No free-form expressions, interpolation,
   commands, network targets or implicit truth conversions. Existing envelope, schema and
   course size bounds apply. A course may omit a constraint only when policy allows it.

| Constraint | Applies to | Meaning |
|---|---|---|
| `repository: "home"` | All types below | Match the claim's registered home repository identity. Otherwise resolve only within the ticket's authorized repositories. |
| `branch: "mapped-pr"` | Branch | Use `mapped-pr@1` below. Require the same unique open home PR, repository and head ref at start and completion. |
| `head_changed: true` | Branch with `mapped-pr` | Reported tip differs from the remote tip observed at start. |
| `descends_from: "start-head"` | Branch with `mapped-pr` | The starting tip is an ancestor of or equal to the reported tip. A missing history segment is inconclusive. |

**Observe before dispatch; apply at the outcome.** For every possible `mapped-pr` output
the runner captures the mapping before repository code executes. Save the observation under
the run and repository identity: either the PR number, ref and tip, or `absent` or
`ambiguous`. Those last two are definitive observations. They allow the leg to run, but
fail `contract-output` if the accepted outcome requires the branch or the leg supplies
that optional output. An outcome excluding the output, or allowing its omission and
receiving none, needs no mapping. An unavailable read is different: retry only that read
within bounds, then fail transiently before dispatch. A late observation could never
establish the starting tip. Reattachment must recover the original observation.

A result cannot supply its own baseline. A changed head alone does not
prove the agent pushed it. In particular, `create-pr` can push a preparation merge before
the agent begins. Keep its stricter existing checks for work beyond preparation, sibling PRs
and owner questions. The example applies only where a changed home head is mandatory.
If two paths reach `fixed` with different promises, split their outcomes or use the common
weaker declaration and retain the path-specific course checks. Never infer a waiver from a
leg's explanation.

### What `mapped-pr@1` binds

The runner release supplies the matching rule. The accepted course declaration includes
its version, the registered home forge and immutable repository identity, the effective
`branch_pattern` (expand any default), and `previous_branch_pattern` or explicit absence.
These are the complete configuration inputs to this predicate. Sync posts them with the
graph; the runner compares them to its pinned configuration before dispatch. §6 includes
them in the approval digest. A different matching rule requires a new version.
Plain Git cannot offer `mapped-pr`; reject the constraint at sync for a home without a
PR forge or a stable repository identity. Plain Git can still use the branch type alone.

1. Bind the run to the claim's ticket ID, source version and read digest (R-BTN-84).
   From that verified read take only the ticket's home PR references. Normalize them to
   distinct positive PR numbers in that registered home, sorted numerically. Unqualified
   numbers refer to home. Ignore references that unambiguously name other repositories;
   reject malformed or ambiguous mappings. Bind the digest of this list to the run.
   Ticket references are data, never authority to read another repository. The owner
   approves the use of this changing ticket data, not each ticket's list.
2. Read the full open PR list, including drafts, from the registered home. Take the
   union of the explicitly named open PRs and same-repository heads matching either
   approved pattern under R-BTN-51 and R-BTN-141. Substitute the arena ID for
   `{repository}` and apply the longest-ticket-ID rule against the accepted ticket
   snapshot. Bind that snapshot's mapping result to the observation; recheck ownership
   against the current ticket index at acceptance, including newly posted children. Deduplicate
   by home repository ID and PR number. An incomplete listing is inconclusive. Zero
   candidates means `absent`; several mean `ambiguous`. One explicitly named fork
   head is `ineligible` and follows the same outcome rule as `absent`. Never follow it.
   A missing head identity is inconclusive. A lone eligible match binds the PR number,
   home and head repository IDs, full head ref and observed tip.
3. Before accepting a mapped output, repeat the forge observation using the pinned
   inputs. Require the original mapping and agreement between the PR head SHA, fetched
   ref and reported SHA. A definitive difference fails the output. Never reread an
   agent-edited ticket or switch to another match. If Baton has observed a different
   ticket version, branch ownership or mapping configuration since dispatch, refuse the stale report
   and reconcile any writes before a fresh run. Compare the pinned revisions in the
   acceptance transaction. A later sync cannot retrospectively change an accepted run.

## 4. Standard observations

The proposed library is keyed by verification version and standard schema version.
Existing `@1` schema bytes stay immutable. Newly proposed schemas below use closed objects,
all listed fields required, bounded strings per R-BTN-108 and full lowercase Git IDs of
the repository's object format. Resolve `repository` through the claim's registered mapping;
an output supplies no clone URL. Each row says exactly what success establishes.

| Type | Required observation from outside the producing checkout |
|---|---|
| Existing `std:git.commit@1` | Fetch `sha` from `repository` using the supported consumer route and require a commit. A local `cat-file` hit or forge metadata lookup alone is insufficient. |
| Existing `std:git.file@1` | Fetch `commit`; resolve the literal `path` in its tree to a regular file. Match `blob` when supplied. Never follow links or enter submodules. |
| New `std:git.branch@1` — `repository, ref, sha` | A valid fully qualified `refs/heads/` ref in scope fetches to exactly `sha`, a commit. A matching object under another ref does not suffice. |
| New `std:git.tree@1` — `repository, commit, tree` | Fetch the published commit and read its root tree. Require the exact `tree` ID. A trailer containing the ID of an unreachable scratch tree fails. |
| New `std:git.merge@1` — `repository, sha, base, head, tree` | Fetch the published merge commit at `sha`; verify exactly two ordered parents `base, head`, its tree ID and availability of that tree. This makes no claim about the current default tip. |
| New `std:git.merge-tree@1` — `repository, tested, base, tree` | Fetch both commits independently of the leg. Run the fixed clean merge recipe below, require exact `tree` equality and a readable result. No published synthetic merge commit is required. |
| Existing `std:forge.change@1` | Read the numbered change from the registered forge; match repository, canonical URL, live head and state. Map merged first, then closed, then open drafts, then other open changes. |

Other `std:` types keep their existing checks. A release must name each type it supports
as structural only or with a specific observation. Unknown versions never fall back to a
structural check. A PR observation alone does not prove its head is fetchable; a consumer
needing both facts must also fetch and check that exact head within its approved scope.

The merge-tree recipe is the result of `git merge-tree --write-tree TESTED BASE`, in that
order, on complete history with replacement objects disabled, no custom merge drivers or
external filters, and a deployment-pinned Git implementation and merge settings. Require
clean exit and exactly one tree ID. Conflict output can contain an ID; it never passes.
Incompatible implementations must not advertise this recipe. A changed recipe needs a new
version. A locally cached matching ID cannot skip reconstruction.

**Read boundary.** Use a fresh, runner-owned object store and clean configuration for each
verification, with no producer refs, alternates, working tree, hooks, replace refs, inherited
Git configuration, session routes or environment-provided commands. Use only deployment
chosen transports, executables and read credentials within [R-BTN-140](../BATON_SPEC/03-repositories-and-forges.md)
and the claim's scope. Revalidate registered host, owner and repository IDs before use.
Refuse identity changes, redirects, file transports, ambiguous paths and revision expressions.
No checkout or execution of fetched content. A policy requiring identity binding cannot
use a by-name-only mapping. Plain Git can verify Git types through a deployment-pinned
remote; a forge-only type requires a supported forge.

Apply the same remote-only rule to Git pointers in this mode. Today
[`pointerBytes`](https://github.com/immediately-run/baton/blob/458ee7cff48d9c85f185ce24c53e53a281317977/src/runner/contracts.ts#L52-L79)
can use local bytes. A verifier must instead fetch from the approved location, then check
the pointer, digest and schema. Enforce finite deployment ceilings for total time, requests,
bytes received and expanded, temporary storage and memory across the leg's checks. No
operation may outlive the lease or leg deadline. Exhaustion is inconclusive. Always dispose
of scratch state. A deployment missing a required bound cannot offer the check.

## 5. When the evidence counts

Proposed ordering for [R-BTN-83](../BATON_SPEC/05-courses.md#sec-5-3),
[R-BTN-106](../BATON_SPEC/08-runners.md) and [§9](../BATON_SPEC/09-claims.md).

### Select inputs by their source

The accepted graph determines the source from `from`, the producer kind and the output
declaration. The consumer cannot pick a source in its result. Version one admits these
two sources for a checked leg. Reject other combinations at course sync.

**Applied decisions.** An input from a `kind: person` leg's `answer` retains the
[R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md) decision path. Baton supplies
the applied `std:decision@1` or its approved refinement for that visit, including the
existing checks on the writer and `answer_source`. No runner publication is required.
Bind the consumer selection to the ticket, person leg and visit, question ID, applied
arrival, writer identity and source, version and digest of the complete answer (including
any `ref` and `commit`). Use Baton's record even when the answer arrived through an
authorized sync. A skipped, expired or unanswered visit supplies no answer; never reuse an
earlier visit's answer for a new question. Preserve optional omission and required waits.
A decision can satisfy a decision entry only. It cannot provide a verified Git output.

For example, `decide.answer` remains available to `run-tests`, `fix` and `merge`.
The standard pre-review waiver still checks the exact set of PR heads in the question
reference and the latest applicable visit. A changed head invalidates the waiver.
No decision waives the pre-merge gate.

**Runner outputs.** For inputs from a runner leg, replace R-BTN-82's latest-by-name
lookup. Require a producer declaring `portable@1` for the supplied set. At start, for
each such producer on this ticket, select its most recent **completed run** in Baton's course
history, following renames. Use the arrival order, including finished self-loops, even
when the run emitted zero outputs. An abandoned run, a release, a sync observation or
an unfinished suspension never becomes a producer by supplying a marker.

Resolve every input from that producer against the **same run's** accepted, verified
set. A missing name, including one excluded by `when`, is absent. An incompatible run
or one without the required verification is ineligible. Omit an optional input; a
required one waits under `input-missing` or `input-version` as applicable. Never fall
back to an older run. V1 offers no historical selector. A producer may explicitly
republish and reverify an earlier artifact under a new run.

**Contract changes.** Apply these tests to each present runner output, including on a
chain. The consumer's pinned graph supplies the required producer declaration.

1. Require the producer leg version in R-BTN-82's `accepts` (default: current).
2. Require an exact match between the recorded verification digest for this output
   and the digest computed from that declaration. Core computes both at their respective
   graph admissions. Hash the RFC 8785 canonical JSON with SHA-256: output name, effective
   `required` and sorted `when` stations, schema IDs and immutable digests in base-first
   order, applicable station entry requirements by outcome, verification mode, standard
   check and recipe versions, constraints with defaults expanded and any applicable §3
   mapping configuration. Exclude the integer leg and course versions. V1 accepts no
   alternative predicates, even if a human considers them equivalent.
3. Require the original accepted report bound to that run, outcome and set, including
   all required historical observations. A fresh read cannot fill a gap in that record.
   When §6's allow-list is active, require the producer's original course ID and full
   declaration digest to remain listed as well as the consumer's. Staging both digests
   permits compatible reuse only. Removing the old one preserves history and makes its
   outputs ineligible for new use, even when the verification digests match.

For a present output failing any test, omit an optional input or wait on `input-version`
for a required one. An absent output uses `input-missing` if required. As in R-BTN-82,
a required wait refuses a chained start atomically; the finishing leg may still settle
separately under step 5 below. Recheck authorization before dispatch, on recovery and
in the consumer's acceptance transaction. Revocation after selection blocks success;
never silently drop a selected input. Settle any effects under the recovery rules below.

Record the producer run ID, contract version, declaration and verification digests,
output-set digest and selected names including omissions with the consumer's run inputs.
Record an explicit absence when
there is no producer. Bind these choices to the consumer report. A chained `advance`
first accepts the finishing run's set, then resolves the new run against it in the same
transaction. Recovery reuses this selection; sync may confirm it but cannot replace or
supplement it. An abandoned run's recovered outputs remain diagnostic only in this mode.
The same atomic selection and recovery rules apply to the separately identified decisions.

### Publication and consumption

1. **Start.** Pin the contract, policy checks and selection above. Capture §3's observations.
   Fetch and check inputs before invoking the consumer, including on a same-claim chain.
   Recheck the standard observations and mutable facts such as a branch tip against the
   recorded value. Change and ancestry relative to the producer's start are historical
   predicates; never substitute the consumer's start for the producer's. Supply the verified
   values and reconstruction inputs to the leg. Dispose of the verification store before
   dispatch. It never serves as the consumer's checkout.
2. **Before publication.** Validate the proposed move, names, presence, schema, bounds, URI
   reach and already supplied values. A pointer whose bytes are published by `close` can
   only be checked structurally here; its contents remain unverified. Freeze this result.
   Channel and direct script returns use the same path. A rejected channel proposal remains
   correctable under R-BTN-106 until the runner accepts the ending.
3. **Publish.** Invoke `close` under the recovery rules below. A required `handoff`
   remains subject to its existing ordering relative to `advance` and `end`. It may
   describe the position but cannot publish or change a required output. Neither hook
   may alter the frozen set or supply a verification verdict. Audit scope on every exit.
4. **Verify and report.** After the last publishing call and before reporting success, check
   the complete frozen outputs against §3 and §4. Bind the report to the arena, ticket,
   claim nonce, run, outcome, pinned course and contract versions, policy version, check
   versions, §5's declaration and verification digests, input selection, the run's current
   publication sequence and digest of the exact output envelopes (SHA-256 over RFC 8785 canonical JSON
   of the array sorted by unique output name). Include §3's mapping inputs and observations
   for mapped outputs. Record the start ref and tip used by any historical predicate as
   part of the holder's evidence. The runner constructs this binding;
   the leg never does. Core recomputes the binding from the complete submitted set and its
   run record and rejects missing, stale or mismatched reports atomically with the arrival.
   A successful observation remains the holder's statement. It grants no additional
   attestation authority and never substitutes for sync confirmation.
5. **All completion paths.** Apply step 4 to finishing `advance`, terminal `end`, and
   completed suspensions including self-loops. The [runner already sends outputs](https://github.com/immediately-run/baton/blob/458ee7cff48d9c85f185ce24c53e53a281317977/src/runner/claimRun.ts#L1513-L1523)
   and [core records them](https://github.com/immediately-run/baton/blob/458ee7cff48d9c85f185ce24c53e53a281317977/src/core/claims.ts#L2670-L2680)
   on suspensions finishing a leg, despite §9.4's narrower description. Correct §9.4 on
   adoption. Add the verification report to the existing finish payload.
   - After a definitive chain refusal permitting a completed suspension, preserve the
     frozen set and original start observations. After any intervening call, including
     a comment-only `handoff`, wait for its receipt, repeat step 4 in full and submit
     a replacement report with the suspension. Never rerun `close`. A changed output
     fails publication; uncertainty follows the settlement rules. Neither permits arrival.
   - If the reply was lost, resolve the original request by identical replay or its
     durable result before choosing a fallback. While acceptance is unknown, make no
     further publishing call. If `advance` recorded the arrival, a later end does not
     submit it again. A subsequent `handoff` cannot revise that accepted record.
   - A `needs` suspension carries neither outputs nor a report. A release or unfinished
     suspension produces no verified arrival. A failed check cannot be bypassed by choosing
     another reporting path, spooling an end, publishing a marker or importing it at sync.
6. **Use.** The consuming course owns the first read. Inside the executor it must fetch
   the object or repeat the recipe and verify its ID in the exact object store used by
   the reader before invoking that reader. A script that skips this step can still fail
   after every runner check passes. The runner cannot guarantee arbitrary code uses its
   inputs correctly. A course-specific integration test must exercise that boundary.

**Migrating `create-pr`.** Today's `fixHead` is a result field consumed by `close`, and
`Baton-Tested-Tree` is a marker trailer. Neither automatically passes through the declared
output validator. The course must emit the corresponding typed envelopes, bind `fixHead`
to the verified remote tip on the branch path, and declare the derived tree as an input of
`merge`. Where a shared path also handles sibling-only or red gates, use an optional output
and input with the home gate check below, or split the paths to enforce presence through
the graph. Only the latter gives a mandatory presence check independent of course code.
The generic verifier never parses arbitrary trailer text or invents outputs from a leg's name.

A home merge must refuse a missing derived output. Require its producer run ID to match
the current station's recorded green pre-merge gate. Bind `tested` to the empty marker's
parent, `base` and `tree` to its trailers, and the live marker to that run's evidence.
A valid merge of two unrelated public commits is insufficient. The standard `merge` stub
calls the shipped reconstruction helper in its own checkout before `changesBaton`. Keep the final
head, base, CI, agent clearance, parent order, push lease and human control checks in
[S-BTN-439](../scenarios/S-BTN-439.md) and [S-BTN-447](../scenarios/S-BTN-447.md).
A valid handoff followed by a missing local tree in the consumer is a consumer defect;
preserve the producer's successful record.

**Control changes.** Migrate the standard `merge` stub's `handOffControlChange` path.
Today it throws `error.blocked` even after posting the resolved diff. In checked mode,
on a confirmed post return a successful `run` result with a deliberate `human-landing`
stop. Declare that stop on the leg. It is a non-arrival result, allowed only for a
block at the current station. It cannot name outputs, advance or waive a check.
The stub supplies the home PR number, comment ID and digest of the exact posted body.
Using §4's read boundary, the runner reads that comment from the registered forge,
checks the PR against the gate, the writer against the authorized publisher, the base
and head against the tested candidate and the body against the digest. The standard
stub remains responsible for computing and quoting the resolved diff. Record the
receipt and bounded S-BTN-447 reference.
This comment completes the handoff; skip further `close` and `handoff` calls on this
path. End `released:cannot-finish:blocked`, preserving the normal failed-attempt
accounting and immediate human hold. Settle as `incomplete` in the same transaction.
Leave the PR open. A lost post response or unconfirmed write requires reconciliation
before redispatch. Never infer this stop from a thrown error or a bare URL.

**What can race.** Under [R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8) the final PR
read rejects an observed head change. The push leases the tested **default** tip. A
changed default tip at push rejects the write and requires a new gate. A change to the
PR alone after the last read can leave the push successful with the previously tested
head as second parent. Keep forge confirmation and reconcile any discrepancy; do not
report a still-open PR as merged. This proposal supplies no atomic condition on both
refs. Deployments requiring that stronger property must decline this landing path.

### Failure and recovery

| Observation | Result |
|---|---|
| Definitive contradiction or absence at publication, wrong type, digest, parent order or derived ID | `released:cannot-finish:contract-output` on the producer. No arrival or usable output. |
| Previously verified input now definitively missing or inconsistent | `released:cannot-finish:contract-input` on the consumer before its script runs. Preserve the prior evidence and identify the producer and version. |
| Read timed out, rate limited, hit a resource ceiling, or could not distinguish absence from denied access | Inconclusive. Retry only the read within bounds; otherwise `released:cannot-finish:transient`. Never treat an ambiguous private-repository 404 as proof of absence. |
| Required access is out of scope or identity disagrees | Refuse before contacting an unapproved target. Invalid output references are contract faults; a withdrawn grant uses the existing authorization or lease refusal. |
| Missing support, lost lease, stopped claim or expired deadline | Existing protocol, fence and deadline rules take precedence. No late success. |

Use the accounting and holds in [§9.4](../BATON_SPEC/09-claims.md#sec-9-4). Record the
output name, type, failed predicate and a bounded, masked cause. No credentials, response
bodies or raw command lines.

**Retries of publishing calls.** The following replaces R-BTN-72's unconditional `close`
retries for checked legs. It governs dispatch by a cooperating runner. It cannot count or
deduplicate writes inside arbitrary `run`, `close` or `handoff` code. A push from
`prepareFix` during `run` is already an external effect; waiting until `close` to record
intent would miss it.

- Before dispatching each of those calls, durably record intent with Baton under
  `(arena, ticket, claim, run_id, call)`. Require acknowledgement before dispatch. Bind
  `close` to the frozen result digest. Keep only the identity, digest, phase and bounded
  evidence references in core. A lost intent response is recovered by that same key.
  Baton increments a per-run publication sequence once for each new intent, including
  `handoff`. Identical retries return the same sequence. Before accepting a new arrival,
  require the report's sequence to equal the latest and all calls through it to have
  confirmed receipts. Serialize intent and arrival writes so even a delayed earlier
  report cannot win after a new intent. A post-arrival call leaves the accepted
  sequence in history; identical replay returns the original acceptance.
  The original runner retains the exact payload privately. Save a confirmed receipt
  before proceeding. Reusing the key with a different payload is refused.
- A call with no definitive receipt is uncertain, including a failure returned after a
  write or a timeout while the process remains alive. Do not redispatch on that basis.
  Reconcile against a matching executor receipt or authoritative external evidence.
  Retry within the existing limit only with proof the call never executed and cannot
  still execute, or if the publisher enforces deduplication for that same operation ID
  across **all** its effects. A negative lookup during an outstanding request is insufficient.
  An ordinary course declaration cannot establish either fact.
- A confirmed publication permits only rechecking and reporting the same result for
  that run. Reaching an end and settling the effects are distinct decisions.

### Settle every dispatch

For each run, Baton keeps the acknowledged call identities and receipt status across
claim ends and host loss. A successful receipt establishes completion of the call only.
In the transaction accepting an arrival or a non-arrival end, apply the first matching
rule below. Replaying the identical accepted request returns that disposition unchanged.

| Evidence at settlement | Durable disposition |
|---|---|
| An outstanding call might still execute, an effect is uncertain, or an expected receipt is missing | `unresolved`. Refuse a successful arrival for that run. On end or reaping, retain the intent and hold before any new dispatch. This takes precedence over an intentional stop. |
| Verified arrival with all required publishing calls accounted for | `arrived`. Record the verified set once. Any later `handoff` has its own intent; an uncertain handoff blocks further dispatch without undoing the arrival. |
| Accepted intentional `needs`, in-place suspension, voluntary release or confirmed `human-landing` stop without arrival; each dispatched call has a successful receipt and the runner records a deliberate stop with no outstanding effect | `incomplete`. Record the stop and bounded references to any partial work. No output becomes an input. Permit a fresh run under normal gates once the need, suspension, release or human hold permits it. |
| Failed validation, rejected report, interruption, cancellation, reaping or any other end without arrival | `unresolved` if a write occurred or cannot be excluded. Otherwise `no-effect`; retain the normal end reason, holds and retry accounting. A pre-dispatch failure with no intent is `no-effect`. |

The runner records successful receipts with Baton under the intent key before requesting
settlement. An executor receipt alone cannot establish that no write is outstanding.
Require an independently reconciled disposition for any interrupted or failed write.
An unaccepted report never settles a call. Keep its intent pending until an accepted
replacement report under the same lease or the ending transaction above. Each new
dispatch requires the preceding disposition to allow it. For `incomplete`, the next
successful start atomically consumes the right to continue; duplicate requests cannot
allocate a second continuation. The new run has a new identity and uses R-BTN-25 to
find and continue existing work. It receives no success or verification from the old run.

An `unresolved` hold survives ordinary retries, lease expiry and release. A successor
can inspect the durable record but cannot report on the old lease. To clear it, an
authorized operator under R-BTN-186 and the arena's hold-lifting approval rule records
the pending operation IDs, observed evidence, and either `no-effect` or `continue-existing`
with the durable references to reuse. Require confirmation that no old call can still
write. Compare and settle the exact outstanding set atomically, recording actor and
disposition in history. A changed set requires another inspection. `continue-existing`
permits one new start as for `incomplete`. Neither resolution grants an arrival, removes
other holds, authorizes a rollback, or waives required checks. If evidence is insufficient,
keep the hold.

### Upgrading a runner with saved offline work

Amend [R-BTN-202](../BATON_SPEC/08-runners.md) and
[S-BTN-242](../scenarios/S-BTN-242.md) for checked runs. A matching ticket, leg and
station cannot substitute an earlier offline result for checked execution, even when
the leg declares no historical predicate. Do not invent a start observation, bind
the old result to a new claim, call its `close`, or count `local_order` as verification.
Resuming a live checked run with the original identity, inputs, intent and receipts
under R-BTN-72 is a different case.

Before enabling checked work, drain earlier clients and inventory their saved results.
Register any potentially published work for affected tickets with Baton as `unresolved`
using an import ID saved alongside the original local order before sending it. Bind
that ID to the arena, ticket, original runner, order, station, leg and result digest.
Identical retries return the existing disposition; conflicting reuse fails. This
creates no arrival. Keep the local record until
Baton acknowledges it. Apply the same rule to a late discovery before dispatch; end an
already held claim without running the script. Reconcile under the settlement rule above,
then require fresh checked execution. A legacy effect already present in Git remains
there. The existing offline recovery rules continue for unchecked work.

## 6. Preventing an opt-out

The default for existing courses is unchanged. For mandatory use, extend the versioned
[arena policy, R-BTN-188](../BATON_SPEC/12-security.md#sec-12-8) with an optional
`output_contracts` allow-list held in Baton. Each entry pins a course ID and the digest of
its approved declarations. When enabled the list covers **every** course in that arena;
an unlisted course cannot receive work. Compute the digest over RFC 8785 canonical JSON of
the accepted graph and the referenced immutable schema digests, including all outcome
routes, station entries, versions, required outputs, constraints, verification modes and
the complete versioned mapping configuration in §3. Changing either pattern or its
effective default requires approval even when the graph and schemas are unchanged.
The owner reviews the expanded declarations and their differences before approval.
Changing a script without changing the contract still subjects it to the same checks.

- Use the policy's existing approval and audit path. No sync, course rename, alternate
  route, weaker schema, preset or leg result can remove the requirement. Reject incompatible
  course syncs, preserving the last accepted graph. Support staging both reviewed digests
  for a transition. A revoked digest blocks new starts and successful reports under it
  or relying on its outputs (§5);
  require reconciliation of any already published effects. Check the current authorization
  in the same transaction as accepting a report. A changed policy version requires fresh
  authorization and verification, never reuse of a stale report.
- Require the new runner protocol support at claim and each start, for producers and
  consumers, including inherited checks. Core derives requirements from the accepted
  declarations. Older servers, syncs and clients must reject or be excluded from this
  mode before enabling it. An old runner that ignores an unknown field cannot complete a
  protected run. Existing outputs without verification cannot silently satisfy a new
  requirement; rerun or independently reverify them under a new recorded run.
- In v1, only runner legs can supply verified artifacts. §5's applied decision inputs
  retain their own authority. Reject a graph that permits
  an unchecked session, person, fact, adoption or sync path to satisfy a protected entry.
  At runtime every arrival at that entry must carry its required verified set. A manual
  external action may still happen; recording it as a fact cannot manufacture a check.
  No new R-BTN-189 guarantee of deployment isolation is implied.

## 7. Adversarial acceptance tests

Run these against the actual runner, both core hosts and a scripted forge where applicable.
For each refusal assert the recorded station, absence of usable new outputs, failure class
and number of external writes. Exercise both channel and direct returns. Use disposable
repositories and credentials. Production PRs are evidence, never test dependencies.

| Challenge | Required outcome |
|---|---|
| Repeat §1 with divergent commits and separate producer, verifier and consumer stores. Delete the producer and verifier. Assert the tree is absent before the consumer starts. | `std:git.tree@1` naming the marker and scratch tree fails. `std:git.merge-tree@1` passes. A deliberately broken consumer reading first gets `bad object` despite that pass. The standard stub reconstructs before its first diff; ordinary PR lands the exact tree and parents, control PR posts the resolved diff and stays open. |
| Run a producer twice. Only the first emits A. The second emits B or no outputs. Sync later recovers an abandoned attempt with A. | An optional A is absent, a required A waits, and the consumer never combines old A with new B. Repeat on a chained advance and after restart. A tree from a different gate run cannot satisfy home merge. |
| Produce a branch under v1. Accept `[1, 2]` under v2 with both graphs approved. Add `mapped-pr`, change and ancestry checks; repeat with identical checks and with a missing start observation. Revoke v1 before selection and during consumption. | On fresh and chained starts only the compatible, fully evidenced and still-approved v1 output passes. Otherwise omit or wait on `input-version`. Revocation during use blocks a new successful report. Preserve the accepted producer record. |
| Run the actual `merge` stub on a control PR. Confirm the comment, replay the end, then repeat with the post response lost. | One resolved diff, open PR, bounded reference, normal human hold, `incomplete`, no arrival or additional reconciliation hold on confirmation. Uncertain publication blocks redispatch until reconciled. |
| Run the actual multiple-home-PR question through `decide` and checked `run-tests`. Repeat with one changed head, then a new unanswered visit. | Preserve the applied decision and its writer. Only the original heads receive the pre-review waiver. No stale waiver, pre-merge waiver or Git artifact entry is satisfied by the answer. |
| Start with no open mapped PR, then two PRs, then an unavailable forge. Try `merged` without the branch and `fixed` requiring it. | Absent or ambiguous allows `merged` and fails `fixed` at output verification. An outage prevents dispatch under either outcome. |
| With two open PRs change only the previous branch pattern to select the other PR. Separately change the ticket's PR list, post a longer matching child ID during a run, supply a fork head and try plain Git. | Mandatory policy rejects unapproved mapping changes. A changed ticket revision or ownership cannot redirect an in-flight check. A fork cannot supply the home branch. Plain Git rejects `mapped-pr` at sync. |
| Seed the verifier's apparent home with the right blob, a local-only branch, a linked worktree or alternates. | No local hit supplies remote proof. Repeat with a real push as the positive control. |
| Return an existing but unrelated head, wrong repository with the same path, swapped parents, wrong tree, or conflict output containing a valid ID. | Each applicable identity, mapping, ancestry or recipe check fails. A genuine allowed independent branch passes only its declared predicates. |
| Use a custom refinement, hide a typed artifact under `$ref`, omit a required output, or submit a different result after `close`. | Inherited checks still run. Unsupported nesting and missing or substituted declarations cannot pass. |
| Add a repository `verify.mjs`, an executable schema field, a custom merge driver or a redirect to an unregistered host. | No repository code runs in verification. No read credentials leave approved routes. Unsupported check syntax is rejected. |
| Override the course to return success, remove its output, add an unchecked incoming edge, rename it or select another course. | Under mandatory policy, the retained contract is enforced or the graph refused. An ordinary custom leg cannot confer verifier authority. |
| Move a declared branch before input verification. Separately move the PR before the last read, move the default tip before push, and move only the PR after the last read. | Input check, final read and default lease respectively reject the first three. The fourth can land the tested tree with the old PR parent; assert reconciliation if the PR remains open. |
| Accept a comment POST and lose the reply. Repeat with the process alive and after destroying the host. Interrupt `run` after a preparation push. | No blind second call. Reuse an authoritative receipt or hold before redispatch. Count writes. Repeat an accepted end, alter its digest, revoke approval and lose the lease: only the identical accepted delivery is idempotent. |
| Finish by ordinary suspension, finished self-loop or refused-chain fallback. Then suspend for `needs`. | Each completed arrival records its set and verification once. Missing proof refuses completion. The unfinished `needs` case records neither. |
| Refuse a chain after verification. Move the branch in `handoff` and deliver the old report late. Repeat with a comment-only handoff. Separately lose the reply to an accepted advance. | Reject the old sequence. A fresh check detects the move and leaves no arrival or usable output. The comment-only case rechecks and records one arrival. Identical replay of the accepted advance requires no fallback or second publication. |
| Push partial work, deliberately suspend for `needs`, lose the host, clear the need and compete for continuation. Repeat with voluntary release, missing receipt, failed validation after a push and reaping. | Confirmed incomplete work permits exactly one new start under normal gates. Uncertainty holds across hosts until an authorized resolution of the exact pending set. A stale resolution or repeated end grants no extra start. |
| Upgrade with a matching offline `fix` result, with and without `head_changed`. Repeat a lost import acknowledgement and exercise an unchecked leg. | One durable reconciliation record, no retrospective baseline or verified arrival. Checked work needs a new run after reconciliation. Unchecked recovery retains R-BTN-202 behavior. |
| Return a temporary forge error, private 404, or oversized response. Then return a definitive mismatch. | Bounded read retries, no secret leakage, no publishing retry; only the definitive mismatch is a contract fault. |
| Offer a legacy runner a checked leg by claim and by chaining; replay legacy output at a protected entry. | No unsupported execution or downgrade. Existing unprotected courses still run. Extend [S-BTN-452](../scenarios/S-BTN-452.md) and [S-BTN-48](../scenarios/S-BTN-48.md). |

## Review questions before adoption

1. Is a point-in-time read plus consumer recheck sufficient for each type, or do some
   workflows need a retained forge ref for the lifetime of the ticket?
2. Does approving the whole graph impose too much owner work? Any narrower alternative
   must still reject a new route around a required output.
3. Which deployments can provide a read route as restricted as the consumer's and keep
   the verifier separate from the leg? Where this is impossible, which checks should be
   unavailable rather than described as independent?
4. Does recording dispatch intent for every checked call justify the extra Baton writes?
   A narrower design must still account for publication during `run` and complete host loss.

On adoption, move each part to its owning rule, update the claim and end wire contracts
and protocol fixtures, and promote the cases above to scenarios and verification gates.
The merge bug needs its own regression test even if the general proposal is declined.
