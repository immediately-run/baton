---
type: Principle
title: "Code that knows what a leg means goes in `src/defaults/`, never in `src/core/`"
description: "Does this change belong in the core, in the default courses or in the runner?"
x-baton-id: core-or-course
x-baton-scope: baton
sources:
  - id: where
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/architecture.mdx"
  - id: boundary
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/test/unit/boundary-host.test.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Code that knows what a leg means goes in `src/defaults/`, never in `src/core/`

Ask what the code has to know:

| It needs to know | It belongs in |
|---|---|
| tickets, stations, legs, leases, gates, as opaque names | `src/core/` |
| what `review`, a pull request or a finding means | `src/defaults/` |
| how to start an agent, or how to reach its executor | `src/runner/` |
| Cloudflare or Node | `src/cloudflare/`, `src/local/` |

Core imports nothing from `src/defaults/`, names no platform and runs no repository code.[^where]
Tests check the imports and the platform names,[^boundary] so a change that needs an exemption
from them is usually in the wrong place.

[^where]: See [Architecture](../../context/architecture.mdx), *Where code lives*.

[^boundary]: See [`boundary-host.test.ts`](../../../test/unit/boundary-host.test.ts), and `boundary.test.ts` beside it.
