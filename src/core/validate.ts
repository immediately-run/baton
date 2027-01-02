import type { Backoff } from './backoff';
import type { RetryPolicy } from './attempts';
import { DECISION_ID, DECISION_TYPE_NAME, OWNER_QUESTION_SCHEMA, REVIEW_QUESTION_SCHEMA } from './decisionTypes';
export { DECISION_TYPE_NAME, OWNER_QUESTION_SCHEMA, REVIEW_QUESTION_SCHEMA } from './decisionTypes';
// validate.ts — every rule for untrusted runner and owner input (BATON_SPEC §10.4, §6.8, §6.9,
// §5). One module, called by every endpoint before any write (R3-1211); a value that fails is
// refused with `invalid-params` naming the field, never trimmed into shape.
import { BatonError, MIN_CLIENT, RECOMMENDED_CLIENT } from './http';
import { gitPointer, S3_POINTER } from './contractPointers';
import { HTTPS_POINTER, HTTPS_POINTER_MAX_LENGTH, POINTER_DIGEST, POINTER_MAX_LENGTH } from '../shared/contractPointerShapes.mjs';
import { END_DETAIL_MAX, FREE_TEXT_MAX, isFreeText } from './text';
import { COURSE_ID, RESOURCE_NAME } from './course';
import { CONDITION_TYPE, CONDITION_TYPE_MAX, RESTART_ID, SEVERITIES, isCoreOnly, restartFault } from './conditionTypes';
import type { WorkAttestation } from './attestations';
import { COVERAGE_MAX_MS, COVERAGE_MAX_REPOS, type CoverageValue } from '../shared/coverage';
import { parseSchemaId, VALUE_MAX_BYTES } from '../shared/schema.mjs';
import { CLIENT_VERSION_MAX, DIBBER_VERSION, compareVersions, isDibberVersion, parseDibberFormatVersion, parseVersion } from '../shared/versions.mjs';
import { MAX_CLAIMS_CAP, ROLES } from '../shared/vocabulary.mjs';
import type { RunnerProtocol } from '../shared/runnerProtocol';
import type { ForgeDispatch } from './ports';
import { isDependencyAnswerId } from './decisionTypes';
import { checkJoinTarget, type JoinTarget } from './legJoin';
import { isAccountId, isRosterSource, ROSTER_MAX_MEMBERS, ROSTER_TYPE, type RosterAttestation } from '../shared/roster';

export const MAX_FAULT_WINDOW_S = 86_400;

export const MAX_WEBHOOK_PUSHER = 100;

export function checkRunnerFaults(value: unknown) {
  const field = 'runner_faults';
  if (!isObj(value) || Object.keys(value).some((k) => k !== 'tickets' && k !== 'window_s')) bad(field, 'must be {tickets, window_s}');
  const { tickets, window_s } = value as Record<string, unknown>;
  if (typeof tickets !== 'number' || !Number.isInteger(tickets) || tickets < 2 || tickets > 100) bad(`${field}.tickets`, 'must be an integer from 2 to 100');
  if (typeof window_s !== 'number' || !Number.isInteger(window_s) || window_s < 1 || window_s > MAX_FAULT_WINDOW_S) bad(`${field}.window_s`, `must be an integer from 1 to ${MAX_FAULT_WINDOW_S}`);
  return { tickets, window_s };
}

export const DISPATCH_WORKFLOW = /^\.github\/workflows\/[A-Za-z0-9._-]{1,100}\.ya?ml$/;
const GITEA_DISPATCH_WORKFLOW = /^\.gitea\/workflows\/[A-Za-z0-9._-]{1,100}\.ya?ml$/;

export function checkUnblockedTrigger(value: unknown, forge: string, branch: string, dispatch: ForgeDispatch | null) {
  const trigger = checkForgeDispatch(value, 'unblocked_trigger', forge, branch, true);
  if (trigger.kind !== dispatch?.kind || (trigger.kind === 'gitlab-trigger' && dispatch.kind === 'gitlab-trigger' && trigger.project_id !== dispatch.project_id)) {
    bad('unblocked_trigger', 'must use the repository’s own dispatch target');
  }
  return trigger;
}

/** Only target metadata is accepted. Credentials are host configuration, never a field here. */
export function checkForgeDispatch(value: unknown, field: string, forge: string, branch: string, unblocked = false): ForgeDispatch & { workflow?: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad(field, 'must be a dispatch target');
  const t = value as Record<string, unknown>;
  const fields = (...allowed: string[]) => Object.keys(t).every((k) => k === 'kind' || allowed.includes(k));
  if (forge === 'github' && t.kind === 'github-app') {
    if (!unblocked && fields()) return { kind: t.kind };
    if (unblocked && fields('workflow') && typeof t.workflow === 'string' && DISPATCH_WORKFLOW.test(t.workflow)) return { kind: t.kind, workflow: t.workflow };
  }
  if (forge === 'gitlab' && t.kind === 'gitlab-trigger' && fields('project_id', 'ref') && typeof t.project_id === 'number'
      && Number.isSafeInteger(t.project_id) && t.project_id > 0 && t.ref === branch) return { kind: t.kind, project_id: t.project_id, ref: branch };
  if (forge === 'gitea' && t.kind === 'gitea' && fields('workflow', 'ref') && typeof t.workflow === 'string'
      && GITEA_DISPATCH_WORKFLOW.test(t.workflow) && t.ref === branch) return { kind: t.kind, workflow: t.workflow, ref: branch };
  return bad(field, 'must target this repository’s forge and default branch, using only dispatch fields');
}

/** §5: the harness's own session id, the rule `claim.sh --session` already applies. */
export const SESSION_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;
export const HOSTNAME = /^[A-Za-z0-9.-]{1,253}$/;
/** A forge host as B-182's `code_repos` names it: a lowercased DNS name with an optional port,
 *  validated as a `web_base`'s authority is (R-BTN-92) — no userinfo, no path, no dot-run. */
export const FORGE_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[1-9][0-9]{0,4})?$/;
/** An origin as the CLI's configuration names one (R-BTN-137, B-121): a Baton deployment's URL
 *  — scheme and authority, no path, query or fragment, no trailing slash. The OIDC `aud` is the
 *  origin verbatim (R-BTN-15), and `baton_url` (R-BTN-56) and homes.json's `origin` are one. */
export const ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(?::[1-9][0-9]{0,4})?$/;
/** R-BTN-138's id kind, as a `code_repos` entry stores it: a decimal string. */
export const FORGE_ID = /^[1-9][0-9]{0,19}$/;
export function checkForgeRepositoryId(value: unknown, field: string): string {
  return typeof value === 'string' && FORGE_ID.test(value) ? value : bad(field, 'must be a decimal forge repository id');
}
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const KEY_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
export const API_KEY_FINGERPRINT = /^bak_[0-9a-f]{16}$/;
/** A login link's token and a session's value: 32 random bytes, hex. */
export const SESSION_TOKEN = SHA256_HEX;
// The id forms of R-BTN-47, each spelled once.
const REPOSITORY_SRC = '[a-z][a-z0-9-]{0,39}';
const LOCAL_SRC = '[A-Za-z0-9][A-Za-z0-9._-]{0,63}';
/** A registered repository's id: `docs`. No colon, so a qualified id splits at its first. */
export const REPOSITORY_ID = new RegExp(`^${REPOSITORY_SRC}$`);
/** A course id (R-BTN-48), the form course files give their stations and legs (R-BTN-69); a
 *  §6.9 step kind has the same form (R-BTN-50). Spelled once, in the pure course.ts. */
export { COURSE_ID };
/** A GitHub repository, `owner/name` (R-BTN-47), and a branch name as a push names it (§6.3). */
export const GIT_REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** What `git check-ref-format --branch` allows, in short: no control, space, `~ ^ : ? * [ \`,
 *  no `..` or `@{`, at most 255 characters. A legal branch the hook asks about is never refused. */
export const GIT_BRANCH = /^(?!.*\.\.)(?!.*@\{)(?![/.])(?!.*[/.]$)[^\u0000-\u0020\u007f~^:?*[\\]{1,255}$/;
/** A course's `version` and a runner's declared one: non-negative, at most this. */
export const COURSE_VERSION_MAX = 1_000_000_000;
/** Courses in one registry, and courses one heartbeat declares (spec-silent, recorded on R3-1231). */
export const COURSES_MAX = 64;
/** A ticket's id in its home repository, as git writes it: `R3-1205` (R-BTN-47). */
export const LOCAL_ID = new RegExp(`^${LOCAL_SRC}$`);
/** A ticket's qualified id, `<repository>:<local>`: what Baton's API, events and dashboard use. */
export const TICKET_ID = new RegExp(`^(${REPOSITORY_SRC}):(${LOCAL_SRC})$`);
/** B-113 (§4.4): what one `depends_on` entry may be — a local id of the posting repository, or
 *  a ticket of another registered repository named by its qualified id (`baton:B-111`). `parent`
 *  and `blocked_by` stay local (§3.1, R-BTN-47). */
export const DEPENDENCY_ID = new RegExp(`^(?:${REPOSITORY_SRC}:${LOCAL_SRC}|${LOCAL_SRC})$`);
/** A qualified ticket id and its two halves. Every caller holds an id `TICKET_ID` accepted. */
export const qualify = (repository: string, local: string) => `${repository}:${local}`;
export const repositoryOf = (ticketId: string) => ticketId.slice(0, ticketId.indexOf(':'));
export const localOf = (ticketId: string) => ticketId.slice(ticketId.indexOf(':') + 1);

/** A repository named by a runner or the owner (`?repository=`, a cutover, a held accept). */
export function checkRepositoryId(v: unknown, field = 'repository'): string {
  if (typeof v !== 'string' || !REPOSITORY_ID.test(v)) throw new BatonError('invalid-params', `${field}: must be a repository id`);
  return v;
}
const MODEL = /^[A-Za-z0-9._/:-]{1,200}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A typed holding (R-BTN-174, B-104): `<type>:<value>` — the type a course type such as `key`,
 * the value a name's constant alphabet, the whole at most the constant's 128. The ONE home
 * of the pattern (round 1, B11): every reader of a holding's shape imports it, and the grant
 * site composes its `<type>:*` wildcard from the same pieces.
 */
export const HOLDING_TYPE = '[a-z][a-z0-9-]{0,31}';
export const HOLDING_VALUE = '[A-Za-z0-9:._/@-]{1,128}';
const HOLDING = new RegExp(`^${HOLDING_TYPE}:${HOLDING_VALUE}$`);
export { HOLDING };
/** A declared or provided capability's shape (R-BTN-121). */
export const isCapabilityName = (c: string) => NAME.test(c) || HOLDING.test(c);
const ACTIVITY_ID = /^[A-Za-z0-9._:-]{1,64}$/;
/** §6.8: a transcript path — no `..` segment is checked separately. */
const TRANSCRIPT_PATH = /^[A-Za-z0-9._/-]{1,256}$/;

/** R-BTN-60: a tag — a short course-defined string (`family:glm`, `model:opencode-go/qwen3.8-max`)
 *  core compares and never reads; the same form wherever one is posted, declared or barred. */
export const TAG = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
/** Tags one heartbeat declares, or one advance bars (spec-silent, recorded on R3-1232). */
export const TAGS_MAX = 64;

export const ACTIVITY_KINDS = ['orient', 'implement', 'local-verify', 'open-pr', 'push', 'ci-wait', 'review-round', 'reviewer',
  'fix-findings', 'adjudicate', 'merge', 'reconcile', 'status-write', 'decision-packet', 'other'] as const;
export const OUTCOMES = ['succeeded', 'failed', 'cancelled', 'abandoned'] as const;

export const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown) => Number.isInteger(v);
const isTime = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;

/** R-BTN-155: compare only ASCII addresses, without silently trimming or Unicode folding. */
export function accessEmail(value: unknown): string | null {
  const address = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
  return typeof value === 'string' && address.test(value) ? value.toLowerCase() : null;
}

/** R-BTN-155: one email/fingerprint pair per line; a bad line invalidates the whole binding. */
export function parseAccessIdentities(text: string): Map<string, string> {
  const identities = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[ \t]+|[ \t]+$/g, '');
    if (!line) continue;
    const [address, fingerprint, ...extra] = line.split(/[ \t]+/);
    const email = accessEmail(address);
    if (!email || !fingerprint || extra.length || !(KEY_FINGERPRINT.test(fingerprint) || API_KEY_FINGERPRINT.test(fingerprint)) || identities.has(email)) {
      throw new BatonError('unavailable', 'ACCESS_IDENTITIES has a malformed or duplicate line');
    }
    identities.set(email, fingerprint);
  }
  return identities;
}

export function checkLogin(body: unknown): { token: string } | { access: true } {
  if (isObj(body) && Object.keys(body).length === 1) {
    if (body.access === true) return { access: true };
    if (typeof body.token === 'string' && SESSION_TOKEN.test(body.token)) return { token: body.token };
  }
  return bad('body', 'send exactly one of the link token or access: true');
}

/** §10.4's free text: at most 500 characters, no control characters, none of `< > { }`. */
export function freeText(v: unknown, field: string, max = FREE_TEXT_MAX): string {
  if (!isFreeText(v, max)) {
    bad(field, `must be 1–${max} characters with no control characters and none of < > { }`);
  }
  return v as string;
}

export const OUTSIDE_NEEDS_MAX = 32;
export type OutsideNeed = { kind: 'person'; text: string } | { kind: 'release'; text: string; met: boolean };
export type LegNeed = { kind: OutsideNeed['kind']; text: string };

export function checkLegNeeds(v: unknown): LegNeed[] {
  if (!Array.isArray(v) || !v.length || v.length > OUTSIDE_NEEDS_MAX) {
    return bad('needs', `must contain 1 to ${OUTSIDE_NEEDS_MAX} outside needs`);
  }
  return Array.from(v as unknown[], (n, i) => {
    if (!isObj(n) || Object.keys(n).some((key) => key !== 'kind' && key !== 'text')
      || !checkOutsideNeed(n.kind === 'release' ? { ...n, met: false } : n)) {
      return bad(`needs[${i}]`, 'must be a person or exact release need with bounded plain text and no met field');
    }
    return n as LegNeed;
  });
}

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const RELEASE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;
const GO_DOMAIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const GO_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;
// Git refname restrictions, in addition to the plain-text bound on the whole spec.
const INVALID_TAG_CHAR = /[ ~^:?*[\\]/;

export type ReleaseSpec = { source: 'npm' | 'go' | 'repo'; name: string; version: string };

export function releaseSpec(text: unknown): ReleaseSpec | null {
  if (!isFreeText(text, 128)) return null;
  const colon = text.indexOf(':');
  const source = colon < 0 ? 'npm' : text.slice(0, colon);
  const value = text.slice(colon + 1);
  // An arena id cannot contain '@', but an exact tag (or scoped npm name) can.
  const at = source === 'repo' ? value.indexOf('@') : value.lastIndexOf('@');
  if (at <= 0) return null;
  const name = value.slice(0, at);
  const version = value.slice(at + 1);
  if (source === 'npm' && NPM_NAME.test(name) && RELEASE_VERSION.test(version)) return { source, name, version };
  if (source === 'go') {
    const [domain, ...path] = name.split('/');
    if (GO_DOMAIN.test(domain) && path.every((s) => GO_SEGMENT.test(s) && !s.endsWith('.'))
      && version.startsWith('v') && RELEASE_VERSION.test(version.slice(1))) return { source, name, version };
  }
  if (source === 'repo' && REPOSITORY_ID.test(name) && !INVALID_TAG_CHAR.test(version)
    && !version.includes('..') && version.split('/').every((s) => s && !s.startsWith('.') && !s.endsWith('.lock'))
    && !version.endsWith('.')) return { source, name, version };
  return null;
}

export function checkOutsideNeed(v: unknown): v is OutsideNeed {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const n = v as Record<string, unknown>;
  if (!isFreeText(n.text, 128) || !n.text.trim()) return false;
  if (n.kind === 'person') return Object.keys(n).every((k) => k === 'kind' || k === 'text');
  return n.kind === 'release' && typeof n.met === 'boolean' && releaseSpec(n.text) !== null
    && Object.keys(n).every((k) => k === 'kind' || k === 'text' || k === 'met');
}

export function checkNeedMet(v: unknown): { index: number; text: string } {
  if (!isObj(v)) bad('body', 'must be an object');
  const { index, text } = v as Record<string, unknown>;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > OUTSIDE_NEEDS_MAX) {
    return bad('index', `must be an integer from 1 to ${OUTSIDE_NEEDS_MAX}`);
  }
  const need = { kind: 'person', text };
  if (!checkOutsideNeed(need)) {
    return bad('text', 'must be valid person need text');
  }
  return { index, text: need.text };
}

const optional = <T>(v: unknown, check: (v: unknown) => T): T | undefined => (v === undefined || v === null ? undefined : check(v));
const matches = (re: RegExp, field: string) => (v: unknown) => (typeof v === 'string' && re.test(v) ? v : bad(field, `must match ${re}`));

/** §11.3 R-BTN-197 (B-254): `admin settings set --recommended-client` — null to clear back to
 *  the code's `RECOMMENDED_CLIENT`, else a semver at or above it, and short as a client's own
 *  statement is (§13.3 R-BTN-33: the header echoes it, so it is bounded like the client's). An
 *  administrator may raise the recommendation, never lower it below what the deployed code
 *  itself recommends. */
export function checkRecommendedClient(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== 'string' || parseVersion(v) == null) bad('recommended_client', 'must be null or a semver, like 0.1.6');
  if ((v as string).length > CLIENT_VERSION_MAX) bad('recommended_client', `must be at most ${CLIENT_VERSION_MAX} characters`);
  if (compareVersions(v as string, RECOMMENDED_CLIENT) < 0) {
    bad('recommended_client', `must be at or above the code's recommended ${RECOMMENDED_CLIENT} — an administrator may raise the recommendation, never lower it`);
  }
  return v as string;
}

