---
type: Question
title: "Open: nothing checks that a live runner can take a course's new requirements"
description: "I am changing what a leg `requires`. How do I know a runner can still claim it?"
x-baton-id: course-needs-and-the-live-fleet
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: skew
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/scripts/check-skew.mjs"
  - id: names
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/05-courses.md"
  - id: ticket
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/tickets/B-478.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Open: nothing checks that a live runner can take a course's new requirements

You cannot tell from the repository. Capabilities match by name against what each runner
declares.[^names] A course change once left every runner unable to take five of its legs, with
every check green.[^lesson]

`npm run check:skew` warns about new needs compared with an earlier commit, but it does not know the
fleet.[^skew]

**Not settled:** whether a check should refuse a course that nothing live can run, and where it
would run, since it needs Baton's board. The lesson records no ticket for it. B-478 covers a neighbour: it
explains such a block after the fact, for protocol messages only.[^ticket]

**Until it is settled,** list the added or renamed requirements in the pull request's body, so whoever
lands it can compare them with the live runners.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-14: a course change can make every runner ineligible.

[^skew]: See [`check-skew.mjs`](../../../scripts/check-skew.mjs).

[^names]: See [R-BTN-174](../../../spec/BATON_SPEC/05-courses.md#sec-5-9), capabilities are matched by name.

[^ticket]: See [B-478](../../../tickets/B-478.mdx).
