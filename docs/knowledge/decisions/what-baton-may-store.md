---
type: Decision
title: "Baton stores filter fields, pointers and digests, never prose about the work"
description: "May I add a column for a note, a body, a finding or a list of pull requests?"
x-baton-id: what-baton-may-store
x-baton-scope: baton
sources:
  - id: fields
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/01-what-baton-is.md"
  - id: validate
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/core/validate.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Baton stores filter fields, pointers and digests, never prose about the work

No. Store what matching and the dashboard's lists read, or a pointer or digest for content that lives
elsewhere. Link to the file on the forge for the rest.[^fields]

Check the field in `src/core/validate.ts` before any SQL runs.[^validate]

**When you think you need content,** read the exceptions listed under R-BTN-33 first. Adding one is a
change to the rule and needs the owner.

[^fields]: See [R-BTN-33](../../../spec/BATON_SPEC/01-what-baton-is.md#sec-1), Baton holds filter fields, never content.

[^validate]: See [`src/core/validate.ts`](../../../src/core/validate.ts).
