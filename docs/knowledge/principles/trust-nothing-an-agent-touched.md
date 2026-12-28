---
type: Principle
title: "Check what a leg left behind; do not infer it from an exit code or a station name"
description: "What may a stub, the runner or the sync conclude from an agent having finished?"
x-baton-id: trust-nothing-an-agent-touched
x-baton-scope: baton
sources:
  - id: boundary
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/architecture.mdx"
  - id: lessons
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Check what a leg left behind; do not infer it from an exit code or a station name

Conclude nothing until the thing itself has been read. The agent can write any file in its checkout,
so the machine checks what it is about to read: the ticket's schema after a leg, the pull request's
existence before `pr-open`, the answer line before the verdict.[^boundary]

Three inferences have been wrong in practice:[^lessons]

- exit 0 did not mean merged: the pull request was still open;
- a non-zero exit did not mean failed: the agent had recovered and opened its pull request;
- `reviewed` did not mean approved: it is the station a round reaches, whatever its verdict.

[^boundary]: See [Architecture](../../context/architecture.mdx), *Verification at the boundary, not separation*.

[^lessons]: See [Lessons](../../lessons.mdx): 2026-11-23 ("reviewed" is a station), 2026-11-24 (an agent's exit code), 2026-12-01 (a merge leg can merge nothing).
