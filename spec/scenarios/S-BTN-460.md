---
title: S-BTN-460 a visibility change reports unconsented dependencies
description: Grant and consent changes keep the dependent arena's notice in step with its board.
section: '§3'
order: 460
---

Two arenas have the same owner keys and runner grants, and A's live ticket depends on B's. Granting a runner on A alone names the newly unconsented pair and the dependent ticket. Needs you on A lists one `baton.dependency-unconsented` notice; A's dependency read and board post name that condition id and refuse without changing the board. Re-granting changes nothing for the pair and reports nothing new. B's consent closes the notice and A can sync. In a separate case, revoking the extra grant closes it instead. Registering a runner through A's token raises the same notice, and revoking the token clears it when visibility is restored. A current-source refresh that removes the last dependency closes the notice without moving the board head. An upgrade with the cause already standing backfills the notice. Separately, a sync want older than 30 minutes and a configured dispatch target with no secret appear in Needs you and on Conditions without stored conditions. A resync with no dispatch secret records a want and answers `dispatched: false`; a successful board post clears the late-want diagnostic.

**Rules:** R-BTN-47, R-BTN-58, R-BTN-94, R-BTN-117, R-BTN-163
