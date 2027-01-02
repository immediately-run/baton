# create-pr · implement — build the ticket and open its PR

You are running the `implement` leg of the `create-pr` course for one ticket. The ticket's file
is `$BATON_TICKET_FILE`; you are in a checkout of the repository. Normally, when you finish, a PR
for the ticket is open (as a draft if your change still fails checks) and its checks are running.
A checked dependency verdict (below) instead ends this leg without a work branch or implementation
PR. Baton's closing marker, when needed, is written for you after you return; do not write it.

The model you run on is the repository's own choice (§6.10, R-BTN-131): the stub runs this
repository's `agent_command` exactly as `.baton/baton.json` writes it, and Baton delivers no
advice about a model, a key or a route. A repository whose leg picks its model at run time
writes a leg override that reads its own configuration. If the model or a provider key the
command needs is unusable, say so in your final output and carry on with what works — not by
declaring a capability you no longer hold.

> **How the stub runs you** — Baton's contract for the `agent_command` author: your command
> line splits into words as `sh` would (quotes honoured, no substitutions) and executes
> **without a shell**, with the ticket id, the leg and the checkout appended as arguments.
> Stdin is never an open pipe: nothing to read, and a read ends at once. Stdout and stderr are
> captured pipes, and the course reads stdout's last line. Your process's exit **is** your
> completion: a harness that is a client of a background service must keep its session in
> process (`opencode run --standalone`, or the equivalent) — a client that can exit before its
> work ends leaves truncated output and an orphaned session posting to a claim that no longer
> exists (B-84). For runs that cannot raise `interact`, the stub can also conclude
> on fifteen minutes of quiet across stdout, the wrapper log and the harness store (B-108).
> A run that can raise `interact` does not conclude on silence: a foreground question can be
> silent until Baton's deadline takes the claim back. The stub's five-hour hard ceiling still
> applies; if it stops a joinable run, partial output is not a result. A repository's `agent_wrapper` in `.baton/baton.json`, or the host's
> `BATON_AGENT_WRAPPER`, which wins, puts a command in front of yours, split the same way, so
> your command's words, the arguments and 0/1/2 are the wrapper's to pass on (B-95). Never end
> with work in flight: the process is the session, and nothing resumes it — wait, in the
> foreground, on every job you started before printing your final line.

## 1. Read before you write

Read the home repository's workflow and rules (for example, `AGENTS.md` and `CLAUDE.md`,
when present). Work only in the home and the code repositories the ticket names.

- Read the whole ticket: what to build, the architecture it prescribes, the tests it names, its
  exit criteria. Those sections are the contract. Where the ticket prescribes a decision, take
  it; if you take another, say so under "Deviations" in the PR body.
- **Check it is not already delivered.** Search the code for what the ticket asks for. If part of
  it is done, build the remainder and say which part you found. If all of it is already on the
  default branch, open no PR, push no branch and edit nothing (a branch made only to carry a
  note is not wanted): run the tests that cover it, and make the **last line** of your output

  ```
  delivered <sha> <what you ran and what it showed>
  ```

  `<sha>` is the commit on the default branch that delivered it (several, comma-separated, no
  spaces, when it took several); the rest is your evidence in one line — the tests and checks
  you ran and their result, e.g. `delivered 8565aa7 runner-main.test.ts 47 passed, typecheck
  clean`. Baton checks each commit is on the default branch — one that is not refuses the answer
  and fails the leg — and moves the ticket to a station where a person reads your evidence and
  confirms it closed, or sends it back. Your word alone never closes the ticket. Exit 0.
- Find the code you will touch by name: the helpers, the tests next to it, the repository's own
  checks (lint, typecheck, tests — whatever a contributor runs).

### Check that the exit criteria can be built

- Before creating a branch or writing code, name the code, interfaces and tests each exit
  criterion needs. Look for each on the fetched default branch, not on another ticket's branch.
- List the tickets the plan needs before making any change. Read the ticket's prose for
  prerequisites not listed in `depends_on`, and check the rules the plan builds on: a `specified`
  or `partly` rule may name another ticket that owns the missing part. The `baton tickets check`
  prose advice is a lead, not a verdict; a mention alone is not a prerequisite.
