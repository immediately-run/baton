---
title: "S-BTN-453 Dashboard retry summary and Ready warnings fit"
description: "The first inbox entry is visible on a phone, and long offer warnings fit inside Board cards."
section: "§11"
order: 1140
---
With 46 retry decisions and 94 inbox entries, the collapsed retry summary leaves the first entry within the first 812 CSS pixels at 375 px wide. The summary grows to show all 46 decisions when expanded, and takes only the space its contents need at either 375 or 1193 px. At 375 px, two intake warnings fit inside their Ready cards without sideways scrolling or losing their glyph, queue-health link or reason. At 1193 px, Ready retains its table and headings. Short status marks stay on one line, and ticket and rule strings remain text.

**Rules:** R-BTN-112
