---
type: Principle
title: "Baton refuses only to protect the lock; everything else is advice"
description: "Should this new check refuse a claim or an advance, or only warn?"
x-baton-id: refuse-or-advise
x-baton-scope: baton
sources:
  - id: gates
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/01-what-baton-is.md"
  - id: values
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/values.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Baton refuses only to protect the lock; everything else is advice

Make it advice unless letting it through would break the lease: two holders, a stale fence, a run past
its limit. Accept the act and record the override. Only the matching rules of §6 refuse, at a
claim and at an advance.[^gates]

A check on the *quality* of the work, or on whether a runner really has a capability it declares, is
not Baton's to enforce. A capability is its claimant's own statement.[^values]

**When this does not settle it.** An arena can opt into protected landing through its policy, and an
owner can bar work with a bar or a barred tag. Those are existing mechanisms: use them rather than
adding a new refusal.

[^gates]: See [R-BTN-45](../../../spec/BATON_SPEC/01-what-baton-is.md#sec-1), Baton advises; its gates protect the lock, not the work.

[^values]: See [Values](../../context/values.mdx), 2 and 12.