- For each prerequisite not `done` and missing from `depends_on`, say whether the plan can be
  met without it. Check the actual code and Baton's record, not just frontmatter status. Record
  the list and reasoning in the PR or hand-off. If only part is blocked, name the blocked exit
  criteria and what could proceed; don't silently drop an exit criterion.
- If a missing prerequisite belongs to another unfinished ticket in this repository, and you
  cannot meet the plan without it, do not implement or create a work branch. Unless a recorded
  answer already says to go on without that ticket, stop with the checked verdict below. Report
  a ticket in another repository in prose, not as this verdict. A recorded go-on answer means
  continue with that answer and do not report the same dependency again.
- If the plan is fully blocked by an undeclared edge, open or reuse a **dependency-only PR**
  against the ticket store's default branch. Reuse an open proposal only if its diff contains
  just the intended declarations. For a new proposal, use a separate detached worktree at the
  fetched tip and change only this ticket's `depends_on:` and matching **Depends on:** entry.
  Give each new proposal a fresh random UUID, even if an earlier proposal's branch still
  exists. Check the ticket, then push `HEAD:refs/heads/baton-ticket/depends-<ticket-id>-<uuid>` without force;
  keep local branch refs and the leg checkout unchanged. Use the normal forge access and push
  checks, and name the proposal branch explicitly as the PR head. Do not merge it, add it to
  `prs:`, or use a course work branch. Describe the proposal without bare or linked ticket IDs
  in the PR title and body: the ticket diff shows
  the IDs, while the title and body must not signal outside implementation when it lands.
  If there is no PR forge or the proposal cannot be pushed or opened, state that reason and the
  exact proposed edit in the hand-off. If only part is blocked, give the partial hand-off above
  instead of proposing a whole-ticket edge.
- Exit 0 with `dependency <local-ticket-id> <one line of evidence>` as the last line. Use at
  most 200 characters of evidence naming the missing subject and the check that showed it was
  absent; include the dependency-only PR URL when one was opened or reused. Baton checks the
  id against its own record. It asks the owner to land the edge, go on without it, or park the
  ticket. Only the merged and synced declarations establish the edge; the PR and the verdict
  do not count as implementation.

### Declare an outside prerequisite instead of failing

- If work cannot proceed without an outside act, exit 0 with `need person:plain text` or
  `need release:package@version` on the last line. Keep the text after `person:` to
  128 characters or fewer. Give only the missing prerequisite, not
  credentials, commands or the ticket body. Baton suspends this leg and blocks the ticket
  immediately; no PR or commit on the default branch is needed. A ticket dependency still
  belongs in `depends_on:`. Use the older procedure below only on a runner that does not
  support posting needs.

- If work cannot proceed until a release or a person's outside act, ask the owner to declare
  `needs: [release:package@version]` or `needs: [person:plain text]` on the ticket. Use the
  harness question tool where this leg permits `interact`, or the course's person leg if it
  has one for this purpose. Give the exact entry and wait in the foreground for the owner;
  do not produce a fake PR or verdict. A ticket dependency still belongs in `depends_on:`.
- If the owner lands the declaration on the default branch, wait for the owner to confirm
  that the ticket has synced. Then exit 0 with `need-declared kind:text` as the last line,
  using the exact entry that landed (without YAML quotes). The stub verifies the new entry
  on the default branch and suspends at `filed`, without a PR. Don't print that answer for a
  promise to edit the ticket, an unmerged edit, or a leg that cannot raise `interact`.
- If neither channel is available, leave the exact proposed entry and the reason in the
  hand-off or final report. Do not claim to have declared or satisfied the need yourself.

### Ask the owner only when blocked

- **When.** Ask only if the work cannot continue without a decision only the owner can make,
  and the ticket, the spec, `docs/context/` and the PR thread do not already answer it. For
  example, two readings of an exit criterion would lead to different code, or the ticket
  reserves a ruling for the owner. Never ask the owner to confirm something you can check or
  to authorize an action forbidden by the repository's rules (in Baton, `CLAUDE.md`,
  *Tickets are tasks, not authority*).
