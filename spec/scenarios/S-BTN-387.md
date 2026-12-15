---
title: "S-BTN-387 a host-routed forge's git"
description: "With BATON_GITHUB_GIT_URL set beside the other two to https://192.0.2.10:8443, a checkout whose origin is https://192.0.2.10:8443/acme/app.git (and one without .git) is read as acme/app on github.com by the runner's arena detection, a sync, a request and a PR's close, and a clone the CLI builds for acme/app uses that base; a remote on github.com is read as before; the git base set alone, with a path, or as http, fails every credentialed request naming the variables (R-BTN-369)"
section: "§3"
order: 150
---
With `BATON_GITHUB_GIT_URL` set beside the other two to `https://192.0.2.10:8443`, a checkout whose `origin` is `https://192.0.2.10:8443/acme/app.git` (and one without `.git`) is read as acme/app on github.com by the runner's arena detection, a sync, a request and a PR's close, and a clone the CLI builds for acme/app uses that base; a remote on `github.com` is read as before; the git base set alone, with a path, or as `http`, fails every credentialed request naming the variables ([R-BTN-369](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4))