// ── the heartbeat (§11) ──────────────────────────────────────────────────────────────────

export interface CapabilityWithdrawal {
  capability: string;
  reason: string;
  probe_at: number;
}

export function isCapabilityWithdrawal(value: unknown): value is CapabilityWithdrawal {
  return isObj(value) && typeof value.capability === 'string' && isCapabilityName(value.capability)
    && isFreeText(value.reason, 200) && Number.isSafeInteger(value.probe_at) && Number(value.probe_at) >= 0;
}

export interface Heartbeat {
  withdrawn: CapabilityWithdrawal[];
  hostname: string;
  session_name: string;
  secret_hash?: string;
  rekey?: boolean;
  harness: string;
  kind: 'vm' | 'local' | 'cloud';
  model_id?: string;
  /** B-142: the model tables' fields are gone and read nowhere — a heartbeat still carrying
   *  `model_provider_id`, `billing`, `usage` or `rate_limits` is accepted with them ignored,
   *  until no registered runner posts them. */
  capabilities: string[];
  protocol?: RunnerProtocol;
  /** R-BTN-60: course-defined strings the tag gate matches. */
  tags: string[];
  /** R-BTN-107: how the runner isolates a leg — `process` (the default), `attached` or `session`. */
  isolation: 'attached' | 'process' | 'session';
  /** R-BTN-107 (B-429): the capabilities the runner's executor provides; none from a sidecar. */
  provides: string[];
  lease_timeout_s: number;
  /** The courses the runner's checkouts run, at their versions (R-BTN-22, R-BTN-48): rule 9. */
  courses: { repository: string; course: string; version: number }[];
  last_activity_at?: number;
  test_harness: boolean;
  /** R-BTN-19 (B-188): the reaped claims the sidecar has fenced — one entry per claim. */
  fenced: { claim_id: number }[];
  /** R-BTN-4 (B-188): how many claims the runner can run at once, clamped to [1, 32]. */
  concurrency: number;
  transcripts: TranscriptReport[];
  transcript_refusals: { index: number; code: string; message: string }[];
  /** R-BTN-103: the repositories and `asks` this session delivers notices for, as a runner courier,
   *  and the entries refused as malformed. Undefined only when the field was omitted. */
  couriers?: { entries: { repository: string; asks: string[] }[]; refused: { repository: string; code: string }[] };
  legacy_protection: boolean;
  /** R-BTN-113 (B-234): the running leg's session link, as the runner holds it. Shape-checked
   *  here only as a bounded string; the heartbeat drops one that fails the link rule (https, no
   *  userinfo, an allowlisted host) and logs it, never refusing the beat. */
  session_url?: string;
  /** R-BTN-113 (B-188): each claim's running leg's session link, by claim — a runner holding
   *  several claims names which. Malformed entries are skipped, never a refused beat. */
  session_urls: { claim_id: number; url: string }[];
  /** R-BTN-113 (B-459): each claim's running leg's Spotter target — `mux`, the multiplexer's id,
   *  and `aud`, its run's nonce — the join Baton signs names (`leg.join`). The lone claim's may
   *  come bare, as `session_url` does. A malformed one is dropped and the answer says so; it
   *  never refuses the beat. */
  session_joins: { claim_id: number; mux: string; aud: string }[];
  session_join?: JoinTarget;
  /** Set when a `session_join` or `session_joins` entry was malformed and dropped. */
  session_join_dropped?: string;
  /** §7.5 R-BTN-90: the `claim_legs.seq` of the run whose script just returned — the finishing
   *  half's word, sent out of cadence before validation, `close` or any wait. Shape-checked
   *  only as a positive integer; a heartbeat is never refused for it. */
  leg_finished?: number;
  /** R-BTN-90 (B-188): `leg_finished` by claim — a run's seq is numbered within its claim, so a
   *  runner holding several names which. Malformed entries are skipped, never a refused beat. */
  legs_finished: { claim_id: number; seq: number }[];
  legs_ready: { claim_id: number; seq: number; ready_at: number }[];
  /** B-253 (R-BTN-72): the runner's own statement about itself — its `cli` key names the CLI's
   *  pinning. Opaque to Baton beyond its size: shape-checked here, stored as received, and
   *  gated on by nothing. */
  profile?: Record<string, unknown>;
  reports: RunnerReport[];
}

export const REPORT_HORIZON_MS = 6 * 3_600_000;
export const REPORT_KEYS_MAX = 16;
export type RunnerReport = { key: string; payload: string } & ({ claim_id: number } | { repository: string });

function checkReports(raw: unknown): RunnerReport[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > REPORT_KEYS_MAX) bad('reports', `must be a list of at most ${REPORT_KEYS_MAX} reports`);
  return (raw as unknown[]).map((value, i) => {
    const at = `reports[${i}]`;
    if (!isObj(value)) bad(at, 'must be an object');
    const r = value as Record<string, unknown>;
    const key = r.key === undefined ? '' : matches(SESSION_NAME, `${at}.key`)(r.key);
    const payload = boundedJson(r.payload, `${at}.payload`);
    if (r.claim_id === undefined) return { key, payload, repository: checkRepositoryId(r.repository, `${at}.repository`) };
    if (!Number.isSafeInteger(r.claim_id) || Number(r.claim_id) < 1 || r.repository !== undefined) bad(at, 'must name a claim_id or repository, not both');
    return { key, payload, claim_id: Number(r.claim_id) };
  });
}

export interface TranscriptReport { index?: number; repo: string; path: string; role: 'session' | 'subagent'; activity_id?: string; pushed_at?: number; claim_id?: number; refused_run?: string }

/** §6.6 R-BTN-9: the runner declares its lease timeout, clamped to [900, 86400] s, default 900. */
export const clampLease = (s: unknown) => (typeof s === 'number' && Number.isFinite(s) ? Math.min(86400, Math.max(900, Math.round(s))) : 900);

/** R-BTN-4: the runner's declared `concurrency`, clamped to [0, 32], default 1 — clamped, never
 *  refused, since a refused heartbeat would stop `last_seen_at` and get a live runner reaped. */
export const clampConcurrency = (n: unknown) => (isInt(n) ? Math.min(MAX_CLAIMS_CAP, Math.max(0, n as number)) : 1);

/** R-BTN-107: the isolation modes a heartbeat may declare. */
export const ISOLATIONS: readonly Heartbeat['isolation'][] = ['attached', 'process', 'session'];

/** Shared by the heartbeat boundary and the runner before it adopts a new declaration. */
export function checkDeclaredCourses(rawCourses: unknown): Heartbeat['courses'] {
  if (!Array.isArray(rawCourses) || rawCourses.length > COURSES_MAX) bad('courses', `must be a list of at most ${COURSES_MAX}`);
  const declaredCourses = new Set<string>();
  return (rawCourses as unknown[]).map((c, i) => {
    if (!isObj(c)) bad(`courses[${i}]`, 'must be an object');
    const x = c as Record<string, unknown>;
    const repository = checkRepositoryId(x.repository, `courses[${i}].repository`);
    const course = matches(COURSE_ID, `courses[${i}].course`)(x.course);
    if (!isInt(x.version) || (x.version as number) < 0 || (x.version as number) > COURSE_VERSION_MAX) bad(`courses[${i}].version`, 'must be a non-negative integer');
    if (declaredCourses.has(`${repository}:${course}`)) bad(`courses[${i}]`, `repeats ${repository}:${course}`);
    declaredCourses.add(`${repository}:${course}`);
    return { repository, course, version: x.version as number };
  });
}

function checkRunnerProtocol(raw: unknown): RunnerProtocol {
  if (!isObj(raw)) bad('protocol', 'must be an object');
  const { leg_kinds, output_schemas } = raw as Record<string, unknown>;
  if (!Array.isArray(leg_kinds) || leg_kinds.length > 32 || !leg_kinds.every((v) => typeof v === 'string' && COURSE_ID.test(v))) {
    bad('protocol.leg_kinds', 'must be a list of at most 32 leg kind names');
  }
  if (!Array.isArray(output_schemas) || output_schemas.length > 128 || !output_schemas.every((v) => isProtocolEntry(v) && parseSchemaId(v)?.prefix === 'std')) {
    bad('protocol.output_schemas', 'must be a list of at most 128 standard schema ids');
  }
  return { leg_kinds: [...new Set(leg_kinds as string[])].sort(), output_schemas: [...new Set(output_schemas as string[])].sort() };
}

export function checkHeartbeatActivity(at: number | undefined, startedAt: number, latestAt: number): number | undefined {
  return at !== undefined && at >= startedAt && at <= latestAt ? at : undefined;
}

export function checkHeartbeat(body: unknown, transcriptRepos: string[]): Heartbeat {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  const hostname = matches(HOSTNAME, 'hostname')(b.hostname);
  const session_name = matches(SESSION_NAME, 'session_name')(b.session_name);
  const secret_hash = optional(b.secret_hash, matches(SHA256_HEX, 'secret_hash'));
  if (b.rekey !== undefined && typeof b.rekey !== 'boolean') bad('rekey', 'must be a boolean');
  const harness = matches(NAME, 'harness')(b.harness);
  if (b.kind !== 'vm' && b.kind !== 'local' && b.kind !== 'cloud') bad('kind', "must be 'vm', 'local' or 'cloud'");
  const model_id = optional(b.model_id, matches(MODEL, 'model_id'));
  // B-104 (R-BTN-174): a declaration may hold a typed holding — `<type>:<value>`, R-BTN-121's
  // labels — beside the legacy names. Shape only: a holding is the runner's own statement,
  // checked by nothing (§11.1's refusal deleted), bounded at matching by the grant.
  if (!Array.isArray(b.capabilities) || !b.capabilities.every((c) => typeof c === 'string' && (NAME.test(c) || HOLDING.test(c)))) bad('capabilities', 'must be a list of capability, role or holding names');
  const capabilities = [...new Set(b.capabilities as string[])];
  const protocol = b.protocol === undefined ? undefined : checkRunnerProtocol(b.protocol);
  const rawTags = b.tags ?? [];
  if (!Array.isArray(rawTags) || rawTags.length > TAGS_MAX || !rawTags.every((t) => typeof t === 'string' && TAG.test(t))) bad('tags', `must be a list of at most ${TAGS_MAX} tags`);
  const tags = [...new Set(rawTags as string[])];
  // R-BTN-22: the skills version is each course's version, declared per course; a sidecar that
  // still sends `skills_version` is not refused for it.
  const courses = checkDeclaredCourses(b.courses ?? []);
  if (b.test_harness !== undefined && typeof b.test_harness !== 'boolean') bad('test_harness', 'must be a boolean');
  if (b.isolation !== undefined && !ISOLATIONS.includes(b.isolation as Heartbeat['isolation'])) bad('isolation', `must be one of ${ISOLATIONS.join(', ')}`);
  // R-BTN-107: the executor's own statement, matched by name like a declared capability. A
  // `runner:` name comes only from the runner's own code (R-BTN-133).
  if (b.executor !== undefined && !isObj(b.executor)) bad('executor', 'must be an object');
  const provides = (b.executor as Record<string, unknown> | undefined)?.provides ?? [];
  const withdrawn = b.withdrawn === undefined ? [] : b.withdrawn;
  if (!Array.isArray(withdrawn) || withdrawn.length > 192 || !withdrawn.every(isCapabilityWithdrawal)
    || new Set(withdrawn.map((entry) => entry.capability)).size !== withdrawn.length) {
    bad('withdrawn', 'must be at most 192 distinct {capability, reason, probe_at} entries with bounded free text and epoch milliseconds');
  }
  if (!Array.isArray(provides) || provides.length > 64 || !provides.every((c) => typeof c === 'string' && isCapabilityName(c) && !c.startsWith('runner:'))) {
    bad('executor.provides', 'must be a list of at most 64 capability names, none of them runner: names');
  }
  const transcripts = (b.transcripts ?? []) as unknown[];
  if (!Array.isArray(transcripts) || transcripts.length > 50) bad('transcripts', 'must be a list of at most 50');
  // R-BTN-113: the link itself is judged at the heartbeat, which drops and logs one that fails
  // the rule (https, no userinfo, an allowlisted host) rather than refusing the beat — so this
  // only bounds the field's size, keeping a hostile megabyte out of the log that follows.
  const session_url = typeof b.session_url === 'string' && b.session_url.length <= 4096 ? b.session_url : undefined;
  // R-BTN-90: the finished run's seq — read as absent when it is not one (a heartbeat is never
  // refused for it, §6.8); the finishing half below judges it against the claim's running run.
  const leg_finished = isInt(b.leg_finished) && (b.leg_finished as number) > 0 ? b.leg_finished as number : undefined;
  // R-BTN-113 (B-188): one link per claim; the same bounds as `session_url`, a malformed entry skipped.
  const session_urls = (Array.isArray(b.session_urls) ? (b.session_urls as unknown[]).slice(0, MAX_CLAIMS_CAP) : [])
    .filter((e): e is { claim_id: number; url: string } => isObj(e) && isInt((e as Record<string, unknown>).claim_id)
      && typeof (e as Record<string, unknown>).url === 'string' && ((e as Record<string, unknown>).url as string).length <= 4096)
    .map((e) => ({ claim_id: e.claim_id, url: e.url }));
  // R-BTN-113 (B-459): the running legs' Spotter targets, each `{mux, aud}` exactly as Spotter's
  // configuration has them (JOIN_MUX, JOIN_AUD); a malformed one is dropped, never stored, and
  // the answer names that one was — a refused beat would get a live runner reaped.
  let session_join_dropped: string | undefined;
  const dropJoin = () => { session_join_dropped = 'a session_join must be {mux, aud}: mux at most 128 of [A-Za-z0-9._-], aud 64 lowercase hex'; };
  let session_join: JoinTarget | undefined;
  if (b.session_join !== undefined) session_join = checkJoinTarget(b.session_join) ?? (dropJoin(), undefined);
  const session_joins: Heartbeat['session_joins'] = [];
  if (b.session_joins !== undefined && !Array.isArray(b.session_joins)) dropJoin();
  for (const e of Array.isArray(b.session_joins) ? (b.session_joins as unknown[]).slice(0, MAX_CLAIMS_CAP) : []) {
    const r = isObj(e) ? e as Record<string, unknown> : null;
    const target = r && isInt(r.claim_id) ? checkJoinTarget({ mux: r.mux, aud: r.aud }) : null;
    if (r && target && Object.keys(r).every((k) => k === 'claim_id' || k === 'mux' || k === 'aud')) session_joins.push({ claim_id: r.claim_id as number, ...target });
    else dropJoin();
  }
  // B-253 (R-BTN-72): the profile is the runner's own statement, opaque — bounded only, so a
  // hostile megabyte stays out of the row it is stored in. The pinning it reports is never a
  // refusal: an unpinned runner is warned about, not stopped.
  let profile: Record<string, unknown> | undefined;
  if (b.profile !== undefined) {
    if (!isObj(b.profile)) bad('profile', 'must be a JSON object');
    else if (JSON.stringify(b.profile).length > 4096) bad('profile', 'must serialize to at most 4096 characters');
    else profile = b.profile;
  }
  return {
    hostname,
    session_name,
    secret_hash,
    rekey: b.rekey === true,
    harness,
    kind: b.kind as Heartbeat['kind'],
    model_id,
    capabilities,
    protocol,
    tags,
    provides: [...new Set(provides as string[])].sort(),
    withdrawn: (withdrawn as CapabilityWithdrawal[]).map(({ capability, reason, probe_at }) => ({ capability, reason, probe_at }))
      .sort((a, b) => a.capability.localeCompare(b.capability)),
    isolation: (b.isolation ?? 'process') as Heartbeat['isolation'],
    lease_timeout_s: clampLease(b.lease_timeout_s),
    courses,
    last_activity_at: isTime(b.last_activity_at) ? b.last_activity_at as number : undefined,
    test_harness: b.test_harness === true,
    fenced: checkFenced(b.fenced),
    couriers: b.couriers === undefined ? undefined : checkCouriers(b.couriers),
    legacy_protection: Object.hasOwn(b, 'protection'),
    session_url,
    session_urls,
    session_joins,
    ...(session_join ? { session_join } : {}),
    ...(session_join_dropped ? { session_join_dropped } : {}),
    concurrency: clampConcurrency(b.concurrency),
    leg_finished,
    legs_finished: (Array.isArray(b.legs_finished) ? (b.legs_finished as unknown[]).slice(0, MAX_CLAIMS_CAP) : [])
      .filter((e): e is { claim_id: number; seq: number } => isObj(e) && isInt((e as Record<string, unknown>).claim_id)
        && isInt((e as Record<string, unknown>).seq) && ((e as Record<string, unknown>).seq as number) > 0)
      .map((e) => ({ claim_id: e.claim_id, seq: e.seq })),
    legs_ready: (Array.isArray(b.legs_ready) ? (b.legs_ready as unknown[]).slice(0, MAX_CLAIMS_CAP) : [])
      .filter((e): e is Heartbeat['legs_ready'][number] => isObj(e) && Number.isSafeInteger(e.claim_id)
        && Number(e.claim_id) > 0 && Number.isSafeInteger(e.seq) && Number(e.seq) > 0
        && Number.isSafeInteger(e.ready_at) && Number(e.ready_at) >= 0)
      .map(({ claim_id, seq, ready_at }) => ({ claim_id, seq, ready_at })),
    profile,
    reports: checkReports(b.reports),
    // One bad pointer is refused on its own and reported, never the heartbeat (§6.8): a failed
    // heartbeat would stop last_seen_at and get a live runner reaped.
    ...splitTranscripts(transcripts, transcriptRepos),
  };
}

