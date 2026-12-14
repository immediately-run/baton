---
title: "Proposal — who is told, and how urgently: notification routing from goals and expedite"
description: "A design, not built: Baton decides, from facts only owners control, whether a parked leg's question is sent at once or in the next packet — at once when its ticket is in an active goal's open work or expedited — and to whom: a goal's groups, else the arena's owners. Each person decides when their packet comes; the deployment's notifier decides how to reach them. Written from the owner's human-attention design session, 2026-12-09 to 2026-12-12."
---

# Proposal — who is told, and how urgently: notification routing from goals and expedite

**Status:** unscheduled, tickets: none yet — a design for the owner's decision. Nothing here changes a rule yet;
every rule it would change is in [Amends](#amends). The whole workflow is in
[the human-attention plan](../../docs/plans/human-attention.mdx).

It reverses decisions 10 and 11 of [personal secrets](personal-secrets.md) (2026-11-26: Baton keeps
no groups and fans nothing out; an entry with no assignee notifies nobody) and widens decision 5 of
[ticket ownership](ticket-ownership.md) (recipients come from the assignee). It needs goals
([B-122](../../tickets/B-122.mdx), designed, not built), people ([people §5](people-and-dashboard.md#5-people-identities-and-the-roster)),
[membership](membership.md) and a notifier.

## The goal

The owner, in the human-attention design session (2026-12-09 to 2026-12-12):

- "A fundamental piece of the whole pausing and notification mechanism has to be the decision
  whether or not an individual input request from a leg should be delivered immediately or as
  part of a decision packet. Another question is the timing of the decision packet."
- "Notification preferences, the channels used, and the groups of users to be notified will be
  something that each Baton instance will most likely customize. So we need an approach that is
  very flexible."
- "Any leg belonging to a ticket which is required to complete a goal that is currently active
  should result in an immediate notification. The notification may be ignored — for example, if
  the operator is sleeping and their phone is turned off — but Baton should at least try to notify.
  The same goes for individual tickets which are escalated, even if they are not part of a goal."
  And: "Escalate is really expedite."
- "The goal as an entity is a natural candidate for owning the group of users to be notified,
  potentially allowing complex escalation chains should that be necessary in the future. For
  escalated tickets outside of any goal, all users in the arena may be notified." On the default
  for those, the owner chose the arena's owners.
- "Right now, we can treat all goals as if they were on the same level."

## Four settings, each with one owner

| Setting | Owned by | Lives in | Changed by |
|---|---|---|---|
| **What is urgent** | the arena | goal files; expedite | owners: a reviewed PR, or an override ([R-BTN-12](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-8)) |
| **Who is told**, and escalation stages | the goal; the arena as default | the goal's `notify`; the arena's default | owners, in a reviewed PR |
| **When a person's packet comes**, quiet hours | each person | the notifier's [extension settings](extension-settings.md), with an instance default | that person, self-serve |
| **How a person is reached** | the deployment | the notifier's code and credentials; the person's channels | the operator; the person |

**The seam: Baton decides who is told and how urgently; the deployment decides how and when to
reach them.** Baton computes the first two for every Needs-you entry, from posted state, as a pure
function, the way B-122 orders goal work: they need what only Baton knows (goals' open work,
expedite, who may answer, whether a question is still open). The rest is delivery, which is never
core's ([R-BTN-116](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-4), [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3); architecture, *One outbound path for effects*). A deployment that
wants other channels or timing replaces its notifier, not Baton's rules.

## Urgency

- **An entry is urgent** when its ticket is in the open work of an active goal — the goal's `needs`
  and every open ticket they depend on, directly or through a chain (B-122) — or is expedited,
  by its own expedite or one it inherits from a ticket waiting on it ([R-BTN-12](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-8), [R-BTN-370](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6)). Both
  halves look down the dependency chain: a question on the ticket that blocks a goal is the one
  that most needs a person.
- **Nothing a leg writes makes an entry urgent.** Severity ([R-BTN-125](../BATON_SPEC/07-conditions.md#sec-7-1)) stays data for the order of
  the list and routes nothing; a question's text routes nothing. Otherwise a misbehaving or
  compromised leg could wake people at will.
- **An `EXPEDITE` tag is ticket text**, which anyone who can push writes, a compromised runner
  included. For urgency, the owner's override always counts; the tag counts only where ticket
  changes need the owner's approval (`paths.tickets: approval`, [R-BTN-188](../BATON_SPEC/12-security.md#sec-12-8)).
- **Every active goal counts the same.** B-122's `priority` keeps ordering runners' work and plays
  no part in notification.
- **Re-evaluated when the facts change.** An entry that becomes urgent (a goal set active, a ticket
  expedited) is due at once from that moment; one that stops being urgent waits for its packet.
- **Urgency never holds resources.** Every waiting leg parks ([park and reply](park-and-reply.md)).
  An urgent one waits a few minutes before parking, so a quick reply needs no rehydration (the
  owner); its question is due from when it is asked, not from the park, so the message goes out
  during that grace ([park and reply](park-and-reply.md) §1).

## Recipients

- **A goal names who is told:** `notify`, a list of **stages**, each `{refs, after_s?}`, where a ref
  names a group of [membership](membership.md) (`oncall`, `owners`). The first version implements
  only the first stage; the shape is a list so that escalation chains (tell the owners when nobody
  in `oncall` has answered in two hours) add no new format.
- **The arena's default** is used for an expedited ticket outside any goal, and for a goal that
  names no one: `owners` unless the arena sets another (the owner).
- **An ordinary question outside every goal** — not expedited, in no active goal's open work —
  goes, in packets, to its ticket's assignee where it has one (ticket ownership decision 5), else
  to the arena's default. So every entry has a route: the goals' first stages, else the assignee,
  else the default.
- **A ticket in several goals** goes to the union of their first stages, and to its assignee
  (ticket ownership decision 5).
- **Only people who may answer are told.** Telling someone who cannot reply is noise. Who may answer
  is the leg's `asks` and the policy's writers ([R-BTN-181](../BATON_SPEC/12-security.md#sec-12-8), B-544), not membership: a group only
  narrows who is told. Which people that leaves for a team of people with no Baton key is the
  plan's most important open decision (D1 below).
- **Nobody left.** When filtering by who may answer leaves no one, the entry goes to the arena's
  owners who may answer it. If that is no one either — no owner has a person, or none may answer
  this question — the entry is **unrouted**: listed first in Needs you, raising
  `baton.notify-unrouted` on the arena, and never silently dropped. Falling back changes who is
  told, never who may answer.
- **The first reply closes the entry for everyone;** an entry is re-read when a packet is built, so
  nobody is asked about something already answered.
- **Stale membership** (a group older than 24 hours, [membership](membership.md)): the entry goes to
  the arena's owners rather than to nobody (D3). This is delivery only: where a group also admits
  reply writers (D1 (a)), a stale or unread group admits nobody until it is read again, and the
  owners' fallback does not stand in for that check.

## Packets

- **Each recipient has their own packet**, on their own schedule from their settings: a time of
  day, and optionally "when n are waiting". The instance sets the default. Timing is the person's
  because the attention it spends is theirs.
- **Quiet hours apply to packets only.** An urgent entry is always sent; the person's phone decides
  whether it rings.
- **An urgent entry ignored is in the next packet too**, marked as already sent.
- **Both open the sitting** ([the sitting](decision-sitting.md)): a packet at its start, an urgent
  message at its own entry. However the person was told, answering is the same.
- **A packet carries ids and counts, never a leg's text** (R-FH-81's fixed text): how many wait, how
  many are urgent, up to ten ticket ids.

## The notifier's contract

What [personal secrets](personal-secrets.md#delivering) specifies stays, with routing added:

- **The due read**, `GET /v1/needs-you?due=1`, answers each open entry with its `urgency`
  (`immediate` | `packet`), its resolved recipients (people, each with their verified channels and
  their settings) and, for each recipient, whether it has been attested told.
- **The notifier sends** immediate entries at once and packet entries at each recipient's packet
  time, and attests `std:notified@1` (`{entry, told, unreachable}`) as before.
- **A silent notifier** raises `baton.notifier-silent` after 15 minutes, as before. Baton tried:
  the attestation is the record that it did.

## Silent failures and the tests that catch them

| Failure | Test |
|---|---|
| A leg's severity or text makes an entry urgent | unit: urgency is a function of goals, expedite and the dependency graph only |
| A question on a dependency of a goal ticket waits for the packet | scenario: open work includes `depends_on` chains; inherited expedite counts |
| A runner's `EXPEDITE` tag wakes people | scenario: the tag counts only under `paths.tickets: approval` |
| Someone who cannot answer is told | unit: recipients are filtered by who may answer |
| An unassigned question outside every goal reaches nobody | scenario: the due read gives it `urgency: packet` and the arena's default (the owners) as recipients; with an assignee who may answer, the assignee |
| Filtering leaves nobody, and the entry waits unseen | scenario: recipients fall back to owners who may answer; with none, `baton.notify-unrouted` and the entry first in Needs you |
| An answered question is sent in a later packet | scenario: the due read drops a closed entry |
| Stale membership tells nobody | scenario: recipients fall back to the arena default |
| A goal set active leaves its open questions in packets | scenario: re-evaluation makes them due |

Scenario ids come from the scan when the tickets are written ([R-BTN-31](../BATON_SPEC/15-verification.md#sec-15)).

## Amends

- B-122: the goal file gains `notify`; its read adds each goal's recipients.
- [R-BTN-163](../BATON_SPEC/07-conditions.md#sec-7-3): a Needs-you entry carries `urgency` and its recipients; the due read.
- [R-BTN-12](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-8) and [R-BTN-370](../BATON_SPEC/06-prerequisites-blocks-advice.md#sec-6-6): expedite's part in urgency.
- [R-BTN-66](../BATON_SPEC/01-what-baton-is.md#sec-1) or the arena's settings: the default `notify`.
- [R-BTN-160](../BATON_SPEC/07-conditions.md#sec-7-1): `baton.notify-unrouted`.
- Personal secrets: *Delivering* (recipients from routing, not only the assignee), decisions 10
  and 11 reversed, *Preferences* moved to the notifier's [extension settings](extension-settings.md).
- Ticket ownership decision 5 (recipients are the assignee and the goals' groups).
- The vocabulary: *urgency*, *packet*.

## Decisions for the owner

- **D1 — may a team's people answer?** Under "groups only narrow who is told", a person on the
  roster with no Baton key answers only on tickets they started or are assigned
  ([people §5](people-and-dashboard.md#5-people-identities-and-the-roster), the roster's row), so a
  group of such people is told nothing. Either (a) the arena's policy admits the roster, or a named
  group, as a writer of replies on some courses, giving forge membership a bounded piece of
  authority (recommended: replies are human-driven but never `[human]`-proven, so gated acts stay
  with keys); (b) each answerer gets a member key with `asks` labels, an owner's act per person; or
  (c) only key holders are told. Under (a), membership that admits writers fails closed: a stale
  or unread group, or a stale roster, admits no one ([membership](membership.md) §5).
- **D2 — reverse personal-secrets decisions 10 and 11** so that goals own their recipients and
  Baton fans an entry out per person, while holding no membership of its own? Recommended: yes.
- **D3 — stale membership, for delivery:** fall back to the arena's owners (recommended), or hold
  until fresh. Permission never falls back.
