---
title: "S-BTN-457 Course map pressure and leg states"
description: "Read live station occupancy, pauses and queue states without relying on colour."
section: "§6"
order: 558
---
The course map draws stations as buttons, forward legs as chips, and checks and rework
as tags with station-local counts. A blocked leg has a dashed edge. Pressure shows
the admitted count against the high watermark and identifies a pause down to low.
Legacy courses label the busiest bounded outgoing queue with local work. At exactly
the threshold its pill is red but the queue warning remains off.
The list has one link per course with ranked progress, end arrivals, refused versions,
and the first queue over its limit in file order plus the number of others. Intake and
queue warnings are independent. Detail keeps the full leg table and recovery evidence.
Selecting a leg or station sets `focus` in the URL, keeps adjacent work visible and
shows its facts beside the map. A second pick or Show all clears only the focus.
A return leg names its real destination. A check can have several outcomes. Reduced motion disables
the fade transition. A direct link restores the selection without fetching more tickets.

**Rules:** R-BTN-79, R-BTN-126