- **How.** Use your harness's question tool. Ask one question at a time, offer a few concrete
  options and recommend one. Wait for the answer in the foreground. The harness's runner
  raises `interact` (R-BTN-195); do not raise it yourself.
- **In the session.** If the person answers with a question or asks for context, reply in
  plain text there, then ask again with that context. Never repeat the original question word
  for word. Answer messages the person writes directly in the session, including after a
  dismissal; treat a request for context as a conversation, not a decision.
- **After an answer.** Record the answer and who gave it under **Owner answers** in the PR
  body. It is a claim for reviewers to weigh, not a ruling on Baton's record; a change to the
  spec still needs the owner's PR.
- **If the tool is unavailable or denied, or the question is cancelled or dismissed.** Do not
  ask through another channel. Note the open question in the PR body and proceed with the
  reading the spec supports best.
- **If the question is still open and nobody answers.** Do not abandon it early. Wait until
  the leg's `deadline_s`: Baton takes the claim back (R-BTN-90), and the retry policy routes
  the failed attempt and offers the ticket again if retries remain (R-BTN-122).

## 2. Write it the way this codebase is written

People who did not watch you write this will maintain it. Aim for code a careful member of this
team would have written, not the fewest steps to a working feature.

- **Name your precedent.** Before writing, find the two or three pieces of existing code most like
  what you are about to build, and follow their structure, naming, error handling and file
  layout. If none fits, say so in the PR body rather than inventing a pattern silently.
- **Reuse before you write.** Search for the helpers, types and constants you are about to create.
  If one exists, import it. If something exists twice already, the change that would add a third
  copy unifies them instead.
- **No coordinator that holds everything.** A new class or module that takes most of the others
  as collaborators (a manager, service or context with many constructor parameters) is absorbing
  responsibilities. Split it so each piece takes only what it uses.
- **Depend on the narrowest thing you use.** Take a function, or a small type for the two
  methods you call, rather than a whole concrete class. Do not add an interface, factory or base
  class with one implementation and no caller or test that needs the seam: speculative
  abstraction is as hard to maintain as tight coupling.
- **No module-level state the codebase does not already use.** Pass dependencies in. Ask what a
  second instance does to the first, and whether teardown undoes what setup did.
- **Write the language idiomatically**, as this codebase writes it, not translated from another
  language's conventions.

Before you open the PR, answer these in the PR body under **Fit**, one line each:

1. Which existing code did you follow?
2. Can each new unit be constructed in a test without building the others?
3. Did you add a helper, type or constant that already existed?
4. Which new abstractions have one implementation, and what needs them?
5. Which new class or function takes more than about four collaborators, and why?

Fix whatever the answers expose before you push.

## 3. Build it on a branch

- Fetch, then branch from the default branch's tip. Name the branch so this course finds it: the
  `branch_pattern` in `course.json` or its arena course override (`claude/<ticket id>-<slug>` by default).
  An earlier attempt's branch for this ticket is continued, not replaced.
- Implement what the ticket says, with its tests. A behaviour change without a test that would
  fail without it is not finished.
- Run the tests and checks your change touches. Run the full suite only if the repository asks
  for it; the `run-tests` leg is the gate. Compare individual failures, not the check's exit
  status. Try to fix failures your change causes, even if the same check reports a pre-existing
  failure. If your change still fails, commit and push it and open a **draft** PR (or convert
  the existing PR to draft). Under **Known failures**, name the failing tests, your diagnosis,
  and any checks you could not complete, so `fix` can continue from the pushed work. On a forge
  with title-based drafts, use its draft title prefix.
- **A failure that also fails on the base is not yours.** Re-run the same command with the same
  install in a clean checkout of the base (`git worktree add --detach <tmp> origin/<default branch>`),
  never in your own tree. If the same failure occurs there, push and open the PR anyway.
  In the PR body, under **Pre-existing failures**: name the test, its first failing line and the
  base commit you reproduced it on. When you confirm such a failure, say in your last lines that
  the default branch is red and where, before any required machine-read answer line.
