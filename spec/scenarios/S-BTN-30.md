---
title: "S-BTN-30 signed requests"
description: "Replayed, stale, revoked, cross-host and commit-namespace signatures are unauthenticated, and a non-administrator on an administrator route forbidden; fresh ones pass with and without a body, for every key type. On a signed runner heartbeat or read, X-Runner-Secret passes and X-Worker-Secret is unauthenticated even beside it."
section: "§11"
order: 10
---
Replayed, stale, revoked, cross-host and commit-namespace signatures are `unauthenticated`, and a non-administrator on an administrator route `forbidden`; fresh ones pass with and without a body, for every key type. On a signed runner heartbeat or read, `X-Runner-Secret` passes and `X-Worker-Secret` is `unauthenticated` even beside it.

**Rules:** R-BTN-13, R-BTN-14
