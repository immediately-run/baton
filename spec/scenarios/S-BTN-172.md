---
title: "S-BTN-172 the ticket check"
description: "baton tickets check exits 0 with the count on a clean arena, 1 with one path: message line per finding (a dependency loop, a missing required section or _filed line), and 2 on a CLI error; stale rule citations and prose suggesting undeclared prerequisites on open tickets are reported without failing."
section: "§3"
order: 60
---
`baton tickets check` exits 0 with the count on a clean arena, 1 with one `path: message` line per finding (a dependency loop, a missing required section or `_filed` line), and 2 on a CLI error; stale rule citations and prose suggesting undeclared prerequisites on open tickets are reported without failing. A plain mention gives no prerequisite advice. A live ticket's Spec line citing a proposal stub also gets advice without failing.
A live ticket whose plan or exit criteria name a `.baton/` path or a course pin (including a pinned source reference in R-BTN-134's form) gets non-blocking advice if it declares no need. The check reads nested headings and wrapped prose, without joining separate paragraphs or list items. The advice asks for runner host prerequisites and, if missing or empty, a populated `After it lands` section. A `Not needed` answer naming the warning's subject suppresses it.

**Rules:** R-BTN-74
