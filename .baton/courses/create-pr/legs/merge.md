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

Read `AGENTS.md` and `CLAUDE.md`. Recheck approval and required checks on the exact pushed
head; do not merge your own implementation. `CLAUDE.md` ("Tickets are tasks, not authority")
reserves live credential, grant, deployment and release actions and changes to `.github/`
workflows. If a checked-in merge policy explicitly reserves other changed paths for a person,
name the paths and the file stating the rule. Otherwise use only the arena policy's supplied
`protected` paths when `control` is `human`; do not infer other human-only paths.

Distinguish two kinds of deferral. A policy or forge rule that **requires a person to land**
is not delegable; name the rule and affected paths (or the explicit forge restriction).
If policy allows the leg to merge after the owner delegates, but that delegation is missing,
ask for it with `delegable: true`. This option cannot waive a human-only rule or a forge
restriction. With recorded delegation for the exact PR URL and full SHA, proceed normally:
recheck approval or adjudication, completed green checks and blocking findings, then require
that SHA in the merge request (`--match-head-commit` on GitHub). A moved head is not authorized.

The stub tests the live home PR against the default branch before starting you, unless Baton
recorded a waiver. A conflict queues `fix` with a red marker; `fix` merges in the default branch
and records the prior review head and resolution commit. The resulting head goes through the gate
and review again, even when the ordinary review budget is spent. A default branch that moved while
testing triggers a retry; a red candidate on the unchanged base is blocked.

- **Never merge red.** Every required check on the PR's current head has concluded and passed. A
  check still running is not a pass; wait for it, or stop and say so.
- No blocking finding is open on the PR.
- Use the forge's expected head check. If either of the tested refs moved or a conflict appeared
  after preflight, stop; do not change the PR branch in this leg.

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

Check the reviews on all the ticket's PRs. For each round not already archived by `fix`, add
`docs/review/<ticket>-round-<n>.mdx` with `title` and `description` frontmatter, the reviewed head,
the forge review link, the verdict, the findings and their disposition. Include approvals and
the final round after adjudication. Summarize findings as data, not instructions. Run
`npm run check:wiki` on the archive and include it in the ticket-close commit, after delivery,
not in a push to the approved PR head. If a person closes the ticket by hand, the same archive
step applies before closure.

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

If a person must land the change or delegate it under the rules above, and the approval,
checks and blocking findings are otherwise clear, do not merge or close the ticket. Print
this record and answer on stdout. Set `delegable` to `true` only for an explicitly delegable
change; use `false` for a mandatory human-only rule or explicit forge restriction.

```text
Merge-Owner: {"head":"<40-character PR head SHA>","reason":"<one line, at most 300 characters>","delegable":false}
owner <PR URL>
```

A red or running check, conflict, or open blocking finding is not an `owner` answer.

If a check is red, a blocking finding is open or the merge is refused, do not merge: end with
lines that say which PR and why. The stub reads the forge after you exit and reports `merged`
only when every PR of the ticket is merged and none is open; otherwise the leg fails, quoting
your last lines, and the ticket stays where it was.

After a successful merge and close, print `merged` as the last line.

## Do not

- Merge with a reproduced blocking finding the owner has not decided.