function splitTranscripts(list: unknown[], allowed: string[]) {
  const ok: TranscriptReport[] = [];
  const transcript_refusals: { index: number; code: string; message: string }[] = [];
  list.forEach((t, i) => {
    try {
      ok.push({ ...checkTranscript(t, `transcripts[${i}]`, allowed), index: i });
    } catch (e) {
      if (!(e instanceof BatonError)) throw e;
      transcript_refusals.push({ index: i, code: e.code, message: e.message });
    }
  });
  return { transcripts: ok, transcript_refusals };
}

/** §9: an acknowledgement's optional reply — `{text}`, free text (§10.4). */
export function checkAck(body: unknown): { text: string | null } | null {
  if (body === null || body === undefined) return null;
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const reply = (body as Record<string, unknown>).reply;
  if (reply === undefined || reply === null) return null;
  if (!isObj(reply)) bad('reply', 'must be an object');
  const text = (reply as Record<string, unknown>).text;
  return { text: text === undefined || text === null ? null : freeText(text, 'reply.text') };
}

/** §6.8: a transcript pointer — an allow-listed repo and a safe path with no `..` segment. */
export function checkTranscript(t: unknown, field: string, allowed: string[]): TranscriptReport {
  if (!isObj(t)) bad(field, 'must be an object');
  const x = t as Record<string, unknown>;
  if (typeof x.repo !== 'string' || !allowed.includes(x.repo)) bad(`${field}.repo`, `must be one of ${allowed.join(', ')}`);
  if (typeof x.path !== 'string' || !TRANSCRIPT_PATH.test(x.path) || x.path.split('/').some((seg) => seg === '..' || seg === '')) {
    bad(`${field}.path`, 'must be a relative path of [A-Za-z0-9._/-] with no empty or .. segment');
  }
  const role = x.role ?? 'session';
  if (role !== 'session' && role !== 'subagent') bad(`${field}.role`, "must be 'session' or 'subagent'");
  if (x.pushed_at !== undefined && !isTime(x.pushed_at)) bad(`${field}.pushed_at`, 'must be epoch ms');
  if (x.claim_id !== undefined && !isInt(x.claim_id)) bad(`${field}.claim_id`, 'must be a claim id');
  if (x.refused_run !== undefined) {
    if (typeof x.refused_run !== 'string' || x.claim_id === undefined) bad(`${field}.refused_run`, 'must be a run id with claim_id');
    if (!/^r_[0-9A-HJKMNP-TV-Z]{26}$/.test(x.refused_run as string)) bad('run', 'must be a leg run id');
  }
  return { repo: x.repo as string, path: x.path as string, role: role as TranscriptReport['role'], activity_id: optional(x.activity_id, matches(ACTIVITY_ID, `${field}.activity_id`)), pushed_at: x.pushed_at as number | undefined,
    ...(x.claim_id !== undefined ? { claim_id: x.claim_id as number } : {}),
    ...(typeof x.refused_run === 'string' ? { refused_run: x.refused_run } : {}) };
}

// ── activities (§6.9) ────────────────────────────────────────────────────────────────────

export interface ActivityReport {
  id: string;
  claim_id: number | null;
  parent_id?: string;
  call_id?: string;
  kind: (typeof ACTIVITY_KINDS)[number];
  seq?: number;
  label?: string;
  source: 'skill' | 'hook';
  started_at: number;
  ended_at?: number;
  outcome?: (typeof OUTCOMES)[number];
  detail?: Record<string, unknown>;
}

const NUM = 'number';
const BOOL = 'boolean';
const PR = 'pr';
const TEXT = 'text';
type FieldType = typeof NUM | typeof BOOL | typeof PR | typeof TEXT;
const COMMON: Record<string, FieldType> = { pr: PR, exit_code: NUM, note: TEXT };
/** §10.4: per kind, the detail keys allowed and their types; any other key is refused. */
export const DETAIL_SCHEMAS: Record<string, Record<string, FieldType>> = {
  orient: { ...COMMON },
  implement: { ...COMMON },
  'local-verify': { ...COMMON, passed: BOOL },
  'open-pr': { ...COMMON },
  push: { ...COMMON, branch: TEXT, sha: TEXT },
  'ci-wait': { ...COMMON, conclusion: TEXT },
  'review-round': { ...COMMON, findings: NUM, blocking: NUM, should_fix: NUM, nit: NUM },
  reviewer: { ...COMMON, agent: TEXT, model: TEXT, substituted_for: TEXT, findings: NUM, blocking: NUM },
  'fix-findings': { ...COMMON, fixed: NUM, argued: NUM },
  adjudicate: { ...COMMON, reproduced: BOOL },
  merge: { ...COMMON, sha: TEXT },
  reconcile: { ...COMMON, archived: NUM },
  'status-write': { ...COMMON, status: TEXT, item: TEXT },
  'decision-packet': { ...COMMON, item: TEXT },
  other: { ...COMMON },
};

export function checkDetail(kind: string, detail: unknown, field: string): Record<string, unknown> | undefined {
  if (detail === undefined || detail === null) return undefined;
  if (!isObj(detail)) bad(field, 'must be an object');
  if (JSON.stringify(detail).length > 2048) bad(field, 'is over 2 KB');
  const schema = DETAIL_SCHEMAS[kind];
  for (const [k, v] of Object.entries(detail as object)) {
    const type = schema[k];
    if (!type) bad(`${field}.${k}`, `is not a ${kind} detail key (${Object.keys(schema).join(', ')})`);
    if (type === NUM && (typeof v !== 'number' || !Number.isFinite(v))) bad(`${field}.${k}`, 'must be a number');
    if (type === BOOL && typeof v !== 'boolean') bad(`${field}.${k}`, 'must be a boolean');
    // The shape here; whose pull request it is — the claim's home repository or one of its
    // `repos:`, by R-BTN-92's link rule — is checked where the claim is known (RunnerApi).
    if (type === PR && (typeof v !== 'string' || v.length > 1000 || !v.startsWith('https://'))) bad(`${field}.${k}`, 'must be a pull request URL');
    if (type === TEXT) freeText(v, `${field}.${k}`, 200);
  }
  return detail as Record<string, unknown>;
}

export function checkActivity(a: unknown, field: string): ActivityReport {
  if (!isObj(a)) bad(field, 'must be an object');
  const x = a as Record<string, unknown>;
  const id = matches(ACTIVITY_ID, `${field}.id`)(x.id);
  if (!ACTIVITY_KINDS.includes(x.kind as never)) bad(`${field}.kind`, `must be one of ${ACTIVITY_KINDS.join(', ')}`);
  const kind = x.kind as ActivityReport['kind'];
  if (x.source !== 'skill' && x.source !== 'hook') bad(`${field}.source`, "must be 'skill' or 'hook'");
  const claim_id = x.claim_id ?? null;
  if (claim_id !== null && (!isInt(claim_id) || (claim_id as number) <= 0)) bad(`${field}.claim_id`, 'must be a claim id or null');
  if (claim_id === null && kind !== 'orient') bad(`${field}.claim_id`, "is required for every kind but 'orient'");
  if (!isTime(x.started_at)) bad(`${field}.started_at`, 'must be epoch ms');
  if ((x.ended_at === undefined) !== (x.outcome === undefined)) bad(`${field}`, 'ended_at and outcome come together');
  if (x.ended_at !== undefined && !isTime(x.ended_at)) bad(`${field}.ended_at`, 'must be epoch ms');
  if (x.outcome !== undefined && !OUTCOMES.includes(x.outcome as never)) bad(`${field}.outcome`, `must be one of ${OUTCOMES.join(', ')}`);
  if (x.seq !== undefined && (!isInt(x.seq) || (x.seq as number) < 1 || (x.seq as number) > 3)) bad(`${field}.seq`, 'must be 1–3');
  return {
    id,
    claim_id: claim_id as number | null,
    parent_id: optional(x.parent_id, matches(ACTIVITY_ID, `${field}.parent_id`)),
    call_id: optional(x.call_id, matches(/^[A-Za-z0-9._:-]{1,128}$/, `${field}.call_id`)),
    kind,
    seq: x.seq as number | undefined,
    label: optional(x.label, (v) => freeText(v, `${field}.label`)),
    source: x.source as ActivityReport['source'],
    started_at: x.started_at as number,
    ended_at: x.ended_at as number | undefined,
    outcome: x.outcome as ActivityReport['outcome'],
    detail: checkDetail(kind, x.detail, `${field}.detail`),
  };
}

// ── owner input (§9, §7.4) ───────────────────────────────────────────────────────────────

export const RELEASE_REASONS = ['requested', 'provider-suspended'] as const;
// B-545: remove the input alias at the R-BTN-197 floor for clients with Hold-and-stop.
const LEGACY_OWNER_CANCEL = 'owner-cancel';

/** Use the same spelling for new ends and comparisons against pre-upgrade history. */
export function normalizeEndReason(reason: string): string {
  return reason === `released:${LEGACY_OWNER_CANCEL}` ? 'released:owner-stop' : reason;
}

// B-549 / R-BTN-197: 0.1.9 is the first planned withdrawal-capable release. Verify the
// published version before raising MIN_CLIENT, after the 14-day recommendation window.
const WITHDRAWAL_CLIENT = '0.1.9';
const LEGACY_PROVIDER_ENDS = ['provider-suspended', 'provider-exhausted'] as const;
const retiresProviderEnds = (minClient: string) => compareVersions(minClient, WITHDRAWAL_CLIENT) >= 0;

export type CheckedMessage =
  | { to_runner_id: number; to_claim_id?: undefined; kind: 'release' | 'status_request' | 'wind-down'; payload: Record<string, unknown> | null }
  | { to_runner_id?: undefined; to_claim_id: number; kind: 'release'; payload: Record<string, unknown> };

export function checkMessage(body: unknown, minClient = MIN_CLIENT): CheckedMessage {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  // R-BTN-372: a release reaches a session claim addressed to the claim, never a runner.
  if (b.to_claim_id !== undefined) {
    if (b.to_runner_id !== undefined) bad('to_claim_id', 'name a runner or a claim, not both');
    if (!isInt(b.to_claim_id) || (b.to_claim_id as number) <= 0) bad('to_claim_id', 'must be a claim id');
    if (b.kind !== 'release') bad('kind', "a session claim takes 'release' alone");
    const r = checkMessage({ ...b, to_claim_id: undefined, to_runner_id: 1 }, minClient);
    return { to_claim_id: b.to_claim_id as number, kind: 'release', payload: r.payload! };
  }
  if (!isInt(b.to_runner_id) || (b.to_runner_id as number) <= 0) bad('to_runner_id', 'must be a runner id');
  if (b.kind === 'status_request') return { to_runner_id: b.to_runner_id as number, kind: 'status_request', payload: null };
  // B-109: an owner's wind-down — the graceful face of the reap, delivered by the heartbeat
  // and acknowledged like any message; the runner drains, completing its leg first.
  if (b.kind === 'wind-down') return { to_runner_id: b.to_runner_id as number, kind: 'wind-down', payload: null };
  if (b.kind !== 'release') bad('kind', "must be 'release', 'status_request' or 'wind-down'");
  const p = b.payload;
  if (!isObj(p)) bad('payload', 'a release names {ticket_id, reason}');
  const x = p as Record<string, unknown>;
  const ticket_id = matches(TICKET_ID, 'payload.ticket_id')(x.ticket_id);
  const reasons = retiresProviderEnds(minClient) ? RELEASE_REASONS.filter((reason) => reason !== 'provider-suspended') : RELEASE_REASONS;
  if (!reasons.includes(x.reason as never) && x.reason !== LEGACY_OWNER_CANCEL) bad('payload.reason', `must be one of ${reasons.join(', ')}`);
  checkConfirm(b);
  return { to_runner_id: b.to_runner_id as number, kind: 'release', payload: { ticket_id, reason: x.reason === LEGACY_OWNER_CANCEL ? 'owner-stop' : x.reason } };
}

export function checkShadowReport(body: unknown) {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.transition !== 'claim' && b.transition !== 'set') bad('transition', "must be 'claim' or 'set'");
  return {
    transition: b.transition as 'claim' | 'set',
    ticket_id: matches(TICKET_ID, 'ticket_id')(b.ticket_id),
    status: matches(NAME, 'status')(b.status),
    // `claim.sh claim` writes the nonce; a later `set` may not know it.
    nonce: b.transition === 'claim' ? matches(/^[0-9a-f]{6}$/, 'nonce')(b.nonce) : optional(b.nonce, matches(/^[0-9a-f]{6}$/, 'nonce')),
    at: isTime(b.at) ? (b.at as number) : bad('at', 'must be epoch ms'),
  };
}

// ── claims (§6.2, §6.5, §6.7; R3-1212) ───────────────────────────────────────────────────

/** R-BTN-372: `POST /v1/session/claims` — a named ticket, its queued leg if given, the retry key,
 *  and the lease the claim names, clamped as R-BTN-9 clamps a runner's (900 s by default). */
export function checkSessionClaim(body: unknown): { request_id: string; ticket_id: string; leg: string | null; lease_timeout_ms: number } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.lease_timeout_s !== undefined && (typeof b.lease_timeout_s !== 'number' || !Number.isFinite(b.lease_timeout_s))) bad('lease_timeout_s', 'must be a number of seconds');
  return {
    request_id: matches(REQUEST_ID, 'request_id')(b.request_id),
    ticket_id: matches(TICKET_ID, 'ticket_id')(b.ticket_id),
    leg: optional(b.leg, matches(COURSE_ID, 'leg')) ?? null,
    lease_timeout_ms: clampLease(b.lease_timeout_s as number | undefined) * 1000,
  };
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;
export const GIT_SHA = /^[0-9a-f]{40}$/;

const PUBLICATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const checkPublicationId = matches(PUBLICATION_ID, 'operation_id');

function publicationObject(value: unknown, field: string, keys: string[]) {
  if (!isObj(value) || Object.keys(value).some(k => !keys.includes(k))) return bad(field, 'unknown or invalid fields');
  return value;
}

function publicationInteger(value: unknown, field: string) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : bad(field, 'must be a non-negative safe integer');
}

/** These IDs come from the authenticated adapter, never from a publication request. */
export function checkPublicationScope(scope: { arena: string; lineage: string }) {
  return {
    arena: matches(PUBLICATION_ID, 'arena')(scope.arena),
    lineage: matches(PUBLICATION_ID, 'lineage')(scope.lineage),
  };
}

export function checkPublicationActor(actor: unknown) {
  return matches(TAG, 'actor')(actor);
}

export const PUBLICATION_RESULTS = ['delivered', 'rejected', 'cancelled-before-send', 'conflicting-evidence',
  'history-unavailable', 'receipt-unavailable', 'in-flight'] as const;

export function checkPublicationObservation(value: unknown) {
  const o = publicationObject(value, 'observation', ['arena', 'lineage', 'operation_id', 'digest', 'observed_at', 'result',
    'evidence_ref', 'attempt_id', 'accepted_ref', 'fenced_ref', 'exact_history']);
  const result = PUBLICATION_RESULTS.find(r => r === o.result) ?? bad('observation.result', 'unknown result');
  const accepted_ref = o.accepted_ref === null ? null : matches(SHA256_HEX, 'observation.accepted_ref')(o.accepted_ref);
  const fenced_ref = o.fenced_ref === null ? null : matches(SHA256_HEX, 'observation.fenced_ref')(o.fenced_ref);
  const exact_history = typeof o.exact_history === 'boolean' ? o.exact_history : bad('observation.exact_history', 'must be boolean');
  if ((result === 'delivered' && !(accepted_ref && exact_history)) ||
      ((result === 'rejected' || result === 'cancelled-before-send') && !fenced_ref))
    return bad('observation.result', 'missing proof of the outcome');
  return {
    arena: matches(PUBLICATION_ID, 'observation.arena')(o.arena),
    lineage: matches(PUBLICATION_ID, 'observation.lineage')(o.lineage),
    operation_id: checkPublicationId(o.operation_id),
    digest: matches(SHA256_HEX, 'observation.digest')(o.digest),
    observed_at: publicationInteger(o.observed_at, 'observation.observed_at'), result,
    evidence_ref: matches(SHA256_HEX, 'observation.evidence_ref')(o.evidence_ref),
    attempt_id: matches(PUBLICATION_ID, 'observation.attempt_id')(o.attempt_id),
    accepted_ref, fenced_ref, exact_history,
  };
}

