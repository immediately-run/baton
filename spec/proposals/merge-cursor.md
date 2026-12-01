---
title: "Proposal: a default-branch cursor for merge facts"
description: "Baton reads and verifies landed changes without a relay, then retires the forge half of the sync once the replacement is proven."
---

# A default-branch cursor for merge facts

[B-401](../../tickets/B-401.mdx) specifies the `pr-merged` part of the
[fact reader](security.md#6-the-fact-reader-r-btn-192-proposed) and its cutover. It does not
change the running sync or the other fact kinds.

## The record is enough to find candidates, not to prove a push

Baton can dispense with the relay's branch-head log. Under
[R-BTN-8](../BATON_SPEC/01-what-baton-is.md#sec-1), a claim can report an end commit, and §4.3
serves reported commit and PR references as `claim_shas` and `claim_prs`. The claim's work branch
and scope narrow the search. An end ref is optional and need not be a commit; even a SHA does
not say which ref received it or account for later pushes. A hand-opened PR may have no claim at
all. Requiring a matching reported push for every PR would lose work that
[R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2) already counts.

For a merge commit, a reported head newly reachable through a merge parent suggests a branch
and ticket. Squashing and rebasing can change all the SHAs, so a `Merge pull request #N` or
`(#N)` in a message, or the forge's commit-to-PR association, can suggest a PR instead. A
message can be edited and a lookup can return unrelated PRs (for example a PR that contained
the commit but did not land it). None proves a push, a merge, or ticket ownership. The default
branch supplies the landed objects, the forge verifies the PR's landing, and the existing PR
mapping supplies the ticket. No complete push journal is needed for those checks. A forge that
cannot verify the landing has a coverage gap, not permission to guess or to retire its sync.

## Reader and cursor

`status: specified B-403` ([build ticket](../../tickets/B-403.mdx)). For `pr-merged`, the
[R-BTN-192](../BATON_SPEC/12-security.md#sec-12-8) reader runs outside Baton as a pinned,
deterministic CLI process, executing no repository or course code. It may share a deployment
with the merge runner but does not need [B-140](../../tickets/B-140.mdx) or a merge credential.
Its host holds read access to Git and, on a forge, read-only access to the repository and PR
metadata. The reader signs its posts separately as the `service:` key the ticket's arena policy
admits for `std:arrival@1` (R-BTN-181, R-BTN-188, R-BTN-191). Neither credential goes to a leg.

The reader durably stores a cursor per registered repository, bound to its default ref and
identity (R-BTN-47, R-BTN-138). An owner selects the initial checkpoint; starting at the tip
does not attest older work. About once a minute, whether or not a fact leg is waiting, the
reader fetches and pins the default tip. It reads ticket declarations, claim references and
the current graph and position from Baton's accepted record; it does not fetch instructions
or credentials from commits or PRs. With the cursor still an ancestor, it processes the
newly reachable commits parents first. It checkpoints the tip only after the range has been
processed, including durable recording of verified merges that still need a later completion
check. Failed reads and failed writes are retried, not treated as negative results. Restart
replays unfinished work without a duplicate arrival (R-BTN-39); a confirmed negative is logged
with the commit and reason and produces no arrival.

If the cursor is no longer an ancestor, or the default ref or repository identity changes, the
reader raises a repository condition and stops attesting from that repository. Missing history
or a failed fetch is not evidence that the branch was rewritten. Only an owner can acknowledge
the condition and set a new checkpoint; the reset discards stale pending observations and is
recorded with both checkpoints. No webhook feed, scheduled forge sync or relay fills a gap in
the cursor's history.

## Verification and course arrival

`status: specified B-403`. For each commit the reader tries claim and ancestry hints, then
message references, then the adapter's commit-to-PR lookup (GitHub: `GET /repos/{owner}/{repo}/commits/{sha}/pulls`;
GitLab: the commit's associated merge requests; for a single-result lookup such as Gitea's,
no result is not proof that no other PR exists). An unverified hint does not end the search.
The adapter must verify the base repository by id and the base branch against the registered
default branch. It must confirm the PR is merged and its merge-result SHA is the walked commit.
For a rebase merge it must establish the actual landed commit range and use the forge-confirmed
terminal SHA as the result; association or patch similarity alone does not establish that range.
Use the same result SHA for every discovery of that PR. Ambiguous mappings attest nothing.

Verify the PR head against the ticket mapping of R-BTN-203 and
[R-BTN-139](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4). A claim's reported branch or PR
helps find candidates but cannot bypass that mapping. A hand-opened PR counts with no claim
when it is explicitly named in the ticket's accepted `prs:` under the existing trust and reach
rules, or its same-repository head matches the ticket's branch pattern (R-BTN-141). A filing PR
that does not map to the ticket as work, a PR on the wrong base, and an unrelated direct push
produce no merge arrival. [B-443](../../tickets/B-443.mdx) owns exclusions for partial PRs.
On plain `git` there is no PR lookup: a reported head on the live ticket's work branch must
become reachable from the default branch. Use the first commit on the new tip's first-parent
line that introduces that head, not a side-branch commit. A similar tree, mention or changed
SHA is not enough. Ancestry does not identify a pusher or prove an approval.

Use R-BTN-203's aggregate completion test (`mappedMerges`): at least one default-branch merge
in every repository required by `repos:` or a mapped PR not closed unmerged, at least one merge
overall, and no open mapped PR. Closed unmerged PRs impose no requirement on their own. An
unreadable repository or an incomplete PR list cannot satisfy the test. Verify against all the
ticket's mapped PRs, not just results seen since this process started. Keep affected live
tickets pending and recheck their mapped PRs and course position, even when the tips have not
moved: another PR can close unmerged or a ticket can acquire an applicable fact edge without a
default-branch commit. This is a targeted recheck, not a second feed of landed commits. For a
multi-repository change every repository the reader must verify needs coverage; reach under
R-BTN-140 alone does not supply a cursor. For a plain git home the ancestry result supplies
the home landing; any forge-backed repositories in the same change still need forge verification.

For a complete hand merge with an applicable fact edge, post one `std:arrival@1` for the whole
change, with the last verified merge-result SHA as `ref` (R-BTN-203), not one post per commit
or repository. Preserve R-BTN-203's exclusion of merges already reported by a `merge` leg.
Use the course's fact leg and its outcome, not a station inferred from a snapshot. Only
[R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1) applies or defers the arrival. Without a
completion or an applicable edge the merge reader posts no arrival.

## Evidence and retirement of the forge sync

`status: specified B-405` ([build ticket](../../tickets/B-405.mdx)). With the forge half of
the sync retired, a separate outside-work evidence pass of the trusted reader deployment,
not the ticket-store sync or the `pr-merged` pass, posts `std:evidence@1`. Its `service:` writer
must be named for that type in the arena policy. It consumes verified landings and the cursor's
new first-parent commit observations. It preserves R-BTN-203's `merged-early` and `mention`
filters, including when not all mapped PRs have merged or no fact leg takes a verified hand
merge. It passes only `ref` and `kind`, never PR or commit text. It retries unfinished reports
from durable work and relies on R-BTN-39 for evidence deduplication and reconcile queueing.
A rejected arrival is not itself a substitute for this evidence. The course still models
outside moves: [B-404](../../tickets/B-404.mdx) supplies this arena's `merged-by-hand` and
reconcile edges.

Before removing the old writer, run the replacement in shadow on a live repository for at
least seven consecutive days with real outside merges. Compare its proposed arrivals and
evidence with the old sync and with the forge and Git record; investigate every difference,
including misses by the old sync. No missing, false or duplicate arrivals or evidence may
remain unexplained. Exercise a restart with merges during the outage, replay with no duplicate,
an early or multi-repository merge, and a rewrite that stops the reader (the rewrite may be
tested on a disposable repository). Require the check for every forge and merge strategy the
cutover will rely on. Validate the service writer and both course edges before disabling the
old writer. Do not cut over an arena while another configured fact kind, an uncovered code
repository or another consumer of the retired integration still depends on it without a
replacement. The soak is a prerequisite to retirement, not a permanent backstop.

Then the thin sync reads the ticket source and posts tickets and closures
([R-BTN-74](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2)). It no longer reads forge facts,
markers or verdicts, or posts `std:arrival@1` or `std:evidence@1`. Remove the forge-only
notification-to-sync path (R-BTN-73), its backstop and forge dispatches for those syncs
(R-BTN-94), and its use of R-BTN-96 and R-BTN-139. Ticket-store changes still request a sync.
Consumers of push provenance or control-path findings must not silently lose their input
when a notification route goes away. The workflow edit is the owner's act under B-405.

## Build scenarios

- **B-403 (extends S-BTN-196 for `pr-merged`):** ordinary merge, squash with and without `(#N)`,
  rebase, hand-opened and named fork PRs, wrong base, unrelated commit and filing PR. Only
  verified mapped work counts; on plain git only a newly reachable reported branch head counts.
- **B-403:** restart across three merges; failed forge read or attestation followed by retry;
  rewrite and owner reset. No skip, duplicate or arrival while a rewrite is unresolved.
- **B-403 / B-405 (successors to the merge and evidence cases of S-BTN-309):** two repositories
  and a sibling PR still open, then closed unmerged without a push; a claim-merged PR;
  a complete hand merge at a station without the fact edge. Completion attests only at the
  right time; the evidence pass queues reconcile only as R-BTN-39 permits.
- **B-405:** after cutover, ticket-store sync still posts tickets and closures; the forge sync
  path sends nothing and only the admitted service writer's evidence counts.

## B-401 decision history

- **2026-11-28, the owner (Claude Code):** "The plan is to drop git forge sync which become
  unnecessary once we have the git proxy in place. This should be included in 0.1." The owner
  chose the forge half only and initially said "Baton ships it". For outside moves: "By design,
  this should be infrequent, but it does happen even when the whole team uses baton eg: to merge
  PRs changing course leg logic. I would prefer a forge specific webhook if possible, but a sync
  action (like today) run infrequently is also a solution, or inspecting git tree state - post
  merge, the changes are on main after all." The owner asked, "If even squashed merges refer to their PRs
  in the merge commit message (a reference baton / fieldhouse can verify with the forge), then
  do we need all 3 layers?" and accepted the single walk: "yes, rewrite the plan, goal and B-374".
- **2026-12-01, the owner (Claude Code on bering):** "Your recommendations for all 3", in
  [#470](https://github.com/immediately-run/baton/pull/470). The relay and per-claim tokens are
  Fieldhouse's forge gate in 0.1 (FLDH-60 and FLDH-61); Baton ships no proxy, and the retirement
  follows a proven walk rather than gating the release. On correcting the evidence and coverage
  in the ticket: "A,b,c: yes you may."
