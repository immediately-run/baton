---
title: "S-BTN-475 a cloud session hosts one short run"
description: "With only a proxied credential, the cloud runner script starts a runner for run-tests that needs no model and leaves by itself, and masks the session's secret variables by name."
section: "§8"
order: 475
---
A cloud session has `BATON_TOKEN` set to a placeholder, no `BATON_KEY` or `BATON_KEY_FILE`, and no agent. `scripts/cloud-runner.sh` starts a runner with `--steps run-tests`, an idle limit of 300 seconds and an end time four hours ahead, or with the values it was given. It says that the token may be a placeholder and never prints it. The preflight asks for no model, even when the key is granted `llm-call`, because the runner declares `create-pr` alone. With another leg in `--steps` the preflight checks every granted name. If the host has no configuration file for its runner, the script writes one of its own whose `mask_env` names each of the session's secret variables and holds no value. If the host has one, the script uses it and does not change it.

**Rules:** R-BTN-72, R-BTN-107, R-BTN-144
