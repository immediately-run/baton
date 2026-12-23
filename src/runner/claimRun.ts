// One claim's checkout, executor session, verification and course progression.
import { unsupportedScript } from './protocolStamp.mjs';
import { git } from '../defaults/git.mjs';
import { forgeFileSecrets } from '../defaults/forges/connection.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifySignedCommit, nodeKeygen } from '../shared/commitSign.mjs';
import { CONTROL_GROUPS, controlGroupsOf, groupUnchangedAt } from '../defaults/signed-control';
import { checkRaise, dispositionOf, errorClassOf, raiseRestarts, SEVERITIES, type ConditionDeclaration } from '../core/conditionTypes';
import type { ScopeAction } from '../core/scope';
import { BatonRefusal, batonUnreachable, withoutRunnerCredentials } from './api';
import { outsideScope, pushesBetween, readRefState, type RefState } from './audit';
import { CourseSourceUnavailable } from '../defaults/cli';
import { sourceContext, advanceHome, claimScratch, courseOf, courseSourceAt, dropCourse, ensureSha, extractTicketSource, isInferenceNeed, loadCourse, prepareClone, readHead, snapshotOnDefault, type CourseLoad } from './home';
import { LEG_PROCESS, authStatus, builtinSessionRoutes, isHostForgeVariable, type Brief, type ExecOptions, type Executor, type Handle, type Running, type SessionKind } from './executor';
import { awaitKeptStop, SessionLifecycle, startObserved } from './lifecycle';
import { HOST_CHECK_END, HOST_PLACEMENT_END, isPlacementFailure, type HostCheck } from './placement';
import { LegChannel, channelPath, type ChannelAnswer, type ChannelRequest } from './channel';
import { LEG_MASK_ENV, MIN_SECRET_BYTES, createLegMasker, failureDetail, maskLegOutput, maskedOutputsJson, namesASecret, refusalDetail, secretValues } from './mask';
import { END_DETAIL_MAX, isFreeText } from '../core/text';
import { checkEnd, isProtocolEntry, type CapabilityWithdrawal, type Output, type ScopeReport } from '../core/validate';
import { checkedOutputs, checkMoveOutputs, decide, refusalKind, runNumber, settleRefusedEnd, shortWaitSpent, waitState } from './protocol';
import { leaves, passesOf } from '../core/graph';
import { leaseLostFrom, type PersistedClaim, type RecoveryOperation, type StateFile } from './state';
import { boundedResult } from './operationRecovery';
import { DEFAULT_BRANCH_PATTERN } from '../defaults/course-pr';
import { bareTicketId } from '../defaults/ticket-state';
import { digestOfRead, MARKDOWN_SOURCE } from '../defaults/ticket-versions';
import type { LocalOrder, LocalQueue, WorkedLeg } from './queue';
import type { RunnerOptions } from './runner';
import { timeoutEnd, type Sidecar } from './sidecar';
import { msg } from './log';
import type { AdvanceAnswer, ClaimAnswer, NextLegs } from '../shared/runner-wire';
import { capabilitiesOf } from '../shared/vocabulary.mjs';

export type { NextLegs } from '../shared/runner-wire';
import { checkLegOutputs, readLegInputs } from './contracts';
import type { ResolvedInput } from '../core/contracts';
import type { PointerReach } from '../core/contractPointers';
import { checkJoinTarget } from '../core/legJoin';

const NO_REACH: PointerReach = { git: [], web: [], buckets: [] };

/** B-234 (R-BTN-195, R-BTN-145): the default grace a released leg gets to take its safe point
 * and exit by itself before its still-running session is treated as joinable-and-stuck — the
 * stop ladder's own bound. */
export const SIGNAL_GRACE_MS = 30_000;
/** R-BTN-72 (B-188): a reattached leg — where it stands, and the live handle of its session. */
export interface Resume {
  leg: string;
  at: string;
  runId: string | null;
  seq: number | null;
  ctx: Record<string, unknown>;
  handle: Handle | null;
  startedAt?: number;
  reviewTicketDir?: string;
  kept?: PersistedClaim['kept'];
  lifecycle?: SessionLifecycle;
  completion?: { result: unknown };
  hooks?: PersistedClaim['hook_results'];
}

/** The leg call in flight: its executor call, through which an abort line or a kill reaches it. */
interface LegChild {
  running: Running;
}

/** B-459 (R-BTN-113): the Spotter target a session's handle names, in the shape Baton takes
 *  (`{mux, aud}`), or null — a malformed one is not reported, as Baton would drop it. */
const sessionJoinOf = (handle: Handle) => checkJoinTarget(handle.join);

/** The outcome a wrapper call printed on its last stdout line (R-BTN-133). */
type WrapperOutcome = { ok: boolean; result?: unknown; error?: string; errorType?: unknown; aborted?: string | null };
function wrapperOutcome(stdout: string): WrapperOutcome | null {
  const last = stdout.trimEnd().split('\n').at(-1) ?? '';
  try {
    const out = JSON.parse(last) as { ok?: unknown };
    return out && typeof out === 'object' && typeof out.ok === 'boolean' ? out as { ok: boolean } : null;
  } catch {
    return null;
  }
}

/** How a leg ended for the runner's own accounting; the claim's end is `end_reason`. */
export interface ClaimOutcome {
  ticket: string;
  end_reason: string;
  reached: string | null;
  handoff: string | null;
}
/** Why the sidecar asked the running leg to stop (§6.13's three signal reasons). `reason` is the
 * claim-level end it becomes; a regression names its station only when the leg settles, so it
 * carries none and the runner builds `suspended:<the leg's from>` then. */
interface PendingAbort {
  signal: 'release' | 'course-changed';
  reason?: string;
  error?: { type: string; message: string };
  withdrawal?: CapabilityWithdrawal;
}

/** The claim the loop is running, as the beat and a death line read it. */
interface Inflight {
  claimId: number;
  ticket: string;
  course: CourseLoad;
  requirements?: string[];
  /** B-94: the leg this claim is running, so a death leaves a line naming it. */
  leg: string | null;
  /** B-108: when that leg started — the beat's liveness line reads its duration. */
  legAt: number;
  child: LegChild | null;
  reattached?: boolean;
  /** Resolved by the next tick's view of the snapshot's next legs (the short-wait re-read). */
  waiters: ((next: NextLegs | null) => void)[];
}

interface PreparedClaim {
  course: CourseLoad;
  scratch: string;
  signedControl: Record<string, string>;
  ticketFile: string | null;
  read: { version: string; read_digest: string } | null;
}

interface LegProgress {
  reach: PointerReach;
  resolvedInputs: ResolvedInput[];
  at: string;
  legName: string;
  nextLegs: NextLegs;
  starts: number;
  gitPath: { leg: string; reached: string; evidence?: string }[];
  /** B-335 (R-BTN-63): the run's number as Baton's advance reply named it — the count its
   *  `max_runs` check reads; null from a server that does not send it. */
  run: number | null;
  runId: string | null;
  handoffUrl: string | null;
  resume: Record<string, any> | null;
  advice: unknown;
  session: string | null;
  resuming?: Resume;
  ranScript: string | null;
  ranCtx: Record<string, unknown> | null;
}

type LegOutcome = { kind: 'contract-input'; detail: string | null } | { kind: 'ok'; result: unknown } | { kind: 'crashed'; error: string; errorType?: unknown } | { kind: 'missing' } | { kind: 'lease-lost' } | { kind: 'past-deadline' } | { kind: 'session-failure'; end: SessionEnd } | { kind: 'host-placement' } | { kind: 'host-check'; check: HostCheck };

type SessionEnd = { end_reason: string; detail?: string };

type TicketVersionCheck = { why: string | null; read: { version: string; read_digest: string } | null; ticket?: unknown }
  | { startFailed: typeof HOST_PLACEMENT_END; why: null }
  | { hostCheck: HostCheck; why: null }
  | { sessionEnd: SessionEnd; why: null };

type ProbeBrief = Pick<Brief, 'snapshot_sha' | 'needs' | 'passes'>;
type ObservedSession = { lifecycle: SessionLifecycle; brief: ProbeBrief };
type CloseResult = string | null | undefined | ObservedSession;

interface LegExecution {
  outcome: LegOutcome;
  pre: WorkedLeg | null;
  ctx: Record<string, unknown>;
  script: string | null;
  run: number;
}

type ClaimOptions = Pick<RunnerOptions, 'api' | 'home' | 'repository' | 'courses' | 'fetch' | 'courseCommit' | 'followCourseBranch' |
  'stateFile' | 'bounds' | 'queue' | 'agentCommand' | 'agentActivity' | 'maskEnv' | 'credentialSecrets' | 'signalGraceMs' | 'auditRefs' | 'readExecutorReceipt'> & Partial<Pick<RunnerOptions, 'hostname'>> & {
  beatEvery: number;
  homeScope: readonly string[];
  verbose: boolean;
  now: () => number;
  log: (line: string) => void;
};

/** Process-wide resources which a claim cannot allocate or release on its own. */
interface ClaimHost {
  ensureLegLocks(run: ClaimRun, leg: string, course: CourseLoad): Promise<boolean>;
  savePlace(run: ClaimRun): void;
  retire(run: ClaimRun): void;
  isStopping(): boolean;
  isDraining(): boolean;
  stopWaiting?: AbortSignal;
  homeAdvanced?(): void | Promise<void>;
  placementFailed?(kind: SessionKind): void;
  legPlaced?(): void;
  sessionReady?(ticket: string): void;
  lifecycleFailed?(key: string, ticket: string, cause: string, check?: HostCheck): boolean;
  legSucceeded?(key: string): void;
}

/** R-BTN-4: a fresh run owns all of its mutable claim state, including when reattached. */
export class ClaimRun {
  hostCheck?: HostCheck;

  private sessionCheck(kind: SessionKind, error: unknown, brief: ProbeBrief, phase: 'start' | 'wrapper' | 'authentication' | 'lifecycle' = 'start'): HostCheck {
    const status = authStatus(error);
    const authenticating = phase === 'authentication' || (phase === 'start' && status != null);
    const authHealth = this.executor.authenticationHealth;
    return {
      key: JSON.stringify([phase, kind, authenticating, brief.needs ?? [], phase === 'authentication' ? null : brief.passes ?? 1]),
      cause: authenticating
        ? `executor authentication refused (${status}) for ${kind}${authHealth ? '' : '; executor has no authenticationHealth probe'}`
        : phase === 'wrapper' ? 'the leg wrapper could not start' : `the executor could not start a ${kind} session`,
      probe: async (signal, session) => {
        signal.throwIfAborted();
        // An unclaimed session may never make the authenticated request, even at start.
        if (authenticating) return authHealth?.call(this.executor, brief.needs ?? [], signal) ?? false;
        const scratch = claimScratch();
        return session({
          kind, session_id: `${kind}-probe-${randomBytes(6).toString('hex')}`, checkout: phase === 'lifecycle' ? this.o.home : this.checkout,
          ...brief, ...(phase === 'lifecycle' ? { snapshot_sha: readHead(this.o.home) } : {}),
          wrapper: LEG_PROCESS, paths: [scratch], env: {}, scope: [...this.o.homeScope],
        }, async (handle) => phase !== 'wrapper' || this.wrapperHealthy(handle, signal),
        () => rmSync(scratch, { recursive: true, force: true }));
      },
    };
  }

  private lifecycleKey(ticket: string, leg: string): string { return JSON.stringify([ticket, leg]); }

  private lifecycleEnd(lifecycle: SessionLifecycle, kind: SessionKind, brief: ProbeBrief, ticket: string, leg: string): SessionEnd {
    const failure = lifecycle.failure();
    if (!failure) return { end_reason: 'released:cannot-finish:transient', detail: `the ${kind} session failed after ready` };
    const detail = refusalDetail(failure.detail, this.legSecrets);
    const cause = `the ${kind} session failed at ${detail}`;
    const check = failure.reason === HOST_PLACEMENT_END && this.executor.placementHealth
      ? undefined : { ...this.sessionCheck(kind, null, brief, 'lifecycle'), cause };
    const charged = !this.offline && !this.claimLost() && !this.abortSignal() &&
      this.host.lifecycleFailed?.(this.lifecycleKey(ticket, leg), ticket, cause, check);
    return { end_reason: charged ? 'released:cannot-finish:transient' : failure.reason, ...(detail ? { detail } : {}) };
  }

  private async wrapperHealthy(handle: Handle, signal?: AbortSignal): Promise<boolean> {
    try {
      const call = this.wrapperCall(handle, 'health', '', [], 10);
      const kill = () => call.kill();
      signal?.addEventListener('abort', kill, { once: true });
      try {
        const exit = await call.result;
        const out = wrapperOutcome(exit.stdout);
        return exit.status === 0 && out?.ok === true && out.result === 'wrapper-ready';
      } finally { signal?.removeEventListener('abort', kill); }
    } catch { return false; }
  }

  private sourceCheck(claim: ClaimAnswer): TicketVersionCheck {
    return { why: null, hostCheck: {
      key: 'ticket-source',
      cause: 'the ticket source check could not run',
      probe: async (signal, session) => {
        // The next claim will use the posted head, not necessarily the failed claim's blob
        // or the tip of a branch that has not synced yet. Never move a live checkout to it.
        const sha = await this.o.api.boardSnapshot(this.o.repository);
        signal.throwIfAborted();
        if (!sha || !await snapshotOnDefault(this.o.home, this.o.repository, sha, claim.default_branch)) return false;
        const scratch = claimScratch();
        const checkout = join(scratch, 'checkout');
        const dispose = () => rmSync(scratch, { recursive: true, force: true });
        let ownedBySession = false;
        try {
          const file = extractTicketSource(this.o.home, sha, scratch);
          await prepareClone(this.o.home, checkout, sha, claim.default_branch ?? null);
          if (file == null) {
            await this.readMarkdownVersion(claim, claim.version ?? '', checkout);
            return true;
          }
          ownedBySession = true;
          return await session({
            kind: 'source', session_id: `source-probe-${randomBytes(6).toString('hex')}`, checkout,
            snapshot_sha: sha, wrapper: LEG_PROCESS, paths: [scratch], env: this.baseEnv(), scope: [...this.o.homeScope],
          }, async (handle) => {
            await this.readBySource(handle, file, claim, claim.version ?? '', checkout, signal);
            return true;
          }, dispose);
        } finally { if (!ownedBySession) dispose(); }
      },
    } };
  }
  claimId: number | null = null;
  ticket = '';
  nonce = '';
  /** The claim's `request_id` — a claim retried by it answers the same claim (reattach). */
  requestId: string | undefined;
  inflight: Inflight | null = null;
  /** B-108: the time of the last line drained from the leg child's stderr (—verbose, where the
   *  stub mirrors the agent's streams): a live signal the beat's liveness line counts. */
  legLineAt: number | null = null;
  pendingAbort: PendingAbort | null = null;
  closedDone = false;
  /** B-134: the actions the finished leg's audit found outside the claim's ticket scope —
   *  reported on the advance or end that finishes it, like the taken, and cleared when it is. */
  pendingScope: ScopeAction[] | null = null;
  /** B-134: the out-of-scope actions beyond the report's sixteen, counted here because the
   *  runner keeps the last sixteen — the report carries the count (`dropped`) so the earliest
   *  actions leave a number, not silence. */
  scopeOverflow = 0;
  /** B-134: the claim's scope — the claim answer's `scope` — against which each leg's pushes
   *  are audited at its end; null when the answer carried none (a Baton before B-134) or before
   *  the claim's course loaded. */
  auditScope: string[] | null = null;
  /** B-134: the refs the audit's window starts from, read before the claim's first leg runs and
   *  moved to the last read at each audit — of this claim's own checkout (B-188). */
  auditWindow: RefState | null = null;
  /** B-234 (R-BTN-106, R-BTN-195): the running leg's channel — one socket per leg run, served
   *  while the run's session is live, its address handed to the session as BATON_SOCKET. */
  legChannel: LegChannel | null = null;
  /** B-234 (R-BTN-113): the running leg's session link, as its executor's handle names it —
   *  reported on every beat, and the raise check's word on the run's link once a beat that
   *  carried it has answered (`sessionLinkLanded`). */
  legSessionUrl: string | null = null;
  /** B-234 (R-BTN-113): the run whose link `legSessionUrl` names — bumped each time a run's
   *  session names its link, so a beat built before this run's session named one answers for
   *  the last run, never this. */
  sessionLinkSeq = 0;
  /** B-234 (R-BTN-113, R-BTN-195): Baton holds the running leg's session link — a beat that
   *  carried this run's link was answered and kept it. An `interact` is refused on the channel
   *  until then. */
  sessionLinkLanded = false;
  /** B-459 (R-BTN-113): the running leg's Spotter target, as its executor's handle names it —
   *  reported on every beat beside its link, so Baton can mint a person a join to the session. */
  legSessionJoin: { mux: string; aud: string } | null = null;
  /** §7.5 R-BTN-90 (B-234): the running run's `claim_legs.seq`, named by the advance that
   *  started it — what the finishing heartbeat's `legs_finished` carries when the run's script
   *  returns. */
  legSeq: number | null = null;
  /** §7.5 R-BTN-90 (B-234): the run whose finish a beat still owes Baton — set when the
   *  script's `run` returns, cleared by the beat that carried it. */
  legFinishedSeq: number | null = null;
  legReady: { seq: number; ready_at: number } | null = null;
  /** R-BTN-107 (B-184): the session of the leg that ran last — its `close` and `handoff` run in
   *  it, and it is stopped when the next leg starts or the claim ends. */
  session: { handle: Handle; checkout: string; observed?: ObservedSession } | null = null;
  /** R-BTN-144: the last leg's mask set, apart from rotating forge tokens. */
  private legEnvSecrets: readonly string[] = [];
  private legForgeSecrets = new Set<string>();
  get legSecrets(): readonly string[] {
    for (const secret of forgeFileSecrets(process.env)) this.legForgeSecrets.add(secret);
    return [...this.legEnvSecrets, ...this.legForgeSecrets];
  }
  set legSecrets(secrets: readonly string[]) {
    this.legForgeSecrets.clear();
    this.legEnvSecrets = secrets;
  }
  /** R-BTN-6 (B-188): Baton's answer no longer lists this claim — it is fenced alone: its leg
   *  stopped at once with no hand-off, the runner's lease and every other claim untouched. Set
   *  on every claim too when the runner's lease is lost. */
  lost = false;
  /** The claim's end has been sent: nothing is judged against the answer for it any more. */
  ended = false;
  /** Do not dispatch another fresh sandbox claim while this one's first leg is placing. */
  placedLeg = false;
  /** The release messages routed to this claim, acknowledged when it ends. */
  private readonly toAck: number[] = [];
  /** R-BTN-72 (B-188): the running leg's place, persisted for a restart's reattach. */
  place: Pick<PersistedClaim, 'run_id' | 'seq' | 'leg' | 'leg_started_at' | 'at' | 'handle' | 'ctx' | 'review_ticket_dir' | 'kept' | 'operation' | 'channel_result' | 'exec_result' | 'hook_results' | 'dispatch_bounds' | 'arrival' | 'raises'> = {};
  private recoveredHooks?: PersistedClaim['hook_results'];
  claimAnswer?: ClaimAnswer;
  /** Kept separately from the running leg's context, which may omit the ticket file. */
  verifiedTicketText?: string;
  private reviewTicketDir?: string;
  /** R-BTN-202 (B-248): a leg run under a local order while Baton is unreachable — no claim (R-BTN-18), no
   *  lease: nothing fences it, and no beat reports it. */
  offline = false;
  /** R-BTN-202 (B-248): the leg this claim's ticket already ran under a local order, offline —
   *  its result reported in place of running it again when Baton offers that same leg. */
  preworked: WorkedLeg | null = null;
  /** R-BTN-202: the provenance the call that finishes the preworked leg carries, once. */
  localOrder: { by: string; ran_at: string } | null = null;
  private claimBrief: Pick<Brief, 'course' | 'scope' | 'check' | 'branches'> | null = null;
  private advanceSentAt?: number;

