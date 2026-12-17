---
title: "S-BTN-451 stale rules from history fragments"
description: "Ticket checks see rule amendments recorded in spec history fragments and report duplicate amendments once."
section: "§4"
order: 100
---

The stale-rule report includes a ticket citing a rule amended in a fragment after filing, but
not one with a later re-read note. An amendment in both the canonical history and a fragment
counts once. A shallow clone skips the report and says so. The claimability guard reads the
same amendments from the fetched default branch.
The spec checker applies the same entry grammar to fragments and identifies a fragment with
an unnamed amendment. A non-directory fragment path does not hide canonical amendments.

**Rules:** R-BTN-74
