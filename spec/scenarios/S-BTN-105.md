---
title: "S-BTN-105 one leg overridden"
description: "A <leg>.run.mjs in the config repository replaces that leg's run on a sourced course, at the snapshot; the standard close still writes the result."
section: "§5"
order: 220
---
A `<leg>.run.mjs` in the config repository replaces that leg's run on a sourced course, at the snapshot; the standard `close` still writes the result.

Baton's generated course bundles can lag the source. The repository check reports stale bytes
that match a build from the default branch's first-parent history and rejects edits that do not.
A separate refresh PR updates only the generator's outputs and preserves the home course's own
graph and instructions. The owner lands the refresh before runners see the bundled changes.

**Rules:** R-BTN-134, R-BTN-131, R-BTN-184
