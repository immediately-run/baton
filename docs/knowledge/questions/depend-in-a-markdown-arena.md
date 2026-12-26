---
type: Question
title: "Open: an owner cannot answer `depend` where tickets are Markdown files"
description: "Why is `depend` refused although the ticket already lists the prerequisite?"
x-baton-id: depend-in-a-markdown-arena
x-baton-scope: baton
sources:
  - id: check
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/core/conditions.ts"
  - id: post
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/defaults/sync.ts"
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: ticket
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/tickets/B-564.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Open: an owner cannot answer `depend` where tickets are Markdown files

The check reads the stored `depends_on`.[^check] For a course with a start leg in a Markdown arena, the
sync posts that field empty and carries each prerequisite in `depends_at`.[^post] The two never
meet, so the answer is refused whatever the ticket says.

**Not settled:** whether the check should read `depends_at`, or the sync should fill `depends_on` again. The
lesson names no ticket for it.[^lesson] B-564 turns the question into a person's leg, but its exit
criterion still refuses `depend` "while the synced ticket posts no `depends_on`", so the same mismatch would
carry over.[^ticket]

**Until it is settled,** do not answer `go-on` or `park` to get past the refusal. They mean something
else.

[^check]: See [`src/core/conditions.ts`](../../../src/core/conditions.ts), `resolve`: the `DEPENDENCY` branch.

[^post]: See [`src/defaults/sync.ts`](../../../src/defaults/sync.ts), `scopedDependencies`.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-15, both `depend` entries.

[^ticket]: See [B-564](../../../tickets/B-564.mdx), its first exit criterion.