export function checkPublicationCoverage(value: unknown) {
  const c = publicationObject(value, 'coverage', ['repository', 'responder', 'deadline']);
  return { repository: checkRepositoryId(c.repository), responder: checkPublicationActor(c.responder),
    deadline: publicationInteger(c.deadline, 'coverage.deadline') };
}

export const checkPublicationRevision = (value: unknown) => publicationInteger(value, 'expected_revision');

export function checkPublicationBinding(value: unknown) {
  const b = publicationObject(value, 'binding', ['turn', 'reservation', 'generation', 'expires_at', 'policy_revision', 'evidence_revision', 'affected']);
  const t = publicationObject(b.turn, 'turn', ['kind', 'claim', 'run', 'id']);
  const turn = t.kind === 'run' && !Object.hasOwn(t, 'id') ? {
    kind: t.kind, claim: publicationInteger(t.claim, 'turn.claim'), run: matches(PUBLICATION_ID, 'turn.run')(t.run),
  } as const : t.kind === 'manual' && !Object.hasOwn(t, 'claim') && !Object.hasOwn(t, 'run') ? {
    kind: t.kind, id: matches(PUBLICATION_ID, 'turn.id')(t.id),
  } as const : bad('turn', 'must identify a claim and run or a manual turn');
  if (!Array.isArray(b.affected) || b.affected.length > 64) return bad('affected', 'must list at most 64 lineage IDs');
  return {
    turn, reservation: matches(PUBLICATION_ID, 'reservation')(b.reservation),
    generation: publicationInteger(b.generation, 'generation'), expires_at: publicationInteger(b.expires_at, 'expires_at'),
    policy_revision: publicationInteger(b.policy_revision, 'policy_revision'),
    evidence_revision: publicationInteger(b.evidence_revision, 'evidence_revision'),
    affected: [...new Set(Array.from(b.affected, matches(PUBLICATION_ID, 'affected')))].sort(),
  };
}

/** A course resolves aliases to a stable forge repository ID before handing over a target. */
export function checkPublicationCandidate(value: unknown) {
  const c = publicationObject(value, 'candidate', ['forge', 'host', 'repository', 'ref', 'base', 'head', 'commit', 'tree', 'digest']);
  const ref = matches(GIT_BRANCH, 'candidate.ref')(c.ref);
  if (!/^refs\/[^/]+\/.+/.test(ref) || ref.split('/').some(s => !s || s.startsWith('.') || s.endsWith('.lock')))
    return bad('candidate.ref', 'must be a full Git ref');
  return {
    forge: matches(REPOSITORY_ID, 'candidate.forge')(c.forge),
    host: typeof c.host === 'string' && c.host.length <= 259 ? matches(FORGE_HOST, 'candidate.host')(c.host) : bad('candidate.host', 'invalid forge host'),
    repository: checkForgeRepositoryId(c.repository, 'candidate.repository'), ref,
    base: matches(GIT_SHA, 'candidate.base')(c.base), head: matches(GIT_SHA, 'candidate.head')(c.head),
    commit: matches(GIT_SHA, 'candidate.commit')(c.commit), tree: matches(GIT_SHA, 'candidate.tree')(c.tree),
    digest: matches(SHA256_HEX, 'candidate.digest')(c.digest),
  };
}

/** A course source's branch: the restricted alphabet and Git's ref component rules. */
export function isSourceBranch(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length > 0 && ref !== 'HEAD' && !/[^A-Za-z0-9._/-]/.test(ref)
    && !/^[0-9a-f]{40}$/i.test(ref) && !ref.startsWith('-') && !ref.endsWith('.') && !ref.includes('..')
    && ref.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

/** R-BTN-88: the server-owned placement carried by an owner-state export. */
export function checkOwnerStateStation(row: Record<string, unknown>, path: unknown): void {
  const id = (v: unknown): boolean => typeof v === 'string' && COURSE_ID.test(v);
  const n = (v: unknown): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (typeof row.ticket_id !== 'string' || !TICKET_ID.test(row.ticket_id) || row.next_source !== 'baton'
    || (row.admitted !== undefined && row.admitted !== 0 && row.admitted !== 1)
    || !id(row.station) || (row.next_leg !== null && !id(row.next_leg))
    || !Array.isArray(path) || row.path_len !== path.length || path.some((step) => !isObj(step) || !id(step.leg) || !id(step.reached)
      || Object.keys(step).some((key) => !['leg', 'reached', 'adopted'].includes(key)) || (step.adopted !== undefined && typeof step.adopted !== 'boolean'))
    || !n(row.to_end) || !n(row.observation) || (row.person_expires_at !== null && !n(row.person_expires_at))
    || (row.handoff_url !== null && !isHttpsPointer(row.handoff_url)) || typeof row.snapshot_sha !== 'string' || !GIT_SHA.test(row.snapshot_sha)) {
    bad('ticket_stations row', 'must carry a valid Baton-owned position');
  }
}
/** §6.5: the `released:` reasons, exactly. */
export const RELEASE_END_REASONS = ['blocked', 'stale-board', 'off-branch', 'cannot-finish:transient', 'cannot-finish:capability', 'cannot-finish:spec', 'cannot-finish:blocked', 'cannot-finish:contract-output', 'cannot-finish:contract-input',
  'lease-lost', 'requested', 'owner-stop', 'provider-suspended', 'provider-exhausted', 'course-changed', 'leg-timeout', 'host-placement', 'host-setup', 'host-check', 'unsupported'] as const;

/** A claim's request (§6.2). `bills` is retired (B-168: a `prefer` entry bills no account once
 *  route choices are gone, R-BTN-100): a request carrying one is read as if it did not, the
 *  caller logging `deprecated-field` while the history's Migrations entry lasts. */
export function boundedJson(value: unknown, field: string, limit = 4096): string {
  let json: string | undefined;
  try { json = JSON.stringify(value); } catch { /* not JSON */ }
  if (json === undefined || new TextEncoder().encode(json).length > limit) bad(field, `must be JSON of at most ${limit} bytes`);
  return json!;
}

export interface ClaimPreference { ticket_id: string; leg?: string }

export function checkClaim(body: unknown): { request_id: string; ticket_id: string | null; prefer: ClaimPreference[] | null; legs?: string[]; rationale: string | null; retired: string[] } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  const retired = new Set<string>();
  if (b.bills !== undefined) retired.add('bills');
  let prefer: ClaimPreference[] | null = null;
  if (b.prefer !== undefined) {
    if (b.ticket_id != null) bad('prefer', 'cannot be combined with ticket_id');
    if (!Array.isArray(b.prefer) || b.prefer.length > 50) bad('prefer', 'must be a list of at most 50 entries');
    prefer = (b.prefer as unknown[]).map((entry, i) => {
      const at = `prefer[${i}]`;
      if (!isObj(entry)) bad(at, 'must be a JSON object');
      const e = entry as Record<string, unknown>;
      if (e.bills !== undefined) retired.add('prefer.bills');
      return { ticket_id: matches(TICKET_ID, `${at}.ticket_id`)(e.ticket_id), leg: optional(e.leg, matches(COURSE_ID, `${at}.leg`)) };
    });
  }
  let legs: string[] | undefined;
  if (b.legs !== undefined) {
    if (!Array.isArray(b.legs) || !b.legs.length || b.legs.length > 50 || b.ticket_id != null || prefer) {
      bad('legs', 'give 1 to 50 leg names on an unnamed claim');
    }
    legs = [...new Set((b.legs as unknown[]).map(matches(COURSE_ID, 'legs')))];
  }
  const rationale = b.rationale === undefined ? null : boundedJson(b.rationale, 'rationale');
  return {
    request_id: matches(REQUEST_ID, 'request_id')(b.request_id),
    ticket_id: optional(b.ticket_id, matches(TICKET_ID, 'ticket_id')) ?? null,
    prefer, ...(legs ? { legs } : {}), rationale, retired: [...retired],
  };
}

/** A URL a runner or sync points at (a hand-off comment, a review): https, at most 1000
 *  characters, no whitespace or control character. Shown as text and linked only through
 *  `httpsLink` (§10.4). */
export const isHttpsPointer = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= HTTPS_POINTER_MAX_LENGTH && HTTPS_POINTER.test(v);
/** An evidence pointer (R-BTN-8): a commit sha, or the URL of the comment or review that ended
 *  the leg. */
const isPointer = (v: unknown) => typeof v === 'string' && (GIT_SHA.test(v) || isHttpsPointer(v));

/** R-BTN-108's envelope: one leg output, by pointer or inline, naming its schema. */
export interface Output {
  name: string;
  schema: string;
  uri?: string;
  digest?: string;
  value?: unknown;
}

export interface OwnerQuestion { question: string; finding?: string }

function checkOwnerQuestion(raw: unknown): OwnerQuestion {
  const b = registrationObject(raw, ['question', 'finding']);
  const question = matches(DECISION_QUESTION, 'question')(b.question);
  const finding = optional(b.finding, matches(DECISION_QUESTION, 'finding'));
  return { question, ...(finding !== undefined ? { finding } : {}) };
}

const displayLine = (limit: number) => new RegExp(`^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]{1,${limit}}$`, 'u');
const DEPENDENCY_EVIDENCE = displayLine(200);

export function checkTicketDependency(raw: unknown) {
  const b = registrationObject(raw, ['ticket', 'evidence']);
  const ticket = matches(LOCAL_ID, 'ticket')(b.ticket);
  const evidence = matches(DEPENDENCY_EVIDENCE, 'evidence')(b.evidence);
  if (evidence.trim() !== evidence) return bad('evidence', 'must be a trimmed line of at most 200 characters');
  return { ticket, evidence };
}
export const DECISION_OPTION_LABEL = displayLine(100);
export interface ReviewQuestion {
  finding: string;
  question: string;
  options: string[];
  recommended: number;
}

export function checkReviewQuestion(raw: unknown): ReviewQuestion {
  const b = registrationObject(raw, ['finding', 'question', 'options', 'recommended']);
  const { finding, question, options, recommended } = b;
  const line = (v: unknown, re: RegExp): v is string => typeof v === 'string' && v.trim() === v && re.test(v);
  if (!line(finding, DECISION_QUESTION)) return bad('finding', 'must be one line of at most 300 characters');
  if (!line(question, DECISION_QUESTION)) return bad('question', 'must be one line of at most 300 characters');
  if (!Array.isArray(options) || options.length < 2 || options.length > 4 || !options.every((o) => line(o, DECISION_OPTION_LABEL))
    || new Set(options).size !== options.length) return bad('options', 'must be two to four distinct lines of at most 100 characters each');
  if (typeof recommended !== 'number' || !Number.isInteger(recommended) || recommended < 0 || recommended >= options.length) {
    return bad('recommended', 'must be the zero-based index of one option');
  }
  return { finding, question, options: options as string[], recommended };
}

/** R-BTN-82: outputs per leg run. */
import { OUTPUTS_MAX } from './contractPointers';
export { OUTPUTS_MAX };
const OUTPUT_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** R-BTN-82's pointers: `git:<owner>/<name>@<commit>:<path>` or `#blob=<sha>` (content-addressed),
 *  an `https://` URL, or `s3://<bucket>/<key>?versionId=…`; at most 1 KB. */

/** `outputs` on an advance or an end (R-BTN-108, R-BTN-82): at most 16 envelopes, distinct
 *  names, each `{name, schema, uri, digest?}` or `{name, schema, value}` — never both. A value is
 *  at most 4 KB serialized; its content is validated against its schema by the caller, which
 *  holds the repository's schemas. */
export function checkOutputs(v: unknown): Output[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > OUTPUTS_MAX) bad('outputs', `must be a list of at most ${OUTPUTS_MAX} outputs`);
  const names = new Set<string>();
  return (v as unknown[]).map((raw, i) => {
    const at = `outputs[${i}]`;
    if (!isObj(raw)) bad(at, 'must be {name, schema, uri, digest?} or {name, schema, value}');
    const o = raw as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!['name', 'schema', 'uri', 'digest', 'value'].includes(k)) bad(`${at}.${k}`, 'is not an output field');
    const name = matches(OUTPUT_NAME, `${at}.name`)(o.name);
    if (names.has(name)) bad(`${at}.name`, `repeats ${name}`);
    names.add(name);
    if (!parseSchemaId(o.schema)) bad(`${at}.schema`, 'must name a schema as <id>@<version>');
    const hasValue = Object.prototype.hasOwnProperty.call(o, 'value');
    if (hasValue === (o.uri !== undefined)) bad(at, 'gives exactly one of uri and value');
    if (hasValue) {
      if (o.digest !== undefined) bad(`${at}.digest`, 'an inline value carries no digest');
      let n = Infinity;
      try { n = new TextEncoder().encode(JSON.stringify(o.value)).length; } catch { /* not JSON */ }
      if (n > VALUE_MAX_BYTES) bad(`${at}.value`, `must be at most ${VALUE_MAX_BYTES} bytes serialized; give a larger output by pointer`);
      return { name, schema: o.schema as string, value: o.schema === REVIEW_QUESTION_SCHEMA ? checkReviewQuestion(o.value) : o.schema === OWNER_QUESTION_SCHEMA ? checkOwnerQuestion(o.value) : o.value };
    }
    const uri = o.uri;
    if (typeof uri !== 'string' || uri.length > POINTER_MAX_LENGTH || !(gitPointer(uri) || S3_POINTER.test(uri) || isHttpsPointer(uri))) {
      bad(`${at}.uri`, 'must be a git:, https:// or s3:// pointer of at most 1000 characters');
    }
    const digest = optional(o.digest, matches(POINTER_DIGEST, `${at}.digest`));
    // Anything not content-addressed carries its digest (R-BTN-82).
    if (!(uri as string).startsWith('git:') && !digest) bad(`${at}.digest`, 'an https:// or s3:// output carries its sha256:<hex> digest');
    return { name, schema: o.schema as string, uri: uri as string, ...(digest ? { digest } : {}) };
  });
}

/** §9.4: a protocol entry, including schema ids and unprefixed message names. */
export const isProtocolEntry = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 112 && v.trim() === v && (parseSchemaId(v) != null ||
    /^[A-Za-z][A-Za-z0-9._-]{0,63}@(0|[1-9][0-9]{0,5})$/.test(v));

export interface End {
  end_reason: string;
  needs: LegNeed[] | null;
  status: 'completed' | 'released';
  /** `suspended:<station>`'s station. */
  suspended_at: string | null;
  unsupported: string | null;
  reached: string | null;
  next: string | null;
  detail: string | null;
  error: { type: string; message: string } | null;
  ended_at_sha: string | null;
  verdict_ref: string | null;
  selection_attention: boolean;
  /** A suspension reporting a completed self-loop, not an abandoned run at the same station. */
  finished_self_loop: boolean;
  /** `released:<reason>` naming no §6.5 reason: an owner bar's (R-BTN-67), checked by the claims. */
  owner_bar: boolean;
  /** R-BTN-126 (B-104's branch): a `released:blocked` end's failed prerequisite — `capability`,
   *  a holding the runner declares and says it lost. */
  prerequisite: { kind: 'capability'; ref: string } | null;
  /** R-BTN-108: what the finished leg produced. */
  outputs: Output[];
  /** B-134: the leg-end scope audit — actions the runner's own evidence (the refs the leg's
   *  window moved, named as pushes by their reflog) shows outside the claim's ticket scope,
   *  judged against that scope by the core, never trusted as the verdict. Entries dropped for
   *  their shape, and actions beyond the report's sixteen, are counted in `dropped`, so a
   *  report is never silently shortened. */
  scope_exceeded: ScopeReport;
  /** B-248 (R-BTN-202): the local order the finished leg was worked under while Baton was
   *  unreachable — who gave it and when the leg ran, recorded, never trusted for a decision. */
  local_order: LocalOrder | null;
  /** R-BTN-113 (B-4): the session link of the leg this end finishes, as an advance carries one. */
  session_url: string | null;
  /** R-BTN-86 (§4.6, R3-1258): the local ids of the child tickets the ending leg filed in git,
   *  reported with a `suspended:<station>` or a `released:` end alone — `done` with it is
   *  `invalid-params`, here before any write. Each id by the ticket-id rule (§12.3); at most
   *  50; never the parent's own (the claims check that, which knows the ticket). */
  spawned: string[] | null;
}

/** One action of a leg-end scope report (B-134): the kind of evidence and what it touched — a
 *  forge path (a repository's whole spelling, `owner/name` or a subgroup's `group/sub/repo`)
 *  for a push or a PR, a host for an egress reach. Shape-checked only; whether the action is
 *  inside the claim's ticket scope is the core's to judge. */
export interface ScopeAction {
  kind: 'push' | 'pr' | 'egress';
  target: string;
  /** The ref a push moved, when the evidence names one. */
  ref?: string;
}

/** A leg-end scope report as the wire carries it and the store keeps it: the actions that
 *  passed their shape check and how many were dropped for it or beyond its sixteen. Null is
 *  no report at all. */
export type ScopeReport = { actions: ScopeAction[]; dropped: number } | null;

/**
 * §5.9's restructure (B-167) took `taken` out of the wire, with `BATON_TAKEN` and the route
 * choices it reported on: an advance or an end that still carries it is taken with the field
 * ignored, its value unread (the history's Migrations entry "part 4's retired fields").
 */
const retiredFields = (b: Record<string, unknown>) => {
  if (b.taken !== undefined) delete b.taken;
};

