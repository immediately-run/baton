---
title: "S-BTN-13 board ordering"
description: "Two syncs finishing out of order never move the head back; a post whose parent is not the head is refused head-moved."
section: "§4"
order: 20
---
Two syncs finishing out of order never move the head back; a post whose parent is not the head is refused `head-moved`. A `force` post is held `snapshot-rejected`; alarm acceptance at R-BTN-11's deadline leaves the head unchanged and a later force post of a different sha against that same head can advance it.

**Rules:** R-BTN-11
