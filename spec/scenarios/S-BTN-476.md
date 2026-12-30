---
title: "S-BTN-476 Finishing work ranks before new work"
description: "Outside outcomes do not shorten the runner route to an end; a ready merge outranks a fresh implement."
section: "§16"
order: 30
---
On create-pr v7 with outside merge reports declared, `reviewed` and `adjudicated` are nearer an end than `filed`. A runner offered both a merge and an implement sees the merge first even when the implement has the better rank. The ready order shows the updated distances as soon as the graph is accepted, even when the board omits the tickets' placements. Where only a fact leg reaches an end, each station keeps its full-graph distance. The course loader warns, without refusing the course, when all non-end stations have the same distance.
The CLI warning names the workflow and its non-end stages, preserving the
workflow ID and the `to_end` field and value.

**Rules:** R-BTN-69, R-BTN-12
