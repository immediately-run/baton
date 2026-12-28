---
type: Principle
title: "A rule about authority or trust is a policy knob; no rule reads a preset"
description: "Should this behaviour depend on whether the arena is `protected` or `cooperative`?"
x-baton-id: a-knob-not-a-mode
x-baton-scope: baton
sources:
  - id: policy
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/12-security.md"
  - id: arch
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/architecture.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A rule about authority or trust is a policy knob; no rule reads a preset

No. Presets only fill in the policy document. Name the one thing that varies as a knob, and have the
code read that knob.[^arch]

A rule becomes policy only if Baton, the forge or a trusted runner can enforce it. If none of the
three can, it belongs to the deployment, not to Baton.[^policy]

[^policy]: See [R-BTN-188](../../../spec/BATON_SPEC/12-security.md#sec-12-8), the arena policy.

[^arch]: See [Architecture](../../context/architecture.mdx), *Policy, not modes*.
