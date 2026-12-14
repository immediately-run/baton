---
title: "S-BTN-421 who sets a key's ceiling"
description: "An owner of every arena where a key holds a grant in force sets its ceiling, by owner key ceiling or a grant's --max-claims, under each of those arenas' approvers; an owner of only some of them is forbidden (a revoked grant elsewhere does not count), and an administrator sets it; a key not granted on the route's arena, an unknown key and a seed key are all not-found; a re-grant without --max-claims and a session's unconfirmed request leave it unchanged; a replacement and a registration-token re-key carry it; a token's max_claims, 1 unless named, is the ceiling of each key it registers."
section: "§11"
order: 100
---
An owner of every arena where a key holds a grant in force sets its ceiling, by `owner key ceiling` or a grant's `--max-claims`, under each of those arenas' `approvers`; an owner of only some of them is `forbidden` (a revoked grant elsewhere does not count), and an administrator sets it; a key not granted on the route's arena, an unknown key and a seed key are all `not-found`; a re-grant without `--max-claims` and a session's unconfirmed request leave it unchanged; a replacement and a registration-token re-key carry it; a token's `max_claims`, 1 unless named, is the ceiling of each key it registers.

**Rules:** R-BTN-58, R-BTN-57, R-BTN-117, R-BTN-188
