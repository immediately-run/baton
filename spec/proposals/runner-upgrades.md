---
title: "Runner upgrades: recovery across controller replacement"
description: "The supervised CLI upgrade is opt-in. Remaining work covers stale requests, unsettled outcomes and recovery trials."
---

# Runner upgrades

**Status:** Partly built. Recovery and verification: [B-698](../../tickets/B-698.mdx), [B-699](../../tickets/B-699.mdx), [B-700](../../tickets/B-700.mdx), [B-701](../../tickets/B-701.mdx), [B-702](../../tickets/B-702.mdx), [B-703](../../tickets/B-703.mdx).

## Can I upgrade during a leg?

Only a supervised installation with an isolated host, a compatible recoverable executor
and host-approved builds can attempt live replacement. Ordinary runners, the built-in
executor and installations requiring machine locks must drain. Restarting the supervisor
also requires a drain. See the [operator procedure](../../docs/runner-state.mdx#supervised-cli-upgrades).

B-650 through B-653 added [private state](../scenarios/S-BTN-453.md),
[interrupted-operation recovery and supervised activation](../BATON_SPEC/08-runners.md#sec-8-3)
and the [lease guard](../BATON_SPEC/09-claims.md#sec-9-2).
[S-BTN-454](../scenarios/S-BTN-454.md) describes the disposable recovery drill.
Deployment-specific isolation and executor support still need separate verification.
The Fieldhouse E2B adapter and its integration drill belong to FLDH-144.

## What activation still needs to prove

An activation result alone cannot show whether every old request settled, or whether
the last hook, claim end and cleanup all succeeded. The follow-up work separates those
questions:

| Failure to exercise | Proposed check |
|---|---|
| An old controller's request reaches Baton after transfer. | Fence the previous controller inside Baton's transaction (B-698). |
| A reply is lost, or a claim disappears from the next heartbeat. | Retain the exact outcome through confirmation and reconcile pending ends and executor cleanup before admitting work (B-699, B-700). |
| A trial restarts midway through transfer. | Preserve the limit of one transferred call and one new claim across restarts, then demonstrate settlement with packaged CLIs (B-701, B-702). |
| A forge accepts a comment or draft promotion but the reply is lost. | Exercise recovery without repeating the external effect (B-703). |

The [original design and acceptance cases](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/runner-upgrades.md)
describe the intended end-to-end recovery guarantees.
