---
title: "3. Arenas and forges"
description: "A Baton hands out the tickets of the arenas its administrator registers."
---
## 3. Arenas and forges

A Baton hands out the tickets of the arenas its administrator registers. An arena's config
repository lives on a **forge** — GitHub, GitLab, Gitea — or on a plain git server (`git`). Core
reads no forge: the forge only selects which adapters an arena may use (credentials, dispatch,
notifications, PR facts) and how Baton builds links. Every adapter is optional; a bare
repository reachable over SSH is enough (R-BTN-105).

Not built, each a design its rule below still states:

- R-BTN-138: full immutable-id binding, mismatch records and conditions, verified and held
  renames, former-path resolution and administrative path changes (B-45).
- R-BTN-139: the policy's `forge_identities` list in place of `pushers` (B-560).
- R-BTN-140: policy-backed `code_repos` (B-560), sync-side enforcement via the observation
  field `repos_unlisted` and the `baton.repo-not-listed` condition (B-264), and code-repository
  consents (B-46).
- R-BTN-73: the per-arena notification route's pusher ids and the policy-backed runner identity
  check (B-560).
- R-BTN-94: a runner that answers sync wants and the retirement of workflow dispatch (B-559);
  B-288 owns the cut-over filter while dispatch remains.

**The forge adapters.** The rules of this section are written once, for every forge. Where a rule
says "the forge's" id, verifier, target or lookup, this table says what that is. A `git`
config repository has none of them.

