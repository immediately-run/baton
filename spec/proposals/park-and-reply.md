---
title: "Proposal — park and reply: one way for a leg to wait on a person"
description: "A design, not built: a leg that needs a person parks — its claim ends, its work is pushed, its conversation is archived, it holds nothing — and a person's reply resumes that conversation or chooses one of the course's outcomes. One answer or an hour's discussion is the same mechanism, so a person leg, interact and needs_person become one concept. Written from the owner's human-attention design session, 2026-12-09 to 2026-12-12."
---

# Proposal — park and reply: one way for a leg to wait on a person

**Status:** unscheduled, tickets: none yet — a design for the owner's decision. Nothing here changes a rule yet; every
rule it would change is in [Amends](#amends). The session's plan, with the whole workflow this
proposal is one piece of, is [the human-attention plan](../../docs/plans/human-attention.mdx).

It would replace the arrival fallback and `needs_person` routing now implemented by
B-522 and B-523, and reuse [B-521](../../tickets/archive/B-521.mdx)'s questions from
outputs. [Owner-question routing](owner-question-routing.md) still has one migration
pending (B-524). Whether to fold that migration into park and reply remains open.

## The goal

The owner, in the human-attention design session (2026-12-09 to 2026-12-12):

- "The primary concern is making the best use of human attention. That means that in progress
  work blocked on a question for a human should be answerable whenever a human has capacity to
  turn its attention to these tickets. It should require minimal context switching, even if there
  are many tickets. And ideally, once we know that a leg is waiting, it should not reserve
  resources that could be spent better on legs which are not blocked."
- "Interactive sessions, such as a discussion that leads to a high-level design, an investigation
  of a bug, or anything else that is more like a dialogue with an agent than unsupervised work,
  should also be pausable and resumable ideally. This experience already works with Claude Code
  cloud sessions."
- "I would very much like to simplify the concepts involved and hopefully get rid of the decide /
  needs-human split, because on a high level they're essentially the same thing. It really doesn't
  make a big difference to the operator if the leg needs a single input or if there's a longer
  bi-directional conversation. And in some cases we might not even know in advance which one is
  going to happen."

## What exists

- **A person's leg** ([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4), partly built by B-521): a `kind: person` leg no runner claims;
  the ticket waits unclaimed while it is queued; its question is built from the asking leg's
  output (`question_from`, `std:review-question@1` or `std:owner-question@1`) or from an
  `error.needs-person` end's detail; the answer is a `std:decision@1` whose option names one of
  the leg's outcomes, applied as an arrival. create-pr's `decide` is one (D1 of owner-question
  routing).
- **`interact`** ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1)): the leg keeps running and a person joins its agent session in the
  harness's UI. Baton tracks nothing of the conversation. Fieldhouse's FLDH-68 makes a joinable
  opencode leg leave its question pending and raise `interact`; the ntfy delivery runner sends the
  leg page's link (R-FH-81).
- **`needs_person`** ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1), B-523): if the named person leg leaves the
  run's departure station, `error.needs-person` ends the claim and queues that leg with
  the error detail as the question. A missing declaration or a different departure
  leads to a non-retryable failure.
- **The leg archive** (Fieldhouse, `sandbox/e2b/executor/archive.mjs`) already exports each
  opencode session (`opencode session export`) and Claude Code's transcripts on every leg end.

So a leg has three ways to wait on a person, and they differ in what they hold:

| How the leg waits | What it holds while it waits | Overnight |
|---|---|---|
| Ends into a person's leg | nothing: no claim, no sandbox | nothing lost but the agent's context; the next leg starts from the branch and the hand-off |
| `interact` | a claim (against the runner's concurrency), a sandbox (4 GiB on bering's KVM host), any capacity seat ([R-BTN-178](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-11)); the model quota idles | at the run's deadline (`deadline_s`, 3 h for create-pr's `implement` and `fix`) Baton takes the claim back; the question, never stored in Baton, is lost with the work in progress |
| `needs_person` | nothing | as a person's leg |

The person sees three things where there is one: a leg waiting on them.

## The proposal

### 1. Park

