---
title: "S-BTN-468 a host opts into its own harness"
description: "A runner host can replace the arena's agent command with Codex without running older stubs or bypassing read-only restrictions."
section: "§5"
order: 468
---
An arena's snapshot names OpenCode and a runner selects Codex. By default a claim starts
OpenCode, even if the snapshot claims to enable the override or the working tree names a
different agent. With `--host-harness` the stub starts Codex with a single prompt and leg
context in the environment. The runner reports the host choice or `snapshot-dependent`
in its banner and heartbeat. It withholds courses with incompatible launchers, refuses a
claim whose first launcher is incompatible, and suspends before chaining to an incompatible
launcher. Doctor probes the host selection or labels its probe as a working-tree check.
Codex usage comes from rollout records, but unrelated sessions cannot keep a leg active.
A Codex host override withholds courses with `reads_only` legs; a standard stub refuses
Codex on `reads_only` before spawning it.

**Rules:** R-BTN-131, R-BTN-107, R-BTN-183
