---
title: "Proposal — leg sessions over ACP: a multiplexer beside each leg's agent"
description: "A design, not built: every leg's live agent session reachable the same way whatever the harness or host — one agent process speaking the Agent Client Protocol in each sandbox, a multiplexer that is its only client and serves several people, each prompt attributed, joined from a phone browser or a desktop ACP client; and agents delegating to other agents inside a leg's sandbox the same way. Written from the owner's design session of 2026-11-28."
---
# Proposal — leg sessions over ACP: a multiplexer beside each leg's agent

**Status:** proposal, not built and not scheduled. Written from the owner's design session of
2026-11-28. Nothing here changes a rule yet; where it would, the rule is named and written
`R-BTN-n (proposed)`, and its built part stays the statement in its section. Who may steer a joined
session, as against watch it, is deferred to [hardening](hardening.md), *Joining a leg's session*.
How the agent authenticates to its model provider is a separate question, not settled here.

## The goal

One way for a person to reach any leg's live session — to watch it, and to steer it — whichever
harness runs the leg (Claude Code, Codex, opencode, Gemini CLI, a deterministic program) and
wherever it is hosted, from a phone's browser or from a desktop client such as Mirador, with every
prompt attributed to the person who sent it. Today a run carries one session link (R-BTN-113), and
what is behind it depends on the harness: the opencode web UI framed by a Fieldhouse leg page
(R-FH-79, R-FH-80), a claude.ai session, or nothing a person can type into (`claude -p` with stdin
closed, [BATON_SPEC §5](../BATON_SPEC/05-courses.md), *The agent command*).

## What the owner settled (2026-11-28)

