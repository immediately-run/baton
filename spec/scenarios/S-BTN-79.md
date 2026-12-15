---
title: "S-BTN-79 schemas refused"
description: "A schema with a changed digest, outside the subset, cyclic or under the std: prefix is refused and raised, the previous kept; the same id in another arena is a separate schema."
section: "§5"
order: 180
---
A schema with a changed digest, outside the subset, cyclic or under the `std:` prefix is refused and raised, the previous kept; the same id in another arena is a separate schema.
If the first file for a course is refused with its schema, the post leaves the board unchanged but opens one `baton.course-refused`; a repeated refusal does not duplicate it, and acceptance or removal closes it.

**Rules:** R-BTN-108, R-BTN-69
