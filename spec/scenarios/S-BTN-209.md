---
title: "S-BTN-209 executor sources"
description: "A config repository's executor module runs only on a host configured home; builtin and pinned hosts ignore it and log so; a pinned bundle whose bytes do not match its digest, that holds a symlink or that imports outside itself is refused at start."
section: "§8"
order: 250
---
A config repository's executor module runs only on a host configured `home`; `builtin` and `pinned` hosts ignore it and log so; a pinned bundle whose bytes do not match its digest, that holds a symlink or that imports outside itself is refused at start.

**Rules:** R-BTN-107
