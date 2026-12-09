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

- **R-BTN-13 (SSH keys and signed requests).** `status: built R3-1213`
  - **Keys.** An SSH key is one of `ssh-ed25519`, `ecdsa-sha2-nistp256`,
    `sk-ssh-ed25519@openssh.com` or `sk-ecdsa-sha2-nistp256@openssh.com`. Baton stores only the
    public key; a credential's id is its fingerprint (`SHA256:…`). A credential is valid in one
    tenant (R-BTN-137).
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

- **R-BTN-159 (an SSH key or an API key).** `status: built B-8` An administrator, an owner and a runner each hold
  either an SSH key, whose every request is signed (R-BTN-13), or an API key, sent as a bearer.
  Role, grants, revocation and the one-role rule (§12.1) are the same for both kinds. The kinds
  differ only as this rule says.
  - **Where only an SSH key serves.** Sync, mirror, probe, check-runner and `human_only`
    (R-BTN-185) keys are SSH keys, and so is a runner's that takes a trusted leg (rule
    `trusted`, R-BTN-182); a sync may use a CI identity instead (R-BTN-93). An API-key
    runner never syncs or delivers (R-BTN-171): `/v1/sync/*`, `/v1/probe/*` and
    `/v1/runner/outbox/*` accept no API key.
  - **The key.** `baton key create FILE` writes `bak_<id>_<secret>` (64 random bits of id, 256
    of secret, hex) to `FILE` (mode 0600) and its **public line** `bak_<id> sha256:<SHA-256 of
    the key> [comment]` to `FILE.pub`. Nothing is sent. The key's fingerprint is `bak_<id>`.
    Baton can mint a runner's API key instead, returned once: through a registration token
    (R-BTN-117), or `baton owner grant add --api-key --name <name>` (`POST
    /v1/owner/{arena}/grants {name, api_key: true, capabilities}`).
  - **Where it is registered.** Wherever an SSH public key goes for that role: a
    `BATON_ADMIN_KEYS` line (`--admin-keys` locally), an owner key, a member key, a grant's
    `public_key`.
  - **How it is sent.** `Authorization: Bearer <key>` in place of a signature, on `/v1/admin/*`,
    `/v1/owner/*`, `/v1/runner/*` and the arena reads; a runner adds its secret
    (R-BTN-14). `baton … -i FILE`, `BATON_KEY_FILE` and `BATON_KEY` send it under R-BTN-158's
    transport rule. Baton hashes the key and compares every byte
    with the hash on the public line its fingerprint names. An unknown fingerprint, a wrong
    secret or a malformed bearer is `unauthenticated`.
  - **Records and revocation.** Acts are recorded as `admin:bak_<id>`, `owner:bak_<id>` or
    `member:bak_<id>`. A runner's, owner's or member's key of either kind stops at its next call
    after `baton admin key revoke` (R-BTN-57); an administrator's stops when its line leaves
    `BATON_ADMIN_KEYS`.
  - **Lifetime.** An API-key runner credential lives at most 90 days and ends after 7 days
    without an authenticated call (a token-registered one per R-BTN-117, if sooner). An
    administrator's, owner's or member's API key lasts until it is revoked or its line removed. The
    arena setting `api_keys: false` (R-BTN-66) refuses API-key runners on that arena.

### 11.2 Administrators, owners and members

- **R-BTN-57 (administrators: whoever controls the deployment).** `status: partly B-580`
  - **The root of trust.** Whoever can deploy a Baton or set its secrets can replace its code,
    so that control is the root of trust (R-BTN-136). Where `ACCESS_IDENTITIES` binds an email
    (R-BTN-155), whoever can make the deployment's Cloudflare Access application assert that
    email — its administrators, the identity providers it admits and the factors they accept —
    holds the bound key's session too: a second root, which the deployment configures and Baton
    cannot see. Baton adds no other. A tenant's
    administrators are the lines of its `BATON_ADMIN_KEYS` secret, each an SSH public key or an
    API key's public line (R-BTN-159), written through the secret sink (R-BTN-136); locally, the
    file `--admin-keys` names. An administrator's powers end at its tenant.
  - **Powers.** An administrator calls `/v1/admin/*`: the `admin` commands of R-BTN-127's table,
    each owned by the rule its row cites. It reads everything, any claim's leg runs included
    (R-BTN-128), and the whole state in one request, `GET /v1/admin/state`, built of the
    functions the entity reads use (R-BTN-179), with no session. Each act is an `admin` event.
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

