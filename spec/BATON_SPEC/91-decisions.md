---
title: "Decisions"
description: "One line per decision in force; the reasoning and the rejected alternatives in full are in BATON_SPEC_HISTORY.md (Decisions in full)."
---
## Decisions

One line per decision in force; the reasoning and the rejected alternatives in full are in
`BATON_SPEC_HISTORY.md` (Decisions in full).

**Scope and truth**

- Chose Baton as the only lock and the only counter, and git as the record of the work alone; the git-based mechanisms that exist are legacy (R-BTN-193, R-BTN-4, R-BTN-74).
- Chose standard courses that assume no particular deployment, a factory keeping its own security and quality-assurance courses (R-BTN-131).
- Chose a protected default branch that only the merge credential and humans update, over per-worker forks or verified signatures, the forge's setup and what confines a leg's forge reach being the deployment's (R-BTN-180, R-BTN-182, R-BTN-183, §12.8).
- Chose to keep Baton cooperative on one trusted machine and leave enforcement to the deployment (R-BTN-180).
- Chose that courses and leg logic change by a human's push or merge, and that tickets land only with a human approval (R-BTN-184).
- Chose human-only credentials or a person's dashboard session for every human gate (under `any`, only a session Cloudflare Access or a `human_only` key's code opened, over every session however opened), the credentials used for nothing else and kept from agent sessions, a session's human act under `hardware` carrying a security key's touch; `human-gates` is claimed on human-only lists, resting on that custody, and `human-gates-hardware` only where a verified key meets `hardware` (R-BTN-185, R-BTN-189, R-BTN-155).
- Chose two forge identities, a human-only one that administers protected repositories and an everyday one for the owner's agent sessions (the policy's `forge_identities` entry of class `human`, R-BTN-188; keeping the two apart is the deployment's, §12.8).
- Chose authority by credential, not channel: a delegated key may tighten and undo its own tightenings, and only loosening a limit needs a human (R-BTN-186).
- Chose to run a sourced course's code from its source, the arena referring to Baton's legs rather than copying them (R-BTN-134).
- Chose that a claim's branch appends its leg's progress to its own ticket's `## Status` section without a human approval (R-BTN-184).
- Chose attestations, typed facts a trusted writer makes, as a kind of leg prerequisite, bound by subject and authenticated by the request that posts them (R-BTN-181).
- Chose continuity, one unbroken chain of attested commit ranges, as the whole of authorship, with no signed authorship (R-BTN-183).
- Chose to state each guarantee separately, as a condition over the policy, and let the arena choose (§12.8).
- Chose trusted runners and untrusted legs, with no security promise under `builtin`, over guarding against a compromised runner with grant roles, domain labels and a protection checker (R-BTN-180, R-BTN-107, §12.8).
- Chose to state that review is no security gate, `independent-review` requiring two reviews of the exact head, each its own `reads_only` run in a fresh environment, over comparing writer and reviewer domains, runner keys or model families (R-BTN-183, R-BTN-189).
- Chose trusted runners that hold the only credential for a sensitive leg's action, re-check its attestations against Baton's record and trust Baton (R-BTN-182, R-BTN-189).
- Chose capabilities (§6.6 rule 4, R-BTN-121, R-BTN-174) over an ordered tier ladder to send a ticket to particular runners.
- Chose provenance alone, each ticket served with who last pushed its body, over a `control-changed` notice (R-BTN-194, R-BTN-66).
- Chose forge and policy controls for who may land a path, and an owner-signed record for authority over a ticket's brief (R-BTN-66, R-BTN-133, R-BTN-194, R-BTN-107).
- Chose to make a break-glass change visible as an `out-of-course` finding, refusing nothing, and only where the policy protects control paths (§12.9).
- Chose the policy knob `repos.unlisted` over one rule for every arena: a `cooperative` arena resolves `repos:` by name, a `protected` one reaches only its list (R-BTN-140, R-BTN-188).
- Chose to answer a `baton.*` condition only through Baton's own authenticated surfaces, never a delegated key, and to count from Baton's own traversal record (R-BTN-163, R-BTN-63).
- Chose no core default timers: timers are the course's (R-BTN-167).
- Chose to keep dependencies within one arena (R-BTN-120).
- Chose to leave reviewer-independence seats and tags as cooperative checks (R-BTN-60, R-BTN-66).
- Chose a Cloudflare Durable Object over SQLite on a home server (§2).
- Chose one codebase with Cloudflare in production and a Node host for development and self-hosting over separate implementations (R-BTN-55, R-BTN-56).
- Chose Baton as the source of truth, the ticket source as where a ticket's content and closure are changed and git as the home of the work's evidence, a newer change there updating Baton at the next sync, and no snapshot overwriting the lease, positions, attestations or owner state, which a sync reaches only through Baton's own rules; in a Dibber store that names Baton as its coordinator, Baton's end station closes the ticket and the file stays where it is, the store writing only a withdrawal (R-BTN-74, R-BTN-33, R-BTN-35, R-BTN-39).
- Chose a ticket that is a course of legs and can suspend at a station over one lease for its whole life (R-BTN-39).
- Chose legs stateless at their boundaries over a lease per leg with affinity (R-BTN-44).
- Chose a claim that goes stale only when the ticket source withdraws the ticket over "stale when the leg is no longer ready" (R-BTN-35).
- Chose commit ancestry and Baton's own observation numbers over commit timestamps to order snapshots (R-BTN-10, R-BTN-62).
- Chose to log every disagreement with git, taking the snapshot's value only for a fact the ticket source or git owns, and changing what Baton owns only by Baton's own rules (R-BTN-85, R-BTN-35, R-BTN-39).

