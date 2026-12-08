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
2. **A multiplexer is the agent's only client**, and lets several people connect to the leg's
   session and to the sessions it delegates (part 6).
3. **The multiplexer keeps the attribution.** It records which person sent each input. The agent
   does not receive it: who typed does not matter to the model.
4. **Two ways in:** a mobile-friendly web client opened from the dashboard or the CLI, as the
   opencode web UI is reached today; and a desktop ACP client such as Mirador.
5. **A uniform interface is the aim** for sessions a vendor hosts too (part 4 says how far that
   goes).
6. **Watching and steering are split eventually, not now** ([hardening](hardening.md)). Until then
   everyone who may join may prompt, but on an autonomous leg, which is view only (part 2; the
   owner, 2026-11-28).
7. **Only a runner's credential owner should prompt its legs.** A prompt spends the model account
   behind the runner, and a person's subscription serves only that person's runners
   (FIELDHOUSE_SPEC R-FH-23); anyone else steering it would be sharing it. The direction is
   settled; its enforcement is deferred with the split ([hardening](hardening.md)).
8. **A leg's agent may delegate inside its leg**, its children running in the leg's own sandbox
   (part 6), several at once. Baton does not police where delegation ends and process begins:
   the standard courses' leg instructions give the guidance. A child's questions go to the agent
   that delegated to it, and only the leg's agent asks for a person: a child does not raise
   `interact`, by its instructions. No protection specific to children is needed, because a
   child's reach is the leg's agent's, and with the forge and model credentials outside the
   sandbox that reach holds no credential (part 6). The security properties of this design are
   stated for that state; a sandbox that still holds credentials is a temporary state, accepted as
   such, for which no guarantee is claimed (the owner, 2026-11-28).

## Constraints this design keeps

- **Baton carries no conversation.** What people and the agent say passes through the multiplexer,
  never through Baton ([R-BTN-195](../BATON_SPEC/07-conditions.md)); Baton stores filter fields
  only (R-BTN-33): at most a link, a join record and a condition.
- **Baton is specific to no harness and no sandbox** (values 11 and 12). ACP is a convention of
  the executors that adopt it, not a Baton rule: the executor interface (R-BTN-107) already carries
  what it needs (a session handle that names its link, and the result on the leg's channel). A
  harness that speaks no ACP keeps its own link.
- **The agent stays the actor.** A joined leg is the runner's (human-intent §1, *An agent leg a
  person joins stays agent-driven*): a prompt cannot widen the leg's grant, scope or forge access.
- **One leg, never the course.** A conversation belongs to one leg run and ends with it. What a
  person types reaches the agent as a request it may weigh: the leg ends only by its result, at
  an outcome its course gives it (R-BTN-106, R-BTN-83). Wanting another path is an owner's route,
  not chat.
- **A person's words are data** to everything but the leg's agents — its agent and the children it
  delegates to; what a person told a child reaches the leg's agent relayed, as data (part 6). An
  identity (a Slack user, a tailnet login) is no proof that the owner spoke (R-BTN-194), and a
  later reader of the attribution log treats people's words as quotes, never as the owner
  speaking.
- **The dashboard renders text, never markup** (§10.4). A chat client, which renders formatted
  agent output, does not run on the dashboard's origin (part 3.1).

## The shape

```
  phone browser ──┐
  Mirador + bridge ┼── wss (per-person join) ──► multiplexer ── stdio, ACP ──► leg agent process
  Slack relay ─────┘                               │ │ (in the sandbox)          (or its adapter)
                                                   │ │◄── local socket ─── delegate tool (MCP)
                                                   │ └──── stdio, ACP ──► delegated agent processes (part 6)
  runner ── executor (R-BTN-107) ─────────────────┘  starts the sandbox and the multiplexer, which
                                                      starts the agents; sends the brief; stops on the result
```

The executor starts the sandbox and the multiplexer, which starts the leg's agent (and, in part 6,
its children); the executor reports the multiplexer's address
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

- **Joining.** It answers each client's `initialize` from the leg's agent's, always advertising
  `loadSession`, and answers a delegated session's capabilities from that child's agent.
  `session/new` attaches to the leg's session (many clients call `session/new` at start-up; ACP
  has no attach), and `session/load` with a delegated session's id attaches to that one; the leg's
  session announces each delegated session and its id as the delegate tool's call that started
  it. It replays the session so far as `session/update` from its own buffer. It ignores a
  client's `mcpServers` (they would run on the person's machine)
  and its `cwd`.
