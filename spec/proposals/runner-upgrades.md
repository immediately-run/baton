---
title: "Proposal: replace a CLI runner while its legs keep running"
description: "A private SQLite store, a fenced transfer of supervision and recovery of the original executor calls."
---

**Status:** proposed — [B-650](../../tickets/B-650.mdx), [B-651](../../tickets/B-651.mdx), [B-652](../../tickets/B-652.mdx), [B-653](../../tickets/B-653.mdx)

The Fieldhouse E2B adapter and its integration drill belong to FLDH-144.

An operator has four legs running and a verified CLI update. The operator can replace the
process now. Each agent keeps its sandbox, command, deadline and run id. The new process
reports the results and takes new claims. The agent observes no second launch, prompt or
review pass. An incompatible update leaves the original process supervising all four.

This proposes amendments to [§8.1 and §8.3](../BATON_SPEC/08-runners.md) and
[§9.2](../BATON_SPEC/09-claims.md#sec-9-2). It applies to CLI runners with a local
filesystem. Interactive sidecars keep their current contract. Baton alone grants and ends
claims. A database row grants no authority.

## Local state (§8.1, R-BTN-3, R-BTN-14)

The host gives each runner installation a stable, path-safe local name. Its private directory
is `$XDG_STATE_HOME/baton/runners/<name>/` (default `~/.local/state/baton/runners/<name>/`).
Two installations sharing a key have separate stores. Bind the store to the Baton origin,
credential identity, hostname and home checkout. Refuse mismatches and concurrent writers
before contacting Baton. Keep the current session name, runner id, secret reference and
incarnation across replacement. A deliberate new session requires settlement of the old one.

One sidecar writes `state.sqlite` under an exclusive OS lock. Use SQLite WAL on local storage,
`synchronous=FULL`, foreign keys and versioned, transactional migrations. Require owner-only
directories (0700) and files (0600), including the WAL, shared memory and backups. Reject
links and unsafe ownership. Hold machine credentials outside SQLite. Keep session secrets
in a protected host store; a missing reference blocks recovery. For migrated CLI runners
amend R-BTN-144: `BATON_STATE` names an atomically replaced, filtered JSON view. Exclude
credentials, private handles, request bodies and verified ticket text. A stale projection
cannot override the guard. Owner-only modes provide no isolation from a same-user leg;
require isolation of the store, guard and control socket for live replacement. Mask
diagnostics under R-BTN-144.

| Durable record | Fields needed after a crash |
|---|---|
| Installation and session | Binding, schema and reader versions, supervision generation, pins, drain and withdrawal state, last accepted beat and original lease parameters |
| Claim | Claim and request ids, nonce, ticket, snapshot, checkout, locks, loss flag, waiting or terminal state |
| Run and executor call | Run, sequence, session and pass ids, phase, original deadlines, context, code and executor pins, versioned opaque handle, event cursor and result reference |
| Pending work | Stable operation id, exact replayable request, reply or acknowledgement, cleanup obligations and spool cursor |

Use the existing wire identities. Commit intent before requesting a claim, allocating a
session, dispatching a call or sending a transition. Commit its outcome and next phase
together before acknowledging delivery. Never hold a transaction across I/O. On ambiguity,
consult the original operation by id or repeat only a request whose contract makes that
safe. Park an indeterminate call for reconciliation; never infer that it did not run.
Retain a saved end until settled and cleanup until confirmed independently (S-BTN-210).
Prune settled records only after all referenced work is acknowledged. Keep large logs and
results outside SQLite in bounded, protected artifacts; publish durable references only
after the bytes are durable.

## Executor contract (§8.3, R-BTN-107)

Live replacement requires an explicit executor capability with a supported handle format.
The existing optional `reattach` alone makes no promise about an outstanding `exec`.
The executor must be able to:

1. Locate a session and its exact call by stable ids after a lost allocation or dispatch
   reply. Preserve the command, input acceptance, output cursors, exit status, result,
   questions and replies independently of a runner process.
2. Transfer control to one generation. Reject stale commands, acknowledgements, renewals
   and stops. A repeated attachment observes the same running call or retained completion.
   Resume API 2 loss observation without emitting a second ready event.
3. Keep the leg channel address usable through replacement, or buffer messages for
   authenticated reconnection. Deduplicate deliveries by session, call and sequence.
   Retain completion until the runner durably accepts it. Preserve kept sessions and
   cleanup-only handles as distinct states.
4. Enforce §9.2 and R-BTN-145 while the process is absent. A host service independent
   of the replaceable process holds the stop timer and any non-transferable locks.
   Arm it before dispatch. The execution environment must expire its own authorization
   if the guard disappears or becomes unreachable. Bound this by the earliest applicable
   fence, leg and stop deadline. A replacement cannot extend those deadlines.
   Reaping uses session ownership and expiry. A vanished process id alone proves neither.

The executor supplies the mechanism. Baton needs no sandbox provider credentials. An
executor unable to satisfy any of these conditions declines live replacement.

## Replacement (§8.3, R-BTN-72)

`baton runner upgrade --instance NAME --target PATH` asks the local supervisor to activate
an already staged, host-approved build. The host verifies the immutable CLI, executor
digest and course pins independently of any repository content supplied by a leg. Only
the host operator can request this through a private control endpoint. No download,
grant change or automatic rollout is implied. SIGTERM, `wind-down` and
`--restart-when-behind` retain their existing meanings.

1. **Preflight.** Continue heartbeats and stop taking work. Check the target against
   every active and kept handle, pending operation, schema, protocol, original bundle
   and lock. Include the old binary's ability to reopen the migrated store. Refuse
   unsupported phases, an unbounded transition or insufficient lease margin with a
   masked reason. Resume normal work on refusal. A drain is a separate operator choice.
2. **Transfer.** Quiesce dispatch, reconcile in-flight replies, checkpoint all slots and
   record the target and next generation in one commit. The launcher replaces the
   process while preserving exclusive ownership. A crashed writer releases its OS lock;
   the next writer must acquire it and claim a fresh generation before controlling
   any session. The guard serializes the transfer: revoke the old generation, acknowledge
   the new generation at each executor, then admit its commands. Until acknowledged,
   permit only observation and safety stops. Never let a superseded process resume.
   A pending drain, cancellation or loss takes priority over activation.
3. **Recover.** Validate the binding and fence before a renewal. Reconcile all claims
   with an authenticated heartbeat and the original claim request ids. Reacquire the
   exact resources. Reattach to the same call, consume a saved completion, continue
   a wait, resend a saved end or finish cleanup according to phase. Never rerun a leg
   to recover its output. A legitimately lost session follows R-BTN-72.
4. **Activate.** Report readiness only when every slot is accounted for. Charge recovered
   slots against concurrency and respect the current grant and capacity. Existing claims
   retain their original code, course, executor semantics and deadlines. New claims use
   the approved target after its declarations are accepted. Resolve recovery pins from
   the host's retained, verified bundles. If the receiver cannot honor two sets of pins
   or the server cannot accept the required declarations, refuse during preflight.
   Never bypass the changed-course check by substituting the target's graph.
   Report old and new versions,
   outcome and counts without exposing handles or secrets.

## Failure and migration (§9.2, R-BTN-6, R-BTN-26)

An upgrade buys no time. Use the pre-transfer `last_ok` and the existing wall-clock fence
throughout recovery. Before sending a timeout reduction, persist R-BTN-9's conservative
minimum and shorten the independent guard's timer. Extend the guard only after persisting
an accepted heartbeat and checking its claim list. Recheck the old bound on receipt:
a response arriving after local loss cannot revive the claim. An absent, corrupt or
unverifiable record cannot authorize a write.
A lost lease stays lost even after a later successful beat. Stop the affected work and
follow the existing lease-loss protocol. The independent guard must be able to stop it
even if both binaries fail to start.

On target failure the launcher may restart the previous compatible binary against **current**
state under a new generation. Restoring a pre-transfer database over newer acknowledgements
could repeat an external action. If neither binary can recover, keep dispatch disabled,
fence at the original bounds and report the installation and recovery phase.

For the first upgrade, import one explicitly selected private JSON session under exclusive
ownership of the legacy checkout and new store. Verify identity, schema, permissions and
referenced artifacts. Stage secrets under stable private references. Commit an import
marker with the records; a restart completes the cutover once. Preserve existing spool,
fence, `--runner-state` and cleanup readers through a documented migration. Retire the
legacy writer before activation. The old path must no longer appear as another live
session during stale-session scans. Move privileged readers to the private store or a
local authenticated query; publish the filtered view only for unprivileged readers.
Refuse to start a legacy writer on a migrated installation. A legacy executor with live, non-transferable calls needs
one initial drain. Subsequent compatible replacements require none.

## Acceptance scenarios for the implementing PRs

| Case | Observable result |
|---|---|
| Migrate twice; interrupt each migration step | One session, no lost end or reset spool cursor; another installation using the same key is untouched. |
| Replace during two active calls, a kept wait and a saved end | Same claims and run ids, one launch each, unchanged deadlines, one accepted end each; only subsequent claims see the new pins. |
| Finish during the gap; lose a reply after accepting a result | Recover the exact output once; no repeated tool call, push, question, pass or advance. |
| Lose contact across the fence; revoke a grant; omit a claim | No further authorized work on the affected claim; stop and settle it under the applicable rule. |
| Race two launchers; crash before and after transfer | One controller; stale commands rejected; compatible rollback reads the latest state. |
| Break a pin, handle, schema, disk write or secret reference | Refuse safely, with a masked reason; no implicit empty store, re-key or fresh claim. Required safety stops still run. |
