// views.ts — the dashboard and terminal read models, shared by their entity reads.
import type { BatonCore } from './baton';
import { headOf } from './sync';
import { fileUrl, hiddenSessionLink } from './links';
import { briefMark, writtenBy } from './provenance';
import type { Repository } from './registry';
import { readRoster } from './roster';
import { withWaiting, type Inherited } from './waits';
import type { BoardOutputFilter } from './ports';

type StateViewCore = Pick<BatonCore, 'sql' | 'now' | 'capacityFigures' | 'registry' | 'courses' | 'queues'
  | 'runners' | 'claims' | 'admin' | 'instance' | 'blocks' | 'notices' | 'stations' | 'cutover' | 'capacity'
  | 'scope' | 'questions' | 'conditions' | 'waits' | 'history' | 'resources' | 'observations' | 'provenance' | 'syncDiagnostics'>;

/** Runner diagnostics: a BATON_KEYS list that was refused, or that names a revoked key (R3-1239). */
export function keysNotice(core: Pick<BatonCore, 'sql'>): { refused?: string; revoked_listed?: string[] } | null {
  const raw = core.sql<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'keys_notice'`)[0]?.value;
  return raw ? JSON.parse(raw) : null;
}


/** §14 Needs you, B-127: the unsigned control changes of the last 7 days, newest first, of
 *  repositories that require their control inputs signed — by `at`, then `seq`, the order
 *  `events_by_kind_at` reads in (B-235), so the window reads only its rows. */
export function unsignedControlView(core: Pick<BatonCore, 'sql'>, now: number) {
  return core.sql<{ repository_id: string; at: number; detail_json: string }>(
    `SELECT repository_id, at, detail_json FROM events WHERE kind = 'unsigned-control' AND at > ? ORDER BY at DESC, seq DESC LIMIT 100`, now - 7 * 86_400_000)
    .map((row) => {
      let detail: Record<string, unknown> = {};
      try {
        detail = JSON.parse(row.detail_json) as Record<string, unknown>;
      } catch {
        detail = {};
      }
      return { repository_id: row.repository_id, at: row.at, ...detail };
    });
}

// ── the dashboard's state (§14: Ready and Providers in rollout step 1) ─────────────────

/** One registered repository as the state lists it (B-90: `baton board` reads the same):
 *  its own head and its own mode (R-BTN-47, R-BTN-28), and its courses with their queues. */
function uiRepo(core: Pick<BatonCore, 'sql' | 'courses' | 'queues' | 'runners'>, repo: Repository) {
  const sha = headOf(core, repo.id);
  const head = sha ? core.sql('SELECT sha, parent_sha, received_at, ticket_count FROM board_snapshots WHERE repository_id = ? AND sha = ?', repo.id, sha)[0] ?? null : null;
  const courses = core.courses.all().filter((c) => c.repository_id === repo.id).map(({ id, version, min_runner_version }) => ({ id, version, min_runner_version,
      // R-BTN-79: the course's intake and each of its queues, for the Courses view.
      intake: core.queues.intake(repo.id, id), queues: core.queues.legs(repo.id, id).map(({ leg, depth, max_queue }) => ({ leg, depth, max_queue })) }));
  return { id: repo.id, github: repo.github, forge: repo.forge, web_base: repo.web_base, default_branch: repo.default_branch, weight: repo.weight, head, mode: core.runners.mode(repo.id), courses };
}

/** `GET /v1/admin/repositories` (B-90, R-BTN-179): the registry as the dashboard's state lists
 *  it — one section of `stateView`'s answer, built by the same `uiRepo` it maps over. */
export function adminView(core: Pick<BatonCore, 'registry' | 'sql' | 'courses' | 'queues' | 'runners'>) {
  return { repositories: core.registry.all().map((repo) => uiRepo(core, repo)) };
}

/** `GET /v1/owner/{repository}/grants` (R-BTN-146, B-90): the repository's owner keys, the
 *  grants on it, and its owners' settings — the dashboard's state's own reads, for its owners. */
export function grantsView(core: Parameters<typeof readRoster>[0] & Pick<BatonCore, 'admin'>, repo: string) {
  // The same four sections `stateView().limits` serves, over one repository: owners, grants
  // settings and the bars in force.
  const limits = core.admin.view(core.now());
  const roster = readRoster(core, repo);
  return {
    repository: repo,
    owners: limits.owners.filter((o) => o.repository_id === repo),
    // R-BTN-58: a key granted here may be granted elsewhere too, and its holder decides once
    // for all of them — so each row also names the other repositories that key holds
    // (`other_repositories`, revoked grants excluded).
    grants: limits.grants.filter((g) => g.repository_id === repo).map((g) => ({
      credential_id: g.credential_id, hostname: g.hostname, label: g.label, repository_id: g.repository_id,
      capabilities: g.capabilities, max_claims: g.max_claims, granted_by: g.granted_by, granted_at: g.granted_at,
      deliver_interactions: g.deliver_interactions,
      other_repositories: limits.grants.filter((o) => o.credential_id === g.credential_id && o.repository_id !== repo).map((o) => o.repository_id).sort(),
    })),
    settings: limits.settings.find((s) => s.repository_id === repo) ?? null,
    roster: { state: roster.state, ...(roster.state === 'fresh' ? { expires_at: roster.expires_at } : {}) },
    // R-BTN-67: the bars in force and scheduled, always carrying their repository's id.
    bars: limits.bars.filter((b) => (b as { repository_id: string }).repository_id === repo),
    server_time: core.now(),
  };
}

/** `GET /v1/repositories/{repository}/board` (B-90): the dashboard's view of one repository —
 *  the repository as the state lists it, its `ready` tickets,
 *  derived by the same `readyRows` it derives them with, for one repository — and one field the
 *  dashboard does not have. `granted_capabilities` is the key's grant's capabilities — the
 *  heartbeat answer's field — so a granted runner knows its grant from the read alone; null
 *  for a key no grant binds and for an owner's or an administrator's key. `holders` (B-129) is
 *  the repository's live claims with each holder and its lease's end — the lock a session
 *  claiming through git reads with the same request (R-BTN-179's one-answer rule). */
export function boardView(core: BatonCore, repo: string, granted: string[] | null = null, sessionLink = hiddenSessionLink, runnerId?: number, scoped = false) {
  const now = core.now();
  const repository = uiRepo(core, core.registry.get(repo)!);
  const posted = readyRows(core, [repository], repo);
  const offers = runnerId == null ? null : core.claims.offerOrder(runnerId, scoped ? repo : undefined);
  const ready = offers ? posted.map((row) => ({ ...row, ready_position: offers.get(String(row.id))?.position ?? null }))
    .sort((a, b) => (a.ready_position ?? Infinity) - (b.ready_position ?? Infinity)) : posted;
  return {
    ...core.boardProjection?.(now, (filter) => boardOutputs(core, repo, filter)),
    repository,
    ready,
    external: core.sql(`SELECT t.id, t.title, t.project, s.station, json_extract(t.display, '$.status') AS source_status
      FROM external_tickets e JOIN tickets t ON t.id = e.ticket_id LEFT JOIN ticket_stations s ON s.ticket_id = t.id
      WHERE t.repository_id = ? AND NOT EXISTS
        (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id) ORDER BY t.id`, repo),
    holders: core.claims.holdersOf(repo, sessionLink),
    granted_capabilities: granted,
    server_time: now,
  };
}

/** Read a bounded set of holder output envelopes for this repository without interpreting values. */
function boardOutputs(core: Pick<BatonCore, 'sql'>, repo: string, { leg, name, schema, since }: BoardOutputFilter) {
  const max = 1000;
  const rows = core.sql<{ ticket_id: string; run: number; recorded_at: number; value_json: string }>(
    `SELECT ticket_id, run, recorded_at, value_json FROM leg_outputs
     WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';' AND recorded_at >= ?
       AND leg = ? AND name = ? AND schema = ? AND source = 'holder' AND value_json IS NOT NULL
     ORDER BY recorded_at DESC, ticket_id, run DESC LIMIT ?`, repo, repo, since, leg, name, schema, max + 1);
  return { truncated: rows.length > max, rows: rows.slice(0, max).map(({ value_json, ...row }) => ({ ...row, value: JSON.parse(value_json) as unknown })) };
}

type ReadyItem = {
  id: string; repository_id: string; local_id: string; path: string; title: string; project: string | null;
  node: string | null; queue: string | null; requires_clause: string; operator_only: number;
  ord: string | null; rank: number | null; expedite: number; snapshot_sha: string; last_written_by: string | null;
  brief: string | null; station: string; next_leg: string; inherited_expedite: string | null;
  inherited_rank: number | null; inherited_rank_from: string | null;
};

/** R-BTN-370's `inherited?` from a row carrying `inherited_expedite`, `inherited_rank` and
 *  `inherited_rank_from`. */
function inheritedField(r: ReadyItem): { inherited?: Inherited } {
  const inherited: Inherited = { ...(r.inherited_expedite ? { expedite: r.inherited_expedite } : {}),
    ...(r.inherited_rank != null && r.inherited_rank_from ? { rank: { rank: r.inherited_rank, from: r.inherited_rank_from } } : {}) };
  return Object.keys(inherited).length ? { inherited } : {};
}

/** Ready: a ticket whose queued leg its sync posts ready (R-BTN-70), the interim post's
 *  included — it places each ready item at its course's start (round 2, 2-A-4). For one
 *  repository when `repository_id` is given (B-90's board), every one otherwise. */
function readyRows(core: Pick<BatonCore, 'sql'>, repositories: ReturnType<typeof uiRepo>[], repository_id?: string) {
  const byId = new Map(repositories.map((r) => [r.id, r]));
  // S-BTN-170 / G-BTN-77: pass the fixed fields as one JSON value per
  // ticket to avoid converting every column separately on large boards.
  const rows = core.sql<{ item: string }>(
    `SELECT json_object(
       'id', t.id, 'repository_id', t.repository_id, 'local_id', t.local_id, 'path', t.path,
       'title', t.title, 'project', t.project, 'node', t.node, 'queue', t.queue, 'requires_clause', t.requires_clause,
       'operator_only', t.operator_only, 'ord', t.ord, 'rank', t.rank, 'expedite', t.expedite,
       'snapshot_sha', t.snapshot_sha, 'last_written_by', t.last_written_by, 'brief', t.brief,
       'station', s.station, 'next_leg', s.next_leg, 'inherited_expedite', u.expedite_from,
       'inherited_rank', u.rank, 'inherited_rank_from', u.rank_from) AS item
     FROM tickets t JOIN repositories p ON p.id = t.repository_id
     JOIN ticket_stations s ON s.ticket_id = t.id
     JOIN ticket_next_legs a ON a.ticket_id = t.id AND a.leg = s.next_leg AND a.state = 'ready'
     LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
     LEFT JOIN inherited_urgency u ON u.ticket_id = t.id
      WHERE p.retired_at IS NULL AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)${repository_id ? ' AND t.repository_id = ?' : ''} ORDER BY p.weight DESC,
       CASE WHEN t.expedite OR COALESCE(o.expedite, 0) THEN 2 WHEN u.expedite_from IS NOT NULL THEN 1 ELSE 0 END DESC, s.to_end,
       COALESCE(u.rank, t.rank) IS NULL, COALESCE(u.rank, t.rank), a.ready_since, t.repository_id, t.id`,
    ...(repository_id ? [repository_id] : []));
  const items = rows.map(({ item }) => JSON.parse(item) as ReadyItem);
  // Keep the variable-length list out of the SQLite row size limit. Append
  // each name once, in order, even when a ticket has many requirements.
  const requires = new Map<string, string[]>();
  for (const r of core.sql<{ ticket_id: string; name: string }>(
    'SELECT ticket_id, name FROM ticket_requires WHERE ticket_id IN (SELECT value FROM json_each(?)) ORDER BY name',
    JSON.stringify(items.map((t) => t.id)))) {
    const names = requires.get(r.ticket_id);
    if (names) names.push(r.name);
    else requires.set(r.ticket_id, [r.name]);
  }
  const positions = new Map<string, number>();
  const repositoryPosition = (id: string): number => {
    const position = (positions.get(id) ?? 0) + 1;
    positions.set(id, position);
    return position;
  };
  return items.map((r) => {
    const repo = byId.get(r.repository_id)!;
    return {
      id: r.id,
      repository_id: r.repository_id,
      local_id: r.local_id,
      title: r.title,
      url: fileUrl(repo.forge, repo.web_base, repo.default_branch, r.path),
      project: r.project,
      // The commit that last changed the ticket's row.
      changed_in: r.snapshot_sha,
      // B-126 (R-BTN-194): the pusher of the commit that last changed the ticket's file, and
      // B-127's brief mark (signed, and by whom), so a privileged session can see whose words
      // steer it before it reads them.
      ...((w) => (w ? { last_written_by: w } : {}))(writtenBy(r.last_written_by)),
      ...((b) => (b ? { brief: b } : {}))(briefMark(r.brief)),
      queue: r.queue,
      node: r.node,
      rank: r.rank,
      // R-BTN-370: a dependency target's inherited keys, the rank marked as inherited.
      ...inheritedField(r),
      // This section is the posted-ready set, not the Tickets state projection.
      posted_position: repositoryPosition(r.repository_id),
      station: r.station,
      leg: r.next_leg,
      rank_reason: r.node ? (r.node === 'ready-expedite' ? 'expedite lane' : `${r.queue} queue · order ${r.ord ?? '—'}`)
        : `${r.expedite ? 'expedite lane · ' : ''}${r.next_leg} from ${r.station} · rank ${r.rank ?? '—'}`,
      requires_clause: r.requires_clause,
      requires: requires.get(r.id) ?? [],
      operator_only: r.operator_only === 1,
    };
  });
}

/** `GET /v1/admin/state` (R-BTN-57, R-BTN-179; B-118, B-216's Decision 4a): the state in one
 *  request for a terminal, an administrator's key's alone — built by the functions the entity
 *  reads use (`readyRows`, `claims.running`, `runners.runnersView`, `history.view`, the
 *  modules' debugger and diagnostics reads), so the two cannot drift (S-BTN-170). The dashboard session's own
 *  `GET` of this answer is retired (B-203): a session reads the entity reads. */
export function stateView(core: StateViewCore) {
  const now = core.now();
  // R3-1258 (R-BTN-87): the envelope's figures read ONCE for the whole answer — Needs you's
  // `capacity` listing and the Capacity view share them (B-240's statement budget).
  const figures = core.capacityFigures();
  // Each registered repository: its own head and its own mode (R-BTN-47, R-BTN-28).
  const repositories = adminView(core).repositories;
  const ready = readyRows(core, repositories);
  // The Runners view, read once for both the rows it serves and Needs you's stale clients
  // (R-BTN-197, B-254) — one read, B-240's statement budget kept.
  const runners = core.runners.runnersView(now);

  const held = core.sql(
    `SELECT repository_id, sha, parent_sha, head_sha, ticket_count, received_at, auto_accept_at, posted_by FROM held_snapshots
     WHERE accepted_at IS NULL ORDER BY received_at`);
  // B-142: `providers` and `suspensions` served here no more — the model tables they read are
  // gone; an unavailable provider is a reading (§6.3, R-BTN-76) and a peak preference a rule
  // in the course (§6.10), never a dashboard row.
  // R-BTN-163: the stuck ends, once for the whole answer.
  const waits = core.waits.view();
  return {
    server_time: now, repositories, ready, held, runners,
    running: core.claims.running(now), timeline: core.claims.timeline(now),
    // R-BTN-66: owners, grants, owner bars and settings — read-only; the CLI changes them.
    limits: core.admin.view(now),
    // B-4 (§11.4's tenant settings, R-BTN-113): the instance settings — `session_hosts` the
    // client's link gate checks against (§12.3).
    instance: core.instance.view(),
    diagnostics: { ...core.syncDiagnostics(now), ...core.claims.claimDiagnostics(now), adoptions: core.cutover.adoptions(), keys: keysNotice(core),
      // R-BTN-87 (R3-1258): the figures over 80% of the envelope.
      ...core.capacity.envelopeWarnings(figures),
      // R-BTN-197 (B-254): each live runner whose own version statement is below the
      // recommended client, with its version — update it at your own pace; nothing self-updates.
      stale_clients: core.runners.staleClients(runners, core.instance.recommendedClient()),
      // B-134: the open scope findings — a leg reported outside its ticket's scope, a runner
      // push no open claim covers — until an owner resolves each.
      scope: core.scope.openFindings(),
      sync_lapses: core.observations.recentLapses(now),
      sync_control_changes: core.provenance.recentControlChanges(now),
      // B-127: the unsigned control changes a post moved the head onto while signed control is required.
      unsigned_control: unsignedControlView(core, now) },
    needs_you: {
      conditions: withWaiting(waits, core.conditions.openEntries()),
      questions: withWaiting(waits, core.questions.queuedQuestions()),
    },
    // R-BTN-75, R-BTN-76: each blocked ticket with its blocks, and the instances' states.
    blocked: core.blocks.view(),
    // R-BTN-85: the disagreements with git of the last 7 days, by kind.
    discrepancies: core.history.view(now),
    resources: core.resources.view(now),
    // R-BTN-87 (§2.3, R3-1258): the Capacity view — every figure against the envelope, and
    // the day's usage against the plan's limits (R-BTN-2).
    capacity: core.capacity.view(figures),
  };
}