- **R-BTN-58 (arena owners).** `status: partly B-580`
  - **Owners act for one arena.** Each arena has owner keys
    (`arena_owners`), SSH or API (R-BTN-159). An owner calls `/v1/owner/{arena}/*`
    and acts for that arena only; owning one arena confers nothing on another. Its
    commands are the `owner`, `ticket`, `leg`, `decision` and `arena` rows of R-BTN-127's table,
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
    arenas grant it. An owner sets it with `baton owner key ceiling <arena> <fingerprint>
    <n>` (proposed: B-580), naming a key with an unrevoked grant on `<arena>`, or with
    `--max-claims <n>` on a grant there (the API-key form of a grant included). A key without
    such a grant, an unknown key and a key no grant binds are answered alike, `not-found`. The
    request is allowed only when the owner key making it (a session's, its key's, R-BTN-155)
    owns every other arena where the key holds a grant in force (R-BTN-146); otherwise it is `forbidden`,
    naming no arena the grants read does not already name (R-BTN-179), and an administrator sets
    it (R-BTN-57). It is an `approvers` action (R-BTN-188) of `<arena>` and of each of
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
  - **A key's hostname** binds as R-BTN-146 says and is unique in the tenant. A later grant
    naming another hostname for the key is refused `conflict`; only an administrator changes
    it.
  - **Runner key replacement.** `baton owner grant --replace <fingerprint> --key <pub>` moves a
    live grant to a fresh key in one transaction, preserving hostname, label, capabilities, the
    key's ceiling and interaction delivery. It uses `POST /v1/owner/{arena}/grants` and the
    arena's `approvers` list (R-BTN-188), like an ordinary grant. It retires the
    old credential. An owner cannot use this to
    replace a seeded, token-issued or shared key; the old key must be scoped to this arena.
    With `--runner-key-file` and `--new-runner-key`, the CLI also switches the local credential
    symlink after Baton confirms the replacement. The idle runner uses the new local key at its
    next heartbeat; the private half never leaves the host.

