---
title: "S-BTN-229 several claims per runner"
description: "A runner holds as many claims as its declared concurrency and its key's ceiling both allow (built against the grant's max_claims until B-580), the next refused max-claims; each claim has its own clone, session link, deadline and fence; a restart within the lease resumes every claim; after reattaching an ordinary leg of a versioned ticket with a path, the following reads_only leg still receives the verified ticket text; a claim the runner's state does not hold is ended released:lease-lost."
section: "§4"
order: 170
---
A runner holds as many claims as its declared concurrency and its key's ceiling both allow (built against the grant's `max_claims` until B-580), the next refused `max-claims`; each claim has its own clone, session link, deadline and fence; a restart within the lease resumes every claim; after reattaching an ordinary leg of a versioned ticket with a path, the following `reads_only` leg still receives the verified ticket text; a claim the runner's state does not hold is ended `released:lease-lost`.

**Rules:** R-BTN-4, R-BTN-72, R-BTN-183
