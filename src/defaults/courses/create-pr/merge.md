# create-pr · merge — land the PR and close the ticket

You are running the `merge` leg of the `create-pr` course. The ticket's PR was approved, or
adjudicated with nothing reproduced. The ticket's file is `$BATON_TICKET_FILE`. When you finish,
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

The stub owns the landing for a single open config-repository PR. It requires a green pre-merge
record for the live head and default branch. Check that the home PR is eligible under the
repository's merge rules. After handling follow-ups and sibling PRs, print `ready-to-land` as the
last line only if it is eligible. The stub then verifies the candidate tree and fast-forwards
the tested default tip to that candidate. It refuses a stale or rejected write.
The first-review test waiver does not cover merge. Never merge or push a config-repository PR
from this agent. Other repositories still use their own CI.

- **Never merge red.** Every required check on the PR's current head has concluded and passed. A
  check still running is not a pass; wait for it, or stop and say so. A check named in
  `ignored_checks` in the home repository's `.baton/baton.json` counts for neither.
- No blocking finding is open on the PR.
- Recheck approval on the exact head that will merge. For sibling merges, use the forge's expected head check. If
  either of the tested refs moved or a conflict appeared after the gate, stop; do not change the
  PR branch in this leg.

## Merge

- Merge sibling PRs the way each repository merges (its settings or its contributing guide); a merge commit
  when it says nothing.
- **Check the change was delivered:** the merge commit is an ancestor of the default branch
  (`git merge-base --is-ancestor <merge commit> origin/<default branch>`). A PR merged into
  another feature branch reports merged and is nowhere near the default branch.
- A home PR that targets another branch must be retargeted and go through the gate again;
  do not retarget it in this leg.
- A ticket with PRs in several repositories (its `repos:`) merges every one, each delivered to
  its own default branch; the ticket is merged only when all are.

## Close the ticket

Baton closes the ticket when it records the confirmed end at `merged`. Do not change the ticket's
status, move its file, or push a separate closure commit. Reviews not already recorded on the
branch stay on the PR; do not modify an approved head to archive them.

**Open should-fix findings become one follow-up ticket.** A PR may merge with should-fix findings
still open: only blocking ones stop it. Before you close the ticket, list every should-fix finding
on the ticket's PRs that no reply closed and no commit fixed, and file them as **one** new ticket
with `$BATON_DIBBER new` (the order from `baton tickets filing-order`, as the fix leg files
follow-ups), its body naming this ticket, each finding's link and its one-line mechanism, and
`depends_on` empty. Nits are not filed. With no open should-fix finding, file nothing. Name the
new ticket's id in your last output before the answer line.

## When you do not merge

If a required check is red, the PR conflicts, a blocking finding is open, or the forge refuses
merge, do not merge. Exit 0 with the PR and the concrete reason on your last line. The stub
independently reads the forge: a PR still open ends the attempt without an automatic retry.
A confirmed conflict against the default branch in any sibling PR of this ticket instead
queues `fix`. The stub records the PR, its head and the default branch commit; an unknown
mergeability result does not count. A resolution can get its own review when ordinary rounds
are spent. Home PR conflicts are still handled by the test gate.
If a forge request failed (for example, a timeout or service outage) and you cannot tell whether
merge was refused or completed, report that request failure and exit nonzero.

## Do not

- Merge with a reproduced blocking finding the owner has not decided.
