---
title: "S-BTN-426 coordinated closure"
description: "A verified merge closes the ticket in Baton, leaving the default ref and ticket path unchanged."
section: "§5"
order: 370
---
A verified merge closes the ticket in Baton, leaving the default ref and ticket path unchanged. A live `in-progress` post cannot reopen it or clear its owner state, even after withdrawal or a change of course. A withdrawn ticket that never reached an end is distinct from a confirmed end. Releasing an unconfirmed end does not satisfy `done`; the coordinator does not mistake an unqueued nonterminal suspension for closure. A coordinated ejected source keeps its own prerequisites.

**Rules:** R-BTN-10, R-BTN-12, R-BTN-39, R-BTN-74
