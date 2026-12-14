---
title: "S-BTN-403 a leg join in Spotter's format"
description: "GET /v1/leg-join/keys serves the signing keys' public halves with no credential, and only to a GET or HEAD."
section: "§8"
order: 150
---
`GET /v1/leg-join/keys` serves the signing keys' public halves with no credential, and only to a `GET` or `HEAD`. An administrator's dashboard session mints, for a running leg that reported a Spotter target, a compact JWS whose header is exactly `{"alg":"EdDSA","kid":…}` and whose signature the served key verifies; its claims, keys sorted, are the session's person, the reported `mux` and `aud`, `steer`, Baton's clock as `iat`, `exp` ten minutes on and a fresh 128-bit `jti`, a new one on every mint; the answer names the link. The ticket, ticket list and runner reads carry `session_join: true` to the session alone once a target is reported. Baton's signer reproduces Spotter's own test vector byte for byte.

**Rules:** R-BTN-113
