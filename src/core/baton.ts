import { legAttestationBlocks, reservedWorkRun } from './attestationRequirements';
import { attestationPins } from './fido';
// baton.ts — the host-neutral composition root (R-BTN-55): wire the core modules to the
// host's ports and sequence startup, requests and the alarm. The front verifies what it can;
// signed requests finish verification in the core before their route acts.
import { MIGRATIONS } from '../migrations';
import { settleStationWaits } from './stationWaits';
import { escalatePublications, nextPublicationDeadline } from './publicationNotices';
import { changesOccupancy, OCCUPANCY_SOURCES, settleOccupancyChanges } from './runnerOccupancy';
import { versionedStore, type VersionedStore } from './stateVersion';
import { BatonError, isV1, servedClientVersions, servedDibberVersions, withClientVersions } from './http';
import { routedPath, usesRepositoryPrefix } from './arenaRoutes';
import { REPOSITORY_ID } from './validate';
import type { BoardPayload } from './board';
import { Stations } from './stations';
import { Questions } from './questions';
import { OutsideWork, ARRIVAL_TYPE, EVIDENCE_TYPE } from './outsideWork';
import { Conditions } from './conditions';
import { RunnerCredentialCutover } from './runnerCredentialCutover';
import { Waits } from './waits';
import { RunnerFaults } from './runnerFaults';
import { QueueHealth } from './queueHealth';
import { Recovery } from './recovery';
import { Admin } from './admin';
import { batonNow } from '../shared/baton.mjs';
import { RunnerApi } from './runnerApi';
import { Claims } from './claims';
import { NoProgress } from './noProgress';
import { Cutover } from './cutover';
import { hiddenSessionLink } from './links';
import { Courses } from './courses';
import { Observations } from './observations';
import { Sequences } from './sequences';
import { Webhooks, webhookRotation } from './webhook';
import { dispatchToken, forgeSecrets } from './forgeSecrets';
import { SyncWants } from './syncWants';
import { Stats } from './stats';
import { Soak } from './soak';
import { liveClaimRunners, type LiveClaimRunner } from './runnerLiveness';
import { Blocks } from './blocks';
import { Resources } from './resources';
import { Notices } from './notices';
import { Queues } from './queues';
import { CourseFlow } from './courseFlow';
import { History } from './history';
import { InstanceSettings } from './instanceSettings';
import { Provenance } from './provenance';
import { Capacity, RequestRing } from './capacity';
import { OwnerState } from './ownerState';
import { Registry, repositoryOf, type Repository } from './registry';
import { DEFAULT_FORGE } from './forges';
import { decisionWriters, Policies } from './policy';
import { Scope } from './scope';
import { mintRunId, systemRandom } from './db';
import { Deprecated } from './deprecated';
import { Retention } from './retention';
import type { ForgeDispatch, Ports, Row, Workflow } from './ports';
import { board, rowsFor, sendDispatch } from './sync';
import { adminView, boardView, grantsView, keysNotice, stateView, unsignedControlView } from './views';
import { dispatchRoute } from './routes';
import { readGitHubRelease } from './githubRelease';
import type { ReadRelease } from './repoReleaseNeeds';
import { humanBreakGlass } from './routes/principal';

const ALARM_EVERY_MS = 60_000; // §3: one alarm, every 60 seconds
type ServiceSample = { at: number; exact: boolean };

export class BatonCore {
  /** The clock (R-BTN-32). Tests replace it; nothing else here reads the time. */
  now: () => number;
  /** The random source (B-185: a run id's random half). Tests replace it, as the clock. */
  random: (n: number) => Uint8Array;

  readonly runners: RunnerApi;
  readonly claims: Claims;
  readonly noProgress: NoProgress;
  readonly cutover: Cutover;
  readonly registry: Registry;
  readonly courses: Courses;
  readonly observations: Observations;
  /** §4.6 (B-176, R-BTN-199): the per-repository, per-kind sequences — every id written to git. */
  readonly sequences: Sequences;
  readonly webhooks: Webhooks;
  readonly syncWants: SyncWants;
  readonly stations: Stations;
  readonly admin: Admin;
  readonly stats: Stats;
  readonly soak: Soak;
  readonly blocks: Blocks;
  readonly resources: Resources;
  readonly notices: Notices;
  readonly queues: Queues;
  readonly flow: CourseFlow;
  readonly history: History;
  /** R-BTN-149 (B-238): the alarm's prunes. */
  readonly retention: Retention;
  /** §13.1 (B-4, R-BTN-113): the administrators' instance settings — `link_hosts`,
   *  `session_hosts` and `recommended_client` — behind `PUT /v1/admin/settings`. */
  readonly instance: InstanceSettings;
  /** §4.4 (B-126, R-BTN-194): each ticket's provenance — who last pushed its body. */
  readonly provenance: Provenance;
  /** §6.4 (R-BTN-116): the person legs' questions, their answers and their expiry. */
  readonly questions: Questions;
  readonly outsideWork: OutsideWork;
  /** §7.1 (R-BTN-160, R-BTN-195; B-234): the raised conditions — the report route, the
   *  Needs-you list, and the run's end closing its open `interact`. */
  readonly conditions: Conditions;
  /** B-543 (R-BTN-370, R-BTN-163): waits, the urgency a dependency target inherits, and the
   *  stuck ends a wait reaches Needs you through. */
  readonly waits: Waits;
  readonly queueHealth: QueueHealth;
  readonly recovery: Recovery;
  /** §12.8 (B-145): the repository policies, their floors, their guarantees. */
  readonly policies: Policies;
  /** §2.3 (R-BTN-87; R3-1258): the envelope's figures, its crossings and the day's usage
   *  (R-BTN-2) — the Capacity view and the alarm's `capacity` events read here. */
  readonly capacity: Capacity;
  /** §4.8 (R-BTN-88; R3-1258): owner state — freeze, seal, export and import, and the pending
   *  ticket-scoped rows an import waits on. */
  readonly ownerState: OwnerState;
  /** R-BTN-87: the object's own per-second request counts, the mean and burst the envelope
   *  judges — in memory, a live measurement that a restart resets. */
  private readonly requests = new RequestRing();
  /** B-134: the leg scope audit — the claim answer's scope, the findings both halves raise. */
  readonly scope: Scope;
  /** The retired-fields window (B-168, R-BTN-132): the day's logged fields, by field and actor —
   *  nothing else of it is held here (`deprecated.ts` writes the rows and the events). */
  readonly deprecated: Deprecated;
  /** The host's Store, counting writes into `state_version` (B-237, R-BTN-196). */
  readonly store: VersionedStore;
  /** §12: workflows to dispatch once the current request or alarm has committed, one per
   *  repository and kind. */
  private pendingDispatch = new Map<string, Workflow>();
  private syncTrailingQueued = false;
  private publicationDeadline: number | null = null;
  /** The dispatch call; tests replace it (as they replace `now`) to see what would be sent. */
  dispatcher: (workflow: Workflow) => Promise<unknown>;
  /** §3: a signature check (R3-1239) is awaited through this, so
   *  another request may run meanwhile on both hosts alike (R-BTN-55). */
  readonly outside: <T>(work: () => Promise<T>) => Promise<T>;