1. **One leg agent process per sandbox, speaking ACP.** Each leg's sandbox runs a single leg agent
   process whose stdio carries the [Agent Client Protocol](https://agentclientprotocol.com) (ACP),
   beside any children it delegates to (part 6). E2B is the first sandbox; Baton names none
   (R-BTN-107).
2. **A multiplexer is the agent's only client**, and lets several people connect to the one
   session.
3. **The multiplexer keeps the attribution.** It records which person sent each input. The agent
   does not receive it: who typed does not matter to the model.
4. **Two ways in:** a mobile-friendly web client opened from the dashboard or the CLI, as the
   opencode web UI is reached today; and a desktop ACP client such as Mirador.
5. **A uniform interface is the aim** for sessions a vendor hosts too (part 4 says how far that
   goes).
6. **Watching and steering are split eventually, not now** ([hardening](hardening.md)). Until then
   everyone who may join may prompt.
7. **Only a runner's credential owner should prompt its legs.** A prompt spends the model account
   behind the runner, and a person's subscription serves only that person's runners
   (FIELDHOUSE_SPEC R-FH-23); anyone else steering it would be sharing it. The direction is
   settled; its enforcement is deferred with the split ([hardening](hardening.md)).
8. **A leg's agent may delegate inside its leg**, its children running in the leg's own sandbox
   (part 6). Baton does not police where delegation ends and process begins: the standard
   courses' leg instructions give the guidance. A child's questions go to the agent that
   delegated to it, and only the leg's agent asks for a person: a child never raises `interact`,
   and the design gives it no channel to Baton.

## Constraints this design keeps

- **Baton carries no conversation.** What people and the agent say passes through the multiplexer,
  never through Baton ([R-BTN-195](../BATON_SPEC/07-conditions.md)); Baton stores filter fields
  only (R-BTN-33): at most a link, a join record and a condition.
- **Baton is specific to no harness and no sandbox** (values 11 and 12). ACP is a convention of
  the executors that adopt it, not a Baton rule: the executor interface (R-BTN-107) already carries
  what it needs (a session handle that names its link, and the result on the leg's channel). A
  harness that speaks no ACP keeps its own link.
- **The agent stays the actor.** A joined leg is the runner's (human-intent §1, *An agent leg a
  person joins stays agent-driven*): a prompt cannot widen the leg's grant, scope or forge access,
  and the leg ends only by its result ([leg conversations](leg-conversations.md), constraints 1–3).
- **A person's words are data** to everything but the leg's agents — its agent and the children it
  delegates to (leg conversations, constraint 4, read so): a later reader of the attribution log
  treats them as quotes, never as the owner speaking.
- **The dashboard renders text, never markup** (§10.4). A chat client, which renders formatted
  agent output, does not run on the dashboard's origin (part 3.1).

## The shape

```
  phone browser ──┐
  Mirador + bridge ┼── wss (per-person join) ──► multiplexer ── stdio, ACP ──► leg agent process
  Slack relay ─────┘                               │ │ (in the sandbox)          (or its adapter)
                                                   │ │                              │ delegate tool (MCP)
                                                   │ └──── stdio, ACP ──► child agent processes (part 6)
  runner ── executor (R-BTN-107) ─────────────────┘  starts the sandbox, the agent and the
                                                      multiplexer; sends the brief; stops on the result
```

The executor starts the sandbox, the agent and the multiplexer, reports the multiplexer's address
as the session's link (R-BTN-113), and holds its own connection to the multiplexer as the runner's
client. People connect beside it. When the leg's result is posted on its channel, the runner stops
the session, and the sandbox with it (R-BTN-107 `end`, R-BTN-195).

## 1. The agent side

- **One process, speaking ACP on stdio.** Natively (Gemini CLI, `opencode acp`) or through an
  adapter (Zed's adapters for Claude Code and Codex). The executor bundle pins the agent's and the
  adapter's versions: the adapters are young, and their package names and flags have changed.
- **Deterministic legs.** A program that takes input and produces output plays the agent behind a
  small adapter: each input is a prompt turn, its output streams as `session/update`, and a
  confirmation it wants is a `session/request_permission`. A full-screen terminal program (cursor
  control, resize, raw keys) has no ACP form; an executor that runs one gives it a terminal channel
  of its own, outside this design.
- **What the agent may ask of its client stays in the sandbox.** ACP lets an agent ask its client
  to read and write files (`fs/*`) and run commands (`terminal/*`). The multiplexer advertises
  none of these, or serves them inside the sandbox; it never passes one to a person's client.
- **The brief is the first prompt.** The executor sends it through the multiplexer, attributed to
  the runner.

## 2. The multiplexer

Toward every agent process in the sandbox it is the single ACP client. Toward people it is an ACP
agent that exposes the leg's session, and the sessions of the children the leg's agent delegates
to (part 6).

- **Joining.** It answers each client's `initialize` from the agent's, and treats both
  `session/new` and `session/load` as attaching to the live session (many clients call
  `session/new` at start-up; ACP has no attach). It replays the session so far as `session/update`
  from its own buffer. It ignores a client's `mcpServers` (they would run on the person's machine)
  and its `cwd`.
- **Fan-out.** Every update from the agent goes to every connected client, masked first: before
  fan-out, replay and the log, the multiplexer masks every update with the leg environment's
  masking list (R-BTN-144), each line that holds a masked value replaced whole.
- **Prompts.** ACP allows one prompt turn in flight. A prompt sent during a turn is queued
  (decision left 1). The multiplexer forwards a prompt to the agent without its author, and echoes it to
  the other clients as a `user_message_chunk` whose `_meta` names the author, since an agent does
  not echo the prompts it receives. It drops any `user_message_chunk` an agent emits outside the
  multiplexer's own replay, and any author an agent writes into `_meta`: an input's author comes
  only from the multiplexer's record of the connection it arrived on.
- **Cancel and modes.** `session/cancel` and mode changes are forwarded and attributed like
  prompts.
- **Permission requests** go to every connected client that may steer. The first answer wins, the
  others see the request resolved, and the answer is attributed. This is the input that most needs
  a name: approving a tool call is an act of authority. On any leg with nobody connected, the
  request waits (decision left 5).
- **An autonomous leg is view only.** On a leg the brief marks `autonomous` (R-BTN-107's hint),
  which never waits on a person (R-BTN-195), the multiplexer refuses every person's prompt,
  cancel, mode change and permission answer, on the leg's session and on every child's, and
  answers permission requests by the executor's configured default, as FIELDHOUSE_SPEC R-FH-79 and
  R-FH-80 already hold for review and trusted legs. This is not the deferred split (settled 6),
  which concerns legs that may be steered.
- **The attribution log.** Every input is recorded with its author, the time and its kind, beside
  the run's transcript in the executor's archive (in Fieldhouse, the leg archive, R-FH-82), never
  in Baton. Two classes of author are kept apart: a person, verified by their join (part 5); and
  the runner and the sandbox-local endpoint of part 6, recorded as from inside the sandbox,
  unverified. The multiplexer runs in the sandbox, beside agents that may turn hostile, so it
  streams the log to the executor as it writes it: a compromised sandbox can stop the log, rewrite
  what is still inside, or serve another page on the multiplexer's origin, but not rewrite what has
  left. Whether the multiplexer runs on the runner's host instead is decision left 9.
- **People come and go.** The session never depends on a person's connection. If the executor's
  own connection drops, the agent runs on and the executor reconnects (`reattach`, R-BTN-107).

## 3. Ways in

### 3.1 The web client

- **Served by the multiplexer, from its own origin** (in E2B, the sandbox's exposed port), mobile
  first, opened from the dashboard's **Open leg page** (R-BTN-113) or from a URL the CLI prints
  (`baton leg join <ticket> [<leg>]`, proposed).
- **Why not in the dashboard.** The dashboard holds the person's Baton session and renders text
  only (§10.4); agent output is formatted text written by an agent that reads text anyone who can
  push wrote. Keeping the client on the multiplexer's origin keeps both the conversation and that
  risk away from Baton, and matches how the opencode web UI is reached today.
- **Agent output is untrusted.** The client renders Markdown through a sanitizer, never raw HTML.

### 3.2 Desktop ACP clients

- **A local bridge.** Desktop clients start their agent as a local subprocess, so the person
  configures a bridge as the agent command — `baton leg attach <ticket> [<leg>]`, proposed — which
  speaks stdio to the client and the multiplexer's WebSocket on the other side. It signs in as the
  person with their own Baton credential and fetches the join itself, so no token sits in a URL or
  the client's configuration.
- **What works:** the conversation, tool calls, plans and permission answers. **Likely not:**
  client features that depend on MCP servers the client gives a local agent (Mirador's canvas may
  be one; not verified), since the multiplexer ignores them.
- **Each client is tested against the attach** (a `session/new` answered with the live session),
  which departs slightly from the protocol.

### 3.3 Relays

[Leg conversations](leg-conversations.md) design B — one Slack thread per leg run, the owner's
preference of 2026-11-21 — becomes one more client: the relay attaches like a desktop client and
supplies each message's author from Slack. The multiplexer is the substrate both of that proposal's
designs needed; which way in ships first is decision 3.

## 4. Sessions a vendor hosts

- **Managed Agents** (Anthropic's hosted agent loop with a sandbox per session) maps onto ACP
  almost one for one, through an adapter in the multiplexer's agent seat:

  | ACP | Managed Agents |
  |---|---|
  | `session/prompt` | `user.message` |
  | `session/cancel` | `user.interrupt` |
  | the answer to `session/request_permission` | `user.tool_confirmation` |
  | `session/update` | the session's event stream (`agent.message`, `agent.tool_use`, …) |
  | the replay on attach | the session's event history |

  The adapter runs outside the vendor's sandbox, on the runner's host or a small service
  (decision left 4).
- **Claude Code on the web** has its own interface (claude.ai and the app). No public session API
  for third parties is known, so its legs keep the vendor's link, which `session_hosts` already
  admits (its default is `claude.ai`, R-BTN-113).
- So ACP is uniform wherever the executor owns the session or an adapter exists; Baton's interface
  stays the link.

## 5. The link and the join

- **The link is a bearer capability** (R-BTN-113): whoever holds it can drive the agent, which runs
  code in the sandbox. The multiplexer's port accepts only `wss` with a valid join; its host is
  listed in `session_hosts`.
- **A join names one person and one run — R-BTN-113 (proposed).** Attribution needs to know who is
  connected, and one link per run, shared by everyone who holds it (as in Fieldhouse's leg page
  today), cannot say. So Baton mints a join for each person who opens the session: a short-lived
  token Baton signs, naming the person, the run and its claim, carried in the URL's fragment (which
  never reaches a server's logs or a referrer). The multiplexer verifies it with Baton's public key
  and checks the run is its own, and never calls Baton per message. A new action, `leg.join`, mints
  it for the callers R-BTN-113 discloses the link to today; members join once their sessions are
  built (R-BTN-204). Hardening's split adds a mode to the join.
- **Baton records each join it mints — R-BTN-195 (proposed).** The person, the run and the time,
  never a word said; today Baton "does not learn when the person joins". A join minted is not a
  connection made: the multiplexer's log says who connected.

## 6. Delegation inside a leg

A leg's agent may hand work to another agent and take the result back within its turn: a
planner on a frontier model delegating the coding to a cheaper one. This is the second mechanism
beside the leg, each the same for people, agents and deterministic programs. **A leg is the
handoff across responsibility and time**: legs are stateless at their boundaries, and what passes
between them is git and the hand-off (R-BTN-38, R-BTN-44). **An ACP session is the interaction
inside one leg**, live and sharing the leg's context. A person joining a leg's session and a
planner driving its implementer are the same act: an ACP client attached to a session.

- **Where the line goes is guidance, not a rule.** A handoff is a leg when it crosses a boundary
  the process cares about: a different accountable actor, a gate or an independent check (a
  review from a separate domain, a second test author on a different model: FIELDHOUSE_SPEC
  R-FH-71, R-FH-73), a pause too long to keep state alive, or work to be fenced, retried or
  measured on its own. It stays inside a leg when it is a tactic within one accountable unit: a
  fast loop sharing context, in one trust domain, whose result the leg's own exit checks. Baton
  enforces neither side: the standard courses' leg instructions (R-BTN-131) say this, and nothing
  in Baton could stop a leg's agent delegating what should have been a leg. One consequence is
  stated plainly: inside a leg, nothing but the delegate configuration (below) keeps a child off a
  model the course meant to exclude, so a leg that delegates is no independent second author
  (R-FH-71) unless its configuration names the models its children may use.
- **The children this part governs** are agent processes started through the delegate tool, each
  with an ACP session of its own. A harness's own subagents (opencode's, in FLDH-54) are part of
  the leg's own session: the multiplexer shows them as that session's tool calls, and their spend
  is split, where it is, by the harness's records.
- **The topology.** The multiplexer starts every child and is the only ACP client of every agent
  process in the sandbox, the leg's and each child's. The **delegate tool**, an MCP server the
  executor installs for the leg's agent, asks the multiplexer to start a child from the delegate
  configuration and drives it over a sandbox-local endpoint the multiplexer serves, which takes no
  join and is never exposed outside the sandbox; it may attach only to children it started, never
  to the leg's session. Inputs on that endpoint are attributed to the leg's agent, but any process
  in the sandbox can reach it, so that attribution rests on the sandbox being one trust domain and
  is recorded as unverified (part 2). Fieldhouse's first variants do this without ACP —
  opencode's subagents (FLDH-54) and a `delegate` command running opencode beside Claude Code
  (FLDH-67); the ACP tool makes the child any harness that speaks ACP.
- **The delegate configuration is the deployment's**: which harnesses and models a child may run,
  its permission policy, and its bounds — at most a configured number of children per leg run,
  one at a time (decision left 8), no delegate tool in a child, a turn timeout below the leg's
  `deadline_s` (R-BTN-167), and a token ceiling per child. The executor bundle and the host fix it,
  pinned with them; it is never a tool argument and never read from the checkout, the ticket or
  the leg's instructions, which anyone who can push writes. Within it, the leg's agent chooses only
  the prompt and which allowed child.
- **A `reads_only` leg has no delegate tool.** Its agent is launched read-only, with no MCP
  settings forwarded (R-BTN-183), and it gets no way to hand work to a child with more tools than
  it has.
- **Children run in the leg's own sandbox**, as further agent processes beside the leg's agent.
  They share its checkout and installed dependencies, so they cost no second setup and no second
  sandbox's memory and compute, and they see the work done so far. One child works in the checkout
  at a time, and the leg's agent does not edit it while its child's turn is in flight.
- **A child has no channel to Baton, by convention.** The multiplexer starts a child with
  `BATON_SOCKET`, `BATON_STATE` and `BATON_RUN_ID` removed from its environment and
  `BATON_SESSION_ID` set to the child's own name (below), so the child is given no address for the
  leg's channel (R-BTN-106) and never raises `interact` or any other condition, posts an output or
  ends the leg. This is no boundary: the runner authenticates a call by the channel it arrived on,
  not by the process, and a child shares the sandbox's user and files, so a child that has read
  hostile text can still find the channel and act on it, and push wherever the leg's forge access
  reaches. Like every separation inside a session, it binds a cooperating child only (R-BTN-46;
  R-BTN-107 on `builtin`). An executor that serves the channel only to the leg's agent process, or
  runs children as a second user with no access to the channel or the forge credential, makes it a
  boundary (decision left 11). Until one does, the residual risk is this: a cheaper model, perhaps
  more easily misled, holds the leg's whole authority while it runs.
- **A person may watch or steer a child** under the rules of the leg's own session: view only on
  an autonomous leg (part 2), and otherwise as settled 6 says until the split. A person who joins
  the leg picks the leg's session or any child's. A child then has two sources of prompts, the
  delegate tool and the person, and the multiplexer keeps them apart: one turn in flight, the
  other queued; every input echoed to every client of that session, the delegate tool included;
  and each turn's answer returned to whoever sent its prompt. The delegate tool passes the leg's
  agent what a person told its child as quoted text without its author (settled 3), so the leg's
  agent's picture of its child's work does not go stale, and a person's words reach it as data,
  never as its own instruction.
- **A child's permission requests go to the delegate tool alone**, which answers them by the
  delegate configuration's policy; the multiplexer never offers them to people. That policy never
  approves what the leg's own policy would leave waiting on a person (part 2).
- **A child's question goes to the agent that delegated to it.** A child asks by ending its turn
  with a question, which returns through the delegate tool to the leg's agent, who answers with its
  next prompt: it holds the plan and the context, so most such questions are settled in seconds,
  and a person's attention goes only to what it cannot settle. A person already watching the child
  may answer first; their answer is a prompt like any other, which the leg's agent sees as above.
- **Only the leg's agent asks for a person.** When the leg's agent cannot answer, the leg raises
  `interact` (R-BTN-195). The person lands in the leg's session, where the leg's agent says which
  child asked and what, the child's words labelled as the child's and read as data, and may go on
  to the child's session. A run holds one open `interact` at a time, a new raise superseding the
  open one, so the leg's agent gathers its children's open questions under one. The condition holds
  filter fields only (R-BTN-160), so no question reaches Needs you itself: the leg keeps one voice
  toward Baton, and the leg's agent never misses a question its child asked. On an autonomous leg
  nothing reaches a person, and a question the leg's agent cannot settle is the leg's own
  `error.needs-person`.
- **A child holds the leg's authority, never more, and all of it** unless the executor separates
  them (above). No prompt widens the sandbox's credentials or the leg's grant ([leg
  conversations](leg-conversations.md), constraint 3); a child's work reaches the course only
  through the leg's result, which the leg's agent posts and the stub checks like any other.
- **Children use the runner's own accounts**, whose person-owned accounts have one owner
  (FIELDHOUSE_SPEC R-FH-23). On a Fieldhouse host, once the gateway serves both models and, for
  Claude Code, the pass-through runs (R-FH-11, R-FH-21), the sandbox's one virtual key serves the
  leg's agent and its child alike, and delegation adds no credential. Until then a leg delegates
  only to a model its one interim credential serves, so a Claude Code leg cannot delegate to another
  provider's model (FLDH-67). A child that reaches an Anthropic subscription is Claude Code; a child
  of any other harness reaches only the gateway's models (R-FH-21, R-FH-22).
- **Children end before the leg does.** Before the leg's agent posts the leg's result, the delegate
  tool cancels (`session/cancel`) and awaits every child. A child stops with its session at the
  leg's stop, suspension, release and lost lease, and at a context refresh, which ends the old
  session's children as it ends a person's conversation there (R-BTN-195) — where the executor's
  `stop` ends every process the session started (R-BTN-145, R-BTN-107); under `builtin` a process
  that leaves its group outlives the stop. Of R-BTN-6's fence, the sidecar's stop and the `pre-push`
  hook bind a child; the harness's pre-tool hook binds it only where the delegate installs Baton's
  hooks in the child's harness, so the delegate configuration admits only harnesses it can hook.
  Nothing a child leaves outside the leg's checkout survives the session.
- **Naming and spend are the deployment's.** A child's session is named `<session id>.c<k>`, under
  its leg session's id (R-BTN-123), `k` counting that session's children from 1; children do not
  delegate further and are not refreshed. The deployment uses the name in its archive (R-FH-82) and
  its spend join, and reports a child's spend apart from the leg's agent's where its harness's
  records allow (FLDH-54 item 4, FLDH-67 item 5). Those records live in the sandbox and are as
  forgeable as any a leg leaves (R-FH-63). Baton stores nothing of children (decision left 10).

## 7. What Baton would change

- R-BTN-113 (proposed): per-person joins minted by `leg.join`, beside the stored link; the
  dashboard's **Open leg page** mints one.
- R-BTN-195 (proposed): the join record.
- The CLI's `baton leg join` (prints the web client's URL) and `baton leg attach` (the stdio
  bridge).
- The standard courses' leg instructions: the guidance on what stays inside a leg (part 6).
- Nothing in Baton's core about ACP, and no change to the executor interface.

Outside Baton, the deployment's work: an E2B executor bundle carrying the multiplexer and the web
client, and the agent images; in Fieldhouse, whether this replaces the leg page (R-FH-79, R-FH-80).

## Decisions left for the owner

1. Queue or refuse a prompt sent during a turn (queue is proposed above).
2. Whether the agent should see who is speaking. Settled no for now; leg conversations design A
   put names in the text.
3. Which way in first: the web client, the desktop bridge, or the Slack relay.
4. Where an adapter for vendor-hosted sessions runs.
5. What a permission request on a non-autonomous leg does with nobody connected: wait until the
   leg's deadline, or fall back to the executor's default after a bound.
6. The view and prompt split (deferred, [hardening](hardening.md)).
7. In Fieldhouse: whether the multiplexer replaces the leg page.
8. **Parallel children.** Part 6 has one child at a time in the leg's checkout. Several at once,
   each in a git worktree inside the sandbox, would amend the architecture page's *Parallelism is
   horizontal* and the reasoning behind R-BTN-4's checkout that is never a worktree sharing refs:
   worktrees share one git directory, its refs and its hooks, the `pre-push` fence among them, and
   each would need a branch the brief and the forge gate do not name (R-BTN-107, FIELDHOUSE_SPEC
   R-FH-91).
9. **Where the multiplexer runs.** In the sandbox (parts 1–6), an agent that turns hostile can
   reach it: stop or rewrite its log, serve another page on its origin, lift its own checks. On the
   runner's host, reaching the agent's stdio through the executor, it would be out of reach, at the
   cost of a channel per agent process across the sandbox's edge.
10. **Whether Baton records child sessions**: a child's id beside its run, which would need a
    field on the executor's handle and the heartbeat, its bound and its R-BTN-33 class, and an
    amendment to R-BTN-123 alongside the context refresh's ([checks and
    executors](checks-and-executors.md), part 3). Part 6 keeps it the deployment's.
