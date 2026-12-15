---
title: "Proposal — Dibber versions across arenas"
description: "Why Baton holds the Dibber each arena runs to one pin, a floor and a recommendation, a numbered coordinator protocol and a checked store format version, and the order in which B-629, B-630, B-631 and Dibber's DIB-45 land it. The rules are R-BTN-74, R-BTN-199 and R-BTN-376."
---

# Proposal — Dibber versions across arenas

**Status:** tickets: B-629, B-630, B-631

Drafted on 2026-12-15 in a Claude Code session, from the owner's question there: "Dibber
versions are per arena, but they work with baton which is centralized... how could we prevent
version mismatch?" The owner ruled its five decisions the same day, and the design is now
specified in its owning rules: the pin and the store's format version in
[R-BTN-74](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2), the coordinator protocol in
[R-BTN-199](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-3), and the floor, the recommendation
and the `baton.dibber` notice in [R-BTN-376](../BATON_SPEC/11-people.md#sec-11-3). The rulings
and the rejected alternatives are in the history's *Decisions in full*. This page keeps what
the rules do not: why, and the order of the work. Dibber's half is Dibber's DIB-45.

## What the code does until the tickets land

- **Where an arena names a Dibber.** An arena can name its Dibber in up to four places, and none
  of them is checked against the others:
  - `.baton/baton.json`'s `dibber`: the version a course leg runs
    ([R-BTN-74](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2); `dibberVersion` in
    `src/defaults/dibber.ts`). It falls back to the release's `DIBBER_VERSION`. This repository
    pins `0.7.1`.
  - The arena's own scripts: this repository's `check:dibber` runs `@immediately-run/dibber@0.7.1`,
    and Fieldhouse's AGENTS.md has agents run "the version `package.json` pins".
  - `.dibber/config.json`'s `coordinator.next`: the Baton CLI that Dibber runs for an id, pinned
    by `baton repo init` to its own release (`@immediately-run/baton@0.1.8` here and in Fieldhouse).
  - Whatever `dibber` a person or a local agent runs, often unpinned.
- **What has gone wrong.**
  - DIB-41: Baton's coordinator started printing whole ids (B-512), and every Dibber before
    0.6.0 refused them. The only guard is `dibberPinNote`, a note from `baton repo init` about
    one fixed version.
  - Work in this repository waits on Dibber releases reaching the pin: B-406 waits on DIB-35's
    release, and DIB-34's `dibber edit` reaches legs only once `DIBBER_VERSION` moves.
  - `hq` (B-614): a store schema written for one Dibber refuses what a later Dibber files there
    (`status: orchestrator`).
- **What guards exist.**
  - Baton's own CLI has a floor and a recommendation
    ([R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3)), and the CLI that `coordinator.next`
    runs is covered by it. Dibber is not: it never calls Baton's API itself, only through that
    CLI.
  - `.dibber/config.json`'s `spec` says which Dibber format version a store follows (Dibber's
    R-DIB-15). Baton's `storeSettings` reads only `store` and `prefix`, so its own reader of
    ticket files never compares it.

## Four kinds of skew, and the rule that governs each

| Skew | Example | Governed by |
|---|---|---|
| The ticket files: one version writes them, another reads them | a key or status Baton's reader does not know | the store's `spec`, checked at the sync (R-BTN-74) |
| The coordinator exchange: Dibber and the Baton CLI | DIB-41's whole ids | the coordinator protocol number (R-BTN-199) |
| What Baton's legs and hints assume a Dibber can do | a leg told to run `dibber edit` against a 0.7.1 pin | the floor and the recommendation (R-BTN-376) |
| A person's Dibber and the one the arena's CI and legs run | the same `dibber new` writing keys in a different order | the arena's one pin (R-BTN-74; Dibber DIB-45) |

## How this would have caught DIB-41

Had the exchange been numbered before B-512, with the bare number as protocol 1:

- Baton's CLI would have printed whole ids only in a new protocol 2.
- An arena pinned below 0.6.0 sends no protocol number, so the CLI would have answered `next` in
  protocol 1, with the bare number that Dibber reads, and filing would have kept working.
- The arena's `baton.dibber` notice would have named its pin below `recommended` until its pin
  moved.

Today's output, whole ids, is protocol 1 (R-BTN-199).

## Order

1. **Dibber DIB-45**: the `dibber` key in `.dibber/config.json` and its check, and
   `DIBBER_CLIENT` and `DIBBER_COORDINATOR_PROTOCOL` on coordinator commands. It harms nothing
   alone: today's Baton ignores both variables.
2. **B-629** (Baton's server): `Dibber-Client-Versions` on every response with `min` at `0.0.0`,
   `dibber-too-old` at `next`, `recommended_dibber`, `source.dibber` accepted and noticed, the
   `dibber` claim gate and `stale_dibber`. Landing it refuses no one.
3. **B-630** (the CLI's coordinator commands), in any order with B-629: `Dibber-Client` forwarded, the
   exchange numbered protocol 1, and `status` carrying `protocol` and `dibber`.
4. **B-631** (the pin and the sync), after B-629: the pin read from `.dibber/config.json` as a
   control input, the store's `spec` checked at the sync and sent in `source.dibber` to a Baton
   that states the versions, and this repository's own pin moved into `.dibber/config.json`.
5. **The owner's acts, never a leg's.** Raise R-BTN-197's `min` to the first CLI that sends
   `Dibber-Client` and `source.dibber`, so every arena's `coordinator.next` and sync move to it
   (`client-too-old` names the versions); raise `recommended_dibber` to the first Dibber that
   sends its version; raise Dibber's `min` once it has been recommended 14 days and
   `stale_dibber` is empty.
