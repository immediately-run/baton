---
title: "S-BTN-370 blind passes, one merge"
description: "create-pr's first review run starts the agent command once per pass in parallel, each with its BATON_PASS and BATON_REVIEW_MODE=pass and only its own BATON_PASS_OUTPUT, then once with BATON_REVIEW_MODE=merge naming every output; one review is posted and one verdict read."
section: "§5"
order: 290
---
`create-pr`'s first `review` run starts the agent command once per pass in parallel, each with its `BATON_PASS` and `BATON_REVIEW_MODE=pass` and only its own `BATON_PASS_OUTPUT`, then once with `BATON_REVIEW_MODE=merge` naming every output; one review is posted and one verdict read. A later run makes one pass and no merge. A pass that fails or leaves no findings list fails the run, and no merge runs.

**Rules:** R-BTN-131, R-BTN-107
