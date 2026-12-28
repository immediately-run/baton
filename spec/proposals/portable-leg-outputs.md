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

1. `verification` applies to the whole leg. `when` is a nonempty set of declared outcome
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
| `branch: "mapped-pr"` | Branch | Require the exact repository and head ref of the unique open home PR mapped to this ticket. Read the mapping independently before the leg and verify the same PR and head ref at completion. |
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

### Select a run before selecting its outputs

For `portable@1` inputs, replace R-BTN-82's latest-by-name lookup. At start, for each
producer on this ticket, select its most recent **completed run** in Baton's course
history, following renames. Use the arrival order, including finished self-loops, even
when the run emitted zero outputs. An abandoned run, a release, a sync observation or
an unfinished suspension never becomes a producer by supplying a marker.

Resolve every input from that producer against the **same run's** accepted, verified
set. A missing name, including one excluded by `when`, is absent. An incompatible run
or one without the required verification is ineligible. Omit an optional input; a
required one waits under `input-missing` or `input-version` as applicable. Never fall
back to an older run. V1 offers no historical selector. A producer may explicitly
republish and reverify an earlier artifact under a new run.

Record the producer run ID, contract version, output-set digest and selected names
including omissions with the consumer's run inputs. Record an explicit absence when
there is no producer. Bind these choices to the consumer report. A chained `advance`
first accepts the finishing run's set, then resolves the new run against it in the same
transaction. Recovery reuses this selection; sync may confirm it but cannot replace or
supplement it. An abandoned run's recovered outputs remain diagnostic only in this mode.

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
   versions, input selection and digest of the exact output envelopes (SHA-256 over RFC 8785 canonical JSON
   of the array sorted by unique output name). Record the start ref and tip used by any
   historical predicate as part of the holder's evidence. The runner constructs this binding;
   the leg never does. Core recomputes the binding from the complete submitted set and its
   run record and rejects missing, stale or mismatched reports atomically with the arrival.
   A successful observation remains the holder's statement. It grants no additional
   attestation authority and never substitutes for sync confirmation.
5. **All completion paths.** Apply step 4 to finishing `advance`, terminal `end`, and
   completed suspensions including self-loops. The [runner already sends outputs](https://github.com/immediately-run/baton/blob/458ee7cff48d9c85f185ce24c53e53a281317977/src/runner/claimRun.ts#L1513-L1523)
   and [core records them](https://github.com/immediately-run/baton/blob/458ee7cff48d9c85f185ce24c53e53a281317977/src/core/claims.ts#L2670-L2680)
   on suspensions finishing a leg, despite §9.4's narrower description. Correct §9.4 on
   adoption. Add the verification report to the existing finish payload. A refused chain
   settling as a completed suspension carries the same set and report. If `advance`
   already recorded that arrival, a later end does not submit it again. A `needs`
   suspension carries neither. A release or unfinished suspension produces no verified
   arrival. A failed check cannot be bypassed by choosing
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
  The original runner retains the exact payload privately. Save a confirmed receipt
  before proceeding. Reusing the key with a different payload is refused.
- A call with no definitive receipt is uncertain, including a failure returned after a
  write or a timeout while the process remains alive. Do not redispatch on that basis.
  Reconcile against a matching executor receipt or authoritative external evidence.
  Retry within the existing limit only with proof the call never executed and cannot
  still execute, or if the publisher enforces deduplication for that same operation ID
  across **all** its effects. A negative lookup during an outstanding request is insufficient.
  An ordinary course declaration cannot establish either fact.
- A confirmed publication permits only rechecking and reporting the same result.
  If observation fails after a write, retain the unresolved publication across the
  failure end. Block automatic redispatch on subsequent claims, including after reaping
  or host loss. A successor can inspect the durable record but cannot report success on
  the old lease. When the exact result, authority or publication outcome cannot be
  recovered, hold the ticket for a person to reconcile before permitting another write.
  An accepted arrival settles its publication atomically. No rollback push is authorized.

## 6. Preventing an opt-out

The default for existing courses is unchanged. For mandatory use, extend the versioned
[arena policy, R-BTN-188](../BATON_SPEC/12-security.md#sec-12-8) with an optional
`output_contracts` allow-list held in Baton. Each entry pins a course ID and the digest of
its approved declarations. When enabled the list covers **every** course in that arena;
an unlisted course cannot receive work. Compute the digest over RFC 8785 canonical JSON of
the accepted graph and the referenced immutable schema digests, including all outcome
routes, station entries, versions, required outputs, constraints and verification modes.
The owner reviews the expanded declarations and their differences before approval.
Changing a script without changing the contract still subjects it to the same checks.

- Use the policy's existing approval and audit path. No sync, course rename, alternate
  route, weaker schema, preset or leg result can remove the requirement. Reject incompatible
  course syncs, preserving the last accepted graph. Support staging both reviewed digests
  for a transition. A revoked digest blocks new starts and successful reports under it;
  require reconciliation of any already published effects. Check the current authorization
  in the same transaction as accepting a report. A changed policy version requires fresh
  authorization and verification, never reuse of a stale report.
- Require the new runner protocol support at claim and each start, for producers and
  consumers, including inherited checks. Core derives requirements from the accepted
  declarations. Older servers, syncs and clients must reject or be excluded from this
  mode before enabling it. An old runner that ignores an unknown field cannot complete a
  protected run. Existing outputs without verification cannot silently satisfy a new
  requirement; rerun or independently reverify them under a new recorded run.
- In v1, only runner legs can supply these verified outputs. Reject a graph that permits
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
| Start with no open mapped PR, then two PRs, then an unavailable forge. Try `merged` without the branch and `fixed` requiring it. | Absent or ambiguous allows `merged` and fails `fixed` at output verification. An outage prevents dispatch under either outcome. |
| Seed the verifier's apparent home with the right blob, a local-only branch, a linked worktree or alternates. | No local hit supplies remote proof. Repeat with a real push as the positive control. |
| Return an existing but unrelated head, wrong repository with the same path, swapped parents, wrong tree, or conflict output containing a valid ID. | Each applicable identity, mapping, ancestry or recipe check fails. A genuine allowed independent branch passes only its declared predicates. |
| Use a custom refinement, hide a typed artifact under `$ref`, omit a required output, or submit a different result after `close`. | Inherited checks still run. Unsupported nesting and missing or substituted declarations cannot pass. |
| Add a repository `verify.mjs`, an executable schema field, a custom merge driver or a redirect to an unregistered host. | No repository code runs in verification. No read credentials leave approved routes. Unsupported check syntax is rejected. |
| Override the course to return success, remove its output, add an unchecked incoming edge, rename it or select another course. | Under mandatory policy, the retained contract is enforced or the graph refused. An ordinary custom leg cannot confer verifier authority. |
| Move a declared branch before input verification. Separately move the PR before the last read, move the default tip before push, and move only the PR after the last read. | Input check, final read and default lease respectively reject the first three. The fourth can land the tested tree with the old PR parent; assert reconciliation if the PR remains open. |
| Accept a comment POST and lose the reply. Repeat with the process alive and after destroying the host. Interrupt `run` after a preparation push. | No blind second call. Reuse an authoritative receipt or hold before redispatch. Count writes. Repeat an accepted end, alter its digest, revoke approval and lose the lease: only the identical accepted delivery is idempotent. |
| Finish by ordinary suspension, finished self-loop or refused-chain fallback. Then suspend for `needs`. | Each completed arrival records its set and verification once. Missing proof refuses completion. The unfinished `needs` case records neither. |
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
