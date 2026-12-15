---
title: "S-BTN-172 the ticket check"
description: "baton tickets check exits 0 with the count on a clean arena, 1 with one path: message line per finding (a dependency loop, a missing required section or _filed line), and 2 on a CLI error; stale rule citations and prose suggesting undeclared prerequisites on open tickets are reported without failing."
section: "§3"
order: 60
---
`baton tickets check` exits 0 with the count on a clean arena, 1 with one `path: message` line per finding (a dependency loop, a missing required section or `_filed` line), and 2 on a CLI error; stale rule citations and prose suggesting undeclared prerequisites on open tickets are reported without failing. A plain mention gives no prerequisite advice. A live ticket's Spec line citing a proposal stub also gets advice without failing.

**Rules:** R-BTN-74
