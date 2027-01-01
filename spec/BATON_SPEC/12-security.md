---
title: "12. Security"
description: "BATON_SPEC — 12. Security."
---
## 12. Security

- **Whose rules these are.** Every principal belongs to one tenant and authenticates only at
  that tenant's origin (R-BTN-137); the operator is not a principal (R-BTN-136).
- **Pushers are legitimate.** Whoever can push an arena's config repository's default branch is a
  legitimate user of it, and Baton does not fortify git (R-BTN-66). These rules keep people
  **without** push from gaining anything. No push changes the state Baton holds for authority:
  keys, grants, bars, holds, settings and the policy. What a push may move through the sync's
  attestations, each policy's `attestations` entry decides (R-BTN-188, R-BTN-191).
- **No existence oracle.** A refusal never tells a caller whether something outside its reach
  exists: an unheld action, an unknown target and a foreign one answer alike.

### 12.1 Principals

Each principal, the routes it uses, how it authenticates and what it may do. A row's powers are
stated once, in the rule it cites.

| Principal | Routes | Credential | May |
|---|---|---|---|
| Runner (machine key) | `/v1/runner/*`, `/v1/sync/*` (R-BTN-102) | SSH-signed (R-BTN-13) or API key (R-BTN-159), plus the runner secret (R-BTN-14); see R-BTN-102 for secret-free SSH sync | heartbeat as its name; claim and act where it holds an active grant, up to its key's ceiling (R-BTN-4, R-BTN-58, R-BTN-146); post readings (R-BTN-101); ask blocks (R-BTN-75); accept or decline its grants, key alone (R-BTN-146); as a signed key, sync a granted arena (R-BTN-102) and deliver outbox entries (R-BTN-171; source entries where the policy's `outbox.source` admits `runner`) |
| Trusted runner | `/v1/runner/*` | a runner's SSH key, on a grant that names the capability a trusted leg requires exactly (rule `trusted`, R-BTN-182) | a runner's powers; claim, advance and end the trusted legs it is routed (R-BTN-182) |
| Owner's agent | the owner's routes | an owner key not registered `human_only`, without a session | an owner's actions, as `owner`; never a `human` attestation or a human gate (R-BTN-185) |
| Board sync | `/v1/sync/*` | the arena's sync key, or a CI identity token (R-BTN-93, R-BTN-156) | observation numbers, board posts and sync wants (R-BTN-94) |
| Forge notification | `POST /v1/forges/{repository}/notify` | the forge's verifier under `BATON_FORGE_SECRETS` (R-BTN-95) | record a sync want for its own arena (R-BTN-156) |
| GitHub App webhook | `POST /v1/github/webhook` | `X-Hub-Signature-256` by the App's webhook secret (R-BTN-73) | record a sync want (R-BTN-94; its dispatch retires, B-559); Baton reads only R-BTN-73's fields |
| Probe key | `/v1/probe/*` | SSH-signed | post readings of any registered instance (R-BTN-101) |
| Registration token | `POST /v1/register` | `Authorization: Baton-Token <token>` | register credentials within its scope (R-BTN-117) |
| Administrator | `/v1/admin/*`; any claim's leg runs | a `BATON_ADMIN_KEYS` line, SSH-signed or API key | R-BTN-57 |
| Dashboard session | `/v1/ui/*`, and the key routes of the actions its role may call (R-BTN-155) | the session cookie with the tab's `Baton-Session`, and no key (R-BTN-155) | as `session` carrying its key's role (R-BTN-129): an administrator's, an owner's or a member's, each every action §14 lists a session of its role on, on its key's scope, but R-BTN-186's key-only acts; an authority-changing act waits for its key's confirmation (R-BTN-155); and as a human where it acts as `human` (R-BTN-185). Owners' and members' sessions are not built (B-76, B-338); confirmation codes are proposed ([people and dashboard, §3](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)) |
| Arena member | the arena's reads; `POST …/attestations` as writer `member`; a session claim, `branch-holder` and `operator-work.list` (R-BTN-372, R-BTN-373) | a member key, SSH-signed or API key | R-BTN-204 |
| Arena owner | `/v1/owner/{repository}/*`; the arena's reads and leg runs; a session claim, `branch-holder` and `operator-work.list` (R-BTN-372, R-BTN-373) | an owner key, SSH-signed or API key | R-BTN-58 |
| Human-only key | `POST /v1/human-keys`; `POST`, `DELETE …/attestations` as writer `human` on an arena it is an owner of, or as a break-glass line (R-BTN-181); as an owner, the owner's routes; as a break-glass line, the routes R-BTN-188 admits | an SSH key registered `human_only` (R-BTN-185), on an owner key or a key of no other role | open human gates (R-BTN-185), `human-key.add` and `human-key.revoke` among them; as an owner, R-BTN-58; its session is a human, as one a `human_only` key opens always is (R-BTN-185) |
| MCP credential (proposed, [people and dashboard, §2](../proposals/people-and-dashboard.md#2-mcp)) | `POST /v1/mcp` only | a `bmcp_…` token | within the ids listed when it is made (R-BTN-130): a delegated key (driver `agent`) as `owner` on one arena, R-BTN-186; a person's, as the session that approved it |
| Person SSH key | own person, channel and secret routes | SSH-signed (R-BTN-13) | R-BTN-206, R-BTN-207, R-BTN-208 |
| Forge sign-in session (not built) | roster-scoped reads, `course.start` and `mcp.approve` | dashboard cookie and tab session (R-BTN-155) | R-BTN-66 and R-BTN-155; no key role or direct claim (R-BTN-372) |
| Public | `POST /v1/login`, the dashboard shell's three assets — its page, its one script, its one stylesheet | none, or on `POST /v1/login` a verified Cloudflare Access assertion (R-BTN-155) | start a sign-in |

The arena reads (`GET /v1/repositories/{repository}/…`) are open to any key granted on the
arena, its owners, its members and administrators, except where a route's rule narrows them.

- **R-BTN-179 (the state is readable with a key).** `status: built` What the dashboard's state answers is
  answered to a signed key too, by the same queries with the session-link projection of R-BTN-113:
  `GET /v1/admin/repositories` (administrators: the registry as `/v1/admin/state`'s
  `repositories`, plus `seed_owners` — the unretired arenas whose live owner keys are all the
  deploy seed's, or that have no live owner, R-BTN-58); `GET /v1/owner/{repository}/grants` (its owners: that arena's `owners`,
  `grants`, `mcp_keys` and `settings`, and the bars in force or scheduled, R-BTN-146, each grant also naming
  the `other_repositories` its key holds); and
  `GET /v1/repositories/{repository}/board` (the arena reads' principals: the arena,
  its `ready` tickets, `granted_capabilities`, the arena's live claims
  as `holders` — each with its holder and when its lease ends (null for a legacy claim) — and `server_time`). A key outside the route's role is refused as this
  section says — `forbidden`, or `unauthenticated` for a key Baton does not know. The CLI's
  `baton admin repo list`, `baton owner grant list <repository>` and `baton repo board
  <repository>` are those requests (R-BTN-127). The board's `granted_capabilities` names the capabilities the key's grant holds on
  that arena — the same grant the heartbeat's answer names for a runner that declared it —
  and is null for a key no grant binds there, an owner's or an administrator's included.

- **One role per key.** In a tenant every key holds exactly one role: administrator, owner,
  member, runner, probe or sync; personal key attachment is not a role (R-BTN-206);
  `human_only` is not a role but a property
  of an owner key or of a key of no other role (R-BTN-185). Registering a key that holds
  another role is refused `conflict`, whatever its kind (SSH or API); the refusal does not name
  the role. A machine key whose every grant is pending and was never accepted holds no role yet,
  so a grant naming any public key reserves nothing; its acceptance is checked as a
  registration. `baton admin keys set` refuses a line whose key holds another role, and a host
  that loads one anyway treats it as no administrator and raises `baton.admin-key-conflict`. Administrator, owner and
  member keys are never machine keys. The rule holds within a tenant; another tenant may hold the same
  public key (R-BTN-137).
- **Bearer secrets.** API keys (`bak_`) are stored only as hashes, are valid in one tenant, and
  are compared over their full digests in constant time; so is every forge and webhook MAC. A
  one-time sign-in link's token and the dashboard cookie's value (64 hexadecimal characters
  each, no prefix; R-BTN-155) are stored only as hashes and found by their hash; a session's
  `session_id` is no secret, and authenticates nothing without the cookie. A registration
  token (`brt_`, R-BTN-117) is stored only as its hash. The prefixed secrets of designs not
  built — MCP credentials (`bmcp_`), pending sign-ins (`bps_`) and prefixed sessions (`bds_`) —
  are proposed ([people and dashboard](../proposals/people-and-dashboard.md)).

### 12.2 Destructive actions

These actions take `confirm: true` in the body, or are refused `confirm-required`. Where the
CLI offers the action it asks or takes `--yes`; where the dashboard offers it its dialog sends
the confirmation. Confirmation does not grant authority to perform the action.

- `leg.stop`, `ticket.external`, `ticket.hold` with `stop_holder: true`, `claim.force-reap`, `claim.fence-clear`, `claim.confirm`, `claim.release`;
- `repo.cutover`, `adoption.confirm` (legacy, R-BTN-28);
- `owner.owner.remove`, `owner.grant.revoke`, `owner.sync-key.revoke`, `human-key.revoke`;
- removal of a policy floor (R-BTN-189);
- `admin.key.revoke`, `admin.repo.retire`, `admin.repo.purge`.

Not built: `ticket.cancel` (R-BTN-168), `owner.member.remove`
(B-338), and an administrator's change of an arena's config repository path (R-BTN-138, B-45). Each takes the same confirmation when built.

Proposed, each with the design that brings its action: a `code_repos` consent (R-BTN-140;
[data model and API](../proposals/data-model-and-api.md)), `owner.token.revoke`
([executors and runner designs](../proposals/checks-and-executors.md)),
`attestation.revoke` ([security](../proposals/security.md)), `admin.repo.resync`
([tickets and sources](../proposals/tickets-and-sources.md)), `owner.mcp-key.revoke` and
`confirm` over MCP as a schema check only ([people and dashboard, §2](../proposals/people-and-dashboard.md#2-mcp)),
`owner.sessions.revoke`, `admin.sessions.revoke` and the confirmation code a dashboard
session's authority-changing actions also need
([people and dashboard, §3](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)).

### 12.3 Untrusted text

Every value below is validated on write; a value over its cap is refused `invalid-params`.

- **Free text** (`session_name`, an activity's `label`, `end_reason`, message payloads,
  rate-limit details): `session_name` by R-BTN-3's pattern; every other at most 500 characters,
  with no control characters and none of `<`, `>`, `{`, `}`, `` ` ``.
- **Activity `detail`** (§9.9): an object of at most 16 keys matching
  `^[a-z][a-z0-9_]{0,31}$`, whose values are numbers, booleans, free-text strings or a
  pull-request URL, plus under the one key `resume` a nested object under the same rules; at
  most 2 KB. A pull-request URL is the `web_base` (R-BTN-92) of the ticket's arena's config
  repository, or of a `repos:` entry with reach (R-BTN-140) — on that repository's own forge,
  whatever the config repository's — followed by the forge's path: `/pull/<n>` on GitHub,
  `/pulls/<n>` on Gitea, `/-/merge_requests/<n>` on GitLab, none on a plain `git` repository of its
  own.
- **Identifiers.** A ticket's local id matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` and is
  qualified as `<repository id>:<local id>` (R-BTN-47); a decision id or restart id matches
  `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, the prefix `baton.` reserved to core; an `asks` label
  matches `^[a-z][a-z0-9-]{0,31}$`; a condition type follows R-BTN-160. This is the ticket-id rule
  the other sections cite.
- **Ticket versions and keys**: a ticket's `version` — the ticket source's opaque
  string — matches `^[A-Za-z0-9._:+/=-]{1,128}$`; its `key`, the source's stable name, matches
  `^[A-Za-z0-9][A-Za-z0-9._:+/=-]{0,255}$`. Both are untrusted text validated on write; Baton
  compares each for equality only (values 4), never orders two and never reads one as a time.
- **Links.** Every link Baton accepts or draws passes R-BTN-92's link rule for one of the
  ticket's repositories with reach (R-BTN-140) — each by its own `web_base`, so an arena with a
  plain `git` config repository draws its code repositories' links while none of its own — or names
  a host an administrator allowed:
  `link_hosts` for a view's `link` (R-BTN-112), `session_hosts` for a session link
  (R-BTN-113). A person leg's question `url` (R-BTN-116), a condition's `url` (R-BTN-160) and a
  selection verdict's `because` `url`s (R-BTN-205) are the only links they carry; one that fails
  the rule is dropped, so no `javascript:` link reaches a screen.
- **URIs** (R-BTN-82), at most 1 KB, are one of:
  - `git:<owner>/<name>@<40-hex>:<path>` or `git:<owner>/<name>#blob=<40-hex>`, where the path is
    relative, at most 512 characters of `[A-Za-z0-9._/-]`, with no empty, `.` or `..` segment;
  - an `https://` URL under the repository's forge, checked as a decision's `url`;
  - `s3://<bucket>/<key>?versionId=…` with the bucket in the owners' `artifact_buckets`.

  A `git:` or `https://` URI names the ticket's arena's config repository or a `repos:` entry with
  reach (R-BTN-140). A non-`git:` URI needs a `digest`. A URI is stored as text and drawn as a link
  only when `https://`.
- **Markers** (§9): every field value is percent-encoded, RFC 3986 unreserved characters
  only, so no value holds a space, a quote or `-->`; `locate` decodes before validating.
- **Opaque blobs** (course data, a ticket's and a leg's course fields, a runner's profile and
  reports, readings' `detail`) are JSON stored verbatim and never rendered as markup, so the
  brace rule does not apply: at most 16 KB per blob and 256 KB of an arena's course data.
- **Rendering.** The dashboard renders every value as a text node (a React text child or
  `textContent`); a value whose schema carries a view is drawn by R-BTN-112's `ui` renderer —
  its node tree mapped to elements with text children, the schema fetched from
  `GET …/schemas` — and any other blob only as pretty-printed JSON. The dashboard's own
  source (`src/dashboard/**`) never uses `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, `DOMParser` or `createContextualFragment`: React is
  the only code that touches the DOM, and the page is one bundle built from this repository that
  loads no script, style, font or data from another origin. Links on the client pass the same
  `src/shared/links.mjs` rule the server applies, with `web_base`, `link_hosts` and
  `session_hosts` from the read. `baton leg log` strips terminal escapes and every C0 and C1
  control but newline and tab (R-BTN-128).
- **Models.** Profiles, reports, readings' `detail`, course fields, resume records, hand-off
  documents and an earlier claimant's text reach a model only as quoted data, in their own file,
  never in instructions (R-BTN-144, R-BTN-152).
### 12.4 Same-site with the product

- **R-BTN-16 (same-site with the product).** `status: built` A Baton may share its registrable domain with
  origins that run untrusted code. So, on every host:
  - **Cookies.** Baton sets one cookie and reads no other: the dashboard's
    `__Host-baton_session` (living as long as the longest session bound to it, R-BTN-155), `__Host-` prefixed, host-only, `Secure`,
    `HttpOnly` and `SameSite=Strict`, so no other origin on the domain can set or shadow it. A
    second cookie, for a pending sign-in by code, is proposed
    ([people and dashboard, §3](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)).
  - **Headers.** Every response carries `Content-Security-Policy: default-src 'self';
    frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`,
    `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
    and `Cross-Origin-Resource-Policy: same-origin`; every response to a request a credential
    or a dashboard session authorizes, and every response that sets a cookie (`POST /v1/login`,
    R-BTN-155), also carries `Cache-Control: no-store`.
  - **Writes.** A state-changing request a dashboard session authorizes and `POST /v1/login`
    must carry `Content-Type: application/json` and an `Origin` equal to the tenant's origin
    (`BATON_ORIGIN`; locally `--origin`), else `forbidden`.
  - **Every session request.** Any request a dashboard session authorizes, reads included,
    carries an `Origin` equal to the origin when it carries one, and `Sec-Fetch-Site:
    same-origin` when it carries that header, else `forbidden`. This is a check on the
    session's API requests (reads included), not on public dashboard page loads. The
    session-assisted condition redirect falls back to the public page if the checks do not
    pass.
  - **Sessions.** When a request is a session's, and which routes it calls, is R-BTN-155's: the
    cookie with a header the page sets. Baton answers no CORS preflight, so no other origin sends
    that header.
    Cloudflare Access may stand in front of the dashboard; Baton never requires it and never reads
    its cookie. Baton verifies the assertion Access forwards, and that assertion alone
    authenticates `/v1/ui/*` only while no administrator key is configured (R-BTN-155). Where
    Access stands, it covers only the dashboard's pages (`/`, `/login`, every §11.4
    screen path, `/conditions/{condition}` (R-BTN-163)), `POST /v1/login` and
    `/v1/ui/*`; every other route authenticates each request itself or is public, and is called
    without an Access cookie.

### 12.5 The local host and bearers

- **R-BTN-158 (the local host, and bearers over `http`).** `status: partly B-46 B-300 B-392`
  - **Binding.** `baton server start` binds `127.0.0.1` unless `--host <address>` says otherwise.
    TLS is the operator's: a front (a reverse proxy, Tailscale serve) terminates it, and
    `--origin` names the front's origin, against which R-BTN-135's host check holds. A
    non-loopback `--host` requires an explicit `https` `--origin`. A non-loopback `http`
    origin gets no dashboard, because its cookie is `Secure`.
  - **Bearer transport.** The CLI and the runner send bearer credentials only to `https`
    or loopback `http` destinations and never follow redirects with them.
  - **Server-side detection (not built, B-46).**
    - the Cloudflare host refuses a bearer on a plain-`http` URL as `unauthenticated`;
    - an `http` listener refuses every bearer (API keys, MCP credentials, registration tokens, the
      dashboard cookie) as `unauthenticated` when the connection's peer is neither loopback nor
      the `--trusted-proxy`, whatever the origin says, and accepts SSH-signed requests from any
      peer;
    - either way, a bearer whose secret fully verifies is revoked at once (ending the session,
      for a cookie), because it crossed the network in clear, and raises
      `baton.bearer-over-http`. One that does not verify is only refused and counted in §2.3's
      failure buckets: an id or fingerprint alone, which is public, revokes nothing.
  - **The trusted proxy (not built, B-46).** `--trusted-proxy <address>`, naming the one front
    whose forwarded client address Baton reads, for the sign-in limits
    ([proposed](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)).
  - **File modes (not built, B-46).** At start the local host exits 2 on a group- or world-writable `--db`, secret
    file or directory, or a group- or world-readable secret file. It creates the database `0600`
    in a `0700` directory.
  - **Import** re-validates every row and refuses requests signed before the source's seal, as
    R-BTN-88 states.

### 12.6 Capability roles and links

- **R-BTN-157 (capability roles never reach a grant; links are bounded).** `status: built` Registration
  tokens' bounds — role `runner` only, uses, lifetime, re-keys and bursts — are R-BTN-117's.
  - **Roles never reach a grant.** A course file whose `capability_roles` (R-BTN-121) names
    `human-operator`, another role, a capability or `none` is held (R-BTN-69). A grant holds
    capabilities only: the CLI expands a role from the arena's latest accepted snapshot
    (`GET …/courses`), never the working tree. Before signing a `<type>:*` grant the CLI prints
    every course defining the type, and asks for confirmation when their definitions differ.
  - **Links.** A `link_hosts` link (R-BTN-112) is an `https` URL with no userinfo.
    `context-handoff` links and `handoff_url` pass R-BTN-113's or R-BTN-92's rule, or are dropped
    and logged.

### 12.7 Baton's GitHub App

- **The App** is optional: it is Baton's webhook source (R-BTN-73), and a delivery records a sync
  want (R-BTN-94) that a runner, a cron job or a CI schedule answers. Each tenant has its own,
  created by `baton admin github-app create` (R-BTN-57) and installed by an organisation owner on
  each arena's config repository and its `code_repos`.
  - **Permissions:** read-only Contents (`push`), Pull requests (`pull_request`,
    `pull_request_review`) and Issues (`issue_comment`). No Checks, and no Actions (not built,
    B-559): the App requests Actions: write today (`cli/githubApp.mjs`), for the dispatch below.
    Baton never reads repository content through it.
  - **No acting credential.** Baton holds no App private key and mints no installation token
    (not built, B-559). Built today, Baton holds the private key as the Worker secret
    `BATON_GITHUB_APP_KEY` and dispatches an arena's `sync_workflow`,
    and its owners' unblocked trigger (R-BTN-94); B-559
    builds the runner's poll of the want, then deletes dispatch and the key.

### 12.8 The arena policy and its guarantees

Baton specifies mechanisms, each with what it guarantees; an arena's **policy** chooses which
of them hold. The policy is Baton state, one document per arena, set by its owners and never
read from git. What a policy guarantees is computed from its values (R-BTN-189); a deployment
that depends on Baton requires guarantees by name and lists them as the policy's floors, which
Baton enforces.

The internal publisher operation receipt checks current authority (R-BTN-377); it adds no
policy knob or public action.

Built: one versioned policy document per arena, changed by compare-and-set under its
approvers and logged (R-BTN-188); the approvers, the refusal of a list no live credential can
satisfy, and break-glass; the guarantees computed over each version and
answered by the policy read, and floors, with `floor-violated` and the stop of an arena
whose floor is broken (R-BTN-189); human-only keys (`POST /v1/human-keys`, R-BTN-185); and a
work attestations (R-BTN-181), including a person's answer. The built document's knob
names, presets and guarantee names are those of `src/core/policy.ts`, which the tables below
do not match everywhere: the built code keeps as two lists
(`approvers.members`, `approvers.policy`), as the knob `human_identity` and as the owner settings
`pushers`, `runner_pushers`, `code_repos` and `scope_policy` what this section's `approvers`,
`forge_identities`, `code_repos` and `scope_policy` knobs hold (not built, B-560).
Proposed, in [the security proposal](../proposals/security.md) (B-136, B-137, B-140, B-141,
B-146): what enforces `merge.*`, `paths.*` and `tickets.created: proposed` — trusted
runners, the merge runner and the fact reader. Until those are
built, a guarantee that names such a knob reports the policy's values, not their enforcement.

**Baton's server is trusted.** Its compromise, or its Cloudflare account's, is recovered, not
resisted: Baton signs no outbox entry and no policy read and publishes no signing key, and a
trusted runner pins nothing and acts on Baton's record as Baton gives it. Who may tell Baton
something is the question every rule below answers.

**Runners are trusted; legs are not.** A runner, its host and the credentials it holds are
trusted: no guarantee holds against a compromised runner. What a guarantee holds against is
hostile legs, hostile pushers and hostile content, and only where the deployment keeps this duty,
which Baton cannot observe and checks nothing of (R-BTN-107):

- **No repository code runs in a runner's trust boundary.** Every leg, and every other call into
  repository code, runs through an executor that keeps it from the runner's key, secret, state
  and credentials — a call to the ticket source holding only its store's credential for that
  call, a read credential for a read and a write credential for a delivery (§4.5, R-BTN-171);
  and the runner runs no CLI or other code from a checkout it serves.
- **No leg holds a credential that reaches past its claim.** What a leg may push, open and post
  on a forge is confined, outside the leg, to its claim's ticket branches (R-BTN-107's
  `branches`), those branches' pull requests and their comments, in the repositories of its scope
  (§12.9). No leg holds the merge credential, any other credential of its runner's — the
  `credential:` values its course requires and its grant admits excepted, which the owner chose
  to hand that leg (R-BTN-144) — or the human's, or one that outlives the leg; and no job the forge runs from a ref a leg pushes holds
  the merge credential or any credential that reaches past the claim.
  No leg can reach a trusted runner's push URL (R-BTN-182); the deployment denies that reach
  independently of what it removes from the leg's environment.
- **Every leg starts afresh.** A leg's environment holds nothing of another run's but what the
  runner hands it: its checkout at the claim's commit and its inputs, which may carry an earlier
  run's text (a hand-off, a resume record) as data.
- **Where the policy sets `merge.trusted`, the forge admits only the merge credential and the
  human identity** (R-BTN-188's `forge_identities`) to the default branch and the tags.

Under the `builtin` executor (R-BTN-107), and any other that runs a leg in the runner's trust
boundary (an arena's own executor, one that hands legs to the session hosting the runner), the
first three are not kept, and Baton makes no security promise: a guarantee is then a statement about the policy's values, not a protection. The forge's
setup is the deployment owner's; `baton repo protect --print | --check` is a tool a person runs to
check it ([proposed](../proposals/security.md)), and nothing in Baton reads its result.

**Not observed by Baton.** Baton rules on a fact only when Baton, the forge's protection of the
default branch and the tags, or a trusted runner enforces it (R-BTN-188). It records what it is
told about everything else and verifies none of it:

- how a leg is kept apart and what confines its credentials (R-BTN-107): what a leg ran and
  could reach, a review leg and a trusted leg's override included;
- a runner's `concurrency` and who changes it on its host (R-BTN-375): whatever can act as the
  runner's OS user can, a leg under `builtin` included. What bounds a key's claims, a stolen key's
  or those of every key a leaked registration token registers (R-BTN-117), is its ceiling
  (R-BTN-4), which a runner never sets (R-BTN-58);
- where runners and their credentials live, and how their CLI is installed; whether a grant that
  names a trusted leg's capability belongs to a runner that can perform the action under R-BTN-182,
  and whether its forge gate admits only that runner and enforces the allowed push shapes;
- whether a forge gate in front of a pulled sync admits, of `/graphql`, only R-BTN-96's
  documents by their shared module's SHA-256 ids and within its variable bounds;
- custody of a human-only key, of a break-glass line and of the human identity's forge
  credential: an agent session that can use one is, to Baton and to the forge, the human;
- custody of the dashboard's sign-in — the Cloudflare Access configuration, a browser holding a
  session, and, under `human_key: any`, every key whose sign-in code opens a session that acts as
  `human`: whatever can
  open or drive such a session is, to Baton, a human (R-BTN-185);
- the forge beyond the default branch and the tags: its secrets, environments and privileged
  jobs, and what the forge runs from a ref a leg pushes;
- whether a human read what they approved.

Outside every guarantee as well: a change, or a review's findings, that persuade the reviewers
`merge.reviews` requires; a compromised runner, or a compromised host of runners or of what
confines a leg's credentials; a compromised forge; and a compromised Baton.

- **R-BTN-188 (the arena policy).** `status: partly B-145 B-147 B-580` Every rule about authority and trust that an agent must
  not change, and that Baton, the forge or a trusted runner enforces, is one knob of the
  arena's policy. A rule none of the three can enforce is not policy: it is the
  deployment's (§12.8).
  - **One versioned document.** The policy is a JSON document with one current version per
    arena. Each change is a new version in an append-only log (`repository_policies`):
    the document, its SHA-256 over RFC 8785 canonical JSON, the previous version's hash, the
    credential that made it, the approver class it met, the preset it applied if any, and the
    time. R-BTN-47's purge deletes the retired arena's entire log. `PUT /v1/owner/{repository}/policy {base_version, policy | preset}` (`baton owner policy
    set <file> | apply <preset>`) is a compare-and-set on `base_version` (`conflict` when stale);
    `baton owner policy show | diff | log` read it. Each change is logged `admin` with the
    versions and the knobs it changed, and is checked against the floors (R-BTN-189) and the
    current courses (R-BTN-181) in its transaction.
  - **Reading a stored policy with `outbox.forge-check`.** The current policy read omits the
    retired knob and returns the stored hash. This changes neither the stored document nor
    its version or guarantees. New policy writes naming that knob are refused `invalid-params`.
  - **Broader legacy policy conversion (B-293).** Only the current version is projected onto the current
    knob table, using that arena's live legacy floor rows (R-BTN-189). The policy read's
    effective hash is over the projected document. Historical reads use the stored documents
    and hashes, including for the history's knob diffs; they neither project versions nor attach
    today's floors to them. A migration validates each arena's current projection in one
    transaction and logs its old and effective hashes as an `admin` event when they differ or
    when the guarantee comparison (R-BTN-189) reports a held guarantee with no successor.
    Only a subsequent write authorised by the prior `approvers` appends a version; it
    links to the prior version's stored hash.
  - **No new authority from a projection.** Drop each knob B-189 retires (`approvers.trust`,
    every `refs.*`, `outbox.git`, `outbox.forge-check`, `inputs.board`), translating none. Drop
    `courier` from writer and deliverer lists; never translate it to `runner`. Read a missing legacy `outbox.source` with no deliverers. Carry the old
    answer restriction into `std:decision@1` without adding a writer: in particular a policy
    that required `inputs.answers: attestation` must still refuse ordinary owner answers.
    Compare effective permissions before and after, including defaults and fixed rules.
    Reject a projection that adds authority or leaves a policy that could not work, including
    an unsatisfiable approver list under the arena's `human_key`. The migration fails
    atomically and names the arena and the offending knob or floor. It changes no grant.
  - **One `approvers` list (not built, B-560).** A stored policy whose `approvers.members` and
    `approvers.policy` differ migrates only where one list implies the other, to the stricter of
    the two, which is at least as strict as each. Otherwise that arena is not migrated, both
    lists stay enforced, and the migration reports it for the owner. Each migration is logged as
    Baton's migration act.
  - **Previewing a policy change.** `dry_run: true` (`--dry-run` on `policy apply` or `policy set`)
    uses the same current version, approver and change validation as apply, but changes no
    policy and adds no policy audit event. `changed` lists the changed knobs; `guarantees`
    gives their projected result against the current arena facts. `trust_cleared` is kept as
    an empty compatibility field. On a change from `inputs.answers: git`
    to `attestation` with no human-only key admitted by the decision route (R-BTN-116),
    `stops.legs` lists the person legs that could take an answer from each live ticket's current
    station, including when another leg is queued, as `{ticket_id, leg}`. `stops.tickets` lists
    their distinct qualified ticket ids. This reports loss of the answer path, not loss of expiry
    or of other legs the ticket can take.
    `not_evaluated` names the effects this preview does not predict: `outbox-delivery`,
    `leg-attestation-requirements`, `trusted-merge` and `repos.unlisted`.
  - **Who may change it.** Every change to the policy, in any direction, needs an approver on the
    `approvers` list as it stands before the change; Baton never asks whether a change tightens
    or loosens. A change to `approvers` is authorised the same way, never by the list being
    written.
  - **The knobs and the presets.** The presets are the named columns below and `plain-git`,
    shipped with Baton; two stay, `cooperative` and `protected` (not built, B-560): a policy
    naming `plain-git` becomes `cooperative`, and one naming `protected-hardware` becomes
    `protected` with its `human_key`. The `cooperative` column is a new arena's policy on a forge, and
    `plain-git` where `forge` is `git`. `protected-hardware` equals `protected` except where its
    column says otherwise.

    | Knob | `cooperative` | `protected` | `protected-hardware` | Enforced by | Rule |
    |---|---|---|---|---|---|
    | `approvers` — every change to this policy, this list and `floors` included; adding or removing owners; adding, changing the `answers` of, or removing members (R-BTN-204); granting or revoking runner keys, setting a grant's capabilities and setting a runner key's ceiling, in the arenas R-BTN-58 names; adding or revoking sync keys; consenting to another arena's `code_repos` entry; minting registration tokens and delegated keys; every loosening of an R-BTN-66 setting and lifting a hold or a bar another credential set (R-BTN-186); every `baton ticket adopt` | `[owner]` | `[human]` | | Baton | R-BTN-58, R-BTN-93, R-BTN-117, R-BTN-130, R-BTN-140, R-BTN-186, R-BTN-189, R-BTN-39 |
    | `human_key` — the minimum for a human-only key acting on this arena, `any` or `hardware`; the instance's is a floor under it | `any` | `any` | `hardware` | Baton | R-BTN-185 |
    | `forge_identities` — `[{host?, id, class}]`: forge identities by immutable forge user id (R-BTN-138's kind; on `git`, the pusher identity the `pre-receive` hook logs), `host` defaulting to the arena's and required on a `git` arena; `class` is `pusher` (its words count as a pusher's, R-BTN-139), `runner` (its pushes are checked against the open claims, §12.9) or `human` (the **human identity**, at most one); a `(host, id)` pair appears in at most one entry, else `invalid-params` | `[]` | no value | no value | Baton, the sync, trusted runners | R-BTN-139, R-BTN-184, R-BTN-192, §12.9 |
    | `code_repos` — the code repositories the arena's tickets reach | `[]` | no value | no value | Baton, the sync | R-BTN-140 |
    | `scope_policy` — `report`, or `hold`: a `scope-exceeded` finding also holds its ticket | `report` | no value | no value | Baton | §12.9 |
    | `paths.protected` — the owner's protected paths, beside the computed floor | `[]` | `[]` | | trusted runners, the forge | R-BTN-184 |
    | `paths.control` — who lands a control path: `any`, `approval` (the merge leg, with a human's approval as a ticket path needs) or `human` | `any` | `human` | | trusted runners, the forge | R-BTN-184 |
    | `paths.tickets` — `any`, or `approval`: a ticket or goal change needs a human's approval | `any` | `approval` | | trusted runners | R-BTN-183, R-BTN-184 |
    | `merge.trusted` — merge legs are trusted legs, and no course commits to the default branch | `false` | `true` | | Baton, the forge | R-BTN-182 |
    | `merge.reviews` — `{count}`: the `std:review@1` a merge needs at its exact head, each from its own run of a `reads_only` review leg | `{count: 0}` | `{count: 2}` | | trusted runners | R-BTN-183 |
    | `merge.checks` — `optional` or `required`; enforcement waits on [B-140](../../tickets/B-140.mdx) | `optional` | `required` | | trusted runners | R-BTN-183 |
    | `merge.method` (proposed, B-267) — `merge` or `squash`; when absent, including in a stored policy predating the knob, the trusted CLI uses R-BTN-183's default | no value | no value | | trusted runners | R-BTN-183 |
    | `tickets.created` — how a ticket a runner's action creates, and a withdrawal, reach git: `filed` or `proposed` | `filed` | `proposed` | | Baton, trusted runners | R-BTN-165, R-BTN-171, R-BTN-180 |
    | `outbox.source` — `{deliverers}`: whether runners deliver the source kinds, `[runner]` or `[]` | `{deliverers: [runner]}` | `{deliverers: []}` | | Baton | R-BTN-171 |
    | `repos.unlisted` — whether an arena that lists no `code_repos` reaches its tickets' `repos:` entries by name: `by-name` or `none`; a stored version naming none reads as `by-name` | `by-name` | `none` | | Baton, the sync | R-BTN-140 |
    | `attestations` — `{<type>: writers}`: whose attestations about work count; an absent type admits no writer, except `std:evidence@1`, which a policy stored before it existed admits from `sync` (R-BTN-203); and a policy stored before writer `session` existed (B-328) admits `session` for `std:arrival@1` wherever it admits `sync` there (R-BTN-372) | each `std:` type's standard writer (R-BTN-181), `runner` for the holder's `std:arrival@1` and a deliverer's `std:effect@1`, `session` for a session claim's `std:arrival@1` (R-BTN-372), `sync` for the `std:git.*` types, `std:arrival@1`, `std:evidence@1` and `std:decision@1` (R-BTN-191), `member` for `std:decision@1` (R-BTN-204); no writer for `std:checks@1` (R-BTN-183) | as `cooperative`, except that `std:arrival@1` admits the fact reader's `service:` key once the owner names it (R-BTN-192) and never `sync` or `session`, and `std:decision@1` admits `human` alone | | Baton, trusted runners | R-BTN-181 |
    | `readings` — `{<resource> \| "*": {writers}}`: whose readings count for this arena; `*` covers every resource not listed; an absent entry admits no writer | `{"*": {writers: every writer R-BTN-76 lets report}}` | as `cooperative` | | Baton | R-BTN-76, R-BTN-181 |
    | `floors` — the guarantees no change to this policy may break | no value | no value | no value | Baton | R-BTN-189 |

    Owner settings outside the policy (§13.1) stay R-BTN-66 settings, whose loosening
    `approvers` governs (R-BTN-186).
  - **Applying a preset** preserves `floors`, `forge_identities`, `code_repos` and
    `scope_policy`, and writes the other knobs the preset has a value for. In `attestations` it
    keeps every `service:<fingerprint>` entry the document already names for a type the preset
    admits a `service:` key for (`std:arrival@1`). The stored document never
    names a preset, and no rule reads one.
  - **`plain-git`** is the `cooperative` column under the name an arena with a `git` config
    repository applies (R-BTN-92), which may apply `protected` or `protected-hardware` instead.
  - **A policy that could not work is refused** (`invalid-params`, naming the knob):
    - `merge.trusted` while `tickets.created` is `filed`: a withdrawal would be written to a
      default branch the forge admits no runner to (§12.8, R-BTN-180). A custom source whose
      store is this arena's config repository's default branch (an ejected markdown source) cannot
      deliver there under `merge.trusted` either; Baton cannot tell its store, and R-BTN-171's late
      conditions report what it fails to write;
    - on an arena whose ticket source is ejected (R-BTN-74), an `outbox.source` admitting no
      deliverer; the other way, a snapshot that ejects the source while `outbox.source` admits
      none is refused `snapshot-rejected`, the previous source staying in force;
    - `paths.control: human`, or an `attestations` entry admitting no `sync` for
      `std:arrival@1`, while `forge_identities` names no human identity;
    - a human identity, or any floor, while `code_repos` names an entry on a host other than
      the config repository's: one identity cannot be told from a pusher's across hosts.
      Adding such an entry is refused while either stands (R-BTN-140).
  - **Approvers.** `approvers` is a non-empty list; a credential is an approver when it matches
    an entry:
    - `owner`: any owner key of the arena, and its session; an administrator's key or
      session (R-BTN-57) matches an `owner` entry on every arena;
    - `human`: any `human_only` key that is an owner of the arena and meets `human_key`; and
      any dashboard session that acts as `human` (R-BTN-185) — an administrator's, an owner's or
      a member's — for an action its
      role may take, carrying R-BTN-185's security-key touch where `human_key` is `hardware`;
    - `key:<fingerprint>`: that one key while it is an owner of the arena, meeting
      `human_key` when it is a `human_only` key, and a session of that key.

    A session matches the entries its key matches, and `human` where it acts as `human`
    (R-BTN-185); a session never
    matches an entry for an action its role may not take.

    A key becomes an owner of an arena only by that arena's `approvers` action;
    registering a `human_only` key with the tenant makes it an owner of nothing. A delegated key
    (R-BTN-186) matches no entry. A list is **human-only** when every entry is `human` or names a
    `human_only` key; an action whose list is human-only is a **human gate**, for administrators
    too: an administrator performs it only with a `human_only` key the list admits, or in a
    session, as the entries above say.
  - **No gate without a key to open it.** Baton refuses a list no live credential can satisfy: a
    `key:` entry for a revoked, suspended or unknown key does not count, and a human-only list
    needs a `human_only` key meeting the resulting `human_key` among the arena's owners.
    Baton refuses removing an owner, revoking or suspending a key, and an instance switch of
    `human_key`, when a list would be left with no live credential to satisfy it
    (`unsatisfiable-approvers`, naming the list). An effective switch to `hardware` suspends
    nonqualifying human-only keys in the affected arena. The active minimum determines
    suspension without revoking the key in other arenas. A switch checks floor removal
    lists as well as policy approver lists.
  - **Break-glass.** A verified signature by a key in the host's `BATON_HUMAN_KEYS` configuration
    can satisfy a `human` entry on policy, floor and ownership changes, and can sign person
    answers, of an arena whose effective minimum it meets (R-BTN-185); a line that does not
    meet `hardware` satisfies nothing on an arena that requires it. Configuration alone does
    not make it an owner or count toward keeping an approver list satisfiable. No other owner
    route admits a key by its break-glass status. These lines are set outside Baton and are the
    only recovery from a lost key.
- **R-BTN-189 (guarantees and floors).** `status: partly B-145 B-147 B-189`
  - **A guarantee** is a named condition over the policy and the facts its cells name, defined here, and held or broken for
    each version. A deployment defines its own guarantees in its own specification, out of these
    and of what it enforces itself; Baton knows only these. A version or a `floors` entry naming
    any other guarantee is refused `invalid-params`.

    | Guarantee | Promises | Holds when |
    |---|---|---|
    | `control-paths-human` | no control path (R-BTN-184) changes without a human landing it | the landing condition, and `paths.control` is `human` |
    | `tickets-approved` | no ticket or goal changes, and no ticket a runner creates is filed, without a human approval of that file: a `std:approval@1`, or the human's merge of the PR carrying it | the landing condition; `paths.tickets` is `approval`; `attestations` admits only `human` for `std:approval@1`; and the last accepted post's ticket source is the markdown source (`source.kind: markdown`, R-BTN-74) |
    | `independent-review` | a change the merge leg lands has at least two reviews of its exact head, each from its own run of a `reads_only` review leg (R-BTN-183); what the human merges by hand, the human has reviewed | the landing condition; `merge.reviews.count` ≥ 2; and `attestations` admits only `baton` for `std:review@1` and `std:wrote@1` |
    | `human-gates` | no owner's agent session, and no delegated key, changes owners, members, grants and their capabilities, or the policy, so long as the custody §12.8 lists as not observed holds (R-BTN-185) | `approvers` is a human-only list |
    | `human-gates-hardware` | what `human-gates` promises, and every human approval carries the touch of a hardware key Baton has verified, so it rests on custody of that key, not of a key file or of the sign-in | `human-gates`'s condition; the arena's `human_key` is `hardware`; and a `human_only` owner key of the arena meets `hardware` (R-BTN-185) |
    | `board-from-trusted` | nothing a trusted leg acts on comes from a board post's word or from git verdicts | the landing condition, and the `attestations` entries admit no `sync` writer for `std:arrival@1` or `std:decision@1`, and only `human` for `std:decision@1` |

    Neither `merge.checks` nor `std:checks@1` is a condition of any guarantee (R-BTN-183).
    A cell may name a fact beside the policy's values (`human-gates-hardware`'s owner key).
    Wherever Baton computes a guarantee (the policy read, a floor, a migration), it evaluates the
    whole cell at that moment, so a version's guarantees can change with no new version.

    Every guarantee holds against hostile legs, pushers and content where the deployment keeps
    §12.8's duty, within what its knobs' enforcers enforce and nothing §12.8's lists exclude;
    none holds against a compromised runner. Each but `human-gates` and `human-gates-hardware`
    rests on the **landing condition** — `merge.trusted`, `tickets.created` is `proposed`, and `paths.control` is not
    `any` — under which a change reaches the default branch only through the merge leg
    (R-BTN-183) or the human identity's own merge (R-BTN-180), and the courses and
    configuration the merge leg's checks rest on never land by those checks alone. Against an injected owner's agent, one holds only together with
    `human-gates`: an `owner` approver can add a member or admit a trusted leg's capability on a
    grant, which no other guarantee constrains. The `protected` preset holds all but
    `human-gates-hardware`, and `protected-hardware` all six once a key can meet `hardware`.
  - **Floors.** The policy's `floors` knob lists guarantees by name. Setting it is a policy change
    like any other, refused when a listed guarantee's conditions are not met by the
    document after the change. From then on Baton refuses any policy change after which a
    guarantee the list **in force before the change** names would not be met (`floor-violated`,
    naming the guarantee), whoever asks: a version that drops a guarantee from `floors` and
    breaks it is refused, so a shortening is its own version, made while the guarantee still
    holds. A consumer reads the `floors` list and the computed `guarantees`, never a floor's name
    alone.
  - **Comparing legacy guarantees.** Compare policy conditions on the same arena facts.
    Compare `control-paths-human`, `tickets-approved`, `independent-review`,
    `board-from-trusted`, `human-gates` and `human-gates-hardware` by name. A held comparable
    guarantee becoming broken stops the migration, even if unfloored. `signed-authorship` has no
    migration successor. Report each such held guarantee that was not floored in the
    arena's migration audit; it does not by itself prevent migration. A floor naming the
    retired `no-runner-lands` or `trusted-domain-separate` is dropped, not compared (B-189; the
    history's *Migrations the implementation still carries*). This comparison does not replace
    R-BTN-188's check against widening authority.
  - **Legacy floors.** Project the union of the guarantees the named rows list, each by its
    name. A floor keeps its guarantee's name, provided its conditions and removal restriction are
    preserved. A floor naming a guarantee with no successor, or one whose conditions are unmet,
    stops migration.
    The prior `approvers` gate must imply the old `remove_by` gate not only now but in
    every allowed later version that retains the floor. Reject a floor if the document cannot
    preserve that restriction: `[human]` today does not preserve `remove_by: human` if a later
    version can keep the floor and switch to `[owner]`. Likewise a later `[human]` could
    admit a break-glass key that is not an owner, so `remove_by: owner` is not inherently
    redundant either. Do not clear a floor on the arena's behalf.
  - **A broken floor stops the arena, in Baton.** While a guarantee `floors` names is broken,
    Baton offers and accepts no claim or advance on any ticket that reaches the arena, the arena's
    own or naming its config repository in a `repos:` entry with reach (rule `floor`,
    `floor-broken`), and sends every running claim on such a ticket a `release` with reason `floor`,
    which ends it `released:floor`. Baton enforces this itself, never by asking runners.
  - **The read.** `GET /v1/repositories/{repository}/policy` answers owners, administrators and
    keys granted on the arena with `{repository, version, hash, policy, guarantees: {<name>:
    held | broken}, floors, at, valid_until}`. The response is unsigned; `valid_until` equals `at` for CLI 0.1.3 and
    0.1.4 compatibility, not as a validity guarantee. A trusted runner and a deployment's
    audit read the same route, each with its own key. `held` says the guarantee's conditions are met as
    R-BTN-189 evaluates them, never that the deployment keeps §12.8's duty, which Baton cannot see:
    under `builtin` a held guarantee protects nothing.
- **R-BTN-180 (what lands on the default branch).** `status: partly B-140 B-147 B-189`
  - **No runner role and no domain.** Every grant is a runner's. Which runner may take a trusted
    leg is rule `trusted`'s (R-BTN-182, [proposed](../proposals/security.md)), by the
    capability the leg requires; the `approvers` approver names it only on the grants of
    runners that can perform that leg's action under R-BTN-182, which Baton cannot check (§12.8). Baton
    labels no grant with a domain and compares no two runs by where they ran: review is
    independent because each review is its own `reads_only` run of the exact head (R-BTN-183).
  - **Nothing requires a leg to write the default branch or a tag.** Claims, status and course
    history are Baton's, and the standard courses commit work on the ticket's branch. The
    cooperative `create-pr` merge stub may fast-forward the tested default tip to the tested
    candidate, using the merge leg's existing access (R-BTN-131). Under `merge.trusted`, no course commits to the default branch and
    `merge` legs are trusted legs (R-BTN-182). Under `tickets.created: proposed`, nothing writes
    a ticket file on the default branch directly: a ticket a runner's action would create
    (R-BTN-165) and a withdrawal (R-BTN-171) are proposed on a branch and land by a
    human's approval ([proposed](../proposals/security.md)). So the forge can admit only the
    merge credential and the human identity to the default branch and the tags (§12.8).
  - **Baton's refs.** `refs/baton/*` is open to every writer, and Baton reads nothing from it
    that a trusted leg acts on; `baton-legs/*` is open to every runner and the human
    (R-BTN-190).
- **R-BTN-181 (attestations: typed statements about work or about a resource).** `status: partly B-338 B-485 B-487` A typed
  statement Baton stores, which a leg may require: a review, a check run, a human's approval, a
  provider's remaining quota. Attestations differ only in their subject and their writer; an
  attestation about a resource instance is a **reading** (R-BTN-76).
  - **Writers.** Baton records an attestation's writer from the credential that posted it:
    - `human`: a `human_only` key that is an owner of the attestation's arena, or a
      break-glass line (R-BTN-188), and a dashboard session as R-BTN-185 says;
    - `owner`: any owner key or owner's session, an owner's agent included;
    - `member`: a member key or member's session (R-BTN-204);
    - `baton`: Baton itself, from events it verified;
    - `instrument`: a probe key; `runner`: a runner credential, a trusted runner's included;
      `session`: the holder of a session claim, on the arrival its move carries (R-BTN-372);
      `admin`: an administrator;
    - `sync` (R-BTN-191);
    - `duty:notifier`: a runner key with the arena's current notifier duty, for `std:notified@1`
      alone (R-BTN-209).

    An MCP attestation records its credential's driver beside the writer, never as a writer class.
    A person's MCP credential uses its approving session's live role, or `session` for a claim
    arrival (R-BTN-372); it never writes as `human`. A delegated key writes no attestation.

    Only that notifier writes `std:notified@1`. Only the repository's sync key or CI identity
    posts `std:roster@1`, never a machine key that can post a board. On plain git a `service:`
    key the policy admits may post the roster instead (R-BTN-66). Other policy writer entries
    cannot widen either standard writer restriction.

    `std:roster@1` has the arena as its subject. On a forge it rides the accepted board
    observation in `roster_attestation: {type, value}`, not the ticket attestation list.
    On plain git, the host signs `POST /v1/sync/roster?repository=…` with a registered probe key
    admitted as `service:<fingerprint>` for this type; it need not be allowed to post a board.
    The latest record is exported for audit, not restored on import (R-BTN-88).

    Any of them is also `service:<fingerprint>` for its own key, so a policy entry can name one
    key (a trusted runner or a probe key). A keyless token is not a `service:` key.
  - **Authenticated by the request.** An attestation is a statement by the credential that posted
    it (R-BTN-13, R-BTN-159; the sync's by its board post's authentication, R-BTN-191) and
    carries no signature of its own. It counts only while its writer's key, and for a `baton`
    attestation the attested runner key, is unrevoked. For a keyless session claim arrival Baton
    instead records the authenticated person, the verified forge identity of the opening sign-in
    and, for an arrival, the person-held claim and run. Baton checks at posting that the session
    or MCP credential is live and the person is the current eligible holder; to count the record as
    evidence later, the same identity must still be verified for that non-retired person and
    eligible on the arena's current roster (R-BTN-66). The claim and run identify the arrival;
    their completion, or ordinary session or token expiry, does not invalidate historical
    evidence. Loss of eligibility stops it counting as evidence but does not undo a transition
    already recorded. A keyless writer acquires no owner, member, `service:` or `human` writer.
  - **A person's answer.** `POST /v1/repositories/{repository}/attestations` (`baton decision
    answer`, the dashboard; R-BTN-127) takes a `std:decision@1` (R-BTN-116) from an owner of the
    arena, a member whose `answers` hold the leg's `asks` label (R-BTN-204) or a human-only
    key that is an owner of the arena or a break-glass line (R-BTN-188), each by its key or, for an owner or a member, its session (R-BTN-155, R-BTN-185); where the policy admits none of the writers it carries — under
    `human` alone, an owner's or member's key — it is refused `forbidden`, as is a member's
    answer to a label it does not hold. An
    administrator's key or session and a delegated key write none (R-BTN-57, R-BTN-130).
    A person's MCP credential may answer as its live owner or member role only where the policy
    admits that role and the label check passes; the `human`-only entry admits no token.
  - **Whose attestations count is the policy's to say** (R-BTN-188), never the course's. Baton
    admits, for a type `merge` or a trusted leg acts on, only `human`, `baton` and
    `service:<fingerprint>` keys the owner names — never an owner key or a runner grant as such. Readings are advice (R-BTN-76). It checks this both ways: a policy change is
    refused when it would admit another writer for a type a current course's trusted leg
    requires, and a course whose trusted leg requires a type the policy admits another writer for
    is refused at the snapshot that posts it, the previous course version staying in force.
  - **Work records.** The write and revoke routes take key-authenticated requests only;
    the owner-session caller is deferred to [B-507](../../tickets/B-507.mdx). Within an arena,
    a subject names the qualified ticket and optionally a
    `head`, `ref`, or `run`. Values match their named schema and fit in 4 KiB. Repeating the
    same `(writer, type, subject, nonce)` returns the original id. New records supersede only
    the same type, subject, writer class and attested key. That key is the posting key, or for
    a Baton record the attested runner key (`std:wrote@1`) or run id (`std:review@1`). Sync
    supersession is R-BTN-191's. A record is in force until it lapses, is revoked, or is
    superseded; revocation never restores the earlier record. Use does not consume it.
  - **Coverage observations.** `std:coverage@1` is a work record for the ticket alone, accepted
    only from a signing service key the arena explicitly names for this type and which passes
    the service-writer role check. No preset admits a writer by default. Its bounded value
    contains the mapping revision, registration revision, covered indices in the sorted
    repository reach, result, known-open flag, digest and observation time (R-BTN-131). The
    registration revision binds the ordered reach to the registered forges, origins and pinned
    identities. Baton requires every repository listed on the stored ticket to resolve within
    current reach; lost access does not shrink the mapping. While any mapping is unresolved,
    Baton refuses new coverage records and returns no live coverage. Baton checks the revision
    independently of the preview against the current registration, records the authenticated
    key as the source, and requires expiry no more than five minutes from observation. It does
    not replace a later observation from that key with an older one. A preview uses the
    existing attestation read with `type=std:coverage@1`,
    `live=1`, `subject` and `mapping_revision`. It never posts evidence or supplies a digest.
    On each read Baton rechecks registration, source admission and expiry. Missing, stale,
    contradictory or mismatched coverage returns `coverage: null`, as does partial coverage
    unless it establishes known open work. That partial report names the covered repositories
    and reports `known_open: true` with `result: unknown`. Historical records are
    not current coverage. Comparing two accepted live observations checks scope, mapping and
    coverage before comparing the result and digest. A fresh reading of the same facts matches;
    a changed result or digest does not. A match covers only those accepted observations, not
    a lock on future forge state. The record is not a leg requirement or an arrival.
  - **Work requirements.** A leg's `requires.attestations` names a `type` and `subject: work`;
    `head: true` requires the exact work head from R-BTN-191. Optional `writers` intersects
    the policy list. Every `where` test on the value must pass against its literal `value` or
    resolved `leg_input`, using `eq`, `in`, `glob`, `superset-of`, `gte` or `lte`. `count`
    defaults to one; `distinct` counts different values of the named field. `binds` defaults
    to `gate`. `missing` defaults to `block` for gates and `allow` for advice. A trusted leg
    takes neither advice nor `missing: allow`. Unmet requirements name `missing`,
    `other-subject`, `writer-not-allowed`, `lapsed`, `revoked` or `failed-where`; see R-BTN-75
    for blocks and rule 1 for refusal. Rule 1 reads the stored rows; a finishing advance
    updates the destination's rows with the same resolved inputs it will hand out, including
    outputs posted in that advance. A refusal rolls those updates and outputs back. Accepted
    overrides of attestation advice are logged (R-BTN-45).
  - **Run binding.** `run: this` binds to the next run of that leg on that ticket. Baton
    reserves its id before authorization and exposes it in the ticket detail's
    `work_run_reservations` (`leg`, `run_id`). Starting the leg uses that id and reserves a
    fresh one; evidence for the previous id cannot authorize the next run. Requirements on
    readings remain [proposed](../proposals/security.md).
  - **Baton's records.** `std:wrote@1` records a writing run's observed start and reported end
    commit, and its runner key. A reported range waits for an authenticated observation of
    that exact end as the ticket's work head or as its close (R-BTN-191).
    `std:review@1` records a
    `reads_only` run of the observed head only on its `approves` outcome, with its run id and
    runner key. `approves: true` selects the first `to` outcome; a station name selects that
    outcome explicitly. The start must match the checkout head reported at run start. A
    writing run may start from the authenticated base reported before the first PR.
  - **Other standard schemas.** `std:checks@1` names the passed `commands`; a policy-named
    check service may post it. `std:approval@1` and `std:branch-deletion@1` carry `paths`,
    `blobs` and `view`. Registering a schema does not grant authority to write it or implement
    the leg that acts on it.
  - **Baton's own state.** Work records leave in the owner-state export for audit but do not
    return on import (R-BTN-88). Lost attestations fail closed.
- **R-BTN-191 (every statement Baton receives about the work is an attestation).** `status: partly B-116 B-452` Baton takes
  facts about work in one way: as attestations (R-BTN-181), whoever states them. What else
  reaches it is a **command**: a request to change Baton's own state (a claim, an `advance` or
  end, a heartbeat, an owner's or administrator's action), which Baton accepts or refuses by its
  gates. Attestations differ only in their writer, and the policy's `attestations` entry for each
  type (R-BTN-188) decides whose count.
  - **One writer class** joins R-BTN-181's: `sync`, the credential that posted the board (a sync
    key, the registered CI identity, or a machine key, R-BTN-93), for what it read from git and
    the forge in one run. Its attestations ride in the board post (§4.4, `attestations`), are
    accepted or refused with it, and are authenticated by it.
  - **A person's answer** is always a `std:decision@1` attestation. The person writes it
    (R-BTN-181) or the sync attests the answer the ticket shows; which counts is the policy's: an
    entry admitting `sync` is an answer in git, one admitting only `human`, `owner` or `member`
    is an answer in Baton (R-BTN-116). An attestation of a type Baton does not read is kept as evidence
    and recorded `arrival-unapplied` (R-BTN-39).
  - R-BTN-203 decides which board credentials carry `std:decision@1`, `std:arrival@1` and
    `std:evidence@1`. The same restriction applies to `std:work-head@1` used for head binding.
    The board may carry up to one such fact per
    ticket and at most 10,000 for tickets not in `closed`, independently of the count and byte limits on
    other attestations. The default observer reports the unique open work PR head as
    `{head}`, or, with no matching open PR, its observed default-branch commit as
    `{head, base: true}`. A base is only a writing run's start, not a head for a gate,
    review, or write end. For plain git the same fact can include `closes`, up to the 90 most
    recent ticket-close commit ids the observer read from that ticket's default-branch history.
    A close settles only a reported write end at that exact commit for that ticket; it is not a
    head for a gate or review. The snapshot that closes a ticket may also carry `{head, base: true,
    closes}` for that ticket, with a nonempty `closes` list. Baton settles those writes before
    removing the live ticket, keeping the records for audit without recording a work head.
    An observation without a unique work head provides no head to bind.
    Stored sync facts supersede by type and subject across
    posting credentials; a fact's reference, when present, is part of its subject. The
    `std:git.evidence@1` schema is `{claim, evidence, found}`: `evidence` is the exact
    string named by the end. `std:git.implied@1`, `std:git.readiness@1`, `std:git.output@1`
    and `std:git.commit@1` also have standard schemas. The holder's `std:arrival@1` and a
    deliverer's `std:effect@1` remain
    [proposed](../proposals/security.md).
- **R-BTN-192 (the fact reader).** `status: partly B-403` A fact reader posts `std:arrival@1`
  to the work-record route (R-BTN-181) with an SSH signature from a `service:` key named in
  that arena's `attestations` entry for the type. No other writer class can post an arrival
  on this route. The subject binds the arena's ticket and the value's `ref` (the PR URL for
  a service `pr-merged` fact). With a fresh nonce the same key repeating that subject gets
  the id of its record still in force, or records a new arrival if none is in force. A service
  arrival cannot supply a next leg, so Baton refuses one on a verdict-mapped leg that has no
  fixed verdict. Baton judges placement by R-BTN-39; deferred candidates are checked separately,
  and only a still-in-force record from a writer that still counts may move the ticket. The forge
  reader itself is not built.
- **R-BTN-182 (trusted runners).** `status: specified B-140 B-189 B-266` A trusted runner's grant
  names the capability a leg marked `trusted: true` requires exactly (rule `trusted`). The only
  non-human credential able to perform that leg's action is held by the runner's host or by a
  forge gate that serves only that runner. Both are inside the same trust boundary. No leg's
  environment holds the credential. What a trusted runner claims, runs and re-checks before it acts
  is [proposed](../proposals/security.md) (B-140).
  - **Gate-backed Git writes.** `BATON_TRUSTED_PUSH_URL` or the startup flag `--trusted-push-url`
    provides the runner's host-side push URL per config repository, including local endpoints.
    The CLI consults the setting only
    when performing a trusted leg routed to the runner by rule `trusted`. Ordinary legs and
    other runner operations do not use it. The CLI never takes this URL from repository content,
    a ticket or a leg. With a URL configured, the trusted runner holds no forge credential of its
    own and sends none to the push URL: its REST reads carry R-BTN-369's token file, which holds the gate's
    own token and never a forge credential, to the base URL, a forge gate that holds the
    forge's credential, and its trusted Git writes use the
    push URL, never R-BTN-369's git base.
  - All trusted Git writes to that repository use the configured URL: the merge, a proposal branch
    and its merge, a foreign-commit reset and a branch deletion. The CLI performs the same checks
    before pushing and uses the same ref updates, including the base-pinned compare-and-swap in
    R-BTN-183. A remote refusal fails the leg with the remote's message. The CLI neither retries
    with a different push shape nor falls back to another remote. Closure requires no Git write (R-BTN-74).
- **R-BTN-183 (review input and what the merge runner merges).** `status: partly B-140 B-189` A domain that runs the
  branch's code is one of its writers. Baton records what the deployment declares; the
  deployment makes it true. The writer attestations and what the merge runner requires at a
  PR's exact head are [proposed](../proposals/security.md) (B-140).
  - **Merge method (B-267, proposed).** The trusted runner's CLI uses `merge.method` from the
    policy (R-BTN-188) when set. Otherwise it uses its built-in default, `merge`. It does not
    infer a method from forge settings, contributing guides, the course, a ticket or a leg.
    This does not change the cooperative merge leg. The method changes the commit's parents
    only; it is not a condition of any guarantee (R-BTN-189). See
    [what the merge runner merges](../proposals/security.md#8-what-the-merge-runner-merges-r-btn-183-proposed).
  - **Read-only agents (B-141).** A deployment can mark a runner leg `reads_only: true`.
    The runner passes that declaration to the stub and as a hint to the executor (R-BTN-107).
    A deployment installs compatible stubs when opting in. The runner rejects older stubs
    (no `readsOnly: true` export), and the shipped stub checks the pinned graph and refuses an
    opted-in leg when an older runner omits the read-only context. Deployment-owned course code selects the review commit
    through its snapshot override: pass `ctx.review_head`, an exact commit id already present in
    the config repository's object store, when calling `standard(ctx)`. The stub reads that store
    even when the claim clone does not have the object. It never infers the head from a checkout or
    branch name. Replay does not run these legs until it records the review
    input. No standard course opts in.
  - **The workspace.** The agent starts in a temporary directory outside the checkout, with
    `review.diff` from the snapshot and review head's merge base to the review head, and the
    changed regular blobs under `changes/` as non-executable files. No git metadata, symlink,
    submodule or branch harness configuration is extracted. The ticket and leg instructions
    come from the claim's source and control snapshot, not the review head. For a versioned
    ticket this requires the verified source text, even when the ticket also has a path. The stub removes
    the workspace when the agent call ends.
  - **The launch.** The stub takes the harness and model from the snapshot's agent command
    (or the host fallback in R-BTN-131) and builds the command itself. Native settings come
    from the same settings commit: OpenCode's root and `.opencode/` JSON/JSONC supply model,
    default agent, declarative agents and providers; Claude's `.claude/settings.json` supplies
    model and language. The explicit command's model wins. The stub does not forward native
    permission, plugin, hook or MCP settings. No wrapper, project
    configuration from the review head, auto-approval or bypass is passed on. It allows file
    reads and searches only: OpenCode 2.2.3 or newer in the 2.x series uses a standalone
    invocation and a deny-by-default tool policy; Claude Code uses a bare invocation with only
    `Read`, `Glob` and `Grep`. Unsupported agent commands fail. This is a harness restriction,
    not an OS sandbox: the deployment must trust the installed harness, host configuration
    and snapshot course code, and must not grant higher-precedence tool policy overrides.
- **R-BTN-184 (protected paths).** `status: partly B-140 B-189` The policy's `paths.protected`, beside a floor Baton computes
  that no course or owner removes, in two classes: **control paths** — courses (their `course.json`, station functions and
  selectors, R-BTN-205), workflows, agent
  configuration, the ticket source and what the owner declares — and **tickets and goals**. The
  floor's entries, its glob grammar, how each class lands and a leg's own progress lines are
  [proposed](../proposals/security.md) (B-140).
- **R-BTN-185 (human-only credentials and human sessions).** `status: partly B-340` A human gate — a `human`
  attestation or its revocation, and every action whose approver list in the arena's policy
  is human-only (R-BTN-188) — is satisfied by a human-only key's own signature, or by a person's
  dashboard session that acts as `human` (below): a person using the dashboard is a human, and
  under `any` the sign-in that opened the session says whether it proves one. A human's merge is the forge's,
  recognised by the policy's human identity (R-BTN-188).
  - **Provenance is not a human gate.** For R-BTN-194, the deployment may set
    `BATON_PROVENANCE_IDENTITIES` in the Worker bindings or the local host's configuration.
    It is a JSON object keyed by lowercase full repository name on GitHub, for example
    `{"example-org/example-repo":{"human":123,"owner_agent":456}}`. Each pair must have two
    distinct positive safe integer GitHub user IDs; an invalid pair or missing entry confers
    neither label, and unreadable configuration leaves all actors unclassified. Only the
    deployment may set it; a repository push, board post, owner policy (including
    `human_identity`) or delegated key cannot set the labels. The deployment keeps the
    human-only account's credential out of agent sessions; Baton cannot observe that custody.
  - **The human-only key** is an SSH key registered `human_only` and used for nothing else. A
    tenant's first is a line of the host's `BATON_HUMAN_KEYS` configuration, as administrators
    are (R-BTN-57), never registered over the API; each later one is registered with a signature
    by an existing one (`baton human-key add`, R-BTN-127; `POST /v1/human-keys`), and any is
    revoked only with a `human_only` key, within R-BTN-188's *No gate without a key*.
  - **`BATON_HUMAN_KEY`** is an instance setting, read at start, default `any`. The only other
    value is `hardware`; an invalid value refuses startup. The effective minimum is the
    stricter of this floor and the arena policy's `human_key` (R-BTN-188). A `human_only`
    key that does not meet the effective minimum cannot satisfy it. Under `any` a
    human-only list is a custody promise: Baton cannot tell a key an agent session can use, so
    `human-gates` rests on that custody, and only `human-gates-hardware` claims a key Baton has
    verified (R-BTN-189).
  - **Hardware enrollment.** Baton accepts packed ES256 FIDO attestation for a non-backup
    P-256 credential. The host sets `BATON_FIDO_ATTESTERS` to the space-separated base64
    uncompressed P-256 public points of trusted attestation signers. Baton checks the
    attestation signature, binding the credential id and public key to the relying party
    and signed presence and user verification flags. For SSH the relying party is the
    key's application and the attested public point must match the SSH key. The host's
    human key or a live qualifying key approves enrollment; the new key proves possession
    with a touch and user verification. An `sk-*` type, host line or opaque marker proves
    nothing on its own. Baton keeps the verified public attestation and requires presence
    and user verification on requests signed with an enrolled key. Removing an attestation
    pin makes its enrollments ineligible for `hardware`. Test pins are admitted only under
    the test bindings.
  - **What is signed is shown first.** For a signed approval the CLI prints the canonical
    request fields and the readable body before asking the key to sign. For FIDO-key writes
    it requires an eight-character code derived from that exact view and signature base,
    typed on the local terminal. The server independently verifies the authenticator's proof.
  - **A session is a human, as strongly as its sign-in proves.** An administrator's, owner's or
    member's session (R-BTN-155) acts as `human` beside its key's role. Under `human_key: any` it
    does so only when a Cloudflare Access sign-in bound to its key (R-BTN-155's
    `ACCESS_IDENTITIES`) or a code a `human_only` key binds opened it; the keyless Access mode of
    R-BTN-155 opens no session and acts as no `human`; one an ordinary key's one-time link or sign-in code opened
    carries only that key's proof, acts as its key's role, never as `human`, and satisfies no
    human-only list; and a sign-in path not named here, a forge sign-in included, proves no human. Under `hardware` every
    session acts as `human`, each human act carrying the touch below. A session that acts as
    `human` has its attestations recorded with writer `human` and its role, and whether the act
    carried the touch below, except that an untouched act of a session an ordinary key's link or
    code opened is recorded with its role only; a policy entry admitting either
    counts them, an untouched one as `human` only while the arena's `human_key` is `any`.
    Which approver entries it matches is R-BTN-188's. It gains no action its role lacks.
    Baton cannot tell a browser a person drives from one an agent drives, so under `any` whoever
    can open a session through Cloudflare Access or with a `human_only` key can act as a human: a
    promise about the deployment's sign-in, as a human-only key's custody is.
    **Not built** (B-340): a session acting as `human`, and Baton recording which sign-in opened
    it; until then a session acts as its key's role only.
  - **Under `hardware`**, every act of a session that a `human` entry or a `key:` entry naming a
    `human_only` key admits, and every act it records with writer `human`, also carries a WebAuthn
    assertion, whichever entry the act matches (a `human_only` owner key's session included);
    without a valid one it is refused `forbidden`.
    - **The credential** is registered for one key of a person role by a human-only key's
      signature, that human-only key an owner of the arena (or a break-glass line,
      R-BTN-188) meeting its `human_key`, and with an attestation that meets what `hardware`
      requires of a human-only key. The verifier yields the credential id, public point, and RP hash
      for the assertion verifier; an SSH attestation for an SSH application is not browser
      registration. It is suspended and revoked with its signing key.
    - **The assertion** answers a challenge Baton issued for that session, action and
      parameters (`POST /v1/ui/human-challenge`, §14), used once and valid for two minutes; Baton checks its relying party against
      the tenant's host, its origin against `BATON_ORIGIN`, its type and user presence, that
      the credential is registered for the session's key, and that its signing human-only key is,
      at the act, an owner of the act's arena (or a break-glass line) meeting its
      `human_key`.

    The registration and the assertion are not built (B-340).
  - **The owner's agent** is a principal (§12.1): an owner key not `human_only`, used without a
    session. It acts as `owner`, never as `human`. An OAuth approval is no session and satisfies
    no human-only `approvers` list.
- **R-BTN-186 (authority by credential, not channel).** `status: partly B-124` An action is available on every surface (the
  CLI, the API, the dashboard, MCP) to the principals its `callers` list (R-BTN-129), and to no other;
  a surface lacks an action only for a mechanical reason the registry names. A surface carries
  each person's role: the CLI by the person's key, the dashboard by a session of that key, for an
  administrator, an owner and a member alike (R-BTN-155). A role a surface cannot carry is no
  mechanical reason: it is a defect in that surface.
  - **Key-only acts.** Four kinds of act are taken with the key itself, never through a session,
    and the registry names them as it names a mechanical reason: opening or extending a session
    (a login link, binding a sign-in code); confirming a session's act; minting a bearer
    credential (an API key, a registration token, a delegated key by `owner mcp-key create`); and the
    tenant's export and import. An MCP client's OAuth approval in a session is R-BTN-130's, and
    is confirmed by the key (R-BTN-155). A session that could take them would outlive its key's role, its Access line and its
    confirmation.
  - **A delegated key** (an agent-driven MCP credential, R-BTN-130) acts as an owner of its arena, never as
    `human`, for the actions listed at its minting, and may **tighten, and undo its own
    tightenings**: add a hold or a bar, stop a leg, cancel a ticket; and lift a hold it set or a
    bar it added. Everything else stays the owner's. In particular it never loosens what
    another credential set; never routes, adopts or expedites; never resolves a
    condition, whose restart may end what another set or (`park` on `baton.stalled`) set a hold
    it could not lift (R-BTN-163); never writes an attestation or answers a person's leg; never
    holds credential management (`api_keys`); never sets
    or changes `unblocked_trigger` (until B-559), in either direction; and never performs an action
    `approvers` governs. This is the one rule of what a delegated key may do; each
    registry entry's `delegated` value derives from it, and R-BTN-130 exposes over MCP exactly
    what those values admit (R-BTN-129).
  - **Loosening** what another credential set — lifting another's hold, removing or narrowing
    another's bar, any change that loosens an R-BTN-66 setting — is an `approvers` approver's
    (R-BTN-188): an owner's under `[owner]`, a human's under a human-only list. A setting
    loosens when a change sets or changes `retry`, `runner_faults`, `transcript_repos`,
    `artifact_buckets` or `unblocked_trigger`, lowers `exhausted_retry_s`, turns `api_keys` on,
    turns `require_signed_control` off (until B-263 removes it), or removes or narrows a
    `required_bars` entry (until B-552); and, until B-560 moves them into the policy, when it
    turns `scope_policy` from `hold` to `report`, removes a `runner_pushers` login, or adds a
    `pushers` or `code_repos` entry. Tightening is open to any owner credential.
- **R-BTN-187 (what Baton trusts from a board post).** `status: partly B-137` Who may post the board is R-BTN-93's,
  and whether what a post read from git counts is its `attestations` entries
  (R-BTN-188, R-BTN-191). A sync credential is limited to 60 observation
  allocations and, separately, 60 board requests (including refused posts) per UTC hour.
  CI tokens for the same arena share one credential's quota. Over quota is `rate-limited`
  (HTTP 429). Two or more expired reservations by the same credential on a UTC day are listed
  under Needs you (R-BTN-163) for that day (R-BTN-62).
  On a head move while `paths.control` is not `any`, Baton reports control changes from the
  recorded push chain (R-BTN-73, R-BTN-194), not the board. It matches the directly named
  control paths in [the protected paths proposal](../proposals/security.md#9-protected-paths-r-btn-184-proposed),
  not paths discovered by reading files. A gap or truncated delivery is `pusher-unknown`, not
  evidence of unchanged control paths. Needs you (R-BTN-163) lists the latest reported move to a head for
  seven days, with up to sixteen changed paths and the number omitted. This is a report, not a
  refusal or a course accounting claim (§12.9).

### 12.9 A leg's scope

A leg's scope is its ticket's arena's config repository and the `repos:` entries that have reach
(R-BTN-140), each by its whole forge path (a GitLab subgroup's `group/sub/repo` names its repository
by all three segments). The claim answer carries it, and the executor receives it with the ticket's
branches (R-BTN-107), so a deployment can confine the leg's forge reach to it (§12.8): a push
outside the scope then never lands. Two reports say what a leg did outside it where one does:

- **The runner's audit is a cooperative aid, not a control.** At each leg's end the runner reads
  the refs the leg's window moved in the config repository's checkout, after the leg's close and
  hand-off have run, so a push either of them made is the leg's too. A tracking ref that appeared or
  moved names a push only when the window's reflog entries say so (`update by push`); a fetch names
  nothing. Each push is mapped to the repository its remote's URL points at (the whole forge path),
  and the actions outside the scope are reported with the claim, on the advance or end that finishes
  the leg (R-BTN-106) — at most sixteen actions, with the count of any beyond them, and the report's
  own shape-drops counted beside them, logged `scope-invalid`, never a refusal. The audit runs as
  the runner's OS user, so a hostile leg can defeat it.
- **The scope cross-check is the control.** Every push delivery (R-BTN-73) whose pusher the
  policy of the pushed repository's arena names in `forge_identities` with class `runner` (R-BTN-188)
  is checked against the claims open at the time — a claim still holding its ticket as rule 3 reads it (active, or
  completed and unconfirmed, or reaped fence-pending), so the delivery of a final push (R-BTN-8)
  that lands after the claim's `end()` still finds the claim that covers it. A push to a
  repository no open claim's scope covers records an `unclaimed-write` finding.
- **Findings.** Each finding is one open row per shape. The ticket page shows `scope-exceeded`
  findings, and the arena's Sync screen shows ticketless `unclaimed-write` findings to an administrator.
  A finding stays open until resolved — the acknowledgement that it was looked at, logged `scope-resolved`. Under the policy's
  `scope_policy: hold`, a `scope-exceeded` finding also holds its ticket until an owner lifts
  the hold (R-BTN-12).

A third finding, `out-of-course` — a control path changed on the default branch by a push no
course accounts for — and two more kinds of audit action are
[proposed](../proposals/security.md).

**The forge gate** enforces a leg's forge reach from its own configuration and the grants its
runners register. It does not ask Baton for a leg's scope or to confirm that its claim exists.

### 12.10 Sealed personal secrets

- **R-BTN-208 (write-only personal secrets).** `status: specified B-486 B-487 B-488`
  A person seals a secret on their machine; only an authorized notifier can read it. Baton stores
  metadata and ciphertext, never plaintext or the decryption key (R-BTN-53). The recipient keys are the SSH runner keys currently granted the notifier duty in that arena
  (R-BTN-209); changing the duty is an `approvers` act (R-BTN-188).

  `baton secret set <name> --purpose <purpose>` reads the value from stdin — never from the command
  line, where a shell keeps it, and without echo when stdin is a terminal — and for each arena the
  person is on (or the one `--repo` names):

  1. **Builds the bundle**, canonical JSON: `{v: 1, baton, person, arena, name, purpose, version,
     value, signed_at}`, `baton` the instance's origin. `version` is one more than the highest
     version Baton has ever held for that person, arena and name, deletions included.
  2. **Signs it** with the person's SSH key, `ssh-keygen -Y sign -n baton-secret` (through
     `ssh-agent` where the key is there), so a signature made for anything else does not verify.
  3. **Encrypts bundle and signature together** with age to every notifier key the arena lists,
     ASCII-armoured.
  4. **Uploads** `{name, purpose, version, recipients, inner_hash, ciphertext}`, `inner_hash` the
     SHA-256 of the signed bundle, the request signed with the person's SSH key as every request is
     (R-BTN-13). Secrets are set only by a person's SSH key, never by an MCP credential of either driver.

  Baton refuses an upload whose `version` is not greater than every version it has held for that
  name, and one whose `recipients` are not exactly the arena's current notifier keys; it stores the
  rest as given. It cannot check the signature or the contents: they are inside the ciphertext.

  `baton secret list` shows each name, purpose, version, recipients and update time; `baton secret
  rm <name>` deletes one, leaving a tombstone of its version so the next is higher. Nothing shows a
  value.

  **Rotation.**

  - **Adding a notifier key.** The arena's approvers grant the key the notifier duty. A notifier holding a current
    key fetches each of the arena's secrets, decrypts it, and re-encrypts **the same signed bundle**
    to the new list: `version` and `inner_hash` stay, the person's signature stays valid inside.
    Baton accepts a re-encryption only from a notifier key on the current list, only with the version
    and `inner_hash` it holds, and only while that is still the secret's newest version; it records a
    `rewrapped` event.
  - **Removing one** is the same, to the shorter list.

  **Read projections and audit.**

  - **The person**: their own secrets' metadata, their preferences, their channels.
  - **A notifier key on the arena's list**: ciphertext, channel verification bindings (R-BTN-207)
    and preferences of that arena's people — those on its roster and its owners' people — plus
    the arena's due entries, with their session links. Ciphertext and bindings are scoped to that arena.
  - **Owners and administrators**: through their own reads, who an entry will reach and on which
    kinds of channel, never a contact identifier or ciphertext. An owner who adds a notifier key of
    their own reads all a notifier reads (R-BTN-208).
  - **No other runner key, no other person, no delegated credential** reads any of it.
  - **Events** record each set, overwrite, delete, re-encryption, verification and notifier key
    change, with the person, the name and the version — never a value, never a contact identifier.
  - **Retirement** deletes a person's sealed secrets, channels and preferences; the version
    tombstones stay. No retired version is accepted again.

  **Trust and recovery.**

  - **Whoever controls the notifier key list can read secrets.** The CLI seals to the list Baton
    serves, and honest notifiers re-encrypt every secret to the list Baton serves. So an owner who
    adds a notifier key whose private half they hold, or a compromised Baton that lists a key of its
    own, can read every secret sealed or re-encrypted from then on — and every channel, preference
    and due entry, session links included, that a notifier reads. The fix — the CLI and notifiers
    confirming list changes out of band, and each person told when their secrets' recipients change
    — is in the [hardening proposal](../proposals/hardening.md).
  - **A compromised Baton can forge a person's secret.** Notifiers check signatures against the SSH
    keys Baton says a person holds, so a Baton that adds a key of its own to a person can sign and
    seal a secret in their name — redirecting their notifications, which carry session links, to a
    topic it reads. Baton's own server is trusted and its compromise recovered from, not resisted
    ([architecture](../../docs/context/architecture.mdx), *Four nouns at the boundary*).
  - **A fresh notifier can be replayed to.** The rollback check rests on the highest version a
    notifier has seen, kept on its host: a new or re-keyed notifier has seen none, so a compromised
    Baton can serve it an older signed version, or one the person deleted. Durable marks carried
    across rotation, and tombstones the person signs, are in the [hardening proposal](../proposals/hardening.md).
  - **An administrator can enter as a person once.** An administrator mints the attach code for a
    person's first key where nothing else lets the person in (plain git); the person is told on their
    verified channels, and an administrator who keeps the code for themselves acts as that person.
  - **What leaks in the clear:** each secret's name, purpose, version and size (age does not pad).

  **Recovery.** Replace every notifier key; have every person **change** each secret at its source — a
  new ntfy topic, a new webhook — and seal the new one, since sealing a leaked value again protects
  nothing; and read the events for notifier keys and person keys added that nobody meant to add.