  constructor(private readonly ports: Ports) {
    this.recovery = new Recovery(ports.recoveryObserver);
    this.now = ports.clock ?? batonNow;
    this.random = ports.random ?? systemRandom;
    this.store = versionedStore(ports.store);
    this.dispatcher = (wf) => sendDispatch(this, ports.dispatch, wf);
    this.deprecated = new Deprecated(this.store);
    this.outside = ports.gate ? (work) => ports.gate!.outside(work) : (work) => work();
    const store = this.store;
    this.registry = new Registry({ store, now: () => this.now(), forgeSecretEntry: (repository) => forgeSecrets(ports.config)[repository],
      ensurePolicy: (repository, forge) => this.policies.ensure(repository, forge), humanBreakGlass: () => this.humanBreakGlass() });
    // §12.8 (B-145): the policy store, before everything that reads a knob — the claims' floor
    // rule, the heartbeat's reports and pins, the owner routes' approver checks.
    this.policies = new Policies({ store, now: () => this.now(), releaseForFloor: (repository) => this.claims.releaseForFloor(repository) }, ports.config.BATON_HUMAN_KEY, attestationPins(ports.config));
    // R3-1258: the capacity envelope (R-BTN-87) and owner state (R-BTN-88).
    this.capacity = new Capacity({ store, now: () => this.now(), config: ports.config });
    this.syncWants = new SyncWants({ store, now: () => this.now() });
    this.ownerState = new OwnerState({ store, now: () => this.now(), origin: ports.config.BATON_ORIGIN,
      policies: this.policies, restoreNext: (...args) => this.stations.restoreNext(...args),
      restoreCutoverReviewNotices: () => new RunnerCredentialCutover(store, () => this.now(), this.conditions).restoreReviewNotices() });
    const notifications = {
      notifyCore: (...args: Parameters<Conditions['notifyCore']>) => this.conditions.notifyCore(...args),
      closeCore: (...args: Parameters<Conditions['closeCore']>) => this.conditions.closeCore(...args),
      closeCourseChanged: (...args: Parameters<Conditions['closeCourseChanged']>) => this.conditions.closeCourseChanged(...args),
    };
    this.courses = new Courses({ store, notifications, requiredBars: (repo) => this.admin.requiredBars(repo), policies: this.policies });
    this.observations = new Observations({ store, now: () => this.now() });
    // B-176 (R-BTN-199): the identifier sequences, beside the observation counter they follow.
    this.sequences = new Sequences({ store, now: () => this.now() });
    // B-134: the scope audit, before the webhooks and the claims it serves — its hold callback
    // reaches the claims, built later, through the closure.
    this.scope = new Scope({ store, now: () => this.now(), hold: (ticket, claimId) => this.claims.holdForScope(ticket, claimId) });
    this.webhooks = new Webhooks({ store, now: () => this.now(), scope: this.scope, want: (repository) => this.syncWants.request(repository) });
    // R-BTN-47 (B-173): a want is recorded only for a live repository — the one predicate
    // (Registry.live) every rule that counts registered repositories reads.
    const want = (wf: Workflow) => {
      if (!this.registry.live(wf.repository)) return;
      if (wf.kind === 'sync') {
        this.queueSync(wf);
        return;
      }
      this.pendingDispatch.set(`${wf.repository}:${wf.kind}`, wf);
    };
    // R-BTN-75: the blocks are written with their causes; `fits` is the claim gates' (R-BTN-77).
    // R-BTN-80, R-BTN-81: a decision's notices are queued and closed with it, and its history row written.
    this.notices = new Notices({ store, now: () => this.now(), intake: (repo, course) => this.queues.intake(repo, course) });
    this.history = new History({ store, now: () => this.now() });
    this.retention = new Retention({ store, now: () => this.now(), sealed: () => this.ownerState.sealedAt() != null, outside: this.outside });
    // B-4: initialize the instance settings before the runner calls and claims that read the
    // session-host allowlist (R-BTN-113).
    this.instance = new InstanceSettings({ store, now: () => this.now(), config: ports.config });
    // B-126 (R-BTN-194): ticket provenance, read from the push deliveries the webhooks record.
    this.provenance = new Provenance({ store }, ports.config.BATON_PROVENANCE_IDENTITIES);
    const decisionRows = (ticket: string, ids: string[], kind: 'decision-opened' | 'decision-answered', at?: number) => {
      for (const id of ids) this.history.record(ticket, { kind, detail: { decision: id } }, at);
    };
    this.blocks = new Blocks({ store, notifications, now: () => this.now(), fits: (runner, ticket) => this.claims.fits(runner, ticket), history: this.history,
      decisions: {
        opened: (ticket, ids, at) => { this.notices.opened(ticket, ids); decisionRows(ticket, ids, 'decision-opened', at); },
        closed: (ticket, ids) => { this.notices.closed(ticket, ids); decisionRows(ticket, ids, 'decision-answered'); },
      },
      attestationBlocks: (id, repo, course) => {
        const graph = this.stations.graph(repo, course);
        const legs = [...(graph?.legs ?? [])].filter(([, def]) => def.attestations?.length);
        const runLegs = legs.filter(([, def]) => def.attestations?.some((r) => r.run)).map(([leg]) => leg);
        if (runLegs.length || store.exec('SELECT 1 FROM work_run_reservations WHERE ticket_id = ? LIMIT 1', id).toArray().length) {
          store.exec('DELETE FROM work_run_reservations WHERE ticket_id = ? AND leg NOT IN (SELECT value FROM json_each(?))', id, JSON.stringify(runLegs));
          for (const leg of runLegs) if (!reservedWorkRun(store, id, leg)) {
            for (let tries = 0; ; tries++) {
              const candidate = mintRunId(this.now(), this.random);
              if (!store.exec(`SELECT 1 FROM claim_legs WHERE run_id = ? UNION ALL SELECT 1 FROM work_run_reservations WHERE run_id = ?`, candidate, candidate).toArray().length) {
                store.exec('INSERT INTO work_run_reservations (ticket_id, leg, run_id) VALUES (?, ?, ?)', id, leg, candidate);
                break;
              }
              if (tries >= 8) throw new BatonError('internal', 'could not reserve a unique run id');
            }
          }
        }
        const policy = legs.length ? this.policies.current(repo)?.policy.attestations ?? {} : {};
        return legs.flatMap(([leg]) => legAttestationBlocks(store, graph, id, leg, this.now(), policy));
      },
      queued: (ticket) => this.queues.touch(ticket), syncWanted: (repository) => this.syncWants.request(repository) });
    // R-BTN-79: each leg's queue, counted where membership changes; a leg over its bound warns.
    this.flow = new CourseFlow(store, (repo, course) => this.stations.graph(repo, course), () => this.now());
    this.queues = new Queues({ store, flow: this.flow, notifications, now: () => this.now(), held: (ticket) => this.blocks.isHeld(ticket),
      graph: (repo, course) => this.stations.graph(repo, course), notices: this.notices });
    this.resources = new Resources({ store, now: () => this.now(), deprecated: this.deprecated });
    this.admin = new Admin({ store, deprecated: this.deprecated, now: () => this.now(), registry: this.registry, adminKeys: () => ports.adminKeys.list(),
      accessIdentities: () => ports.accessIdentities?.read() ?? '', origin: ports.config.BATON_ORIGIN,
      dispatchSync: (repository) => want({ repository, kind: 'sync' }), fleetChanged: () => this.blocks.recount(), notices: this.notices,
      dependencyVisibilityChanged: () => this.blocks.refreshPrerequisiteVisibility(), barsChanged: (repo) => this.noProgress.settleRepository(repo),
      attestationsChanged: (repo) => this.blocks.refreshAttestations(repo),
      policies: this.policies, humanBreakGlass: () => this.humanBreakGlass(), reapForRetire: (repository, actor) => this.claims.retireReaps(repository, actor),
      conditionsForRetire: (repository) => this.conditions.retired(repository),
      reviewMigratedGrant: (actor, repo, fingerprint) => { new RunnerCredentialCutover(store, () => this.now(), this.conditions).review(actor, repo, fingerprint); } });
    this.stations = new Stations({ store, now: () => this.now(), requiredBars: (repo) => this.admin.requiredBars(repo) });
    // R-BTN-116: a person leg's question and answer. Its arrival moves the ticket as a claim's
    // does — the queues' membership follows (R-BTN-79), the blocks are re-evaluated (R-BTN-75),
    // a sync is asked (R-BTN-73) — and what it may not apply it records, never refusing (R-BTN-39).
    this.questions = new Questions({ store, restartRuns: (ticket, leg) => this.claims.restartRuns(ticket, leg), now: () => this.now(), graph: (repo, course) => this.stations.graph(repo, course), history: this.history,
      queued: (ticket) => this.queues.touch(ticket), reevaluate: (ticket) => {
        if (this.conditions.dependencyEnded(ticket)) this.conditions.settleDependencies(repositoryOf(ticket), ticket);
        this.noProgress.settle(ticket);
        this.blocks.positionChanged(ticket);
      }, isHeld: (ticket) => this.blocks.isHeld(ticket),
      closeMissingNext: (ticket, at) => this.conditions.closeMissingNext(ticket, at),
      contractWaits: (repo, at, ticket) => this.conditions.contractWaits(repo, at, ticket),
      linkBases: (ticket) => this.blocks.linkBases(ticket), admitsGitAnswer: (repo) => decisionWriters(this.policies.current(repo)?.policy).includes('sync'),
      schema: (repo, id) => this.courses.schema(repo, id),
      dispatchSync: (ticketId) => want({ repository: repositoryOf(ticketId), kind: 'sync' }) });
    this.outsideWork = new OutsideWork({ store, now: () => this.now(), graph: (repo, course) => this.stations.graph(repo, course),
      record: (id, row) => this.history.record(id, row), held: (id) => this.blocks.isHeld(id), changed: (id) => {
        this.conditions.closeMissingNext(id, this.now());
        this.noProgress.settle(id);
        this.blocks.positionChanged(id);
      },
      settleDeferredTerminal: (id) => this.claims.clearAutomaticRetry(id),
      admitsServiceArrival: (repo, key) => Boolean(this.runners.publicKey(key) && !this.admin.humanKeyLine(key)
        && !this.policies.serviceWriterConflict(key) && this.policies.current(repo)?.policy.attestations[ARRIVAL_TYPE]?.includes(`service:${key}`)),
      admits: (repo, type) => this.policies.current(repo)?.policy.attestations[type]?.includes('sync') ?? (type === EVIDENCE_TYPE) });
    // B-234 (R-BTN-160, R-BTN-195): the raised conditions — a course's own vocabulary decides a
    // disposition (never the runner's word), a `suspend` url keeps only under R-BTN-92's link
    // bases (as a question's), and the Needs-you and list reads a delivery runner polls.
    this.conditions = new Conditions({ store, now: () => this.now(), graph: (repo, course) => this.stations.graph(repo, course), history: this.history,
      grantedRuns: (ticket, leg) => this.claims.grantedRuns(ticket, leg),
      linkBases: (ticket) => this.blocks.linkBases(ticket), conditionBlocks: (ticket) => this.blocks.write([ticket], ['condition']) });
    this.noProgress = new NoProgress(store, this.conditions, (repo, course) => this.stations.graph(repo, course), () => this.now());
    this.queueHealth = new QueueHealth(store);
    this.waits = new Waits({ store, now: () => this.now() });
    this.claims = new Claims({ store, flow: this.flow, questions: this.questions, now: () => this.now(), random: (n) => this.random(n), stations: this.stations, admin: this.admin, blocks: this.blocks, history: this.history,
      schema: (repo, id) => this.courses.schema(repo, id), intake: (repo, course) => this.queues.intake(repo, course), queueHealth: this.queueHealth,
      dispatchSync: (ticketId) => want({ repository: repositoryOf(ticketId), kind: 'sync' }),
      policies: this.policies, forgeOf: (repo) => this.registry.get(repo)?.forge ?? DEFAULT_FORGE, scope: this.scope, deprecated: this.deprecated,
      conditions: this.conditions, runnerFaults: new RunnerFaults(store, () => this.now(), this.conditions),
      sessionHosts: () => this.instance.sessionHosts(), dibberMin: servedDibberVersions(ports.config).min,
      outsideWork: this.outsideWork, noProgress: this.noProgress });
    this.cutover = new Cutover({ store, now: () => this.now(), held: (ticket) => this.blocks.held(ticket, true) });
    this.stats = new Stats(store, this.queues);
    this.soak = new Soak(store, this.stations);
    this.runners = new RunnerApi({ store, config: ports.config, now: () => this.now(), fenced: (w, inc, id) => this.claims.fenced(w, inc, id),
      legFinished: (w, id, seq) => this.claims.legFinished(w, id, seq),
      deprecated: this.deprecated, fleetChanged: () => this.blocks.recount(),
      // B-4 (R-BTN-113): the session-host allowlist the heartbeat's link rule reads.
      sessionHosts: () => this.instance.sessionHosts(),
      // R-BTN-103: what it delivers as a runner courier.
      couriers: (w, granted, entries) => this.notices.declare(w, granted, entries),
      // R-BTN-75 as amended by R3-1254 (B-26): a shadow claim's start is silent, its end an event.
      held: (ticket, silent) => this.blocks.held(ticket, silent),
      claimView: (id, includeRun) => this.claims.holderView(id, includeRun),
      // A granted key's repositories are its grants' (R-BTN-58); an ungranted one's, every one it may reach.
      bars: (now, cred) => this.admin.bars(this.runners.credential(cred).granted
        ? this.sql<{ repository_id: string }>('SELECT repository_id FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', cred).map((r) => r.repository_id)
        : null, now).map(({ id: _id, release_holders: _r, ...b }) => ({ repository: b.repository_id, course: b.course, tag: b.tag, legs: b.legs, applies: b.applies, starts_at: b.starts_at, ends_at: b.ends_at, reason: b.reason })) });
  }

