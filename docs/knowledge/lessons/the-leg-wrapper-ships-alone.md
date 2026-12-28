---
type: Lesson
title: "The leg wrapper runs as one file, with nothing beside it"
description: "May `legProcess.mjs` import a module, and why does it work here and fail in a sandbox?"
x-baton-id: the-leg-wrapper-ships-alone
x-baton-scope: baton
sources:
  - id: rule
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/08-runners.md"
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: test
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/test/unit/runner-bundle.test.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# The leg wrapper runs as one file, with nothing beside it

The source may import siblings, because the build bundles them. What ships must need nothing beside
it: an executor copies that one file into the sandbox.[^rule]

An import that survived the build once broke every call on a host while every test passed, because the
tests ran the wrapper from the source tree.[^lesson]

After changing the wrapper or its build, test the built file from an otherwise empty
directory.[^test]

[^rule]: See [R-BTN-133](../../../spec/BATON_SPEC/08-runners.md#sec-8-4), repository code runs through the wrapper.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-11-26: a wrapper that works beside its sibling.

[^test]: See [`runner-bundle.test.ts`](../../../test/unit/runner-bundle.test.ts).
