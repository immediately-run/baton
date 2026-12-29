---
title: "S-BTN-281 a session's resync and accept"
description: "POST /v1/repositories/{repository}/resync dispatches the arena's sync once and logs who asked, is conflict within the dispatch window, refuses force and sha by name, refuses retired and unknown arenas as R-BTN-47 specifies, and requires the dashboard's origin for a session."
section: "§11"
order: 310
---
`POST /v1/repositories/{repository}/resync` dispatches the arena's sync once and logs who asked, is `conflict` within the dispatch window, refuses `force` and `sha` by name, refuses retired and unknown arenas as R-BTN-47 specifies, and requires the dashboard's origin for a session. The legacy `POST /v1/ui/resync` alias retains those checks and stays session-only during Stage 1. `POST /v1/ui/board/accept` takes the held post; it and the shared resync route are the Sync screen's controls.
On Sync, a snapshot accepted two minutes ago can coexist with a request first
made 17 hours ago and a dispatch refusal one minute ago. Identify each independently
after refresh. A refused `unblocked` workflow does not imply a failed sync.
Explain what Resync requests, keep full commits available and distinguish pending
and accepted histories even with identical short commit prefixes. Show an unclassified
discrepancy with its event id and age. Preserve missing values on partial or older reads.
With a workflow but no dispatch adapter, Resync still records the request and does
not start the workflow. Omitted post statuses remain unknown, with no acceptance
control or timing for an unknown hold. A transient refresh failure labels the last
successful read without removing it; a scope refusal still hides it.
An observed CLI `0.1.17` exceeds advice `0.1.5` and needs no downgrade. Compare
prereleases and build metadata by semver, distinguish advisory and required updates
and withhold comparisons that lack a valid version on either side.

**Rules:** R-BTN-11, R-BTN-16, R-BTN-47, R-BTN-73, R-BTN-94, R-BTN-197
