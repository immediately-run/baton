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

1. **One agent process per sandbox, speaking ACP.** Each leg's sandbox runs a single agent process
   whose stdio carries the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). E2B is
   the first sandbox; Baton names none (R-BTN-107).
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
   (part 6). Baton does not police where delegation ends and process begins: its default leg
   prompts give the guidance, and a course author decides. A child's questions go to the agent
   that delegated to it, and only the leg's agent asks for a person: a child never raises
   `interact`.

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
- **A person's words are data** to everything but the leg's agent (leg conversations, constraint
  4): a later reader of the attribution log treats them as quotes, never as the owner speaking.
- **The dashboard renders text, never markup** (§10.4). A chat client, which renders formatted
  agent output, does not run on the dashboard's origin (part 3.1).

## The shape

```
  phone browser ──┐
  Mirador + bridge ┼── wss (per-person join) ──► multiplexer ── stdio, ACP ──► agent process
  Slack relay ─────┘                               │   (in the sandbox)          (or its adapter)
                                                   │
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

Toward the agent it is the single ACP client. Toward people it is an ACP agent that exposes the
leg's session, and the sessions of the agents it delegates to (part 6).

- **Joining.** It answers each client's `initialize` from the agent's, and treats both
  `session/new` and `session/load` as attaching to the live session (many clients call
  `session/new` at start-up; ACP has no attach). It replays the session so far as `session/update`
  from its own buffer. It ignores a client's `mcpServers` (they would run on the person's machine)
  and its `cwd`.
- **Fan-out.** Every update from the agent goes to every connected client.
- **Prompts.** ACP allows one prompt turn in flight. A prompt sent during a turn is queued
  (decision 1). The multiplexer forwards a prompt to the agent without its author, and echoes it to
  the other clients as a `user_message_chunk` whose `_meta` names the author, since an agent does
  not echo the prompts it receives.
- **Cancel and modes.** `session/cancel` and mode changes are forwarded and attributed like
  prompts.
- **Permission requests** go to every connected client that may steer. The first answer wins, the
  others see the request resolved, and the answer is attributed. This is the input that most needs
  a name: approving a tool call is an act of authority. On an autonomous leg, which never waits on
  a person (R-BTN-195), the multiplexer answers by the executor's configured default and asks no
  one; on any other leg with nobody connected, the request waits (decision 5).
- **The attribution log.** Every input a person sends is recorded with the person, the time and
  its kind, beside the run's transcript in the executor's archive (in Fieldhouse, the leg archive,
  R-FH-82), never in Baton.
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
  (decision 4).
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
handoff across responsibility and time**, its state in git and its hand-off (R-BTN-8, R-BTN-190).
**An ACP session is the interaction inside one leg**, live and sharing the leg's context. A person
joining a leg's session and a planner driving its implementer are the same act: an ACP client
attached to a session.

- **Where the line goes is guidance, not a rule.** A handoff is a leg when it crosses a boundary
  the process cares about: a different accountable actor, a gate or an independent check (a
  review from a separate domain, a second test author on a different model: FIELDHOUSE_SPEC
  R-FH-71, R-FH-73), a pause too long to keep state alive, or work to be fenced, retried or
  measured on its own. It stays inside a leg when it is a tactic within one accountable unit: a
  fast loop sharing context, in one trust domain, whose result the leg's own exit checks. Baton
  enforces neither side: its default leg prompts say this, and a course author who wants
  otherwise decides so, as they could by working around Baton.
- **Children run in the leg's own sandbox**, as further agent processes beside the delegating
  one. They share its checkout and installed dependencies, so they cost no second setup and no
  second sandbox's memory and compute, and they see the work done so far; they are fenced with the
  leg, since stopping the sandbox stops them (R-BTN-6); and they write through the leg's own forge
  access. One child works in the leg's checkout at a time, or several each in a git worktree
  inside the sandbox (decision 8).
- **The delegate tool** is an MCP server in the sandbox that acts as an ACP client to the child's
  agent process (opencode on GLM, say): it sends the piece of work as a prompt, streams the
  child's updates back and returns its result. Fieldhouse's first variants do this without ACP —
  opencode's own subagents (FLDH-54) and a `delegate` command running opencode beside Claude
  Code (FLDH-67); the ACP tool makes the child any harness that speaks ACP.
- **Children are visible, and a person may steer one.** Each child's session is exposed through
  the leg's multiplexer (part 2): a person who joins the leg picks the delegating agent or any
  child, and watches or steers it under the same rules as the leg's own session (decision 6). The
  child then has two clients, the delegate tool and the person, and the multiplexer keeps them
  apart as it does any two: one prompt turn in flight, the other queued; every input echoed to
  every client of that session with its author, the delegate tool included, so the delegating
  agent sees what a person told its child and its picture of the child's work does not go stale;
  and each turn's answer returned to whoever sent its prompt. Inputs from the delegate tool are
  attributed to the agent that delegated.
- **A child's question goes to the agent that delegated to it.** A child asks by ending its turn
  with a question, which returns through the delegate tool to the delegating agent, who answers
  with its next prompt: it holds the plan and the context, so most such questions are settled in
  seconds, and a person's attention goes only to what it cannot settle. A child's tool
  permissions follow the leg's settings, through the delegate's configuration, and wait on no
  person. A person already watching the child may answer first; their answer is a prompt like any
  other, which the delegating agent sees.
- **Only the leg's agent asks for a person.** A child never raises `interact` or any other
  condition on the leg's channel (R-BTN-106, R-BTN-195): the leg keeps one voice toward Baton, so
  Needs you holds no question its reader has no context for, and the delegating agent never misses
  a question its child asked. When the delegating agent cannot answer, the leg raises `interact`,
  quoting the child's question where that is clearest; the person who joins may go straight to the
  child's session. On an autonomous leg nothing reaches a person, and a question the delegating
  agent cannot settle is the leg's own `error.needs-person` (R-BTN-195).
- **Children use the runner's own accounts**, which have one owner (FIELDHOUSE_SPEC R-FH-23). On a
  Fieldhouse host the sandbox's one virtual key serves the delegating agent's model and the
  child's alike (R-FH-11, R-FH-21), so delegation adds no credential to the sandbox.
- **A child holds the leg's authority, never more.** What the delegating agent sends it is data,
  as a person's prompt is (constraints above); its output reaches the course only through the
  leg's result, which the leg's stub checks like any other.
- **Baton records children without driving them — R-BTN-123 (proposed).** A child's session has
  an id under its leg run's, `<run_id>.r<n>.c<k>`, `k` counting the run's children from 1, which
  the executor reports. Its spend comes from its own harness's records, joined to the leg's claim
  and reported apart from the delegating agent's (FIELDHOUSE_SPEC R-FH-63), so whether delegating
  pays is measured per work item (R-FH-62), as Fieldhouse's variants are.

## 7. What Baton would change

- R-BTN-113 (proposed): per-person joins minted by `leg.join`, beside the stored link; the
  dashboard's **Open leg page** mints one.
- R-BTN-195 (proposed): the join record.
- The CLI's `baton leg join` (prints the web client's URL) and `baton leg attach` (the stdio
  bridge).
- R-BTN-123 (proposed): child session ids.
- Baton's default leg prompts: the guidance on what stays inside a leg (part 6).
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
8. Children one at a time in the leg's checkout, or several in parallel, each in its own git
   worktree inside the sandbox.

## Open technical questions

- **Transport.** ACP is specified over stdio; its remote transport is a draft. The multiplexer's
  WebSocket framing is its own until one is settled.
- **Adapter maturity.** The Claude Code and Codex adapters are young; pin them and test each
  upgrade.
- **Client behaviour on attach**, per client (part 3.2).
- **E2B.** How its exposed ports are authenticated and how its egress is controlled, which part 5
  and the authentication design both depend on.

## Prior art (2026-11-28)

The ACP specification and registry of agents and clients; Zed's ACP adapters for Claude Code and
Codex; ACP web clients (ACP UI, AgentPane, OpenHands Agent Canvas); Mirador, a desktop client that
runs the vendor CLIs it finds on the path; `ant beta:sessions connect`, a terminal attach to a
Managed Agents session that several viewers can follow; and the products surveyed in
[leg conversations](leg-conversations.md).
