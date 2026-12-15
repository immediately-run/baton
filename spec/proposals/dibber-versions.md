---
title: "Proposal — Dibber versions across arenas"
description: "Each arena runs its own Dibber, and every arena talks to one Baton. Keep one Dibber pin per arena in .dibber/config.json, give Dibber the floor and recommendation R-BTN-197 gives Baton's own CLI, enforced where every ticket is filed (the coordinator's next), number the coordinator exchange, and have Baton's reader say which Dibber spec versions it reads."
---

# Proposal — Dibber versions across arenas

**Status:** tickets: none yet

Drafted on 2026-12-15 in a Claude Code session, from the owner's question there: "Dibber
versions are per arena, but they work with baton which is centralized... how could we prevent
version mismatch?" Dibber's half is filed as Dibber's DIB-45. Nothing here amends BATON_SPEC
until a ticket lands it.

## What happens now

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

## Four kinds of skew

| Skew | Example | What should govern it |
|---|---|---|
| The ticket files: one version writes them, another reads them | a key or status Baton's reader does not know | the store's `spec` (Dibber R-DIB-15), checked by Baton's reader (design 4) |
| The coordinator exchange: Dibber and the Baton CLI | DIB-41's whole ids | a protocol number in the exchange (design 3) |
| What Baton's legs and hints assume a Dibber can do | a leg told to run `dibber edit` against a 0.7.1 pin | Baton's Dibber floor (design 2) |
| A person's Dibber and the one the arena's CI and legs run | the same `dibber new` writing keys in a different order | the arena's one pin (design 1) |

## The design

### 1. One pin per arena, in `.dibber/config.json`

- **One key.** `.dibber/config.json` gains `dibber`, an exact release version
  (`"dibber": "0.8.0"`). Dibber's half (DIB-45): a `dibber` older than the pin refuses to write
  a ticket, names the pin and prints the command that runs it; a newer one warns.
- **Baton reads it.**
  - A leg's `BATON_DIBBER` takes the pin from `.dibber/config.json` (R-BTN-74), falling back to
    `.baton/baton.json`'s `dibber` and then to the release's own.
  - `baton tickets check` reports the two files naming different versions.
  - `baton repo init` writes the key when it is missing, as it writes `coordinator` today, and
    never overwrites it.
- **The arena's own scripts read it too:** `check:dibber` runs the pinned version, not a copy of
  the number.

### 2. A Dibber floor and recommendation, the R-BTN-197 way

- **The client says what it is.** When Dibber runs `coordinator.next` or `coordinator.status`, it
  sets `DIBBER_CLIENT=dibber/<version>` in the command's environment. Baton's
  `tickets next|status --coordinator` sends it on as `Dibber-Client: dibber/<version>`; a request
  without the header is compared as `0.0.0`, as R-BTN-197 compares a CLI that sends none.
- **Baton says what it serves.** The responses to those routes carry
  `Dibber-Client-Versions: min=<version>, recommended=<version>`:
  - `min` is a constant in Baton's code;
  - `recommended` has a default in the code, which an administrator may raise.
- **Below `min` is a refusal at filing.**
  - `next` answers `dibber-too-old` (§14) before allocating a number. Every ticket is filed
    under an id from `next`, so a Dibber below the floor cannot file one.
  - The CLI exits non-zero with one line naming the versions, which Dibber shows as the
    coordinator's reason (Dibber 2431ddb surfaces its stderr).
- **Below `recommended` is a warning.** The status answer carries
  `"dibber": {"min": …, "recommended": …}`, and `dibber list` prints it once.
- **The pin is held to the same floor where Baton runs Dibber itself:**
  - a leg whose pin is below `min` ends unsupported before its agent starts;
  - the state read lists each arena whose pin is below `recommended`, as it lists old runners.
- **`min` rises only after notice:** 14 days at `recommended` or higher, as for the CLI.
  `min` starts at `0.0.0`, so landing this refuses no one.

### 3. A coordinator protocol number

- **Numbered.** The exchange that Dibber's R-DIB-4 specifies is protocol 1: `next`'s last line
  a whole id or a number, and `status`'s JSON.
- **Dibber says which it speaks.** Dibber sets `DIBBER_COORDINATOR_PROTOCOL=<n>` when it runs
  either command; a Dibber that sets none speaks 1.
