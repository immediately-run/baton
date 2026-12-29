---
title: "S-BTN-67 a person's leg"
description: "A queued person leg waits under Needs you; its valid answer arrives as an output even when no question was posted or built; invalid answers are refused; expiry arrives without an answer."
section: "§6"
order: 90
---
A queued person leg is stored with its question and listed under Needs you; no runner may claim it; the person's answer arrives as a `fact-arrival` with the answer as its output; an answer naming no option is refused; an expired question arrives at its expiry outcome, and a later answer is `arrival-unapplied`. When a runner queues a person leg without a question, a direct answer gets a visit id and the
next leg reads it as a valid `std:decision@1` input. A direct answer that fails the schema is
refused `invalid-params`, including when the destination's bounded refinement requires a
different `reached` value. A direct answer whose destination fails R-BTN-116's structural entry
checks is refused `not-eligible` (rule `entry`). Neither refusal records an output or moves the
ticket. A valid direct answer deferred by a claim keeps its supplied id when the hold ends. If the id
was omitted or the pending row predates id storage, the applied answer gets the default id.

**Rules:** R-BTN-109, R-BTN-116, R-BTN-39
