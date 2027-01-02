# create-pr · run-tests — the deterministic gate before first review and before merge

No agent runs this leg — no model, no session, nothing to instruct. Baton's own stub finds the
ticket's PR branch in the home repository, fetches its head and the current default branch,
and merges them in a scratch worktree. It runs the repository’s test command
on that candidate, bounded and non-interactive. A conflict is red with the reason
“conflicts with the default branch”; no tests run. Green advances to the review round, or back to
merge after approval or the owner’s `merge` answer; red routes to
`fix` — never back to `implement` — and the marker names the failing script and its last lines,
so the log alone says what failed. The home checkout's own branch and working tree are never
touched. For npm commands, if the candidate's npm lockfile differs from the checkout's, the stub runs
`npm ci --ignore-scripts` in the candidate; otherwise it links the home `node_modules` if present.
Both `run-tests` and `fix` stop at `merged` without running tests or an agent if the forge
reports every PR merged and Git confirms each merge commit is on its default branch.

Set `test_command` in the repository’s pinned `.baton/baton.json` to an array of the
executable and its arguments. The runner passes each argument literally without a shell.
Use `"test_command": ["cargo", "test"]` for Rust or `"test_command": ["npm", "run", "test:unit"]`
for a TypeScript package with a `test:unit` script. Omitting the field keeps
`npm run <test_script>`, where the course’s `test_script` defaults to `test`.
An invalid array fails the leg before any verdict. Only npm commands use npm dependency setup.

For an `npm run <script>` first-review gate, a course entry in `.baton/baton.json` may opt in with `"test_rerun": {"timeout": "<pattern>"}`.
The test script must accept a file argument and write JUnit XML to `BATON_TEST_REPORT` when
set. The gate clears the path first. If every failure message matches the timeout pattern and
at most five files within the scratch tree failed, it runs `npm run <test_script> -- <file>`
for each file separately in a fresh checkout of the recorded merge candidate. Each rerun has the gate's bound and must fit within the leg's
remaining time. Only if they all pass does the red turn green, with `Baton-Tests-Host-Flaky`
and `Baton-Tests-Host` trailers and a `host-flaky` run output. The pre-merge gate requires a clean full run.
An arena opting into `test_rerun.after_no_push` can queue one new full gate from a no-push fix at
`reviewed`. The original failure stays on record. A repeat on the same tree blocks.

What you will see of it:

- **the marker** — an empty commit on the original PR head, never the scratch merge:
  `Baton-Tests: green` or `Baton-Tests: red`, `Baton-Tested` (PR head), `Baton-Tested-Base`
  (default branch commit) and `Baton-Claim`, with the reason for a red outcome. It is a record, not the
  authority: the sync counts it only as the evidence Baton recorded for that claim's run, so a
  marker anyone else writes counts for nothing. Any later push or default-branch advance
  re-opens the gate, even after approval.
- **the budget** — the gate may run 30 times (and `fix` 30 with it) while the review rounds
  stay at 3: the gate is deterministic and cheap, and spending retries there harms nothing the
  way a wasted review round does.
- **a PR in another repository** — the gate tests the home repository's one PR branch. A PR
  in a repository the ticket's `repos:` names is gated by that PR's own CI instead: every check
  on its head green passes, a red one routes to `fix`, and while they run the round waits on
  `ci`. With no PR branch at home, this leg runs nothing and makes no marker: it suspends, and
  the sync reads that CI. A ticket with PRs at home and elsewhere needs both green. A check
  named in `ignored_checks` in the home `.baton/baton.json` does not count.
- **several PRs at home** — the gate cannot choose one: the ticket is listed under Needs you
  (`run-tests-unreachable`) instead of looping; the owner answers `skip` through Baton to waive
  the first-review gate only.
- **no verdict** — a command that cannot start, or a kill the gate's own bound did not send, fails the
  leg without a marker; a timeout produces no marker. Excess output is red.

For custom logic beyond selecting the command, override the run function with
`npx baton repo init --course create-pr --override run-tests`.
