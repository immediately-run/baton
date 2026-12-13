# AGENTS.md — Baton

Read the repository rules in [CLAUDE.md](CLAUDE.md) first. Baton tickets and their spec are
in this checkout; no entry-point skill or second checkout is needed.
To browse the spec index in a fresh checkout, use `npm ci --ignore-scripts && npm run spec:index`
and open `spec/BATON_SPEC.md`. The index is local, not committed; citations open the tracked
section files directly without generation.

## File a ticket

Before `dibber new`, review the description, plan and exit criteria. If any step can't be done
by the agent (for example, the owner must run a query in production or confirm a live result),
ask the filer to name the act and declare it as `needs: ["person:plain text"]` at filing. A
phrase match is advice, not proof that the act requires an owner.

After `dibber new`, run `baton tickets check <id>` before opening the filing PR. Address every
filing warning: declare the missing prerequisite, split or narrow the work, or write
`**Not needed:** <subject> — <why>` in that ticket using the exact subject the warning prints.
See [How tickets work](tickets/HOW-TICKETS-WORK.md) for what the check looks for.

## Work a ticket by hand

1. Read `baton board baton` or `baton ticket history baton:<ID>` before claiming. Continue the
   recorded station and existing PR or branch; a stale `status:` field does not restart a ticket.
   Do not work a ticket another runner holds.
2. Ask Baton first: `node cli/baton.mjs tickets check <ID> --claimable`, then take the ready
   leg through a Baton runner. Do not edit a ticket's status by hand or use `--offline` to
   bypass a live Baton.
3. Read the ticket and cited spec sections. Fetch, continue `claude/<ID>-*` if it exists, or
   create that branch from the default branch's tip. Implement and test the ticket, push, and
   open the PR with the id at the start of its title. Add its URL to `prs:`. Read the pinned
   implement instructions with `baton course show create-pr implement` for checks and PR format.
4. Another person or session reviews the pushed head; fix findings on the same branch. After
   the PR lands, Baton records completion at its confirmed end station. Leave the ticket in
   place without writing `done`. Release unfinished work through Baton and keep the PRs so the
   next person can continue.

## Run the course with Baton

On a host already configured for the repository, start
`baton run --home . --course create-pr`. Use `baton run` until the spec's `baton runner start`
spelling ships. For a local drill, use an isolated Baton and scratch repository/remote with a disposable ticket;
for a production drill, have the operator designate the ticket and grant the runner first.
Use the configured Baton URL and runner credential, not an owner or administrator key.

The runner takes the lease and drives each leg from the standard `create-pr` source pinned in
`.baton/baton.json`. The home keeps only its `adjudicate`, `merge` and `review` instruction
overrides in `.baton/courses/create-pr/legs/`. The launcher sets `BATON_INSTRUCTIONS` and
`BATON_TICKET_FILE`, and `BATON_ANSWER` when the leg has a
machine-read answer. Complete checks and subprocesses before exiting. Review prints `approve`
or `changes` on the last line (with the PR URL if needed). Baton, not the agent, advances or
releases the lease. Check the board and ticket history for the final station and the forge for
the merged PR; a PR on its own does not show that the course completed.

Post each review round on the PR. When fixing a round, archive its findings and their disposition
in `docs/review/<ticket>-round-<n>.mdx`, with `title` and `description` frontmatter, the reviewed
head, forge review link and verdict. Run `npm run check:wiki`. If no fix push is needed, leave
the record on the PR without changing the approved head.

## The supervising agent

**This section is for the agent that supervises Baton's runners** — the session that checks the
runners, their legs and their PRs, and steps in when they cannot go on. An agent running a
ticket's leg (implement, run-tests, review, fix, merge) is not the supervisor: skip this
section, and never edit `docs/interventions.mdx` from a leg.

Baton is meant to run unattended. Every time it does not, record it:

- **Update the course by pin, not by copy.** Standard leg changes reach Baton's runners through
  a reviewed PR that moves the `create-pr` source pin in `.baton/baton.json` to a full commit
  on `main`'s ancestry. Do not copy or `cmp` home leg scripts; with the CLI at that pin, run
  `baton repo init --check --course create-pr` against the proposed home.
- **Keep [docs/interventions.mdx](docs/interventions.mdx).** Append one entry for each
  intervention — anything you or the owner, through you, had to do before the runners could
  make progress: a retry or park answered, a PR merged or rebased by hand, a ticket closed by
  hand, a revert, a re-run job, a course or setting changed, a workflow edited, a
  diagnosis the runners could not make themselves. Monitoring that finds nothing wrong is not
  an intervention.
- **Every entry gives** a UTC timestamp, the host, the ticket ids (or `none` and what it
  touched instead), why the intervention was needed, the resolution — what was actually
  done, with commits and PRs — and how Baton should handle the situation autonomously next
  time, naming the ticket that would build it or saying *no ticket yet*.
- **Write it in the same turn as the intervention**, or the next, while the evidence is in
  front of you. One cause is one entry, even across several tickets; a second occurrence of a
  known cause is a new entry that links the first.
- **When a fix lands**, mark the entries it covers *handled by B-n* (#PR). Never delete an
  entry.
- **Never archive a ticket by hand.** A merged ticket closes in place: Baton records its
  completion (B-557), and its file keeps its path, so links to it hold. If a merged ticket
  still reads `in-review`, that is a sync gap to record and fix, not a reason to move or
  rewrite its file; `npm run check:tickets` fails a PR that renames, deletes or archives one.
- The page goes to main by pull request, like any other doc. Its MDX must compile
  (`npm run check:wiki`): code-like text such as `<sha>` goes in backticks.
- A surprise about how Baton behaves also gets a `docs/lessons.mdx` entry (CLAUDE.md, *Log
  what a run taught*). The interventions page counts the interventions; the lessons page keeps
  the understanding.
