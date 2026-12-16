---
title: "Proposal — hardening, for when Baton runs unattended"
description: "A list, not a design: security measures the owner parked (from 2026-11-26) until Baton runs without daily intervention — each a weakness a review found in a current proposal or deployment, what it would take to close it, and why it waits."
---
# Proposal — hardening, for when Baton runs unattended

**Status:** tickets: none yet

A list, not a design. The owner, 2026-11-26: it is premature to nail
down these measures "before baton really works — runners need intervention multiple times a day
still". Each entry below is a weakness an adversarial review found in a current proposal, which
that proposal states as an accepted risk; it waits here until the measure is worth its cost. An
entry moves into its proposal, or into BATON_SPEC, when the owner takes it up.

## Personal secrets

From [R-BTN-208](../BATON_SPEC/12-security.md#sec-12-10), *Trust and recovery*.

- **Trusting the notifier key list.** Today whoever controls the list — an owner, or a compromised
  Baton — can add a key and read every secret sealed or re-encrypted after. To close it:
  - the CLI remembers the notifier keys it has sealed to and refuses an unannounced change, asking
    the person to confirm the new key by its fingerprint;
  - a notifier re-encrypts only to a list its own operator has confirmed, out of band;
  - each person is told, on their own channels, when the recipients of their secrets change.
- **Trusting a person's own keys.** Notifiers check a secret's signature against the keys Baton
  lists for the person, so a compromised Baton can forge one. To close it: notifiers pin each
  person's key on first sight and report a later change instead of trusting it.
- **Replay to a fresh notifier.** The rollback check rests on each notifier's own record of the
  highest version it has seen, which a new or re-keyed notifier lacks. To close it: notifiers carry
  their records across rotation, and a deleted secret leaves a tombstone the person signs.
- **Padding.** A sealed secret's size is visible; age does not pad. To close it: pad each value to
  a fixed size before sealing.

## People and sessions

From [R-BTN-206](../BATON_SPEC/11-people.md#sec-11-5) and
[ticket ownership](ticket-ownership.md), *Session claims*.

- **A fence for MCP session claims.** A lapsed MCP session claim is not stopped from pushing: the
  leg is requeued on the same branch, and the next claimant, told the head the lapsed claim last
  reported, raises `error.needs-person` when the branch moved (R-BTN-372) — but the old session
  still holds the person's forge credential and can push to the branch, or merge its own PR, which
  the sync finds only where R-BTN-203's table does. To close it: a Claude Code hook, shipped with Baton, that checks the
  claim before every `git push`, as the `pre-push` hook does for runners.
- **A runner on a person's machine.** A runner's legs under the default executor can use its
  `ssh-agent` (R-BTN-107); on a machine where a person's own keys live, that is the person's
  human-driven key. To close it: such a runner runs its legs in an executor that does not expose
  the person's agent or key files.
- **A roster post the sync forges.** The sync's word decides who is a person: a sync key, a
  compromised sync host or a CI identity reached through a pushed workflow can post a roster that
  adds an outsider, who then signs in with the forge and acts human-driven — starts, creates and
  claims at once, session claims. The roster change is recorded as an event naming its poster
  (R-BTN-66), which detects it and does not stop it. To close it: an account a roster adds acts
  only once an owner confirms it on Needs you.
- **A first key attached from a forge session.** Someone holding a keyless person's forge account
  can attach a key of their own, which outlives the account's recovery; the attach is announced on
  the person's channels and listed on their page. To close it: a first key attached from a forge
  session may be revoked from a later forge session until a session that key opened confirms it.
- **Governance acts by key signature only.** A proof level that admits a request signed with a key
  but not a bearer or OAuth token, which a policy may require for its `approvers` acts, so an
  injected instruction holding a person's MCP credential cannot add owners, mint keys or list
  notifiers.
- **Proof beyond a token.** Over MCP a human-driven act carries a token's proof: whose credential,
  never that the person was present. To raise it: MCP requests signed per act by the person's SSH
  key through `ssh-agent`, so a hardware key's touch reaches MCP as it reaches the CLI.

## Joining a leg's session

From [leg sessions over ACP](leg-sessions-acp.md), §3.3 (one leg agent process per sandbox and the
children it delegates to, several people attached to them through a multiplexer).

- **Whoever may join may steer.** Joining is planned for anyone with access to the arena, through
  the run's session link (R-BTN-113) from the dashboard or the CLI, and a joined session takes
  prompts from everyone in it. Watching is reading. But a prompt directs an agent that acts with the
  runner's grant, which can push, open PRs and post the leg's result, so every reader could steer
  work their own role does not let them do. The agent stays the actor (human-intent §1, *An agent
  leg a person joins stays agent-driven*), so Baton's record names the runner, not the person who
  steered it. The owner, 2026-11-28: the two should be split eventually, and are deferred. To close
  it:
  - **view**: any reader of the arena may join and follow the session;
  - **prompt**: owners, and members holding the leg's `asks` label (R-BTN-204), the people who may
    already answer a person leg, may also send prompts, cancel a turn and answer the agent's
    permission requests; whether review legs (R-BTN-183) that are not autonomous may be steered at
    all is decided with it, an autonomous leg being view only already (the owner, 2026-11-28;
    [leg sessions over ACP](leg-sessions-acp.md), part 2);
  - on a runner whose model account is a person's subscription, **prompt** is that person's
    alone: a prompt spends the account, and FIELDHOUSE_SPEC R-FH-23 lets a person's account
    serve only that person's runners, so anyone else steering it would be sharing it. The owner,
    2026-11-28: the direction is right, and its enforcement is deferred with the split. It needs
    Baton to know each runner's credential owner, which runners do not declare yet;
  - the per-person join Baton mints ([leg sessions over ACP](leg-sessions-acp.md), part 5) also
    names one of the two modes, and the multiplexer refuses steering messages from a view-only
    join.

## Interventions

From [intervention sessions](intervention-sessions.md), *Who drives*.

- **A human-driven intervention acts with everything the person's role admits.** An injected
  instruction in the session acts with it too. To narrow it: per-action opt-in for the acts a
  human-driven intervention may take directly, the rest confirmed on Baton's page.

## Alert policy

From the [issues proposal](issues.md), *Changes to the policy* (its §7.5). Added by the owner,
2026-12-05: "Add this as an item to the security hardening proposals document but don't build
anything yet".

- **Anyone who can push can narrow the alert policy.** That includes a leg that can push
  (`docs/security-model.mdx`, reach 3). A narrowing removes a channel, raises a threshold,
  lengthens an escalation, or binds issues to a course that does not notify. It can be made in an
  alert course, the binding or a grouping rule, and today it is only announced. To close it:
  - a repository-policy knob (R-BTN-188), `alert_narrowing: any | human`, defaulting to `human`;
  - at the sync, a narrowing whose commit R-BTN-194 does not record as landed by a human
    (`human: true`) leaves the previous effective policy in force, puts an item on Needs you, and is
    announced as held;
  - it amends R-BTN-194's "provenance is information, never a gate", as the issues proposal already
    does for an edit to an issue ticket's file (its §5.4), and needs a `forge_identities` entry
    of class `human` in the policy.

  The alternatives were the forge's own protection on `.baton/` (code owners, branch rules),
  which Baton cannot see or check, and announcing only, which is today's rule.

## The forge gate's shared quota

From Fieldhouse's forge gate (`FIELDHOUSE_SPEC` §6, R-FH-92's budgets), which
holds the one forge identity's credential for every runner and leg on its host.

- **One grant can spend the identity's whole forge quota.** The gate's budgets are per grant:
  300 requests a minute by default, and each forwarded request is one request of the forge's.
  GitHub's quota is per user, 5,000 requests an hour, shared by every host's gate and by the
  owner's sessions on the one identity, so one grant at its budget spends it in about 17
  minutes. Every grant's push and every gate's own reads of a default branch are then refused
  (R-FH-97), on every host. To close it:
  - the gate reads `X-RateLimit-Remaining` on each answer and keeps a configured reserve for its
    own decision reads, refusing forwarded requests, with a rule naming the rate, once the
    remainder falls below it;
  - a lower per-grant default.
- **No cap on one sandbox's open connections.** A sandbox can hold many idle connections to the
  gate's port. To close it: a per-token and per-address connection cap.

The owner parked both on 2026-12-05, when the gate's wiring was planned: "Add concern to
hardening proposals, do not address now".

## Landing the tested candidate

From [R-BTN-131](../BATON_SPEC/05-courses.md#sec-5-8), `create-pr`'s test gate (B-427). The
owner's decision of 2026-12-09, confirmed on 2026-12-13: the merge leg lands a home PR by pushing
the recorded tested tree in a merge commit that fast-forwards the default branch, never
rewriting its history. The explicit base lease rejects the write if the default branch moved
since the test. Added by the owner, 2026-12-14,
answering a fix leg's question on whether the write must also pin the PR branch: "I don't think
this is currently a serious threat for Fieldhouse and baton shouldn't prescribe this sort of
security because it sits outside the orchestrated responsibility. Let's edit to the hardening
proposals document we do not need to implement the straight check. We can assume that the PR was
not maliciously modified post CI."

- **The landing pins the landed commit, not the PR branch.** The push names the tested base (the
  branch it fast-forwards) and the tested head (a parent of the commit it lands), but nothing at
  the write checks that the PR branch still points at that head. A push to the PR branch after
  the gate's last read is not refused by the landing: what lands is the tested commit, which may
  no longer be what the PR's branch holds. Baton assumes the PR was not maliciously modified
  after CI. To close it:
  - one atomic push (`git push --atomic`) that fast-forwards the default branch and leases the PR
    branch at the tested head, so either ref having moved refuses both;
  - or a forge-side merge queue whose required check runs on the exact candidate it lands.
