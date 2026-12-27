---
type: Lesson
title: "A guard says yes only on a positive reading, and its exemption is tested both ways"
description: "What should a safety check do on an error, an empty answer or a restart?"
x-baton-id: guards-need-a-positive-reading
x-baton-scope: baton
sources:
  - id: lessons
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A guard says yes only on a positive reading, and its exemption is tested both ways

Refuse. "Nothing said no" is not a yes: a read that raised an error once printed nothing, and the guard
took the silence for permission.[^lessons]

Test three cases that are easy to leave out:

- **the common case an exemption must not cover.** An exemption for "the pull request may live in another
  repository" was written as "`repos:` names any repository", which is true of nearly every ticket, so the
  guard was off;
- **the restart.** If the decision depends on what happened before one, persist it or refuse after
  it;
- **the empty or failed read.**

This is for checks that allow an act. Advice may fall back to saying nothing.

[^lessons]: See [Lessons](../../lessons.mdx): 2026-11-26 (an exemption switched a guard off everywhere), 2026-12-01 (a guard that reads nothing must refuse; an in-memory guard is lost).
