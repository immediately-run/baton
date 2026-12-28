---
okf_version: "0.3"
title: "The baton arena's second brain"
description: "Short, sourced answers to questions that come up while changing Baton; read the table, then open one entry."
---

# The baton arena's second brain

Find your question in the tables, open that one entry, then open what it cites. The entries cover **changing
Baton's code, spec and tests**. This folder is an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format)
bundle, laid out as [the second-brain proposal](../../spec/proposals/supervisor-and-second-brain.md#63-organization-and-retrieval)
describes.

## What an answer here is worth

An entry is **advice**. It gives no permission, settles no gate and never stands in for the owner's
answer. The spec, the code and [the context pages](../context/architecture.mdx) win over it.

- `status: draft`: written by an agent and not reviewed. Use it as a lead, and open its sources before relying
  on it.
- `status: stable`, with a `human:` actor under `verified`: a person has checked it against its sources.

Each `sources` link is pinned to the commit the entry was checked against; the
footnotes link to the current text. If the two differ, trust the current text and report the entry.

## No entry for your question?

Answer it from the ticket, the spec and `docs/context/`. If only the owner can decide, ask as your leg's
instructions say. Then add one line to the pull request's body under **Second brain**: the question, and the answer
with its source, or the entry that was wrong.

A ticket's pull request does not edit this folder. It is shared, and an entry would steer every later leg before
anyone had checked it. Entries land in a pull request of their own, which the owner merges.

## Principles

| Question | Answer |
|---|---|
| Should this new check refuse a claim or an advance, or only warn? | [Baton refuses only to protect the lock; everything else is advice](principles/refuse-or-advise.md) |
| Does this change belong in the core, in the default courses or in the runner? | [Code that knows what a leg means goes in `src/defaults/`, never in `src/core/`](principles/core-or-course.md) |
| What may a stub, the runner or the sync conclude from an agent having finished? | [Check what a leg left behind; do not infer it from an exit code or a station name](principles/trust-nothing-an-agent-touched.md) |
| Should this behaviour depend on whether the arena is `protected` or `cooperative`? | [A rule about authority or trust is a policy knob; no rule reads a preset](principles/a-knob-not-a-mode.md) |

## Decisions

| Question | Answer |
|---|---|
| The file says `open` or `done` and Baton says something else. Which one do I act on? | [When Baton and a ticket file disagree about progress, Baton is right](decisions/baton-or-the-ticket-file.md) |
| How do I choose the next `S-BTN`, `R-BTN` or migration number? | [Ticket, rule, scenario, gate and migration numbers come from Baton, not from the tree](decisions/where-numbers-come-from.md) |
| May the dashboard allow, refuse or relax something the CLI does not? | [The credential decides what an act may do; the CLI, the API, the dashboard and MCP do not](decisions/same-action-on-every-surface.md) |
| How do I add an endpoint, and who authorizes it? | [A read starts with an entry in the action registry; other routes follow their neighbours for now](decisions/adding-a-read-or-a-route.md) |
| An exit criterion or a reviewer asks for a changelog, history, index or generated-bundle edit. Do I make it? | [A ticket's pull request edits no file another ticket might edit](decisions/shared-files-in-a-ticket-pr.md) |
| May I add a column for a note, a body, a finding or a list of pull requests? | [Baton stores filter fields, pointers and digests, never prose about the work](decisions/what-baton-may-store.md) |
| The spec says Baton does this, but I cannot find it in the code. Is that a bug? | [A rule's `status` tag says whether the code does it yet](decisions/is-this-rule-built.md) |

## Lessons

| Question | Answer |
|---|---|
| How do I change a CHECK or a column on a table other tables reference? | [A migration that rebuilds a referenced table must insert the rows back under the parent's own name](lessons/rebuilding-a-table.md) |
| Outbound calls fail in production as "transport failed" while the tests pass. Why? | [A stubbed `fetch` accepts options the Workers runtime refuses](lessons/stubbed-fetch.md) |
| A scenario passes alone and fails later, under load or after a date. Where do I look? | [A test's fake clock must also reach the host's alarm](lessons/fake-clocks-and-alarms.md) |
| What should a safety check do on an error, an empty answer or a restart? | [A guard says yes only on a positive reading, and its exemption is tested both ways](lessons/guards-need-a-positive-reading.md) |
| My change alters what a leg, the runner, the sync or the server say to each other. What else must I check? | [Tests from one commit do not cover an older runner or an older sync](lessons/version-skew.md) |
| May `legProcess.mjs` import a module, and why does it work here and fail in a sandbox? | [The leg wrapper runs as one file, with nothing beside it](lessons/the-leg-wrapper-ships-alone.md) |
| Can the runner, a stub or the dashboard work out a run number, a limit or the next leg itself? | [Read a fact from the component that owns it; do not count or copy it](lessons/do-not-recount.md) |
| The scenario is green and production refuses the same request. What did the test miss? | [Build a test's input with the code that produces it in production](lessons/test-input-from-the-real-producer.md) |

## Open questions

Nobody has settled these. An entry says what is known and what to do meanwhile.

| Question | State |
|---|---|
| Why is `depend` refused although the ticket already lists the prerequisite? | [Open: an owner cannot answer `depend` where tickets are Markdown files](questions/depend-in-a-markdown-arena.md) |
| I am changing what a leg `requires`. How do I know a runner can still claim it? | [Open: nothing checks that a live runner can take a course's new requirements](questions/course-needs-and-the-live-fleet.md) |

## What does not belong here

- **Running the factory:** runners and their hosts, the queue, interventions, keys, outages and rollouts. That is
  [the factory's second brain](https://github.com/immediately-run/hq/blob/main/factory/knowledge/index.md), in HQ. The
  records behind it are [Lessons learned](../lessons.mdx) and [HQ's intervention
  log](https://github.com/immediately-run/hq/tree/main/factory/interventions).
- **Another arena's code.** Each arena keeps its own bundle in its config repository.
- **A rule.** A rule goes in the spec, and an entry may point to it.
- **Secrets and private material.** This repository is public.

## Writing an entry

Copy a neighbour. The title states the answer, `description` is the question as someone would ask it, and the body
answers in its first lines, then says when the answer does not apply. Cite the original, not another
entry. The file's name is its `x-baton-id` and never changes. Add a row to the table above, and run `npm run
check:wiki`.

An agent writes `status: draft` and leaves `verified` out. Only the person who checked the entry adds
`verified: [{by: "human:<name>", at: "<UTC time>"}]` and sets `stable`. To retire an entry, set `status: deprecated`,
name its replacement in `superseded_by`, and take its row out of the table.