/** B-134: a forge path as a scope report names its target — two to four segments of a
 *  repository's spelling (a GitLab subgroup's `group/sub/repo` names its repository by all
 *  three), the last the repository, none longer than a segment's own bound. This is
 *  `isForgePath`'s shape without the forge to ask for; the scope a target is judged against
 *  keeps the same spelling. */
const FORGE_PATH = /^[A-Za-z0-9-]{1,39}(?:\/[A-Za-z0-9-]{1,39}){0,2}\/[A-Za-z0-9._-]{1,100}$/;

/** B-134: a leg-end scope report, `{actions, dropped}` — at most 16 actions, each a push, a
 *  PR or an egress reach naming the repository (a forge path) or the host it touched, and the
 *  count of actions beyond them: what the runner truncated from its report and what this check
 *  drops for a shape failure, logged `scope-invalid` by the claims. A malformed ENTRY is
 *  dropped and counted, never refused: the report rides the advance or end that finishes the
 *  leg and must not fail it. */
export function checkScopeReport(v: unknown): ScopeReport {
  if (v === undefined || v === null) return null;
  if (!isObj(v) || !Array.isArray(v.actions)) return null;
  // 8 KB admits every honest report the entry caps spell (16 × (≤219-char target + ≤200-char
  // ref + overhead) ≈ 7.3 KB) — a bound that dropped the whole report at a maximal honest one
  // would hide exactly the findings it exists to carry.
  if (JSON.stringify(v).length > 8192) return null;
  const actions: ScopeAction[] = [];
  let dropped = Number.isInteger(v.dropped) && (v.dropped as number) >= 0 && (v.dropped as number) <= 1_000_000 ? v.dropped as number : 0;
  for (const e of (v.actions as unknown[]).slice(0, 16)) {
    if (!isObj(e) || (e.kind !== 'push' && e.kind !== 'pr' && e.kind !== 'egress')) {
      dropped++;
      continue;
    }
    const ref = e.ref;
    if (ref !== undefined && (typeof ref !== 'string' || ref.length > 200 || !/^[A-Za-z0-9._\/-]+$/.test(ref))) {
      dropped++;
      continue;
    }
    // A push or a PR names the repository it touched (a forge path); an egress reach names the
    // host. Anything else is dropped and counted, never refused — the report rides the advance
    // or end that finishes the leg.
    const shape = e.kind === 'egress' ? HOSTNAME : FORGE_PATH;
    if (typeof e.target !== 'string' || !shape.test(e.target)) {
      dropped++;
      continue;
    }
    actions.push({ kind: e.kind, target: e.target, ...(ref != null ? { ref: ref as string } : {}) });
  }
  dropped += Math.max(0, (v.actions as unknown[]).length - 16);
  return { actions, dropped };
}

/** §6.5's ends: `done`, `suspended:<station>` and `released:<reason>`, each with an optional
 *  course-defined `detail` (§10.4 free text core stores and shows but never reads); `reached`, the
 *  station the claim rests at (R-BTN-71); `next`, the queued leg (R-BTN-83); and an optional
 *  pointer to the evidence, pushed first (R-BTN-8). */
/** R-BTN-86 (§4.6, R3-1258): the `spawned` report's bound — at most 50 children an end may name. */
export const SPAWNED_MAX = 50;
/** A capability or holding name as a declaration carries it (R-BTN-121; R-BTN-174's branch:
 * a lost holding may be any typed label, `model:glm-5.3` included). */
export const CAPABILITY_NAME = new RegExp(`^(?:${NAME.source}|${HOLDING.source.slice(1, -1)})$`);
export function checkEnd(body: unknown, minClient = MIN_CLIENT): End {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  const r = b.end_reason;
  if (typeof r !== 'string') bad('end_reason', 'must be a string');
  const reason = normalizeEndReason(r as string);
  if (reason.startsWith('released:') && LEGACY_PROVIDER_ENDS.includes(reason.slice(9) as never) && retiresProviderEnds(minClient)) {
    bad('end_reason', 'provider account failures must use released:blocked');
  }
  let status: 'completed' | 'released';
  let suspended_at: string | null = null;
  let ownerBar = false;
  if (reason === 'done') {
    status = 'completed';
  } else if (reason.startsWith('suspended:') && COURSE_ID.test(reason.slice(10))) {
    status = 'completed';
    suspended_at = reason.slice(10);
  } else if (reason.startsWith('released:') && RELEASE_END_REASONS.includes(reason.slice(9) as never)) {
    status = 'released';
  } else if (reason.startsWith('released:') && COURSE_ID.test(reason.slice(9)) && !reason.slice(9).startsWith('cannot-finish')) {
    status = 'released';
    ownerBar = true;
  } else {
    bad('end_reason', 'must be done, suspended:<station> or released:<a §6.5 reason>');
  }
  const reached = optional(b.reached, matches(COURSE_ID, 'reached')) ?? null;
  if (suspended_at && reached && reached !== suspended_at) bad('reached', `a suspended:${suspended_at} end rests at ${suspended_at}`);
  const next = optional(b.next, matches(COURSE_ID, 'next')) ?? null;
  const detail = b.detail === undefined || b.detail === null ? null : isFreeText(b.detail, END_DETAIL_MAX) ? b.detail : bad('detail', `must be §10.4 free text of at most ${END_DETAIL_MAX} characters`);
  const unsupported = reason === 'released:unsupported'
    ? isProtocolEntry(b.unsupported) ? b.unsupported : bad('unsupported', 'must be a name@version of at most 112 characters')
    : b.unsupported === undefined ? null : bad('unsupported', 'only a released:unsupported end carries an entry');
  let error: End['error'] = null;
  if (b.error != null) {
    if (!reason.startsWith('released:cannot-finish:')) bad('error', 'only an interrupt end carries an error (R-BTN-160)');
    const fields = isObj(b.error) ? b.error : bad('error', 'must be {type, message}');
    const type = matches(CONDITION_TYPE, 'error.type')(fields.type);
    if (type.length > CONDITION_TYPE_MAX || isCoreOnly(type)) bad('error.type', 'must be a leg condition type (R-BTN-160)');
    const message = isFreeText(fields.message) ? fields.message : bad('error.message', 'must be §10.4 free text');
    error = { type, message };
  }
  const ptr = b.ended_at_sha;
  if (ptr !== undefined && ptr !== null && !isPointer(ptr)) bad('ended_at_sha', 'must be a commit sha or an https URL of at most 1000 characters');
  const sha = (ptr as string | undefined | null) ?? null;
  const verdict = b.verdict_ref;
  if (verdict != null && (typeof verdict !== 'string' || !isHttpsPointer(verdict) || !/#(?:issuecomment|pullrequestreview)-\d+$/.test(verdict))) bad('verdict_ref', 'must be a verdict comment or review URL');
  if (status! === 'released' && sha) bad('ended_at_sha', 'only a completed end points at its evidence');
  if (b.finished_self_loop !== undefined && (b.finished_self_loop !== true || !suspended_at || !sha)) {
    bad('finished_self_loop', 'must be true on a suspension carrying ended_at_sha');
  }
  // R-BTN-126 (B-104's branch): a blocked end names the prerequisite that failed — `capability`
  // with a holding the runner declares and says it lost. The other kinds are the blocked-end
  // work's; a blocked end without one is malformed.
  let prerequisite: { kind: 'capability'; ref: string } | null = null;
  if (reason === 'released:blocked') {
    const p = b.prerequisite;
    if (!isObj(p) || p.kind !== 'capability' || typeof p.ref !== 'string' || !CAPABILITY_NAME.test(p.ref)) {
      bad('prerequisite', "a released:blocked end carries {kind: 'capability', ref: <the holding the runner lost>} (R-BTN-126)");
    }
    prerequisite = { kind: 'capability', ref: (p as { ref: string }).ref };
  }
  retiredFields(b);
  // R-BTN-86 (§4.6, R3-1258): the `spawned` report — local ids of the children the ending leg
  // filed in git, validated before any write. `done` takes none (the ticket closes; its children
  // are superseded by the close, R-BTN-168), and a `released:` owner-bar end is a release like
  // any other: both shapes carry it. At most 50, each by the ticket-id rule, each once; whether
  // one names the ending ticket itself the claims judge, which know the ticket.
  let spawned: string[] | null = null;
  if (b.spawned !== undefined && b.spawned !== null) {
    if (!Array.isArray(b.spawned) || b.spawned.length > SPAWNED_MAX) bad('spawned', `must be a list of at most ${SPAWNED_MAX} local ticket ids (R-BTN-86)`);
    const seen = new Set<string>();
    for (const [i, id] of (b.spawned as unknown[]).entries()) {
      if (typeof id !== 'string' || !LOCAL_ID.test(id)) bad(`spawned[${i}]`, `must be a local ticket id (R-BTN-86)`);
      if (seen.has(id as string)) bad(`spawned[${i}]`, `${id} appears twice`);
      seen.add(id as string);
    }
    spawned = b.spawned as string[];
    if (reason === 'done') bad('spawned', 'a done end spawns nothing — its open children are superseded by the close (R-BTN-86, R-BTN-168)');
  }
  const outputs = checkOutputs(b.outputs);
  const needs = b.needs === undefined ? null : checkLegNeeds(b.needs);
  if (needs && (!suspended_at || !next || sha || verdict != null || outputs.length)) {
    bad('needs', 'a needs end suspends the running leg in place without arrival evidence or outputs');
  }
  if (unsupported && outputs.length) bad('outputs', 'an unsupported end carries no outputs');
  if (unsupported && verdict != null) bad('verdict_ref', 'an unsupported end carries no verdict evidence');
  // B-522 uses only the attention variant. B-352 owns verdict binding and run/wait;
  // an unrecognized or failed selection here does not prevent the holder from ending.
  const selection = b.verdict;
  const selection_attention = isObj(selection) && isFreeText(selection.attention, 128)
    && !Object.hasOwn(selection, 'run') && !Object.hasOwn(selection, 'wait');
  return { end_reason: reason, status: status!, suspended_at, reached: reached ?? suspended_at, next, detail, unsupported, error, ended_at_sha: sha, verdict_ref: typeof verdict === 'string' ? verdict : null, selection_attention, finished_self_loop: b.finished_self_loop === true, owner_bar: ownerBar, prerequisite, outputs, scope_exceeded: checkScopeReport(b.scope_exceeded), session_url: carriedSessionUrl(b.session_url), spawned, local_order: checkLocalOrder(b.local_order), needs };
}

/** B-248 (R-BTN-202): a local order's provenance, as the advance or end that reports the leg
 *  carries it — the order's giver (`user@host`, as the runner's host names its OS user) and the
 *  instant the leg ran. Filter fields only (R-BTN-33): a name and an instant, never the order's
 *  text. */
export interface LocalOrder {
  by: string;
  ran_at: string;
}

const LOCAL_ORDER_BY = /^[A-Za-z0-9_][A-Za-z0-9._@+-]{0,127}$/;
const LOCAL_ORDER_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function checkLocalOrder(v: unknown): LocalOrder | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) bad('local_order', 'must be {by, ran_at} (R-BTN-202)');
  const o = v as Record<string, unknown>;
  if (typeof o.by !== 'string' || !LOCAL_ORDER_BY.test(o.by)) bad('local_order.by', 'must be the order\'s giver as user@host, at most 128 characters (R-BTN-202)');
  if (typeof o.ran_at !== 'string' || !LOCAL_ORDER_AT.test(o.ran_at) || Number.isNaN(Date.parse(o.ran_at))) bad('local_order.ran_at', 'must be an ISO 8601 UTC instant (R-BTN-202)');
  return { by: o.by as string, ran_at: o.ran_at as string };
}

export interface Advance {
  start_before: number | null;
  course: string | null;
  leg: string | null;
  next: string | null;
  reached: string | null;
  evidence: string | null;
  bars: string[];
  /** R-BTN-108: what the finished leg produced, checked against `reached`'s entry (R-BTN-109). */
  outputs: Output[];
  /** B-134: the finished leg's scope audit, reported on the advance or end that finishes it. */
  scope_exceeded: ScopeReport;
  /** B-190 (§13.5 `claim_legs.head_sha`): the branch head the holder's checkout stands at when
   *  the run starts — where replay checks the ticket's code out. Null when unreported. */
  head_sha: string | null;
  /** B-190 (R-BTN-82, R-BTN-84): the run's own record, reported at its start — each resolved
   *  input as a pointer, and the ticket's version with the digest of what its source's `read`
   *  returned for the run. Stored in `leg_run_inputs` for replay. */
  run_inputs: RunInputs;
  /** B-248 (R-BTN-202): the local order the finished leg was worked under, as an end's. */
  local_order: LocalOrder | null;
  /** R-BTN-113 (B-4): the session link of the leg this advance finishes, shape-checked as the
   *  heartbeat's is; one that fails the link rule is dropped and logged, never a refused
   *  advance. Null when the advance carries none. */
  session_url: string | null;
}

/** B-190 (§5.5 R-BTN-82, §13.5): one resolved input of a run, as the envelope carries a pointer
 *  or a bounded inline value — never content. */
export interface RunInput {
  name: string;
  from_leg: string | null;
  from_run: number | null;
  uri: string;
  digest: string | null;
  value: unknown;
  hasValue: boolean;
  leg_version: number | null;
}

/** B-190: the run's ticket row — the source's posted `version` (B-183) and the digest of what
 *  its `read` returned for the run, the two replay compares. */
export interface RunTicket {
  version: string;
  read_digest: string;
}

export interface RunInputs {
  ticket: RunTicket | null;
  inputs: RunInput[];
}

/** B-190: an input name — the same grammar an output's is; the empty name is the run's ticket
 *  row's, reserved. */
const INPUT_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** B-183 (§4.2): a ticket version, 1–128 characters of the source's own opaque string. */
export const TICKET_VERSION = /^[A-Za-z0-9._:+/=-]{1,128}$/;
/** B-176 (§4.3 R-BTN-199): a sequence kind — opaque to core (value 3); the CLI names kinds
 *  (`ticket-b`, `rule`, `scenario`, `gate`, `migration`). */
export const SEQUENCE_KIND = /^[a-z][a-z0-9-]{0,31}$/;

export interface DibberSource { pin?: string; spec?: string; reads: string }

export function checkDibberSource(v: unknown): asserts v is DibberSource {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad('source.dibber', 'must be an object');
  const d = v as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!['pin', 'spec', 'reads'].includes(k)) bad('source.dibber', 'unknown field');
  if (d.pin !== undefined && !isDibberVersion(d.pin)) bad('source.dibber.pin', 'must be a Dibber version');
  if (d.spec !== undefined && !parseDibberFormatVersion(d.spec)) bad('source.dibber.spec', 'must be a format version');
  if (!parseDibberFormatVersion(d.reads)) bad('source.dibber.reads', 'must be a format version');
}

export function checkRecommendedDibber(v: unknown): string {
  if (isDibberVersion(v) && compareVersions(v, DIBBER_VERSION) >= 0) return v;
  return bad('recommended_dibber', `must be a Dibber version at or above ${DIBBER_VERSION}`);
}

/** B-176 (§4.3 R-BTN-199): what `POST …/sequences/{kind}/next` carries — a `floor`, the highest
 *  number the caller sees in git, and `for`, a ticket the number is for. `for` is recorded,
 *  never trusted: it names a ticket for the event, and decides nothing. */
export interface SequenceTake {
  externalPrefix?: string;
  floor: number | null;
  forTicket: string | null;
}
/** The `next` request's body, validated before any SQL (§12.3): `floor` a non-negative integer,
 *  `for` a local ticket id; unknown fields refused. */
export function checkSequenceTake(v: unknown, kind: string): SequenceTake {
  if (v === undefined || v === null) return { floor: null, forTicket: null };
  if (!isObj(v)) bad('body', 'must be {floor?, for?}');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!['floor', 'for', 'execution', 'prefix'].includes(k)) bad(k, 'is not a sequence field');
  if (r.execution !== undefined && (!/^ticket-.+/.test(kind) || (r.execution !== 'external' && r.execution !== 'factory'))) {
    bad('execution', 'must be external or factory on a ticket sequence');
  }
  const externalPrefix = r.execution === 'external' ? matches(/^[A-Za-z][A-Za-z0-9]{0,24}$/, 'prefix')(r.prefix) : undefined;
  if (externalPrefix ? `ticket-${externalPrefix.toLowerCase()}` !== kind : r.prefix !== undefined) bad('prefix', 'must match the external ticket sequence');
  let floor: number | null = null;
  if (r.floor !== undefined && r.floor !== null) {
    if (!Number.isSafeInteger(r.floor) || (r.floor as number) < 0) bad('floor', 'must be a non-negative integer');
    floor = r.floor as number;
  }
  const forTicket = optional(r.for, matches(LOCAL_ID, 'for')) ?? null;
  return { floor, forTicket, ...(externalPrefix ? { externalPrefix } : {}) };
}

/** B-113 (§4.3): what the sync's dependencies read (`POST /v1/sync/dependencies`) carries —
 *  `{ids: [<qualified id>…]}`, the `depends_on` entries of other repositories the posting
 *  repository's tickets name. The ids themselves are judged where they are resolved
 *  (dependencies.ts); this holds the body's shape alone. */
export function checkDependenciesRead(v: unknown): string[] {
  if (!isObj(v)) bad('body', 'must be {ids: [<repository>:<local>…]}');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (k !== 'ids') bad(k, 'is not a dependencies-read field');
  if (!Array.isArray(r.ids) || r.ids.length > 500 || !r.ids.every((x) => typeof x === 'string')) bad('ids', 'must be a list of at most 500 qualified ids');
  return r.ids as string[];
}