**Baton and courses**

- Chose to run the test gate before first review and before merge, not after every fix (R-BTN-131; [B-427's revision of B-110](../BATON_SPEC_HISTORY.md)).
- Chose a minimal core that acts only on its own vocabulary, with course logic in each arena's config repository, over core interpreting courses (R-BTN-50).
- Chose Baton as an advisor that gates only correctness and the owner's explicit say, over a gatekeeper of capacity (R-BTN-45, R-BTN-178).
- Chose that Baton runs no repository code and runners rank, over hooks sandboxed in Baton or hosted (R-BTN-98).
- Chose provider usage, forecasts and model advice as course logic, sharing only measured readings and the claims' own reports (R-BTN-60, R-BTN-100, R-BTN-101, R-BTN-178).
- Chose cooperative gates over signed commits, a required lease check or per-runner forge identities (R-BTN-46, R-BTN-66).
- Chose to keep what agents must not change as Baton settings set by owner and administrator keys, over an owner-only file in git (R-BTN-66, R-BTN-67).
- Chose owner bars that name a course (or `*`) and match runners' labels over per-arena bars, required bars and holder bars (R-BTN-67, R-BTN-60).
- Chose one validated `course.json` per course, a closed graph Baton validates but never interprets, over vouches, guards or YAML (R-BTN-69, R-BTN-70).
- Chose a `version` per course, with `min_runner_version` and a test kit, over a fleet-wide skills version (R-BTN-22, R-BTN-65).
- Chose a runner that runs one script per leg in a worktree at the claim's commit over one per-course runner module (R-BTN-72, R-BTN-133).
- Chose one runner per checkout serving every course it declares over one runner and one clone per course (R-BTN-72).
- Chose a leg that names the station it reached, and the course's selector that names the leg it queues, over inferring the next leg from the station, but for the person's leg an arrival left with nothing queued gets (R-BTN-81, R-BTN-83, R-BTN-205).
- Chose pointers and digests of leg inputs and outputs, validated by the runner, over Baton storing or validating content (R-BTN-82, R-BTN-84).
- Chose validation against a schema and its base, with a conservative static refinement check, over full JSON Schema (R-BTN-108).
- Chose entry requirements on stations over requirements on legs (R-BTN-109).
- Chose a shared `std:` schema library over formats defined in core (R-BTN-110).
- Chose declarative views Baton renders over course-shipped rendering code (R-BTN-112).
- Chose capability types declared in each course file, checked by the runner, over a vocabulary in core (R-BTN-121).
- Chose replaceable per-arena ticket sources, with default sources in the CLI, over a ticket format in core (R-BTN-74).
- Chose a course pinned to a source commit reachable from its default branch, `sync.mjs` trusted as a pinned action is; the CLI ships no course (R-BTN-134).
- Chose a read-only worktree per commit, installed from the course directory or `.baton/` and cached by lockfile digest, over bundling, the config repository's working tree or loaders (R-BTN-133).
- Chose planning as an ordinary course (`epic`), and no merge queue, steps inside a leg, federation or agents supervising agents (R-BTN-124).

**Tickets, time and parallelism**

- Chose child tickets as the only parallelism over several positions in one ticket (R-BTN-4, R-BTN-86, R-BTN-165).
- Chose one active claim per ticket and several per runner, each in a clone of its own under the runner's one lease, over one claim per runner and over lanes (R-BTN-4, R-BTN-58, R-BTN-72).
- Chose one claim ceiling per key, default 32, set only with authority over every arena it is granted in (R-BTN-58), over a ceiling on each grant and over the lowest of each arena's owners' settings (R-BTN-4, R-BTN-58).
- Chose a runner's concurrency changed live through a socket on its host, lasting until it exits, over a restart, a call to Baton and a file the next start reads (R-BTN-375).
- Chose a runner-declared lease timeout over a per-claim duration (R-BTN-9).
- Chose sidecar heartbeats with fencing over heartbeats from the agent thread (R-BTN-6, R-BTN-7, R-BTN-19).
- Chose reaping (the alarm for a silent runner, a force-reap for a hung one) over a release message to a dead runner (R-BTN-19).
- Chose `confirmed_at` over a `settled` claim status (R-BTN-10).
- Chose expedite as a property of the ticket over a message (R-BTN-12).
- Chose typed, timed activities over a free-text stage (R-BTN-24).
- Chose transcript pointers reported by archivers over paths derived by convention (R-BTN-20).
- Chose a closed world, a ticket claimable only after a post names it, over open-world claims settled by a later post (R-BTN-5, R-BTN-73, R-BTN-105).
- Chose stored, indexed block rows and an `unblocked` event over computing blocks on read or re-deriving dependencies (R-BTN-75, R-BTN-77).
- Chose two ways for a leg to ask a person, ending into a person's leg answered by a `std:decision@1` or `interact`, over posted decisions as a block kind, light questions, choice stations, an in-claim suspend wait and handler courses (R-BTN-116, R-BTN-195).
- Chose a person's leg whose question Baton builds from the asking leg's output, queued by that leg's result at the arrival, over questions the sync posts after it (R-BTN-116, R-BTN-83).
- Chose readings posted by instruments that lapse to `unknown` and fail open over Baton running checks (R-BTN-76, R-BTN-101).
- Chose runners seeing their peers' claims and shared account readings per Baton over per-arena isolation of capacity data (R-BTN-99, R-BTN-101).
- Chose first come, first served for an account's room over weighting it by arena (R-BTN-61).
- Chose to merge arenas by `weight` and courses by place in their own order over comparing scores across courses (R-BTN-61).
- Chose `max_queue` as a warning that closes a course's intake as advice over a refusing bound, which could deadlock a loop (R-BTN-79).
- Chose a blocked edge (`released:blocked`, no attempt spent) over a `blocked` station or treating capacity as an error (R-BTN-126).
- Chose a leg's capability block as a request the runner confirms with that capability's own check, run outside the leg, over trusting the leg's report (R-BTN-126, R-BTN-121, R-BTN-76).
- Chose one `requires` per leg, stored as blocks and answered by `baton leg why`, with one primitive per kind of prerequisite (R-BTN-120, R-BTN-132).
- Chose `not_before` written to git, schedules in leg scripts and recurring work as series of child tickets; a duration Baton measures is a timer (R-BTN-89, R-BTN-167). [Decision 2 of the Baton-born tickets proposal](../proposals/baton-born-tickets.md#12-decisions) replaces the series design when [step 2](../proposals/baton-born-tickets.md#13-order-of-building) lands.
- Chose, under `cooperative`, to carry no mechanism whose only purpose is to catch a pusher going round Baton's record; under `protected` that record is a boundary (R-BTN-39, R-BTN-46, R-BTN-66).
- Chose the course file to travel with every sync over a hash with the body only on change (R-BTN-69).
- Chose owner state exported and imported, not mirrored to git, where agents could change it (R-BTN-88).
- Chose one Baton per team at a stated, load-tested envelope over sharding (R-BTN-87).
- Chose for Baton to close tickets in stores that name it, without a write to Git (R-BTN-74).
- Chose a resume record's `branches` and `prs` read by core for the history read, over serving the records whole for the CLI to prune (R-BTN-50, R-BTN-24).
- Chose to prune a purged ticket's claims, legs and activities with the ticket's retention over keeping every claim forever (R-BTN-149).
- Chose to test a live runner by one indexed range over its lease, never a read of every session (R-BTN-9, R-BTN-3).
- Chose a ticket source made of a reader and an optional, declared writer over one module mixing both directions (R-BTN-74).

**Conditions, calls, deadlines and cancellation**

- Chose to hold a post that does not descend from the head until an owner accepts it or 24 hours pass (R-BTN-11); adopting a rewritten default branch only by an administrator's forced Resync is proposed, not built ([tickets and sources](../proposals/tickets-and-sources.md)).
- Chose a course's ordinary `cancel` leg over compensation legs run in reverse path order (R-BTN-168).
- Chose retries as the built-in default handler of `error` over a retry course (R-BTN-122).
- Chose per-leg retry policies bounded by the owners' default, ceiling and floor, a backoff being a prerequisite, over per-arena policies (R-BTN-122).
- Chose a deadline enforced by a release and then a fence, a timeout being a failed attempt, over stopping a runner from Baton (R-BTN-90, R-BTN-167).
- Chose one outbox for git writes and ticket-store writes, delivered by runners, over a git credential in Baton or a courier key role (R-BTN-171).
- Chose that Baton holds no acting credential: the sync want is the one trigger, and Baton's workflow dispatch, its App key and trigger tokens go once runners poll (R-BTN-94, §12.7).
- Readings are authenticated attestations about resource instances, served to courses for advice (R-BTN-76, R-BTN-181).
- Chose two resource scopes, `service` and `account`, over `runner` and `host` scopes and an administrator's overriding reading (R-BTN-76, R-BTN-40).
- Chose one versioned policy document per arena, whose knobs presets fill, over landing modes Baton hard-codes (R-BTN-188).
- Chose guarantees as named conditions over the policy, enforced through the policy's own `floors` list (R-BTN-189).
- Chose whose attestations count, and the merge criteria, as policy over course files (R-BTN-181, R-BTN-188).
- Chose a trusted leg routed by a capability the owner admits on the grants whose host holds its credential, over a trusted-runner grant role (R-BTN-180, R-BTN-182).
- Chose to leave `refs/baton/*` outside every guarantee and to read nothing from it that a trusted leg acts on (R-BTN-180).
- Chose a `plain-git` preset, the `cooperative` values without what needs a forge, as a new `git` arena's default (R-BTN-188).
- Chose leg state in the forge's PR conversation where there is a forge and on a per-ticket side branch where there is none, with no knob (R-BTN-190).
- Chose one approver list in the policy, `approvers`, for every policy change and every trust setting (forge identities, code repositories, scope policy), over classifying each change as a tightening or a loosening, which survives for holds, bars and the owner settings outside the policy (R-BTN-188, R-BTN-186).
- Chose that Baton stops an arena whose floored guarantee breaks, over runners that refuse to claim when told so (R-BTN-189).
- Chose to keep deployment duties Baton cannot observe out of the policy and out of Baton's guarantees (§12.8).
- Chose three sources of a queued leg — the selector, Baton's own transitions and the owner — one retry policy under the owners' ceiling and floor, and two clocks on a leg with a person leg's `expires` (R-BTN-83, R-BTN-122, R-BTN-167, R-BTN-90).
- Not adopted: BPMN tokens and parallel gateways inside one ticket, BPMN as a file format or engine, and Lisp dynamic variables (R-BTN-160–R-BTN-168).

**Runners, people and surfaces**

- Chose a scheduling version that telemetry does not move, a per-runner in-memory memo of "nothing eligible" bounded by a clock deadline, indexed matching sets and one rebuildable candidate projection, over a runner-by-ticket eligibility matrix or stored dashboard copies (R-BTN-196, R-BTN-61).
- Chose sessions that report moves to their runner over sessions holding a claim credential (R-BTN-106).
- Chose one executor seam, a versioned module the runner's host picks, over a closed list of isolation modes or an arena-selected hook (R-BTN-107).
- Chose a leg's agent command as the first present of the arena's per-leg setting, the course's per-leg `agent_command`, the arena's top-level `agent_command` and the `--harness` fill (R-BTN-131).
- Chose a runner that refreshes a filling session under the same claim over losing the lease (R-BTN-123).
- Chose stopping a leg through the authenticated release path over control from a viewer's stream (R-BTN-119).
- Chose a noun-verb CLI renamed outright over aliases, in one tree whose help is generated from the registry's command table (R-BTN-127).
- Chose each leg run's output as create-only chunks in an owners' bucket or local directory, over a git transcript repository or relaying through Baton (R-BTN-128).
- Chose one action registry from which REST, the CLI, the dashboard and the MCP endpoint derive, an MCP key being a delegated key that each action's `delegated` value admits or refuses (R-BTN-129, R-BTN-130, R-BTN-186).
- Chose a leg that waits on an effect git or the forge shows over waiting on "sent" (R-BTN-116).
- Chose either an SSH key or an API key for every administrator, owner and runner, over one kind per role (R-BTN-13, R-BTN-159).
- Chose administrator keys anchored in the deployment's secret and owner and runner keys in SQLite behind a signed API, over keys in git or Cloudflare Access as identity; Access only binds an email to a key's session (R-BTN-57, R-BTN-155).
- Chose dashboard sessions for every person role — administrator, owner and member — each one key's and carrying its role, scoped to what that key still holds, one per browser tab with the browser as the security unit, the key chosen after authentication where the person holds several, over an administrator-only dashboard and over one session holding every role (R-BTN-155, R-BTN-129).
- Chose to keep a ticket's holds, cancel, attempts and backoff when it leaves the board and to restore them if its id returns (R-BTN-12).
- Chose capabilities on each arena's grant over capabilities on the key (R-BTN-58).
- Chose one machine key that may work, sync and report readings on every arena where it holds a grant, over one role per machine key (R-BTN-102, R-BTN-146).
- Chose a pulled sync as the only trigger (a webhook or Baton records a want; a runner, a cron job or a CI schedule answers it) and a sync key usable on any forge, over forge dispatch or a stored bearer secret (R-BTN-93, R-BTN-94).
- Chose forge webhooks that only trigger a sync over stations built from payloads (R-BTN-73).
- Chose a merge's `pull_request` delivery recorded as a sync want, over the forge's schedule alone (R-BTN-73).
- Chose a passive plain git server, synced by runners (R-BTN-105).
- Chose a hibernating WebSocket doorbell over server-sent events or push delivery: the heartbeat stays the one delivery and fence path (R-BTN-91).
- Chose one tenant per Baton, named by its origin, with a router for many tenants later, over a tenant id on the wire or a shared object (R-BTN-135–R-BTN-138).
- Chose loopback binding by default for the local host, TLS being the operator's (R-BTN-158).
- Chose GitLab Developer (30) as the role that can push (R-BTN-139).
- Chose `pusher` as the one word for a forge author whose words count, `trusted` being the leg property's (R-BTN-139, R-BTN-182, R-BTN-192).
- Chose scenarios, real-core property tests, fake-forge course tests and contract checks over a checked model. New concurrency protocols start with a design-time model that is never a gate (R-BTN-68).
- Chose driven, fake-clock integration scenarios in every behaviour change over unit tests alone (R-BTN-29–R-BTN-31).
- Chose capabilities matched by name, a leg requiring capability needs and a runner's host resolving its keys, tools, models and machine to the needs it declares, over a capability ontology and route choices evaluated in core (R-BTN-174, R-BTN-98).
- Chose a capacity on a capability, its seats stored when a leg starts, over seats on resource instances and a `host` resource scope (R-BTN-178, R-BTN-121).
- Chose to drop the owner settings `required_independence`, `trigger_workflows` and `report_horizon_h` and to keep those that differ between deployments (R-BTN-66).
- Chose `human-operator` as its claimant's own statement — a runner's, admitted by grants like any capability; a session claim's; or a join request's for the one claim serving it — over an administrator-only grant, and a session claim as meeting `from: executor` capabilities too, over a runner-only statement that would refuse a person every operator leg (R-BTN-121, R-BTN-58, R-BTN-372, R-BTN-374).
- Chose to skip an owner key an administrator revoked when the seed names it, over stopping the start (R-BTN-47).
- Chose the CLI's reads to return the dashboard's own queries behind the signed principal over a second read model (R-BTN-1, R-BTN-179).
- Chose one ticket, one PR, one merge for every standard course that writes work, a course needing several approvals being several tickets (R-BTN-131).
- Chose git facts to move a ticket only on legs that declare it and only by an edge from Baton's station, over git replaying positions (R-BTN-35, R-BTN-39, R-BTN-10).
- Chose every statement Baton receives about the work to be an attestation whose writer the policy admits per type, the sync being the writer `sync` (R-BTN-191).
- Chose four nouns for what crosses Baton's boundary (attestations, commands, outbox entries and replies) over one noun per direction (R-BTN-191, R-BTN-94).
- Chose, under a policy admitting no `sync` arrival, a fact reader, the merge runner reading a closed set of forge facts, over an owner's confirmation per human action (R-BTN-192).
- Chose to mask every kept variable whose name looks like a credential's, besides those the runner knows and those `mask_env` lists, over a list alone (R-BTN-144).
- Chose an administrator's confirmed fence clear over bounding `fence_deadline` (R-BTN-19).
- Chose `baton ticket request` to decide between a push and a PR by the forge's answer, on a side branch outside every `branch_pattern` (R-BTN-131, R-BTN-180).
- Chose a two-step sign-in bind, the code's row previewed before an explicit yes, over one call that binds at once (R-BTN-155).
- Chose a final retirement that ends everything scoped to the arena and never re-registers its id, over a reversible flag (R-BTN-47).
- Chose process guards in the ticket commands and checks over reviewers catching the same faults round by round (R-BTN-74, R-BTN-31).
- Chose migration and scenario numbers taken as the next free one at merge over a ledger of reservations in git (R-BTN-31, §13).
- Chose to run a trusted leg's override through the runner's executor, the deployment keeping it from the trusted runner's credential, over Baton sandboxing it (R-BTN-182, §12.8).
- Chose the dashboard as a walk down the entity tree, one entity per screen, its controls the registry actions `ui.view` places there, over standalone console screens (R-BTN-129, §11.4).
- Chose React and TypeScript with a build step, one bundle loading nothing from another origin, over a dependency-free dashboard (§12.3, §11.4).
- Chose a session as capable as its key: every action its key's role may call through the CLI is a session's too, on the same scope, but the key-only acts (opening or confirming a session, minting a bearer credential, export and import), its authority-changing acts confirmed by the key, Stop one click, over a dashboard whose screens defer some actions to the CLI (R-BTN-155, R-BTN-186, R-BTN-119).
- Chose Dibber for every write of a ticket file, Baton's CLI keeping `next` (the numbers, and a ticket's whole id as Dibber's coordinator) and the read-only `check`, over Baton's own `new`, `claim`, `set` and `done` (R-BTN-74, R-BTN-199).
- Chose a person joining the leg's own agent session, asked by an `interact` condition, over pausing or answering such requests in Baton (R-BTN-195, R-BTN-69, R-BTN-107).
- Chose a floor and a recommendation of client versions, stated on every response, over a single required version or an auto-updating CLI (R-BTN-197).
- Chose to keep a failed leg's last output, shown and never read, over keeping nothing or parsing it to choose the end (R-BTN-131, §9.4).
- Chose leg events, typed events Baton tells a running leg, over reusing conditions for the inbound direction or letting every edit end the claim (R-BTN-198, R-BTN-35, R-BTN-119).
- Chose a launcher outside Baton that ranks `launch-candidates` and starts sessions by its host's own means, over launches queued in Baton's outbox (R-BTN-201, R-BTN-45, R-BTN-98, R-BTN-107).
- Chose a runner-side queue of the host user's orders, run without a claim only while Baton is unreachable and reported through an ordinary claim on its return, over a git lock beside it or runners idle through an outage (R-BTN-202, R-BTN-193, R-BTN-72).
- Chose one selector per course, a pure function a runner runs over Baton's record, as what chooses a ticket's next leg, over the holder's `next` (but a person's leg, R-BTN-116, and the interim of §9.4) and the station function's readiness, the gates staying the only refusal (R-BTN-205).
- Chose inference needs in the course, which the runner's executor resolves to a model, with `builtin` providing every need and running `agent_command` as written, over the arena's `agent_command` as the course's choice of model (R-BTN-131, R-BTN-121, R-BTN-107).
- Chose proposal pages for unbuilt designs, the course's own pages for a shipped course's contract, and this specification for the reference runner and the CLI ([the simplification review](../../docs/review/spec-simplification-review-2026-11-19.mdx)).
- Chose a Cloudflare Access sign-in by an explicit click, bound per email to one or more keys of any person role by the deployment's secret, over a terminal-minted link for every sign-in, accepting the Access configuration as a second root of trust and the risk of an agent driving a signed-in browser (R-BTN-155, R-BTN-57).
- Chose arena members — keys an owner adds, which read one arena and answer the person legs whose `asks` labels they hold — as the dashboard's everyday users, over read-only viewers, forge read access and runner operators (R-BTN-204).
- Chose an open world: Baton detects moves made outside it and places the ticket, gating only its own state, with strictness left to the forge — each course modelling outside moves as fact legs and a reconcile leg in its own graph, found by the sync on its own key's board and applied by Baton — over Baton trying to keep tickets on the course, a separate reconciliation course, or the server inferring progress (R-BTN-203, R-BTN-39, R-BTN-69, R-BTN-35).
- Chose Baton to sign the join a person opens a leg's Spotter session with — an Ed25519 key whose public half hosts copy, minted per person and run for ten minutes — over a key held by each runner host and over one shared link per run (R-BTN-113, R-BTN-195)
- Chose that a runner whose account cannot serve a capability stops declaring it, with a reason and a probe, a leg in flight ending `released:blocked` on it, over a provider-exhausted end and a leg-level wait that refused every runner (R-BTN-76, R-BTN-72, §9.4).
- Chose one cut for what the `home` and `repository` to `arena` rename has left after the spec's words and the API's second names (R-BTN-371), across Baton and Fieldhouse, gated by the client-version floor and retiring the API's old names, over further stages with both names accepted (R-BTN-127, R-BTN-197).
- Chose to retire the host forge broker read, the forge gate reading only its own file, over a second source of a leg's forge scope (§12.9).
- Chose a person's own session as a claim holder — a session claim, from the person's CLI or over MCP with a person's MCP credential — over operator runner keys and a local MCP runner, keeping "sessions report moves to their runner" for a runner's agent sessions (R-BTN-372).
- Chose to bind `OP` only at a course's operator legs, its start leg by default, over every leg of the ticket, and to keep `OP` and `human-operator` beside session claims, over retiring them when session claims land: a session claim admits a person but keeps no runner off a ticket only a person can do (R-BTN-121).
- Chose a join request a running runner serves by naming it in its claim, meeting `human-operator` only for the requested leg's run and only where its grant admits it, advised first after expedite and opened through `leg.join`, over orders a launcher fills and over any claim of the leg meeting it; made it an owner's or administrator's human dashboard session's alone, open for an hour (R-BTN-374).
- Chose to show a ticket's assignee beside the operator work rather than filter it by assignee (R-BTN-373).
- Chose to have a lapsed session claim's next claimant continue the ticket's branch (R-BTN-25), with its answer naming the head the lapsed claim last reported so a moved head is handed to a person, over requeueing onto a fresh branch, which split a ticket's PR (R-BTN-372).
- Chose a fixed ceiling of 2 session claims a person, since R-BTN-4's limits bind runners only, over none (R-BTN-372).
- Chose no capability row for `human-operator` on a course with operator legs, where a person may meet it, over counting runners that declare it, which would block an `OP` ticket no runner states a person at (R-BTN-75).
- Chose a session claim's arrival as the holder's, carried by its move with a writer `session` of its own that a policy admits or not, over admitting `owner` and `member` writers for `std:arrival@1`, which would let a key move a ticket outside any claim, and over the `runner` writer, which no policy could tell from a person (R-BTN-372, R-BTN-181).
- Chose a brief of pointers at the claim's `snapshot_sha`, which the person's client reads, over Baton reading the leg's instructions from git (R-BTN-372).
- Chose to end a session claim in the call that delivers a release or a stop, over waiting for an acknowledgement no process sends (R-BTN-372).
- Chose to have a dependency target take its waiting tickets' expedite and rank, an inherited expedite sharing rule 2's lane after an owner's own, kept in a table of its own, and a wait reach Needs you only through the nearest ticket stuck for its own reason, over a person asked about each wait; on B-564's person leg for the dependency question, not on the retired dependency suspension (R-BTN-163, R-BTN-370).
