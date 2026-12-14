---
title: "S-BTN-375 an unread dependency check"
description: "implement refuses a dependency verdict when a required forge or git read fails."
section: "§5"
order: 310
---
`implement` refuses a dependency verdict when a required forge or git read fails. A 502 or an exhausted read budget ends `error.transient`; the refusal retains the read's cause, masked and bounded. A successful read that finds a mapped PR ends `error.contract-output`.

**Rules:** R-BTN-131, R-BTN-71, R-BTN-122, R-BTN-144
