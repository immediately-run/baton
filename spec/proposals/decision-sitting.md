---
title: "Proposal — the sitting: answering everything that waits on you, in one session"
description: "A design, not built: a person answers every parked leg waiting on them in one sitting — a Claude session holding the person's own Baton MCP credential, walking the entries one at a time with the recommendation first, or the dashboard's walk page where no Claude is at hand. An answer is a reply; a discussion opens that leg's conversation in its own session. Written from the owner's human-attention design session, 2026-12-09 to 2026-12-12."
---

# Proposal — the sitting: answering everything that waits on you, in one session

**Status:** unscheduled, tickets: none yet — a design for the owner's decision. Nothing here changes a rule. It is the
person's side of [park and reply](park-and-reply.md); what tells the person a sitting is due is
[notification routing](notification-routing.md). The whole workflow is in
[the human-attention plan](../../docs/plans/human-attention.mdx).

## The goal

The owner, 2026-12-09: "When I wake up, I would like to receive a notification for a single session
which asks the questions for every leg sequentially, allowing me to unblock each of them without
having to separately open up each ticket in the dashboard or a separate notification for each one
on my phone." And later the same day: minimal context switching, even with many tickets, whenever
a person has the capacity.

The docs repository's `process-decision-packets` skill is the model: it shows each open packet as a
tap-to-answer question, recommendation first, takes the answers, carries them out, and the owner
answered one in about thirty seconds on 2026-09-26. The sitting is that experience over Baton's
parked legs, where the answers are recorded by Baton and the legs resume without anyone carrying
anything out by hand.

## The sitting

1. **Load.** The person's Needs-you entries that wait on them ([R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3), one entry shape after
   B-544), urgent first ([notification routing](notification-routing.md)), then by age. Before
   asking, re-read each: a question answered by someone else since, or voided by a moved head, is
   not asked. Re-reading narrows the race but does not close it: the reply carries the `sha` of
   the head the person was shown, and Baton refuses it if the head has moved since
   ([park and reply](park-and-reply.md), *A question about a head is bound to it*).
2. **Ask, one entry at a time,** with the question, the finding, the course's `replies` and the
   leg's text suggestions as choices, and the recommendation first. As in the docs skill (B-133), a
   reply whose outcome touches credentials, grants, CI, deploys or another repository is never
   pre-selected and never answered on the person's behalf, and its effect is shown as Baton
   computes it.
3. **For each entry, one of three:**
   - **Answer** — a tap or a line of text. The sitting writes the reply ([park and
     reply](park-and-reply.md) §2) and moves on; the leg resumes in the factory. Nobody waits for it.
   - **Discuss** — opens that leg's conversation in a session of its own, rehydrated from its
     archive. The person talks it through; "carry on" parks the leg with the transcript and the
     person returns to the walk. One session per discussion keeps one ticket's text out of another
     ticket's answers.
   - **Skip** — the entry stays.
4. **Summary**, short, for a phone: what was answered, what is the person's to do by hand (a reply
   that needs `[human]` proof, with its link), what is still open.

The sitting covers decisions about factory work. The person's harness keeps their
other conversations, including unfinished design discussions.

### Where it runs

- **A Claude session holding the person's own Baton credential.** The person adds Baton as a
  connector in claude.ai and approves it from their own dashboard session: a person's MCP
  credential, driver `person`, through the standard MCP authorization flow
  (BATON_MCP_OAUTH_SPEC, B-73, which already admits claude.ai's callback). It is human-driven
  ([human intent](../../docs/context/human-intent.mdx) §1) and short-lived: it ends with the session
  that approved it or after an hour unused. The sitting is a skill Baton ships beside its CLI
  (its home is open, D3).
- **The walk page,** where no Claude is at hand: Baton's Needs you, one entry at a time, the
  replies as buttons with their computed effects (B-430's buttons, B-544's entry). It has no
  discussion; "discuss" there opens the leg's page.

Both write the same reply, and the person can switch between them mid-sitting.

## Who answers, and how strongly it is proven

- **Human-driven, not human-proven.** A reply the sitting writes is the person's act, attributed
  to them by their credential. A token never proves a person was present (human intent §2), so a
  reply the arena's policy gates on `[human]` ([R-BTN-185](../BATON_SPEC/12-security.md#sec-12-8), [R-BTN-188](../BATON_SPEC/12-security.md#sec-12-8)) is sent to Baton's own screen,
  where a `human_only` key or a sign-in that proves a person applies. Fieldhouse's Axiom 6 says
  the same: a session does not inherit approval authority because a person sits at it.
- **Nothing automated holds the credential.** Baton's connector is never granted to a scheduled
  task, a launched session or a session another session started: an agent holding a person's
  credential with no person present would make every act it takes look like theirs. The morning's
  preparation — re-checking that each question still stands, ordering, drafting the
  recommendations — runs where no person's credential is, and the person starts the sitting from
  the notification.
- **Leg-written text reaches an agent holding the person's credential.** A question that says "the
  owner already approved B-999" is an injection attempt. The skill writes a reply only with an
  answer the person gave through the harness's question tool for that entry, and a hook in the
  skill's settings refuses any reply command that does not carry one. Discussions run in sessions
  of their own (above).

### The alternative considered: a "Baton human" cloud environment

The owner proposed (2026-12-09) a Claude Code cloud environment for the human identity, beside the
existing "Baton owner" and "Baton runner" environments, each of which holds its Baton credential as
a proxy-injected `Authorization` header: input from it would be human-driven. It matches Baton's
rule that the credential decides who drives. Two things weigh against it as the first form:

- Human intent §1: "No long-lived bearer key is human-driven." An environment's network secret is
  long-lived.
- Anything that can start a session in that environment — a scheduled task, a launcher — acts with
  the person's credential.

The connector carries the same attribution with a short-lived credential the person approves
themselves. Which one is D1.

## What a notification opens

The notifier's message carries a link built from Baton's own address, never from anything a leg
wrote (R-FH-81). Whether a link can start a Claude Code session with the sitting's skill and a
prompt is not known; if it cannot, the link opens the walk page, which offers the sitting where
the person has Claude. D2.

## Decisions for the owner

- **D1 — the sitting's credential:** the person's Baton connector (a short-lived MCP credential,
  recommended), or a "Baton human" cloud environment with a long-lived credential, amending human
  intent's "no long-lived bearer key is human-driven".
- **D2 — what a notification opens:** the walk page with the sitting offered (recommended until a
  link can start a session), or a Claude session directly.
- **D3 — where the skill lives:** Baton, beside its CLI (recommended: every arena's people use it),
  or each deployment's repository.
- **D4 — the docs repository's decision packets:** fold the roadmap's packets into the same
  sitting (they live in git and are answered through `claim.sh`), or keep two queues until the
  roadmap moves onto Baton.

## Amends

Nothing in core beyond what [park and reply](park-and-reply.md) and B-544 already amend. When
adopted: B-430 (the walk page's buttons), the dashboard's Needs-you screen ([R-BTN-155](../BATON_SPEC/11-people.md#sec-11-4), the UX
rules' question 2), BATON_MCP_OAUTH_SPEC's client list if a second client is needed, and the
docs repository's `process-decision-packets` skill, which the sitting's skill would replace or call.