- **Fan-out.** Every update from the agent goes to every connected client, masked first. Before
  fan-out, replay and the log, the multiplexer masks each session's text as one stream, as
  R-BTN-144 masks the leg's output: matches replaced with `***`, holding back the longest literal's
  length less one byte so that a value split across updates is still caught. Its list is R-BTN-144's
  classes, `mask_env` and the bearer and PEM patterns included, computed from the environment the
  leg is given, with the values of the harness's credential file (FIELDHOUSE_SPEC R-FH-82): never a
  value the sandbox does not already hold.
- **Prompts.** ACP allows one prompt turn in flight. A prompt sent during a turn is queued
  (decision left 1). The multiplexer forwards a prompt to the agent without its author, and echoes
  it to the other clients as a `user_message_chunk` whose `_meta` names the author, since an
  agent does not echo the prompts it receives. It drops any `user_message_chunk` an agent emits outside the
  multiplexer's own replay, and any author an agent writes into `_meta`: an input's author comes
  only from the multiplexer's record of the connection it arrived on.
- **Cancel and modes.** `session/cancel` and mode changes are forwarded and attributed like
  prompts.
- **Permission requests** on the leg's session go to every connected client that may steer. The
  first answer wins, the others see the request resolved, and the answer is attributed. This is the input that most needs
  a name: approving a tool call is an act of authority. On any leg with nobody connected, the
  request waits (decision left 5).
- **An autonomous leg is view only.** On a leg the brief marks `autonomous` (R-BTN-107's hint),
  which never waits on a person (R-BTN-195), the multiplexer refuses every person's prompt,
  cancel, mode change and permission answer, on the leg's session and on every delegated one, and
  answers the leg's agent's permission requests by the executor's configured default (a delegated
  session's are part 6's). FIELDHOUSE_SPEC R-FH-80 holds the same for every autonomous leg, enforced
  at the runner's leg page on the host. While the multiplexer runs in the sandbox, its view only
  binds only an uncompromised sandbox, so on a Fieldhouse host the multiplexer is reached only
  through the host's leg page, and that forward either gains an ACP-aware view-only filter on the
  join's WebSocket or view only waits for the multiplexer on the host (decision left 9). Settled 6
  excepts autonomous legs.
- **The attribution log.** Every input is recorded with its author, the time and its kind, beside
  the run's transcript in the executor's archive (in Fieldhouse, the leg archive, R-FH-82), never
  in Baton. Three classes of author are kept apart: a person, by their join (part 5); the runner,
  by the executor's own connection, authenticated by a secret the executor holds; and the
  delegate tool's local socket (part 6), recorded as from inside the sandbox, unverified. While
  the multiplexer runs in the sandbox, beside agents that may turn hostile, it streams the log to
  the executor as it writes it, and a compromised sandbox can still stop the log, rewrite what has
  not left, append entries naming anyone who joined or the runner, or serve another page on the
  multiplexer's origin. Running the multiplexer on the host removes all four (decision left 9).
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

### 3.3 Relays: one Slack thread per leg run

The owner's preference of 2026-11-21 for several people steering one leg, now one more client:
the relay attaches like a desktop client (part 3.2). Which way in ships first is decision left 3.

- **The thread is the conversation.** When a leg run starts, or only when it raises `interact`
  (decision left 13), the relay opens one thread in a channel the repository names, titled with
  the ticket, leg and run and linking the leg page. It delivers each human message to the
  leg's session and posts the agent's replies back. When the run ends it posts the outcome and
  stops: the thread closes with the run.
- **Identity comes from Slack**, per message; the relay never trusts a name typed in the text,
  and supplies the author to the multiplexer as a join does.
- **Who may steer** is a policy, decided explicitly, as every product surveyed decides it (prior
  art, below): any member, the ticket's owners or a named group, and whether review legs, which
  judge another run's work (R-BTN-183), may be steered at all. The relay ignores, or answers with
  a refusal, a message from anyone outside it. Deferred with the split
  ([hardening](hardening.md)).
- **Attention.** A thread with several people breaks "every message gets the agent's full
  attention" (Devin added `mute`): the relay delivers only messages that mention the agent, or
  every message in a dedicated per-run thread, and supports muting (decision left 14).
- **What Baton would need**, at most: the run's thread link beside its session link (R-BTN-113),
  and an `interact` delivery that names the thread. Both are filter fields (R-BTN-33).