  constructor(
    readonly checkout: string,
    private readonly o: ClaimOptions,
    private readonly state: Pick<StateFile, 'get' | 'view' | 'rememberKeptStop' | 'forgetKeptStop' | 'forgetKeptEnd'>
      & Partial<Pick<StateFile, 'failed' | 'installed'>>,
    private readonly executor: Pick<Executor, 'source' | 'start' | 'stop' | 'exec' | 'end' | 'authenticationHealth' | 'placementHealth'> & Partial<Pick<Executor, 'api'>>,
    private readonly sidecar: Pick<Sidecar, 'tick' | 'leaseLost' | 'parkEnd' | 'ackEnd' | 'landWithdrawal' | 'holdWithdrawal' | 'releaseWithdrawal'>,
    private readonly host: ClaimHost,
  ) {}

  /** R-BTN-6, R-BTN-26: the current claim is fenced — the runner's lease is lost, or Baton no
   *  longer lists this claim alone. */
  private claimLost(): boolean {
    // R-BTN-202 (B-248): an offline leg holds no lease to lose.
    if (this.offline) return false;
    return this.sidecar.leaseLost || this.lost || Boolean(this.state.installed && leaseLostFrom(this.state.get(), this.o.now()));
  }

  private beginOperation(kind: RecoveryOperation['kind'], request: Record<string, unknown>,
    run_id = this.place.run_id ?? null, session_id?: string, successor_script?: string): RecoveryOperation | undefined {
    if (!this.state.installed || !this.o.readExecutorReceipt || this.claimId == null || this.offline) return;
    const operation: RecoveryOperation = { id: randomUUID(), kind, run_id, session_id, request, phase: 'pending',
      sent_at: this.o.now(), successor_script };
    this.place = { ...this.place, operation };
    this.host.savePlace(this);
    return operation;
  }

  private answerOperation(operation: RecoveryOperation | undefined, reply?: unknown, next?: Partial<ClaimRun['place']>): void {
    if (!operation || this.place.operation?.id !== operation.id) return;
    this.place = { ...this.place, ...next, operation: { ...operation, phase: 'answered', reply } };
    this.host.savePlace(this);
  }

  /** B-234 (R-BTN-113, R-BTN-195): Baton holds the running leg's session link — a heartbeat
   *  carrying it answered. `tick()` joins whatever beat is out, and one built before this run's
   *  session named its link carries the last run's, so at most two beats serve: the first
   *  settles any beat already out, the second carries this run's. A beat that cannot land it
   *  changes nothing here — the leg runs on, and the channel's raise check refuses an
   *  `interact` until a later beat of the cadence lands the link. */
  private async landSessionLink(): Promise<void> {
    for (let beat = 0; beat < 2 && !this.sessionLinkLanded; beat++) {
      try {
        await this.sidecar.tick();
      } catch (e) {
        this.o.log(`baton: the heartbeat that lands the session link failed (${msg(e)}) — an interact is refused until one lands it (R-BTN-113)`);
        return;
      }
    }
  }

  /** §7.5 R-BTN-90 (B-234): finishing is not the end — the run's script returned, and an
   *  immediate heartbeat out of the cadence says so (`leg_finished`) before validation,
   *  `close`, hand-off or any wait: Baton withdraws a `leg-timeout` release still pending for
   *  the run (so a finishing that crosses the instant is never cut off, nor the next leg
   *  stopped by a release spent on this one) and re-arms a still-armed deadline to now + 40
   *  minutes, once per run. `tick()` joins whatever beat is out, so at most two beats serve —
   *  the first settles a beat built before the run returned, the second carries the finish. A
   *  beat that cannot land it changes nothing here: the cadence's next beat carries it, before
   *  its own delivery. */
  private async reportLegFinished(): Promise<void> {
    if (this.legSeq == null) return;
    this.legFinishedSeq = this.legSeq;
    for (let beat = 0; beat < 2 && this.legFinishedSeq != null; beat++) {
      try {
        await this.sidecar.tick();
      } catch (e) {
        this.o.log(`baton: the heartbeat that reports the finished leg failed (${msg(e)}) — the next beat carries it (R-BTN-90)`);
        return;
      }
    }
  }

  /** The pending signal as the loop reads it — through a call, so a field-narrowed null at one
   * check point never hides the signal a later tick recorded. */
  private abortSignal(): PendingAbort | null {
    return this.pendingAbort;
  }

  /** Ask the claim to stop at its next safe point (§6.13's `release` signal): the
   * signal is recorded whether or not a leg process is running — a release that lands in a
   * short wait or between legs is honoured just the same, never dropped. */

  signalLeg(signal: PendingAbort['signal'], reason?: string, error?: PendingAbort['error'], withdrawal?: CapabilityWithdrawal): void {
    if (!this.inflight) return;
    // A release is the strongest signal: it overrides a regression or a course change that
    // landed first, so its message is never acknowledged away (§6.13, §9).
    if (this.pendingAbort && !(signal === 'release' && this.pendingAbort.signal !== 'release')) return;
    this.pendingAbort = { signal, reason, error, withdrawal };
    this.wakeWait();
    // The wire carries §6.13's closed reason set: a course change stops the leg the way a
    // release does — at its next safe point — so that is the signal it gets.
    const child = this.inflight.child;
    const wire = signal === 'course-changed' ? 'release' : signal;
    child?.running.write(JSON.stringify({ abort: wire }));
  }

  blockOn(entry: CapabilityWithdrawal): void {
    const { capability } = entry;
    const run = this.inflight;
    if (!run?.claimId || !run.leg || this.ended || this.pendingAbort?.signal === 'release') return;
    const needs = [...(run.requirements ?? []), ...(run.course.graph.legs.get(run.leg)?.requires ?? [])];
    if (capabilitiesOf(needs).has(capability)) {
      this.sidecar.holdWithdrawal(run.claimId, entry);
      this.signalLeg('release', 'released:blocked', undefined, entry);
    }
  }

  killLeg(): void {
    this.inflight?.child?.running.kill();
  }

  fence(): void {
    this.lost = true;
    this.wakeWait();
    this.killLeg();
    void this.stopSession('lease-lost');
  }

  private wakeWait(): void {
    for (const w of this.inflight?.waiters.splice(0) ?? []) w(null);
  }

  get heartbeatLeg() {
    const leg = this.inflight;
    return leg && { claimId: leg.claimId, ticket: leg.ticket, leg: leg.leg, legAt: leg.legAt, running: leg.child != null || leg.reattached === true, handle: this.session?.handle };
  }

  acceptHeartbeatReports(linkSeq: number | undefined, finishedSeq: number | undefined, readySeq?: number): void {
    // R-BTN-113, R-BTN-90: a reply only confirms the generations its request carried.
    this.sessionLinkLanded = linkSeq === this.sessionLinkSeq;
    if (this.legFinishedSeq === finishedSeq) this.legFinishedSeq = null;
    if (this.legReady?.seq === readySeq) this.legReady = null;
  }

  applyGitView(view: unknown): void {
    if (!this.inflight) return;
    if (view === 'unknown') this.signalLeg('course-changed', 'released:course-changed');
    else if (view && typeof view === 'object') {
      const { closed, next } = view as { closed?: string; next?: NextLegs | null };
      if (closed === 'done') this.closedDone = true;
      for (const w of this.inflight.waiters.splice(0)) w(next ?? []);
    }
  }

  receiveRelease(id: number, reason: string): void {
    // The timeout end itself acknowledges delivery. A dropped end must leave it standing.
    if (reason !== 'released:leg-timeout' && !this.toAck.includes(id)) this.toAck.push(id);
    this.signalLeg('release', reason);
  }

  private observeSession(ticket: string, report = false): SessionLifecycle {
    const seq = report ? this.legSeq : null;
    return new SessionLifecycle((at) => {
      this.host.sessionReady?.(ticket);
      if (!this.offline && seq != null && this.legSeq === seq) this.legReady = { seq, ready_at: at };
    });
  }

  private async landReady(): Promise<void> {
    for (let beat = 0; beat < 2 && this.legReady && !this.claimLost(); beat++) {
      try { await this.sidecar.tick(); }
      catch { break; } // The next cadence or finishing heartbeat can still carry it.
    }
  }

  /** Start a session of `kind` on the executor the host chose. */
  private async startSession(kind: SessionKind, o: Pick<Brief, 'session_id' | 'run_id' | 'ticket' | 'leg' | 'snapshot_sha' | 'paths' | 'env' | 'autonomous' | 'needs' | 'passes' | 'reads_only' | 'deadline_at'> & { channel?: string | null }, lifecycle = this.observeSession(o.ticket ?? this.ticket)): Promise<Handle> {
    const { channel, ...session } = o;
    const claim = this.claimBrief;
    const leg = claim && o.leg != null ? this.inflight?.course.graph.legs.get(o.leg) : undefined;
    const scope = claim ? claim.scope : this.o.homeScope;
    const operation = kind === 'leg' ? this.beginOperation('start', {
      leg: o.leg, snapshot_sha: o.snapshot_sha, paths: o.paths, channel, course: claim?.course,
    }, o.run_id ?? null, o.session_id) : undefined;
    try {
      const starting = startObserved(this.executor, {
        ...(operation ? { operation_id: operation.id } : {}),
        brief: {
          kind, ...session, checkout: this.checkout, wrapper: LEG_PROCESS,
          ...(scope === undefined ? {} : { scope: [...scope] }),
          ...(claim ? { course: claim.course, branches: [...(claim.branches ?? [])] } : {}),
          ...(claim && leg ? { trusted: leg.trusted, reads_only: leg.readsOnly, ...(claim.check === undefined ? {} : { check: claim.check }) } : {}),
        },
        executor: null, inputs: [], channel: channel ?? null,
      }, lifecycle, async (handle) => {
        await this.executor.stop(handle, lifecycle.loss ? 'session-lost' : 'not-ready')
          .catch((e) => this.o.log(`baton: the executor's stop failed (${msg(e)})`));
      });
      // Loss is terminal even while start is outstanding. startObserved still owns any
      // late handle: it sees the same loss and stops the handle instead of returning it.
      const handle = this.executor.api === 2 ? await Promise.race([starting, lifecycle.lost.then(() => {
        throw new Error('the executor lost its session during start');
      })]) : await starting;
      if (kind === 'leg' && !this.placedLeg) {
        this.placedLeg = true;
        this.host.legPlaced?.();
      }
      return handle;
    } catch (e) {
      if (this.executor.api !== 2 && isPlacementFailure(e)) this.host.placementFailed?.(kind);
      throw e;
    }
  }

  /** The session `close` and `handoff` run in: reuse the leg's session, or start a fresh
   *  one when there is none (e.g. after stopping a joinable session at its posted result). */
  private async legSession(ctx: Record<string, unknown>, run: string | null | undefined = typeof ctx.run_id === 'string' ? ctx.run_id : undefined,
    observed?: ObservedSession): Promise<Handle | null> {
    if (this.claimLost()) return null;
    if (this.session) return this.session.handle;
    const paths = this.inflight ? [this.inflight.course.scratch] : [];
    if (this.reviewTicketDir && ctx.reads_only === true && (ctx.ticket as { file?: string })?.file === join(this.reviewTicketDir, 'ticket.md')) {
      paths.push(this.reviewTicketDir);
    }
    const handle = await this.startSession('leg', { session_id: `leg-${randomBytes(6).toString('hex')}`, ...(run ? { run_id: run } : {}), ...(typeof ctx.leg === 'string' ? { leg: ctx.leg } : {}), paths, env: this.baseEnv() }, observed?.lifecycle);
    this.session = { handle, checkout: this.checkout, observed };
    // A hook can allocate a new session after the run's channel ending retired the old one.
    // Keep the run's saved result and bind the next hook receipt to this replacement handle.
    const operation = this.place.operation;
    if (operation?.kind === 'start' && operation.session_id === handle.session_id) {
      this.answerOperation(operation, undefined, { handle: this.handleData(handle) });
    }
    if (this.claimLost()) {
      await this.stopSession('lease-lost');
      return null;
    }
    return handle;
  }

  /** The environment every session starts from: the runner's, with the parent markers (R-BTN-144). */
  private baseEnv(): Record<string, string> {
    const { BATON_SOCKET: _socket, ...host } = withoutRunnerCredentials(process.env);
    const env: Record<string, string | undefined> = { ...host, BATON_PARENT: String(this.state.get().runner_id ?? ''), BATON_STATE: this.state.view };
    return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string' && !isHostForgeVariable(e[0])));
  }

  private maskValues(env: NodeJS.ProcessEnv): string[] {
    return [...new Set([
      ...secretValues({ RUNNER_SECRET: this.state.get().secret }),
      ...(this.o.credentialSecrets?.() ?? []),
      ...secretValues(env, this.o.maskEnv),
    ])];
  }
  private stoppingSession: Promise<void> | null = null;

  private rememberKeptStop(end?: Record<string, unknown>, withdrawal?: CapabilityWithdrawal): void {
    if (this.claimId != null && (this.place.kept || this.state.installed)) {
      this.state.rememberKeptStop(this.claimId, this.place.handle ?? null, end, withdrawal);
    }
  }

  async stopSession(reason: string): Promise<void> {
    if (this.stoppingSession) return await this.stoppingSession;
    const s = this.session;
    if (!s) return;
    const saved = this.place.handle?.session_id === s.handle.session_id ? this.place.handle : null;
    const kept = this.place.kept != null || Boolean(this.state.installed && saved);
    if (!this.state.failed) {
      try { this.rememberKeptStop(); } catch (e) { if (!this.state.failed) throw e; }
    }
    this.session = null;
    this.stoppingSession = (async () => {
      // Do not offer the retiring session to another hook, but keep its handle here for one retry.
      const stop = () => this.executor.stop(s.handle, reason);
      try {
        if (kept) {
          await awaitKeptStop(async (signal) => {
            try {
              await stop();
            } catch (e) {
              signal.throwIfAborted(); // Do not retry a rejection that arrives after shutdown.
              this.o.log(`baton: the executor's stop failed (${msg(e)}) — retrying once`);
              await stop();
            }
          });
        } else {
          await stop();
        }
      } catch (e) {
        this.o.log(`baton: the executor's stop failed (${msg(e)})${kept && saved ? ' — saved for the next restart' : ''}`);
        return;
      }
      if (this.state.failed) return; // still stop, leaving the last durable handle for recovery
      if (saved && this.place.handle === saved) {
        this.place = { ...this.place, handle: null };
        this.host.savePlace(this);
      }
      if (kept && saved) this.state.forgetKeptStop(saved.session_id);
    })();
    try { await this.stoppingSession; } finally { this.stoppingSession = null; }
  }

  private dropReviewTicket(): void {
    if (this.reviewTicketDir == null) return;
    rmSync(this.reviewTicketDir, { recursive: true, force: true });
    this.reviewTicketDir = undefined;
  }

  /** R-BTN-144: mask each wrapper's stderr across frames before it reaches the runner log. */
  private legSink(secrets: readonly string[], call?: string): { onStderr: NonNullable<ExecOptions['onStderr']>; release: () => void } {
    const sink = createLegMasker(secrets, () => forgeFileSecrets(process.env));
    const log = (out: string) => {
      if (out === '') return;
      if (call === undefined) this.o.log(out);
      else for (const line of out.split('\n')) this.o.log(`baton: ${call}: ${line}`);
    };
    return {
      onStderr: (line, frame) => log(sink.push(line, frame)),
      release: () => log(sink.flush()),
    };
  }

  /** One wrapper call (R-BTN-133) through the executor's `exec`: `node <wrapper> <call> <script>`,
   *  its arguments on stdin's first line, its outcome on stdout's last. `sink` is the leg's
   *  running stream sink (R-BTN-144, B-170), which the leg's `run` passes and the runner releases
   *  at the call's end. The verbose drain owns a separate sink for each other call. */
  private wrapperCall(h: Handle, call: string, script: string, args: unknown[], timeout_s?: number, sink?: () => ReturnType<ClaimRun['legSink']>, cwd = this.checkout): Running {
    // Bind this call's literals now, not when the next leg may already own the slot.
    const drain = !sink && this.o.verbose
      ? this.legSink([...this.legSecrets, ...secretValues(builtinSessionRoutes(h) ?? {}, this.o.maskEnv)], call)
      : undefined;
    const stderr = sink?.() ?? drain;
    try {
      const operation = call === 'run' || call === 'close' || call === 'handoff'
        ? this.beginOperation(call === 'run' ? 'exec' : call, { wrapper: LEG_PROCESS, script, cwd, timeout_s }, this.place.run_id ?? null, h.session_id) : undefined;
      const running = this.executor.exec(h, ['node', LEG_PROCESS, call, script], {
        ...(operation ? { operation_id: operation.id } : {}),
        cwd, stdin: `${JSON.stringify(args)}\n`, ...(timeout_s ? { timeout_s } : {}),
        // B-108: count raw lines as activity even if the masker holds them back.
        onStderr: stderr ? (line, frame) => { this.legLineAt = this.o.now(); stderr.onStderr(line, frame); } : undefined,
      });
      return drain ? {
        result: running.result.finally(drain.release),
        write: (line) => running.write(line),
        kill: () => running.kill(),
      } : running;
    } catch (e) {
      drain?.release();
      throw e;
    }
  }

  /** The course a claim runs (B-103, §11's claim answer): the one its answer names — `course_id`, the ticket's
   *  course at the claim's snapshot — which one runner loads per claim, so a `create-spec` leg and
   *  the next claim's `create-pr` leg are consecutive legs of the same runner. A claim answered
   *  with no course (a pre-B-103 answer) falls back to the one course the runner declares, and is
   *  refused loudly with several rather than guessed: the snapshot's own several-course list is
   *  never a choice the runner may make (`courseOf`). */
  private claimCourse(claim: ClaimAnswer): string {
    const named = claim.course_id as string | null | undefined;
    // A narrowed runner (--course) serves ONE course; a claim answered for another is refused
    // here as well as by the server's rule 9 — the two must agree on their own, and a server
    // bug or an older instance must never make a narrowed machine run a course it never
    // declared (round 1, 1-A-1).
    if (named != null && named !== '' && !this.o.courses.some((c) => c.course === named)) {
      throw new Error(`the claim is for course ${named}, but this runner serves ${this.o.courses.map((c) => c.course).join(', ')} — a --course runner never runs one it did not declare`);
    }
    // The claim's own course; a pre-B-103 answer's fallback is the one course a one-course runner
    // declares — and with several the refusal below, never a guess at the snapshot's list.
    const want = named != null && named !== '' ? named : this.o.courses.length === 1 ? this.o.courses[0].course : null;
    if (want == null) throw new Error(`the claim names no course and this runner declares ${this.o.courses.length} (${this.o.courses.map((c) => c.course).join(', ')}) — the runner never guesses which course a claim is on`);
    // The snapshot must carry it — `courseOf`'s refusal is what makes a moved course loud.
    return courseOf(this.o.home, this.o.courseCommit ?? claim.snapshot_sha, want);
  }