- **Baton answers in that protocol or refuses.** Baton's `--coordinator` commands answer in the
  protocol asked for, or refuse with the protocols they speak, and `status` names the one it
  answered in (`"protocol": 1`).
- **A change is a new number.** A change like DIB-41's is protocol 2, served beside 1 for as long
  as `min` allows a Dibber that speaks only 1. A Dibber that speaks 1 then gets the bare number it
  reads, instead of an id it refuses. This is independent of tool versions.

### 4. Baton's reader states the Dibber spec versions it reads

- **Baton reads `spec`.** `storeSettings` reads `.dibber/config.json`'s `spec` as well as `store`
  and `prefix`.
- **The sync holds the store to the versions Baton's reader knows:**
  - a newer major version holds the sync, with an outcome naming the versions, since the files
    may read differently (R-DIB-15);
  - a newer minor version posts, with a condition that names it, since a minor version only adds.
- **Without `spec`:** the store is read as the reader's own version, as R-DIB-15 says.

### 5. Upgrades go one way

- A Baton release raises `recommended` to the Dibber it was tested with.
- The state read and the dashboard list the arenas below it.
- Each arena moves its pin by PR, a one-line change to `.dibber/config.json` that its CI checks
  with the new version.
- No client installs, fetches or switches a Dibber on its own, as R-BTN-197 says of the CLI.

## What changes in the spec

- [R-BTN-74](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2): the pin a leg runs, read from
  `.dibber/config.json`; `baton repo init` writes the key; the store's `spec` is read and held
  (design 4).
- [R-BTN-197](../BATON_SPEC/11-people.md#sec-11-3): `Dibber-Client` and
  `Dibber-Client-Versions`, `min`, `recommended`, the notice, and the arenas listed below
  `recommended`.
- [R-BTN-199](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-3): `next` refuses `dibber-too-old`;
  the `--coordinator` commands' protocol numbers.
- §14: the error code `dibber-too-old`. Scenarios for each refusal and warning, numbered when a
  ticket lands them.

## Decisions

Recommendations first.

- **D1. Where the pin lives.** (a) `.dibber/config.json`, read by Dibber, Baton and the arena's
  scripts alike; (b) `.baton/baton.json`, as now, with Dibber reading Baton's file. Recommend
  (a): a Dibber store without Baton can pin too, and Dibber needs no knowledge of Baton's files.
- **D2. Exact version or range.** (a) An exact version; (b) a semver range. Recommend (a): CI,
  legs and people then run the same bytes, and a range lets a person's newer Dibber write what
  the leg's would not.
- **D3. Where the floor bites.** (a) Refuse `next`, and end a leg whose pin is below `min`;
  (b) warn only. Recommend (a): `next` is the one call every filing makes, and the refusal
  rises only after 14 days' notice.
- **D4. A protocol number apart from versions.** (a) Yes; (b) derive the protocol from the
  `Dibber-Client` version. Recommend (a): Dibber stores without Baton, and other coordinators,
  read the same exchange, and a number says what changed.
- **D5. A newer `spec` at sync.** (a) Hold on a newer major, warn on a newer minor; (b) warn on
  both; (c) hold on both. Recommend (a), following R-DIB-15's meaning of major and minor.

### Rejected alternatives

- **One Dibber for every arena, in lockstep.** A Dibber release would become a fleet-wide
  deploy, and one arena's schema could block the rest.
- **Baton installs or updates Dibber itself.** That has the central service choose code that
  runs in every arena; R-BTN-197 already rejects it for Baton's own CLI.

## How this would have caught DIB-41

- Baton's coordinator moved to whole ids as protocol 2.
- An arena pinned below 0.6.0 sent no protocol number, so Baton answered `next` in protocol 1,
  with the bare number that Dibber reads, and filing kept working.
- The state read listed the arena as below `recommended` until its pin moved.

## Order

1. Dibber DIB-45: the `dibber` key and its check, and `DIBBER_CLIENT` and
   `DIBBER_COORDINATOR_PROTOCOL` on coordinator commands. This harms nothing alone: today's Baton
   ignores both variables.
2. Baton:
   - read the pin and `spec`;
   - forward `Dibber-Client`, and state `Dibber-Client-Versions` with `min` at `0.0.0`;
   - number the `--coordinator` exchange as protocol 1.
3. Raise `recommended` to the first Dibber that sends its version; raise `min` 14 days later.
