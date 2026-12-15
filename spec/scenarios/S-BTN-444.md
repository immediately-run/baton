---
title: "S-BTN-444 the arena's Dibber pin"
description: "A leg's BATON_DIBBER runs the pin in .dibber/config.json, read with .baton/baton.json as one control input, else .baton/baton.json's, else the release's, and the host's override wins; repo init writes a missing pin and never overwrites one; tickets check reports two pins that differ or a malformed one."
section: "§4"
order: 310
---
With `.dibber/config.json` naming `dibber` at the commit the leg reads `.baton/baton.json` from, a leg's `BATON_DIBBER` runs that version; without it, `.baton/baton.json`'s; without either, the release's own; a host's `BATON_DIBBER` wins over all three. Under signed control, a change to `.dibber/config.json` alone is a control change: an unsigned one is not read by the leg. A pin that is not a Dibber version fails the leg as the settings' other refusals do and is a `baton tickets check` finding. `baton repo init` writes `dibber` into a `.dibber/config.json` that lacks it, `.baton/baton.json`'s value when it has one, else the release's, and leaves an existing value as it is. `baton tickets check` reports the two files naming different versions. `npm run check:dibber` in this repository runs the version `.dibber/config.json` pins.

**Rules:** R-BTN-74
