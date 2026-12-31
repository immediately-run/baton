import { dibberPinBelow, dibberSource } from './dibber';
import { legAttestationBlocks, reservedWorkRun, workHead, type AttestationBlock } from './attestationRequirements';
import { WorkAttestations } from './attestations';
import { backoffMs, backoffSample, fixedBackoff } from './backoff';
// claims.ts — the fenced lease (BATON_SPEC §6.1–6.7, §7.2 rules 1–10, §11 claim, end, holder and
// reap rows; R3-1212), with attempts, retries, holds and resume records (§6.10–6.11; R3-1217): claiming by the matching rules, ending in §6.5's vocabulary, the alarm's
// reaps, the fence before re-issue (R-BTN-19), confirmation by ancestry, and ending a claim the
// ticket source made stale (R-BTN-35). The lock is the two partial unique indexes: a claim inserts and lets
// SQLite refuse a second holder, never check-then-insert without them (R-BTN-4).
import { previewPrerequisites, holdOrigin, type HoldPreviewScope } from './holdPreview';
import { codeReposOf, pushersOf } from './codeRepos';
import { recordTicketClosure, terminalPosition } from './ticketClosure';
import { holdPosition } from './heldPosition';
import { intakeRecovery, reconcileIntakeContinuation } from './intakeRecovery';
import type { Queues } from './queues';
import type { Forge } from './forges';
import type { AdvanceAnswer, ClaimAnswer, CourseResolution, NextLegs } from '../shared/runner-wire';
import type { CapacityGroup, OfferCheck } from '../shared/courseMetrics';
import { expiredLeaseSql, FENCE_DIAGNOSTICS_SQL, isClaimFenceLive, isClaimLeaseLive, LAPSED_FENCES_SQL, liveClaimRunners, liveDeclaringRunnerSql, liveRunnerSql, type Lease, type LiveClaimRunner } from './runnerLiveness';
import type { CapacitySample } from './soak';
import { BatonError, type ErrorCode } from './http';
import { runnerRefusal } from './runnerRefusal';
import { runnerKeyAllowed } from './runnerKeyPolicy';
import { frozenLegacyCaps, observeLegacyRunner } from './runnerCredentialCutover';
import { sessionLinkWhy, transcriptUrl, type SessionLinkView } from './links';
import { groupBy, isUniqueViolation, logEvent, mintRunId, randomHex, type Random } from './db';
import type { Deprecated } from './deprecated';
import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { afterFailure, countsAsFailed, DEFAULT_RETRY, TIMED_RETRY, lineageOf, nonRetryableClass, presentId, replayRetry, resumeRecord, retryHistory, type Lineage, type ResumeActivity } from './attempts';
import { executorTypes, uncounted } from './executorCaps';
import { legacyExhaustion } from './retryState';
import { type ClaimPreference, checkAccept, checkAdvance, checkClaim, checkSessionClaim, checkConfirm, checkDecisionAnswer, checkEnd, checkOutputs, checkOverride, checkResolve, checkRetryDecisions, checkTicketDependency, isGrantedKey, localOf, normalizeEndReason, OUTSIDE_NEEDS_MAX, REVIEW_QUESTION_SCHEMA, type End, type OutsideNeed, type Output, type ReviewQuestion } from './validate';
import { declaredOutputFault, pointerReach, ticketInputs } from './contracts';
import { pointerAllowed } from './contractPointers';
import { GIT_EVIDENCE_TYPE, type BoardPayload, type PostedAttestation } from './board';
import { forgeCoordinates, homeForgePath, repositoryOf, transcriptReposOf } from './registry';
import { GATE_CODES, GATE_ORDER, gatesFor, type GateContext, type GateLeg, type GateRunner, type GateSession, type GateTicket, type GateVerdict, type Phase } from './gates';
import { type CourseFlow, FlowSnapshot } from './courseFlow';
import { END_DETAIL_MAX } from './text';
import { extendsPath, graphOf, humanOperatorCounts, leaves, resolveLeg, resolveStation, type Graph, type Leg, type Step } from './graph';
import { arrivalRef, type OutsideWork } from './outsideWork';
import { baseChain, PATTERN_STEPS_MAX, schemaRefs, unboundedAt, validate, type Schema } from '../shared/schema.mjs';
import type { Seen, Stations } from './stations';
import { meetsRequiredBar, requiredBarCovers, type Admin } from './admin';
import { legStateOf, sha256HexSync } from './policy';
import { briefMark, writtenBy, type LastWrittenBy } from './provenance';
import type { Row, SqlValue, Store } from './ports';
import { schedulingVersion } from './stateVersion';
import { fleetSummary, instanceView, opaque, REPORT_AGE_FROM, REPORTS_FROM, requireFleetScope, type ViewScope } from './runnerViews';
import type { Resources } from './resources';
import { clampLease, REPORT_HORIZON_MS } from './validate';
import { sessionMayAnswer, type Blocks } from './blocks';
import { dependencyAnswerId, goOnLabel, TICKET_DEPENDENCY_SCHEMA } from './decisionTypes';
import type { NoProgress } from './noProgress';
import { DEPENDENCY, NO_PROGRESS, type Conditions } from './conditions';
import { DEPENDENTS_ON_HOLD, inheritedOf } from './waits';
import { atRunLimit, countedRuns } from './runRestarts';
import type { History } from './history';
import type { RunnerFaults } from './runnerFaults';
import type { IdleBreakdown, IdleDetail, IdleGate } from './idleReasons';
import { refusalEnvelope, type RefusalEnvelope, type RefusalReason } from '../shared/refusals';
import type { RunnerProtocol } from '../shared/runnerProtocol';
import type { Diagnosis, QueueHealth, Queued } from './queueHealth';
const EXPEDITE_BOUND = 2; // §7.2 rule 2, advice
/** §14 Needs you: how long a bars-mismatch stays listed (spec-silent, recorded on R3-1232). */
const BARS_MISMATCH_LISTED_MS = 24 * 3_600_000;
const RELEASE_ACK_MS = 2 * 3_600_000; // §9: a delivered release unacknowledged for 2 h reaps the claim
export const UNCONFIRMED_FLAG_MS = 6 * 3_600_000; // §6.7
export const STALLED_MS = 2 * 3_600_000; // R-BTN-72

export function claimIsStalled(alive: boolean, now: number, claimedAt: number, activityAt: number | null): boolean {
  return alive && now - Math.max(claimedAt, activityAt ?? claimedAt) > STALLED_MS;
}
/** §9.5: grace changes the silence-reap deadline, not the runner's last heartbeat. */
const RECOVERED_LEASE_END_SQL = 'MAX(w.last_seen_at, COALESCE(c.lease_recovered_at, w.last_seen_at)) + w.lease_timeout_ms';
/** Recovery never extends a deadline frozen by API-key policy. */
export const CLAIM_LEASE_END_SQL = `COALESCE(c.api_lease_cap_at, ${RECOVERED_LEASE_END_SQL})`;
/** §7.5 R-BTN-90: what a `leg_finished` heartbeat re-arms a still-armed deadline to — now plus
 *  40 minutes, once per leg run, so finishing is never the end. */
const LEG_FINISH_REARM = fixedBackoff(40 * 60);
/** R-BTN-35: the git states that end an active claim `released:stale-board`. */
const GIT_ENDS = new Set(['done', 'superseded', 'deferred', 'deprioritized']);

export interface Ctx {
  store: Store;
  now: () => number;
  /** B-185: the core's random source, for a run id's random half. */
  random: Random;
  /** Where each ticket is, and its course's graph (R-BTN-70). */
  stations: Stations;
  questions?: Pick<import('./questions').Questions, 'fromRun' | 'fromEnd' | 'continuationFromOutput'>;
  outsideWork?: Pick<OutsideWork, 'displaced' | 'capture' | 'evidence' | 'finish' | 'queueAtArrival' | 'queue' | 'requeue' | 'pending' | 'restore' | 'refreshRetry' | 'retryAfterArrival' | 'projectPending'>;
  /** The owners' bars and settings (R-BTN-66, R-BTN-67). */
  admin: Admin;
  /** §12: ask for the ticket's repository's sync to be dispatched once this
   *  request's transaction has committed. */
  dispatchSync: (ticketId: string) => void;
  /** R-BTN-75: whether a claim holds a ticket moves its blocked state; each change says so. */
  blocks: Pick<Blocks, 'held' | 'batch' | 'answerPosted' | 'postedDecision' | 'closeDecisions' | 'write' | 'positionChanged' | 'previewGateBlocks'>;
  noProgress?: Pick<NoProgress, 'ended' | 'settle' | 'settleRepository'>;
  /** R-BTN-81, R-BTN-85: the ticket's history and Baton's disagreements with git. */
  history: Pick<History, 'record' | 'discrepancy' | 'recordEndDetail'>;
  flow: CourseFlow;
  /** R-BTN-79: aggregate course intake. */
  intake: Queues['intake'];
  queueHealth: Pick<QueueHealth, 'queuedFor'>;
  /** R-BTN-108: a schema by id for a repository — the `std:` library's or the repository's. */
  schema: (repo: string, id: string) => Schema | null;
  /** §12.8 (B-145): the repository policies, including the `floor` rule (R-BTN-189). */
  policies: Pick<import('./policy').Policies, 'current' | 'brokenUnderFloors' | 'flooredRepositories' | 'admitsSessionArrival'>;
  /** A repository's forge, for the knobs that a `git` repository refuses (R-BTN-188). */
  forgeOf: (repository: string) => import('./links').Forge;
  /** B-134: the leg scope audit — the claim answer's scope, and the reports an advance or an
   *  end carries. */
  scope: Pick<import('./scope').Scope, 'scopeOf' | 'exceeded'>;
  /** B-234 (R-BTN-160, R-BTN-195): the raised conditions — an open `interact` of a run closes
   *  in the transactions that end the run (the advance that finishes it, the claim's end). */
  conditions: Pick<Conditions, 'runEnded' | 'unconfirmed' | 'closeUnconfirmed' | 'raiseCore' | 'closeCore' | 'resolve' | 'unsupported' | 'raiseBlocking' | 'settleDependencies' | 'dependencyEnded' | 'closeBlocking' | 'arrivalNeedsNext' | 'personNeed' | 'restartChoice'>;
  runnerFaults: Pick<RunnerFaults, 'until' | 'record' | 'outcome'>;
  /** B-4 (R-BTN-113): the instance's session-host allowlist, `instance_settings` first, else the
   *  deploy's BATON_SESSION_HOSTS. */
  sessionHosts: () => string[];
  dibberMin: string;
  /** The retired-fields window's one writer (B-168): a claim's `bills`. */
  deprecated: Pick<Deprecated, 'note'>;
}

/** R-BTN-372: a session claim's holder — a person, named by their key's fingerprint until the
 *  roster is built — who holds a claim from their own session instead of a runner. */
export interface SessionHolder { person: string }
/** Who holds a claim: a runner (its id) or a person's session. */
export type Holder = number | SessionHolder;
/** The event actor of a holder's acts. */
export const holderActor = (h: Holder): string => typeof h === 'number' ? `runner:${h}` : `session:${h.person}`;
/** R-BTN-372: a person holds at most 2 session claims at once. */
export const SESSION_CLAIMS_MAX = 2;
/** B-452's `runner_key` for the work a claim's run wrote or reviewed: the runner's credential,
 *  or, for a person's session claim (R-BTN-372), `session:` and the person's key fingerprint. */
const workKey = (h: Holder, runner: { credential_id: string } | null): string =>
  typeof h === 'number' ? runner!.credential_id : `session:${h.person}`;

interface RunnerFacts {
  id: number;
  kind: string;
  incarnation: number;
  lease_timeout_ms: number;
  last_seen_at: number;
  last_activity_at: number | null;
  holdings: Set<string>;
  /** R-BTN-107 (B-429): those its executor provides. */
  provided: Set<string>;
  /** The courses its checkouts run (R-BTN-48): rule 9. */
  courses: { repository: string; course: string; version: number }[];
  protocol?: RunnerProtocol;
  /** R-BTN-60: what rule 8 matches. */
  tags: string[];
  credential_id: string;
  /** R-BTN-107: the isolation its last heartbeat declared. */
  isolation: 'attached' | 'process' | 'session';
  /** R-BTN-58: its key's grants by repository, or null for a key no owner granted (gates.ts). */
  grants: Record<string, { capabilities: string[]; max_claims: number }> | null;
  /** R-BTN-4 (B-188): what its last heartbeat declared it can run at once, and the active claims
   *  it holds now. */
  concurrency: number;
  held: number;
  keyHeld: number;
}

interface ItemFacts {
  id: string;
  repository: string;
  course: string;
  path: string;
  requires: string[] | null;
  operator_only: boolean;
  expedite: boolean;
  rank: number | null;
  courseFields: string | null;
  /** B-126 (R-BTN-194): who last pushed the ticket's body, when Baton has a record of it. */
  last_written_by?: LastWrittenBy;
  /** B-127 item 7: the brief's mark — whether an owner key signed it, and which. */
  brief?: { signed: boolean; signer?: string; commit: string };
  /** Where the head snapshot places it, or null when it places it nowhere. */
  station: { station: string; path: Step[]; next_leg: string | null; to_end: number; handoff_url: string | null } | null;
}

type QueueFact = Omit<Queued, 'queued_since'> & {
  queued_since: number | null;
  course_id: string; station: string; at_start: number; expedite: number; hold: number; retry_after: number | null;
  last_end_observation: number; unconfirmed: number; unfenced: number; blocked: number;
  requires: string[] | null; bars: string[];
  repos: string[];
  history: [credential: string, leg: string][] | string;
  candidate: Pick<Candidate, 'to_end' | 'rank' | 'ready_since' | 'expedite'> & { required_caps: string[] } | null;
};

/** A row of the candidate query (§7.2). */
interface Candidate {
  id: string;
  repository_id: string;
  course_id: string;
  weight: number;
  expedite: number;
  to_end: number;
  rank: number | null;
  ready_since: number | null;
  n: number;
  /** This group was paged in ordinary order because its expedite lane was full. */
  ordinary?: number;
  /** Rule 9 for the row's (repository, course) group — per group, so filtering on it after the
   *  numbering drops whole groups and leaves every other row's `n` as it was (B-237). */
  r9: number;
}

type CandidateGroup = { repository_id: string; course_id: string; weight: number; min_runner_version: number; observation: number; inherits: number; rank_tie: number };
type CandidateKey = [number, number, number, number, number, string];
type CandidatePage = { cursor: CandidateKey; count: number };
type PackedCandidate = { row: Candidate; key: CandidateKey; retryAfter: number | null };

// Number.MAX_SAFE_INTEGER as a static SQL literal and the ordinary merge sentinel.
const UNRANKED_ORDINARY_SQL = '9007199254740991';
const UNRANKED_ORDINARY = Number(UNRANKED_ORDINARY_SQL);

/** The SQL page order within a group. Ordinary pages use the merge comparator's null
 *  sentinels, not the index's; the expedite and null-rank slots are unused there. */
function candidateKey(c: Candidate): CandidateKey {
  return c.ordinary
    ? [0, c.to_end, 0, c.rank ?? UNRANKED_ORDINARY, c.ready_since ?? 0, c.id]
    : [-c.expedite, c.to_end, Number(c.rank == null), c.rank ?? 0, c.ready_since ?? -1, c.id];
}

function compareCandidateKeys(a: CandidateKey, b: CandidateKey): number {
  // Ticket IDs are ASCII, so JS and SQLite BINARY order agree on the tie-break.
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

function rememberCandidatePage(pages: Map<string, CandidatePage> | undefined, group: string, rows: Candidate[]) {
  const last = rows.at(-1);
  if (last) pages?.set(group, { cursor: candidateKey(last), count: last.n });
}

interface CandidateRead {
  // The runner, repository scope and leg filter stay fixed across one claim decision.
  groups?: CandidateGroup[];
  filters: Map<string, { allowed: string[]; caps: string } | null>;
  pages: Map<string, CandidatePage>;
}

interface ClaimPrefix {
  page0?: Candidate[];
  scan?: CandidateRead;
  full?: boolean;
  needsFullPrefix?: boolean;
}

/** Within a group, a full expedite lane merges the two runs in ordinary order. */
function ordinaryOrder(a: Candidate, b: Candidate): number {
  return a.to_end - b.to_end || (a.rank ?? UNRANKED_ORDINARY) - (b.rank ?? UNRANKED_ORDINARY)
    || (a.ready_since ?? 0) - (b.ready_since ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** B-237: what one recommendation or claim decision reads many times and no write changes
 *  between — the per-request reads, held only while `cached` runs. */
interface RequestCache {
  dibberPins: Map<string, string | null>;
  bars: Map<string, ReturnType<Admin['bars']>>;
  capacity: { capability: string; capacity: number }[] | null;
  occupiedSeats: Map<string, number>;
  head: Map<string, number>;
  minVersion: Map<string, number>;
  executorTypes: Map<string, Set<string>>;
  standardOutputs: Map<string, string[]>;
  unsigned: Set<string> | null;
  intake: Map<string, 'open' | 'closed'>;
  continuations: Map<string, Map<string, string>>;
  flow: FlowSnapshot;
  item: Map<string, ItemFacts | null>;
  candidatePages: Map<string, CandidatePage>;
  override: Map<string, { expedite: number; hold: number; hold_reason: string | null; retry_after: number | null } | null>;
}

/** B-237 (R-BTN-196): an idle runner's last answer — nothing eligible — kept while the state
 *  version stands and no clock deadline has passed. `refusal` is the claim's, once one ran. */
interface IdleMemo {
  version: number;
  until: number;
  refusal: BatonError | null;
}

/** B-237: the longest an idle answer is reused, whatever the deadlines say. */
export const IDLE_MEMO_MS = 10 * 60_000;

/** An entry of `GET /v1/runner/recommendations` (§11). */
export interface Recommendation {
  ticket_id: string;
  station: string;
  legs: string[];
  course: { id: string; data: unknown };
  reasons: string[];
  order?: { position: number; group_position: number; weight: number; expedite: boolean; to_end: number; rank: number | null; ready_since: number | null };
  flags: string[];
  handoff_url: string | null;
  /** B-126 (R-BTN-194): who last pushed the ticket's body, when Baton has a record of it. */
  last_written_by?: LastWrittenBy;
  /** B-127 item 7: the brief's mark, served beside it (the signer half of provenance). */
  brief?: { signed: boolean; signer?: string; commit: string };
}

interface HeldClaim {
  id: number;
  runner_id: number;
  ticket_id: string;
  status: string;
  end_reason: string | null;
  station: string;
  leg: string | null;
  course_id: string | null;
  start_path: string;
  offered_leg: string | null;
  slot_leg: string | null;
  claim_observation: number;
}

/** A course with no registry row maps branches the default way (R-BTN-51). */
const DEFAULT_BRANCH_PATTERN = 'claude/{ticket}-*';
/** Whether `branch` is `pattern` with `{ticket}` = `local` and `{repository}` = `repository`,
 *  `*` matching any run of characters, compared case-insensitively as GitHub branch names are
 *  typed. A wildcard match, not a regex: it returns to the last star only, so it takes at most
 *  |branch| × |pattern| steps, never the exponential backtracking a pattern's stars can force on
 *  a RegExp. */
export function branchMatches(pattern: string, branch: string, local: string, repository: string): boolean {
  const p = pattern.replace(/\{ticket\}|\{repository\}/g, (m) => (m === '{ticket}' ? local : repository)).toLowerCase();
  // `*` in a local id or repository id cannot occur (LOCAL_ID, REPOSITORY_ID), so every star is the pattern's.
  const b = branch.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (i < b.length) {
    if (j < p.length && p[j] !== '*' && p[j] === b[i]) {
      i++;
      j++;
    } else if (j < p.length && p[j] === '*') {
      star = j++;
      mark = i;
    } else if (star >= 0) {
      j = star + 1;
      i = ++mark;
    } else {
      return false;
    }
  }
  while (j < p.length && p[j] === '*') j++;
  return j === p.length;
}

/** B-110: the most rows of each kind `syncRecord` hands the sync. */
/** R-BTN-10: a post's evidence attestations by claim id (`Claims.evidenceOf`). */
export type PostedEvidence = Map<number, { ticket: string; evidence: string; found: boolean }>;

const SYNC_RECORD_MAX = 2000;
/** R-BTN-10: the most unconfirmed ends the observation lists — one post's attestations (§4.4). */
const EVIDENCE_LIST_MAX = 100;

const GATE_REFUSAL_CODES: Readonly<Partial<Record<number | string, ErrorCode>>> = {
  8: 'barred-tag', 9: 'stale-skills', 10: 'backing-off', 11: 'capacity-full',
};
type ProjectedGate = {
  state: GateLeg['state']; hold: number; retry_after: number | null;
  blocks: NonNullable<GateContext['blocks']>; attestationBlocks: AttestationBlock[];
  intakeClosed: boolean;
};
type ProjectedIntake = { closed: boolean; continuation: string | null };

const gateRefusalCode = (rule: number | string): ErrorCode => GATE_REFUSAL_CODES[rule] ?? 'not-eligible';
const SCHEDULING_REFUSALS = new Set<ErrorCode>([
  'no-eligible-ticket', 'not-eligible', 'blocked', 'frozen', 'not-cut-over',
  ...Object.values(GATE_REFUSAL_CODES).filter((code): code is ErrorCode => code !== undefined),
]);
const queueRefusalCode = (error: BatonError) =>
  String(error.extra.rule_code ?? (error.code === 'stale-skills' ? error.code : error.extra.rule) ?? error.code);

type PreferredRefusal = ClaimPreference & { code: string };
type ClaimChoice = { item: ItemFacts; advice: Record<string, unknown> | null; refused?: PreferredRefusal[] };


/** The SQL of a session claim's lease end (R-BTN-372): its last call or renewal — or, after a
 *  downtime, the recovery's stamp (R-BTN-9) — plus the lease it named. Alias `c`. The same
 *  expression as the `claims_session_lease` index, which the alarm's lapse query searches. */
const SESSION_LEASE_END = '(CASE WHEN c.lease_recovered_at > c.renewed_at THEN c.lease_recovered_at ELSE c.renewed_at END) + c.lease_timeout_ms';

export class Claims {
  constructor(private readonly c: Ctx) {}

  /** B-240: `q`'s rows for the ids (bound as the JSON array `ids` names), or none without a
   *  query when there are no ids. */
  private forIds<T = Row>(ids: string, q: string, ...p: unknown[]): T[] {
    return ids === '[]' ? [] : this.rows<T>(q, ...p);
  }

  /** B-237: the per-request reads while a recommendation or a claim decision runs. */
  private cache: RequestCache | null = null;
  /** B-237 (R-BTN-196): each idle runner's memoised "nothing eligible", in memory only — an
   *  evicted object recomputes once. */
  private readonly idle = new Map<number, IdleMemo>();
  private readonly idleEvidence = new WeakMap<IdleDetail, Diagnosis[]>();
  private readonly idleDiagnoses = new WeakMap<BatonError, number>();
  private readonly preferredRefusals = new WeakMap<BatonError, PreferredRefusal[]>();
  /** B-237's test seam: true reads as before it — every candidate gated, nothing cached, no
   *  memo, the refusal's second candidate query — so a test can compare the answers. */
  reference = false;

  private cached<T>(fn: () => T): T {
    if (this.cache || this.reference) return fn();
    this.cache = { dibberPins: new Map(), bars: new Map(), capacity: null, occupiedSeats: new Map(), head: new Map(), minVersion: new Map(), executorTypes: new Map(), standardOutputs: new Map(), unsigned: null, intake: new Map(), continuations: new Map(), flow: new FlowSnapshot(), item: new Map(), override: new Map(), candidatePages: new Map() };
    try {
      return fn();
    } finally {
      this.cache = null;
    }
  }
  private memo<K, V>(m: Map<K, V> | undefined, k: K, read: () => V): V {
    if (!m) return read();
    if (m.has(k)) return m.get(k)!;
    const v = read();
    m.set(k, v);
    return v;
  }

  private rows<T = Row>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec(q, ...p).toArray() as T[];
  }
  private exec<T = Row>(q: string, ...p: unknown[]) {
    return this.c.store.exec<T>(q, ...p);
  }
  /** A query with `:name` parameters, bound in the order they occur. */
  private named<T>(q: string, params: Record<string, unknown>): T[] {
    const values: unknown[] = [];
    const sql = q.replace(/:([a-z_][a-z0-9_]*)/g, (m, name: string) => {
      if (!(name in params)) return m;
      values.push(params[name]);
      return '?';
    });
    return this.rows<T>(sql, ...values);
  }
  private get stations() {
    return this.c.stations;
  }
  private event(kind: string, actor: string, detail: unknown, ticketId: string | null = null, claimId: number | null = null, repo?: string) {
    logEvent(this.c.store, this.c.now(), kind, actor, detail, ticketId, claimId, repo ?? (ticketId ? repositoryOf(ticketId) : null));
  }
  /** Whether the ticket's repository has cut over (R-BTN-28, per repository). */
  private cutOver(ticketId: string) {
    return this.rows('SELECT 1 FROM repositories WHERE id = ? AND cutover_at IS NOT NULL', repositoryOf(ticketId)).length > 0;
  }
  private anyCutOver() {
    return this.rows('SELECT 1 FROM repositories WHERE cutover_at IS NOT NULL AND retired_at IS NULL').length > 0;
  }

  // ── the repository policy's stops (§12.8, B-145) ────────────────────────────────────────

  /** R-BTN-189: every repository a ticket reaches — its home and each `repos:` entry that
   *  resolves to a registered repository (R-BTN-140's code-repository entries among them). */
  private reachedRepositories(ticketId: string): string[] {
    const home = repositoryOf(ticketId);
    const row = this.rows<{ repos: string }>('SELECT repos FROM tickets WHERE id = ?', ticketId)[0];
    const paths: string[] = row ? JSON.parse(row.repos) as string[] : [];
    if (!paths.length) return [home];
    const reached = new Set<string>([home]);
    for (const p of paths) {
      const r = this.rows<{ id: string }>('SELECT id FROM repositories WHERE github = ? COLLATE NOCASE AND retired_at IS NULL', p)[0];
      if (r) reached.add(r.id);
    }
    return [...reached];
  }

  /** R-BTN-189: a broken floor refuses claims and advances on tickets that reach it. */
  private refuseStopped(ticketId: string): void {
    const broken = this.reachedRepositories(ticketId)
      .flatMap((r) => this.c.policies.brokenUnderFloors(r).map((b) => ({ ...b, repository: r })))[0];
    if (broken) {
      throw new BatonError('not-eligible', `${ticketId}: the floor ${broken.floor} is broken on ${broken.repository} (${broken.guarantee}) (R-BTN-189)`, { rule: 'floor', rule_code: 'floor-broken', repository: broken.repository });
    }
  }

  /** R-BTN-376: only the ticket's own arena's pin, and only for a new claim. */
  private stoppedDibber(repository: string): string | null {
    return this.memo(this.cache?.dibberPins, repository, () => {
      const pin = dibberSource(this.c.store, repository)?.pin;
      return dibberPinBelow(pin, this.c.dibberMin) ? pin : null;
    });
  }

  private refuseDibber(repository: string): void {
    const pin = this.stoppedDibber(repository);
    if (pin !== null) throw new BatonError('not-eligible', `${repository}: Dibber pin ${pin} is below Baton's minimum ${this.c.dibberMin} (R-BTN-376)`,
      { rule: 'dibber', rule_code: 'dibber-pin' });
  }

  /** Release every active claim that reaches a repository with a broken floor. */
  releaseForFloor(repository: string): void {
    const holders = this.rows<{ id: number; ticket_id: string; runner_id: number | null }>(
      `SELECT c.id, c.ticket_id, c.runner_id FROM claims c
       WHERE c.status = 'active' AND (c.ticket_id LIKE ? || ':%' OR c.ticket_id IN (SELECT t.ticket_id FROM ticket_repositories t WHERE t.repository_key = lower(?)))`,
      repository, this.forgePathOf(repository)).filter((h) => this.reachedRepositories(h.ticket_id).includes(repository));
    for (const h of holders) {
      if (h.runner_id != null) {
        this.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status) VALUES ('release', ?, 'server', ?, ?, 'pending')`,
          JSON.stringify({ ticket_id: h.ticket_id, reason: 'floor' }), h.runner_id, this.c.now());
      }
      this.finish(h.id, h.ticket_id, 'released', 'released:floor', 'server', { detail: `floor on ${repository}` });
    }
  }

  /** A repository's forge path, for matching a ticket's `repos:` entries. */
  private forgePathOf(repository: string): string {
    return this.rows<{ github: string }>('SELECT github FROM repositories WHERE id = ?', repository)[0]?.github ?? '';
  }

  // ── what matching reads ─────────────────────────────────────────────────────────────────

  private runner(id: number): RunnerFacts {
    const w = this.rows<Omit<RunnerFacts, 'holdings' | 'provided' | 'courses' | 'tags' | 'grants' | 'protocol'> & { created_by: string | null; protocol_json: string | null }>(
      `SELECT w.id, w.kind, w.incarnation, w.lease_timeout_ms, w.last_seen_at, w.last_activity_at, w.credential_id, w.isolation, w.concurrency, w.protocol_json,
              (SELECT COUNT(*) FROM claims k WHERE k.runner_id = w.id AND k.status = 'active') AS held,
              (SELECT COUNT(*) FROM runners s JOIN claims k ON k.runner_id = s.id
               WHERE s.credential_id = w.credential_id AND k.status = 'active') AS keyHeld, c.created_by
       FROM runners w JOIN credentials c ON c.id = w.credential_id WHERE w.id = ?`, id)[0];
    if (!w) throw new BatonError('unauthenticated', 'no such runner');
    const held = this.rows<{ capability: string; provided: number }>('SELECT capability, provided FROM runner_capabilities WHERE runner_id = ?', id);
    const holdings = new Set(held.map((r) => r.capability));
    const provided = new Set(held.filter((r) => r.provided).map((r) => r.capability));
    const courses = this.rows<{ repository: string; course: string; version: number }>(
      'SELECT repository_id AS repository, course_id AS course, version FROM runner_courses WHERE runner_id = ? ORDER BY repository_id, course_id', id);
    const tags = this.rows<{ tag: string }>('SELECT tag FROM runner_tags WHERE runner_id = ? ORDER BY tag', id).map((r) => r.tag);
    const { created_by, protocol_json, ...facts } = w;
    return { ...facts, holdings, provided, courses, tags, protocol: protocol_json ? JSON.parse(protocol_json) as RunnerProtocol : undefined,
      grants: this.grantsOf(w.credential_id, created_by) };
  }

  /** R-BTN-121 (B-429): the runner's holdings that do not count in `repository` — declared, but of
   *  a type a course there leaves to the executor. */
  private uncounted(w: RunnerFacts, repository: string): Set<string> {
    if ([...w.holdings].every((c) => !c.includes(':') || w.provided.has(c))) return new Set();
    return uncounted(w.holdings, w.provided, this.memo(this.cache?.executorTypes, repository, () => executorTypes(this.c.store, repository)));
  }

  /** Rule 4's H before the grant: what the runner declares or its executor provides there. */
  private holdingsIn(w: RunnerFacts, repository: string): Set<string> {
    const out = this.uncounted(w, repository);
    return out.size ? new Set([...w.holdings].filter((c) => !out.has(c))) : w.holdings;
  }

  /** R-BTN-58: a granted key's grants in force by repository. A key an owner or administrator
   *  registered works only where it is granted. A BATON_KEYS seed key's allow-list is its grant
   *  for every repository it may reach (B-104 deletes §11.1's refusal of a heartbeat declaring
   *  an ungranted capability, so the intersection moved into rule 4, where the grant bounds H);
   * the seed retires with R3-1240's grants. A bearer token keeps null's interim reach. */
  private grantsOf(credential: string, createdBy: string | null): RunnerFacts['grants'] {
    // B-104 (round 1, A1): an interim credential — a bearer token's policy or a BATON_KEYS seed
    // (any key no owner or administrator granted) — is bound by its allow-list exactly as a
    // granted key is by its grant, since §11.1's refusal of a heartbeat declaring an ungranted
    // capability was deleted: rule 4's H = declared ∩ allow-list, on every repository it may
    // reach. Never null — null meant unbounded, and nothing is unbounded any more.
    if (!isGrantedKey(createdBy)) {
      // 3-r3-1: ONE expansion, here at the source — an allow-list entry naming `<type>:*`
      // admits the runner's declared holdings of that type, so every reader of the grant
      // (gatesFor, the candidate query, the fleet) sees the same set instead of gatesFor alone
      // widening it.
      const allowed = this.rows<{ allowed_capabilities: string; frozen_at: number | null }>(`SELECT allowed_capabilities,
        (SELECT frozen_at FROM runner_cutover) AS frozen_at FROM credentials WHERE id = ?`, credential)[0];
      const listed = allowed ? (JSON.parse(allowed.allowed_capabilities) as string[]) : [];
      const set = new Set(listed);
      if (listed.some((c) => c.endsWith(':*'))) {
        const declared = this.rows<{ capability: string }>('SELECT capability FROM runner_capabilities WHERE runner_id IN (SELECT id FROM runners WHERE credential_id = ?)', credential).map((r) => r.capability);
        for (const c of declared) if (listed.includes(`${c.split(':')[0]}:*`)) set.add(c);
      }
      const capabilities = [...set];
      return Object.fromEntries(this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL')
        .filter((r) => allowed?.frozen_at == null || runnerKeyAllowed(this.c.store, credential, r.id))
        .map((r) => [r.id, { capabilities: allowed?.frozen_at == null ? capabilities : frozenLegacyCaps(this.c.store, credential, r.id, capabilities), max_claims: 1 }]));
    }
    const patterns = groupBy(this.rows<{ repository_id: string; capability_pattern: string }>(
      `SELECT c.repository_id, c.capability_pattern FROM grant_capabilities c JOIN runner_grants g
       ON g.credential_id = c.credential_id AND g.repository_id = c.repository_id
       WHERE c.credential_id = ? AND g.revoked_at IS NULL`, credential), 'repository_id');
    return Object.fromEntries(this.rows<{ repository_id: string; max_claims: number }>(
      'SELECT repository_id, max_claims FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', credential)
      .filter((g) => runnerKeyAllowed(this.c.store, credential, g.repository_id))
      .map((g) => [g.repository_id, { capabilities: (patterns.get(g.repository_id) ?? []).map((c) => c.capability_pattern as string), max_claims: g.max_claims }]));
  }

  /** R-BTN-4: concurrency counts this runner; the grant counts every runner of its key. */
  private claimRoom(w: RunnerFacts, repository: string | null): number {
    const own = w.concurrency - w.held;
    return repository == null ? own : Math.min(own, (w.grants?.[repository]?.max_claims ?? 1) - w.keyHeld);
  }

  /** R-BTN-4: refuse a claim past the runner's bound, naming both numbers. */
  private refuseFull(w: RunnerFacts, repository: string | null): void {
    if (this.claimRoom(w, repository) > 0) return;
    const grant = repository == null ? null : w.grants?.[repository]?.max_claims ?? 1;
    throw new BatonError('not-eligible',
      `this runner holds ${w.held} claim(s) with concurrency ${w.concurrency}${grant != null ? `; its key holds ${w.keyHeld} claim(s), with max_claims ${grant} on ${repository}` : ''} (R-BTN-4)`,
      { rule: 'max-claims', rule_code: 'max-claims', held: w.held, concurrency: w.concurrency,
        ...(grant != null ? { max_claims: grant, key_held: w.keyHeld } : {}) });
  }

  /** A ticket's filter fields and where the head snapshot places it (R-BTN-33, R-BTN-70). */
  private item(id: string): ItemFacts | null {
    return this.memo(this.cache?.item, id, () => this.readItem(id));
  }
  private readItem(id: string): ItemFacts | null {
    const r = this.rows<{ id: string; repository_id: string; course_id: string; path: string; requires_clause: string; operator_only: number; rank: number | null; course_fields_json: string | null; expedite: number; last_written_by: string | null; brief: string | null }>(
      'SELECT id, repository_id, course_id, path, requires_clause, operator_only, rank, course_fields_json, expedite, last_written_by, brief FROM tickets WHERE id = ?', id)[0];
    if (!r) return null;
    const requires = r.requires_clause === 'listed'
      ? this.rows<{ name: string }>('SELECT name FROM ticket_requires WHERE ticket_id = ? ORDER BY name', id).map((x) => x.name)
      : null;
    const s = this.rows<{ station: string; path: string; next_leg: string | null; to_end: number; handoff_url: string | null }>(
      'SELECT station, path, next_leg, to_end, handoff_url FROM ticket_stations WHERE ticket_id = ?', id)[0] ?? null;
    return {
      id: r.id, repository: r.repository_id, course: r.course_id, path: r.path, requires, operator_only: !!r.operator_only, rank: r.rank, courseFields: r.course_fields_json,
      expedite: !!r.expedite || !!this.override(id)?.expedite,
      ...((w) => (w ? { last_written_by: w } : {}))(writtenBy(r.last_written_by)),
      ...((b) => (b ? { brief: b } : {}))(briefMark(r.brief)),
      station: s ? { station: s.station, path: JSON.parse(s.path) as Step[], next_leg: s.next_leg, to_end: s.to_end, handoff_url: s.handoff_url } : null,
    };
  }

  /** `GET /v1/repositories/{repository}/tickets/{ticket}` (§11, R-BTN-194): the ticket as Baton
   *  holds it — its filter fields, where the head snapshot places it, who last pushed its body
   *  and its brief mark (B-127) — for the principals that may read its blocks. Null when the ticket is not on the board. */
  ticketView(id: string): Record<string, unknown> | null {
    const item = this.item(id);
    if (!item) return null;
    const r = this.rows<{ title: string; project: string | null; expedite: number; snapshot_sha: string; course_id: string; parent: string | null }>(
      'SELECT title, project, expedite, snapshot_sha, course_id, parent FROM tickets WHERE id = ?', id)[0];
    // R-BTN-86 (§4.6, R3-1258): the ticket's tree — its parent, and its children open and
    // closed — the data the Courses ticket view draws its tree from.
    const children = this.rows<{ id: string; station: string | null }>(
      `SELECT t.id, s.station FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.parent = ? ORDER BY t.id`, id);
    const closed = this.rows<{ ticket_id: string; closed_as: string }>(
      'SELECT ticket_id, closed_as FROM closed_tickets WHERE parent = ? ORDER BY ticket_id', id);
    return {
      ticket_id: item.id, repository: item.repository, course_id: r?.course_id ?? item.course, title: r?.title ?? null,
      path: item.path, requires: item.requires ?? [], operator_only: item.operator_only, expedite: item.expedite,
      rank: item.rank, snapshot_sha: r?.snapshot_sha ?? null,
      parent: r?.parent ?? null,
      children: [
        ...children.map((c) => ({ ticket_id: c.id, station: c.station })),
        ...closed.map((c) => ({ ticket_id: c.ticket_id, closed: c.closed_as })),
      ],
      station: item.station ? { station: item.station.station, path: item.station.path, next_leg: item.station.next_leg, to_end: item.station.to_end,
        ...(item.station.handoff_url ? { handoff_url: item.station.handoff_url } : {}) } : null,
      ...(item.last_written_by ? { last_written_by: item.last_written_by } : {}),
      ...(item.brief ? { brief: item.brief } : {}),
    };
  }

  private override(id: string) {
    return this.memo(this.cache?.override, id, () =>
      this.rows<{ expedite: number; hold: number; hold_reason: string | null; retry_after: number | null }>('SELECT expedite, hold, hold_reason, retry_after FROM ticket_overrides WHERE ticket_id = ?', id)[0] ?? null);
  }

  /** The counter's last number handed out for `repo` (R-BTN-62): recorded with a claim, an
   *  advance and an end, so only a reading numbered above it can judge them. */
  handedOut(repo: string): number {
    return this.rows<{ n: number }>('SELECT last_handed_out AS n FROM board_head WHERE repository_id = ?', repo)[0]?.n ?? 0;
  }

  /** R-BTN-88 (§4.8): the freeze in force, or null — a frozen Baton refuses new claims (the
   *  gate in `claim`), never lease upkeep. */
  frozenAt(): number | null {
    const raw = this.rows<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'frozen_at'`)[0]?.value;
    const n = raw == null ? NaN : Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }

  /** The leg as the head snapshot posted it for the ticket, its barred tags (R-BTN-70), and what
   *  the course file asks of whoever takes it (R-BTN-106, R-BTN-107). */
  private postedLeg(item: ItemFacts, leg: string, phase: Phase, withRunner = true, state?: GateLeg['state']): GateLeg {
    const n = state === undefined ? this.rows<{ state: 'ready' | 'waiting' }>('SELECT state FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', item.id, leg)[0]?.state ?? null : state;
    const posted = this.rows<{ tag: string }>('SELECT tag FROM ticket_bars WHERE ticket_id = ? AND leg = ? ORDER BY tag', item.id, leg).map((r) => r.tag);
    return this.gateLeg(item, leg, phase, n, posted, withRunner);
  }

  private gateLeg(item: GateTicket, leg: string, phase: Phase, state: GateLeg['state'], posted: string[], withRunner = true): GateLeg {
    const g = this.stations.graph(item.repository, item.course);
    const def = g?.legs.get(leg);
    // R-BTN-106 (B-168): the course file's `no_chain_from` alone — the owners have no second
    // statement of it. Each name is followed through `renamed_from`, as the leg itself is.
    const noChainFrom = [...new Set((def?.noChainFrom ?? []).map((l) => (g ? resolveLeg(g, l) ?? l : l)))];
    // R-BTN-120: the file's own `requires.capabilities`, which rule 4 reads beside the clause.
    // R-BTN-116: whether the leg is a person's, which rule `person` refuses at a claim or an advance.
    const outputs = def?.outputs;
    const standardOutputs = withRunner && phase === 'claim' && outputs
      ? this.memo(this.cache?.standardOutputs, JSON.stringify([item.repository, item.course, leg]), () =>
        this.standardOutputs(item.repository, Object.values(outputs).map((output) => output.schema)))
      : undefined;
    // R-BTN-121 (B-329): whether the ticket's `human-operator` counts here — at every leg of a
    // course with no operator legs, else at those alone.
    return { name: leg, state, bars: [...new Set([...posted, ...(withRunner ? this.ownerBarTags(item, leg, phase) : [])])], noChainFrom, isolation: def?.isolation ?? null, requires: def?.requires ?? [], person: def?.person || !!def?.arrives, standardOutputs, sessions: def?.sessions ?? false,
      humanOperatorCounts: humanOperatorCounts(g, leg) };
  }

  /** R-BTN-108: course schemas are supplied by the checkout, but every standard schema they
   * reach has to be present in the CLI's own registry. */
  private standardOutputs(repo: string, pending: string[]): string[] {
    const seen = new Set<string>();
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const schema = this.c.schema(repo, id);
      if (schema) for (const ref of schemaRefs(schema)) pending.push(ref);
    }
    return [...seen].filter((id) => id.startsWith('std:')).sort();
  }

  /** R-BTN-106: the legs `credential` has run on the ticket, in this claim or an earlier one —
   *  `claim_legs` through each claim's runner to its credential — as current names. */
  private ranByKey(item: GateTicket & { id: string }, credential: string): string[] {
    const g = this.stations.graph(item.repository, item.course);
    return this.rows<{ leg: string }>(
      `SELECT DISTINCT l.leg FROM claim_legs l JOIN claims k ON k.id = l.claim_id JOIN runners w ON w.id = k.runner_id
       WHERE k.ticket_id = ? AND w.credential_id = ?`, item.id, credential).map((r) => (g ? resolveLeg(g, r.leg) ?? r.leg : r.leg));
  }

  /** R-BTN-106, R-BTN-372: the legs `person` has run on the ticket in their session claims —
   *  `chain` counts the person once, whichever form the claim took. */
  private ranByPerson(item: GateTicket & { id: string }, person: string): string[] {
    const g = this.stations.graph(item.repository, item.course);
    return this.rows<{ leg: string }>(
      `SELECT DISTINCT l.leg FROM claim_legs l JOIN claims k ON k.id = l.claim_id WHERE k.ticket_id = ? AND k.person = ?`, item.id, person)
      .map((r) => (g ? resolveLeg(g, r.leg) ?? r.leg : r.leg));
  }

  /** R-BTN-67: the tags the owner bars in force bar from `leg` of the ticket — its course's bars and
   *  those for `*`, on every leg or on the legs they name (followed through `renamed_from`); at an
   *  advance only those that apply at advances. */
  private ownerBarTags(item: GateTicket, leg: string, phase: Phase): string[] {
    const g = this.stations.graph(item.repository, item.course);
    return this.memo(this.cache?.bars, item.repository, () => this.c.admin.bars([item.repository], this.c.now()))
      .filter((b) => (b.course === '*' || b.course === item.course) && (phase === 'claim' || b.applies === 'claim+advance')
        && (!b.legs.length || b.legs.some((l) => (g ? resolveLeg(g, l) ?? l : l) === leg)))
      .map((b) => b.tag);
  }

  private attestationBlocks(ticket: string, leg: string) {
    return this.rows<AttestationBlock>(`SELECT kind, ref, leg, binds, why, since FROM ticket_blocks
      WHERE ticket_id = ? AND leg = ? AND kind = 'attestation' ORDER BY ref`, ticket, leg);
  }

  private attestationAdvice(ticket: string, leg: string) {
    return this.attestationBlocks(ticket, leg).filter((b) => b.binds === 'advice');
  }

  /** `gatesFor`'s inputs for one ticket (§7.2), from Baton's own tables (R-BTN-33). */
  private gate(asker: RunnerFacts | SessionHolder | null, item: ItemFacts, leg: string, phase: Phase, opts: { except?: number; authorized?: boolean; from?: string; holderBars?: string[]; retryAfter?: number | null; projection?: ProjectedGate; removed?: (verdict: GateVerdict, facts: GateContext) => void; missingCapabilities?: (names: string[]) => void } = {}): GateVerdict {
    const ticket: GateTicket = { repository: item.repository, course: item.course, requires: item.requires, operator_only: item.operator_only };
    const core = this;
    const person = asker && 'person' in asker ? asker.person : null;
    const w = person == null ? asker as RunnerFacts | null : null;
    const override = opts.projection ?? this.override(item.id);
    const facts: GateContext = {
      now: this.c.now(),
      claims: this.rows(`SELECT status, confirmed_at, fence_pending FROM claims WHERE ticket_id = ? AND id IS NOT ? AND (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1))`, item.id, opts.except ?? null),
      override: opts.retryAfter === undefined ? override : { hold: override?.hold ?? 0, retry_after: opts.retryAfter },
      // Rule 9 (R-BTN-65): a ticket whose course is not registered fits no runner.
      ...this.courseGateFacts(item),
      get lastEndObservation() { return core.rows<{ n: number | null }>('SELECT MAX(end_observation) AS n FROM claims WHERE ticket_id = ?', item.id)[0]?.n ?? -1; },
      holderBars: opts.holderBars,
      get attestationBlocks() {
        return opts.projection?.attestationBlocks ?? core.attestationBlocks(item.id, leg);
      },
      get ranByKey() { return w ? core.ranByKey(item, w.credential_id) : person != null ? core.ranByPerson(item, person) : []; },
      blocks: opts.projection?.blocks ?? this.rows<{ kind: string; leg: string }>(
        `SELECT b.kind, b.leg FROM ticket_blocks b WHERE b.ticket_id = ? AND b.kind IN ('ticket', 'decision', 'need', 'condition')
           AND (? = 'claim' OR b.kind <> 'ticket' OR instr(b.ref, '@') > 0)`, item.id, phase),
      // R-BTN-178: rule 11's fact — the seats claims other than the asking one hold (a claim's
      // own seat never counts against it, so an advance excludes the advancing claim here).
      get seats() { return core.seatFacts(item, leg, opts.except ?? null); },
      get flow() { return opts.authorized ? undefined : core.c.flow.check(item, leg, opts.except, opts.from, core.cache?.flow); },
      missingCapabilities: opts.missingCapabilities,
    };
    // R-BTN-372: a session claim asks as itself — its own rule 4 set and rule `sessions`.
    const gateAsker: GateRunner | GateSession | null = person != null
      ? { session: true, executorTypes: executorTypes(this.c.store, item.repository), arrivalAdmitted: this.c.policies.admitsSessionArrival(item.repository) }
      : w && { ...w, holdings: this.holdingsIn(w, item.repository) };
    const verdict = gatesFor(gateAsker, ticket, this.postedLeg(item, leg, phase, !!asker, opts.projection?.state), phase, facts);
    opts.removed?.(verdict, facts);
    return verdict;
  }

  private courseGateFacts(item: GateTicket) {
    return {
      minRunnerVersion: this.memo(this.cache?.minVersion, `${item.repository}\u0000${item.course}`, () =>
        this.rows<{ v: number }>('SELECT min_runner_version AS v FROM courses WHERE repository_id = ? AND id = ?', item.repository, item.course)[0]?.v ?? Number.POSITIVE_INFINITY),
      headObservation: this.memo(this.cache?.head, item.repository, () =>
        this.rows<{ n: number }>('SELECT observation AS n FROM board_head WHERE repository_id = ?', item.repository)[0]?.n ?? 0),
    };
  }

  /** R-BTN-178: the capabilities rule 4 matched for this leg — the ticket's requires clause and
   *  the leg's own (§6.6), expanded as `graphOf` expanded the file. Seats are written from this
   *  set as it stands when the leg starts; a later snapshot never changes a held seat. */
  private rule4Set(item: GateTicket, leg: string): Set<string> {
    const g = this.stations.graph(item.repository, item.course);
    const def = g?.legs.get(leg);
    const ticketNeeds = capabilitiesOf(item.requires);
    if (!humanOperatorCounts(g, leg)) ticketNeeds.delete('human-operator');
    return new Set([...ticketNeeds, ...(def?.requires ?? [])]);
  }

  /** Rule 11's fact (R-BTN-178, §6.11): each capability with a capacity in rule 4's set for this
   *  leg, with the seats claims other than `except` hold on it — active claims and fence-pending
   *  reaped ones (R-BTN-19), counted across every repository of the tenant (R-BTN-137). Empty,
   *  and one query, when no capability has a capacity. */
  private seatFacts(item: GateTicket, leg: string, except: number | null): Record<string, { capacity: number; held: number }> {
    const out: Record<string, { capacity: number; held: number }> = {};
    const read = () => this.rows<{ capability: string; capacity: number }>('SELECT capability, capacity FROM capability_capacity');
    const caps = this.cache ? (this.cache.capacity ??= read()) : read();
    if (!caps.length) return out;
    const needs = this.rule4Set(item, leg);
    for (const c of caps) {
      if (!needs.has(c.capability)) continue;
      // All claim candidates see the same occupancy before the holder is inserted.
      // An advance excludes its own claim, so it cannot reuse that count.
      const held = this.memo(except === null ? this.cache?.occupiedSeats : undefined, c.capability, () => this.rows<{ n: number }>(
        `SELECT count(*) AS n FROM claim_seats s JOIN claims k ON k.id = s.claim_id
          WHERE s.capability = ? AND k.id IS NOT ?
            AND (k.status = 'active' OR (k.status = 'reaped' AND k.fence_pending = 1))`, c.capability, except)[0].n);
      out[c.capability] = { capacity: c.capacity, held };
    }
    return out;
  }

  /** R-BTN-178: the claim's seats, written in the claim's or the advance's own transaction — one
   *  row per capability with a capacity in rule 4's set for the leg it starts, the set as it
   *  stands then (a later snapshot changes no held seat). An advance rewrites the set, so one
   *  into a leg not requiring a capability releases that seat; the claim's end deletes the rest. */
  private writeSeats(claimId: number, item: ItemFacts, leg: string | null): void {
    this.exec('DELETE FROM claim_seats WHERE claim_id = ?', claimId);
    if (leg == null) return;
    const capped = this.rows<{ capability: string }>('SELECT capability FROM capability_capacity').map((r) => r.capability);
    if (!capped.length) return;
    const needs = this.rule4Set(item, leg);
    for (const capability of capped) {
      if (needs.has(capability)) this.exec('INSERT OR IGNORE INTO claim_seats (claim_id, capability) VALUES (?, ?)', claimId, capability);
    }
  }

  /** R-BTN-178: the claims holding a capability's seats, for a rule-11 refusal's message — the
   *  holders' hostnames and tickets, named only where the caller's key is granted on the holder's
   *  repository (R-BTN-99); an interim key, granted everywhere (B-104, A1), sees them all. */
  private seatHolders(capability: string, except: number | null, w?: RunnerFacts): string[] {
    return this.rows<{ id: number; ticket_id: string; hostname: string }>(
      `SELECT k.id, k.ticket_id, w.hostname FROM claim_seats s JOIN claims k ON k.id = s.claim_id JOIN runners w ON w.id = k.runner_id
        WHERE s.capability = ? AND k.id IS NOT ?
          AND (k.status = 'active' OR (k.status = 'reaped' AND k.fence_pending = 1))
        ORDER BY k.id`, capability, except)
      .filter((h) => w == null || w.grants == null || w.grants[repositoryOf(h.ticket_id)] != null)
      .map((h) => `claim ${h.id} on ${h.ticket_id} by ${h.hostname}`);
  }

  /** Rule 2's count (advice): active Baton claims on expedited tickets, not git in-progress — an
   *  own expedite or one a dependency target inherits (R-BTN-370), which shares the lane. */
  private expediteActive(): number {
    return this.rows<{ n: number }>(
      `SELECT count(*) AS n FROM claims c LEFT JOIN tickets w ON w.id = c.ticket_id
       LEFT JOIN ticket_overrides o ON o.ticket_id = c.ticket_id
       LEFT JOIN inherited_urgency u ON u.ticket_id = c.ticket_id
       WHERE c.status = 'active' AND (w.expedite = 1 OR o.expedite = 1 OR u.expedite_from IS NOT NULL)`)[0].n;
  }

  /** R-BTN-370: whether a dependency target inherits expedite — rule 2's lane and R-BTN-79's
   *  closed intake read it as an expedite. */
  private inheritsExpedite(id: string): boolean {
    return this.rows('SELECT 1 FROM inherited_urgency WHERE ticket_id = ? AND expedite_from IS NOT NULL', id).length > 0;
  }

  /**
   * §7.2's candidate query, the mirror of `gatesFor` at a claim: per (repository, course) group,
   * the tickets whose queued leg is ready with none of its posted barred tags on the runner, a
   * sync since their last end, rules 3, 4, 9 and
   * 10, in the default order — expedite, `to_end`, rank, `ready_since`, id — numbered within the
   * group, and the `page`th 50 of each group. Only cut-over repositories are claimed through Baton.
   * Rule 9 is per group, so it is read after the query (`r9`): `rule9` drops the groups it
   * refuses, and one reading serves the recommendation and a refusal's `stale-skills` check
   * alike (B-237).
   */
  /** The reference query's legs never offered, by `<repository>/<course>`: each course's person
   *  legs (R-BTN-116), and with a bounded claim's leg list (R-BTN-72, S-BTN-75) every leg outside
   *  it — the same exclusion, so the query's text, and its SQL dialect inventory, stay as they are. */
  private unofferedLegs(only?: readonly string[]): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const k of this.rows<{ r: string; c: string; legs: string }>('SELECT repository_id AS r, id AS c, person_legs_json AS legs FROM courses WHERE person_legs_json IS NOT NULL')) {
      out[`${k.r}/${k.c}`] = JSON.parse(k.legs) as string[];
    }
    if (only) {
      for (const l of this.rows<{ r: string; c: string; leg: string }>('SELECT repository_id AS r, course_id AS c, leg FROM course_legs')) {
        if (!only.includes(l.leg)) (out[`${l.r}/${l.c}`] ??= []).push(l.leg);
      }
    }
    return out;
  }

  /** R-BTN-121 (B-329): by `<repository>/<course>`, the legs of each course with operator legs
   *  that are not one of them — where a ticket's `human-operator` does not count at rule 4. A
   *  course with none is absent: there it counts at every leg. */
  private legsOutsideOperatorLegs(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const l of this.rows<{ r: string; c: string; leg: string }>(
      `SELECT l.repository_id AS r, l.course_id AS c, l.leg FROM course_legs l JOIN courses k ON k.repository_id = l.repository_id AND k.id = l.course_id
       WHERE json_array_length(k.operator_legs_json) > 0 AND l.leg NOT IN (SELECT value FROM json_each(k.operator_legs_json))`)) {
      (out[`${l.r}/${l.c}`] ??= []).push(l.leg);
    }
    return out;
  }

  private referenceCandidates(w: RunnerFacts, page = 0, rule9 = true, only?: readonly string[], repository?: string, full = false): Candidate[] {
    const ordinary = `(:full = 1 AND (EXISTS (SELECT 1 FROM inherited_urgency u CROSS JOIN tickets t ON t.id = u.ticket_id
      WHERE t.repository_id = w.repository_id AND t.course_id = w.course_id)
      OR EXISTS (SELECT 1 FROM ready_tickets m WHERE m.repository_id = w.repository_id AND m.course_id = w.course_id
                 AND m.rank = ${UNRANKED_ORDINARY_SQL})))`;
    const rank = 'CASE WHEN xu.rank IS NOT NULL AND (w.rank IS NULL OR xu.rank < w.rank) THEN xu.rank ELSE w.rank END';
    const rows = this.named<Candidate>(
      `SELECT id, repository_id, course_id, weight, expedite, ordinary, to_end, rank, ready_since, n FROM (
         SELECT w.id, w.repository_id, w.course_id, p.weight, s.to_end, a.ready_since, ${ordinary} AS ordinary,
                ${rank} AS rank,
                CASE WHEN COALESCE(xo.expedite, 0) > 0 OR w.expedite > 0 THEN 2 WHEN xu.expedite_from IS NOT NULL THEN 1 ELSE 0 END AS expedite,
                ROW_NUMBER() OVER (PARTITION BY w.repository_id, w.course_id
                                   ORDER BY CASE WHEN ${ordinary} THEN 0 WHEN COALESCE(xo.expedite, 0) > 0 OR w.expedite > 0 THEN 2 WHEN xu.expedite_from IS NOT NULL THEN 1 ELSE 0 END DESC,
                                            s.to_end,
                                            CASE WHEN ${ordinary} THEN 0 ELSE ${rank} IS NULL END,
                                            COALESCE(${rank}, CASE WHEN ${ordinary} THEN ${UNRANKED_ORDINARY_SQL} END),
                                            CASE WHEN ${ordinary} THEN COALESCE(a.ready_since, 0) ELSE a.ready_since END, w.id) AS n
         FROM tickets w
         JOIN repositories p ON p.id = w.repository_id
         JOIN ticket_stations s ON s.ticket_id = w.id
         JOIN ticket_next_legs a ON a.ticket_id = w.id AND a.leg = s.next_leg AND a.state = 'ready'          -- rule 1
         LEFT JOIN ticket_overrides xo ON xo.ticket_id = w.id                                                 -- the owner's expedite beside the ticket's
         LEFT JOIN inherited_urgency xu ON xu.ticket_id = w.id                                                -- R-BTN-370: a target's inherited keys
         WHERE p.cutover_at IS NOT NULL AND p.retired_at IS NULL
           AND (:repository IS NULL OR w.repository_id = :repository)
           AND NOT EXISTS (SELECT 1 FROM ticket_bars b JOIN runner_tags t ON t.tag = b.tag
                           WHERE b.ticket_id = w.id AND b.leg = a.leg AND t.runner_id = :runner)                -- rule 8's posted bars
           AND json_extract(:heads, '$."' || w.repository_id || '"')                                         -- (each head's observation, read once: B-237)
               > COALESCE((SELECT MAX(c.end_observation) FROM claims c WHERE c.ticket_id = w.id), -1)          -- §6.7: a sync since the last end
           AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = w.id
                           AND (c.status = 'active'
                                OR (c.status = 'completed' AND c.confirmed_at IS NULL)
                                OR (c.status = 'reaped' AND c.fence_pending = 1)))                             -- rule 3
           AND NOT EXISTS (SELECT 1 FROM ticket_overrides o WHERE o.ticket_id = w.id
                           AND (o.hold = 1 OR o.retry_after > :now))                                          -- rules 3, 10
           AND NOT EXISTS (SELECT 1 FROM ticket_blocks k WHERE k.ticket_id = w.id
                           AND k.kind IN ('ticket', 'decision', 'need', 'condition') AND k.leg IN ('', a.leg))                    -- rule 1's blocks
           AND (EXISTS (SELECT 1 FROM runner_grants g WHERE g.credential_id = :credential
                        AND g.repository_id = w.repository_id AND g.revoked_at IS NULL)                       -- rule 7
                OR NOT EXISTS (SELECT 1 FROM runner_grants g2 WHERE g2.credential_id = :credential))          -- an interim credential reaches every repository (B-104, A1)
           AND NOT EXISTS (SELECT 1 FROM ticket_requires r WHERE r.ticket_id = w.id
                           AND NOT (r.name = 'human-operator' AND a.leg IN (SELECT o.value FROM json_each(COALESCE(json_extract(:operator_free, -- R-BTN-121 (B-329): the ticket's
                               '$."' || w.repository_id || '/' || w.course_id || '"'), '[]')) o))                -- human-operator counts at its course's operator legs alone
                           AND r.name NOT IN (SELECT h.capability FROM (
                                SELECT c.capability FROM runner_capabilities c                                 -- rule 4 (R-BTN-174): the runner's declared holdings,
                                 WHERE c.runner_id = :runner                                                    -- matched by name — its grant there admits them
                                   AND c.capability NOT IN (SELECT u.value FROM json_each(COALESCE(json_extract(:uncounted, '$."' || w.repository_id || '"'), '[]')) u) -- (R-BTN-121's executor types, B-429)
                                   AND (c.capability LIKE 'runner:%'                                        -- 'runner:' capabilities beside them (R-BTN-133)
                                        OR c.capability IN (SELECT j.value FROM runner_grants g, json_each(g.capabilities) j
                                                            WHERE g.credential_id = :credential AND g.repository_id = w.repository_id
                                                              AND g.revoked_at IS NULL)
                                        OR EXISTS (SELECT 1 FROM runner_grants g2, json_each(g2.capabilities) j2                -- and <type>:* admits the type's holdings (R-BTN-58)
                                                    WHERE g2.credential_id = :credential AND g2.repository_id = w.repository_id
                                                      AND g2.revoked_at IS NULL AND j2.value LIKE '%:*'
                                                      AND c.capability LIKE substr(j2.value, 1, length(j2.value) - 1) || '%')
                                        OR (NOT EXISTS (SELECT 1 FROM runner_grants g3 WHERE g3.credential_id = :credential)    -- an interim credential: the allow-list is its
                                            AND c.capability IN (SELECT j4.value FROM json_each((SELECT allowed_capabilities      -- grant (B-104, A1: nothing is unbounded)
                                                                     FROM credentials WHERE id = :credential)) j4)))) h))
           AND a.leg NOT IN (SELECT p.value FROM json_each(COALESCE(json_extract(:person,                          -- rule person (R-BTN-116): a person's leg is
                               '$."' || w.repository_id || '/' || w.course_id || '"'), '[]')) p)                -- never offered, whatever else it holds (each course's, read once)
           AND NOT EXISTS (SELECT 1 FROM courses k, json_each(k.leg_capabilities_json) l                           -- rule 4's leg input (R-BTN-120, B-86), read the same
                           WHERE k.repository_id = w.repository_id AND k.id = w.course_id AND l.key = a.leg      -- way as the ticket's clause; the one literal
                             AND EXISTS (SELECT 1 FROM json_each(l.value) q                                     -- human-operator included — rule 6 is retired (R-BTN-121
                                         WHERE q.value NOT IN (SELECT h.capability FROM (                        -- as amended): declared by that name, granted by that name.
                                              SELECT c.capability FROM runner_capabilities c
                                               WHERE c.runner_id = :runner
                                                 AND c.capability NOT IN (SELECT u.value FROM json_each(COALESCE(json_extract(:uncounted, '$."' || w.repository_id || '"'), '[]')) u)
                                                 AND (c.capability LIKE 'runner:%'
                                                      OR c.capability IN (SELECT j.value FROM runner_grants g, json_each(g.capabilities) j
                                                                          WHERE g.credential_id = :credential AND g.repository_id = w.repository_id
                                                                            AND g.revoked_at IS NULL)
                                                              OR EXISTS (SELECT 1 FROM runner_grants g2, json_each(g2.capabilities) j2
                                                                          WHERE g2.credential_id = :credential AND g2.repository_id = w.repository_id
                                                                            AND g2.revoked_at IS NULL AND j2.value LIKE '%:*'
                                                                            AND c.capability LIKE substr(j2.value, 1, length(j2.value) - 1) || '%')
                                                      OR (NOT EXISTS (SELECT 1 FROM runner_grants g3 WHERE g3.credential_id = :credential)
                                                          AND c.capability IN (SELECT j4.value FROM json_each((SELECT allowed_capabilities
                                                                                                   FROM credentials WHERE id = :credential)) j4)))) h)))
         )
       WHERE n > :page * 50 AND n <= (:page + 1) * 50
       ORDER BY repository_id, course_id, n`,
      { runner: w.id, now: this.c.now(), page, repository: repository ?? null, full: Number(full),
        heads: JSON.stringify(Object.fromEntries(this.rows<{ r: string; n: number }>('SELECT repository_id AS r, observation AS n FROM board_head').map((h) => [h.r, h.n]))),
        person: JSON.stringify(this.unofferedLegs(only)),
        operator_free: JSON.stringify(this.legsOutsideOperatorLegs()),
        uncounted: JSON.stringify(Object.fromEntries(this.rows<{ id: string }>('SELECT id FROM repositories').map((r) => [r.id, [...this.uncounted(w, r.id)]]))),
        // A leg's `requires` is compared as `graphOf` expanded it: the registry writes that view to
        // `leg_capabilities_json` from `legNeedsOf` when it accepts a file (§12.5), so the query reads
        // capabilities only. Rule 4 matches them by name against the declared holdings the grant
        // admits (R-BTN-174); rule 6 is retired, so `human-operator` is the one literal both sides
        // compare. A grant stores capabilities only, so no role is bound.
        granted: w.grants ? 1 : 0, credential: w.credential_id });
    // Rule 9, per group: a course the runner declares at its registered min_runner_version or
    // above (an unregistered course fits no runner) — read once, not once a ticket.
    const min = new Map(this.rows<{ repository_id: string; id: string; v: number }>('SELECT repository_id, id, min_runner_version AS v FROM courses')
      .map((k) => [`${k.repository_id}\u0000${k.id}`, k.v]));
    for (const r of rows) {
      const v = min.get(`${r.repository_id}\u0000${r.course_id}`);
      r.r9 = v != null && w.courses.some((k) => k.repository === r.repository_id && k.course === r.course_id && k.version >= v) ? 1 : 0;
    }
    return rule9 ? rows.filter((r) => r.r9) : rows;
  }

  /** B-287 / S-BTN-243: one ordered index walk per group, no board-wide window sort.
   * The projection contains runner-independent facts; all runner gates remain authoritative.
   * JSON parameters below are small request-local sets, expanded once, never stored documents
   * expanded for every candidate. Page cursors live only for this synchronous decision. */
  candidates(w: RunnerFacts, page = 0, rule9 = true, wanted: string[] | null = null, skipExpedited?: ReadonlySet<string>, batch = 50, only?: readonly string[], repository?: string, scan?: CandidateRead, full = false): Candidate[] {
    if (this.reference) return this.referenceCandidates(w, page, rule9, only, repository, full);
    const groups = scan?.groups ?? this.rows<CandidateGroup>(
      `SELECT k.repository_id, k.id AS course_id, p.weight, k.min_runner_version, h.observation,
              EXISTS (SELECT 1 FROM inherited_urgency u CROSS JOIN tickets t ON t.id = u.ticket_id
                      WHERE u.ticket_id >= k.repository_id || ':' AND u.ticket_id < k.repository_id || ';'
                         AND t.course_id = k.id) AS inherits,
              CASE WHEN ? THEN EXISTS (SELECT 1 FROM ready_tickets m WHERE m.repository_id = k.repository_id
                AND m.course_id = k.id AND m.rank = ${UNRANKED_ORDINARY_SQL}) ELSE 0 END AS rank_tie
       FROM courses k JOIN repositories p ON p.id = k.repository_id JOIN board_head h ON h.repository_id = p.id
       WHERE p.cutover_at IS NOT NULL AND p.retired_at IS NULL${repository ? " AND k.repository_id = ?" : ""}
       ORDER BY k.repository_id, k.id`, Number(full), ...(repository ? [repository] : []));
    if (scan) scan.groups = groups;
    const pages = scan?.pages ?? this.cache?.candidatePages;
    const out: Candidate[] = [];
    const effectiveCaps = `SELECT capability FROM runner_effective_caps WHERE runner_id = ? AND repository_id IN ('', ?)
      AND capability NOT IN (SELECT value FROM json_each(?))`;
    for (const g of groups) {
      const key = `${g.repository_id}\u0000${g.course_id}`;
      if (wanted && !wanted.includes(key)) continue;
      const grant = w.grants?.[g.repository_id];
      if (w.grants && !grant) continue;
      const r9 = w.courses.some((k) => k.repository === g.repository_id && k.course === g.course_id && k.version >= g.min_runner_version) ? 1 : 0;
      if (rule9 && !r9) continue;
      const filters = this.memo(scan?.filters, key, () => {
        const skipped = JSON.stringify([...this.uncounted(w, g.repository_id)]);
        const legs = this.rows<{ leg: string }>(`SELECT l.leg FROM course_legs l
          WHERE l.repository_id = ? AND l.course_id = ? AND l.person = 0
          AND NOT EXISTS (SELECT 1 FROM course_leg_capabilities c
            WHERE c.repository_id = l.repository_id AND c.course_id = l.course_id AND c.leg = l.leg
            AND c.capability NOT IN (${effectiveCaps}))`, g.repository_id, g.course_id, w.id, g.repository_id, skipped).map((l) => l.leg);
        const allowed = only ? legs.filter((leg) => only.includes(leg)) : legs;
        if (!allowed.length) return null;
        // A scalar lookup avoids probing a SQLite temp index for every requirement.
        const { caps } = this.rows<{ caps: string }>(`SELECT json_group_object(capability, 1) AS caps FROM (${effectiveCaps})`, w.id, g.repository_id, skipped)[0];
        return { allowed, caps };
      });
      if (!filters) continue;
      // The first read still supplies the full stale-skills probe for an old course.
      const size = r9 ? batch : 50;
      const prior = page > 0 ? pages?.get(key) : undefined;
      if (prior && prior.count < page * size) continue;
      const cursor = prior?.cursor;
      const eligible = `
         WHERE q.repository_id = ? AND q.course_id = ?
           AND q.last_end_observation < ? AND (q.retry_after IS NULL OR q.retry_after <= ?)
           AND q.leg IN (SELECT value FROM json_each(?))
           AND NOT EXISTS (SELECT 1 FROM json_each(q.required_caps) r WHERE json_extract(?, '$.' || json_quote(r.value)) IS NULL)
           AND NOT EXISTS (SELECT 1 FROM ticket_bars b JOIN runner_tags t ON t.tag = b.tag
             WHERE b.ticket_id = q.ticket_id AND b.leg = q.leg AND t.runner_id = ?)`;
      const skip = skipExpedited?.has(key);
      const offset = page > 0 && !prior;
      const limit = offset ? 'LIMIT ? OFFSET ?' : 'LIMIT ?';
      const ownOrder = '-q.expedite, q.to_end, q.rank IS NULL, COALESCE(q.rank, 0), COALESCE(q.ready_since, -1), q.ticket_id';
      const expedite = 'CASE WHEN q.expedite > 0 THEN 2 WHEN u.expedite_from IS NOT NULL THEN 1 ELSE 0 END';
      const rank = 'COALESCE(u.rank, q.rank)';
      const ordinaryKeys = `q.to_end, COALESCE(${rank}, ${UNRANKED_ORDINARY_SQL}), COALESCE(q.ready_since, 0), q.ticket_id`;
      const inheritedOrder = `-(${expedite}), q.to_end, ${rank} IS NULL, COALESCE(${rank}, 0), COALESCE(q.ready_since, -1), q.ticket_id`;
      // For a full lane, resolve a possible null/max-rank tie before taking the page,
      // even without inheritance. Other groups keep the existing index walk.
      const ordinary = full && (!!g.inherits || !!g.rank_tie);
      const sql = ordinary
        ? `SELECT q.ticket_id AS id, q.repository_id, q.course_id, ${expedite} AS expedite,
                  q.to_end, ${rank} AS rank, q.ready_since
           FROM ready_tickets q INDEXED BY ready_tickets_order
           LEFT JOIN inherited_urgency u ON u.ticket_id = q.ticket_id
           ${eligible} ${cursor ? `AND (${ordinaryKeys}) > (?, ?, ?, ?)` : ''}
           ORDER BY ${ordinaryKeys} ${limit}`
        : g.inherits
        ? `SELECT q.ticket_id AS id, q.repository_id, q.course_id, ${expedite} AS expedite,
                  q.to_end, ${rank} AS rank, q.ready_since
           FROM ready_tickets q INDEXED BY ready_tickets_order
           LEFT JOIN inherited_urgency u ON u.ticket_id = q.ticket_id
           ${eligible} ${skip ? `AND -(${expedite}) = 0` : ''}
           ${cursor ? `AND (${inheritedOrder}) > (?, ?, ?, ?, ?, ?)` : ''}
           ORDER BY ${inheritedOrder} ${limit}`
        : `SELECT q.ticket_id AS id, q.repository_id, q.course_id, 2 * q.expedite AS expedite,
                  q.to_end, q.rank, q.ready_since
           FROM ready_tickets q INDEXED BY ready_tickets_order
           ${eligible} ${skip ? 'AND -q.expedite = 0' : ''}
           ${cursor ? `AND (${ownOrder}) > (?, ?, ?, ?, ?, ?)` : ''}
           ORDER BY ${ownOrder} ${limit}`;
      const tail = cursor && (ordinary ? [cursor[1], ...cursor.slice(3)] : g.inherits ? cursor : [cursor[0] / 2, ...cursor.slice(1)]);
      const result = this.rows<Omit<Candidate, 'n' | 'r9' | 'weight'>>(sql,
        g.repository_id, g.course_id, g.observation, this.c.now(),
        JSON.stringify(filters.allowed), filters.caps, w.id, ...(tail ?? []), size, ...(offset ? [page * size] : []));
      const found = result.map((r, i) => ({ ...r, weight: g.weight, r9, n: page * size + i + 1, ordinary: Number(ordinary) }));
      rememberCandidatePage(pages, key, found);
      out.push(...found);
    }
    return out;
  }

  /** Reconstruct the static part of the indexed candidate filter and order. */
  private packedCandidateGroups(w: RunnerFacts, scan: CandidateRead, facts: Iterable<QueueFact>): Map<string, PackedCandidate[]> {
    const groups = new Map((scan.groups ?? []).map((g) => [`${g.repository_id}\0${g.course_id}`, g]));
    const filters = new Map([...scan.filters].flatMap(([key, f]) => f ? [[key, {
      legs: new Set(f.allowed), caps: new Set(Object.keys(JSON.parse(f.caps) as Record<string, number>)),
    }] as const] : []));
    const tags = new Set(w.tags);
    const out = new Map<string, PackedCandidate[]>();
    for (const q of facts) {
      const key = `${q.repository_id}\0${q.course_id}`;
      const g = groups.get(key);
      const f = filters.get(key);
      if (!g || !f || !q.candidate || q.last_end_observation >= g.observation
        || !f.legs.has(q.leg) || q.candidate.required_caps.some((cap) => !f.caps.has(cap)) || q.bars.some((tag) => tags.has(tag))) continue;
      const { to_end, rank, ready_since, expedite } = q.candidate;
      const rows = out.get(key) ?? [];
      const row = { id: q.ticket_id, repository_id: q.repository_id, course_id: q.course_id, weight: g.weight,
         to_end, rank, ready_since, expedite, ordinary: Number(!!g.inherits || !!g.rank_tie), r9: 1, n: 0 };
      rows.push({ row, key: candidateKey(row), retryAfter: q.retry_after });
      out.set(key, rows);
    }
    for (const rows of out.values()) rows.sort((a, b) => compareCandidateKeys(a.key, b.key));
    return out;
  }

  /** Continue after the actual tail, not an offset into today's eligible rows: a backoff
   * can expire between pages. Offer rejections still occupy a slot, as in the index walk. */
  private packedCandidatePage(rows: readonly PackedCandidate[], pages: Map<string, CandidatePage>, group: string, batch: number): Candidate[] {
    const prior = pages.get(group);
    if (!prior) return [];
    const now = this.c.now();
    const out: Candidate[] = [];
    for (const { row, key, retryAfter } of rows) {
      if (compareCandidateKeys(key, prior.cursor) <= 0 || (retryAfter != null && retryAfter > now)) continue;
      out.push({ ...row, n: prior.count + out.length + 1 });
      if (out.length === batch) break;
    }
    rememberCandidatePage(pages, group, out);
    return out;
  }

  /**
   * R-BTN-45 and R-BTN-61: the legs this runner may take, sorted. Each (repository, course) group
   * is read 50 at a time in the default order, each candidate re-checked by
   * `gatesFor`; a group left short of `limit` reads its next page, at most 4. The groups merge by
   * expedite, the repository's weight, the place in the group, `to_end`, `ready_since` and id.
   * Rule 2 is advice: past the expedite lane's bound an expedited ticket loses its lane and says
   * so (`expedite-bound`). Every entry passes every gate.
   *
   * B-237: gated lazily, in the order the merge reads — a group stops gating once `limit` have
   * passed (under a full lane, once `limit` of its expedited and `limit` of its others have, the
   * two runs the lane's re-sort merges), since no later row of the group can reach the first
   * `limit`; the answer is the one gating every candidate gives. `page0` is the first reading,
   * every group's, rule 9's included, for a refusal's `stale-skills` check.
   */
  private recommend(w: RunnerFacts, limit: number, out?: ClaimPrefix, all = false, only?: readonly string[], repository?: string, projected = false): Recommendation[] {
    const groups = new Map<string, { rows: (Candidate & { item?: ItemFacts })[]; done: boolean; passed: [number, number]; cut: boolean }>();
    // B-127 (fail closed, unpenalised): no ticket of a repository whose required control has no
    // signed version is recommended — see unsignedControlBlocked.
    const unsignedBlocked = this.unsignedControlBlocked();
    const full = out?.full ?? (this.expediteActive() >= EXPEDITE_BOUND);
    if (out) out.full = full;
    const lazy = !this.reference;
    const facts = projected ? new Map(this.queueFacts(w).map((q) => [q.ticket_id, q])) : null;
    let packedGroups: Map<string, PackedCandidate[]> | undefined;
    const packedPass = new Map<string, boolean>();
    const passes = (q: QueueFact) => this.memo(packedPass, q.ticket_id, () => this.queueOfferExclusion(w, q, this.c.now()) === null);
    // B-239: for a small prefix, don't read 50 candidates before checking the first ten.
    // Keep the legacy 200-candidate horizon unless pressure can hide a
    // departure or a closed course has a known recovery behind new filings.
    const batch = lazy && !all && !full && limit <= 10 ? 10 : 50;
    const sortedPages = full && lazy && !all && limit <= 10;
    const probe = full && limit === 1 ? out : undefined;
    const controlled = new Set<string>();
    for (let page = 0; ; page++) {
      const wanted = page === 0 ? null : [...groups].filter(([k, g]) => !g.done && (all
        ? !lazy || g.passed[0] < limit
        : !g.cut && g.rows.length < limit && (page * batch < 200 || controlled.has(k)))).map(([k]) => k);
      if (wanted && !wanted.length) break;
      let read: Candidate[];
      if (page === 0 && lazy) {
        // A full lane uses the reference page size even for the short probe.
        if (probe) probe.scan = { filters: new Map(), pages: new Map() };
        const all = (full ? out?.page0 : undefined) ?? this.candidates(w, 0, false, null, undefined, batch, only, repository, out?.scan, full);
        if (out) out.page0 = all;
        read = all.filter((r) => r.r9);
      } else if (facts && out?.scan && wanted) {
        const scan = out.scan;
        const packed = packedGroups ??= this.packedCandidateGroups(w, scan, facts.values());
        read = wanted.flatMap((key) => this.packedCandidatePage(packed.get(key) ?? [], scan.pages, key, batch));
      } else {
        // With the lane full, expedited rows are the first sorted run. Once it cannot
        // contribute more to the merged prefix, page only the unexpedited run.
        const skipExpedited = all && full && lazy ? new Set(wanted?.filter((k) => groups.get(k)!.passed[1] >= limit)) : undefined;
        read = this.candidates(w, page, false, wanted, skipExpedited, batch, only, repository, out?.scan, full);
      }
      // Keep page membership and the existing stopping point, but gate a small prefix in
      // the order we'll actually return it. At most `limit` passes from any one page can
      // make the group's result, even if a later page contributes better ordinary rows.
      const tails = new Map<string, Candidate>();
      if (probe) {
        for (const r of read) if (r.r9) tails.set(`${r.repository_id}\u0000${r.course_id}`, r);
        if ([...tails.values()].some((r) => !r.ordinary && r.expedite && r.n === (page + 1) * batch)) {
          probe.needsFullPrefix = true;
          return [];
        }
      }
      if (sortedPages) read.sort(ordinaryOrder);
      const counts = new Map<string, number>();
      const pagePassed = new Map<string, number>();
      for (const c of read) {
        const key = `${c.repository_id}\u0000${c.course_id}`;
        if (wanted && !wanted.includes(key)) continue;
        if (unsignedBlocked.has(c.repository_id) || this.stoppedDibber(c.repository_id) !== null) continue;
        // R-BTN-4 (B-188): a repository where the runner already holds its bound offers nothing more.
        if (this.claimRoom(w, c.repository_id) <= 0) continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        const g = groups.get(key) ?? { rows: [], done: false, passed: [0, 0], cut: false };
        if (!groups.has(key) && !all) {
          const graph = this.stations.graph(c.repository_id, c.course_id);
          if (graph && (graph.thresholds.size || [...graph.legs.values()].some((l) => l.maxConcurrency != null))) controlled.add(key);
        }
        if (!all && !controlled.has(key) && page * batch + counts.get(key)! === 200) {
          const graph = this.stations.graph(c.repository_id, c.course_id);
          if (graph && this.legacyContinuations(c.repository_id, c.course_id, graph)?.size) controlled.add(key);
        }
        groups.set(key, g);
        if (sortedPages && (pagePassed.get(key) ?? 0) >= limit) continue;
        const run = full && !c.ordinary && c.expedite ? 1 : 0;
        if (lazy && !(full && out && limit === 50) && g.passed[run] >= limit) {
          g.cut = true;
          continue;
        }
        if (!c.r9) continue;
        const fact = facts?.get(c.id);
        const item = fact ? undefined : this.passingOffer(w, c.id, !out);
        if (fact ? !passes(fact) : !item) continue;
        g.rows.push(item ? { ...c, item } : c);
        g.passed[run]++;
        if (sortedPages) pagePassed.set(key, (pagePassed.get(key) ?? 0) + 1);
      }
      // The reference can read another page if fewer than 50 pass. We can stop
      // only if the page is exhausted or its ordinary tail cannot beat the winner.
      if (probe) for (const [key, tail] of tails) {
        const group = groups.get(key);
        const winner = group?.rows[0];
        if (group && tail.n === batch && (!winner || ordinaryOrder(winner, tail) > 0)) {
          probe.needsFullPrefix = true;
          return [];
        }
      }
      for (const [key, g] of groups) if ((counts.get(key) ?? 0) < batch) g.done = true;
    }
    // Rule 2 (advice): past the lane's bound an expedited ticket loses its lane — it sorts as an
    // unexpedited one in the default order — before its group's places are numbered, so R-BTN-61's
    // "firsts before any seconds" reads the order it is actually offered in (round 1, 1-A-2, 1-B-1).
    const merged = [...groups.values()].flatMap((g) => {
      const rows = g.rows.map((r) => ({ ...r, waits: !!r.expedite && full, lane: !!r.expedite && !full }));
      if (full && !rows[0]?.ordinary) rows.sort(ordinaryOrder);
      return rows.map((r, place) => ({ ...r, place }));
    });
    // Within the lane an own expedite (2) orders before an inherited one (1) (R-BTN-370).
    merged.sort((a, b) => (b.lane ? b.expedite : 0) - (a.lane ? a.expedite : 0) || b.weight - a.weight || a.place - b.place
      || a.to_end - b.to_end || (a.ready_since ?? 0) - (b.ready_since ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return merged.slice(0, projected ? 1 : limit).map((r, i) => {
      const item = r.item ?? this.passingOffer(w, r.id, false);
      if (!item?.station?.next_leg) return null;
      return {
        ticket_id: r.id,
        station: item.station.station,
        legs: [item.station.next_leg],
        course: { id: item.course, data: opaque(item.courseFields) },
        ...(all ? { order: { position: i + 1, group_position: r.place + 1, weight: r.weight, expedite: r.lane,
          to_end: r.to_end, rank: r.rank, ready_since: r.ready_since } } : {}),
        reasons: [...(r.lane ? ['expedite lane'] : []), `${r.to_end} leg${r.to_end === 1 ? '' : 's'} to an end`, `rank ${r.rank ?? '—'} in ${r.repository_id}`],
        flags: r.waits ? ['expedite-bound'] : [],
        handoff_url: item.station.handoff_url,
        ...(item.last_written_by ? { last_written_by: item.last_written_by } : {}),
        ...(item.brief ? { brief: item.brief } : {}),
      };
    }).filter((r) => r !== null);
  }

  private passingOffer(w: RunnerFacts, id: string, checkFloor: boolean): ItemFacts | null {
    const item = this.item(id);
    const leg = item?.station?.next_leg;
    return !!item && !!leg && this.gate(w, item, leg, 'claim').ok
      && (!checkFloor || this.canOffer(id)) && !this.intakeClosed(item) ? item : null;
  }

  /** B-127 (fail closed, unpenalised — review round 1): the repositories that require signed
   *  control while the standing record names no owner-signed version for one of the groups (or
   *  carries none, or names a group this Baton does not know). No claim on their tickets is
   *  handed out until an owner signs the current state once: the pre-ceremony window is the
   *  owner's to close, not a `cannot-finish:spec` the ticket pays an attempt and a non-retryable
   *  hold for. The `unsigned-control` notice under Needs you names what to sign; the runner-side
   *  verification remains as the last line (a record that lies about a signature still ends its
   *  claim closed). */
  private unsignedControlBlocked(): Set<string> {
    if (this.cache) return (this.cache.unsigned ??= this.readUnsignedControlBlocked());
    return this.readUnsignedControlBlocked();
  }
  private readUnsignedControlBlocked(): Set<string> {
    const out = new Set<string>();
    for (const r of this.rows<{ id: string; control_json: string | null }>(
      `SELECT r.id AS id, sc.control_json AS control_json FROM repositories r
       LEFT JOIN signed_control sc ON sc.repository_id = r.id
       WHERE r.require_signed_control = 1 AND r.retired_at IS NULL`)) {
      let groups: Record<string, { read?: unknown }> | null = null;
      try {
        groups = r.control_json ? (JSON.parse(r.control_json) as { groups: Record<string, { read?: unknown }> }).groups : null;
      } catch {
        groups = null;
      }
      if (!groups || ['agent_command', 'overrides', 'rank', 'course'].some((g) => {
        const read = groups![g]?.read;
        return typeof read !== 'string' || read === '';
      })) out.add(r.id);
    }
    return out;
  }

  /** R-BTN-79: legacy intake advice for new filings, after expedite and recovery exceptions. */
  private intakeClosed(item: ItemFacts, projected?: ProjectedIntake): boolean {
    if (item.expedite || !item.station) return false;
    return this.isIntakeClosed(item, item.station.station, item.station.next_leg, item.station.path, projected) && !this.inheritsExpedite(item.id);
  }

  private isIntakeClosed(item: GateTicket & { id: string }, station: string, leg: string | null, path?: Step[], projected?: ProjectedIntake): boolean {
    const g = this.c.stations.graph(item.repository, item.course);
    if (g?.start !== station || g.thresholds.size) return false;
    // An unchanged reconciliation records a self-loop. It must not turn a
    // previously empty filing into an admission for the restored first leg.
    const steps = path ?? this.item(item.id)?.station?.path;
    if (steps?.some(s => s.reached !== station || !g.legs.get(resolveLeg(g, s.leg) ?? s.leg)?.reconciles)) return false;
    // S-BTN-45. An empty path can still have outstanding work. Only the exact
    // continuation bypasses legacy intake advice. Never exempt its displaced
    // leg, a posted choice, or a retry still awaiting the alarm.
    if (projected) return projected.closed && (projected.continuation === null || projected.continuation !== leg);
    const continuations = this.legacyContinuations(item.repository, item.course, g);
    return continuations !== null && continuations.get(item.id) !== leg;
  }

  private legacyContinuations(repo: string, course: string, graph: Graph) {
    const key = `${repo}\u0000${course}`;
    if (this.memo(this.cache?.intake, key, () => this.c.intake(repo, course)) !== 'closed') return null;
    return this.memo(this.cache?.continuations, key, () => intakeRecovery(this.c.store, repo, course, graph));
  }

  /** The refusal a failed gate becomes (§11): `barred-tag`, `stale-skills`, `backing-off` and
   *  `capacity-full` have codes of their own; every other gate is `not-eligible` naming the rule
   *  — `chain` and `isolation` by name (R-BTN-106, R-BTN-107). A rule-11 refusal names the
   *  capability and the holders the caller's key may see (R-BTN-178, R-BTN-99). */
  private refusal(ticketId: string, v: Exclude<GateVerdict, { ok: true }>, phase: Phase, w?: RunnerFacts, except: number | null = null): BatonError {
    const code = v.code === 'blocked' ? 'blocked' : gateRefusalCode(v.rule);
    const extra = { rule: v.rule, rule_code: v.code, ...refusalEnvelope(v.reason, v.retry_at) };
    if (v.flow) return new BatonError(code, `${ticketId}: ${v.code} on ${v.flow.leg}`, { ...extra, flow: v.flow });
    if (v.missingProtocol) {
      return new BatonError(code, `${ticketId}: runner CLI does not declare ${v.missingProtocol.join(', ')}`,
        { ...extra, missing_protocol: v.missingProtocol });
    }
    if (v.rule === 11 && v.capability) {
      const holders = this.seatHolders(v.capability, except, w);
      return new BatonError(code, `${ticketId}: ${v.capability}'s seats are full at ${phase === 'claim' ? 'a claim' : 'an advance'}${holders.length ? ` (held by ${holders.join(', ')})` : ''}`,
        { ...extra, capability: v.capability });
    }
    return new BatonError(code, `${ticketId}: ${v.code} at ${phase === 'claim' ? 'a claim' : 'an advance'}`, { ...extra, ...(v.blocks ? { blocks: v.blocks } : {}) });
  }

  /** R-BTN-47 (B-173): a ticket of a repository not registered — retired, or never there — is
   *  `not-found`, outside every rule that reads registered repositories, before any other
   *  refusal a claim could meet (a ticket of it never reaches the cutover gate). */
  private refuseUnregisteredTicket(ticketId: string): void {
    if (!this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL', repositoryOf(ticketId)).length) {
      throw new BatonError('not-found', `${repositoryOf(ticketId)} is not registered`);
    }
  }

  private decideNamed(w: RunnerFacts, wanted: string, requested?: string): { item: ItemFacts; advice: Record<string, unknown> | null } {
    if (w.grants && !w.grants[repositoryOf(wanted)]) {
      throw new BatonError('not-eligible', `${wanted}: no grant`, { rule: 7, rule_code: GATE_CODES[7] });
    }
    this.refuseUnregisteredTicket(wanted);
    if (!this.cutOver(wanted)) throw new BatonError('not-cut-over', `${repositoryOf(wanted)}'s claims go through git until its cutover (R-BTN-28)`);
    this.refuseFull(w, repositoryOf(wanted));
    // §12.8 (B-145, R-BTN-189): a ticket that reaches a repository whose floored guarantee is
    // broken is not claimable — rule `floor`, `floor-broken`.
    this.refuseStopped(wanted);
    this.refuseDibber(repositoryOf(wanted));
    // B-127 (fail closed, unpenalised): the pre-ceremony window — the repository requires
    // signed control and a group has no owner-signed version — hands out no claim; the notice
    // under Needs you names what an owner signs once.
    if (this.unsignedControlBlocked().has(repositoryOf(wanted))) {
      throw new BatonError('not-eligible', `${wanted}: ${repositoryOf(wanted)} requires owner-signed control and a control input has no owner-signed version yet — an owner signs the current state once (B-127)`, { rule: 'unsigned-control' });
    }
    const item = this.item(wanted);
    if (!item || !item.station?.next_leg) throw new BatonError('not-eligible', `${wanted} has no leg to claim`, { rule: 1, rule_code: GATE_CODES[1] });
    const leg = requested ?? item.station.next_leg;
    if (leg !== item.station.next_leg) throw new BatonError('not-eligible', `${wanted}: ${leg} is not queued`, { rule: 'not-queued' });
    const v = this.gate(w, item, leg, 'claim');
    if (!v.ok) throw this.refusal(wanted, v, 'claim', w);
    // R-BTN-45: advice never refuses; a claim against it is accepted and recorded.
    const overridden = [
      ...((item.expedite || this.inheritsExpedite(item.id)) && this.expediteActive() >= EXPEDITE_BOUND ? [{ advice: 'expedite-bound', bound: EXPEDITE_BOUND }] : []),
      ...this.attestationAdvice(item.id, leg).map((block) => ({ advice: 'attestation', ...block })),
      ...(this.intakeClosed(item) ? [{ advice: 'intake', course: item.course }] : []),
    ];
    return { item, advice: overridden.length ? { overridden } : null };
  }

  private canOffer(ticket: string): boolean {
    if (this.stoppedDibber(repositoryOf(ticket)) !== null) return false;
    try { this.refuseStopped(ticket); return true; }
    catch (error) { if (!(error instanceof BatonError)) throw error; return false; }
  }

  private offerExclusion(w: RunnerFacts, item: ItemFacts, leg: string, projection?: ProjectedGate): { code: string; missingProtocol?: string[] } | null {
    if (this.stoppedDibber(item.repository) !== null) return { code: 'dibber-pin' };
    if (this.unsignedControlBlocked().has(item.repository)) return { code: 'unsigned-control' };
    if (this.claimRoom(w, item.repository) <= 0) return { code: 'max-claims' };
    return this.offerGates(w, item, leg, undefined, projection);
  }

  private offerGates(w: RunnerFacts, item: ItemFacts, leg: string, missingCapabilities?: (names: string[]) => void, projection?: ProjectedGate) {
    const v = this.gate(w, item, leg, 'claim', { missingCapabilities, projection, from: projection ? item.station?.station : undefined });
    if (!v.ok) return v;
    if (projection?.intakeClosed ?? this.intakeClosed(item)) return { code: 'intake' } as const;
    if (!this.canOffer(item.id)) return { code: 'floor-broken' } as const;
    return null;
  }

  /** The floor gate for projected queue facts. Only floored repositories can stop a ticket;
   * resolve its posted paths against those repositories, with SQLite NOCASE's ASCII folding. */
  private queueFloorCheck(): (q: QueueFact) => boolean {
    const floored = this.c.policies.flooredRepositories();
    if (!floored.length) return () => false;
    const homes = new Set(floored.map((r) => r.id));
    const paths = new Map(floored.filter((r) => r.retired_at === null).map((r) => [r.path, r.id]));
    const broken = new Map<string, boolean>();
    const policies = this.c.policies;
    const isBroken = (repo: string) => this.memo(broken, repo, () => policies.brokenUnderFloors(repo).length > 0);
    return (q) => {
      const home = q.repository_id;
      const reached = q.repos.map((p) => paths.get(p.replace(/[A-Z]/g, (c) => c.toLowerCase())));
      if (!homes.has(home) && !reached.some((r) => r !== undefined)) return false;
      return (homes.has(home) && isBroken(home)) || reached.some((r) => r !== undefined && isBroken(r));
    };
  }

  private queueFacts(w: RunnerFacts): QueueFact[] {
    const pages = this.rows<{ payload: string }>(`SELECT q.payload FROM repositories p
      CROSS JOIN queue_observation_pages q ON q.repository_id = p.id
      WHERE p.cutover_at IS NOT NULL AND p.retired_at IS NULL
        AND (? IS NULL OR p.id IN (SELECT value FROM json_each(?)))`,
      w.grants ? 1 : null, w.grants ? JSON.stringify(Object.keys(w.grants)) : '[]');
    const facts = pages.flatMap(({ payload }) => Object.values(JSON.parse(payload) as Record<string, QueueFact>));
    const inherited = this.rows('SELECT 1 FROM inherited_urgency LIMIT 1').length
      ? inheritedOf(this.c.store, facts.map((q) => q.ticket_id)) : null;
    for (const q of facts) {
      if (!q.candidate) continue;
      const u = inherited?.get(q.ticket_id);
      q.candidate.expedite = q.candidate.expedite ? 2 : u?.expedite ? 1 : 0;
      q.candidate.rank = u?.rank?.rank ?? q.candidate.rank;
    }
    return facts;
  }

  /** The shared claim gates and advice, using packed queue facts as their inputs.
   * Floor handling is separate: the 50-result reference counts stopped offers
   * toward its page bound, then considers the floor when choosing the winner. */
  private queueOfferExclusion(w: RunnerFacts, q: QueueFact, now: number): string | null {
    const { ticket_id, repository_id, leg } = q;
    const item = { id: ticket_id, repository: repository_id, course: q.course_id,
      requires: q.requires, operator_only: false };
    const posted = this.gateLeg(item, leg, 'claim', 'ready', q.bars);
    const core = this;
    const verdict = gatesFor({ ...w, holdings: this.holdingsIn(w, repository_id) }, item, posted, 'claim', {
      now, ...this.courseGateFacts(item), lastEndObservation: q.last_end_observation,
      claims: q.unconfirmed ? [{ status: 'completed', confirmed_at: null, fence_pending: 0 }]
        : q.unfenced ? [{ status: 'reaped', confirmed_at: null, fence_pending: 1 }] : [],
      override: q,
      blocks: q.blocked ? [{ kind: 'ticket', leg }] : [],
      get ranByKey() {
        if (!posted.noChainFrom?.length) return [];
        const g = core.stations.graph(item.repository, item.course);
        // SQLite versions differ in whether the projection's scalar subquery preserves
        // the JSON subtype. Already persisted pages can contain either representation.
        const history = typeof q.history === 'string' ? JSON.parse(q.history) as [string, string][] : q.history;
        return history.filter(([key]) => key === w.credential_id)
          .map(([, name]) => (g ? resolveLeg(g, name) ?? name : name));
      },
      get seats() { return core.seatFacts(item, leg, null); },
      get flow() { return core.c.flow.check(item, leg, undefined, undefined, core.cache?.flow); },
    });
    if (!verdict.ok) return verdict.code;
    if (!q.expedite && !q.candidate?.expedite && this.isIntakeClosed(item, q.station, q.leg, q.at_start ? [] : undefined)) return 'intake';
    return null;
  }

  /** Sample the entire in-scope queue before inserting the holder. The matcher may stop at
   * its first passing prefix; the narrow projection avoids reloading every ticket and its
   * children just to learn which gate it reached. The alarm only aggregates these verdicts. */
  private successfulClaimEvidence(w: RunnerFacts, taken: string, now: number, only?: readonly string[]): Diagnosis[] {
    return this.cached(() => {
      const unsigned = this.unsignedControlBlocked();
      const floorBroken = this.queueFloorCheck();
      const diagnoses: Diagnosis[] = [];
      for (const q of this.queueFacts(w)) {
        const { repository_id, ticket_id, leg, queued_since } = q;
        if (queued_since == null || ticket_id === taken || (only && !only.includes(leg))) continue;
        const code = this.stoppedDibber(repository_id) !== null ? 'dibber-pin' : unsigned.has(repository_id) ? 'unsigned-control'
          : this.claimRoom(w, repository_id) <= 0 ? 'max-claims'
            : this.queueOfferExclusion(w, q, now) ?? (floorBroken(q) ? 'floor-broken' : null);
        diagnoses.push({ repository_id, ticket_id, leg, queued_since, code });
      }
      return diagnoses;
    });
  }

  private preferredEvidence(runner: number, refused: readonly PreferredRefusal[]): Diagnosis[] {
    if (!refused.length) return [];
    const queued = new Map(this.c.queueHealth.queuedFor(runner, this.c.now(), refused.map((p) => p.ticket_id))
      .map((q) => [q.ticket_id, q]));
    return refused.flatMap(({ ticket_id, leg, code }) => {
      const q = queued.get(ticket_id);
      return q && (leg === undefined || leg === q.leg) ? [{ ...q, code }] : [];
    });
  }

  observeQueue(health: QueueHealth, runner: number, body: unknown, error: BatonError) {
    if (!SCHEDULING_REFUSALS.has(error.code)) return;
    const b = checkClaim(body);
    const untargeted = !b.ticket_id && !b.prefer;
    const code = queueRefusalCode(error);
    const repeat = this.idleDiagnoses.get(error);
    if (repeat != null && health.repeat(repeat)) return;
    const evidence = untargeted && !b.legs ? this.idleEvidence.get(error.extra.detail as IdleDetail) : undefined;
    const refused = this.preferredRefusals.get(error);
    // Only the runner's own concurrency applies to every arena. A grant ceiling
    // appears as max_claims in the refusal, and must be checked per arena.
    const requestWide = code === 'frozen' || (code === 'max-claims' && error.extra.max_claims === undefined);
    const diagnoses = refused ? this.preferredEvidence(runner, refused) : evidence ?? this.cached(() => {
      if (b.prefer && (!requestWide || !b.prefer.length)) return [];
      const w = requestWide || b.ticket_id ? null : this.runner(runner);
      const tickets = b.ticket_id ? [b.ticket_id] : b.prefer?.map((p) => p.ticket_id);
      return health.queuedFor(runner, this.c.now(), tickets).flatMap((q) => {
        if (b.legs && !b.legs.includes(q.leg)) return [];
        if (b.ticket_id) return b.ticket_id === q.ticket_id ? [{ ...q, code }] : [];
        if (b.prefer) {
          return b.prefer.some((p) => p.ticket_id === q.ticket_id && (p.leg === undefined || p.leg === q.leg)) ? [{ ...q, code }] : [];
        }
        if (requestWide) return [{ ...q, code }];
        const item = this.item(q.ticket_id);
        return [{ ...q, code: item && w ? (this.offerExclusion(w, item, q.leg)?.code ?? null) : code }];
      });
    });
    if (diagnoses.some((d) => d.code !== null)) {
      const id = health.remember(runner, diagnoses);
      if (evidence && diagnoses.every((d) => d.code !== null)) this.idleDiagnoses.set(error, id);
    }
  }

  /** A named or preferred ticket goes through the same gate as the default offer. */
  private decide(w: RunnerFacts, wanted: string | null, prefer: ClaimPreference[] | null = null, only?: readonly string[]): ClaimChoice {
    if (prefer) {
      for (const { ticket_id } of prefer) {
        if ((!w.grants || w.grants[repositoryOf(ticket_id)]) && !this.item(ticket_id)) {
          throw new BatonError('invalid-params', `prefer: ${ticket_id} is not a known ticket`);
        }
      }
      const refusals = [];
      const refused: PreferredRefusal[] = [];
      for (const { ticket_id, leg } of prefer) {
        try { return { ...this.decideNamed(w, ticket_id, leg), refused }; }
        catch (error) {
          if (!(error instanceof BatonError)) throw error;
          const { rule, missing_protocol } = error.extra;
          const envelope = runnerRefusal(error.code, error.extra, this.c.now());
          refusals.push({ ticket_id, code: error.code, ...(rule == null ? {} : { rule }), ...envelope,
            ...(missing_protocol ? { missing_protocol } : {}) });
          refused.push({ ticket_id, leg, code: queueRefusalCode(error) });
        }
      }
      const error = new BatonError('no-eligible-ticket', 'none of the preferred tickets can be claimed', { refusals });
      // Keep the offer facts separate from the public refusal response.
      this.preferredRefusals.set(error, refused);
      throw error;
    }
    if (wanted) return this.decideNamed(w, wanted);
    const read: ClaimPrefix = {};
    const canOffer = (r: Recommendation) => this.canOffer(r.ticket_id);
    // Don't gate 50 tickets to claim the first where the prefix is conclusive.
    let recs = this.reference ? null : this.recommend(w, 1, read, false, only);
    if (read.needsFullPrefix) {
      // The reference's page stop depends on how many pass, not just who wins.
      // Count with the packed offer facts; only the winner needs full hydration
      // and an authoritative check. If it cannot be offered, use the full list.
      recs = this.recommend(w, 50, read, false, only, undefined, true);
      if (!recs.length || !canOffer(recs[0])) {
        read.page0 = undefined; // Restart, rather than reuse the advanced keyset cursor.
        recs = null;
      }
    }
    if (!recs || (recs.length && !canOffer(recs[0]))) recs = this.recommend(w, 50, read, false, only);
    // §12.8 (B-145): a recommended ticket is offered only where the floor rule lets it be — the
    // first one that is not on a stopped repository.
    const first = recs.find(canOffer) ?? recs[0];
    if (first) {
      this.refuseStopped(first.ticket_id);
      this.refuseDibber(repositoryOf(first.ticket_id));
      return { item: this.item(first.ticket_id)!, advice: { recommendation: first } };
    }
    // Rule 9 is per course: say `stale-skills` when it alone stood between this runner and a
    // ticket, so the runner knows to restart from a pulled checkout (R-BTN-22). Only tickets of
    // courses the runner declares count; a runner declaring no course is stale on every course.
    // B-237: the recommendation's own first reading, not a second query — only its rule-9
    // groups can refuse by rule 9 (the gate's rule 9 reads what the query's does).
    const page0 = this.reference ? this.candidates(w, 0, false, null, undefined, 50, only, undefined, undefined, read.full) : (read.page0 ?? []).filter((c) => !c.r9);
    // If only the arena gate kept a ready candidate out of an untargeted claim, say so.
    const stopped = (read.page0 ?? page0).find((c) => c.r9 && this.stoppedDibber(c.repository_id) !== null
      && this.claimRoom(w, c.repository_id) > 0);
    if (stopped) this.refuseDibber(stopped.repository_id);
    if (page0.some((c) => {
      const item = this.item(c.id);
      return !!item?.station?.next_leg && (!w.courses.length || w.courses.some((k) => k.repository === item.repository && k.course === item.course))
        && (this.gate(w, item, item.station.next_leg, 'claim') as { code?: string }).code === GATE_CODES[9];
    })) {
      throw new BatonError('stale-skills', 'this runner does not declare the ready tickets’ courses at their min_runner_version — it declares an older version or none (R-BTN-22, R-BTN-65)', { rule: 9, detail: this.idleDetail(w) });
    }
    // R-BTN-4 (B-188): when every repository the runner serves is at its bound, say so — the
    // runner has no room, which is not the same as nothing to do.
    const served = [...new Set(w.courses.map((k) => k.repository))];
    if (served.length && served.every((r) => this.claimRoom(w, r) <= 0)) this.refuseFull(w, served[0]);
    throw new BatonError('no-eligible-ticket', 'no ready ticket fits this runner', { detail: this.idleDetail(w) });
  }

  /** The indexed recommendation drops held and mismatched legs before it loads them. On a cold
   *  refusal only, look back at the posted ready set and use the same gate and advice verdicts.
   *  Start with the key's visible repositories, never with other workers' grants or holdings. */
  private idleDetail(w: RunnerFacts): IdleDetail {
    const groups = new Map<string, Map<string, { legacy: IdleGate; reasons: Map<RefusalReason, IdleBreakdown> }>>();
    const evidence: Diagnosis[] = [];
    for (const q of this.rows<Queued & { active: number }>(`SELECT t.id AS ticket_id, t.repository_id, n.leg,
      COALESCE((SELECT MAX(c.ended_at) FROM claims c WHERE c.ticket_id = t.id AND c.ended_at > n.ready_since), n.ready_since) AS queued_since,
      EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active') AS active
      FROM tickets t JOIN repositories p ON p.id = t.repository_id AND p.retired_at IS NULL AND p.cutover_at IS NOT NULL
      JOIN ticket_stations s ON s.ticket_id = t.id
      JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
      WHERE (? IS NULL OR t.repository_id IN (SELECT value FROM json_each(?))) ORDER BY t.id`,
    w.grants ? 1 : null, JSON.stringify(Object.keys(w.grants ?? {})))) {
      const item = this.item(q.ticket_id);
      if (!item) continue;
      const why = this.idleGate(w, item, q.leg);
      if (!q.active && q.queued_since != null) {
        const code = why?.gate === 'attempts-exhausted' ? 'held' : why?.gate === 'unconfirmed-end' ? 'claimed' : why?.gate ?? null;
        evidence.push({ repository_id: q.repository_id, ticket_id: q.ticket_id, leg: q.leg, queued_since: q.queued_since, code });
      }
      if (!why) continue;
      const gates = groups.get(item.repository) ?? new Map<string, { legacy: IdleGate; reasons: Map<RefusalReason, IdleBreakdown> }>();
      groups.set(item.repository, gates);
      const bucket = gates.get(why.gate) ?? { legacy: { gate: why.gate, count: 0, tickets: [] }, reasons: new Map<RefusalReason, IdleBreakdown>() };
      gates.set(why.gate, bucket);
      const { legacy: entry, reasons } = bucket;
      entry.count++;
      if (entry.tickets.length < 5) entry.tickets.push(item.id);
      if (why.capabilities) entry.capabilities = [...new Set([...(entry.capabilities ?? []), ...why.capabilities])].sort();
      if (why.missing_protocol) entry.missing_protocol = [...new Set([...(entry.missing_protocol ?? []), ...why.missing_protocol])].sort().slice(0, 16);
      // One row per reason, not per ticket or retry instant. Keep the known retry range.
      const reason = reasons.get(why.reason) ?? { ...refusalEnvelope(why.reason, why.retry_at), count: 0 };
      reason.count++;
      if (why.retry_at != null) {
        const latest = Math.max(reason.latest_retry_at ?? reason.retry_at ?? why.retry_at, why.retry_at);
        reason.retry_at = Math.min(reason.retry_at ?? why.retry_at, why.retry_at);
        if (latest !== reason.retry_at) reason.latest_retry_at = latest;
      }
      reasons.set(why.reason, reason);
    }
    const detail = { repositories: [...groups].map(([repository, gates]) => ({ repository, gates: [...gates.values()].map(({ legacy, reasons }): IdleGate => {
      const breakdown = [...reasons.values()];
      const { reason, retry_at, latest_retry_at } = breakdown[0];
      return { ...legacy, ...(breakdown.length === 1 && refusalEnvelope(reason, retry_at)),
        ...(breakdown.length > 1 || latest_retry_at != null ? { breakdown } : {}) };
    }).sort((a, b) => a.gate.localeCompare(b.gate)) })) };
    this.idleEvidence.set(detail, evidence);
    return detail;
  }

  private idleGate(w: RunnerFacts, item: ItemFacts, leg: string, gatesOnly = false): RefusalEnvelope & Pick<IdleGate, 'gate' | 'capabilities' | 'missing_protocol'> | null {
    const repo = item.repository;
    if (this.stoppedDibber(repo) !== null) return { gate: 'dibber-pin', ...refusalEnvelope('dibber-pin') };
    if (this.unsignedControlBlocked().has(repo)) return { gate: 'unsigned-control', ...refusalEnvelope('unsigned-control') };
    if (this.claimRoom(w, repo) <= 0) return { gate: 'max-claims', ...refusalEnvelope('max-claims') };
    let unconfirmed = false;
    let missing: string[] | undefined;
    const verdict = this.gate(w, item, leg, 'claim', {
      removed: (v, { claims }) => { unconfirmed = !v.ok && v.code === 'claimed' && claims.some((c) => c.status === 'completed'); },
      missingCapabilities: (names) => { missing = names; },
    });
    if (!verdict.ok) {
      if (verdict.code === 'claimed' && unconfirmed) return { gate: 'unconfirmed-end', ...refusalEnvelope(verdict.reason) };
      if (verdict.code === 'held') {
        const retry = this.rows(`SELECT 1 FROM ticket_overrides o JOIN conditions d ON d.ticket_id = o.ticket_id
          AND d.type = 'baton.retries' AND d.outcome = 'open' WHERE o.ticket_id = ? AND o.hold_reason = 'attempts-exhausted'`, item.id);
        if (retry.length) return { gate: 'attempts-exhausted', ...refusalEnvelope(verdict.reason) };
      }
      return { gate: verdict.code, ...refusalEnvelope(verdict.reason, verdict.retry_at), ...(missing ? { capabilities: missing } : {}),
        ...(verdict.missingProtocol ? { missing_protocol: verdict.missingProtocol } : {}) };
    }
    if (gatesOnly) return null;
    if (this.intakeClosed(item)) return { gate: 'intake', ...refusalEnvelope('intake') };
    if (!this.canOffer(item.id)) return { gate: 'floor-broken', ...refusalEnvelope('floor-broken') };
    return null;
  }

  private soakMemo: { version: number; runners: string; until: number; samples: CapacitySample[] } | null = null;

  /** Soak's alarm sample uses the real claim gates, not the recommendation's advice filters. */
  soakCapacity(now: number, live: LiveClaimRunner[], version: number): CapacitySample[] {
    if (!live.length) return [];
    const runners = live.map((r) => r.id).join(',');
    const memo = this.soakMemo;
    if (version && memo?.version === version && memo.runners === runners && now < memo.until) {
      const leases = new Map(live.map((r) => [r.id, r.lease_end]));
      return memo.samples.map((s) => ({ ...s, until: leases.get(s.runner_id)! }));
    }
    const ready = this.rows<{ id: string; repository_id: string }>(`SELECT t.id, t.repository_id FROM ticket_next_legs n
      CROSS JOIN ticket_stations s ON s.ticket_id = n.ticket_id AND s.next_leg = n.leg
      CROSS JOIN tickets t ON t.id = n.ticket_id WHERE n.state = 'ready'
      ORDER BY t.repository_id, t.id`);
    const byRepo = groupBy(ready, 'repository_id');
    const arenas = this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL AND cutover_at IS NOT NULL ORDER BY id');
    const frozen = this.frozenAt() != null;
    const samples = this.cached(() => live.flatMap(({ id, fingerprint, lease_end }) => {
      const w = this.runner(id);
      return arenas.filter((repo) => w.grants?.[repo.id] && w.courses.some((c) => c.repository === repo.id)).map(({ id: repository }) => {
        const unused = Math.max(0, w.concurrency - w.held);
        let claimable = false;
        const refusals = new Map<string, number>();
        if (unused) for (const { id } of byRepo.get(repository) ?? []) {
          const item = this.item(id);
          if (!item?.station?.next_leg) continue;
          const code = frozen ? 'frozen' : this.stoppedDibber(repository) !== null ? 'dibber-pin'
            : !this.canOffer(id) ? 'floor-broken' : this.idleGate(w, item, item.station.next_leg, true)?.gate;
          if (code) refusals.set(code, (refusals.get(code) ?? 0) + 1);
          else claimable = true;
        }
        return { repository, runner_id: id, key: fingerprint, until: lease_end, slots: w.concurrency,
          idle_slots: claimable ? unused : 0, refusals: Object.fromEntries([...refusals].sort(([a], [b]) => a.localeCompare(b))) };
      });
    }));
    this.soakMemo = { version, runners, until: this.nextEligibleChange(now) ?? Infinity, samples };
    return samples;
  }

  /** R-BTN-77: whether `runnerId` would pass the claim gates for the ticket's queued leg now — who
   *  an `unblocked` message goes to. */
  fits(runnerId: number, ticketId: string): boolean {
    const item = this.item(ticketId);
    if (!item?.station?.next_leg) return false;
    return this.stoppedDibber(item.repository) === null && this.gate(this.runner(runnerId), item, item.station.next_leg, 'claim').ok;
  }

  /** S-BTN-289. Read only. Ask the same gates even for a full runner so a
   *  ceiling alone never counts as proof of compatibility. A missing course
   *  declaration is conclusive regardless of a runner's other capabilities.
   *  Never return a foreign claim, grant, key, or the sizes of other queues. */
  capacity(repo: string, course: string, tickets: string[], fleet: { id: number; elsewhere: number }[]): CapacityGroup[] {
    return this.cached(() => {
      const runners = fleet.map(({ id, elsewhere }) => {
        const w = this.runner(id);
        const version = w.courses.find(c => c.repository === repo && c.course === course)?.version ?? null;
        const facts = { runner_id: id, version, busy_elsewhere: !!elsewhere,
          full: w.concurrency > 0 && w.held >= w.concurrency, key_full: w.keyHeld >= (w.grants?.[repo]?.max_claims ?? 1) };
        return { w, facts };
      });
      const frozen = this.frozenAt() != null;
      const groups = new Map<string, CapacityGroup>();
      for (const id of tickets) {
        const item = this.item(id);
        const leg = item?.station?.next_leg;
        if (!item || !leg || item.repository !== repo || item.course !== course) continue;
        const stop = frozen ? 'frozen' : !this.cutOver(id) ? 'not-cut-over'
          : this.unsignedControlBlocked().has(repo) ? 'unsigned-control' : null;
        const sessions = runners.map(({ w, facts }): OfferCheck => {
          if (stop) return { ...facts, code: stop };
          if (facts.version == null) return { ...facts, code: 'undeclared' };
          let missing: string[] = [];
          const refusal = this.offerGates(w, item, leg, names => { missing = names; });
          if (!refusal) {
            if (w.concurrency === 0) return { ...facts, code: 'paused' };
            return { ...facts, code: this.claimRoom(w, repo) > 0 ? 'available' : 'max-claims' };
          }
          if (refusal.code === 'missing-capability') {
            // Rule 4 reports the first refusal, but the callback lists every gap.
            // A missing requirement already held by this runner lacks permission.
            const held = this.holdingsIn(w, repo);
            const gaps = [...new Set(missing.map(n => held.has(n) ? 'permission' as const
              : n.startsWith('runner:') ? 'protocol' as const : 'execution' as const))];
            const code = gaps.length > 1 ? 'missing-multiple' : gaps[0] === 'permission' ? 'capability-not-granted'
              : gaps[0] === 'protocol' ? 'missing-protocol' : refusal.code;
            return { ...facts, code, gaps, missing: missing.slice(0, 16) };
          }
          if (refusal.code === 'runner-protocol') return { ...facts, code: refusal.code, missing: refusal.missingProtocol?.slice(0, 16) };
          return { ...facts, code: refusal.code };
        });
        const key = JSON.stringify([leg, sessions]);
        const group = groups.get(key) ?? { leg, sessions, tickets: [] };
        group.tickets.push(id);
        groups.set(key, group);
      }
      return [...groups.values()];
    });
  }

  /** B-194 (§6.6, §11.4): for each ticket, which of `runnerIds` would pass the claim gates for
   *  its queued leg now — `fits`, over a page of tickets and the live runners at once, the
   *  per-request reads shared — and, where none would, the code of the rule that refused the
   *  runner that came closest (the gates' own order; `no-runner` with no runner to ask).
   *  Also report individual protocol refusals even if other runners fit. */
  eligibility(ticketIds: readonly string[], runnerIds: readonly number[]) {
    const order: readonly string[] = ['frozen', 'not-cut-over', 'dibber-pin', 'unsigned-control', 'max-claims', ...GATE_ORDER, 'intake', 'floor-broken'];
    return this.cached(() => {
      const frozen = this.frozenAt() != null;
      const runners = runnerIds.map((id) => this.runner(id));
      const out = new Map<string, { eligible: number[]; failed_rule: string | null; protocolRefusals?: { runnerId: number; missing: string[] }[] }>();
      for (const id of ticketIds) {
        const item = this.item(id);
        const leg = item?.station?.next_leg ?? null;
        const eligible: number[] = [];
        const protocolRefusals: { runnerId: number; missing: string[] }[] = [];
        let failed: string | null = runners.length && item && leg ? null
          : item && leg ? (this.stoppedDibber(item.repository) !== null ? 'dibber-pin' : 'no-runner') : 'not-ready';
        let reach = -1;
        if (item && leg) for (const w of runners) {
          const exclusion = frozen ? { code: 'frozen' } : !this.cutOver(id) ? { code: 'not-cut-over' } : this.offerExclusion(w, item, leg);
          if (exclusion?.missingProtocol) protocolRefusals.push({ runnerId: w.id, missing: exclusion.missingProtocol });
          const code = exclusion?.code ?? null;
          if (code === null) eligible.push(w.id);
          else if (order.indexOf(code) >= reach) {
            reach = order.indexOf(code);
            failed = code;
          }
        }
        out.set(id, { eligible, failed_rule: eligible.length ? null : failed, ...(protocolRefusals.length ? { protocolRefusals } : {}) });
      }
      return out;
    });
  }

  // ── the runner calls (§11) ──────────────────────────────────────────────────────────────

  viewScope(key: string): ViewScope {
    const credential = this.rows<{ created_by: string | null }>('SELECT created_by FROM credentials WHERE id = ?', key)[0];
    const grants = this.grantsOf(key, credential?.created_by ?? null);
    const repositories = this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL ORDER BY id')
      .map((r) => r.id).filter((id) => grants == null || Object.hasOwn(grants, id));
    return { key, repositories, grants: repositories.map((id) => [id, grants?.[id]]) };
  }

  fleetView(repo: string, scope: ViewScope, queues: Parameters<typeof fleetSummary>[2] = []) {
    requireFleetScope(repo, scope);
    const now = this.c.now();
    const reports = this.rows<{ runner_id: number; claim_id: number; key: string; received_at: number; payload: string }>(`
      SELECT rr.runner_id, rr.claim_id, rr.key, rr.received_at, rr.payload FROM ${REPORTS_FROM}
      WHERE rr.repository_id = ? AND ((${REPORT_AGE_FROM}) IS NULL OR (${REPORT_AGE_FROM}) > ?)
      ORDER BY rr.runner_id, rr.claim_id, rr.key`,
      repo, now - REPORT_HORIZON_MS).map((r) => ({ ...r, payload: opaque(r.payload) }));
    const byClaim = groupBy(reports, 'claim_id');
    const claims = this.rows<{ claim_id: number; ticket_id: string; station: string; leg: string | null; claimed_at: number; course_id: string; course_fields_json: string | null; course_advance_json: string | null; runner_id: number; hostname: string; profile_json: string | null }>(`
      SELECT c.id AS claim_id, c.ticket_id, c.station, coalesce(c.leg, c.offered_leg) AS leg, c.claimed_at, c.course_id,
        t.course_fields_json, c.course_advance_json, c.runner_id, w.hostname, w.profile_json
      FROM claims c JOIN runners w ON w.id = c.runner_id LEFT JOIN tickets t ON t.id = c.ticket_id
      WHERE c.status = 'active' AND c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';' ORDER BY c.id`, repo, repo)
      .map(({ runner_id, hostname, profile_json, course_fields_json, course_advance_json, ...claim }) => {
        const runner = this.runner(runner_id);
        const grant = runner.grants?.[repo];
        const allowed = new Set(grant?.capabilities);
        const capabilities = [...this.holdingsIn(runner, repo)].filter((c) => runner.grants == null || (grant &&
          (c.startsWith('runner:') || allowed.has(c) || allowed.has(`${c.split(':')[0]}:*`)))).sort();
        return { ...claim, course: opaque(course_fields_json), advance_course: opaque(course_advance_json),
          runner: { hostname, tags: runner.tags, profile: opaque(profile_json), capabilities }, reports: byClaim.get(claim.claim_id) ?? [] };
      });
    const active = new Set(claims.map((c) => c.claim_id));
    const board = fleetSummary(this.c.store, repo, queues);
    const courses = this.rows<{ id: string }>('SELECT id FROM courses WHERE repository_id = ? ORDER BY id', repo);
    return {
      repository: repo, claims, reports: reports.filter((r) => !active.has(r.claim_id)),
      board: { ...board, intake: Object.fromEntries(courses.map(({ id }) => [id, this.c.intake(repo, id)])) },
      bars: this.c.admin.bars([repo], now, true).map((b) => ({ ...b, active: b.starts_at <= now })),
      course_data: opaque(this.rows<{ course_data: string }>('SELECT course_data FROM board_head WHERE repository_id = ?', repo)[0]?.course_data) ?? {},
    };
  }

  instanceView(scope: ViewScope, resources: Pick<Resources, 'view' | 'readings'>) {
    return instanceView(this.c.store, resources, this.c.now(), scope);
  }

  launchCandidates(scope: ViewScope) {
    if (this.frozenAt() != null) return { repositories: scope.repositories.map((repository) => ({ repository, candidates: [] })) };
    return this.cached(() => {
      const unsigned = this.unsignedControlBlocked();
      const full = this.expediteActive() >= EXPEDITE_BOUND;
      const rows = this.rows<{ ticket_id: string; repository_id: string; leg: string }>(`
        SELECT q.ticket_id, q.repository_id, q.leg FROM ready_tickets q JOIN repositories r ON r.id = q.repository_id
        JOIN board_head h ON h.repository_id = q.repository_id
        LEFT JOIN inherited_urgency u ON u.ticket_id = q.ticket_id
        WHERE q.repository_id IN (SELECT value FROM json_each(?)) AND r.cutover_at IS NOT NULL AND r.retired_at IS NULL
          AND q.last_end_observation < h.observation AND (q.retry_after IS NULL OR q.retry_after <= ?)
        ORDER BY q.repository_id, CASE WHEN ? THEN 0 WHEN q.expedite > 0 THEN 2 WHEN u.expedite_from IS NOT NULL THEN 1 ELSE 0 END DESC,
          q.to_end, COALESCE(u.rank, q.rank) IS NULL, COALESCE(u.rank, q.rank), q.ready_since, q.ticket_id`,
        JSON.stringify(scope.repositories), this.c.now(), full ? 1 : 0);
      const byRepo = groupBy(rows, 'repository_id');
      return { repositories: scope.repositories.map((repository) => ({ repository, candidates: unsigned.has(repository) ? []
        : (byRepo.get(repository) ?? []).flatMap(({ ticket_id, leg }) => {
          const item = this.item(ticket_id);
          if (!item?.station || !this.canOffer(ticket_id) || !this.gate(null, item, leg, 'claim').ok) return [];
          return [{ ticket_id, station: item.station.station, legs: [leg], course: { id: item.course, data: opaque(item.courseFields) },
            flags: (item.expedite || this.inheritsExpedite(ticket_id)) && full ? ['expedite-bound'] : [], handoff_url: item.station.handoff_url }];
        }) })) };
    });
  }

  /** `GET /v1/runner/recommendations` (R-BTN-45): the sorted legs this runner may take, without
   *  claiming; `?limit=` applies after the merge (R-BTN-61). */
  recommendations(runnerId: number, limit = 10, all = false) {
    if (this.c.runnerFaults.until(runnerId) != null) {
      return all ? { recommendations: [], truncated: false } : { recommendations: [] };
    }
    if (all) {
      const entries = this.cached(() => this.recommend(this.runner(runnerId), 501, undefined, true));
      return { recommendations: entries.slice(0, 500), truncated: entries.length > 500 };
    }
    if (limit >= 1 && this.idleHit(runnerId)) return { recommendations: [] };
    const version = schedulingVersion(this.c.store);
    const recommendations = this.cached(() => this.recommend(this.runner(runnerId), limit));
    if (limit >= 1 && !recommendations.length) this.idleNote(runnerId, version, null);
    return { recommendations };
  }

  /** The merged offer positions, or a separate repository-only projection for scoped viewers. */
  offerOrder(runnerId: number, repository?: string) {
    const entries = repository == null ? this.recommendations(runnerId, undefined, true).recommendations
      : this.cached(() => this.recommend(this.runner(runnerId), 500, undefined, true, undefined, repository));
    return new Map(entries.flatMap((r) => r.order ? [[r.ticket_id, r.order] as const] : []));
  }

  // ── the idle memo (B-237, R-BTN-196) ───────────────────────────────────────────────────

  /** The runner's memoised "nothing eligible", while it still holds: the scheduling version is the
   *  one it was read at — no scheduling input changed, the runner's own heartbeat settings included — and no
   *  clock deadline it noted has come. */
  private idleHit(runnerId: number): IdleMemo | null {
    if (this.reference) return null;
    const m = this.idle.get(runnerId);
    if (!m) return null;
    if (m.until > this.c.now() && m.version === schedulingVersion(this.c.store)) return m;
    this.idle.delete(runnerId);
    return null;
  }

  /** Note that nothing was eligible for the runner at `version`, until the earliest instant the
   *  clock alone could change that (`nextEligibleChange`), at most IDLE_MEMO_MS away. */
  private idleNote(runnerId: number, version: number, refusal: BatonError | null): void {
    if (this.reference || version === 0) return;
    const now = this.c.now();
    const prior = this.idle.get(runnerId);
    if (this.idle.size >= 4096) this.idle.clear();
    this.idle.set(runnerId, {
      version, until: Math.min(now + IDLE_MEMO_MS, this.nextEligibleChange(now) ?? Number.POSITIVE_INFINITY),
      refusal: refusal ?? (prior && prior.version === version ? prior.refusal : null),
    });
  }

  /** The clock-dependent inputs of the candidate query and `gatesFor` (B-237): the earliest
   *  future instant one of them flips — a backoff's `retry_after` lapsing (rule 10), an owner bar
   *  starting or ending (R-BTN-67), an instance's `until` (R-BTN-76). Everything else they read
   *  is stored state, and a stored scheduling change moves its version: a lease lapsing, a claim's
   *  deadline, a reap, a stalled wait and a lapsed protection report all change a row by the
   *  alarm first (the gates read a claim's status, never its runner's liveness). */
  private nextEligibleChange(now: number): number | null {
    return this.rows<{ t: number | null }>(
      `SELECT MIN(t) AS t FROM (
         SELECT MIN(retry_after) AS t FROM ticket_overrides WHERE retry_after > ?
         UNION ALL SELECT MIN(starts_at) FROM owner_bars WHERE lifted_at IS NULL AND starts_at > ?
         UNION ALL SELECT MIN(ends_at) FROM owner_bars WHERE lifted_at IS NULL AND ends_at > ?
         UNION ALL SELECT MIN(until) FROM instance_states WHERE until > ?)`, now, now, now, now)[0]?.t ?? null;
  }

  /** `decide` with the per-request reads cached, and a claim with no ticket named that finds
   *  nothing noted as idle (B-237). */
  private decideNoting(w: RunnerFacts, wanted: string | null, version: number, prefer: ClaimPreference[] | null = null, only?: readonly string[]): ClaimChoice {
    try {
      return this.cached(() => this.decide(w, wanted, prefer, only));
    } catch (e) {
      if (!wanted && !prefer && !only && e instanceof BatonError && (e.code === 'no-eligible-ticket' || e.code === 'stale-skills')) this.idleNote(w.id, version, e);
      throw e;
    }
  }

  /** `GET /v1/runner/next`: the first recommendation, or `no-eligible-ticket`. */
  next(runnerId: number) {
    this.refuseRunnerBackoff(runnerId);
    const idle = this.idleHit(runnerId);
    if (idle?.refusal) throw idle.refusal;
    const version = schedulingVersion(this.c.store);
    const { item, advice } = this.decideNoting(this.runner(runnerId), null, version);
    const r = (advice?.recommendation ?? null) as Recommendation | null;
    return { ...(r ?? { ticket_id: item.id }), rank_reason: r?.reasons.join(' · ') ?? '' };
  }

  /** `POST /v1/runner/claim` (§6.2): idempotent by `request_id`; the lock is the index. The claim
   *  is at the ticket's posted station, running nothing, its path recorded (R-BTN-63). */
  claim(runnerId: number, body: unknown, beforeClaim?: (ticket: string, evidence: readonly Diagnosis[]) => void) {
    const b = checkClaim(body);
    // R-BTN-47 (B-173): a wanted ticket of a repository not registered — retired, or never
    // there — is not-found before the cutover gate, which reads the live repositories alone.
    if (b.ticket_id) this.refuseUnregisteredTicket(b.ticket_id);
    for (const field of b.retired) this.c.deprecated.note(this.c.now(), `runner:${runnerId}`, `claim.${field}`, 'claim');
    // R-BTN-88 (§4.8): a frozen Baton refuses new claims — lease upkeep (heartbeats, advances,
    // ends) runs on, so held work drains before the seal.
    if (this.frozenAt() != null) throw new BatonError('frozen', 'this Baton is frozen for a move: new claims are refused until it is unfrozen or sealed (R-BTN-88)');
    if (!this.anyCutOver()) throw new BatonError('not-cut-over', 'claims go through git until cutover (R-BTN-28)');
    const prior = this.rows<{ id: number; runner_id: number }>('SELECT id, runner_id FROM claims WHERE request_id = ?', b.request_id)[0];
    if (prior) {
      // A lost response retried: the same claim, never a second ticket (G-BTN-2).
      if (prior.runner_id !== runnerId) throw new BatonError('invalid-params', 'request_id: already used by another runner');
      return this.claimResponse(prior.id);
    }
    const now = this.c.now();
    // R-BTN-4 (B-188): up to the runner's bound — its `concurrency` here, each repository's grant
    // in `decide` — never one claim per runner.
    const w = this.runner(runnerId);
    this.refuseRunnerBackoff(w.credential_id);
    this.refuseFull(w, null);
    // B-237 (R-BTN-196): an idle runner asking again with nothing changed gets the same refusal.
    const idle = b.ticket_id || b.prefer || b.legs ? null : this.idleHit(runnerId);
    if (idle?.refusal) throw idle.refusal;
    const version = schedulingVersion(this.c.store);
    const { item, advice, refused } = this.decideNoting(w, b.ticket_id, version, b.prefer, b.legs);
    beforeClaim?.(item.id, refused ? this.preferredEvidence(runnerId, refused)
      : b.ticket_id ? [] : this.successfulClaimEvidence(w, item.id, now, b.legs));
    const rationale = b.rationale === null ? undefined : JSON.parse(b.rationale) as unknown;
    const savedAdvice = rationale === undefined ? advice : { ...advice, rationale };
    const st = item.station!;
    // Historical order cannot be recovered after the queue or runner's grants change. Record
    // the pre-claim merged prefix, retaining only the positions of other repositories' offers.
    const isNew = st.path.length === 0;
    const explicit = !!(b.ticket_id || b.prefer || b.legs);
    const ordered = isNew && explicit ? this.cached(() => this.recommend(w, Infinity, undefined, true)) : [];
    const position = !explicit ? 1 : ordered.findIndex((r) => r.ticket_id === item.id) + 1;
    let id: number;
    try {
      // R-BTN-62: the counter's last handed-out number now; only a reading numbered above it can
      // make this claim stale.
      // §2d's course record: how long the offered leg had been ready (R3-1248, 2-r2-2).
      const readySince = st.next_leg == null ? null
        : this.rows<{ ready_since: number | null }>(`SELECT ready_since FROM ticket_next_legs WHERE ticket_id = ? AND leg = ? AND state = 'ready'`, item.id, st.next_leg)[0]?.ready_since ?? null;
      const head = this.rows<{ sha: string | null; last_handed_out: number }>(
        'SELECT sha, last_handed_out FROM board_head WHERE repository_id = ?', item.repository)[0];
      id = this.exec<{ id: number }>(`INSERT INTO claims (ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, claim_observation,
                   station, course_id, start_path, offered_leg, advice_json, offered_ready_since)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        item.id, runnerId, b.request_id, randomHex(3), head?.sha ?? '', now, head?.last_handed_out ?? 0,
        st.station, item.course, JSON.stringify(st.path), st.next_leg, savedAdvice ? JSON.stringify(savedAdvice) : null, readySince).one().id;
    } catch (e) {
      // R-BTN-4: the partial unique indexes refuse a second holder of the ticket or the runner.
      if (isUniqueViolation(e)) throw new BatonError('not-eligible', `${item.id} is already held`, { rule: 3, rule_code: GATE_CODES[3] });
      throw e;
    }
    this.exec('UPDATE ticket_stations SET admitted = 1 WHERE ticket_id = ? AND admitted = 0', item.id);
    this.exec(`UPDATE claims SET slot_leg = offered_leg, (contract_course_json, contract_course_version) =
      (SELECT course_json, version FROM courses WHERE repository_id = ? AND id = ?),
      course_source_json = (SELECT j.value FROM board_snapshots s, json_each(s.course_sources_json) j
        WHERE s.repository_id = ? AND s.sha = claims.snapshot_sha AND j.key = ?) WHERE id = ?`,
    item.repository, item.course, item.repository, item.course, id);
    if (st.next_leg && this.stations.graph(item.repository, item.course)?.legs.get(st.next_leg)?.reconciles) this.c.outsideWork?.capture(item.id, id);
    this.event('claimed', `runner:${runnerId}`, { request_id: b.request_id, station: st.station, leg: st.next_leg }, item.id, id);
    observeLegacyRunner(this.c.store, w.credential_id, [item.repository], this.holdingsIn(w, item.repository), now);
    if (isNew) this.exec('INSERT INTO soak_claim_order (claim_id, position, skipped_json, overridden) VALUES (?, ?, ?, ?)',
      id, position || null, JSON.stringify(ordered.slice(0, position ? position - 1 : undefined)
        .map((r) => repositoryOf(r.ticket_id) === item.repository ? r.ticket_id : null)),
      Number(!!advice?.overridden));
    if (b.rationale !== null) this.c.history.record(item.id, { kind: 'claimed', claim_id: id, runner_id: runnerId, leg: st.next_leg, rationale_json: b.rationale });
    // R-BTN-178: the claim's seats, for the leg it is for — the set as rule 4 matched it here,
    // rewritten at each advance that starts a leg.
    this.writeSeats(id, item, st.next_leg);
    this.c.blocks.held(item.id, true); // a claimed ticket is not waiting (R-BTN-77: silently)
    const overridden = (advice?.overridden ?? (st.next_leg ? this.attestationAdvice(item.id, st.next_leg).map((block) => ({ advice: 'attestation', ...block })) : [])) as unknown[];
    if (overridden.length) this.event('advice-overridden', `runner:${runnerId}`, { overridden }, item.id, id);
    this.c.dispatchSync(item.id); // R-BTN-73: after every claim
    // §6.8: transcripts reported while the runner held nothing are linked to this claim — those
    // in its repository's transcript repositories (R-BTN-66); the rest are dropped.
    const allowed = transcriptReposOf(this.c.store, item.repository);
    this.exec(`INSERT INTO transcripts (runner_id, claim_id, repo, path, role, activity_id, first_seen_at, last_pushed_at)
               SELECT runner_id, ?, repo, path, role, activity_id, first_seen_at, last_pushed_at FROM pending_transcripts
               WHERE runner_id = ? AND repo IN (SELECT value FROM json_each(?))
               ON CONFLICT (runner_id, repo, path, claim_id) DO NOTHING`, id, runnerId, JSON.stringify(allowed));
    this.exec('DELETE FROM pending_transcripts WHERE runner_id = ?', runnerId);
    return this.claimResponse(id);
  }

  /** The latest snapshot's legs leaving a station, as the holder sees them (R-BTN-70): only when
   *  the snapshot has the ticket there — git may be behind or ahead of the holder. */
  private nextLegs(ticketId: string, station: string): NextLegs {
    const s = this.rows<{ station: string }>('SELECT station FROM ticket_stations WHERE ticket_id = ?', ticketId)[0];
    if (!s || s.station !== station) return [];
    return this.rows<{ leg: string; state: string; waiting_on: string | null }>(
      'SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', ticketId).map((n) => (n.waiting_on ? { ...n, waiting_on: n.waiting_on } : { leg: n.leg, state: n.state }));
  }

  /** The claim response (§11, R-BTN-34): where the ticket starts or resumes, its course and that
   *  course's version as the registry holds it (B-103, §11's claim answer — the runner serves every course its
   *  home declares and needs this to load the claim's one), its queued leg, the latest snapshot's
   *  next legs, its hand-off document, its path and the snapshot the claim was decided on — never
   *  its content — and the earlier attempts, newest first, each with its resume record and the legs
   *  it ran (§6.11, R-BTN-24). B-127 adds two readings beside them: the ticket's brief mark, and —
   *  while the repository requires signed control — the record of what counts, with the owner
   *  keys a runner verifies the named commits against itself. */
  private claimResponse(id: number): ClaimAnswer {
    const c = this.rows<{ id: number; ticket_id: string; nonce: string; snapshot_sha: string; station: string; offered_leg: string | null; course_id: string | null; course_source_json: string | null; start_path: string }>(
      'SELECT id, ticket_id, nonce, snapshot_sha, station, offered_leg, course_id, course_source_json, start_path FROM claims WHERE id = ?', id)[0];
    // R-BTN-81's reading of the same two facts (`legFacts`): the course in force for the claim's
    // repository, at the version the registry holds for it.
    const courseVersion = c.course_id
      ? this.rows<{ version: number }>('SELECT version FROM courses WHERE repository_id = ? AND id = ?', repositoryOf(c.ticket_id), c.course_id)[0]?.version ?? null
      : null;
    const ticketRow = this.rows<{ path: string; version: string; key: string | null; last_written_by: string | null }>('SELECT path, version, key, last_written_by FROM tickets WHERE id = ?', c.ticket_id)[0] ?? null;
    const path = ticketRow?.path ?? null;
    // B-183 (§4.5): the ticket's opaque `version` as the board holds it, and how its source
    // reads — pinned (at a version) or current (as it is now) — so the runner re-verifies the
    // claim by the source's own way of reading before any leg runs (R-BTN-5, R-BTN-34). A board
    // that declared no source, or a ticket with no version, is re-verified as before.
    const source = this.rows<{ source_kind: string | null; source_versions: string | null }>(
      'SELECT source_kind, source_versions FROM board_head WHERE repository_id = ?', repositoryOf(c.ticket_id))[0];
    // R-BTN-34's default branch (§11's claim answer lists it): the branch a marker leg's line is
    // committed on, whatever branch the runner's checkout was left on (B-96's review round 3).
    const home = this.rows<{ default_branch: string; forge: Forge; github: string; web_base: string | null }>('SELECT default_branch, forge, github, web_base FROM repositories WHERE id = ?', repositoryOf(c.ticket_id))[0];
    const defaultBranch = home?.default_branch ?? null;
    const handoff = this.rows<{ handoff_url: string | null }>('SELECT handoff_url FROM ticket_stations WHERE ticket_id = ?', c.ticket_id)[0]?.handoff_url ?? null;
    const previous = this.rows<{ id: number; status: string; end_reason: string | null; end_detail: string | null; ended_at_sha: string | null; ended_at: number | null; resume_json: string | null; start_len: number }>(
      `SELECT id, status, end_reason, end_detail, ended_at_sha, ended_at, resume_json, json_array_length(start_path) AS start_len FROM claims WHERE ticket_id = ? AND id < ? AND status != 'active' ORDER BY id DESC`, c.ticket_id, id);
    const answer = this.rows<{ leg: string; option: string; answered_at: number; answered_by: string }>(
      `SELECT leg, option, answered_at, answered_by FROM ticket_questions WHERE ticket_id = ? AND option IS NOT NULL AND answered_at IS NOT NULL`, c.ticket_id)[0];
    const decisionAnswers = this.rows<{ decision: string; answer: string; answered_by: string; answered_at: number; answer_label: string | null }>(
      'SELECT decision_id AS decision, answer, answered_by, answered_at, answer_label FROM decision_answers WHERE ticket_id = ? ORDER BY decision_id', c.ticket_id)
      .map(({ answer_label, ...a }) => ({ ...a, ...(answer_label !== null ? { label: answer_label } : {}) }));
    // Keep the claim wire compatible with pinned implement stubs while their owner answers live in conditions.
    for (const d of this.rows<{ id: number; ref: string; closed_at: number; answered_by: string }>(`SELECT id, ref, closed_at, answered_by
      FROM conditions WHERE ticket_id = ? AND type = ? AND restart = 'go-on' ORDER BY id`, c.ticket_id, DEPENDENCY)) {
      decisionAnswers.push({ decision: dependencyAnswerId(d.id), answer: 'go-on', label: goOnLabel(localOf(d.ref)),
        answered_by: d.answered_by.replace(/^owner:/, ''), answered_at: d.closed_at });
    }
    // §12.8 (B-145): where state one leg hands the next lives (R-BTN-188's `leg_state` —
    // B-148 reads it). B-182 (R-BTN-190): a
    // `git` home's claimed ticket on a course that reads PR facts keeps its rounds in its PR's
    // conversation, on whichever forge holds the PR — the course's `facts` (R-BTN-134), as the
    // registry posted it, says whether it reads any.
    const repo = repositoryOf(c.ticket_id);
    const readsPrs = c.course_id != null && (this.rows<{ facts: string }>('SELECT facts FROM courses WHERE repository_id = ? AND id = ?', repo, c.course_id)[0]?.facts ?? '[]').includes('"prs"');
    const legState = this.c.forgeOf ? legStateOf(this.c.forgeOf(repo), readsPrs) : null;
    // B-127: the brief's mark (item 7 — marked whether or not signed control is required), and,
    // while the repository requires it, the signed-control record the runners load from and
    // verify. `control.required` is Baton's own setting — never the post's word — and its keys
    // are the repository's owner signing keys, so a runner that trusts the record still checks
    // the signatures against keys the post did not choose.
    const briefRow = this.rows<{ brief: string | null; requirements: string }>(`SELECT brief,
      (SELECT json_group_array(name) FROM ticket_requires WHERE ticket_id = tickets.id) AS requirements
      FROM tickets WHERE id = ?`, c.ticket_id)[0];
    const requires = JSON.parse(briefRow?.requirements ?? '[]') as string[];
    const graph = c.course_id ? this.stations.graph(repo, c.course_id) : null;
    // Outside arrivals have no claim leg. Keep them separate so they never
    // count as attempts, but a leg can see a later hand review (S-BTN-380).
    const start = JSON.parse(c.start_path) as Step[];
    const arrivalsAfter = (index: number) => {
      const offset = previous[index].start_len;
      const arrivals = start.slice(offset, index ? previous[index - 1].start_len : start.length)
        .flatMap(({ leg }, i) => {
          if (!graph?.legs.get(leg)?.arrives) return [];
          const run = start.slice(0, offset + i + 1).filter((s) => s.leg === leg).length;
          const ref = arrivalRef(this.c.store, c.ticket_id, leg, run);
          return [{ leg, ...(ref ? { ref } : {}) }];
        });
      return arrivals.length ? { arrivals_after: arrivals } : {};
    };
    const brief = briefRow?.brief ? JSON.parse(briefRow.brief) as { signed: boolean; signer?: string; commit: string } : null;
    const displaced = c.offered_leg && c.course_id && this.stations.graph(repo, c.course_id)?.legs.get(c.offered_leg)?.reconciles
      ? this.c.outsideWork?.displaced(c.ticket_id) : undefined;
    return {
      claim_id: c.id, ticket_id: c.ticket_id, course_id: c.course_id, course_version: courseVersion,
      ...(requires.length ? { requires } : {}),
      ...(home ? { forge_home: forgeCoordinates(home) } : {}),
      ...(home ? { forge_repositories: codeReposOf(this.c.store, repo) } : {}),
      ...(home ? { forge_pushers: pushersOf(this.c.store, repo) } : {}),
      ...(c.course_source_json ? { course_source: JSON.parse(c.course_source_json) as CourseResolution } : {}),
      ...(legState ? { leg_state: legState } : {}),
      ...(brief ? { brief } : {}),
      station: c.station, legs: c.offered_leg ? [c.offered_leg] : [], next: this.nextLegs(c.ticket_id, c.station),
      ...(displaced ? { displaced: displaced.leg, evidence: this.c.outsideWork?.evidence(c.ticket_id, id) ?? [] } : {}),
      // B-134: the ticket's scope — its home and its `repos:` — as lowercased forge paths. The
      // runner audits each leg's pushes against this and reports what falls outside.
      scope: this.c.scope.scopeOf(c.ticket_id),
      ...(graph && (graph.entry.size || [...graph.legs.values()].some((l) => l.inputs || l.outputs))
        ? { pointer_reach: pointerReach(this.c.store, repo, c.ticket_id) } : {}),
      ...(handoff ? { handoff_url: handoff } : {}), path, nonce: c.nonce, snapshot_sha: c.snapshot_sha,
      // B-183 (§4.5): the ticket's version and the source's reading of it — `version` is `''`
      // when the source posts none, and `ticket_source` is null when the board declared none.
      version: ticketRow?.version ?? '', ...(source?.source_kind ? { ticket_source: { kind: source.source_kind, versions: source.source_versions } } : {}),
      // B-126 (R-BTN-194): who last changed the ticket's body — beside the brief's mark (B-127),
      // the first thing a privileged session should know of it, before it reads the body.
      ...((w) => (w ? { last_written_by: w } : {}))(writtenBy(ticketRow?.last_written_by)),
      ...(defaultBranch ? { default_branch: defaultBranch } : {}),
      ...(answer ? { person_answer: answer } : {}),
      ...(decisionAnswers.length ? { decision_answers: decisionAnswers } : {}),
      // R-BTN-372: after a session claim's lapse, the head its last move reported — the next
      // claimant raises `error.needs-person` rather than build on a branch moved since.
      ...((h) => (h ? { lapsed_head: h } : {}))(this.lapsedHead(previous[0])),
      previous_attempts: previous.map((p, index) => ({
        ...arrivalsAfter(index),
        claim_id: p.id, status: p.status, end_reason: p.end_reason, detail: p.end_detail, ended_at: p.ended_at,
        ...(p.ended_at_sha ? { ended_at_sha: p.ended_at_sha } : {}),
        resume: p.resume_json ? JSON.parse(p.resume_json) : null, legs: this.legsOf(p.id),
      })),
    };
  }

  /** The legs a claim ran, in order (R-BTN-24, R-BTN-63), each with the evidence its finishing
   *  advance or end passed: B-495's fix reads the red gate's marker from Baton's record, never
   *  from a branch an agent can write. */
  private legsOf(claimId: number) {
    return this.rows<{ seq: number; leg: string; run_id: string | null; from_station: string; to_station: string | null; finished_at: number | null; abandoned_at: number | null; evidence: string | null }>(
      'SELECT seq, leg, run_id, from_station, to_station, finished_at, abandoned_at, evidence FROM claim_legs WHERE claim_id = ? ORDER BY seq', claimId)
      .map((l) => ({ leg: l.leg, ...(l.run_id ? { run_id: l.run_id } : {}), from: l.from_station, reached: l.to_station, outcome: l.finished_at != null ? 'finished' : l.abandoned_at != null ? 'abandoned' : 'running',
        ...(l.evidence ? { evidence: l.evidence } : {}) }));
  }

  /** B-190 (R-BTN-84, §14's `GET …/legs/{leg}/runs`): one leg's runs of a ticket, oldest first —
   *  each with what replay needs: the claim's snapshot and course version, the head the holder
   *  reported, and the run's recorded inputs (the ticket's version and its read's digest among
   *  them, `leg_run_inputs`). `end` is the claim's end reason once the claim ended. */
  runsOf(ticketId: string, leg: string, sessionLink: SessionLinkView) {
    const runs = this.rows<{ claim_id: number; seq: number; leg: string; contract_leg: string | null; run_id: string | null; head_sha: string | null; from_station: string; started_at: number; ready_at: number | null; finished_at: number | null; abandoned_at: number | null; session_url: string | null; session_incarnation: number | null; snapshot_sha: string; course_id: string | null; status: string; end_reason: string | null; ended_at: number | null; runner_id: number; contract_version: number | null; contract_course_version: number | null; course_source_json: string | null }>(
      `SELECT l.claim_id, l.seq, l.leg, l.contract_leg, l.run_id, l.head_sha, l.from_station, l.started_at, l.ready_at, l.finished_at, l.abandoned_at, l.session_url, l.session_incarnation,
              c.snapshot_sha, c.course_id, c.status, c.end_reason, c.ended_at, c.runner_id, l.contract_version, l.contract_course_version, c.course_source_json
       FROM claim_legs l JOIN claims c ON c.id = l.claim_id
       WHERE c.ticket_id = ? AND (l.leg = ? OR l.contract_leg = ?) ORDER BY l.claim_id, l.seq`, ticketId, leg, leg);
    const inputs = this.rows<{ claim_id: number; seq: number; name: string; schema: string | null; from_leg: string | null; from_run: number | null; uri: string | null; digest: string | null; value_json: string | null; leg_version: number | null; ticket_version: string | null; read_digest: string | null }>(
      'SELECT claim_id, seq, name, schema, from_leg, from_run, uri, digest, value_json, leg_version, ticket_version, read_digest FROM leg_run_inputs WHERE ticket_id = ? ORDER BY claim_id, seq, name', ticketId);
    const home = this.rows<{ default_branch: string; forge: Forge; github: string }>(
      'SELECT default_branch, forge, github FROM repositories WHERE id = ?', repositoryOf(ticketId),
    )[0];
    const courseVersion = (run: typeof runs[number]): number | null => run.course_id
      ? this.rows<{ version: number }>('SELECT version FROM courses WHERE repository_id = ? AND id = ?', repositoryOf(ticketId), run.course_id)[0]?.version ?? null
      : null;
    return {
      ...(home ? { default_branch: home.default_branch, home_path: homeForgePath(home) } : {}),
      pointer_reach: pointerReach(this.c.store, repositoryOf(ticketId), ticketId),
      runs: runs.map((r, ordinal) => {
        const mine = inputs.filter((i) => i.claim_id === r.claim_id && i.seq === r.seq);
        const ticket = mine.find((i) => i.name === '');
        return {
          run: ordinal + 1,
          claim: r.claim_id, runner: r.runner_id, seq: r.seq, leg: r.leg, contract_leg: r.contract_leg ?? r.leg,
          run_id: r.run_id, from: r.from_station, started_at: r.started_at, ready_at: r.ready_at,
          ended_at: r.finished_at ?? r.abandoned_at ?? null,
          end: r.status === 'active' ? null : r.end_reason,
          snapshot_sha: r.snapshot_sha, head_sha: r.head_sha,
          ...(r.course_source_json ? { course_source: JSON.parse(r.course_source_json) as CourseResolution } : {}),
          // R-BTN-113 (B-4): the run's session link, as the run list draws it (§11.4).
          ...sessionLink(r.session_url, r.runner_id, r.session_incarnation),
          course: r.course_id, course_version: r.contract_course_version ?? courseVersion(r), leg_version: r.contract_version,
          ...(ticket?.ticket_version != null || ticket?.read_digest != null
            ? { ticket: { ...(ticket.ticket_version != null ? { version: ticket.ticket_version } : {}), ...(ticket.read_digest != null ? { read_digest: ticket.read_digest } : {}) } }
            : {}),
          inputs: mine.filter((i) => i.name !== '').map((i) => ({
            name: i.name, ...(i.schema ? { schema: i.schema } : {}), ...(i.from_leg != null ? { from_leg: i.from_leg } : {}), ...(i.from_run != null ? { from_run: i.from_run } : {}),
            ...(i.uri != null ? { uri: i.uri } : {}), ...(i.digest != null ? { digest: i.digest } : {}),
            ...(i.value_json != null ? { value: JSON.parse(i.value_json) as unknown } : {}), ...(i.leg_version != null ? { leg_version: i.leg_version } : {}),
          })),
        };
      }),
    };
  }

  /** The claim's running leg, if any: its last started leg not yet finished or given up. */
  private runningLeg(claimId: number) {
    return this.rows<{ seq: number; leg: string; from_station: string; run_id: string | null; contract_leg: string | null; work_head: string | null }>(
      'SELECT seq, leg, from_station, run_id, contract_leg, work_head FROM claim_legs WHERE claim_id = ? AND finished_at IS NULL AND abandoned_at IS NULL ORDER BY seq DESC LIMIT 1', claimId)[0] ?? null;
  }

  private recordWork(ticket: string, run: NonNullable<ReturnType<Claims['runningLeg']>>, graph: Graph, reached: string, key: string, end: string | null) {
    const def = graph.legs.get(run.contract_leg ?? run.leg);
    if (!def || !run.run_id || !run.work_head) return;
    const records = new WorkAttestations(this.c.store, () => this.c.now());
    const writer = { kind: 'baton', key: 'baton' };
    const start = run.work_head;
    if (def.readsOnly && def.approves === reached) {
      records.add(repositoryOf(ticket), { type: 'std:review@1', subject: { ticket, head: start },
        value: { run_id: run.run_id, runner_key: key }, nonce: run.run_id }, writer, run.run_id);
    } else if (!def.readsOnly && end && /^[0-9a-f]{40}$/.test(end) && end !== start) {
      this.exec(`INSERT INTO pending_work_writes (ticket_id, head, run_id, start, runner_key) VALUES (?, ?, ?, ?, ?)`, ticket, end, run.run_id, start, key);
      if (end === workHead(this.c.store, ticket)) this.confirmWorkWrites(ticket, new Set([end]));
    } else return;
    this.c.blocks.write([ticket], ['attestation']);
  }

  /** A completion reports a candidate end; only the authenticated observer can settle it. */
  confirmWorkWrites(ticket: string, heads: ReadonlySet<string>) {
    if (!heads.size) return;
    const pending = this.rows<{ head: string; run_id: string; start: string; runner_key: string }>(
      'SELECT head, run_id, start, runner_key FROM pending_work_writes WHERE ticket_id = ? ORDER BY run_id', ticket);
    const records = new WorkAttestations(this.c.store, () => this.c.now());
    for (const { head, run_id, start, runner_key } of pending) {
      if (!heads.has(head)) continue;
      records.add(repositoryOf(ticket), { type: 'std:wrote@1', subject: { ticket, head },
        value: { start, head, runner_key }, nonce: run_id }, { kind: 'baton', key: 'baton' }, runner_key);
      this.exec('DELETE FROM pending_work_writes WHERE ticket_id = ? AND head = ? AND run_id = ?', ticket, head, run_id);
    }
  }

  private contract(claim: number, current: Graph) {
    const pinned = this.rows<{ contract_course_json: string | null; contract_course_version: number | null }>(
      'SELECT contract_course_json, contract_course_version FROM claims WHERE id = ?', claim)[0];
    return { graph: pinned?.contract_course_json ? graphOf(JSON.parse(pinned.contract_course_json)) : current,
      version: pinned?.contract_course_version };
  }

  /** B-4 (R-BTN-113): the instance's session-host allowlist, as the runner calls' shared rule
   *  reads it — `instance_settings` where an administrator set one, else the deploy's config,
   *  else the default (claude.ai). */
  private sessionHosts(): string[] {
    return this.c.sessionHosts();
  }

  /** R-BTN-63: the legs a claim's ticket has run as Baton counts them for `max_runs` — the path
   *  it held at the claim (`start_path`) and the runs this claim started (B-335: the advance
   *  reply's `run` reads the same list, so the holder's number and the bound agree). */
  private countedRuns(g: Graph, leg: string, c: HeldClaim): number {
    return countedRuns(this.c.store, g, c.ticket_id, leg, JSON.parse(c.start_path) as Step[], c.id);
  }

  /** R-BTN-81: what a leg row of the history carries — the leg's run number on the ticket (its
   *  runs under any claim, this one included), the claim's snapshot and the course's version. */
  private legFacts(claimId: number, leg: string, runId: string | null = null) {
    const c = this.rows<{ ticket_id: string; runner_id: number; snapshot_sha: string; course_id: string | null }>(
      'SELECT ticket_id, runner_id, snapshot_sha, course_id FROM claims WHERE id = ?', claimId)[0];
    const run = this.rows<{ n: number }>('SELECT COUNT(*) AS n FROM claim_legs l JOIN claims k ON k.id = l.claim_id WHERE k.ticket_id = ? AND l.leg = ?', c.ticket_id, leg)[0].n;
    const version = c.course_id ? this.rows<{ version: number }>('SELECT version FROM courses WHERE repository_id = ? AND id = ?', repositoryOf(c.ticket_id), c.course_id)[0]?.version ?? null : null;
    return { ticket: c.ticket_id, row: { claim_id: claimId, runner_id: c.runner_id, leg, run, run_id: runId, snapshot_sha: c.snapshot_sha, course_version: version } };
  }

  /** An active claim of this holder — a runner, or a person's session (R-BTN-372) — for
   *  `advance` and `end`. */
  private held(holder: Holder, claimId: number) {
    const c = this.rows<HeldClaim & { person: string | null }>(
      `SELECT id, runner_id, person, ticket_id, status, end_reason, station, leg, course_id, start_path, offered_leg, slot_leg, claim_observation
       FROM claims WHERE id = ?`, claimId)[0];
    if (!c && !this.anyCutOver()) throw new BatonError('not-cut-over', 'claims go through git until cutover (R-BTN-28)');
    if (c && !this.cutOver(c.ticket_id)) throw new BatonError('not-cut-over', `${repositoryOf(c.ticket_id)}'s claims go through git until its cutover (R-BTN-28)`);
    if (!c || (typeof holder === 'number' ? c.runner_id !== holder : c.person !== holder.person)) throw new BatonError('not-holder', 'this runner does not hold that claim');
    return c;
  }

  /** R-BTN-90: delivery can race with close. Only a pending release can be withdrawn. */
  private refuseDeliveredTimeout(holder: Holder, ticketId: string): void {
    if (typeof holder !== 'number') return; // R-BTN-372: a session claim is sent no release to deliver
    const runnerId = holder;
    if (this.rows(`SELECT 1 FROM messages WHERE to_runner_id = ? AND kind = 'release' AND status = 'delivered'
                  AND json_extract(payload_json, '$.ticket_id') = ? AND json_extract(payload_json, '$.reason') = 'leg-timeout' LIMIT 1`, runnerId, ticketId).length) {
      throw new BatonError('not-eligible', 'the current run has a delivered leg-timeout release', { rule_code: 'leg-timeout' });
    }
  }

  /**
   * `POST /v1/runner/claims/{id}/advance` (R-BTN-63, §11): the running leg, if any, is finished —
   * the claim is at `reached`, one of its outcomes — and `leg` starts, on the holder's word: Baton
   * checks the edge (the leg leaves that station), the run limit (its runs in `start_path` and this
   * claim's legs, under current names, R-BTN-64) and the gates that bind a holder, never the leg's
   * state. The first advance starts the leg the claim was offered (R-BTN-83). A refusal changes
   * nothing. The answer carries the latest snapshot's next legs and the run's id and number (B-335).
   */
  advance(holder: Holder, claimId: number, body: unknown): AdvanceAnswer {
    const b = checkAdvance(body);
    const c = this.held(holder, claimId);
    if (c.status !== 'active') throw new BatonError('claim-ended', `the claim already ended (${c.status}: ${c.end_reason})`);
    this.refuseDeliveredTimeout(holder, c.ticket_id);
    // R-BTN-372: a session claim's acts are its person's; a runner's, its runner's.
    const runnerId = typeof holder === 'number' ? holder : null;
    const actor = holderActor(holder);
    // §12.8 (B-145, R-BTN-189): rule `floor` and the pins bind an advance as they bind a claim.
    this.refuseStopped(c.ticket_id);
    const repo = repositoryOf(c.ticket_id);
    const g = c.course_id ? this.stations.graph(repo, c.course_id) : null;
    const item = this.item(c.ticket_id);
    if (!g || !item) throw new BatonError('not-eligible', `${c.ticket_id} is no longer on the board, or its course is not in force`, { rule: 1, rule_code: 'gone' });
    const offGraph = (why: string) => new BatonError('not-eligible', `off-graph: ${why}`, { rule: 1, rule_code: 'off-graph' });
    const station = resolveStation(g, c.station);
    if (!station) throw offGraph(`the claim's station ${c.station} is no longer in the course file`);
    const queued = item.station?.next_leg;
    if (queued && g.legs.get(resolveLeg(g, queued) ?? queued)?.person && b.leg != null) {
      throw new BatonError('not-eligible', `not-selected: ${queued} is waiting for a person`, { rule: 1, rule_code: 'not-selected' });
    }
    if (b.next != null) {
      const next = resolveLeg(g, b.next);
      if (b.leg != null || !next || !g.legs.get(next)?.person) throw offGraph(`${b.next} is not a person continuation on a finishing advance`);
      return this.finishAdvance(c, g, station, next, b);
    }
    if (b.leg == null) return this.finishAdvance(c, g, station, null, b);
    // The slot belongs to the claim's original course. A repost into another
    // course cannot authorize a start against a different pool.
    if (item.course !== c.course_id) throw offGraph('the ticket changed course during its claim');
    const leg = resolveLeg(g, b.leg);
    if (!leg) throw offGraph(`${b.leg} is not a leg of the course file`);
    const run = this.runningLeg(claimId);
    let at = station;
    let authorized = false;
    if (run) {
      const running = resolveLeg(g, run.leg);
      const outcomes = running ? g.legs.get(running)!.to : [];
      if (!running) throw offGraph(`the running leg ${run.leg} is no longer in the course file`);
      // §11: `reached` is required while a leg runs — the holder says which outcome it reached.
      if (!b.reached) throw new BatonError('invalid-params', `reached: required while ${running} runs — one of ${outcomes.join(', ')}`);
      const reached = resolveStation(g, b.reached);
      if (!reached || !outcomes.includes(reached)) throw offGraph(`${running} cannot reach ${b.reached}`);
      this.checkPosition(c.ticket_id, g, running, station, reached, leg);
      at = reached;
    } else {
      if (b.reached && resolveStation(g, b.reached) !== station) throw offGraph(`the claim is at ${station}, running nothing`);
      // R-BTN-83: the first leg is the one the claim was offered.
      const started = this.rows('SELECT 1 FROM claim_legs WHERE claim_id = ?', claimId).length > 0;
      // The assignment follows successive renames. The historical offer's
      // spelling may now identify a different leg with a different pool.
      authorized = !started && c.slot_leg != null && resolveLeg(g, c.slot_leg) === leg;
      if (!started && c.offered_leg && !authorized) {
        throw new BatonError('not-eligible', `not-queued: the claim was offered ${c.offered_leg}`, { rule: 1, rule_code: 'not-queued' });
      }
    }
    if (!leaves(g, leg, at)) throw offGraph(`${leg} does not leave ${at}`);
    if (g.legs.get(leg)?.reconciles && (run || c.offered_leg !== leg || !this.c.outsideWork?.displaced(c.ticket_id))) {
      throw offGraph(`${leg} can only start from its own evidence claim`);
    }
    const max = g.legs.get(leg)!.maxRuns;
    if (max != null) {
      const ran = this.countedRuns(g, leg, c);
      // B-110 (§6.8): an owner's granted runs of this leg sit beside its `max_runs` for this
      // ticket alone. This legacy `round` adjudication grant buys one round, not a restart.
      if (atRunLimit(g, leg, ran, this.grantedRuns(c.ticket_id, leg))) throw new BatonError('not-eligible', `max-runs: ${leg} has run ${max} times`, { rule: 1, rule_code: 'max-runs' });
    }
    // R-BTN-67: a leg a required bar covers needs a tag with its prefix among its posted bars and
    // the holder's own; else the advance is refused `policy` and the claim is unchanged.
    const posted = this.rows<{ tag: string }>('SELECT tag FROM ticket_bars WHERE ticket_id = ? AND leg = ?', c.ticket_id, leg).map((r) => r.tag);
    const unmet = this.c.admin.requiredBars(repo).find((r) => requiredBarCovers(r, item.course, leg, g) && !meetsRequiredBar(r, [...posted, ...b.bars]));
    if (unmet) throw new BatonError('not-eligible', `policy: ${leg} must bar a ${unmet.tag_prefix} tag (an owner's required bar)`, { rule: 8, rule_code: 'policy' });
    const advancing = runnerId != null ? this.runner(runnerId) : null;
    // S-BTN-336: a finishing advance must gate the destination before recording the arrival.
    const retryAfter = run ? this.c.outsideWork?.retryAfterArrival(c.ticket_id, at, leg) : undefined;
    const contract = this.contract(claimId, g);
    const scriptLeg = resolveLeg(contract.graph, b.leg);
    if (!scriptLeg) throw offGraph(`${b.leg} is not in the claim's pinned snapshot`);
    // R-BTN-109: the finished leg arrives at `at` with what its entry asks; inline values in full.
    if (run) {
      this.checkEntry(repo, g, at, b.outputs);
      this.recordOutputs(c.ticket_id, claimId, run, contract.graph, b.outputs);
    } else if (b.outputs.length) {
      throw new BatonError('invalid-params', 'outputs: no producing leg is running');
    }
    const resolved = ticketInputs(this.c.store, c.ticket_id, contract.graph, scriptLeg, g);
    // The pinned contract sees outputs written by this very advance. A refusal rolls them back.
    const attestationBlocks = g.legs.get(leg)?.attestations?.some((r) => r.where?.some((p) => p.leg_input !== undefined))
      ? legAttestationBlocks(this.c.store, g, c.ticket_id, leg, this.c.now(), this.c.policies.current(repo)?.policy.attestations ?? {},
        () => Object.fromEntries(resolved.inputs.map((input) => [input.name, input.value])))
      : undefined;
    if (run || attestationBlocks) this.c.blocks.write([c.ticket_id], ['attestation'], attestationBlocks && { leg, blocks: attestationBlocks });
    const v = this.gate(advancing ?? (holder as SessionHolder), item, leg, 'advance', { except: claimId, authorized, from: at, holderBars: b.bars, retryAfter });
    if (!v.ok) throw this.refusal(c.ticket_id, v, 'advance', advancing ?? undefined, claimId);
    if (resolved.wait) throw new BatonError('not-eligible', `${leg}: ${resolved.wait}`, { rule: 1, rule_code: resolved.wait });
    // R-BTN-106 / S-BTN-75: use the same instant for the cutoff and the start row.
    const now = this.c.now();
    if (b.start_before != null && now >= b.start_before) {
      throw new BatonError('not-eligible', 'the requested leg start deadline has passed', { rule_code: 'run-deadline' });
    }
    const overridden = [
      ...this.attestationAdvice(c.ticket_id, leg).map((block) => ({ advice: 'attestation', ...block })),
    ];
    if (overridden.length) this.event('advice-overridden', actor, { overridden }, c.ticket_id, claimId);

    if (run) this.recordWork(c.ticket_id, run, contract.graph, at, workKey(holder, advancing), b.evidence);
    if (attestationBlocks) this.c.blocks.write([c.ticket_id], ['attestation']);

    const n = this.handedOut(repo);
    // R-BTN-113 (B-4): the advance may carry the session link of the leg it finishes — stored on
    // the finished run's row as a heartbeat's is. One that fails the rule, or one carried by the
    // first advance (which finishes no leg), is dropped and logged, never a refused advance.
    let sessionUrlDropped: string | null = null;
    if (b.session_url != null) {
      const why = run ? sessionLinkWhy(b.session_url, this.sessionHosts()) : 'the advance finishes no leg';
      if (why != null) {
        sessionUrlDropped = why;
        this.event('discrepancy', actor, { sub: 'session-url', why }, c.ticket_id, claimId);
      } else {
        this.exec('UPDATE claim_legs SET session_url = ?, session_incarnation = ? WHERE claim_id = ? AND seq = ?', b.session_url, advancing?.incarnation ?? null, claimId, run!.seq);
      }
    }
    if (run) {
      this.exec('UPDATE claim_legs SET to_station = ?, finished_at = ?, evidence = ? WHERE claim_id = ? AND seq = ?', at, now, b.evidence, claimId, run.seq);
      if (advancing) this.c.runnerFaults.outcome(advancing.credential_id);
      this.finishExhaustedRetry(c.ticket_id, c.course_id, run.leg);
      // B-234 (R-BTN-195): the finished run's open `interact` closes with it — the ask was for
      // that session, and the run is done.
      if (run.run_id != null) this.c.conditions.runEnded(claimId, run.run_id);
      const f = this.legFacts(claimId, run.leg, run.run_id);
      this.c.history.record(f.ticket, { kind: 'leg-finished', ...f.row, reached: at, next_leg: leg,
        ...(b.evidence ? { detail: { evidence: b.evidence } } : {}) });
      this.c.outsideWork?.finish(c.ticket_id, c.id, g, { leg: resolveLeg(g, run.leg)!, reached: at }, leg);
      // B-134: the finished leg's scope audit, reported on the advance that finishes it — the
      // actions outside the claim's ticket scope raise their findings (and their hold) here,
      // and the report's dropped count (entries that failed their shape, actions beyond its
      // sixteen) is logged as `scope-invalid`, never a refusal.
      this.c.scope.exceeded(claimId, b.scope_exceeded);
      if (b.scope_exceeded?.dropped) this.event('scope-invalid', actor, { dropped: b.scope_exceeded.dropped, claim: claimId }, c.ticket_id, claimId);
    }
    const seq = (this.rows<{ s: number | null }>('SELECT MAX(seq) AS s FROM claim_legs WHERE claim_id = ?', claimId)[0].s ?? 0) + 1;
    // R-BTN-63 (B-185): the run's id, minted here; a collision with an existing id is refused by
    // the column's unique index and a new one minted.
    const startHead = b.head_sha && this.rows('SELECT 1 FROM ticket_work_heads WHERE ticket_id = ? AND head = ? AND (is_base = 0 OR ? = 0)',
      c.ticket_id, b.head_sha, Number(contract.graph.legs.get(scriptLeg)?.readsOnly ?? false)).length ? b.head_sha : null;
    const reservation = reservedWorkRun(this.c.store, c.ticket_id, leg);
    let runId = '';
    for (let tries = 0; ; tries++) {
      runId = reservation ?? mintRunId(now, this.c.random);
      if (!reservation && this.rows('SELECT 1 FROM work_run_reservations WHERE run_id = ?', runId).length) {
        if (tries >= 8) throw new BatonError('internal', 'could not mint a unique run id');
        continue;
      }
      try {
        this.exec(`INSERT INTO claim_legs (claim_id, seq, run_id, leg, from_station, bars, started_at, started_observation, head_sha, work_head) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          claimId, seq, runId, leg, at, JSON.stringify(b.bars), now, n, b.head_sha, startHead);
        break;
      } catch (e) {
        if (reservation || !isUniqueViolation(e) || !/run_id/.test(String(e)) || tries >= 8) throw e;
      }
    }
    if (reservation) {
      this.exec('DELETE FROM work_run_reservations WHERE ticket_id = ? AND leg = ?', c.ticket_id, leg);
      this.c.blocks.write([c.ticket_id], ['attestation']);
    }
    // B-190 (R-BTN-82, R-BTN-84, §13.5): the run's inputs as the runner reported them at its
    // start — pointers and digests only (R-BTN-33), the ticket's version and its read's digest
    // on the row whose name is empty. Replay reads these rows; a retried advance that reached
    // this far never runs twice (its claim-legs insert above is the transaction's own).
    for (const i of contract.graph.legs.get(scriptLeg)?.inputs ? [] : b.run_inputs.inputs) {
      if (i.hasValue || !pointerAllowed(i.uri, pointerReach(this.c.store, repo, c.ticket_id))) {
        throw new BatonError('invalid-params', `run_inputs: ${i.name} must be a pointer within the ticket's reach`);
      }
      this.exec(`INSERT INTO leg_run_inputs (claim_id, seq, name, ticket_id, from_leg, from_run, uri, digest, value_json, leg_version)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        claimId, seq, i.name, c.ticket_id, i.from_leg, i.from_run, i.hasValue ? null : i.uri, i.digest, i.hasValue ? JSON.stringify(i.value) : null, i.leg_version);
    }
    if (b.run_inputs.ticket) {
      this.exec(`INSERT INTO leg_run_inputs (claim_id, seq, name, ticket_id, ticket_version, read_digest) VALUES (?, ?, '', ?, ?, ?)`,
        claimId, seq, c.ticket_id, b.run_inputs.ticket.version, b.run_inputs.ticket.read_digest);
    }
    const started = this.legFacts(claimId, leg, runId);
    const runNumber = this.countedRuns(g, leg, c);
    const contractVersion = contract.graph.legs.get(scriptLeg)!.version;
    const courseVersion = contract.version ?? started.row.course_version;
    this.exec('UPDATE claim_legs SET contract_version = ?, contract_course_version = ?, contract_leg = ? WHERE claim_id = ? AND seq = ?',
      contractVersion, courseVersion, scriptLeg, claimId, seq);
    for (const i of resolved.inputs) {
      this.exec(`INSERT INTO leg_run_inputs (claim_id, seq, name, ticket_id, from_leg, from_run, uri, digest, value_json, leg_version, schema)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, claimId, seq, i.name, c.ticket_id, i.from_leg, i.from_run,
        i.uri ?? null, i.digest ?? null, Object.hasOwn(i, 'value') ? JSON.stringify(i.value) : null, i.leg_version, i.schema);
    }
    if (resolved.inputs.length) this.c.history.record(started.ticket, { kind: 'inputs', ...started.row, course_version: courseVersion, leg_version: contractVersion,
      detail: { seq, names: resolved.inputs.map((i) => i.name) } });
    this.c.history.record(started.ticket, { kind: 'leg-started', ...started.row,
      detail: { from: at, ...(runNumber !== started.row.run ? { run_count: runNumber } : {}), ...(b.bars.length ? { bars: b.bars } : {}) } });
    // R-BTN-62: only a reading numbered above the counter now can judge the claim stale.
    // R-BTN-90 (B-234): the advance that starts a run arms the claim's deadline when the leg
    // carries one (`deadline_s`, the file's `max_duration`) and clears it when it does not —
    // the next advance re-arms for its own run, and the claim's end clears it below.
    const deadline = g.legs.get(leg)?.maxDuration ?? null;
    // A pending release for the previous run must not stop the run about to start.
    this.settleDeadlineRelease(runnerId, c.ticket_id, 'advance', now);
    this.exec('UPDATE claims SET station = ?, leg = ?, slot_leg = ?, claim_observation = ?, deadline_at = ?, course_advance_json = ? WHERE id = ?', at, leg, leg, n, deadline != null ? now + deadline * 1000 : null, b.course, claimId);
    // R-BTN-178: the seats of the leg this advance starts, rewritten in its transaction — an
    // advance into a leg not requiring a capability releases that seat.
    this.writeSeats(claimId, item, leg);
    // R-BTN-202 (B-248): an advance finishing a leg that ran under a local order while Baton was
    // unreachable records the order's provenance on its event — the gates above judged it as any
    // other advance; the provenance decides nothing.
    this.event('advanced', actor, { from: station, reached: at, leg, ...(b.bars.length ? { bars: b.bars } : {}), ...(b.evidence ? { evidence: b.evidence } : {}), ...(b.local_order && run ? { local_order: { leg: run.leg, ...b.local_order } } : {}) }, c.ticket_id, claimId);
    this.c.dispatchSync(c.ticket_id); // R-BTN-73: after every advance
    // R-BTN-90: the answer also names the run's `claim_legs.seq` — the runner's `leg_finished`
    // heartbeat (§7.5's finishing half) carries it when the run's script returns. R-BTN-113: a
    // dropped link says so, as a beat's answer does.
    // B-335 (R-BTN-63): and the run's number — the ticket's runs of the leg, this one included,
    // counted as the max-runs check above counts them, so the holder never recounts.
    return { ok: true, station: at, next: this.nextLegs(c.ticket_id, at), run_id: runId, seq, inputs: resolved.inputs, run: runNumber, ...(sessionUrlDropped != null ? { session_url_dropped: sessionUrlDropped } : {}) };
  }

  /** `POST /v1/runner/claims/{id}/end` (§6.5, R-BTN-8, R-BTN-71). A retried identical end is a no-op. */
  end(holder: Holder, claimId: number, body: unknown) {
    const e = checkEnd(body);
    const c = this.held(holder, claimId);
    // R-BTN-372: a session claim's acts are its person's; a runner's, its runner's.
    const runnerId = typeof holder === 'number' ? holder : null;
    const actor = holderActor(holder);
    // R-BTN-67: `released:<reason>` of an owner bar's reason — an open set, the repository's bars'.
    if (e.owner_bar && !this.rows('SELECT 1 FROM owner_bars WHERE repository_id = ? AND reason = ?', repositoryOf(c.ticket_id), e.end_reason.slice(9)).length) {
      throw new BatonError('invalid-params', `end_reason: ${e.end_reason} names no owner bar's reason on ${repositoryOf(c.ticket_id)}`);
    }
    // R-BTN-86 (§4.6, R3-1258): a reported child is never the parent's own — validated before
    // any write, with the ticket the claim holds. The rest of the report's shape is checkEnd's.
    if (e.spawned && e.spawned.includes(c.ticket_id.slice(c.ticket_id.indexOf(':') + 1))) {
      throw new BatonError('invalid-params', `spawned: a child is never the parent's own ticket (R-BTN-86)`);
    }
    if (c.status !== 'active') {
      if (c.end_reason != null && normalizeEndReason(c.end_reason) === e.end_reason) return { ok: true };
      // R-BTN-8 pushes git first, so a sync can see the ticket closed and release the claim
      // stale-board (R-BTN-35) before the runner's own end arrives: that completion is the
      // truth, recorded as such, and the release it no longer needs is withdrawn.
      if (c.status === 'released' && c.end_reason === 'released:stale-board' && e.status === 'completed' && this.gitEnded(c.ticket_id, c.id)) {
        this.exec(`UPDATE claims SET status = 'completed', ended_at = ?, end_reason = ?, end_detail = ?, ended_at_sha = ?, end_observation = ? WHERE id = ?`,
          this.c.now(), e.end_reason, e.detail, e.ended_at_sha ?? '', this.handedOut(repositoryOf(c.ticket_id)), c.id);
        this.exec(`UPDATE messages SET status = 'expired' WHERE to_runner_id = ? AND kind = 'release' AND status IN ('pending','delivered')
                   AND json_extract(payload_json, '$.ticket_id') = ? AND json_extract(payload_json, '$.reason') = 'stale-board'`, runnerId, c.ticket_id);
        this.event('completed', actor, { end_reason: e.end_reason, ended_at_sha: e.ended_at_sha, after: 'released:stale-board' }, c.ticket_id, c.id);
        this.c.blocks.held(c.ticket_id, true);
        this.c.dispatchSync(c.ticket_id);
        return { ok: true };
      }
      throw new BatonError('claim-ended', `the claim already ended (${c.status}: ${c.end_reason})`);
    }
    if (e.end_reason !== 'released:leg-timeout') this.refuseDeliveredTimeout(holder, c.ticket_id);
    const g = c.course_id ? this.stations.graph(repositoryOf(c.ticket_id), c.course_id) : null;
    const endingRun = this.runningLeg(c.id);
    const leg = g && endingRun ? resolveLeg(g, endingRun.leg) : null;
    const departure = g && endingRun ? resolveStation(g, endingRun.from_station) : null;
    const personLeg = leg ? g?.legs.get(leg)?.needsPerson : undefined;
    const person = personLeg ? g?.legs.get(personLeg) : undefined;
    // R-BTN-195: the graph, not the runner's `next`, chooses who is asked.
    const position = person && departure ? this.item(c.ticket_id)?.station : null;
    const ask = e.end_reason === 'released:cannot-finish:spec' && e.error?.type === 'error.needs-person'
      && this.c.questions && personLeg && person?.person && departure && person.from.includes(departure)
      && endingRun?.run_id && position?.station === departure
      ? { leg: personLeg, def: person, runId: endingRun.run_id, detail: e.error.message.slice(0, END_DETAIL_MAX) } : null;
    const { reached, finished: traversed } = ask && departure ? { reached: departure, finished: false } : this.restingAt(c, e);
    if (e.needs) {
      const item = this.item(c.ticket_id);
      if (!g || !leg || !endingRun || traversed || !leaves(g, leg, reached) || !e.next || resolveLeg(g, e.next) !== leg
        || resolveStation(g, c.station) !== reached || !item?.station || item.course !== c.course_id) {
        throw new BatonError('not-eligible', 'outside needs must suspend the current leg in place', { rule_code: 'off-graph' });
      }
      const path = this.completedPath(c.id, c.start_path);
      if (!extendsPath(g, item.station.path, path, g.start)) {
        throw new BatonError('not-eligible', 'the claim path cannot replace a different board arrival', { rule_code: 'off-graph' });
      }
      this.postOutsideNeeds(c.ticket_id, c.id, endingRun, e.needs);
      // The board may still be at the start of the claim. Preserve its completed traversals,
      // not an arrival for the leg that just suspended.
      this.c.outsideWork?.requeue(c.ticket_id, g, reached, leg, path);
    }
    const dependency = e.outputs.find((o) => o.schema === TICKET_DEPENDENCY_SCHEMA);
    if (dependency) {
      const contract = g ? this.contract(c.id, g).graph : null;
      const runName = endingRun && (endingRun.contract_leg ?? endingRun.leg);
      const declared = contract && runName ? contract.legs.get(runName)?.suspendOutput : null;
      const queued = this.item(c.ticket_id)?.station?.next_leg;
      if (!g || !leg || declared?.name !== dependency.name || declared.schema !== dependency.schema
        || e.outputs.length !== 1 || e.end_reason !== `suspended:${reached}` || traversed || e.ended_at_sha != null || e.verdict_ref != null
        || !leaves(g, leg, reached) || !e.next || resolveLeg(g, e.next) !== leg || !queued || resolveLeg(g, queued) !== leg) {
        throw new BatonError('not-eligible', 'dependency verdict must be declared by the running leg and suspend it in place without end evidence', { rule_code: 'output-invalid' });
      }
      this.askTicketDependency(c.ticket_id, dependency.value);
    }
    // R-BTN-113 (B-4): the end may carry the session link of the leg it finishes — stored on the
    // running run's row as a heartbeat's is; one that fails the rule, or one carried by an end
    // that runs no leg, is dropped and logged, never a refused end.
    let sessionUrlDropped: string | null = null;
    if (e.session_url != null) {
      const running = this.runningLeg(c.id);
      const why = running ? sessionLinkWhy(e.session_url, this.sessionHosts()) : 'the claim runs no leg';
      if (why != null) {
        sessionUrlDropped = why;
        this.event('discrepancy', actor, { sub: 'session-url', why }, c.ticket_id, c.id);
      } else {
        this.exec('UPDATE claim_legs SET session_url = ?, session_incarnation = ? WHERE claim_id = ? AND seq = ?', e.session_url, runnerId != null ? this.runner(runnerId).incarnation : null, c.id, running!.seq);
      }
    }
    // R-BTN-109: a completed end that finishes its leg arrives at `reached` and meets its entry. A
    // release is not checked: it is how the runner gives up a leg whose outputs fail (R-BTN-82).
    const reconcile = leg && g?.legs.get(leg)?.reconciles;
    const finished = !e.needs && (reconcile ? e.end_reason === 'done' : traversed);
    let next = ask?.leg ?? e.next;
    if (e.status === 'completed' && finished && g) {
      if (leg) this.checkPosition(c.ticket_id, g, leg, c.station, reached, e.next);
      this.checkEntry(repositoryOf(c.ticket_id), g, reached, e.outputs);
      if (endingRun) this.recordOutputs(c.ticket_id, c.id, endingRun, this.contract(c.id, g).graph, e.outputs);
      if (leg) {
        const named = next == null ? null : resolveLeg(g, next);
        let personNext = named != null && g.legs.get(named)?.person ? named : null;
        if (!personNext && !reconcile && !g.ends.has(reached) && e.end_reason.startsWith('suspended:') && endingRun) {
          personNext = this.c.questions?.continuationFromOutput(c.ticket_id, g, reached, endingRun.run_id) ?? null;
        }
        next = personNext ?? next;
        this.c.outsideWork?.finish(c.ticket_id, c.id, g, { leg, reached }, next);
        if (personNext && endingRun) this.c.questions?.fromRun(c.ticket_id, personNext, g.legs.get(personNext)!, endingRun.run_id);
      }
    }
    else if (e.status === 'completed') this.checkOutputValues(repositoryOf(c.ticket_id), e.outputs);
    // B-134: the ending claim's leg-end scope audit, likewise — the actions outside the claim's
    // ticket scope raise their findings (and their hold) in this transaction, and the report's
    // dropped count is logged `scope-invalid`, never a refusal.
    this.c.scope.exceeded(c.id, e.scope_exceeded);
    if (e.scope_exceeded?.dropped) this.event('scope-invalid', actor, { dropped: e.scope_exceeded.dropped, claim: c.id }, c.ticket_id, c.id);
    // R-BTN-202 (B-248): an end that finishes a leg worked under a local order records who gave it.
    // R-BTN-126's capability branch: the holding the runner says it lost leaves its declared
    // set, and the fleet's counts follow (R-BTN-75) — rule 4 refuses this runner at once. A
    // valid blocked end is not a failed attempt, not a run for max_runs, and starts no backoff
    // (the blocked-end work's rules). The transaction is the end's own; the delete is its shape.
    if (e.prerequisite?.kind === 'capability' && runnerId != null) {
      this.exec('DELETE FROM runner_capabilities WHERE runner_id = ? AND capability = ?', runnerId, e.prerequisite.ref);
      // A later heartbeat can restore the holding by declaring the same role again.
      this.exec("UPDATE runners SET settings_hash = '' WHERE id = ?", runnerId);
    }
    // R-BTN-86 (§4.6, R3-1258): the children the ending leg reported — recorded as the run's
    // (the range a call settles over is B-62's to read) until the first accepted snapshot
    // observed after this end, which posts them or drops each unposted one with discrepancy
    // `spawned-unposted` (R-BTN-85). The end's observation is the counter's now, as finish
    // writes it below; the snapshot that judges it carries a strictly greater number.
    if (e.spawned?.length) {
      const repo = repositoryOf(c.ticket_id);
      this.exec(`INSERT INTO spawned_children (repository_id, ticket_id, claim_id, children_json, observation, ended_at) VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT (repository_id, ticket_id, claim_id) DO UPDATE SET children_json = excluded.children_json, observation = excluded.observation, ended_at = excluded.ended_at`,
        repo, c.ticket_id, c.id, JSON.stringify(e.spawned), this.handedOut(repo), this.c.now());
    }
    // R-BTN-202 (B-248): an end finishing a leg run under a local order records its provenance
    // on the end's event, as an advance does.
    if (e.status === 'completed' && finished && reached && g && endingRun) this.recordWork(c.ticket_id, endingRun, this.contract(c.id, g).graph, reached, workKey(holder, runnerId != null ? this.runner(runnerId) : null), e.ended_at_sha);
    const localOrder = e.local_order && (finished || e.unsupported) ? { leg: this.runningLeg(c.id)?.leg ?? null, ...e.local_order } : null;
    if (!endingRun && g && !g.ends.has(reached)) this.settleArrivalEnd(c, g, reached, e);
    if (endingRun && e.status === 'completed' && finished) this.c.blocks.write([c.ticket_id], ['attestation']);
    this.finish(c.id, c.ticket_id, e.status, e.end_reason, actor, { ended_at_sha: e.ended_at_sha, detail: ask?.detail ?? e.detail, error: e.error, reached, finished, closesTicket: e.status === 'completed' && finished && !!leg && !!g?.ends.has(reached), evidence: e.ended_at_sha ?? (endingRun?.leg === 'review' ? e.verdict_ref : null), next, localOrder, ask, postedNeeds: e.needs !== null,
      reofferNow: runnerId != null && e.prerequisite?.kind === 'capability' && !finished && reached === c.station && !e.ended_at_sha && !e.verdict_ref && !e.spawned?.length
        && this.rows(`SELECT 1 FROM runners w, json_each(w.withdrawn_json) WHERE w.id = ? AND value->>'capability' = ?`, runnerId, e.prerequisite.ref).length > 0 });
    if (e.status === 'completed' && finished && e.end_reason === 'done') this.c.blocks.positionChanged(c.ticket_id);
    if (e.unsupported) this.c.conditions.unsupported(c.ticket_id, c.id, endingRun, e.unsupported);
    return { ok: true, ...(sessionUrlDropped != null ? { session_url_dropped: sessionUrlDropped } : {}) };
  }

  private completedPath(claimId: number, startPath: string): Step[] {
    return [...(JSON.parse(startPath) as Step[]),
      ...this.rows<{ leg: string; to_station: string }>(
        'SELECT leg, to_station FROM claim_legs WHERE claim_id = ? AND finished_at IS NOT NULL ORDER BY seq', claimId)
        .map((l) => ({ leg: l.leg, reached: l.to_station }))];
  }

  private postOutsideNeeds(ticket: string, claim: number, run: { leg: string; run_id: string | null }, needs: NonNullable<End['needs']>) {
    const row = this.rows<{ outside_needs: string; leg_needs_from: string }>('SELECT outside_needs, leg_needs_from FROM tickets WHERE id = ?', ticket)[0];
    const current = JSON.parse(row.outside_needs) as OutsideNeed[];
    const from = JSON.parse(row.leg_needs_from) as Record<number, { leg: string; run_id: string | null }>;
    const first = current.length;
    for (const need of needs) {
      if (current.some((n) => n.kind === need.kind && n.text === need.text)) continue;
      current.push(need.kind === 'release' ? { ...need, kind: 'release', met: false } : { ...need, kind: 'person' });
      from[current.length] = { leg: run.leg, run_id: run.run_id };
    }
    if (current.length === first || current.length > OUTSIDE_NEEDS_MAX) {
      throw new BatonError('invalid-params', 'needs must add an unmet entry without exceeding the ticket needs limit');
    }
    this.exec('UPDATE tickets SET outside_needs = ?, leg_needs_from = ? WHERE id = ?', JSON.stringify(current), JSON.stringify(from), ticket);
    this.c.blocks.write([ticket], ['need']);
    for (const [i, need] of current.entries()) {
      if (i >= first && need.kind === 'person') this.c.conditions.personNeed(ticket, claim, run, i + 1, need.text);
    }
  }

  /** R-BTN-83: a finishing advance can leave the queue empty or queue a person. */
  private finishAdvance(c: HeldClaim & { person: string | null }, g: Graph, station: string, next: string | null, b: ReturnType<typeof checkAdvance>): AdvanceAnswer {
    const run = this.runningLeg(c.id);
    const running = run && resolveLeg(g, run.leg);
    const reached = b.reached && resolveStation(g, b.reached);
    if (!run || !running || !reached || !g.legs.get(running)?.to.includes(reached) || (next != null && !leaves(g, next, reached))) {
      throw new BatonError('not-eligible', `off-graph: cannot finish at ${b.reached}${next == null ? '' : ` and queue ${next}`}`, { rule: 1, rule_code: 'off-graph' });
    }
    this.checkPosition(c.ticket_id, g, running, station, reached, next);
    this.checkEntry(repositoryOf(c.ticket_id), g, reached, b.outputs);
    const contract = this.contract(c.id, g);
    this.recordOutputs(c.ticket_id, c.id, run, contract.graph, b.outputs);
    // R-BTN-372: a session claim's finishing advance is its person's act; it has no runner.
    const holder: Holder = c.person != null ? { person: c.person } : c.runner_id;
    const runner = typeof holder === 'number' ? this.runner(holder) : null;
    const actor = holderActor(holder);
    this.recordWork(c.ticket_id, run, contract.graph, reached, workKey(holder, runner), b.evidence);
    const dropped = b.session_url != null ? sessionLinkWhy(b.session_url, this.sessionHosts()) : null;
    if (dropped) this.event('discrepancy', actor, { sub: 'session-url', why: dropped }, c.ticket_id, c.id);
    this.exec('UPDATE claim_legs SET to_station = ?, finished_at = ?, evidence = ? WHERE claim_id = ? AND seq = ?', reached, this.c.now(), b.evidence, c.id, run.seq);
    if (b.session_url != null && !dropped) this.exec('UPDATE claim_legs SET session_url = ?, session_incarnation = ? WHERE claim_id = ? AND seq = ?', b.session_url, runner?.incarnation ?? null, c.id, run.seq);
    this.exec('UPDATE claims SET station = ?, leg = NULL, slot_leg = NULL, deadline_at = NULL WHERE id = ?', reached, c.id);
    if (runner) this.c.runnerFaults.outcome(runner.credential_id);
    this.finishExhaustedRetry(c.ticket_id, c.course_id, run.leg);
    if (run.run_id != null) this.c.conditions.runEnded(c.id, run.run_id);
    const f = this.legFacts(c.id, run.leg, run.run_id);
    const placed = this.c.outsideWork?.finish(c.ticket_id, c.id, g, { leg: running, reached }, next);
    const held = placed && next != null;
    if (held) holdPosition(this.c.store, c.ticket_id, { station: reached, leg: next, kind: 'baton' }, this.c.now());
    this.c.history.record(f.ticket, { kind: 'leg-finished', ...f.row, reached, next_leg: next,
      ...(b.evidence || held ? { detail: { ...(b.evidence ? { evidence: b.evidence } : {}), ...(held ? { override_kind: 'baton' } : {}) } } : {}) });
    if (next != null) this.c.questions?.fromRun(c.ticket_id, next, g.legs.get(next)!, run.run_id);
    this.c.scope.exceeded(c.id, b.scope_exceeded);
    if (b.scope_exceeded?.dropped) this.event('scope-invalid', actor, { dropped: b.scope_exceeded.dropped, claim: c.id }, c.ticket_id, c.id);
    return { ok: true, station: reached, ...(dropped ? { session_url_dropped: dropped } : {}) };
  }

  /** R-BTN-83: settle only the arrival this holder just left, not a core-made end or a self-loop end. */
  private settleArrivalEnd(c: HeldClaim, g: Graph, station: string, end: End) {
    const item = this.item(c.ticket_id);
    if (item?.course !== c.course_id || item.station?.station !== station || item.station.next_leg != null) return;
    const arrival = this.rows<{ run_id: string | null; to_station: string | null }>(
      'SELECT run_id, to_station FROM claim_legs WHERE claim_id = ? ORDER BY seq DESC LIMIT 1', c.id)[0];
    if (!arrival || resolveStation(g, arrival.to_station ?? '') !== station) return;
    const provenance = { claimId: c.id, runId: arrival.run_id };
    const hasRuns = (leg: string) => !atRunLimit(g, leg, this.countedRuns(g, leg, c), this.grantedRuns(c.ticket_id, leg));
    if (end.next && end.status === 'completed' && !end.selection_attention) {
      const next = resolveLeg(g, end.next);
      const def = next != null ? g.legs.get(next) : undefined;
      if (next != null && def?.from.includes(station) && !def.person && !def.arrives && !def.reconciles && hasRuns(next)) {
        this.c.outsideWork?.queueAtArrival(c.ticket_id, g, station, next, { ...provenance, source: 'holder', reason: 'end-next' });
        return;
      }
      this.event('discrepancy', 'baton', { sub: 'end-next', next: end.next, station }, c.ticket_id, c.id);
    }
    for (const [leg, def] of g.legs) {
      if (!def.person || !def.from.includes(station) || !hasRuns(leg)) continue;
      if (this.c.outsideWork?.queueAtArrival(c.ticket_id, g, station, leg, {
        ...provenance, source: 'baton', reason: end.selection_attention ? 'selection-attention' : 'arrival-without-next',
      })) {
        this.c.questions?.fromRun(c.ticket_id, leg, def, arrival.run_id, true);
      }
      return;
    }
    this.c.conditions.arrivalNeedsNext(c.ticket_id, this.c.now(), end.selection_attention);
  }

  private checkPosition(id: string, g: Graph, leg: string, from: string, reached: string, next: string | null) {
    const d = g.legs.get(leg);
    if (!d?.reconciles) {
      if (next == null || (leaves(g, next, reached) && !g.legs.get(next)?.reconciles && !g.legs.get(next)?.arrives)) return;
    } else {
      const saved = this.c.outsideWork?.displaced(id);
      if (saved?.station === from && ((reached === from && next === saved.leg)
        || (Object.hasOwn(d.reconciles, reached) && d.reconciles[reached] === next))) return;
    }
    throw new BatonError('not-eligible', `${leg} cannot queue ${next ?? 'an end'} at ${reached}`, { rule: 1, rule_code: 'off-graph' });
  }

  private askTicketDependency(ticket: string, raw: unknown) {
    const refusal = (why: string): never => { throw new BatonError('not-eligible', why, { rule_code: 'output-invalid' }); };
    const { ticket: local, evidence } = (() => {
      try { return checkTicketDependency(raw); }
      catch (e) { return refusal((e as Error).message); }
    })();
    const target = `${repositoryOf(ticket)}:${local}`;
    if (target === ticket) refusal('a ticket cannot depend on itself');
    if (this.c.conditions.dependencyEnded(target)) refusal(`${local} is already closed in Baton`);
    if (!this.rows('SELECT 1 FROM tickets WHERE id = ?', target).length) refusal(`${local} is not a live ticket in this repository`);
    if (this.rows(`SELECT 1 FROM conditions WHERE ticket_id = ? AND type = ? AND ref = ? AND restart = 'go-on'`, ticket, DEPENDENCY, target).length) {
      refusal(`the owner already answered go on without ${local}`);
    }
    if (!this.c.conditions.raiseBlocking(DEPENDENCY, ticket, { depend: `Add ${local} to depends_on`, 'go-on': goOnLabel(local), park: 'Park this ticket' },
      { reason: evidence }, target)) refusal('a dependency condition is already open');
  }

  /** R-BTN-126 (round 1, B9): the invalid blocked end, recorded in its own committed
   * transaction by the route — the claim ends a failed attempt `released:cannot-finish:transient`,
   * named for what the runner claimed to lose and does not hold. */
  invalidPrerequisiteEnd(runnerId: number, claimId: number, ref: string): void {
    // 2-r2-0: only the runner's ACTIVE claim is ended — a completed or already-ended one
    // answers claim-ended as end() does, never re-finished, so rule 3's unconfirmed hold
    // stands (R-BTN-168).
    const c = this.rows<{ id: number; ticket_id: string }>(`SELECT id, ticket_id FROM claims WHERE id = ? AND runner_id = ? AND status = 'active'`, claimId, runnerId)[0];
    if (!c) throw new BatonError('claim-ended', 'the claim already ended');
    this.refuseDeliveredTimeout(runnerId, c.ticket_id);
    const item = this.item(c.ticket_id);
    this.finish(claimId, c.ticket_id, 'released', 'released:cannot-finish:transient', `runner:${runnerId}`,
      { detail: `invalid-prerequisite: ${ref.slice(0, 100)} is not declared`, reached: item?.station?.station ?? null, finished: false, evidence: null, next: null });
  }

  /**
   * R-BTN-109: an arrival at `station` must carry each output its `entry` names — by that name,
   * with the required schema or one refining it (by the repository's posted base chains). Every
   * inline value is validated in full with the shared validator, against its schema and each
   * base (R-BTN-108). An unmet requirement or an invalid value is refused `not-eligible`, rule
   * `entry` — which the runner treats as an output contract failure.
   */
  private checkEntry(repo: string, g: Graph, station: string, outputs: Output[]) {
    const resolve = this.resolver(repo);
    this.checkOutputValues(repo, outputs, resolve);
    for (const r of g.entry.get(station) ?? []) {
      const o = outputs.find((x) => x.name === r.output);
      if (!o) throw new BatonError('not-eligible', `entry: ${station} requires the output ${r.output} (${r.schema})`, { rule: 'entry', rule_code: 'entry' });
      if (!resolve(o.schema) || !baseChain(o.schema, resolve).includes(r.schema)) {
        throw new BatonError('not-eligible', `entry: ${r.output} is ${o.schema}, which is not ${r.schema} or a refinement of it`, { rule: 'entry', rule_code: 'entry' });
      }
    }
  }

  private recordOutputs(ticket: string, claim: number, run: Pick<NonNullable<ReturnType<Claims['runningLeg']>>, 'seq' | 'leg' | 'run_id' | 'contract_leg' | 'from_station'>, graph: Graph, outputs: Output[], recoveredRun?: number) {
    const repo = repositoryOf(ticket);
    const leg = graph.legs.get(run.contract_leg ?? resolveLeg(graph, run.leg) ?? run.leg);
    const fault = declaredOutputFault(leg, outputs);
    if (fault) throw new BatonError('not-eligible', fault, { rule: 'entry', rule_code: 'output-invalid' });
    if (!outputs.length) return;
    const f = this.legFacts(claim, run.leg, run.run_id);
    if (recoveredRun !== undefined) f.row.run = recoveredRun;
    const versions = this.rows<{ contract_version: number | null; contract_course_version: number | null }>(
      'SELECT contract_version, contract_course_version FROM claim_legs WHERE claim_id = ? AND seq = ?', claim, run.seq)[0];
    const version = versions.contract_version ?? leg?.version ?? 0;
    const courseVersion = versions.contract_course_version ?? f.row.course_version ?? 0;
    const reach = outputs.some((o) => o.uri) ? pointerReach(this.c.store, repo, ticket) : null;
    for (const o of outputs) if (o.uri && !pointerAllowed(o.uri, reach!)) {
      throw new BatonError('not-eligible', `output ${o.name}: pointer has no repository or bucket reach`, { rule: 'entry', rule_code: 'output-invalid' });
    }
    for (const o of outputs) {
      this.exec(`INSERT INTO leg_outputs (ticket_id, leg, run, name, schema, uri, digest, value_json, course_version, leg_version, claim_id, source, confirmed, recorded_at, run_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ticket, run.leg, f.row.run, o.name, o.schema,
        o.uri ?? null, o.digest ?? null, Object.hasOwn(o, 'value') ? JSON.stringify(o.value) : null, courseVersion, version, claim,
        recoveredRun === undefined ? 'holder' : 'sync', recoveredRun === undefined ? 0 : 1, this.c.now(), run.run_id);
    }
    this.c.history?.record(ticket, { kind: 'outputs', ...f.row, course_version: courseVersion, leg_version: version, detail: { names: outputs.map((o) => o.name) } });
  }

  /** S-BTN-48: read attestations from the authenticated sync, never raw station markers.
   * Confirm exact holder evidence; recover only for an identified, abandoned run. */
  confirmOutputs(repo: string, attestations: PostedAttestation[]) {
    for (const a of attestations) {
      if (a.type !== 'std:git.output@1' || !a.ref || !a.value || typeof a.value !== 'object') continue;
      const value = a.value as Record<string, unknown>;
      if (typeof value.claim_nonce !== 'string' || typeof value.leg !== 'string') continue;
      let outputs: Output[];
      try { outputs = checkOutputs(value.outputs); } catch (e) {
        if (e instanceof BatonError) continue;
        throw e;
      }
      if (typeof value.run_id === 'string') this.recoverOutputs(repo, a.ticket, { nonce: value.claim_nonce, leg: value.leg, runId: value.run_id }, outputs);
      for (const o of outputs) {
        this.exec(`UPDATE leg_outputs SET confirmed = 1
          WHERE ticket_id = ? AND name = ? AND schema = ? AND uri IS ? AND digest IS ? AND value_json IS ? AND confirmed = 0
            AND EXISTS (SELECT 1 FROM claims c JOIN claim_legs l ON l.claim_id = c.id
              WHERE c.id = leg_outputs.claim_id AND c.ticket_id = leg_outputs.ticket_id AND c.nonce = ? AND l.leg = leg_outputs.leg AND COALESCE(l.contract_leg, l.leg) = ? AND l.evidence = ?
                AND leg_outputs.run = (SELECT COUNT(*) FROM claim_legs p JOIN claims k ON k.id = p.claim_id
                  WHERE k.ticket_id = c.ticket_id AND p.leg = l.leg AND (k.id < c.id OR (k.id = c.id AND p.seq <= l.seq))))`,
          `${repo}:${a.ticket}`, o.name, o.schema, o.uri ?? null, o.digest ?? null, Object.hasOwn(o, 'value') ? JSON.stringify(o.value) : null,
          value.claim_nonce, value.leg, a.ref);
      }
    }
  }

  private recoverOutputs(repo: string, local: string, evidence: { nonce: string; leg: string; runId: string }, outputs: Output[]) {
    const ticket = `${repo}:${local}`;
    const run = this.rows<{ claim_id: number; seq: number; leg: string; run_id: string; from_station: string; course_id: string; contract_leg: string | null }>(
      `SELECT l.claim_id, l.seq, l.leg, l.run_id, l.from_station, l.contract_leg, c.course_id FROM claim_legs l JOIN claims c ON c.id = l.claim_id
       JOIN tickets t ON t.id = c.ticket_id WHERE c.ticket_id = ? AND c.nonce = ? AND COALESCE(l.contract_leg, l.leg) = ? AND l.run_id = ?
       AND l.abandoned_at IS NOT NULL AND c.contract_course_json IS NOT NULL
       AND c.end_reason NOT IN ('released:cannot-finish:contract-input', 'released:cannot-finish:contract-output', 'released:unsupported')`,
      ticket, evidence.nonce, evidence.leg, evidence.runId)[0];
    if (!run || !outputs.length) return;
    const graph = this.stations.graph(repo, run.course_id);
    if (!graph) return;
    const ordinal = this.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM claim_legs p JOIN claims k ON k.id = p.claim_id
      WHERE k.ticket_id = ? AND p.leg = ? AND (k.id < ? OR (k.id = ? AND p.seq <= ?))`, ticket, run.leg, run.claim_id, run.claim_id, run.seq)[0].n;
    if (this.rows('SELECT 1 FROM leg_outputs WHERE ticket_id = ? AND leg = ? AND run = ? LIMIT 1', ticket, run.leg, ordinal).length) return;
    try {
      this.checkOutputValues(repo, outputs);
      this.recordOutputs(ticket, run.claim_id, run, this.contract(run.claim_id, graph).graph, outputs, ordinal);
      this.c.blocks.write([ticket], ['attestation']);
    } catch (e) {
      if (!(e instanceof BatonError)) throw e;
    }
  }

  /** One request's schema resolver (3-r3-1): each id read and parsed once, so the validator's
   *  done-once work — enum sets and `const` keys, keyed by the schema object — is done once, and
   *  the reads are bounded by the schemas a chain names, not by the value's size. */
  private resolver(repo: string): (id: string) => Schema | null {
    const seen = new Map<string, Schema | null>();
    return (id) => {
      if (!seen.has(id)) seen.set(id, this.c.schema(repo, id));
      return seen.get(id) ?? null;
    };
  }

  /** R-BTN-108: each inline value, against its schema and every base; a value whose schema chain
   *  does not bound it is given by pointer instead. */
  private checkOutputValues(repo: string, outputs: Output[], resolve = this.resolver(repo)) {
    // One budget for the request: up to 16 outputs share it (baton#69 round 2, 2-r2-0).
    const meter = { steps: PATTERN_STEPS_MAX };
    for (const o of outputs) {
      const unknownStd = o.schema.startsWith('std:') && !resolve(o.schema);
      const inline = Object.hasOwn(o, 'value');
      if (unknownStd || (inline && !resolve(o.schema))) {
        throw new BatonError('not-eligible', `entry: ${o.name}'s schema ${o.schema} is not posted or in the std: library`,
          { rule: 'entry', rule_code: 'output-invalid', ...(unknownStd ? { unsupported: o.schema } : {}) });
      }
      if (!inline) continue;
      const unbounded = unboundedAt(o.schema, resolve);
      if (unbounded) throw new BatonError('invalid-params', `outputs: ${o.name} is given inline, but its schema does not bound it (${unbounded}); give it by pointer`);
      const faults = validate(o.value, o.schema, resolve, meter);
      if (faults.length) {
        throw new BatonError('not-eligible', `entry: ${o.name} fails ${o.schema}: ${faults.slice(0, 3).map((f) => `${f.path || '/'} ${f.message}`).join('; ')}`, { rule: 'entry', rule_code: 'output-invalid' });
      }
    }
  }

  /**
   * R-BTN-71: the station an end rests at — the running leg's outcome it reached, or the leg's
   * `from` if it gave the leg up (the claim's current station); with no leg running, the claim's
   * station. Any other station is refused. With `reached` absent: a suspension names it; a `done`
   * that ran a leg of one outcome reached it; anything else rests where the claim is.
   */
  private restingAt(c: HeldClaim, e: End): { reached: string; finished: boolean } {
    const g = c.course_id ? this.stations.graph(repositoryOf(c.ticket_id), c.course_id) : null;
    if (e.end_reason === 'released:host-placement' || e.end_reason === 'released:host-setup' || e.end_reason === 'released:host-check' || e.end_reason === 'released:unsupported') {
      const canonical = (station: string) => (g ? resolveStation(g, station) : null) ?? station;
      const station = canonical(c.station);
      if (e.reached != null && canonical(e.reached) !== station) {
        throw new BatonError('invalid-params', `${e.end_reason}: the claim must rest where the leg started`);
      }
      return { reached: station, finished: false };
    }
    const run = this.runningLeg(c.id);
    // R-BTN-64 / S-BTN-37: a close can race a sync that removes the running leg or its
    // station. Refuse the loop as off-graph so the runner can release without claiming a finish.
    if (e.finished_self_loop && run && (!g || !resolveStation(g, c.station) || !resolveLeg(g, run.leg))) {
      throw new BatonError('not-eligible', 'off-graph: the running leg or its station is no longer in force', { rule: 1, rule_code: 'off-graph' });
    }
    // A course no longer in force: nothing to check against; a named outcome finishes the leg.
    if (!g) {
      if (e.finished_self_loop) throw new BatonError('invalid-params', 'finished_self_loop: no course in force');
      return { reached: e.reached ?? c.station, finished: !!run && !!e.reached && e.reached !== c.station };
    }
    const station = resolveStation(g, c.station) ?? c.station;
    const leg = run ? resolveLeg(g, run.leg) : null;
    const outcomes = leg ? g.legs.get(leg)!.to : [];
    const allowed = new Set([station, ...outcomes]);
    let reached = station;
    if (e.reached) {
      // A station the course file dropped is still where the claim is: a release — the runner's
      // `course-changed` (R-BTN-64) — may name it (round 2, 2-A-1). A suspension or `done` may not:
      // no path under the new file could ever confirm it (round 3, 3-A-0).
      const r = resolveStation(g, e.reached) ?? (e.status === 'released' ? e.reached : null);
      if (!r || !allowed.has(r)) {
        throw new BatonError('not-eligible', `off-graph: the claim rests at ${[...allowed].join(' or ')}, not ${e.reached}`, { rule: 1, rule_code: 'off-graph' });
      }
      reached = r;
    } else if (e.end_reason === 'done' && outcomes.length === 1) {
      reached = outcomes[0];
    }
    // S-BTN-63 / S-BTN-37: a closed loop counts only in the current graph. If a sync
    // removed the outcome, the pinned loop can still suspend where it started, even if
    // the current leg now leaves a different station.
    if (e.finished_self_loop && (reached !== station || !outcomes.includes(reached))) {
      if (reached === station && run && leg && g.stations.has(station)) {
        const { graph: pinned } = this.contract(c.id, g);
        const oldLeg = pinned.legs.get(run.contract_leg ?? run.leg);
        if (oldLeg?.from.some((from) => resolveStation(g, from) === station && oldLeg.to.includes(from))) {
          return { reached, finished: false };
        }
      }
      throw new BatonError('invalid-params', 'finished_self_loop: the running leg must have its current station as an outcome');
    }
    return { reached, finished: outcomes.includes(reached) && (reached !== station || e.finished_self_loop) };
  }

  /** Ends an active claim (§6.5): the running leg finishes at its outcome or is given up at its
   *  `from` (R-BTN-71), open activities close `abandoned` (§6.9), the resume record is written
   *  for every end (R-BTN-24), and the end is logged. */
  private finish(claimId: number, ticketId: string, status: 'completed' | 'released' | 'reaped', reason: string, actor: string,
    opts: { ended_at_sha?: string | null; fence?: { incarnation: number; deadline?: number } | null; detail?: string | null; error?: End['error']; reached?: string | null; finished?: boolean; closesTicket?: boolean; evidence?: string | null; next?: string | null; localOrder?: { leg: string | null; by: string; ran_at: string } | null; ask?: { leg: string; def: Leg; runId: string } | null; postedNeeds?: boolean; reofferNow?: boolean } = {}) {
    const now = this.c.now();
    // R-BTN-372: a release still pending to an ending session claim now reaches no one.
    this.exec(`UPDATE messages SET status = 'expired' WHERE to_claim_id = ? AND status = 'pending'`, claimId);
    // R-BTN-372: a session claim has no runner, so none of its credential's faults or outcomes.
    const c = this.rows<{ station: string; runner_id: number | null; credential_id: string | null; course_id: string | null; fence_deadline: number | null }>(
      `SELECT c.station, c.runner_id, c.course_id, c.fence_deadline, r.credential_id FROM claims c LEFT JOIN runners r ON r.id = c.runner_id WHERE c.id = ?`, claimId)[0];
    // S-BTN-52: a leg-timeout reap starts its own fixed fence. Only a heartbeat-based
    // fence inherits the last authorized heartbeat deadline frozen by API-key policy.
    const fenceDeadline = opts.fence?.deadline ?? c.fence_deadline;
    const fence = fenceDeadline != null && fenceDeadline <= now ? null : opts.fence;
    const run = this.runningLeg(claimId);
    const reached = opts.reached ?? c.station;
    if (run && opts.finished) {
      this.exec('UPDATE claim_legs SET to_station = ?, finished_at = ?, evidence = ? WHERE claim_id = ? AND seq = ?', reached, now, opts.evidence ?? null, claimId, run.seq);
      if (c.credential_id != null) this.c.runnerFaults.outcome(c.credential_id);
      this.finishExhaustedRetry(ticketId, c.course_id, run.leg);
    } else if (run) {
      // A reap, a stale-board release or an end at the leg's `from`: the leg was given up.
      this.exec('UPDATE claim_legs SET abandoned_at = ?, evidence = ? WHERE claim_id = ? AND seq = ?', now, opts.evidence ?? null, claimId, run.seq);
    }
    if (run) {
      // B-234 (R-BTN-195): the run ended, finished or given up — its open `interact` closes.
      if (run.run_id != null) this.c.conditions.runEnded(claimId, run.run_id);
      // R-BTN-81: the run's end, with the position the holder reported (B-38 makes it provisional).
      const f = this.legFacts(claimId, run.leg, run.run_id);
      // B-257: a finished run's end detail and evidence ride its row, so the ticket's history
      // shows what a person confirms (a `delivered` answer's commit and its tests) beside it.
      const shown = opts.detail && (opts.finished || reason === 'released:host-setup' || reason === 'released:host-placement')
        ? { end_detail: opts.detail, ...(opts.finished && opts.evidence ? { evidence: opts.evidence } : {}) } : {};
      this.c.history.record(f.ticket, { kind: opts.finished ? 'leg-finished' : 'leg-abandoned', ...f.row, reached, next_leg: opts.next ?? null, detail: { end_reason: reason, ...shown } });
    } else if (status === 'completed' && opts.detail) {
      this.c.history.recordEndDetail(ticketId, claimId, opts.detail);
    }
    // R-BTN-62: only a later reading can confirm this end. R-BTN-90: the deadline dies with it.
    this.exec(`UPDATE claims SET status = ?, ended_at = ?, end_reason = ?, end_detail = ?, ended_at_sha = ?, fence_pending = ?, fence_incarnation = ?, fence_deadline = ?, end_observation = ?,
                 station = ?, leg = NULL, deadline_at = NULL, terminal_position = ?, confirmed_at = CASE WHEN ? THEN ? ELSE confirmed_at END WHERE id = ?`,
      status, now, reason, opts.detail ?? null, status === 'completed' ? opts.ended_at_sha ?? '' : null, fence ? 1 : 0, fence?.incarnation ?? null, fence ? fenceDeadline : null,
      opts.reofferNow ? null : this.handedOut(repositoryOf(ticketId)), reached, opts.closesTicket ? terminalPosition(this.c.store, ticketId, reached) : null, +!!opts.postedNeeds, now, claimId);
    this.settleDeadlineRelease(c.runner_id, ticketId, reason === 'released:leg-timeout' ? 'acknowledge' : 'end', now);
    this.exec(`UPDATE activities SET ended_at = ?, outcome = 'abandoned' WHERE claim_id = ? AND ended_at IS NULL`, now, claimId);
    // R-BTN-178: the claim's seats release at its end — except a fence-pending reap's, which a
    // reaped incarnation may still be driving (R-BTN-19): those go at `fence-cleared` or the
    // fence deadline (the alarm's lapse, or `fenced`).
    if (!fence) this.exec('DELETE FROM claim_seats WHERE claim_id = ?', claimId);
    this.event(status, actor, { end_reason: reason, reached, ...(opts.detail ? { detail: opts.detail } : {}), ...(opts.error ? { error: opts.error } : {}), ...(opts.ended_at_sha ? { ended_at_sha: opts.ended_at_sha } : {}), ...(fence ? { fence_pending: true } : {}), ...(opts.localOrder ? { local_order: opts.localOrder } : {}) }, ticketId, claimId);
    // R-BTN-73: every end dispatches a sync, which confirms a
    // completion (R-BTN-10) without waiting for an unrelated push and makes the ticket claimable.
    this.c.dispatchSync(ticketId);
    // §13 step 3: a legacy claim that ends takes its adoption request with it.
    this.exec('DELETE FROM adoptions WHERE claim_id = ?', claimId);
    this.writeResume(claimId, reason, now, opts.next ?? null);
    if (opts.ask) this.c.questions?.fromEnd(ticketId, opts.ask.leg, opts.ask.def, opts.ask.runId);
    // R-BTN-75 as amended by R3-1254 (B-26): an end is never an unblocking — the claim held the
    // ticket, so nothing clears here — but one that leaves the ticket blocked (a backoff
    // started, a decision posted while held) logs `blocked`, which wakes no one.
    this.c.blocks.held(ticketId, false);
    if (opts.ask || status === 'completed' || this.override(ticketId)?.hold_reason === 'parked') {
      // A routed question and a completion need no retry; an end cannot reopen a parked retry.
    } else if (reason === 'released:cannot-finish:contract-input') {
      this.hold(ticketId, 'non-retryable:contract-input', 'baton', { claim_id: claimId, detail: opts.detail ?? null });
      this.c.conditions.raiseCore('baton.contract', { ticket: ticketId, reason: 'non-retryable:contract-input' });
    } else {
      const retryable = !opts.finished && reason === 'released:cannot-finish:transient';
      const attributed = retryable && c.credential_id != null && this.c.runnerFaults.record({ claim: claimId, ticket: ticketId,
        credential: c.credential_id, repository: repositoryOf(ticketId), reason, errorType: opts.error?.type ?? null },
      (sample, burst) => this.undoBurstCharge(sample, burst));
      if (!attributed) this.applyRetryPolicy(claimId, ticketId, reason, now, run?.leg);
    }
    this.c.outsideWork?.pending(undefined, ticketId);
    this.c.noProgress?.ended(ticketId, claimId, reason, reached, opts.next ?? null);
    if (this.c.conditions.dependencyEnded(ticketId)) this.c.conditions.settleDependencies(repositoryOf(ticketId), ticketId);
  }

  // ── attempts, retries and holds (§6.10, §8; R3-1217) ────────────────────────────────────

  private refuseRunnerBackoff(runner: number | string) {
    const until = this.c.runnerFaults.until(runner);
    if (until != null) throw new BatonError('runner-backing-off', `this runner is backing off until ${new Date(until).toISOString()}`, { until });
  }

  private undoBurstCharge(sample: { claim_id: number; ticket_id: string }, burst: number) {
    const claim = sample.claim_id;
    const ended = this.rows<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM events WHERE claim_id = ? AND kind IN ('completed', 'released', 'reaped')`, claim)[0]?.seq ?? 0;
    // The ticket may have been renumbered since: its hold and decision are at its present id,
    // its claims and decisions at the id they were made under (R-BTN-147).
    const ticket = presentId(this.c.store, sample.ticket_id, ended);
    const lineage = lineageOf(this.c.store, ticket);
    const restored = this.rows(`UPDATE claims SET failed_attempt = 0 WHERE id = ? AND failed_attempt = 1 RETURNING id`, claim).length > 0;
    let lifted = false;
    const replay = restored ? replayRetry(this.c.store, lineage, (course) => this.stations.graph(repositoryOf(ticket), course)) : null;
    if (replay && ended > replay.since) {
      const { retryAfter, exhausted, exhaustedAt, unwarranted } = replay;
      if (!this.c.outsideWork?.refreshRetry(ticket)) {
        this.exec('UPDATE ticket_overrides SET retry_after = ? WHERE ticket_id = ?', retryAfter, ticket);
      }
      const position = this.rows<{ exhausted_retry_position: string | null }>('SELECT exhausted_retry_position FROM ticket_overrides WHERE ticket_id = ?', ticket)[0]?.exhausted_retry_position;
      const timed = position != null && JSON.parse(position).awaiting_alarm !== 1;
      // An answered decision keeps its hold: `park`, one ticket's or a batch's, closes it and
      // keeps the ticket parked; `retry` would have lifted the hold.
      const released = exhausted ? undefined : this.rows<{ ticket_id: string }>(`UPDATE ticket_overrides SET hold = 0, hold_reason = NULL, hold_since = NULL
        WHERE ticket_id = ? AND hold = 1 AND hold_reason = 'attempts-exhausted' AND EXISTS (
          SELECT 1 FROM conditions d WHERE d.ticket_id = ticket_overrides.ticket_id AND d.type = 'baton.retries' AND d.outcome = 'open')
        RETURNING ticket_id`, ticket)[0];
      if (released) {
        lifted = true;
      }
      if (timed && unwarranted && exhausted) {
        // What its timed retry answered was no exhaustion; the one that stands now has its own.
        this.exec('UPDATE ticket_overrides SET exhausted_retry_position = ? WHERE ticket_id = ?',
          JSON.stringify({ leg: JSON.parse(position!).leg, held_at: exhaustedAt ?? this.c.now(), awaiting_alarm: 1 }), ticket);
      } else if (timed ? unwarranted : released) {
        // Refunding the timed retry's failure reopens that same retry, not a new allowance; with
        // the exhaustion behind it refunded too, nothing is left to retry or to ask.
        this.exec('UPDATE ticket_overrides SET exhausted_retry_position = NULL WHERE ticket_id = ?', ticket);
        this.c.conditions.closeCore(repositoryOf(ticket), 'baton.retries', null, ticket);
      }
      this.c.outsideWork?.pending(undefined, ticket);
      this.c.blocks.held(ticket, false);
    }
    this.event('override', 'baton', { burst, attempt_restored: restored, hold_lifted: lifted }, ticket, claim);
  }

  /** The claims of an item, under each id it has had (R-BTN-147), whose end was logged since its
   *  newest standing hold-lift, newest end first: the count of failed attempts starts there
   *  (§6.10). Ordered by the log, never by time — a lift and an end can share a millisecond. */
  private endedSinceLift(item: string) {
    const lineage: Lineage = lineageOf(this.c.store, item);
    return this.rows<{ id: number; runner_id: number; end_reason: string; failed_attempt: number; course_id: string | null; last_leg: string | null }>(
      `SELECT id, runner_id, end_reason, failed_attempt, course_id, last_leg FROM (
         SELECT c.id, c.runner_id, c.end_reason, c.failed_attempt, c.course_id,
                COALESCE((SELECT l.leg FROM claim_legs l WHERE l.claim_id = c.id ORDER BY l.seq DESC LIMIT 1), c.offered_leg) AS last_leg,
                (SELECT max(e.seq) FROM events e WHERE e.claim_id = c.id AND e.kind IN ('completed', 'released', 'reaped')) AS end_seq,
                json_extract(s.value, '$.from') AS from_seq, json_extract(s.value, '$.to') AS to_seq
         FROM json_each(?) s CROSS JOIN claims c ON c.ticket_id = json_extract(s.value, '$.id') WHERE c.status != 'active')
       WHERE end_seq > ? AND end_seq > from_seq AND end_seq <= to_seq ORDER BY end_seq DESC`,
      JSON.stringify(lineage), retryHistory(this.c.store, lineage).since);
  }

  /** Counting is a query, not a counter: failed claims ended after the newest hold-lift. */
  failedAttempts(item: string): number[] {
    return this.endedSinceLift(item).filter((c) => c.failed_attempt === 1).map((c) => c.id).sort((a, b) => a - b);
  }

  /** R-BTN-24: the record the next claimant reads, from this claim's activities. */
  private writeResume(claimId: number, reason: string, now: number, next: string | null = null) {
    const acts = this.rows<ResumeActivity>('SELECT kind, seq, label, started_at, ended_at, outcome, detail_json FROM activities WHERE claim_id = ? ORDER BY started_at', claimId);
    const transcripts = this.rows<{ repo: string; path: string; role: string }>('SELECT repo, path, role FROM transcripts WHERE claim_id = ? ORDER BY id', claimId);
    const c = this.rows<{ end_detail: string | null; station: string }>('SELECT end_detail, station FROM claims WHERE id = ?', claimId)[0];
    // R-BTN-24: every end, a suspension included; with the legs the claim ran, where it rests and
    // the queued leg the holder named (`next`, R-BTN-83; round 1, 1-B-4).
    const record = { ...resumeRecord(reason, now, acts, transcripts), detail: c?.end_detail ?? null, reached: c?.station ?? null, next, legs: this.legsOf(claimId) };
    this.exec('UPDATE claims SET resume_json = ? WHERE id = ?', JSON.stringify(record), claimId);
  }

  /** §6.10, after a claim ends other than completed: mark the failed attempt, then back off, or
   *  hold — non-retryable at once, attempts-exhausted at the third. (`awaiting-review-capacity`
   *  is retired: a review with no capacity is simply not ready, §6.5.) */
  private applyRetryPolicy(claimId: number, item: string, reason: string, now: number, leg?: string) {
    const ended = this.endedSinceLift(item);
    const c = this.rows<{ runner_id: number; course_id: string | null; offered_leg: string | null }>('SELECT runner_id, course_id, offered_leg FROM claims WHERE id = ?', claimId)[0];
    leg ??= ended.find((e) => e.id === claimId)?.last_leg ?? c.offered_leg ?? undefined;
    const repo = repositoryOf(item);
    const reconcile = (course: string | null, name: string | null) => {
      const g = course && name ? this.stations.graph(repo, course) : null;
      const resolved = g && name ? resolveLeg(g, name) : null;
      return resolved && g?.legs.get(resolved)?.reconciles ? `${course}:${resolved}` : null;
    };
    const retryGroup = reconcile(c.course_id, leg ?? null);
    const previousFailures = ended.filter((e) => e.failed_attempt === 1 && reconcile(e.course_id, e.last_leg) === retryGroup);
    const leaseLostBefore = reason === 'released:lease-lost' &&
      previousFailures.some((e) => e.id !== claimId && e.runner_id === c.runner_id && e.end_reason === 'released:lease-lost');
    if (countsAsFailed(reason, leaseLostBefore)) {
      this.exec('UPDATE claims SET failed_attempt = 1 WHERE id = ?', claimId);
      const failed = [...previousFailures.map((e) => e.id), claimId].sort((a, b) => a - b);
      const cls = nonRetryableClass(reason);
      if (cls) {
        this.hold(item, `non-retryable:${cls}`, 'baton', { claim_id: claimId, attempts: failed });
        this.c.conditions.raiseCore('baton.retries', { ticket: item, reason: `non-retryable:${cls}` });
        return;
      }
      const policy = this.c.admin.retry(repo);
      const retryPolicy = this.exhaustedRetryMatches(item, c.course_id, leg)
        ? TIMED_RETRY : policy ?? DEFAULT_RETRY;
      const next = afterFailure(failed.length, retryPolicy, backoffSample(`claim:${claimId}`));
      if (leg && this.c.outsideWork?.restore(item, leg, !!next && 'hold' in next)) {
        if (next && 'hold' in next) this.event('attempts-exhausted', 'baton', { claim_id: claimId, attempts: failed, retry_policy: retryPolicy, reconcile: leg, course: c.course_id }, item, claimId);
        return;
      }
      if (next && 'hold' in next) {
        this.event('attempts-exhausted', 'baton', { claim_id: claimId, attempts: failed, retry_policy: retryPolicy }, item, claimId);
        // An independent hold may have arrived while the claim was still running.
        if (this.rows(`SELECT 1 FROM ticket_overrides WHERE ticket_id = ? AND hold = 1 AND hold_reason IS NOT 'attempts-exhausted'`, item).length) return;
        this.hold(item, next.hold, 'baton', { claim_id: claimId, attempts: failed });
        // Store the hold's clock and failed leg independently of the event log.
        const failedLeg = leg ?? legacyExhaustion(this.c.store, item)?.leg;
        if (failedLeg) {
          const g = c.course_id ? this.stations.graph(repo, c.course_id) : null;
          this.exec(`UPDATE ticket_overrides SET exhausted_retry_position = ?
            WHERE ticket_id = ? AND hold_reason = 'attempts-exhausted' AND exhausted_retry_position IS NULL`,
          JSON.stringify({ leg: (g && resolveLeg(g, failedLeg)) ?? failedLeg, held_at: now, awaiting_alarm: 1 }), item);
        }
        this.c.conditions.raiseCore('baton.retries', { ticket: item, reason: 'attempts-exhausted' });
        return;
      }
      if (next) {
        const until = this.c.now() + next.retryAfterMs;
        this.upsertOverride(item, 'baton', { retry_after: until });
        this.event('override', 'baton', { retry_after: until, claim_id: claimId, attempts: failed, retry_policy: retryPolicy }, item, claimId);
      }
      return;
    }
  }

  private upsertOverride(item: string, by: string, set: { hold?: 0 | 1; hold_reason?: string | null; retry_after?: number | null; expedite?: 0 | 1 }) {
    const now = this.c.now();
    this.exec(`INSERT INTO ticket_overrides (ticket_id, expedite, hold, hold_reason, retry_after, set_by, set_at, hold_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (ticket_id) DO UPDATE SET set_by = excluded.set_by, set_at = excluded.set_at,
                 hold_since = CASE WHEN ? = 0 THEN NULL
                   WHEN excluded.hold = 1 AND (ticket_overrides.hold = 0 OR ticket_overrides.hold_reason IS NOT excluded.hold_reason) THEN excluded.hold_since
                   WHEN ticket_overrides.hold = 1 THEN COALESCE(ticket_overrides.hold_since, ticket_overrides.set_at)
                   ELSE NULL END`,
      item, set.expedite ?? 0, set.hold ?? 0, set.hold_reason ?? null, set.retry_after ?? null, by, now, set.hold === 1 ? now : null, set.hold ?? null);
    for (const [k, v] of Object.entries(set)) this.exec(`UPDATE ticket_overrides SET ${k} = ? WHERE ticket_id = ?`, v, item);
  }

  /** §8: every hold, whoever sets it, is an `override` event and a `held` event with its reason. */
  private hold(item: string, reason: string, actor: string, detail: Record<string, unknown> = {}) {
    if (reason !== 'owner' && reason !== 'parked' && this.override(item)?.hold_reason === 'owner') return;
    this.upsertOverride(item, actor, { hold: 1, hold_reason: reason });
    this.event('override', actor, { hold: 1, hold_reason: reason }, item, (detail.claim_id as number) ?? null);
    this.event('held', actor, { hold_reason: reason, ...detail }, item, (detail.claim_id as number) ?? null);
  }

  /** B-134: with the owners' `scope_policy: hold`, a scope-exceeded finding parks its ticket
   *  until an owner lifts the hold the way any hold is lifted (§8). The reason is the finding's
   *  kind, so the dashboard names what held it; the actor is Baton, as every automatic hold's. */
  holdForScope(item: string, claimId: number) {
    this.hold(item, 'scope-exceeded', 'baton', { claim_id: claimId });
  }

  /** `POST /v1/ui/overrides/{item}` (§8, §11): `{expedite?, hold?}`. Lifting a hold clears its
   *  reason and any backoff, and resets the attempt count (§6.10). */
  setOverride(owner: string, item: string, o: ReturnType<typeof checkOverride>) {
    const actor = `owner:${owner}`;
    if (o.expedite !== undefined) {
      this.upsertOverride(item, actor, { expedite: o.expedite ? 1 : 0 });
      this.event('override', actor, { expedite: o.expedite ? 1 : 0 }, item);
    }
    if (o.hold === true) this.hold(item, 'owner', actor);
    if (o.hold === false) this.liftHold(item, actor);
    this.c.noProgress?.settle(item);
    return { ok: true };
  }

  /** B-110: what the sync reads of Baton's own record with its observation number, for the
   *  repository's live tickets (local ids): the owner's answers to the sync's posted decisions,
   *  and the legs claims finished with an evidence pointer, each with its claim's nonce — what a
   *  station function checks a marker in git against (a marker counts only as the evidence a
   *  claim's own advance recorded). Newest first, with current placement evidence kept beyond
   *  the bounded recent history. */
  syncRecord(repo: string) {
    const local = (id: string) => id.slice(id.indexOf(':') + 1);
    // S-BTN-243: unary + disqualifies the leg index for this question check.
    // Look up the run that produced the output even on a large course.
    const live = `t.repository_id = ? AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id)`;
    // A question on the current arrival is live state, not rolling history. Only the
    // last completed arrival can supply it; a superseded run cannot revive its question.
    const questions = this.rows<{ ticket_id: string; evidence: string; value_json: string }>(
      `SELECT t.id AS ticket_id, l.evidence, o.value_json FROM leg_outputs o
       JOIN claim_legs l ON l.run_id = o.run_id
       JOIN claims k ON k.id = l.claim_id AND k.ticket_id = o.ticket_id
       JOIN tickets t ON t.id = o.ticket_id
       JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE ${live} AND o.schema = ? AND o.name = 'review-question' AND o.value_json IS NOT NULL
         AND l.evidence IS NOT NULL AND l.to_station = s.station
         AND +l.leg = json_extract(s.path, '$[#-1].leg') AND l.id = (
         SELECT a.id FROM claims c JOIN claim_legs a ON a.claim_id = c.id
         WHERE c.ticket_id = t.id AND a.finished_at IS NOT NULL AND a.to_station != a.from_station
         ORDER BY c.id DESC, a.seq DESC LIMIT 1)`, repo, REVIEW_QUESTION_SCHEMA);
    // At fixed, the gate, review and any merge preflight leading into this series of fixes
    // are live placement evidence. Keep that suffix even if other tickets fill the journal.
    // S-BTN-243: collect these tickets' finished runs once, in ticket → claim → leg
    // order. Inlining nested lookups lets SQLite search the course_finishes index
    // across every ticket repeatedly for each candidate fix, review and test.
    // At reviewed the last non-gate step can be a no-push fix. Keep its
    // preparation, preceding approval and gates for as long as it is current.
    // Include reviewed retests only in the leg journal, not the decision window.
    const fixedWindow = `fixed_legs AS MATERIALIZED (
      SELECT t.id AS ticket_id, l.id, l.leg, l.to_station, l.from_station, s.station
      FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
      CROSS JOIN claims c ON c.ticket_id = t.id CROSS JOIN claim_legs l ON l.claim_id = c.id
      WHERE ${live} AND (s.station = 'fixed' OR (? = 1 AND s.station = 'reviewed' AND (
        SELECT json_extract(step.value, '$.leg') FROM json_each(s.path) step
        WHERE json_extract(step.value, '$.leg') != 'run-tests' ORDER BY step.key DESC LIMIT 1) = 'fix'))
        AND json_extract(s.path, '$[#-1].leg') IN ('fix', 'run-tests')
        AND l.finished_at IS NOT NULL AND l.evidence IS NOT NULL
    ), fixed AS (
      SELECT ticket_id AS id, MAX(id) AS fix_id FROM fixed_legs
      WHERE leg = 'fix' AND to_station = station AND (station = 'fixed' OR from_station = 'reviewed') GROUP BY ticket_id
    )`;
    const answers = this.rows<{ ticket_id: string; decision_id: string; answer: string; answered_at: number }>(
      `WITH ${fixedWindow}
       SELECT * FROM (
         SELECT a.ticket_id, a.decision_id, a.answer, a.answered_at FROM decision_answers a CROSS JOIN tickets t ON t.id = a.ticket_id
         WHERE ${live} ORDER BY a.answered_at DESC LIMIT ?)
       UNION SELECT a.ticket_id, a.decision_id, a.answer, a.answered_at FROM decision_answers a
       WHERE a.ticket_id IN (SELECT value FROM json_each(?))
       UNION SELECT a.ticket_id, a.decision_id, a.answer, a.answered_at FROM fixed f JOIN decision_answers a ON a.ticket_id = f.id
       JOIN ticket_stations s ON s.ticket_id = f.id
       WHERE a.decision_id IN (
         'fix-question-' || (SELECT COUNT(*) FROM json_each(s.path) WHERE json_extract(value, '$.leg') = 'fix'),
         'review-question-' || (SELECT COUNT(*) FROM json_each(s.path) WHERE json_extract(value, '$.leg') = 'review'))
       ORDER BY answered_at DESC`, repo, 0, repo, SYNC_RECORD_MAX, JSON.stringify(questions.map((q) => q.ticket_id)));
    // B-257: each with the station it reached, so a station function tells an implement run that
    // opened a PR from one that answered `delivered` by Baton's record, not by git.
    // S-BTN-385: a suspension at the current station can be live before the first sync sees it.
    // Check the newest evidence-bearing run before filtering, so an older wait cannot be revived.
    const legs = this.rows<{ ticket_id: string; leg: string; nonce: string; evidence: string; reached: string; from_station: string; finished_at: number; outputs: string }>(
      `WITH ${fixedWindow}, reviewed AS (
         SELECT f.id, COALESCE(MAX(l.id), f.fix_id) AS review_id
         FROM fixed f LEFT JOIN fixed_legs l ON l.ticket_id = f.id AND l.leg IN ('review', 'review-resolution') AND l.id < f.fix_id
         GROUP BY f.id, f.fix_id
       ), anchors AS (
         SELECT r.id, COALESCE(MAX(l.id), r.review_id) AS first_id
         FROM reviewed r LEFT JOIN fixed_legs l ON l.ticket_id = r.id AND l.leg = 'run-tests' AND l.id < r.review_id
         GROUP BY r.id, r.review_id
       ), recent AS (
         SELECT l.id FROM claim_legs l JOIN claims c ON c.id = l.claim_id JOIN tickets t ON t.id = c.ticket_id
         WHERE ${live} AND l.evidence IS NOT NULL AND l.finished_at IS NOT NULL
         ORDER BY l.finished_at DESC, l.claim_id DESC, l.seq DESC LIMIT ?
       ), suspended AS (
         SELECT l.id FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
         JOIN claim_legs l ON l.id = (
           SELECT a.id FROM claims c JOIN claim_legs a ON a.claim_id = c.id
           WHERE c.ticket_id = t.id AND a.evidence IS NOT NULL AND a.finished_at IS NOT NULL
           ORDER BY a.finished_at DESC, a.claim_id DESC, a.seq DESC LIMIT 1)
         JOIN claims k ON k.id = l.claim_id
         WHERE ${live} AND l.from_station = s.station AND l.to_station = s.station
           AND k.end_reason = 'suspended:' || s.station
       ), retained AS (
         SELECT l.id FROM anchors a JOIN fixed_legs l ON l.ticket_id = a.id
         WHERE l.id >= a.first_id AND l.leg IN ('run-tests', 'review', 'review-resolution', 'merge', 'fix')
       )
       SELECT c.ticket_id, l.leg, c.nonce, l.evidence, l.to_station AS reached, l.from_station, l.finished_at,
          (SELECT json_group_array(json_object('name', o.name, 'schema', o.schema, 'value', json(o.value_json)))
           FROM leg_outputs o WHERE o.run_id = l.run_id AND o.value_json IS NOT NULL AND o.ticket_id = c.ticket_id) AS outputs
       FROM (SELECT id FROM recent UNION SELECT id FROM suspended UNION SELECT id FROM retained) picked
       JOIN claim_legs l ON l.id = picked.id JOIN claims c ON c.id = l.claim_id
       ORDER BY l.finished_at DESC, l.claim_id DESC, l.seq DESC`, repo, 1, repo, SYNC_RECORD_MAX, repo);
    // R-BTN-10 (§4.3): every unconfirmed end that named evidence, with what it named — what the
    // sync attests `std:git.evidence@1` for. Oldest first, as many as one post's attestations may carry.
    // Read through the holding index (its predicate restated), never a scan of the tickets: an
    // observation is on every sync's path (S-BTN-243).
    const unconfirmed = this.rows<{ ticket_id: string; id: number; ended_at_sha: string }>(
      `SELECT c.ticket_id, c.id, c.ended_at_sha FROM claims c INDEXED BY claims_holding
       WHERE (c.status = 'active' OR (c.status = 'completed' AND c.confirmed_at IS NULL) OR (c.status = 'reaped' AND c.fence_pending = 1))
         AND c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';'
         AND c.status = 'completed' AND c.confirmed_at IS NULL AND COALESCE(c.ended_at_sha, '') != ''
       ORDER BY c.ended_at, c.id LIMIT ${EVIDENCE_LIST_MAX}`, repo, repo);
    return {
      ...(questions.length ? { station_questions: questions.map((q) => ({ ticket: local(q.ticket_id), evidence: q.evidence, value: JSON.parse(q.value_json) as ReviewQuestion })) } : {}),
      answers: answers.map((a) => ({ ticket: local(a.ticket_id), decision: a.decision_id, answer: a.answer, answered_at: a.answered_at })),
      legs: legs.map((l) => ({ ticket: local(l.ticket_id), leg: l.leg, claim_nonce: l.nonce, evidence: l.evidence, reached: l.reached, from: l.from_station, finished_at: l.finished_at, ...(l.outputs !== '[]' ? { outputs: JSON.parse(l.outputs) as Output[] } : {}) })),
      unconfirmed: unconfirmed.map((u) => ({ ticket: local(u.ticket_id), claim: u.id, evidence: u.ended_at_sha })),
    };
  }

  /** B-110: the runs an owner's answers have granted each leg of this ticket beyond its
   *  `max_runs` (§6.8), one key per leg. */
  private grants(item: string): Record<string, number> {
    const row = this.rows<{ runs_json: string | null }>('SELECT runs_json FROM ticket_overrides WHERE ticket_id = ?', item)[0];
    if (row?.runs_json == null) return {};
    try {
      const v = JSON.parse(row.runs_json) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isInteger(e[1]) && e[1] > 0));
    } catch {
      return {};
    }
  }

  /** B-110: the runs an owner has granted a leg of this ticket beyond its `max_runs` (§6.8). */
  grantedRuns(item: string, leg: string): number {
    return this.grants(item)[leg] ?? 0;
  }

  /** R-BTN-63 (S-BTN-389): the option starts a fresh allowance, without renumbering outputs. */
  restartRuns(ticket: string, leg: string): void {
    this.exec(`INSERT INTO run_restarts (ticket_id, leg, history_id, cause, at, path_len)
      SELECT ticket_id, ?, COALESCE((SELECT MAX(id) FROM ticket_history WHERE ticket_id = ?), 0), 'grant', ?, path_len
      FROM ticket_stations WHERE ticket_id = ?
      ON CONFLICT (ticket_id, leg) DO UPDATE SET history_id = excluded.history_id, cause = excluded.cause,
        at = excluded.at, path_len = excluded.path_len`, leg, ticket, this.c.now(), ticket);
    const grants = this.grants(ticket);
    if (Object.hasOwn(grants, leg)) {
      delete grants[leg];
      this.exec('UPDATE ticket_overrides SET runs_json = ? WHERE ticket_id = ?', JSON.stringify(grants), ticket);
    }
  }

  /** B-110 (§6.8): an answer's grant — `runs` more of `leg` for this ticket, beside every other
   *  leg's grant (each leg its own key: granting one never resets another). */
  grantRuns(item: string, actor: string, leg: string, runs: number): void {
    const ticket = this.item(item);
    const graph = ticket?.course ? this.stations.graph(repositoryOf(item), ticket.course) : null;
    const max = graph?.legs.get(leg)?.maxRuns;
    const used = graph && max != null ? countedRuns(this.c.store, graph, item, leg, ticket?.station?.path ?? []) : 0;
    // A corrected or imported history may already exceed the limit. The answer still buys
    // one new run without discarding any of that history.
    const grants = this.grants(item);
    const all = { ...grants, [leg]: Math.max(grants[leg] ?? 0, used - (max ?? 0)) + runs };
    this.upsertOverride(item, actor, {});
    this.exec('UPDATE ticket_overrides SET runs_json = ? WHERE ticket_id = ?', JSON.stringify(all), item);
    this.event('override', actor, { runs: { [leg]: all[leg] } }, item);
  }

  /** §8, §6.10: a hold lifted, its reason and backoff cleared and the attempt count reset; any
   *  owner act that clears the hold under `baton.retries` closes it, so no condition outlives its
   *  hold (R-BTN-78). */
  private liftHold(item: string, actor: string) {
    this.upsertOverride(item, actor, { hold: 0, hold_reason: null, retry_after: null });
    this.exec('UPDATE ticket_overrides SET exhausted_retry_position = NULL WHERE ticket_id = ? AND exhausted_retry_position IS NOT NULL', item);
    this.event('override', actor, { hold: 0 }, item);
    this.c.conditions.closeCore(repositoryOf(item), 'baton.retries', null, item);
    this.c.outsideWork?.pending(undefined, item);
    this.c.conditions.closeCore(repositoryOf(item), 'baton.contract', null, item);
  }

  /** R-BTN-12: settle holds against the accepted, materialized position, never against a
   *  claimed position or a refused snapshot. No continuation is started by this lift. */
  settleClosedHolds(repo: string, p: BoardPayload, terminalArrivals?: ReadonlyMap<string, string>) {
    const closed = new Set((p.closed ?? []).map((t) => t.id));
    for (const t of p.state?.items ?? []) {
      if (t.status === 'done' || t.status === 'withdrawn' || t.status === 'superseded') closed.add(t.id);
    }
    for (const t of this.rows<{ id: string; course: string | null; station: string | null; hold: number; hold_reason: string | null }>(
      `SELECT o.ticket_id AS id, t.course_id AS course, s.station, o.hold, o.hold_reason
       FROM ticket_overrides o LEFT JOIN tickets t ON t.id = o.ticket_id
       LEFT JOIN ticket_stations s ON s.ticket_id = o.ticket_id
       WHERE o.ticket_id >= ? || ':' AND o.ticket_id < ? || ';'
       AND ((o.hold = 1 AND o.hold_reason IS NOT 'owner') OR o.exhausted_retry_position IS NOT NULL)`, repo, repo)) {
      const local = t.id.slice(repo.length + 1);
      const posted = terminalArrivals?.get(t.id) ?? p.stations?.[local]?.station;
      const g = posted && t.course ? this.stations.graph(repo, t.course) : null;
      const end = g && posted && t.station && g.ends.has(t.station) && resolveStation(g, posted) === t.station;
      if (!closed.has(local) && !end) continue;
      if (t.hold && t.hold_reason !== 'owner') {
        this.upsertOverride(t.id, 'sync', { hold: 0, hold_reason: null, retry_after: null });
        this.event('override', 'sync', { hold: 0, reason: 'snapshot-closed', sha: p.sha, observation: p.observation }, t.id);
      }
      for (const type of ['baton.retries', 'baton.contract', 'baton.stalled']) this.c.conditions.closeCore(repo, type, null, t.id);
      this.c.blocks.closeDecisions(t.id);
      this.exec('UPDATE ticket_overrides SET exhausted_retry_position = NULL WHERE ticket_id = ? AND exhausted_retry_position IS NOT NULL', t.id);
    }
  }

  /** Same ticket at a new source id: reissue the question and preserve the original hold time.
   *  The override moves, but the claims from before the renumbering stay under the old id. */
  carryRetryDecision(from: string, to: string) {
    const conditions = this.rows<{ type: 'baton.retries' | 'baton.contract'; raised_at: number; reason: string | null }>(
      `SELECT type, raised_at, json_extract(detail_json, '$.reason') AS reason FROM conditions
       WHERE ticket_id = ? AND type IN ('baton.retries','baton.contract') AND outcome = 'open'`, from);
    for (const { type, raised_at, reason } of conditions) {
      this.c.conditions.closeCore(repositoryOf(from), type, null, from);
      this.c.conditions.raiseCore(type, { ticket: to, at: raised_at, reason: reason ?? undefined });
    }
    if (!conditions.some((c) => c.type === 'baton.retries')) return;
    if (this.rows(`SELECT 1 FROM ticket_overrides WHERE ticket_id = ? AND hold = 1
      AND hold_reason = 'attempts-exhausted' AND exhausted_retry_position IS NULL`, to).length) {
      const held = legacyExhaustion(this.c.store, from);
      if (held) {
        const course = this.rows<{ course_id: string }>('SELECT course_id FROM tickets WHERE id = ?', from)[0]?.course_id;
        const g = course ? this.stations.graph(repositoryOf(from), course) : null;
        // Store the current name so the next rename can carry the marker even if it drops the old alias.
        const leg = g && held.leg ? resolveLeg(g, held.leg) ?? held.leg : held.leg;
        this.exec('UPDATE ticket_overrides SET exhausted_retry_position = ? WHERE ticket_id = ?',
          JSON.stringify({ ...held, leg, awaiting_alarm: 1 }), to);
      }
    }
  }

  private timedRetryCandidates(now: number, ticket?: string) {
    return this.rows<{ id: string; course: string; repository: string; station: string; leg: string;
      failed_leg: string | null; held_at: number | null; exhausted_retry_s: number }>(
      `SELECT t.id, t.course_id AS course, t.repository_id AS repository, s.station, s.next_leg AS leg,
        json_extract(o.exhausted_retry_position, '$.leg') AS failed_leg,
        json_extract(o.exhausted_retry_position, '$.held_at') AS held_at, r.exhausted_retry_s
       FROM conditions d CROSS JOIN ticket_overrides o ON o.ticket_id = d.ticket_id
       JOIN tickets t ON t.id = o.ticket_id JOIN repositories r ON r.id = t.repository_id
       JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE d.type = 'baton.retries' AND d.outcome = 'open' AND o.hold = 1 AND o.hold_reason = 'attempts-exhausted'
         AND (o.exhausted_retry_position IS NULL OR json_extract(o.exhausted_retry_position, '$.awaiting_alarm') = 1)
         AND r.retired_at IS NULL ${ticket === undefined ? 'AND (held_at IS NULL OR held_at + 1000 * r.exhausted_retry_s <= ?)' : 'AND t.id = ?'} AND s.next_leg IS NOT NULL
         AND t.status NOT IN ('done', 'withdrawn', 'superseded')
         AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id)
         AND NOT EXISTS (SELECT 1 FROM claims a WHERE a.ticket_id = t.id AND a.status = 'active')`, ticket ?? now);
  }

  private timedRetryAt(t: ReturnType<Claims['timedRetryCandidates']>[number]) {
    const legacy = t.held_at == null ? legacyExhaustion(this.c.store, t.id) : undefined;
    const heldAt = t.held_at ?? legacy?.held_at;
    const failedLeg = t.failed_leg ?? legacy?.leg;
    if (heldAt == null || !failedLeg) return { state: 'unknown' } as const;
    const g = this.stations.graph(t.repository, t.course);
    if (!g || g.ends.has(t.station) || !leaves(g, t.leg, t.station) || resolveLeg(g, failedLeg) !== t.leg) return { state: 'position-changed' } as const;
    return { state: 'scheduled', at: heldAt + backoffMs(fixedBackoff(t.exhausted_retry_s), 1, 0.5), leg: t.leg, delay_s: t.exhausted_retry_s } as const;
  }

  /** Lift only an unanswered first exhaustion. The failed leg is still queued;
   *  normal gates (including any fence) continue to decide when it can run. */
  retryExhausted(now: number) {
    for (const t of this.timedRetryCandidates(now)) {
      const retry = this.timedRetryAt(t);
      if (retry.state !== 'scheduled' || retry.at > now) continue;
      this.upsertOverride(t.id, 'baton', { hold: 0, hold_reason: null, retry_after: null });
      this.exec('UPDATE ticket_overrides SET exhausted_retry_position = ? WHERE ticket_id = ?', JSON.stringify({ station: t.station, leg: t.leg }), t.id);
      this.event('override', 'baton', { hold: 0, reason: 'exhausted-retry', station: t.station, leg: t.leg }, t.id);
      this.c.blocks.write([t.id], ['decision']);
    }
  }

  private exhaustedRetryMatches(ticket: string, course: string | null, leg?: string) {
    const retryLeg = this.rows<{ leg: string | null }>(`SELECT json_extract(exhausted_retry_position, '$.leg') AS leg
      FROM ticket_overrides WHERE ticket_id = ? AND json_extract(exhausted_retry_position, '$.awaiting_alarm') IS NOT 1`, ticket)[0]?.leg;
    if (!retryLeg || !leg || retryLeg === leg) return !!retryLeg;
    const g = course ? this.stations.graph(repositoryOf(ticket), course) : null;
    const resolved = g ? resolveLeg(g, retryLeg) : null;
    return g != null && resolved != null && resolved === resolveLeg(g, leg);
  }

  private finishExhaustedRetry(ticket: string, course: string | null, leg: string) {
    if (!this.exhaustedRetryMatches(ticket, course, leg)) return;
    this.clearAutomaticRetry(ticket);
  }

  /** Clear the timed retry after success or a deferred fact actually reaches an end.
   *  The fact's own arrival record identifies the evidence, not the current snapshot. */
  clearAutomaticRetry(ticket: string) {
    const cleared = this.rows(`UPDATE ticket_overrides SET exhausted_retry_position = NULL
      WHERE ticket_id = ? AND hold = 0 AND exhausted_retry_position IS NOT NULL
        AND json_extract(exhausted_retry_position, '$.awaiting_alarm') IS NOT 1 RETURNING ticket_id`, ticket);
    if (cleared.length) this.c.conditions.closeCore(repositoryOf(ticket), 'baton.retries', null, ticket);
  }

  retryDecisions(repo: string, station: string | null = null, since: number | null = null) {
    return this.rows<{ ticket_id: string; station: string | null; opened_at: number; condition_id: number }>(
      `SELECT d.ticket_id, s.station, d.raised_at AS opened_at, d.id AS condition_id
       FROM conditions d LEFT JOIN ticket_stations s ON s.ticket_id = d.ticket_id
       WHERE d.repository_id = ? AND d.type = 'baton.retries' AND d.outcome = 'open'
         AND (? IS NULL OR s.station = ?) AND (? IS NULL OR d.raised_at >= ?)
       ORDER BY d.ticket_id`, repo, station, station, since, since);
  }

  resolveRetryDecisions(actor: string, repo: string, body: unknown, session: boolean) {
    const a = checkRetryDecisions(body);
    if (session && !a.dry_run && !a.confirm) throw new BatonError('confirm-required', 'confirm the batch before answering');
    let tickets = this.retryDecisions(repo, a.station, a.since);
    if (a.selection) {
      // S-BTN-289. Recheck every target inside the same transaction as the restarts.
      const { course, leg, notice, reason, tickets: selected } = a.selection;
      const members = new Set(this.rows<{ ticket_id: string }>(
        `SELECT m.ticket_id FROM leg_queue_members m
         JOIN ticket_overrides o ON o.ticket_id = m.ticket_id AND o.hold = 1 AND o.hold_reason = ?
         JOIN conditions n ON n.repository_id = m.repository_id AND n.id = ? AND n.type = 'baton.queue-over'
           AND n.ref = ? AND n.reraised = ? AND n.outcome = 'open'
         WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ?`,
        reason, notice, `${course}:${leg}`, a.selection.reraised, repo, course, leg).map(t => t.ticket_id));
      const wanted = new Map(selected.map(t => [t.ticket_id, t.condition_id]));
      tickets = tickets.filter(t => members.has(t.ticket_id) && wanted.get(t.ticket_id) === t.condition_id);
      if (tickets.length !== selected.length) {
        const missing = selected.filter(s => !tickets.some(t => t.ticket_id === s.ticket_id));
        throw new BatonError('conflict', `Nothing changed. Queue, hold or decision changed for ${missing.map(t => t.ticket_id).join(', ')}. Review the current selection.`);
      }
    }
    if (!a.dry_run) {
      // Correlate resolved history rows even if the condition reopens or
      // tickets move immediately. A wall clock alone does not identify a batch.
      const batch = this.rows<{ id: number }>('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM ticket_history')[0].id;
      for (const { ticket_id, condition_id } of tickets) this.resolveCondition(actor, ticket_id, { restart: a.answer, condition_id }, batch);
      this.event('admin', actor, { act: 'resolve-all', restart: a.answer, station: a.station, since: a.since, count: tickets.length }, null, null, repo);
    }
    return { ok: true, dry_run: a.dry_run, answer: a.answer, tickets: tickets.map(({ ticket_id, station, opened_at }) => ({ ticket_id, station, opened_at })) };
  }

  /** Internal read; BatonCore supplies the transaction and its captured clock. */
  previewHold(id: string, input: { condition_id: number; restart: 'retry' | 'unhold' }, scope: HoldPreviewScope) {
    const repo = repositoryOf(id);
    if (!scope.read.includes(repo)) throw new BatonError('not-found', 'ticket not found');
    if (!scope.answer.includes(repo)) throw new BatonError('forbidden', 'the reader cannot answer this ticket');
    const item = this.item(id);
    if (!item?.station) throw new BatonError('not-found', 'ticket has no live position');
    const choice = this.c.conditions.restartChoice(id, input.condition_id, input.restart);
    if (!(input.restart === 'retry' && (choice.type === 'baton.retries' || choice.type === 'baton.contract'))
      && !(input.restart === 'unhold' && choice.type === DEPENDENTS_ON_HOLD)) {
      throw new BatonError('invalid-params', 'answer does not lift a hold');
    }
    const now = this.c.now();
    const override = this.override(id);
    const lift = this.retryLiftsHold(id, choice.type);
    const pending = this.c.outsideWork?.projectPending(id, lift, now);
    if (!pending) throw new BatonError('not-found', 'ticket has no live position');
    const { nextSource, ...position } = pending;
    const condition = this.rows<{ raised_at: number }>('SELECT raised_at FROM conditions WHERE id = ?', choice.id)[0];
    const course = this.rows<{ version: number; course_json: string }>('SELECT version, course_json FROM courses WHERE repository_id = ? AND id = ?', repo, item.course)[0];
    const timerCandidate = this.timedRetryCandidates(now, id)[0];
    const spent = this.exhaustedRetryMatches(id, item.course);
    const timer = timerCandidate ? this.timedRetryAt(timerCandidate) : { state: spent ? 'spent' : 'ineligible' } as const;
    const frozen = this.frozenAt() != null;
    const { leg, changed } = position;
    const ready = leg == null ? null : changed ? 'ready' : this.rows<{ state: GateLeg['state'] }>(
      'SELECT state FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', id, leg)[0]?.state ?? null;
    const projectedItem = { ...item, station: { ...item.station, station: position.station, path: position.path, next_leg: leg } };
    const gates = this.c.blocks.previewGateBlocks(id, repo, item.course, leg);
    const graph = this.stations.graph(repo, item.course);
    const attestations = leg ? legAttestationBlocks(this.c.store, graph, id, leg, now, this.c.policies.current(repo)?.policy.attestations ?? {}) : [];
    // The lift clears both retry continuation forms. Reconciliation may create a new
    // continuation and move the ticket to another queue before ordinary intake is checked.
    const intake = lift && graph && position.station === graph.start && !graph.thresholds.size ? {
      closed: this.c.intake(repo, item.course, { ticket: id, leg }) === 'closed',
      continuation: reconcileIntakeContinuation(graph, position.station, leg, nextSource, position.displaced, position.evidence.length > 0),
    } : undefined;
    // The ordinary lift records hold: 0 before pending work. Retry replay in that work cannot see charges before the lift.
    const projection = { state: ready, hold: lift ? 0 : override?.hold ?? 0, retry_after: lift ? null : override?.retry_after ?? null,
      blocks: gates, attestationBlocks: attestations, intakeClosed: this.intakeClosed(projectedItem, intake) };
    const prerequisites = leg ? previewPrerequisites(this.c.store, id, leg, scope.read) : null;
    const barriers = new Set<string>();
    if (projection.hold) barriers.add('held');
    if (leg && ready !== 'ready') barriers.add('not-ready');
    if (gates.length || attestations.some(b => b.binds === 'gate')) barriers.add('blocked');
    if (projection.intakeClosed) barriers.add('intake');
    if (frozen) barriers.add('frozen');
    if (!this.cutOver(id)) barriers.add('not-cut-over');
    for (const { status } of this.rows<{ status: string }>(`SELECT DISTINCT status FROM claims WHERE ticket_id = ? AND
      (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1))`, id)) {
      barriers.add(status === 'active' ? 'claimed' : status === 'completed' ? 'unconfirmed-end' : 'fence-pending');
    }
    const def = leg ? graph?.legs.get(leg) : undefined;
    const limit = leg && graph && atRunLimit(graph, leg, countedRuns(this.c.store, graph, id, leg, position.path), this.grantedRuns(id, leg));
    if (limit) barriers.add('max-runs');
    if (def?.person || def?.arrives) barriers.add('person-or-fact');
    const independent = this.rows<{ id: number; type: string }>(`SELECT id, type FROM conditions
      WHERE ticket_id = ? AND outcome = 'open' AND disposition = 'suspend' AND id != ?
      AND (? = 0 OR type NOT IN ('baton.retries', 'baton.contract')) ORDER BY id`, id, choice.id, Number(lift));
    if (independent.length) barriers.add('independent-condition');
    const runners = liveClaimRunners(this.c.store, now);
    let fits = false;
    let considered = false;
    if (leg && !frozen && this.cutOver(id)) for (const runner of runners) {
      const w = this.runner(runner.id);
      if (w.grants && !w.grants[repo]) continue;
      considered = true;
      if (this.c.runnerFaults.until(runner.id) != null) {
        barriers.add('runner-backing-off');
        continue;
      }
      const exclusion = this.offerExclusion(w, projectedItem, leg, projection);
      if (exclusion) barriers.add(exclusion.code);
      else fits = true;
    }
    if (leg && !considered && !frozen && this.cutOver(id)) barriers.add('no-runner');
    const needsVerdict = !position.terminal && (!leg || ready === 'waiting' || Boolean(def?.reconciles));
    const hold = holdOrigin(this.c.store, id, override?.hold_reason ?? null, Boolean(override?.hold), now);
    return {
      ticket_id: id, observed_at: now,
      hold, answer: { condition_id: choice.id, type: choice.type, raised_at: condition.raised_at, restart: input.restart, lifts_hold: lift },
      course: course ? { id: item.course, version: course.version, revision: sha256HexSync(course.course_json) } : null,
      current: { station: item.station.station, leg: item.station.next_leg, displaced: this.c.outsideWork?.displaced(id) ?? null },
      projected: { ...position, ready: ready === 'ready', offer: fits && !limit && Boolean(def) && !def?.person && !def?.arrives
        ? prerequisites?.unknown || independent.length ? 'unknown' : 'available' : 'unavailable', barriers: [...barriers].sort(), needs_verdict: needsVerdict },
      prerequisites,
      timer: { ...timer, due: timer.state === 'scheduled' && timer.at <= now && !frozen, frozen,
        action: timer.state === 'scheduled' ? 'exhausted-retry' : null,
        unguarded: timer.state === 'scheduled' || timer.state === 'unknown', restrains_alarm: false },
      coverage: { forge: 'unknown', outstanding_operations: 'unknown' },
    };
  }

  private retryLiftsHold(id: string, type: string) {
    const hold = this.override(id)?.hold_reason;
    return type === DEPENDENTS_ON_HOLD || (hold !== 'owner' && (type === 'baton.contract' || hold !== 'non-retryable:contract-input'));
  }

  /** S-BTN-131: execute the effects of the restart in the condition's close transaction. */
  resolveCondition(actor: string, ticket: string | null, input: { restart: string; condition_id?: number }, batch?: number) {
    return this.c.blocks.batch(() => {
      const { restart, condition_id } = input;
      const row = this.c.conditions.resolve(ticket, condition_id, restart, actor, batch);
      const id = row.ticket_id;
      if (row.missingNext) {
        if (restart === 'park') this.hold(id, 'parked', actor);
        else {
          const { graph, station } = row.missingNext;
          const leg = restart.slice('queue:'.length);
          if (!this.c.outsideWork?.queueAtArrival(id, graph, station, leg, { source: 'baton', reason: 'missing-next', actor })) {
            throw new BatonError('conflict', 'the ticket no longer needs a queued leg at this station');
          }
          holdPosition(this.c.store, id, { station, leg, kind: 'owner' }, this.c.now());
          const def = graph.legs.get(leg)!;
          if (def.person) this.c.questions?.fromRun(id, leg, def, null, true);
        }
      } else if (row.type === NO_PROGRESS || row.type === DEPENDENCY) {
        if (restart === 'park') this.hold(id, 'parked', actor);
        if (row.type === NO_PROGRESS && restart === 'grant') {
          const { leg } = JSON.parse(row.detail_json ?? '{}') as { leg: string };
          this.restartRuns(id, leg);
        }
        this.c.blocks.write([id], ['condition']);
      } else if (row.type === 'baton.retries' || row.type === 'baton.contract') {
        if (restart === 'retry') {
          if (this.retryLiftsHold(id, row.type)) this.liftHold(id, actor);
        } else if (!this.override(id)?.hold) this.hold(id, 'parked', actor);
      } else if (row.type === DEPENDENTS_ON_HOLD) {
        // R-BTN-163: `unhold` lifts the hold as R-BTN-12's does; `park` keeps it as `parked`.
        if (restart === 'unhold') this.liftHold(id, actor);
        else {
          this.upsertOverride(id, actor, { hold: 1, hold_reason: 'parked' });
          this.event('override', actor, { hold: 1, hold_reason: 'parked' }, id);
        }
      } else if (row.type === 'baton.stalled') {
        if (restart === 'retry') {
          this.exec(`UPDATE ticket_next_legs SET waiting_since = ? WHERE ticket_id = ? AND leg = (SELECT next_leg FROM ticket_stations WHERE ticket_id = ?)`,
            this.c.now(), id, id);
        } else this.hold(id, 'parked', actor);
      }
      this.c.noProgress?.settle(id);
      return { ok: true };
    });
  }

  /** Compatibility for decisions still posted by older sync clients. `role` is whose answer it is:
   *  an administrator's session takes only the options `sessionMayAnswer` admits. */
  resolveDecision(by: string, ticket: string, body: unknown, role: 'owner' | 'session' = 'owner') {
    const a = checkDecisionAnswer(body);
    const actor = `${role === 'owner' ? 'owner' : 'admin'}:${by}`;
    const d = this.c.blocks.postedDecision(ticket, a.decision);
    if (!d) throw new BatonError('not-found', `${ticket} has no open ${a.decision} decision`);
    const option = d.options.find((o) => o.id === a.answer);
    if (!option) throw new BatonError('invalid-params', `${a.decision} offers ${d.options.length ? d.options.map((o) => o.id).join(', ') : 'no options'}, not ${a.answer}`);
    if (role === 'session' && !sessionMayAnswer(option)) {
      throw new BatonError('forbidden', `${a.answer} neither grants runs nor holds the ticket: only an owner key answers it (R-BTN-57)`);
    }
    this.c.blocks.answerPosted(ticket, a.decision, a.answer, role === 'owner' ? by : actor, this.c.now(), option.label);
    if (option.grants) this.grantRuns(ticket, actor, option.grants.leg, option.grants.runs);
    if (option.hold) this.hold(ticket, option.hold, actor);
    this.c.noProgress?.settle(ticket);
    this.event('admin', actor, { act: 'resolve', decision: a.decision, answer: a.answer, ...(option.grants ? { grants: option.grants } : {}) }, ticket);
    return { ok: true };
  }

  /** Whether a stale-board release still reads as the runner's own git-first completion: git
   *  shows the item ended (done, superseded, deferred, deprioritized, archived or gone — not a
   *  withdrawal) and nobody has claimed it since. */
  private gitEnded(item: string, claimId: number) {
    if (this.rows('SELECT 1 FROM claims WHERE ticket_id = ? AND id > ?', item, claimId).length) return false;
    const it = this.rows<{ status: string }>('SELECT status FROM tickets WHERE id = ?', item)[0];
    const closed = this.rows<{ closed_as: string }>('SELECT closed_as FROM closed_tickets WHERE ticket_id = ?', item)[0]?.closed_as;
    // A normative post says how it closed: only a `done` closure is the holder's own completion.
    return closed ? closed === 'done' : !it || GIT_ENDS.has(it.status);
  }

  // ── session claims (R-BTN-372, B-328) ───────────────────────────────────────────────────

  /**
   * `POST /v1/session/claims` (R-BTN-372): a person claims a named ticket from their own session,
   * with their own key. The admission — an owner's key of the ticket's arena — is the route's,
   * in place of rule 7; here the claim passes §6.6's gates as a session's (`gate` with the
   * person), at most 2 at once, and is recorded with no runner. A retried `request_id` answers
   * the same claim. Its answer is the claim answer with the brief and the lease.
   */
  sessionClaim(person: string, body: unknown) {
    const b = checkSessionClaim(body);
    this.refuseUnregisteredTicket(b.ticket_id);
    // R-BTN-88 (§4.8): a frozen Baton refuses new claims, a person's as a runner's.
    if (this.frozenAt() != null) throw new BatonError('frozen', 'this Baton is frozen for a move: new claims are refused until it is unfrozen or sealed (R-BTN-88)');
    if (!this.cutOver(b.ticket_id)) throw new BatonError('not-cut-over', `${repositoryOf(b.ticket_id)}'s claims go through git until its cutover (R-BTN-28)`);
    const prior = this.rows<{ id: number; person: string | null }>('SELECT id, person FROM claims WHERE request_id = ?', b.request_id)[0];
    if (prior) {
      // A lost response retried: the same claim, never a second (G-BTN-2).
      if (prior.person !== person) throw new BatonError('invalid-params', 'request_id: already used by another holder');
      return this.sessionAnswer(prior.id);
    }
    const held = this.rows<{ n: number }>(`SELECT count(*) AS n FROM claims WHERE person = ? AND status = 'active'`, person)[0].n;
    if (held >= SESSION_CLAIMS_MAX) {
      throw new BatonError('not-eligible', `you hold ${held} session claims, the most a person may at once (R-BTN-372)`, { rule: 'max-claims', rule_code: 'max-claims', held, max_claims: SESSION_CLAIMS_MAX });
    }
    // §12.8 (R-BTN-189): rule `floor` binds a person's claim as a runner's.
    this.refuseStopped(b.ticket_id);
    const repo = repositoryOf(b.ticket_id);
    this.refuseDibber(repo);
    if (this.unsignedControlBlocked().has(repo)) {
      throw new BatonError('not-eligible', `${b.ticket_id}: ${repo} requires owner-signed control and a control input has no owner-signed version yet (B-127)`, { rule: 'unsigned-control' });
    }
    const item = this.item(b.ticket_id);
    if (!item || !item.station?.next_leg) throw new BatonError('not-eligible', `${b.ticket_id} has no leg to claim`, { rule: 1, rule_code: GATE_CODES[1] });
    const leg = b.leg ?? item.station.next_leg;
    if (leg !== item.station.next_leg) throw new BatonError('not-eligible', `${b.ticket_id}: ${leg} is not queued`, { rule: 'not-queued' });
    const v = this.gate({ person }, item, leg, 'claim');
    if (!v.ok) throw this.refusal(b.ticket_id, v, 'claim');
    const st = item.station;
    const now = this.c.now();
    let id: number;
    try {
      const readySince = this.rows<{ ready_since: number | null }>(`SELECT ready_since FROM ticket_next_legs WHERE ticket_id = ? AND leg = ? AND state = 'ready'`, item.id, leg)[0]?.ready_since ?? null;
      const head = this.rows<{ sha: string | null; last_handed_out: number }>('SELECT sha, last_handed_out FROM board_head WHERE repository_id = ?', item.repository)[0];
      id = this.exec<{ id: number }>(`INSERT INTO claims (ticket_id, runner_id, person, lease_timeout_ms, renewed_at, request_id, nonce, snapshot_sha, claimed_at, status,
                   claim_observation, station, course_id, start_path, offered_leg, offered_ready_since)
                 VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?) RETURNING id`,
        item.id, person, b.lease_timeout_ms, now, b.request_id, randomHex(3), head?.sha ?? '', now, head?.last_handed_out ?? 0,
        st.station, item.course, JSON.stringify(st.path), leg, readySince).one().id;
    } catch (e) {
      // Rule 3: the partial unique index refuses a second holder of the ticket.
      if (isUniqueViolation(e)) throw new BatonError('not-eligible', `${item.id} is already held`, { rule: 3, rule_code: GATE_CODES[3] });
      throw e;
    }
    this.exec('UPDATE ticket_stations SET admitted = 1 WHERE ticket_id = ? AND admitted = 0', item.id);
    this.exec(`UPDATE claims SET slot_leg = offered_leg, (contract_course_json, contract_course_version) =
      (SELECT course_json, version FROM courses WHERE repository_id = ? AND id = ?),
      course_source_json = (SELECT j.value FROM board_snapshots s, json_each(s.course_sources_json) j
        WHERE s.repository_id = ? AND s.sha = claims.snapshot_sha AND j.key = ?) WHERE id = ?`,
    item.repository, item.course, item.repository, item.course, id);
    if (this.stations.graph(item.repository, item.course)?.legs.get(leg)?.reconciles) this.c.outsideWork?.capture(item.id, id);
    this.event('claimed', holderActor({ person }), { request_id: b.request_id, station: st.station, leg, session: true }, item.id, id);
    this.c.blocks.held(item.id, true);
    this.c.dispatchSync(item.id); // R-BTN-73: after every claim
    return this.sessionAnswer(id);
  }

  /** The claim answer of a session claim (R-BTN-372): the claim answer, its lease, and the brief —
   *  the ticket's path and title, the leg, the hand-off, the names and schemas of the outputs the
   *  leg returns, the branch pattern the ticket's branch matches (R-BTN-25), its scope (§12.9) and
   *  the claim's snapshot. Baton reads no file for it: the client reads the leg's instructions
   *  from git at the snapshot, as a runner does (R-BTN-143). */
  private sessionAnswer(id: number) {
    const answer = this.claimResponse(id);
    const c = this.rows<{ ticket_id: string; course_id: string | null; offered_leg: string | null; leg: string | null; lease_timeout_ms: number }>(
      'SELECT ticket_id, course_id, offered_leg, leg, lease_timeout_ms FROM claims WHERE id = ?', id)[0];
    const repo = repositoryOf(c.ticket_id);
    const leg = c.leg ?? c.offered_leg;
    const def = c.course_id && leg ? this.stations.graph(repo, c.course_id)?.legs.get(leg) : undefined;
    const t = this.rows<{ title: string | null; local_id: string }>('SELECT title, local_id FROM tickets WHERE id = ?', c.ticket_id)[0];
    const pattern = (c.course_id ? this.rows<{ branch_pattern: string | null }>('SELECT branch_pattern FROM courses WHERE repository_id = ? AND id = ?', repo, c.course_id)[0]?.branch_pattern : null) ?? DEFAULT_BRANCH_PATTERN;
    return {
      ...answer, ...this.sessionState(id),
      brief: {
        ticket_id: c.ticket_id, title: t?.title ?? null, path: answer.path ?? null, course_id: c.course_id, leg,
        handoff_url: answer.handoff_url ?? null,
        outputs: Object.entries(def?.outputs ?? {}).map(([name, o]) => ({ name, schema: (o as { schema?: string }).schema ?? null })),
        branch_pattern: pattern.replace(/\{ticket\}|\{repository\}/g, (m) => (m === '{ticket}' ? t?.local_id ?? '' : repo)),
        scope: answer.scope, snapshot_sha: answer.snapshot_sha,
      },
    };
  }

  /** A session claim's state, as every answer on it carries it (R-BTN-372). */
  sessionState(id: number, messages: { id: number; kind: string; payload: unknown }[] = []) {
    const c = this.rows<{ id: number; ticket_id: string; status: string; end_reason: string | null; station: string; leg: string | null; deadline_at: number | null; lease_timeout_ms: number; lease_end: number | null }>(
      `SELECT c.id, c.ticket_id, c.status, c.end_reason, c.station, c.leg, c.deadline_at, c.lease_timeout_ms,
              CASE WHEN c.status = 'active' THEN ${SESSION_LEASE_END} END AS lease_end FROM claims c WHERE c.id = ?`, id)[0];
    return { claim_id: c.id, ticket_id: c.ticket_id, status: c.status, end_reason: c.end_reason, station: c.station, leg: c.leg,
      deadline_at: c.deadline_at, lease_timeout_s: c.lease_timeout_ms / 1000, lease_ends_at: c.lease_end, messages };
  }

  /** A session claim of `person`, for every call on it (R-BTN-372): another holder's claim, or a
   *  runner's, is `not-holder`. */
  private sessionHeld(person: string, claimId: number) {
    const c = this.rows<{ id: number; ticket_id: string; status: string; person: string | null }>('SELECT id, ticket_id, status, person FROM claims WHERE id = ?', claimId)[0];
    if (!c || c.person !== person) throw new BatonError('not-holder', 'you do not hold that claim');
    return c;
  }

  /**
   * Every call on a session claim (R-BTN-372) renews its lease and delivers its pending messages:
   * a release or a stop — addressed to the claim — ends it `released:requested` in this
   * transaction, the work staying on the branch. Answers the claim's state and the messages
   * delivered. `claim.renew` is this alone (`POST /v1/session/claims/{claim}/renew`).
   */
  sessionRenew(person: string, claimId: number) {
    const c = this.sessionHeld(person, claimId);
    if (c.status !== 'active') return this.sessionState(claimId);
    const now = this.c.now();
    this.exec('UPDATE claims SET renewed_at = ? WHERE id = ?', now, claimId);
    const pending = this.rows<{ id: number; kind: string; payload_json: string | null; from_principal: string | null }>(
      `SELECT id, kind, payload_json, from_principal FROM messages WHERE to_claim_id = ? AND status IN ('pending', 'delivered') ORDER BY id`, claimId);
    const delivered = pending.map((m) => ({ id: m.id, kind: m.kind, payload: m.payload_json ? JSON.parse(m.payload_json) as unknown : null }));
    if (pending.length) {
      this.exec(`UPDATE messages SET status = 'acknowledged', delivered_at = COALESCE(delivered_at, ?), acknowledged_at = ? WHERE to_claim_id = ? AND status IN ('pending', 'delivered')`, now, now, claimId);
      const release = pending.find((m) => m.kind === 'release');
      if (release) this.finish(claimId, c.ticket_id, 'released', 'released:requested', release.from_principal ?? 'server', {});
    }
    return this.sessionState(claimId, delivered);
  }

  /** A session claim's move (R-BTN-372) — an advance or an end — renewed and its messages
   *  delivered first: a delivered release ends the claim before the move, which is then
   *  `claim-ended` with the state. */
  sessionMove<T>(person: string, claimId: number, move: () => T): T {
    const state = this.sessionRenew(person, claimId);
    if (state.status !== 'active') throw new BatonError('claim-ended', `the claim already ended (${state.status}: ${state.end_reason})`, { state });
    return move();
  }

  /** The lapses (R-BTN-372): an active session claim whose lease has lapsed is reaped, actor
   *  `alarm:session`, never fence-pending (R-BTN-19) and never a failed attempt (§9.4); its leg
   *  is requeued as any end requeues it. */
  private reapLapsedSessions(now: number, each: (claimId: number, ticketId: string, fn: () => void) => void): void {
    const lapsed = this.rows<{ id: number; ticket_id: string }>(
      `SELECT c.id, c.ticket_id FROM claims c WHERE c.status = 'active' AND c.person IS NOT NULL AND ${SESSION_LEASE_END} <= ?`, now)
      // In claim order, sorted here: an ORDER BY would trade the lease-end index for a scan (B-236).
      .sort((a, b) => a.id - b.id);
    for (const c of lapsed) each(c.id, c.ticket_id, () => this.finish(c.id, c.ticket_id, 'reaped', 'reaped:session', 'alarm:session', {}));
  }

  /** R-BTN-372: the head the lapsed session claim's last move reported, for its next claimant —
   *  when the ticket's last ended claim (`last`, the claim answer's newest previous attempt, so
   *  a runner's claim reads nothing more) is one. */
  private lapsedHead(last: { id: number; end_reason: string | null } | undefined): string | null {
    if (last?.end_reason !== 'reaped:session') return null;
    return this.rows<{ head_sha: string | null }>(
      'SELECT head_sha FROM claim_legs WHERE claim_id = ? AND head_sha IS NOT NULL ORDER BY seq DESC LIMIT 1', last.id)[0]?.head_sha ?? null;
  }

  /** `GET /v1/runner/tickets/{ticket}/holder` (R-BTN-7): whether another live, non-legacy runner
   *  holds the item, and whether a reaped claim on it is still fence-pending. `callerId` is
   *  null for a token-only caller (the witness), for whom every holder is another. */
  holder(caller: Holder | null, item: string) {
    // R-BTN-372: a session claim counts as any holder; a person's own is theirs, never another's.
    const runner = typeof caller === 'number' ? caller : null;
    const person = caller != null && typeof caller !== 'number' ? caller.person : null;
    const held = this.rows(`SELECT 1 FROM claims c LEFT JOIN runners w ON w.id = c.runner_id
                            WHERE c.ticket_id = ? AND c.status = 'active' AND (c.person IS NOT NULL OR w.kind != 'legacy')
                              AND (? IS NULL OR c.runner_id IS NOT ?) AND (? IS NULL OR c.person IS NOT ?)`, item, runner, runner, person, person).length > 0;
    const fence = this.rows(`SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'reaped' AND fence_pending = 1`, item).length > 0;
    return { held_by_other: held, fence_pending: fence };
  }

  /** The board read's `holders` (B-129, a field on an existing read — R-BTN-179's one-answer
   *  rule): every live claim on one of the repository's tickets, each with its holder and when
   *  its lease ends, so a session claiming through git (`baton tickets claim`) reads the lock
   *  with the same request that answers the station. A legacy runner's claim has no lease the
   *  alarm would end, so its `lease_ends_at` is null. Claims on tickets git has dropped stay
   *  (R-BTN-35) — matched by the repository's qualified-id prefix. */
  holdersOf(repo: string, sessionLink: SessionLinkView) {
    return this.rows<{ ticket_id: string; runner_id: number; hostname: string; session_name: string; kind: string; rank: number | null; last_seen_at: number; lease_timeout_ms: number; session_url: string | null; session_incarnation: number | null; lease_ends_at: number | null }>(
      `SELECT c.ticket_id, t.rank, c.runner_id, w.hostname, w.session_name, w.kind, w.last_seen_at, w.lease_timeout_ms,
              l.session_url, l.session_incarnation,
              CASE WHEN w.kind != 'legacy' THEN ${CLAIM_LEASE_END_SQL} END AS lease_ends_at
       FROM claims c JOIN runners w ON w.id = c.runner_id
       LEFT JOIN tickets t ON t.id = c.ticket_id AND t.repository_id = ?
       LEFT JOIN claim_legs l ON l.claim_id = c.id AND l.seq = (SELECT MAX(seq) FROM claim_legs
         WHERE claim_id = c.id AND finished_at IS NULL AND abandoned_at IS NULL)
       WHERE c.status = 'active' AND (t.id IS NOT NULL OR (c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';'))
       ORDER BY c.claimed_at, c.id`,
      repo, repo, repo).map((c) => ({
      ticket_id: c.ticket_id,
      rank: c.rank,
      runner_id: c.runner_id,
      hostname: c.hostname,
      session_name: c.session_name,
      ...sessionLink(c.session_url, c.runner_id, c.session_incarnation),
      lease_ends_at: c.lease_ends_at,
    }));
  }

  /** The ticket's ended claims' resume records (R-BTN-24), pruned to what a claimant picking
   *  the ticket up through git needs (B-129): the branches and PRs every ended claim's
   *  activities recorded, newest claim first and each named once, with how the newest ended —
   *  the history read's `resume` field, so `baton tickets claim` learns from Baton the PR a
   *  broken frontmatter lost even when the newest claim (a review that pushed nothing) named
   *  none. Null when no claim ever ended. */
  resumeOf(ticket: string) {
    const ended = this.rows<{ end_reason: string; ended_at: number; resume_json: string | null }>(
      `SELECT end_reason, ended_at, resume_json FROM claims WHERE ticket_id = ? AND status != 'active' ORDER BY id DESC`, ticket);
    if (!ended.length) return null;
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const branches = new Set<string>();
    const prs = new Set<string>();
    for (const r of ended) {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = r.resume_json ? (JSON.parse(r.resume_json) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }
      for (const b of list(parsed.branches)) branches.add(b);
      for (const p of list(parsed.prs)) prs.add(p);
    }
    return { end_reason: ended[0].end_reason, ended_at: ended[0].ended_at, branches: [...branches], prs: [...prs] };
  }

  /** `GET /v1/runner/branch-holder?repo=&branch=` (§6.3, R-BTN-51): every live ticket the branch
   *  maps to through its course's current or previous `branch_pattern` — `{ticket}` its local id,
   *  `{repository}` its repository's id, `*` anything — among the tickets whose home is that git
   *  repository or whose `repos` name it; and whether another live runner holds one of them or a
   *  reaped claim on one is fence-pending. Two repositories' tickets sharing a local id both map,
   *  and the push is refused if either is held: a collision fails safe. R-BTN-47 (B-173) with
   *  R-BTN-138: a retired repository's former path still reaches the fence — its tickets map
   *  while no live repository holds the path and a fence is pending on one of them, and never
   *  for anything else. */
  branchHolder(callerId: Holder | null, gitRepo: string, branch: string, arenas?: ReadonlySet<string>) {
    const name = gitRepo.slice(gitRepo.indexOf('/') + 1).toLowerCase();
    const full = gitRepo.toLowerCase();
    const rows = this.rows<{ id: string; local_id: string; repository_id: string; repos: string; github: string; former_paths: string | null; retired_at: number | null; branch_pattern: string | null; previous_branch_pattern: string | null }>(
      `SELECT t.id, t.local_id, t.repository_id, t.repos, p.github, p.former_paths, p.retired_at, k.branch_pattern, k.previous_branch_pattern
       FROM tickets t JOIN repositories p ON p.id = t.repository_id
       LEFT JOIN courses k ON k.repository_id = t.repository_id AND k.id = t.course_id`);
    const taken = this.rows('SELECT 1 FROM repositories WHERE retired_at IS NULL AND lower(github) = ?', full).length > 0;
    const fencePending = (repository: string) => this.rows(
      `SELECT 1 FROM claims c JOIN tickets t ON t.id = c.ticket_id
       WHERE t.repository_id = ? AND c.status = 'reaped' AND c.fence_pending = 1`, repository).length > 0;
    const tickets = rows.filter((t) => {
      // `repos` holds owner/name once the sync resolves them (§7.1); docs' interim post sends
      // short names, matched against the repository's own name.
      const repos = (JSON.parse(t.repos) as string[]).map((r) => r.toLowerCase());
      const named = t.retired_at == null
        ? t.github.toLowerCase() === full || repos.includes(full) || repos.includes(name)
        // A retired repository's former path, and only the fence (R-BTN-47, R-BTN-138).
        : !taken && (JSON.parse(t.former_paths ?? '[]') as string[]).some((p) => p.toLowerCase() === full) && fencePending(t.repository_id);
      if (!named) return false;
      // R-BTN-372: an owner key asks over the arenas it owns alone.
      if (arenas && !arenas.has(t.repository_id)) return false;
      return [t.branch_pattern ?? DEFAULT_BRANCH_PATTERN, t.previous_branch_pattern].some((pat) => pat != null && branchMatches(pat, branch, t.local_id, t.repository_id));
    }).map((t) => t.id).sort();
    // The same answer per ticket as the ticket holder query (R-BTN-7), any of them counting.
    const each = tickets.map((id) => this.holder(callerId, id));
    const answer = { tickets, held_by_other: each.some((h) => h.held_by_other), fence_pending: each.some((h) => h.fence_pending) };
    if (callerId == null || typeof callerId === 'number') return answer;
    // R-BTN-372: a person's fence also asks whether the branch is theirs — whether they hold a live
    // session claim on a ticket it maps to. A lapsed claim holds none, so the next push is refused.
    const yours = tickets.some((id) => this.rows(`SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active' AND person = ?`, id, callerId.person).length > 0);
    return { ...answer, held_by_you: yours };
  }

  /** The heartbeat's view of an active claim (§11): its station and running leg, and `git` —
   *  where the head snapshot places the ticket; `{closed}` once a snapshot
   *  recorded it closed; `unknown` when the course file no longer has the claim's station or leg
   *  (R-BTN-64); null when no snapshot places it. */
  holderView(claimId: number, includeRun = false) {
    const c = this.rows<{ ticket_id: string; station: string; leg: string | null; course_id: string | null; deadline_at: number | null }>(
      'SELECT ticket_id, station, leg, course_id, deadline_at FROM claims WHERE id = ?', claimId)[0];
    if (!c) return {};
    const g = c.course_id ? this.stations.graph(repositoryOf(c.ticket_id), c.course_id) : null;
    const live = this.rows('SELECT 1 FROM tickets WHERE id = ?', c.ticket_id).length > 0;
    const closed = this.rows<{ closed_as: string }>('SELECT closed_as FROM closed_tickets WHERE ticket_id = ?', c.ticket_id)[0];
    const st = this.rows<{ station: string; path: string; path_len: number }>('SELECT station, path, path_len FROM ticket_stations WHERE ticket_id = ?', c.ticket_id)[0];
    let git: unknown = null;
    if (!live && closed) git = { closed: closed.closed_as };
    else if (g && c.station !== '' && (!resolveStation(g, c.station) || (c.leg != null && !resolveLeg(g, c.leg)))) git = 'unknown';
    else if (live && st) {
      git = { station: st.station, path: JSON.parse(st.path), path_len: st.path_len,
        next: this.rows<{ leg: string; state: string; waiting_on: string | null }>('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', c.ticket_id)
          .map((n) => (n.waiting_on ? { ...n, waiting_on: n.waiting_on } : { leg: n.leg, state: n.state })) };
    }
    const run = includeRun && c.leg ? this.runningLeg(claimId) : null;
    return { station: c.station, ...(c.leg ? { leg: c.leg } : {}), ...(c.deadline_at != null ? { deadline_at: c.deadline_at } : {}), git,
      ...(includeRun ? { operation_receipts: true } : {}),
      ...(run && run.run_id ? { run_id: run.run_id, seq: run.seq } : {}) };
  }

  /** The heartbeat's `fenced` report (R-BTN-19): clears the fence of a claim reaped while this
   *  runner was alive — only in the incarnation it was reaped in, since a re-key never clears one. */
  fenced(runnerId: number, incarnation: number, claimId: number) {
    const c = this.rows<{ ticket_id: string }>(
      `SELECT ticket_id FROM claims WHERE id = ? AND runner_id = ? AND status = 'reaped' AND fence_pending = 1 AND fence_incarnation = ?`,
      claimId, runnerId, incarnation)[0];
    if (!c) return false;
    this.exec('UPDATE claims SET fence_pending = 0 WHERE id = ?', claimId);
    // R-BTN-178: the fence clearing releases the reaped claim's seats.
    this.exec('DELETE FROM claim_seats WHERE claim_id = ?', claimId);
    this.event('fence-cleared', `runner:${runnerId}`, { by: 'sidecar' }, c.ticket_id, claimId);
    this.c.blocks.held(c.ticket_id, false);
    return true;
  }

  // ── the owner's actions (§14) ───────────────────────────────────────────────────────────

  /** `POST /v1/ui/claims/{id}/reap`: any active claim. A live runner's claim is fence-pending
   *  (R-BTN-19) and the runner is not reaped, so its sidecar can still report the fence; a
   *  silent runner's is reaped as the alarm would. */
  forceReap(owner: string, claimId: number, body: unknown) {
    checkConfirm(body);
    const c = this.rows<{ id: number; ticket_id: string; runner_id: number; status: string; fence_deadline: number | null }>('SELECT id, ticket_id, runner_id, status, fence_deadline FROM claims WHERE id = ?', claimId)[0];
    if (!c) throw new BatonError('not-found', 'no such claim');
    if (c.status !== 'active') throw new BatonError('claim-ended', 'the claim already ended');
    const w = this.runner(c.runner_id);
    const now = this.c.now();
    const alive = isClaimFenceLive(w, c.fence_deadline, now);
    this.finish(c.id, c.ticket_id, 'reaped', 'reaped:owner', `owner:${owner}`, { fence: alive ? { incarnation: w.incarnation } : null });
    if (!isClaimLeaseLive(w, now)) this.markRunnerReaped(w.id, now);
    return { ok: true, fence_pending: alive };
  }

  /** `POST /v1/ui/claims/{id}/fence-clear` (§9.5, §12.2): an administrator clears a pending
   *  fence at once — the manual counterpart of the sidecar's `fenced` report, destructive and
   *  confirmed like force-reap (R-BTN-155) and never delegated. One transaction: the fence goes,
   *  the claim's seats free (R-BTN-178, as at the fence's deadline), `fence-cleared {admin}` is
   *  logged and the ticket stops being held — claimable again under §6.7's reading-since-the-end,
   *  the next claimant's re-read of git (R-BTN-25) its only protection. A claim whose fence is
   *  not pending is `conflict`; a freeze never refuses it (R-BTN-88), so a seal waiting on the
   *  claim proceeds after it. The runner is not reaped: it may still be alive, its own lease
   *  check (R-BTN-26) the bound on what it can push. */
  fenceClear(admin: string, claimId: number, body: unknown) {
    checkConfirm(body);
    const c = this.rows<{ ticket_id: string }>('SELECT ticket_id FROM claims WHERE id = ?', claimId)[0];
    if (!c) throw new BatonError('not-found', 'no such claim');
    if (!this.rows(`SELECT 1 FROM claims WHERE id = ? AND status = 'reaped' AND fence_pending = 1`, claimId).length) {
      throw new BatonError('conflict', 'the claim\'s fence is not pending');
    }
    this.exec('UPDATE claims SET fence_pending = 0 WHERE id = ?', claimId);
    // R-BTN-178: the clear releases the reaped claim's seats, as its fence's deadline does.
    this.exec('DELETE FROM claim_seats WHERE claim_id = ?', claimId);
    this.event('fence-cleared', `admin:${admin}`, { by: 'admin', admin }, c.ticket_id, claimId);
    this.c.blocks.held(c.ticket_id, false);
    return { ok: true };
  }

  /** R-BTN-47 (B-173): retirement's reaps, inside the retiring transaction — each active claim
   *  on the repository's tickets as an administrator's force-reap reaps one (§9.5), actor
   *  `admin:<fingerprint>`, fence-pending where its runner is alive so the old holder can still
   *  heartbeat and report the fence (R-BTN-19, R-BTN-3). The repository is already retired when
   *  this runs, so the ends record no want (R-BTN-94). */
  retireReaps(repository: string, actor: string) {
    const now = this.c.now();
    for (const c of this.rows<{ id: number; ticket_id: string; runner_id: number; kind: string; incarnation: number; last_seen_at: number; lease_timeout_ms: number; fence_deadline: number | null }>(
      `SELECT c.id, c.ticket_id, c.runner_id, w.kind, w.incarnation, w.last_seen_at, w.lease_timeout_ms, c.fence_deadline FROM claims c
       JOIN runners w ON w.id = c.runner_id
       WHERE c.status = 'active' AND substr(c.ticket_id, 1, length(?) + 1) = ? || ':' ORDER BY c.id`, repository, repository)) {
      const alive = isClaimFenceLive(c, c.fence_deadline, now);
      this.finish(c.id, c.ticket_id, 'reaped', 'reaped:owner', actor, { fence: alive ? { incarnation: c.incarnation } : null });
      if (!isClaimLeaseLive(c, now)) this.markRunnerReaped(c.runner_id, now);
    }
  }

  /** `POST /v1/ui/claims/{id}/confirm` and `…/release` (R-BTN-10): the administrator
   *  resolves an end still waiting on evidence. The evidence it named stays in the event. */
  resolve(owner: string, claimId: number, body: unknown) {
    const { action } = checkResolve(body);
    const c = this.rows<{ ticket_id: string; end_reason: string; ended_at_sha: string }>(
      `SELECT ticket_id, end_reason, ended_at_sha FROM claims WHERE id = ? AND status = 'completed' AND confirmed_at IS NULL`, claimId)[0];
    if (!c) throw new BatonError('not-found', 'no unconfirmed completion with that id');
    if (action === 'confirm') {
      this.recordConfirmation(claimId, c.ticket_id, `owner:${owner}`, { by: 'owner', sha: c.ended_at_sha });
    } else {
      this.releaseCompletion({ id: claimId, ...c }, 'released:requested', `owner:${owner}`, { by: 'owner' });
    }
    return { ok: true };
  }

  private releaseCompletion(c: { id: number; ticket_id: string; end_reason: string; ended_at_sha: string | null }, reason: 'released:requested' | 'released:ticket-closed', actor: string, detail: Record<string, unknown>) {
    this.exec(`UPDATE claims SET status = 'released', end_reason = ?, ended_at_sha = NULL WHERE id = ?`, reason, c.id);
    this.c.conditions.closeUnconfirmed(c.id);
    this.event('released', actor, { ...detail, unconfirmed: { end_reason: c.end_reason, ended_at_sha: c.ended_at_sha } }, c.ticket_id, c.id);
    this.c.blocks.held(c.ticket_id, false);
  }

  /** `POST /v1/ui/board/accept`: the owner accepts a held history; the sync's next force post
   *  of it then becomes the head (§7.1). */
  acceptHeld(owner: string, { repository, sha }: { repository: string; sha: string }) {
    const held = this.rows<{ accepted_at: number | null; posted_by: string | null }>('SELECT accepted_at, posted_by FROM held_snapshots WHERE repository_id = ? AND sha = ?', repository, sha)[0];
    if (!held) throw new BatonError('not-found', 'no such held history');
    if (held.accepted_at == null) {
      this.exec('UPDATE held_snapshots SET accepted_at = ? WHERE repository_id = ? AND sha = ?', this.c.now(), repository, sha);
      this.event('snapshot-accepted', `owner:${owner}`, { sha, held: true, by: 'owner', posted_by: held.posted_by }, null, null, repository);
    }
    return { ok: true };
  }

  // ── the sync's share (§6.7, R-BTN-35) ───────────────────────────────────────────────────

  // ── the deadline in a claim (§7.5 R-BTN-90; B-234) ───────────────────────────────────────

  /**
   * R-BTN-90: the claims whose armed `deadline_at` has passed — each holder is queued a
   * `release` with reason `leg-timeout` and the tick logs `leg-timeout`. The runner stops the
   * leg at its next safe point, writes its hand-off and ends the claim `released:leg-timeout`,
   * a failed attempt (§6.10); this only takes the claim back, it ends nothing itself. The
   * caller's transaction (the alarm's).
   */
  deadlineDue(now: number): number {
    const due = this.rows<{ id: number; ticket_id: string; runner_id: number | null; deadline_at: number }>(
      `SELECT id, ticket_id, runner_id, deadline_at FROM claims WHERE status = 'active' AND deadline_at IS NOT NULL AND deadline_at <= ? ORDER BY deadline_at`, now);
    for (const c of due) {
      if (c.runner_id == null) {
        // R-BTN-372: a session claim has no runner to tell — Baton ends it `released:leg-timeout`
        // itself, a failed attempt as R-BTN-90 says, and the work stays on the branch.
        this.event('leg-timeout', 'alarm', { deadline_at: c.deadline_at }, c.ticket_id, c.id);
        this.finish(c.id, c.ticket_id, 'released', 'released:leg-timeout', 'alarm', {});
        continue;
      }
      this.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status) VALUES ('release', ?, 'server', ?, ?, 'pending')`,
        JSON.stringify({ ticket_id: c.ticket_id, reason: 'leg-timeout', deadline_at: c.deadline_at }), c.runner_id, now);
      // The claim's deadline is spent: one release, never one a tick (the claim's end clears
      // the column too, and a new run's advance arms its own).
      this.exec('UPDATE claims SET deadline_at = NULL WHERE id = ?', c.id);
      this.event('leg-timeout', 'alarm', { deadline_at: c.deadline_at }, c.ticket_id, c.id);
    }
    return due.length;
  }

  /** The earliest armed deadline the alarm can consume, for the alarm (§3). */
  nextDeadline(): number | null {
    return this.rows<{ d: number | null }>(`SELECT MIN(d) AS d FROM (
      SELECT MIN(deadline_at) AS d FROM claims WHERE status = 'active' AND deadline_at IS NOT NULL
      UNION ALL SELECT MIN(fence_deadline) FROM claims WHERE status = 'reaped' AND fence_pending = 1 AND fence_deadline IS NOT NULL
    )`)[0]?.d ?? null;
  }

  /** A timeout message must not carry over to another run or claim. A timeout end itself
   *  acknowledges delivery, so the sidecar's subsequent ack remains idempotent. */
  private settleDeadlineRelease(runnerId: number | null, ticketId: string, how: 'advance' | 'end' | 'acknowledge', now: number) {
    if (runnerId == null) return; // R-BTN-372: a session claim is sent no leg-timeout release
    this.exec(`UPDATE messages SET status = CASE WHEN status = 'delivered' AND ? THEN 'acknowledged' ELSE 'expired' END,
                 acknowledged_at = CASE WHEN status = 'delivered' AND ? THEN ? ELSE acknowledged_at END
               WHERE to_runner_id = ? AND kind = 'release' AND (status = 'pending' OR (status = 'delivered' AND ?))
                 AND json_extract(payload_json, '$.ticket_id') = ? AND json_extract(payload_json, '$.reason') = 'leg-timeout'`,
      how === 'acknowledge' ? 1 : 0, how === 'acknowledge' ? 1 : 0, now, runnerId, how !== 'advance' ? 1 : 0, ticketId);
  }

  /**
   * §7.5 R-BTN-90's finishing half (B-234): the heartbeat that carries `leg_finished` for the
   * claim's running run — sent by the runner out of its cadence the moment the script's `run`
   * returns, before validation, `close` or any wait — processed before that beat delivers its
   * messages. A `leg-timeout` release still pending for the claim is withdrawn (the message set
   * `expired` with `withdrawn: 'leg-finished'`, a `leg-timeout` event logged `{withdrawn:
   * true}`), so the finishing run is never failed at an instant it beat, nor the next leg
   * stopped by a release its run had coming; one already delivered stands. A still-armed
   * `deadline_at` re-arms to now plus 40 minutes, once per leg run — the run's row marks the
   * re-arm — so a slow push or review of the result is never cut off. The caller's transaction
   * (the heartbeat's). A seq that names no running run of this runner's active claim — a beat
   * retried past the advance that finished the run — changes nothing.
   */
  legFinished(runnerId: number, claimId: number, seq: number): void {
    const now = this.c.now();
    const c = this.rows<{ ticket_id: string; status: string; runner_id: number; deadline_at: number | null }>(
      'SELECT ticket_id, status, runner_id, deadline_at FROM claims WHERE id = ?', claimId)[0];
    if (!c || c.runner_id !== runnerId || c.status !== 'active') return;
    const run = this.rows<{ seq: number }>(
      'SELECT seq FROM claim_legs WHERE claim_id = ? AND finished_at IS NULL AND abandoned_at IS NULL ORDER BY seq DESC LIMIT 1', claimId)[0];
    if (!run || run.seq !== seq) return;
    // The withdrawal, before the beat's deliver: only a still-pending release (one delivered
    // has already reached the runner, and stands).
    const pending = this.rows<{ id: number }>(`SELECT id FROM messages WHERE to_runner_id = ? AND kind = 'release' AND status = 'pending'
                   AND json_extract(payload_json, '$.ticket_id') = ? AND json_extract(payload_json, '$.reason') = 'leg-timeout'`, runnerId, c.ticket_id);
    for (const m of pending) {
      this.exec(`UPDATE messages SET status = 'expired', withdrawn = 'leg-finished' WHERE id = ?`, m.id);
      this.event('leg-timeout', 'alarm', { withdrawn: true, message: m.id }, c.ticket_id, claimId);
    }
    // The re-arm, once per leg run: a claim whose deadline the alarm already spent (its release
    // pending or delivered above) holds none to re-arm; the next advance arms its own.
    if (c.deadline_at != null) {
      const rearm = this.rows<{ n: number }>(
        'SELECT COUNT(*) AS n FROM claim_legs WHERE claim_id = ? AND seq = ? AND deadline_rearmed_at IS NOT NULL', claimId, seq)[0].n;
      if (!rearm) {
        this.exec('UPDATE claims SET deadline_at = ? WHERE id = ?', now + backoffMs(LEG_FINISH_REARM, 1, 0.5), claimId);
        this.exec('UPDATE claim_legs SET deadline_rearmed_at = ? WHERE claim_id = ? AND seq = ?', now, claimId, seq);
      }
    }
  }

  /** §7.1: whether a force post is the accepted rewritten history. Accepting a held history
   *  accepts the line, not one sha: main keeps moving while it is held, and the sync always
   *  posts the newest main (§7.1 step 2), so a force post against the head an accepted row
   *  was held against is accepted too. */
  acceptedLine(repo: string, head: string | null) {
    // Only against the head it was held against: an accepted sha re-posted later, once the head
    // has moved past it, is a rewind and is held like any other force post (R-BTN-11).
    return this.rows('SELECT 1 FROM held_snapshots WHERE repository_id = ? AND accepted_at IS NOT NULL AND head_sha IS ?', repo, head).length > 0;
  }

  private recordConfirmation(claim: number, ticket: string, actor: string, detail: Record<string, unknown>) {
    const now = this.c.now();
    const end = this.rows<{ station: string; terminal_position: string | null }>('UPDATE claims SET confirmed_at = ? WHERE id = ? RETURNING station, terminal_position', now, claim)[0];
    if (end?.terminal_position) recordTicketClosure(this.c.store, ticket, end.station, now, end.terminal_position);
    this.c.conditions.closeUnconfirmed(claim);
    this.event('confirmed', actor, detail, ticket, claim);
    this.c.blocks.held(ticket, false);
    this.c.blocks.positionChanged(ticket);
  }

  /**
   * What an accepted snapshot (`observation`, its stations `seen`) settles for the repository's
   * claims, every course alike:
   * - R-BTN-10: only an accepted snapshot observed after the end can confirm it. A posted
   *   station is never evidence. An authoritative ticket-source read can also settle a drop
   *   or closure (confirm `done`, release a suspension).
   * - R-BTN-35: an active claim from before the reading whose ticket the source took away — withdrawn,
   *   gone without a `done` closure, or (the interim post)
   *   at a status that ends the item — ends `released:stale-board`; a station that lags never does;
   * - R-BTN-63: a holder's declared bars the snapshot posts that leg's bars without log
   *   `bars-mismatch`.
   */
  judge(repo: string, observation: number, seen: Map<string, Seen>, evidence: PostedEvidence, { readTickets = false, held = false } = {}) {
    let confirmed = 0;
    if (!held) for (const c of this.rows<{ id: number; ticket_id: string; end_reason: string; ended_at_sha: string | null; ticket_gone: number; withdrawn: number }>(
      `SELECT id, ticket_id, end_reason, ended_at_sha,
              CASE WHEN ? THEN NOT EXISTS (SELECT 1 FROM tickets WHERE id = claims.ticket_id) ELSE 0 END AS ticket_gone,
              EXISTS (SELECT 1 FROM closed_tickets WHERE ticket_id = claims.ticket_id AND closed_as = 'withdrawn') AS withdrawn
       FROM claims INDEXED BY claims_unconfirmed
       WHERE status = 'completed' AND confirmed_at IS NULL AND COALESCE(end_observation, 0) < ?
         AND ticket_id >= ? || ':' AND ticket_id < ? || ';'`, +readTickets, observation, repo, repo)) {
      if (c.ticket_gone && c.end_reason.startsWith('suspended:')) {
        this.releaseCompletion(c, 'released:ticket-closed', 'sync', { by: 'closure', observation });
        continue;
      }
      const attested = evidence.get(c.id);
      const found = attested?.found && attested.evidence === c.ended_at_sha && attested.ticket === c.ticket_id;
      if (found || (c.ticket_gone && !c.withdrawn && c.end_reason === 'done') || !c.ended_at_sha) {
        this.recordConfirmation(c.id, c.ticket_id, 'sync', { observation });
        confirmed++;
      }
    }
    const stale = this.staleBoard(repo, observation);
    // R-BTN-63: the sync's reading of a leg's bars binds; a tag a holder declared that a later
    // snapshot's bars for that leg lack is logged once per leg run — whether the claim is still
    // active or has ended, typically at the snapshot that confirms its suspension (round 1, 1-A-1).
    // Each leg run is judged once, against the first later snapshot that posts that leg's bars:
    // a later, legitimate change of the bars (a seat substituted) says nothing about the run
    // (round 2, 2-A-2). The posted bars are under current names; a run started under an old one
    // reads them through `renamed_from` (2-A-3).
    // B-241: the unjudged leg runs of every ticket the post placed, in one query through
    // `claim_legs_unjudged` (0055; the CROSS JOIN reads it first), not one query per ticket.
    const unjudged = new Map<string, { claim_id: number; seq: number; leg: string; bars: string; course_id: string | null }[]>();
    for (const { ticket_id, ...l } of this.rows<{ ticket_id: string; claim_id: number; seq: number; leg: string; bars: string; course_id: string | null }>(
      `SELECT c.ticket_id, l.claim_id, l.seq, l.leg, l.bars, c.course_id FROM claim_legs l CROSS JOIN claims c ON c.id = l.claim_id
       WHERE l.bars != '[]' AND l.bars_judged = 0 AND l.started_observation < ? AND c.ticket_id IN (SELECT value FROM json_each(?))
       ORDER BY c.ticket_id, c.claimed_at, c.id, l.seq`, observation, JSON.stringify([...seen.keys()]))) {
      const list = unjudged.get(ticket_id);
      if (list) list.push(l);
      else unjudged.set(ticket_id, [l]);
    }
    for (const [ticketId, s] of seen) {
      for (const l of unjudged.get(ticketId) ?? []) {
        const g = l.course_id ? this.stations.graph(repo, l.course_id) : null;
        const name = (g && resolveLeg(g, l.leg)) ?? l.leg;
        // Own keys only: a leg named like an Object.prototype member is just a name (3-A-3).
        if (!Object.hasOwn(s.bars, name)) continue;
        const posted = s.bars[name];
        this.exec('UPDATE claim_legs SET bars_judged = 1 WHERE claim_id = ? AND seq = ?', l.claim_id, l.seq);
        const missing = (JSON.parse(l.bars) as string[]).filter((t) => !posted.includes(t));
        // R-BTN-67: a snapshot that lacks a required bar's prefix for a leg a claim ran on the
        // holder's bars is listed too.
        const policy = l.course_id ? this.c.admin.requiredBars(repo).filter((r) => requiredBarCovers(r, l.course_id!, name, g) && !meetsRequiredBar(r, posted)).map((r) => r.tag_prefix) : [];
        if (missing.length || policy.length) {
          this.event('bars-mismatch', 'sync', { seq: l.seq, leg: l.leg, declared_only: missing, ...(policy.length ? { policy } : {}), observation }, ticketId, l.claim_id);
          this.c.history.discrepancy(ticketId, 'bars-mismatch', { bars: JSON.parse(l.bars), leg: l.leg, source: 'holder' }, { bars: posted }, observation, l.claim_id);
        }
      }
    }
    return { confirmed, stale_released: stale };
  }

  /** R-BTN-10: a post's `std:git.evidence@1` attestations by claim — each with its ticket made
   *  repository-qualified, so one naming a claim of another ticket or repository confirms nothing
   *  (R-BTN-47). The shape was checked with the post. */
  evidenceOf(repo: string, attestations: readonly PostedAttestation[] | undefined): PostedEvidence {
    const out: PostedEvidence = new Map();
    for (const a of attestations ?? []) {
      if (a.type !== GIT_EVIDENCE_TYPE) continue;
      const v = a.value as { claim: number; evidence: string; found: boolean };
      out.set(v.claim, { ticket: `${repo}:${a.ticket}`, evidence: v.evidence, found: v.found });
    }
    return out;
  }

  /** R-BTN-64: a course file accepted with renames rewrites its active claims' station and leg. */
  renameActive(repo: string, course: string) {
    const g = this.stations.graph(repo, course);
    if (!g || (!g.legRenames.size && !g.stationRenames.size)) return;
    // Keep the current slot name even if a later file drops this alias.
    // The lease can still be awaiting first advance or a fence acknowledgement.
    for (const [old, leg] of g.legRenames) {
      this.exec(`UPDATE claims SET slot_leg = ? WHERE course_id = ? AND slot_leg = ?
        AND (status = 'active' OR fence_pending = 1) AND substr(ticket_id, 1, instr(ticket_id, ':') - 1) = ?`,
      leg, course, old, repo);
    }
    for (const c of this.rows<{ id: number; station: string; leg: string | null }>(
      `SELECT id, station, leg FROM claims WHERE status = 'active' AND course_id = ? AND substr(ticket_id, 1, length(?) + 1) = ? || ':'`, course, repo, repo)) {
      const station = g.stationRenames.get(c.station) ?? c.station;
      const leg = c.leg == null ? null : g.legRenames.get(c.leg) ?? c.leg;
      if (station !== c.station || leg !== c.leg) this.exec('UPDATE claims SET station = ?, leg = ? WHERE id = ?', station, leg, c.id);
    }
  }

  /** R-BTN-35's staleness, on each accepted snapshot after cutover: an active claim whose ticket
   *  the ticket source took away — withdrawn, gone with no `done` closure,
   *  or at an interim status that ends the item — ends `released:stale-board`, and the holder is
   *  told. A station that lags the holder's advances is never staleness (§2e). Before cutover git
   *  decides alone and the shadow reports end claims. */
  private staleBoard(repo: string, observation: number) {
    if (!this.rows('SELECT 1 FROM repositories WHERE id = ? AND cutover_at IS NOT NULL', repo).length) return 0;
    const active = this.rows<{ id: number; ticket_id: string; runner_id: number; kind: string }>(
      `SELECT c.id, c.ticket_id, c.runner_id, w.kind FROM claims c JOIN runners w ON w.id = c.runner_id
       WHERE c.status = 'active' AND substr(c.ticket_id, 1, length(?) + 1) = ? || ':'
         AND c.claim_observation < ?`, repo, repo, observation); // R-BTN-62: a reading from before the claim cannot judge it
    let n = 0;
    for (const c of active) {
      const it = this.rows<{ status: string }>('SELECT status FROM tickets WHERE id = ?', c.ticket_id)[0];
      const closed = this.rows<{ closed_as: string }>('SELECT closed_as FROM closed_tickets WHERE ticket_id = ?', c.ticket_id)[0]?.closed_as;
      // Closed `done` is the holder's own archive, pushed before its end (R-BTN-8): the heartbeat
      // tells it `closed: 'done'` and it ends done, so that is not staleness.
      const why = !it ? (closed === 'done' ? null : closed === 'withdrawn' ? 'withdrawn' : 'gone or archived') : GIT_ENDS.has(it.status) ? it.status : null;
      if (!why) continue;
      // R-BTN-85: a ticket closed, gone or at a status git ends it with, while a claim is active on
      // it — not the holder's own `done` (no disagreement) — is logged
      // before the claim ends stale.
      if (!it || GIT_ENDS.has(it.status)) {
        this.c.history.discrepancy(c.ticket_id, 'closed-under-claim', { claim_id: c.id, status: 'active', source: 'claim' },
          it ? { status: it.status } : { closed: closed ?? 'gone' }, observation, c.id);
      }
      this.finish(c.id, c.ticket_id, 'released', 'released:stale-board', 'sync', {});
      if (c.kind !== 'legacy') {
        this.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status) VALUES ('release', ?, 'sync', ?, ?, 'pending')`,
          JSON.stringify({ ticket_id: c.ticket_id, reason: 'stale-board', why }), c.runner_id, this.c.now());
      }
      n++;
    }
    return n;
  }

  // ── the alarm's share (§6.6, §7.1, §9) ──────────────────────────────────────────────────

  /** R-BTN-4: runner-wide invalidation cannot fence a sibling that still holds its claim. */
  private markRunnerReaped(runnerId: number, now: number) {
    this.exec(`UPDATE runners SET reaped_at = ? WHERE id = ? AND reaped_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM claims WHERE runner_id = ? AND status = 'active')`, now, runnerId, runnerId);
  }

  /** B-249 / B-380 (§9.5): give held claims a lease from recovery if Baton missed more than their
   *  runner's lease. `gap` is the service gap certainly missed; when it is uncertain, up to
   *  `possibleGap`, a runner whose lease lies between the two gets only `capMs` from recovery.
   *  Leave actual runner liveness, legacy reaps and existing fences alone. */
  recoverLeases(now: number, gap: number, possibleGap = gap, capMs = 0): void {
    if (possibleGap <= 1000 * clampLease(0)) return;
    // R-BTN-372: a session claim's lease is its own, recovered as a runner's is from its last call.
    this.exec(`UPDATE claims SET lease_recovered_at = ?
      WHERE status = 'active' AND person IS NOT NULL AND renewed_at < ? AND lease_timeout_ms < ?`, now, now, gap);
    if (possibleGap > gap) {
      this.exec(`UPDATE claims SET lease_recovered_at = ? + ? - lease_timeout_ms
        WHERE status = 'active' AND person IS NOT NULL AND renewed_at < ? AND lease_timeout_ms >= ? AND lease_timeout_ms < ?
          AND (lease_recovered_at IS NULL OR lease_recovered_at < ? + ? - lease_timeout_ms)`, now, capMs, now, gap, possibleGap, now, capMs);
    }
    this.exec(`UPDATE claims SET lease_recovered_at = ? WHERE id IN (
      SELECT c.id FROM claims c JOIN runners w ON w.id = c.runner_id
      WHERE c.status = 'active' AND w.kind != 'legacy' AND w.last_seen_at < ? AND w.lease_timeout_ms < ?
    )`, now, now, gap);
    if (possibleGap <= gap) return;
    // The lease end is MAX(last_seen_at, lease_recovered_at) + lease: a stamp one lease less the
    // cap before recovery ends the lease `capMs` after it.
    // A capped stamp never lowers an earlier, longer grace.
    this.exec(`UPDATE claims SET lease_recovered_at = ? + ? - (SELECT w.lease_timeout_ms FROM runners w WHERE w.id = claims.runner_id)
      WHERE id IN (
      SELECT c.id FROM claims c JOIN runners w ON w.id = c.runner_id
      WHERE c.status = 'active' AND w.kind != 'legacy' AND w.last_seen_at < ?
        AND w.lease_timeout_ms >= ? AND w.lease_timeout_ms < ?
        AND (c.lease_recovered_at IS NULL OR c.lease_recovered_at < ? + ? - w.lease_timeout_ms)
    )`, now, capMs, now, gap, possibleGap, now, capMs);
  }

  alarm(): string[] {
    const now = this.c.now();
    // B-229 (R-BTN-9): each reap is its own savepoint, and one that throws is named and passed
    // over, never the tick's end — a single claim whose end cannot be written would otherwise
    // roll back every reap of every tick after it (found live: twelve claims whose leases ended
    // between 2026-10-30 and 2026-11-06 were still held on 2026-11-10). The caller commits the
    // reaps that went through and then reports the ones that did not.
    const failed: string[] = [];
    const each = (claimId: number, ticketId: string, fn: () => void) => {
      try {
        this.c.store.transaction(fn);
      } catch (e) {
        failed.push(`claim ${claimId} on ${ticketId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    this.releaseBarHolders(now);
    // R-BTN-90 (B-234): a claim whose armed deadline passed is told to stop — a `release` with
    // reason `leg-timeout`, logged — and the runner's end of it (`released:leg-timeout`) is the
    // failed attempt §6.10 counts. A claim whose deadline moved on (a newer advance re-armed it)
    // is not due here; the alarm arms at the earliest standing instant.
    this.deadlineDue(now);
    // Silent runners: reaped at their clamped timeout (R-BTN-9), measured from recovery
    // or their last contact, whichever is later.
    const silent = this.rows<{ id: number; ticket_id: string; runner_id: number; kind: string; runner_expired: number }>(
      `SELECT c.id, c.ticket_id, c.runner_id, w.kind, (${expiredLeaseSql}) AS runner_expired
       FROM claims c JOIN runners w ON w.id = c.runner_id
       WHERE c.status = 'active' AND ((w.kind != 'legacy' AND ${CLAIM_LEASE_END_SQL} <= ?)
                                      OR (w.kind = 'legacy' AND c.reap_after IS NOT NULL AND c.reap_after <= ?))`, now, now, now);
    for (const c of silent) {
      each(c.id, c.ticket_id, () => {
        this.finish(c.id, c.ticket_id, 'reaped', c.kind === 'legacy' ? 'reaped:legacy' : 'reaped:silent', 'alarm', {});
        if (c.kind === 'legacy' || c.runner_expired) this.markRunnerReaped(c.runner_id, now);
      });
    }
    this.reapUnacknowledged(now, each);
    // R-BTN-372: a session claim whose lease lapsed — its own, renewed by its calls.
    this.reapLapsedSessions(now, each);
    // A deadline fence cannot be shortened by silence or extended by another heartbeat.
    // Other reaps keep their existing clearance path until B-79.
    const lapsed = this.rows<{ id: number; ticket_id: string; runner_id: number; fence_deadline: number | null; runner_expired: number }>(
      LAPSED_FENCES_SQL, now, now);
    for (const c of lapsed) {
      this.exec('UPDATE claims SET fence_pending = 0 WHERE id = ?', c.id);
      this.exec('DELETE FROM claim_seats WHERE claim_id = ?', c.id);
      if (c.fence_deadline == null && c.runner_expired) this.markRunnerReaped(c.runner_id, now);
      this.event('fence-cleared', 'alarm', c.fence_deadline == null ? { by: 'timeout' } : { deadline: true }, c.ticket_id, c.id);
      this.c.blocks.held(c.ticket_id, false);
    }
    // §7.1: a held history is accepted automatically 24 h after its first post.
    for (const h of this.rows<{ repository_id: string; sha: string; posted_by: string | null }>('SELECT repository_id, sha, posted_by FROM held_snapshots WHERE accepted_at IS NULL AND auto_accept_at <= ?', now)) {
      this.exec('UPDATE held_snapshots SET accepted_at = ? WHERE repository_id = ? AND sha = ?', now, h.repository_id, h.sha);
      this.event('snapshot-accepted', 'alarm', { sha: h.sha, held: true, by: 'auto-accept', posted_by: h.posted_by }, null, null, h.repository_id);
    }
    return failed;
  }

  /** §9.5: give an unacknowledged leg-timeout priority over a general release for the same claim. */
  private reapUnacknowledged(now: number, each: (claimId: number, ticketId: string, fn: () => void) => void) {
    // A pre-upgrade owner-cancel has no claim ID; never use it to reap by ticket alone.
    const stale = this.rows<{ id: number; ticket_id: string; runner_id: number; incarnation: number; lease_timeout_ms: number; timeout: number }>(
      `SELECT c.id, c.ticket_id, c.runner_id, w.incarnation, w.lease_timeout_ms,
              COALESCE(json_extract(m.payload_json, '$.reason') = 'leg-timeout', 0) AS timeout FROM messages m
       JOIN claims c ON c.runner_id = m.to_runner_id AND c.status = 'active' AND c.ticket_id = json_extract(m.payload_json, '$.ticket_id')
         AND CASE WHEN json_extract(m.payload_json, '$.claim_id') IS NOT NULL THEN c.id = json_extract(m.payload_json, '$.claim_id')
                  WHEN m.from_principal GLOB 'owner:*' AND json_extract(m.payload_json, '$.reason') = 'owner-cancel' THEN 0
                  ELSE 1 END
       JOIN runners w ON w.id = c.runner_id
       WHERE m.kind = 'release' AND m.status = 'delivered' AND m.delivered_at <= ?
       ORDER BY timeout DESC, m.id`, now - RELEASE_ACK_MS);
    const seen = new Set<number>();
    for (const c of stale) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      each(c.id, c.ticket_id, () => {
        this.finish(c.id, c.ticket_id, 'reaped', c.timeout ? 'reaped:leg-timeout' : 'reaped:release-unacknowledged',
          c.timeout ? 'alarm:leg-timeout' : 'alarm', { fence: { incarnation: c.incarnation, ...(c.timeout ? { deadline: now + c.lease_timeout_ms } : {}) } });
        // None of this claim's releases may be delivered to a replacement claim on this runner.
        this.exec(`UPDATE messages SET status = 'expired' WHERE to_runner_id = ? AND kind = 'release'
                   AND status IN ('pending', 'delivered') AND json_extract(payload_json, '$.ticket_id') = ?`, c.runner_id, c.ticket_id);
      });
    }
  }

  /** R-BTN-67: when a bar with `release_holders` starts, every holder whose runner carries its tag
   *  and whose claim runs — or is about to run — a matching leg gets a `release` naming the bar's
   *  reason, once. */
  private lastBarCheck = -1;

  private releaseBarHolders(now: number) {
    const bars = this.c.admin.bars(null, now, false, this.lastBarCheck);
    const changed = new Set(bars.filter((b) => b.starts_at > this.lastBarCheck || (b.ends_at != null && b.ends_at <= now))
      .map((b) => b.repository_id));
    for (const repo of changed) this.c.noProgress?.settleRepository(repo);
    this.lastBarCheck = now;
    for (const b of bars.filter((x) => x.release_holders && (x.ends_at == null || x.ends_at > now))) {
      if (this.rows('SELECT 1 FROM owner_bars WHERE id = ? AND holders_released_at IS NULL', b.id).length === 0) continue;
      const held = this.rows<{ id: number; ticket_id: string; runner_id: number; leg: string | null; course_id: string | null; next_leg: string | null }>(
        `SELECT c.id, c.ticket_id, c.runner_id, c.leg, c.course_id, s.next_leg FROM claims c
         JOIN runner_tags t ON t.runner_id = c.runner_id AND t.tag = ?
         LEFT JOIN ticket_stations s ON s.ticket_id = c.ticket_id
         WHERE c.status = 'active' AND substr(c.ticket_id, 1, length(?) + 1) = ? || ':'`, b.tag, b.repository_id, b.repository_id);
      for (const c of held) {
        if (b.course !== '*' && b.course !== c.course_id) continue;
        const g = c.course_id ? this.stations.graph(b.repository_id, c.course_id) : null;
        const leg = c.leg ?? c.next_leg;
        if (b.legs.length && !(leg && b.legs.some((l) => (g ? resolveLeg(g, l) ?? l : l) === leg))) continue;
        this.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status) VALUES ('release', ?, ?, ?, ?, 'pending')`,
          JSON.stringify({ ticket_id: c.ticket_id, reason: b.reason, bar: b.id }), `bar:${b.id}`, c.runner_id, now);
      }
      this.exec('UPDATE owner_bars SET holders_released_at = ? WHERE id = ?', now, b.id);
    }
  }

  // ── the dashboard (§14: Running, Timeline, Needs you) ───────────────────────────────────

  running(now: number) {
    const active = this.rows<Row & Lease & { kind: string; api_lease_cap_at: number | null; claimed_at: number; last_activity_at: number | null }>(
      `SELECT c.id, c.ticket_id, c.runner_id, c.claimed_at, c.nonce, w.hostname, w.session_name, w.last_seen_at, w.last_activity_at,
              w.lease_timeout_ms, w.kind, c.api_lease_cap_at, wi.title, CASE WHEN w.kind != 'legacy' THEN ${CLAIM_LEASE_END_SQL} END AS reap_at,
              (SELECT l.leg FROM claim_legs l WHERE l.claim_id = c.id AND l.finished_at IS NULL AND l.abandoned_at IS NULL
                ORDER BY l.seq DESC LIMIT 1) AS leg,
              NULL AS session_url,
              EXISTS (SELECT 1 FROM claim_legs l WHERE l.claim_id = c.id AND l.finished_at IS NULL AND l.abandoned_at IS NULL AND l.session_url IS NOT NULL) AS has_session_link
       FROM claims c JOIN runners w ON w.id = c.runner_id LEFT JOIN tickets wi ON wi.id = c.ticket_id
       WHERE c.status = 'active' ORDER BY c.claimed_at`);
    // B-240: every active claim's events and activities in one query each, not two per claim —
    // each list in the order the per-claim read served it (events by `seq`; activities by
    // `started_at`, ties in insertion order).
    const ids = JSON.stringify(active.map((c) => c.id));
    const events = groupBy(this.forIds(ids,
      `SELECT claim_id, at, kind, actor, detail_json FROM events WHERE claim_id IN (SELECT value FROM json_each(?)) ORDER BY claim_id, seq`, ids));
    const activities = groupBy(this.forIds(ids,
      `SELECT claim_id, id, kind, label, started_at, ended_at, outcome, parent_id FROM activities
       WHERE claim_id IN (SELECT value FROM json_each(?)) ORDER BY claim_id, started_at, insertion_order`, ids));
    return active.map(({ api_lease_cap_at, has_session_link, lease_timeout_ms, ...c }) => {
      const lease = { ...c, api_lease_cap_at, lease_timeout_ms };
      const alive = isClaimLeaseLive(lease, now);
      return {
        ...c,
        lease_timeout_s: Math.round(lease_timeout_ms / 1000),
        session_link: !!has_session_link,
        alive,
        stalled: claimIsStalled(alive, now, c.claimed_at, c.last_activity_at),
        events: events.get(c.id as number) ?? [],
        activities: activities.get(c.id as number) ?? [],
      };
    });
  }

  /** One lane per alive runner over the last 24 h: its claims as bars, their leg runs and their
   *  activities. B-240: five queries whatever the lanes, claims and activities — the lanes, their
   *  claims in the window, those claims' leg runs, activities and transcripts — not one per lane,
   *  per claim and per activity; every list keeps the order the per-row reads served. */
  timeline(now: number) {
    const from = now - 24 * 3_600_000;
    // The live set through `runners_live` (0052), the few rows sorted by name — never the
    // name-ordered `runners_by_hostname` (0063), whose walk the planner would otherwise take
    // to escape the sort and read every runner ever registered (B-250 kept that bound).
    const lanes = this.rows<{ id: number; hostname: string; session_name: string }>(
      `SELECT id, hostname, session_name FROM runners INDEXED BY runners_live WHERE ${liveRunnerSql()} ORDER BY hostname, id`, now);
    // The window's claims (`claims_by_ended`, B-240: the active ones and those ended since
    // `from`), by `claimed_at`, ties by id.
    const laneIds = JSON.stringify(lanes.map((l) => l.id));
    const claims = groupBy(this.forIds(laneIds,
      `SELECT runner_id, id, ticket_id, claimed_at, ended_at, status, end_reason FROM claims
       WHERE (ended_at IS NULL OR ended_at >= ?) AND runner_id IN (SELECT value FROM json_each(?))
       ORDER BY runner_id, claimed_at, id`, from, laneIds), 'runner_id');
    const ids = JSON.stringify([...claims.values()].flat().map((c) => c.id));
    const runs = groupBy(this.forIds(ids,
      `SELECT claim_id, leg, started_at, finished_at, abandoned_at, session_url IS NOT NULL AS has_session_link FROM claim_legs
       WHERE claim_id IN (SELECT value FROM json_each(?)) ORDER BY claim_id, seq`, ids));
    const activities = groupBy(this.forIds(ids,
      `SELECT claim_id, id, kind, seq, label, started_at, ended_at, outcome, parent_id, detail_json FROM activities
       WHERE claim_id IN (SELECT value FROM json_each(?)) ORDER BY claim_id, started_at, insertion_order`, ids));
    // §6.8: a link built only from validated parts — the activity's own transcript, else the
    // session's; of several, the first stored (lowest id).
    const own = new Map<string, { repo: string; path: string }>();
    const session = new Map<number, { repo: string; path: string }>();
    for (const t of this.forIds<{ claim_id: number; activity_id: string | null; repo: string; path: string }>(ids,
      `SELECT claim_id, activity_id, repo, path FROM transcripts WHERE claim_id IN (SELECT value FROM json_each(?)) ORDER BY id`, ids)) {
      if (t.activity_id == null) {
        if (!session.has(t.claim_id)) session.set(t.claim_id, t);
      } else {
        const k = `${t.claim_id}\u0000${t.activity_id}`;
        if (!own.has(k)) own.set(k, t);
      }
    }
    return {
      from,
      to: now,
      lanes: lanes.map((l) => ({
        ...l,
        claims: (claims.get(l.id) ?? []).map((c) => ({
          ...c,
          runs: (runs.get(c.id) ?? []).map((r) => ({ leg: r.leg, started_at: r.started_at, ended_at: r.finished_at ?? r.abandoned_at ?? null, session_url: null, session_link: !!r.has_session_link })),
          activities: (activities.get(c.id) ?? []).map((a) => {
            const t = own.get(`${c.id}\u0000${a.id}`) ?? session.get(c.id as number);
            return { ...a, transcript_url: t ? transcriptUrl(t.repo, t.path) : null };
          }),
        })),
      })),
    };
  }

  /** R-BTN-10: the alarm notifies once per overdue end that named evidence. */
  flagUnconfirmed(now: number) {
    for (const c of this.rows<{ id: number; ticket_id: string }>(
      `SELECT id, ticket_id FROM claims INDEXED BY claims_unconfirmed_by_end
         WHERE status = 'completed' AND confirmed_at IS NULL
         AND ended_at <= ? AND COALESCE(ended_at_sha, '') != ''`, now - UNCONFIRMED_FLAG_MS)) {
      this.c.conditions.unconfirmed(c.ticket_id, c.id, now);
    }
  }

  /** Live course declarations below the minimum, or runners which declared no course. */
  staleSkills(now: number) {
    return this.rows<{ id: number; hostname: string; session_name: string; repository_id: string | null; course_id: string | null }>(
      `SELECT w.id, w.hostname, w.session_name, f.repository_id, f.course_id, f.version, k.min_runner_version
       FROM runners w JOIN runner_courses f ON f.runner_id = w.id
       JOIN courses k ON k.repository_id = f.repository_id AND k.id = f.course_id
       WHERE ${liveDeclaringRunnerSql} AND f.version < k.min_runner_version
       UNION ALL
       SELECT w.id, w.hostname, w.session_name, NULL, NULL, NULL, NULL FROM runners w
       WHERE ${liveDeclaringRunnerSql}
         AND NOT EXISTS (SELECT 1 FROM runner_courses f WHERE f.runner_id = w.id) AND EXISTS (SELECT 1 FROM courses)
       ORDER BY 1, 4, 5`, now, now);
  }

  runningDiagnostics(repo?: string) {
    return {
      unacknowledged_releases: this.rows<{ id: number; to_runner_id: number; ticket_id: string; sent_at: number; reap_deadline: number | null }>(`SELECT id, to_runner_id, payload_json->>'ticket_id' AS ticket_id, sent_at,
          delivered_at + ? AS reap_deadline FROM messages
        WHERE kind = 'release' AND status IN ('pending','delivered')
          AND (? IS NULL OR substr(payload_json->>'ticket_id', 1, length(?) + 1) = ? || ':') ORDER BY sent_at`, RELEASE_ACK_MS, repo ?? null, repo ?? null, repo ?? null),
      fence_pending: this.rows<{ id: number; ticket_id: string; hostname: string; fence_deadline: number }>(
        FENCE_DIAGNOSTICS_SQL, repo ?? null, repo ?? null, repo ?? null),
    };
  }

  claimDiagnostics(now: number) {
    return {
      ...this.runningDiagnostics(),
      stale_skills: this.staleSkills(now),
      // R-BTN-67: a leg an owner's required bar covers that the sync posts without the prefix.
      policy: this.rows(`SELECT n.ticket_id, n.leg, n.waiting_since FROM ticket_next_legs n WHERE n.state = 'waiting' AND n.waiting_on = 'policy' ORDER BY n.ticket_id, n.leg`),
      // R-BTN-63: the holder and the sync read a leg's bars differently; the sync's reading binds.
      // By `at`, then `seq`: `events_by_kind_at`'s order (B-235), so the window reads only its rows.
      bars_mismatch: this.rows(`SELECT e.claim_id, e.ticket_id, e.at, e.detail_json FROM events e WHERE e.kind = 'bars-mismatch' AND e.at > ? ORDER BY e.at, e.seq`, now - BARS_MISMATCH_LISTED_MS),
      held_items: this.rows<{ ticket_id: string; hold_reason: string | null; set_at: number }>(
        `SELECT ticket_id, hold_reason, set_at FROM ticket_overrides WHERE hold = 1 ORDER BY ticket_id`).map((h) => ({
        ...h,
        attempts: this.rows(`SELECT id, end_reason, ended_at, resume_json FROM claims WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id`,
          JSON.stringify(this.failedAttempts(h.ticket_id))),
      })),
    };
  }
}
