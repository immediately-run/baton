---
type: Lesson
title: "Tests from one commit do not cover an older runner or an older sync"
description: "My change alters what a leg, the runner, the sync or the server say to each other. What else must I check?"
x-baton-id: version-skew
x-baton-scope: baton
sources:
  - id: lessons
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: rollout
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/DEVELOPMENT.md"
  - id: pins
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/scripts/check-pins.mjs"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# Tests from one commit do not cover an older runner or an older sync

Assume the other side is older. The server deploys on merge, runners run a pinned CLI, and the sync runs
the commit pinned in `.github/workflows/baton-sync.yml`. A test suite runs all of them from one tree and
sees none of this.[^lessons]

- Run `npm run check:skew`. It compares with an earlier commit and warns about new runner needs; it
  does not contact the fleet.[^rollout]
- **A sync-side change is not live when it merges.** It is live when the workflow's pin moves. A leg may
  not edit `.github/`, so say in the pull request that the pin needs moving. `npm run check:pins`
  reports a lagging pin.[^pins]
- Roll out the server first, then the runners, then the legs that need the new message.

B-477 and B-479 own computing and testing this properly. Do not add hand-kept compatibility lists.

[^lessons]: See [Lessons](../../lessons.mdx): 2026-11-25 and 2026-12-06 (the sync's pin), 2026-12-03 (an old runner lost three questions).

[^rollout]: See [DEVELOPMENT.md](../../../DEVELOPMENT.md), *Rolling out protocol changes*.

[^pins]: See [`check-pins.mjs`](../../../scripts/check-pins.mjs).
