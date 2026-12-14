---
title: "S-BTN-262 the completion's confirm and release"
description: "POST /v1/ui/claims/{id}/confirm confirms an unconfirmed completion and …/release releases one, each naming its own confirmation, for a session alone; a claim that is no unconfirmed completion is not-found; both are registry entries placed on the ticket's page and list."
section: "§11"
order: 220
---
`POST /v1/ui/claims/{id}/confirm` confirms an unconfirmed completion and `…/release` releases one, each naming its own confirmation, for a session alone; a claim that is no unconfirmed completion is `not-found`; both are registry entries placed on the ticket's page and list.

**Rules:** R-BTN-10, R-BTN-155
