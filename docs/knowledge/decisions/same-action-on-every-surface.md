---
type: Decision
title: "The credential decides what an act may do; the CLI, the API, the dashboard and MCP do not"
description: "May the dashboard allow, refuse or relax something the CLI does not?"
x-baton-id: same-action-on-every-surface
x-baton-scope: baton
sources:
  - id: credential
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/12-security.md"
  - id: intent
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/human-intent.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# The credential decides what an act may do; the CLI, the API, the dashboard and MCP do not

No. Put the rule on the action and on the principals that may call it. A surface that lacks an action
its caller's role allows is a defect, unless the registry names a mechanical reason.[^credential]

Whether a person or an agent is driving also follows from the credential, never from the channel it
came through.[^intent]

**The exception.** Four kinds of act need the key itself and cannot be taken through a session. R-BTN-186
lists them; do not extend the list in passing.

[^credential]: See [R-BTN-186](../../../spec/BATON_SPEC/12-security.md#sec-12-8), authority by credential, not channel.

[^intent]: See [Human intent](../../context/human-intent.mdx), §1 and §3.
