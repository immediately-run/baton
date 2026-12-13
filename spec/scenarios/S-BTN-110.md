---
title: "S-BTN-110 courses from their sources"
description: "The sync refuses a named config repository copy; a runner ignores it, runs a standard claim in an entry-only config repository, and releases cannot-finish:capability when the source pin leaves the default branch."
section: "§5"
order: 340
---
The sync refuses a named config repository copy; a runner ignores it, runs a standard claim in an entry-only config repository, and releases `cannot-finish:capability` when the source pin leaves the default branch. Matching and fetched pins take the snapshot's overrides; `repo init --prune` removes only unchanged copies (changes with B-549).

**Rules:** R-BTN-131, R-BTN-134
