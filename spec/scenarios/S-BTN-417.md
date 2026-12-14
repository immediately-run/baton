---
title: "S-BTN-417 a join request"
description: "An owner's dashboard session acting as human makes a join request: the leg is offered first after expedited tickets, a runner without human-operator claims it naming the request, raises interact, and the requester's read carries session_join; a runner's claim not naming it is refused missing-capability, one naming an expired request not-open, and the serving claim's advance into another operator leg is refused it too; a second request is conflict, one on a held ticket is refused, one on a leg that is not an operator leg is invalid-params, a session not acting as human and every key are refused, and an unclaimed request expires after an hour."
section: "§8"
order: 400
---
An owner's dashboard session acting as `human` makes a join request: the leg is offered first after expedited tickets, a runner without `human-operator` claims it naming the request, raises `interact`, and the requester's read carries `session_join`; a runner's claim not naming it is refused `missing-capability`, one naming an expired request `not-open`, and the serving claim's advance into another operator leg is refused it too; a second request is `conflict`, one on a held ticket is refused, one on a leg that is not an operator leg is `invalid-params`, a session not acting as `human` and every key are refused, and an unclaimed request expires after an hour.

**Rules:** R-BTN-374, R-BTN-61, R-BTN-195
