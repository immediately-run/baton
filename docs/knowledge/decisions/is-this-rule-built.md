---
type: Decision
title: "A rule's `status` tag says whether the code does it yet"
description: "The spec says Baton does this, but I cannot find it in the code. Is that a bug?"
x-baton-id: is-this-rule-built
x-baton-scope: baton
sources:
  - id: leg
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/.baton/courses/create-pr/legs/implement.md"
  - id: ledger
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/scripts/spec-ledger.mjs"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A rule's `status` tag says whether the code does it yet

Look at the tag after the rule's name before calling it a bug:[^ledger]

| Tag | Read it as |
|---|---|
| `built` | the code should do this; a gap may be a bug |
| `partly B-n` | some of it is missing, and those tickets own the rest |
| `specified` | decided, not built |
| `retiring` | still in the code, on its way out; build nothing new on it |

A page under `spec/proposals/` is a design, not current behaviour.

If your ticket needs the missing part and another ticket owns it, that is an undeclared prerequisite.
Follow the implement leg's procedure for one; do not build the other ticket's work into
yours.[^leg]

[^leg]: See [The implement leg](../../../.baton/courses/create-pr/legs/implement.md), *Check that the exit criteria can be built*.

[^ledger]: See [`spec-ledger.mjs`](../../../scripts/spec-ledger.mjs), `TOKEN`: the four statuses.