export const DEPENDENCY_PROPOSAL_MAX = 500;
export interface DependencyProposal {
  arenas: {
    repository: string;
    sha: string;
    base: string | null;
    tickets: { id: string; depends_on: string[]; waits_for: string[] }[];
  }[];
}

/** B-704: proposed Markdown dependency declarations, not board rows or an acceptance token. */
export function checkDependencyProposal(value: unknown): DependencyProposal {
  const fields = (v: unknown, keys: string[], field: string): Record<string, unknown> => {
    if (!isObj(v) || Object.keys(v).some((k) => !keys.includes(k))) bad(field, `expected only ${keys.join(', ')}`);
    return v as Record<string, unknown>;
  };
  const { arenas } = fields(value, ['arenas'], 'proposal');
  if (!Array.isArray(arenas) || !arenas.length || arenas.length > 32) return bad('arenas', 'expected 1 to 32 arena proposals');
  const repos = new Set<string>();
  let tickets = 0;
  let refs = 0;
  const list = (v: unknown, field: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || (refs += v.length) > 2000 || v.length > DEPENDENCY_PROPOSAL_MAX ||
      !v.every((id) => typeof id === 'string' && DEPENDENCY_ID.test(id))) bad(field, 'expected valid dependency ids within the proposal limits');
    return v as string[];
  };
  return { arenas: arenas.map((row) => {
    const a = fields(row, ['repository', 'sha', 'base', 'tickets'], 'arena');
    const repository = matches(REPOSITORY_ID, 'repository')(a.repository);
    const sha = matches(GIT_SHA, 'sha')(a.sha);
    const base = a.base === null ? null : matches(GIT_SHA, 'base')(a.base);
    if (repos.has(repository)) bad('repository', 'duplicate proposal arena');
    repos.add(repository);
    if (!Array.isArray(a.tickets) || (tickets += a.tickets.length) > DEPENDENCY_PROPOSAL_MAX) return bad('tickets', `at most ${DEPENDENCY_PROPOSAL_MAX} proposed tickets in total`);
    const ids = new Set<string>();
    return { repository, sha, base, tickets: a.tickets.map((row) => {
      const t = fields(row, ['id', 'depends_on', 'waits_for'], 'ticket');
      const id = matches(LOCAL_ID, 'id')(t.id);
      if (ids.has(id)) bad('id', 'duplicate proposed ticket');
      ids.add(id);
      return { id, depends_on: list(t.depends_on, 'depends_on'), waits_for: list(t.waits_for, 'waits_for') };
    }) };
  }) };
}

/** B-190: `run_inputs` as the advance carries it (§13.5 `leg_run_inputs`): pointers and digests
 *  only, validated before SQL (R-BTN-33). */
export function checkRunInputs(v: unknown): RunInputs {
  if (v === undefined || v === null) return { ticket: null, inputs: [] };
  if (!isObj(v)) bad('run_inputs', 'must be {ticket?, inputs: […]}');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!['ticket', 'inputs'].includes(k)) bad(`run_inputs.${k}`, 'is not a run_inputs field');
  let ticket: RunTicket | null = null;
  if (r.ticket !== undefined && r.ticket !== null) {
    if (!isObj(r.ticket)) bad('run_inputs.ticket', 'must be {version, read_digest}');
    const t = r.ticket as Record<string, unknown>;
    ticket = { version: matches(TICKET_VERSION, 'run_inputs.ticket.version')(t.version), read_digest: matches(POINTER_DIGEST, 'run_inputs.ticket.read_digest')(t.read_digest) };
  }
  const raw = r.inputs ?? [];
  if (!Array.isArray(raw) || raw.length > OUTPUTS_MAX) bad('run_inputs.inputs', `must be a list of at most ${OUTPUTS_MAX} inputs`);
  const names = new Set<string>();
  const inputs = (raw as unknown[]).map((e, i) => {
    const at = `run_inputs.inputs[${i}]`;
    if (!isObj(e)) bad(at, 'must be {name, uri, digest?} or {name, value}');
    const o = e as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!['name', 'from_leg', 'from_run', 'uri', 'digest', 'value', 'leg_version'].includes(k)) bad(`${at}.${k}`, 'is not an input field');
    const name = matches(INPUT_NAME, `${at}.name`)(o.name);
    if (names.has(name)) bad(`${at}.name`, `repeats ${name}`);
    names.add(name);
    const from_leg = optional(o.from_leg, matches(COURSE_ID, `${at}.from_leg`)) ?? null;
    // `optional`'s inference cannot carry a predicate, so the two bounded integers read directly.
    const optionalInt = (v: unknown, field: string): number | null => {
      if (v === undefined || v === null) return null;
      if (!Number.isInteger(v) || (v as number) < 1) bad(field, 'must be an integer of at least 1');
      return v as number;
    };
    const from_run = optionalInt(o.from_run, `${at}.from_run`);
    const leg_version = optionalInt(o.leg_version, `${at}.leg_version`);
    const hasValue = Object.prototype.hasOwnProperty.call(o, 'value');
    if (hasValue === (o.uri !== undefined)) bad(at, 'gives exactly one of uri and value');
    if (hasValue) {
      if (o.digest !== undefined) bad(`${at}.digest`, 'an inline value carries no digest');
      let n = Infinity;
      try { n = new TextEncoder().encode(JSON.stringify(o.value)).length; } catch { /* not JSON */ }
      if (n > VALUE_MAX_BYTES) bad(`${at}.value`, `must be at most ${VALUE_MAX_BYTES} bytes serialized`);
      return { name, from_leg, from_run, uri: '', digest: null, value: o.value, hasValue: true, leg_version };
    }
    const uri = o.uri;
    if (typeof uri !== 'string' || uri.length > POINTER_MAX_LENGTH || !(gitPointer(uri) || S3_POINTER.test(uri) || isHttpsPointer(uri))) {
      bad(`${at}.uri`, 'must be a git:, https:// or s3:// pointer of at most 1000 characters');
    }
    const digest = optional(o.digest, matches(POINTER_DIGEST, `${at}.digest`));
    // Anything not content-addressed carries its digest (R-BTN-82) — a git pointer may name its
    // bytes itself (a blob id), and replay checks the digest when one is recorded.
    if (!(uri as string).startsWith('git:') && !digest) bad(`${at}.digest`, 'an https:// or s3:// input carries its sha256:<hex> digest');
    return { name, from_leg, from_run, uri: uri as string, digest: digest ?? null, value: null, hasValue: false, leg_version };
  });
  return { ticket, inputs };
}

/** A `session_url` as the heartbeat, an advance or an end carries it (R-BTN-113, B-4): a bounded
 *  string, or null when the call carries none — the link rule (https, no userinfo, an allowlisted
 *  host) drops one that fails and logs it, never refusing the call. A non-string or an
 *  over-4096-character value is taken as none, as the heartbeat's shape check reads it. */
const carriedSessionUrl = (v: unknown): string | null =>
  typeof v === 'string' && v.length <= 4096 ? v : null;

/** `POST /v1/runner/claims/{id}/advance` (R-BTN-63, §11): the leg to start; `reached`, the
 *  outcome the running leg reached; a pointer to its evidence; the tags the holder bars from the
 *  new leg. `course` is opaque fleet data (R-BTN-99). */
export function checkAdvance(body: unknown): Advance {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  // R-BTN-86 (§4.6): `spawned` rides an END alone — an advance starts a leg, it files nothing.
  if (b.spawned !== undefined) bad('spawned', 'rides an end with suspended:<station> or released:, never an advance (R-BTN-86)');
  const next = optional(b.next, matches(COURSE_ID, 'next')) ?? null;
  const leg = optional(b.leg, matches(COURSE_ID, 'leg')) ?? null;
  const reached = optional(b.reached, matches(COURSE_ID, 'reached')) ?? null;
  if (leg == null && reached == null) bad('leg', 'required unless finishing at reached');
  const evidence = b.evidence === undefined || b.evidence === null ? null : isPointer(b.evidence) ? (b.evidence as string) : bad('evidence', 'must be a commit sha or an https URL of at most 1000 characters');
  const raw = b.bars ?? [];
  if (!Array.isArray(raw) || raw.length > TAGS_MAX || !raw.every((t) => typeof t === 'string' && TAG.test(t))) bad('bars', `must be a list of at most ${TAGS_MAX} tags`);
  const head_sha = optional(b.head_sha, matches(GIT_SHA, 'head_sha')) ?? null;
  const course = b.course === undefined ? null : boundedJson(b.course, 'course');
  const start_before = b.start_before ?? null;
  if (start_before !== null && !Number.isSafeInteger(start_before)) bad('start_before', 'must be a Unix timestamp in milliseconds');
  retiredFields(b);
  return { leg, next, reached, evidence, course, bars: [...new Set(raw as string[])], outputs: checkOutputs(b.outputs), scope_exceeded: checkScopeReport(b.scope_exceeded), head_sha, run_inputs: checkRunInputs(b.run_inputs), session_url: carriedSessionUrl(b.session_url), local_order: checkLocalOrder(b.local_order), start_before: start_before as number | null };
}

/** §6.7: the sync's confirmations, `[{claim_id, sha}]`. */
/** `POST /v1/runner/claims/{id}/conditions` (R-BTN-160, R-BTN-195; B-234): the report a runner
 * sends for each raise its channel check passed. Filter fields only (R-BTN-33): the subject and
 * body stay with the runner, and `url` is the runner's own word — kept for none but an unbound
 * `suspend`, and ignored for an `interact`, whose url Baton sets from the session link it holds.
 * `handler` is accepted and unread: no handler ticket is filed (R-BTN-161), and a
 * binding of `interact` is ignored anyway (R-BTN-195). */
export interface ConditionReport {
  type: string;
  disposition: 'interrupt' | 'suspend' | 'notify' | null;
  severity: 'critical' | 'high' | 'normal';
  restarts: Record<string, string> | null;
  default: string | null;
  url: string | null;
}

export function checkConditionReport(body: unknown): ConditionReport {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const field of Object.keys(b)) {
    if (!['type', 'disposition', 'handler', 'restarts', 'default', 'severity', 'url'].includes(field)) {
      bad('body', 'condition reports carry filter fields only (R-BTN-33)');
    }
  }
  const type = matches(CONDITION_TYPE, 'type')(b.type);
  if ((type as string).length > CONDITION_TYPE_MAX) bad('type', `must be at most ${CONDITION_TYPE_MAX} characters`);
  if (isCoreOnly(type)) bad('type', 'baton and baton.* are core-only (R-BTN-160)');
  // The report may carry the disposition the runner's file reads; Baton's own word decides
  // (R-BTN-50), so it is only shape-checked, never trusted.
  if (b.disposition !== undefined && b.disposition !== null && !['interrupt', 'suspend', 'notify'].includes(b.disposition as string)) {
    bad('disposition', 'must be interrupt, suspend or notify');
  }
  const severity = b.severity === undefined || b.severity === null ? 'normal' : SEVERITIES.includes(b.severity as never) ? (b.severity as ConditionReport['severity']) : bad('severity', `must be one of ${SEVERITIES.join(', ')}`);
  let restarts: Record<string, string> | null = null;
  if (b.restarts !== undefined && b.restarts !== null) {
    const fault = restartFault(b.restarts);
    if (fault != null) bad('restarts', fault);
    restarts = b.restarts as Record<string, string>;
  }
  const def = optional(b.default, matches(RESTART_ID, 'default')) ?? null;
  if (def != null && (restarts == null || !Object.prototype.hasOwnProperty.call(restarts, def))) bad('default', 'names one of the raise\'s restarts');
  const url = b.url === undefined || b.url === null ? null : isHttpsPointer(b.url) ? (b.url as string) : bad('url', 'must be an https URL of at most 1000 characters');
  if (b.handler !== undefined && b.handler !== null && typeof b.handler !== 'string') bad('handler', 'must be a course id');
  return { type: type as string, disposition: (b.disposition as ConditionReport['disposition']) ?? null, severity, restarts, default: def, url };
}

export function checkConfirmations(v: unknown): { claim_id: number; sha: string }[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 500) bad('confirmations', 'must be a list of at most 500');
  return (v as unknown[]).map((c, i) => {
    if (!isObj(c) || !isInt(c.claim_id)) bad(`confirmations[${i}]`, 'must be {claim_id, sha}');
    return { claim_id: (c as Record<string, unknown>).claim_id as number, sha: matches(GIT_SHA, `confirmations[${i}].sha`)((c as Record<string, unknown>).sha) };
  });
}

/** R-BTN-19: the heartbeat's report that the sidecar has fenced reaped claims — a list, one
 *  entry per claim (B-188); a single object, as runners before B-188 send it, is one entry. */
export function checkFenced(v: unknown): { claim_id: number }[] {
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) ? v : [v];
  if (list.length > MAX_CLAIMS_CAP) bad('fenced', `must list at most ${MAX_CLAIMS_CAP} claims`);
  return list.map((x, i) => {
    if (!isObj(x) || !isInt(x.claim_id) || x.terminated !== true) bad(Array.isArray(v) ? `fenced[${i}]` : 'fenced', 'must be {claim_id, terminated: true}');
    return { claim_id: (x as Record<string, unknown>).claim_id as number };
  });
}

/** §12.2: only an explicit JSON boolean true confirms a destructive action. */
export function checkConfirm(body: unknown): void {
  if (!isObj(body) || body.confirm !== true) throw new BatonError('confirm-required', 'this action takes confirm: true');
}

export function checkRepositoryPurge(body: unknown): string {
  if (!isObj(body)) return bad('body', 'must be a JSON object');
  for (const key of Object.keys(body)) if (key !== 'id' && key !== 'confirm') bad(`body.${key}`, 'unknown field');
  checkConfirm(body);
  return checkRepositoryId(body.id, 'id');
}

export function checkSyncKeyAdd(body: unknown): { public_key: string; role: 'sync' } {
  if (!isObj(body) || Object.keys(body).some((k) => k !== 'public_key' && k !== 'role')) return bad('body', 'must be {public_key, role}');
  if (typeof body.public_key !== 'string') return bad('public_key', 'must be a public SSH key');
  if (body.role !== 'sync') return bad('role', 'must be sync');
  return { public_key: body.public_key, role: body.role };
}

export function checkSyncKeyRevoke(fingerprint: string, body: unknown): void {
  if (!KEY_FINGERPRINT.test(fingerprint)) bad('fingerprint', 'must be an SSH key fingerprint, SHA256:…');
  checkConfirm(body);
  if (Object.keys(body as object).some((k) => k !== 'confirm')) bad('body', 'must contain only confirm');
}

export function checkAccept(body: unknown): { repository: string; sha: string } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  return { repository: checkRepositoryId(b.repository), sha: matches(GIT_SHA, 'sha')(b.sha) };
}

/** `POST /v1/ui/resync` (B-201): the repository whose sync is asked to run, and nothing else.
 *  `force` and `sha` name a forced resync onto a rewritten head, which is not built (R-BTN-11):
 *  they are refused by name, never ignored. */
export function checkResync(body: unknown): { repository: string } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.force !== undefined || b.sha !== undefined) bad('force', 'a forced resync is not built (R-BTN-11): a rewritten history is held, and accepted with POST /v1/ui/board/accept');
  for (const k of Object.keys(b)) if (k !== 'repository') bad(`body.${k}`, 'unknown field');
  return { repository: checkRepositoryId(b.repository) };
}

export function checkInvestigation(course: string, body: unknown) {
  if (!isObj(body) || Object.keys(body).some(k => !['leg','notice','reraised','focus'].includes(k)) ||
    typeof body.notice !== 'number' || !Number.isSafeInteger(body.notice) || body.notice < 0 ||
    typeof body.reraised !== 'number' || !Number.isSafeInteger(body.reraised) || body.reraised < 0 ||
    typeof body.focus !== 'string' || !['priority','retry','recurrence','runner'].includes(body.focus)) {
    return bad('body', 'expected a queue leg, warning id, generation and investigation focus');
  }
  return { course: matches(COURSE_ID, 'course')(course), leg: matches(COURSE_ID, 'leg')(body.leg),
    notice: body.notice, reraised: body.reraised, focus: body.focus as import('../shared/recovery').Focus };
}

/** §6.7: the owner's resolution of an unconfirmed completion. */
export function checkResolve(body: unknown): { action: 'confirm' | 'release' } {
  if (!isObj(body) || (body.action !== 'confirm' && body.action !== 'release') || body.confirm !== true) {
    bad('body', "must be {action: 'confirm' | 'release', confirm: true}");
  }
  return { action: (body as Record<string, unknown>).action as 'confirm' | 'release' };
}

/** R-BTN-163: a restart, with an explicit id if the ticket has multiple conditions. */
export function checkConditionResolve(body: unknown, condition?: number): { restart: string; condition_id?: number } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (k !== 'restart' && (condition !== undefined || k !== 'condition_id')) bad(`body.${k}`, 'unknown field');
  const restart = matches(RESTART_ID, 'restart')(b.restart);
  const id = condition ?? b.condition_id;
  if (id !== undefined && (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)) bad('condition_id', 'must be a positive integer');
  return { restart, condition_id: id as number | undefined };
}