  /** B-183 (§4.5): whether the claim's ticket still reads at the version the claim names. The
   *  `why` is null when it does — or there is nothing to compare, a board that held no version
   *  for the ticket or a source that declared no way of reading, which run exactly as before. A
   *  string is why not, for the log, and the claim releases `stale-board` before any leg runs.
   *  The version is the source's opaque string (the markdown source's is the ticket file's blob
   *  id); the source at the claim's snapshot decides how it is read — `pinned` at the version,
   *  `current` as the store holds the ticket now — and Baton, never the runner, orders nothing.
   *  A source that declares `versions` but exports no `read` cannot read at all — the CLI
   *  refuses one at load (§4.2), so this is a source the snapshot broke — and the claim releases
   *  rather than run with no re-verification (round 1).
   *
   *  B-190 (R-BTN-84): a read that succeeded is also the claim's recorded read — its digest
   *  joins the run's inputs (`leg_run_inputs`), so replay re-reads the same way and compares.
   *  B-252: the read's `ticket` rides back too, for a pathless ticket's leg file (below). */
  private async verifyTicketVersion(claim: ClaimAnswer, scratch: string): Promise<TicketVersionCheck> {
    const version = typeof claim.version === 'string' ? claim.version : '';
    const how = (claim.ticket_source ?? null) as { versions?: string | null } | null;
    if (version === '' || how?.versions == null) return { why: null, read: null };
    // R-BTN-107 (B-184): the repository's ticket source runs only through the executor, in a
    // `source` session; the CLI's own markdown source (no `.baton/tickets.mjs`) runs here.
    let file: string | null;
    try { file = extractTicketSource(this.o.home, claim.snapshot_sha as string, scratch); }
    catch { return this.sourceCheck(claim); }
    if (file != null) return await this.verifyBySource(file, claim, version, scratch);
    try { return await this.readMarkdownVersion(claim, version, this.checkout); }
    catch { return this.sourceCheck(claim); }
  }

  private async readMarkdownVersion(claim: ClaimAnswer, version: string, checkout: string): Promise<TicketVersionCheck> {
    const src = MARKDOWN_SOURCE as unknown as Record<string, unknown>;
    // A source that declares neither `versions` nor `read` is read as declaring nothing (§4.2):
    // an existing custom source keeps working until it opts in.
    if (typeof src.versions !== 'string' || !['pinned', 'current'].includes(src.versions)) return { why: null, read: null };
    if (typeof src.read !== 'function') throw new Error('markdown ticket source has no read');
    const read = src.read as (id: string, o: { version?: string; checkout?: string }) => Promise<{ version?: unknown; ticket?: unknown } | null>;
    const id = bareTicketId({ id: claim.ticket_id });
    if (src.versions === 'pinned') {
      const out = await read(id, { version, checkout });
      if (out == null || out.ticket == null) return { why: `the ticket cannot be read at its version ${version.slice(0, 16)}`, read: null };
      return { why: null, read: { version, read_digest: digestOfRead(out.ticket) }, ticket: out.ticket };
    }
    const out = await read(id, { checkout });
    if (out == null) return { why: 'the ticket source no longer reads the ticket', read: null };
    if (out.version !== version) return { why: `the ticket's version is ${typeof out.version === 'string' && out.version !== '' ? out.version.slice(0, 16) : '(none)'}, the claim's ${version.slice(0, 16)}`, read: null };
    return { why: null, read: { version, read_digest: digestOfRead(out.ticket) }, ticket: out.ticket };
  }

  /** §4.5 (R-BTN-74) through the executor: the source's `versions` and `read`, each a wrapper call
   *  in one `source` session, stopped when the check ends. Same answers as the in-process check. */
  private async verifyBySource(file: string, claim: ClaimAnswer, version: string, scratch: string): Promise<TicketVersionCheck> {
    let handle: Handle;
    const snapshot_sha = claim.snapshot_sha;
    const lifecycle = this.observeSession(claim.ticket_id);
    const sessionFailure = (): TicketVersionCheck => ({ why: null, sessionEnd:
      this.lifecycleEnd(lifecycle, 'source', { snapshot_sha }, claim.ticket_id, claim.legs[0] ?? '') });
    try {
      handle = await this.startSession('source', { session_id: `source-${randomBytes(6).toString('hex')}`, snapshot_sha, paths: [scratch], env: this.baseEnv() }, lifecycle);
    } catch (e) {
      if (this.executor.api === 2) return sessionFailure();
      if (isPlacementFailure(e)) return { startFailed: HOST_PLACEMENT_END, why: null };
      return { hostCheck: this.sessionCheck('source', e, { snapshot_sha }), why: null };
    }
    try {
      const read = await this.readBySource(handle, file, claim, version, this.checkout, undefined, lifecycle);
      return lifecycle.loss ? sessionFailure() : read;
    } catch {
      return this.executor.api === 2 ? sessionFailure() : this.sourceCheck(claim);
    } finally {
      await this.executor.stop(handle, 'source-checked').catch(() => {});
    }
  }

  private async readBySource(handle: Handle, file: string, claim: ClaimAnswer, version: string, checkout: string, probe?: AbortSignal, lifecycle?: SessionLifecycle): Promise<TicketVersionCheck> {
    const call = async (fn: string, args: unknown[]) => {
      probe?.throwIfAborted();
      const running = this.wrapperCall(handle, fn, file, args, probe ? 10 : 120, undefined, checkout);
      const kill = () => running.kill();
      probe?.addEventListener('abort', kill, { once: true });
      try {
        const exit = lifecycle ? await Promise.race([running.result, lifecycle.lost]) : await running.result;
        if (!exit || lifecycle?.loss) {
          running.kill();
          throw new Error('the ticket source session was lost');
        }
        const out = wrapperOutcome(exit.stdout);
        if (!out?.ok) throw new Error('ticket source call failed');
        return out.result;
      } finally { probe?.removeEventListener('abort', kill); }
    };
    const v = (await call('describe', []) ?? {}) as { versions?: unknown; read?: boolean };
    if (v.versions !== 'pinned' && v.versions !== 'current') return { why: null, read: null };
    if (!v.read) throw new Error('ticket source has no read');
    const id = bareTicketId({ id: claim.ticket_id });
    if (v.versions === 'pinned') {
      const out = await call('read', [id, { version, checkout }]) as { ticket?: unknown } | null;
      if (out == null || out.ticket == null) return { why: `the ticket cannot be read at its version ${version.slice(0, 16)}`, read: null };
      return { why: null, read: { version, read_digest: digestOfRead(out.ticket) }, ticket: out.ticket };
    }
    const out = await call('read', [id, { checkout }]) as { version?: unknown; ticket?: unknown } | null;
    if (out == null) return { why: 'the ticket source no longer reads the ticket', read: null };
    if (out.version !== version) return { why: `the ticket's version is ${typeof out.version === 'string' && out.version !== '' ? out.version.slice(0, 16) : '(none)'}, the claim's ${version.slice(0, 16)}`, read: null };
    return { why: null, read: { version, read_digest: digestOfRead(out.ticket) }, ticket: out.ticket };
  }

  /** B-127 (R-BTN-66 as amended, R-BTN-133's verified tree extended): the signed-control record
   *  of a claim whose repository requires it — verified here, never only by the sync that posted
   *  it (the adversarial review's finding 4): each group's `read` commit must be in the home
   *  checkout, carry a valid `git`-namespace SSHSIG by one of the owner keys the answer names
   *  (the keys Baton served, never any the post chose), be an ancestor of the claim's
   *  snapshot, and be the commit the walk itself names — round 2: `--is-ancestor` refuses an
   *  off-branch commit, but an OLD owner-signed commit on the snapshot's own line (the rollback
   *  the first-parent rule exists to prevent) still verifies and descends, so the runner
   *  recomputes the group walk at the claim's snapshot, with `controlGroupsOf` — the same walk,
   *  code and key order the sync ran — and refuses a `read` that disagrees; an old or off-branch
   *  signed commit never loads, whatever a record says. A group naming a signing key is what
   *  the legs load `agent_command`, the overrides and `rank.mjs` from, and what the course
   *  group's commit — the course's graph, its leg scripts and their instruction `.md` files,
   *  one coherent tree — loads at; a group naming no key is the pre-adoption baseline, honest
   *  only as the claim's own snapshot and only while the walk there finds no change to the
   *  group (round 4: the keyless shape is held to the walk like the keyed one), and gates
   *  nothing; a group with no
   *  signed version at all fails closed: Baton hands out no claim in that state (round 1,
   *  unpenalised), and this check remains the last line; the runbook
   *  (docs/runbooks/owner-signed-control.mdx) walks the owner through signing once. */
  private async verifyControl(claim: ClaimAnswer): Promise<Record<string, string> | { error: string }> {
    const control = claim.control as { required?: boolean; keys?: unknown } & Partial<Record<'agent_command' | 'overrides' | 'rank' | 'course', { read?: unknown; key?: unknown }>> | null | undefined;
    if (!control?.required) return {};
    const keys = Array.isArray(control.keys) ? control.keys.filter((k): k is string => typeof k === 'string' && k !== '') : [];
    // Round 2 (the on-branch rollback): recomputed once, compared per group — the walk is the
    // runner's own word over its home checkout's history, never the record's.
    const recomputed = keys.length ? controlGroupsOf(String(claim.snapshot_sha), keys.map((k) => ({ public_key: k, fingerprint: '' })), (...args) => git(this.o.home, args), nodeKeygen) : null;
    const out: Record<string, string> = {};
    for (const group of ['agent_command', 'overrides', 'rank', 'course'] as const) {
      const read = control[group]?.read;
      const key = control[group]?.key;
      if (typeof read !== 'string' || read === '') {
        return { error: `the repository requires owner-signed control and no owner-signed version of ${group} exists — an owner signs the current state once and the next post names it (B-127)` };
      }
      // The baseline: no signing key named, nothing gated for this group — and honest only as
      // the claim's own snapshot (round 1: a record naming any other commit with no key is a
      // lie or an edge, and never ungates the group on its word alone).
      if (key == null) {
        if (read !== claim.snapshot_sha) {
          return { error: `the ${group} group names commit ${read.slice(0, 10)} with no signing key — only the snapshot itself (${String(claim.snapshot_sha).slice(0, 10)}) may stand as the unsigned baseline (B-127)` };
        }
        // Round 4 (the keyless lie): the keyless shape is held to the walk too — honest only
        // when no commit in the walk's window changed the group at the snapshot (the group
        // predates the walk's memory). A group with changes is either signed (a keyed read) or
        // the fail-closed no-signed-version state, so a record naming the snapshot with no key
        // over a nonempty log — `{read: <head>, key: null}` written over an unsigned push —
        // refuses here, before the stub would read the group at the snapshot's pushed bytes.
        let unchanged: boolean;
        try {
          unchanged = groupUnchangedAt(group, String(claim.snapshot_sha), (...args) => git(this.o.home, args));
        } catch (e) {
          return { error: `the ${group} group's history at the snapshot would not read (${msg(e).slice(0, 80)}) — refusing the keyless baseline (B-127)` };
        }
        if (!unchanged) {
          return { error: `the ${group} record names the snapshot with no signing key, but the walk there finds changes to the group — not the unsigned baseline; refusing to load it (B-127)` };
        }
        continue;
      }
      if (!ensureSha(this.o.home, read, () => this.o.fetch?.(this.o.home))) {
        return { error: `the owner-signed ${group} commit ${read.slice(0, 10)} is not in the home checkout — one fetch could not find it (B-127)` };
      }
      let raw: string;
      try {
        raw = git(this.o.home, ['cat-file', 'commit', read]);
      } catch (e) {
        return { error: `the owner-signed ${group} commit ${read.slice(0, 10)} would not read (${msg(e)}) (B-127)` };
      }
      if (!verifySignedCommit(raw, keys, nodeKeygen)) {
        return { error: `the ${group} commit ${read.slice(0, 10)} the board post named carries no signature of an owner key — refusing to load it (B-127)` };
      }
      try {
        git(this.o.home, ['merge-base', '--is-ancestor', read, String(claim.snapshot_sha)]);
      } catch {
        return { error: `the owner-signed ${group} commit ${read.slice(0, 10)} is not an ancestor of the claim's snapshot — refusing to load it (B-127)` };
      }
      // Round 2 (the on-branch rollback): the record's word on WHICH ancestor counts is never
      // trusted alone — the walk at the snapshot, verified signature by verified signature,
      // names the one commit that may load, and a record naming any other refuses the claim.
      const walkRead = recomputed?.[group]?.read ?? null;
      if (walkRead !== read) {
        return { error: `the ${group} record names commit ${read.slice(0, 10)}, and the walk at the claim's snapshot names ${walkRead == null ? 'no signed version' : walkRead.slice(0, 10)} — the record does not match its own history, refusing to load it (B-127)` };
      }
      out[group] = read;
    }
    return out;
  }

  /** B-134: one read of the home checkout's remote refs for the leg-end scope audit — the
   *  injected reader's, or the runner's bounded git of the home checkout. A read that fails is
   *  logged and returns null: an unreadable audit is no audit, and never fails a leg. */
  private readRefs(): RefState | null {
    const read = this.o.auditRefs ?? ((home: string) => readRefState((args) => git(home, args)));
    try {
      return read(this.checkout);
    } catch (e) {
      this.o.log(`baton: the scope audit could not read the checkout's refs (${msg(e)}) — the audit is skipped for this leg`);
      return null;
    }
  }

  /** B-134: the leg-end scope audit. The refs the leg's window moved, mapped to the repositories
   *  their remotes point at and named by the reflog as pushes, are the runner's own evidence
   *  (the agent supplies none of it); the pushes outside the claim answer's `scope` are parked
   *  for the advance or end that finishes the leg, and the window moves to what was just read.
   *  A read that fails keeps the window — a later read may still see the movements — and a
   *  claim whose answer carried no scope audits nothing (a Baton before B-134). Called after
   *  the leg's close and hand-off have run wherever they run before the finishing call, so
   *  their pushes are the leg's too; the last sixteen out-of-scope actions are parked and the
   *  count of earlier ones rides with them. */
  private auditLeg(): void {
    if (this.auditScope == null || this.auditWindow == null) return;
    const after = this.readRefs();
    if (after == null) return; // unreadable: the window stays open for the next read
    const before = this.auditWindow;
    this.auditWindow = after;
    const outside = outsideScope(pushesBetween(before, after), this.auditScope);
    if (!outside.length) return;
    const ticket = this.inflight?.ticket ?? this.state.get().claim?.ticket_id ?? '';
    const leg = this.inflight?.leg ?? 'the leg';
    const parked = [...(this.pendingScope ?? []), ...outside];
    this.pendingScope = parked.slice(-16);
    this.scopeOverflow += Math.max(0, parked.length - 16);
    if (parked.length > 16) this.o.log(`baton: ${ticket}'s ${leg} pushed outside its ticket's scope ${parked.length} times — the report carries the last 16 and the count of the other ${parked.length - 16} (B-134)`);
    this.o.log(`baton: ${ticket}'s ${leg} pushed outside its ticket's scope: ${outside.map((a) => `${a.target}${a.ref ? ` (${a.ref})` : ''}`).join(', ')} — reported with the leg's finish (B-134)`);
  }

  async runClaim(claim: ClaimAnswer, reattached?: Resume): Promise<ClaimOutcome> {
    // Take ownership before preparation so even a failed course load stops a reattached handle.
    this.reviewTicketDir = reattached?.reviewTicketDir;
    this.recoveredHooks = reattached?.hooks;
    if (reattached?.handle) {
      this.session = { handle: reattached.handle, checkout: this.checkout,
        ...(reattached.lifecycle ? { observed: { lifecycle: reattached.lifecycle, brief: {} } } : {}) };
    }
    let prepared: PreparedClaim | ClaimOutcome | undefined;
    try {
      prepared = await this.prepareClaim(claim, reattached);
      if ('end_reason' in prepared) return prepared;
      return await this.legLoop(claim, prepared, reattached);
    } finally {
      this.sidecar.releaseWithdrawal(claim.claim_id);
      if (prepared && !('end_reason' in prepared)) await this.cleanupClaim(prepared);
      else if (reattached) {
        await this.stopSession('claim-ended');
        this.dropReviewTicket();
      }
    }
  }

