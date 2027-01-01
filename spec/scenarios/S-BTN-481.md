---
title: S-BTN-481 Occupied time on a runner key
description: Account for held places and sampled alternatives without changing selection.
section: "§3"
order: 481
---

Replay parallel starts, chained legs, retries, rollbacks, abandonment and reap;
restart with unfinished work and compare projected time with a trace reference.
Targets conserve covered occupancy even with unequal or zero weights, fractional
rates and capped specialists. A gap does not erase the participants' scores. A
100-hour claim and 100 one-hour claims can yield equal occupied time. A newcomer
does not inherit a departed peer's credit. Test on both hosts, including clock
reversal, adoption, key transfer, mode and grant changes, owner-state export and
restore, retention and reuse of a purged arena id. Reads do not settle state.
Verify that grant and reap seek by key with unrelated claims held; verify the
restarted alarm's final charge for an abandoned leg and that later reads add
nothing. Equal remainders break by arena ID. Both idle and occupied transfers
invalidate the moved runner's old alternatives. Mode-off coverage stays visible
after coordination resumes.

**Rules:** R-BTN-4, R-BTN-32, R-BTN-196, R-BTN-380
