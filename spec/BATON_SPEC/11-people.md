---
title: "11. People: administrators, owners, members and their surfaces"
description: "Three kinds of people act in a tenant: its administrators, and each arena's owners and members."
---
## 11. People: administrators, owners, members and their surfaces

Three kinds of people act in a tenant: its **administrators**, and each arena's **owners**
and **members**. Each acts through the CLI and the dashboard, which offer a person the same
actions (R-BTN-186). What every principal may do is in the principal table (§12.1). The action
registry, MCP, members, owners' and members' dashboard sessions and the screens' contents are not
built; their design is [the people and dashboard proposal](../proposals/people-and-dashboard.md).

### 11.1 Keys

- **R-BTN-13 (SSH keys and signed requests).** `status: partly R3-1213 B-483 B-487`
  - **Keys.** An SSH key is one of `ssh-ed25519`, `ecdsa-sha2-nistp256`,
    `sk-ssh-ed25519@openssh.com` or `sk-ecdsa-sha2-nistp256@openssh.com`. Baton stores only the
    public key; a credential's id is its fingerprint (`SHA256:…`). A credential is valid in one
    tenant (R-BTN-137).
  - Person-key attachment and notifier requests use this same signature profile (R-BTN-206, R-BTN-209).
  - **Runners.** A runner credential registers under one name — a machine's hostname, or a
    cloud environment's name shared by its containers — unique in the tenant, one key per name.
    What it may do is in its grants (R-BTN-58). Refused `forbidden`: a heartbeat under another
    name, and a course of an arena no grant of its key covers (a retired arena's
    course is dropped instead, R-BTN-47).
  - **Revocation.** Revoking a key sets `revoked_at`; every runner it registered stops at its
    next call.
  - **The signature profile.** Every signed call carries an RFC 9421 `Signature-Input` and
    `Signature`, with exactly one signature label.
    - Components, exactly: `@method`, `@authority`, `@path`, `@query` and `content-digest`
      (`sha-256` of the body; a request with no body carries the empty string's digest). Baton
      recomputes `Content-Digest`.
    - Parameters, exactly: `created`, `nonce` (128 random bits), `keyid` (the fingerprint) and
      `tag="baton-request"`. `expires` and `alg` are refused.
    - The value is an SSHSIG (OpenSSH `PROTOCOL.sshsig`) over the signature base, in the
      namespace `baton-request`, hash `sha256` or `sha512`, whose embedded public key is the one
      `keyid` names.
    - Both hosts verify with WebCrypto (Ed25519, P-256). An `sk-` signature must carry the
      user-presence flag; its counter is not checked.
  - **Refused `unauthenticated`:** `created` more than 5 minutes from Baton's clock; an
    `@authority` other than the tenant origin's (its host, and its port when not the scheme's
    default); a nonce already seen for that key within 11 minutes (`request_nonces`); an unknown
    or revoked key.
  - **Signing.** Signers sign through `ssh-agent` or the key file and never write the private
    key to a log or transcript.

- **R-BTN-159 (an SSH key or an API key).** `status: partly B-8 B-483` An administrator, an owner and a runner each hold
  either an SSH key, whose every request is signed (R-BTN-13), or an API key, sent as a bearer.
  Role, grants, revocation and the one-role rule (§12.1) are the same for both kinds. The kinds
  differ only as this rule says.
  - **Where only an SSH key serves.** Sync, probe and `human_only`
    (R-BTN-185) keys are SSH keys, and so is a runner's that takes a trusted leg (rule
    `trusted`, R-BTN-182); a sync may use a CI identity instead (R-BTN-93). An API-key
    runner never syncs or delivers (R-BTN-171): `/v1/sync/*`, `/v1/probe/*` and
    `/v1/runner/outbox/*` accept no API key.
  - **The key.** `baton key create FILE` writes `bak_<id>_<secret>` (64 random bits of id, 256
    of secret, hex) to `FILE` (mode 0600) and its **public line** `bak_<id> sha256:<SHA-256 of
    the key> [comment]` to `FILE.pub`. Nothing is sent. The key's fingerprint is `bak_<id>`.
    Baton can mint a runner's API key instead, returned once: through a registration token
    (R-BTN-117), or `baton owner grant add --api-key --name <name>` (`POST
    /v1/owner/{repository}/grants {name, api_key: true, capabilities}`).
  - **Personal SSH keys.** Attachment and sealing use SSH signatures (R-BTN-206, R-BTN-208);
    neither turns an API key into an SSH key or changes any existing role.
  - **Where it is registered.** Wherever an SSH public key goes for that role: a
    `BATON_ADMIN_KEYS` line (`--admin-keys` locally), an owner key, a member key, a grant's
    `public_key`.
  - **How it is sent.** `Authorization: Bearer <key>` in place of a signature, on `/v1/admin/*`,
    `/v1/owner/*`, `/v1/runner/*` and the arena reads; a runner adds its secret
    (R-BTN-14). The CLI selects the key file by R-BTN-127; a runner can also take the key
    directly from `BATON_KEY`. R-BTN-158 governs transport. Baton hashes the key and compares
    every byte with the hash on the public line its fingerprint names. An unknown fingerprint,
    a wrong secret or a malformed bearer is `unauthenticated`.
  - **Signing proxies.** On a route accepting an API key, Baton authenticates that bearer
    even when a proxy adds a single `web-bot-auth` signature covering `@authority` and
    `signature-agent`. The proxy supplies no authority. The signature must have one matching
    label in both headers, a single tag, a `Signature-Agent` header and no `Content-Digest`
    header or component. Other signature headers take precedence under R-BTN-13; a failed
    signature never triggers a retry with a bearer.
  - **Records and revocation.** Acts are recorded as `admin:bak_<id>`, `owner:bak_<id>` or
    `member:bak_<id>`. A runner's, owner's or member's key of either kind stops at its next call
    after `baton admin key revoke` (R-BTN-57); an administrator's stops when its line leaves
    `BATON_ADMIN_KEYS`.
  - **Lifetime.** An API-key runner credential lives at most 90 days and ends after 7 days
    without an authenticated call (a token-registered one per R-BTN-117, if sooner). An
    administrator's, owner's or member's API key lasts until it is revoked or its line removed. The
    arena setting `api_keys: false` (R-BTN-66) refuses API-key runners on that arena.
  - **Legacy runner cutover (S-BTN-450).** From installation, Baton records successful claims
    by their arena and successful heartbeats by the arenas whose courses they declare, attributed
    to the authenticated bearer or `BATON_KEYS` seed credential. Keep the last activity and the
    last observation of each eligible declared capability in each arena, without reconstructing
    past declarations from the runner's current settings. An administrator may freeze the plan
    only after 30 days of collection. Only arenas observed in the preceding 30 days enter the
    plan; each scope is the intersection of eligible observations in that window and authority
    at freeze. An empty declaration can still establish arena activity. Drain claims that the
    frozen plan would no longer admit before freezing.
  - The operator makes an API key on the runner host and an administrator binds its public line
    to one legacy credential. A successor starts a new session and receives independent arena
    grants, atomically, with `accepted_at` set to the freeze time. Recheck policy and narrower
    authority before provisioning; no revocation is undone and retries neither change acceptance
    nor create a second successor. Do not copy SSH-only duties, exceptional capabilities or
    stronger concurrency. Owners review each active migrated grant in Needs you; confirmation
    closes review without changing access, and revocation also denies the predecessor in that
    arena. The administrator sees the fleet's inventory and each owner sees only their arena.
  - Overlap lasts at least 30 days from freeze. The legacy bearer obeys `api_keys: false` like
    an API key during overlap; a seed still signs. No successor grant is provisioned in an arena
    that disables API keys. An operator drains the legacy session without transferring its lease,
    secret or fence and verifies the successor in each migrated arena. Retirement is an explicit
    administrator act after every known legacy scope has a successful successor heartbeat and
    has drained, or has been explicitly retired, and all migrated grants have been reviewed.
    After retirement, both legacy paths refuse on either host even if old configuration remains.
    Ordinary SSH grants and registration tokens are unchanged. This replaces the earlier
    bearer-key migration plan in the history. See the [operator runbook](../../docs/runner-credential-cutover.mdx).

### 11.2 Administrators, owners and members

