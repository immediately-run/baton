---
type: Lesson
title: "A migration that rebuilds a referenced table must insert the rows back under the parent's own name"
description: "How do I change a CHECK or a column on a table other tables reference?"
x-baton-id: rebuilding-a-table
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: test
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/test/unit/migrations-0061.test.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A migration that rebuilds a referenced table must insert the rows back under the parent's own name

Copy the rows to a scratch table, drop the original, create it again **under its own name**, and `INSERT`
the rows back. Do not create the new table under a temporary name and rename it into place.[^lesson]

Under `PRAGMA defer_foreign_keys = ON`, dropping the parent counts every child row as a violation. Only
an insert into the parent takes that count back off; a rename does not. The commit then fails, but only
on a database where the table is in use. Production served nothing for two days this way.

**Test it on populated rows,** with a child that references the parent and foreign keys on, and read the
result in a later request.[^test]

A migration that has already committed anywhere stays as it is; write a new one.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-11-21: migration 0061 could not commit on a database in use.

[^test]: See [`migrations-0061.test.ts`](../../../test/unit/migrations-0061.test.ts).
