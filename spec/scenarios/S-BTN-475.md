---
title: "S-BTN-475 a cloud session hosts one short run"
description: "With only a proxied credential, the cloud runner script starts a bounded run with clean Git and Node settings and masks the session's secret variables by name."
section: "§8"
order: 475
---
A cloud session has `BATON_TOKEN` set to a placeholder, no `BATON_KEY` or `BATON_KEY_FILE`, and no agent. `scripts/cloud-runner.sh` starts a runner with `--legs run-tests`, an idle limit of 300 seconds and an end time four hours ahead, or with the values it was given. It says that the token may be a placeholder and never prints it. The preflight asks for no model, even when the key is granted `llm-call`, because the runner declares `create-pr` alone. With another leg in `--legs` the preflight checks every granted name. If the host has no configuration file for its runner, the script writes one of its own whose `mask_env` names each of the session's secret variables and holds no value. If the host has one, the script uses it and does not change it.
The container injects Git URL rewrites, enables signing in its global Git config, and uses Node's environment proxy. Both preflight and the runner see no indexed Git configuration and a fresh global config containing only the container's Git name and email. Node keeps its previous options and the proxy but suppresses the proxy's experimental warning. The test gate gets a host bound of 3600 seconds unless the environment supplies another value (§5.8). `--check` prints the launch settings and leaves no launcher files behind.
The identity can be split across both global files, with the home config winning over the XDG config. An explicit global file replaces both defaults, and its conditional includes match the runner checkout, not the caller's directory. Local identity is not copied. `--check` succeeds on a clean checkout even when `TMPDIR` points into it.

**Rules:** R-BTN-72, R-BTN-107, R-BTN-144
