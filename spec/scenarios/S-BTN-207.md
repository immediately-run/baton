---
title: "S-BTN-207 ticket versions through the sync and the runner"
description: "A store edit with no commit reaches the board in a refresh; a claim whose ticket moved before its leg starts releases stale-board and writes nothing; a store read behind the observed version fails the run; the markdown source's versions are blob ids, so an unrelated commit stales no claim."
section: "§4"
order: 130
---
A store edit with no commit reaches the board in a refresh; a claim whose ticket moved before its leg starts releases `stale-board` and writes nothing; a store read behind the observed version fails the run; the markdown source's versions are blob ids, so an unrelated commit stales no claim.

**Rules:** R-BTN-5, R-BTN-74
