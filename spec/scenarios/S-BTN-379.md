---
title: "S-BTN-379 a closed forge connection"
description: "A forge GET whose connection the peer closed before any response (UND_ERR_SOCKET, ECONNRESET, EPIPE) is sent once more, at once, on a new connection rather than another pooled one: a run-tests gate's draft is marked ready after its first connection is closed, even when every pooled connection was."
section: "§5"
order: 390
---
A forge `GET` whose connection the peer closed before any response (`UND_ERR_SOCKET`, `ECONNRESET`, `EPIPE`) is sent once more, at once, on a new connection rather than another pooled one: a `run-tests` gate's draft is marked ready after its first connection is closed, even when every pooled connection was. Closed twice, the request fails with today's unreached message and the leg ends `transient`. A timeout, a refused connection, a DNS failure, an HTTP 5xx and any write are not retried, and no credential reaches the error.

**Rules:** R-BTN-131, R-BTN-122
