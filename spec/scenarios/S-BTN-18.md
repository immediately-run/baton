---
title: "S-BTN-18 Baton owns the position"
description: "A first post starts at the course's start despite a later posted station; disappearance and return do not reset Baton's recorded position or queued leg."
section: "§1"
order: 10
---
A first post starts at the course's start despite a later posted station; disappearance and return do not reset Baton's recorded position or queued leg. A leg the position upgrade kept queued is replaced at its own station only by a post that names Baton's exact station and path and reports that leg `exhausted`. On a live ticket, a suspension that named no evidence is confirmed by the next accepted snapshot, one that named a commit or URL only by a snapshot carrying the sync's `std:git.evidence@1` for that claim and evidence `found: true` — never by a git path, `found: false` or the clock — and otherwise stays unconfirmed. At the R-BTN-10 bound, missing named evidence opens one `baton.unconfirmed` notification; the first qualifying snapshot closes it. A post answering a nonempty `unconfirmed` list without declaring `evidence` raises a warning, not a refusal; declaring it is not evidence. A push that rewrites a held ticket to an earlier station moves nothing and raises nothing, and a person's merge moves the ticket only on a leg that declares a fact arrival, being recorded `arrival-unapplied` otherwise.

**Rules:** R-BTN-39, R-BTN-35, R-BTN-10
