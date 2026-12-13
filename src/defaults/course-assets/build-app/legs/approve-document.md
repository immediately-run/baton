# Approve a document interactively

Use the `baton-person-legs` skill when the course queues a person leg for document approval.
Interview the person about scope, constraints and open decisions. Draft the document in Git
and show it before asking for approval. Record the chosen option and the approved file's
path and SHA-256 in the answer, then show the exact answer and diff. Commit the document
and answer together only on the person's explicit confirmation. If they decline, leave the
leg unanswered.
