---
title: "S-BTN-320 a read-only agent reviews commit data"
description: "The stub uses snapshot settings and verified ticket text and supplies the diff and blobs from a review commit known only to the config repository's store, without .git, symlinks, or branch configuration."
section: "§5"
order: 210
---
The stub uses snapshot settings and verified ticket text and supplies the diff and blobs from a review commit known only to the config repository's store, without `.git`, symlinks, or branch configuration. Layered OpenCode agent and provider settings retain non-conflicting fields without overriding the mandatory read-only policy. No exact review head, incompatible runner or stub, or unknown harness refuses the launch. With `BATON_TEST_OPENCODE` naming an installed harness, a credential-free standalone probe confirms the effective read-only permissions and that a branch plugin is not discovered and leaves no marker.

**Rules:** R-BTN-183
