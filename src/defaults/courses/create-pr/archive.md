# create-pr · archive — record the owner's confirmation in git

This leg runs no agent. Its close checks Baton's applied `confirmed` answer and the delivery
end it refers to, runs the pinned `dibber done` (`$BATON_DIBBER`) to set `status:` to `done`,
and `git mv`s the ticket into `archive/`. The same commit repairs its relative links and
backlinks from other tickets. If the close cannot rewrite a link safely or preserve an
existing target, it refuses before pushing.
The commit names the recorded delivery commits and flags incomplete legacy evidence.
`filed` never queues this leg.
