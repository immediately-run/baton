---
title: "S-BTN-270 logout"
description: "POST /v1/ui/logout ends the calling tab's session and no other: it authorizes nothing from that request on, its row is revoked and the logout recorded, and the cookie is cleared once no session of the browser remains; without a JSON body or from another origin it is forbidden and ends nothing."
section: "§11"
order: 240
---
`POST /v1/ui/logout` ends the calling tab's session and no other: it authorizes nothing from that request on, its row is revoked and the logout recorded, and the cookie is cleared once no session of the browser remains; without a JSON body or from another origin it is `forbidden` and ends nothing.

**Rules:** R-BTN-155, R-BTN-16
