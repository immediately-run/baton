// The runner allocates checkouts and machine locks, claims tickets and supervises their runs.
import { unsupportedScript } from './protocolStamp.mjs';
import type { ClaimAnswer } from '../shared/runner-wire';
import { createHash, randomBytes } from 'node:crypto';
import { realpathSync, writeSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { batonNow } from '../shared/baton.mjs';
import { provenanceLabel, PROVENANCE_LIMIT } from '../shared/provenanceLabel.mjs';
import type { LocalQueue } from './queue';
import type { RefState } from './audit';
import { BatonApi, BatonRefusal, batonUnreachable } from './api';
import { courseOf, dropCourse, freshSecret, homeScope, loadCourse, readHead, type CourseLoad } from './home';
import { builtinExecutor, type Executor, type Handle } from './executor';
import { isCapabilityWithdrawal, type CapabilityWithdrawal } from '../core/validate';
import { StateFile, leaseLostFrom, type DispatchBounds, type PersistedClaim, type RunnerState } from './state';
import { allocatedHandle, recoverReports, recoverSettlement, type ExecutorReceiptReader } from './operationRecovery';
import { awaitKeptStop, SessionLifecycle } from './lifecycle';
import { ClaimRun, type ClaimOutcome, type Resume } from './claimRun';
import { Sidecar, BEAT_MS } from './sidecar';
import { MachineLocks } from './machineLocks';
import { ageWords, msg, sleep, stampLine, withTimestamps } from './log';
import { maskLegOutput } from './mask';
import { idleReason } from './idle';
import { Placement } from './placement';
import { validConcurrency, type ConcurrencyAnswer } from './concurrencySocket.mjs';
import type { AgentActivity } from './harness';

export { BEAT_MS, declarationFrom } from './sidecar';
export { SIGNAL_GRACE_MS, type ClaimOutcome } from './claimRun';
export { LOCK_WATCHER, lockWatcherArgv } from './machineLocks';
export { stampLine, newestWrite, legActivity, ageWords, drainLines, withTimestamps } from './log';

/** A clone may not exist yet; resolve its nearest existing ancestor as well as existing clones. */
function checkoutIdentity(path: string): string {
  try { return realpathSync.native(path); }
  catch (e) {
    const parent = dirname(path);
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw e;
    return join(checkoutIdentity(parent), basename(path));
  }
}

export interface RunnerOptions {
  bounds?: DispatchBounds;
  /** R-BTN-202 (B-248): this home checkout's local work queue — the host user's orders and the
   *  legs run offline awaiting their report. Absent, the runner never runs offline. */
  queue?: LocalQueue;
  api: BatonApi;
  /** B-229: a separate API for another session's runner, by its secret — how a runner that
   *  starts ends the claims its host's earlier sessions left (their state files, beside this
   *  one). Separate, so this runner's own beats never carry the other's secret. Absent: none. */
  apiFor?: (secret: string) => BatonApi;
  /** The home repository's checkout, whose git the course and the scripts come from. */
  home: string;
  /** Immutable commit of the home course tree or source declaration chosen at CLI startup. */
  courseCommit?: string;
  followCourseBranch?: boolean;
  /** The Baton repository id that checkout is (the heartbeat's courses are declared for it). */
  repository: string;
  /** The runner's hostname — the credential's registered name (§6.4). */
  hostname: string;
  harness: string;
  /** Host adapters' activity paths; defaults to the built-in adapters. */
  activityPaths?: (checkout: string) => string[];
  /** S-BTN-41: pass path declarations to the leg, or evaluate a legacy callback for a builtin checkout. */
  agentActivity?: (checkout: string) => AgentActivity;
  session: string;
  /** B-86: what the heartbeat declares — `--capabilities`, which narrows. Absent, the runner asks
   *  once (a beat declaring nothing) and declares the grant the answer carries. */
  capabilities?: string[];
  capabilityChecks?: { passes(name: string): boolean; refresh(now: () => number, force?: boolean): Promise<void>;
    withdrawals?(): CapabilityWithdrawal[]; passedAt?(name: string): number | undefined; accounts?: { name: string; account: string }[] };
  /** B-86: the rule 4 names the legs of the courses it serves require, read from the home checkout
   *  each time it is asked, so a runner whose declaration lacks one says so at startup. Injected by
   *  `baton run`; absent, no such line. B-103: every served course's legs, not one course's. */
  legNeeds?: (courses: RunnerOptions['courses']) => Promise<string[]> | string[];
  /** R-BTN-107 (B-429): the `inference:*` needs those legs require, of a type their course leaves to
   *  the executor — what `builtin`, which runs `agent_command` as written, provides. */
  inferenceNeeds?: (courses: RunnerOptions['courses']) => string[];
  /** The courses this runner serves and declares (B-103, rule 9): every course its home checkout
   *  declares, or the one `--course` narrowed it to. The claim it takes names the ticket's course
   *  (`course_id`), which `runClaim` loads from the claim's snapshot — so one runner, one checkout,
   *  serves several courses, one leg at a time (rule 3). */
  courses: { course: string; version: number }[];
  /** Re-read the home declaration after a successful advance. */
  readCourses?: () => RunnerOptions['courses'] | Promise<RunnerOptions['courses']>;
  /** Bring an idle home to its default branch's fetched snapshot. True when safe to re-read. */
  refreshHome?: () => boolean;
  /** Return the reason to restart, or null. Called only with no claim or leg in flight. */
  restartReason?: () => string | null;
  rememberPinRestart?: (rollout: string) => void;
  stateFile: string;
  installationState?: StateFile;
  beatEvery?: number;
  /** Requested lease for this runner; never raises the local fence until Baton answers. */
  leaseTimeoutSeconds?: number;
  now?: () => number;
  log?: (line: string) => void;
  /** One bounded `git fetch` when the snapshot sha is missing (R-BTN-34). */
  fetch?: (home: string) => void;
  /** B-83: the harness command `--harness` chose, handed to the legs as BATON_AGENT_COMMAND —
   * what runs an agent leg when the snapshot's settings name no `agent_command`. */
  agentCommand?: string;
  /** R-BTN-107 (B-184): the executor the runner's host chose — `builtin` when absent. */
  executor?: Executor;
  /** Host-only seam until the recoverable executor adapter is available. */
  readExecutorReceipt?: ExecutorReceiptReader;
  reconnect?: (p: PersistedClaim) => Promise<boolean>;
  /** Approved historical course commits retained by the launcher for live slots. */
  retainedCourses?: readonly string[];
  /** Verbose (the owner, 2026-10-23): timestamp every line, name the claim's id and nonce,
   * log the leg's local command, and drain the leg child's stderr into the log — where the
   * stub reports the agent_command it resolved. A slice of B-23's leg observability. */
  verbose?: boolean;
  /** B-83: a test harness — declared on the heartbeat (R-BTN-32; Baton refuses it from any
   * credential but the test one). */
  testHarness?: boolean;
  /** B-106 (R-BTN-178): one machine's singleton — a capability mapped to a lock file. The
   *  capability is declared only while this process holds the file's exclusive lock; the lock is
   *  taken before a claim for, or the advance into, a leg requiring it and held until the claim
   *  ends or a leg not requiring it starts. Absent, no lock governs anything. */
  locks?: Record<string, string>;
  /** B-253 (R-BTN-72): the runner's own opaque statement, carried on every heartbeat as
   *  `profile` — `baton run` puts its CLI's pinning under `cli`. Absent (a caller that is not
   *  the CLI), the heartbeat sends none. */
  profile?: Record<string, unknown>;
  /** B-134: one read of the home checkout's remote refs — the runner's evidence for its leg-end
   *  scope audit. The default reads it with the runner's bounded git; a test replaces it. A read
   *  that fails skips the audit (logged), never the leg. */
  auditRefs?: (home: string) => RefState | null;
  /** R-BTN-144 class 7 (B-170): the names `runner.json` `mask_env` lists, which are masked
   *  besides the names that say a secret by their ending. `baton run` reads them before the
   *  loop; absent (a caller that is not the CLI), none are named. */
  maskEnv?: string[];
  /** R-BTN-144 class 2, captured by the launcher and never put into a session brief. */
  credentialSecrets?: () => readonly string[];
  /** B-234 (R-BTN-195, R-BTN-145): how long a released leg gets to take its safe point and exit
   *  by itself before its still-running session is treated as joinable-and-stuck — killed,
   *  stopped, the claim ended with the signal's reason. The default is the stop ladder's own
   *  bound (R-BTN-145's 30 s); a test narrows it. */
  signalGraceMs?: number;
  /** R-BTN-4, R-BTN-72 (B-188): how many claims this runner holds at once — `--concurrency`,
   *  1 to 32, default 1 (one claim, in the home checkout, exactly as before). Declared on every
   *  heartbeat; Baton bounds it by the grant's `max_claims`. */
  concurrency?: number;
  /** B-188: where a runner holding several claims keeps its clones, one per claim it may hold
   *  (`<dir>/<n>`). Absent: beside the state file, keyed by the home's path. */
  clonesDir?: string;
}

export class Runner {
  private readonly o: RunnerOptions & { beatEvery: number };
  private readonly state: StateFile;
  private readonly log: (line: string) => void;
  private readonly verbose: boolean;
  /** R-BTN-107 (B-184): every leg and every call into repository code runs through it. */
  private readonly executor: Executor;
  private readonly now: () => number;
  private stopped = false;
  /** 2026-10-24: draining — SIGTERM's path (complete the current leg, then stop). Set once;
   * the claim loop ends the claim at the next leg boundary with its hand-off, the idle wait
   * returns, and work() ends without claiming again. */
  private draining = false;
  private upgrading = false;
  /** A supervised controller boots behind an admission gate. Historic claims
   * must be accounted for before the supervisor may admit a fresh claim. */
  async recoverForUpgrade() {
    this.upgrading = true;
    await this.tick();
    if (!this.sidecar.hasClaimView || this.sidecar.leaseLost || this.draining || this.stopped ||
      this.state.failed || this.state.get().claiming) throw new Error('recovery heartbeat refused');
    await this.sidecar.settleDeclaration();
    if (!this.sidecar.declarationSettled || this.sidecar.leaseLost || this.draining || this.stopped)
      throw new Error('recovery declaration refused');
    await this.settlePersisted(false);
    if (this.persisted.length || this.parked.size || this.sidecar.leaseLost || this.draining || this.stopped ||
      this.sidecar.declaredConcurrency === null || !this.sidecar.coursesSettled) throw new Error('recovery incomplete');
  }
  admitAfterUpgrade(): void { this.upgrading = false; }
  pauseForUpgrade(): boolean {
    if (this.upgrading || this.draining || this.stopped || this.claimsOut || this.offlineSlot ||
      [...this.slots].some((s) => s.lost || s.pendingAbort) ||
      this.parked.size || this.persisted.length || this.state.failed || this.sidecar.leaseLost) return false;
    this.upgrading = true;
    return true;
  }
  /** Bumps with every claim: an answer a beat started before the claim cannot fence it. */
  private epoch = 0;
  /** B-244: one line on entry and on a changed refusal, not one per beat. */
  private idle: { since: number; line: string } | null = null;
  /** B-86: the empty-declaration line has been said, once, since `runOnce` would ask each time. */
  private saidEmpty = false;
  private readonly locks: MachineLocks | null;
  private readonly sidecar: Sidecar;
  private inferredHomeScope?: string[];
  private readonly slots = new Set<ClaimRun>();
  private concurrency: number;
  private readonly startConcurrency: number;
  private fillingRaise = false;
  private readonly placement: Placement;
  private readonly stopClaiming = new AbortController();
  /** Claim requests out, unanswered: a beat built or answered meanwhile cannot tell a claim
   *  Baton just granted from one this runner does not hold. */
  private claimsOut = 0;
  /** B-106, B-188: which claim's leg holds each machine lock — a leg's lock is never released
   *  by another claim's. */
  private readonly lockOwners = new Map<string, ClaimRun>();
  /** R-BTN-72 (B-188): the claims the state file held when this process started — reattached,
   *  ended or let go before the first claim; the beat leaves them alone until then. */
  private persisted: PersistedClaim[];
  /** Those of them written before B-188 (`claim` alone): ended as orphans, as before. */
  private readonly legacy: Set<number>;
  /** Whether the lease still held when this process started (R-BTN-72's reattach window). */
  private readonly startedInLease: boolean;
  /** The claim runs in flight (several at k > 1). */
  private readonly tasks = new Set<Promise<unknown>>();
  /** The reattached runs `runOnce` can return. The continuous loop tracks them like all tasks. */
  private readonly resumed: Promise<ClaimOutcome | null>[] = [];
  /** Set when a claim's run ends, so an idle wait at k > 1 asks again at once. */
  private roomMade = false;
  /** R-BTN-202 (B-248): the leg running under a local order while Baton is unreachable — held
   *  by no claim, so no beat reports it; the stop paths reach it here. */
  private offlineSlot: ClaimRun | null = null;
  private restartRequested = false;
  private loggedPinMismatch: string | undefined;
  /** R-BTN-202: why each order waits, once said — idle retries say it again only when it changes. */
  private saidOffline = new Map<string, string>();

  constructor(options: RunnerOptions) {
    this.o = { beatEvery: BEAT_MS, ...options };
    this.verbose = options.verbose ?? false;
    this.log = this.verbose ? withTimestamps(options.log ?? (() => {})) : (options.log ?? (() => {}));
    this.now = options.now ?? batonNow;
    this.executor = options.executor ?? builtinExecutor(this.now);
    this.placement = new Placement(this.executor, this.now, this.log);
    this.state = options.installationState ?? new StateFile(options.stateFile);
    if (!this.state.get().secret) this.state.set({ secret: freshSecret() });
    this.o.api.setSecret(this.state.get().secret);
    this.locks = options.locks && Object.keys(options.locks).length ? new MachineLocks(options.locks, this.log) : null;
    const k = options.concurrency ?? 1;
    if (!validConcurrency(k) || k === 0) throw new Error(`concurrency ${String(k)}: an integer from 1 to 32 (R-BTN-4)`);
    this.concurrency = this.startConcurrency = k;
    // R-BTN-72 (B-188): what the last process held — the claims its state file names, and
    // whether its lease still held as this one starts (read before this process's first beat
    // moves `last_ok`).
    const was = this.state.get();
    const listed = Array.isArray(was.claims) ? was.claims : [];
    this.persisted = [...listed];
    this.legacy = new Set();
    if (was.claim && !listed.some((c) => c.id === was.claim!.id)) {
      this.persisted.push({ ...was.claim });
      this.legacy.add(was.claim.id);
    }
    this.startedInLease = was.last_ok != null && !leaseLostFrom(was, this.now());
    this.sidecar = new Sidecar({ ...this.o, readCourses: () => this.o.courses, readConcurrency: () => this.concurrency,
      now: this.now, log: this.log, executor: this.executor,
      // R-BTN-107 (B-429): `builtin` resolves no need — the agent command is the host's whole answer —
      // so it provides each one asked of it; any other executor provides what it says it resolves.
      provides: (courses) => this.executor.source === 'builtin' ? this.o.inferenceNeeds?.(courses) ?? [] : this.executor.provides }, this.state, this.locks,
      () => ({ live: [...this.slots], persisted: this.persisted, epoch: this.epoch, pendingRequests: this.claimsOut, placementPaused: this.placement.paused }),
      (why) => this.drain(why));
    // The boot heartbeat must not declare recovery before a saved blocked end is replayed.
    if (this.startedInLease) {
      for (const id of Object.keys(was.kept_claim_ends ?? {}).map(Number)) {
        const withdrawal = was.kept_end_withdrawals?.[id];
        if (withdrawal && !this.legacy.has(id)) this.sidecar.holdWithdrawal(id, withdrawal);
      }
    }
    // Keep removed names eligible for their notification until each one is consumed.
    const provided = new Set(this.executor.provides);
    this.executor.onCapabilityChange?.((change) => {
      const next = new Set(this.executor.provides);
      for (const name of next) provided.add(name);
      if (typeof change === 'string') {
        if (next.has(change)) this.sidecar.provide(change);
      } else if (isCapabilityWithdrawal(change) && !change.capability.startsWith('runner:')
        && !next.has(change.capability) && provided.delete(change.capability)) {
        this.sidecar.withdraw(change);
        for (const slot of this.slots) slot.blockOn(change);
      }
    });
  }

  start(): void { this.sidecar.start(); }
  tick(): Promise<void> { return this.sidecar.tick(); }

  /** S-BTN-423: the host's setting is local to this process, even across a placement pause. */
  localConcurrency(n?: number): ConcurrencyAnswer {
    if (n !== undefined && n !== this.concurrency) {
      if (!validConcurrency(n)) throw new Error('concurrency must be an integer from 0 to 32');
      const previous = this.concurrency;
      if (n < previous) {
        this.fillingRaise = false;
        this.sidecar.takeConcurrencyRaise();
      }
      this.concurrency = n;
      this.sidecar.concurrencyChanged();
      this.logConcurrency();
    }
    return { set: this.concurrency, declared: this.sidecar.declaredConcurrency, start: this.startConcurrency, paused: this.placement.paused };
  }

  private logConcurrency(): void {
    const { set, declared, paused } = this.localConcurrency();
    this.log(`baton: concurrency set ${set}, declared ${declared ?? 'not yet'}${paused ? ' (paused)' : ''} (R-BTN-375)`);
  }

  private homeScope(): string[] {
    const path = this.sidecar.homePath;
    return path === undefined ? (this.inferredHomeScope ??= homeScope(this.o.home)) : homeScope(this.o.home, path);
  }

  stop(): void {
    this.stopped = true;
    this.stopClaiming.abort();
    this.sidecar.stop();
    // B-106 (R-BTN-178): the locks die with the process, but released here they free at once.
    this.locks?.releaseAll();
  }

  /** B-94: what a runner says about itself when it leaves — its claim, the leg in flight and the
   * last beat Baton answered, in one line. `why` names the exit; the leg is `none` between
   * claims. Cheap and synchronous by design: it runs on a signal or an `exit` hook. */
  lastLine(why: string): string {
    const s = this.state.get();
    const beat = s.last_ok == null ? 'never' : new Date(s.last_ok).toISOString();
    // B-188: every claim it holds, each with its leg in flight.
    const held = Array.isArray(s.claims) && s.claims.length ? s.claims : s.claim ? [s.claim] : [];
    const legOf = (id: number | null) => {
      const slot = [...this.slots].find((x) => x.claimId === id);
      return slot?.inflight ? `leg ${slot.inflight.leg ?? '?'}` : 'no leg in flight';
    };
    if (held.length <= 1) {
      const claim = held[0] ? `claim ${held[0].id} on ${held[0].ticket_id}` : 'no claim';
      return `${why}: ${claim}, ${legOf(held[0]?.id ?? null)}, last beat ${beat}`;
    }
    return `${why}: ${held.map((c) => `claim ${c.id} on ${c.ticket_id}, ${legOf(c.id)}`).join('; ')}, last beat ${beat}`;
  }
  /** R-BTN-72 (B-188): the state file's claims — every held slot's, oldest first, with the leg's
   *  place for a reattach, and the earlier process's still undecided — and `claim`, the oldest,
   *  for the hooks and `BATON_STATE` readers that read one. */
  private writeClaims(patch?: Pick<RunnerState, 'claiming'>): void {
    const held: PersistedClaim[] = [
      ...this.persisted,
      ...[...this.slots].filter((x) => x.claimId != null && !x.ended).map((x) => ({
        id: x.claimId!, ticket_id: x.ticket, nonce: x.nonce,
        ...(x.requestId ? { request_id: x.requestId } : {}), checkout: x.checkout, ...x.place,
        ...(x.claimAnswer ? { claim_answer: x.claimAnswer } : {}),
        ...(x.verifiedTicketText === undefined ? {} : { verified_ticket_text: x.verifiedTicketText }),
      })),
    ];
    this.state.set({ ...patch, claims: held, claim: held[0] ? { id: held[0].id, ticket_id: held[0].ticket_id, nonce: held[0].nonce } : null });
  }
  /** Stop taking work, gracefully: the current leg completes, the claim ends at the next leg
   * boundary with its hand-off, and the runner exits cleanly (the owner, 2026-10-24: 'let the
   * runner complete the current leg, then gracefully shut down'). A second signal goes the
   * immediate path — the caller decides what that is. */
  drain(why: string): void {
    if (this.draining) return;
    this.draining = true;
    this.stopClaiming.abort();
    this.log(`baton: draining (${why}) — the current leg completes, the claim ends at its boundary, then this runner exits without claiming again`);
  }

  /** Whether a drain has been asked (a signal's or a wind-down message's) — B-109's test seam. */
  isDraining(): boolean {
    return this.draining;
  }

  finishProbeCleanup(timeout: number): Promise<boolean> {
    return this.placement.finishProbeCleanup(timeout);
  }

  /** B-109: kill the leg in flight's whole process group — the lease-loss mechanism
   *  (`killGroup`, no hand-off; the resume record covers the leg, R-BTN-24), for the immediate
   *  stop's last resort: a leg child that will not take its release must not outlive the
   *  runner as an orphan pushing against a claim the reaper takes. No leg in flight: nothing. */
  killInflight(): void {
    // The call is killed; its session stays for the hand-off the release still writes, and
    // goes when the claim ends. B-188: every claim's leg.
    for (const x of this.slots) x.killLeg();
    this.offlineSlot?.killLeg();
  }

  /** B-227: the immediate stop's last resort, when the leg would not take its release in time:
   *  the call is killed and its session stopped — an executor's sandbox ends with the runner,
   *  never outliving it — before the caller exits. The claim is left to the reaper (R-BTN-24). */
  async hardStop(): Promise<void> {
    this.killInflight();
    const live = this.offlineSlot ? [...this.slots, this.offlineSlot] : [...this.slots];
    await Promise.all(live.map((x) => x.stopSession('hard-stop')));
  }

  /** B-109: the immediate stop — a safe point, not an abandonment. The leg in flight is
   *  released at its next safe point (its hand-off written, the claim ended
   *  `released:requested`), and the loop ends without claiming again. `stopped` stays false
   *  by design: it is the lease-loss race's word, and setting it would kill the leg's whole
   *  group with no hand-off — the very abandonment this path exists to prevent (SIGINT, SIGHUP,
   *  a second SIGTERM). */
  stopNow(): void {
    this.stopClaiming.abort();
    if (!this.draining) {
      this.draining = true;
      this.log('baton: stopping at once (the immediate stop) — the leg in flight is released at its next safe point with its hand-off, the claim ends released, and this runner exits without claiming again');
    }
    // B-188: every leg in flight, each claim ended at its own safe point.
    for (const x of this.slots) x.signalLeg('release', 'released:requested');
    this.offlineSlot?.signalLeg('release', 'released:requested');
  }

  async work(): Promise<number> {
    this.ensureFatalHooks();
    this.logConcurrency();
    this.start();
    while (!this.stopped && !this.draining && !this.pastRunDeadline() && !this.state.failed) {
      try {
        // R-BTN-72 (B-188): claims side by side, each on its own task — asked for while the
        // runner holds fewer than its bound.
        const next = await this.claimNext();
        if (next) {
          this.track(this.runInSlot(next.claim, next.slot));
          continue;
        }
        if (this.slots.size >= this.concurrency && !this.placement.paused) await this.roomWait();
        else await this.idleWait();
      } catch (e) {
        // R-BTN-197 (B-254): a runner the deploy refuses as too old takes no claim — every call
        // of its own would be refused the same way — logs the versions it and Baton name, and
        // exits non-zero. The claim it held ends as its lease lapses (R-BTN-9); nothing of the
        // runner's own updates it. The version prints as the header writes it (`baton/<version>`,
        // what Baton recorded from this runner's own claim), the warning's one form.
        if (e instanceof BatonRefusal && e.code === 'client-too-old') {
          const v = e.versions;
          this.log(`baton: Baton refuses this client — ${v ? `this runner is baton/${v.client}; Baton serves min ${v.min}, recommended ${v.recommended}` : e.message}; no claim is taken, and this runner exits: update it at your own pace (nothing updates itself, R-BTN-197)`);
          process.exit(1);
        }
        this.log(`baton: the loop failed (${msg(e)}) — retrying after a beat`);
        // R-BTN-202 (B-248): Baton is unreachable — an order queued on this host runs its leg
        // without a claim, and Baton is asked again after it.
        if (batonUnreachable(e) && !this.draining && !this.stopped && !this.pauseForPinRollout() && await this.runOffline(msg(e))) continue;
        await this.idleWait();
      }
    }
    if (this.state.failed) {
      this.stop();
      await this.hardStop();
      await Promise.allSettled([...this.tasks]);
      await this.sidecar.waitForBeat();
      await this.sidecar.waitForEndRetries();
      throw new Error('runner state: stopped after a private storage failure');
    }
    // Draining (or stopped): every claim still running ends at its own boundary first.
    await Promise.allSettled([...this.tasks]);
    // The deadline stops dispatch, not delivery of the final ends.
    const retryUntil = performance.now() + (this.state.get().lease_timeout_s ?? 900) * 1000;
    while (this.pastRunDeadline() && !this.stopped && this.sidecar.hasPendingEnds && performance.now() < retryUntil) {
      await this.tick().catch((e) => this.log(`baton: the final heartbeat failed (${msg(e)})`));
      if (this.sidecar.hasPendingEnds) await sleep(Math.min(this.o.beatEvery, Math.max(0, retryUntil - performance.now())));
    }
    this.stop();
    await this.sidecar.waitForBeat();
    await this.sidecar.waitForEndRetries();
    if (this.pastRunDeadline() && this.sidecar.hasPendingEnds) throw new Error('Baton did not acknowledge the final claim ends');
    return this.restartRequested ? 75 : 0;
  }

  private async refreshCourses(): Promise<void> {
    if (!this.o.readCourses) return;
    try {
      const next = await this.o.readCourses();
      const previous = new Map(this.o.courses.map(({ course, version }) => [course, version]));
      let changed = false;
      for (const { course, version } of next) {
        const was = previous.get(course);
        if (was !== version) {
          this.log(`baton: course ${course} now version ${version}${was == null ? '' : ` (was ${was})`}`);
          changed = true;
        }
        previous.delete(course);
      }
      for (const [course, version] of previous) this.log(`baton: course ${course} no longer declared (was ${version})`);
      if (changed || previous.size) this.o.courses = next;
    } catch (e) {
      this.log(`baton: keeping the last course declaration (${msg(e)})`);
    }
  }

  /** B-188: a claim's run on its own task — a failure is the loop's line, never another claim's. */
  private track(task: Promise<ClaimOutcome>): Promise<ClaimOutcome | null> {
    const t: Promise<ClaimOutcome | null> = task.catch((e) => {
      this.log(`baton: the loop failed (${msg(e)}) — retrying after a beat`);
      return null;
    });
    this.tasks.add(t);
    void t.finally(() => this.tasks.delete(t));
    return t;
  }

  /** B-188: the runner holds its bound — wait until a claim ends (or the runner stops). */
  private async roomWait(): Promise<void> {
    while (!this.stopped && !this.draining && !this.state.failed && !this.pastRunDeadline() && !this.placement.paused && this.slots.size >= this.concurrency) {
      if (this.persisted.length) await this.settlePersisted(false);
      await sleep(Math.min(50, this.o.beatEvery));
    }
  }

  /** B-94: a runner's death always leaves a line. An unhandled rejection the loop did not catch
   * and an uncaught exception are logged with the claim, the leg in flight and the last beat,
   * then the process ends as Node would have ended it (code 1). The handlers are process-wide and
   * installed once across every runner in the process; the picking-up runner's `log` is used. */
  private ensureFatalHooks(): void {
    const g = globalThis as { __batonFatalHooks?: boolean };
    if (g.__batonFatalHooks) return;
    g.__batonFatalHooks = true;
    // B-94 (review round 1): the crash report keeps the stack — `msg` alone discards what
    // Node's default fatal path would have printed — and the line is written to fd 1
    // synchronously, because nothing pending survives the `process.exit` that follows.
    const active = this;
    const fatal = (why: string, e: unknown): never => {
      const report = e instanceof Error ? (e.stack ?? e.message) : msg(e);
      const line = `baton: the runner crashed (${report}) — ${active.lastLine(why)}`;
      try { writeSync(1, (active.verbose ? stampLine(line) : line) + '\n'); } catch { /* stdout gone */ }
      process.exit(1);
    };
    process.on('uncaughtException', (e: unknown) => { fatal('uncaught exception', e); });
    process.on('unhandledRejection', (e: unknown) => { fatal('unhandled rejection', e); });
  }

  /** The idle wait: a beat long, unless an `unblocked` message ends it early. */
  private async idleWait(): Promise<void> {
    const until = this.now() + this.o.beatEvery;
    while (!this.stopped && !this.draining && !this.state.failed && !this.pastRunDeadline() && !this.sidecar.takeUnblocked() && !this.roomMade && this.now() < Math.min(until, this.placement.nextProbe)) {
      if (this.sidecar.hasConcurrencyRaise && !this.placement.paused && this.slots.size < this.sidecar.claimLimit
        && (this.executor.source === 'builtin' || [...this.slots].every((slot) => slot.ended || slot.placedLeg))) break;
      await sleep(Math.min(50, this.o.beatEvery));
    }
    this.roomMade = false;
  }

  /** One claim's whole run — or one idle attempt, returning null when nothing was claimable. */
  async runOnce(): Promise<ClaimOutcome | null> {
    const next = await this.claimNext(true);
    if (next) return await this.runInSlot(next.claim, next.slot);
    // R-BTN-72 (B-188): a claim reattached after a restart runs on its own task; an attempt
    // that claimed nothing beside it is that claim's run.
    const resumed = this.resumed.shift();
    if (resumed) return await resumed;
    return null;
  }

  /** One claim attempt (R-BTN-72): the claim Baton granted, in a fresh slot already held, or
   *  null when nothing was claimable — or when the runner holds its bound (B-188). */
  private async claimNext(once = false): Promise<{ claim: ClaimAnswer; slot: ClaimRun } | null> {
    if (this.upgrading) return null;
    this.roomMade = false;
    // The runner must exist before it can claim (§5): one heartbeat registers it. Whether this
    // attempt is the registration (B-93) is read before this attempt's own beat: an attempt that
    // finds no runner is the one whose heartbeat creates it, so nothing it asks before that beat
    // is authenticated.
    const registered = this.state.get().runner_id != null;
    // B-93 (review round 1): the beat must be *finished* here, not merely started. During it
    // Baton already holds the new runner's secret — `beatOnce` sends `secret_hash` for one the
    // state does not name yet — but the state names neither the runner nor the re-key until the
    // answer, so a claim that overlapped a slow beat was refused `unauthenticated` and
    // logged: the first-beat noise again. `tick()` refuses to run beside a beat (it returns at
    // once while the timer's is out), so a beat in flight is waited for, never skipped.
    await this.sidecar.waitForBeat();
    if (this.state.failed) throw new Error('runner state: writer is fenced after a storage failure');
    // The wait may have been the boot beat that registered this runner (review round 2, finding
    // 3): its answer names the runner in the state, so the id is read again here — never before
    // the wait, or every `start()` → `work()` start beat a second time for nothing — and by
    // `stray` too, so a registration attempt is the one that began with no runner at all.
    const runner = this.state.get().runner_id;
    // A beat of the attempt's own, when no runner is named yet; the claim after it is the
    // first ask of one Baton may hold no secret for, so it is a registration attempt too.
    let beating = false;
    if (runner == null || this.sidecar.declaredConcurrency === null) { await this.tick(); beating = !registered; }
    const pending = this.state.get().claiming;
    if (pending) {
      // Observe a beat sent after the failed request, not the pre-claim view.
      if (!await this.sidecar.refreshClaimView()) return null;
      const observed = this.sidecar.claimForRequest(pending.request.request_id);
      if (observed) {
        if (pending.request.ticket_id && observed.ticket_id !== pending.request.ticket_id) this.log('baton: recovered claim ticket did not match the request; releasing without dispatch');
        await this.sidecar.endQuietly(observed.id, { end_reason: 'released:lease-lost', next: null });
      }
      this.state.set({ claiming: null });
    }
    // R-BTN-72 (B-188): the claims the state file named when this process started — reattached
    // within the lease when the executor can, else ended — before any claim of this process.
    await this.settlePersisted(once);
    if (this.state.installed && this.persisted.length && !this.sidecar.hasClaimView) return null;
    // One claim at a time: a reattached claim is this attempt's run (`runOnce` awaits it).
    if (once && this.resumed.length) return null;
    // B-229: and what this host's earlier sessions still hold — each start is a new session with
    // a new state file, so the orphan above never sees them.
    await this.sidecar.endEarlierSessions();
    if (this.stopped || this.draining || this.pauseForPinRollout()) return null;
    if (this.slots.size === 0 && this.persisted.length === 0 && this.claimsOut === 0 && !this.offlineSlot) {
      if (this.o.refreshHome?.()) await this.refreshCourses();
      // The home fetch may also move the CLI's upstream when they share a checkout.
      const reason = !this.sidecar.hasPendingEnds && this.o.restartReason?.();
      if (reason) {
        this.restartRequested = true;
        this.drain(reason);
        return null;
      }
    }
    // R-BTN-4 (B-188): no room — the runner holds its bound.
    if (this.slots.size >= this.concurrency && !this.placement.paused) return null;
    const sandboxed = this.executor.source !== 'builtin' || this.executor.placementHealth != null;
    const placing = sandboxed && [...this.slots].some((slot) => !slot.ended && !slot.placedLeg);
    if (placing && !this.placement.paused) return null;
    if (sandboxed || this.placement.paused || !this.sidecar.placementSettled) {
      const ready = await this.placement.canClaim(this.o.home, this.homeScope(), this.stopClaiming.signal);
      if (this.stopClaiming.signal.aborted) return null;
      if (!ready) {
        if (!this.sidecar.placementSettled) await this.tick();
        return null;
      }
      // Restore the declared concurrency before asking Baton for another claim.
      if (!this.sidecar.placementSettled) await this.tick();
      if (!this.sidecar.placementSettled || placing) return null;
    }
    await this.o.capabilityChecks?.refresh(() => this.now(), true);
    // B-86: the claim goes out only on the declaration the server holds — `sent` is the list the
    // last answered beat carried, which is what `rewriteSettings` recorded. A runner whose grant
    // arrived on a beat that declared nothing must beat once more before claiming (review round
    // 3): the first claim, and every idle attempt, otherwise goes out while the server still sees
    // `[]` and rule 4 refuses each leg. A grant-less answer leaves the declaration unsettled, so
    // each attempt asks again until a grant arrives (finding 6).
    // Review round 4 (finding 4): one beat may not be enough — a restart from a pre-B-86 state
    // file (`runner_id` set, no `declared`) beats at that moment declaring `[]` and settles the
    // grant, which leaves `sent` ≠ the list this claim carries. So beat again while they differ,
    // at most MAX_STALE_BEATS times a claim attempt; a grant-less answer (`grantAsked`) ends the
    // loop after its one beat, as it always did — the declaration is unsettled and the claim goes
    // out on what this runner named.
    // Only an attempt that began unregistered can receive a registration's stray refusal.
    if (await this.sidecar.settleDeclaration()) beating = !registered;
    if (!this.sidecar.coursesSettled || this.placement.paused || this.stopped || this.draining || this.pastRunDeadline()) return null;
    // An empty declaration is not "nothing to do" (finding 5): rule 4 passes any declaration for
    // a ticket with no `Requires:` clause, so it still claims — the line below explains what it
    // can never take, once, since every idle attempt returns here.
    if (this.sidecar.declaredNothing && !this.saidEmpty) {
      this.saidEmpty = true;
      this.log(`baton: this runner declared nothing — its key's grant allows no capability on the repositories its courses are in, so every leg requiring one refuses it rule 4 (missing-capability); have the owner grant it (baton owner grant <repository> --key …, R-BTN-58)`);
    }
    // Recheck at the dispatch boundary: the host can lower the value during any await above,
    // but an increase is usable only once Baton answers a beat carrying it.
    if (this.upgrading || this.pauseForPinRollout()) return null;
    const limit = this.sidecar.claimLimit;
    if (this.sidecar.takeConcurrencyRaise()) this.fillingRaise = true;
    if (this.slots.size + this.persisted.length + this.claimsOut >= limit || this.offlineSlot) {
      this.fillingRaise = false;
      return null;
    }
    const filling = this.fillingRaise;
    let result: Awaited<ReturnType<Runner['requestClaim']>> = null;
    try {
      result = await this.requestClaim(beating || !registered, filling);
      return result;
    } finally {
      if (filling && (!result || this.slots.size >= limit)) this.fillingRaise = false;
    }
  }

  private pauseForPinRollout(): boolean {
    const pin = this.sidecar.pinRollout;
    if (!pin?.behind.length) {
      this.loggedPinMismatch = undefined;
      return false;
    }
    const reason = `runner pins differ from the arena target: ${pin.behind.join(', ')}`;
    if (pin.restarted) {
      if (this.loggedPinMismatch !== pin.rollout) this.log(`baton: ${reason} after restart; waiting for the host to move the pins or the owner to change the target`);
      this.loggedPinMismatch = pin.rollout;
    } else if (!this.slots.size && !this.persisted.length && !this.state.get().claiming
      && !this.claimsOut && !this.offlineSlot && !this.sidecar.hasPendingEnds) {
      this.o.rememberPinRestart?.(pin.rollout);
      this.restartRequested = true;
      this.drain(reason);
    }
    return true;
  }

  private pastRunDeadline(): boolean {
    return this.o.bounds?.until != null && this.now() >= this.o.bounds.until;
  }

  private async requestClaim(registering: boolean, filling: boolean): Promise<{ claim: ClaimAnswer; slot: ClaimRun } | null> {
    // R-BTN-202 (B-248): the local queue first — a leg run offline whose result waits for Baton,
    // then the host user's oldest order, each claimed by name: Baton's claim decides, every gate
    // in force. Otherwise R-BTN-72 / B-287: an unnamed claim selects and claims atomically.
    const q = this.o.queue;
    const legs = this.o.bounds?.legs;
    const queued = legs || filling ? null : q?.read() ?? null;
    const preworked = queued?.worked[0] ?? null;
    const order = preworked == null ? (queued?.orders[0] ?? null) : null;
    const wanted: string | undefined = preworked?.ticket_id ?? order?.ticket_id;
    let claim: ClaimAnswer;
    const requestId = `run-${randomBytes(8).toString('hex')}`;
    if (this.pastRunDeadline()) return null;
    const checkout = this.freeCheckout();
    const request = { request_id: requestId, ...(wanted ? { ticket_id: wanted } : legs ? { legs } : {}) };
    if (this.state.installed) this.state.set({ claiming: { request, checkout, start_before: this.o.bounds?.until } });
    this.claimsOut++;
    try {
      claim = await this.o.api.claim(request);
      if (this.state.installed && wanted && claim.ticket_id !== wanted) throw new Error('baton: claim answered for another ticket');
    } catch (e) {
      if (this.state.installed && e instanceof BatonRefusal && !batonUnreachable(e)) this.state.set({ claiming: null });
      // B-106 (R-BTN-178): a refused claim releases the locks it would have used — the machine's
      // singleton is not held by an idle runner (B-188: nor taken from a claim's running leg).
      if (this.locks && e instanceof BatonRefusal) this.locks.releaseAll((c) => this.lockReservedByOther(c, null));
      // R-BTN-202 (B-248): Baton refused the order's ticket (or the offline result's) — a gate,
      // another holder, a ticket no longer on the board. The order goes; an offline result is
      // not reported, and what its leg pushed stays in git. An unreachable Baton keeps both.
      if (q && (order || preworked) && e instanceof BatonRefusal && e.code !== 'runner-backing-off' && !batonUnreachable(e)) {
        if (preworked) {
          q.takeWorked(preworked.ticket_id);
          this.log(`baton: Baton refused the claim on ${preworked.ticket_id} (${e.message}) — the ${preworked.leg} run offline under ${preworked.by}'s order is not reported; what it pushed stays in git (R-BTN-202)`);
        } else {
          q.dropOrder(order!.ticket_id);
          this.log(`baton: Baton refused the claim on ordered ${order!.ticket_id} (${e.message}) — the order is dropped (R-BTN-202)`);
        }
        return null;
      }
      if (e instanceof BatonRefusal && e.code === 'unauthenticated') {
        // B-93: only the registration's own missing-secret refusal is quiet. A replaced
        // secret or replayed nonce still names itself, now on the single claim request.
        const stray = registering && /no runner holds this secret/.test(e.message);
        if (!stray) this.log(`baton: no claim (${e.message})`);
        return null;
      }
      if (e instanceof BatonRefusal && e.code === 'not-eligible' && /already held|runner-holds/.test(e.message)) {
        // The runner still holds a claim Baton knows and this runner does not (its state was
        // lost with the container): the heartbeat's claim view named it, so end it loudly
        // rather than idling on the refusal forever.
        const held = this.slots.size === 0 ? this.state.get().claim : null;
        this.log(`baton: the claim was refused — this runner still holds ${held ? `claim ${held.id}` : 'a claim'} (${e.message})`);
        if (held) {
          this.state.set({ claim: null });
          await this.sidecar.endQuietly(held.id, { end_reason: 'released:lease-lost', next: null });
        }
        return null;
      }
      // R-BTN-4 (B-188): `max-claims` among them — the runner is at its bound for now.
      // B-244: the idle reason, said once on entry and again only when it changes.
      if (e instanceof BatonRefusal && (e.code === 'not-eligible' || e.code === 'no-eligible-ticket' || e.code === 'runner-backing-off' || (e.code === 'stale-skills' && e.detail != null))) {
        if (!this.slots.size) {
          const line = maskLegOutput(`baton: idle — ${e.code}: ${idleReason(e)}`, []);
          if (line !== this.idle?.line) {
            this.log(line);
            this.idle = { since: this.idle?.since ?? this.now(), line };
          }
        }
        return null;
      }
      throw e;
    } finally {
      this.claimsOut--;
    }
    this.epoch++;
    const ticket = claim.ticket_id;
    const claimId = claim.claim_id;
    if (this.idle) {
      this.log(`baton: idle for ${ageWords(this.now() - this.idle.since)}, ended by claim ${claimId}`);
      this.idle = null;
    }
    // R-BTN-4 (B-188): the claim's slot is held from here — before any await, so no beat can
    // read a claim Baton granted as one this runner does not hold.
    const slot = this.makeRun(checkout);
    slot.claimId = claimId;
    slot.ticket = ticket;
    slot.nonce = String(claim.nonce ?? '');
    slot.requestId = requestId;
    if (this.state.installed) {
      slot.claimAnswer = claim;
      slot.place.dispatch_bounds = this.o.bounds ? { ...this.o.bounds, legs: this.o.bounds.legs?.slice() } : null;
    }
    this.slots.add(slot);
    this.writeClaims(this.state.installed ? { claiming: null } : undefined);
    if (q) {
      // R-BTN-202 (B-248): whether this repository requires owner-signed control, as the last
      // claim answer said — what decides whether an order may run offline.
      q.setControlRequired(claim.control?.required === true);
      if (legs || filling) slot.preworked = q.read().worked.find((worked) => worked.ticket_id === ticket) ?? null;
      else if (preworked && ticket === preworked.ticket_id) slot.preworked = preworked;
      if (order && ticket === order.ticket_id) {
        q.dropOrder(ticket);
        this.log(`baton: claimed ${ticket} under ${order.by}'s order (R-BTN-202)`);
      }
    }
    // R-BTN-194: report the sync's advisory mark, not a verification of the signed text; beside
    // it, who pushed the ticket's last change and the landing account's label (B-126, B-417).
    const brief = claim.brief as { signed?: boolean; commit?: string } | undefined;
    const wrote = claim.last_written_by;
    const label = provenanceLabel(wrote);
    this.log(`baton: claimed ${ticket} at ${claim.station}, queued leg ${claim.legs?.[0]}${this.verbose ? ` (claim ${claimId}, nonce ${claim.nonce})` : ''}`
      + (brief ? ` — advisory brief mark: ${brief.signed ? 'signed' : 'unsigned'} at ${String(brief.commit).slice(0, 8)} (not independently verified)` : '')
      + (wrote?.pusher ? ` — ticket last written by ${wrote.pusher}${wrote.commit ? ` at ${String(wrote.commit).slice(0, 8)}` : ''}` : '')
      + (label ? ` — ${label}. ${PROVENANCE_LIMIT}` : ''));
    return { claim, slot };
  }

  /** R-BTN-202 (B-248): Baton is unreachable — run the first order queued on this host that can
   *  run offline, its leg started without a claim. Returns whether a leg ran. An order runs
   *  offline only at concurrency 1, in the home checkout, on a one-course runner,
   *  where the last claim answer said the repository requires no owner-signed control (B-127:
   *  only Baton's record names the signed commits), and when its leg is known — the order's
   *  `@leg` — and leaves exactly one station.
   *  Nothing tells this runner whether another runner works the same leg meanwhile; it says so
   *  and runs. A finished leg is closed (its evidence in git) and its result kept in the queue,
   *  reported through an ordinary claim when Baton answers again; nothing else is decided here. */
  private async runOffline(why: string): Promise<boolean> {
    const q = this.o.queue;
    // A failed startup beat can leave the prior process's checkout in use by a session
    // we haven't reattached to or retired yet. Don't use the home until recovery settles it.
    if (!q || this.placement.paused || this.persisted.length || this.slots.size || this.claimsOut || this.offlineSlot) return false;
    const d = q.read();
    const wait = (ticket: string, reason: string) => {
      if (this.saidOffline.get(ticket) === reason) return;
      this.saidOffline.set(ticket, reason);
      this.log(`baton: the order for ${ticket} waits for Baton — ${reason} (R-BTN-202)`);
    };
    for (const order of d.orders) {
      if (this.concurrency !== 1) { wait(order.ticket_id, 'an order runs offline only at concurrency 1'); continue; }
      if (d.control_required !== false) {
        wait(order.ticket_id, d.control_required ? 'the repository requires owner-signed control (B-127), whose signed commits only Baton\'s record names' : 'no claim answer has yet said whether the repository requires owner-signed control (B-127)');
        continue;
      }
      if (this.o.courses.length !== 1) { wait(order.ticket_id, `this runner serves ${this.o.courses.length} courses, and without Baton it cannot tell which one the ticket is on`); continue; }
      const leg = order.leg;
      if (this.pastRunDeadline()) return false;
      if (leg && this.o.bounds?.legs && !this.o.bounds.legs.includes(leg)) continue;
      if (leg == null) { wait(order.ticket_id, `it names no leg — queue it as ${order.ticket_id}@<leg> to run it without Baton`); continue; }
      let sha: string;
      let course: CourseLoad;
      try {
        sha = readHead(this.o.home);
        const selected = courseOf(this.o.home, this.o.courseCommit ?? sha, this.o.courses[0].course);
        course = await loadCourse(this.o.home, sha, selected, sha, undefined, this.o.courseCommit);
        if (course.warning) this.log(course.warning);
      } catch (e) {
        wait(order.ticket_id, `the home's course would not load (${msg(e)})`);
        continue;
      }
      const def = course.graph.legs.get(leg);
      const at = def?.from.length === 1 ? def.from[0] : null;
      if (def == null || at == null) {
        dropCourse(course.scratch);
        wait(order.ticket_id, def == null ? `${leg} is not a leg of course ${course.course}` : `${leg} leaves ${def.from.join(' or ')}, and without Baton the runner cannot tell where the ticket rests`);
        continue;
      }
      if (Object.keys(def.inputs ?? {}).length || def.outputs || def.to.some((station) => course.graph.entry.has(station))) {
        dropCourse(course.scratch);
        wait(order.ticket_id, `${leg} needs Baton for its contract or station entry (R-BTN-82)`);
        continue;
      }
      const unsupported = unsupportedScript(course.scripts.get(leg), 'offline');
      if (unsupported != null) {
        dropCourse(course.scratch);
        wait(order.ticket_id, `${leg} requires unsupported protocol entry ${JSON.stringify(unsupported)}`);
        continue;
      }
      if (this.concurrency !== 1 || this.stopped || this.draining || this.placement.paused) {
        dropCourse(course.scratch);
        return false;
      }
      this.saidOffline.delete(order.ticket_id);
      const slot = this.makeRun(this.o.home);
      slot.offline = true;
      slot.ticket = order.ticket_id;
      this.offlineSlot = slot;
      try {
        await slot.runOfflineLeg(q, order, leg, at, sha, course, why);
      } finally {
        this.releaseLegLocks(slot);
        this.offlineSlot = null;
      }
      return true;
    }
    return false;
  }
  /** B-188: a fresh slot — in the home checkout at one claim, else in a free clone of its own. */
  private freeCheckout(): string {
    // Running and resumed checkouts are reservations regardless of the current setting or
    // where the old process kept its clones. Keep a reservation through claim cleanup.
    const busy = new Set([...this.slots].map((slot) => checkoutIdentity(slot.checkout)));
    for (const p of this.persisted) if (p.checkout) busy.add(checkoutIdentity(p.checkout));
    const home = checkoutIdentity(this.o.home);
    if (this.concurrency === 1 && !busy.has(home)) return this.o.home;
    busy.add(home);
    const clones = this.clonesDir();
    for (let n = 1; ; n++) {
      const path = join(clones, String(n));
      if (!busy.has(checkoutIdentity(path))) return path;
    }
  }

  /** B-188: where the clones live — `clonesDir`, else beside the state file, keyed by the home. */
  private clonesDir(): string {
    return this.o.clonesDir ?? join(dirname(this.o.stateFile), 'clones', createHash('sha1').update(resolve(this.o.home)).digest('hex').slice(0, 12));
  }

  /** B-188: one claim's whole run, bound to its slot — the slot is let go, its clone freed and
   *  the state file's claims rewritten when it ends, whatever ended it. */
  private async runInSlot(claim: ClaimAnswer, slot: ClaimRun, resume?: Resume): Promise<ClaimOutcome> {
    if (resume) slot.placedLeg = true;
    try {
      const outcome = await slot.runClaim(claim, resume);
      this.placement.claimEnded(slot.hostCheck);
      return outcome;
    } catch (e) {
      if (slot.place.operation && !this.state.failed && !this.state.keptEnd(claim.claim_id)) {
        // A transport failure can leave an advance in flight even without a process crash.
        this.settledPersisted = false;
        this.recoveryViewDirty = true;
        this.persisted.push({ ...slot.place, id: claim.claim_id, nonce: claim.nonce, ticket_id: claim.ticket_id,
          request_id: slot.requestId, checkout: slot.checkout, claim_answer: slot.claimAnswer });
        this.log(`baton: claim ${claim.claim_id} is parked after an interrupted ${slot.place.operation.kind}`);
      }
      throw e;
    } finally {
      slot.ended = true;
      this.slots.delete(slot);
      for (const [c, owner] of this.lockOwners) {
        if (owner !== slot) continue;
        this.locks?.release(c);
        this.lockOwners.delete(c);
      }
      this.writeClaims();
      this.roomMade = true;
    }
  }

  /** Ownership survives `ended`: an acknowledgement can still be in flight (S-BTN-21). */
  private lockReservedByOther(capability: string, except: ClaimRun | null): boolean {
    const owner = this.lockOwners.get(capability);
    return owner != null && owner !== except;
  }

  /** R-BTN-72 (B-188): recover startup claims before the first new claim, then continue
   *  checking parked claims for omission, release and lease loss. A claim written before
   *  B-188 (`claim` alone), or any when the lease had already
   *  lapsed, is an orphan, ended `released:lease-lost` as before. Within the lease, a claim Baton
   *  still lists is reattached when the executor can reach its leg's session — the persisted
   *  secret was resumed, never re-keyed — and its leg carries on; one it cannot reach is ended
   *  `released:cannot-finish:transient`. A kept session whose claim ended is only cleaned up. */
  private settledPersisted = false;
  private recoveryViewDirty = false;
  private readonly parked = new Set<number>();
  private async settlePersisted(once: boolean): Promise<void> {
    if (this.recoveryViewDirty) {
      this.recoveryViewDirty = false;
      let refreshed = false;
      try { refreshed = await this.sidecar.refreshClaimView(); }
      finally { this.recoveryViewDirty ||= !refreshed; }
      if (this.recoveryViewDirty) return;
    }
    const first = !this.settledPersisted;
    if (!first && !this.persisted.length) return;
    if (this.state.installed && this.startedInLease && !this.sidecar.hasClaimView) return;
    this.settledPersisted = true;
    const saved = this.state.get();
    const stops = new Map<unknown, { handle: Record<string, unknown>; attached?: Handle }>(
      (first ? saved.kept_sessions_to_stop ?? [] : []).map(({ handle }) => [handle.session_id, { handle }]));
    const scheduleStop = (p: PersistedClaim, attached?: Handle) => {
      if (!p.handle) return;
      this.state.rememberKeptStop(p.id, p.handle);
      stops.set(p.handle.session_id, { handle: p.handle, attached });
    };
    // Drop a matching claim record before forgetting the cleanup marker, so a crash
    // cannot turn the marker back into a resumable session.
    const stopped = new Set<unknown>();
    for (const p of [...this.persisted]) {
      const drop = () => {
        this.parked.delete(p.id);
        this.persisted = this.persisted.filter((x) => x.id !== p.id);
        this.writeClaims();
      };
      if (p.operation?.kind === 'start' && !p.handle) {
        const handle = await allocatedHandle(p, this.o.readExecutorReceipt);
        if (handle) {
          p.handle = handle;
          this.writeClaims();
        }
      }
      const cleanupOnly = (saved.kept_sessions_to_stop ?? []).some((s) => s.claim_id === p.id && s.handle.session_id === p.handle?.session_id);
      const listed = this.sidecar.claimListed(p.id);
      const withinLease = () => this.startedInLease && !this.sidecar.leaseLost && !leaseLostFrom(this.state.get(), this.now());
      const release = this.sidecar.recoveryRelease(p);
      if (p.handle && !cleanupOnly && (p.kept || this.state.installed) && (!withinLease() || listed === false || release)) {
        scheduleStop(p);
      }
      if (listed === false && this.state.installed) {
        drop();
        continue;
      }
      if (this.legacy.has(p.id) || !withinLease()) {
        this.log(`baton: ending the orphaned claim ${p.id} on ${p.ticket_id} before claiming`);
        if (!this.state.installed || !saved.kept_claim_ends?.[p.id]) {
          await this.sidecar.endQuietly(p.id, { end_reason: 'released:lease-lost', next: null });
        }
        drop();
        continue;
      }
      if (release && !saved.kept_claim_ends?.[p.id]) {
        await this.sidecar.endQuietly(p.id, { end_reason: `released:${release}`, next: null });
        drop();
        continue;
      }
      if (listed === false) {
        this.log(`baton: claim ${p.id} on ${p.ticket_id}, held before this restart, is no longer Baton's to give back — let go`);
        drop();
        continue;
      }
      if (saved.kept_claim_ends?.[p.id]) {
        // The private end record survives dropping the claim and any further restart.
        drop();
        continue;
      }
      if (this.parked.has(p.id)) continue;
      const view = this.sidecar.receiptView(p);
      if (view && (p.operation?.kind === 'advance' || p.raises)) {
        try { await recoverReports(p, view, this.o.api); }
        catch {
          this.log(`baton: claim ${p.id} awaits confirmation of its original report`);
          continue;
        }
        this.writeClaims();
      }
      const verifiedKept = p.kept?.advance_at != null;
      if (verifiedKept && !this.sidecar.matchesRecoveryRun(p)) {
        if (!cleanupOnly) scheduleStop(p);
        this.parked.add(p.id);
        this.log(`baton: claim ${p.id} is parked after its kept successor could not be verified`);
        continue;
      }
      const settlement = p.operation && this.sidecar.matchesRecoveryRun(p) ? await recoverSettlement(p, this.o.readExecutorReceipt) : undefined;
      const completion = settlement?.completion;
      const connected = !completion && !cleanupOnly && p.operation?.kind === 'exec' && this.sidecar.matchesRecoveryRun(p)
        && await this.o.reconnect?.(p);
      if (p.operation && !completion && !connected) {
        if (!cleanupOnly) scheduleStop(p);
        this.parked.add(p.id);
        this.log(`baton: claim ${p.id} is parked at ${p.operation.kind}; no recoverable completion`);
        continue;
      }
      const reattached = completion && (!p.handle || cleanupOnly) && p.leg && p.at && p.ctx && p.claim_answer
        && p.claim_answer.claim_id === p.id && p.claim_answer.nonce === p.nonce && p.claim_answer.ticket_id === p.ticket_id
        ? { handle: null, claim: p.claim_answer, lifecycle: undefined }
        : cleanupOnly ? { why: 'the session was already being retired' } : await this.reattach(p);
      if ('handle' in reattached) {
        if (this.state.installed && (!withinLease() || this.sidecar.claimListed(p.id) !== true || this.sidecar.recoveryRelease(p)
          || ((p.operation || verifiedKept) && !this.sidecar.matchesRecoveryRun(p)))) {
          if (p.handle) {
            scheduleStop(p, reattached.handle ?? undefined);
          }
          await this.sidecar.endQuietly(p.id, { end_reason: `released:${this.sidecar.recoveryRelease(p) ?? 'lease-lost'}`, next: null });
          drop();
          continue;
        }
        const bounds = p.dispatch_bounds === undefined ? this.o.bounds : p.dispatch_bounds ?? undefined;
        const pin = p.ctx?.course_sha;
        const retained = typeof pin === 'string' && /^[a-f0-9]{40}$/.test(pin) && this.o.retainedCourses?.includes(pin);
        const slot = this.makeRun(p.checkout ?? this.o.home, { bounds, ...(retained ? { courseCommit: pin } : {}) });
        slot.claimId = p.id;
        slot.ticket = p.ticket_id;
        slot.nonce = p.nonce;
        slot.requestId = p.request_id;
        slot.claimAnswer = p.claim_answer;
        slot.verifiedTicketText = p.verified_ticket_text;
        slot.place = { run_id: p.run_id, seq: p.seq, leg: p.leg, at: p.at, handle: reattached.handle ? p.handle : null,
          ctx: p.ctx, review_ticket_dir: p.review_ticket_dir, kept: p.kept, leg_started_at: p.leg_started_at,
          operation: settlement?.operation ?? p.operation, hook_results: settlement?.hooks ?? p.hook_results,
          exec_result: completion && p.run_id ? { run_id: p.run_id, ...completion } : p.exec_result,
          channel_result: p.channel_result, dispatch_bounds: p.dispatch_bounds, arrival: p.arrival, raises: p.raises };
        this.epoch++;
        this.slots.add(slot);
        this.persisted = this.persisted.filter((x) => x.id !== p.id);
        this.writeClaims();
        this.log(`baton: reattached to claim ${p.id} on ${p.ticket_id}'s ${p.leg} after the restart — it carries on (R-BTN-72)`);
        const task = this.track(this.runInSlot(reattached.claim, slot, {
          leg: p.leg!, at: p.at!, runId: p.run_id ?? null, seq: p.seq ?? null, ctx: p.ctx!, handle: reattached.handle, startedAt: p.leg_started_at,
          reviewTicketDir: p.review_ticket_dir,
          kept: p.kept, lifecycle: reattached.lifecycle, completion, hooks: settlement?.hooks,
        }));
        if (once) this.resumed.push(task);
        continue;
      }
      if (p.operation) {
        if (!cleanupOnly) scheduleStop(p);
        this.parked.add(p.id);
        this.log(`baton: claim ${p.id} is parked after executor reattachment could not be verified`);
        continue;
      }
      const session = this.state.installed ? '' : ` ${String(p.handle?.session_id ?? '?')}`;
      const reason = this.state.installed ? '' : ` (${reattached.why})`;
      this.log(`baton: claim ${p.id} on ${p.ticket_id} was held before this restart and its leg session${session} cannot be reattached${reason} — ending it released:cannot-finish:transient (R-BTN-72)`);
      if ('cleaned' in reattached) stopped.add(reattached.cleaned);
      await this.sidecar.endQuietly(p.id, { end_reason: 'released:cannot-finish:transient', ...(p.kept ? { reached: p.kept.at, next: p.kept.leg } : { next: null }) });
      drop();
    }
    // An end can outlive both the local claim record and the sandbox if the wire was down.
    for (const [id, body] of Object.entries(saved.kept_claim_ends ?? {})) {
      const claimId = Number(id);
      const listed = this.sidecar.claimListed(claimId);
      const lost = !this.startedInLease || this.sidecar.leaseLost || leaseLostFrom(this.state.get(), this.now());
      const release = this.sidecar.recoveryRelease({ id: claimId, ticket_id: saved.claims?.find((p) => p.id === claimId)?.ticket_id });
      if (this.state.installed && listed !== false && (lost || this.legacy.has(claimId))) {
        // Settle an orphan as lost, not by replaying its old result. Until Baton answers,
        // keep the exact saved body; a failed release is not permission to erase it.
        await this.sidecar.endQuietly(claimId, { end_reason: 'released:lease-lost', next: null });
      } else if (lost || this.legacy.has(claimId) || listed === false) {
        this.state.forgetKeptEnd(claimId);
        this.sidecar.releaseWithdrawal(claimId);
      } else {
        this.log(`baton: resending the saved end of claim ${claimId} (${String(body.end_reason)}) after restart (S-BTN-210)`);
        await this.sidecar.endQuietly(claimId, release ? { end_reason: `released:${release}`, next: null } : body,
          release ? undefined : saved.kept_end_withdrawals?.[claimId]?.capability);
      }
    }
    await Promise.all([...stops.values()].map(async ({ handle, attached }) => {
      if (await this.stopPersistedSession(handle, attached)) stopped.add(handle.session_id);
    }));
    for (const session of stopped) {
      for (const p of this.persisted) if (p.handle?.session_id === session) p.handle = null;
      this.writeClaims();
      this.state.forgetKeptStop(session);
    }
    if (this.state.installed && this.sidecar.hasClaimView && !this.slots.size && !this.persisted.length
      && !this.sidecar.hasPendingEnds && this.sidecar.leaseLost) this.sidecar.clearLeaseLoss();
  }

  private async stopPersistedSession(saved: Record<string, unknown>, attached?: Handle): Promise<boolean> {
    try {
      const reattach = this.executor.reattach;
      if (!attached && !reattach) {
        // Builtin sessions do not survive the runner process.
        if (this.executor.source === 'builtin') return true;
        throw new Error('the executor offers no reattach');
      }
      await awaitKeptStop(async (signal) => {
      const handle = attached ?? await reattach?.call(this.executor, saved);
      // A late lookup must not start a stop after we have moved on.
      signal.throwIfAborted();
      if (handle && handle.session_id !== saved.session_id) throw new Error('the executor answered for another session');
      if (handle) await this.executor.stop(handle, 'restart-cleanup');
      });
      return true;
    } catch (e) {
      this.log(this.state.installed
        ? 'baton: cleanup of a kept session failed — saved for the next restart'
        : `baton: cleanup of kept session ${String(saved.session_id ?? '?')} failed (${msg(e)}) — saved for the next restart`);
      return false;
    }
  }

  /** R-BTN-72 (B-188): reconnect to a persisted claim's running leg — the executor's `reattach`
   *  over the handle its state kept, and the claim's answer again by its `request_id` (the same
   *  claim, G-BTN-2) — or why not. */
  private async reattach(p: PersistedClaim): Promise<{ handle: Handle; claim: ClaimAnswer; lifecycle?: SessionLifecycle } | { why: string; cleaned?: unknown }> {
    const reattach = this.executor.reattach;
    if (typeof reattach !== 'function') return { why: `the ${this.executor.source} executor offers no reattach` };
    if (!p.handle || !p.leg || !p.at || !p.ctx || !p.request_id) return { why: 'no leg session was running' };
    let handle: Handle | null;
    // This allocation was already ready; reattach only resumes observing it.
    const lifecycle = this.executor.api === 2 ? new SessionLifecycle() : undefined;
    lifecycle?.observe({ kind: 'ready', at: this.now() });
    try {
      handle = await reattach.call(this.executor, p.handle, lifecycle?.observe);
    } catch (e) {
      if (p.kept) this.state.rememberKeptStop(p.id, p.handle);
      return { why: `the executor's reattach failed (${msg(e)})` };
    }
    if (handle == null) return { why: 'the executor cannot reach its session' };
    if (p.operation && handle.session_id !== p.handle.session_id) return { why: 'the executor answered for another session' };
    try {
      const claim = p.claim_answer ?? await this.o.api.claim({ request_id: p.request_id });
      if (claim?.claim_id !== p.id || (this.state.installed && (claim.ticket_id !== p.ticket_id || claim.nonce !== p.nonce))) {
        throw new Error('the request answered for another claim');
      }
      return { handle, claim, lifecycle };
    } catch (e) {
      const why = `the claim's answer could not be read again (${msg(e)})`;
      if (p.kept) {
        this.state.rememberKeptStop(p.id, p.handle);
        return await this.stopPersistedSession(p.handle, handle) ? { why, cleaned: p.handle.session_id } : { why };
      } else {
        await this.executor.stop(handle, 'cannot-resume').catch(() => {});
      }
      return { why };
    }
  }
  /** B-106 (R-BTN-178): take every lock the leg requires before the claim's work or the advance
   *  starts, and release those an earlier leg of the claim needed and this one does not — the
   *  lock is held from before the leg starts until the claim ends or leaves the legs requiring
   *  it. False when a lock another process on this machine holds could not be taken: the caller
   *  suspends rather than run the leg, or send the advance (R-BTN-121, R-BTN-71). */
  private async ensureLegLocks(slot: ClaimRun, leg: string, course: CourseLoad): Promise<boolean> {
    const locks = this.locks;
    if (!locks) return true;
    const needed = (course.graph.legs.get(leg)?.requires ?? []).filter((c) => locks.manages(c));
    let ok = true;
    for (const capability of needed) {
      // B-188: one machine's singleton is one leg's, whichever claim runs it — another claim's
      // leg holding it is a lock this claim cannot take.
      if (this.lockReservedByOther(capability, slot)) {
        ok = false;
        continue;
      }
      // Even an already-held flock yields in take(); reserve before that yield.
      this.lockOwners.set(capability, slot);
      if (!(await locks.take(capability))) {
        this.lockOwners.delete(capability);
        ok = false;
      }
    }
    // Released: what this claim's earlier leg needed and this one does not — never a lock
    // another claim's leg holds.
    locks.releaseAll((c) => needed.includes(c) || this.lockReservedByOther(c, slot));
    for (const [c, owner] of [...this.lockOwners]) if (owner === slot && !needed.includes(c)) this.lockOwners.delete(c);
    if (!ok) {
      this.log(`baton: ${leg} requires a lock another process on this machine holds — the claim suspends rather than run it (R-BTN-178)`);
      return false;
    }
    // A take the last answered beat did not declare is followed by a beat before the caller
    // goes on: rule 4 re-checks the advance against the server's record of the declaration, so
    // a lock re-taken mid-claim (an unlocked leg between two locked ones released it) must be
    // declared again before the advance that needs it is sent, or the server refuses
    // `missing-capability` a machine that holds the thing cannot be refused (review round 1,
    // finding 2). At most two beats: the first may join the timer's in-flight one, which built
    // its declaration before the take (round 2, finding 2) — the second is fresh. A capability
    // the runner's own list never names cannot be declared at all, so it asks for no beat
    // (round 2, finding 4).
    await this.sidecar.declareLocks(needed);
    return true;
  }

  private makeRun(checkout: string, recovered?: { bounds?: DispatchBounds; courseCommit?: string }): ClaimRun {
    return new ClaimRun(checkout, { ...this.o, ...recovered, homeScope: this.homeScope(), now: this.now, verbose: this.verbose, log: this.log },
      this.state, this.executor, this.sidecar, {
        homeAdvanced: () => this.refreshCourses(),
        placementFailed: (kind) => {
          this.placement.unavailable('the executor could not place a sandbox on its host', kind);
          this.roomMade = true;
        },
        sessionReady: (ticket) => this.placement.sessionReady(ticket),
        lifecycleFailed: (key, ticket, cause, check) => {
          const charged = this.placement.lifecycleFailed(key, ticket, cause, check);
          if (!charged) this.roomMade = true;
          return charged;
        },
        legSucceeded: (key) => this.placement.legSucceeded(key),
        legPlaced: () => { if (this.executor.source !== 'builtin') this.roomMade = true; },
        ensureLegLocks: (run, leg, course) => this.ensureLegLocks(run, leg, course),
        savePlace: (run) => { if (this.slots.has(run)) this.writeClaims(); },
        retire: (run) => {
          this.writeClaims();
          this.releaseLegLocks(run);
          if (!this.persisted.length && ![...this.slots].some((x) => !x.ended)) this.sidecar.clearLeaseLoss();
        },
        isStopping: () => this.stopped,
        isDraining: () => this.draining,
        stopWaiting: this.stopClaiming.signal,
      });
  }

  private releaseLegLocks(run: ClaimRun): void {
    this.locks?.releaseAll((c) => this.lockReservedByOther(c, run));
    for (const [c, owner] of this.lockOwners) if (owner === run) this.lockOwners.delete(c);
  }
}
