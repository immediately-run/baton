---
title: "S-BTN-225 the entry in force"
description: "A command naming no arena acts on the default arena; --home, BATON_HOME, a positional arena and a qualified id override it, in that order."
section: "§3"
order: 50
---
A command naming no arena acts on the default arena; `--home`, `BATON_HOME`, a positional arena and a qualified id override it, in that order. An owner reads grants with `BATON_KEY_FILE` alone; `-i` overrides it, even when the chosen key fails. An arena whose config repository's origin disagrees with the URL given, several known arenas with no default, and a malformed `~/.config/baton/homes.json` each exit 2 naming the conflict.

**Rules:** R-BTN-127
