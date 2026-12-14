---
title: "Proposal — extension settings: a deployment's per-person settings, drawn by Baton, read by the extension"
description: "A design, not built: a deployment registers an extension — a key and a JSON Schema for each person's settings — and Baton draws the form, stores each person's values opaque and validated, and lets only that person and the extension's key read them; a sealed field is encrypted to the extension's key on the person's machine. The notifier's channels, packet time and quiet hours are its first use, so core never learns the word ntfy. Written from the owner's human-attention design session, 2026-12-09 to 2026-12-12."
---

# Proposal — extension settings: a deployment's per-person settings, drawn by Baton, read by the extension

**Status:** unscheduled, tickets: none yet — a design for the owner's decision. Nothing here changes a rule yet;
every rule it would change is in [Amends](#amends). It generalises the channels, preferences and
sealing of [personal secrets](personal-secrets.md), and serves
[notification routing](notification-routing.md). The whole workflow is in
[the human-attention plan](../../docs/plans/human-attention.mdx).

## The problem

The owner, in the human-attention design session:

- "Up to this point, Fieldhouse contains Baton as a complete software factory, but Baton has been
  the only interface towards operators. Fieldhouse either extended and customized Baton as
  necessary, or included components with no direct interface, such as the inference and git-forge
  proxies. With the arrival of per-user notification channels and team notification and escalation
  policies, I feel like we need to decide whether this should be part of Baton core, or Fieldhouse
  gets a dashboard where these can be set, or Baton can be extended by Fieldhouse to have a
  mechanism for adding such an interface — by Fieldhouse, but absent from Baton core for simpler
  setups. This last option is the one I'm most excited about, but it may be more complex than what
  is truly necessary."
- "I don't see how we would implement a self-serve workflow where a member of a team in Fieldhouse
  with access to an arena can modify their own notification channels. Everything in the runner is
  designed to be accessed through runner administrators only, except for the leg sandboxes, which
  can be joined via ACP Spotter."

Only one group of settings needs an interface at all:

| Setting | Edited by | Where it lives | Needs a screen |
|---|---|---|---|
| what is urgent; who is told; escalation stages | owners | git (goals, the group mapping); expedite in Baton | no: reviewed PRs and an existing override |
| group membership | the forge | `std:membership@1` ([membership](membership.md)) | no |
| **a person's channels, sealed secrets, packet time, quiet hours** | **that person** | personal secrets: in Baton | **yes** |
| channel credentials (a Slack bot token, SMTP, an ntfy account) | the operator | the notifier's host | no |

## The options

1. **In Baton core**, as personal secrets has it. One interface; but core learns delivery's words
   (channel kinds, verification codes, quiet hours), and each new channel is a Baton release.
2. **A Fieldhouse dashboard.** Baton stays small; but operators get two interfaces, Fieldhouse
   needs its own way to know who a person is (Tailscale's identity on the tailnet, which not every
   adopter's people are on) and a second link to Baton's people, and Needs you can no longer show
   who will be told beside who was told.
3. **Baton is extended by the deployment.**
   - **3a, code plugins in the dashboard:** rejected. It breaks values #4 (Baton runs no repository
     code, [R-BTN-98](../BATON_SPEC/01-what-baton-is.md#sec-1)) and the dashboard's text-only rendering (§12.3), and a plugin would run inside a
     session that may hold an owner's role.
   - **3b, declarative settings (this proposal):** the deployment declares, Baton draws and stores,
     and the extension reads. It extends patterns Baton already has: schemas Baton stores and
     returns, validated against a named schema, never reading them (§1, [R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1)); declarative
     views drawn with no shipped code (`x-baton-view`, [R-BTN-112](../BATON_SPEC/05-courses.md#sec-5-5)); components that post readings
     Baton displays (decision 91:89). Values #11: what a part of the stack needs lands as a general
     mechanism any of them could use.

## The design

### Registering an extension

An administrator registers an extension for the tenant, or for an arena: its id, its key (the key
it reads with, as a notifier key is today), its age public key or keys (what sealed fields are
encrypted to; several at once, so a key can rotate without an outage, as personal secrets'
decisions 1 and 4 have it), and a JSON Schema for each person's settings. The schema uses a small
subset of JSON Schema, with form hints:

| Hint | A person enters | Stored |
|---|---|---|
| `text`, `enum`, `boolean`, `time` (time of day), `list` of these | a value | as entered, validated |
| `sealed` | a secret, encrypted on their machine | the ciphertext only; nobody reads it back, not the person |
| `status` | nothing: the extension writes it | as written by the extension's key, for one revision of the field it describes |

### A person's values

- **Self-serve.** A person writes only their own values, through the CLI (`baton settings set
  <extension>.<field> <value>`) or the dashboard's form, which Baton draws from the schema as text
  (§12.3) and validates before any write (`src/core/validate.ts`).
- **Who reads.** The person reads their own values but sealed ones; the extension's key reads every
  person's; nobody else, an owner or administrator included, reads them. Baton stores them as opaque
  blobs, size-capped, and never interprets them ([R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1)).
- **Every write is a new revision.** Baton gives each write of a person's field a revision,
  increasing per person and extension, and serves each value with it. Replacing a destination —
  Slack id A with B, one ntfy topic with another — is a new revision, whatever the values.
- **The extension writes back** only its `status` fields ("verified", "unreachable since …"), and
  each status names the revision of the field it describes (`for_rev`). Baton serves a status as
  current only while that field's revision is still the one it names; a status written for an older
  revision is refused `conflict`. Baton compares revisions, which are its own, and nothing else: it
  never reads a value to decide a status.
- **The extension acts only on a matching revision.** The notifier sends to a destination only when
  that destination's current status is `verified` for its current revision. A verification for A
  therefore never authorises delivery to B, whether it was written before B replaced A or arrived
  late, after.
- **A schema change** keeps stored values; a value the new schema refuses is shown to its person as
  needing attention, and the extension reads it as absent.
- **Who is a person** is people §5's: a key holder, or a roster member signed in with the forge. A
  team member with no Baton key reaches their settings by signing in with GitHub, which is the
  owner's direction (the forge as the identity provider for the dashboard too).

### Sealing

A sealed field is encrypted on the person's machine to the extension's age keys and signed with the
person's SSH key, as personal secrets' decisions 1 to 3 have it: the extension checks the signature,
so a compromised Baton cannot swap one person's channel for an attacker's. The CLI seals first
(personal secrets' decision 8). The dashboard can seal in the browser with age's JavaScript
implementation, but there is no SSH key there, so the extension would accept Baton's record of who
stored the value: a weaker check, and a decision (D3).

## The notifier as the first extension

The person never talks to the notifier. Baton is where the two meet: the person writes to Baton,
which they can reach, and the notifier reads Baton, as it already polls Needs you. Both connections
are outbound from the deployment, so the runner hosts stay reachable by their administrators only.

Channels come in three kinds:

| Kind | Examples | The person supplies | Stored in Baton | Sent with |
|---|---|---|---|---|
| **Identifier** | Slack member id, email address, Matrix id | the identifier | as text | the deployment's credential |
| **Bearer** | ntfy topic, webhook URL | the secret | sealed to the notifier's key | the secret itself |
| **Delegated** | a per-person OAuth token | an OAuth consent | — | — |

### Adding an ntfy topic

1. `baton notify add ntfy` (a thin wrapper over the notifier extension's fields) generates a long
   random topic locally and prints it; the person subscribes to it in the ntfy app. A topic the
   person already uses also works.
2. The CLI seals `{server, topic}` to the notifier's age keys and signs it. Baton stores the
   ciphertext.
3. On its next poll the notifier finds a channel with no `verified` status for its revision,
   decrypts it, checks the signature and publishes an eight-character code to the topic. It keeps
   an HMAC of the code, under a key only it holds, in the channel's status for that revision
   (`pending`). The person enters the code (`baton notify verify ntfy <code>` or the form), which is
   one more field of theirs. On its next poll the notifier compares it with the HMAC for the
   channel's current revision and, if it matches, writes `verified` for that revision; five wrong
   codes void the code. The comparison is the notifier's, so no channel's rules enter core.
4. **Removing** deletes the value; the notifier reads channels fresh on every send and stops within
   a minute. A topic is a bearer secret: removing it does not stop anyone else who knows it from
   reading it, so a leaked topic is replaced with a new random one.

### Adding Slack

1. **Once, the operator** installs the deployment's Slack app in the workspace. The bot token lives
   on the notifier's host. This is the only OAuth flow, and an administrator does it.
2. **Each person** enters their Slack member id (`U0123…`), as text: it is not a secret. The
   notifier sends a code by direct message with the bot token; the person enters it; the notifier
   compares it and writes `verified` for that id's revision, as for ntfy. Verification stops a person registering someone else's id, which would send that
   person notifications they never asked for.
3. **Removing** deletes the id. A person who leaves the workspace is attested `unreachable` by the
   notifier, which Needs you shows.

This is the pattern personal secrets cites from Knock: a person's channel data is an identifier,
sent with the team's own credential.

### Delegated channels: not now

Per-person OAuth is needed only when the deployment must act *as* the person — posting in Slack
under their name, not messaging them — which personal secrets already leaves out ("secrets used to
act as the person"). If it is ever needed, one fact makes it possible without opening the runner
hosts to people: an identity provider never calls an OAuth redirect address, the person's browser
does, so the callback can sit on the notifier's host on the tailnet for a person whose device is on
it, and the code exchange is an outbound call. People off the tailnet, and Baton telling the
extension who started the flow (a short-lived signed assertion, which would make Baton a small
identity provider for extensions), would be designs of their own.

## In stages

1. **The registry and the per-person store, CLI first.** Fieldhouse's notifier reads from it. No
   dashboard work.
2. **The dashboard's generic form** — the bulk of the work; the CLI serves until it lands.
3. **Sealed fields** sealed by the CLI; browser sealing only on D3.

The coordination facts [notification routing](notification-routing.md) needs do not wait on any of
these.

## Silent failures and the tests that catch them

| Failure | Test |
|---|---|
| An owner or another extension reads a person's values | scenario: every read but the person's and the extension key's is refused |
| A person writes another person's values | scenario: refused `forbidden` |
| A sealed value is readable back | scenario: the read returns its metadata only |
| A value the schema refuses is stored | unit: validated before any write |
| The form renders a value as markup | dashboard test: values reach the page as text nodes |
| A swapped ciphertext is accepted | notifier test: the signature names the person the value is stored for |
| A verified status carries over to a replaced destination | scenario: verify Slack id A at revision 3, write B (revision 4): no status is current for B, and the notifier sends nothing to B until it writes `verified` for revision 4 |
| A late verification for an old destination authorises the new one | scenario: a status naming revision 3, written after revision 4 exists, is refused `conflict`; notifier test: a code entered for A does not verify B |
| Core interprets a channel | unit: the settings store's write and read paths compare revisions only; no route compares a code |

## Amends

- Personal secrets: its channel table and *Preferences* become the notifier extension's schema;
  its sealing becomes the `sealed` hint; verification (*Channels*) moves to the notifier, bound to
  a field's revision, in place of a hash Baton compares (`POST /v1/notify/verifications`); decisions
  1 to 9 otherwise stand.
- [R-BTN-112](../BATON_SPEC/05-courses.md#sec-5-5): editable forms beside views.
- [R-BTN-129](../BATON_SPEC/11-people.md#sec-11-3) and §12.1: the actions `extension.register`, `settings.set`, `settings.read`.
- [R-BTN-155](../BATON_SPEC/11-people.md#sec-11-4): the dashboard's settings screen; the UX rules.
- §13 and §14: the tables and routes.
- The vocabulary: *extension*.

## Decisions for the owner

- **D1 — the seam:** Baton decides who is told and how urgently, escalation stages included; the
  deployment decides how and when to reach them. Recommended: yes.
- **D2 — option 3b**, declarative extension settings, with code plugins and a separate Fieldhouse
  dashboard ruled out; the first version per person only, CLI first. Recommended: yes.
- **D3 — browser sealing:** CLI only for now (recommended), or the dashboard seals too and the
  extension accepts Baton's record of who stored a value.
- **D4 — Slack:** one bot and verified member ids, with per-person OAuth deferred until a leg must
  act as a person. Recommended: yes.
- **D5 — self-serve for people with no key** waits for people §5's forge sign-in; until then, key
  holders only. Recommended: yes.
