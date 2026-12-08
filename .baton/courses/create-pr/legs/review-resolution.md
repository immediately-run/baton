# create-pr · review-resolution — review the resolved merge

The previous review approved the PR (or the owner allowed merge), but the live candidate
conflicted with the default branch. The fix merged the default branch into the PR and the new
head passed the test gate. The ordinary review rounds are already spent; this round does not
reset them.

Read the prior reviews and the fix record. Review the current PR head, focusing on what changed
since the last review and how the merge resolved the conflicts. Check that the resolution keeps
the ticket's intent, the default branch's changes and the existing invariants. Review all the
ticket's PRs together. Post one review comment (not a forge approval or change request), naming
the reviewed head and any blocking findings. End with exactly `approve` or `changes`, optionally
followed by the PR URL on the same line. `changes` sends the new findings to the owner.