/** Legacy decision clients, until their separate decision producers are retired. */
export function checkDecisionAnswer(body: unknown) {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['decision', 'answer', 'leg'].includes(k)) bad(`body.${k}`, 'unknown field');
  if (typeof b.decision === 'string' && !/^baton[.:]/.test(b.decision) && !isDependencyAnswerId(b.decision) && DECISION_ID.test(b.decision)) {
    // B-110: a decision the ticket's sync posted — the owner's answer to the course's own
    // question (create-pr's third failed review round), one of the decision's options.
    if (typeof b.answer !== 'string' || !DECISION_OPTION.test(b.answer)) bad('answer', `must be one of the decision's options (${DECISION_OPTION})`);
    if (b.leg !== undefined) bad('leg', 'only with the route answer');
    return { decision: b.decision, answer: b.answer as string };
  }
  return bad('decision', 'must name a legacy decision');
}

/** S-BTN-289: a selection must never degrade to the unfiltered action. */
function recoverySelection(value: unknown) {
  if (!isObj(value) || Object.keys(value).some(k => !['course', 'leg', 'notice', 'reraised', 'reason', 'tickets'].includes(k)))
    return bad('selection', 'expected a queue and selected retry decisions');
  const { course, leg, notice, reraised, reason, tickets } = value;
  if (typeof course !== 'string' || !COURSE_ID.test(course) || typeof leg !== 'string' || !COURSE_ID.test(leg) ||
      typeof notice !== 'number' || !Number.isSafeInteger(notice) || notice < 1 ||
      typeof reraised !== 'number' || !Number.isSafeInteger(reraised) || reraised < 0 ||
      typeof reason !== 'string' || !/^(attempts-exhausted|non-retryable:(blocked|spec|capability|contract-output))$/.test(reason))
    return bad('selection', 'invalid queue, notice or retry reason');
  if (!Array.isArray(tickets) || !tickets.length || tickets.length > 50) return bad('selection.tickets', 'select 1 to 50 tickets');
  const seen = new Set<string>();
  const selected = tickets.map(t => {
    if (!isObj(t) || Object.keys(t).length !== 2 || typeof t.ticket_id !== 'string' || !TICKET_ID.test(t.ticket_id) ||
        seen.has(t.ticket_id) || typeof t.condition_id !== 'number' || !Number.isSafeInteger(t.condition_id) || t.condition_id < 1)
      return bad('selection.tickets', 'expected distinct tickets with condition ids');
    seen.add(t.ticket_id);
    return { ticket_id: t.ticket_id, condition_id: t.condition_id };
  });
  return { course, leg, notice, reraised, reason, tickets: selected };
}

/** B-360: repository-scoped filters on open retry decisions. */
export function checkRetryDecisions(body: unknown) {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['decision', 'answer', 'station', 'since', 'dry_run', 'confirm', 'selection'].includes(k)) bad(`body.${k}`, 'unknown field');
  const { decision, answer, station, since, dry_run, confirm } = b;
  if (decision !== 'baton.retries') bad('decision', 'bulk resolve only answers baton.retries');
  if (answer !== 'retry' && answer !== 'park') bad('answer', 'must be retry or park');
  if (station !== undefined && (typeof station !== 'string' || !COURSE_ID.test(station))) bad('station', 'must be a station name');
  let cutoff: number | null = null;
  if (since !== undefined) {
    if (typeof since !== 'string' || !LOCAL_ORDER_AT.test(since)) bad('since', 'must be an ISO 8601 UTC instant');
    cutoff = Date.parse(since as string);
    if (!Number.isFinite(cutoff) || new Date(cutoff).toISOString().slice(0, 19) !== (since as string).slice(0, 19)) bad('since', 'must be an ISO 8601 UTC instant');
  }
  if (dry_run !== undefined && typeof dry_run !== 'boolean') bad('dry_run', 'must be a boolean');
  if (confirm !== undefined && confirm !== true) bad('confirm', 'must be true');
  const selection = b.selection === undefined ? null : recoverySelection(b.selection);
  if (selection && (station !== undefined || since !== undefined)) bad('selection', 'cannot combine a selection with station or since');
  return { answer: answer as 'retry' | 'park', station: (station as string | undefined) ?? null, selection,
    since: cutoff, dry_run: dry_run === true, confirm: confirm === true };
}

/** R-BTN-163: interaction delivery is opt-in on each runner grant. */
export function checkDeliverInteractions(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value === 'boolean') return value;
  return bad('deliver_interactions', 'must be a boolean');
}

export const GRANT_CAPABILITIES_MAX = 64;
export function checkGrantCapabilities(field: string, value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const holding = new RegExp(`^${HOLDING_TYPE}:[A-Za-z0-9:.*_/@-]{1,128}$`);
  if (!Array.isArray(value) || value.length > GRANT_CAPABILITIES_MAX ||
      !value.every((x) => typeof x === 'string' && (NAME.test(x) || holding.test(x)))) {
    return bad(field, `must be at most ${GRANT_CAPABILITIES_MAX} capability names`);
  }
  if (field !== 'capabilities' && value.some((name) => Object.hasOwn(ROLES, name))) {
    return bad(field, 'name capabilities, not legacy roles');
  }
  return value;
}

export function checkGrantMaxClaims(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CLAIMS_CAP) return value;
  return bad('max_claims', `must be an integer from 1 to ${MAX_CLAIMS_CAP}`);
}

/** R-BTN-12: stop_holder is an option on setting a hold, never on lifting one. */
export function checkOverride(body: unknown): { expedite?: boolean; hold?: boolean; stop_holder?: boolean; execution?: 'external' | 'factory'; reservation_id?: string } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.execution !== undefined) {
    if (b.execution !== 'external' && b.execution !== 'factory') return bad('execution', 'must be external or factory');
    const field = b.execution === 'external' ? 'confirm' : 'reservation_id';
    for (const k of Object.keys(b)) if (k !== 'execution' && k !== field) bad(`body.${k}`, 'unknown field');
    if (b.execution === 'factory') return { execution: b.execution, reservation_id: matches(/^[a-f0-9]{32}$/, field)(b.reservation_id) };
    checkConfirm(b);
    return { execution: b.execution };
  }
  for (const k of Object.keys(b)) if (!['expedite', 'hold', 'stop_holder', 'confirm'].includes(k)) bad(`body.${k}`, 'unknown field');
  for (const k of ['expedite', 'hold', 'stop_holder']) if (b[k] !== undefined && typeof b[k] !== 'boolean') bad(k, 'must be a boolean');
  if (b.expedite === undefined && b.hold === undefined) bad('body', 'names expedite or hold');
  if (b.stop_holder !== undefined && b.hold !== true) bad('stop_holder', 'requires hold: true');
  if (b.stop_holder === true) checkConfirm(b);
  return { expedite: b.expedite as boolean | undefined, hold: b.hold as boolean | undefined, stop_holder: b.stop_holder as boolean | undefined };
}

export function checkWorkAttestation(body: unknown, repository: string): WorkAttestation {
  if (!isObj(body)) return bad('body', 'must be an object');
  for (const k of Object.keys(body)) if (!['type', 'subject', 'value', 'nonce', 'lapses_at'].includes(k)) bad(k, 'unknown field');
  const { type, subject, value, nonce, lapses_at } = body;
  if (typeof type !== 'string' || !parseSchemaId(type)) return bad('type', 'must be a schema id');
  if (!isObj(subject)) return bad('subject', 'must name a ticket');
  for (const k of Object.keys(subject)) if (!['ticket', 'head', 'ref', 'run'].includes(k)) bad(`subject.${k}`, 'unknown field');
  const { head, ref, run } = subject;
  const ticket = typeof subject.ticket === 'string' ? (subject.ticket.includes(':') ? subject.ticket : qualify(repository, subject.ticket)) : '';
  if (!TICKET_ID.test(ticket) || repositoryOf(ticket) !== repository) bad('subject.ticket', `must name a ticket of ${repository}`);
  if (head !== undefined && (typeof head !== 'string' || !GIT_SHA.test(head))) return bad('subject.head', 'must be a full commit SHA');
  if (ref !== undefined && (typeof ref !== 'string' || !/^[^\s\x00-\x1f]{1,200}$/.test(ref))) return bad('subject.ref', 'must be a short ref');
  if (run !== undefined && (typeof run !== 'string' || !/^r_[0-9A-HJKMNP-TV-Z]{26}$/i.test(run))) return bad('subject.run', 'must be a run id');
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(nonce)) return bad('nonce', 'must be a short idempotency key');
  if (lapses_at !== undefined && (typeof lapses_at !== 'number' || !Number.isSafeInteger(lapses_at) || lapses_at < 0)) return bad('lapses_at', 'must be a timestamp in milliseconds');
  if (value === undefined || new TextEncoder().encode(JSON.stringify(value)).length > VALUE_MAX_BYTES) bad('value', 'must fit in 4 KB');
  return { type, subject: { ticket, head, ref, run }, value, nonce, lapses_at };
}

export function isFactRef(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 200 && (GIT_SHA.test(v.toLowerCase()) || /^https?:\/\/[^\s<>"{}]+$/.test(v));
}

export function checkCoverage(a: WorkAttestation, now: number): CoverageValue {
  if (a.subject.head !== undefined || a.subject.ref !== undefined || a.subject.run !== undefined) bad('subject', 'coverage names only a ticket');
  const v = a.value;
  if (!isObj(v) || Object.keys(v).some((k) => !['mapping_revision', 'registration_revision', 'covered', 'known_open', 'result', 'digest', 'observed_at'].includes(k))) {
    return bad('value', 'expected a coverage summary');
  }
  const { mapping_revision, registration_revision, covered, known_open, result, digest, observed_at } = v;
  const hash = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
  const indices = (x: unknown): x is number[] => Array.isArray(x) && x.length <= COVERAGE_MAX_REPOS
    && x.every((n, i) => Number.isInteger(n) && n >= 0 && n < COVERAGE_MAX_REPOS && (i === 0 || x[i - 1] < n));
  if (!hash(mapping_revision) || !hash(registration_revision) || !hash(digest)) return bad('value', 'expected full mapping, registration and coverage digests');
  if (!indices(covered)) {
    return bad('value.covered', 'expected sorted unique repository indices');
  }
  if (result !== 'merged' && result !== 'open' && result !== 'incomplete' && result !== 'unknown') return bad('value.result', 'expected a coverage result');
  if (typeof known_open !== 'boolean' || (result !== 'unknown' && known_open !== (result === 'open')) || (known_open && !covered.length)) {
    return bad('value.known_open', 'must agree with the coverage result and covered repositories');
  }
  if (typeof observed_at !== 'number' || !Number.isSafeInteger(observed_at) || observed_at < 0 || observed_at > now
    || a.lapses_at === undefined || a.lapses_at <= now || a.lapses_at > observed_at + COVERAGE_MAX_MS) {
    return bad('lapses_at', 'expected a live observation of no more than five minutes');
  }
  return { mapping_revision, registration_revision, covered, known_open, result, digest, observed_at };
}

/** The standard schema is checked first. Bind its ref to the stored subject and leave next to the course. */
export function checkServiceArrival(a: WorkAttestation): { ref: string; leg: string; reached: string } {
  const { ref, leg, reached, next } = a.value as Record<string, unknown>;
  if (!isFactRef(ref)) return bad('value.ref', 'must be a URL or full commit SHA');
  if (a.subject.head !== undefined || a.subject.run !== undefined || (a.subject.ref !== undefined && a.subject.ref !== ref)) {
    return bad('subject', 'must name the ticket and match the arrival ref');
  }
  if (typeof leg !== 'string' || !COURSE_ID.test(leg)) return bad('value.leg', 'must be a leg id');
  if (typeof reached !== 'string' || !COURSE_ID.test(reached)) return bad('value.reached', 'must be a station id');
  if (next !== undefined) return bad('value.next', 'the course chooses the next leg');
  return { ref, leg, reached };
}

/** What `POST /v1/repositories/{repository}/attestations` reads of R-BTN-181's envelope (§14):
 *  `{type, subject: {ticket}, value}`. B-7's slice takes `std:decision@1` alone — a person leg's
 *  answer (R-BTN-116), the type `baton decision answer` writes (R-BTN-127); the attestation store
 *  itself arrives with B-146, which widens this. */
export interface AnswerAttestation {
  type: string;
  /** A qualified ticket id, or a local one of `repository`. */
  ticket: string;
  value: { id?: string; leg?: string; option: string; reached?: string; ref?: string; answered_by?: string; commit?: string };
}

export function checkAttestation(body: unknown, repository: string): AnswerAttestation {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['type', 'subject', 'value'].includes(k)) bad(`body.${k}`, 'unknown field');
  if (b.type !== DECISION_TYPE_NAME) bad('type', `must be ${DECISION_TYPE_NAME} — the one attestation Baton reads here (R-BTN-116); the rest arrive with B-146`);
  if (!isObj(b.subject)) bad('subject', 'must be {ticket}');
  else for (const k of Object.keys(b.subject)) if (k !== 'ticket') bad(`subject.${k}`, 'unknown field');
  const raw = (b.subject as Record<string, unknown>).ticket;
  if (typeof raw !== 'string' || !raw.length) bad('subject.ticket', 'must name the ticket');
  const ticket = (raw as string).includes(':') ? raw as string : `${repository}:${raw as string}`;
  if (!TICKET_ID.test(ticket) || repositoryOf(ticket) !== repository) bad('subject.ticket', `must be a ticket of ${repository}`);
  if (!isObj(b.value)) bad('value', `must be a ${DECISION_TYPE_NAME} value`);
  const v = b.value as Record<string, unknown>;
  for (const k of Object.keys(v)) if (!['id', 'leg', 'option', 'reached', 'ref', 'answered_by', 'commit'].includes(k)) bad(`value.${k}`, 'unknown field');
  if (typeof v.option !== 'string' || !v.option.length) bad('value.option', 'must name the option the person chose');
  const str = (k: string) => {
    if (v[k] !== undefined && (typeof v[k] !== 'string' || !(v[k] as string).length)) bad(`value.${k}`, 'must be a non-empty string');
  };
  str('id'); str('leg'); str('reached'); str('ref'); str('answered_by'); str('commit');
  return { type: b.type as string, ticket, value: v as AnswerAttestation['value'] };
}

/** The one attestation type either side of the API reads (R-BTN-116; R-BTN-191's list arrives
 *  with B-146): a person's answer to a person leg, `{id, leg, option, reached, ref?, …}`. */

// ── blocks, external resources and readings (§2g R-BTN-75–78, §2l R-BTN-101; R3-1251) ─────

/** R-BTN-76: an external resource's name — opaque to core (`llm:<model>`, `github-api`). */
export { RESOURCE_NAME };
/** An instance's name (`opencode-go:go_plus`, a `service` resource's own): the resource rule with
 *  `_` (spec-silent, recorded on R3-1251 — the scenarios' own instances carry it). */
export const INSTANCE_NAME = /^[a-z][a-z0-9_:./-]{0,79}$/;
/** R-BTN-78: a decision's id and its `asks` label. */
export { DECISION_ID };
export const ASKS = /^[a-z][a-z0-9-]{0,31}$/;
/** R-BTN-76 (§6.3): a resource's two scopes. A `service` resource is its own one instance; an
 *  `account` one has a registered instance per account. What a runner uses is the repository's:
 *  the `service` instance and the account instances that list it. */
export const RESOURCE_SCOPES = ['account', 'service'] as const;
/** Readings one post carries, decisions one ticket posts (spec-silent,
 *  recorded on R3-1251). */
export const READINGS_MAX = 50;
export const DECISIONS_MAX = 32;
/** B-110: a posted decision's option id — what the owner answers (`merge`, `round`, …). */
export const DECISION_OPTION = /^[a-z][a-z0-9-]{0,31}$/;
/** B-110: a posted decision's options, at most this many, each granting at most this many runs. */
export const DECISION_OPTIONS_MAX = 8;
export const DECISION_GRANT_MAX = 10;
/** B-110: a posted decision's question — one line of display text, rendered as text (§10.4). */
export const DECISION_QUESTION = displayLine(300);
/** R-BTN-76, R-BTN-101: how long a reading may stay in force, in seconds, by who posts it. An
 *  administrator's reading is one more instrument's, held to the same limits (R-BTN-181). */
export const VALID_FOR = { default_s: 3600, state_s: 24 * 3600, measure_s: 31 * 24 * 3600 } as const;

/** R-BTN-58: a key an owner or administrator registered works only where it is granted; any other
 *  (a bearer token, a BATON_KEYS seed key) keeps its interim reach on every repository. The one
 *  test of `credentials.created_by`, in TypeScript and as SQL over a column. */
export const isGrantedKey = (createdBy: string | null | undefined): boolean => !!createdBy && /^(owner|admin):/.test(createdBy);

const TOKEN_KEY = /^brt_([0-9a-f]{16})_[0-9a-f]{64}$/;
export const registrationTokenId = (token: string) => TOKEN_KEY.exec(token)?.[1] ?? null;
export const checkRegistrationTokenId = (id: string) => /^[0-9a-f]{16}$/.test(id) ? id : bad('id', 'must be a registration token id');
export const DAY_MS = 86_400_000;

export function checkRunnerCutover(body: unknown) {
  if (!isObj(body)) return bad('body', 'must be an object');
  checkConfirm(body);
  const only = (...fields: string[]) => {
    for (const field of Object.keys(body)) if (!fields.includes(field)) bad(field, 'unknown field');
  };
  const { action, legacy_id, repository, public_key, hostname } = body;
  if (action === 'freeze' || action === 'finish') {
    only('action', 'confirm');
    return { action } as const;
  }
  if (typeof legacy_id !== 'string' || !(KEY_FINGERPRINT.test(legacy_id) || /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(legacy_id))) return bad('legacy_id', 'must be a credential ID');
  if (action === 'retire') {
    only('action', 'confirm', 'legacy_id', 'repository');
    return { action, legacy_id, repository: repository === undefined ? null : checkRepositoryId(repository) } as const;
  }
  if (action !== 'provision') return bad('action', 'must be freeze, provision, retire or finish');
  only('action', 'confirm', 'legacy_id', 'hostname', 'public_key');
  if (typeof hostname !== 'string' || !HOSTNAME.test(hostname)) return bad('hostname', 'must be a hostname');
  if (typeof public_key !== 'string') return bad('public_key', 'must be an API key public line');
  return { action, legacy_id, hostname, public_key } as const;
}

export function registrationBody(value: unknown) {
  const b = registrationObject(value, ['name', 'public_key', 'api_key']);
  const name = typeof b.name === 'string' && HOSTNAME.test(b.name) ? b.name : bad('name', 'must be a hostname');
  if (b.api_key === true && b.public_key === undefined) return { name, publicKey: null };
  if (b.api_key === undefined && typeof b.public_key === 'string') return { name, publicKey: b.public_key };
  return bad('body', 'supply a public_key or api_key: true, not both');
}

export function registrationObject(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad('body', 'must be a JSON object');
  const b = value as Record<string, unknown>;
  for (const field of Object.keys(b)) if (!fields.includes(field)) bad(field, 'unknown field');
  return b;
}

export function tokenScope(value: unknown) {
  const b = registrationObject(value, ['role', 'capabilities', 'ttl_s', 'uses', 'grant_ttl_s']);
  if (b.role !== 'runner') bad('role', 'must be runner');
  const capabilities = b.capabilities === undefined ? [] : b.capabilities;
  if (!Array.isArray(capabilities) || capabilities.length > 64 || capabilities.some((c) =>
    typeof c !== 'string' || !CAPABILITY_NAME.test(c) || c === 'human-operator' || c === 'capability:human-operator')) {
    return bad('capabilities', 'must be at most 64 capability names, without human-operator');
  }
  const bounded = (field: string, fallback: number, max: number) => {
    const v = b[field] === undefined ? fallback : b[field];
    return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : bad(field, `must be an integer from 1 to ${max}`);
  };
  const ttl = bounded('ttl_s', 7 * DAY_MS / 1000, 30 * DAY_MS / 1000);
  return { capabilities: capabilities as string[], ttl, uses: bounded('uses', 1, 100), grantTtl: bounded('grant_ttl_s', ttl, 90 * DAY_MS / 1000) };
}
export const grantedKeySql = (column: string) => `(${column} LIKE 'owner:%' OR ${column} LIKE 'admin:%')`;

export const isInstanceName = (v: unknown): v is string => typeof v === 'string' && INSTANCE_NAME.test(v);

/** A reading's `nonce` and `signature` (B-145) are its retired signature — R-BTN-181: a reading
 *  is authenticated by the request that posts it and carries no signature of its own. They are
 *  read and ignored while the history's Migrations entry "part 4's retired fields" lasts; the
 *  caller logs each `deprecated-field` and drops it. */
const RETIRED_READING = ['nonce', 'signature'] as const;

/** One reading's envelope (R-BTN-76, R-BTN-101), checked before any write; `detail` against its
 *  resources' schema is the caller's, which knows them. `valid_for_s` is seconds. `retired` names
 *  the fields the post carried that the window still reads (never a refusal of the reading). */
export interface Reading {
  instance: string;
  kind: 'state' | 'measure';
  available: boolean | null;
  until: number | null;
  valid_for_s: number;
  detail: unknown;
  retired: string[];
}
export function checkReading(v: unknown, field: string, maxStateS: number): Reading {
  if (!isObj(v)) bad(field, 'must be an object');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!['instance', 'kind', 'available', 'until', 'valid_for_s', 'valid_for', 'detail', ...RETIRED_READING].includes(k)) bad(`${field}.${k}`, 'is not a reading field');
  if (!isInstanceName(r.instance)) bad(`${field}.instance`, 'must be an instance name');
  const retired = [...RETIRED_READING, 'valid_for'].filter((k) => r[k] !== undefined);
  const raw = r.kind ?? 'state';
  if (raw !== 'state' && raw !== 'measure') bad(`${field}.kind`, "must be 'state' or 'measure'");
  const kind = raw as Reading['kind'];
  const max = kind === 'measure' ? VALID_FOR.measure_s : maxStateS;
  // Keep the old spelling until the client floor excludes clients that send it.
  const valid = r.valid_for_s !== undefined ? r.valid_for_s : r.valid_for ?? VALID_FOR.default_s;
  if (!Number.isSafeInteger(valid) || (valid as number) < 1 || (valid as number) > max) bad(`${field}.valid_for_s`, `must be 1 to ${max} seconds`);
  if (kind === 'measure') {
    if (r.available !== undefined || r.until !== undefined) bad(field, 'a measure carries only detail and valid_for_s');
    if (r.detail === undefined) bad(`${field}.detail`, 'a measure carries a detail');
    return { instance: r.instance as string, kind, available: null, until: null, valid_for_s: valid as number, detail: r.detail, retired };
  }
  if (typeof r.available !== 'boolean') bad(`${field}.available`, 'must be a boolean');
  if (r.until !== undefined && (r.available || !isTime(r.until))) bad(`${field}.until`, 'is epoch ms, for an unavailable instance only');
  return { instance: r.instance as string, kind, available: r.available as boolean, until: (r.until as number | undefined) ?? null, valid_for_s: valid as number, detail: r.detail, retired };
}

