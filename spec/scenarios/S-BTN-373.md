---
title: "S-BTN-373 repeated host checks"
description: "Two consecutive source, wrapper, executor start or executor authentication refusals (even mixed 401 and 403) release the claims at their start station without failed attempts."
section: "§4"
order: 200
---
Two consecutive source, wrapper, executor start or executor authentication refusals (even mixed 401 and 403) release the claims at their start station without failed attempts. The runner declares zero and only resumes when the failed check passes. After an authentication refusal at start, an idle start cannot clear the pause even if the executor has no auth probe. A source-start probe carries its snapshot and a fresh scratch path; publishing a fixed source clears a source execution pause. A rejected probe stop is retried before allocating another probe or resuming claims. With a pinned executor using the request helper, two legs succeed across key rotation on the same runner, and a repeated refusal contains no credential value. A digest mismatch refuses the load, names the pinned build commit when locally recorded, and gives the replacement pin.

**Rules:** R-BTN-4, R-BTN-35, R-BTN-107, R-BTN-122, R-BTN-144
