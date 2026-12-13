---
title: "S-BTN-40 slow and stale syncs"
description: "A ticket runs to its end under slow, stale-checkout and held syncs and a lost delivery: every advance is accepted, no end goes stale, and a stale checkout posts nothing."
section: "§4"
order: 40
---
A ticket runs to its end under slow, stale-checkout and held syncs and a lost delivery: every `advance` is accepted, no end goes stale, and a stale checkout posts nothing. The accepted `done` moves the position immediately; a later closure read or matching evidence confirms it without changing where it stands.

**Rules:** R-BTN-62, R-BTN-10, R-BTN-39
