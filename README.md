# Baton

**Baton orchestrates a software factory.** It coordinates the people, tools and AI agents
that implement, test, review and deliver the changes your team specifies in tickets.

Your agents can open fifty pull requests tonight. You can review five. Most agent tooling answers
by making one engineer faster: more agents per person, more output per person. But every change
still lands on the same desk, so a faster individual doesn't make a faster team. Other tools put an
agent in charge of the other agents, and then the rules are only as strong as that agent's
judgement.

Baton starts from a different bet: **the scarcest resource in a software team is people's
attention.** So Baton pools it across the team, and spends it only where nothing cheaper will do.
People govern the process instead of approving every change, because the lock, the rules and the
record hold whether a person, a script or an agent does the work.

Baton is open source (Apache-2.0). It runs on Cloudflare or as a local process, works with any git
forge or a plain git server, and works with any agent you can start from a command line.

One server can coordinate a laptop project and a production service in separate
arenas. [From one machine to a factory](docs/context/product.mdx#from-one-machine-to-a-factory)
explains how the same course can use different resources and which guarantees
depend on the deployment.

The default `create-pr` course takes a change through merge. For a production service,
you may need to know which revision reached users, whether it stayed healthy and whether
it solved their problem. [Where a course ends](docs/context/product.mdx#where-a-course-ends)
explains how those questions shape Baton's development.

## Why Baton

### The process is not an agent

A course is your team's workflow, written down and versioned in your repository: the stations a
ticket rests at and the legs that move it between them. Baton checks every move against the
course. Agents and people do the legs; no model decides where a ticket goes next or whether a
gate was met. When an agent plans work, it does so inside a leg, and what it proposes is checked
before anything moves. **Agents propose; the course decides.**

That has two consequences an orchestrating agent can't offer. A prompt-injected agent can't talk
the workflow out of a step, because the workflow isn't listening. And there's no single
conversation with one model provider holding the plan: Baton's state is ordinary data, so when
an agent dies, its claim lapses and another runner, on any model, takes the leg over from the
hand-off.

### One lease per ticket, on any machine

A runner claims a ticket and keeps it by heartbeat. A runner that goes silent loses the claim, and
a fence stops a revived one from writing. Runners can be laptops, servers, cloud containers or a
person at a terminal, all on the same board, and two of them never work the same ticket.
Separate tickets never share a file they write, so several dozen runners can work in parallel.

### Evidence counts by who wrote it

A review, a test run and a person's sign-off are not the same kind of statement, and Baton doesn't
treat them alike. Each statement is recorded with its writer, and a per-repository policy says
whose count. It can require, for example, that a review counts only from a separate, read-only run
of the exact commit, and a human gate only from a key no agent holds. The policy lives in Baton, not in git, so no push
can loosen it.

### A record no push can rewrite

Where each ticket has been, who held it and what evidence exists are kept in Baton, outside the
repository the agents write to. Tickets and code stay in git, where they belong. If Baton ever
loses its own state, it fails closed: work is reviewed and approved again, never restored from a
place an agent could have edited.

### Investigate a stalled queue

If work stopped overnight, follow the queue to the affected tickets, check which runners
could take them and compare the last attempts. After a retry, check whether work actually
started or the ticket returned to a hold. Baton supplies the [operational evidence](docs/context/product.mdx#investigating-the-work);
you and your agents can combine it with CI and runner logs. A [read-only MCP interface](docs/plans/mcp-investigation.mdx)
for this investigation is planned.

### Built for the team, not one engineer

The work belongs to the ticket, not to whoever started it. Everything that waits on a person sits
on one list for the team, **Needs you**, answered by whoever is free. A leg that wants a person
asks for one and links to its live agent session, so someone can step in. A ticket that one
person or agent stops is picked up by another from its hand-off.

### Neutral by design

No forge, model vendor or agent harness is required. Baton runs without GitHub (any forge or a
plain git server will do), and its core names no model vendor or harness: a course says what a
leg needs, and each runner says what it can serve. Your workflow, your record and your
agents stay yours if a vendor changes its terms.

## What's built, and what's designed

Baton is young, and its specification runs ahead of its code. This is where things stand:

| | Status |
|---|---|
| Leases, heartbeats, fencing, hand-offs and reaping a silent runner | Built |
| Courses checked on every move, and the standard courses (below) | Built |
| Runners on any machine, the `baton` CLI, the live dashboard | Built |
| Statements recorded with their writer | Built |
| A leg asking a person into its agent session, listed under Needs you | Built |
| The per-repository policy, its presets and the guarantees it may not drop | Partly built |
| A course waiting on a person's answer | Partly built |
| Noticing work done outside Baton (a PR opened or merged by hand) and placing the ticket | Partly built, for the PR courses |
| Trusted runners that decide what lands from the evidence | Designed, not built |
| Teammates signing into the dashboard (administrators can today) | Designed, not built |
| Joining any running agent from a phone or desktop, each prompt attributed to its sender | Designed, not built |

The design is the specification, [`spec/BATON_SPEC/`](spec/BATON_SPEC/), indexed by
[the spec front](spec/BATON_SPEC/00-front.md). To generate the local index, run `npm run spec:index`.
Proposals not yet scheduled are in
[`spec/proposals/`](spec/proposals/).

## The words

Baton's vocabulary is a relay race, because that's what the work is: a team effort, with the baton
passed cleanly between runners.

- **Ticket**: one piece of work, kept in your repository (Markdown files by default) or a tracker.
- **Course**: the workflow a ticket follows, as stations joined by legs.
- **Station**: where a ticket rests between legs, such as `filed`, `pr-open` or `merged`.
- **Leg**: one step between stations, run by an agent, a program or a person.
- **Runner**: a process that claims tickets and runs their legs, on any machine.
- **Lease**: a runner's claim on one ticket, kept by heartbeat. The baton.
- **Needs you**: everything waiting on a person, in one list.

The full vocabulary is [`docs/context/vocabulary.mdx`](docs/context/vocabulary.mdx).

## Courses you can start from

Baton ships standard courses for the common work, and a team writes its own for the rest:

- `create-pr`: build a ticket in a PR, test it, review it in rounds, fix, merge.
- `review-pr`: review a PR someone else opened.
- `bug-report`: trace a bug to its cause, deduplicate it and file the fix.
- `draft-ticket`: research and draft a ticket that prescribes its own tests.
- `decision`: turn a question only a person can settle into a one-letter choice, then carry it out.
- `build-app`: take a one-line request to a verified application, with a person approving each
  stage.
- `create-spec` and `spec-to-tickets`: design a specification, then break it into tickets.

They are described in [`docs/standard-courses.mdx`](docs/standard-courses.mdx).

## Getting started

1. **Run a Baton.** Deploy it to Cloudflare with the [deployment guide](docs/DEPLOY.md), or run it
   locally from a checkout with Node 22.13 or later:

   ```sh
   npm ci
   npm run start:local -- --db ./baton.db --port 8787
   ```

   A local Baton needs a configuration file before it accepts anyone; see
   [DEVELOPMENT.md](DEVELOPMENT.md), *Running locally*.

2. **Add Baton to a repository.** From the repository's checkout:

   ```sh
   npx --yes @immediately-run/baton@0.1.4 repo init
   ```

   This writes the `.baton/` folder with the standard courses and the sync workflow. Registering
   the repository with your Baton and granting runner keys is in
   [the registration runbook](docs/runbooks/register-baton.mdx).

   GitHub dispatch is optional: configure the GitHub App ID and private key on the Baton host
   to send hints. Without them, scheduled syncs and pulls still work.

3. **Start a runner** on any machine, with its SSH key:

   ```sh
   BATON_KEY_FILE=~/.ssh/baton_runner npx --yes @immediately-run/baton@0.1.4 run
   ```

   Runners, owners and administrators run a pinned release, never a checkout's code.

### Track work outside the factory

Use a Dibber build whose `--help` lists `--external` and a Baton server and coordinator
that support external allocation. Older Dibber builds can silently ignore this flag.
In a coordinated checkout, run:

```sh
dibber new --external --title "Repair the production configuration"
```

Commit the ticket normally. Baton reserves its ID before Dibber writes the file. The
ticket appears under **External** after sync. Baton tracks dependencies and outside
progress, but neither runners nor personal sessions can claim it. If filing fails,
retry with `--external`; an abandoned reservation stays in Baton.

For an existing ticket, an owner or administrator can run `baton ticket external docs:B-12`.
If `handover_pending` is true, wait until `baton ticket show docs:B-12` reports it false
before starting work. Once outside work has stopped, use `baton ticket factory docs:B-12`
to return an unfinished ticket to normal scheduling. Holds and prerequisites still apply.

### Owner requests from Codex Cloud

Use a pinned Baton CLI with `--proxy-bearer` and Node 24.5 or later. In your private
[Codex Cloud environment](https://developers.openai.com/codex/environments/cloud-environments#configure-environment-variables-and-network-secrets):

1. Add a personal **HTTP secret** named `BATON_OWNER_KEY`. Set its value to a dedicated
   `bak_…` API key registered as an owner of the intended arena. Set **Allowed domains**
   to `baton.immediately.run` and allow that host under **Network access**.
2. Set **Environment variables** `BATON_URL=https://baton.immediately.run` and
   `NODE_USE_ENV_PROXY=1` so Node's `fetch` uses the environment's HTTPS proxy.
3. Republish and start a new task. Check access with a read (replace `baton` with your arena):

   ```sh
   baton owner --proxy-bearer grants baton
   baton board baton --proxy-bearer
   ```

The CLI sends the placeholder as a bearer to the configured HTTPS origin on port 443.
The proxy substitutes the key. Keep the key out of direct variables, scripts and files.
Any code in the task can exercise its permissions, including owner writes allowed by policy.
`--proxy-bearer` ignores `BATON_KEY_FILE` and cannot be combined with `-i`.

### Local key files

When a command needs a key file, you can set `BATON_KEY_FILE` instead of passing `-i FILE`:

```sh
BATON_KEY_FILE="$HOME/.config/baton/ops_owner" baton owner grants baton
```

An explicit `-i` always wins, even if the file is unreadable or Baton rejects the key.
For bearer API keys, set `BATON_URL` to your trusted HTTPS origin so a checkout cannot
choose where the CLI sends the key. Signing commits still requires an SSH key.

## How Baton compares

- [Gas Town](docs/compared-to-gastown.mdx): the same problem, solved with a lease server instead
  of agents supervising agents.
- [Temporal](docs/compared-to-temporal.mdx): durable execution of your code, against coordination
  of work that people and agents do.
- [LangGraph](docs/compared-to-langgraph.mdx): a graph of your functions run in one process,
  against a team's workflow worked by many runners.
- [A self-hosted software factory](docs/compared-to-self-hosted-factory.mdx): one operator
  steering agent sessions, against tickets any agent or person can take a turn on.

## Learn more

The documentation wiki opens on immediately.run:
<https://immediately.run/present/github/immediately-run/baton/main/bundle/docs/home.mdx>. Start
with:

- [What Baton is](docs/context/product.mdx): the problem, what Baton gives a team, and what it
  deliberately is not.
- [The values](docs/context/values.mdx): the decisions that settle every design question.
- [The architecture](docs/context/architecture.mdx): the decisions the code is built on.
- [The security model](docs/security-model.mdx): what a push can reach, and how far a
  compromised runner gets.

## Built with Baton

Baton's own tickets move through Baton's courses: claimed by runners or by people, built in PRs,
reviewed and merged, with a person where the course asks for one. The tickets are in
[`tickets/`](tickets/), and their board opens on immediately.run:
<https://immediately.run/present/github/immediately-run/baton/main/bundle/tickets/home.mdx>.

## Working on Baton

- [AGENTS.md](AGENTS.md): how to work a ticket, by hand or as a runner.
- [CLAUDE.md](CLAUDE.md): the rules every change follows.
- [DEVELOPMENT.md](DEVELOPMENT.md): the code's layout, the commands, and running, deploying,
  moving and releasing Baton.

```sh
npm test            # both hosts and static checks
npm run typecheck
```

## License

Copyright 2026 Peter Neumark. Baton is licensed under the [Apache License, Version 2.0](LICENSE);
see [NOTICE](NOTICE).
