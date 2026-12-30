---
title: "S-BTN-48 contracts and replay"
description: "A leg's declared inputs and outputs are validated: a bad output fails contract-output, a bad input holds with baton.contract, a missing or unaccepted input version waits; a pointer without a digest is refused; baton step replay writes nothing and refuses a leg that is not replay_safe."
section: "§5"
order: 100
---
A leg's declared inputs and outputs are validated: a bad output fails `contract-output`, a bad input holds with `baton.contract`, a missing or unaccepted input version waits; a pointer without a digest is refused; `baton step replay` writes nothing and refuses a leg that is not `replay_safe`.

**Rules:** R-BTN-82, R-BTN-84
