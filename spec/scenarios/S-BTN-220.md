---
title: "S-BTN-220 ticket provenance"
description: "last_written_by names the forge's pusher of a ticket's last change, never the commit author, and rides every read of the ticket; landing_role names only the landing account matched by ID at recording time using deployment configuration, never a login, owner-editable policy or the legacy human flag."
section: "§6"
order: 190
---
`last_written_by` names the forge's pusher of a ticket's last change, never the commit author, and rides every read of the ticket; `landing_role` names only the landing account matched by ID at recording time using deployment configuration, never a login, owner-editable policy or the legacy `human` flag. The claim log, ticket CLI and dashboard show the label with its limits. An untraced or truncated push reads `pusher-unknown`; nothing is raised or held.

**Rules:** R-BTN-194
