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
The consumer checks again before use. A hash in JSON tells the consumer what to look for.
It gives Git no reason to transfer the object.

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

The runner captures start observations before repository code executes, bound to the run
and repository identity. If the mapping is absent or ambiguous, the leg cannot start under
that constraint. A result cannot supply its own baseline. A changed head alone does not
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

1. **Start.** Pin the contract, required policy checks and actual input versions to this run.
   Fetch and check inputs before invoking the consumer, including on a same-claim chain.
   Recheck the standard observations and mutable facts such as a branch tip against the
   recorded value. Change and ancestry relative to the producer's start are historical
   predicates; never substitute the consumer's start for the producer's. Supply the verified
   inputs to the leg. Scratch verification stores never serve as the handoff.
2. **Before publication.** Validate the proposed move, names, presence, schema, bounds, URI
   reach and already supplied values. A pointer whose bytes are published by `close` can
   only be checked structurally here; its contents remain unverified. Freeze this result.
   Channel and direct script returns use the same path. A rejected channel proposal remains
   correctable under R-BTN-106 until the runner accepts the ending.
3. **Publish.** Run the existing executor's `close` and any required `handoff` under their
   existing rules. They cannot alter the frozen outputs or supply a verification verdict.
   Preserve the scope audit on every exit. A write may already have occurred if a later
   check fails.
4. **Verify and report.** After the last publishing call and before reporting success, check
   the complete frozen outputs against §3 and §4. Bind the report to the arena, ticket,
   claim nonce, run, outcome, pinned course and contract versions, policy version, check
   versions and digest of the exact output envelopes (SHA-256 over RFC 8785 canonical JSON
   of the array sorted by unique output name). Record the start ref and tip used by any
   historical predicate as part of the holder's evidence. The runner constructs this binding;
   the leg never does. Core recomputes the binding from the complete submitted set and its
   run record and rejects missing, stale or mismatched reports atomically with the arrival.
   A successful observation remains the holder's statement. It grants no additional
   attestation authority and never substitutes for sync confirmation.
5. **All completion paths.** Apply step 4 to finishing `advance`, terminal `end`, and
   completed suspensions including self-loops. Extend the §9.4 wire format for a suspension
   that finishes a run with outputs; today it cannot carry that set. A release or unfinished
   suspension produces no verified arrival. A failed check cannot be bypassed by choosing
   another reporting path, spooling an end, publishing a marker or importing it at sync.
6. **Use.** The consumer needs a working copy of the object in its own execution environment.
   A shipped helper obtains it there from the verified inputs and verifies its ID **before
   the first read**. For derived trees it repeats the recipe there. Recheck mutable facts at
   consequential writes using the existing lease or compare-and-set. Verification observes
   a point in time; branch deletion, force pushes and credential revocation remain possible.

**Migrating `create-pr`.** Today's `fixHead` is a result field consumed by `close`, and
`Baton-Tested-Tree` is a marker trailer. Neither automatically passes through the declared
output validator. The course must emit the corresponding typed envelopes, bind `fixHead`
to the verified remote tip on the branch path, and declare the derived tree as an input of
`merge`. Where a shared path also handles sibling-only or red gates, use an optional output
and input with the home gate check below, or split the paths to enforce presence through
the graph. Only the latter gives a mandatory presence check independent of course code.
The generic verifier never parses arbitrary trailer text or invents outputs from a leg's name.

A home merge must refuse a missing derived output. A green gate supplying it must bind `tested` to the empty
marker's parent, `base` and `tree` to its trailers, and the live marker to Baton's recorded
gate evidence. A valid merge of two unrelated public commits is insufficient. Before
`changesBaton`, `merge` reconstructs and verifies in its own checkout. Keep the final
head, base, CI, agent clearance, parent order, push lease and human control checks in
[S-BTN-439](../scenarios/S-BTN-439.md) and [S-BTN-447](../scenarios/S-BTN-447.md).
A moved base requires a new gate. A valid handoff followed by a missing local tree in
the consumer is a consumer defect; preserve the producer's successful record.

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
bodies or raw command lines. Preserve enough evidence to reconcile a published effect.
Persist the frozen result and publication phase under the run identity before calling
`close`. After a confirmed publication retry only observation or delivery of the identical
report. If a crash leaves publication uncertain, reconcile against the recorded identity
before any further write. Hold for a person when that cannot be done safely. A new claim
must not repeat an unresolved external effect automatically. Losing the lease still fences
the old holder. No rollback push is authorized.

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
| Repeat §1 with divergent commits, a fresh bare remote and two independent clones. Delete the producer. Assert the tree is absent before the first consumer operation. | `std:git.tree@1` naming the marker and scratch tree fails. `std:git.merge-tree@1` succeeds; ordinary PR lands the exact tree and parents, control PR posts the resolved diff and stays open. Removing reconstruction before the diff makes the test fail. |
| Seed the verifier's apparent home with the right blob, a local-only branch, a linked worktree or alternates. | No local hit supplies remote proof. Repeat with a real push as the positive control. |
| Return an existing but unrelated head, wrong repository with the same path, swapped parents, wrong tree, or conflict output containing a valid ID. | Each applicable identity, mapping, ancestry or recipe check fails. A genuine allowed independent branch passes only its declared predicates. |
| Use a custom refinement, hide a typed artifact under `$ref`, omit a required output, or submit a different result after `close`. | Inherited checks still run. Unsupported nesting and missing or substituted declarations cannot pass. |
| Add a repository `verify.mjs`, an executable schema field, a custom merge driver or a redirect to an unregistered host. | No repository code runs in verification. No read credentials leave approved routes. Unsupported check syntax is rejected. |
| Override the course to return success, remove its output, add an unchecked incoming edge, rename it or select another course. | Under mandatory policy, the retained contract is enforced or the graph refused. An ordinary custom leg cannot confer verifier authority. |
| Move the branch after publication, then between input verification and push. | Input check catches the first move; the final write guard catches the second. Neither lands stale work. |
| Lose a response after `close`, restart the runner, repeat an end, change its digest, revoke approval, or let the lease expire. | One external effect at most for the reconciled run. Identical accepted reports are idempotent. Stale or changed reports cannot advance. |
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
4. Can a successor runner reconcile a lost publication using only durable state after
   destruction of the entire host? Require a demonstrated recovery path or a hold before
   allowing a non-idempotent publisher.

On adoption, move each part to its owning rule, update the claim and end wire contracts
and protocol fixtures, and promote the cases above to scenarios and verification gates.
The merge bug needs its own regression test even if the general proposal is declined.
