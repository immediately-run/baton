---
title: "S-BTN-261 the ticket's read, extended"
description: "GET …/tickets/{ticket} keeps every field it served and adds the ticket's list row, its live claim, earlier failed attempts, overrides, open conditions and scope findings, a pending fence, the resume record and web_url; allowed names ticket.unhold for an administrator's session on a held ticket and for no key; an id not on the board is not-found."
section: "§11"
order: 210
---
`GET …/tickets/{ticket}` keeps every field it served and adds the ticket's list row, its live claim, earlier failed attempts, overrides, open conditions and scope findings, a pending fence, the resume record and `web_url`; `allowed` names `ticket.unhold` for an administrator's session on a held ticket and for no key; an id not on the board is `not-found`.

**Rules:** R-BTN-194, R-BTN-179, R-BTN-24
