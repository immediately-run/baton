---
title: "S-BTN-468 a host opts into its own harness"
description: "A runner host can replace the arena's agent command with Codex without running older stubs or bypassing read-only restrictions."
section: "§5"
order: 468
---
An arena names OpenCode and a runner selects Codex. By default the stub starts OpenCode,
even if the checkout claims to enable the override. With `--host-harness` the stub starts
Codex with a single prompt and leg context in the environment. The runner reports the
selected harness in its banner and heartbeat, withholds courses with incompatible stubs,
and doctor probes the selected harness. Codex activity comes from its session store and
usage from its rollout records. A Codex `reads_only` leg refuses before spawning the agent.

**Rules:** R-BTN-131, R-BTN-107, R-BTN-183
