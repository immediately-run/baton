---
title: "A default-branch cursor for merge facts: feasibility finding"
description: "A cursor can discover verified PR landings, but Baton's current record cannot verify that a claim pushed the PR head branch."
---

# A default-branch cursor for merge facts

**Status:** tickets: none yet

[B-401](../../tickets/archive/B-401.mdx) takes its gap-only exit. The default-branch walk can
find a PR and verify its landing, but Baton's record cannot replace the relay's branch-head
record for the separate check that a claim pushed the PR head branch.

## What the inputs prove

- **The claim's branch and scope** say where the claim was meant to work.
  [R-BTN-8](../BATON_SPEC/01-what-baton-is.md#sec-1) allows the holder to report an end
  ref; it is optional and can be a URL instead of a commit. §4.3's `claim_shas` and
  `claim_prs` are reported references, not receipts for ref updates. Even a reported SHA
  that equals the forge's PR head does not establish who put it there or under which claim.
- **Ancestry** can show that a reported commit became reachable from the default branch.
  With an ordinary merge, a merge parent can locate the branch's work; it does not identify
  the pusher. On plain Git, ancestry is the only such signal and cannot establish push
  attribution.
- **Squash messages and forge lookups** can supply a candidate PR when squash or rebase
  changed the SHAs. A `(#N)` is editable text; a commit-to-PR association can include a PR
  that did not land it. The forge can confirm which PR merged, its base and head, and the
  actual merge result. Those are landing facts, not a binding between a head-branch push
  and a Baton claim.
- **Accepted PR mappings** under [R-BTN-139](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4)
  and [R-BTN-203](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-2) establish which PR belongs
  to the ticket. An explicitly named PR or a same-repository branch match can be hand-opened;
  a person can also open a PR on a branch a claim pushed. Who opened the PR is not who pushed
  the head, and a missing claim report does not classify the push as a human act. Using the
  mapping in place of attribution for every PR would change the requested check.

For example, a claim can report commit `H` for its work branch and a person can independently
push `H` to that branch. If the same PR then lands, the claim report, branch and merge
ancestry, merge message and forge PR metadata are the same as if the claim had pushed `H`.
Even where GitHub delivers a push record, [R-BTN-73](../BATON_SPEC/03-repositories-and-forges.md#sec-3-3)
records the actor and ref update, not the claim; the record expires after 24 hours and is
not available on plain Git. A shared forge login also cannot distinguish its sessions.

## What is missing

The strict check needs a durable, authoritative link from the head repository and ref update
to the Baton claim that made it, available even when the reader sees the landing late. No
current Baton input supplies that link across the required repositories. The owner must
decide whether to require such a record or change the verification criterion to a verified
landing plus the existing accepted ticket mapping. Until then this PR specifies neither the
reader nor its cutover (B-401 items 2–6). It does not amend R-BTN-192, R-BTN-203 or the build
contracts, and does not authorize retiring the forge sync.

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
