---
title: "S-BTN-125 CI tokens, notifications, import, local host"
description: "A CI token from an untrusted event is refused while schedule and dispatch runs pass; a notification wants only its own arena; an import refuses an edited export and a pre-seal replay; the local host binds loopback by default and refuses a non-loopback --host without an https --origin; the CLI and the runner refuse to send a bearer to a non-loopback http destination and follow no redirect with one."
section: "§3"
order: 170
---
A CI token from an untrusted event is refused while schedule and dispatch runs pass; a notification wants only its own arena; an import refuses an edited export and a pre-seal replay; the local host binds loopback by default and refuses a non-loopback `--host` without an `https` `--origin`; the CLI and the runner refuse to send a bearer to a non-loopback `http` destination and follow no redirect with one. File-mode refusals and the server's clear-HTTP refusal are not built (R-BTN-158).

**Rules:** R-BTN-156, R-BTN-95, R-BTN-88, R-BTN-158