  /** Before the first request (§3): every migration applied — the core refuses to serve until
   *  they are — and the one alarm armed. The host runs this before it lets a request in. */
  async start(): Promise<void> {
    this.migrate();
    // B-543: a migration's queued targets take their inheritance before the first request.
    this.store.transaction(() => this.waits.settle());
    // B-91: the seed's owner keys (R-BTN-58) are parsed first — a malformed one stops the start
    // before any entry registers — and written after the registration and its sync keys, so a
    // rebuilt instance serves its owners without anyone re-adding them.
    const seedOwners = await this.admin.readSeedOwners(this.ports.config);
    this.store.transaction(() => this.registry.seed(this.ports.config));
    await this.registry.seedSyncKeys(this.ports.config, this.ports.adminKeys.list());
    await this.admin.seedOwners(seedOwners);
    await this.seedKeys();
    // §12.8 (B-145): every repository's version 1 — the cooperative preset on a forge,
    // plain-git where the forge is git — so every reader finds one.
    const breakGlass = new Set((await this.humanBreakGlass()).keys());
    this.store.transaction(() => {
      this.policies.seedAll();
      this.policies.checkInstanceHumanKeyFloor(breakGlass);
    });
    this.policies.migrateLegacyPolicies();
    await this.keepAlarm();
    // A trailing webhook dispatch owed from before a restart keeps its time (round 1, 1-A-4);
    // so do a trailing unblocked dispatch and the next reading to lapse (R-BTN-76, R-BTN-77).
    await this.armBy(this.webhooks.nextTrailing());
    const syncDue = this.webhooks.nextDue();
    if (syncDue !== null) await this.armBy(Math.max(syncDue, this.now()));
    await this.armBy(this.blocks.nextDue());
    await this.armBy(this.resources.nextLapse());
    // R-BTN-90 (B-234): a claim deadline armed before a restart still wakes the alarm.
    await this.armBy(this.claims.nextDeadline());
    await this.armPublicationDeadline(nextPublicationDeadline(this.store));
  }