/** A readings post: `{readings: [...]}`, each checked. */
export function checkReadings(body: unknown, maxStateS: number = VALID_FOR.state_s): Reading[] {
  if (!isObj(body) || !Array.isArray(body.readings) || body.readings.length < 1 || body.readings.length > READINGS_MAX) bad('readings', `must be a list of 1 to ${READINGS_MAX}`);
  return ((body as { readings: unknown[] }).readings).map((r, i) => checkReading(r, `readings[${i}]`, maxStateS));
}

/** `POST /v1/admin/resources` (R-BTN-76): the schema itself is detailSchema.ts's to judge. */
export function checkResource(body: unknown): { name: string; scope: (typeof RESOURCE_SCOPES)[number]; detail_schema: unknown } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['name', 'scope', 'detail_schema'].includes(k)) bad(`body.${k}`, 'is not a field of a resource');
  if (typeof b.name !== 'string' || !RESOURCE_NAME.test(b.name)) bad('name', `must match ${RESOURCE_NAME}`);
  if (!RESOURCE_SCOPES.includes(b.scope as never)) bad('scope', `must be one of ${RESOURCE_SCOPES.join(', ')} (R-BTN-76)`);
  if (b.detail_schema === undefined) bad('detail_schema', 'is required');
  return { name: b.name as string, scope: b.scope as (typeof RESOURCE_SCOPES)[number], detail_schema: b.detail_schema };
}

/** `POST /v1/admin/instances` (R-BTN-76): an account instance, what it serves and who may use it. */
export function checkInstance(body: unknown): { name: string; serves: string[]; repositories: string[] } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['name', 'serves', 'repositories'].includes(k)) bad(`body.${k}`, 'is not a field of an instance');
  if (typeof b.name !== 'string' || !INSTANCE_NAME.test(b.name)) bad('name', 'must be an instance name');
  if (!Array.isArray(b.serves) || b.serves.length < 1 || b.serves.length > 64 || !b.serves.every((s) => typeof s === 'string' && RESOURCE_NAME.test(s))) bad('serves', 'must be 1 to 64 resource names');
  if (!Array.isArray(b.repositories) || b.repositories.length > 64) bad('repositories', 'must be a list of at most 64 repository ids');
  const repositories = (b.repositories as unknown[]).map((r, i) => checkRepositoryId(r, `repositories[${i}]`));
  return { name: b.name as string, serves: [...new Set(b.serves as string[])].sort(), repositories: [...new Set(repositories)].sort() };
}

/** `PUT /v1/admin/capacities` (R-BTN-178, §6.11): `{capability, capacity}` — the capability one
 *  expanded `<type>:<value>`, never a role (a role has no colon), a `credential:` or `runner:`
 *  capability, `<type>:*` or the bare `human-operator`; the capacity an integer 1–64, or null to
 *  clear. A capability with no capacity has unlimited seats. */
export function checkCapacity(body: unknown): { capability: string; capacity: number | null } {
  if (!isObj(body)) bad('body', 'must be a JSON object');
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['capability', 'capacity'].includes(k)) bad(`body.${k}`, 'is not a field of a capacity');
  const CAPABILITY_TYPE = /^[a-z][a-z0-9-]{0,31}$/;
  if (typeof b.capability !== 'string' || !b.capability.includes(':')) {
    bad('capability', 'must be one expanded <type>:<value> capability — a role or the bare human-operator names no thing to share (R-BTN-121, R-BTN-178)');
  }
  const colon = (b.capability as string).indexOf(':');
  const type = (b.capability as string).slice(0, colon);
  const value = (b.capability as string).slice(colon + 1);
  if (!CAPABILITY_TYPE.test(type)) bad('capability', `the type ${JSON.stringify(type)} must match ${CAPABILITY_TYPE}`);
  if (type === 'credential') bad('capability', 'a credential:<NAME> names a secret this runner alone receives, never a shared thing (R-BTN-144)');
  if (type === 'runner') bad('capability', 'a runner:<name> is per runner identity, never a shared thing (R-BTN-133)');
  if (!/^[^\s:*]{1,128}$/.test(value)) bad('capability', 'the value must be 1 to 128 characters, none of them whitespace, "*" or ":"');
  if (b.capacity === null) return { capability: b.capability as string, capacity: null };
  if (typeof b.capacity !== 'number' || !Number.isInteger(b.capacity) || b.capacity < 1 || b.capacity > 64) bad('capacity', 'must be an integer 1 to 64, or null to clear');
  return { capability: b.capability as string, capacity: b.capacity as number };
}

/** A blocks query's `on` (R-BTN-75): `<kind>:<ref>`, the ref an id, a name or `*`. */
export function checkBlockedOn(v: string): { kind: 'ticket' | 'capability' | 'decision'; ref: string } {
  const i = v.indexOf(':');
  const kind = i < 0 ? '' : v.slice(0, i);
  const ref = i < 0 ? '' : v.slice(i + 1);
  if (!['ticket', 'capability', 'decision'].includes(kind)) bad('on', 'must be ticket:, capability: or decision: and a name');
  if (!(ref === '*' || /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/.test(ref))) bad('on', 'names a malformed ref');
  return { kind: kind as 'ticket', ref };
}

/** R-BTN-80, R-BTN-103: what one heartbeat's `couriers` or one courier registration may name
 *  (spec-silent, recorded on R3-1256); a claim takes at most 50 notices. */
export const COURIERS_MAX = 16;
export const ASKS_MAX = 8;
export const CLAIM_MAX = 50;
/** A courier's label for how it delivered (§10.4: text, short). */
const CHANNEL = /^[A-Za-z0-9][A-Za-z0-9 ._:@/-]{0,63}$/;

/** A heartbeat's `couriers` (R-BTN-103): `[{repository, asks: [<label>]}]`, absent for none. As
 *  with `transcripts`, a list that is not one, or is over its bound, refuses the heartbeat; an entry that
 *  fails its own check — a repository id, a label, a repeat — is returned refused and reported,
 *  never refusing the heartbeat, which would stop `last_seen_at` and get a live runner reaped. */
export function checkCouriers(v: unknown): { entries: { repository: string; asks: string[] }[]; refused: { repository: string; code: string }[] } {
  if (v === undefined) return { entries: [], refused: [] };
  if (!Array.isArray(v) || v.length > COURIERS_MAX) bad('couriers', `must be a list of at most ${COURIERS_MAX}`);
  const seen = new Set<string>();
  const entries: { repository: string; asks: string[] }[] = [];
  const refused: { repository: string; code: string }[] = [];
  for (const x of v as unknown[]) {
    const named = isObj(x) && typeof x.repository === 'string' ? x.repository.slice(0, 100) : '';
    try {
      if (!isObj(x)) bad('couriers[]', 'must be an object');
      const e = x as Record<string, unknown>;
      for (const k of Object.keys(e)) if (k !== 'repository' && k !== 'asks') bad(`couriers[].${k}`, 'unknown field');
      const repository = checkRepositoryId(e.repository, 'couriers[].repository');
      if (seen.has(repository)) bad('couriers[]', `repeats ${repository}`);
      entries.push({ repository, asks: checkAsks(e.asks, 'couriers[].asks') });
      seen.add(repository);
    } catch (err) {
      // Only a field check's refusal is an entry's; anything else is a bug and goes up.
      if (!(err instanceof BatonError) || err.code !== 'invalid-params') throw err;
      refused.push({ repository: named, code: 'invalid-params' });
    }
  }
  return { entries, refused };
}

/** A courier's `asks` (R-BTN-80): 1 to 8 labels, each `ASKS`. */
export function checkAsks(v: unknown, field = 'asks'): string[] {
  if (!Array.isArray(v) || !v.length || v.length > ASKS_MAX || !v.every((a) => typeof a === 'string' && ASKS.test(a))) {
    bad(field, `must be 1 to ${ASKS_MAX} labels, each matching ${ASKS}`);
  }
  return [...new Set(v as string[])].sort();
}

/** A mark's body (R-BTN-80): `{state: 'sent'|'failed', channel?}`. */
export function checkMark(v: unknown): { state: 'sent' | 'failed'; channel: string | null } {
  if (!isObj(v)) bad('body', 'must be a JSON object');
  const b = v as Record<string, unknown>;
  for (const k of Object.keys(b)) if (k !== 'state' && k !== 'channel') bad(`body.${k}`, 'unknown field');
  if (b.state !== 'sent' && b.state !== 'failed') bad('state', "must be 'sent' or 'failed'");
  if (b.channel !== undefined && !(typeof b.channel === 'string' && CHANNEL.test(b.channel))) bad('channel', 'must be a short label');
  return { state: b.state as 'sent' | 'failed', channel: (b.channel as string | undefined) ?? null };
}

/** A claim's body (R-BTN-80): `{limit?}`, at most 50; absent or empty takes 50. */
export function checkNoticeClaim(v: unknown): number {
  if (v == null) return CLAIM_MAX;
  if (!isObj(v)) bad('body', 'must be a JSON object');
  const b = v as Record<string, unknown>;
  for (const k of Object.keys(b)) if (k !== 'limit') bad(`body.${k}`, 'unknown field');
  if (b.limit === undefined) return CLAIM_MAX;
  if (!Number.isInteger(b.limit) || (b.limit as number) < 1 || (b.limit as number) > CLAIM_MAX) bad('limit', `must be an integer from 1 to ${CLAIM_MAX}`);
  return b.limit as number;
}

/** The arena retry setting (R-BTN-23). Stored historical decisions are not revalidated. */
export function checkRetry(value: unknown): RetryPolicy {
  if (!isObj(value) || Object.keys(value).some((k) => k !== 'backoff' && k !== 'max_failed')) return bad('retry', 'must be {backoff, max_failed}');
  const max = value.max_failed;
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 10) return bad('retry.max_failed', 'must be an integer from 1 to 10');
  return { backoff: checkBackoff(value.backoff, 'retry.backoff'), max_failed: max };
}

export function checkBackoff(value: unknown, field: string): Backoff {
  if (!isObj(value) || Object.keys(value).some((k) => !['first_s', 'factor', 'cap_s'].includes(k))) return bad(field, 'must be {first_s, factor, cap_s}');
  const { first_s, factor, cap_s } = value;
  if (typeof first_s !== 'number' || !Number.isFinite(first_s) || first_s < 60 || first_s > 30 * 86400) return bad(`${field}.first_s`, 'must be seconds from 60 to 2592000');
  if (typeof cap_s !== 'number' || !Number.isFinite(cap_s) || cap_s < first_s || cap_s > 30 * 86400) return bad(`${field}.cap_s`, 'must be seconds from first_s to 2592000');
  // Legacy lists need not ascend; their second/first ratio may be less than one.
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) return bad(`${field}.factor`, 'must be a finite positive number');
  return { first_s, factor, cap_s };
}
export function checkRosterAttestation(body: unknown): RosterAttestation {
  if (!isObj(body) || body.type !== ROSTER_TYPE || Object.keys(body).length !== 2 || !isObj(body.value)) {
    return bad('roster_attestation', `must contain type ${ROSTER_TYPE} and value`);
  }
  const { host, source, members } = body.value;
  if (Object.keys(body.value).length !== 3 || typeof host !== 'string' || host.length > 256 ||
      !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?$/.test(host) || !isRosterSource(source) ||
      !Array.isArray(members) || members.length > ROSTER_MAX_MEMBERS || !members.every(isAccountId)) {
    return bad('roster_attestation.value', 'must contain a host, roster source, and immutable account IDs');
  }
  return { type: ROSTER_TYPE, value: { host, source, members: [...new Set(members)].sort() } };
}
