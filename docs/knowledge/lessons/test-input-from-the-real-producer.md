---
type: Lesson
title: "Build a test's input with the code that produces it in production"
description: "The scenario is green and production refuses the same request. What did the test miss?"
x-baton-id: test-input-from-the-real-producer
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: sync
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/defaults/sync.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Build a test's input with the code that produces it in production

Probably the shape of its input. One scenario posted a ticket with `depends_on` filled in. The real sync had
stopped sending that field, so the check it covered failed for every real ticket while the
scenario stayed green.[^lesson]

For a test of a claim, an answer or a gate that reads the ticket row, make the board post with the sync's
own code.[^sync] For a message, use the sender's builder. Hand-written input is fine for
testing that a malformed post is refused.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-15: the refused `depend`, explained.

[^sync]: See [`src/defaults/sync.ts`](../../../src/defaults/sync.ts), the board post.
