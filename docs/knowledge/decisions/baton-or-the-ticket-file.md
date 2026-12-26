---
type: Decision
title: "When Baton and a ticket file disagree about progress, Baton is right"
description: "The file says `open` or `done` and Baton says something else. Which one do I act on?"
x-baton-id: baton-or-the-ticket-file
x-baton-scope: baton
sources:
  - id: position
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/01-what-baton-is.md"
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# When Baton and a ticket file disagree about progress, Baton is right

Act on Baton. It owns a ticket's station, path and queued leg; no ticket file, marker, pull request or
snapshot places a ticket.[^position] Planning from the files once ranked finished tickets as
open work.[^lesson]

Check with `node cli/baton.mjs tickets check <id> --claimable`.

**What the file still decides.** Its own fields, such as the title, `requires` and prerequisites, belong to
the ticket source. A change there reaches Baton with the next sync, so a field that looks stale in
Baton may only be waiting for one.

[^position]: See [R-BTN-35 and R-BTN-39](../../../spec/BATON_SPEC/01-what-baton-is.md#sec-1).

[^lesson]: See [Lessons](../../lessons.mdx), 2026-11-27: 93 tickets where the two disagreed.
