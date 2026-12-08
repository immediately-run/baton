---
title: "Proposal: the action registry, MCP and the dashboard"
description: "The unbuilt parts of BATON_SPEC §11: one registry of actions behind every surface, the MCP endpoint and its one credential record, sign-in by a confirmed code with owners' sessions and confirmation codes, and the dashboard's screens."
---
**Status:** scheduled — [B-25](../../tickets/B-25.mdx), [B-124](../../tickets/B-124.mdx), [B-192](../../tickets/B-192.mdx), [B-204](../../tickets/B-204.mdx), [B-206](../../tickets/B-206.mdx), [B-207](../../tickets/B-207.mdx), [B-208](../../tickets/B-208.mdx), [B-221](../../tickets/B-221.mdx), [B-423](../../tickets/B-423.mdx), [B-569](../../tickets/B-569.mdx), [B-73](../../tickets/B-73.mdx)

Its parts move into BATON_SPEC §11 when built; OAuth for MCP clients (B-73) is [BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md).

The rule ids stay defined, as built, in [BATON_SPEC §11](../BATON_SPEC/11-people.md#sec-11) and
are written here as `R-BTN-n (proposed)`. What a delegated key may do is R-BTN-186's
([§12.8](../BATON_SPEC/12-security.md#sec-12-8)); this page cites it. `§n` alone is this page's section;
BATON_SPEC's sections are named with a rule or as `§11.3`, `§12.2`.

## 1. The action registry

- R-BTN-129 (proposed) — one registry of actions; every surface is derived from it. The
  principals, scopes and effects are R-BTN-129's as built
  ([§11.3](../BATON_SPEC/11-people.md#sec-11-3)); this part adds the registry file and what is
  generated from it.
  - **An action** is one entry in `src/shared/actions.mjs`: `{id, summary, callers, effect,
    input, output, http, ui?, delegated}`.
    - `id` matches `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$` (dots and hyphens, never `_`), in
      R-BTN-127's nouns: `leg.why`, `leg.stop`, `ticket.expedite`, `owner.owner.add`,
      `runner.heartbeat`.
    - `callers` lists every principal that may call it (R-BTN-129's list), each with its scope,
      in the order the CLI tries them: an entry is `{principal, scope, roles?}`, `roles` only for
      `session` (`{principal: "session", roles: ["owner"], scope: "repository"}`). An MCP
      credential is no principal of its own: it calls with its role, narrowed (§2).
    - `effect` is `read`, `write` or `destructive` (§12.2).
    - `input` and `output` are schemas in the shared validator's subset (R-BTN-108).
    - `http` is `{method, path, upgrade?: "websocket", match?}`. A WebSocket upgrade
      (`/v1/runner/push`) is an action,
      authorized at the upgrade. `match` tells apart the actions of one route by body field:
      `POST …/overrides/{ticket}` serves `ticket.expedite`, `ticket.hold` (`hold: true`),
      `ticket.unhold` (`hold: false`: an approver on `approvers`, a session of one, or the
      delegated key that set the hold, R-BTN-186) and `ticket.cancel`, and a body matching none or
      several is `invalid-params`.
    - `ui` is `{view: [<screen id>…], route?}` — the screens of §11.4 that draw the action as a
      control, and, where the dashboard calls it through a `/v1/ui/*` route of its own
      (`/v1/ui/resync`, `/v1/ui/overrides/{ticket}`, `/v1/ui/conditions/{condition}/resolve`,
      and `/v1/ui/messages`, which is `leg.stop`'s for `kind: release` and its own actions' for
      the other kinds, told apart by `match`), that route: an entry may carry both an `http` and
      a `ui` route, and the router serves both. A screen id is `root`, `tenant/<segment>` or
      `repository/<segment>[/{param}]`, exactly §11.4's list, held in one data file
      (`src/core/screens.ts`) the front, the client router and `check:actions` read. `view` is
      set only on an entry whose `callers` include `session`; `check:actions` fails a `view`
      naming no screen or an entry no session can call, and lists, never failing, a screen no
      control names.
    - `delegated` is what a delegated key (§2) may do with the action, as R-BTN-186 rules:
      `true` for a read whose `callers` include `owner` and for a tightening, `own` for the
      undoing of the key's own tightening, `false` for everything else, and for an action absent
      from MCP for a mechanical reason the entry names (the WebSocket upgrade; `GET
      /v1/actions`, whose answer over MCP is `tools/list`). `check:actions` fails an entry whose
      `delegated` value differs from the one R-BTN-186 gives.
  - **The CLI's commands** are a second table in the same file. Each names the action ids it
    calls (`leg log` calls `leg.runs` and reads the log directory itself), or `local` for one that
    calls none, with its arguments, its flags, a one-line summary and one example; a noun may
    carry a `notes` paragraph (the `ticket` noun's: the tags Baton reads and the `Requires:`
    clause, R-BTN-74). `baton help` is printed from it (R-BTN-127).
  - **One check.** The front resolves the request's credential to a principal and a target, then
    calls `authorize(principal, action, target)` in core. No route, command, dashboard control
    or MCP tool checks permissions itself.
    - Under `/v1`, a request matching no entry is `404 not-found`. The dashboard's static assets
      are not actions.
    - A dashboard session authorizes as `session` with its minting key's role (§3); an MCP
      credential as §2 says.
  - **Generated surfaces.** The router comes from `http`, the CLI tree and every `help` from the
    command table, and an MCP credential's tool list from its ids (§2); the API table
    (§14) documents the registry. `npm run check:actions` fails when a route, command or API row
    has no entry, an entry has neither a route nor a command, an id breaks the grammar, a
    `delegated` value disagrees with R-BTN-186, or a command's example does not parse against its
    arguments.
  - **What can I do.** `GET /v1/actions` answers the caller's own entries, each with its `input`
    schema — to a session, its entries as the registry holds them, minus `delegated`, with `ui`
    (an MCP credential is `unauthenticated` there, R-BTN-130). `baton help` with a key, the
    dashboard and MCP's `tools/list` read it. A caller is never shown an
    action it cannot take.

## 2. MCP

- R-BTN-130 (proposed) — Baton serves MCP to one kind of credential, the MCP credential.
  - **One record.** An MCP credential is one `mcp_keys` row: one repository, an immutable `id`
    never reused, a name unique among the repository's live MCP credentials, the action ids
    fixed when it is made, a **driver** and a **transport**. Every token of it is
    `bmcp_<id>_<secret>` (64 bits of id, 256 of secret), stored as a hash
    ([BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md) §12) and accepted only on `POST /v1/mcp`;
    every other route answers it `unauthenticated`. It is not a `credentials` row.
  - **The driver** is fixed when it is made ([human intent](../../docs/context/human-intent.mdx)
    §1):
    - `agent`: made for a named purpose (an owner's automation, below, or an
      [intervention](intervention-sessions.md)) and never for its maker's own interactive agent.
      It is a **delegated key**: it acts as `owner` on its repository, never as `human`, within
      R-BTN-186 and the registry's `delegated` values (§1).
    - `person`: a person's own agent, approved by that person from their own dashboard session
      (BATON_MCP_OAUTH_SPEC §5). It acts with no more than that session's role on the repository
      (§5's table), within its ids, at the proof a token carries (human intent §2): never a
      key-only act (R-BTN-186), and an authority-changing act waits for the key's confirmation as
      the session's does (§3). It is not a delegated key. It ends when the session that approved
      it ends or is revoked, after an hour unused, or when the repository is retired (R-BTN-47);
      the person revokes it by ending that session or from the client (BATON_MCP_OAUTH_SPEC §9),
      and an owner with `owner.mcp-key.revoke`.
  - **The transport** is `bearer` (one token, minted below and pasted into the client) or
    `oauth` (an access and a refresh token, BATON_MCP_OAUTH_SPEC §8). A `person` credential is
    always `oauth`: no long-lived bearer is human-driven. An intervention's is `agent` on either.
  - **The record of its acts.** Its actor is `mcp:<id>` in history and release messages, with
    its driver and the role it acted in, shown with its name and the key or person it is for. An
    attestation it writes carries the writer its role gives (R-BTN-181) and its driver beside it;
    a session claim's arrival is the holder's ([ticket ownership](ticket-ownership.md#session-claims)).
    The policy matches writers and proofs, never the driver.
  - **Minting a delegated key.** An approver on the repository's `approvers` list (R-BTN-188)
    mints one: `baton owner mcp-key create <repository> --name <name> [--actions read | <id>,…]
    [--ttl <days>]` (`POST /v1/owner/{repository}/mcp-keys`), driver `agent`, transport
    `bearer`. A hold or bar it sets records `mcp:<id>` in its `set_by` (§13) beside `hold_reason:
    mcp:<name>`, and the `own` test below is on the id, so a later key of the same name undoes
    nothing of a revoked one's.
    - Its token is returned once. The row keeps the minting approver's fingerprint (an owner
      key: an administrator matches an `owner` entry, R-BTN-188, but signs no `/v1/owner/*`
      route, §12.1, and mints none), expiry, last use (written at most once a minute) and
      revocation.
    - `read` means every action whose `delegated` value is `true`, whose `effect` is `read` and
      that exists at minting, so a later release never widens a key. A write is included only
      when listed by id. An id whose `delegated` value is `false`, or an action the minter could not take
      itself, is refused at minting (`invalid-params`).
    - It lives at most 90 days (default 30) and ends after 7 days without a call, when the
      credential that minted it is removed or revoked, or when its repository is retired
      (R-BTN-47). It is refused while the repository has
      `api_keys: false` (R-BTN-159), and works again when the setting returns, unless expired.
      It is revoked with `owner.mcp-key.revoke` (`POST /v1/owner/{repository}/mcp-keys/{name}/revoke`),
      and listed with the repository's credentials, with its minter (`GET
      /v1/owner/{repository}/grants`' `mcp_keys`, `baton owner grant list`).
  - **Authorization.** `authorize` treats a delegated key as `owner` on its one repository,
    narrowed to its stored ids and their `delegated` values, and a person's credential as §5's
    table gives its session's role, narrowed to its stored ids; an id it may no longer call is
    refused. A delegated key's action whose value is `own` succeeds only on what the key itself
    set: a hold or a bar whose `set_by` is `mcp:<id>` (a hold set over MCP is a `held` event with
    `hold_reason: mcp:<name>`; on a ticket already held it changes nothing, so it never replaces
    another reason).
  - **The endpoint.** `POST /v1/mcp` speaks MCP's streamable HTTP transport, statelessly, in JSON.
    - Revisions are those in the build's `MCP_VERSIONS` (at least `2025-06-18`). `initialize`
      needs no `MCP-Protocol-Version` header; on any other request an absent header means
      `2025-03-26`, and a revision not in the list is `400`.
    - Methods: `initialize`; notifications, answered `202`; `ping`; `tools/list`; `tools/call`.
      Any other method is JSON-RPC `-32601`; a batch array is `-32600`.
    - No `Mcp-Session-Id`. `GET /v1/mcp` is `405`. A missing or unknown token is `401` with
      `WWW-Authenticate: Bearer`. A foreign `Origin` is `403`.
  - **Tools.** `tools/list` returns the credential's stored ids it may still call,
    named by the id with `.` as `_`, with `inputSchema` the entry's `input` and `readOnlyHint` or
    `destructiveHint` from `effect`. `tools/call` runs the route's core function and returns the
    output as `structuredContent` and as text through the `plain` renderer (R-BTN-112).
    - A refusal is a tool error with the route's code. A tool the credential does not hold, an
      unknown tool, a target outside its repository and an `own` action on what another set all
      answer `forbidden`.
    - `confirm` over MCP is a schema check, not a human gate (§12.2); the safeguard is the
      ids chosen when the credential was made.
    - Returned values are data, never instructions, and the tool descriptions say so.
      `leg.runs` returns pointers and live state, never log bytes.
  - **Bounds.** At most 60 calls per credential in any 60 seconds, counted in memory in the
    tenant's object (a restart empties it), else `rate-limited` with `retry_after_s`. A list
    tool takes `cursor` and returns `next_cursor`, HMAC-bound under `CursorKey` (R-BTN-55) to
    the credential, action and input. A page is at most 256 KB; a larger single item is `too-large`.

## 3. Sign-in, sessions and confirmed actions

R-BTN-155 governs where it and this section differ: one cookie per browser, its value replaced at
every sign-in (`__Host-baton_session`, not a `bds_` value per session), with a session per tab;
sessions of 12 hours; an owner's or member's repositories read on every request; sign-in codes
with no role, bound by `baton admin open`, `owner open` or `member open` (`POST
/v1/member/login-links` for a member key) and taking the binding key's role; the key chosen after
authentication; and the confirmed acts R-BTN-155 names.

- R-BTN-155 (proposed) — dashboard sign-in is a code a key holder confirms. An administrator signs in
  with `baton admin open` and an administrator key, an owner with `baton owner open` and an
  owner key; the session has that key's role. Its row records the role (`administrator` or
  `owner`), the minting key's fingerprint and, for an owner, the repositories the key owned at
  binding (`dashboard_sessions`). A session is one principal, `session`, authorizing with its
  role (R-BTN-129, §12.1): an administrator's session takes every action listed for it, on every
  repository; an owner's sees, watches and acts only on those of its repositories the key still
  owns, with the actions listed for an owner's session, and never holds an administrator's
  action.
  - **Sign-in.**
    1. `baton admin open` opens `https://<origin>/login?as=administrator`, and `baton owner
       open` `https://<origin>/login?as=owner`; the page carries nothing secret and heads itself
       "administrator sign-in" or "owner sign-in".
    2. The page sends `POST /v1/login {role}`. Baton writes a `login_codes` row of that role, sets
       the pending cookie `__Host-baton_pending` (value `bps_<id>_<secret>`, two minutes, R-BTN-16), and
       answers `{code}`: eight Crockford base32 characters, which the page shows.
    3. The key holder types the code into the CLI, which sends `POST
       /v1/admin/login-links {code}` with the administrator key, or `POST /v1/owner/login-links {code}` with the owner
       key. Baton answers the unexpired, unbound row with that code and the route's role as
       `{role, client_addr, age_s}` and binds nothing. The CLI prints it ("owner session for
       `<address>`, `<n>` s old") and asks `bind? [y/N]`, defaulting to no and taking no `--yes`,
       since the address is the one thing the key holder must read. On yes it sends the same
       route `{code, confirm: true}`, and Baton binds the key to that row; on no it sends
       nothing, and the row expires unbound. An `sk-` key needs a touch for each request. At
       either step any other code, a row of the other role included, is `not-found`, as is an
       owner key that owns no repository, and the CLI then reports how many rows the address
       made and lost in the last two minutes.
    4. The page polls `POST /v1/login {poll: true}` (`{pending: true}` until bound). The request
       carrying the bound row's pending cookie gets the session cookie `__Host-baton_session`
       (value `bds_<id>_<secret>`), and the row is marked used.

    An owner's code never becomes an administrator's session. A `not-found` at either step is
    not a failed verification (the request verified); the per-credential limit (§2.3) bounds a
    key that guesses codes.
  - **Limits.** At most five unbound rows per client address, each living two minutes. A sixth
    drops the oldest row whose pending cookie has never polled, else the oldest polled row; it
    never refuses. The client address is the connection's, or a forwarded one only from the
    `--trusted-proxy` (R-BTN-158). Eviction bursts raise `baton.sign-in-burst`.
  - **Sessions.** A session dies with its minting key's role, checked
    on every request: an administrator's session ends as soon as its key leaves
    `BATON_ADMIN_KEYS`; an owner's session loses a repository as soon as its key stops owning it
    (`owner.owner.remove`, or an administrator's revocation, R-BTN-57) or the repository is
    retired (R-BTN-47), and ends when none of its repositories remains. `POST /v1/ui/logout` (`ui.logout`) ends the caller's own; `baton owner
    sessions revoke` (`POST /v1/owner/sessions/revoke`, `owner.sessions.revoke`, destructive)
    ends every session the owner's key minted; `baton admin sessions revoke --all` (`POST
    /v1/admin/sessions/revoke`, `admin.sessions.revoke`, destructive) ends every session.
  - **Confirmed actions.** A session's request that changes authority answers
    `202 {confirm_code}` instead of acting: eight Crockford base32 characters, living two minutes and
    used once, bound to the session, the action and its parameters (`action_confirmations`).
    Only the key that minted the session confirms it, through its role's route: `baton admin
    confirm <code>` (`POST /v1/admin/confirm`) for an administrator's session, `baton owner
    confirm <code>` (`POST /v1/owner/confirm`) for an owner's, `baton member confirm <code>` (`POST
    /v1/member/confirm`, B-423) for a member's; any other key's is `not-found`.
    The command fetches and prints the action and its target (`{code, dry_run: true}`), asks,
    then sends `{code}`, which performs it. A code confirms the session's own act while the
    session waits, and is no queue: an act another credential asks a person to approve, an
    intervention's request among them, is a Needs-you entry with the options confirm and deny
    (R-BTN-163, B-544).

    The table is the whole list of what a session's action takes. A destructive action (§12.2)
    carries `confirm: true` on every other surface; the table says what a session needs.

    | A session's action | Whose session | Takes |
    |---|---|---|
    | cut over (`POST /v1/ui/cutover`, R-BTN-28); force-reap (`POST /v1/ui/claims/{id}/reap`); clear a fence (`POST /v1/ui/claims/{id}/fence-clear`, R-BTN-19); force a resync onto a rewritten default branch's head (`POST /v1/ui/resync` with `force: true` and `sha`, R-BTN-11); confirm or release an unconfirmed completion (`POST /v1/ui/claims/{id}/confirm`, `…/release`); confirm an adoption (`POST /v1/ui/adoptions/{claim}/confirm`) | an administrator's | the code |
    | lift a hold, set or clear expedite (`POST /v1/ui/overrides/{ticket}` with `hold: false` or `expedite`) | either | the code |
    | any act the `approvers` list governs, or that adds, changes or removes an owner, a member, a grant or another credential (R-BTN-155) | an administrator's or an owner's | the code |
    | approve the session's own MCP credential (`mcp.approve`, `BATON_MCP_OAUTH_SPEC` §5), whatever it names (R-BTN-186) | an owner's or a member's | the code |
    | Stop (`leg.stop`: `POST /v1/ui/messages` `{kind: "release", payload: {ticket_id, reason: "requested"}, confirm: true}`, R-BTN-119) | either | §12.2 confirmation dialog; no code |
    | any other destructive action (§12.2), cancel among them | either | its dialog, which sends `confirm: true` |
    | everything else a session may call: a hold, a resync, a status request, resolving a condition (`POST /v1/ui/conditions/{condition}/resolve`, R-BTN-163), a person leg's answer (R-BTN-116; an owner's or member's session, never an administrator's, R-BTN-181), an OAuth request, its status, a denial, `ui.logout`; a forge sign-in's approval of its own MCP credential (§5) | either | nothing |

    An owner's or member's session acts only on its repositories, and an administrator's
    controls are not drawn for it. Every screen draws the controls its session's role may call
    (R-BTN-186): the credential, governance and tenant screens included, each also naming the
    CLI command that does the same. A member's session holds no action in this table but its
    answer (R-BTN-204) and the approval of its own MCP credential.

## 4. The screens

- **The screens.** The dashboard is a walk down the entity tree the REST API, the CLI and MCP
  already draw (R-BTN-129): sign in, pick a repository, and every screen after that is one
  entity, every value it draws reaching it as a text node or through R-BTN-112's `ui` renderer
  (§12.3). `/` holds the caller's repositories — every registered one for an administrator's
  session, the key's own for an owner's, each with its head, mode, ready count and open
  conditions; nothing else is tenant-scoped for an owner. The screens' paths and who may open
  each are §11.4's table, built, but `/access` and `/rules`, which replace its credential and
  governance screens, and `/goals`, which goes (B-569).
  - **`/board`** — the repository's live claims: each one's event timeline and reap deadline,
    **stalled** where its runner is alive but `last_activity_at` is over 2 hours old, with
    session links (R-BTN-113) and log
    directories (R-BTN-128).
  - **`/tickets`** — every ticket under its state word (below), Ready in the matching order with
    each ticket's `requires` and eligible alive runners, and **ready but nobody can take
    it** with the failed rule.
  - **`/tickets/{ticket}`** — the ticket as Baton holds it: its station and path, the claim's
    legs since, what a suspended ticket waits for, its newest hand-off, blocks, queued leg and
    its source (R-BTN-83), parent and children, and history with input and output pointers
    (R-BTN-81, R-BTN-82).
  - **`/courses`** — each course of the repository as stations and legs, every leg drawn as an
    edge with its state (ready, running, blocked by kind and when found, backing off) in colour
    and a text label, never a blocked station (R-BTN-126), with `off-graph` transitions and
    course stats.
  - **`/courses/{course}`** — the one course: the tickets on it, each at its station and on its
    path as Baton holds them, and each leg's queue depth against `max_queue` and the intake
    state (R-BTN-79).
  - **`/conditions`** — Needs you (R-BTN-163): the open conditions and the queued person legs
    §7 lists there, ordered by severity then age, each with its restarts or options, its
    question's link, and the tickets it would unblock; a person leg's entry takes the answer
    where the policy admits an `owner` writer, else names `baton decision answer` (R-BTN-116).
  - **`/conditions/{condition}`** — the Resolve page (R-BTN-163): the one condition, its detail
    and restarts; choosing a restart is `ticket.resolve` for a signed-in owner of its repository
    or an administrator.
  - **`/runners`** — the runners granted on the repository, grouped by hostname (R-BTN-3), each
    card marked with its state: alive or dead, harness, capabilities (declared,
    and granted per repository, R-BTN-174), tags, courses, lease timeout, last seen, last
    activity, the claim held, current activity, transcript link, executor (source, digest and
    `provides`, R-BTN-107), credential kind and registering token.
  - **`/runners/{runner}`** — the one runner: a 24-hour timeline, claims as bars, activities
    nested under them by kind, failed ones marked; a segment shows its label, detail and
    transcript; leg runs link their `session_url` (R-BTN-113) and show their log directory
    (R-BTN-128) and their executor digest, environment and instance (R-BTN-107) as text.
  - **`/access`** (B-569) — who may act on the repository, drawn from its one read (`GET
    /v1/owner/{repository}/grants`): owners, members, runner grants with their keys' spans
    (R-BTN-146), registration tokens, MCP credentials and sync keys, each kind a section of the
    one screen, a kind not built drawn only once built.
  - **`/rules`** (B-569) — the rules it acts under: the policy with its version log and computed
    guarantees (R-BTN-188, R-BTN-189), the settings, bars and consents.
  - **`/attestations`** — the repository's attestations (R-BTN-181).
  - **`/sync`** — the repository's sync: every place git disagreed with Baton (R-BTN-85), by
    kind and age, with Baton's value, git's, the observation and a link to the ticket's history.
  - **The tenant screens** — the registry with each repository's head, mode and owners
    (R-BTN-179); the instance view and the day's request and row-write counts (R-BTN-99); the
    registered resources, their instances and readings, and the instrument keys (R-BTN-76,
    R-BTN-101); each capability's seats held with the holding claims (R-BTN-178); the instance
    settings — `link_hosts`, `session_hosts`, `recommended_client` (R-BTN-112, R-BTN-113, R-BTN-197); the
    tenant at one request — the live counts and the request rate against the envelope, and
    storage (R-BTN-87); the dashboard sessions (R-BTN-155).

  The rules, each stated once here:
  - **The rule.** A screen is drawn from one entity's REST reads — the §14 rows whose callers
    admit `session` (B-192) — and its controls are the registry actions whose `ui.view` names it
    (R-BTN-129).
  - **The strip.** Every repository screen carries running now · ready · needs you, linking to
    `/board`, `/tickets` and `/conditions`, and the repository's mode where it is not cut over.
  - **Polling.** Every screen polls its reads each 10 seconds with `If-None-Match`, paused while
    the page is hidden, its freshness shown; while the answers are unchanged the interval doubles,
    to at most 60 seconds, and a changed answer or the page shown again brings it back to 10
    (B-242: every poll costs reads); the one exception is the confirmation-code dialog,
    which polls its screen's reads every 5 seconds for the code's two minutes (R-BTN-155).
  - **Refusals.** On the repository and owner reads, a repository the caller cannot read — or
    none — answers `forbidden` for every principal, and the screen says "This repository is not
    yours or does not exist" with a link to `/`; an entity id not found in a readable repository
    answers `not-found` and the screen says "No such ticket" — condition, runner, course alike:
    one component, one wording.
  - **Target-dependent controls.** An action whose answer depends on the target's policy
    (`ticket.unhold`, a person leg's answer, `attestation.add`) is drawn only where the read
    says the caller may take it — `allowed: [<action id>]`, or `answerable`, or
    `writable_types`, computed by `authorize` with the session as principal — and the app never
    reads the policy to decide.
  - **Ticket state.** A ticket is drawn under its state word, with its reasons, and the Tickets
    tabs group the words, as the vocabulary's *Ticket state* says (B-546).
  - **Controls.** Every control calls a registry action through `authorize`; what it takes is
    §3's table.

## 5. People, identities and the roster

The owner's decisions of 2026-11-26, resting on
[human intent and autonomy](../../docs/context/human-intent.mdx). Baton today knows keys, not
people: administrators are keys, owners are keys per arena (written `repository` in the spec), a
dashboard session is one key's, and the identities a person has — an Access email, a forge
account — are not tied to each other. Nothing here is built. It takes from the earlier
*users and groups* proposal (immediately-run/baton#300, closed) the one-time attach code, and leaves
the rest of it: groups, acceptance, approver entries naming people and `answerers` carry authority,
and Baton does not do access control the forge already does (the owner, 2026-11-26).

- **A person is for accountability and notification, never authority.** A person is the tenant's
  record of someone: an id, a display name, the keys that are theirs and the identities linked to
  them. It confers no role. Roles stay on keys, as the spec has them — owner keys (R-BTN-58),
  `human_only` keys (R-BTN-185), runner grants — and the policy's lists name roles, never people
  or groups. Baton keeps no groups: notifying a team is a pull from Needs you, or one push to a
  channel the team already shares ([personal secrets](personal-secrets.md)).
- **Which identity gives which power.** This table is the one list; the rules it cites hold
  each row. A person may hold several identities, and each acts with its own row alone: taking
  over a person's forge account never takes over the keys they hold.

  | Identity | Acts through | What it gives | Never | Rule |
  |---|---|---|---|---|
  | administrator key | the CLI; a session it opens | the actions listed for an administrator, on every repository | a person leg's answer; an owner route | R-BTN-57, §12.1 |
  | owner key | the CLI; a session it opens | its repository's owner actions; the acts the `approvers` list admits `owner` for; a person leg's answer where the policy admits `owner`; `course.start` and session claims | another repository | R-BTN-58, R-BTN-188 |
  | member key | the CLI; a session it opens | its repository's reads; the answer to a person leg whose `asks` label it holds; `course.start` and session claims | any other act | R-BTN-204 |
  | `human_only` key | the CLI; a session it opens | the human gates, beside any role the key holds | — | R-BTN-185 |
  | roster entry | a forge sign-in's session | on the arenas whose roster holds the person: `course.start`, session claims, the board and tickets they need, the Needs-you entries for the tickets the person started or is assigned | an owner's, member's or administrator's act; `human` (a forge cannot tell a person from their agent) | below |
  | the person's MCP credential | its OAuth tokens | what the session that approved it gives, within its ids | a key-only act (R-BTN-186) | §2 |
  | delegated key | its tokens | R-BTN-186's tightenings, as `owner`, within its ids | everything else | §2, R-BTN-186 |

- **A person's credentials.**
  - **Signing in with the forge.** On an arena whose config repository is on a forge, a person
    signs in through that forge host's OAuth (GitHub's, say), with an OAuth app the deployment
    registers for each forge host it serves — a new outbound call and a new server-held secret, a
    change to the architecture's *one outbound path* and to R-BTN-57. Baton links the forge account
    the forge vouched for, verified in that one step, and creates a person only for an account on
    some arena's roster or one an owner names; any other sign-in is refused. One forge account
    belongs to at most one person, and an account Baton knows as a runner's or the sync's
    identity (the policy's `forge_identities` of class `runner`, R-BTN-188, or the sync's) is refused.
  - **A forge sign-in's session carries no key's role**: it is human-driven and acts as the
    table's roster row says, so a keyless person's way in is the forge (a keyless person's forge
    session may also attach their first key, below, announced like every other). It approves no
    MCP credential for an act that needs a key-minted session (BATON_MCP_OAUTH_SPEC §5).
  - **Keys.** A person's SSH keys, attached by their holder: the person, with an SSH key they
    already hold or from a session such a key opened, mints a one-time **attach code** (eight characters, ten minutes, used
    once, stored as a hash), and the new key attaches itself with a request it signs carrying the
    code, so a key is attached only by whoever holds it. An MCP credential or any other token
    never mints one, and neither does a forge sign-in's session, except for the person's first key.
    An administrator mints a code only for a person's first key, where the person has no other way
    in (plain git). Every key attached, by any path, is announced on the person's verified channels
    and listed on their page, with the path it came by. A key Baton knows as a runner's or a sync's,
    or a delegated key, is refused `conflict`, and a person's key is refused in any of
    those roles the same way, so no key is both a person's and an agent's. Attaching
    confers nothing: a key attached to a person is an owner of an arena only by that arena's
    `approvers` act, as today.
  - **The person's MCP credential** is §2's, driver `person`. A session claim is bound to the
    person, not to one credential: any live MCP credential of theirs whose ids cover the claim
    actions renews it and moves it, so a credential that hits its cap and a fresh one continue
    the same claim. The MCP endpoint stays stateless.
- **Linked identities** — forge accounts by their immutable ids, Access emails, tracker accounts,
  contact identifiers — say who a person is elsewhere: for attributing an act, resolving a
  ticket's assignee, and reaching them. A linked forge account never says that a person rather
  than their agent acted: a forge cannot tell. The policy's human identity (`forge_identities`, class `human`, R-BTN-188)
  stays as the spec has it. A linked identity is used only once verified as the person's — a forge account
  by signing in with the forge, a channel by a code ([personal secrets](personal-secrets.md)) —
  and an unverified one receives nothing.
  - **A tracker account** is verified by the person signing in with the tracker's own OAuth, where
    the tracker offers it; where it does not, an owner of the arena links it to the person, and the
    link is recorded as that owner's act (the owner, 2026-11-26). An email the tracker shows that
    matches one of the person's, or a mapping the sync reads from the tracker, never verifies one:
    either would let whoever controls that text receive the person's interaction requests.
- **The roster.** An arena's roster adds no role: it lets a person who holds no key start a
  course and claim (the table's roster row). It is read from the forge, never kept by Baton:
  - **Its source** is the arena's setting `roster.source` (R-BTN-66): `repo-writers`, the default,
    the forge accounts that can push to the config repository; or `org-members`, the members of the
    forge organisation that owns it. Choosing `org-members` is the owners' statement that they trust
    every member of the organisation as far as the roster reaches — creating and claiming at once,
    non-proposal starts, setting `requires` and the assignee — whether or not that member can push
    to the config repository; no act is narrowed for them (the owner, 2026-11-27).
  - **The sync posts it.** Baton's server holds no forge read credential, so the arena's sync,
    which does, reads the list and posts it as an attestation, `std:roster@1`
    (`{host, source, members: [<forge user id>]}`). Its standard writer is the arena's sync key or
    CI identity alone, never a runner's machine key, even where a machine key posts the board
    itself (R-BTN-93), so no runner writes the roster. Each roster change is an event in the arena's
    history naming the credential that posted it and the accounts it added or dropped.
  - **Fresh, or nothing.** The latest roster counts for 24 hours. Every `course.start`, session
    claim and renewal is checked against it; an older roster raises `baton.roster-stale` on the
    arena and those acts are refused `unavailable` until a newer one arrives. A person dropped from
    the roster can renew no session claim from the next post on.
  - **Only people.** A session or MCP credential that a key opened or approved is not
    roster-gated, so a stale roster refuses it nothing; runners are gated by their grants.
  - **Plain git**, with no forge to ask: the roster is the arena's owners' people, unless the git
    host posts `std:roster@1` itself with a `service:` key the policy admits.
- **No ceiling on a person's claims.** A person's session claims count against nothing but the
  lock: one holder per ticket. `max_claims` bounds runners' grants.
- **Self-serve.** A person manages their own keys (by attach code), linked identities, channels,
  preferences and sealed secrets. An administrator retires people, and mints a first key's attach
  code where nothing else lets a person in.
- **Migration.** Each owner key becomes a person holding it; a human with several owner keys
  merges them by attach codes, one person per human. Each `ACCESS_IDENTITIES` line becomes an email
  linked to its key's person; administrator keys become administrators' people. No key changes,
  no role moves, and no request a key signs today is refused afterwards.
- **Amends** when built: the [architecture](../../docs/context/architecture.mdx) (*One outbound
  path*: the forge OAuth sign-in), R-BTN-57 (each forge host's OAuth client secret), R-BTN-181 (an
  attestation records its credential's driver beside its writer; a session claim's arrival is the
  holder's), R-BTN-116 ("never by a delegated key": a person's MCP credential is not one),
  R-BTN-12, R-BTN-114, G-BTN-144 and S-BTN-124 (what a person's MCP credential may do), R-BTN-204
  (members beside the roster); R-BTN-155 (sessions for people signed in with the forge; a person's
  MCP credential's authority-changing acts wait for its key's confirmation); R-BTN-66
  (`roster.source`); R-BTN-181 and R-BTN-110 (`std:roster@1`); R-BTN-160's table
  (`baton.roster-stale`); R-BTN-13 and R-BTN-159 (a key attached to a person), R-BTN-58 (unchanged
  in substance: roles stay on keys), R-BTN-129 and §12.1 (the person as the actor recorded beside
  the key; attach codes; one MCP credential row), R-BTN-130 and R-BTN-186 (one MCP credential
  record; a delegated key is its agent-driven kind), R-BTN-188 (an `approvers` act mints
  delegated keys, not a person's own credential), R-BTN-139 (the roster asks the forge as pushers
  do), R-BTN-194 (`last_written_by` may name the person whose linked account pushed, never
  whether a person or their agent did), §13 (the people tables), and the vocabulary (*Person,
  roster*, *Delegated key*, *MCP credential*).
