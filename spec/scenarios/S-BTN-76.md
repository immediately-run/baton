---
title: "S-BTN-76 hostile values rendered"
description: "Markup and script URLs in a view render as text in every renderer, and a link to an unlisted host is text."
section: "§5"
order: 170
---
Markup and script URLs in a view render as text in every renderer, and a link to an unlisted host is text. In the dashboard (`src/dashboard/`, the `ui` project): markup with a handler, a template expression, backticks and a `javascript:` anchor in a ticket title, a hold reason, an activity label, a reading's detail, a condition's free text and an attestation's value are text on the ticket page, the Tickets table, the runner screens, `/instances`, Conditions and the Resolve page, `/attestations` and Sync, drawn by the screens' own components; a `javascript:` or `data:` URL and a URL whose host is not in `link_hosts`, `session_hosts` or under `web_base` is no link, and a listed one is.
On Access, Policy, Rules and Attestations the same strings are text as a grant's label, a key's fingerprint, a guarantee's or a floor's name, a policy document's value, a setting's key and value, a bar's reason and an unfamiliar attestation type, including inside the disclosures that hold exact values.
An unknown vocabulary label remains inert text and never becomes a command example.
The CLI rejects hostile lookup text without printing terminal control characters.
The tenant screens likewise keep hostile instance names, service labels, probe labels and
settings values as text, including inside disclosures.
In first-use setup guidance, an unfamiliar source label remains text and an unsafe forge URL
does not create an instructions link. The navigation shell interprets only its known Running
fragment for delayed focus.

**Rules:** R-BTN-112, R-BTN-127
