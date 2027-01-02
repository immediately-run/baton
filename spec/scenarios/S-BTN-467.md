---
title: "S-BTN-467 a posted decision is answered from the dashboard"
description: "An administrator's session answers a sync-posted decision with an option that grants runs or holds the ticket; every other option keeps needing an owner key."
section: "§11"
order: 346
---
A ticket's sync posts `review-rounds-3`, asking the owner, with three options: `merge`, one that holds the ticket and `round`, which grants one `review` run. Needs you, the ticket's own read and the arena's needs-you count list it, with the question and what each option does. An administrator's session may take the two that grant or hold; an owner key may take all three, a runner key none. From the session, `round` grants exactly one run, records `admin:<fingerprint>` as the answerer, and closes the decision; a second answer is `not-found`, and a later post of the same decision does not reopen it or add another `decision-answered`. The holding option holds the ticket. `merge` from the session is `forbidden` and changes nothing, and an owner key then answers it. An unknown decision is `not-found`; a decision id of Baton's own, an option not offered and an extra field are `invalid-params`. The ticket's page and Needs you draw a button for each option the session may take and the `baton owner resolve` command for the others. While Baton holds the ticket at `reviewed` with `adjudicate` waiting on `owner`, a post at `reviewed` naming another leg or a post hinting at `pr-open` can omit the decision without closing it: Needs you still lists the original options, and `baton owner resolve` with `round` still grants one `review` run. Once the owner wait ends, a new decision replaces it for that leg, or the ticket closes, the old decision's notices close and history records `decision-withdrawn` with its id, with neither an answer row nor a `decision-answered`.
Renaming the queued leg keeps the omitted decision answerable, even after the alias is removed.
This also holds for a legacy decision stored under the alias when the next post removes it.
A replacement may use the alias while the queue names the current leg, even when the post's
`next` list suggests a different leg. If an omission also
removes the linked repository from the ticket's scope, Needs you and the decision notice omit
the link, but the original options remain answerable.
With only posted decisions in the Inbox, two permitted options on one decision
count once. Remove the registry action, then omit the grant. Check the visible
controls, actionable filter and permission-unknown group against the same read.
An urgent condition or question still leads when present.

**Rules:** R-BTN-39, R-BTN-57, R-BTN-64, R-BTN-81, R-BTN-92, R-BTN-129, R-BTN-155, R-BTN-163
