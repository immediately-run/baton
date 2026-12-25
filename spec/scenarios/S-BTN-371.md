---
title: "S-BTN-371 no progress"
description: "An exhausted queued leg is not offered and raises baton.no-progress, whose grant restarts the leg's count."
section: "§5"
order: 320
---
An exhausted queued leg is not offered and raises `baton.no-progress`, whose `grant` restarts the leg's count. The question keeps its id while the leg has no runs left at that station, even when the sync queues another leg there, and blocks only while its own leg is queued. Two unchanged same-station suspensions raise `baton.no-progress`; a changed wait or answer breaks the streak and a check wait is not counted. Changed accepted state closes the condition without lifting an owner hold. Retry permits one claim and another unchanged suspension asks again. A refused first advance logs its masked rule and message on the suspension line.

**Rules:** R-BTN-63, R-BTN-71, R-BTN-72, R-BTN-163
