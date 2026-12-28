---
type: Lesson
title: "Read a fact from the component that owns it; do not count or copy it"
description: "Can the runner, a stub or the dashboard work out a run number, a limit or the next leg itself?"
x-baton-id: do-not-recount
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Read a fact from the component that owns it; do not count or copy it

No. Read it at the moment of use from its owner: Baton for runs, positions and next legs, the
course file for limits. In one day the runner's own count of a claim's runs drifted, and a stub carried a
review limit of 3 while the course file said 8.[^lesson]

Test with the course as shipped as well. A fixture course with its own numbers cannot show that two
shipped files disagree.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-11-24: four failures, one shape.
