---
type: Decision
title: "A ticket's pull request edits no file another ticket might edit"
description: "An exit criterion or a reviewer asks for a changelog, history, index or generated-bundle edit. Do I make it?"
x-baton-id: shared-files-in-a-ticket-pr
x-baton-scope: baton
sources:
  - id: targets
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/context/architecture.mdx"
  - id: leg
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/.baton/courses/create-pr/legs/implement.md"
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A ticket's pull request edits no file another ticket might edit

Not in a course leg. Put the text in the pull request's body, and say that the shared edit is left for a
person.[^targets]

Two edits are allowed, and only where one of the repository's own checks requires them of this pull
request:[^leg]

1. regenerating a generated file with the repository's command, never by hand;
2. removing from a list the entries this pull request retires.

Regenerating `.baton/courses/**` is not one of them: the owner lands that separately.

If a review insists on a shared file, say that the criterion cannot be met in the course. One ticket
spent three review rounds repeating that request.[^lesson]

[^targets]: See [Architecture](../../context/architecture.mdx), *Separate tickets never share a write target*.

[^leg]: See [The implement leg](../../../.baton/courses/create-pr/legs/implement.md), *Do not*.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-01: a review can require a file no leg may write.