  /** The runner keys from BATON_KEYS (R3-1239). A list that cannot be seeded changes nothing
   *  and stops nothing — the keys in force stay, and the sync, the dashboard and every other
   *  principal serve on — but goes to Needs you, as does a revoked key the list names again. */
  private async seedKeys(): Promise<void> {
    const before = keysNotice(this);
    // What the list in force last reported stands until another list seeds.
    let notice: { refused?: string; revoked_listed?: string[] } | null = before?.revoked_listed ? { revoked_listed: before.revoked_listed } : null;
    try {
      const r = await this.runners.seedKeys();
      if (r.unchanged) {
        // The list that last seeded is back (a refused one never seeds): its refusal is over.
        if (!before?.refused) return;
      } else notice = r.revoked.length ? { revoked_listed: r.revoked } : null;
    } catch (e) {
      notice = { ...notice, refused: (e instanceof Error ? e.message : String(e)).slice(0, 500) };
    }
    this.store.exec(`INSERT INTO baton_settings (key, value) VALUES ('keys_notice', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(notice));
  }

  /** Send the dispatches a committed transaction asked for — only for a repository after its
   *  cutover. Never awaited by the
   *  caller's response. B-89: an `unblocked` trigger is its own automation whatever the mode;
   *  a sync's own asks (`own`) carry the same reason, and are sent the same way. */
  flushDispatch() {
    const own = (wf: Workflow) => wf.kind === 'unblocked' || wf.own === true;
    const due = [...this.pendingDispatch.values()].filter((wf) => own(wf) || this.cutover.cutoverAt(wf.repository) != null);
    this.pendingDispatch.clear();
    if (!due.length) return;
    this.ports.dispatch.defer(Promise.all(due.map((wf) => this.dispatcher(wf).catch(() => false))));
  }

  /** R-BTN-73 (R3-1263): record the repository's sync want, then send now or leave it to the
   *  window's trailing dispatch. Before cutover only Baton's own asks (`own`) are sent. */
  queueSync(wf: Workflow) {
    this.syncWants.request(wf.repository);
    const key = `${wf.repository}:sync`;
    if (this.pendingDispatch.has(key) || (!wf.own && this.cutover.cutoverAt(wf.repository) == null)) return;
    const decision = this.webhooks.queueSync(wf.repository);
    if (decision === 'now') this.pendingDispatch.set(key, wf);
    if (decision === 'trailing') this.syncTrailingQueued = true;
  }

  requestSync(repository: string) {
    this.store.transaction(() => this.queueSync({ repository, kind: 'sync', own: true }));
  }

  /** R-BTN-136: report a staged rotation that expired without confirmation (S-BTN-339). */
  private checkWebhookRotation(now: number): number | null {
    const secret = this.ports.webhookSecret ? this.ports.webhookSecret() : this.ports.config.BATON_GITHUB_WEBHOOK_SECRET;
    const stage = webhookRotation(secret);
    const deadline = stage && stage !== 'invalid' && stage.until === null ? stage.pendingUntil : null;
    const type = 'baton.webhook-rotation-expired';
    if (deadline !== null && deadline <= now) {
      for (const { id } of this.sql<{ id: string }>("SELECT id FROM repositories WHERE retired_at IS NULL AND forge = 'github'")) {
        this.conditions.notifyCore(id, type, null, { expired_at: deadline || null });
      }
    } else {
      for (const { repository_id } of this.sql<{ repository_id: string }>("SELECT repository_id FROM conditions WHERE type = ? AND outcome = 'open'", type)) {
        this.conditions.closeCore(repository_id, type, null);
      }
    }
    return deadline !== null && deadline > now ? deadline : null;
  }

  /** Sync diagnostics (S-BTN-56): late syncs, and dispatch or webhook secrets missing. */
  syncDiagnostics(now: number, repository?: string) {
    const config = this.ports.config;
    const secrets = forgeSecrets(config);
    const rows = this.sql<{ id: string; forge: string; dispatch: string | null; sync_workflow: string; unblocked_trigger: string | null }>(
      `SELECT id, forge, dispatch, sync_workflow, unblocked_trigger FROM repositories
       WHERE retired_at IS NULL ${repository === undefined ? '' : 'AND id = ?'} ORDER BY id`, ...(repository === undefined ? [] : [repository]));
    const missing = rows.flatMap((r) => {
      const adapter: ForgeDispatch | null = r.dispatch ? JSON.parse(r.dispatch) : null;
      const absent = (use: string) => ({ repository_id: r.id, kind: 'baton.forge-secret-missing', use });
      const issues = [];
      if (adapter && (adapter.kind === 'github-app'
        ? (r.sync_workflow || r.unblocked_trigger) && !(config.BATON_GITHUB_APP_ID?.trim() && config.BATON_GITHUB_APP_KEY?.trim())
        : !dispatchToken(config, r.id, adapter))) issues.push(absent('dispatch'));
      const entry = secrets[r.id];
      if ((entry && Object.hasOwn(entry, 'webhook') && (entry.forge !== r.forge || typeof entry.webhook !== 'string' || !entry.webhook.trim()))
        || (r.forge === 'github' && config.BATON_GITHUB_APP_ID && !config.BATON_GITHUB_WEBHOOK_SECRET)) issues.push(absent('webhook'));
      return issues;
    });
    return { ...this.syncWants.lateWants(now, repository), forge_secret_missing: missing };
  }

  /** R-BTN-94: send webhook and alarm hints after commit, in every repository mode (`own`).
   *  A failed dispatch keeps its stamp and does not reset the window. */
  syncNow(repositories: string[]) {
    if (repositories.length) this.ports.dispatch.defer(Promise.all(repositories.map((repository) => this.dispatcher({ repository, kind: 'sync', own: true }).catch(() => false))));
  }

  /** B-229 (§2.1): the one alarm is kept by non-poll requests and every start, not only a start
   *  that finds none. An alarm that is missing, or overdue by more than two periods (a platform
   *  that gave up retrying a failing handler, or never fired it), is set again for the next
   *  period — found live: no tick ran for days while requests kept arriving, so nothing reaped.
   *  A request checks at most once a period (the read is the object's cached storage, but most
   *  requests need not make it at all); a start always checks. */
  private alarmCheckedAt = -Infinity;
  private soakSampledAt = -Infinity;
  async keepAlarm(fromRequest = false) {
    const now = this.now();
    if (fromRequest && now - this.alarmCheckedAt < ALARM_EVERY_MS) return;
    this.alarmCheckedAt = now;
    const at = await this.ports.scheduler.get();
    if (at == null || at < now - 2 * ALARM_EVERY_MS) await this.ports.scheduler.set(now + ALARM_EVERY_MS);
  }

  /** The alarm fires by `at` (§3: one alarm; set earlier, never later). */
  async armBy(at: number | null) {
    if (at == null) return;
    const current = await this.ports.scheduler.get();
    if (current == null || at < current) await this.ports.scheduler.set(at);
  }

  /** Remember the deadline synchronously before dispatch commits. A rollback can only
   * cause an extra wakeup; a restart recovers the deadline from the durable receipt. */
  trackPublicationDeadline(at: number) {
    if (this.publicationDeadline === null || at < this.publicationDeadline) this.publicationDeadline = at;
  }

  async armPublicationDeadline(at: number | null) {
    if (at !== null) this.trackPublicationDeadline(at);
    await this.armBy(this.publicationDeadline);
  }

  /** B-249 / B-380 (S-BTN-2): one timestamp sample and at most one invalidation per period.
   *  Commit recovery with its sample; update the in-memory clock only after commit. */
  private lastServedAt = -Infinity;
  private serviceSample: ServiceSample | null = null;
  private needsServiceWrite(now: number, sample: ServiceSample | null): boolean {
    return !sample || now - sample.at >= ALARM_EVERY_MS || (sample.exact && now > sample.at);
  }

  private sampleServing(now: number): ServiceSample | null {
    if (!this.needsServiceWrite(now, this.serviceSample)) return this.serviceSample;
    const last = this.sql<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'last_served_at'`)[0];
    // A leading '+' certifies no newer service. Older versions can still read the timestamp
    // as a number; their unmarked samples are treated as uncertain.
    const previous = last ? { at: Number(last.value), exact: last.value.startsWith('+') } : null;
    if (!this.needsServiceWrite(now, previous)) return previous;

    const rollsOver = !previous || now - previous.at >= ALARM_EVERY_MS;
    if (previous && rollsOver) {
      // B-380 (§9.5): the exact last service is known in memory, or from an exact sample. After
      // a restart an uncertain sample could hide service anywhere in its window: a gap certainly
      // over a runner's lease gets the full grace; one that may or may not be (the owner,
      // 2026-12-04, #617: b) gets a grace capped at one sampling period from recovery.
      const known = previous.at === this.serviceSample?.at ? this.lastServedAt : previous.exact ? previous.at : null;
      if (known != null) this.claims.recoverLeases(now, now - known);
      else this.claims.recoverLeases(now, now - previous.at - ALARM_EVERY_MS, now - previous.at, ALARM_EVERY_MS);
    }
    const sample = rollsOver ? { at: now, exact: true } : { at: previous.at, exact: false };
    this.store.liveness(() => {
      this.store.exec(`INSERT INTO baton_settings (key, value) VALUES ('last_served_at', ?)
                       ON CONFLICT (key) DO UPDATE SET value = excluded.value`, `${sample.exact ? '+' : ''}${sample.at}`);
    });
    return sample;
  }