A leg that is not autonomous ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1)'s `autonomous`) **parks** when its agent ends its turn
waiting for a person:

- **The run ends parked.** Its result carries the question as an inline output of schema
  `std:owner-question@1` (the built schema: `question`, `finding?`), optionally with suggested
  replies (below). The claim ends, resting at the run's departure (§9.4), as a `needs_person` end
  would; it is no failed attempt and sets no hold ([R-BTN-122](../BATON_SPEC/07-conditions.md#sec-7-4)).
- **It holds nothing.** Before the end, the executor pushes the work in progress to the ticket's
  branch and archives the harness's conversation; the end's resume record ([R-BTN-24](../BATON_SPEC/09-claims.md#sec-9-8)) carries an
  opaque pointer to that archive (`resume.conversation`), which Baton stores and returns and never
  reads ([R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1)).
- **The ticket waits on a person.** The parked leg stays the ticket's queued leg, marked waiting.
  No runner is offered it or may claim it until a reply arrives (a gate, `parked`, in the place
  of rule `person`, §6.6).
- **When it parks.** A leg nobody has joined parks at once. A leg whose question is urgent
  ([notification routing](notification-routing.md)) or that a person has joined parks after a
  grace of a few minutes, so a quick reply reaches the live session and costs no rehydration (the
  owner: "Yes"). The executor chooses the grace. For the grace to be worth anything, the question
  must be answerable before the park:
  - **The question is answerable from when it is asked.** A leg with a grace raises its question
    while its claim holds, as `interact` raises a condition today ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1)). Baton records
    the question with its id at once: the Needs-you entry exists and is due, so the urgent message
    goes out during the grace, not after it.
  - **A reply during the grace** is recorded and closes the question at once, as any reply does.
    Baton hands it to the live claim in its next heartbeat's response; the runner gives it to the
    session as the person's message, and the agent carries on.
  - **A reply is consumed exactly once.** The leg's end names the question it parks on and lists
    each reply it was handed with whether the session received it (`taken`). A reply taken is
    consumed. A reply recorded but not handed, or handed and not taken, goes to the parked leg,
    which is offered again at once with it. Where the end cannot say (the claim expired with its
    runner), the reply goes to the parked leg, and the executor, rehydrating, gives it only if the
    archived conversation does not already hold the reply for that question id; the question id
    travels with the reply into the conversation for that reason.
- **Detecting the turn's end** is the executor's, per harness: a pending question form in opencode
  (FLDH-68 already watches `form.created`), Claude Code's question tool, or a final message that
  asks. A leg's instructions say: end your turn with the question; never wait in the session.

### 2. Reply

A person's **reply** is one attestation, `std:reply@1` (proposed): `{question, sha?, text?,
outcome?, answered_by}`, written by a person [R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8)'s *A person's answer* admits, through the CLI, the
dashboard's Needs-you entry, the walk page or an MCP credential ([the sitting](decision-sitting.md)).

- **A reply with `text`** is the person's next turn in the conversation. The waiting mark clears,
  and the parked leg is offered again with the reply as its input `reply` and the resume record's
  conversation pointer. The runner that claims it rehydrates the conversation (below) and gives the
  agent the reply as its next message. The leg then finishes, advances, or parks again.
- **A reply with `outcome`** chooses one of the course's outcomes for the parked leg, as a
  `std:decision@1` answer does today: Baton applies the arrival under [R-BTN-39](../BATON_SPEC/01-what-baton-is.md#sec-1)'s rules, with no
  claim, and `text`, when present, is the arrival's output `answer` for the next leg ([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)'s
  *Applied as an arrival*). The outcomes a person may choose are declared by the course, never by
  the leg: a leg's `replies`, `[{id, reached, grants?}]`, each an arrival the course could reach
  from the leg's departure, validated as a person leg's `options` are today. This is where
  `decide`'s fix, retest and accept move: the review leg parks with them as its replies.
- **Suggested replies.** The question may name the leg's `replies` it recommends, and may carry up
  to four text suggestions (`std:review-question@1`'s `options`), shown as taps that send that
  text. A leg's text never adds an outcome or chooses one; the course does.
- **A question about a head is bound to it.** A question asked about a PR's head — a review's
  findings, a merge's question, the test gate's — carries its subject, `{pr, sha}`, as
  owner-question routing's B-456 row required ("an answer that permits a merge names the head it
  was asked about, and a moved head voids it"). A unique question id alone does not do this. The
  binding holds at three points:
  - **The reply names the `sha`** of the question it answers. Baton refuses it (`conflict`, "the
    head moved") when the head it last recorded for that PR is another.
  - **A moved head voids the question.** When Baton records a new head, every open question bound
    to the old one closes as voided, and the leg asks again about the new head; a reply never
    carries over.
  - **The consumer checks again.** An `accept` admits only the bound `sha`, and a merge asks the
    forge to merge only that head (GitHub's and GitLab's merge calls both take the expected head
    `sha`). A head that moved while the sync lagged fails the merge, which merges nothing and asks
    again, rather than merging what nobody accepted.
- **One reply closes the question for everyone.** A second reply to a closed question is refused
  `conflict`; the ticket's history keeps both the question and the reply.
- **A reply is never a comment.** A forge comment, a relayed message or a runner's push is not a
  reply ([R-BTN-194](../BATON_SPEC/04-tickets-syncs-board.md#sec-4-4), owner-question routing's *Trust*).

One answer is one reply. A discussion is many: each turn of the person's resumes the leg, and each
turn of the agent's that ends with a question parks it again. Nothing needs to know in advance which
it will be.

### 3. Conversation legs

A course may declare a leg **conversational** (`"conversation": true`): a leg that is a dialogue
with a person — a design discussion, a bug investigation. It parks at the end of every turn of its
agent's, never runs autonomously, and is resumed either by a runner, with the person's reply, or
by a person's own session claim ([R-BTN-372](../BATON_SPEC/09-claims.md#sec-9-1)) when the person wants to drive it from their own
harness. Claude Code cloud sessions already behave this way: an idle session's machine pauses and
the conversation resumes later. A conversation leg ends by its result like any other leg, for
example "file the tickets this design needs" or "done".

Whether the first version makes conversations tickets at all, or only lists a person's idle Claude
Code sessions in [the sitting](decision-sitting.md), is an open decision (D4 below).

### 4. Rehydration: the executor's part

A parked leg continues as the same conversation, so restoring it is part of the design, not an
optimisation. The contract Baton needs is small (the resume pointer); the work is the executor's,
in Fieldhouse:

- **Park:** push the work in progress; archive the harness session (already done on every leg end);
  report the archive's pointer in the end's `resume`.
- **Resume:** start a fresh sandbox at the branch head, import the archived session, and send the
  reply as the next prompt. The sandbox is new, so every credential is minted for the new claim as
  on any claim, and nothing frozen in a snapshot needs rebinding.
- **Lost:** an uncommitted file not pushed at park, running processes, installed dependencies
  (reinstalled). An archive on another host, or one that cannot be imported, falls back to the
  branch and the hand-off, as a leg starts today.
- **To verify first** (a spike on bering, which needs its E2B): that opencode v2 imports an
  exported session (the template still pins `v2.2.5-neumark.1`), and that `claude --resume` works
  with a transcript placed under the same working directory.

The alternatives considered, from the cheapest:

| | Frees resources | Keeps context | Work | Complexity |
|---|---|---|---|---|
| H0: park and start fresh, from the branch and hand-off | yes | no | executor: the park | low |
| **H1: park and rehydrate the conversation (this proposal)** | yes | the conversation | executor: park and import, per harness; Baton: the resume pointer | medium-low |
| H2: hibernate the sandbox (E2B pause and resume, Fieldhouse §5.1) | yes | everything, the process mid-question included | executor, Embed's snapshots, credential rebinding (the gateway key, `GH_TOKEN`, the Claude token and the `BATON_*` variables are frozen in memory), disk (a 4 GiB memory file each, on hosts with 40 GB for Embed) | high |
| H3: keep the claim, stop counting it | the slot only | everything | Baton's leases, `max_claims` and deadlines; reopens the 2026-12-08 ruling that dropped the in-claim suspend wait (91:87) | high, and against a decision |

H2 stays deferred until H1's resumed legs measurably lose too much (a long environment setup redone
on every resume, say). Fieldhouse §5.1's *Hibernating a long-waiting leg* would then be rewritten
as H1 with H2 as its later step.

### 5. What retires

- `interact` as a way of asking ([R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1)'s raise, its condition and its delivery). Joining a live
  leg to watch or steer it stays ([R-BTN-374](../BATON_SPEC/08-runners.md#sec-8-3), the leg page, Spotter); it just no longer means "this
  leg is waiting".
- `needs_person` and the routing of `error.needs-person` (B-523): a leg that needs a
  person parks. An autonomous leg that cannot go on still raises `error.needs-person`, a
  non-retryable failure as today.
- `kind: person` legs, once the standard courses move their options to `replies`. Built courses
  keep working through the migration: for one release a course may still declare a person's leg,
  and Baton treats a result that queues it as a park with that leg's options as `replies`.
- [R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)'s ticket-source question and git answer (`answer:`, `answer_source`): kept or retired
  by the owner (D6 below).

What B-521 built is reused: the question records (`ticket_questions`), the question built from an
output, the `std:decision@1` apply path (which becomes the `outcome` half of a reply), and the
Needs-you entry.

## Trust

- **The question is a leg's text**: bounded by its schema, validated in `src/core/validate.ts`,
  drawn as text (§12.3), stored once ([R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1)). It can suggest; it cannot add an outcome.
- **The reply is the person's act**, attributed by the credential that writes it
  ([human intent](../../docs/context/human-intent.mdx) §1). A reply's `outcome` that the arena's
  policy gates on `[human]` (accepting a head under `protected`, say) needs that proof
  ([R-BTN-185](../BATON_SPEC/12-security.md#sec-12-8)); a person's MCP credential or a forge sign-in's session does not carry it, and is
  sent to Baton's own screen for that reply.
- **The resumed leg stays agent-driven.** The reply's text reaches the agent as the person's
  message, which the agent may weigh; the leg acts with its runner's claim, never the person's
  credential. A person who wants to drive takes a session claim ([R-BTN-372](../BATON_SPEC/09-claims.md#sec-9-1)) instead.
- **The conversation archive is the leg's own**, untrusted as the sandbox was, and goes back only
  to a later leg of the same ticket. The executor masks its secrets as it masks the archive today
  (R-FH-82).

## How the cases go

| Case | Today | With park and reply |
|---|---|---|
| An `implement` leg on bering needs a design choice at 02:00 | raises `interact`; holds its claim and sandbox until `deadline_s`; the claim is taken back and the question is lost | parks (after a few minutes if urgent); holds nothing; the morning's reply resumes the same conversation |
| A review whose open findings are the owner's | queues `decide` (B-521) | parks with fix, retest and accept as its replies; a tap applies the arrival |
| The owner wants to talk a review finding through before choosing | not possible in Baton: a person leg takes one option | replies with text; the review leg resumes, answers, and parks again with its replies |
| A design discussion the owner leaves at 18:00 | a Claude Code session outside Baton | a conversation leg parks; tomorrow's sitting lists it |

## Silent failures and the tests that catch them

| Failure | Test |
|---|---|
| A parked leg is offered to a runner before a reply | scenario: park, then no runner leg ready until a reply |
| A reply's `outcome` names an arrival the course does not declare | unit: `replies` validation; scenario: such a reply refused `invalid-params` |
| A leg's text adds a reply outcome | unit: the question's suggestions map only to the course's `replies` |
| A comment or a runner's push counts as a reply | scenario: only a `std:reply@1` from an admitted person closes the question |
| A second reply reopens a closed question | scenario: `conflict` |
| An urgent question is first told after the grace | scenario: a question raised under a live claim is a due Needs-you entry before any end |
| A reply just before the park reaches the session twice, or not at all | scenario: a reply handed in a heartbeat and listed `taken` in the end is not given to the parked leg; a reply recorded after the last heartbeat and before the end is not listed, and the parked leg is offered at once with it; executor test: an expired claim's reply is given once on rehydration |
| A reply just after the park is lost | scenario: the parked leg is offered at once with it |
| `accept` for H1 lands after the PR moved to H2 | scenario: the sync records H2, the H1 question is voided, and a reply naming H1 is refused `conflict`; scenario: Baton still records H1 when the PR is at H2 (sync lag), the reply is accepted, the merge passes H1's `sha`, the forge refuses, nothing merges and the leg asks again |
| A head-bound question is answered with no `sha` | unit: refused `invalid-params` |
| A resumed leg starts without its conversation | executor test: the resume pointer reaches the claim and the import runs; fallback logged |
| An autonomous leg parks | validator: `conversation` or a park end is refused on an autonomous leg |

Scenario ids come from the scan when the tickets are written ([R-BTN-31](../BATON_SPEC/15-verification.md#sec-15)).

## Amends

When adopted, in the same PR as its tickets' spec change:

- [R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4): rewritten as park and reply (the person's leg retires after the migration); §6.4's title.
- [R-BTN-195](../BATON_SPEC/07-conditions.md#sec-7-1) and §7.2: one way to ask a person; `interact` and `needs_person` retire; joining stays
  with [R-BTN-374](../BATON_SPEC/08-runners.md#sec-8-3) and [R-BTN-113](../BATON_SPEC/08-runners.md#sec-8-3).
- [R-BTN-71](../BATON_SPEC/05-courses.md#sec-5-3) and §9.4: the parked end and where it rests; [R-BTN-122](../BATON_SPEC/07-conditions.md#sec-7-4) (no failed attempt).
- [R-BTN-24](../BATON_SPEC/09-claims.md#sec-9-8): the resume record's `conversation` pointer; the end's `taken` replies.
- The heartbeat's response: a reply handed to a live claim during its grace.
- The merge leg and `accept` (owner-question routing's Parts 1 and 2 as amended): a reply bound to
  `{pr, sha}`; the merge passes the expected head.
- §6.6: rule `person` becomes `parked`.
- [R-BTN-69](../BATON_SPEC/05-courses.md#sec-5-2): a leg's `replies` and `conversation`; the validator's checks.
- [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3): the Needs-you entry for a parked leg; [R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8) and [R-BTN-191](../BATON_SPEC/12-security.md#sec-12-8): `std:reply@1`.
- [R-BTN-372](../BATON_SPEC/09-claims.md#sec-9-1): a session claim resumes a parked conversation leg.
- The standard courses (`docs/standard-courses.mdx`): create-pr's review and fix park with their
  replies; `decide` goes.
- Decisions 91:87 and 91:88 (two ways to ask; a person's leg built from an output); the history
  entry quoting the owner's rulings.
- The vocabulary: *park*, *reply*, *conversation leg*.
- Fieldhouse: FLDH-68's question wait becomes a park; §5.1's hibernation entry as above.

## Decisions for the owner

- **D1 — supersede owner-question routing's Parts 2 and 4 (D3 to D5) with park and reply, and hold
  B-524?** Recommended: yes. B-521's built parts are reused.
- **D2 — rehydration (H1) as the way a parked leg continues, H2 deferred, H3 rejected?**
  Recommended: yes, after the spike.
- **D3 — discussing a leg from another harness:** bering's legs run opencode, a sitting runs
  Claude Code. Load the opencode transcript into Claude Code as context (lossy); reply through the
  leg's own harness only (text replies, no live discussion outside it); or run conversation legs on
  Claude Code.
- **D4 — conversations as tickets** from the first version, or list idle Claude Code sessions in the
  sitting first? Recommended: list them first; make conversations tickets when one must hand work to
  the factory.
- **D5 — free-text replies.** Recommended: yes, `text` on every reply; without it an `implement`
  leg's open question ("which API?") has to be cut down to a fixed list.
- **D6 — the ticket source's question and git answer** ([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)'s `url` and `answer:`): keep as
  the one legacy path, or retire with person legs.