- **R-BTN-204 (arena members).** `status: specified B-338 B-328`
  - **Members read and answer for one arena.** An arena's members
    (`arena_members`) are keys its owners add with `baton owner member add <arena>
    <pub> --answers <label,…>` (`POST /v1/owner/{arena}/members`), change with `owner member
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

- **R-BTN-129 (principals, scopes and effects).** `status: partly B-25 B-422 B-424` Every route and command is an action: an id,
  the principals that may call it with their scopes, and an effect.
  - **Principals.** `administrator`, `owner`, `member` (a member key, R-BTN-204), `session` (a
    dashboard session carrying its key's role, R-BTN-155),
    `runner`, `check-runner`, `probe` (a probe key), `sync`, `mirror`, `token` (a
    registration token), `webhook` (the GitHub App's signature), `forge` (a forge verifier),
    `human` (a `human_only` key, R-BTN-185) and `public` (no credential). §12.1 says how each
    authenticates and what it may do.
  - **Scopes.** `instance` (this tenant; no action is the operator's, R-BTN-136), `arena`
    (an arena the key owns, is a member of or is granted on), `claim-holder` (the key holds the claim's
    lease) and `own` (its own credential or outbox entries).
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

- **R-BTN-127 (the CLI is a tree of nouns and verbs).** `status: partly B-22 B-23 B-353 B-355 B-328 B-330 B-332 B-358`
  - **Grammar.** Every command is `baton <noun> <verb> [<arguments>] [<flags>]`; the only
    top-level verbs are `help` and `version`. Under `owner` and `admin`, a verb that acts on a
    kind of thing is two words, `<thing> <act>`, the thing singular (`owner policy apply`,
    `admin arena add`), plural only where the act replaces or ends the whole set (`admin keys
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
  - **Keys.** The key is the one `-i <file>` names, else the one `keys.json` (R-BTN-137) maps
    to the role for the origin called. A human-only key is mapped only where its custody allows
    (R-BTN-185), else given as `-i`. A command whose caller is an approver list tries the roles
    the list in force names (R-BTN-188). No key for the role exits 2, naming the role.
  - **Arena, checkout and profile.** The CLI gives three words one meaning each: `--arena <id>`
    names an arena, `--checkout <path>` a working copy, and `--profile <name>` a saved entry.
    `BATON_ARENA` is the environment's arena id and `BATON_CHECKOUT` its checkout path.
    - `~/.config/baton/profiles.json` holds the saved entries:
      `{default?: <name>, profiles: {<name>: {origin, arena, checkout?}}}`, each an arena on an
      origin and, optionally, a checkout of it, the name matching an arena id's pattern (R-BTN-47) and defaulting to the
      arena id. A profile grants nothing: every request is signed and checked as without it.
    - **The arena in force** is the first of `--arena`, `--profile`'s arena, `--checkout`'s
      arena, `BATON_ARENA`, `BATON_CHECKOUT`'s arena and the default profile's arena. A
      checkout's arena and origin are read from its `.baton/baton.json`: `baton_url` (R-BTN-56)
      and the `repos` short name of its remote, else the remote's last path segment; one that
      names neither exits 2. `--arena` and `--profile` naming different arenas exit 2, naming
      both.
    - It supplies the arena an omitted `<arena>` names, the arena a bare ticket id is read in,
      and, from the profile in force (`--profile`, else the default profile) or the checkout
      that named the arena, the origin where `--url` and `BATON_URL` are absent. An `<arena>`
      positional or a qualified ticket id always wins.
    - **The checkout in force** is `--checkout`, else `--profile`'s checkout, else
      `BATON_CHECKOUT`, else the working directory. `baton run` and `baton runner start` work it;
      a `--profile` with no checkout exits 2 there.
    - The CLI exits 2 where the origin of the arena in force differs from `--url` or `BATON_URL`,
      naming both, and where the file names profiles, no arena is in force and the command needs
      an arena, listing them.
    - `profile add` with `--checkout` reads the origin from the checkout's `.baton/baton.json`
      `baton_url` and refuses an `--origin` that differs; without `--checkout`, `--origin` is
      required. `profile use` refuses an unknown name.
    - **Old names are refused, never read.** `--home`, `--repo`, `--repository` and
      `--repositories` as flags,
      `BATON_HOME` or `BATON_REPOSITORY` set in the environment, and the nouns `home`, `repo` and `repos` (also after
      `admin` and `owner`) exit 2 before any request, naming what replaces them: `--arena`,
      `--checkout`, `--profile` or `--arenas`; `BATON_ARENA` or `BATON_CHECKOUT`; `profile`,
      `arena` and `arenas`. A `~/.config/baton/homes.json` beside no `~/.config/baton/profiles.json` exits 2
      any command that reads the saved entries, naming `profile import-homes`, which writes the
      profiles from it, each entry's `repository` as its `arena`, and refuses where the profiles
      file exists.
  - **Naming an arena and a leg.** `<arena>` is omitted where the key file maps one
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
    operator writes in the table also take `--json`; `leg log --json` prints frames as JSON lines.

  | Command | What it does | Rule |
  |---|---|---|
  | `help report soak` (also `report soak --help`) | local: soak report help | R-BTN-127 |
  | `tickets help` (also `tickets --help`, `tickets -h`) | local: ticket command usage | R-BTN-127 |
  | `leg why <ticket> [<leg>]` | a leg's prerequisites | R-BTN-120 |
  | `leg log <ticket> [<leg>] [--run <n>] [-f] [--transcripts] [--json]` | `leg.runs`, then reads the log directory | R-BTN-128 |
  | `leg runs <ticket> [<leg>]` | a leg's runs | R-BTN-128 |
  | `leg replay <ticket> <leg> [--run <n>] [--against <sha>]` | `leg.runs`, then replays locally | R-BTN-84 |
  | `leg stop <ticket> [--admin] [--yes]` | asks the current holder to release the ticket | R-BTN-119 |
  | `leg request <ticket> [<leg>]` | local: prints the dashboard address where the caller asks for the leg to be run for them to join (not built: B-332) | R-BTN-374 |
  | `session work [<arena>] [--blocked]` | `operator-work.list`: the operator legs the caller could take now (not built: B-330) | R-BTN-373 |
  | `session claim <ticket> [--leg <leg>]`, `session status`, `session release` | `session.claim`: a session claim held from the checkout, its state, and its release (not built: B-328) | R-BTN-372 |
  | `leg status`, `output`, `done`, `suspend`, `release`, `yield`, `raise` | the local channel, inside a leg; `leg events` and `leg ticket` are proposed ([conditions](../proposals/conditions.md)) | R-BTN-106, R-BTN-160 |
  | `blocked [<ticket>] [--arena <id> --on <kind>:<ref> [--transitive]]` | a ticket's or the arena's blocks (`arena.blocked`) | R-BTN-75 |
  | `ticket show <ticket>` | reads one ticket | R-BTN-194 |
  | `ticket history <ticket>` | a ticket's history | R-BTN-81 |
  | `ticket why <ticket> [--replay]` | the latest selection verdict and why | R-BTN-205 |
  | `ticket hold <ticket>`, `ticket unhold <ticket>`, `ticket expedite <ticket> [--clear]` (each `[--admin]`), `ticket cancel <ticket>` | the overrides | R-BTN-12, R-BTN-186 |
  | `ticket route <ticket> <leg> \| --clear` | queues or clears a leg (proposed: [data model and API](../proposals/data-model-and-api.md#other-reads-and-owner-routes)) | R-BTN-83 |
  | `ticket adopt <ticket> [--at <station>] [--next <leg>] [--ran <leg>,…]` | places a ticket on its course (proposed: [ticket adopt](../proposals/ticket-adopt.md)) | R-BTN-39 |
  | `ticket resolve <ticket> <restart> [--condition <id>]` | resolves a condition | R-BTN-163 |
  | `tickets next <kind>`, `tickets check [<id> --claimable]`, `tickets filing-order [<parent>]`, `request "<one sentence>" --course <course>` | the default git ticket source: allocate ids, check tickets, compute filing order or file a course request | R-BTN-74, R-BTN-199, R-BTN-131 |
  | `tickets order [<arena>]` | ticket order for one arena | R-BTN-45, R-BTN-61 |
  | `tickets order --ready --runner-state <file>` | ready offers across the runner's arenas; uses the runner's private state file | R-BTN-45, R-BTN-61 |
  | `queue` | local: the runner host's work queue | R-BTN-202 |
  | `decision list [--all] [--watch]` | `condition.list`: what waits for a person | R-BTN-163 |
  | `decision answer <ticket> <option>` | `attestation.add`: a person leg's answer | R-BTN-116, R-BTN-181 |
  | `attestation add <arena> --type <type> --subject <json> --value <json> [--lapses <duration>]`, `attestation revoke <arena> <id>` | writes or revokes an attestation (proposed: [security](../proposals/security.md)) | R-BTN-181 |
  | `human-key add <pub>`, `human-key revoke <fingerprint>` | registers or revokes a human-only key: `POST /v1/human-keys` is built, the command is proposed | R-BTN-185 |
  | `board <arena>` | the board | R-BTN-179 |
  | `report soak <arena> [--from T] [--to T] [--max-idle-share PERCENT] [--max-stale-hours HOURS] [--json]` | the release soak for one arena | R-BTN-368 |
  | `arena policy <arena>` | the policy | R-BTN-189 |
  | `arena protect --print <forge> \| --check <forge>`; `arena protect <arena> --print-gate` (proposed, B-571) | `arena.policy`, then local (proposed: [security](../proposals/security.md)) | R-BTN-180 |
  | `arena init` | local: writes the config repository's files | R-BTN-134 |
  | `arena migrate-markers` | local: migrates legacy protocol markers | R-BTN-100 |
  | `arena sync [--if-wanted] [--defaults-only]`, `arena mirror [--if-wanted]` | runs a sync, or the mirror | R-BTN-93, R-BTN-102 |
  | `arena spool <arena>` | local | R-BTN-105 |
  | `course test <root> <course> [--base <ref>] [--board <file>]` (also `test-course`), `course show` | local: tests or shows a course | R-BTN-69 |
  | `runner start [--checkout <path> \| --profile <name>] [--delivers git,forge-check,source]` (also `run`) | runs a runner | R-BTN-72, R-BTN-171 |
  | `runner concurrency [<n>] [--session <name>]` | local: sets or prints a running runner's concurrency (proposed: B-581) | R-BTN-375 |
  | `archive-refused <state-view> <run-id> <tenant-host> <transcript-repo> <git-remote>` | archives a refused run's masked outputs | R-BTN-20 |
  | `runner register --token <t> --name <name> [--key ssh\|api] [--out <file>]` | registers with a token; `-i <current-key>` re-keys | R-BTN-117 |
  | `runner accept-grant <arena> [--confirm]`, `runner decline-grant <arena>` | accepts or declines a grant | R-BTN-146 |
  | `key create <file>` | local: makes an API key | R-BTN-159 |
  | `profile list`, `profile use <name>`, `profile add [<name>] --arena <id> [--origin <url>] [--checkout <path>]`, `profile remove <name>`, `profile show`, `profile import-homes` | local: the CLI's saved entries (`~/.config/baton/profiles.json`) | R-BTN-127 |
  | `server start --db <file> --admin-keys <file>` | local: starts the local host | R-BTN-56, R-BTN-158 |
  | `owner grants <arena>` | owners, grants, settings and bars | R-BTN-179, R-BTN-146 |
  | `owner grant <arena> --key <pub> [--hostname <h>] [--label <l>] [--max-claims <n>]`, with the capability and delivery flags of R-BTN-58 | grants a runner key; `--max-claims` sets the key's ceiling (the grant's own until B-580) | R-BTN-58, R-BTN-146, R-BTN-4 |
  | `owner key ceiling <arena> <fingerprint> <n>` | sets a runner key's ceiling (proposed: B-580) | R-BTN-4, R-BTN-58 |
  | `owner grant <arena> --replace <fingerprint> --key <pub> [--runner-key-file <path> --new-runner-key <path>]` | replaces an arena-scoped runner credential; same approver as a grant | R-BTN-58 |
  | `owner revoke <arena> <fingerprint>` | revokes a grant | R-BTN-58 |
  | `owner owners <arena> --add <pub>` or `--remove <fingerprint>` (each `[--seed-file <path>]`) | adds or removes an owner; with a seed file, publishes the resulting owner seed through the operator's sink | R-BTN-58, R-BTN-47, R-BTN-136 |
  | `owner sign [--message <text>] [--checkout <dir>] -- <paths>`, `owner verify-config [<arena>] [--checkout <dir>]` | signs local control changes or verifies the checkout using the owner's signing-keys read | R-BTN-66 |
  | `owner courier add <arena> --key <pub> --asks <labels>`, `owner courier revoke <arena> <fingerprint>` | registers or revokes a personal courier; retiring, removed by B-563 | B-563 |
  | `owner member add <arena> <pub> --answers <label,…>`, `owner member answers <arena> <fingerprint> <label,…>`, `owner member remove <arena> <fingerprint>` | adds, changes or removes a member (proposed: B-338) | R-BTN-204 |
  | `owner bar <arena> --course <c> --tag <t>`, `owner bar lift <arena> <id>`, `owner bar follow <arena> <course>` | the owner's bars | R-BTN-67, R-BTN-142 |
  | `owner settings <arena>` | sets the owner settings; `owner grants` reads them | R-BTN-66, R-BTN-140 |
  | `owner resolve <arena> <ticket> <decision> <option>` | answers a legacy sync-posted decision | R-BTN-116 |
  | `owner resolve <arena> --decision baton.retries --all [--station S] [--since T] [--dry-run] retry or park` | previews or resolves the matching open retry conditions in one request (`owner.resolve-all`) | R-BTN-122 |
  | `owner need met <arena> <ticket> <index> [--] <text>` | acknowledges a person need (`owner.need-met`) | R-BTN-120 |
  | `owner policy show <arena>`, `owner policy diff <arena> [<version>]`, `owner policy log <arena>`, `owner policy set <arena> <file>`, `owner policy apply <arena> <preset>` | reads (`arena.policy`, `owner.policy.log`) or sets the policy | R-BTN-188 |
  | `owner policy floor add <arena> <name> --guarantees <list> [--remove-by <class>]`, `owner policy floor remove <arena> <name>` | adds or removes a policy floor | R-BTN-189 |
  | `owner consent add <arena> <dependent>`, `owner consent withdraw <arena> <dependent>` | a `code_repos` consent (proposed: [data model and API](../proposals/data-model-and-api.md)) | R-BTN-140 |
  | `owner sync-key add <arena> <pub> --role sync\|mirror`, `owner sync-key revoke <arena> <fingerprint>` | sync and mirror keys | R-BTN-93 |
  | `owner sync want <arena>` | records a sync want | R-BTN-105 |
  | `owner token create --arena <arena> --role runner [--capabilities …] [--ttl <d>] [--uses <n>] [--max-claims <n>]`, `owner token revoke <arena> <id> --confirm` | registration tokens; `--max-claims` is the ceiling of the keys it registers (proposed: B-580) | R-BTN-117, R-BTN-4 |
  | `admin arenas` | the registry | R-BTN-179 |
  | `admin arena add <forge path> --owner-key <pub>`, `admin arena set <id>`, `admin arena retire <id>` | registers, changes or retires an arena | R-BTN-47, R-BTN-138 |
  | `admin claim reap <id>`, `admin claim fence-clear <id>`, `admin claim confirm <id>`, `admin claim release <id>` (each `[--yes]`) | force-reaps, clears a fence, or resolves an unconfirmed completion | R-BTN-19, R-BTN-10 |
  | `admin adoption confirm <ticket> [--yes]`, `admin arena cutover <arena> [--yes]` | confirms a legacy adoption or cuts over an arena | R-BTN-28 |
  | `owner scope resolve <arena> <id>`, `admin scope resolve <id>` | acknowledges an open scope finding | §12.9 |
  | `admin arena accept-post <arena> <sha>` | accepts a held board post | R-BTN-11 |
  | `admin arena resync <arena>`, `owner arena resync <arena>` | dispatches the sync without forcing its post | R-BTN-73 |
  | `runner status <id>`, `runner wind-down <id>` (each `[--arena <id>]` for an owner key) | asks for a status report or requests a drain | §6.9 |
  | `admin arena resync <arena> --force [<sha>]` | forces a resync (proposed: [tickets and sources](../proposals/tickets-and-sources.md)) | R-BTN-11 |
  | `admin grant <arena> --key <pub> [--hostname <h>] [--label <l>] [--max-claims <n>]`, with the capability and delivery flags of R-BTN-58 | grants a runner key; `--max-claims` sets the key's ceiling (the grant's own until B-580) | R-BTN-57, R-BTN-58, R-BTN-188 |
  | `admin key ceiling <fingerprint> <n>` | sets a runner key's ceiling (proposed: B-580) | R-BTN-4, R-BTN-57 |
  | `admin revoke <fingerprint>`, `admin key hostname <fingerprint> <hostname>` | revokes a key; changes its hostname | R-BTN-57 |
  | `admin keys set --file <path>`, `admin forge-secrets set --file <path>` | local: the secret sink | R-BTN-136 |
  | `admin keys rotate --file <path> --new-key <path>`, `admin webhook-secret rotate --current-file <path> --file <path> --app-id <id> --app-key <path>` | operator's secret sink and administrator probes; webhook rotation also uses the App's forge authority | R-BTN-136 |
  | `secrets list [--host]` | local: lists inventory metadata, never secret values | R-BTN-136 |
  | `admin github-app create --org <org>` | local: creates an App | R-BTN-57, §12.7 |
  | `admin probe add --key <pub> --label <l>` | registers a probe key | R-BTN-101 |
  | `admin resource add <name> --scope <account\|service> --schema <file-or-json>` | registers a resource | R-BTN-76 |
  | `admin instance add <name> --serves <resource,…> [--arenas <arena,…>]` | registers or updates an instance | R-BTN-76 |
  | `admin resource set <instance> (--available \| --unavailable [--until <ISO>]) [--valid-for <duration>] [--detail <file-or-json>]` | posts an administrator's availability reading | R-BTN-76 |
  | `admin capacity set <capability> <n> \| --clear`, `admin capacity list` | sets or reads capability capacities | R-BTN-178 |
  | `admin settings set [--link-hosts …] [--session-hosts …] [--recommended-client <version>]` | the instance settings | R-BTN-112, R-BTN-113, R-BTN-197 |
  | `admin freeze`, `admin unfreeze`, `admin seal`, `admin export [--with-history]`, `admin import <file>` | freeze, seal, export, import | R-BTN-88 |
  | `admin state` | the state in one request | R-BTN-57, R-BTN-179 |
  | `admin open` | an administrator's dashboard sign-in | R-BTN-155 |
  | `owner open`, `member open`, `admin confirm <code>`, `owner confirm <code>`, `member confirm <code>`, `admin sessions revoke --all`, `owner sessions revoke` | sign-in by code, confirmations and session revocation (proposed: [people and dashboard](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions)) | R-BTN-155 |
  | `owner mcp-key create <arena> --name <name> [--actions read \| <id>,…] [--ttl <days>]`, `owner mcp-key revoke <arena> <name>` | delegated keys (proposed: [people and dashboard](../proposals/people-and-dashboard.md#2-mcp)) | R-BTN-130 |

- **R-BTN-197 (Baton states the client versions it serves).** `status: built`
  - **The client says what it is.** Every request the CLI sends carries `Baton-Client:
    baton/<version>`, its package's version, with `+dev.<commit>` appended when it runs from a git
    working tree (`baton/0.1.4+dev.012345abcdef`, the first twelve hex digits of `HEAD`;
    `+dev` when no `HEAD` can be read). A request that carries a key's or a CI identity's
    credential — a signature (R-BTN-13) or an `Authorization` bearer — is a client's: without
    the header, as from a client older than it, or with one that names no version Baton can
    read, it is compared as `0.0.0`. A request with neither the header nor such a credential —
    a browser on the dashboard, whose session is a cookie, or a forge's webhook, verified by its
    own secret — names no client and is not compared.
  - **Baton says what it serves.** Every response under `/v1`, a refusal included, carries
    `Baton-Client-Versions: min=<version>, recommended=<version>`. `min` is a constant in
    Baton's code: the oldest client whose requests it still reads. `recommended` is at or above
    `min`; the code sets its default and an administrator may raise it (`admin settings set
    --recommended-client`), never below that default. Versions compare by semver precedence,
    build metadata taking no part.
  - **Below `min` is one refusal.** A request from a client below `min` is answered
    `client-too-old` (§14), naming the client's version, `min` and `recommended`, before its
    signature is checked and before anything is read or written. No other answer depends on
    the client's version.
  - **From 1.0, `min` rises only after notice.** Once Baton's version is 1.0.0 or higher, a
    change that raises `min` to a version lands only once `recommended` has been that version
    or higher on the deployment for at least 14 days. Before 1.0.0, a change raises `min` when
    it needs to, to a version no higher than the one it ships in.
  - **Below `recommended` is a warning.** The CLI prints `baton: this CLI is <version>; Baton
    recommends <recommended> and refuses below <min>` once per command, and a runner once at
    start and again whenever the header's values change. Every runner call records its
    `Baton-Client` as the runner's `client_version` (§13.3), and the state read lists each live
    runner whose `client_version` is below `recommended`.
  - **A refused runner stops; no client updates itself.** A runner answered `client-too-old`
    takes no claim, logs the refusal with the versions, and exits non-zero; a claim it held
    ends as its lease lapses (R-BTN-9). No client installs, fetches or switches its version on
    Baton's answer, and the header carries version numbers only (R-BTN-107).

- **R-BTN-130 (MCP and delegated keys).** `status: specified B-423 B-331` Baton serves no MCP endpoint and registers no
  delegated key (B-423, B-124). What a delegated key may do is R-BTN-186's. The design of
  `POST /v1/mcp` and the MCP credential is
  [the proposal, §2](../proposals/people-and-dashboard.md#2-mcp); OAuth for MCP clients that
  cannot send a bearer is [BATON_MCP_OAUTH_SPEC](../BATON_MCP_OAUTH_SPEC.md) (B-73). A person's
  MCP credential (driver `person`, proposed: [people §2](../proposals/people-and-dashboard.md#2-mcp))
  reaches taking a session claim, its moves and `claim.renew` (R-BTN-372) and `operator-work.list`
  (R-BTN-373) as tools; no delegated key reaches them (B-331).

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
    thresholds default to 5 percent idle and 24 hours stale. Text output ends with `PASS` or
    `FAIL` with the failing measures; JSON carries `verdict` and `failing` in the baton.soak/v1 format.

- **R-BTN-155 (dashboard sign-in and sessions).** `status: partly B-46 B-204 B-252 B-310 B-76 B-338 B-333`
  - **Every person signs in, and a session is one key's.** An administrator (R-BTN-57), an owner
    (R-BTN-58) and a member (R-BTN-204) each sign in to the dashboard. A session is one key's and
    carries that key's role: it may call every action the key may call through the CLI, on the
    same scope, but R-BTN-186's key-only acts, and no other (R-BTN-129). An owner's or member's
    session reaches only
    the arenas its key still owns or is a member of. A session is also a human
    where it acts as `human` (R-BTN-185).
  - **Authentication first, then one role.** A sign-in authenticates the person, then opens a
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
      are several, it answers `{choose: [{fingerprint, role, arenas}]}`, sets no cookie and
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
    key would call — `/v1/owner/{arena}/*`, `/v1/admin/*`, `POST …/attestations`, the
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
  - **Not built:** owners' and members' sessions, the role chosen after authentication, one
    session per tab and signing out of the browser (B-76, B-338); sign-in by a code the key
    holder confirms (`baton admin open`, `owner open` or `member open` binding it with that key,
    the session that key's), session revocation and confirmation codes
    ([the proposal, §3](../proposals/people-and-dashboard.md#3-sign-in-sessions-and-confirmed-actions);
    B-76, B-206).

- **A ticket's state.** Every live ticket is drawn under one state word. A ticket a snapshot
  reported closed is `closed`. Any other takes the first of these that applies, and lists every
  later one that applies as its `reasons`:
  1. `unconfirmed`: a completion no later snapshot has confirmed (R-BTN-10);
  2. `running`: a live claim;
  3. `waiting-person`: unclaimed, its queued leg a person's (R-BTN-116);
  4. `held`: a hold (R-BTN-12);
  5. `blocked`: `blocked_since` stands (R-BTN-75);
  6. `backing-off`: a backoff not yet over (R-BTN-122);
  7. `awaiting-sync`: unclaimed, not a person's, its queued leg ready and waiting on the
     snapshot clause (§6.6 rule 1);
  8. `suspended`: unclaimed, not a person's, its queued leg posted but not ready, or the
     snapshot placing it at no station.

  With none of them, it is `ready` when a leg is queued ready, else `closed` (an end station);
  neither is ever a reason. The Tickets screen's tab Blocked groups `held`, `blocked`,
  `waiting-person`, `backing-off`, `awaiting-sync` and `suspended`; Closed today is `closed`
  for 24 hours after a ticket closed.

- **The screens.** `src/core/screens.ts` is the one table of screens: each has an id (`root`,
  `tenant/<segment>` or `arena/<segment>[/{param}]`), a path, and the session role that may
  open it. The front serves the dashboard's shell at each path, every `{param}` one id-shaped
  segment, and at `/login`; the shell draws no data.
  - `/` is `root`.
  - Under `/arenas/{arena}`: `/board`, `/tickets`, `/tickets/{ticket}`, `/goals`,
    `/courses`, `/courses/{course}`, `/conditions`, `/conditions/{condition}`, `/runners`,
    `/runners/{runner}`, `/grants`, `/owners`, `/members`, `/tokens`, `/mcp-keys`, `/sync-keys`,
    `/policy`, `/settings`, `/bars`, `/consents`, `/attestations`, `/sync`; not built,
    `/operator-work` (R-BTN-373, for R-BTN-373's callers) and
    `/operator-work/requests/{request}` (R-BTN-374), B-333.
  - The tenant screens, an administrator's session only: `/arenas`, `/instances`,
    `/resources`, `/capacities`, `/settings`, `/state`, `/sessions`.

  What each screen draws, its controls, polling and wording are not built:
  [the proposal, §4](../proposals/people-and-dashboard.md#4-the-screens) (B-207, B-208, B-221).
  Every value a screen draws reaches it as a text node (§12.3).
