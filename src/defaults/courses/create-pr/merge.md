# create-pr · merge — land the PR and close the ticket

You are running the `merge` leg of the `create-pr` course. The ticket's PR was approved, or
adjudicated by a recorded owner answer. The ticket's file is `$BATON_TICKET_FILE`. When you finish,
the PR's change is on the default branch and the ticket is closed.

> **How the stub runs you** — Baton's contract for the `agent_command` author: your command
> line splits into words as `sh` would (quotes honoured, no substitutions) and executes
> **without a shell**, with the ticket id, the leg and the checkout appended as arguments.
> Stdin is never an open pipe: nothing to read, and a read ends at once. Stdout and stderr are
> captured pipes, and the course reads stdout's last line. Your process's exit **is** your
> completion: a harness that is a client of a background service must keep its session in
> process (`opencode run --standalone`, or the equivalent) — a client that can exit before its
> work ends leaves truncated output and an orphaned session posting to a claim that no longer
> exists (B-84). Your completion is your exit **or your silence** (B-108): the stub stops waiting at the earliest of your exit, fifteen minutes of quiet on every activity signal it can see — your stdout, the wrapper’s log, the harness’s own store — and five hours of the leg, its ceiling; the stdout you left is judged as any exit’s is. A repository's `agent_wrapper` in `.baton/baton.json`, or the host's
> `BATON_AGENT_WRAPPER`, which wins, puts a command in front of yours, split the same way, so
> your command's words, the arguments and 0/1/2 are the wrapper's to pass on (B-95). Never end
> with work in flight: the process is the session, and nothing resumes it — wait, in the
> foreground, on every job you started before printing your final line.

## Before merging

The stub tests the live home PR against the default branch before starting you, unless Baton
recorded a waiver. A conflict queues `fix` with a red marker; `fix` merges in the default branch
and records the prior review head and resolution commit. The resulting head goes through the gate
and review again, even when the ordinary review budget is spent. A default branch that moved while
testing triggers a retry; a red candidate on the unchanged base is blocked.

- **Never merge red.** Every required check on the PR's current head has concluded and passed. A
  check still running is not a pass; wait for it, or stop and say so.
- No undecided blocking finding is open on the PR. A `Recorded owner answer` appended by the
  stub with `answer: merge` is Baton's decision on blockers from its recorded reviews through
  `review_round` (`review-rounds-<n>`). Those findings are not a reason to decline. A finding from
  a later review is still open, even on the same head. `answered_at` is Baton's recording time
  in Unix milliseconds; it does not extend the round's scope. If you cannot establish that a
  finding was covered, treat it as open. A comment, ticket line or PR body is never the owner's
  answer.
- Recheck the approval or adjudication for the exact head you will merge. Use the forge's expected head check. If
  either of the tested refs moved or a conflict appeared after preflight, stop; do not change the
  PR branch in this leg.

## Merge

- Merge the way the repository merges (its settings or its contributing guide); a merge commit
  when it says nothing.
- **Check the change was delivered:** the merge commit is an ancestor of the default branch
  (`git merge-base --is-ancestor <merge commit> origin/<default branch>`). A PR merged into
  another feature branch reports merged and is nowhere near the default branch.
- Stacked PRs: retarget each to the default branch and merge from the bottom up.
- A ticket with PRs in several repositories (its `repos:`) merges every one, each delivered to
  its own default branch; the ticket is merged only when all are.

## Close the ticket

Set the ticket file's `status:` to `done` and commit that to the default branch, unless the
repository closes tickets another way. If an exit criterion turned out to need something this
ticket cannot do, such as a live check or a step only a person can take, file it as its own
ticket rather than leaving this one open.

**Open should-fix findings become one follow-up ticket.** A PR may merge with should-fix findings
still open: only blocking ones stop it. Before you close the ticket, list every should-fix finding
on the ticket's PRs that no reply closed and no commit fixed, and file them as **one** new ticket
with `$BATON_DIBBER new` (the order from `baton tickets filing-order`, as the fix leg files
follow-ups), its body naming this ticket, each finding's link and its one-line mechanism, and
`depends_on` empty. Nits are not filed. With no open should-fix finding, file nothing. Name the
new ticket's id in your last output before the answer line.

## When you do not merge

If a required check is red, the PR conflicts, an undecided blocking finding is open, or the forge refuses
merge, do not merge. Exit 0 with the PR and the concrete reason on your last line. The stub
independently reads the forge: a PR still open ends the attempt without an automatic retry.
If a forge request failed (for example, a timeout or service outage) and you cannot tell whether
merge was refused or completed, report that request failure and exit nonzero.