11. **Separating children from the leg's channel and forge credential** inside the sandbox — the
    channel served only to the leg's agent process, or children run as a second user — which part 6
    leaves to a cooperating child.

## Open technical questions

- **Transport.** ACP is specified over stdio; its remote transport is a draft. The multiplexer's
  WebSocket framing is its own until one is settled.
- **Adapter maturity.** The Claude Code and Codex adapters are young; pin them and test each
  upgrade.
- **Client behaviour on attach**, per client (part 3.2).
- **E2B.** How its exposed ports are authenticated and how its egress is controlled, which part 5
  and the authentication design both depend on.
- **Long child turns inside one tool call.** The leg's agent waits on its child inside one MCP
  call, which its harness may time out; the delegate tool may need to return early and be polled.
- **Archiving children.** How R-FH-82's archive, laid out by session id, holds a child's session.

## Prior art (2026-11-28)

The ACP specification and registry of agents and clients; Zed's ACP adapters for Claude Code and
Codex; ACP web clients (ACP UI, AgentPane, OpenHands Agent Canvas); Mirador, a desktop client that
runs the vendor CLIs it finds on the path; `ant beta:sessions connect`, a terminal attach to a
Managed Agents session that several viewers can follow; and the products surveyed in
[leg conversations](leg-conversations.md).