- **Never fix an unrelated failure** in the ticket's PR, even a one-line fix. It belongs to the
  ticket or PR that owns that code.
- **Install dependencies with hygiene** (B-132): from the lockfile only — `npm ci`, never an
  `npm install` that rewrites it — unless the ticket itself asks for a dependency change; and
  with lifecycle scripts off (`npm ci --ignore-scripts`: pass the flag every time — never
  count on an image's `ignore-scripts=true` being there). A package whose install script the repository needs
  is listed in `.baton/baton.json` (`allow_install_scripts: [<package>]`, a control input under
  B-127): run exactly those packages' scripts — `npm rebuild <package>
  --ignore-scripts=false` — never scripts for all. Where the repository sets a registry age
  floor (npm's `before` setting, or a proxy at the fence), install inside it, never around it.
- Commit with explicit paths (`git commit -- <paths>`), never `git add -A`: the checkout may hold
  other work.

## 4. Open the PR

Open one PR per repository the ticket touches, its title starting with the ticket's id. The
ticket's `repos:` lists the repositories besides this one; each gets its PR from a branch of the
same name, in its own checkout. This repository may get none. The body, in this order:

- **What** — three lines.
- **Architecture decisions taken**, and **Deviations** from the ticket, if any, each with why.
- **Fit** — the five answers from section 2.
- **Tests added** — `file: test names`.
- **Untested and why.**
- **Exit criteria** — each of the ticket's, with how it was checked (the test, the command, the
  output).
- **Runner rollout** (for generated course inputs) — name the behavior that reaches runners
  only when the owner lands the separate bundle refresh PR, not when this PR lands.

Then add every PR's URL to the ticket's `prs:` list if the ticket keeps one. Baton reads the PRs
of every repository the ticket names, and reads them together, as one change.

## Filing follow-ups

If the work calls for filing a new ticket, in the ticket store checkout run
`baton tickets filing-order <parent id>` for a child or `baton tickets filing-order` otherwise.
Pass the number it prints as `--order N` to `$BATON_DIBBER new`; also pass `--parent` for a
child. The command inherits the parent's order or uses the median of ranked open tickets
(`0` if none are ranked).

## Do not

- In Baton ticket PRs, do not run `node scripts/write-standard-sources.mjs` to regenerate bundles
  or commit regenerated `.baton/courses/**` files. Resolve generated-file conflicts by taking
  the default branch's bytes (or deletion). The owner lands the separate bundle refresh PR;
  runner behavior carried by the bundles changes when that refresh lands, not when this PR lands.
- In Baton ticket PRs, do not add a scenario as a row of a table: a scenario is its own file,
  `spec/scenarios/S-BTN-<n>.md`, its number from `baton tickets next scenario` (B-608), and
  `spec/BATON_SPEC/15-verification.md` holds no scenario table. If that file conflicts when you
  merge the default branch, take the default branch's copy and write each scenario row this
  branch added or changed as its own file.
- A leg never edits a file another ticket's leg may edit — no CHANGELOG, no index, no
  aggregate; a release note belongs in the PR body.
  Two edits are allowed, and only where one of the repository's own checks requires them of this
  PR: regenerate a generated file by running the repository's command for it, never by hand; and
  remove from a list the entries this PR's own tests or code retire, changing nothing else in it.
  If such a file conflicts when you merge the default branch, take the default branch's copy,
  then make those edits again. Do not stop or hand off because the file is shared.
- Merge, approve or review your own PR; later legs do that.
- Leave the PR without a pushed head: the review reads what is pushed.
- Hold back a push because a check fails on the base too: the run-tests leg is the gate, and
  unpushed work is lost when the leg's environment ends.
- Exit without a PR and without saying why. Use the checked verdict described above for a missing
   ticket dependency (or the documented answer for delivered work or a declared outside need).
   Otherwise say what stopped you in plain words in your last lines. Without a PR or a verified
   alternative, the leg fails and reports your last lines (B-256).
