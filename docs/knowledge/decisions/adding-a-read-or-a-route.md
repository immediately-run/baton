---
type: Decision
title: "A read starts with an entry in the action registry; other routes follow their neighbours for now"
description: "How do I add an endpoint, and who authorizes it?"
x-baton-id: adding-a-read-or-a-route
x-baton-scope: baton
sources:
  - id: reads
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/core/reads/index.ts"
  - id: registry
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/core/actions.ts"
  - id: arch
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/architecture.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A read starts with an entry in the action registry; other routes follow their neighbours for now

**A read** takes three steps: an entry in `src/core/actions.ts`, a `ReadRoute` in the matching module
under `src/core/reads/`, and one line in `READS` if the module is new. The dispatcher then resolves the
principal, refuses the wrong caller and answers `304`. Neither `front.ts` nor `baton.ts`
changes.[^reads]

**A write a dashboard session may call** also needs its registry entry, or the front will not admit the
cookie. Run `npm run check:actions` after touching the table.[^registry]

**Any other route** (the runner's, the sync's, an administrator key's writes) is not in the registry
yet, which is B-422's work. It checks its own principal in `src/core/baton.ts`: copy the nearest
neighbour, and do not start a second registry.[^arch]

[^reads]: See [`src/core/reads/index.ts`](../../../src/core/reads/index.ts), *How to add a read*.

[^registry]: See [`src/core/actions.ts`](../../../src/core/actions.ts), *What is not here yet*.

[^arch]: See [Architecture](../../context/architecture.mdx), *One registry, one check*.
