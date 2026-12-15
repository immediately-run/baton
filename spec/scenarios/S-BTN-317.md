---
title: "S-BTN-317 branch course sources"
description: "Init defaults to a commit pin or writes the branch explicitly requested."
section: "§5"
order: 230
---
Init defaults to a commit pin or writes the branch explicitly requested. Sync reads the committed selection, uses the resolved branch head's course and station function, records the branch and full commit, and warns (S-BTN-325). A moved branch is resolved even at the same config repository commit. An unresolved branch fails without posting; refreshes with an incompatible registry are refused. Claims keep their original source commit.

**Rules:** R-BTN-134, R-BTN-22
