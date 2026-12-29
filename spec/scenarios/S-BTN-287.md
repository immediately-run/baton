---
title: "S-BTN-287 one runner"
description: "GET …/runners/{runner} is the list's row with the profile, the earlier attempts on the live ticket's leg and the window's claims with nested activities; a window over 7 days is invalid-params, a runner not granted here not-found."
section: "§11"
order: 340
---
`GET …/runners/{runner}` is the list's row with the profile, the earlier attempts on the live ticket's leg and the window's claims with nested activities; a window over 7 days is `invalid-params`, a runner not granted here `not-found`. The runner timeline draws overlapping claims on separate rows of the same time scale, with room for their nested activities. Even short claims at the window's edge can be selected independently. The table and keyboard order follow the read.

**Rules:** R-BTN-3, R-BTN-146