  private async prepareClaim(claim: ClaimAnswer, reattached?: Resume): Promise<PreparedClaim | ClaimOutcome> {
    const claimId = claim.claim_id;
    const ticket = claim.ticket_id;
    let course: CourseLoad | null = null;
    let signedControl: Record<string, string> = {};
    try {
      const onDefault = await snapshotOnDefault(this.o.home, this.o.repository, claim.snapshot_sha, claim.default_branch);
      if (this.claimLost()) return { ticket, end_reason: 'released:lease-lost', reached: claim.station, handoff: null };
      if (!onDefault) {
        return await this.finish(claimId, { end_reason: 'released:off-branch', reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
      }
      this.legSecrets = this.maskValues(this.baseEnv());
      // B-127 (R-BTN-133's verified tree, extended): where the repository requires owner-signed
      // control, verify the commits the board post names — here, in the runner, never only by
      // the sync that posted them — BEFORE the course loads (round 1: the leg scripts are the
      // code that enforces the gate, so they may not load from an unsigned snapshot). A failure
      // fails the claim closed: the ticket stays on the board for the owner's signature (the
      // `unsigned-control` notice names what to sign), and no agent runs code a push alone
      // placed. Baton hands out no claim while a group has no signed version, so this path is
      // a lying or stale record's.
      signedControl = await this.verifyControl(claim);
      if ('error' in signedControl) {
        this.o.log(`baton: ${signedControl.error}`);
        // Round 4: while the owner key register has moved since the record was computed (Baton
        // says so, comparing the record's keys with today's), a refusal is the record's age —
        // released as a stale board, unpenalised, until the next post re-computes it. Either
        // way nothing loads.
        if (claim.control?.register_moved === true) {
          this.o.log(`baton: the owner key register changed since the board post computed this record — released as a stale board until the next post (B-127)`);
          return await this.finish(claimId, { end_reason: 'released:stale-board', reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
        }
        return await this.finish(claimId, { end_reason: 'released:cannot-finish:spec', reached: claim.station, detail: signedControl.error, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
      }
      // The signed course group still governs executable bytes (B-127). In branch mode its
      // verified commit is the effective course tree; a fixed pin must agree with the group.
      const courseSha = typeof signedControl.course === 'string' && signedControl.course !== '' ? signedControl.course : claim.snapshot_sha as string;
      const settingsSha = signedControl.agent_command || String(claim.snapshot_sha);
      const selected = this.claimCourse(claim);
      const pin = this.o.courseCommit;
      // The operator's pin also has to satisfy any owner-signed control already in force.
      if (pin && claim.control?.required && (
        courseSourceAt(this.o.home, pin, selected) !== courseSourceAt(this.o.home, settingsSha, selected) ||
        git(this.o.home, ['diff', '--name-only', pin, courseSha, '--', ...CONTROL_GROUPS.course]).trim() !== ''
      )) throw new Error(`course pin ${pin} differs from the verified course control`);
      if (pin && claim.control?.required && git(this.o.home, ['diff', '--name-only', pin,
        signedControl.overrides ?? claim.snapshot_sha, '--', ...CONTROL_GROUPS.overrides]).trim() !== '') {
        throw new Error(`course pin ${pin} differs from the verified override control`);
      }
      if (reattached && typeof reattached.ctx.course_sha === 'string' && reattached.ctx.course_sha !== pin) {
        throw new Error('the runner course pin changed since the reattached leg started');
      }
      if (this.o.followCourseBranch && !courseSourceAt(this.o.home, settingsSha, selected)) {
        this.o.log(`baton: warning: course ${selected} follows branch ${claim.default_branch ?? '(default)'} (resolved to ${courseSha.slice(0, 10)}): unpinned, no trust check — for development only; pin a commit for production`);
      }
      course = await loadCourse(this.o.home, pin ? claim.snapshot_sha : courseSha, selected, settingsSha, claim.course_source, pin);
      if (course.warning) this.o.log(course.warning);
      // B-228: the legs start from the snapshot's code — the home fast-forwarded to it when it
      // can be; otherwise it runs as it stands, and the log says why. A reattached leg's tree is
      // its running session's, and a claim in a clone of its own is put there below (B-188).
      if (!reattached && this.checkout === this.o.home) {
        let stays: string | null;
        try {
          stays = advanceHome(this.o.home, claim.snapshot_sha, typeof claim.default_branch === 'string' && claim.default_branch !== '' ? claim.default_branch : null);
        } catch (e) {
          stays = `the fast-forward failed (${msg(e)})`;
        }
        if (stays) this.o.log(`baton: the home stays at its own commit for ${ticket}, not the snapshot ${String(claim.snapshot_sha).slice(0, 10)}: ${stays}`);
        else await this.host.homeAdvanced?.();
      }
    } catch (e) {
      this.o.log(`baton: the claim's course would not load (${msg(e)})`);
      if (e instanceof CourseSourceUnavailable) {
        const detail = (failureDetail(msg(e), this.legSecrets) ?? 'course source unavailable').replace(/[<>{}]/g, ' ').slice(0, 200);
        return await this.finish(claimId, { end_reason: 'released:cannot-finish:capability', reached: claim.station, detail, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
      }
      return await this.finish(claimId, { end_reason: 'released:stale-board', reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
    }
    // R-BTN-72 (B-188): a claim beside others works in a clone of its own — its own git dir, put
    // at the snapshot — so concurrent legs never write one tree, and its audit reads its own refs.
    if (!reattached && this.checkout !== this.o.home) {
      try {
        await prepareClone(this.o.home, this.checkout, String(claim.snapshot_sha), typeof claim.default_branch === 'string' && claim.default_branch !== '' ? claim.default_branch : null, course.pinnedHomeSha);
      } catch (e) {
        this.o.log(`baton: ${ticket}'s checkout ${this.checkout} could not be prepared (${msg(e)})`);
        dropCourse(course.scratch);
        return await this.finish(claimId, { end_reason: 'released:cannot-finish:transient', reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
      }
      if (this.o.verbose) this.o.log(`baton: ${ticket} works in its own clone ${this.checkout} (R-BTN-72)`);
    }
    const scratch = claimScratch();
    const localId = bareTicketId({ id: ticket });
    this.claimBrief = { course: course.course, scope: claim.scope, check: claim.check, branches: [
      (course.branchPattern ?? DEFAULT_BRANCH_PATTERN).replaceAll('{ticket}', () => localId),
      `baton-legs/${localId}`,
    ] };
    // B-183 (§4.5, R-BTN-5/R-BTN-34): re-verify the ticket by its version before any leg runs.
    // The claim names the ticket's `version` as the board holds it and how its source reads; the
    // source at the claim's snapshot (else the CLI's markdown default) is the reader. A ticket
    // that moved under the claim releases `stale-board`; one that did not runs. The two
    // file-less cases (check tickets, a `cancel` claim) carry no version and are re-verified
    // against Baton's record as before. B-190: a read that succeeded is the claim's recorded
    // read — its digest joins every run's inputs (R-BTN-84), reported on each advance.
    const versionCheck: TicketVersionCheck = reattached ? { why: null, read: null } : await this.verifyTicketVersion(claim, course.scratch);
    if ('startFailed' in versionCheck || 'hostCheck' in versionCheck || 'sessionEnd' in versionCheck) {
      this.hostCheck = 'hostCheck' in versionCheck ? versionCheck.hostCheck : undefined;
      dropCourse(course.scratch);
      rmSync(scratch, { recursive: true, force: true });
      return await this.finish(claimId, { ...('sessionEnd' in versionCheck ? versionCheck.sessionEnd : { end_reason: 'startFailed' in versionCheck ? versionCheck.startFailed : HOST_CHECK_END }),
        ...(this.hostCheck ? { detail: this.hostCheck.cause } : {}), reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
    }
    if (versionCheck.why != null) {
      this.o.log(`baton: ${ticket}'s ticket moved under the claim — ${versionCheck.why}`);
      dropCourse(course.scratch);
      rmSync(scratch, { recursive: true, force: true });
      return await this.finish(claimId, { end_reason: 'released:stale-board', reached: claim.station, ...(claim.legs?.[0] ? { next: claim.legs[0] } : {}) }, null);
    }
    // B-252 (R-BTN-74): a ticket with no `path` has no file in the checkout for the legs to read.
    // When the source's read handed its ticket back as text — the markdown a pathless source
    // returns, its frontmatter the markdown source's keys — that text is the legs' ticket file:
    // written mode 0600 into the claim's scratch (every leg session's path, removed at the
    // claim's end). This copy is for ordinary legs only. In-flight claims from before B-377
    // may only have their ordinary pathless file in the saved context.
    let ticketFile: string | null = null;
    const readsOnly = [...course.graph.legs.values()].some((leg) => leg.readsOnly);
    if (readsOnly && typeof versionCheck.ticket === 'string') this.verifiedTicketText = versionCheck.ticket;
    const ticketText = !claim.path ? versionCheck.ticket ?? this.verifiedTicketText : undefined;
    // Legacy read-only legs also saved the shared claim file. Only a dedicated review copy
    // (removed when its review session stops) is ineligible for ordinary successors.
    const resumedFile = reattached && !reattached.reviewTicketDir
      ? (reattached.ctx.ticket as { file?: unknown } | undefined)?.file : undefined;
    if (typeof ticketText === 'string') {
      ticketFile = join(scratch, 'ticket.md');
      writeFileSync(ticketFile, ticketText, { mode: 0o600 });
    } else if (!claim.path && typeof resumedFile === 'string') {
      ticketFile = resumedFile;
    }
    this.inflight = { claimId, ticket, course, requirements: claim.requires, leg: null, legAt: this.o.now(), child: null, waiters: [] };
    // B-134: the claim answer's scope — the ticket's home and its `repos:` — against which each
    // leg's pushes are audited at its end. A claim whose answer carried none audits nothing (a
    // Baton before B-134) and opens no window.
    this.auditScope = Array.isArray(claim.scope) && claim.scope.every((s: unknown) => typeof s === 'string')
      ? claim.scope as string[] : null;
    this.auditWindow = this.auditScope == null ? null : this.readRefs();
    return { course, scratch, signedControl, ticketFile, read: versionCheck.read };
  }

  private async legLoop(claim: ClaimAnswer, prepared: PreparedClaim, reattached?: Resume): Promise<ClaimOutcome> {
    const claimId = claim.claim_id;
    const ticket = claim.ticket_id;
    const { course } = prepared;
    // §2e/R-BTN-63: the legs git evidences are every earlier attempt's, flattened; each leg this
    // claim finishes joins them (the advance trail), so a fallback run number counts them once.
    let gitPath = (claim.previous_attempts ?? []).flatMap((a: { legs?: { leg: string; reached: string | null }[] }) =>
      (a.legs ?? []).map((l) => ({ leg: l.leg, reached: l.reached ?? '' })));
    const handoffUrl = (claim.handoff_url ?? null) as string | null;
    const resume = (claim.previous_attempts?.[0]?.resume ?? null) as Record<string, any> | null;
    // R3-1236's course slot: the claim answer's advice, handed to the stub as `ctx.advice`.
    let advice = (claim.advice ?? null) as unknown;
    // The first leg is the claim response's queued leg (R-BTN-83); the first advance starts it.
    const kept = reattached?.kept;
    const legName = (kept?.leg ?? reattached?.leg ?? claim.legs?.[0] ?? null) as string | null;
    let at = (kept?.at ?? reattached?.at ?? claim.station) as string;
    let nextLegs = claim.next ?? [];
    if (legName == null) return await this.finish(claimId, { end_reason: 'done', reached: at }, null);
    if (!reattached) {
      const unsupported = unsupportedScript(course.scripts.get(legName), 'claim');
      if (unsupported != null) {
        // Valid ids may be reported verbatim; malformed or masked tokens must not reach Baton.
        const entry = isProtocolEntry(unsupported) && maskLegOutput(unsupported, this.legSecrets) === unsupported ? unsupported : 'invalid-stamp@1';
        const detail = refusalDetail(`${this.o.api.client}: ${legName} requires ${entry}`, this.legSecrets);
        this.o.log(`baton: ${ticket}'s ${detail}`);
        return await this.finish(claimId, { end_reason: 'released:unsupported', unsupported: entry, detail }, handoffUrl);
      }
    }
    // B-106 (R-BTN-178): the claim's first leg may require a lock this runner can no longer
    // take — the server's declaration can be a beat behind the lock (the staleness loop's
    // grant-less break, a lost state file). The claim suspends at once, touching nothing: no
    // advance, no leg run, and the locks the claim would have used are released.
    const locked = await this.host.ensureLegLocks(this, legName, course);
    if (!locked && !kept) {
      if (!reattached) return await this.finish(claimId, { end_reason: `suspended:${claim.station}`, reached: claim.station, next: legName }, null);
      if (reattached.completion) return await this.finish(claimId, { end_reason: 'released:cannot-finish:transient' }, null);
      this.o.log(`baton: ${ticket}'s reattached ${legName} runs on without its lock (R-BTN-178)`);
    }
    let runId: string | null = reattached?.runId ?? null;
    let run: number | null = null;
    let resolvedInputs: ResolvedInput[] = [];
    if (reattached) {
      this.legSeq = kept ? kept.seq : reattached.seq;
      const g = reattached.ctx.snapshot as { path?: { leg: string; reached: string }[]; next?: NextLegs } | undefined;
      if (Array.isArray(g?.path)) gitPath = g.path;
      if (kept) {
        gitPath = [...gitPath, { leg: reattached.leg, reached: kept.at, ...(kept.evidence ? { evidence: kept.evidence } : {}) }];
        nextLegs = kept.next;
        runId = kept.runId;
        run = kept.run;
        resolvedInputs = kept.inputs ?? [];
        this.advanceSentAt = kept.advance_at;
        advice = kept.advice ?? advice;
      } else if (Array.isArray(g?.next)) nextLegs = g.next;
    } else {
      const firstAnswer = await this.advance(claimId, { leg: legName, ...this.runInputsReport(prepared.read) }, at);
      if ('settle' in firstAnswer) return await this.finish(claimId, firstAnswer.settle, handoffUrl);
      resolvedInputs = firstAnswer.inputs ?? [];
      at = firstAnswer.station ?? at;
      nextLegs = firstAnswer.next ?? nextLegs;
      advice = firstAnswer.advice ?? advice;
      // R-BTN-63 (B-185): the run's id, minted by Baton at the advance that started it.
      runId = typeof firstAnswer.run_id === 'string' ? firstAnswer.run_id : null;
      // B-335: and its number, from Baton's own count.
      run = typeof firstAnswer.run === 'number' ? firstAnswer.run : null;
      // §7.5 R-BTN-90 (B-234): the run's `claim_legs.seq`, likewise — the finishing
      // heartbeat's word when the script returns.
      this.legSeq = typeof firstAnswer.seq === 'number' ? firstAnswer.seq : null;
    }
    const state: LegProgress = {
      starts: this.legSeq ?? 1, reach: claim.pointer_reach ?? NO_REACH, resolvedInputs,
      gitPath, handoffUrl: kept ? null : handoffUrl, resume: kept ? null : resume, advice, legName, at, nextLegs, run, runId,
      resuming: kept ? undefined : reattached,
      session: null, ranScript: kept?.script ?? null, ranCtx: kept ? reattached!.ctx : null,
    };
    for (;;) {
      if (!state.resuming) {
        const stopped = await this.beforeLeg(claimId, course, state, kept != null && !locked);
        if (stopped) return stopped;
      }
      const execution = await this.executeLeg(claim, prepared, state);
      const settled = await this.settleLeg(claimId, ticket, prepared, state, execution);
      if (settled) return settled;
    }
  }

  private async beforeLeg(claimId: number, course: CourseLoad, state: LegProgress, lockUnavailable: boolean): Promise<ClaimOutcome | null> {
    const { at, legName, nextLegs, ranScript, ranCtx, handoffUrl } = state;
    const session = this.session;
    const kept = this.place.kept;
    const lifecycle = session?.observed?.lifecycle;
    const fenced = () => this.claimLost() || this.host.isStopping() || leaseLostFrom(this.state.get(), this.o.now());
    const duration = course.graph.legs.get(legName)?.maxDuration;
    const timedOut = () => kept?.advance_at != null && duration != null && this.o.now() >= kept.advance_at + duration * 1000;
    const interrupted = () => fenced() || timedOut() || lifecycle?.loss != null || this.host.isDraining() || this.abortSignal() != null;
    // §6.13: a leg the latest snapshot shows waiting suspends — unless its wait is one of the
    // course's short_waits, when the claim is kept and the station is re-read each beat for
    // up to 30 minutes (R-BTN-40). A signal that landed in the wait ends the claim as the
    // signal says, never as the suspension it interrupted.
    const wait = lockUnavailable ? 'suspend' : waitState(nextLegs, legName, course.graph.shortWaits);
    let cleared = wait === 'run';
    if (wait === 'short' && !interrupted()) {
      if (this.inflight) this.inflight.leg = legName;
      cleared = await this.waitOut(legName, course, interrupted, lifecycle?.lossSignal, kept?.since ?? this.o.now());
    }
    const end = (reason: string, handoff: string | null) => this.finish(claimId, { end_reason: reason, reached: at, next: legName }, handoff);
    const lostSession = async () => {
      this.o.log(`baton: ${this.ticket}'s kept session ${session?.handle.session_id ?? '?'} was lost before ${legName} started (S-BTN-210)`);
      await this.stopSession('session-lost');
      return await end('released:cannot-finish:transient', null);
    };
    if (fenced()) return await end('released:lease-lost', null);
    if (lifecycle?.loss) return await lostSession();
    if (timedOut()) return await end('released:leg-timeout', null);
    const reason = this.abortSignal()?.reason ?? (this.host.isDraining() ? 'released:requested'
      : !cleared || this.abortSignal() ? `suspended:${at}` : null);
    if (reason) {
      // This hook belongs to the finished leg, never to the queued run's forge scope.
      const handoff = await this.callHandoff(ranScript, ranCtx ?? {}, undefined, null, kept != null);
      if (lifecycle?.loss) return await lostSession();
      return await end(reason, handoff ?? handoffUrl);
    }
    if (this.closedDone) return await this.finish(claimId, { end_reason: 'done', reached: at }, handoffUrl);
    return null;
  }

  private async executeLeg(claim: ClaimAnswer, prepared: PreparedClaim, state: LegProgress): Promise<LegExecution> {
    const claimId = claim.claim_id;
    const ticket = claim.ticket_id;
    const { course, scratch, signedControl, ticketFile } = prepared;
    const { at, legName, nextLegs, gitPath, runId, handoffUrl, resume, advice, resuming } = state;
    // B-108: the leg's own start — its clock (the beat's liveness line) and a fresh drain.
    if (this.inflight) { this.inflight.leg = legName; this.inflight.legAt = resuming?.startedAt ?? this.o.now(); }
    this.legLineAt = null;
    // B-335 (R-BTN-63): Baton's number for the run; else git's runs, which already hold this
    // claim's finished legs — counted once (the claim's own legs were once added again, so a
    // claim's runs were numbered 1, 3, 5 and a stub's bound ran out at half its size).
    const run = resuming && typeof resuming.ctx.run === 'number' ? resuming.ctx.run : state.run ?? runNumber(course.graph, gitPath, legName, []);
    let inputs;
    try {
      inputs = resuming ? resuming.ctx.inputs : await readLegInputs(this.checkout, course, state.resolvedInputs, state.reach);
    } catch (e) {
      return { outcome: { kind: 'contract-input', detail: failureDetail(msg(e), this.legSecrets) }, pre: null, ctx: {}, script: null, run };
    }
    const ordinaryFile = course.graph.legs.get(legName)?.readsOnly ? null : ticketFile;
    const duration = course.graph.legs.get(legName)?.maxDuration;
    const ctx: Record<string, unknown> = resuming ? resuming.ctx : {
      inputs,
      has_decide: course.graph.legs.get('decide')?.person === true,
      ticket: { id: ticket, path: claim.path ?? null, home: this.o.repository, ...(typeof claim.version === 'string' && claim.version !== '' ? { version: claim.version } : {}), ...(ordinaryFile != null ? { file: ordinaryFile } : {}) },
      claim: { id: claimId, nonce: claim.nonce, station: at, offered_leg: claim.legs[0] },
      // B-311: a reconcile leg's displaced leg and the evidence Baton captured for it.
      ...(typeof claim.displaced === 'string' ? { displaced: claim.displaced, evidence: claim.evidence ?? [] } : {}),
      leg: legName, run, ...(runId ? { run_id: runId } : {}),
      runner_host: this.o.hostname,
      // Conservative budget for a stub about to start optional work: the server arms
      // max_duration no earlier than the advance request, not when the stub starts.
      ...(this.advanceSentAt != null && duration != null ? { deadline_at: this.advanceSentAt + duration * 1000 } : {}),
      // B-433: the blind passes this run makes in parallel inside its one session, when several.
      ...(passesOf(course.graph.legs.get(legName), run) > 1 ? { passes: passesOf(course.graph.legs.get(legName), run) } : {}),
      snapshot: { sha: claim.snapshot_sha, path: gitPath, next: nextLegs },
      ...sourceContext(course),
      // B-127: the owner-signed commits a verified board post named — where the repository
      // requires signed control, the legs read `agent_command` and the overrides at these
      // (and the course itself — the graph, these scripts — loaded at the `course` one),
      // never the snapshot's newer bytes (verified above, in this runner, before anything
      // loaded).
      ...(Object.keys(signedControl).length ? { signed_control: signedControl } : {}),
      // The claim answer names the repository's default branch (R-BTN-34; §5.8's marker
      // legs, B-96's review round 2): the stub hands it to the close, so a marker line goes
      // to the branch the sync reads whatever branch this checkout is on.
      ...(typeof claim.default_branch === 'string' && claim.default_branch !== '' ? { default_branch: claim.default_branch } : {}),
      ...(Array.isArray(claim.scope) ? { scope: claim.scope } : {}),
      ...(claim.forge_home ? { forge_home: claim.forge_home } : {}),
      ...(Array.isArray(claim.forge_repositories) ? { forge_repositories: claim.forge_repositories } : {}),
      ...(Array.isArray(claim.forge_pushers) ? { forge_pushers: claim.forge_pushers } : {}),
      handoff: handoffUrl, resume, advice,
      ...(claim.previous_attempts?.length ? { previous_attempts: claim.previous_attempts } : {}),
      ...(claim.person_answer ? { person_answer: claim.person_answer } : {}),
      ...(claim.decision_answers?.length ? { decision_answers: claim.decision_answers } : {}),
      checkout: this.checkout, session: state.session,
      state: this.state.view, runner: this.state.get().runner_id,
    };
    // R-BTN-202 (B-248): the leg this ticket already ran under a local order while Baton was
    // unreachable — Baton offered that same leg from that same station, so its result is
    // reported (the gates below judge it as any other) instead of running it again. Any other
    // offer runs as offered: the offline result is not Baton's position, and what it left in
    // git stays there for the leg that runs now.
    const pre = this.preworked;
    this.preworked = null;
    if (pre) this.o.queue?.takeWorked(ticket);
    const usePre = pre != null && !resuming && pre.leg === legName && pre.at === at;
    if (pre != null && !usePre) this.o.log(`baton: ${ticket}'s ${pre.leg} ran offline from ${pre.at} under ${pre.by}'s order, but Baton offers ${legName} at ${at} — the offline result is not reported, and ${legName} runs as offered (what the offline leg pushed stays in git) (R-BTN-202)`);
    if (usePre) {
      this.localOrder = { by: pre.by, ran_at: pre.ran_at };
      this.o.log(`baton: ${ticket}'s ${legName} ran offline at ${pre.ran_at} under ${pre.by}'s order — its result is reported now, gated as usual (R-BTN-202)`);
    }
    const inflight = this.inflight;
    if (inflight && resuming) inflight.reattached = true;
    const outcome = usePre ? { kind: 'ok' as const, result: pre.result }
      : resuming?.completion ? { kind: 'ok' as const, result: resuming.completion.result }
      : resuming?.handle ? await this.reattachedLeg(course, legName, resuming.handle, ctx).finally(() => { if (inflight) inflight.reattached = false; })
        : resuming ? { kind: 'crashed' as const, error: 'the original leg session is unavailable' }
        : await this.runLeg(course, legName, ctx, scratch);
    state.resuming = undefined;
    const script = course.scripts.get(legName) ?? null;
    if (outcome.kind === 'ok' || outcome.kind === 'crashed') {
      state.ranScript = script;
      state.ranCtx = ctx;
    }
    // §7.5 R-BTN-90 (B-234): finishing is not the end — the script's `run` returned (a
    // crash included), and the immediate `leg_finished` heartbeat goes out now, before the
    // validation, `close`, hand-off or advance that follows, each of which can cross the
    // deadline's instant. A lease lost or a missing script ran nothing to finish, and a leg
    // a delivered release already stopped never returned: its release stands (§7.5), and
    // the claim ends as the release says without a word from here.
    if ((outcome.kind === 'ok' || outcome.kind === 'crashed') && !this.abortSignal()) await this.reportLegFinished();
    return { outcome, pre: usePre ? pre : null, ctx, script, run };
  }

  private async settleLeg(claimId: number, ticket: string, prepared: PreparedClaim, state: LegProgress, execution: LegExecution): Promise<ClaimOutcome | null> {
    const { course } = prepared;
    const { at, legName } = state;
    const { outcome, pre, ctx, script } = execution;
    // B-134: the leg's end — its window's pushes are audited at the finish or the advance
    // below whatever the outcome was (a crashed or aborted leg can have pushed; a lost
    // lease still audits at its no-hand-off end; a `missing` leg never ran), and the read
    // happens AFTER the leg's close and hand-off have run — their pushes are the leg's
    // too, and reading before them left those outside every window.
    if (outcome.kind === 'lease-lost' || this.claimLost()) {
      // The group is dead; no close, no hand-off (R-BTN-24's resume record covers the leg).
      return await this.finish(claimId, { end_reason: 'released:lease-lost', reached: at, next: legName }, null);
    }
    const withdrawal = this.abortSignal()?.withdrawal;
    if (withdrawal) {
      return await this.finish(claimId, { end_reason: 'released:blocked', reached: at, next: legName,
        prerequisite: { kind: 'capability', ref: withdrawal.capability } }, await this.callHandoff(script, ctx), undefined, withdrawal);
    }
    if (outcome.kind === 'past-deadline') {
      const end_reason = this.abortSignal()?.reason ?? `suspended:${at}`;
      return await this.finish(claimId, { end_reason, reached: at, next: legName },
        await this.callHandoff(state.ranScript, state.ranCtx ?? {}, undefined, null, this.place.kept != null) ?? state.handoffUrl);
    }
    if (outcome.kind === 'missing') {
      this.o.log(`baton: the snapshot has no legs/${legName}.mjs — a script bug the test kit owns (§2d)`);
      return await this.finish(claimId, { end_reason: 'released:cannot-finish:transient', reached: at, next: legName }, null);
    }
    // A sidecar signal that landed mid-leg decides the end, whatever the script then says —
    // the leg stops at its next safe point (§6.13). A release may name the outcome the
    // finished leg reached, validated and closed like any result (R-BTN-83: a position not
    // in git is not reported); a regression rests at the leg's `from` whatever it said.
    const abort = this.abortSignal();
    if (abort) {
      let reached = at;
      let next: string | null = legName; // a give-up queues the leg itself (R-BTN-83)
      let closed: string | null | undefined = null;
      if (abort.signal === 'release' && abort.error == null && outcome.kind === 'ok') {
        const verdict = decide(outcome.result, course.graph, legName, at);
        if (!('bug' in verdict) && !(verdict.kind === 'suspend' && verdict.needs)) {
          try {
            await checkLegOutputs(this.checkout, course, legName, verdict.reached, (outcome.result as { outputs?: unknown }).outputs, state.reach, verdict.reached !== at || verdict.kind !== 'release');
            const close = await this.callClose(script, ctx, outcome.result);
            if (close === null || typeof close === 'string') closed = close;
          } catch { /* The delivered release stands, but invalid results do not close. */ }
        }
        if (closed != null && !('bug' in verdict)) {
          reached = verdict.reached;
          // A leg that finished queues a leg leaving where it rests — the script's own word
          // when it named one, nothing at an end station (R-BTN-83).
          next = verdict.kind === 'advance' ? verdict.leg : verdict.kind === 'done' ? null : verdict.next;
        }
      }
      const reason = abort.reason ?? `suspended:${at}`;
      // A released end points at no evidence (§6.5); the marker close wrote is in git.
      return await this.finish(claimId, { end_reason: reason, reached, ...(next != null ? { next } : {}), ...(abort.error ? { error: abort.error } : {}), ...(legName === 'review' && closed && /#(?:issuecomment|pullrequestreview)-\d+$/.test(closed) ? { verdict_ref: closed } : {}) }, await this.callHandoff(script, ctx));
    }
    if (outcome.kind === 'contract-input') {
      return await this.finish(claimId, { end_reason: 'released:cannot-finish:contract-input', reached: at, next: legName, ...(outcome.detail ? { detail: outcome.detail } : {}) }, null);
    }
    if (outcome.kind === 'session-failure') {
      await this.landReady();
      return await this.finish(claimId, { ...outcome.end, reached: at, next: legName }, null);
    }
    const observed = this.session?.observed;
    const sessionLost = () => observed?.lifecycle.loss && !this.claimLost() && !this.abortSignal();
    if (observed && sessionLost()) {
      return await this.finish(claimId, { ...this.lifecycleEnd(observed.lifecycle, 'leg', observed.brief, ticket, legName), reached: at, next: legName }, null);
    }
    if (outcome.kind === 'host-placement') {
      return await this.finish(claimId, { end_reason: HOST_PLACEMENT_END, reached: at, next: legName }, null);
    }
    if (outcome.kind === 'host-check') {
      this.hostCheck = outcome.check;
      return await this.finish(claimId, { end_reason: HOST_CHECK_END, reached: at, next: legName, detail: outcome.check.cause }, null);
    }
    if (outcome.kind === 'crashed') {
      // R-BTN-144 (B-170): the leg's own error text leaves masked — a provider-auth message
      // is the one that quotes the key. It was masked at its source too; this is the log.
      this.o.log(`baton: ${ticket}'s ${legName} failed (${maskLegOutput(outcome.error, this.legSecrets)})`);
      // B-256: the end carries the failure's last line — an agent stub's, the agent's own last
      // output — masked the same way and bounded to §9.4's detail, so Baton's record of a leg
      // that exited 0 with nothing done says what the agent said, after the sandbox is gone.
      const detail = failureDetail(outcome.error, this.legSecrets);
      // R-BTN-195: only a needs-person end with a route from this run's departure is a question.
      const personLeg = course.graph.legs.get(legName)?.needsPerson;
      const routesToPerson = outcome.errorType === 'error.needs-person' && personLeg != null && leaves(course.graph, personLeg, at);
      const message = routesToPerson && isFreeText(outcome.error) ? outcome.error : detail;
      await this.reportLegError(outcome.errorType, message, course, legName, ctx);
      const release = this.abortSignal();
      if (release) return await this.finish(claimId, { end_reason: release.reason ?? `suspended:${at}`, reached: at, next: legName, ...(release.error ? { error: release.error, detail: release.error.message.slice(0, END_DETAIL_MAX) } : {}) }, await this.callHandoff(script, ctx));
      return await this.finish(claimId, { end_reason: 'released:cannot-finish:transient', reached: at, next: legName, error: { type: 'error.transient', message: detail ?? 'The leg failed.' }, ...(detail != null ? { detail } : {}) }, await this.callHandoff(script, ctx));
    }
    const result = outcome.result;
    state.session = typeof (result as { session?: unknown } | null)?.session === 'string'
      ? (result as { session: string }).session : state.session;
    const verdict = decide(result, course.graph, legName, at);
    if ('bug' in verdict) {
      this.o.log(`baton: ${ticket}'s ${legName} script bug: ${maskLegOutput(verdict.why, this.legSecrets)}`);
      return await this.finish(claimId, { end_reason: `suspended:${verdict.reached}`, reached: verdict.reached, next: verdict.next }, await this.callHandoff(script, ctx, verdict.why));
    }
    // R-BTN-83: `close` writes the closing marker from the validated result before anything
    // is reported; a suspension or release follows with `handoff`, so it can cite the position.
    try {
      if (verdict.kind === 'suspend' && verdict.needs?.some(({ text }) => maskLegOutput(text, this.legSecrets) !== text)) {
        throw new Error('an outside need must not carry a credential');
      }
      const completed = !(verdict.kind === 'suspend' && verdict.needs) && (verdict.reached !== at || verdict.kind !== 'release');
      await checkLegOutputs(this.checkout, course, legName, verdict.reached, (result as { outputs?: unknown }).outputs, state.reach, completed);
    } catch (e) {
      const detail = failureDetail(msg(e), this.legSecrets);
      return await this.finish(claimId, { end_reason: 'released:cannot-finish:contract-output', reached: at, next: legName, ...(detail ? { detail } : {}) }, await this.callHandoff(script, ctx));
    }
    const closed = verdict.kind === 'suspend' && verdict.needs ? null : pre ? pre.closed : await this.callClose(script, ctx, result, (type, error) =>
      this.reportLegError(type, failureDetail(error, this.legSecrets), course, legName, ctx));
    if (closed !== null && typeof closed !== 'string') {
      if (closed && !this.claimLost() && !this.abortSignal()) {
        return await this.finish(claimId, { ...this.lifecycleEnd(closed.lifecycle, 'leg', closed.brief, ticket, legName), reached: at, next: legName }, null);
      }
      const release = this.abortSignal();
      return await this.finish(claimId, { end_reason: release?.reason ?? 'released:cannot-finish:transient', reached: at, next: legName,
        ...(release?.error ? { error: release.error, detail: release.error.message } : {}) }, await this.callHandoff(script, ctx));
    }
    if (verdict.kind !== 'release' && this.executor.api === 2) this.host.legSucceeded?.(this.lifecycleKey(ticket, legName));
    if (verdict.kind === 'done') {
      // A done end carries no hand-off (R-BTN-44 writes one for suspensions and releases);
      // the closing marker and the resume record are its record.
      const done = { end_reason: 'done', reached: verdict.reached, ...(verdict.next !== undefined ? { next: verdict.next } : {}), ...(verdict.detail ? { detail: verdict.detail } : {}), ...(verdict.outputs ? { outputs: verdict.outputs } : {}), ...(closed ? { ended_at_sha: closed } : {}) };
      return await this.finish(claimId, done, null, () => this.callHandoff(script, ctx));
    }
    const next = verdict.kind === 'advance' ? verdict.leg : verdict.kind === 'suspend' ? verdict.next : null;
    const person = next != null && course.graph.legs.get(next)?.person ? next : null;
    // R-BTN-83 (S-BTN-390): the end can settle an unqueued arrival only after it is recorded.
    const unqueuedArrival = verdict.kind === 'suspend' && next == null && verdict.reached !== at
      && !course.graph.ends.has(verdict.reached) && !course.graph.legs.get(legName)?.reconciles;
    if ((verdict.kind === 'advance' || verdict.kind === 'suspend') && (person != null || unqueuedArrival)) {
      this.auditLeg();
      const arrival = await this.advance(claimId, { reached: verdict.reached, ...(person != null ? { next: person } : {}), outputs: verdict.outputs,
        ...(closed ? { evidence: closed } : {}), ...(this.legSessionUrl ? { session_url: this.legSessionUrl } : {}),
        ...(this.pendingScope ? { scope_exceeded: { actions: this.pendingScope, dropped: this.scopeOverflow } } : {}) }, at);
      if (!('settle' in arrival)) {
        this.pendingScope = null;
        this.scopeOverflow = 0;
        return await this.finish(claimId, { end_reason: `suspended:${verdict.reached}`, reached: verdict.reached, next: person,
          ...(closed && (unqueuedArrival || /^[a-f0-9]{40}$/.test(closed)) ? { ended_at_sha: closed } : {}),
          ...(verdict.kind === 'suspend' && verdict.detail ? { detail: verdict.detail } : {}) }, await this.callHandoff(script, ctx));
      }
      // An older/refusing Baton did not record the arrival; do not report it again as an end.
      return await this.finish(claimId, { ...arrival.settle, ...(!String(arrival.settle.end_reason).startsWith('released:')
        ? { end_reason: `suspended:${at}`, reached: at, next: legName, outputs: undefined, ended_at_sha: undefined } : {}) }, await this.callHandoff(script, ctx));
    }
    if (verdict.kind === 'suspend' || verdict.kind === 'release') {
      const reason = verdict.kind === 'suspend' ? `suspended:${verdict.reached}` : `released:${verdict.reason}`;
      // §6.5: only a completed end points at its evidence — a released end carries none.
      return await this.finish(claimId, {
        end_reason: reason, reached: verdict.reached, next: verdict.next,
        ...(verdict.kind === 'suspend' && verdict.needs ? { needs: verdict.needs } : {}),
        ...(verdict.kind === 'suspend' && verdict.outputs ? { outputs: verdict.outputs } : {}),
        ...(verdict.kind === 'suspend' && verdict.detail ? { detail: verdict.detail } : {}),
        ...(verdict.kind === 'suspend' && closed ? { ended_at_sha: closed } : {}),
        ...(verdict.kind === 'suspend' && closed && verdict.reached === at
          && (result as { finished_self_loop?: unknown }).finished_self_loop === true ? { finished_self_loop: true } : {}),
        ...(verdict.kind === 'release' && legName === 'review' && closed && /#(?:issuecomment|pullrequestreview)-\d+$/.test(closed) ? { verdict_ref: closed } : {}),
      }, await this.callHandoff(script, ctx));
    }
    return await this.advanceLeg(claimId, ticket, prepared, state, execution, verdict, result, closed);
  }

  private async advanceLeg(claimId: number, ticket: string, prepared: PreparedClaim, state: LegProgress, execution: LegExecution,
    verdict: Extract<ReturnType<typeof decide>, { kind: 'advance' }>, result: unknown, closed: string | null): Promise<ClaimOutcome | null> {
    const { course } = prepared;
    const { legName, handoffUrl } = state;
    const { ctx, script, run } = execution;
    // The go-on decision: the advance carries the result's bars on the edge (R-BTN-63) and
    // the evidence `close` wrote; it finishes this leg and starts the next. The finished leg
    // joins the evidenced path only now — the next leg's run number counts what ran. Its
    // scope audit (B-134) reports here, on the advance that finishes it — read after the
    // close, above, so the evidence push is in the window too.
    // B-106 (R-BTN-178): the lock of a leg the next one requires is taken before the advance
    // is sent; one this runner cannot take suspends the claim rather than sending it, the
    // finished leg's evidence already in git (R-BTN-121, R-BTN-71).
    // S-BTN-63 (B-30): distinguish a closed self-loop from abandoning the run at its start.
    const loopEnd = closed && verdict.reached === state.at ? { finished_self_loop: true, ended_at_sha: closed } : {};
    const suspendHere = async () => this.finish(claimId, {
      end_reason: `suspended:${verdict.reached}`, reached: verdict.reached, next: verdict.leg,
      ...(verdict.outputs ? { outputs: verdict.outputs } : {}), ...loopEnd, ...(closed ? { ended_at_sha: closed } : {}),
    }, await this.callHandoff(script, ctx) ?? handoffUrl);
    const bounds = this.o.bounds;
    if (this.pastRunDeadline() || (bounds?.legs && !bounds.legs.includes(verdict.leg))
      || state.starts >= (bounds?.maxLegs ?? 8)) return await suspendHere();
    const unsupported = unsupportedScript(course.scripts.get(verdict.leg), 'claim');
    if (unsupported != null) {
      // Starting the next leg and finishing this one would be a single advance. Suspend with
      // the completed work first; the next claim checks the incompatible leg before it starts.
      this.o.log(maskLegOutput(`baton: ${ticket}'s ${verdict.leg} requires ${JSON.stringify(unsupported)}; suspending at ${verdict.reached}`, this.legSecrets));
      return await suspendHere();
    }
    const locked = await this.host.ensureLegLocks(this, verdict.leg, course);
    if (this.claimLost()) return await this.finish(claimId, { end_reason: 'released:lease-lost', reached: state.at, next: legName }, null);
    if (!locked) return await suspendHere();
    this.auditLeg();
    // R-BTN-113 (B-4): the advance that finishes the leg carries its session link beside the
    // beats — the last word for the finished run, as the end's is for a claim's last one.
    const keepSession = Boolean(this.session && script);
    const answer = await this.advance(claimId, { reached: verdict.reached, leg: verdict.leg, bars: verdict.bars, ...(verdict.outputs ? { outputs: verdict.outputs } : {}), ...(closed ? { evidence: closed } : {}), ...(this.legSessionUrl != null ? { session_url: this.legSessionUrl } : {}), ...(this.pendingScope ? { scope_exceeded: { actions: this.pendingScope, dropped: this.scopeOverflow } } : {}), ...this.runInputsReport(prepared.read) }, verdict.reached, keepSession);
    // The parked report is cleared only when the advance DELIVERED it: a refused advance
    // (§6.13, settled below) never reached the core's report handling, and the end that
    // settles the claim carries it instead — the report rides "the advance or end that
    // finishes the leg", whichever one it turns out to be.
    if (!('settle' in answer)) {
      this.pendingScope = null;
      this.scopeOverflow = 0;
    }
    // 2026-10-24: the advance trail — every finished leg names where it landed and what it
    // queued, so a suspension or an odd end position reads as a trail, not a riddle. B-108:
    // a leg whose agent a bound concluded says so — the how-ended of the wait is the log's.
    const howEnded = typeof (result as { conclusion?: { cause?: unknown } } | null)?.conclusion?.cause === 'string' ? ` — the agent ${(result as { conclusion: { cause: string } }).conclusion.cause}` : '';
    this.o.log(`baton: ${ticket}'s ${legName} finished: reached ${verdict.reached}, next ${'settle' in answer ? 'the end' : verdict.leg} (run ${run} of ${course.graph.legs.get(legName)?.maxRuns ?? 1})${howEnded}`);
    if ('settle' in answer) {
      if (answer.deadline) return await suspendHere();
      const end = answer.settle.end_reason === `suspended:${verdict.reached}` ? { ...answer.settle, ...loopEnd } : answer.settle;
      return await this.finish(claimId, end, await this.callHandoff(script, ctx) ?? handoffUrl);
    }
    state.starts++;
    state.gitPath = [...state.gitPath, { leg: legName, reached: verdict.reached, ...(closed ? { evidence: closed } : {}) }];
    state.at = answer.station ?? verdict.reached;
    state.nextLegs = answer.next ?? state.nextLegs;
    state.advice = answer.advice ?? state.advice;
    state.resolvedInputs = answer.inputs ?? [];
    state.runId = typeof answer.run_id === 'string' ? answer.run_id : null;
    // Retire the old run's control channel and link, not its checkout. A wait or drain
    // before the next leg starts still calls handoff in this session (S-BTN-210).
    this.legChannel?.close();
    this.legChannel = null;
    this.legSessionUrl = null;
    this.legSessionJoin = null;
    this.sessionLinkLanded = false;
    state.run = typeof answer.run === 'number' ? answer.run : null;
    this.legSeq = typeof answer.seq === 'number' ? answer.seq : null;
    state.legName = verdict.leg;
    state.handoffUrl = null;
    state.resume = null;
    if (this.session && script) {
      const kept = { script, leg: state.legName, at: state.at, next: state.nextLegs,
        runId: state.runId, seq: this.legSeq, run: state.run, inputs: state.resolvedInputs, since: this.o.now(),
        ...(this.state.installed && this.o.readExecutorReceipt ? { advance_at: this.advanceSentAt, advice: state.advice, evidence: closed ?? undefined } : {}) };
      if (this.place.handle) {
        this.place = { ...this.place, kept, operation: undefined, channel_result: undefined, exec_result: undefined, hook_results: undefined };
        this.host.savePlace(this);
      } else {
        this.persistPlace(this.session.handle, legName, ctx, kept);
      }
    }
    return null;
  }

  private async cleanupClaim(prepared: PreparedClaim): Promise<void> {
    this.wakeWait();
    await this.stopSession('claim-ended');
    this.dropReviewTicket();
    this.legChannel?.close();
    this.legChannel = null;
    this.legSessionUrl = null;
    this.legSessionJoin = null;
    this.legSeq = null;
    this.legReady = null;
    this.legFinishedSeq = null;
    this.inflight = null;
    this.pendingAbort = null;
    dropCourse(prepared.course.scratch);
    rmSync(prepared.scratch, { recursive: true, force: true });
  }

  /** B-190 (R-BTN-82, R-BTN-84): what each advance reports of the run it starts — the claim's
   *  recorded ticket read (`version` and `read_digest`, absent when the source declared no way of
   *  reading or the board held no version), the resolved inputs (none until R-BTN-82's resolution
   *  hands the runner any), and the home checkout's head: where replay checks the ticket's code
   *  out. Reported at the run's start, stored in `leg_run_inputs` and on the run's row. */
  private runInputsReport(read: { version: string; read_digest: string } | null): { run_inputs: { ticket?: { version: string; read_digest: string }; inputs: [] }; head_sha: string | null } {
    const head = readHead(this.checkout);
    return {
      run_inputs: { ...(read ? { ticket: read } : {}), inputs: [] },
      head_sha: /^[0-9a-f]{40}$/.test(head) ? head : null,
    };
  }

  /** One `advance`, its refusal settled by §6.13: off-graph ends `released:course-changed`; an
   * `entry` refusal (R-BTN-109) ends `released:cannot-finish:contract-output`; a delivered
   * deadline ends `released:leg-timeout` (R-BTN-90); a bounded claim's passed run deadline
   * suspends at the station the claim reached; other refusals suspend. */
  private async advance(claimId: number, body: { leg?: string; next?: string; reached?: string; bars?: string[]; evidence?: string; outputs?: unknown[]; run_inputs?: { ticket?: { version: string; read_digest: string }; inputs: unknown[] }; head_sha?: string | null; session_url?: string; local_order?: { by: string; ran_at: string } }, fallbackStation: string, checkpointKept = false): Promise<AdvanceAnswer | { settle: Record<string, unknown>; deadline?: true }> {
    // R-BTN-202 (B-248): the advance that finishes a leg run under a local order says who gave
    // it — once; a refused advance's settling end carries it instead (`finish`).
    if (this.localOrder && body.reached) {
      body = { ...body, local_order: this.localOrder };
    }
    const until = this.o.bounds?.until;
    const expired = () => ({ deadline: true as const, settle: { end_reason: `suspended:${fallbackStation}`, reached: fallbackStation, next: body.leg } });
    if (this.pastRunDeadline()) return expired();
    try {
      this.advanceSentAt = this.o.now();
      const request = { ...body, ...(until != null ? { start_before: until } : {}) };
      if (this.place.arrival && this.place.arrival.run_id === this.place.run_id &&
        !body.leg && body.reached === this.place.arrival.station) return { ok: true, station: body.reached };
      const operation = this.beginOperation('advance', request, this.place.run_id ?? null, undefined,
        checkpointKept ? this.inflight?.course.scripts.get(this.place.leg ?? '') ?? undefined : undefined);
      const answer = await this.o.api.advance(claimId, { ...request, ...(operation ? { operation_id: operation.id } : {}) });
      // When chaining in a kept session, commit the answer as the successor checkpoint.
      // A standalone answered advance is not a resumable phase.
      if (!checkpointKept) this.answerOperation(operation, answer, !body.leg && body.reached && operation?.run_id
        ? { arrival: { station: body.reached, run_id: operation.run_id } } : undefined);
      if (body.local_order) this.localOrder = null;
      return answer;
    } catch (e) {
      if (!(e instanceof BatonRefusal) || (this.place.operation?.kind === 'advance' && batonUnreachable(e))) throw e;
      if (e.ruleCode === 'run-deadline') {
        this.advanceRefusal = e;
        return expired();
      }
      if (e.ruleCode === 'leg-timeout') return { settle: { end_reason: 'released:leg-timeout' } };
      const kind = refusalKind(e.ruleCode);
      if (kind === 'course-changed') {
        return { settle: { end_reason: 'released:course-changed', reached: body.reached ?? fallbackStation, ...(body.leg ? { next: body.leg } : {}) } };
      }
      // The leg's outputs did not meet its arrival: the leg is given up where the claim rests.
      if (kind === 'contract-output') return { settle: this.outputRefusalFor(claimId)(e, body.outputs) };
      // The suspension arrives where the advance would have (R-BTN-109): its outputs go with it,
      // so a refusal for any other reason still suspends rather than failing the entry (3-r3-2).
      this.advanceRefusal = e;
      return { settle: { end_reason: `suspended:${body.reached ?? fallbackStation}`, reached: body.reached ?? fallbackStation, next: body.leg, ...(body.outputs ? { outputs: body.outputs } : {}), ...(body.evidence ? { ended_at_sha: body.evidence } : {}) } };
    }
  }

  /** Hold a short wait (R-BTN-40): each beat re-reads the snapshot's legs; 30 minutes spends it.
   * A beat that brought no reading (the fallback timeout) settles nothing — only the clock — and
   * a signal that landed while no leg ran aborts the wait, honoured by the caller. */
  private pastRunDeadline(): boolean {
    return this.o.bounds?.until != null && this.o.now() >= this.o.bounds.until;
  }

  private async waitOut(leg: string, course: CourseLoad, interrupted: () => boolean, loss: AbortSignal | undefined, since: number): Promise<boolean> {
    const wake = () => this.wakeWait();
    const drain = this.host.stopWaiting;
    drain?.addEventListener('abort', wake);
    loss?.addEventListener('abort', wake);
    try {
      while (!interrupted() && !this.pastRunDeadline() && !shortWaitSpent(since, this.o.now())) {
        const shown = await new Promise<NextLegs | null>((resolve) => {
          const inflight = this.inflight;
          if (!inflight) return resolve(null);
          const done = (next: NextLegs | null) => {
            clearTimeout(timer);
            const i = inflight.waiters.indexOf(done);
            if (i !== -1) inflight.waiters.splice(i, 1);
            resolve(next);
          };
          // Keep the process alive while neither the unref'd heartbeat nor a leg child can (S-BTN-201).
          const timer = setTimeout(() => done(null), this.o.beatEvery);
          inflight.waiters.push(done);
        });
        if (shown == null) continue;
        const state = waitState(shown, leg, course.graph.shortWaits);
        if (state !== 'short') return state === 'run';
      }
      return false;
    } finally {
      drain?.removeEventListener('abort', wake);
      loss?.removeEventListener('abort', wake);
    }
  }

  private async runLeg(course: CourseLoad, leg: string, ctx: Record<string, unknown>, scratch: string): Promise<LegOutcome> {
    const script = course.scripts.get(leg);
    if (script == null) return { kind: 'missing' };
    if (this.pastRunDeadline()) return { kind: 'past-deadline' };
    if (course.graph?.legs.get(leg)?.readsOnly) {
      ctx.reads_only = true;
      ctx.review_store = this.o.home;
    }
    const agentActivity = this.o.agentActivity?.(this.checkout);
    const tag = randomBytes(4).toString('hex');
    // R-BTN-107 (B-184): the session key — its run id's first session, or a tag when the advance
    // named none.
    const sessionId = typeof ctx.run_id === 'string' ? `${ctx.run_id}.r0` : `leg-${tag}`;
    // B-234 (R-BTN-106, R-BTN-195): the leg run's channel — one Unix socket beside the state
    // file, mode 0600, its address the session's BATON_SOCKET, where a raise is answered and a
    // joinable session posts its ending. The previous run's channel, if it is still up (its
    // session lives on for the close and hand-off), comes down first.
    this.legChannel?.close();
    this.legChannel = null;
    this.legSessionUrl = null;
    this.legSessionJoin = null;
    this.sessionLinkLanded = false;
    let channel: LegChannel | null = null;
    try {
      channel = await LegChannel.serve(channelPath(this.o.stateFile, sessionId, this.state.installed));
    } catch (e) {
      this.o.log(`baton: the leg's channel could not serve (${msg(e)}) — the leg runs with no way to raise (R-BTN-106)`);
    }
    if (channel) {
      this.legChannel = channel;
      // B-188: the channel's requests are this claim's, whatever context the socket calls from.
      channel.listen(this.channelHandler(course, leg, ctx));
    }
    // Detached: its own process group, so a lost lease kills the leg and everything it started
    // (§6.13) without touching the runner. The env names the parent every leg session checks
    // (BATON_PARENT — such a session never claims; BATON_STATE — the fence and the spool).
    const maskEnv = this.o.maskEnv ?? [];
    const childEnv: Record<string, string | undefined> = {
      ...this.baseEnv(),
      // Stubs that bound diagnostics must mask before truncating, not only at the runner sink.
      [LEG_MASK_ENV]: JSON.stringify(maskEnv),
      // R-BTN-144 (B-185): the run's id, and its session — `<run_id>.r0`, the first session;
      // a refresh (R-BTN-123, B-12) counts on from there. Absent when the advance named none.
      ...(typeof ctx.run_id === 'string' ? { BATON_RUN_ID: ctx.run_id, BATON_SESSION_ID: `${ctx.run_id}.r0` } : {}),
      // B-83: the harness command of `--harness`, for a stub whose snapshot's settings name no
      // agent_command — a fill for an absence, never an override.
      ...(this.o.agentCommand ? { BATON_AGENT_COMMAND: this.o.agentCommand } : {}),
      // Verbose: the stub reports the agent_command it resolved on stderr, which the runner
      // then drains below — the one place the actual local command completing the leg is
      // known (it is resolved at the claim's snapshot, not here).
      ...(this.o.verbose ? { BATON_VERBOSE: '1' } : {}),
      // The claim's own `default_branch` (B-96): the environment form, for a stub whose close
      // runs in the leg child. The close the RUNNER calls gets the same value through `ctx`
      // (`runLeg`'s context), which is the primary path (round 4).
      ...(typeof ctx.default_branch === 'string' && ctx.default_branch !== '' ? { BATON_DEFAULT_BRANCH: ctx.default_branch } : {}),
      // B-234 (R-BTN-106): the leg's channel, its address as the session's CLI reads it.
      BATON_SOCKET: channel?.path,
    };
    // R-BTN-107 (B-184): the leg runs in a session of the executor the host chose, keyed by its
    // run id's first session; the previous leg's session goes first (its close and hand-off ran).
    await this.stopSession('next-leg');
    if (this.place.kept && this.place.handle) {
      return { kind: 'session-failure', end: { end_reason: 'released:cannot-finish:transient' } };
    }
    this.dropReviewTicket();
    if (this.pastRunDeadline()) return { kind: 'past-deadline' };
    const env = Object.fromEntries(Object.entries(childEnv).filter((e): e is [string, string] => typeof e[1] === 'string'));
    // R-BTN-144 class 7 (B-170): the leg's masked set is computed once, here, from the environment
    // the leg is given — every variable whose name says a secret, and every name `runner.json`
    // `mask_env` lists. The environment spreads the runner's own, so the host's values are in it;
    // a non-secret that matches is masked too (a readable log line lost, nothing else), and a
    // value under 8 bytes is not masked at all (said once under --verbose). The set is the
    // Runner's, not the call's: the close and handoff that follow run in the leg's session, and
    // what a leg's own failure says reaches this log after its stream closed.
    // `mask_env` names every other environment it reaches: a name the host keeps under no
    // ending (a provider's key in `ANTHROPIC_API_KEY`, say) stays masked when a repository's
    // environment spells it too.
    this.legSecrets = this.maskValues(env);
    if (this.claimLost()) return { kind: 'lease-lost' };
    const needs = (course.graph?.legs.get(leg)?.requires ?? []).filter(isInferenceNeed);
    const probeBrief: ProbeBrief = {
      snapshot_sha: String((ctx.snapshot as { sha?: string })?.sha ?? ''), needs,
      ...(typeof ctx.passes === 'number' && ctx.passes > 1 ? { passes: ctx.passes } : {}),
    };
    const ticket = String((ctx.ticket as { id?: string })?.id ?? '');
    const lifecycle = this.observeSession(ticket, true);
    const lifecycleFailure = (): LegOutcome => ({ kind: 'session-failure', end: this.lifecycleEnd(lifecycle, 'leg', probeBrief, ticket, leg) });
    let handle: Handle;
    try {
      // R-BTN-183: ordinary sessions can write claim scratch. Give only this review session
      // a fresh directory, populated from the runner's private bytes after its predecessor stops.
      if (ctx.reads_only === true && typeof this.verifiedTicketText === 'string') {
        this.reviewTicketDir = claimScratch();
        const file = join(this.reviewTicketDir, 'ticket.md');
        writeFileSync(file, this.verifiedTicketText, { mode: 0o600 });
        ctx.ticket = { ...ctx.ticket as object, file };
      }
      const paths = [scratch, course.scratch];
      if (ctx.reads_only === true) {
        if (this.reviewTicketDir) paths.push(this.reviewTicketDir);
        if (this.o.home !== this.checkout) paths.push(this.o.home);
      } else {
        // An upgraded pathless claim can still refer to its original ordinary scratch directory.
        const ticketFile = (ctx.ticket as { file?: string })?.file;
        if (ticketFile && dirname(ticketFile) !== scratch) paths.push(dirname(ticketFile));
      }
      if (this.state.installed && this.o.readExecutorReceipt) {
        this.place = { dispatch_bounds: this.place.dispatch_bounds, run_id: typeof ctx.run_id === 'string' ? ctx.run_id : null,
          seq: this.legSeq, leg, leg_started_at: this.inflight?.legAt, at: String((ctx.claim as { station?: unknown })?.station ?? ''),
          ctx, review_ticket_dir: this.reviewTicketDir };
      }
      handle = await this.startSession('leg', {
        session_id: sessionId, ...(typeof ctx.run_id === 'string' ? { run_id: ctx.run_id } : {}), ticket, leg,
        ...probeBrief, paths, env,
        channel: channel ? channel.path : null,
        ...(typeof ctx.deadline_at === 'number' ? { deadline_at: ctx.deadline_at } : {}),
        // R-BTN-107: the brief carries the leg's autonomy as a hint — the raise check below is
        // what enforces it, whatever the executor does with the hint.
        autonomous: course.graph?.legs.get(leg)?.autonomous === true,
        ...(ctx.reads_only === true ? { reads_only: true } : {}),
      }, lifecycle);
    } catch (e) {
      this.dropReviewTicket();
      // The leg's own failure text leaves masked, whatever of it the executor quoted.
      channel?.close();
      if (this.legChannel === channel) this.legChannel = null;
      if (this.executor.api === 2) { await this.landReady(); return lifecycleFailure(); }
      if (isPlacementFailure(e)) return { kind: 'host-placement' };
      return { kind: 'host-check', check: this.sessionCheck('leg', e, probeBrief) };
    }
    const effectiveEnv = { ...env, ...builtinSessionRoutes(handle) };
    this.legSecrets = this.maskValues(effectiveEnv);
    if (this.o.verbose) {
      const short = Object.keys(effectiveEnv).filter((n) => (maskEnv.includes(n) || namesASecret(n)) && Buffer.byteLength(effectiveEnv[n], 'utf8') < MIN_SECRET_BYTES);
      if (short.length) this.o.log(`baton: ${leg}'s ${short.join(', ')} ${short.length === 1 ? 'is' : 'are'} under ${MIN_SECRET_BYTES} bytes, so not masked (R-BTN-144)`);
    }
    const sink = this.legSink(this.legSecrets);
    const runCtx = agentActivity ? { ...ctx, agent_activity: agentActivity } : ctx;
    // R-BTN-113: an executor whose handle names its session's link — the runner reports it on
    // every beat and the raise check reads it as the run's link.
    if (typeof handle.link === 'string' && handle.link !== '') {
      this.legSessionUrl = handle.link;
      this.sessionLinkSeq++;
    }
    this.legSessionJoin = sessionJoinOf(handle);
    // R-BTN-195: the ending a joinable session posts on its channel — `end(handle)` resolves at
    // it (R-BTN-107), so the runner hands it to the session.
    handle.posted = channel ? channel.posted : null;
    this.session = { handle, checkout: this.checkout, ...(this.executor.api === 2 ? { observed: { lifecycle, brief: probeBrief } } : {}) };
    // R-BTN-72 (B-188): what a restart within the lease reattaches with — the run, the
    // executor's handle (its data) and the leg's place.
    this.persistPlace(handle, leg, ctx);
    // R-BTN-113/R-BTN-195 (B-234): Baton holds the link before the leg can ask a person into
    // its session — a beat carrying this run's link answers first, so the leg's first
    // `interact` cannot race the beat that lands it. Raised before any beat carried the link,
    // the report would reach Baton only to be refused there (`invalid-params`), its reason
    // lost to the leg; the raise check refuses on the channel until the link has landed.
    if (!this.claimLost() && this.legSessionUrl != null) await this.landSessionLink();
    await this.landReady();
    if (this.claimLost()) {
      await this.stopSession('lease-lost');
      return { kind: 'lease-lost' };
    }
    if (this.o.verbose) this.o.log(`baton: ${leg} runs: node ${basename(LEG_PROCESS)} run ${basename(script)} (session ${sessionId}, executor ${this.executor.source})`);
    // The stub cannot observe a pending harness question or its answer (R-BTN-195).
    // Give it potential eligibility: a cadence beat can still land the link if startup failed.
    // The actual raise is checked separately against the link Baton already holds.
    const canInteract = channel != null && checkRaise('interact', course.graph?.conditionTypes ?? new Map(), this.raisePolicy(course, leg, this.legSessionUrl)).ok;
    if (this.pastRunDeadline()) {
      await this.stopSession('run-deadline');
      return { kind: 'past-deadline' };
    }
    if (lifecycle.loss) return lifecycleFailure();
    let running: Running;
    try { running = this.wrapperCall(handle, 'run', script, [{ ...runCtx, can_interact: canInteract }], undefined, () => sink); }
    catch (e) {
      sink.release();
      if (this.executor.api === 2) return lifecycle.loss ? lifecycleFailure() : { kind: 'crashed', error: msg(e) };
      return { kind: 'host-check', check: this.sessionCheck('leg', e, probeBrief, authStatus(e) == null ? 'wrapper' : 'authentication') };
    }
    const outcome = await this.awaitLeg(leg, handle, channel, running, sink, probeBrief, lifecycle);
    const operation = this.place.operation;
    if (operation?.kind === 'exec') {
      const saved = outcome.kind === 'ok' ? boundedResult(outcome.result) : undefined;
      this.answerOperation(operation, saved, saved && operation.run_id ? { exec_result: { run_id: operation.run_id, ...saved } } : undefined);
    }
    if (lifecycle.loss && !this.claimLost() && !this.abortSignal()) return lifecycleFailure();
    return outcome;
  }

  private async awaitLeg(leg: string, handle: Handle, channel: LegChannel | null, running: Running, sink: ReturnType<ClaimRun['legSink']>, probeBrief: ProbeBrief, lifecycle: SessionLifecycle): Promise<LegOutcome> {
    const inflight = this.inflight!;
    inflight.child = { running };
    // The call is over: the stream's held tail may leave with the outcome the wrapper prints last.
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      sink.release();
    };
    let done = false;
    const exited = running.result.then((r) => {
      // R-BTN-144 (B-170): the call is over — its held tail goes, before the outcome may be read.
      release();
      done = true;
      return r;
    }, (e: unknown) => {
      release();
      done = true;
      return e instanceof Error ? e : new Error(msg(e));
    });
    // R-BTN-195: a joinable session can post the result before the session exits.
    const postedRace = channel?.posted.then((ending) => ({ posted: ending }));
    // A signal that landed while the session ran on: a normal leg takes its release at the next
    // safe point and the call exits by itself, so the race is only woken after a grace — a
    // joinable session nobody ends (unjoined, unreleased-acknowledged) is the one left hanging,
    // and the loop's release ends it (R-BTN-90's `leg-timeout` the unjoined ask's own end).
    let signalTimer: ReturnType<typeof setInterval> | undefined;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let leaseTimer: ReturnType<typeof setInterval> | undefined;
    const signalled = new Promise<'signal'>((resolve) => {
      const timer = signalTimer = setInterval(() => {
        if (this.pendingAbort == null) return;
        clearInterval(timer);
        graceTimer = setTimeout(() => resolve('signal'), this.o.signalGraceMs ?? SIGNAL_GRACE_MS);
        graceTimer.unref?.();
      }, Math.min(100, this.o.beatEvery));
      timer.unref?.();
    });
    const lost = new Promise<'lease-lost'>((resolve) => {
      const timer = leaseTimer = setInterval(() => {
        // R-BTN-26: the fence computes the lease itself from the state file — the wall clock
        // against `last_ok` — never trusting only the sidecar's flag.
        if ((!this.offline && leaseLostFrom(this.state.get(), this.o.now())) || this.claimLost() || this.host.isStopping()) {
          clearInterval(timer);
          resolve('lease-lost');
        }
      }, Math.min(200, this.o.beatEvery));
      timer.unref?.();
    });
    let termination: void | 'signal' | 'lease-lost' | 'ended';
    try {
      const interrupts = [lost, lifecycle.lost, signalled];
      const winner = await Promise.race([exited, ...interrupts, ...(postedRace ? [postedRace] : [])]);
      if (winner && typeof winner === 'object' && 'posted' in winner && !done && !this.claimLost() && !lifecycle.loss) {
        // R-BTN-107/R-BTN-195: the result was posted, but the joinable session might still
        // be open. Keep watching the same lease, signal and loss paths while end settles.
        const ended = this.executor.end(handle).catch((e) => this.o.log(`baton: the executor's end failed (${msg(e)})`)).then(() => 'ended' as const);
        termination = await Promise.race([ended, ...interrupts]);
        if (termination === 'ended' && !lifecycle.loss && !this.claimLost()) {
          await this.stopSession('leg-result');
          inflight.child = null;
          release();
          this.o.log(`baton: ${inflight.ticket}'s ${leg} ended at the result posted on its channel — the session is stopped (R-BTN-195)`);
          return { kind: 'ok', result: winner.posted.result };
        }
      } else {
        termination = winner === 'signal' || winner === 'lease-lost' ? winner : undefined;
      }
    } finally {
      clearInterval(signalTimer);
      clearTimeout(graceTimer);
      clearInterval(leaseTimer);
    }
    if (lifecycle.loss && termination !== 'lease-lost') {
      if (!done) this.killLeg();
      inflight.child = null;
      release();
      return { kind: 'crashed', error: 'the executor lost the session' };
    }
    if (termination !== 'lease-lost' && (termination === 'signal' || !done) && this.abortSignal() != null && !this.claimLost()) {
      // A release (including a deadline, R-BTN-90) interrupted the session. Kill and stop it,
      // then let the loop's abort branch end the claim with the signal's reason.
      const signal = this.abortSignal()!;
      this.killLeg();
      await this.stopSession(`signal:${signal.signal}`);
      inflight.child = null;
      release();
      return { kind: 'crashed', error: `the leg's session was asked to stop (${signal.reason ?? signal.signal}) and neither exited nor posted its result` };
    }
    if (!done || this.claimLost() || termination === 'lease-lost') {
      // The lease went (or the runner stops): kill the leg at once, no hand-off — the resume
      // record covers it (R-BTN-24) — and stop its session.
      this.killLeg();
      inflight.child = null;
      release();
      await this.stopSession('lease-lost');
      return { kind: 'lease-lost' };
    }
    // A leg's end is its whole group's end whatever ended it (R-BTN-72, S-BTN-200): the
    // executor's call kills what it left behind; the session lives on for close and hand-off.
    const exit = await exited;
    inflight.child = null;
    if (exit instanceof Error) return { kind: 'crashed', error: exit.message };
    if (this.executor.api !== 2 && (exit.authStatus === 401 || exit.authStatus === 403)) {
      return { kind: 'host-check', check: this.sessionCheck('leg', { status: exit.authStatus }, probeBrief, 'authentication') };
    }
    const out = wrapperOutcome(exit.stdout);
    if (out == null) {
      if (this.executor.api !== 2 && !this.abortSignal() && !await this.wrapperHealthy(handle)) {
        return { kind: 'host-check', check: this.sessionCheck('leg', null, probeBrief, 'wrapper') };
      }
      return { kind: 'crashed', error: 'the leg wrote no result' };
    }
    // A crashed leg's error is its own text (the thrown message the wrapper printed), masked
    // here — where the set lives — so the log it reaches carries no literal of the leg's env.
    return out.ok ? { kind: 'ok', result: out.result } : { kind: 'crashed', error: maskLegOutput(out.error ?? 'the leg script failed', this.legSecrets), errorType: out.errorType };
  }

  private handleData(handle: Handle): Record<string, unknown> | null {
    try {
      return JSON.parse(JSON.stringify({ ...handle, posted: undefined })) as Record<string, unknown>;
    } catch {
      return null; // a handle that is not data: nothing a restart could reattach with
    }
  }

  /** R-BTN-72 (B-188): the running leg's place in the state file, for a reattach. */
  private persistPlace(handle: Handle, leg: string, ctx: Record<string, unknown>, kept?: PersistedClaim['kept']): void {
    this.place = {
      dispatch_bounds: this.place.dispatch_bounds,
      run_id: typeof ctx.run_id === 'string' ? ctx.run_id : null, seq: this.legSeq, leg,
      leg_started_at: this.inflight?.legAt,
      at: String((ctx.claim as { station?: unknown } | undefined)?.station ?? ''), handle: this.handleData(handle), ctx,
      ...(this.reviewTicketDir ? { review_ticket_dir: this.reviewTicketDir } : {}),
      ...(kept ? { kept } : {}),
      ...(this.place.operation?.kind === 'start' && this.place.operation.session_id === handle.session_id
        ? { operation: { ...this.place.operation, phase: 'answered' as const } } : {}),
    };
    this.host.savePlace(this);
  }

  /** R-BTN-72 (B-188): a leg reattached after a restart — its session found again by the
   *  executor, its channel served again at the same address, and its end awaited as any run's:
   *  the session's posted or final result is the leg's, checked as any result is. A lost lease
   *  or claim stops it, no hand-off; a release stops it after the grace, as a leg that will not
   *  take its release is stopped. */
  private async reattachedLeg(course: CourseLoad, leg: string, handle: Handle, ctx: Record<string, unknown>): Promise<{ kind: 'ok'; result: unknown } | { kind: 'crashed'; error: string; errorType?: unknown } | { kind: 'lease-lost' }> {
    let channel: LegChannel | null = null;
    try {
      channel = await LegChannel.serve(channelPath(this.o.stateFile, handle.session_id, this.state.installed));
      channel.listen(this.channelHandler(course, leg, ctx));
      this.legChannel = channel;
    } catch (e) {
      this.o.log(`baton: the reattached leg's channel could not serve (${msg(e)}) — the leg runs on with no way to raise (R-BTN-106)`);
    }
    handle.posted = channel ? channel.posted : null;
    if (this.place.operation?.kind !== 'exec') this.persistPlace(handle, leg, ctx);
    if (typeof handle.link === 'string' && handle.link !== '') {
      this.legSessionUrl = handle.link;
      this.sessionLinkSeq++;
    }
    this.legSessionJoin = sessionJoinOf(handle);
    const sink = this.legSink(this.legSecrets);
    const ended = this.executor.end(handle, sink.onStderr).then((r) => ({ r }), (e: unknown) => ({ e })).finally(sink.release);
    let timer: ReturnType<typeof setInterval> | null = null;
    let signalledAt: number | null = null;
    const stop = new Promise<'lost' | 'signal'>((resolve) => {
      timer = setInterval(() => {
        if (leaseLostFrom(this.state.get(), this.o.now()) || this.claimLost() || this.host.isStopping()) resolve('lost');
        else if (this.pendingAbort != null) {
          signalledAt ??= this.o.now();
          if (this.o.now() - signalledAt >= (this.o.signalGraceMs ?? SIGNAL_GRACE_MS)) resolve('signal');
        }
      }, Math.min(200, this.o.beatEvery));
    });
    const lifecycle = this.session?.observed?.lifecycle;
    const first = await Promise.race([ended, stop, ...(lifecycle ? [lifecycle.lost.then(() => 'session-lost' as const)] : [])]);
    if (timer) clearInterval(timer);
    if (first === 'lost') {
      await this.stopSession('lease-lost');
      return { kind: 'lease-lost' };
    }
    if (first === 'signal') {
      await this.stopSession(`signal:${this.pendingAbort?.signal ?? 'release'}`);
      return { kind: 'crashed', error: `the reattached leg's session was asked to stop (${this.pendingAbort?.reason ?? 'release'}) and did not end` };
    }
    if (first === 'session-lost') return { kind: 'crashed', error: 'the reattached leg lost its session' };
    if ('e' in first) return { kind: 'crashed', error: `the reattached leg's session could not be awaited (${msg(first.e)})` };
    const result = first.r.result;
    const operation = this.place.operation;
    if (operation?.kind === 'exec' && operation.run_id) {
      const wrapped = result && typeof result === 'object' && 'ok' in result ? result as WrapperOutcome : undefined;
      const saved = wrapped ? wrapped.ok ? boundedResult(wrapped.result) : undefined : boundedResult(result);
      if (saved) this.answerOperation(operation, saved, { exec_result: { run_id: operation.run_id, ...saved } });
    }
    if (result == null) return { kind: 'crashed', error: 'the reattached leg ended with no result' };
    // The session's result is the wrapper's outcome or the leg's own result (R-BTN-107).
    const out = typeof result === 'object' && typeof (result as { ok?: unknown }).ok === 'boolean' ? result as WrapperOutcome : null;
    if (out) return out.ok ? { kind: 'ok', result: out.result } : { kind: 'crashed', error: maskLegOutput(out.error ?? 'the leg script failed', this.legSecrets), errorType: out.errorType };
    return { kind: 'ok', result };
  }

  // By default, check what Baton holds, not just what the executor's handle names.
  private raisePolicy(course: CourseLoad, leg: string, sessionUrl = this.sessionLinkLanded ? this.legSessionUrl : null) {
    const def = course.graph?.legs.get(leg);
    return {
      conditions: def?.conditionTypes ?? null,
      autonomous: def?.autonomous === true,
      deadlineS: def?.maxDuration ?? null,
      sessionUrl,
    };
  }

  /**
   * B-234 (R-BTN-160, R-BTN-195): one request off the leg run's channel. `raise` is checked as
   * the runner checks a move — on the facts of the leg and its run, from the claim's snapshot —
   * and a failing check is answered with the reason, nothing reaching Baton. A passing raise is
   * reported once, with filter fields only: the subject and body are the leg's own text, logged
   * masked (R-BTN-33, R-BTN-144) and never sent. An `interact` needs no answer the runner can
   * give — the raise returns at once (R-BTN-116: nothing waits on it) — and an autonomous leg's
   * substitute is `error.needs-person`, which it raises like any error. The suspend wait
   * (retired; B-564) is not built: a `suspend` raise records and returns, nothing waits.
   */
  private channelHandler(course: CourseLoad, leg: string, ctx: Record<string, unknown>) {
    const staged = new Map<string, Output>();
    const from = String((ctx.claim as { station?: string } | undefined)?.station ?? '');
    const expected = (name: string) => course.outputSchema(leg, name);
    return async (req: ChannelRequest): Promise<ChannelAnswer> => {
      if (this.abortSignal() || this.claimLost()) return { ok: false, error: 'the leg is stopping' };
      if (req.op === 'raise') return this.onChannel(req, course, leg, ctx);
      if (req.op === 'status') {
        const duration = course.graph.legs.get(leg)?.maxDuration;
        const deadline = duration != null && this.inflight ? this.inflight.legAt + duration * 1000 : null;
        return { ok: true, leg, station: from, deadline, grant: this.state.get().declared ?? [], refresh: false, outputs: [...staged.keys()] };
      }
      if (req.op === 'output') {
        const schema = typeof req.name === 'string' ? expected(req.name) : undefined;
        if (!schema) return { ok: false, error: 'the leg declares no output of that name' };
        const inline = Object.hasOwn(req, 'value');
        if (inline && (Object.hasOwn(req, 'uri') || Object.hasOwn(req, 'digest'))) {
          return { ok: false, error: 'give either a value or a pointer' };
        }
        const content = inline ? { value: req.value } : { uri: req.uri, digest: req.digest };
        const [output] = checkedOutputs([{ name: req.name, schema, ...content }], course.schema, expected);
        staged.set(output.name, output);
        return { ok: true };
      }
      if (req.op === 'done' && Object.hasOwn(req, 'result') && (Object.hasOwn(req, 'reached') || Object.hasOwn(req, 'next'))) {
        return { ok: false, error: 'give either result or reached and next' };
      }
      const raw = req.op === 'release' ? { release: req.reason, reached: from, next: leg }
        : req.op === 'suspend' ? { suspend: true, reached: req.reached, next: req.next }
        : Object.hasOwn(req, 'result') ? req.result : { reached: req.reached, next: req.next };
      if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) return { ok: false, error: 'expected a leg result' };
      const result = { ...raw } as Record<string, unknown>;
      const fields = new Set(['reached', 'next', 'end', 'suspend', 'release', 'outputs', 'detail', 'needs']);
      if (Object.keys(result).some((key) => !fields.has(key))) return { ok: false, error: 'unexpected field in channel result' };
      if (typeof result.reached !== 'string' || (result.next != null && typeof result.next !== 'string')
        || (result.end !== undefined && result.end !== 'done') || (result.suspend !== undefined && result.suspend !== true)
        || (result.release !== undefined && typeof result.release !== 'string') || (result.detail !== undefined && typeof result.detail !== 'string')
        || ['end', 'suspend', 'release'].filter((key) => result[key] !== undefined).length > 1) {
        return { ok: false, error: 'malformed channel result' };
      }
      const move = decide(result, course.graph, leg, from);
      if ('bug' in move) return { ok: false, error: move.why };
      const outputs = checkedOutputs(result.outputs ?? [...staged.values()], course.schema, expected);
      checkMoveOutputs(outputs, course.graph, move, from, course.schema);
      if (move.kind !== 'advance') {
        checkEnd({ end_reason: move.kind === 'suspend' ? `suspended:${move.reached}` : move.kind === 'release' ? `released:${move.reason}` : 'done',
          reached: move.reached, next: move.kind === 'done' ? null : move.next, detail: result.detail,
          outputs, ...(move.kind === 'suspend' && move.needs ? { needs: move.needs } : {}) });
      } else if (result.detail !== undefined) {
        return { ok: false, error: 'detail is only available on an end' };
      }
      const accepted = { ...result, ...(move.kind !== 'release' && outputs.length ? { outputs } : {}) };
      if (this.state.installed && this.o.readExecutorReceipt && typeof ctx.run_id === 'string') {
        if (this.place.channel_result?.run_id === ctx.run_id) return { ok: false, error: 'the leg has already ended' };
        const saved = boundedResult(accepted);
        if (!saved) return { ok: false, error: 'channel result too large' };
        this.place = { ...this.place, channel_result: { run_id: ctx.run_id, result: saved.result } };
        this.host.savePlace(this);
      }
      return { ok: true, result: accepted };
    };
  }

  private async onChannel(req: ChannelRequest, course: CourseLoad, leg: string, ctx: Record<string, unknown>, typedMessage?: string): Promise<ChannelAnswer> {
    if (req.op !== 'raise') return { ok: false, error: `the channel carries raise and done, nothing else (R-BTN-106)` };
    const ticket = String((ctx.ticket as { id?: string })?.id ?? '');
    const claimId = Number((ctx.claim as { id?: number } | undefined)?.id ?? 0);
    const subject = typeof req.subject === 'string' ? req.subject : '';
    if (subject.trim() === '') return { ok: false, error: 'a raise carries a subject (--subject, R-BTN-160)' };
    const type = typeof req.type === 'string' ? req.type : '';
    const declared: Map<string, ConditionDeclaration> = course.graph?.conditionTypes ?? new Map();
    const verdict = checkRaise(type, declared, this.raisePolicy(course, leg));
    if (!verdict.ok) {
      this.o.log(`baton: ${ticket}'s ${leg} raise of ${type || '(none)'} was refused on the channel: ${verdict.reason}`);
      return { ok: false, error: verdict.reason };
    }
    // The report's fields — the runner's resolution of what the course file declares, the
    // severity checked here (R-BTN-125) and the restarts as given; `url` is never the leg's to
    // choose: an `interact`'s is Baton's own and a `suspend`'s points into git (R-BTN-92).
    const severity = req.severity === undefined || req.severity === null ? 'normal'
      : SEVERITIES.includes(req.severity as never) ? req.severity : null;
    if (severity == null) return { ok: false, error: `severity must be one of ${SEVERITIES.join(', ')} (R-BTN-125)` };
    const options = raiseRestarts(type, declared, req.restarts, req.default);
    if (!options.ok) return { ok: false, error: options.reason };
    const disposition = dispositionOf(type, declared) ?? 'notify';
    if (typedMessage != null && disposition !== 'interrupt') return { ok: false, error: 'LegError must name an interrupt condition (R-BTN-160)' };
    const body = typeof req.body === 'string' ? req.body : null;
    // R-BTN-33: the subject and body stay here — the runner's log, masked of the leg's own
    // secrets — and nothing of them is reported. The raise's line is what an operator reads.
    this.o.log(maskLegOutput(`baton: ${ticket}'s ${leg} raised ${type} — ${subject.slice(0, 200)}${body != null ? ` (body ${Buffer.byteLength(body, 'utf8')} bytes, kept in this log only)` : ''}`, this.legSecrets));
    let answer: Record<string, any>;
    try {
      const request = {
        type,
        disposition,
        // Older servers accept omission, but reject an explicitly empty map.
        ...(Object.keys(options.restarts).length ? { restarts: options.restarts } : {}),
        ...(options.defaultRestart != null ? { default: options.defaultRestart } : {}),
        ...(severity !== 'normal' ? { severity } : {}),
      };
      const run_id = this.place.run_id;
      const question_id = type === 'interact' ? req.question_id : undefined;
      if (question_id !== undefined && (typeof question_id !== 'string' || !/^[0-9a-f-]{36}$/.test(question_id))) {
        return { ok: false, error: 'invalid question identity' };
      }
      const prior = question_id && Object.entries(this.place.raises ?? {}).find(([, v]) =>
        v.run_id === run_id && v.question_id === question_id);
      if (prior && JSON.stringify(prior[1].request) !== JSON.stringify(request)) return { ok: false, error: 'conflicting question' };
      const id = this.state.installed && this.o.readExecutorReceipt && run_id ? (prior ? prior[0] : randomUUID()) : null;
      if (id && run_id && !prior) {
        if (Object.keys(this.place.raises ?? {}).length >= 256) return { ok: false, error: 'too many pending reports' };
        this.place.raises = { ...this.place.raises, [id]: { run_id, question_id, request } };
        this.host.savePlace(this);
      }
      answer = prior && prior[1].condition_id ? { condition_id: prior[1].condition_id }
        : await this.o.api.conditions(claimId, { ...request, ...(id ? { operation_id: id } : {}) });
      if (id && this.place.raises?.[id]) {
        this.place.raises[id].condition_id = answer.condition_id;
        this.host.savePlace(this);
      }
    } catch (e) {
      const why = e instanceof BatonRefusal ? `${e.code}: ${e.message}` : msg(e);
      this.o.log(`baton: ${ticket}'s ${leg} raise of ${type} was refused by Baton (${maskLegOutput(why, this.legSecrets)})`);
      return { ok: false, error: `Baton refused the raise: ${why}` };
    }
    // R-BTN-160's dispositions, the runner's own two: an `interrupt` ends the leg
    // `released:cannot-finish:<class>` (the class the type names, R-BTN-122), signalled here so
    // the loop ends the claim at its next safe point with its hand-off written — the retry
    // policy routes what follows. A `notify` — `interact` among them — returns at once and the
    // leg goes on (R-BTN-116: nothing waits on it). A `suspend` records and returns too: its
    // wait (retired; B-564) is not built.
    const end = disposition === 'interrupt' ? `released:cannot-finish:${errorClassOf(type, declared)}` : null;
    if (end != null) this.signalLeg('release', end, { type, message: typedMessage ?? `The leg raised ${type}.` });
    return { ok: true, condition_id: answer.condition_id, disposition: answer.disposition ?? disposition, ...(severity !== 'normal' ? { severity } : {}), ...(end != null ? { end } : {}) };
  }

  private async reportLegError(type: unknown, detail: string | null, course: CourseLoad, leg: string, ctx: Record<string, unknown>): Promise<boolean> {
    if (typeof type !== 'string') return false;
    const answer = await this.onChannel({ op: 'raise', type, subject: 'The leg threw a LegError.' }, course, leg, ctx, detail ?? 'The leg failed.');
    if (!answer.ok) this.o.log(`baton: the typed error was refused (${maskLegOutput(answer.error, this.legSecrets)})`);
    return answer.ok;
  }

  /** `close(ctx, result)`: the closing marker from the validated result (R-BTN-83), retried
   * twice for ordinary failures. Return the observation immediately for a host-side failure,
   * or `undefined` if the hook otherwise cannot write (§6.13).
   * §6.13's default-export shape and the named-export shape both serve. */
  private async callClose(script: string | null, ctx: Record<string, unknown>, result: unknown, reportError?: (type: unknown, error: string) => Promise<boolean>): Promise<CloseResult> {
    if (script == null) return null;
    if (this.recoveredHooks?.close && this.recoveredHooks.run_id === ctx.run_id) return this.recoveredHooks.close.result;
    for (let attempt = 0; attempt < 3; attempt++) {
      const observed = this.session ? this.session.observed : this.executor.api === 2
        ? { lifecycle: this.observeSession(this.inflight?.ticket ?? this.ticket), brief: {} }
        : undefined;
      try {
        // R-BTN-107/R-BTN-133 (B-184): through the executor, in the leg's session, bounded at 2 minutes.
        const handle = await this.legSession(ctx, undefined, observed);
        if (!handle || this.claimLost()) return undefined;
        const lifecycle = observed?.lifecycle;
        if (lifecycle?.loss) return observed;
        const call = this.wrapperCall(handle, 'close', script, [ctx, result], 120);
        const exit = lifecycle ? await Promise.race([call.result, lifecycle.lost]) : await call.result;
        if (!exit || lifecycle?.loss) {
          call.kill();
          return observed;
        }
        const out = wrapperOutcome(exit.stdout);
        if (out == null) throw new Error('the close wrote no outcome');
        this.saveHookResult('close', out);
        if (!out.ok) {
          const error = out.error ?? 'the close failed';
          if (await reportError?.(out.errorType, error)) return undefined;
          throw new Error(error);
        }
        return typeof out.result === 'string' ? out.result : null;
      } catch (e) {
        if (this.state.failed || (this.place.operation?.kind === 'close' && this.place.operation.phase === 'pending')) throw e;
        if (observed?.lifecycle.failure()) return observed;
        this.o.log(`baton: the leg's close failed (${maskLegOutput(msg(e), this.legSecrets)}), attempt ${attempt + 1} of 3`);
      }
    }
    return undefined;
  }

  /** `handoff(ctx)` (R-BTN-38, R-BTN-44): before any suspension or release; its failure is logged and the
   * resume record covers the rest. */
  private async callHandoff(script: string | null, ctx: Record<string, unknown>, why?: string, liveRun?: string | null, kept = false): Promise<string | null> {
    if (script == null) return null;
    if (!kept && this.recoveredHooks?.handoff && this.recoveredHooks.run_id === ctx.run_id) return this.recoveredHooks.handoff.result;
    try {
      // R-BTN-107/R-BTN-133 (B-184): through the executor, in the leg's session, bounded at 2 minutes.
      const session = kept ? this.session : null;
      const lifecycle = session?.observed?.lifecycle;
      const handle = kept ? session?.handle : await this.legSession(ctx, liveRun);
      if (!handle || this.claimLost() || lifecycle?.loss) return null;
      const call = this.wrapperCall(handle, 'handoff', script, [why != null ? { ...ctx, bug: why } : ctx], 120);
      const kill = () => call.kill();
      lifecycle?.lossSignal.addEventListener('abort', kill);
      if (lifecycle?.loss) kill();
      const result = await call.result.finally(() => lifecycle?.lossSignal.removeEventListener('abort', kill));
      if (lifecycle?.loss) return null;
      const out = wrapperOutcome(result.stdout);
      if (out == null) throw new Error('the hand-off wrote no outcome');
      this.saveHookResult('handoff', out);
      if (!out.ok) throw new Error(out.error ?? 'the hand-off failed');
      return typeof out.result === 'string' ? out.result : null;
    } catch (e) {
      if (this.state.failed || (this.place.operation?.kind === 'handoff' && this.place.operation.phase === 'pending')) throw e;
      this.o.log(`baton: the leg's handoff failed (${maskLegOutput(msg(e), this.legSecrets)}) — the resume record covers it (R-BTN-24)`);
      return null;
    }
  }

  private saveHookResult(kind: 'close' | 'handoff', out: WrapperOutcome): void {
    const op = this.place.operation;
    if (op?.kind !== kind) return;
    if (!out.ok) return this.answerOperation(op);
    if (!op.run_id) return;
    const result = typeof out.result === 'string' ? out.result : null;
    if (!boundedResult(result)) return;
    const saved = { result };
    const previous = this.place.hook_results?.run_id === op.run_id ? this.place.hook_results : { run_id: op.run_id };
    this.answerOperation(op, saved, { hook_results: { ...previous, [kind]: saved } });
  }

  /** End the claim, clear the local claim state, and ack what the sidecar delivered. The local
   * flags clear whatever the wire said — a lost lease belongs to the claim that lost it — and an
   * end the network ate is parked and retried on every beat until Baton answers. */
  private advanceRefusal?: BatonRefusal;

  /** S-BTN-378: keep the cause, and keep refused envelopes out of Baton's ledger. */
  private outputRefusalFor(claimId: number) {
    const secrets = [...this.legSecrets, ...secretValues(process.env, this.o.maskEnv)].sort((a, b) => b.length - a.length);
    const run = this.place.run_id;
    const view = this.state.view;
    const client = this.o.api.client;
    return (refusal: BatonRefusal, outputs: unknown) => {
      const unsupported = refusal.unsupported;
      if (!unsupported || maskLegOutput(unsupported, secrets) !== unsupported) {
        return { end_reason: 'released:cannot-finish:contract-output', detail: refusalDetail(refusal.message, secrets) };
      }
      if (run && Array.isArray(outputs) && outputs.length) {
        const record = { claim_id: claimId, refused_run: run, outputs_json: maskedOutputsJson(outputs, secrets) };
        try {
          writeFileSync(`${view}.${run}.refused.jsonl`, `${JSON.stringify(record)}\n`, {
            flag: 'wx', mode: 0o600,
          });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
          // A replay of this same run leaves the original spool entry in place.
        }
      }
      return { end_reason: 'released:unsupported', unsupported, detail: refusalDetail(`${client}: ${refusal.message}`, secrets) };
    };
  }

  private auditEnd(body: Record<string, unknown>): Record<string, unknown> {
    this.auditLeg();
    if (this.pendingScope == null) return body;
    // A refused end's audit was not recorded. Keep it alongside any pushes the hand-off made.
    const prior = body.scope_exceeded as ScopeReport | undefined;
    const actions = [...(prior?.actions ?? []), ...this.pendingScope];
    const dropped = (prior?.dropped ?? 0) + this.scopeOverflow + Math.max(0, actions.length - 16);
    this.pendingScope = null;
    this.scopeOverflow = 0;
    return { ...body, scope_exceeded: { actions: actions.slice(-16), dropped } };
  }

  private async finish(claimId: number, body: Record<string, unknown>, handoff: string | null,
    timeoutHandoff?: () => Promise<string | null>, withdrawal?: CapabilityWithdrawal): Promise<ClaimOutcome> {
    // A fence may land while a hook is already in flight. Do not report its result.
    if (this.claimLost() && body.end_reason !== 'released:lease-lost') {
      body = { end_reason: 'released:lease-lost', ...(this.inflight?.leg ? { next: this.inflight.leg } : {}) };
      handoff = null;
      withdrawal = undefined;
    }
    // B-134: audit after close and hand-off, so both hooks' pushes count toward the leg.
    body = this.auditEnd(body);
    const ticket = this.ticket || (this.inflight?.ticket ?? this.state.get().claim?.ticket_id ?? '');
    // R-BTN-113 (B-4): the end carries the finished leg's session link when this run holds one
    // and the body names none — the belt-and-braces beside the beats, so a run whose landing
    // beat never reached Baton still reports its link on the call that finishes it.
    if (this.legSessionUrl != null && body.session_url === undefined) body = { ...body, session_url: this.legSessionUrl };
    // R-BTN-202 (B-248): an end that finishes a leg run under a local order says who gave it.
    if (this.localOrder && body.local_order === undefined) body = { ...body, local_order: this.localOrder };
    this.localOrder = null;
    const outputRefusal = this.outputRefusalFor(claimId);
    const settle = (sent: Record<string, unknown>, refusal: BatonRefusal) => {
      const replacement = settleRefusedEnd(sent, refusal.ruleCode, (outputs) => outputRefusal(refusal, outputs));
      if (replacement) this.o.log(`baton: ${ticket}'s outputs were refused (${replacement.detail}) — the leg is given up`);
      return replacement;
    };
    // Save the end and cleanup together before sending either. A restart can deliver the
    // saved end and stop the session, but only the live runner can run the timeout hook.
    this.rememberKeptStop(body, withdrawal);
    let delivered = true;
    const park = async () => {
      delivered = false;
      // Keep the terminal session alive until the sidecar has used or discarded its hook.
      const resumed = this.sidecar.parkEnd(claimId, body, settle, timeoutHandoff && (async (replacement) => {
        if (this.claimLost() || leaseLostFrom(this.state.get(), this.o.now())) return replacement;
        this.signalLeg('release', 'released:leg-timeout');
        const url = await timeoutHandoff();
        if (this.claimLost()) return replacement;
        handoff = url;
        return this.auditEnd(replacement);
      }), withdrawal?.capability);
      if (resumed) body = await resumed;
    };
    try {
      const landed = !withdrawal || await this.sidecar.landWithdrawal(withdrawal.capability);
      if (withdrawal && this.claimLost()) {
        return await this.finish(claimId, { end_reason: 'released:lease-lost', next: body.next }, null);
      }
      if (!landed) {
        this.o.log(`baton: ${ticket}'s withdrawal has not landed; its blocked end will follow an answered beat`);
        await park();
      } else {
        const reply = await this.o.api.end(claimId, body);
        if (reply?.end_reason === 'released:course-changed' || reply?.end_reason === 'released:cannot-finish:transient') body = { ...body, end_reason: reply.end_reason };
      }
    } catch (e) {
      if (e instanceof BatonRefusal && e.code === 'claim-ended') {
        // Baton already ended it (a stale-board release under a sync, §6.5) — its end stands.
        this.o.log(`baton: ${ticket} was already ended (${e.message})`);
      } else if (e instanceof BatonRefusal && (e.code === 'unavailable' || e.status >= 500)) {
        // A 5xx is a Baton that could not answer, not one that refused: park it like a
        // transport failure, or the orphan path would re-end the claim with another reason.
        this.o.log(`baton: the end of ${ticket} did not reach Baton (${e.message}) — retried on every beat`);
        await park();
      } else if (e instanceof BatonRefusal && e.ruleCode === 'leg-timeout' && body.end_reason !== 'released:leg-timeout') {
        // Delivery may win even after close, without the heartbeat reply reaching us yet.
        // Keep the audit and provenance, but do not report the refused leg outcome.
        return await this.finish(claimId, timeoutEnd(body),
          timeoutHandoff ? await timeoutHandoff() : handoff);
      } else if (e instanceof BatonRefusal && refusalKind(e.ruleCode) === 'contract-output' && !String(body.end_reason).startsWith('released:')) {
        // R-BTN-109: a completed end whose outputs fail its station's entry gives the leg up, as
        // a refused advance does — an output contract failure (R-BTN-82).
        return await this.finish(claimId, settle(body, e)!, handoff, timeoutHandoff);
      } else if (e instanceof BatonRefusal) {
        throw e;
      } else {
        this.o.log(`baton: the end of ${ticket} did not reach Baton (${msg(e)}) — retried on every beat`);
        await park();
      }
    } finally {
      this.sidecar.releaseWithdrawal(claimId);
    }
    if (delivered) this.state.forgetKeptEnd(claimId);
    this.ended = true;
    await this.sidecar.ackEnd(this.toAck.splice(0));
    this.legSessionUrl = null;
    this.legSessionJoin = null;
    this.sessionLinkLanded = false;
    this.host.retire(this);
    this.closedDone = false;
    const refusal = this.advanceRefusal;
    const why = refusal && String(body.end_reason).startsWith('suspended:')
      ? ` — advance refused (${maskLegOutput(`${refusal.ruleCode ?? refusal.code}: ${refusal.message}`,
        [...this.legSecrets, ...secretValues(process.env, this.o.maskEnv)].sort((a, b) => b.length - a.length)).replace(/[\r\n]/g, ' ')})` : '';
    this.o.log(`baton: ${ticket} ${body.end_reason} at ${body.reached ?? '?'}${why}`);
    return { ticket, end_reason: body.end_reason as string, reached: (body.reached as string) ?? null, handoff };
  }

  /** R-BTN-202: one order's leg, run offline in the home checkout — see `runOffline`. */
  async runOfflineLeg(q: LocalQueue, order: LocalOrder, leg: string, at: string, sha: string, course: CourseLoad, why: string): Promise<void> {
    const ticket = order.ticket_id;
    const ranAt = new Date(this.o.now()).toISOString();
    this.o.log(`baton: Baton is unreachable (${why}) — running ${ticket}'s ${leg} from ${at} WITHOUT A CLAIM, under ${order.by}'s local order, at the home's ${sha.slice(0, 10)} (R-BTN-202)`);
    this.o.log(`baton: WARNING: nothing guarantees that another runner is not executing ${ticket}'s ${leg} at this moment — with Baton down, no one holds the ticket's lease. The result is reported to Baton through an ordinary claim when it answers again, and its gates decide it then`);
    const scratch = claimScratch();
    try {
      if (!(await this.host.ensureLegLocks(this, leg, course))) {
        this.o.log(`baton: ${ticket}'s ${leg} needs a machine lock another process holds — the order waits (R-BTN-178)`);
        return;
      }
      this.inflight = { claimId: 0, ticket, course, leg, legAt: this.o.now(), child: null, waiters: [] };
      const bare = bareTicketId({ id: ticket, home: this.o.repository });
      let path: string | null = null;
      try {
        path = git(this.o.home, ['ls-files', '--', `*/${bare}.md`, `*/${bare}.mdx`]).split('\n').find((l) => l.trim() !== '') ?? null;
      } catch { path = null; }
      const ctx: Record<string, unknown> = {
        ticket: { id: ticket, path, home: this.o.repository },
        // No claim: the leg runs under a local order (R-BTN-202) — no id, no nonce, only the
        // station it leaves, which leg scripts read (`ctx.claim?.station`).
        claim: { id: null, nonce: null, station: at },
        local_order: { by: order.by, ran_at: ranAt },
        leg, run: runNumber(course.graph, [], leg, []),
        snapshot: { sha, path: [], next: [] },
        ...sourceContext(course),
        handoff: null, resume: null, advice: null,
        checkout: this.o.home, session: null,
        state: this.state.view, runner: this.state.get().runner_id,
      };
      const outcome = await this.runLeg(course, leg, ctx, scratch);
      if (outcome.kind === 'past-deadline') return; // Keep the unstarted order.
      if (outcome.kind !== 'ok') {
        const what = outcome.kind === 'crashed' ? `failed (${maskLegOutput(outcome.error, this.legSecrets)})` : outcome.kind === 'missing' ? `has no legs/${leg}.mjs at ${sha.slice(0, 10)}` : 'was stopped';
        q.dropOrder(ticket);
        this.o.log(`baton: ${ticket}'s offline ${leg} ${what} — the order is dropped, nothing is reported, and Baton offers the ticket as it stands (R-BTN-202)`);
        return;
      }
      const verdict = decide(outcome.result, course.graph, leg, at);
      if ('bug' in verdict) {
        q.dropOrder(ticket);
        this.o.log(`baton: ${ticket}'s offline ${leg} script bug: ${maskLegOutput(verdict.why, this.legSecrets)} — the order is dropped (R-BTN-202)`);
        return;
      }
      const outputs = (outcome.result as { outputs?: unknown }).outputs;
      if (outputs != null && (!Array.isArray(outputs) || outputs.length !== 0)) {
        q.dropOrder(ticket);
        this.o.log(`baton: ${ticket}'s offline ${leg} returned outputs; no closing evidence was written (R-BTN-82)`);
        return;
      }
      const closed = await this.callClose(course.scripts.get(leg) ?? null, ctx, outcome.result);
      if (closed !== null && typeof closed !== 'string') {
        q.dropOrder(ticket);
        this.o.log(`baton: ${ticket}'s offline ${leg} would not close — the order is dropped (R-BTN-202)`);
        return;
      }
      q.recordWorked({ ticket_id: ticket, leg, at, result: outcome.result, closed: closed ?? null, by: order.by, ran_at: ranAt });
      this.o.log(`baton: ${ticket}'s offline ${leg} finished: reached ${verdict.reached} — kept for Baton, and reported through a claim when it answers (R-BTN-202)`);
    } finally {
      await this.stopSession('offline-ended');
      this.dropReviewTicket();
      this.legChannel?.close();
      this.legChannel = null;
      this.legSessionUrl = null;
      this.legSessionJoin = null;
      this.inflight = null;
      this.pendingAbort = null;
      dropCourse(course.scratch);
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}
