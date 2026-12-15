---
title: "S-BTN-446 the store's Dibber spec version at sync"
description: "A store spec newer in major than the reader fails the sync with nothing posted, naming the file and both versions; a newer minor posts with source.dibber; no spec reads as the reader's version; a malformed spec fails."
section: "§4"
order: 330
---
With `.dibber/config.json`'s `spec` a newer major than the CLI's reader, `baton repo sync` posts nothing and exits 1, naming the file and both versions; A newer minor posts, with `source.dibber` carrying the pin, the `spec` and `reads`. Without `spec` the sync posts as before, its `source.dibber` carrying no `spec`. A `spec` that is not `MAJOR.MINOR` fails the sync, naming the file.

**Rules:** R-BTN-74, R-BTN-376
