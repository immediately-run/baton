---
title: "S-BTN-189 the ticket commands"
description: "baton tickets new, claim, set and done are refused, each naming its dibber command, and write nothing. check <id> --claimable writes nothing: it refuses (exit 1) a held, dependent, in-review or archived ticket, and one citing a rule amended since it answered for it until a rules re-read note, Dibber's included, names the ids; Baton's position past the start makes it a takeover, printing the PRs and branches; an unanswered read exits 2 unless --offline. baton repo init writes .dibber/config.json, or adds the coordinator to one, keeping its values."
section: "§3"
order: 40
---
`baton tickets new`, `claim`, `set` and `done` are refused, each naming its `dibber` command, and write nothing. `check <id> --claimable` writes nothing: it refuses (exit 1) a held, dependent, in-review or archived ticket, and one citing a rule amended since it answered for it until a `rules re-read` note, Dibber's included, names the ids; Baton's position past the start makes it a takeover, printing the PRs and branches; an unanswered read exits 2 unless `--offline`. `baton repo init` writes `.dibber/config.json`, or adds the coordinator to one, keeping its values.

**Rules:** R-BTN-74, R-BTN-199, R-BTN-193

The repository's `check:wiki` accepts a ticket marked `done` in place and still rejects a ticket in the legacy archive that is not `done`.
