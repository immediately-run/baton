---
title: "S-BTN-425 what refused a claim"
description: "A runner past its concurrency, its key's ceiling, or both, is refused max-claims naming each in limits with the numbers; the queue-health report counts max-claims refusals by ceiling (R-BTN-79); the heartbeat answer's key gives the key's ceiling and claims, and the runner logs them with its concurrency at start, at a change and when the ceiling changes; the arena's runner read gives each runner's concurrency and its key's claims there, and the count elsewhere only to owners and administrators, never naming another arena."
section: "§9"
order: 130
---
A runner past its concurrency, its key's ceiling, or both, is refused `max-claims` naming each in `limits` with the numbers; the queue-health report counts `max-claims` refusals by ceiling (R-BTN-79); the heartbeat answer's `key` gives the key's ceiling and claims, and the runner logs them with its concurrency at start, at a change and when the ceiling changes; the arena's runner read gives each runner's concurrency and its key's claims there, and the count elsewhere only to owners and administrators, never naming another arena.

**Rules:** R-BTN-4, R-BTN-72, R-BTN-75, R-BTN-375
