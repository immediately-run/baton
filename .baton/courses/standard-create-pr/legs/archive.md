# create-pr · archive — finish the confirmed delivery

This leg runs no agent. Its close checks Baton's applied `confirmed` answer and verifies the
recorded delivery commits on the default branch. Baton records the end station; this leg
leaves git and the ticket file unchanged. `filed` never queues this leg.
