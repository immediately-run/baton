---
title: "S-BTN-446 the store's Dibber spec version at sync"
description: "A store spec of another major than the reader fails the sync with nothing posted, naming the file and both versions; another minor posts; no spec reads as the reader's version; a malformed spec fails; source.dibber is sent only to a Baton that states Dibber-Client-Versions."
section: "§4"
order: 330
---
With `.dibber/config.json`'s `spec` a newer major than the CLI's `reads`, `baton repo sync` posts nothing and exits 1, naming the file and both versions; an older major does the same and names `dibber migrate`. A newer or older minor posts, with `source.dibber` carrying the pin, the `spec` and `reads`. Without `spec` the sync posts as before, its `source.dibber` carrying no `spec`; a `custom` source, or an arena without `.dibber/config.json`, still sends `source.dibber` with its pin and `reads`. Under signed control the posted pin is the one at the commit a leg reads `.baton/baton.json` from, not an unsigned later one. A `spec` that is not a format version, or a pin that is not a Dibber version, fails the sync, naming the file. Against a Baton whose responses carry no `Dibber-Client-Versions`, the sync posts with no `source.dibber` and is accepted.

**Rules:** R-BTN-74, R-BTN-376
