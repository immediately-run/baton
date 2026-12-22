---
title: "S-BTN-452 a course update would strand a runner leg"
description: "Sync keeps the old course when a previously claimable leg loses its last eligible runner because of a capability change. An arena owner can apply the refused revision anyway."
section: "§5"
order: 100
---
A sync adds an executor-provided need to an existing runner leg. An alive runner could take the old leg, but no alive runner both provides the new need and is granted it. The course stays in force at its old version; the refusal names the leg and missing capability and raises an urgent condition. With a matching live runner, or with no live runner at all, sync applies the course. A signed owner command naming the refused revision applies it, closes the refusal and the condition, and does not waive the leg's claim requirements. The old course also stays in force if the new need and fleet eligibility cannot be met together, or if another course introduces the executor gate that strands it. A branch-source or incompatible arena type change that cannot apply separately from the board stays pending until the signed command authorizes an exact, freshly validated sync. A different source resolution does not use that authorization.

**Rules:** R-BTN-69, R-BTN-107, R-BTN-121, R-BTN-125