- **R-BTN-57 (administrators: whoever controls the deployment).** `status: partly B-483 B-580`
  - **The root of trust.** Whoever can deploy a Baton or set its secrets can replace its code,
    so that control is the root of trust (R-BTN-136). Where `ACCESS_IDENTITIES` binds an email
    (R-BTN-155), whoever can make the deployment's Cloudflare Access application assert that
    email — its administrators, the identity providers it admits and the factors they accept —
    holds the bound key's session too: a second root, which the deployment configures and Baton
    cannot see. Baton adds no other. A tenant's
    administrators are the lines of its `BATON_ADMIN_KEYS` secret, each an SSH public key or an
    API key's public line (R-BTN-159), written through the secret sink (R-BTN-136); locally, the
    file `--admin-keys` names. An administrator's powers end at its tenant.
  - **Identity providers.** The deployment registers an OAuth client per forge host it serves
    and, for tracker OAuth verification, per tracker provider it serves. The deployment holds
    those client secrets in the secret sink (R-BTN-136); they are not forge credentials for
    reading the roster or for writing git (R-BTN-66, R-BTN-155, R-BTN-206).
  - **Powers.** An administrator calls `/v1/admin/*`: the `admin` commands of R-BTN-127's table,
    each owned by the rule its row cites. It reads tenant state, any claim's leg runs included
    (R-BTN-128), and the whole state in one request, `GET /v1/admin/state`, built of the
    functions the entity reads use (R-BTN-179), with no session. The personal-state projection
    is R-BTN-208's. Each act is an `admin` event.
  - **Grants and owners.** Making or changing a grant, setting a runner key's ceiling (R-BTN-58),
    changing a key's hostname and adding an owner are
    `approvers` actions (R-BTN-188). An administrator sets the ceiling of any key a grant binds,
    `admin key ceiling <fingerprint> <n>` or `--max-claims` on `admin grant`, whichever arenas
    grant it, under the same lists as an owner's request (R-BTN-58); a key no grant binds is
    `not-found`. An administrator key's request is
    `forbidden` where that list is human-only, since an administrator key is never `human_only` (§12.1); an
    administrator's session that acts as `human` is a human (R-BTN-185).
  - **Revocation.** An administrator revokes any key at once but an administrator's. Revoking
    an owner key removes it from every arena it owns, the last owner included (an
    administrator then adds one with `owner_keys_add`), and revoking a member key removes it
    from every arena it is a member of (R-BTN-204). A revocation that would leave an
    approver list unsatisfiable is refused `unsatisfiable-approvers` (R-BTN-188). An administrator's key is removed only from the secret (`baton admin keys
    set`); `admin key revoke` naming one is `invalid-params`.
  - **One management path.** `baton admin …` and `baton owner …` call the same validated
    functions (`src/core/admin.ts`) on both hosts. There is no other path.
  - **Creating the GitHub App.** `baton admin github-app create --org <org>` creates the
    tenant's App (§12.7) by GitHub's manifest flow, with `public: false`, the webhook URL
    `<BATON_ORIGIN>/v1/github/webhook`, R-BTN-73's events and §12.7's permissions.
    - It listens on `127.0.0.1` only, on a random port and path, and accepts exactly one
      callback carrying its 128-bit `state`.
    - It writes nothing unless the created App's `owner.login` is `--org`, its permissions and
      events equal the manifest's and its webhook URL is the origin's; on a mismatch it prints
      the App's settings URL for deletion.
    - It writes the App's id and webhook secret, and its private key while Baton dispatches
      (§12.7), through the secret sink, never to the terminal or a repository file, and prints
      the installation link. An organisation
      owner installs the App; no Baton key can.

- **R-BTN-58 (arena owners).** `status: partly B-580 B-486 B-487`
  - **Owners act for one arena.** Each arena has owner keys
    (`repository_owners`), SSH or API (R-BTN-159). An owner calls `/v1/owner/{repository}/*`
    and acts for that arena only; owning one arena confers nothing on another. Its
    commands are the `owner`, `ticket`, `leg`, `decision` and `repo` rows of R-BTN-127's table,
    each owned by the rule its row cites. The last owner is never removed by an owner.
  - **Grants carry the power.** A grant (`runner_grants`) gives one runner key access to one
    arena: the capabilities it may use there (a capability, or a whole type `<type>:*`,
    R-BTN-121; never a role name, R-BTN-157) and whether interactions are delivered to it
    (R-BTN-163). A
    key's capabilities live in each grant, not on the key, so what one arena's owners
    grant reaches only that arena's tickets (rules 4 and 7, R-BTN-45). A grant bounds
    which statements count for an arena; it confers no ability, and `human-operator` is
    admitted like any other capability.
  - **A key's ceiling is the key's.** A runner key's ceiling (R-BTN-4) is one number, whatever
    arenas grant it. An owner sets it with `baton owner key ceiling <repository> <fingerprint>
    <n>` (proposed: B-580), naming a key with an unrevoked grant on `<repository>`, or with
    `--max-claims <n>` on a grant there (the API-key form of a grant included). A key without
    such a grant, an unknown key and a key no grant binds are answered alike, `not-found`. The
    request is allowed only when the owner key making it (a session's, its key's, R-BTN-155)
    owns every other arena where the key holds a grant in force (R-BTN-146); otherwise it is `forbidden`,
    naming no arena the grants read does not already name (R-BTN-179), and an administrator sets
    it (R-BTN-57). It is an `approvers` action (R-BTN-188) of `<repository>` and of each of
    those arenas, and must satisfy every one of their lists; where no one request can, the
    ceiling changes only after the key's grant in an arena whose list it cannot satisfy is
    revoked. A grant whose `--max-claims` is refused is refused whole, writing nothing. Each
    change is an `admin` event in each of those arenas, carrying the number before and after. An owner granting a key whose ceiling is set takes it as it is: the grant's
    reply and the grants read show it.
  - **Re-grants change only what they name.** Updating a live grant keeps its capabilities,
    `deliver_interactions`, the key's `label` and the key's ceiling when omitted. `--capabilities`
    replaces the list (an empty list clears it); `--add-capabilities` and `--remove-capabilities`
    edit the list by capability name, may be used together for distinct capabilities, and
    cannot be combined with replacement. `--deliver-interactions` and `--no-deliver-interactions`
    set the opt-in explicitly. `--label` updates the runner key's label; only an administrator
    can change it when the key is also granted to another arena. The signed grant command
    prints the before and after values from the same write;
    a new or revoked grant has no live before value. Omitted capabilities on a new or revoked
    grant start empty, and its interaction delivery starts off (R-BTN-163).
  - **Notifier duty and cutover (not built: B-486, B-487).** Adding or removing the notifier
    duty on an SSH runner key's grant requires explicit authorization under that arena's
    `approvers` list (R-BTN-188). A new grant starts without the duty unless explicitly
    authorized; a replacement key also needs explicit authorization of its own. Until cutover,
    `deliver_interactions` authorizes only R-BTN-163's legacy interaction-link poll. At cutover,
    Baton discards the old flag values without migrating any into a duty, retires the CLI flags
    and rejects grant writes specifying `deliver_interactions`. The legacy poll no longer
    confers link access; notification delivery follows R-BTN-209. A grant that only had legacy
    delivery has no notifier access and its key is not a sealing recipient (R-BTN-208).
  - **A key's hostname** binds as R-BTN-146 says and is unique in the tenant. A later grant
    naming another hostname for the key is refused `conflict`; only an administrator changes
    it.
  - **Runner key replacement.** `baton owner grant --replace <fingerprint> --key <pub>` moves a
    live grant to a fresh key in one transaction, preserving hostname, label, capabilities, the
    key's ceiling and interaction delivery. It uses `POST /v1/owner/{repository}/grants` and the
    arena's `approvers` list (R-BTN-188), like an ordinary grant. It retires the
    old credential. An owner cannot use this to
    replace a seeded, token-issued or shared key; the old key must be scoped to this arena.
    With `--runner-key-file` and `--new-runner-key`, the CLI also switches the local credential
    symlink after Baton confirms the replacement. The idle runner uses the new local key at its
    next heartbeat; the private half never leaves the host.

- **R-BTN-204 (arena members).** `status: specified B-338`
  - **Members read and answer for one arena.** An arena's members
    (`repository_members`) are keys its owners add with `baton owner member add <repository>
    <pub> --answers <label,…>` (`POST /v1/owner/{repository}/members`), change with `owner member
    answers` and remove with `owner member remove` (destructive, §12.2). Adding, changing and
    removing a member are `approvers` actions (R-BTN-188). A member key is an SSH or API
    key (R-BTN-159) holding the `member` role (§12.1); being a member of one arena confers
    nothing on another, and one key may be a member of several.
  - **What a member may do.** A member calls the reads §14 lists for a *reader* of its arena
    and for a member (the board and a leg's runs among them; not the owners' grants and policy
    log, which list the arena's credentials and the policy's history), and answers a person leg whose `asks` label (R-BTN-116) is one of its `answers`,
    as writer `member` (R-BTN-181). It may hold a session claim (R-BTN-372) and read the
    operator work (R-BTN-373). It holds no other action: no grant, owner, hold, bar,
    override, resolve, route, sync, setting, policy or credential.
  - **The label is the course's.** A leg's `asks` label is written in its course file, so which
    member's answer counts is as strong as that file: where courses are a control path that lands
    only by a human's approval (R-BTN-184), so is the label; elsewhere a pusher who can change the
    course can change who answers, as it can change the course's legs (§12's *Pushers are
    legitimate*).
  - **Ending.** A member key stops acting for an arena at its next call after `owner member
    remove` there; its revocation everywhere is R-BTN-57's, and its sessions' end R-BTN-155's.
    Its acts are recorded as `member:<fingerprint>`.
  - **Where its answers count.** Where the policy's `attestations` entry for `std:decision@1`
    admits `member` (R-BTN-188, whose table gives the presets' defaults); a policy stored before
    members existed admits it once an owner adds `member` to it.

### 11.3 The actions, the CLI and MCP

- **R-BTN-129 (principals, scopes and effects).** `status: partly B-25 B-422 B-424 B-483 B-485 B-487` Every route and command is an action: an id,
  the principals that may call it with their scopes, and an effect.
  - **Principals.** `administrator`, `owner`, `member` (a member key, R-BTN-204), `session` (a
    dashboard session carrying its opening key's role or the roster scope of its forge sign-in,
    R-BTN-155),
    `runner`, `probe` (a probe key), `sync`, `token` (a
    registration token), `webhook` (the GitHub App's signature), `forge` (the forge verifier,
    not a person's forge sign-in),
    `human` (a `human_only` key, R-BTN-185) and `public` (no credential). §12.1 says how each
    authenticates and what it may do.
  - **Scopes.** `instance` (this tenant; no action is the operator's, R-BTN-136), `repository`
    (an arena the credential can act on by live key role, grant or roster,
    narrowed by the action and any MCP consent), `claim-holder` (the authenticated key
    or person holds the lease and the credential admits the action) and `own` (the caller's own
    records, credentials or outbox entries as the action allows).
  - **Effect** is `read`, `write` or `destructive` (§12.2).
  - **Ids.** An action is named in R-BTN-127's nouns, with dots: `leg.stop`, `ticket.expedite`,
    `owner.owner.add`, `runner.heartbeat`.
  - **Refusals.** A caller the action does not list is refused as §12.1 says. Under `/v1`, a
    request matching no action is `404 not-found`.
  - **The registry.** One file of actions from which the router, the CLI's help, the
    dashboard's controls, MCP's tools and `GET /v1/actions` will be generated, under one
    `authorize`, is not built (B-422):
    [the proposal, §1](../proposals/people-and-dashboard.md#1-the-action-registry). Until it
    is, §14 lists each route with its callers and R-BTN-127's table each command.

- **R-BTN-127 (the CLI is a tree of nouns and verbs).** `status: partly B-22 B-23 B-353 B-355 B-330 B-332`
  - **Grammar.** Every command is `baton <noun> <verb> [<arguments>] [<flags>]`; the only
    top-level verbs are `help` and `version`. Under `owner` and `admin`, a verb that acts on a
    kind of thing is two words, `<thing> <act>`, the thing singular (`owner policy apply`,
    `admin repo add`), plural only where the act replaces or ends the whole set (`admin keys
    set`, `owner settings set`); a verb on the whole instance or on
    the caller's own session is one word (`admin freeze`, `admin open`). The sidecar (§8.1)
    and `baton-activity` (§9.9) are separate binaries, not commands of this tree.
  - **Every command is in the table below.** A rule that names a command cites this one. A
    command calls the action of its name (`owner grant add` calls `owner.grant.add`) unless its
    row names another, and signs as the first of that action's callers it has a key for. A
    row or a verb marked *proposed* is a command of a design that is not built; the page it
    links holds the design.
  - **Released operator commands.** CI checks the command and flag surface under the `owner`
    and `admin` nouns against the npm artifact at the version in `package.json`. If it differs,
    the change requires a new version. While that version is unpublished, CI compares against
    the PR's base or, on a push to main, the revision before the entire push. If that revision
    names the same version, any surface change still requires a bump. This check does not publish.
  - **Keys.** For owner API calls and arena reads, `--proxy-bearer` selects a proxy-supplied
    API key (R-BTN-159). It excludes `-i` and sends the `BATON_OWNER_KEY` placeholder only to
    the HTTPS origin configured by `BATON_URL` (or the default), port 443, without following
    redirects. The proxy substitutes the key; a missing placeholder or a literal API key fails
    before the request. Proxy mode ignores `BATON_KEY_FILE`.
    - When a command needs a key file, it uses `-i <file>` if given, else `BATON_KEY_FILE`.
      The final fallback is the key `keys.json` maps to the role for the origin called
      (R-BTN-137; this lookup is not built yet). A blank `BATON_KEY_FILE` counts as unset.
      A blank `-i` argument is an error. If the file cannot be used or Baton refuses its key,
      the CLI never tries another key. Setting the variable alone does not turn local help
      into a keyed request or token registration into a runner key replacement.
    - A human-only key may be configured only where its custody allows (R-BTN-185), else
      given as `-i`. A command whose caller is an approver list looks up the roles the list
      in force names (R-BTN-188). No key for a required role exits 2, naming the role, `-i`
      and `BATON_KEY_FILE`.
  - **The arenas the CLI knows.** `~/.config/baton/homes.json` holds the CLI's saved entries:
    `{default?: <name>, homes: {<name>: {origin, repository, checkout?}}}`, each an arena on an
    origin and, optionally, a checkout of it, the name matching an arena id's pattern
    (R-BTN-47) and defaulting to the arena id. An entry grants nothing: every request is
    signed and checked as without it.
    - The arena in force is `--home <name|path>` (a value containing `/` or naming an existing
      directory is a path, read as its checkout), then `BATON_HOME`, then the file's `default`.
    - It supplies the arena an omitted `<repository>` names, the arena a bare ticket
      id is read in, and the origin where `--url` and `BATON_URL` are absent. A `<repository>`
      positional or a qualified ticket id always wins.
    - The CLI exits 2 where the origin of the arena in force differs from `--url` or `BATON_URL`,
      naming both, and where the file names arenas, none is in force and the command needs an
      arena, listing them.
    - `home add` with `--checkout` reads the origin from the checkout's `.baton/baton.json`
      `baton_url` (R-BTN-56) and refuses an `--origin` that differs; without `--checkout`,
      `--origin` is required. `home use` refuses an unknown name.
    - `baton run` and `baton runner start` take `--home` as a checkout: a name resolves to its
      entry's `checkout`, and an entry with none exits 2.
    - B-358 renames these in one cut, gated by the client-version floor (R-BTN-197), with no
      alias: an entry becomes a profile, its `repository` an arena, and the flags become
      `--arena` (an arena id), `--checkout` (a path) and `--profile` (a saved entry). The same
      cut retires the old `/v1/repositories` routes and the `repository` response field that
      R-BTN-371 serves beside the `arena` names today; no alias is kept past it.
  - **Naming an arena and a leg.** `<repository>` is omitted where the key file maps one
    arena, the arena in force names one, or the ticket names it. `<ticket>` is a qualified
    id, or a local id unique among the signing key's arenas where no arena is in force;
    one matching several exits 2, listing the qualified matches. `<leg>` defaults to the
    running leg, else the queued leg, else the most recent; `--run <n>` defaults to the latest.
  - **Inside a leg.** The channel verbs act on the leg whose socket `BATON_SOCKET` names and
    take no ticket; outside a leg they exit 2, "not inside a leg".
  - **Help.** The shipped help commands are listed in the table. Generic help is proposed:
    `baton help [<noun> [<verb>]]`, `--help` on a noun or a
    command, and an unknown verb print that level: a noun's verbs with their summaries, or one
    command's arguments, flags, summary and example. An unknown word suggests the nearest name.
    Every command that reads a route takes `--json` and prints the route's JSON as is; the
    operator writes in the table also take `--json`. The specified but unbuilt `leg log
    --json` prints frames as JSON lines.
  - **Public vocabulary.** `vocabulary show` explains a displayed singular, plural,
    quoted phrase or implementation name case-insensitively. It prints the meaning,
    mapping and active syntax or the reason a term is display-only. This is a local
    lookup: it reads no key, home or server and offers no authority. Unknown inputs
    exit 2 without echoing the input. Keyed help still lists only the caller's actions.
    The dashboard definition uses the same reviewed data (`src/shared/publicVocabulary.mjs`).
    Hold and Backoff distinguish an existing assignment from eligibility for new work.
    The lookup covers the active hold and unhold inputs (R-BTN-12) and explains the
    retry policy settings, including the distinction between timed exhaustion retry
    (R-BTN-122) and manual holds. Removing a block does not guarantee a run starts.
    Check each affected command, flag and enumerated value with a parser fixture, including
    the command metadata in `src/dashboard/screens/credentials/commands.ts` where applicable.
    Match existing action IDs without adding a dispatcher or a new authorization path.
    A public rename ships together with its parser, examples, help, UI and tests.
    Keep machine fields, user data and implementation names intact. Use a short comment
    to map non-obvious public terms to internal names at each boundary.

  | Command | What it does | Rule |
  |---|---|---|
  | `help report soak` (also `report soak --help`) | local: soak report help | R-BTN-127 |
  | `vocabulary show TERM` | local: explain a public or implementation term | R-BTN-127 |
  | `tickets help` (also `tickets --help`, `tickets -h`) | local: ticket command usage | R-BTN-127 |
  | `secret set <name> --purpose <purpose> [--repo <repository>]`, `secret list`, `secret rm <name>` | seal locally and upload; list metadata only; delete | R-BTN-208 (not built, B-488) |
  | `notify prefs [set …]`, `notify verify <channel> <code> --repo <arena>`, `notify test <channel> --repo <arena>` | read or set your routing and quiet hours; confirm a code or request a test in one named arena | R-BTN-207 (not built, B-488) |
  | `leg why <ticket> [<leg>]` | a leg's prerequisites | R-BTN-120 |
  | `leg log <ticket> [<leg>] [--run <n>] [-f] [--transcripts] [--json]` | specified; CLI not built: `leg.runs`, then reads the log directory | R-BTN-128 |
  | `leg runs <ticket> [<leg>]` | specified; CLI not built: a leg's runs | R-BTN-128 |
  | `leg replay <ticket> <leg> [--run <n>] [--against <sha>]` | `leg.runs`, then replays locally | R-BTN-84 |
  | `leg stop <ticket> [--yes]` | asks the current holder to release the ticket | R-BTN-119 |
  | `leg request <ticket> [<leg>]` | local: prints the dashboard address where the caller asks for the leg to be run for them to join (not built: B-332) | R-BTN-374 |
  | `session work [<repository>] [--blocked]` | `operator-work.list`: the operator legs the caller could take now (not built: B-330) | R-BTN-373 |
  | `session claim <ticket> [--leg <leg>] [--lease <seconds>]`, `session status`, `session release [<claim> \| <ticket>]` | `session.claim`: a session claim held from the checkout, its state, and its release; an owner's key until B-338 adds a member's | R-BTN-372 |
  | `leg status`, `output`, `done`, `suspend`, `release`, `yield`, `raise` | the local channel, inside a leg; `leg events` and `leg ticket` are proposed ([conditions](../proposals/conditions.md)) | R-BTN-106, R-BTN-160 |
  | `blocked [<ticket>] [--repository <id> --on <kind>:<ref> [--transitive]]` | a ticket's or the arena's blocks (`repo.blocked`) | R-BTN-75 |
  | `ticket show <ticket>` | reads one ticket | R-BTN-194 |
  | `ticket history <ticket> [--stream overrides]` | a ticket's history or its override events, following renumberings | R-BTN-81 |
  | `ticket why <ticket> [--replay]` | the latest selection verdict and why | R-BTN-205 |
  | `ticket hold <ticket> [--stop-holder [--yes]]`, `ticket unhold <ticket>`, `ticket expedite <ticket> [--clear]` | the overrides | R-BTN-12, R-BTN-186 |
  | `ticket external <ticket> [--yes]`, `ticket factory <ticket>` | confirm takeover, or return to the factory after outside work stops | R-BTN-12 |
  | `ticket route <ticket> <leg> \| --clear` | queues or clears a leg (proposed: [data model and API](../proposals/data-model-and-api.md#other-reads-and-owner-routes)) | R-BTN-83 |
  | `ticket adopt <ticket> [--at <station>] [--next <leg>] [--ran <leg>,…]` | places a ticket on its course (proposed: [ticket adopt](../proposals/ticket-adopt.md)) | R-BTN-39 |
  | `ticket resolve <ticket> <restart> [--condition <id>]` | resolves a condition | R-BTN-163 |
  | `tickets next <kind>`, `tickets status --coordinator`, `tickets check [<id> --claimable]`, `tickets filing-order [<parent>]`, `request "<one sentence>" --course <course>` | the default git ticket source: allocate ids, read coordinated status, check tickets, compute filing order or file a course request | R-BTN-74, R-BTN-199, R-BTN-131, R-BTN-376 |
  | `tickets order [<repository>]` | ticket order for one arena | R-BTN-45, R-BTN-61 |
  | `tickets order --ready --runner-state <file>` | ready offers across the runner's arenas; uses the runner's private state file | R-BTN-45, R-BTN-61 |
  | `queue` | local: the runner host's work queue | R-BTN-202 |
  | `decision list [--all] [--watch]` | `condition.list`: what waits for a person | R-BTN-163 |
  | `decision answer <ticket> <option>` | `attestation.add`: a person leg's answer | R-BTN-116, R-BTN-181 |
  | `attestation add <repository> --type <type> --subject <json> --value <json> [--lapses <duration>]`, `attestation revoke <repository> <id>` | writes or revokes an attestation (proposed: [security](../proposals/security.md)) | R-BTN-181 |
  | `human-key add <pub> --attestation FILE --challenge FILE --new-key KEY -i ENROLLER`, `human-key revoke <fingerprint>` | enrolls a qualifying OpenSSH FIDO key using its `ssh-keygen -t ecdsa-sk -O verify-required -O challenge=FILE -O write-attestation=FILE` evidence (the challenge file contains 32 random bytes); revocation is API-only | R-BTN-185 |
  | `board <repository>` | the board | R-BTN-179 |
  | `report soak <repository> [--from T] [--to T] [--max-idle-share PERCENT] [--max-stale-s SECONDS] [--json]` | the release soak for one arena | R-BTN-368 |
  | `repo policy <repository>` | the policy | R-BTN-189 |
  | `repo protect --print <forge> \| --check <forge>`; `repo protect <arena> --print-gate` (proposed, B-571) | `repo.policy`, then local (proposed: [security](../proposals/security.md)) | R-BTN-180 |
  | `repo init` | local: writes the config repository's files | R-BTN-134 |
  | `repo migrate-markers` | local: migrates legacy protocol markers | R-BTN-100 |
  | `repo sync [--if-wanted] [--defaults-only]` | runs a sync | R-BTN-93, R-BTN-102 |
  | `repo spool <repository>` | local | R-BTN-105 |
  | `course test <root> <course> [--base <ref>] [--board <file>]` (also `test-course`), `course show <course> [<leg>]` | local: tests or shows a course | R-BTN-69 |
  | `runner start [--delivers git,source]` (also `run`) | runs a runner | R-BTN-72, R-BTN-171 |
  | `runner concurrency [<n>] [--session <name>]` | local: sets or prints a running runner's concurrency | R-BTN-375 |
  | `archive-refused <state-view> <run-id> <tenant-host> <transcript-repo> <git-remote>` | archives a refused run's masked outputs | R-BTN-20 |
  | `runner register --token <t> --name <name> [--key ssh\|api] [--out <file>]` | registers with a token; `-i <current-key>` re-keys | R-BTN-117 |
  | `runner accept-grant <repository> [--confirm]`, `runner decline-grant <repository>` | accepts or declines a grant | R-BTN-146 |
  | `key create <file>` | local: makes an API key | R-BTN-159 |
  | `home list`, `home use <name>`, `home add [<name>] --repository <id> [--origin <url>] [--checkout <path>]`, `home remove <name>`, `home show` | local: the arenas the CLI knows (`~/.config/baton/homes.json`) | R-BTN-127 |
  | `server start --db <file> --admin-keys <file>` | local: starts the local host | R-BTN-56, R-BTN-158 |
  | `owner grants <repository>` | owners, grants, settings and bars | R-BTN-179, R-BTN-146 |
  | `owner grant <repository> --key <pub> [--hostname <h>] [--label <l>] [--max-claims <n>]`, with the capability and delivery flags of R-BTN-58 | grants a runner key; `--max-claims` sets the key's ceiling (the grant's own until B-580) | R-BTN-58, R-BTN-146, R-BTN-4 |
  | `owner key ceiling <repository> <fingerprint> <n>` | sets a runner key's ceiling (proposed: B-580) | R-BTN-4, R-BTN-58 |
  | `owner grant <repository> --replace <fingerprint> --key <pub> [--runner-key-file <path> --new-runner-key <path>]` | replaces an arena-scoped runner credential; same approver as a grant | R-BTN-58 |
  | `owner revoke <repository> <fingerprint>` | revokes a grant | R-BTN-58 |
  | `owner owners <repository> --add <pub>` or `--remove <fingerprint>` (each `[--seed-file <path>]`) | adds or removes an owner; with a seed file, publishes the resulting owner seed through the operator's sink | R-BTN-58, R-BTN-47, R-BTN-136 |
  | `owner sign [--message <text>] [--repo <dir>] -- <paths>`, `owner verify-config [<repository>] [--checkout <dir>]` | signs local control changes or verifies the checkout using the owner's signing-keys read | R-BTN-66 |
  | `owner courier add <repository> --key <pub> --asks <labels>`, `owner courier revoke <repository> <fingerprint>` | registers or revokes a personal courier; retiring, removed by B-563 | B-563 |
  | `owner member add <repository> <pub> --answers <label,…>`, `owner member answers <repository> <fingerprint> <label,…>`, `owner member remove <repository> <fingerprint>` | adds, changes or removes a member (proposed: B-338) | R-BTN-204 |
  | `owner bar <repository> --course <c> --tag <t>`, `owner bar lift <repository> <id>`, `owner bar follow <repository> <course>` | the owner's bars | R-BTN-67, R-BTN-142 |
  | `owner settings <repository>` | sets the owner settings; `owner grants` reads them | R-BTN-66, R-BTN-140 |
  | `owner resolve <repository> <ticket> <decision> <option>` | answers a legacy sync-posted decision | R-BTN-116 |
  | `repo resolve [<repository>] retry\|park [--station S] [--since T] [--dry-run\|--yes]` | previews or resolves the matching open retry conditions in one request (`owner.resolve-all`) | R-BTN-122 |
  | `owner need met <repository> <ticket> <index> [--] <text>` | acknowledges a person need (`owner.need-met`) | R-BTN-120 |
  | `owner policy show <repository>`, `owner policy diff <repository> [<version>]`, `owner policy log <repository>`, `owner policy set <repository> <file>`, `owner policy apply <repository> <preset>` | reads (`repo.policy`, `owner.policy.log`) or sets the policy | R-BTN-188 |
  | `owner policy floor add <repository> <name> --guarantees <list> [--remove-by <class>]`, `owner policy floor remove <repository> <name>` | adds or removes a policy floor | R-BTN-189 |
  | `owner consent add <repository> <arena>`, `owner consent withdraw <repository> <arena>` | a `code_repos` consent (proposed: [data model and API](../proposals/data-model-and-api.md)) | R-BTN-140 |
  | `owner sync-key add <repository> <pub> --role sync`, `owner sync-key revoke <repository> <fingerprint> [--yes]` | signed sync key changes | R-BTN-93 |
  | `owner sync want <repository>` | records a sync want | R-BTN-105 |
  | `owner token create --repo <repository> --role runner [--capabilities …] [--ttl-s <seconds>] [--grant-ttl-s <seconds>] [--uses <n>] [--max-claims <n>]`, `owner token revoke <repository> <id> --confirm` | registration tokens; `--max-claims` is the ceiling of the keys it registers (proposed: B-580) | R-BTN-117, R-BTN-4 |
  | `admin repos` | the registry | R-BTN-179 |
  | `admin repo add <forge path> --owner-key <pub>`, `admin repo set <id>`, `admin repo retire <id>` | registers, changes or retires an arena | R-BTN-47, R-BTN-138 |
  | `admin claim reap <id>`, `admin claim fence-clear <id>`, `admin claim confirm <id>`, `admin claim release <id>` (each `[--yes]`) | force-reaps, clears a fence, or resolves an unconfirmed completion | R-BTN-19, R-BTN-10 |
  | `admin adoption confirm <ticket> [--yes]`, `admin repo cutover <repository> [--yes]` | confirms a legacy adoption or cuts over an arena | R-BTN-28 |
  | `scope resolve <id>` | acknowledges an open scope finding | §12.9 |
  | `admin repo accept-post <repository> <sha>` | accepts a held board post | R-BTN-11 |
  | `repo resync [<repository>]` | dispatches the sync without forcing its post | R-BTN-73 |
  | `runner status <id>`, `runner wind-down <id>` | asks for a status report or requests a drain | §6.9 |
  | `admin repo resync <repository> --force [<sha>]` | forces a resync (proposed: [tickets and sources](../proposals/tickets-and-sources.md)) | R-BTN-11 |
  | `admin grant <repository> --key <pub> [--hostname <h>] [--label <l>] [--max-claims <n>]`, with the capability and delivery flags of R-BTN-58 | grants a runner key; `--max-claims` sets the key's ceiling (the grant's own until B-580) | R-BTN-57, R-BTN-58, R-BTN-188 |
  | `admin key ceiling <fingerprint> <n>` | sets a runner key's ceiling (proposed: B-580) | R-BTN-4, R-BTN-57 |
  | `admin revoke <fingerprint>`, `admin key hostname <fingerprint> <hostname>` | revokes a key; changes its hostname | R-BTN-57 |
  | `admin keys set --file <path>`, `admin forge-secrets set --file <path>` | local: the secret sink | R-BTN-136 |
  | `admin keys rotate --file <path> --new-key <path>`, `admin webhook-secret rotate --current-file <path> --file <path> --app-id <id> --app-key <path>` | operator's secret sink and administrator probes; webhook rotation also uses the App's forge authority | R-BTN-136 |
  | `secrets list [--host]` | local: lists inventory metadata, never secret values | R-BTN-136 |
  | `admin github-app create --org <org>` | local: creates an App | R-BTN-57, §12.7 |
  | `admin probe add --key <pub> --label <l>` | registers a probe key | R-BTN-101 |
  | `admin resource add <name> --scope <account\|service> --schema <file-or-json>` | registers a resource | R-BTN-76 |
  | `admin instance add <name> --serves <resource,…> [--repositories <repository,…>]` | registers or updates an instance | R-BTN-76 |
  | `admin resource set <instance> (--available \| --unavailable [--until <ISO>]) [--valid-for-s <duration>] [--detail <file-or-json>]` | posts an administrator's availability reading | R-BTN-76 |
  | `admin capacity set <capability> <n> \| --clear`, `admin capacity list` | sets or reads capability capacities | R-BTN-178 |
  | `admin settings set [--link-hosts …] [--session-hosts …] [--recommended-client <version>] [--recommended-dibber <version>]` | the instance settings | R-BTN-112, R-BTN-113, R-BTN-197, R-BTN-376 |
  | `admin freeze`, `admin unfreeze`, `admin seal`, `admin export [--with-history]`, `admin import <file>` | freeze, seal, export, import | R-BTN-88 |
  | `admin state` | the state in one request | R-BTN-57, R-BTN-179 |
  | `admin open` | an administrator's dashboard sign-in | R-BTN-155 |
  | `owner open`, `member open`, `admin confirm <code>`, `owner confirm <code>`, `member confirm <code>`, `admin sessions revoke --all`, `owner sessions revoke` | sign-in by code, confirmations and session revocation (proposed: [people and dashboard](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)) | R-BTN-155 |
  | `owner mcp-key create <repository> --name <name> [--actions read \| <id>,…] [--ttl <days>]`, `owner mcp-key revoke <repository> <name>` | delegated keys (proposed: [people and dashboard](../proposals/people-and-dashboard.md#2-mcp)) | R-BTN-130 |

- **R-BTN-197 (Baton states the client versions it serves).** `status: built`
  - **The client says what it is.** Every request the CLI sends carries `Baton-Client:
    baton/<version>`, its package's version, with `+dev.<commit>` appended when it runs from a git
    working tree (`baton/0.1.4+dev.012345abcdef`, the first twelve hex digits of `HEAD`;
    `+dev` when no `HEAD` can be read). A request without the header is compared as `0.0.0`.
  - **Baton says what it serves.** Every response under `/v1`, a refusal included, carries
    `Baton-Client-Versions: min=<version>, recommended=<version>`. `min` is a constant in
    Baton's code: the oldest client whose requests it still reads. `recommended` is at or above
    `min`; the code sets its default and an administrator may raise it (`admin settings set
    --recommended-client`), never below that default. Versions compare by semver precedence,
    build metadata taking no part.
  - **Below `min` is one refusal.** A request from a client below `min` is answered
    `client-too-old` (§14), naming the client's version, `min` and `recommended`, before its
    signature is checked and before anything is read or written. No other answer depends on
    the `Baton-Client` version; the Dibber behind a coordinator command has its own (R-BTN-376).
  - **`min` rises only after notice.** A change that raises `min` to a version lands only once
    `recommended` has been that version or higher on the deployment for at least 14 days.
  - **Below `recommended` is a warning.** The CLI prints `baton: this CLI is <version>; Baton
    recommends <recommended> and refuses below <min>` once per command, and a runner once at
    start and again whenever the header's values change. Every runner call records its
    `Baton-Client` as the runner's `client_version` (§13.3), and the state read lists each live
    runner whose `client_version` is below `recommended`.
  - **A refused runner stops; no client updates itself.** A runner answered `client-too-old`
    takes no claim, logs the refusal with the versions, and exits non-zero; a claim it held
    ends as its lease lapses (R-BTN-9). No client installs, fetches or switches its version on
    Baton's answer, and the header carries version numbers only (R-BTN-107).

- **R-BTN-376 (Baton states the Dibber versions it serves).** `status: partly B-631`
  The Dibber that files tickets under Baton's coordinator (R-BTN-199) is held to a floor and a
  recommendation of its own, as R-BTN-197 holds the CLI. The floor protects arenas from a Dibber
  Baton no longer serves; it is not a control, since a caller can name any version.
  - **The versions.** A **Dibber version** is `MAJOR.MINOR.PATCH`, each part at most 9 digits
    with no leading zero, with an optional `-<prerelease>` of at most 32 characters, dot-separated
    identifiers of `[0-9A-Za-z-]` as semver says, and no build metadata. A **format version**, a
    store's `spec` or a reader's `reads`, is `MAJOR.MINOR`, each part at most 9 digits with no
    leading zero. Dibber versions compare by semver precedence, as R-BTN-197's do, so `0.8.0-rc.1` is
    below `0.8.0`.
  - **Who is asking.** The CLI, run with `--coordinator`, sends `Dibber-Client: dibber/<version>`
    on each request it makes, from `DIBBER_CLIENT`, which Dibber sets from DIB-45 on: its value,
    any `+<build>` dropped first, when it is then that form with a Dibber version, else
    `Dibber-Client: dibber/0.0.0`, since a Dibber that sets none predates this rule. Without
    `--coordinator` the CLI sends none. Baton reads a value over 80 characters, or not of that
    form, as version `0.0.0`.
  - **Baton says what it serves.** Every response under `/v1`, a refusal included, carries
    `Dibber-Client-Versions: min=<version>, recommended=<version>`. `min` is a constant in
    Baton's code. `recommended` is at or above `min`; the code sets its default and an
    administrator may raise it (`admin settings set --recommended-dibber`), never below that
    default.
  - **Below `min`, a coordinator `next` is refused.** A `next` (R-BTN-199) of a `ticket-<prefix>`
    kind whose `Dibber-Client` is below `min` is answered `dibber-too-old` (§14), naming the
    Dibber's version, `min` and `recommended`, once the caller may take a number and before one
    is taken or recorded. No other route or kind reads `Dibber-Client`, and a request without it
    is not judged by it: a CLI too old to send it is R-BTN-197's to refuse, so this floor reaches
    an arena once its `coordinator.next` runs a CLI that sends it.
  - **Below `min`, an arena is offered no claim.** While the arena's last accepted
    `source.dibber` (§4.4) names a pin below `min`, the claim gate `dibber` (§6.6) refuses every
    claim in the arena, a session claim included: every agent leg is handed the pin (R-BTN-74),
    and the gate is arena-wide on purpose, one answer for one configuration fault. It judges
    claims, not advances, so a claim already held finishes its legs. No ticket is held and no
    leg is ended: the next accepted post whose pin is at or above `min` lifts the gate. A host's
    `BATON_DIBBER` does not lift it. An arena with no pin, or that has never posted
    `source.dibber`, is not judged; its legs run the runner release's own Dibber.
  - **`min` rises only after notice, and only over every arena.** Raising `min` stops every arena
    below it, so a change that raises `min` to a version lands only once `recommended` has been
    that version or higher on the deployment for at least 14 days and `admin tenant`'s
    `stale_dibber` (below) is empty. Raising it is the owner's change, never a leg's.
  - **Below `recommended` is a notice.** While the arena's last accepted `source.dibber` names a
    pin below `recommended` or `min`, or a store `spec` of a newer minor than its `reads`, the
    arena has one `baton.dibber` notice (R-BTN-163). Its `detail` names those versions, which
    count as identifiers there, and says whether the claim gate holds. Baton evaluates it on each
    accepted post and each change to `recommended`; a deploy that changes the code's values takes
    effect at each arena's next accepted post. It closes when none holds. `admin tenant`'s
    diagnostics list, as `stale_dibber`, each registered arena that has never posted
    `source.dibber`, whose last one names no pin, or whose pin is below `recommended`, so `min`
    rises only once every arena pins a Dibber at or above it. `tickets status --coordinator` hands Dibber the
    values (R-BTN-74).
  - **No client updates itself.** Neither Baton nor its CLI installs, fetches or switches a
    Dibber on Baton's answer, and the header carries version numbers only (R-BTN-107). An arena
    moves its pin by a change to `.dibber/config.json` (R-BTN-74).

- **R-BTN-130 (MCP and delegated keys).** `status: specified B-423 B-331 B-73 B-485` Baton serves no MCP endpoint and registers no
  delegated key (B-423, B-124). What a delegated key may do is R-BTN-186's. The design of
  `POST /v1/mcp` and the MCP credential is
  [the proposal, §2](../proposals/people-and-dashboard.md#2-mcp); OAuth for MCP clients that
  cannot send a bearer is [BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md) (B-73). A person's
  MCP credential (driver `person`, proposed: [people §2](../proposals/people-and-dashboard.md#2-mcp))
  reaches taking a session claim, its moves and `claim.renew` (R-BTN-372) and `operator-work.list`
  (R-BTN-373) as tools; no delegated key reaches them (B-331).
  The [read-only investigation proposal](../proposals/operational-evidence.md) describes
  a narrower grant for either driver and the evidence those tools would return.

  - **A person's MCP credential.** The person approves it for themselves under the OAuth
    companion. It is the same credential record as a delegated key, with driver `person` and
    transport `oauth`. Every call is bounded by the fixed consent, the approving session's live
    MCP consent scope (OAuth companion §5), and the proof a token carries. It
    never takes a key-only act or acts as `human`; consent does not replace the opening key's
    confirmation where R-BTN-155 requires it at action time. Its attestations follow R-BTN-181.
  - **Continuation.** The session claim belongs to the person (R-BTN-372), not to one token or
    credential. Another live MCP credential of theirs may move or renew it if its consent and
    current authority admit the action.

#### Public terms and their current inputs

R-BTN-127's mapping covers the named concepts and affected grammar positions.
Uppercase words stand for arguments. The examples omit connection and authentication
options. Check both this table and the [core vocabulary](../../docs/context/vocabulary.mdx)
with `node scripts/public-vocabulary.mjs`. S-BTN-97 checks the parser and help.

| Public term | Implementation | CLI input or display source |
|---|---|---|
| Course | `course, course_id, course.json` | `course show COURSE`; `course show COURSE LEG`; `course test ROOT COURSE --board FILE`; `test-course ROOT COURSE --board FILE`; `repo init --course COURSE`; `request TEXT --course COURSE`; `owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs LEGS --release-holders`; `owner settings REPO --required-bar LEG --course COURSE --tag-prefix PREFIX`; `run --course COURSE --legs LEGS --max-legs N`; `runner start --course COURSE --legs LEGS --max-legs N`; `run --course-commit SHA`; `run --follow-course-branch`; `runner start --course-commit SHA`; `runner start --follow-course-branch` |
| Station | `station` | `repo resolve REPO retry --station STATION --dry-run`; `repo init --eject stations`; `leg done --reached STATION --next LEG`; `leg suspend --reached STATION --next LEG` |
| Leg | `leg, next_leg, claim.leg` | `leg why TICKET LEG`; `leg stop TICKET`; `leg replay TICKET LEG --run N`; `leg replay TICKET LEG --run-id ID`; `leg raise TYPE --subject TEXT`; `leg status`; `leg output NAME --value JSON`; `leg done --reached STATION`; `leg suspend --reached STATION`; `leg done --reached STATION --next LEG`; `leg suspend --reached STATION --next LEG`; `course show COURSE LEG`; `repo init --override LEG`; `repo init --instructions LEG`; `leg release --reason REASON`; `session claim TICKET --leg LEG --lease SECONDS`; `owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs LEGS --release-holders`; `owner settings REPO --required-bar LEG --course COURSE --tag-prefix PREFIX`; `run --course COURSE --legs LEGS --max-legs N`; `runner start --course COURSE --legs LEGS --max-legs N` |
| Leg run | `run_id, leg.runs` | `leg replay TICKET LEG --run N`; `leg replay TICKET LEG --run-id ID` |
| Claim | `claim, claim_id` | `admin claim confirm ID`; `admin claim release ID`; `admin claim reap ID`; `admin claim fence-clear ID`; `owner grant REPO --key FILE --max-claims N`; `admin grant REPO --key FILE --max-claims N` |
| Holder | `holder` | `ticket hold TICKET --stop-holder`; `owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs LEGS --release-holders` |
| Session claim | `session.claim` | `session claim TICKET --leg LEG --lease SECONDS`; `session release ID` |
| Hold | `hold, held, hold_reason, ticket.hold, ticket.unhold` | `ticket hold TICKET`; `ticket hold TICKET --stop-holder`; `ticket hold TICKET --stop-holder --yes`; `ticket unhold TICKET`; `owner settings REPO --exhausted-retry-s DURATION` |
| Backoff | `backoff, backing-off, retry_after` | `owner settings REPO --retry-first-s FIRST --retry-factor FACTOR --retry-cap-s CAP --max-failed N`; `owner settings REPO --retry default` |
| Expedite | `expedite, expedited` | `ticket expedite TICKET`; `ticket expedite TICKET --clear` |
| Status | `runner.status-request, status_request, status request` | `runner status ID` |
| Wind down | `runner.wind-down, wind-down` | `runner wind-down ID` |
| Board / Overview | `repo.board` | `board REPO` |
| Board post | `tickets and stations` | `course test ROOT COURSE --board FILE`; `test-course ROOT COURSE --board FILE` |
| Needs you / Inbox | `repo.needs-you` | The dashboard combines these entries; decision list has a different scope. |
| Repository | `root` | The landing page lists arenas visible in the current session; admin repos is a separate registry read. |
| Queue health | `repo.queue-health` | The dashboard shows wait times and refusal observations for the arena. |
| Condition | `condition, condition_id` | `ticket resolve TICKET RESTART --condition ID`; `leg raise TYPE --subject TEXT` |
| Restart | `restart, resolution option, resolution options` | `ticket resolve TICKET RESTART --condition ID` |
| Lease | `lease, lease_ends_at, assignment expiry` | `session claim TICKET --leg LEG --lease SECONDS` |
| Priority | `rank, inherited` | Computed from ticket and dependency data. |
| Minimum legs to an end | `to_end, minimum steps to an end` | Computed from the course graph. |
| Ticket | `ticket, ticket_id` | `ticket show TICKET`; `ticket history TICKET` |
| Runner | `runner, runner_id` | `runner status ID`; `runner wind-down ID` |
| Sync | `sync` | `repo sync` |
| Resync | `repo.resync` | `repo resync REPO` |
| Snapshot | `snapshot_sha` | Reported by sync. |
| Observation | `observation` | Issued by Baton for a sync. |
| Dispatch | `last_sync_dispatch_at` | The Sync screen reports the request separately from its result. |
| Want | `wanted_at, sync wanted` | Reported separately from the last accepted snapshot. |
| Forge secret | `forge_secret_missing` | Sync diagnostics report missing credentials without revealing their values. |
| Held post | `held_snapshots` | `admin repo accept-post REPO SHA` |
| Cutover | `repo.cutover, cut-over` | `admin repo cutover REPO` |
| Grant | `grant, owner.grant.list` | `owner grants REPO`; `owner grant REPO --key FILE --max-claims N`; `admin grant REPO --key FILE --max-claims N` |
| Access | `grantsView` | `owner grants REPO` |
| Fingerprint | `fingerprint` | Identifies credentials on Access and Sessions. |
| Owner | `owner` | `owner grants REPO` |
| Runner key | `runner_key` | `owner grant REPO --key FILE --max-claims N`; `admin grant REPO --key FILE --max-claims N` |
| Sync key | `sync_key` | `repo sync --sync-key FILE` |
| Rules | `dependency_consents, owner settings` | `owner grants REPO` |
| Policy | `policy` | `owner policy show REPO` |
| Floor | `floor` | `owner policy floor add REPO GUARANTEE --base N`; `owner policy floor remove REPO GUARANTEE --base N`; `owner policy floor legacy-remove REPO NAME` |
| Guarantee | `guarantee` | `owner policy floor add REPO GUARANTEE --base N`; `owner policy floor remove REPO GUARANTEE --base N` |
| Bar | `bar, owner bar, owner bars` | `owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs LEGS --release-holders`; `owner bar lift REPO ID` |
| Required bar | `required_bars` | `owner settings REPO --required-bar LEG --course COURSE --tag-prefix PREFIX` |
| Consent | `dependency consent` | The Rules page reports the recorded decision. |
| Pusher | `pusher` | `owner settings REPO --pushers ID` |
| Attestation | `attestation` | The dashboard shows the recorded statement. |
| Arrival | `std:arrival@1` | Recorded as an attestation. |
| Evidence | `std:evidence@1` | Recorded as an attestation. |
| Subject | `subject` | Part of an attestation. |
| Writer | `writer` | Part of an attestation. |
| Domain | `domain` | Part of an attestation. |
| In force | `in_force` | Computed from the recorded times. |
| Lapses | `lapses_at` | Reported on attestations and readings. |
| Registry | `admin.repo.list` | `admin repos` |
| Resource | `resource` | `admin resource add NAME --scope service --schema FILE` |
| Instance | `instance` | `admin instance add NAME --serves RESOURCE` |
| Probe | `probe` | `admin probe add --key FILE --label NAME` |
| Instrument | `instrument` | Identifies the source in the instance view. |
| Reading | `reading` | `admin resource set INSTANCE --available`; `admin resource set INSTANCE --unavailable` |
| Capability | `capability` | `run --capabilities LIST` |
| Capacity | `capacity` | `admin capacity list`; `admin capacity set CAPABILITY N` |
| Seat | `seat` | Occupancy is measured from active claims. |
| Instance settings | `admin.settings.show` | `admin settings set --link-hosts HOST` |
| State | `admin.tenant` | The dashboard reads tenant figures; admin state is a separate terminal report. |
| Admin state | `stateView` | `admin state` |
| Capacity envelope | `envelope` | The State screen compares current usage with these targets. |
| Frozen | `freeze` | `admin freeze`; `admin unfreeze` |
| Sealed | `seal` | `admin seal` |
| Session | `session, admin.session.list` | The Sessions screen lists dashboard sign-ins. |
| Minting key | `key_fingerprint` | Identified by its fingerprint on Sessions. |

### 11.4 The dashboard

- **R-BTN-368 (release soak).** `status: built` The arena's Board shows the same read as
  `report soak` (R-BTN-127). The UTC window is inclusive at `from`, exclusive at `to`, defaults
  to the three days ending at server time, and is limited to the last 30 days. The read gives
  totals and UTC-day buckets. It names ticket ids and recorded key fingerprints, not ticket
  text, rationale, or event payloads.
  - **Interventions** include operator changes (including explicit acceptance of a held post)
    and outside moves the record attributes to a hand act, but not automatic snapshot acceptance,
    answers to person legs or ticket filing.
  - **Order** records the runner's merged default offer order at each new-ticket claim
    (R-BTN-45); the requested arena's report counts skipped offers from other arenas
    without naming them. Skipped offers are inversions unless Baton recorded an advice override.
    The read never refuses a claim. Before recording began, order is unmeasured.
  - **Course** lists hand moves, off-graph or reconcile arrivals, starts past `max_runs` counted from the newest restart (R-BTN-63), and
    repeated ends of the same leg with the same observed head. Staleness uses all recorded
    position observations in each UTC bucket, including one carried in from before its start
    if it still covers time in the bucket. Each observation applies until the next observation
    or its recorded expiry, whichever comes first. A newer recorded arrival for the same ticket
    also ends the old position at the arrival time, not the time it was sampled. Staleness
    excludes end stations, person legs and declared ticket prerequisite waits. A bucket without
    an arena observation covering its end is unmeasured, but still lists stale tickets found
    earlier. Each bucket and the total count a stale ticket once, at its first observed stale
    time in that span.
  - **Capacity** samples the live runners' free slots and first refusal code for queued ready
    tickets at the one alarm. Sample time runs only until the next sample, the lease end or
    one alarm interval plus five seconds of jitter allowance, whichever comes first. Idle counts
    only if at least one ticket passed the gates. Share is idle slot-minutes divided by sampled
    live slot-minutes. Per runner, time not represented in the samples is unknown. The report
    labels the claims-and-ready-queue fallback while refusal counters are unavailable.
  - **Verdict** fails on any intervention, inversion, course deviation, stale ticket, unmeasured
    order or staleness, incomplete capacity coverage (no runner observed, or a sampled runner
    with unknown time in the window), or a runner above the idle threshold. The configurable
    thresholds default to 5 percent idle and 86,400 seconds stale. A ticket is stale after
    strictly more than `max-stale-s` seconds without an arrival. For admitted older clients
    (R-BTN-197), the API interprets `max-stale-hours` in hours only if `max-stale-s` is absent.
    Text output ends with `PASS` or `FAIL` with the failing measures; baton.soak/v1 JSON
    carries `verdict`, `failing` and `max_stale_s`, retaining `max_stale_hours` for existing readers.

- **R-BTN-155 (dashboard sign-in and sessions).** `status: partly B-46 B-204 B-252 B-310 B-76 B-338 B-333 B-483 B-484 B-485 B-73`
  - **A key-opened session carries one key's role.** An administrator (R-BTN-57), an owner
    (R-BTN-58) and a member (R-BTN-204) each sign in to the dashboard. A session is one key's and
    carries that key's role: it may call every action the key may call through the CLI, on the
    same scope, but R-BTN-186's key-only acts, and no other (R-BTN-129). An owner's or member's
    session reaches only
    the arenas its key still owns or is a member of. A session is also a human
    where it acts as `human` (R-BTN-185).
  - **For key sign-in, authentication first, then one role.** A key sign-in authenticates the person, then opens a
    session for one key the person holds. Where the person holds keys of more than one role, or
    of one role more than once, the page asks which after authenticating and before any session
    opens; one key opens its session without asking.
  - **A one-time link.** `baton admin open` asks `POST /v1/admin/login-links` with an
    administrator key for a one-time link, `<origin>/login#<token>`, valid 5 minutes and used
    once. The page sends `POST /v1/login {token}`, which opens the minting key's session only
    while the key is an administrator's.
  - **Sign-in through Cloudflare Access.** Behind Cloudflare Access a person signs in with no
    terminal, by one explicit act: `/login` offers "Sign in with Cloudflare Access", and only that
    click sends `POST /v1/login {access: true}`. The page never sends it by itself, after a
    logout or a session's end included. Baton verifies the request's `Cf-Access-Jwt-Assertion`
    against the team's keys and the application's audience and reads its `email` claim.
    - **Lines.** The secret `ACCESS_IDENTITIES` binds emails to keys: one `<email> <fingerprint>`
      line per pair, emails ASCII and compared ASCII-lowercased, each pair at most once; an email
      may be bound to several keys and a key to several emails. Whoever controls the deployment
      sets it (R-BTN-57).
    - **The keys an email opens** are its lines' keys that hold a person role now: an
      administrator key in `BATON_ADMIN_KEYS`, an owner key owning a live arena, or a member
      key a member of one. Where there is one, `{access: true}` opens its session. Where there
      are several, it answers `{choose: [{fingerprint, role, repositories}]}`, sets no cookie and
      opens nothing; the page draws the choice, and `POST /v1/login {access: true, key:
      <fingerprint>}`, with the assertion verified again, opens that key's session. A `key` that
      is not among them is `unauthenticated`.
    - **Refusals.** An Access sign-in refusal with `unauthenticated` sets no cookie and carries
      one `reason`, checked in this order: `not-configured` if either `ACCESS_TEAM_DOMAIN` or
      `ACCESS_AUD` is absent; `no-assertion` if no assertion reached Baton; `unverified` if the
      assertion did not verify or lacks a usable ASCII email; `not-bound` if the verified email
      has no line or opens no key. Both binding failures have the same answer; no refusal echoes
      the email. The page explains the reason as text and still offers a one-time link. An
      unreadable key set is `unavailable`. A value of `ACCESS_IDENTITIES` with a malformed or
      duplicated line binds nothing: an Access sign-in that reaches the binding check is
      `unavailable` until it is fixed.
    - **Records.** Each successful sign-in is recorded as an event of its key, `{act: "login", via:
      "access"}`, with the email's SHA-256, never the email. Each request a session so opened
      authorizes also checks its line: the session ends as soon as the line binding its email to
      its key leaves `ACCESS_IDENTITIES`. Baton reads no assertion after the sign-in, so ending
      the Access session does not end Baton's.
  - **One session per tab; the browser is the security unit.** A sign-in opens a session for the
    tab that signed in. Another tab of the same browser signs in as another key, or the same one,
    without ending the first. The tabs keep a person's roles apart in the page, not from each
    other: whoever holds the browser's cookie holds every session bound to it.
    - The browser holds one cookie, `__Host-baton_session` (R-BTN-16). Every sign-in sets a new
      value and rebinds the browser's live sessions to it, so a value read before a sign-in opens
      none of the sessions after it; the cookie lives as long as the longest of them. Baton
      keeps the hashes of the values a browser's cookie replaced while any of its sessions
      lives, and a request carrying one ends every session bound to that browser: a replaced
      value in use means two holders, and neither keeps the sessions.
      `POST /v1/login` answers the opened session's `session_id`, which is no secret: the page
      keeps it in the tab's `sessionStorage` and sends it as `Baton-Session: <session_id>` on
      every request. Link
      tokens and the cookie's values are stored as hashes (§12.1).
    - A request under `/v1/` carrying no signature and no `Authorization` header is a session's
      only when it carries the cookie and a `Baton-Session` naming a live session bound to it;
      one without the other is `unauthenticated`. A signed or bearer request is its key's,
      whatever cookie it carries (R-BTN-16). A page load sends no header: the dashboard's pages
      need no session, and `GET /conditions/{id}` redirects, when its `Sec-Fetch-Site` is
      `same-origin` or `none` or absent, for any session bound to the cookie whose arenas
      hold the id (R-BTN-163); any other request gets the shell.
    - A tab with no session id — a new tab, or one whose session ended — signs in; Baton lists no
      session to a tab that has not.
    - `POST /v1/ui/logout` ends the tab's own session; `{all: true}` ends every session bound to
      the cookie and clears it, and the page offers it beside the other.
  - **Sessions.** A session lives 12 hours. It ends as soon as its key leaves its role, checked on
    every request: an administrator's when the key leaves `BATON_ADMIN_KEYS`; an owner's or
    member's when its key owns, or is a member of, no live arena, losing each arena its
    key leaves before then (R-BTN-58, R-BTN-204, R-BTN-47); any session when its key is revoked
    (R-BTN-57).
  - **Where a session calls.** A session calls an action at the action's own route, the one its
    key would call — `/v1/owner/{repository}/*`, `/v1/admin/*`, `POST …/attestations`, the
    arena reads — and the core authorizes it as its key's role (R-BTN-129). `/v1/ui/*`
    holds the acts §14 lists there; one that is also a key route's action is that action, under
    the same rules. A `/v1/ui/*` route naming a ticket, claim, runner or finding acts only within
    the session's arenas, and answers for another arena's id as for an unknown one
    (§12's *No existence oracle*). A destructive action carries `confirm: true` (§12.2).
  - **Authority-changing acts are confirmed by the key.** A session's act that `approvers`
    governs (R-BTN-188), that adds, changes or removes an owner, a member, a grant or
    another credential, or that freezes, unfreezes or seals the tenant (R-BTN-88), takes effect
    only once the session's key confirms it through a channel
    other than that session ([the proposal's confirmation code](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)).
    Until a confirmation is built, such an act is taken with the key, and its control is drawn
    disabled, naming the command.
  - **Cloudflare Access, with no administrator key.** While `BATON_ADMIN_KEYS` names no key, a
    request to `/v1/ui/*` is authenticated by a verified Cloudflare Access
    assertion alone (verified as above, for an email in `OWNER_EMAILS`; `ACCESS_IDENTITIES` plays
    no part). Once an administrator key is configured, only a session authenticates `/v1/ui/*`
    (R-BTN-16).
  - **Signing in with the forge.** On an arena whose config repository is on a forge, a person
    signs in through that forge host's OAuth (GitHub's, say), with an OAuth app the deployment
    registers for each forge host it serves (R-BTN-57). Baton links the forge account
    the forge vouched for, verified in that one step, and creates a person only for an account on
    some arena's roster (R-BTN-66) or one an owner names; any other sign-in is refused. One forge account
    belongs to at most one person, and an account Baton knows as a runner's or the sync's
    identity (`forge_identities` class `runner`, R-BTN-188, or the sync's) is refused.
  - **A forge sign-in's session carries no key's role.** It is human-driven and acts only as the
    roster allows: `course.start` and `mcp.approve` for roster-scoped MCP credentials on
    arenas whose current roster admits the person (R-BTN-66),
    and the reads those acts need — the arena's board, its tickets, and the Needs-you entries for the
    tickets the person started or is the assignee of. It never acts as an owner, an administrator
    or a member, even for a person who also holds such a key: those acts take a session that key
    opened (R-BTN-155), so taking over a person's forge account never takes over the keys they
    hold. (A keyless person's forge session may attach their first key (R-BTN-206); that attach is
    announced like every other.) It proves no human for a human-only list (R-BTN-185): agents use forge credentials too, so a forge
    sign-in shows whose account it is, never that a person rather than an agent signed in.
    Its [MCP consent scope](../BATON_MCP_OAUTH_SPEC.md#5-consent) is distinct from the
    actions it can call: the browser can approve the scope for a session claim but cannot claim
    a leg. Over MCP the approved credential holds the claim (R-BTN-372).

  - **Not built:** owners' and members' sessions, the role chosen after authentication, one
    session per tab and signing out of the browser (B-76, B-338); sign-in by a code the key
    holder confirms (`baton admin open`, `owner open` or `member open` binding it with that key,
    the session that key's), session revocation and confirmation codes
    ([the proposal, §3](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions);
    B-76, B-206). Forge OAuth sign-in and the keyless session are not built (B-483),
    nor are roster-based sign-in admission (B-483; the roster read is built, R-BTN-66) and the MCP flow for that session (B-485, B-73).

- **A ticket's state.** Every live ticket is drawn under one state word. A ticket a snapshot
  reported closed is `closed`. Show execution independently of state, with source status,
  pending handover and execution controls on the ticket (R-BTN-12).
  Otherwise take the first of these that applies, and list every
  later one that applies as its `reasons`:
  1. `unconfirmed`: a completion no later snapshot has confirmed (R-BTN-10);
  2. `running`: a live claim, including a session claim during an external handover;
  3. `external`: external execution before an end station, with its own Tickets tab;
  4. `waiting-person`: unclaimed, its queued leg a person's (R-BTN-116);
  5. `held`: a hold (R-BTN-12);
  6. `blocked`: `blocked_since` stands (R-BTN-75);
  7. `backing-off`: a backoff not yet over (R-BTN-122);
  8. `awaiting-sync`: unclaimed, not a person's, its queued leg ready and waiting on the
     snapshot clause (§6.6 rule 1);
  9. `suspended`: unclaimed, not a person's, its queued leg posted but not ready, or the
     snapshot placing it at no station. A ticket at a non-end station with no leg queued also
     reads `suspended`, with the reason that no leg is queued. `baton tickets list` shows the
     reason and any offered `baton.missing-next` restarts (R-BTN-163).

  With none of them, it is `ready` when a leg is queued ready, else `closed` (an end station);
  neither is ever a reason. The Tickets screen's tab Blocked groups `held`, `blocked`,
  `waiting-person`, `backing-off`, `awaiting-sync` and `suspended`; Closed today is `closed`
  for 24 hours after a ticket closed.

- **The screens.** `src/core/screens.ts` is the one table of screens: each has an id (`root`,
  `tenant/<segment>` or `repository/<segment>[/{param}]`), a path, and the session role that may
  open it. The front serves the dashboard's shell at each path, every `{param}` one id-shaped
  segment, and at `/login`; the shell draws no data.
  - `/` is `root`.
  - Under `/repositories/{repository}`: `/board`, `/tickets`, `/tickets/{ticket}`,
    `/courses`, `/courses/{course}`, `/conditions`, `/conditions/{condition}`, `/runners`,
    `/runners/{runner}`, `/queue-health`, `/access`, `/policy`, `/rules`, `/attestations`, `/sync`.
  - The tenant screens, an administrator's session only: `/repositories`, `/instances`,
    `/resources`, `/capacities`, `/settings`, `/state`, `/sessions`.

  **Navigation and first use (S-BTN-464, S-BTN-508).** Keep Overview (Board screen),
  Inbox (Conditions screen), Tickets, Courses and Runners in reach.
  Courses describes workflows; use the [active CLI vocabulary](#sec-11-3). Group Queue health
  and Sync under Monitoring, with contextual links from the ready queue and freshness. Separate
  repository settings from system administration; each group is a keyboard- and touch-operable
  disclosure and reveals its active page. Use a single scroll area for the sidebar, including
  the phone drawer. Label counts, with running before ready. Keep the scope picker, jump to a
  single ticket ID and local ID/title filter distinct. Provide “How Baton works” with a ticket
  example, shared definitions and executable command forms.

  A new route starts at the top and focuses its heading when present. Honor the known Running
  fragment when the heading loads, without interpreting arbitrary fragments as selectors.
  Back and Forward restore the position of the visited history entry; same-page filters and
  polling do not reset position or focus. Keep scoped deep links and refusals, and do not read
  hidden destinations to build the menu or help.

  On repository cards and the unfiltered Overview and Tickets views, use the
  [repository list's setup observations](14-api.md#sec-14) for an empty board or a quiet board
  with retained work. Say when the accepted sync, course configuration, source or a retained
  claim is missing or unknown, who can check each gap and where to go next. Link to available
  source instructions through the normal link rule (§12.3). An online session with a grant
  is not proof of eligibility for a leg, and a recorded claim is not proof of success. Keep
  no access, unavailable data, no matches and known empty work distinct. Guidance adds no authority.

  The tenant screens remain read-only, with their terminal commands in keyboard-operable
  disclosures and their effective values and consequences visible without opening them
  (S-BTN-469). Keep these scopes distinct:

  | Screen | Implementation | What it explains |
  |---|---|---|
  | Registry | `admin.repo.list` with `retired=1` | The administrator's inventory, including active and retired records (R-BTN-47), not the repository picker. |
  | Resources | `admin.resource.list`, `external_resources` | Optional external services and probe keys (R-BTN-76). |
  | Instances | `admin.instance.list`, `resource_instances` | Specific accounts or endpoints that serve resources and their availability reports (R-BTN-76), not global settings. |
  | Capacities | `admin.capacity.list`, `capability_capacity` | Enforced seats shared across repositories (R-BTN-178), not runner concurrency or its key's claim ceiling (R-BTN-375, R-BTN-4). |
  | Instance settings | `admin.settings.show`, `instance_settings` | System-wide effective host allowlists and separate recommended client and Dibber versions (R-BTN-112, R-BTN-113, R-BTN-197, R-BTN-376), with exact fields and flags in details, including `recommended_dibber` and `--recommended-dibber`. |
  | State | `admin.tenant`, `envelope`, `day`, `frozen_at`, `sealed_at` | System targets (R-BTN-87), measured daily usage (R-BTN-2) and the effects of freeze and seal (R-BTN-88). No export from a browser session. |
  | Sessions | `admin.session.list`, `key_fingerprint` | Active dashboard sign-ins, their associated key fingerprints and times (R-BTN-155), not runner sessions or leg pages. |

  Link Resources, Instances and Capacities with an example of a shared service, one of its
  accounts and a seat limit for work that needs it. On State, distinguish the advisory system
  targets from enforced capability seats, separate safety limits (R-BTN-149) and hosting plan
  limits; the daily usage comparison does not enforce the provider's limits. Print the measured
  value, denominator, units, window, percentage and any amount over the target or plan limit.
  Clamp only the decorative bar, and omit it and the percentage for a missing or zero denominator.
  Keep wide tables independently scrollable and reachable by keyboard at narrow widths.

  **Inbox (S-BTN-455, S-BTN-467, S-BTN-461).** The Conditions screen shows the
  R-BTN-163 list (`repo.needs-you`). On repository cards, the strip and the sidebar,
  **Inbox · N open** links to all open entries. Use `repo.list`'s `needs_you` alone
  there. No per-repository Inbox requests on the landing page. In the Inbox, count
  each open condition, queued person question and sync-posted decision once, even
  with several options. Exclude diagnostics, held sync posts, batch summaries and
  closed history. When any collection is missing or incomplete, show available
  entries without exact totals, an empty verdict or a repository batch.

  **You can act here** links to exactly the entries with a drawable, permitted
  choice or a validated interaction link. For each restart check `allowed`; for
  each posted option check `answerable` and its own target. Both require the
  session registry's control. A person leg answered by CLI belongs under
  **Action elsewhere**. Keep **Information** and **Permission unknown** separate.
  Classify once for totals and filters, using the same eligibility check as the
  controls. Recompute on refresh. The two totals link to the full sets across
  filters. A type chooser and editable dotted prefix share the `type` filter.

  Group open entries by
  severity, kind and whether the current session can act, another route or role is needed,
  there is no action to take, or the authority is unknown. Classification uses the reads,
  registry controls and validated session links, not a client role check. Within a severity,
  groups rank by their highest-impact entry and entries by their own waiting count, then by
  age and a stable id. An unavailable count ties with zero for ordering only. Group
  summaries show entry count, oldest age and the largest single known wait, never a sum of
  overlapping dependents. The inbox and a directly opened condition show the same R-BTN-163
  `waiting` count and sample for the same scope and data. Mark lower bounds “at least” and
  limited samples “showing N”. Missing impact, including on older servers, is unavailable;
  show zero only when measured. Closed conditions show their outcome. Keep `unblocks` separate
  as “Direct blocks naming this ticket” on condition detail if displayed. Resolving a condition
  need not free each waiter.
  On each entry and direct condition link show the cause, urgency, age, audience
  and impact before technical details. Keep condition ID, type, raw reason and
  timestamps available. Put each resolution option (`restart`) together with
  its ID, visible effect and permitted button, including at phone width. Name
  the target and outcome on the button and associate the effect with it for
  assistive technology. Preserve unfamiliar options and questions as text.
  Keep the R-BTN-163 effects distinct: `retry` on `baton.stalled` restarts
  the waiting period. A retry decision can still be open after an automatic
  attempt. Show R-BTN-122's eligibility time or used allowance where known.
  Use “Retries exhausted” only for `attempts-exhausted`. Show failure detail
  and the last error message only when linked to the failure (§14). If neither
  is available, say so and link to ticket history. The queued leg can differ
  from the failed one. Never recommend a choice from a waiting count.
  The URL carries the type, ticket, authority and questions-only filters and the separate
  history toggle. The repository retry batch is unavailable in filtered views: the filters
  are not batch scope. Its own preview, scope inputs, confirmation and results stay unchanged.

  **Worked example: condition 2621 on B-720.** With `non-retryable:blocked`,
  both the Inbox and the direct link explain that the runner reported a blocker.
  Automatic retries stopped. Leaving the decision open keeps the ticket paused.
  The queued leg is `run-tests` and 13 tickets are waiting. If the read gives
  no further failure details, direct the reader to the history. **Allow another
  attempt** (`retry`) closes the decision, clears the retry hold and delay and
  resets failed attempts. Other requirements still apply. **Keep paused** (`park`)
  closes the decision and leaves the pause in place. These are the effects
  for that case under R-BTN-122 and R-BTN-163.

  Access and Rules each draw `GET /v1/owner/{repository}/grants` (§14): Access shows who or
  what may act (owner keys, runner grants and sync keys); Rules shows what the arena enforces
  (settings, bars and consents). Neither adds write controls: the signed commands and requests
  keep their existing authority and confirmation (§12.2). Policy keeps its own reads.
  Under `/repositories/{repository}`, the former grants, owners, members, tokens, MCP keys
  and sync keys addresses redirect to Access; the former settings, bars and consents addresses
  redirect to Rules. These addresses are not screens. Goals and unbuilt features have no screen;
  a credential kind is shown in Access only when its read is built.
  Access, Policy, Rules and Attestations lead with scope and consequence (S-BTN-477). Access
  states each kind of key, what it may do on this arena and how many the read lists before any
  fingerprint, qualifying grants, revocations and loosenings by the applicable approval lists
  (R-BTN-188). Policy separates document and legacy named floors from optional guarantees using
  the policy read's `guarantees`, `floors` and `legacy_floors` (R-BTN-189), never a preset's name.
  An unmet guarantee no floor names is optional and not a failure. A broken floor is shown with
  its consequence. Stored settings whose enforcement is unbuilt are separate from settings in force.
  Rules shows each setting's value in force, a duration in readable units beside its stored
  seconds. A value not set is "Unset"; where a known built-in default applies, say so without
  inventing its value. Attestations shows what was reported (such as the chosen option), about
  what (including the subject head when present), by whom and whether it is in force, as a report
  and not as proof. Its filter offers the types the page can name and the read lists beside the
  exact `type` input, and keeps a type neither names. Exact keys, stored values, the policy
  document, raw attestation fields and the unprojected value, and each signed command stay
  available in disclosures that open from the keyboard. The labels map to implementation
  names as follows: "required floor" is an entry of `floors` or a named row in `legacy_floors`;
  "optional guarantee" is an entry of `guarantees` that no floor names; "restrictions on runners"
  are owner bars (`bars`); "reminder interval" is
  `remind_after_s`; on Attestations "about" is `subject`, "reported by" is `writer`, and
  "validity" is computed from `lapses_at`, `revoked_at` and `superseded_by`, with the replacement
  id available in details. These screens add no write control and no read.
  For remaining screen design, see [the proposal, §4](../proposals/people-and-dashboard.md#4-the-screens).
  Every value a screen draws reaches it as a text node (§12.3).
  Runner cards show the reported client build (R-BTN-197) and declared protocol messages
  (R-BTN-133). Each live runner's card marks the messages it does not declare that a queued
  ready leg in the arena needs, even when a different runner can take the leg. The runner read
  and the state read share this projection (§14); state covers the runner's arenas together.
  Ticket, Queue health and Conditions draw the protocol upgrade explanation from R-BTN-75.

### 11.5 People and linked identities

- **R-BTN-206 (a person is for accountability and notification, never authority).** `status: specified B-483`
  A person is the tenant's record of someone: an id, a display name, the keys that are theirs and the identities linked to
  them. It confers no role. Roles stay on keys, as the spec has them — owner keys (R-BTN-58),
  `human_only` keys (R-BTN-185), runner grants — and the policy's lists name roles, never people
  or groups. Baton keeps no groups.

  - **Which identity gives which power.** This table is the one list; the rules it cites hold
    each row. A person may hold several identities, and each acts with its own row alone: taking
    over a person's forge account never takes over the keys they hold.

  | Identity | Acts through | What it gives | Never | Rule |
  |---|---|---|---|---|
  | administrator key | the CLI; a session it opens | the actions listed for an administrator, on every repository | a person leg's answer; an owner route | R-BTN-57, §12.1 |
  | owner key | the CLI; a session it opens | its repository's owner actions; the acts the `approvers` list admits `owner` for; a person leg's answer where the policy admits `owner`; `course.start` and session claims | another repository | R-BTN-58, R-BTN-188 |
  | member key | the CLI; a session it opens | its repository's reads; the answer to a person leg whose `asks` label it holds; `course.start` and session claims | any other act | R-BTN-204 |
  | `human_only` key | the CLI; a session it opens | the human gates, beside any role the key holds | — | R-BTN-185 |
  | roster entry | a forge sign-in's session | on the arenas whose roster holds the person: `course.start`, MCP consent for session claims, the board and tickets they need, the Needs-you entries for the tickets the person started or is assigned | an owner's, member's or administrator's act; `human` (a forge cannot tell a person from their agent) | R-BTN-66, R-BTN-155 |
  | the person's MCP credential | its OAuth tokens | the approving session's live MCP consent scope, within the approved ids | a key-only act or human proof (R-BTN-186, R-BTN-185) | R-BTN-130 |
  | delegated key | its tokens | R-BTN-186's tightenings, as `owner`, within its ids | everything else | R-BTN-130, R-BTN-186 |

  - **Keys.** A person's SSH keys, attached by their holder: the person, with an SSH key they
    already hold or from a session such a key opened, mints a one-time **attach code** (eight characters, ten minutes, used
    once, stored as a hash), and the new key attaches itself with a request it signs carrying the
    code, so a key is attached only by whoever holds it. An MCP credential or any other token
    never mints one, and neither does a forge sign-in's session, except for the person's first key.
    An administrator mints a code only for a person's first key, where the person has no other way
    in (plain git). Every key attached, by any path, is announced on the person's verified channels
    and listed on their page, with the path it came by. A key Baton knows as a runner's or a sync's, or a delegated key is refused `conflict`, and a person's key is refused in any of
    those roles the same way, so no key is both a person's and an agent's. Attaching
    confers nothing: a key attached to a person is an owner of an arena only by that arena's
    `approvers` act (R-BTN-188).
  - **Linked identities** — forge accounts by their immutable ids, Access emails, tracker accounts,
    contact identifiers — say who a person is elsewhere: for attributing an act, resolving a
    ticket's assignee, and reaching them. A linked forge account never says that a person rather
    than their agent acted: a forge cannot tell. The policy's human identity (`forge_identities`, class `human`, R-BTN-188) stays as
    the spec has it. A linked identity is used only once verified as the person's — a forge account
    by signing in with the forge, a channel by a code (R-BTN-207) —
    and an unverified one receives nothing.
  - **A tracker account** is verified by the person signing in with the tracker's own OAuth, where
    the tracker offers it; where it does not, an owner of the repository links it to the person, and
    Baton records that owner's act. A matching email or a mapping from the tracker never verifies one.
  - **Self-serve.** A person manages their own keys (by attach code), linked identities, channels,
    preferences and sealed secrets. An administrator retires people, and mints a first key's attach
    code where nothing else lets a person in.
  - **Migration.** Each owner key becomes a person holding it; a human with several owner keys
    merges them by attach codes, one person per human. Each `ACCESS_IDENTITIES` line becomes an email
    linked to its key's person; administrator keys become administrators' people. No key changes,
    no role moves, and no request a key signs today is refused afterwards.
