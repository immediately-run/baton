---
title: "Proposal: replace a CLI runner while its legs keep running"
description: "A private SQLite store, a fenced transfer of supervision and recovery of the original executor calls."
---

**Status:** proposed — [B-651](../../tickets/B-651.mdx), [B-653](../../tickets/B-653.mdx)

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

Named CLI installations and legacy import are built in [§8.3](../BATON_SPEC/08-runners.md#sec-8-3).
The remaining journal and independent guard work builds on that store. Owner-only modes do
not isolate it from a same-user leg; live replacement requires isolation of the store, guard
and control socket.

See [§8.3](../BATON_SPEC/08-runners.md#sec-8-3) for the claim-intent and completion-receipt
recovery slice. Replay and continuation across other operation boundaries remain proposed.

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

The contract and disposable tests are in [§8.3](../BATON_SPEC/08-runners.md#sec-8-3)
and [§9.2](../BATON_SPEC/09-claims.md#sec-9-2). This proposal covers wiring those pieces
into the runner; the deployment supplies the executor adapter.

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

### Operator procedure for the opt-in launcher

Drain the old installation first. Complete any legacy session import using the
ordinary runner and stop it cleanly. The supervisor needs a named installation
and a host account isolated from leg code. Do not use shared-user local legs,
machine locks or an API 1-only executor. Keep the supervisor alive during
upgrades. A supervisor restart still requires a drain.

Keep the allocating release available through the last hook of each live session.
Use a controller that preserves the session's wrapper path for both forward replacement
and rollback. An earlier controller may have recorded the path only in a running call's
intent. Let any older kept waits without a recorded path settle before switching directories.
Do not roll back to an older controller that assumes its own wrapper path while sessions
from another release are still active. Verify a close or handoff and the resulting claim
end after the controller reports activation.

Stage immutable CLI directories, with their runtime dependencies, and a pinned
executor exporting `createCustodian`. Keep them outside the home checkout. Do
not let a leg write any part of the module search path. In the installation's
private directory (`$XDG_STATE_HOME/baton/runners/NAME`, defaulting to
`~/.local/state/baton/runners/NAME`), the operator installs `approvals.json`
as an owner-only regular file (0600). Its `initial` field is an absolute CLI
path. Its `builds` array contains one entry per approved CLI:

- `target` is the canonical absolute path to the packaged `baton.mjs`; `sha256`
  is the file digest. `tree` is the digest of its containing directory using
  the pinned executor listing algorithm (`bundleDigest`). No symlinks.
- Set `cli: true`, `protocol: 1`, `schema: 2`, `format: 1`. Use the same
  `executor` value (`pinned:/absolute/directory@sha256:DIGEST`) for each entry.
- `argv` is an array of runner arguments including explicit `--home`, `--session`,
  `--url`, `--hostname`, `--repository` and `--workflow-commit` with their values.
  Supply credentials through the normal host environment. `retained` lists the
  full approved course commit ids, including those still in use.

For Fieldhouse, place the SDK and executor settings in the same private
`E2B_LEG_SECRETS` file for both processes. Use an absolute host path outside
the checkout. Avoid service-only overrides: the controller loads that file
for probes and source sessions and receives no other provider environment.
The controller also receives the host's `BATON_RUN_TESTS_TIMEOUT_S` test bound.

Run `baton runner supervise --instance NAME` under the service manager. To approve
a later build, atomically replace the private manifest, keeping the previous build
and its pins available for rollback. The supervisor reads one snapshot per request
and keeps its original executor pin. Set `--lease-timeout-s` in each build's `argv`
if the initial lease must cover a non-renewable scoped key. Allow four minutes for
the safety fence and time since the last heartbeat. From the same account, run `baton runner upgrade --instance
NAME --target /absolute/path/to/baton.mjs`. `activated N` means the replacement
passed recovery and admission for N slots. `rolled-back N` exits nonzero and
means the previous build recovered the current records. On refusal, inspect
the runner and its lease before retrying. Never delete the database, sockets
or locks to force activation. SIGTERM requests the normal drain.
For the 0.1.17 / 0.1.18 grammar boundary, follow the
[drain-and-restart checklist](../../docs/runbooks/workflow-cli.mdx#switch-and-roll-back)
instead of requesting a live upgrade or rollback.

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

## Acceptance scenarios for the implementing PRs

| Case | Observable result |
|---|---|
| Replace during two active calls, a kept wait and a saved end | Same claims and run ids, one launch each, unchanged deadlines, one accepted end each; only subsequent claims see the new pins. |
| Finish during the gap; lose a reply after accepting a result | Recover the exact output once; no repeated tool call, push, question, pass or advance. |
| Lose contact across the fence; revoke a grant; omit a claim | No further authorized work on the affected claim; stop and settle it under the applicable rule. |
| Race two launchers; crash before and after transfer | One controller; stale commands rejected; compatible rollback reads the latest state. |
| Break a pin, handle, schema, disk write or secret reference | Refuse safely, with a masked reason; no implicit empty store, re-key or fresh claim. Required safety stops still run. |
