---
title: "S-BTN-461 Dashboard retry summary and Ready warnings fit"
description: "The first inbox entry is visible on a phone, and long offer warnings fit inside Board cards."
section: "§11"
order: 1140
---
With 46 retry decisions and 94 inbox entries, the collapsed retry summary leaves the first entry within the first 812 CSS pixels at 375 px wide. The summary grows to show all 46 decisions when expanded, and takes only the space its contents need at either 375 or 1193 px. At 375 px, two intake warnings fit inside their Ready cards without sideways scrolling or losing their glyph, queue-health link or reason. At 1193 px, Ready retains its table and headings. Short status marks stay on one line, and ticket and rule strings remain text.
At 320, 375 and 1191 CSS pixels in both themes, tab through the Inbox totals,
type chooser, retry summary, groups and resolution buttons. Verify visible focus,
contrast and target spacing. Each effect stays beside or immediately above its
own button on both the list and the direct link. Confirm and cancel by keyboard;
a filtered view cannot send the repository-wide batch.

**Rules:** R-BTN-112
