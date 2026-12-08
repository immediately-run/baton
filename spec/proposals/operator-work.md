---
title: "Proposal — operator work: a person takes an operator leg into their own session, or asks a runner to start it for them to join"
description: "Not built: OP scoped to a course's operator legs, which admit session claims; human-operator met by a person; a read of the operator legs a person could take now; taking one into the person's own session from the CLI or over MCP as a session claim; and a join request, which has a runner start the leg in its sandbox and gives the person its Baton page at once and the leg page through leg.join as soon as the run reports it. No operator keys, no local MCP runner, no launcher."
---
# Proposal — operator work

**Status:** proposal, not built. Filed 2026-11-24 from the owner's request below; rewritten
2026-12-08 onto the designs that landed since (the first version is in this file's history). The
tickets that build it are the `operator-work` project's, B-327 to B-333; B-327 moves the parts
below into the sections they extend and gives each new rule its id from Baton's sequences. Until
then, a new rule here is named, not numbered, and every rule it changes is listed in
[Amends](#amends).

**Its home when built:** §5.6 (operator legs, beside R-BTN-121), §5.9 (`human-operator` met by
a person, beside R-BTN-174), §6.6 (session claims at the gates), §8.3 (join requests, beside
R-BTN-113 and R-BTN-195), §11.3 (the verbs), §11.4 (the screen).

## The goal

**Brief:** the owner, 2026-11-24: "Baton is also missing a good workflow for operator tickets. It
should be possible for a user to sign in to Baton (via CLI, web UI or MCP) for interactive operator
work, taking an -otherwise unblocked- operator ticket and completing it in their agent session
(MCP) or triggering a sandboxed opencode leg which they immediately get a link to so they can
attach to the session and resolve the operator leg interactively."

So: a person signs in on any of the three surfaces, sees the operator work no gate but their own
presence holds back, and either works a leg in the agent session they already have, or has a
runner start it in a sandbox and joins that session from a link they get at once.

## Why it was rewritten (2026-12-08)

The first version gave each operator a runner key of their own, signed the MCP surface in through
a local MCP server acting as a runner, put `human-operator` on that key, and had a launcher start
sandboxed sessions from **orders**. Since then:

- **Who drives is the key's** ([human intent §1](../../docs/context/human-intent.mdx)): a runner
  is always agent-driven, and a person acts with their own key, a dashboard session, an MCP
  interactive grant or a forge sign-in. An operator's runner key would be a person driving
  through an agent-driven credential.
- **A person's own session may hold a real claim** — a **session claim**, from the person's CLI
  or over MCP with an interactive grant ([ticket ownership, decision 8 and *Session
  claims*](ticket-ownership.md#session-claims)). That is the first version's "take", already
  designed, with its lease, its fence and its lapse handled.
- **People are owners, members or on the forge roster** ([people §5](people-and-dashboard.md#5-people-identities-and-the-roster),
  [R-BTN-204](../BATON_SPEC/11-people.md#sec-11-2)), and the roster decides who may hold session
  claims (decision 11). An operator list kept by owners, and the hashed emails it named people
  by, would be a third root of identity.
- **A local `baton mcp` was rejected** (the owner, 2026-10-17, R-BTN-130) for a remote endpoint,
  `POST /v1/mcp` ([B-423](../../tickets/B-423.mdx)) with keys from OAuth ([B-73](../../tickets/B-73.mdx)).
- **A leg's session reaches a person by a link Baton already carries.** R-BTN-113 (built,
  B-459): a run reports its leg page or Spotter target, Baton discloses it to owner and
  administrator dashboard sessions, and `leg.join` mints a join, labelled **Open leg page**. An
  `interact` raise (R-BTN-195) lists the leg under Needs you with that link. What was missing is
  a way for a person to ask for a leg to start for them, not a new link.
- **"Order" is taken**: R-BTN-202's local orders (B-248) are a runner's queue while Baton is
  unreachable.
- **Fieldhouse**, the instance that runs most legs, has no launcher and starts its trusted host
  runners by hand, allows no runner on a person's machine for its covered homes
  (FIELDHOUSE_SPEC R-FH-3), and already makes every non-autonomous leg joinable through a
  tailnet-only leg page (R-FH-79, R-FH-80). A request a running runner serves fits it as it is; a
  launcher does not.

MCP's reach is a closed allowlist (R-BTN-130), so the session-claim tools are added to it for an
interactive grant only, as ticket ownership's design says.

So the second version keeps the goal and the three surfaces, and builds on session claims, the
leg page and `interact` instead of operators, a local runner and orders.

## What exists today (2026-12-08)

- **`OP` → `human-operator`.** The sync maps the tag to the capability in the ticket's
  `requires` ([R-BTN-121](../BATON_SPEC/05-courses.md#sec-5-6)), so rule 4 offers every leg of an
  OP ticket only to a runner that declares `human-operator` (§6.6). A runner's capabilities are
  its own statement ([R-BTN-174](../BATON_SPEC/05-courses.md#sec-5-9)), so a runner declaring it
  says a person is there. Today an OP ticket's review and merge legs wait for such a runner too,
  though no person need be in them.
- **A person's leg** ([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4)) is
  answered, never claimed: a question under Needs you. Operator work is the other kind — a leg a
  person *works*, in an agent session.
- **`interact`** (R-BTN-195): a non-autonomous leg with a `max_duration` and a session link raises
  it; the leg goes under Needs you with its link, and a delivery runner sends it (R-BTN-163;
  Fieldhouse R-FH-81 by ntfy). Baton tracks nothing of the interaction.
- **The leg page and the join** (R-BTN-113, built): above.
- **create-pr's legs** (`src/defaults/course-pr.ts`): `implement` and `fix` are the only
  non-autonomous runner legs, each with `max_duration` 10800 and requiring
  `inference:codegen-implement`, a capability type declared `from: executor`; the review legs and
  `merge` are autonomous; `confirm` is a person's leg.
- **Session claims, the MCP endpoint, its keys and dashboard sign-in for owners and members** are
  designed and not built: no ticket builds session claims; B-423, B-73 and B-76 are open.

## The design

### 1. Who: people, as Baton already knows them

A person who may hold a session claim may work operator legs: on the arena's roster, or holding
an owner's or a member's key of it ([ticket ownership, *Session
claims*](ticket-ownership.md#session-claims); people §5). No operator entity, list or key is
added. Rule 7's grant does not apply to a session claim; the roster or the key does, as that
design says.

### 2. Signing in, per surface

Each surface uses the sign-in its own design already gives it; this proposal adds none.

| Surface | Credential | Designed in |
|---|---|---|
| CLI | the person's own owner or member key (R-BTN-58, R-BTN-204), or a forge sign-in's | §11.1, people §5 |
| Dashboard | a dashboard session, owner or member (B-76), or a forge sign-in's | §11.4, people §3 and §5 |
| MCP | an interactive grant on `POST /v1/mcp` (B-423), its key from OAuth (B-73) | people §2 |

Every one is human-driven ([human intent §1](../../docs/context/human-intent.mdx)), so what the
person does is recorded as the person's, `std:arrival@1` written as `person`.

### 3. Operator legs: OP applies to the legs a person works

A course may name its **operator legs**: `"operator_legs": [<leg>, …]`, each a runner leg of the
course. The validator refuses one that is `autonomous`, `trusted`, a person's leg, or has no
`max_duration`, and requires `"sessions": "allow"` on each (session claims' opt-in). A course
that names none has its start leg as its only operator leg when that leg qualifies, and none
otherwise. create-pr names `implement` and `fix`.

The sync still maps `OP` to `human-operator` in `requires`, which stays the store's (ticket
ownership, decision 4), but Baton applies it only at the course's operator legs: at any other
leg, rule 4 leaves the ticket's `human-operator` out of the set it matches. Nothing about the
scope is posted or stored with the ticket; it is the course's, so a course change moves it for
every ticket at once. A course that names no operator leg and has no qualifying start leg keeps
today's meaning, every leg. The review and merge legs of an OP ticket then run on any
runner that meets them, as they would without the tag.

### 4. `human-operator` is met by a person

Rule 4 as written refuses a session claim on any leg whose `requires` names a capability, so it
would refuse exactly the legs this proposal is for. Three ways meet `human-operator`:

1. **A runner's statement**, as today (R-BTN-174).
2. **A session claim**: the person is the operator.
3. **A runner's claim made for a join request** (§6): a person has asked to be in that run.

Each is still the claimant's own statement, which Baton matches and never checks (values 12): a
runner's that a person is at it, a person's that they are, and a requester's that they will join.
Baton never decides that a person is present.

And a session claim is not refused for a capability whose type is declared `"from": "executor"`
([R-BTN-121](../BATON_SPEC/05-courses.md#sec-5-6)): the person's own session is the executor, so
it meets them as the attached executor would. Every other capability still refuses it. This
changes ticket ownership's *rule 4 binds as written*, and values 12's "each is a runner's own
statement" becomes "each is the claimant's own statement": an owner decision
([Open decisions](#open-decisions), 1).

### 5. Operator work: what a person could take now

`GET /v1/repositories/{repository}/operator-work` (registry action `operator-work.list`, R-BTN-129)
lists the queued operator legs a session claim by the caller would pass every gate for, computed by
`isEligible` (§6.6) with the caller as the claimant, in the default order. Each entry names the
ticket, its title, the leg, the station, `ready_since`, whether it is expedited, and whether a
join request is open on it. `?blocked=1` adds the operator legs that fail some other gate, each
with its refusal, so a person sees why. It is a read, and claims nothing: a leg it lists may be
claimed by someone else a moment later, and the claim says so.

### 6. Two ways to work one

**A. In the person's own session: a session claim.** Exactly ticket ownership's *Session
claims*, on a leg that admits them:

- **CLI**, `baton session claim <ticket>` (with `--leg <leg>` to choose among queued operator legs
  of the ticket; without it, the queued one): holds the lease with `claim.renew`, installs the
  `pre-push` fence in the person's checkout and prints the brief — the ticket, the leg's
  instructions, the hand-off and the outputs the leg must return. The person works in whatever
  agent session they use, and ends the leg with the existing channel verbs, `baton leg done`,
  `baton leg suspend` or `baton leg release`: the holder process serves the leg's channel as a
  runner does (R-BTN-106), checks each move as a runner checks it, and forwards it as `advance`
  or `end`, which Baton checks as it checks a runner's.
  `baton session work` lists §5's read.
- **MCP**, with an interactive grant: tools `operator_work`, `claim`, `advance`, `end`, `handoff`
  and `claim.renew` from the registry, the brief in `claim`'s answer. A skill shipped with the
  package (`skills/operator-work/`) tells an agent the order: read the work, claim, follow the
  brief, return the outputs, end.

A lapse requeues the leg as that design says, onto a fresh branch for an MCP claim.

**B. In a sandbox a runner starts: a join request.** The person asks for a leg to run with them
in it, and a runner already running serves it:

- **The request.** `POST /v1/repositories/{repository}/tickets/{ticket}/legs/{leg}/join-request`
  (registry action `leg.request`; CLI `baton leg request <ticket> [<leg>]`, not to be confused
  with B-98's `baton request`, which files a ticket; an MCP tool; a dashboard control) records who asked, for which queued operator leg, and when. It is refused
  where §5's read would not list the leg for a runner claim (a block, a hold, a claim already on
  it), and one ticket holds at most one open request. It lives until the leg's run ends, the
  person withdraws it, or an hour passes with no runner claiming it.
- **Offered first.** While the request is open, the default order (§6.6) puts the leg first in its
  group, after expedited tickets — advice, as expedite is (R-BTN-12), never a gate — and
  `launch-candidates` marks it, so a launcher, where one exists, can start a runner for it.
- **The runner's claim** meets `human-operator` for that claim alone (§4), so any runner that
  meets the leg's other requirements may take it; one that declares `human-operator` already
  takes it as today. The claim's answer names the request, and the runner raises `interact` as
  soon as the run's session link is reported (R-BTN-195), so the leg is under Needs you with
  its link at once.
- **The link the person gets at once** is the request's Baton page, returned by the request: it
  shows the request, then the claim, then **Open leg page** as soon as the run reports its link or
  Spotter target, which mints the join with `leg.join` (R-BTN-113). The CLI prints the page and
  can wait (`--wait`) for the leg page to be openable, then prints the dashboard link that opens
  it. The leg page itself is never printed by Baton outside a dashboard session; R-BTN-113 keeps
  it from every other reader.
- **Who may ask.** Only a caller who may mint the join: an owner's or administrator's dashboard
  session today (R-BTN-113), so the person who asked can open what they asked for. The CLI and
  MCP forms are refused for anyone else with `forbidden`, and print the dashboard form instead.
  This also keeps to leg sessions' decision 7 (*only a runner's credential owner should prompt its
  legs*), whose enforcement is deferred: until it is built, the people who can steer a joinable
  leg are the ones its runner's owner has made owners or administrators.

### 7. What the dashboard draws

One screen, `repository/operator-work`: §5's read for the session's person, each row with
**Take into my session** (a copyable `baton session claim` command, since a browser holds no
checkout) and **Start and join** (the join request), and the person's open requests and session
claims with their state. The request's page (§6.B) is the same screen focused on one request.
The Board marks operator legs and open requests. All controls come from the registry by
`ui.view` (B-207); text only (§12.3).

## Fieldhouse

Nothing in Fieldhouse has to change for the join request:

- Its host runners run E2B sandboxes, one per leg, and every non-autonomous opencode leg in them is
  joinable through its leg page (R-FH-79, R-FH-80); `interact` reaches the owner by ntfy (R-FH-81).
  A runner that claims a requested leg serves it like any other.
- Its leg pages are tailnet-only, so **Open leg page** works only from a tailnet device: the
  request's page should say so where the link's host is not public.
- A Claude Code leg the Anthropic pass-through serves is not joinable (R-FH-21), and the runner
  it serves claims only autonomous legs (R-FH-79). Operator legs are never autonomous (§3), so
  that runner never takes a requested leg; FLDH-83 (Spotter for joinable legs) widens which
  runners can.
- Session claims change nothing on Fieldhouse's hosts: the person's own session is no runner, so
  R-FH-3's rule against `local` and `cloud` runners on covered homes is untouched. A session
  claim's pushes go through the forge as the person's, under the home's branch protection.
- Its practice of recording operator legs in its changelog carries on; a session claim's or a
  requested run's record (§9.4) gives the entry its facts.

## Security

- **No new credential.** Every act is under a credential that exists or is already designed:
  a person's key, dashboard session, interactive grant or forge sign-in, and a runner's key.
  Nothing here mints, stores or shows a secret.
- **Human-driven or not is the key's.** A session claim is human-driven; a requested run is the
  runner's, agent-driven, with a person invited into it, as any `interact` leg is.
- **A join request relaxes `human-operator` for one claim**, and only on a human-driven
  request (B-340's human proof for a dashboard session) by a caller who may join it. An
  agent-driven credential cannot make a request, so an agent cannot unlock an OP leg for a runner
  with no person in it.
- **A session claim relaxes `from: executor` capabilities** only (§4): the person's own tools
  serve the leg. Host and hardware capabilities still bind.
- **The links stay where R-BTN-113 puts them.** The request's page holds no leg link; a join is
  minted on a click for the session that may read it.
- **Scope checks** for a session claim's pushes are the sync's and the next leg's, as ticket
  ownership names.

## What it is not

- No operator keys, no operator role on a runner key, no local MCP runner, no orders, no launcher
  requirement, and no new identity: the first version's foundations are all withdrawn.
- No change to a person's leg (R-BTN-116): a question is still answered on Needs you.
- No automatic person: Baton never decides a person is present; a runner's statement, the
  person's own claim, or the person's request does.

## Decisions taken here

1. A person is an owner, a member or on the roster, never an operator entity.
2. Sign-in is each surface's own; this proposal adds none.
3. `OP` binds only at a course's operator legs, which must admit session claims.
4. Taking a leg into one's own session is a session claim.
5. A sandboxed session is asked for by a join request served by a running runner, and reached by
   R-BTN-113's leg page and join.

## Open decisions

For the owner:

1. **`human-operator` and session claims** (§4). Recommended: a session claim meets
   `human-operator` and every `from: executor` capability, and values 12 reads "the claimant's
   own statement". The alternative, ticket ownership as written, refuses every OP leg and
   create-pr's `implement` and `fix` to a session claim, so operator work could only be done in a
   sandbox (§6.B).
2. **The default operator leg** (§3). Recommended: the start leg when it qualifies. The
   alternative: none, so a course must name them, and OP binds every leg of a course that names
   none.
3. **Who may make a join request, and how long it lives** (§6.B). Recommended: owner and
   administrator dashboard sessions, one hour. The alternative is anyone admitted for session
   claims, which must wait for decision 7's enforcement.
4. **Assignment.** The store's assignee (ticket ownership, decision 5) could filter §5's read to
   the person's own tickets. Recommended: show the assignee, filter nothing.

## Amends

- **R-BTN-121** (§5.6): `OP` maps to `human-operator` at the course's operator legs only; the
  course key `operator_legs`.
- **R-BTN-69** (§5.2): the course file's `operator_legs` and `sessions`.
- **R-BTN-174** (§5.9): `human-operator` met by a session claim and by a claim for a join request.
- **§6.6**: rule 4 for a session claim (`human-operator` and `from: executor` met); the default
  order's join-request place, after expedite.
- **R-BTN-113** (§8.3): the request's page shows **Open leg page** to its requester.
- **R-BTN-195** (§7.1): a runner that claims for a join request raises `interact` once the link
  is reported.
- **R-BTN-201** (§8.3): `launch-candidates` marks a requested leg.
- **§11.3**: the registry actions `operator-work.list`, `leg.request` and `leg.request.withdraw`;
  the CLI `baton session work|claim` and `baton leg request`; their MCP tools.
- **§11.4**: the `repository/operator-work` screen.
- **§13**: `join_requests` (who, ticket, leg, state, times; filter fields only, R-BTN-33).
- Ticket ownership's *Session claims*: rule 4 as §4 says.

## Scenarios

To be numbered by B-327, each in `spec/scenarios-pending/`:

1. An OP ticket's review leg is offered to a runner without `human-operator`; its `implement` leg
   is not.
2. A course naming an autonomous leg in `operator_legs` is refused by the validator.
3. An owner's session claim on an OP `implement` leg passes rule 4; the same claim on a leg that
   requires a host capability is refused `missing-capability`.
4. `operator-work` lists an unblocked operator leg and leaves out a blocked one, which
   `?blocked=1` shows with its refusal.
5. A join request puts its leg first in the default order after expedited tickets; a runner
   without `human-operator` claims it, raises `interact`, and the requester's page offers **Open
   leg page**.
6. A join request from an agent-driven credential is refused; one on a held ticket is refused.
7. A join request with no claim after an hour closes `expired`; the leg's order returns to normal.
