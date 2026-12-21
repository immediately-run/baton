---
title: "S-BTN-190 guarantees and floors"
description: "Each preset yields the guarantees R-BTN-189 specifies."
section: "§12"
order: 100
---
Each preset yields the guarantees R-BTN-189 specifies. A policy change that would break a floored guarantee is refused `floor-violated`; shortening `floors` needs the prior policy's approver and does not break the guarantee in that version. No unverified hardware guarantee can be floored, and a previously registered broken floor still blocks claims and releases running ones. A version or a `floors` entry naming a guarantee R-BTN-189 does not define is refused `invalid-params`. A held comparable legacy guarantee becoming broken refuses migration even if unfloored; legacy `human-gates` and `human-gates-hardware` are compared by name, and a legacy floor on either resolves to the guarantee of that name with its conditions checked. Refuse a floor with `remove_by: human` even under a current `[human]` policy list if the projected policy would allow a later switch to `[owner]` with the floor still in place. Refusal names the arena and leaves the migration unapplied. Retired named and document floors are dropped in a new version, with the old hash and record preserved in the ledger. If either kind of floor also names a guarantee without a successor, retirement stops with the ledger and floors unchanged. An open `baton.unprotected` closes on upgrade. Heartbeats carrying legacy protection reports store no report and are refused after the compatibility window lapses. The policy read is the same unsigned document for every reader.

**Rules:** R-BTN-188, R-BTN-189