An experiment, not a design (the owner, 2026-11-21: "might not be useful or feasible"): a later
leg of the same ticket gets a tool to ask a question of its earlier legs' archived conversations
(R-FH-82), answered by extraction, as Amp's `read_thread` does, rather than transcripts in its
prompt. Those conversations hold people's words, which are data, and hand-offs already carry
what a leg chose to pass on: run it on a few courses and measure before any course depends on it
(decision left 15).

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
- **A join names one person and one run.** Built (B-459): Baton signs it, the owner settled on
  2026-12-01, and R-BTN-113 states the join, its format (Spotter's), the signing keys and
  `leg.join`; the dashboard's Open leg page carries it in the link's fragment. Members join once
  their sessions are built (R-BTN-204). The join carries `view` or `steer` already, `view` on an
  autonomous leg; hardening's split decides who else gets `view`.
- **Baton records each join it mints.** Built (B-459), in R-BTN-195.

## 6. Delegation inside a leg

A leg's agent may hand work to other agents and take their results back within its turn: a
planner on a frontier model delegating the coding to cheaper ones. This is the second mechanism
beside the leg, each the same for people, agents and deterministic programs. **A leg is the
handoff across responsibility and time**: legs are stateless at their boundaries, and what passes
between them is git and the hand-off (R-BTN-38, R-BTN-44). **An ACP session is the interaction
inside one leg**, live and sharing the leg's context. A person joining a leg's session and a
planner driving its implementer are the same act: an ACP client attached to a session. The agents
a leg's agent delegates to are its **children**, each in a **delegated session**; the words keep
them apart from R-BTN-20's child sessions, whose transcripts a parent's spool reports with `role:
subagent`.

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
  (R-FH-71) unless the configuration, keyed by the brief's course and leg, names the models its
  children may use.
- **The children this part governs** are agent processes the multiplexer starts for the delegate
  tool, each with a delegated session of its own. Two other kinds are outside it and run with the
  leg's whole environment, as any process the leg's agent starts does: a harness's own subagents
  (opencode's, in FLDH-54), which are part of the leg's own session, shown as its tool calls, their
  spend split, where it is, by the harness's records; and a command the leg's agent runs itself,
  such as FLDH-67's `delegate`, which predates this design.
- **The topology.** The multiplexer starts every child and is the only ACP client of every agent
  process in the sandbox, the leg's and each child's. The **delegate tool**, an MCP server the
  executor installs for the leg's agent, asks the multiplexer to start a child from the delegate
  configuration and drives it over a Unix socket the multiplexer serves inside the sandbox, which
  takes no join and no listening port, so nothing outside the sandbox can reach it. The
  multiplexer itself enforces the configuration's bounds on every start, whoever asks, and
  installs no delegate tool in a child; a child that opens the socket gets only a sibling within
  the same bounds, which the count limits. The delegate tool's calls are a start and an await, so
  the leg's agent can run several children at once without its harness making parallel tool calls
  or holding one call open for a child's whole turn. Any process in the sandbox can open the socket, so inputs on it are
  attributed to the leg's agent and recorded as unverified (part 2), and the rules below that name
  the delegate tool as a session's only driver hold by convention.
- **The delegate configuration is the deployment's**: which harnesses and models a child may run,
  keyed by the brief's course and leg; its permission policy; and its bounds — at most a
  configured number of children per leg run and at once, a turn timeout below the time left
  before the claim's `deadline_at` where the leg has a `max_duration` (R-BTN-167) and a configured
  bound where it has none, and a token ceiling per child; and a fixed preamble the multiplexer puts
  before every child's first prompt, telling it to raise no condition, post nothing on the leg's
  channel and push nothing, and to ask its questions by ending its turn. The executor bundle and the host fix it, pinned with them; it is never a tool
  argument and never read from the checkout, the ticket or the leg's instructions, which anyone
  who can push writes. Within it, the leg's agent chooses only the prompt and which allowed child.
  The multiplexer enforces the token ceiling from the usage a child's harness reports over ACP,
  and the configuration admits only harnesses that report it; like everything the multiplexer
  enforces in the sandbox, that binds only an uncompromised sandbox. Children share the leg's
  rate limits with its agent: on a Fieldhouse host one virtual key serves both, per leg once
  FIELDHOUSE_SPEC R-FH-14's per-leg keys run (FLDH-70), so a runaway child spends its leg's share,
  and until then the runner's, across every leg it holds.
- **A `reads_only` leg has no delegate tool.** Its agent is launched read-only, with no MCP
  settings forwarded (R-BTN-183), and it gets no way to hand work to a child with more tools than
  it has.
- **Children run in the leg's own sandbox, several at once**, as further agent processes beside the
  leg's agent. They share its installed dependencies, so they cost no second setup and no second
  sandbox's memory and compute. Each child works in a git worktree of its own, beside the leg's
  checkout and outside its working tree, on a local branch starting from the work done so far and
  named under the ticket's `branch_pattern`, so that R-BTN-26's check counts a child's session as
  working the ticket and the harness's fence runs for it. The leg's agent merges a child's branch
  into the leg's before the leg's result, and the delegate tool removes the worktree and its
  branch when it closes the child; the runner prunes what is left when the claim ends, as it does
  leg trees ([checks and executors](checks-and-executors.md), part 8). That a child's branch is
  never pushed and that each worktree has one writer — a child only its own, the leg's agent only
  the leg's checkout — are the leg's agent's and the preamble's convention: worktrees share one git
  directory and its refs, and a child's branch, named under the ticket's pattern, is one the forge
  gate admits (FIELDHOUSE_SPEC R-FH-91), which is the price of keeping the fence. This is
  parallelism inside one claim's checkout, which the architecture page's *Parallelism is
  horizontal* admits as proposed; R-BTN-4's separate clone per claim is unchanged. The worktrees
  share the checkout's hooks where those live in the common git directory or under an absolute
  `core.hooksPath`, so the `pre-push` fence is then the leg's for every child.
- **A child's reach is the leg's agent's.** A child runs with the leg's environment, so it can find
  the leg's channel (R-BTN-106), whose runner authenticates a call by the channel and not by the
  process, and use whatever credential the sandbox holds. It does not raise `interact` or any
  other condition, post an output or end the leg, by its preamble only. A child that has read
  hostile text can do what a misled leg's agent could, and no more; more agents, on cheaper models,
  widen the chance that one is misled, not what it can reach. The properties here are stated for
  a sandbox that holds no credential: where the forge is reached through the host's forge gate and
  the models through the host's gateway and pass-through, a child, like the leg's agent, holds only
  the forge-gate token and the leg's virtual key, neither of which the forge or a provider accepts,
  each bounded to the leg (FIELDHOUSE_SPEC R-FH-11, R-FH-14, R-FH-91), and no protection specific to
  children is added (settled 8). A sandbox that still holds credentials — Fieldhouse's stage 1, with
  the limited user's `gh` token and R-FH-11's interim model credential, or a runner whose R-BTN-144
  environment passes them — is a temporary state, accepted as such: a child there can use them as
  the leg's agent can, and no guarantee is claimed for it.
- **A person may watch or steer a child** under the rules of the leg's own session: view only on
  an autonomous leg (part 2), and otherwise as settled 6 says until the split. A person who joins
  the leg picks its session or a delegated one (part 2, *Joining*). A person may prompt a child
  only while the delegate tool holds the child open, from its start until the delegate tool closes
  it; after that the delegated session is view only. A turn a person starts counts as the child's
  turn in flight for everything below. The multiplexer keeps the delegate tool and the person
  apart as it keeps any two clients: one turn in flight, the other queued; every input echoed to
  every client of that session, the delegate tool included; and each turn's answer returned to
  whoever sent its prompt. The delegate tool passes the leg's agent what a person told its child,
  and the child's answer to them, as quoted text without the person's name (settled 3), so the leg's
  agent's picture of its child's work does not go stale, and a person's words reach it as data,
  never as its own instruction.
- **A child's permission requests go to the delegate tool**, by convention (above), which answers
  them by the delegate configuration's policy; the multiplexer never offers them to people. That
  policy approves only tool calls the leg's agent's own harness settings pre-approve, and refuses
  every other request: a child never gets by asking what the leg's agent would have had to ask a
  person for.
- **A child's question goes to the agent that delegated to it.** A child asks by ending its turn
  with a question, which returns through the delegate tool to the leg's agent, who answers with its
  next prompt: it holds the plan and the context, so most such questions are settled in seconds,
  and a person's attention goes only to what it cannot settle. A person already watching the child
  may answer first; their answer is a prompt like any other, which the leg's agent sees as above.
- **Only the leg's agent asks for a person.** When the leg's agent cannot answer, the leg raises
  `interact` (R-BTN-195). The person lands in the leg's session, where the leg's agent says which
  child asked and what, the child's words labelled as the child's and read as data, and may go on
  to the delegated session. A run holds one open `interact` at a time, a new raise superseding the
  open one, so the leg's agent gathers its children's open questions under one. The condition holds
  filter fields only (R-BTN-160), so no question reaches Needs you itself: the leg keeps one voice
  toward Baton, and the leg's agent never misses a question its child asked. On an autonomous leg
  nothing reaches a person, and a question the leg's agent cannot settle is the leg's own
  `error.needs-person`.
- **A child holds the leg's authority, never more.** No prompt widens the sandbox's credentials or
  the leg's grant (*Constraints this design keeps*); a child's work reaches
  the course only through the leg's result, which the leg's agent posts and the stub checks like any
  other.
- **Children use the runner's own accounts**, whose person-owned accounts have one owner
  (FIELDHOUSE_SPEC R-FH-23). On a Fieldhouse host, once the gateway serves both models and, for
  Claude Code, the pass-through runs (R-FH-11, R-FH-21), the sandbox's one virtual key serves the
  leg's agent and its children alike, and delegation adds no credential. Until then a leg delegates
  only to a model its one interim credential serves, so a Claude Code leg cannot delegate to another
  provider's model (FLDH-67). The delegate configuration admits only Claude Code to Anthropic's
  models. The pass-through, from Fieldhouse's next edition (FLDH-69), cannot tell clients apart by
  the key, so a misled child of another harness pointed at it would spend the subscription through
  a client Anthropic's terms forbid: a residual risk FLDH-3's verdict accepts (R-FH-21, R-FH-22).
- **Children end before the leg does, by convention; the stop binds.** Before the leg's agent posts
  the leg's result, the delegate tool cancels (`session/cancel`) and awaits every child, a turn a
  person started included; neither sees the channel, so this is the leg's agent's and the delegate
  tool's convention. What binds is the runner's stop at the result (R-BTN-195), which ends every
  process the session started where the executor's `stop` does (R-BTN-145, R-BTN-107), together
  with the leg's stop, suspension, release and lost lease, and a context refresh, which ends the
  old session's children as it ends a person's conversation there (R-BTN-195). Under `builtin` a
  process that leaves its group outlives the stop. Of R-BTN-6's fence, the sidecar's stop and the
  `pre-push` hook bind a child; the harness's pre-tool hook binds it only where the multiplexer
  installs Baton's hooks in the child's harness, so the delegate configuration admits only
  harnesses it can hook. Under an executor that destroys the sandbox at the stop (in Fieldhouse,
  R-FH-3, R-FH-82), nothing a child leaves outside the leg's checkout survives it.
- **Naming and spend are the deployment's.** A delegated session is named `<session id>.c<k>`, under
  its leg session's id (R-BTN-123), `k` counting that session's children from 1; children do not
  delegate further and are not refreshed. The multiplexer gives a child its name in a variable of
  the deployment's own, never in place of `BATON_SESSION_ID`, which stays the leg's. The deployment
  uses the name in its archive (R-FH-82) and its spend join, and reports a child's spend apart
  from the leg's agent's where its harness's records allow (FLDH-54 item 4, FLDH-67 item 5); those
  records live in the sandbox, so a compromised sandbox can falsify them. The multiplexer starts a
  child with no transcript archiver reporting to the leg's spool, so R-BTN-20's transcript link
  stays the leg's agent's and Baton stores nothing of children (decision left 10).

## 7. What Baton would change

- Built (B-459): per-person joins minted by `leg.join`, beside the stored link, and the
  dashboard's **Open leg page** minting one (R-BTN-113); the join record (R-BTN-195).
- The CLI's `baton leg join` (prints the web client's URL) and `baton leg attach` (the stdio
  bridge).
- The standard courses' leg instructions: the guidance on what stays inside a leg (part 6).
- Deployment work, outside Baton: the delegate configuration and its children's preamble.
- Nothing in Baton's core about ACP, and no change to the executor interface.

Outside Baton, the deployment's work: an E2B executor bundle carrying the multiplexer and the web
client, and the agent images; in Fieldhouse, whether this replaces the leg page (R-FH-79, R-FH-80).

## Decisions left for the owner

1. Queue or refuse a prompt sent during a turn (queue is proposed above).
2. Whether the agent should see who is speaking. Settled no for now.
3. Which way in first: the web client, the desktop bridge, or the Slack relay.
4. Where an adapter for vendor-hosted sessions runs.
5. What a permission request on a non-autonomous leg does with nobody connected: wait until the
   leg's deadline, or fall back to the executor's default after a bound.
6. The view and prompt split (deferred, [hardening](hardening.md)).
7. In Fieldhouse: whether the multiplexer replaces the leg page.
8. *Settled as settled 8 (the owner, 2026-11-28): parallel children are allowed* (part 6),
   amending the architecture page's *Parallelism is horizontal*.
9. **Where the multiplexer runs.** In the sandbox (parts 1–3, 5 and 6), an agent that turns hostile can
   reach it: lift its view only, rewrite or forge what its log has not yet sent, serve another page
   on its origin. On the runner's host it is out of reach, starting the sandbox's agent processes
   and holding their stdio through the sandbox's own process interface, as Fieldhouse's E2B
   executor already starts a session's process from the host and streams its stdin and stdout
   (`sandbox/e2b/executor/executor.mjs`); the delegate tool's socket then becomes a host port that
   only sandboxes reach, each connection authenticated by a secret the executor puts in that
   sandbox alone, as the gateway authenticates by a leg's virtual key.
10. **Whether Baton records delegated sessions** beyond R-BTN-20's `role: subagent` transcripts: a
    nice-to-have (the owner, 2026-11-28), which would need a field on the executor's handle and
    the heartbeat, its bound and its R-BTN-33 class, and an amendment to R-BTN-123 alongside the
    context refresh's ([checks and executors](checks-and-executors.md), part 3). Until then a
    child's transcripts stay out of the leg's spool (part 6).
11. *Settled as settled 6 (the owner, 2026-11-28): an autonomous leg is view only* (part 2), as
    FIELDHOUSE_SPEC R-FH-80 already has it on its hosts.
12. *Settled as settled 8 (the owner, 2026-11-28): the security properties are stated for a
    sandbox with no credentials; one that still holds them is a temporary state, with no guarantee
    claimed.*
13. A relay thread per leg run, or only when a leg raises `interact` (part 3.3).
14. Whether a relay delivers every message or only those that mention the agent; muting.
15. Whether to run the earlier-conversations experiment, and on which courses (part 3.3).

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
- **Archiving children.** How R-FH-82's archive, laid out by session id, holds a delegated session.
- **Merging children's work.** How the leg's agent merges a child's local branch when two
  children's changes conflict, and whether the delegate tool reports the conflict or the leg's
  agent resolves it.

## Prior art (2026-11-28)

The ACP specification and registry of agents and clients; Zed's ACP adapters for Claude Code and
Codex; ACP web clients (ACP UI, AgentPane, OpenHands Agent Canvas); Mirador, a desktop client that
runs the vendor CLIs it finds on the path; `ant beta:sessions connect`, a terminal attach to a
Managed Agents session that several viewers can follow. Several people steering one agent,
surveyed 2026-11-21:

| Tool | Who can steer | Identity | Scope |
|---|---|---|---|
| Claude in Slack (Claude Tag) | anyone in the thread, no re-mention needed | Slack user per message; the session runs under the org's agent identity, others' requests with the channel's access | one task per thread |
| Devin | teammates in a thread synced to the session; a "code channel" sends every message to one session | Slack users | one session; `mute` for noisy threads |
| Cursor in Slack | configurable: "Team follow-ups" or owner only | Slack users | one agent per thread |
| Amp | teammates invited by @-mention; expires after a week; the owner is billed | Amp accounts | one thread |
| Zed Delta (private beta) | everyone in the thread; conversation and worktree replicated live | Zed accounts | one thread |
| Replit | each person their own agent chat; shared board, history and memories | Replit accounts | per person |
| opencode | `share` is a read-only snapshot; `opencode web` on a network has no per-user identity | none | one session |

References: [Claude Tag](https://claude.com/docs/claude-tag/concepts/how-it-works),
[Claude Code in Slack](https://code.claude.com/docs/en/slack.md),
[Devin's Slack etiquette](https://devin.ai/blog/devins-slack-etiquette),
[Cursor Slack integration](https://cursor.com/docs/integrations/slack),
[Amp: read threads](https://ampcode.com/news/read-threads),
[Zed: Introducing Delta](https://zed.dev/blog/introducing-delta),
[opencode: web](https://opencode.ai/en/docs/web).
