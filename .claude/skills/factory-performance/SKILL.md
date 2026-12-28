---
name: factory-performance
description: Measure how the software factory (Baton and its runners) is doing over a window, or before and after a change — ticket PRs merged, leg counts and times, what each fix leg changed, what reviews led to, merges by a leg or by hand, and interventions. Use when asked "how is the factory performing", "did that change help", "has performance improved", for the numbers behind a supervision report, or for a before/after comparison around a restart, upgrade or course change.
---

# Measuring the factory

`measure.mjs` (here) reads Baton's ticket histories, GitHub's PR list and git, and prints one table
for a window, or two for a before and after. It only reads: it writes nothing to Baton or GitHub.

## Run it

Run it from a clone of this repository with the work branches fetched
(`git fetch origin '+refs/heads/claude/*:refs/remotes/origin/claude/*'`), with Node 24 and `gh` signed in.

```
node .claude/skills/factory-performance/measure.mjs --from 24h -i KEY
node .claude/skills/factory-performance/measure.mjs --from 2026-12-01T08:36 --split 2026-12-01T11:46 --to 2026-12-01T14:37 -i KEY
```

- `--from`, `--split`, `--to`: an ISO time (local unless it ends in `Z`), or a span back from now
  (`24h`, `7d`). Without `--split`, one window.
- `-i KEY`: the key `baton ticket history` signs with. Use the key the owner has approved for
  reading; without a named key, ask which. Never print it. An owner key runs a released CLI only
  (B-138): name it with `--cli PATH`.
- `--tickets B-1,B-2`: read only these. Otherwise every ticket with a `claude/<ID>-*` branch whose PR
  was updated since `--from`. For a runner session, use the tickets it claimed, so the two windows
  hold the same work.
- `--hq PATH` points to the HQ checkout (default `../hq`). Fetch its latest records first.
  `--log-ref REF` selects the **HQ** ref (default `origin/main`). To include an unmerged
  records PR, name its fetched branch. Missing history displays as “log not read”.
  The counter reads UTC start times from filenames in `factory/interventions/`.
  Date-only records count only in windows covering their whole UTC day.
- `--json` also writes the result to a file, for a later comparison.

Ask the user for the window only if it is unclear; otherwise take the last 24 hours, or the time
since the last change, and say which. Choose the split at a *named event* (a restart, a merge, the
last report), before looking at the numbers.

## What each row means

| Row | Reading it |
|---|---|
| reached merged by a merge leg / otherwise | Whether the factory finishes on its own. "Otherwise" is a person or the supervisor. A merge by hand while a merge leg runs is credited to the leg. A ticket counts once per window. |
| fix: changed / merge only / nothing | Compares the fix's commit with the last commit a leg left before it (`run-tests`, `implement` or `fix`), first-parent. "merge only" merged `main`. Nothing and merge only are the empty rounds. |
| fix: unreadable | The commit is not in the clone, or no earlier commit was read. Fetch, and rerun, before drawing anything from the fix rows. |
| review led to | The leg that followed each review. |
| legs abandoned | Legs that ended without finishing, with the claim's reason. A drain's `released:requested` is not a failure. |
| intervention log entries | Entries in the log, not effort: an entry recording the owner's words is one too. |
| legs with no start read | Counted, with no duration: the history ended first. |

"Merged" for a ticket is when Baton saw it; "ticket PRs merged" is when GitHub did. They can differ.

## Before you say it improved

Report the table, then a reading that says all of these that apply:

1. **Sample size.** Under about 20 legs of a kind in a window, say so and call it an indication.
2. **The mix.** Different tickets in the two windows, or one slow ticket, moves a median. Name it.
3. **What was live.** Which CLI, executor and server version each window ran. A fix that has merged
   but not been installed on the runner is not in the numbers.
4. **Cause.** The table shows that two things happened together, not that one caused the other.
5. **Who did the work.** Separate what the runner finished alone from what a person or the
   supervisor merged, unblocked or corrected.
6. **Your own part.** When the supervising agent is measured by this, it is grading its own work.
   Say so, and count its mistakes that cost the runner time.
7. **What the table leaves out.** It does not measure inference cost, waiting before a first claim,
   or review quality.

End with what to measure next, and at most three numbers that would show the change worked.
