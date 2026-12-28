---
title: "S-BTN-474 preflight judges what works, and says what failed"
description: "Doctor passes the forge login when gh reads origin's repository, whatever it says about the stored token; a failed agent probe names the program and the outcome, and the harness it replaced."
section: "§8"
order: 474
---
With a credential that a proxy adds to each request, `gh auth status` fails and reads work: doctor passes the forge login. When the read of `origin`'s repository fails, the row fails, even if `gh auth status` passes. The dry-run push is still required. An `origin` that names no repository `gh` can read, or a host `gh` holds no login for (an SSH alias, a self-hosted forge), leaves the row unchecked, never passed. A failed `llm-call` names the program and whether it is missing, timed out, exited with an error or gave another answer. When the operator names a `--harness` and the checkout's `agent_command` runs another program, the report says which one a leg runs, whatever the grant holds. A custom command is neither run nor named, and nothing a child printed appears in the text or the JSON report.

**Rules:** R-BTN-107, R-BTN-144
