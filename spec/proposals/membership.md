---
title: "Proposal — membership: groups the forge owns, posted as facts"
description: "A design, not built: who is in which group is the forge's — or another identity provider's — and reaches Baton as an attested fact the sync posts, std:membership@1, with the roster's freshness rule. Core sees only named sets of identity ids; a per-forge adapter outside core flattens teams, groups or a file in the config repository into them. Groups decide who is told, never who may act. Written from the owner's human-attention design session, 2026-12-09 to 2026-12-12."
---

# Proposal — membership: groups the forge owns, posted as facts

**Status:** unscheduled — a design for the owner's decision. Nothing here changes a rule yet;
every rule it would change is in [Amends](#amends). It extends the roster of
[people §5](people-and-dashboard.md#5-people-identities-and-the-roster) and serves
[notification routing](notification-routing.md). The whole workflow is in
[the human-attention plan](../../docs/plans/human-attention.mdx).

## The tension

The owner, in the human-attention design session: "Baton's design … should be mostly independent of
each particular forge's capabilities, yet it should rely on the forge as a source of truth when it
owns information, user groups being a prime example." And: "If we are using the forge identity to
define notification policies and differentiate users who can access an arena, then it makes sense
for the forge to be the identity provider during login to the dashboard as well."

Baton already settles this tension for every other fact the forge owns. §3: "Core reads no forge:
the forge only selects which adapters an arena may use … Every adapter is optional; a bare
repository reachable over SSH is enough." Values #8: Baton runs without GitHub. The pattern:

| Fact | Native at the forge | Normalised as | Rule |
|---|---|---|---|
| PR state, reviews, checks | PRs, merge requests | one set of PR facts | [R-BTN-96](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4) |
| who may push | collaborator permission, `access_level ≥ 30`, … | `pusher` on each fact | [R-BTN-139](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4) |
| the roster (proposed) | repository writers, organisation members | `std:roster@1`, posted by the sync | people §5 |

An adapter outside core translates; someone with the right credential posts; core reasons only
about the normalised fact. Groups are the fourth.

## The proposal

### 1. The fact

`std:membership@1`, an attestation ([R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8)): `{source, groups: {<name>: ["<host>:<id>", …]}}`,
each identity a forge account by its immutable id (as [R-BTN-138](../BATON_SPEC/03-repositories-and-forges.md#sec-3-1) names repositories), never a
handle: a renamed account frees its handle for someone else, and a list of handles would then tell
a stranger.

- **Writers:** the arena's sync key or CI identity alone, never a runner's key, as for
  `std:roster@1`. An identity provider that is not the forge posts with a `service:` key the policy
  admits, as people §5 already allows for plain git.
- **Fresh, or the fallback.** The latest membership counts for 24 hours. An older one raises
  `baton.membership-stale` on the arena, and routing uses the arena's default recipients
  ([notification routing](notification-routing.md), its D3).
- **History.** Each change is an event in the arena's history naming the credential that posted it
  and the identities each group gained or lost.

### 2. The mapping, in the arena's config repository

One file maps neutral group names to sources: for example `oncall: {source: forge-team, team:
oncall}`, `owners: {source: role}`, `contractors: {source: file, members: [...]}`. It is the only
forge-specific text in an arena. Goal files and every other reference name the neutral group
(`notify: [oncall]`), so moving to another forge changes the mapping, not the goals. Changing the
mapping is a reviewed change to the config repository, like any setting the owners keep in git.

### 3. One adapter per forge, outside core

| | Native groups | Read with | Fallback |
|---|---|---|---|
| GitHub | organisation teams, nested teams flattened; only for organisation-owned repositories | the sync's token, with the organisation permission *Members: read* | collaborators, or `file` |
| GitLab | groups and subgroups, members with access levels | the sync's token, `read_api` | `file` |
| Gitea | organisation teams | the sync's token | `file` |
| plain `git` | none | — | `file`: members listed in the config repository, a reviewed commit the authority |

A forge without a feature falls back to `file`; core depends on no forge's extra capability.
Okta, Google Workspace or another identity provider would be one more adapter, posting with its
`service:` key.

### 4. The roster is a group

`roster` becomes a well-known group: `std:roster@1` folds into `std:membership@1`, and
`roster.source` ([R-BTN-66](../BATON_SPEC/01-what-baton-is.md#sec-1)) becomes the mapping's entry for `roster`. One mechanism where the design
had two (D2).

### 5. Groups decide who is told, never who may act

A group narrows who a notification goes to. It grants nothing: roles stay on keys, as people §5
has it ("a person is for accountability and notification, never authority"). That keeps the trust a
membership fact needs low — a wrong or forged one costs a stray or missed notification, never an
unauthorised reply — which is what lets each forge's API, with its nested teams, pending
invitations and outside collaborators, be the source of truth. Whether a team's people may reply
is [notification routing](notification-routing.md)'s D1, decided in the arena's policy, not here.

## Credentials

The adapter's credential is the adapter's concern; core sees only the posted fact.

- **GitHub, today.** The sync reads with a fine-grained personal access token,
  `BATON_GITHUB_READ_TOKEN` in `baton-sync.yml`, holding repository permissions only. A fine-grained
  token whose resource owner is the organisation can also hold the organisation permission
  *Members: read*, which lists teams and their members (GitHub's permission table for fine-grained
  tokens; not yet tried with a real token). A second token holding only that permission keeps the
  existing one narrow: the workflow's comment accepts the read token as a secret any branch's
  workflow can read because it is read-only and narrow. Creating it and adding the secret are the
  owner's (a `.github/` and secrets change).
  - The token sees what its user sees: visible teams to any organisation member, secret teams only
    to organisation owners and their own members.
  - Fine-grained tokens expire (a year at most unless the organisation allows longer) and may need
    the organisation's approval.
- **GitHub, later.** Baton's GitHub App, with *Members: read*: an installation token belongs to no
  person, does not expire and sees every team. The switch changes the sync's configuration only.
- **An OAuth app is for sign-in, not for membership.** The owner offered to move from
  personal access tokens to a GitHub OAuth app if tokens could not read membership. They can. An
  OAuth app is still needed for a different purpose: a person signing in with the forge, which
  verifies that a forge account is theirs and links it to their person (people §5). Its token carries
  the signing-in user's visibility, so it would read membership no better than a token.

## Silent failures and the tests that catch them

| Failure | Test |
|---|---|
| A runner posts membership | scenario: `std:membership@1` from a runner key is refused |
| A renamed account's old handle receives notifications | unit: identities are immutable ids; the adapter resolves handles at read time |
| Stale membership routes to nobody | scenario: after 24 hours, `baton.membership-stale` and the arena default |
| A group grants an act | scenario: a member of every group, holding no key, is refused every command a key gates |
| An adapter's partial read is posted | adapter test: an unreadable team fails the post, as [R-BTN-96](../BATON_SPEC/03-repositories-and-forges.md#sec-3-4) fails a partial reading |

## Amends

- People §5: the roster as the group `roster`; `std:roster@1` folded into `std:membership@1`.
- [R-BTN-66](../BATON_SPEC/01-what-baton-is.md#sec-1): `roster.source` becomes the mapping's entry; the mapping file.
- [R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8) and [R-BTN-110](../BATON_SPEC/05-courses.md#sec-5-5): the schema and its writers.
- §3's forge-adapter table: a row for the membership read.
- [R-BTN-160](../BATON_SPEC/07-conditions.md#sec-7-1): `baton.membership-stale`.
- The vocabulary: *group*, *membership*.

## Decisions for the owner

- **D1 — groups as attested facts:** adapters outside core, neutral names in goal files, one
  mapping per arena? Recommended: yes.
- **D2 — fold the roster into groups**, as the well-known group `roster`? Recommended: yes.
- **D3 — GitHub's credential:** a second fine-grained token with *Members: read* now, the GitHub App
  later? Recommended: yes; the token and the secret are the owner's to create.