| | GitHub | GitLab | Gitea |
|---|---|---|---|
| forge path segments (`git`: two, the administrator's choice) | two | two to four | two |
| `forge_repo_id`, `forge_owner_id` | repository `id`, owner `id` | project `id`, namespace `id` | repository `id`, owner `id` |
| the CLI's token for reading ids and facts | `GITHUB_TOKEN` | `GITLAB_TOKEN` | `GITEA_TOKEN` |
| CI identity token (R-BTN-15) and its ids | Actions OIDC: `repository_id`, `repository_owner_id` | CI `id_tokens`: `project_id`, `namespace_id` | none |
| notification route and verifier (R-BTN-73) | the App's `POST /v1/github/webhook`, `X-Hub-Signature-256` under `BATON_GITHUB_WEBHOOK_SECRET`; without the App, a repository webhook at `POST /v1/forges/{repository}/notify` with `X-Hub-Signature-256` under the arena's own secret | `…/notify`, `X-Gitlab-Token` equal to the arena's `webhook` secret | `…/notify`, `X-Gitea-Signature` (hex HMAC-SHA256) |
| events accepted | `push`, `pull_request`, `pull_request_review`, `issue_comment`, `workflow_run` | `Push Hook`, `Merge Request Hook`, `Note Hook` | `push`, `pull_request`, `pull_request_approved`, `pull_request_rejected`, `pull_request_comment`, `issue_comment` |
| fields read, and no others | `X-GitHub-Event`, `X-GitHub-Delivery`, `repository.full_name`, `repository.id`, `workflow_run.path`; push: `pusher.name`, `head_commit.author.email`, `sender.id` (on the per-arena route, not built, B-560) and, on the App route alone, the push record's fields (R-BTN-73); `pull_request.merged` | `X-Gitlab-Event`, `X-Gitlab-Event-UUID`, `project.path_with_namespace`, `project.id`; push: `user_username`, `user_id` (not built, B-560), `after`, and `commits[].id` and `author.email` for the head | `X-Gitea-Event`, `X-Gitea-Delivery`, `repository.full_name`, `repository.id`; push: `pusher.login`, `pusher.id` (not built, B-560), `head_commit.author.email` |
| dispatch target and its credential, which B-559 deletes (R-BTN-94) | `{kind: 'github-app'}`: `workflow_dispatch` with an installation token minted from the App's key (§12.7) | `{kind: 'gitlab-trigger', project_id, ref}`: the trigger token | `{kind: 'gitea', workflow, ref}`: the token of a bot user with write access to that one repository |
| PR facts (R-BTN-96) | PRs and reviews | merge requests and approvals | PRs and reviews |
| a PR's head repository is its base (R-BTN-139) | `pull.head.repo.id == pull.base.repo.id`; a null `head.repo` is a fork | `source_project_id == target_project_id` | `head.repo_id == base.repo_id` |
| a text's editors (R-BTN-139) | REST names none. A comment whose `updated_at` equals its `created_at` was never edited, so its author is all it has; any other comment's editors, and a review body's, cannot be read | `updated_by`, where present, is the author | as GitLab |
| can push to the base (R-BTN-139) | `GET /repos/{owner}/{repo}/collaborators/{username}/permission` is `admin` or `write` | `GET /projects/:id/members/all/:user_id` has `access_level` ≥ 30 | collaborator permission `write`, `admin` or `owner` |

No pipeline or job event is accepted from GitLab or Gitea. The App does not serve GitHub
Enterprise hosts.

### 3.1 The registry

- **R-BTN-47 (arenas).** `status: built` Baton keeps a registry of arenas
  (`repositories`, §13). Each has:
  - an id, `^[a-z][a-z0-9-]{0,39}$`, unique in its tenant (R-BTN-135);
  - its config repository's forge, forge path, `remote` and `web_base` (R-BTN-92) and the
    forge's ids (R-BTN-138);
  - its config repository's default branch, its sync credentials (R-BTN-93, R-BTN-15) and, with
    GitHub Actions, the `sync_workflow` allowed to post its board;
  - its optional dispatch target and unblocked trigger (R-BTN-94), its `weight` (R-BTN-61) and
    its owner settings (R-BTN-66).

  Only an administrator registers, changes or retires an arena, with its first owner keys
  (`POST /v1/admin/repositories`, R-BTN-57). A change never alters `forge`; it changes the
  forge path only by R-BTN-138's rules.

  - **Retirement** (`admin.repo.retire`, destructive, §12.2) is final. In the transaction that
    sets `retired_at`, Baton:
    1. revokes its sync keys and its runner grants (R-BTN-93, R-BTN-58);
    2. reaps each active claim on its tickets as an administrator's force-reap does, so a claim
       whose runner is alive is fence-pending (R-BTN-19), actor `admin:<fingerprint>`;
    3. closes its conditions still open after those reaps (R-BTN-160);
    4. deletes its `webhook_syncs` rows, its coalescing windows and its unblocked trigger, and
       its id from every account instance's `repositories` list (R-BTN-94, R-BTN-77, R-BTN-76).

    The steps for stores that are not built (owners' sessions, MCP credentials and OAuth, registration
    tokens, the outbox, ticket timers, code-repository consents) are
    [proposed](../proposals/data-model-and-api.md) with each store.

    Afterwards every rule reads live arenas only: a retired one has no dispatch,
    credential, owner, policy or count. A call looking it up uses the same refusal as for one
    never registered: `invalid-params` for runner mode, `forbidden` for registered reads and
    `repo.resync`, and `not-found` for ordinary arena lookups. Its rows stay, read-only,
    for administrators' reads. Two things stay live while one of its claims is fence-pending: the fence itself —
    cleared as R-BTN-19 specifies, and the seal waits for it (R-BTN-88),
    and the old holder's heartbeat, whose retired course is dropped rather than refused
    (R-BTN-3), can still report `fenced` — and the holder queries, which keep answering for its
    former path (R-BTN-7, R-BTN-138). Its id stays reserved in the tenant until purged (`conflict`);
    an export carries its tombstoned registry row alone (R-BTN-138, R-BTN-88).

  - **Purge** (`admin.repo.purge`, destructive, §12.2) is an administrator's key-only action.
    It refuses a live arena or an arena with a fence-pending claim (`conflict`, naming why),
    and an unknown id (`not-found`). In one transaction it deletes every row belonging to the
    retired arena, including its registry entry, and removes only its entries from shared
    bookkeeping. Rows owned by other arenas, including their tickets' references to the id,
    are not rewritten. Afterwards the id can be registered again, and all reads, including
    administrator reads of retired arenas and exports, see no trace of the purged arena's own
    state. Purge does not undo retirement or restore any grant, ticket or history.

  - **The seed.** `BATON_REPOSITORIES` seeds the registry at start, insert-only, through
    registration's validation: each entry is a registration's body, with or without its
    `owner_keys`, with the same cut-over default (R-BTN-28). It writes an entry's owner keys (`added_by: admin:seed`) only where that
    arena has no owner. A malformed entry, or an owner key that holds another role
    (R-BTN-57), stops the start before any entry registers. A key an administrator revoked and an
    entry naming a retired id are skipped and logged; an arena a skipped key leaves with no
    owner is named in `seed_owners` (R-BTN-179).
    The optional `BATON_OWNER_SEED` start input (R-BTN-55) is a JSON object mapping arena
    ids to lists of public owner keys. An entry supersedes the embedded `owner_keys` for that
    id and can seed owners on a live registration without an embedded seed entry. The overlay
    never registers an arena or restores a removed owner. Its keys undergo the same validation.
  - **A ticket's arena.** Every ticket belongs to one arena. Baton's API, events and dashboard
    name a ticket by its qualified id `<repository id>:<local id>`; runners, branch names and git
    use the local id. Two arenas may share local ids.
  - **One board per arena**: its own head and compare-and-set (R-BTN-11), observation
    counter (R-BTN-62) and sync run. A sync credential posts only its own arena's board.
  - **Relations stay in the arena, `depends_on` excepted.** A ticket's `parent` (so its
    children's `blocked_by`) names tickets of the same arena. Its `depends_on` may name a ticket of
    another arena registered with the same Baton by its qualified id; an unqualified id
    stays local, and an arena's own id spelled qualified is read as the local id alone. A
    qualified dependency resolves against the target's board (§4.4, R-BTN-120):
    the target must be live-registered and its ticket live or closed there, and a cycle through
    two boards is refused as one board's is.
    - **Visibility and consent.** A dependency shows the target ticket's state and title
      wherever the dependent's board is seen, and no other field of the target. It is accepted
      when every owner key and runner grant that sees the dependent's board sees the target's
      too. Otherwise it needs the target arena's owners' consent: one row on the target naming
      the dependent, given by `POST /v1/owner/{repository}/dependency-consents {repository:
      <dependent>, confirm: true}` (`withdraw: true` takes it back), judged by id at every use
      and never written by the dependent's own settings. Without it the post is refused
      `invalid-params` and the sync's dependencies read `forbidden`, both naming the consent
      route and the condition id if a notice already stands. Refusals do not raise a notice.
      The grant, key revocation and owner-key replies listed in §14 report the arena pairs
      the act newly leaves in this state, without refusing it. The CLI names the consent route
      for each pair.
      `baton.dependency-unconsented` is a `notify` on the dependent arena, one per target,
      with `detail: {target, count}` counting distinct live dependent tickets. Baton evaluates
      it in the transaction changing visibility (including runner registration, re-keying and
      token revocation under R-BTN-117), recording or withdrawing consent, or accepting
      the dependent's board. It closes when the target is visible or consented, or no live
      ticket on the dependent's board names it (R-BTN-163).
  - **Repositories a ticket changes** (`repos:`) are filter fields its course reports. They
    need no registration; what they reach is R-BTN-140's.

- **R-BTN-371 (an arena's API names).** `status: built`
  - **Both prefixes, one route.** Every route under `/v1/repositories[/…]` (§14) is also served
    as `/v1/arenas[/…]`, the rest of the path the same. Both hosts' front and core route a
    request by its `/v1/repositories` form, so the two names reach one handler and one
    authorization, and answer the same status, body and `ETag`. The request is not rewritten:
    its signature covers the path it was sent to (R-BTN-13).
  - **Both field names.** A JSON response's object that carries `repository` also carries
    `arena`, the same value, unless it already names one. A JSON Schema's `properties` map (an
    action's `input`, §11.3) is not such an object: it names the inputs a route takes.
  - **The old prefix is recorded.** A request served by its `/v1/repositories` path records a
    `deprecated_fields` sighting (`route.repositories`) once a day per arena, actor
    `api:<arena>` (`api:registry` for `/v1/repositories` itself): bookkeeping that moves no
    version (R-BTN-196), so a read stays a read and keeps its `ETag`. A refused request records
    nothing.
  - **Until B-358's cut.** The old prefix and field stay served and written until B-358's one
    cut, gated by the client-version floor (R-BTN-197), retires them; no alias is kept past it.
    The CLI's flags and environment variables, the dashboard and the stored names move in that
    same cut.

- **R-BTN-92 (a config repository is a forge, a forge path, a remote and a web base).** `status: built`
  - **`forge`**: `github`, `gitlab`, `gitea` or `git` (none), fixed for the arena's life.
  - **Forge path** (column `github`): segments of `[A-Za-z0-9_.-]{1,100}`, none `.` or `..`,
    none ending in `.git`, joined by `/`, as many as the forge allows (the adapter table).
    Compared case-insensitively and unique among the tenant's live arenas. It is for
    display and links; the forge's ids identify the config repository (R-BTN-138). Every
    repository name a ticket carries — `repos:`, `git:` URIs (§12.3), the branch-holder query's
    `?repo=` (§9), the markdown source's `repos` map (R-BTN-74) — is a forge path naming the
    arena's config repository or an entry with reach (R-BTN-140).
  - **`remote`**: the URL the sync and runners clone (`https://…`, `ssh://…` or
    `git@host:path`). Baton never fetches.
  - **`web_base`** (every forge but `git`): `https://<host>[:<port>]/<forge path>`, `https`
    only, no userinfo, query or fragment.
  - **The link rule.** A URL is the config repository's when, parsed as a WHATWG URL and
    percent-decoded, it is `https`, has no userinfo, has `web_base`'s host (case-insensitive)
    and port, and its path begins with `web_base`'s path segments **as whole segments**
    (`…/docs` does not cover `…/docs-evil`), with no `.`, `..` or empty segment, no backslash and
    no encoded `/`. Every link Baton accepts or draws for a config repository passes this rule; a
    `git` config repository has no `web_base`, so Baton accepts and draws no link for it.
  - **Lookups by path name the forge host.** A token or notification is matched among the
    arenas of its own forge host: GitHub's among `github` arenas on `github.com`.
  - The administrator may change `remote` and `web_base` (a move).

- **R-BTN-138 (a forge repository is named by its immutable ids).** `status: partly B-45` A path can be re-created
  by someone else after a rename, transfer or deletion; ids cannot.
  - **Registration records the ids** (the adapter table) as decimal strings
    `^[1-9][0-9]{0,19}$` in `forge_repo_id` and `forge_owner_id`, with `forge_host`. A forge
    repository without ids is refused `invalid-params`. `baton admin repo add` reads them from
    the forge's API; `--forge-ids <repo>,<owner>` supplies them offline. Ids are unique among a
    tenant's live arenas on one forge host (`conflict`). A webhook's numeric id is
    converted only when `Number.isSafeInteger` holds, else the delivery is ignored and logged.
  - **The ids decide.** A CI token, delivery or notification whose ids match passes whatever
    path it carries; one whose ids differ fails whatever path it carries. The fact adapter's read
    of a `code_repos` entry (R-BTN-140) is judged the same way: a mismatch fails the sync, naming
    the entry. A re-created path never gains reach.
  - **A mismatch**: a CI token is refused `unauthenticated`; a delivery or notification is
    ignored (its signature was valid) and never matched by path instead. Mismatches write no row
    per request: `forge_ids_seen.mismatch` keeps the last 5 distinct ids as `{ids, count,
    last_at}`, written at most once a minute, and the arena raises
    `baton.forge-ids-mismatch`.
  - **A verified rename** — a verified token, delivery or notification with matching ids and a
    new path — in one transaction rewrites the path and `web_base`'s path, appends the old path
    to `former_paths` (deduplicated, latest 10), and rewrites `remote` when it was
    `web_base` + `.git`; otherwise the arena raises `baton.remote-stale`.
  - **A held rename.** When a live arena already holds the new path, the old path is kept
    and the token still passes. The arena raises `baton.rename-held`; a claim on a ticket
    whose arena or code repository has a held rename is refused `not-eligible` (`rename-held`,
    §6); active claims on those tickets get a `requested` release (§6). The hold clears when a
    later verified rename stops colliding.
  - **Former paths reach the fence only** (the branch-holder query, §9), never authentication or
    links: `?repo=P` resolves to live arenas whose config repository's current path is `P`, and
    to one whose former path is `P` only while no live arena holds `P`. A `code_repos` entry keeps
    its own `former_paths` (latest 10), updated by id-matched deliveries. Several matches fail safe.
  - **Administrative changes (not built, B-45).** The design allows a confirmed manual path
    change to clear a held rename using the verified rename's rewrite, removal of a former path
    with `former_paths_remove`, and re-identification after a transfer with `forge_repo_id`
    and `forge_owner_id`. These fields are not supported by the arena change route (§14).
  - **Retiring** moves the path to `former_paths`, sets `github` to the tombstone
    `~retired/<id>` and stops reading `web_base`. The path validator and import (R-BTN-88)
    accept a tombstone only on a retired row.
  - Verified renames are `admin` events with `detail.action` `repo-renamed` (actor `sync`).
    The unbuilt administrative changes would record `repo-path-changed` or `repo-identified`
    (actor the administrator) for manual path changes and re-identifications, respectively.

- **R-BTN-61 (merging courses and arenas).** `status: partly B-352 B-332 B-543` Recommendations order each (arena,
  course) group by the default order (§6), then merge the groups by: (1) expedite, own before inherited
  (R-BTN-12, R-BTN-370); (2) an open join request (R-BTN-374); (3) the arena's `weight` (default 100), higher
  first; (4) the candidate's place in its own group; (5) fewer legs to an end; (6) `ready_since`,
  when its leg was queued, oldest first; (7) ticket id. The matching query reads at most 50 candidates per group after posted
  bars and, when owner bars or a run's unmet requirements (R-BTN-174) leave a group short, the group's next page, at most 4
  pages per group per request. The answer is the one checking every candidate gives. `?limit=`
  applies after the merge. A ticket is offered only for its queued leg (R-BTN-83), named in
  `legs`, a list of one.

- **R-BTN-380 (sharing a runner key's time across arenas).** `status: partly B-743 B-744 B-745`
  Account by runner key, across its runners and arenas. The claim is the unit of
  occupancy (§9.1). Only coordinated dispatch uses this accounting to select a claim.
  - A coordinated grant records bounded server observations made before consuming
    capacity: passing runner–ticket pairs, runner capacities and arena limits.
    Keep the sample with the active claim. An outside grant has only its actual
    assignment. Idle time earns nothing, and a past offer never supplies an
    alternative to a later claim.
  - Pin outside work to its actual assignment and deduct its usage first. Project
    the other occupied places onto the recorded alternatives by flow: a place
    reaches only runners observed for it; a runner reaches tickets witnessed for
    it across the active samples. Give a distinct ticket capacity one; use a
    runner's highest sampled capacity or actual count if higher. Bound an arena
    by the largest of its current count and remaining sampled limits. A revoked
    binding no longer supplies alternatives. The actual assignment always fits.
  - Maximize places for positive weights, progressively equalizing total target
    places divided by weight and freezing arenas at binding limits. Divide any
    unavoidable zero-weight residue with unit weights. Mixed samples or input
    approximations are estimates. Round target rates to millionths of a place by
    largest remainder, then arena id; the rounded rates still sum to occupancy.
  - Integrate `(target - actual) × elapsed` as balance, separately from historical
    actual and target. Compare current offers, active witnesses and continuing
    participants. Gaps and incomplete comparisons do not retire a participant.
    Retire one when no active sample includes it and its last binding is removed
    or a complete comparison finds no work. On membership change subtract the
    weighted mean of continuing normalized balances, with a separate unit-weight
    group for zero weights; entrants start at zero. Don't clip service differences.
  - Reset comparison balances on a real participant weight change, when enabling
    coordination, or after a day with neither active claims nor participating
    sessions. A same-value write or restart does not reset them. Disabling
    coordination stops sampled entitlement, not occupancy accounting.
  - For each opening, compare the ordinary passing offers in every supplied and authorized
    runner scope (§9.1). Do not use board-ready counts. Until the ceiling lives on the key,
    inconsistent effective grant ceilings stop coordinated starts, not upkeep or ordinary claims.
  - Prefer the best urgency class (R-BTN-61's effective expedite and bounds, then eligible join
    priority where implemented). Coordination itself supplies no join identity. Among those
    peers, prefer positive weights to zero. Prefer largest balance divided by weight, then
    smallest `(occupied + 1) / weight`, then least recently granted, then arena id. Use unit
    weights in an all-zero choice and compare ratios without rounding. A duplicate session or
    course does not add weight.
  - Within the chosen arena use the remaining R-BTN-61 order. For the same offer prefer the
    runner leaving the largest matching of remaining openings to distinct offers, then the
    runner serving fewer other eligible arenas, then runner id. Decide again for every place.
  - Estimate each arena's demand as its occupied count plus a maximum matching of additional
    distinct tickets to runner openings under host and key room. Use at most 32 passing tickets
    per runner and arena. Greedily apply shared seat and leg limits in default order, then rematch
    unused places once. Keep the larger feasible witness when fixing the winning pair to compare
    witnesses. Mark truncation or a constrained approximation. No admission relies on the
    estimate. Keep the active witnesses when another session refills; two alternatives available
    only through one runner's place cannot earn two places between them.

### 3.2 Who may post a board

- **R-BTN-93 (sync keys and the one verifier).** `status: built` An arena's sync authenticates with a sync
  key, a CI identity token (R-BTN-15) or a machine key granted on the arena (R-BTN-102,
  R-BTN-146). An arena with a plain `git` config repository may register without a CI identity
  or sync key and rely on runner grants instead.
  - **A sync key** is an SSH key of R-BTN-13's types in one `sync_keys` row: exactly one
    arena and one role. An SSH key that owns the arena and matches the current membership
    approver list (R-BTN-188) may add and revoke sync keys through §14's owner routes. A
    break-glass line alone does not confer ownership; delegated credentials may not manage
    sync keys (R-BTN-130). An administrator manages them through arena registration and changes,
    or revokes them through R-BTN-57. A key already serving an arena,
    or holding another role, is `conflict`; any other key is `forbidden` at `/v1/sync/*`.
    Requests are signed as R-BTN-13 says (namespace `baton-request`, same nonce cache).
    Revocation takes effect at the next request.
  - A sync key is bound to no branch: whoever holds it is the sync. `baton repo init` writes a CI
    configuration in which only default-branch runs can read it.
  - **`verifySync(req) → {repository}`** is the only check. It refuses `unauthenticated`
    (no credential, bad signature, unknown or revoked key, a token that fails) or `forbidden`
    (another role, a key that is no sync credential, a machine key with no grant
    there). Every `/v1/sync/*` route uses only its answer.

- **R-BTN-15 / R-BTN-156 (CI identity tokens).** `status: built` `status: built` `ci_identity` (§13) is NULL (sync keys only),
  `{kind: 'github-actions'}` or `{kind: 'gitlab-ci', issuer}`. A token is verified in
  the Worker. Its audience is `BATON_ORIGIN` (R-BTN-56; GitLab's adds `#sync`), its ids equal the stored ones
  (R-BTN-138), and it comes from a run on the default branch:
  - **GitHub Actions OIDC**: issuer `https://token.actions.githubusercontent.com`; `ref` is the
    default branch; `job_workflow_ref` is
    `<repository>/<sync_workflow>@refs/heads/<default branch>` and equals `workflow_ref` (the
    sync is the run's top-level workflow); `event_name` is `push`, `schedule` or
    `workflow_dispatch`. GitHub's token lasts five minutes and a sync may take longer, so the
    CLI asks for a new one when less than a minute of the present one is left. If GitHub answers
    none, the run fails with that error and never sends the old token. A bearer passed with
    `--token` or `BATON_SYNC_TOKEN` can't be renewed and is sent as it is.
  - **GitLab CI `id_tokens`**: issuer equal to `ci_identity.issuer` and listed as a
    `gitlab_issuer` in `BATON_FORGE_SECRETS` (keys at `<issuer>/oauth/discovery/keys`, never
    fetched from a token's own `iss`); `ref_type: branch`, `ref` the default branch;
    `ref_protected: "true"`; `pipeline_source` in `push`, `schedule`, `web`, `api`, `trigger`;
    audience `<BATON_ORIGIN>#sync`. `repo init --forge gitlab` writes a sync job that reads no
    pipeline variables, and refuses a sync key unless the default branch is the only protected
    ref.
  - A token reads and writes its own arena's board only. Whoever can push the
    default branch can post any board for it (R-BTN-66); the token proves only default-branch
    origin. No push changes the state Baton holds for authority (§12).

### 3.3 Triggering a sync

- **R-BTN-94 (the sync want is the one trigger; whoever pulls it runs the sync).** `status: partly B-152 B-559` Baton records
  a sync want in the transaction that causes it, including on unblocking (R-BTN-77) and on a
  forge notification (R-BTN-73). It keeps the earliest request time and fences the want at the
  last observation number handed out, or zero before the first. A post numbered above that
  fence clears the want (R-BTN-62), including a legacy held post. Baton starts no sync itself and
  holds no credential that acts on a forge (not built, B-559).
  - **Pulling.** The routes in §14 expose the want and the most recently posted `head_sha`, even
    when the board head did not move; a sync or owner may request a want. Polling is read-only
    except for the signing nonce; usage is accounted for separately. A runner, a cron job or a
    CI schedule that polls them and runs the sync while a want stands is not built (B-559,
    [tickets and sources](../proposals/tickets-and-sources.md)); the generated sync workflow
    runs the sync on its schedule.
  - **Diagnostics.** Needs you shows `baton.sync-late` after 30 minutes,
    and `baton.forge-secret-missing` for a configured dispatch or webhook missing its secret.
    The sync and Needs-you reads compute these diagnostics on read, never storing them as
    conditions. A resync with a missing dispatch secret still records a want but reports that
    it did not dispatch (§14).
  - **Workflow dispatch** is built and goes once runners poll (B-559): Baton also starts the
    arena's sync workflow through its dispatch target (`dispatch`, §13, per forge as the adapter
    table says, with a host-secret credential, R-BTN-55, §12.7). Queued sync dispatches,
    from the GitHub App webhook or other triggers, share one 30-second window per arena in
    `webhook_dispatch`, with a trailing dispatch. The alarm's ten-minute backstop applies only
    to arenas with a dispatch target (S-BTN-56). For arenas enrolled by a forge delivery in
    `webhook_syncs`, it measures from the dispatch stamp. Without enrollment it measures from
    the later of the last board post and dispatch (using the want's time if no board has been
    posted), and checks only for a standing want, a ticket waiting on CI, or a ticket waiting
    for a post-end snapshot. Baton records
    wants on either side of cut-over, but transaction-triggered workflow dispatches wait for
    cut-over unless Baton requests them independently of mode (for example, from the GitHub
    App webhook, its alarm, or an explicit sync request). Pending dispatches are deduplicated
    by arena and workflow kind and sent after commit. The owners' `unblocked_trigger` workflow
    runs regardless of mode, with its `tickets` input and its own coalescing (R-BTN-77); setting
    it is a loosening (R-BTN-186). A dispatch the forge refuses is retried at most once, then logged with its
    reason. While it lasts, Baton dispatches only what is named, though the App's Actions: write
    could start any workflow: the arena's own target (§12.7), and an `unblocked_trigger` naming a
    default-branch workflow of the arena's config repository that declares a `tickets` input (on
    GitLab, only whether to call it), any other target being `invalid-params`; its credentials
    are host secrets, never in SQLite or an export (§12.8).
    If a post answers a sync want before its trailing dispatch is due, Baton clears the
    trailing marker without opening a new window or advancing the backstop's dispatch stamp.
    Changing or removing the arena's dispatch target clears the unblocked trigger in the same write.
  - **What Baton holds.** `BATON_FORGE_SECRETS` is JSON keyed by arena id, `{forge,
    gitlab_issuer?, webhook?, webhook_sources?, trigger_token?}`, beside the GitHub App's secrets (R-BTN-55). A
    webhook secret verifies an inbound delivery. A trigger token and the App's key act only to
    dispatch, and go with it (B-559). Registration refuses an arena whose entry names
    another forge.
    The `webhook` credential is for the forge and host of the arena's config repository.
    `webhook_sources` lists up to 16 additional `{forge, host, webhook}` credentials, each for the stated forge and host. Use a
    distinct secret for each source and route; a delivery verifying against more than one source
    on its route is refused.
- **R-BTN-73 / R-BTN-95 (forge notifications are only triggers).** `status: built` `status: built` A notification
  records a sync want (R-BTN-94); it never computes or carries state. Baton reads from it only the fields the adapter
  table lists.
  - **Routes.** Each forge's route and verifier are the adapter table's; a `git` config repository
    has none. Both routes authenticate in the Worker before parsing the body and answer `204`
    for a verified delivery. On either, a body over
    26,214,400 bytes is refused `too-large` on its `Content-Length`, or once that many bytes
    have been read, before any digest is computed. Every comparison is constant-time over
    equal-length digests.
  - **Dropped:** a delivery id seen in the last 24 hours (`webhook_deliveries`); a
    `workflow_run` whose path is the arena's `sync_workflow`, so a sync never triggers itself.
  - **Which sync.** An App delivery records a want for the arena whose config repository it
    names and for each arena whose `code_repos` lists it. The per-arena route records a want
    only for the arena in the route, and only when the delivery names that arena's config
    repository or one of its `code_repos`. Membership is by forge repository id on the forge and
    host bound to the verifying credential (R-BTN-92, R-BTN-138), never a host from the request. On this
    route only an arena that predates the notification migration and still has no stored id can
    match by path. A new registration with configured webhooks requires `forge_repo_id`.
    Tickets' `repos:` play no
    part on the per-arena route. A GitHub `pull_request` records one only when it is a
    merge (`pull_request.merged` is `true`), whatever its base branch.
  - **The push record.** A GitHub push delivery to a branch is recorded for ticket provenance
    (R-BTN-194) and control notices (R-BTN-187): `sender.id`, `sender.login`, `ref`, `before`,
    `after`, `forced` and each commit's `id` with its `added`, `removed` and `modified` paths,
    up to 30 commits and 600 paths. A delivery past the bounds is remembered `truncated` with no
    paths. A forced push, an unknown `forced` flag, a missing destination commit or missing path
    lists also make the record `truncated`, keeping any paths actually supplied within the bounds.
    A delivery that does not parse is not recorded. The delivery still records a want. The
    record lives 24 hours.
  - **Findings.** From the delivery's own fields, reading no repository content: a push by a
    runner forge identity (R-BTN-188's `forge_identities`, class `runner`) to a repository no open claim's scope
    covers records an `unclaimed-write` finding (§12.9), an open claim being one still holding
    its ticket — active, completed and unconfirmed, or reaped fence-pending.
  - The default workflow's `schedule` answers the want without the App (R-BTN-94); no rule
    assumes it fires.

- **R-BTN-105 (a sync reads the commit it syncs; a plain server needs nothing).** `status: built`
  - **Every input from the commit.** A sync reads tickets, `.baton/`, each course's
    `course.json` and `sync.mjs`, and the ticket source from the commit it posts — the remote
    default branch's head as just fetched — in a detached worktree of the whole commit (never
    a working tree), with `.baton/package.json`'s dependencies installed by R-BTN-133's rules
    and sourced courses read from their source (R-BTN-134).
  - **Runners that sync** are not built (R-BTN-94, B-559).
  - **A plain config repository** is a bare repository reachable over SSH. No hook, spool, sync account
    or sync key is required. `baton repo init --forge git` prints the server settings it relies
    on: no non-fast-forward pushes, no deletes, and a restricted login shell for runner keys.
    The git server's `authorized_keys` and Baton are separate authorities; revoking a key needs
    both.
  - A client-side git hook is never a trigger: it fires before anything is shared.

### 3.4 Reading the forge

- **R-BTN-96 (course facts come from an adapter per forge).** `status: built B-29` The CLI reads PR facts for every
  course (R-BTN-203), not only one whose `course.json` declares `facts: ["prs"]` (R-BTN-134),
  through a **fact adapter** chosen
  by the forge of the repository it reads — the config repository's by its own, each code
  repository's by its own (R-BTN-140) — mapped to one set of facts: a PR's head branch, state, head checks,
  verdicts on the head, its merge commit, and its title and body (read for R-BTN-203's evidence,
  never posted). Each fact carries `repository`, fork-ness and `pusher` (R-BTN-139). The
  verdict line `<!-- baton:verdict approve|changes -->` works on every forge.
  - The adapter reads, for every course (R-BTN-203 reads any course's tickets), the arena's
    config repository and every repository with reach (R-BTN-140) that a live ticket names (deduplicated, case-insensitive), under one request
    budget **per host**. A `git` config repository is read by no adapter; the arena's code repositories are read on
    their own forges. An unreadable or missing repository, or an answer carrying errors, fails
    the sync, naming the tickets; a partial reading is never posted.
  - On GitHub the adapter lists PRs over REST and reads owned PRs' detail with only the fixed
    `BatonPrDetail` and `BatonPrComments` GraphQL documents in `src/shared/githubSyncQueries.mjs`,
    with variables checked against that module's bounds. It uses REST for reads the documents
    do not cover. A GraphQL HTTP 4xx or 501 (Not Implemented) is a refusal unless it signals a
    rate limit (429, or an answer with exhausted-quota or retry headers). On refusal, the adapter
    reads the refused detail and the host's remaining PRs over REST. Both readers produce the
    same facts.
  - A GitHub fact read that answers 500, 502, 503 or 504, times out or has an unreadable JSON
    body is retried at most twice in the same sync, with a short jittered delay. The sync logs
    each retry with its request and failure reason. A GraphQL detail batch that exhausts those
    retries is read over REST without disabling GraphQL for later batches; an exhausted GraphQL
    comment page restarts its PR over REST. If a required REST read still fails, no snapshot is
    posted. Rate-limit answers do not retry or fall back. Other transport failures and GraphQL
    errors still fail the sync, subject to the check-suite rule below.
  - All GitHub requests, including retries, refused GraphQL requests and their REST fallback, share the
    per-sync budget: at most 500 per host that reports a primary quota of at least 5,000 requests
    an hour, and at most 200 per host that reports less or none. A board that needs more fails the
    sync before it exceeds the limit.
  - On GitHub a PR's checks are read only while it is open. A merged or closed PR's list
    is empty: no standard course reads it, and the requests would grow with the finished PRs of
    live tickets. A course's own `sync.mjs` gets the empty list too.
  - Where a token cannot read a repository's check suites, that repository's heads' checks are
    their Actions workflow runs (a completed run's conclusion, none while it runs); a token that
    cannot read those either fails the sync.
  - The `branch` course, which reads the config repository's git alone, is not built:
    [the proposal](../proposals/branch-course.md).

- **R-BTN-369 (a runner's host may route the CLI's forge requests).** `status: built B-504 B-505`
  The CLI's environment may name, per forge, a REST base URL `BATON_<FORGE>_API_URL` and a
  token file `BATON_<FORGE>_TOKEN_FILE`, and with them a git base URL `BATON_<FORGE>_GIT_URL`, `<FORGE>` being the forge's name in capitals
  (`BATON_GITHUB_API_URL`). They apply to the repositories on that forge's public host, and
  only together: with one set and not the other, every request the CLI would send with a
  credential for that forge fails, naming both.
  - **The base URL.** It is an `https` URL with no user, query or fragment, and may have a path
    (a gate's `/api/v3`); the CLI appends a route to it as it appends one to the forge's API
    origin. With it set, every REST request the CLI makes with a credential for such a
    repository goes there: the fact adapter's (R-BTN-96), the trusted runner's reads
    (R-BTN-182) and every other one. A request the CLI makes with no credential keeps the
    forge's origin. Pages are requested at the base URL as they are at the forge's. Requests
    count against the budget of the forge's host (R-BTN-96), and the rate headers the base URL
    answers are read as the forge's. Links drawn for people stay under `web_base` (R-BTN-92).
    The CLI makes no such request through the forge's own command-line client. The sync's GitHub
    GraphQL reads (R-BTN-96) use `/graphql` beside the base URL (`/api/graphql` for one ending `/api/v3`).
  - **The token file.** The CLI reads it at each request and sends its content as it would send
    `<FORGE>_TOKEN`, ignoring that variable and `GH_TOKEN`, so a token replaced in the file is
    used from the next request. The file holds one line of 1 to 256 printable ASCII characters
    with no space; a missing, unreadable or other file fails that request, naming the variable
    and never its content, and no other credential is tried.
  - **Where they come from.** The CLI reads both from its own process environment: on a runner's
    host, what the host set; in a session, what the runner's executor set there (R-BTN-107), so
    a leg's stub reaches the forge as its host decided. It takes neither from repository content,
    a ticket or a leg's output. What the runner hands a leg, and what is masked, is R-BTN-144's.
  - **Git.** `BATON_<FORGE>_GIT_URL` is an `https` URL with no user, path, query or fragment (a
    gate's origin), set only with the other two; with it set alone, or with a malformed value,
    every credentialed request fails as above. With it set, a git remote URL
    `<git base>/<owner>/<name>`, with or without `.git`, names that repository on the forge's
    public host wherever the CLI reads a repository from a remote (a runner's arenas, a sync, a
    request, a PR's close), and every git URL the CLI builds for such a repository is under it,
    but a trusted write's, which uses R-BTN-182's push URL where one is set;
    a remote on the forge's own host still names its repository as before. Git's credential and
    its trust in the base's certificate are the host's git configuration's, which Baton neither
    sets nor reads.

- **R-BTN-139 (on a forge, only pushers' writes count).** `status: partly B-46 B-119 B-484 B-506 B-560` The fact adapter marks every PR,
  comment, review and approval `pusher` or not, once per sync run. Standard station functions
  read only pushers' facts; the adapter exports `pusher` to a course's own `sync.mjs`; whatever
  station function runs, the CLI drops every posted marker and output whose author is not a
  pusher, and the sync log counts them per PR. `pusher` is the word for this trust in a forge
  author; `trusted` is kept for the leg property (R-BTN-182).
  - The sync reads the roster from the config repository's forge, separately from deciding
    which bases' pushers count here (R-BTN-66).
  - **PRs that count.** A PR found by `branch_pattern` counts only when its head repository is
    its base repository by id (the adapter table) and its base is the arena's config repository
    or a `repos:` entry with reach (R-BTN-140). A fork's PR counts only when a pusher names it in `prs:`; its
    outsiders' words still do not count.
  - **Words that count only from pushers:** verdict lines, adjudication and conclusion
    lines, forge review states and approvals, and every `baton:` marker (comment, review or PR
    body). A text counts only when its author **and every editor** are pushers.
    On GitHub, a comment counts only when it was never edited (the adapter table), and a review's
    body never counts as text; the review's state counts from its author alone.
  - **Outputs on GitHub.** A GitHub comment never vouches for a leg's output (R-BTN-82), neither
    one on a commit nor one on a PR: REST names no editor of it. An output reaches Baton there as
    the holder reports it, and a run whose record exists only in a comment is not recovered. The CLI posts no comment to
    witness an output, a ticket close's included (B-506).
  - **A pusher**: a forge identity of class `pusher` in the policy's `forge_identities`
    (R-BTN-188), or someone the forge reports can push to the PR's base, read on the base
    repository's own forge with that host's token. Every rule here applies per host. Built
    today as the owners' `pushers` setting, `{host?, id}` entries (B-560).
  - **Failures.** A permission or editors read that errors aborts the sync run, which posts
    nothing and releases its number (R-BTN-150). Only a token known to lack the scope degrades:
    permissions to the listed pushers alone, logging `baton.pushers-degraded`; a text whose editors
    cannot be read does not count. Permissions are cached per author per run and re-read every
    sync, so a verdict whose author lost push stops counting from the next snapshot on.

- **R-BTN-140 (code repositories are the owners' list).** `status: partly B-560 B-264 B-46` The policy's `code_repos` (R-BTN-188; built as an owner setting, B-560) lists
  forge repositories, each on the forge and host its entry names: an entry is `{path, forge?,
  host?}`, and omitted `forge` and `host` are the config repository's — on a `git` config
  repository both are required (`invalid-params`, naming the entry). Baton stores `{path, forge, host, repo_id, owner_id,
  web_base}`; `forge` is `github`, `gitlab` or `gitea` (a `git` code repository has no PR facts
  and is refused), `host` a lowercased DNS name with optional port, and `web_base` that host and
  path. An entry's path is unique case-insensitively among the config repository's path and every
  entry, whatever its host, so a name resolves without one; a list with a duplicate is refused
  `invalid-params`. `baton owner settings` reads each entry's ids from its forge or takes
  `--forge-ids`, and posts them; Baton never fetches, and the ids decide at every read
  (R-BTN-138). A re-written list keeps the ids of the paths it keeps.
  - **Reach by name.** An arena that lists no `code_repos` at all, under a policy whose
    `repos.unlisted` is `by-name` (R-BTN-188), reaches a `repos:` entry as a listed one when the
    posted forge path is under the config repository's owner on its forge host. Such an entry
    carries no id, so nothing fences a re-created path and no consent is judged for it; an arena's config
    repository in the tenant is reached this way only while the arena's own policy's
    `repos.unlisted` is `by-name` too. In every other case the list alone gives reach. While a
    code repository sits on a host other than the config repository's, the policy may name no
    human identity and no floor may stand (R-BTN-188). Baton already enforces the knob for
    claim and pointer reach; enforcement by the sync using `repos_unlisted` is not built (B-264).
  - **Consent.** The consent an arena of the tenant gives to being listed is not
    built: [the proposal](../proposals/data-model-and-api.md).
  - **What reach gives.** A `repos:` entry has reach only when it resolves, its path first
    mapped to its current one by id, to an id in `code_repos`, or by name as above. Only such an
    entry may be named by a `git:` or `https://` input URI the runner fetches (§12.3); be
    searched for PRs or named in `prs:` (R-BTN-139); map a branch in the branch-holder query
    (R-BTN-141); carry a person leg's question `url` (R-BTN-116). Any other entry is shown and
    filtered on only; raising `baton.repo-not-listed` is not built (B-264).
  - `POST /v1/sync/observation` hands the sync the effective `code_repos` (entries with their
    ids) and the pushers (R-BTN-139). The `repos_unlisted` field is not built (B-264).

- **R-BTN-141 (a branch pattern's grammar and reach).** `status: partly B-46 B-141`
  - `branch_pattern` and `previous_branch_pattern` (R-BTN-51): a literal prefix of 1–64
    characters of `[A-Za-z0-9._/-]` ending in `/` or `-`; `{ticket}` exactly once, optionally
    beside `{repository}` with a literal separator; then nothing, or one separator from
    `/ - _ .` and an optional trailing `*`. At most 128 characters. `*` matches
    `[A-Za-z0-9._/-]*`; no `?`, `[` or `**`. Default `claude/{ticket}-*`.
  - The sync refuses any other pattern and posts nothing; Baton refuses it in a posted
    registry (`invalid-params`). A pattern matches `refs/heads/*` only.
  - **Longest id wins.** `.` and `-` are both id characters and separators, so `claude/T-12-1-impl`
    matches `T-12` and `T-12-1`. A branch maps to a ticket only when no other ticket of the
    same arena whose id is longer also matches it; the fact adapter, standard station
    functions, the local branch check and the branch-holder query all apply this. A child not yet
    posted cannot win yet: until its first snapshot the query maps its branch to the parent.
  - **The branch-holder query** (§9) maps a branch of git repository G only to tickets whose
    arena's config repository is G or whose `repos:` entry for G has reach (R-BTN-140), and
    names only tickets of arenas the asking key is granted on; any other match answers
    `held_by_other: true`, with no ids.
