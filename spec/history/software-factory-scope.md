---
title: "Product scope: coordinating a software factory"
description: "Why production verification belongs in Baton and ordinary design conversations stay in the user's harness."
---

# Product scope

- **2026-12-30 — Software delivery and production outcomes.**
  Rules changed: none.
  The owner: “Baton's tradeoffs are designed to make it particularly suited to
  orchestrating a software factory.” This supersedes the general orchestration goal
  in [Baton-created tickets, decision 7](../proposals/baton-born-tickets.md#sec-12).
  “Baton's responsibility starts where the ticketing system's ends: implementation
  of prescribed work.” The [product guidance](../../docs/context/product.mdx)
  leaves routine design conversations with the harness. No shipped course is retired.

  The owner agreed to keep the original ticket open for bounded operational
  verification while longer-term evaluation proceeds independently, and said:
  “I'd like to retain the focused create-pr course and create a larger course which
  invokes create-pr and then moves on to deployment, verification and monitoring.”
  The owner agreed to a child ticket for `create-pr`: “The top-level ticket
  (originating from the ticketing system) may be easily edited (dibber) or may
  require child tickets to be tracked in baton only (eg: a high-level ticket
  coming from Linear which invokes the create-pr course).” The
  [delivery proposal](../proposals/production-delivery.md) separates course
  ownership from whether the child also appears in the source.

  On composition, the owner: “There should be no fundamental difference between
  "parent" and "child" courses: this ensures composability.” The
  [call design](../proposals/conditions.md#sec-3) assigns those roles to tickets
  for one invocation. A course keeps its signature when used at another level.

  [Review round 1](../../docs/review/pr-1136-round-1.mdx) raised the case of a
  reverted release satisfying a completion prerequisite. The owner agreed to
  “distinguish dependencies on completion from dependencies on a particular
  outcome.” The proposal uses the existing predicates.

- **2026-12-30 — Execution flexibility.** Rules changed: none.
  The owner wants “the same baton server” to serve both strict arenas and
  low-stakes work on a laptop, including a cloud Codex or Claude session doing
  every leg where permitted. The owner agreed that a course can set minimum
  requirements, an arena can strengthen them and standard `create-pr` should
  remain usable with one runner. The [executor proposal](../proposals/checks-and-executors.md#sec-2-3)
  distinguishes session reuse from the fresh environments required for §12.8's
  security guarantees.
