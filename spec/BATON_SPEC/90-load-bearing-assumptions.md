---
title: "Load-bearing assumptions"
description: "This repository's npm run check:spec checks that every requirement id the code cites is defined here (or retired in BATON_SPEC_HISTORY.md), and that every ticket the spec cites exists in tickets/."
---
## Load-bearing assumptions

This repository's `npm run check:spec` checks that every requirement id the code cites is defined
here (or retired in `BATON_SPEC_HISTORY.md`), and that every ticket the spec cites exists in
`tickets/`.

Every rule heading carries one status token per id, in heading order (for example,
`status: built` or `status: specified B-13`). Use `built` for implemented rules, `partly` for
rules with work left, `specified` for designs not implemented, and `retiring` for rules being
removed. Include the implementation ticket ids, separated by spaces, when known; older work
does not always have a ticket. The Rules section of the index (`npm run spec:index`) shows these
tokens alongside source citations and the tests of scenarios that name the rule. The check
requires a source citation for each `built` rule and refuses a `specified` rule whose listed
tickets are all archived. It verifies scenario coverage and the pending list under R-BTN-30.

`npm run check:api` compares §14's routes with the routes the core serves, and §13's tables with
the tables the migrations produce. Each difference is listed in
`scripts/check-api-exceptions.json` against an open ticket that resolves it. An exception is
refused if its ticket is missing, archived, `done`, `superseded`, `withdrawn` or `deferred`, even
if the default branch already lists it. The lists are exact: remove an exception when its
difference is gone. A new difference may name an open ticket under R-BTN-30; an existing exception
can change owners only when its previous ticket is no longer open.
