---
title: "S-BTN-126 API keys beside SSH keys"
description: "An API key authenticates only as its holder, in one role, on administrator, owner, runner and read routes; it never syncs or reports as a probe; revocation acts at the next call."
section: "§11"
order: 70
---
An API key authenticates only as its holder, in one role, on administrator, owner, runner and read routes; it never syncs or reports as a probe; revocation acts at the next call.
An owner request with `--proxy-bearer` sends the placeholder to the configured HTTPS origin.
After substitution the owner can read and write only where that key is authorized. A different
origin, an invalid placeholder or a competing key file fails before sending.
With a signing proxy, the same owner API key reads the board and lists and adds grants in
its arena. The proxy signature alone grants nothing. A wrong or revoked key fails, another
arena stays out of reach, and a partial, mixed or broken Baton signature still fails even
with a valid bearer.

**Rules:** R-BTN-159, R-BTN-127