  /** Apply recovery before dispatch so even the first read and its ETag see the new leases. */
  recordRequestServing(): void {
    const now = this.now();
    if (this.needsServiceWrite(now, this.serviceSample)) {
      this.serviceSample = this.store.transaction(() => this.sampleServing(now));
    }
    this.lastServedAt = now;
  }

  /** §3: the one alarm, every 60 seconds — earlier when a webhook's trailing dispatch or the
   *  webhook path's own backstop is due. */
  async alarm(): Promise<void> {
    // R-BTN-88 (§4.8, R3-1258): a sealed Baton's alarm idles — it logs nothing and touches
    // nothing; the next period is kept armed (B-229), so the instance that imports this state
    // never inherits a dead clock.
    if (this.ownerState.sealedAt() != null) {
      await this.ports.scheduler.set(this.now() + ALARM_EVERY_MS);
      return;
    }
    this.syncTrailingQueued = false;
    // Re-armed first, so one failing tick never ends the cycle.
    const now = this.now();
    const sampleDue = this.soakSampledAt + ALARM_EVERY_MS;
    // An early wakeup does not sample. Preserve the deadline so delivery jitter has its full allowance.
    await this.ports.scheduler.set(sampleDue > now ? sampleDue : now + ALARM_EVERY_MS);
    // R-BTN-94: the sync backstop, independent of forge deliveries and scheduled workflows.
    const { dispatches, next } = this.store.transaction(() => this.webhooks.dueSync(sampleDue > now ? sampleDue : now + ALARM_EVERY_MS));
    this.syncNow(this.store.transaction(() => this.webhooks.dueTrailing()));
    // B-229 (R-BTN-9): the reaper's share commits on its own, before the rest of the tick — a
    // later step that throws rolls back only itself, never the reaps (found live: twelve claims
    // held for days past their leases). A reap that could not be written is reported after
    // everything else has run, so the tick's own work is never lost to it.
    let unreaped: string[] = [];
    let webhookExpiry: number | null = null;
    try {
      const servingAt = this.now();
      const reaper = this.store.transaction(() => {
        const sample = this.sampleServing(servingAt);
        return { sample, unreaped: this.claims.alarm() };
      });
      this.serviceSample = reaper.sample;
      this.lastServedAt = servingAt;
      unreaped = reaper.unreaped;
    } catch (e) {
      this.syncNow(dispatches);
      this.pendingDispatch.clear();
      throw new Error(`the alarm's reaper failed: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    this.flushDispatch();
    this.syncNow(dispatches);
    // Arm the next webhook checks after reaping. In the idle case there is no work to arm.
    const nextTrailing = this.webhooks.nextTrailing();
    if (nextTrailing !== null) await this.armBy(nextTrailing);
    await this.armBy(next);
    this.flushPollUsage();
    let lapse: number | null = null;
    let live: LiveClaimRunner[] = [];
    let stage = 'runners';
    const publicationDue = this.publicationDeadline !== null && this.publicationDeadline <= this.now();
    try {
      this.store.transaction(() => {
        this.runners.alarm();
        // R-BTN-76: readings lapse; R-BTN-75: liveness moves the counts; R-BTN-77: a pending
        // `unblocked` message dies with its runner's liveness, and a window's trailing dispatch goes.
        // Time moves liveness: recount when, and only when, the live set changed (R-BTN-75); a
        // lapsed reading's recount has already taken the live set, so a tick runs one recount.
        // R-BTN-78: a queued leg posted waiting for 72 hours is put to the owner. The recount's rows
        // and the stall's decision row are evaluated once, after both, before the dispatch reads
        // what unblocked (B-49).
        stage = 'resources and blocks';
        lapse = this.blocks.batch(() => {
          const next = this.resources.alarm();
          const attestation = this.blocks.lapseAttestations();
          live = liveClaimRunners(this.store, this.now());
          if (this.blocks.liveChanged(live.map((r) => r.id))) this.blocks.recount();
          if (this.ownerState.frozenAt() == null) this.claims.retryExhausted(this.now());
          this.conditions.raiseStalled(this.now());
          this.flow.alarm(this.conditions);
          return next == null ? attestation : attestation == null ? next : Math.min(next, attestation);
        });
        stage = 'blocks.expireMessages';
        this.blocks.expireMessages();
        // R-BTN-39, R-BTN-116: answers that waited out a hold are applied first — before the
        // expiries, so a person's word wins over a clock that passed while the ticket was held
        // — then a person leg's expiry, due and still unanswered and unheld, arrives at its
        // `expires.reached`: Baton's own settlement, applied at the instant.
        stage = 'questions';
        this.questions.applyPending();
        this.questions.expireDue(this.now());
        this.outsideWork.pending();
        stage = 'unblocked';
        this.takeUnblocked();
        // R-BTN-80: lapsed leases and due reminders queue again; old closed notices go.
        stage = 'notices';
        this.claims.flagUnconfirmed(this.now());
        this.blocks.flagCapabilityMissing(this.now());
        this.notices.alarm();
        if (publicationDue) escalatePublications(this.store, this.now());
        this.notices.warnOldForms(this.conditions);
        this.observations.alarm();
        stage = 'webhook rotation';
        webhookExpiry = this.checkWebhookRotation(now);
        stage = 'queue health';
        this.queueHealth.alarm(this.now(), this.conditions);
        this.provenance.prune(this.now());
        // R-BTN-81: the history of tickets closed 90 days ago goes.
        stage = 'history.purge';
        this.history.purge();
        // R-BTN-189: re-judge floors against current arena facts.
        stage = 'policies.enforceFloors';
        this.policies.enforceFloors();
        // R-BTN-87 (R3-1258): the envelope's figures — a crossing of 80% logs `capacity` each
        // way, and `baton.capacity` stands under Needs you while one is over. Nothing is
        // refused; the counts are the store's, the rates the ring's.
        stage = 'capacity';
        this.capacity.alarm(this.capacityFigures());
      });
    } catch (e) {
      this.pendingDispatch.clear(); // rolled back: nothing to dispatch
      // B-229: the step is named, so a tick that keeps failing says where.
      throw new Error(`the alarm's tick failed at ${stage} (its reaps committed): ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    this.flushDispatch();
    await this.armBy(webhookExpiry);
    // Sampling uses the committed scheduling version, so an unchanged board can reuse its gates.
    const at = this.now();
    if (at < this.soakSampledAt || at - this.soakSampledAt >= ALARM_EVERY_MS) {
      const version = this.store.schedulingVersion();
      const samples = this.claims.soakCapacity(at, live, version);
      this.store.transaction(() => this.soak.record(at, ALARM_EVERY_MS, samples, version));
      this.soakSampledAt = at;
    }
    await this.armBy(lapse);
    const trailing = this.syncTrailingQueued ? this.webhooks.nextTrailing() : null;
    if (trailing !== null) await this.armBy(trailing);
    await this.armBy(this.blocks.nextDue());
    if (this.ports.recoveryObserver) {
      this.ports.dispatch.defer(this.recovery.observe(this, this.now()).catch(() => undefined));
    }
    // R-BTN-116: the earliest person expiry still pending, so the alarm wakes at the instant.
    await this.armBy(this.questions.nextDue());
    if (publicationDue) this.publicationDeadline = nextPublicationDeadline(this.store);
    await this.armBy(this.publicationDeadline);
    // R-BTN-90 (B-234): the earliest armed claim deadline, so a run's clock wakes the alarm.
    await this.armBy(this.claims.nextDeadline());
    // R-BTN-149: archive old events before pruning. Storage I/O never spans a SQL transaction.
    await this.retention.prune(this.ports.archiveEvents);
    // B-229: a reap that could not be written fails the tick only now, after its work: the
    // failure reaches the host's log naming each claim, and the next tick tries it again.
    if (unreaped.length) throw new Error(`the alarm could not reap ${unreaped.length} claim(s): ${unreaped.join('; ')}`);
  }

  /** R-BTN-77: each repository's unblocked dispatch due now, queued to send after the commit. */
  private takeUnblocked() {
    for (const d of this.blocks.takeDue()) this.pendingDispatch.set(`${d.repository}:unblocked`, { repository: d.repository, kind: 'unblocked', tickets: d.tickets });
  }

  sql<T = Row>(query: string, ...params: unknown[]): T[] {
    return this.store.exec<T>(query, ...params).toArray();
  }

  /** Apply the numbered migrations not yet applied, each in its own transaction. */
  migrate(): void {
    this.store.beforeCommit();
    this.store.exec('CREATE TABLE IF NOT EXISTS _baton_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
    const done = new Set(this.sql<{ id: number }>('SELECT id FROM _baton_migrations').map((r) => r.id));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      this.store.transaction(() => {
        if (m.first) m.backfill?.(this.store, (n) => this.random(n), this.now);
        this.store.script(m.sql);
        if (!m.first) m.backfill?.(this.store, (n) => this.random(n), this.now);
        this.store.exec('INSERT INTO _baton_migrations (id, applied_at) VALUES (?, ?)', m.id, this.now());
      });
    }
    // B-543: once per transaction, after its last row change (R-BTN-370, R-BTN-163) — from here
    // on, when its tables exist.
    this.store.beforeCommit({
      tables: [...Waits.SOURCES, 'station_pressure', 'course_intake', 'leg_queue_members', 'ticket_next_legs', 'courses'],
      settle: () => {
        this.waits.settle();
        this.queues.settle();
        settleStationWaits(this.store, this.now());
      },
    }, { tables: OCCUPANCY_SOURCES, changes: changesOccupancy, settle: () => settleOccupancyChanges(this.store, this.now()) });
    // B-237 (R-BTN-196): every write from here on moves the state version — its table exists now.
    this.store.track();
  }

  /** B-242's key (R-BTN-196): the state version — it moves with every write to Baton's state,
   *  liveness and nonces excepted, so a reader showing clock-dependent facts adds the clock. */
  stateVersion(): number {
    return this.store.version();
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // §14 *Arena routes* (B-358): routed by `/v1/repositories/…`, whichever name it came by; the
    // old name's use is logged once the request is served.
    const oldPrefix = usesRepositoryPrefix(url.pathname);
    url.pathname = routedPath(url.pathname);
    this.pendingDispatch.clear();
    this.syncTrailingQueued = false;
    const polling = req.method === 'GET' && url.pathname === '/v1/sync/wanted';
    // R-BTN-87 (R3-1258): every request the object handles counts, for the envelope's rates and
    // the day's usage (R-BTN-2).
    this.requests.count(this.now());
    if (!polling) await this.keepAlarm(true);
    try {
      const res = await dispatchRoute(this, req, url, polling);
      // An error answer means its transaction rolled back: nothing changed to dispatch.
      if (res.ok && !polling) {
        if (oldPrefix) this.noteRepositoryPrefix(url.pathname);
        // R-BTN-77: the unblocked dispatches this request made due, coalesced per window.
        this.store.transaction(() => this.takeUnblocked());
        this.flushDispatch();
        const trailing = this.syncTrailingQueued ? this.webhooks.nextTrailing() : null;
        await this.armBy(this.blocks.nextDue());
        if (trailing !== null) await this.armBy(trailing);
        await this.armBy(this.resources.nextLapse());
      } else {
        this.pendingDispatch.clear();
      }
      // R-BTN-2 (R3-1258): the rows this request's transactions wrote, counted into the day's
      // usage — after the response is built, in a quiet write that never counts itself.
      this.recordUsage(polling);
      // R-BTN-197 (B-254): the versions this instance serves, on every response under /v1 — the
      // code's `min` (never a setting's) and the recommended as this instance serves it, an
      // administrator's raise (instance_settings) included, clamped at or above `min`. The front
      // learns this value from these answers, for the responses it builds itself.
      if (!isV1(url.pathname)) return res;
      const { client, dibber } = this.instance.recommendations();
      return withClientVersions(res, servedClientVersions(this.config, client), servedDibberVersions(this.config, dibber));
    } catch (e) {
      this.pendingDispatch.clear(); // the transaction rolled back: nothing changed to dispatch
      this.recordUsage(polling);
      throw e;
    }
  }

  /** R-BTN-2 (R3-1258): one request handled and the rows it wrote, into the one `baton_settings`
   *  counter that resets at 00:00 UTC. Quiet, so the counter's own row is never usage. */
  private pollUsage = { requests: 0, rows: 0 };

  private flushPollUsage(requests = 0, rows = 0): void {
    const polls = this.pollUsage;
    if (requests + polls.requests === 0) return;
    this.store.liveness(() => this.capacity.count(requests + polls.requests, rows + polls.rows));
    this.pollUsage = { requests: 0, rows: 0 };
  }

  /** R-BTN-371 (B-358): a served request by the old `/v1/repositories` prefix records a
   *  `deprecated_fields` sighting once a day per arena (`api:<arena>`) — bookkeeping that moves
   *  no version. Only a request that was served — so authorized, its arena readable — writes. */
  private noteRepositoryPrefix(pathname: string): void {
    const arena = /^\/v1\/repositories\/([^/]+)/.exec(pathname)?.[1];
    const id = arena !== undefined && REPOSITORY_ID.test(arena) ? arena : null;
    this.deprecated.sighting(this.now(), `api:${id ?? 'registry'}`, 'route.repositories');
  }

  private recordUsage(polling: boolean): void {
    const rows = this.store.takeWritten();
    // A poll persists only its nonce. Roll the accounting into the next request or alarm.
    if (polling) {
      this.pollUsage.requests++;
      this.pollUsage.rows += rows;
    } else this.flushPollUsage(1, rows);
  }

  /** R-BTN-87 (R3-1258): the figures the envelope judges — the store's counts beside the ring's
   *  rates. */
  capacityFigures() {
    return { ...this.capacity.counts(), ...this.requests.rates(this.now()) };
  }

  get config() { return this.ports.config; }
  readRelease: ReadRelease = (target, tag, signal) => readGitHubRelease(this.config, target, tag, this.now(), signal);
  adminKeys() { return this.ports.adminKeys.list(); }
  humanBreakGlass() { return humanBreakGlass(this.ports); }

  private rowsFor = rowsFor;

  async board(repo: Repository, p: BoardPayload, issuer: string | null = null, workAuthority = true, rosterWriter?: import('./roster').RosterWriter) {
    return board(this, repo, p, this.rowsFor, issuer, workAuthority, rosterWriter);
  }

  unsignedControlView(now: number) { return unsignedControlView(this, now); }

  adminView() { return adminView(this); }
  grantsView(repo: string) { return grantsView(this, repo); }
  boardView(repo: string, granted: string[] | null = null, sessionLink = hiddenSessionLink) { return boardView(this, repo, granted, sessionLink); }
  get boardProjection() { return this.ports.boardProjection; }
  stateView() { return stateView(this); }
}
