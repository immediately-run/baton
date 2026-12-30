---
title: "Operator work: discovery, MCP and join requests"
description: "Owners can claim eligible work in the CLI. This proposal covers finding work, taking it over MCP and asking a runner to start a joinable session."
---

# Operator work

**Status:** Partly built. Remaining work: [B-330](../../tickets/B-330.mdx), [B-331](../../tickets/B-331.mdx), [B-332](../../tickets/B-332.mdx), [B-333](../../tickets/B-333.mdx).

An arena owner who knows the ticket can already run `baton session claim <arena>:<ticket>`
in a checkout. The leg must admit sessions and pass the claim gates. The CLI keeps the
lease and installs the push fence. See [the CLI commands](../BATON_SPEC/11-people.md#sec-11-3)
and [S-BTN-418](../scenarios/S-BTN-418.md). The sections below keep the numbering used by
the implementation tickets.

## What works today

### 3. Operator legs: OP applies to the legs a person works

The course's `operator_legs` and the scope of `human-operator` are implemented (B-329).
See [R-BTN-121](../BATON_SPEC/05-courses.md#sec-5-6) and
[S-BTN-413](../scenarios/S-BTN-413.md), including the case where a course has no operator legs.

### 4. `human-operator` is met by a person

An owner's session claim (B-328) meets `human-operator` and capabilities supplied by
the executor. Host requirements still apply. See
[R-BTN-372](../BATON_SPEC/09-claims.md#sec-9-1),
[S-BTN-414](../scenarios/S-BTN-414.md) and [S-BTN-415](../scenarios/S-BTN-415.md).
Member-key support belongs to [B-338](../../tickets/B-338.mdx).

## Remaining work

### 5. Operator work: what a person could take now

B-330 would expose [R-BTN-373](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6)
through `baton session work`. Show the caller's eligible legs, their own claims and
requests, and optionally blocked legs with reasons. Listing work reserves nothing.
See [S-BTN-416](../scenarios/S-BTN-416.md).

### 6. Two ways to work one

**A. In the person's own session.** The CLI path works today. B-331 would add discovery
and claim tools for a person's [MCP credential](../BATON_SPEC/11-people.md#sec-11-3).
Delegated keys cannot take session claims. See [S-BTN-419](../scenarios/S-BTN-419.md).

**B. In a runner's sandbox.** A join request (B-332) would let a person ask a runner
to start a queued operator leg. Only an owner or administrator dashboard session acting
as `human` could make that request. The proposed `baton leg request` prints the dashboard
address; MCP gets no request tool. A runner still needs the grant and a joinable session.
The runner holds the claim and its acts stay agent-driven. See
[R-BTN-374](../BATON_SPEC/08-runners.md#sec-8-3) and [S-BTN-417](../scenarios/S-BTN-417.md).

### 7. What the dashboard draws

B-333 would offer **Take into my session** (copy the CLI command) and **Start and join**
on the operator-work screen. The request page would show progress and offer **Open leg
page** once the runner reports a target the requester may open. A browser holds no checkout.

## Fieldhouse

The runner must be able to host an interactive leg. The request page should explain
when the reported target is reachable only from the deployment's private network.
Joining a running session through [R-BTN-113](../BATON_SPEC/08-runners.md#sec-8-3)
is separate from requesting a new run.

## Why it was rewritten (2026-12-08)

The design uses an existing personal credential and the same lease as other work.
The [rewrite rationale](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/operator-work.md#why-it-was-rewritten-2026-12-08)
records why a separate operator identity and launcher were dropped.

## Decisions taken here

The person can hold the claim directly or join a runner that holds it. Those paths
have different actors; [human intent](../../docs/context/human-intent.mdx) explains
how Baton attributes each act.

## Amends

The remaining [tables and routes](data-model-and-api.md#session-claims-operator-work-and-join-requests)
cover the work list and join requests. The current owner-key endpoints are in
[§14](../BATON_SPEC/14-api.md#sec-14).

## Open decisions

The [original design and owner decisions](https://github.com/immediately-run/baton/blob/5476290ad4def77d794840c0858cdb4bd76e5705/spec/proposals/operator-work.md)
record the sign-in alternatives, the restriction on who can request a join and why
assignment is shown without filtering the list.
