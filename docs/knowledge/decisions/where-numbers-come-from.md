---
type: Decision
title: "Ticket, rule, scenario, gate and migration numbers come from Baton, not from the tree"
description: "How do I choose the next `S-BTN`, `R-BTN` or migration number?"
x-baton-id: where-numbers-come-from
x-baton-scope: baton
sources:
  - id: sequences
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/04-tickets-syncs-board.md"
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Ticket, rule, scenario, gate and migration numbers come from Baton, not from the tree

Run `baton tickets next <kind>`, where the kind is `rule`, `scenario`, `gate` or `migration`, before the
branch names the number anywhere. File a ticket with `dibber new`, which asks the same
sequences.[^sequences]

Do not `POST` to the sequence yourself. The caller supplies the floor, the highest number git already
holds; a bare call on a fresh sequence starts from 0 and collides.[^lesson]

**With no key or no reachable Baton,** the command falls back to the next free number git shows and
says so. Another open branch may have taken the same one, so mention it in the pull request.

[^sequences]: See [R-BTN-199](../../../spec/BATON_SPEC/04-tickets-syncs-board.md#sec-4-3).

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-15: a raw call needs the store's highest number as its floor.
