import { boundedJson, checkDibberSource, checkRosterAttestation, GIT_SHA, isSourceBranch, type DibberSource } from './validate';
import { ROSTER_TYPE, type RosterAttestation } from '../shared/roster';

/** The owner's ruling (2026-11-26, R-BTN-134): a branch source has no trust model, and wherever
 *  Baton shows one it says so. `repository` is named where the reader knows it. */
export const unpinnedSourceWarning = (course: string, s: { branch: string; sha?: string; repository?: string }): string =>
  `course ${course} follows branch ${s.branch}${s.repository ? ` of ${s.repository}` : ''}${s.sha ? ` (resolved to ${s.sha.slice(0, 10)})` : ''}: unpinned, no trust check — for development only; pin a commit for production`;
// board.ts — what a board snapshot becomes in the `tickets` cache (BATON_SPEC §4, §7.1,
// R-BTN-33/35). Pure: the core does the SQL, on either host. Only filter fields survive — an item's
// body, Status notes, exit criteria and PR list never reach Baton; the dashboard links each
// item to its file on GitHub instead.
import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { parseTranscriptRepo } from './links';
import { BatonError } from './http';
import { sha256HexSync } from './policy';
import { parseCapabilityTypes, type CapabilityTypes } from './capabilityTypes';
import { checkRegistry, COURSE_ID, type RegistryEntry } from './courses';
import { requirementKeys, requirementOf, type PostedDependency } from './ticketRequirement';
import { ASKS, COURSE_ID as LEG_ID, DECISION_GRANT_MAX, DECISION_ID, DECISION_OPTION, DECISION_OPTION_LABEL, DECISION_OPTIONS_MAX, DECISION_QUESTION, DECISIONS_MAX, DEPENDENCY_ID, isHttpsPointer, LOCAL_ID, SESSION_NAME, TAG, HOLDING_TYPE, HOLDING_VALUE, repositoryOf } from './validate';
import type { Step } from './graph';
import { checkOutsideNeed, OUTSIDE_NEEDS_MAX, releaseSpec, type OutsideNeed } from './validate';

/** R-BTN-83: a placed ticket at a known non-end station needs a queued leg, not just readiness. */
export function missingQueuedLeg(st: Pick<PostedStation, 'station' | 'next_leg'>, ends: ReadonlySet<string>): boolean {
  return st.next_leg === null && !ends.has(st.station);
}

/** One factory-state item, as the sync posts it (`docs/scripts/factory-state.mjs`). Only the
 *  keys named here are read; anything else in the item is ignored. */
export interface StateItem {
  id: string;
  title: string;
  status: string;
  project?: string | null;
  order?: number | null;
  tags?: string[];
  requires?: string[] | null;
  queue: string;
  node: string;
  dependsOn?: string[];
  blockedBy?: string[];
  /** Not in factory-state's items today: the sync adds it from each item's `repos:`
   *  frontmatter (R3-1207). Absent, the row stores `[]`. */
  repos?: string[];
  /** factory-state's date the item entered its status (`YYYY-MM-DD`): for an in-progress item,
   *  its claim note's date, which the legacy import's `reap_after` counts from (§13). */
  since?: string;
  /** The claim note's holder session (`holderOf`), when the sync posts it: the legacy runner's
   *  session name, which adoption matches (§13 step 3). */
  holder?: string;
  /** The ticket's course (R-BTN-48): absent, `roadmap-pr`, so no existing docs item changes. */
  course?: string;
}

/** A ticket's course when its item names none (R-BTN-48). */
export const DEFAULT_COURSE = 'roadmap-pr';

/** A ticket of §7.1's normative post. Only the generic fields are read; `course` (opaque, for the
 *  course, R-BTN-99) and `not_before` (R3-1259) are accepted unread. */
export interface PostedTicket {
  recovery?: import('../shared/recovery').ForgeReading;
  id: string;
  course_id: string;
  course?: unknown;
  /** The ticket's file, when it has one: a `custom` source with `versions: "current"` may post a
   *  ticket with no path at all (§4.4, B-183) — its `key` then names it. */
  path?: string;
  /** B-183 (R-BTN-74): the ticket source's opaque version for this ticket — the markdown
   *  source's is the ticket file's blob id at the posted commit. Absent (`''` stored): no
   *  version held, compared with nothing. Baton compares versions for equality only (values 4). */
  version?: string;
  /** B-183 (R-BTN-147): the source's stable name for the ticket, by which a dropped and
   *  re-added ticket is detected as `renumbered`. Absent: the ticket's `path`. */
  key?: string;
  title: string;
  requires: string[];
  operator_only: boolean;
  expedite: boolean;
  depends_on: string[];
  blocked_by: string[];
  depends_at?: PostedDependency[];
  outside_needs?: OutsideNeed[];
  repos: string[];
  rank?: number | null;
  /** R-BTN-86 (§4.6): the ticket's parent, a LOCAL id of the same repository as the sync reads
   *  it from the ticket file's `parent:`. Shape-bounded here; whether it is stored — qualified —
   *  is the snapshot's to decide (`resolveParents`): a parent that is not a local id, names the
   *  ticket itself, closes a cycle or lies more than 4 generations below a root (R-BTN-149) is
   *  stored as none and logged `parent-invalid`; one naming no known ticket is stored and drawn
   *  orphaned. No snapshot is refused for a parent. */
  parent?: string | null;
  /** Shown, never read (§2b). */
  display?: { status?: string; group?: string; project?: string };
  /** R-BTN-116: the queued person leg's question (§4.4) — stored only while the ticket's queued
   *  leg is a person's; any other is dropped and logged `question-dropped`. */
  question?: PostedQuestion | null;
  /** B-127 item 7: the brief's mark — `{signed, signer?, commit}`. Marked whether or not the
   *  repository requires signed control; `signer` is the signing key's fingerprint. */
  brief?: { signed: boolean; signer?: string; commit: string };
}

/** R-BTN-116: the question a ticket source posts for its queued person leg — an id for the
 *  question, where git holds its text, its severity (R-BTN-125) and its options, each naming the
 *  outcome in the leg's `to` it chooses. With no options posted, the leg's own outcomes are its
 *  options, each under its own name (§6.4). */
export interface PostedQuestion {
  id: string;
  url?: string | null;
  severity?: string | null;
  options?: { id: string; reached: string }[] | null;
}

/** Where the sync places a ticket (R-BTN-70, §7.1 `stations`). */
export interface PostedStation {
  station: string;
  path: Step[];
  next_leg: string | null;
  next_source: string;
  handoff_url: string | null;
  next: { leg: string; state: 'ready' | 'waiting'; waiting_on: string | null }[];
  /** R-BTN-78: the ticket's open decisions as its sync posts them; checked for shape here, each
   *  one's `leg` and `url` judged against the ticket when stored (`Blocks.posted`). */
  decisions?: PostedDecision[];
  /** Tags barred from each leg of the course the sync knows them for (`ticket_bars`). */
  bars: Record<string, string[]>;
}

/** R-BTN-78: an open decision a sync posts with a ticket's station. */
export interface PostedDecision {
  id: string;
  leg?: string | null;
  asks: string;
  url?: string | null;
  /** B-110: the question, one line of display text (rendered as text, §10.4). */
  question?: string | null;
  /** B-110: what the owner may answer (`baton owner resolve`), and the runs each answer grants
   *  a leg of the ticket beyond its `max_runs` (§6.8) — the answer carries the grant. */
  options?: PostedDecisionOption[];
}

export interface PostedDecisionOption {
  id: string;
  label?: string;
  recommended?: boolean;
  hold?: 'parked';
  grants?: { leg: string; runs: number };
}

export interface BoardPayload {
  sha: string;
  parent_sha: string | null;
  /** The number `POST /v1/sync/observation` handed out before the sync read anything (R-BTN-62). */
  observation: number;
  force?: boolean;
  /** B-183 (§4.3): the commit the post's tickets were read at, when that is not `sha` itself —
   *  a confirm-only re-post of the head from a checkout behind it (§7.1) carries the head's
   *  `sha` with a body read at the checkout. A refresh materializes tickets only when this is
   *  the head (`read_sha === sha`); absent, a refresh changes no ticket row (an older CLI's
   *  post). The new-head path never reads it: its body is read at its `sha` by construction. */
  read_sha?: string;
  /** B-183 (R-BTN-74, §4.4): the ticket source's declaration — `kind` (`markdown`, the CLI's
   *  default, or `custom`, the repository's own `.baton/tickets.mjs`), how it reads a ticket
   *  (`versions`: `pinned` at a version, `current` as it is now) and the CLI that posted. Absent:
   *  an older CLI's post, read as none of it. */
  source?: { kind: 'markdown' | 'custom'; versions?: 'pinned' | 'current'; cli?: string; baton_closure?: boolean; dibber?: DibberSource } | null;
  /** R-BTN-10: advisory protocol feature names, ignored by confirmation. */
  sync_features?: string[];
  /** The interim post (docs until R3-1233): factory-state's items and the `rankReady` order. */
  state?: { items: StateItem[] };
  /** The ready items in `rankReady` order (lib/factoryState.mjs), computed by the sync. */
  ready?: string[];
  /** §7.1's normative post: the tickets, those closed since the parent, and where each is. */
  tickets?: PostedTicket[];
  /** Exact releases found by the sync for outstanding leg-posted needs. Not source declarations. */
  met_leg_releases?: string[];
  closed?: { id: string; as: 'done' | 'withdrawn' }[];
  stations?: Record<string, PostedStation>;
  confirmations?: unknown[];
  course_data?: Record<string, unknown>;
  /** The course registry (R-BTN-48, §7.1); absent, the courses in force stay. */
  registry?: RegistryEntry[];
  capability_types?: CapabilityTypes;
  /** R-BTN-131: branch-backed courses and the exact source commits used by this reading. */
  course_sources?: Record<string, { branch: string; sha: string }>;
  /** §6.8: the transcript repositories from `baton.json`; absent, the defaults stand. */
  transcript_repos?: string[];
  /** §4.4 (R-BTN-191): the sync's attestations, this run's observation. Only `std:decision@1` —
   *  a person leg's answer read from the ticket's `answer:` — is acted on (R-BTN-116); an
   *  arrival Baton does not apply is recorded `arrival-unapplied` (R-BTN-39). */
  attestations?: PostedAttestation[];
  roster_attestation?: RosterAttestation;
  /** B-127 (R-BTN-66 as amended): what the sync found about owner-signed control inputs at this
   *  commit — the groups a runner loads `agent_command`, overrides and `rank.mjs` from, and the
   *  control inputs whose last change no owner key signed (the `unsigned-control` notice's list,
   *  raised where the repository requires signed control). The sync computes this where the git
   *  objects are; every runner verifies the named commits again before loading them, and B-137
   *  moves the check server-side over the raw commits. */
  control?: PostedControl;
}

/** One runner-loaded control group as the post names it (B-127 item 4): `read` the commit to
 *  load from — the newest commit that changed the group and an owner key signed, so every later
 *  change is unsigned and left behind — or null when no signed version exists (nothing counts;
 *  the runners stand down), `key` the signing key's fingerprint (null when `read` is only the
 *  pre-adoption baseline beyond the walk's memory), `unsigned` the commits that changed the
 *  group without counting. */
export interface PostedGroup {
  read: string | null;
  key: string | null;
  unsigned: string[];
}

/** The post's signed-control record (B-127). */
export interface PostedControl {
  /** The owner keys' fingerprints the sync verified with — what named `key` below means. */
  keys: string[];
  /** The runner-loaded groups (B-127 item 4): `agent_command` (`.baton/baton.json`), the
   *  overrides (`legs/<leg>.run.mjs`), `rank.mjs`, and the courses' leg scripts
   *  (`legs/*.mjs` — the code a runner executes; the graph stays with the snapshot, B-33
   *  pinning a sourced course's file). A sync from before the course group posts three; while
   *  the repository requires signed control, the claim is refused until a post names all four
   *  (fail closed on a missing group). */
  groups: { agent_command: PostedGroup; overrides: PostedGroup; rank: PostedGroup; course?: PostedGroup };
  /** Every control input whose last change (first parents) is unsigned: one entry per path,
   *  with its commits; a ticket file's entry names the watched fields (`EXPEDITE`) in `fields`. */
  unsigned: { path: string; commits: string[]; fields?: string[] }[];
}

/** R-BTN-191's envelope as the sync posts it (§4.4): a typed fact about one ticket, its `value`
 *  judged by its `type`'s schema when the type is read. */
/** R-BTN-10, R-BTN-191: the sync's attestation that git or the forge shows (`found`) the
 *  evidence an unconfirmed end named. */
export const GIT_EVIDENCE_TYPE = 'std:git.evidence@1';
// Full SHAs, plus the head and envelope fields, must fit in the 4 KiB value bound.
export const WORK_CLOSES_MAX = 90;

export interface PostedAttestation {
  type: string;
  /** A local ticket id, as the post's tickets name them. */
  ticket: string;
  ref?: string | null;
  value: unknown;
}

/** A `tickets` row (§4) plus its expanded requirements (`ticket_requires`). */
export interface TicketRow {
  course_fields?: string;
  id: string;
  path: string;
  /** B-183: the ticket's opaque version ('' when the source posts none) and stable key (its
   *  `path` when the source posts none) — inputs of `row_hash`, so a changed version rewrites
   *  the row (§4.3, R-BTN-11). */
  version: string;
  key: string | null;
  title: string;
  project: string | null;
  status: string;
  node: string;
  queue: string;
  tags: string;
  requires_clause: 'absent' | 'none' | 'listed';
  operator_only: 0 | 1;
  depends_on: string;
  blocked_by: string;
  depends_at?: string;
  outside_needs?: string;
  repos: string;
  ord: string | null;
  rank: number | null;
  course_id: string;
  /** R-BTN-86: the parent AS POSTED (a local id, or null) — an input of `row_hash`, so a parent
   *  that changes rewrites the row. The column the snapshot stores is the resolved qualified id
   *  (`resolveParents`), which this raw value decides but never is. */
  parent?: string | null;
  requires: string[];
  since: string | null;
  holder: string | null;
  /** As posted (§7.1), or the interim item's expedite queue (R-BTN-12). */
  expedite: 0 | 1;
  /** Shown, never read (§2b): JSON, or null. */
  display: string | null;
  /** B-127 item 7: the brief's mark — `{signed, signer?, commit}` as the sync computed it, JSON,
   *  or null when unmarked (no owner signing keys, or the brief's last change is beyond the
   *  walk's memory). Read, not just shown: a privileged reader's first sight of whose words a
   *  brief is. */
  brief?: string | null;
}

const SHA = /^[0-9a-f]{40}$/;
/** A public key's fingerprint, as `ssh-keygen -l` prints it (B-127's signing keys). */
const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
const ID = LOCAL_ID; // a local id (R-BTN-47)
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
// B-183 (§12.3): a ticket's opaque version, the source's own string — a git blob id, a store's
// stamp, a digest — compared for equality only, never ordered or read as a time (values 4).
const VERSION = /^[A-Za-z0-9._:+/=-]{1,128}$/;
// A title comes from git, not from a runner, and the dashboard renders it with textContent
// (§10.4), so it is only bounded and free of control characters.
const TEXT = /^[^\u0000-\u001f\u007f]{1,500}$/;

function list(v: unknown, re: RegExp, what: string): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && re.test(x))) throw new BatonError('invalid-params', `${what} must be a list of names`);
  return v as string[];
}

/** The part-4 retired fields a board post still carries (BATON_SPEC_HISTORY, Migrations: "part
 *  4's retired fields"): the post's `ontology` and a registry entry's `route_choices` and
 *  `report_horizon_h`, by wire name, each once. `checkPayload` ignores them; the route logs each
 *  `deprecated-field` with the `Deprecated` it holds, so this stays pure. */
export function retiredBoardFields(body: unknown): string[] {
  if (!isObj(body)) return [];
  const out = new Set<string>();
  if ((body as Record<string, unknown>).ontology !== undefined) out.add('board.ontology');
  const registry = (body as Record<string, unknown>).registry;
  if (Array.isArray(registry)) {
    for (const e of registry) {
      if (!isObj(e)) continue;
      for (const f of ['route_choices', 'report_horizon_h']) if ((e as Record<string, unknown>)[f] !== undefined) out.add(`registry.${f}`);
    }
  }
  return [...out];
}

/** Strip the retired input before validation and before hashing the snapshot. */
export function stripBoardTier(body: unknown): boolean {
  if (!isObj(body)) return false;
  const items = [body.tickets, isObj(body.state) ? body.state.items : undefined];
  let found = false;
  for (const list of items) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (isObj(item) && Object.hasOwn(item, 'tier')) {
        delete item.tier;
        found = true;
      }
    }
  }
  return found;
}

export const SYNC_ATTESTATION_BYTES = 1 << 20;

export function checkAttestations(value: unknown): PostedAttestation[] {
  if (!Array.isArray(value)) throw new BatonError('invalid-params', 'attestations must be a list');
  if (new TextEncoder().encode(JSON.stringify(value)).length > SYNC_ATTESTATION_BYTES) throw new BatonError('invalid-params', 'attestations exceed 1 MiB');
  let other = 0;
  for (const [i, a] of value.entries()) {
    const at = `attestations[${i}]`;
    if (!isObj(a) || typeof a.type !== 'string' || !/^[a-z][a-z0-9.-]*(:[a-z][a-z0-9.-]*)?@\d+$/.test(a.type)) {
      throw new BatonError('invalid-params', `${at}.type must be a schema id <id>@<version>`);
    }
    if (typeof a.ticket !== 'string' || !LOCAL_ID.test(a.ticket)) throw new BatonError('invalid-params', `${at}.ticket must be a local ticket id`);
    if (a.type === ROSTER_TYPE) throw new BatonError('invalid-params', `${ROSTER_TYPE} has an arena subject, not a ticket`);
    const ref = a.ref;
    if (ref !== undefined && ref !== null && (typeof ref !== 'string' || ref.length > 200)) {
      throw new BatonError('invalid-params', `${at}.ref must be a short string or null`);
    }
    if (!isObj(a.value)) throw new BatonError('invalid-params', `${at}.value must be an object`);
    if (a.type === 'std:work-head@1') {
      const v = a.value;
      if (Object.keys(a).some((k) => !['type', 'ticket', 'value'].includes(k)) ||
          typeof v.head !== 'string' || !SHA.test(v.head) || Object.keys(v).some((k) => !['head', 'base', 'closes'].includes(k)) ||
          (v.closes !== undefined && (!Array.isArray(v.closes) || v.closes.length > WORK_CLOSES_MAX ||
            v.closes.some((sha) => typeof sha !== 'string' || !SHA.test(sha)))) ||
          (v.base !== undefined && v.base !== true)) throw new BatonError('invalid-params', `${at}: expected a work head or starting base`);
      continue;
    }
    if (a.type !== 'std:arrival@1' && a.type !== 'std:evidence@1' && a.type !== GIT_EVIDENCE_TYPE && ++other > 100) throw new BatonError('invalid-params', 'at most 100 other attestations are allowed');
    // R-BTN-10: the sync's word on the evidence an unconfirmed end named — `{claim, evidence,
    // found}`, the evidence exactly as the observation listed it.
    if (a.type === GIT_EVIDENCE_TYPE) {
      const v = a.value;
      if (!Number.isSafeInteger(v.claim) || (v.claim as number) <= 0) throw new BatonError('invalid-params', `${at}.value.claim must be a claim id`);
      if (typeof v.evidence !== 'string' || v.evidence === '' || v.evidence.length > 1000) throw new BatonError('invalid-params', `${at}.value.evidence must be the commit sha or URL the end named`);
      if (typeof v.found !== 'boolean') throw new BatonError('invalid-params', `${at}.value.found must be true or false`);
    }
  }
  return value;
}

/** Work-head limits apply to the observation, not to each transport part. */
export function checkWorkHeads(p: BoardPayload): void {
  const heads = new Set<string>();
  const closed = new Set(p.closed?.map((row) => row.id));
  let liveHeads = 0;
  for (const a of p.attestations ?? []) {
    if (a.type !== 'std:work-head@1') continue;
    if (heads.has(a.ticket) || (!closed.has(a.ticket) && ++liveHeads > TICKETS_MAX) ||
        (closed.has(a.ticket) && (!isObj(a.value) || a.value.base !== true || !Array.isArray(a.value.closes) || !a.value.closes.length))) {
      throw new BatonError('invalid-params', 'expected one work head or starting base per ticket, and only a close for a closed ticket');
    }
    heads.add(a.ticket);
  }
}

/** Validate the snapshot's shape before anything is written; refuses rather than guesses. A post
 *  is the normative shape (`tickets`, `closed`, `stations`, §7.1) or the interim one docs posts
 *  until R3-1233 (`state.items`, `ready`), never both. `repo`, the posting repository's id,
 *  reads a self-qualified `depends_on` entry (its own id spelled out) as the local id alone in
 *  the one-board cycle graph (§3.1, B-113 round 1); a caller that names none — a test kit —
 *  leaves every qualified edge to the cross-board walk, as before. */
export function checkPayload(body: unknown, repo?: string): BoardPayload {
  if (!body || typeof body !== 'object') throw new BatonError('invalid-params', 'a JSON object is required');
  // Older syncs still post these; neither hooks nor reviewer routing data belongs in core.
  const { hooks: _hooks, matrix: _matrix, reviewers: _reviewers, ...p } = body as BoardPayload & { hooks?: unknown; matrix?: unknown; reviewers?: unknown };
  // A malformed declaration has the same advisory meaning as no declaration.
  if (!Array.isArray(p.sync_features) || p.sync_features.length > 32 ||
      !p.sync_features.every((name) => typeof name === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(name))) delete p.sync_features;
  if (typeof p.sha !== 'string' || !SHA.test(p.sha)) throw new BatonError('invalid-params', 'sha must be a 40-hex commit');
  if (p.parent_sha !== null && (typeof p.parent_sha !== 'string' || !SHA.test(p.parent_sha))) throw new BatonError('invalid-params', 'parent_sha must be a 40-hex commit or null');
  if (p.read_sha !== undefined && p.read_sha !== null && (typeof p.read_sha !== 'string' || !SHA.test(p.read_sha))) throw new BatonError('invalid-params', 'read_sha must be a 40-hex commit or null (the commit the tickets were read at, B-183)');
  if (!Number.isSafeInteger(p.observation) || p.observation < 1) throw new BatonError('invalid-params', 'observation must be the number POST /v1/sync/observation handed out (R-BTN-62)');
  if (p.met_leg_releases !== undefined && (!Array.isArray(p.met_leg_releases) || p.met_leg_releases.length > TICKETS_MAX * OUTSIDE_NEEDS_MAX
    || !p.met_leg_releases.every((text) => {
      const spec = releaseSpec(text);
      return spec?.source === 'npm' || spec?.source === 'go';
    }))) {
    throw new BatonError('invalid-params', 'met_leg_releases must be a bounded list of exact npm or Go releases');
  }
  // B-183 (§4.4): the ticket source's declaration. Its shape here; the `tickets-approved` floor
  // reads it where the repository's policy is known, when the post is judged.
  if (p.source !== undefined && p.source !== null) {
    const s = p.source;
    if (!isObj(s) || (s.kind !== 'markdown' && s.kind !== 'custom')) throw new BatonError('invalid-params', "source must be {kind: 'markdown' | 'custom', versions?, cli?}");
    if (s.versions !== undefined && s.versions !== null && s.versions !== 'pinned' && s.versions !== 'current') {
      throw new BatonError('invalid-params', "source.versions must be 'pinned' or 'current' (R-BTN-74)");
    }
    if (s.cli !== undefined && s.cli !== null && (typeof s.cli !== 'string' || s.cli.length > 200)) throw new BatonError('invalid-params', 'source.cli must be a short string naming the posting CLI');
    if (s.baton_closure !== undefined && typeof s.baton_closure !== 'boolean') throw new BatonError('invalid-params', 'source.baton_closure must be boolean');
    for (const k of Object.keys(s)) if (!['kind', 'versions', 'cli', 'baton_closure', 'dibber'].includes(k)) throw new BatonError('invalid-params', `source.${k} is not a source field`);
    if (s.dibber !== undefined) checkDibberSource(s.dibber);
  }
  if (p.course_data !== undefined) {
    if (!isObj(p.course_data)) throw new BatonError('invalid-params', 'course_data must be keyed by course');
    boundedJson(p.course_data, 'course_data', 65_536);
  }
  if (p.course_sources !== undefined) {
    if (!isObj(p.course_sources)) throw new BatonError('invalid-params', 'course_sources must be keyed by course');
    boundedJson(p.course_sources, 'course_sources', 65_536);
    for (const [id, v] of Object.entries(p.course_sources)) {
      if (!COURSE_ID.test(id) || !isObj(v) || Object.keys(v).length !== 2 || !isSourceBranch(v.branch) || typeof v.sha !== 'string' || !GIT_SHA.test(v.sha)) {
        throw new BatonError('invalid-params', `course_sources: expected a course id and {branch, sha} with a valid branch and a full commit`);
      }
    }
  }
  if (p.tickets !== undefined) {
    if (p.state !== undefined || p.ready !== undefined) throw new BatonError('invalid-params', 'a post is either the normative tickets or the interim state.items, not both');
    checkNormative(p, repo);
    for (const t of p.tickets) if (t.course !== undefined) boundedJson(t.course, 'ticket.course');
  } else {
    checkInterim(p, repo);
  }
  if (p.force !== undefined && typeof p.force !== 'boolean') throw new BatonError('invalid-params', 'force must be a boolean');
  // `min_skills_version` is gone (R-BTN-22: each course's version is the skills version); a
  // sync that still sends it is not refused for it, and Baton reads it nowhere.
  // §6.8: only the owners' setting takes effect; validate the legacy board field as before.
  if (p.transcript_repos !== undefined && !(Array.isArray(p.transcript_repos) && p.transcript_repos.length <= 20 && p.transcript_repos.every((r) => typeof r === 'string' && parseTranscriptRepo(r) !== null))) {
    throw new BatonError('invalid-params', 'transcript_repos: must be a list of repositories, each a GitHub owner/name or <forge>:<web_base>');
  }
  // §5.9 (B-167): the capability ontology is gone from core. A post that still carries a field
  // the restructure retired is taken with the field ignored — the route logs it
  // `deprecated-field` (`retiredBoardFields`, B-168), and the history's Migrations entry "part
  // 4's retired fields" says until when. (A registry entry's `route_choices` and
  // `report_horizon_h` are ignored the same way, in `checkRegistry`.)
  const retired = p as BoardPayload & { ontology?: unknown };
  if (retired.ontology !== undefined) delete retired.ontology;
  // R-BTN-191's envelope (§4.4): a typed fact about one ticket of the post. The shape here; each
  // type's own validation — and whether Baton applies the fact — is where the type is read
  // (R-BTN-116 reads `std:decision@1`; the other types arrive with B-146 and B-120).
  if (p.attestations !== undefined) checkAttestations(p.attestations);
  if (p.roster_attestation !== undefined) p.roster_attestation = checkRosterAttestation(p.roster_attestation);
  checkWorkHeads(p);
  // B-127 (R-BTN-66 as amended): the post's signed-control record. The shape and bounds here;
  //  whose keys may sign is Baton's own fact (the repository's human-only owner keys), which the
  //  sync reads from Baton and every runner re-checks against the commit objects themselves.
  if (p.control !== undefined) {
    const c = p.control;
    if (!isObj(c)) throw new BatonError('invalid-params', 'control must be {keys, groups, unsigned}');
    const badControl = (field: string, why: string): never => {
      throw new BatonError('invalid-params', `control.${field}: ${why}`);
    };
    for (const [k, v] of Object.entries(c)) if (!['keys', 'groups', 'unsigned'].includes(k)) badControl(k, 'is not a control field');
    if (!Array.isArray(c.keys) || !c.keys.every((x) => typeof x === 'string' && FINGERPRINT.test(x))) badControl('keys', 'must be the signing keys’ fingerprints');
    if (new Set(c.keys).size !== c.keys.length) badControl('keys', 'names a key twice');
    if (!isObj(c.groups) || !(['agent_command', 'overrides', 'rank'] as const).every((g) => isObj(c.groups![g]))) {
      badControl('groups', 'must hold agent_command, overrides and rank');
    }
    for (const k of Object.keys(c.groups)) if (!(['agent_command', 'overrides', 'rank', 'course'] as readonly string[]).includes(k)) badControl(`groups.${k}`, 'is not a group');
    for (const g of ['agent_command', 'overrides', 'rank', 'course'] as const) {
      const grp = c.groups[g];
      if (grp === undefined) continue; // course: a sync from before the group; while the setting is on, a claim fails closed on it
      const at = `groups.${g}`;
      for (const [k, v] of Object.entries(grp)) if (!['read', 'key', 'unsigned'].includes(k)) badControl(`${at}.${k}`, 'is not a group field');
      if (grp.read !== null && (typeof grp.read !== 'string' || !SHA.test(grp.read))) badControl(`${at}.read`, 'must be a 40-hex commit or null (no signed version)');
      if (grp.key !== null && (typeof grp.key !== 'string' || !FINGERPRINT.test(grp.key))) badControl(`${at}.key`, 'must be a key fingerprint or null');
      if (grp.key != null && !c.keys.includes(grp.key)) badControl(`${at}.key`, 'names a key control.keys does not');
      if (!Array.isArray(grp.unsigned) || grp.unsigned.length > 40 || !grp.unsigned.every((x) => typeof x === 'string' && SHA.test(x))) badControl(`${at}.unsigned`, 'must be at most 40 commits');
    }
    if (!Array.isArray(c.unsigned) || c.unsigned.length > 200) badControl('unsigned', 'must be a list of at most 200 changes');
    for (const [i, u] of c.unsigned.entries()) {
      const at = `unsigned[${i}]`;
      if (!isObj(u) || typeof u.path !== 'string' || !u.path.length || u.path.length > 300 || u.path.startsWith('/')) badControl(`${at}.path`, 'must be a relative path');
      if (!Array.isArray(u.commits) || !u.commits.length || u.commits.length > 40 || !u.commits.every((x) => typeof x === 'string' && SHA.test(x))) badControl(`${at}.commits`, 'must be 1 to 40 commits');
      if (u.fields !== undefined && (!Array.isArray(u.fields) || !u.fields.every((x) => x === 'EXPEDITE'))) badControl(`${at}.fields`, 'may name only EXPEDITE');
    }
  }
  const registry = p.registry === undefined ? undefined : checkRegistry(p.registry);
  if (Object.keys(p.course_sources ?? {}).some((id) => !registry?.some((e) => e.id === id))) {
    throw new BatonError('invalid-params', 'every course_sources entry needs a matching registry entry');
  }
  if (p.capability_types !== undefined) {
    if (!registry) throw new BatonError('invalid-params', 'capability_types needs a registry');
    const { definitions, violations } = parseCapabilityTypes(p.capability_types);
    if (violations.length) throw new BatonError('invalid-params', `${violations[0].path}: ${violations[0].message}`);
    p.capability_types = definitions;
  }
  return registry === undefined ? p : { ...p, registry };
}

/** A forge path as `repos` carries it (R-BTN-92): `owner/name`, a GitLab `group/…/name`; docs'
 *  interim post still sends short names. */
const REPO = /^[A-Za-z0-9._-]{1,100}(\/[A-Za-z0-9._-]{1,100}){0,3}$/;

/** A `depends_on` entry as the one-board cycle graph takes it (B-113 round 1, §3.1): the
 *  posting repository's own id spelled qualified (`docs:T-2` posted by docs) is read as it reads
 *  the local id alone, so a loop however spelled is a node and an edge of this graph; another
 *  repository's qualified edge is no node of it — the cross-board walk judges it (§4.4). */
const selfAsLocal = (repo: string | undefined, d: string): string =>
  repo != null && d.includes(':') && repositoryOf(d) === repo ? d.slice(d.indexOf(':') + 1) : d;

function checkInterim(p: BoardPayload, repo?: string) {
  if (!p.state || !Array.isArray(p.state.items)) throw new BatonError('invalid-params', 'state.items is required');
  if (!Array.isArray(p.ready) || !p.ready.every((id) => typeof id === 'string' && ID.test(id))) throw new BatonError('invalid-params', 'ready must be the rankReady id list');
  if (p.closed !== undefined || p.stations !== undefined) throw new BatonError('invalid-params', 'closed and stations come with the normative tickets');
  const seen = new Set<string>();
  for (const it of p.state.items) {
    if (!it || typeof it.id !== 'string' || !ID.test(it.id)) throw new BatonError('invalid-params', 'an item id is malformed');
    if (seen.has(it.id)) throw new BatonError('invalid-params', `${it.id} appears twice`);
    seen.add(it.id);
    if (typeof it.title !== 'string' || !TEXT.test(it.title)) throw new BatonError('invalid-params', `${it.id}: title must be short plain text`);
    for (const [k, v] of [['status', it.status], ['queue', it.queue], ['node', it.node]] as const) {
      if (typeof v !== 'string' || !NAME.test(v)) throw new BatonError('invalid-params', `${it.id}: ${k} is malformed`);
    }
    if (it.project != null && !NAME.test(it.project)) throw new BatonError('invalid-params', `${it.id}: project is malformed`);
    if (it.order != null && !Number.isFinite(it.order)) throw new BatonError('invalid-params', `${it.id}: order must be a number`);
    list(it.tags, /^[A-Za-z0-9-]{1,64}$/, `${it.id}: tags`);
    // B-104 (R-BTN-121/174): a clause may name a typed capability — `<type>:<value>`.
    list(it.requires, new RegExp(`^(?:${NAME.source}|${HOLDING_TYPE}:${HOLDING_VALUE})$`), `${it.id}: requires`);
    // B-113: `dependsOn` may name another repository's ticket by its qualified id;
    // `blockedBy` (parent's children, R-BTN-47) stays local.
    list(it.dependsOn, DEPENDENCY_ID, `${it.id}: dependsOn`);
    list(it.blockedBy, ID, `${it.id}: blockedBy`);
    list(it.repos, REPO, `${it.id}: repos`);
    if (it.course !== undefined && (typeof it.course !== 'string' || !COURSE_ID.test(it.course))) throw new BatonError('invalid-params', `${it.id}: course must be a course id`);
  }
  for (const id of p.ready) if (!seen.has(id)) throw new BatonError('invalid-params', `ready names ${id}, which is not in state.items`);
  // B-111: the interim shape carries `dependsOn` too, and a loop is a loop whichever shape posts
  // it — no ticket source can hold its tickets out of the default order unseen (§4.4, round 1).
  // B-113 round 1: a self-qualified edge reads as its local id (§3.1), so a loop however
  // spelled is named here; another repository's qualified edge is no node of this graph.
  const loop = dependsCycle(p.state.items.map((it) => ({ id: it.id, depends_on: (it.dependsOn ?? []).map((d) => selfAsLocal(repo, d)) })));
  if (loop) throw new BatonError('invalid-params', `state.items: a dependency cycle: ${loop.join(' → ')}`);
}

/** Posted lists' bounds (spec-silent, recorded on R3-1232): a board of 10 000 tickets, a path of
 *  500 legs, 64 next legs, 64 barred legs of 64 tags each. */
const TICKETS_MAX = 10_000;
const PATH_MAX = 500;
const NEXT_MAX = 64;
const BARS_MAX = 64;
const DEP_MAX = 500;
/** A ticket's file in its repository: segments of names, none `.` or `..`. */
const isTicketPath = (v: unknown) =>
  typeof v === 'string' && v.length <= 256 && v.split('/').every((seg) => /^[A-Za-z0-9._-]+$/.test(seg) && seg !== '.' && seg !== '..');
/** A `waiting_on` label: free, short, compared as a string (R-BTN-69). */
const WAITING_ON = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
/** R-BTN-116: a question option's id — a station id's shape, so a decision packet's letters (`a`,
 * `b`) and the leg's own outcome names (`approve`) both fit, each naming the outcome it chooses. */
const OPTION_ID = LEG_ID;
const isObjArr = (v: unknown, max: number) => Array.isArray(v) && v.length <= max;

function checkNormative(p: BoardPayload, repo?: string) {
  const fail = (field: string, why: string): never => {
    throw new BatonError('invalid-params', `${field}: ${why}`);
  };
  if (!isObjArr(p.tickets, TICKETS_MAX)) fail('tickets', `must be a list of at most ${TICKETS_MAX}`);
  const seen = new Set<string>();
  const seenKeys = new Set<string>();
  for (const [i, t] of p.tickets!.entries()) {
    const at = `tickets[${i}]`;
    if (!isObj(t) || typeof t.id !== 'string' || !ID.test(t.id)) fail(`${at}.id`, 'must be a local id');
    if (seen.has(t.id)) fail(`${at}.id`, `${t.id} appears twice`);
    seen.add(t.id);
    if (typeof t.course_id !== 'string' || !COURSE_ID.test(t.course_id)) fail(`${t.id}.course_id`, 'must be a course id');
    const r = t.recovery;
    if (r !== undefined && (!isObj(r) || Object.keys(r).some(k => !['head','checks','review','merge','candidate'].includes(k)) ||
      ('candidate' in r && !['changed','unchanged','unknown'].includes(r.candidate ?? '')) ||
      typeof r.head !== 'string' || !SHA.test(r.head) || !['unknown','red','green','running'].includes(r.checks) ||
      !['unknown','approve','changes'].includes(r.review) || !['unknown','conflict','clean'].includes(r.merge))) {
      fail(`${at}.recovery`, 'expected a head and bounded check, review and merge states');
    }
    // B-183 (§4.4): `path` is the ticket's file — required of every source but a `custom` one
    // that reads only as it is now (`versions: "current"`), whose ticket may live in no tree at
    // all. A ticket with neither path nor `key` names nothing stable, so it is refused.
    const pathOptional = p.source?.kind === 'custom' && p.source?.versions === 'current';
    if (t.path !== undefined && t.path !== null) {
      if (!isTicketPath(t.path)) fail(`${t.id}.path`, 'must be a relative path, no segment empty, . or ..');
    } else if (!pathOptional || t.key == null) {
      fail(`${t.id}.path`, pathOptional ? 'a ticket with no path must carry key' : 'must be a relative path, no segment empty, . or ..');
    }
    // B-183 (§12.3): the version is the source's opaque string, the key its stable name; both
    // untrusted text, validated on write, compared for equality only.
    if (t.version !== undefined && t.version !== null && (typeof t.version !== 'string' || !VERSION.test(t.version))) {
      fail(`${t.id}.version`, `must be 1–128 characters of ${VERSION.source} (R-BTN-74)`);
    }
    if (t.key !== undefined && t.key !== null && (typeof t.key !== 'string' || t.key.length < 1 || t.key.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9._:+/=-]*$/.test(t.key))) {
      fail(`${t.id}.key`, 'must be a short stable name of the source\'s own');
    }
    // B-183 (R-BTN-147, round 1): two live tickets of one post never share a stable key (`key`,
    // or the `path` that stands for it) — materialization's renumbering read would keep whichever
    // row built last, and a later drop at that key would move hold and backoff to an arbitrary
    // survivor of the collision.
    const stableKey = t.key ?? t.path;
    if (stableKey != null) {
      if (seenKeys.has(stableKey)) fail(`${t.id}.key`, `${stableKey} is already the key of another ticket in this post`);
      seenKeys.add(stableKey);
    }
    if (typeof t.title !== 'string' || !TEXT.test(t.title)) fail(`${t.id}.title`, 'must be short plain text');
    if (!Array.isArray(t.requires)) fail(`${t.id}.requires`, 'must be a list (`none` and no clause are [])');
    // B-106 (R-BTN-178, §4.4): `requires` arrives expanded to capabilities — the normative post
    // admits the typed names the interim one does (B-104), or a ticket whose clause names a
    // capability could never be posted in the shape every repository but docs uses.
    list(t.requires, new RegExp(`^(?:${NAME.source}|${HOLDING_TYPE}:${HOLDING_VALUE})$`), `${t.id}: requires`);
    if (typeof t.operator_only !== 'boolean' || typeof t.expedite !== 'boolean') fail(`${t.id}`, 'operator_only and expedite are booleans');
    for (const k of ['depends_on', 'blocked_by'] as const) {
      if (!isObjArr(t[k], DEP_MAX)) fail(`${t.id}.${k}`, `must be a list of at most ${DEP_MAX}`);
      // B-113 (§4.4): a `depends_on` entry is a local id or a qualified one naming another
      // registered repository's ticket; `blocked_by` (a parent's children, R-BTN-47) stays local.
      list(t[k], k === 'depends_on' ? DEPENDENCY_ID : ID, `${t.id}: ${k}`);
    }
    if (t.depends_at !== undefined) {
      if (!isObjArr(t.depends_at, DEP_MAX)) fail(`${t.id}.depends_at`, `must be a list of at most ${DEP_MAX}`);
      else for (const [i, d] of t.depends_at.entries()) {
        if (!isObj(d) || typeof d.ticket !== 'string' || !DEPENDENCY_ID.test(d.ticket)
          || ('leg' in d && (typeof d.leg !== 'string' || !LEG_ID.test(d.leg)))
          || Object.keys(d).some((k) => !['ticket', 'leg', ...requirementKeys].includes(k)) || !requirementOf(d, LEG_ID)) {
          fail(`${t.id}.depends_at.${i}`, 'must name a ticket, one of at, reached, done, withdrawn, closed, and optionally a leg');
        }
      }
    }
    if (t.outside_needs !== undefined && (!isObjArr(t.outside_needs, OUTSIDE_NEEDS_MAX) || !t.outside_needs.every(checkOutsideNeed))) {
      fail(`${t.id}.outside_needs`, `must be a list of at most ${OUTSIDE_NEEDS_MAX} release or person needs`);
    }
    if (!isObjArr(t.repos, 64)) fail(`${t.id}.repos`, 'must be a list of at most 64');
    list(t.repos, REPO, `${t.id}: repos`);
    if (t.rank != null && !(Number.isSafeInteger(t.rank) && t.rank >= 0)) fail(`${t.id}.rank`, 'must be a non-negative integer');
    // R-BTN-86 (§4.6): the parent is bounded here alone — whether it is a local id at all, and
    // what the snapshot then does with it (cycles, depth, orphans), is `resolveParents`'s, which
    // never refuses the post.
    if (t.parent !== undefined && t.parent !== null && (typeof t.parent !== 'string' || t.parent.length > 128 || !TEXT.test(t.parent))) {
      fail(`${t.id}.parent`, 'must be a local ticket id (short plain text), or null');
    }
    // R-BTN-116 (§4.4): the queued person leg's question. Its shape here; whether the ticket's
    // queued leg is a person's — and each option's `reached` one of the leg's own outcomes — is
    // judged where the course in force is known, when the question is stored.
    if (t.question !== undefined && t.question !== null) {
      const q = t.question;
      const at = `${t.id}.question`;
      if (!isObj(q)) fail(at, 'must be {id, url?, severity?, options?}');
      else {
        for (const k of Object.keys(q)) if (!['id', 'url', 'severity', 'options'].includes(k)) fail(`${at}.${k}`, 'is not a question field');
        if (typeof q.id !== 'string' || !DECISION_ID.test(q.id)) fail(`${at}.id`, `must match ${DECISION_ID}`);
        if (q.id.startsWith('baton.')) fail(`${at}.id`, 'a question id never begins "baton." — that is Baton\'s own (R-BTN-78)');
        if (q.url != null && (typeof q.url !== 'string' || q.url.length > 1000)) fail(`${at}.url`, 'must be a URL string of at most 1000 characters');
        if (q.severity != null && !['critical', 'high', 'normal'].includes(q.severity as string)) fail(`${at}.severity`, 'must be critical, high or normal (R-BTN-125)');
        if (q.options !== undefined && q.options !== null) {
          if (!isObjArr(q.options, DECISIONS_MAX)) fail(`${at}.options`, `must be a list of at most ${DECISIONS_MAX} options`);
          else {
            const ids = new Set<string>();
            for (const [j, o] of (q.options as { id?: unknown; reached?: unknown }[]).entries()) {
              if (!isObj(o) || typeof (o as { id?: unknown }).id !== 'string' || !OPTION_ID.test((o as { id: string }).id)) fail(`${at}.options[${j}].id`, `must match ${OPTION_ID}`);
              if (typeof (o as { reached?: unknown }).reached !== 'string' || !LEG_ID.test((o as { reached: string }).reached)) fail(`${at}.options[${j}].reached`, 'must be a station id');
              const oid = (o as { id: string }).id;
              if (ids.has(oid)) fail(`${at}.options[${j}].id`, `${oid} appears twice`);
              ids.add(oid);
            }
          }
        }
      }
    }
    if (t.display !== undefined) {
      if (!isObj(t.display)) fail(`${t.id}.display`, 'must be an object');
      for (const [k, v] of Object.entries(t.display)) {
        if (!['status', 'group', 'project'].includes(k) || (v != null && (typeof v !== 'string' || !TEXT.test(v) || v.length > 64))) fail(`${t.id}.display.${k}`, 'must be status, group or project, short plain text');
      }
    }
    // B-127 item 7: the brief's mark. The shape here; whose keys may sign is the sync's fact,
    // re-verified by every runner that loads what the post names (item 4).
    if (t.brief !== undefined && t.brief !== null) {
      const b = t.brief;
      const at = `${t.id}.brief`;
      if (!isObj(b) || typeof b.commit !== 'string' || !SHA.test(b.commit)) fail(at, 'must be {signed, signer?, commit}');
      else {
        if (typeof b.signed !== 'boolean') fail(`${at}.signed`, 'must be a boolean');
        if (b.signer !== undefined && b.signer !== null && (typeof b.signer !== 'string' || !FINGERPRINT.test(b.signer))) fail(`${at}.signer`, 'must be a key fingerprint');
        if (typeof b.signed === 'boolean' && b.signed && (b.signer === undefined || b.signer === null)) fail(at, 'a signed brief names its signing key');
        if (b.signed === false && b.signer != null) fail(at, 'an unsigned brief names no signing key');
      }
    }
  }
  if (p.closed !== undefined) {
    if (!isObjArr(p.closed, TICKETS_MAX)) fail('closed', `must be a list of at most ${TICKETS_MAX}`);
    for (const [i, c] of p.closed.entries()) {
      if (!isObj(c) || typeof c.id !== 'string' || !ID.test(c.id) || (c.as !== 'done' && c.as !== 'withdrawn')) fail(`closed[${i}]`, "must be {id, as: 'done' | 'withdrawn'}");
      if (seen.has(c.id)) fail(`closed[${i}]`, `${c.id} is also live`);
    }
  }
  // B-111: a post whose live tickets' `depends_on` form a cycle is refused, naming it — no
  // ticket source posts a loop that would hold every ticket on it out of the default order
  // unseen. After `closed` is seen, so the graph is the live one exactly. B-113: a cycle that
  // runs through two boards is refused the same way at the post's judgment, where the other
  // boards are read (`checkCrossBoardCycle`, §4.4) — this check holds one board's own graph,
  // and another repository's qualified edge is no node of it; this repository's own id spelled
  // qualified is (§3.1, round 1: `T-1 depends_on: [docs:T-2]` posted by docs is the local edge).
  const live = new Set(p.tickets!.map((t) => t.id));
  for (const c of p.closed ?? []) live.delete(c.id);
  const loop = dependsCycle(p.tickets!.filter((t) => live.has(t.id)).map((t) => ({ id: t.id, depends_on: t.depends_on.map((d) => selfAsLocal(repo, d)) })));
  if (loop) fail('tickets.depends_on', `a dependency cycle: ${loop.join(' → ')}`);
  if (p.stations !== undefined) {
    if (!isObj(p.stations) || Object.keys(p.stations).length > TICKETS_MAX) fail('stations', 'must be an object of local ids');
    for (const [id, st] of Object.entries(p.stations)) {
      const at = `stations.${id}`;
      if (!seen.has(id)) fail(at, `${id} is not in tickets`);
      if (!isObj(st) || typeof st.station !== 'string' || !LEG_ID.test(st.station)) fail(`${at}.station`, 'must be a station id');
      if (!isObjArr(st.path, PATH_MAX)) fail(`${at}.path`, `must be a list of at most ${PATH_MAX} steps`);
      for (const [j, step] of st.path.entries()) {
        if (!isObj(step) || typeof step.leg !== 'string' || !LEG_ID.test(step.leg) || typeof step.reached !== 'string' || !LEG_ID.test(step.reached)) fail(`${at}.path[${j}]`, 'must be {leg, reached}');
      }
      if (st.next_leg !== null && (typeof st.next_leg !== 'string' || !LEG_ID.test(st.next_leg))) fail(`${at}.next_leg`, 'must be a leg id or null');
      // Pinned syncs may still send the two legacy labels; stationOf normalizes them.
      if (!['course', 'holder', 'marker', 'inferred'].includes(st.next_source)) fail(`${at}.next_source`, 'must be course, holder, marker or inferred');
      if (st.handoff_url != null && !isHttpsPointer(st.handoff_url)) fail(`${at}.handoff_url`, 'must be an https URL of at most 1000 characters');
      if (!isObjArr(st.next, NEXT_MAX)) fail(`${at}.next`, `must be a list of at most ${NEXT_MAX}`);
      const legs = new Set<string>();
      for (const [j, n] of st.next.entries()) {
        if (!isObj(n) || typeof n.leg !== 'string' || !LEG_ID.test(n.leg) || (n.state !== 'ready' && n.state !== 'waiting')) fail(`${at}.next[${j}]`, "must be {leg, state: 'ready' | 'waiting'}");
        if (n.waiting_on != null && (typeof n.waiting_on !== 'string' || !WAITING_ON.test(n.waiting_on))) fail(`${at}.next[${j}].waiting_on`, 'must be a short label');
        if (legs.has(n.leg)) fail(`${at}.next[${j}]`, `${n.leg} appears twice`);
        legs.add(n.leg);
      }
      if (st.decisions !== undefined) {
        if (!isObjArr(st.decisions, DECISIONS_MAX)) fail(`${at}.decisions`, `must be a list of at most ${DECISIONS_MAX}`);
        const ids = new Set<string>();
        for (const [j, d] of st.decisions.entries()) {
          if (!isObj(d) || typeof d.id !== 'string' || !DECISION_ID.test(d.id)) fail(`${at}.decisions[${j}].id`, `must match ${DECISION_ID}`);
          if (typeof d.asks !== 'string' || !ASKS.test(d.asks)) fail(`${at}.decisions[${j}].asks`, `must match ${ASKS}`);
          if (d.leg != null && (typeof d.leg !== 'string' || !LEG_ID.test(d.leg))) fail(`${at}.decisions[${j}].leg`, 'must be a leg id');
          if (d.url != null && typeof d.url !== 'string') fail(`${at}.decisions[${j}].url`, 'must be a string');
          if (d.question != null && (typeof d.question !== 'string' || !DECISION_QUESTION.test(d.question))) fail(`${at}.decisions[${j}].question`, 'must be one line of at most 300 characters');
          if (d.options !== undefined) {
            if (!isObjArr(d.options, DECISION_OPTIONS_MAX)) fail(`${at}.decisions[${j}].options`, `must be a list of at most ${DECISION_OPTIONS_MAX}`);
            const seen = new Set<string>();
            for (const [k, o] of (d.options as unknown[]).entries()) {
              const oat = `${at}.decisions[${j}].options[${k}]`;
              if (!isObj(o) || typeof o.id !== 'string' || !DECISION_OPTION.test(o.id)) fail(`${oat}.id`, `must match ${DECISION_OPTION}`);
              const option = o as Record<string, unknown>;
              if (option.label !== undefined && (typeof option.label !== 'string' || !DECISION_OPTION_LABEL.test(option.label))) fail(`${oat}.label`, 'must be one line of at most 100 characters');
              if (option.recommended !== undefined && typeof option.recommended !== 'boolean') fail(`${oat}.recommended`, 'must be a boolean');
              if (option.hold !== undefined && (option.hold !== 'parked' || option.grants !== undefined)) fail(`${oat}.hold`, 'must be parked, without a grant');
              const oid = (o as Record<string, unknown>).id as string;
              if (seen.has(oid)) fail(`${oat}.id`, `${oid} appears twice`);
              seen.add(oid);
              const g = (o as Record<string, unknown>).grants;
              if (g !== undefined && (!isObj(g) || typeof g.leg !== 'string' || !LEG_ID.test(g.leg) || !Number.isInteger(g.runs) || (g.runs as number) < 1 || (g.runs as number) > DECISION_GRANT_MAX)) {
                fail(`${oat}.grants`, `must be {leg, runs: 1–${DECISION_GRANT_MAX}}`);
              }
            }
          }
          if (ids.has(d.id)) fail(`${at}.decisions[${j}].id`, `${d.id} appears twice`);
          ids.add(d.id);
        }
      }
      if (!isObj(st.bars) || Object.keys(st.bars).length > BARS_MAX) fail(`${at}.bars`, `must map at most ${BARS_MAX} legs to tags`);
      for (const [leg, tags] of Object.entries(st.bars)) {
        if (!LEG_ID.test(leg) || !isObjArr(tags, BARS_MAX) || !(tags as unknown[]).every((t) => typeof t === 'string' && TAG.test(t))) fail(`${at}.bars.${leg}`, `must be a list of at most ${BARS_MAX} tags`);
      }
    }
  }
}

/** A ticket's `**Depends on:**` line: the ticket ids it names, or null when the body has no
 *  such line. The FIRST such line outside a fenced code block, which runs to the next blank line
 *  or the next `**Label:**` line (B-111); ids are matched by `idPattern`. A reverse mention
 *  belongs on a `**Used by:**` line, which this never reads. Fieldhouse's
 *  `scripts/check-wiki.mjs` gave the algorithm, kept as theirs (round 1). */
const LABEL = '**Depends on:**';
export function bodyDependencies(body: string, idPattern: RegExp): string[] | null {
  const lines = body.split('\n');
  let start = -1;
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    // A fence toggles: a marker inside a code block is an example, never the ticket's own line.
    if (/^\s*(\x60\x60\x60|~~~)/.test(lines[i])) { fenced = !fenced; continue; }
    if (!fenced && lines[i].startsWith(LABEL)) { start = i; break; }
  }
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && lines[end].trim() !== '' && !/^\*\*[^*]+:\*\*/.test(lines[end])) end++;
  const text = lines.slice(start, end).join(' ').slice(LABEL.length);
  const word = new RegExp(idPattern.source.replace(/^\^|\$$/g, ''), 'g');
  return [...new Set(text.match(word) ?? [])];
}

/** Every dependency cycle among `tickets` — each `{id, depends_on}` — each once, as its path,
 *  `B-1 → B-2 → B-1`; `[]` when there is none (B-111). An edge is taken to an id in `tickets`
 *  and to no other: an id that is neither live nor closed cannot be a cycle, and naming it is
 *  the ticket check's business (`baton tickets check`), not the board's. Depth-first from the
 *  ids in sorted order, so the cycles named are the same on every run; a self-dependency is
 *  `A → A`. Cycles are grouped by the tickets they hold, so two loops over the same members
 *  are one finding (round 2, 2-r0-2) and a loop that is not the first found over a shared
 *  member may go unnamed — the board names the first, and the check's job is to fail the
 *  build, not to enumerate every walk. The stack is the walk's own: a legal board of
 *  TICKETS_MAX tickets may be one 10 000-long chain, which recursion cannot walk (1-A-3).
 *  Fieldhouse's algorithm, made iterative. Pure, so `src/defaults/tickets-check.ts` runs it
 *  too (defaults may import core, never the reverse). */
export function dependsCycles(tickets: readonly { id: string; depends_on: readonly string[] }[]): string[][] {
  const found: string[][] = [];
  const seen = new Set<string>(); // a cycle's canonical key, so one loop is named once
  for (const loop of dependencyLoops(new Map(tickets.map((t) => [t.id, t.depends_on ?? []])))) {
    const key = [...new Set(loop)].sort().join('\u0000');
    if (!seen.has(key)) { seen.add(key); found.push(loop); }
  }
  return found;
}

/** Walk qualified or local edges, allowing a caller to stop at the first matching cycle. */
export function* dependencyLoops(deps: ReadonlyMap<string, readonly string[]>): Generator<string[]> {
  const state = new Map<string, 'open' | 'closed'>(); // 'open' while on the current path
  for (const root of [...deps.keys()].sort()) {
    if (state.has(root)) continue;
    // An explicit stack: each frame is an id, the position it reached in its dependency list,
    // and its own place on the walk's path (the cycle starts where a dependency is open).
    const stack: { id: string; at: number }[] = [{ id: root, at: 0 }];
    const path: string[] = [root];
    const onPath = new Map<string, number>([[root, 0]]);
    state.set(root, 'open');
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const list = deps.get(frame.id) ?? [];
      if (frame.at >= list.length) {
        stack.pop();
        path.pop();
        onPath.delete(frame.id);
        state.set(frame.id, 'closed');
        continue;
      }
      const dep = list[frame.at++];
      if (!deps.has(dep)) continue;
      if (state.get(dep) === 'open') {
        yield [...path.slice(onPath.get(dep)!), dep];
        continue;
      }
      if (state.has(dep)) continue;
      state.set(dep, 'open');
      onPath.set(dep, path.length);
      path.push(dep);
      stack.push({ id: dep, at: 0 });
    }
  }
}

/** The first dependency cycle, `dependsCycles`' first — the board's refusal names one (§4.4). */
export function dependsCycle(tickets: readonly { id: string; depends_on: readonly string[] }[]): string[] | null {
  return dependencyLoops(new Map(tickets.map((t) => [t.id, t.depends_on ?? []]))).next().value ?? null;
}

/** A posted station as stored: optional fields filled. */
export function stationOf(st: PostedStation): PostedStation {
  return {
    station: st.station,
    path: st.path.map((s) => ({ leg: s.leg, reached: s.reached })),
    next_leg: st.next_leg,
    next_source: st.next_source === 'holder' ? 'holder' : 'course',
    handoff_url: st.handoff_url ?? null,
    next: st.next.map((n) => ({ leg: n.leg, state: n.state, waiting_on: n.waiting_on ?? null })),
    decisions: (st.decisions ?? []).map((d) => ({
      id: d.id, leg: d.leg ?? null, asks: d.asks, url: d.url ?? null,
      // B-110: the question and the options, when posted — the owner's answer is one of these.
      ...(d.question != null ? { question: d.question } : {}),
      ...(d.options?.length ? { options: d.options.map((o) => ({ id: o.id, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.recommended ? { recommended: true } : {}), ...(o.hold ? { hold: o.hold } : {}), ...(o.grants ? { grants: { leg: o.grants.leg, runs: o.grants.runs } } : {}) })) } : {}),
    })),
    bars: Object.fromEntries(Object.entries(st.bars).map(([leg, tags]) => [leg, [...new Set(tags)].sort()])),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The row an item becomes (R-BTN-33). `rank` is its index in the sync's `ready` list. A
 *  clause is stored expanded (§7.2 rule 4): a role becomes its capabilities, a legacy name
 *  stays itself, `none` stores nothing; `operator_only` carries rule 6. */
export function rowFor(it: StateItem, rankOf: Map<string, number>): TicketRow {
  const tags = it.tags ?? [];
  const names = it.requires ?? null;
  const clause = names == null ? 'absent' : names.every((n) => n === 'none') ? 'none' : 'listed';
  const path = `content/roadmap/${it.id}.mdx`; // dependency-history: legacy ticket URL, not an input
  return {
    id: it.id,
    path,
    // The interim post carries no versions (B-183): no version held, the path the key.
    version: '',
    key: path,
    title: it.title,
    project: it.project ?? null,
    status: it.status,
    node: it.node,
    queue: it.queue,
    tags: JSON.stringify(tags),
    requires_clause: clause,
    operator_only: tags.includes('OP') || (names ?? []).includes('human-operator') ? 1 : 0,
    depends_on: JSON.stringify(it.dependsOn ?? []),
    blocked_by: JSON.stringify(it.blockedBy ?? []),
    repos: JSON.stringify(it.repos ?? []),
    ord: it.order == null ? null : String(it.order),
    rank: rankOf.get(it.id) ?? null,
    course_id: it.course ?? DEFAULT_COURSE,
    parent: null,
    requires: [...capabilitiesOf(names)].sort(),
    since: calendarDate(it.since),
    holder: typeof it.holder === 'string' && SESSION_NAME.test(it.holder) ? it.holder : null,
    expedite: it.queue === 'expedite' ? 1 : 0,
    display: null,
  };
}

/** The row a normative ticket becomes (§7.1, R-BTN-33). Its factory-state fields — status, node,
 *  queue, tags — are docs' interim vocabulary and stay empty: `display` carries what is shown, and
 *  nothing reads it. `requires` arrives expanded; `[]` is no requirement. */
export function rowForTicket(t: PostedTicket): TicketRow {
  const names = [...new Set(t.requires)];
  return {
    id: t.id,
    path: t.path ?? '',
    // B-183: the source's opaque version and stable key; `version` is an input of `row_hash`, so
    // a ticket whose version changed rewrites its row on a refresh too (§4.3, R-BTN-11).
    version: t.version ?? '',
    key: t.key ?? t.path ?? null,
    title: t.title,
    project: t.display?.project ?? null,
    status: '',
    node: '',
    queue: '',
    tags: '[]',
    requires_clause: names.length ? 'listed' : 'none',
    operator_only: t.operator_only ? 1 : 0,
    depends_on: JSON.stringify(t.depends_on),
    blocked_by: JSON.stringify(t.blocked_by),
    ...(t.depends_at?.length ? { depends_at: JSON.stringify(t.depends_at) } : {}),
    ...(t.outside_needs !== undefined ? { outside_needs: JSON.stringify(t.outside_needs) } : {}),
    repos: JSON.stringify(t.repos),
    ord: null,
    rank: t.rank ?? null,
    course_id: t.course_id,
    ...(t.course === undefined ? {} : { course_fields: JSON.stringify(t.course) }),
    parent: t.parent ?? null,
    requires: [...capabilitiesOf(names)].sort(),
    since: null,
    holder: null,
    expedite: t.expedite ? 1 : 0,
    display: t.display ? JSON.stringify(t.display) : null,
    brief: t.brief === undefined || t.brief === null ? null : JSON.stringify(t.brief),
  };
}

/** `since` comes from a Status note's date, which git does not check: a value that is not a
 *  real calendar day (`2026-13-01`, `2026-02-31`) is unknown for that item, and never refuses the
 *  whole board. The legacy import then counts from the cutover itself. */
export function calendarDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
}

/** B-322: compare against the exact pre-0077 digest, with the posted (not resolved) parent.
 *  Migration 0077 wraps the digest with the two dropped inputs. No client supplies either. */
export function matchesPreTierDropHash(stored: string, row: TicketRow): boolean {
  if (!stored.startsWith('v1:')) return false;
  const [digest, tier, position] = JSON.parse(stored.slice(3));
  // The old row builders both inserted tier after tags and appended its position last.
  const { requires_clause, ...fields } = row;
  const old: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    old[key] = value;
    if (key === 'tags') {
      old.tier = tier;
      old.requires_clause = requires_clause;
    }
  }
  old.tier_position = position;
  return sha256HexSync(JSON.stringify(old)) === digest;
}

/** The row's hash: what decides whether an accepted snapshot rewrites it (§7.1). */
export async function rowHash(row: TicketRow): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(row));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return 'v2:' + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── §4.6 children (R-BTN-86, R3-1258) ────────────────────────────────────────────────────

/** R-BTN-149: the generation cap — a ticket more than this many parent-edges below a root is
 *  `parent-invalid`, twice the envelope's parallelism depth being one Baton's whole shape. */
export const PARENT_GENERATIONS_MAX = 4;

/** Why a posted parent is stored as none (§4.6): the reason `parent-invalid` carries. */
export type ParentInvalidReason = 'foreign' | 'self' | 'cycle' | 'depth';

/** One dropped parent: the ticket, the value it posted, and why. */
export interface ParentInvalid {
  ticket: string;
  parent: string;
  reason: ParentInvalidReason;
}

export interface ResolvedParents {
  /** Each posted ticket's stored parent — its QUALIFIED id, or null — and whether it names a
   *  ticket the board knows (an orphan is stored and drawn orphaned, never dropped). */
  parentOf: Map<string, { qualified: string | null; known: boolean }>;
  invalid: ParentInvalid[];
}

/**
 * R-BTN-86 (§4.6): what each posted ticket's `parent` becomes in `tickets.parent`. Pure — the
 * snapshot calls it inside its own transaction with the board it holds, so the graph it walks
 * (this post's parents beside the stored ones) is the one the transaction writes. A parent that
 * is not a local id (`foreign` — a qualified id among them), names the ticket itself (`self`),
 * closes a cycle (`cycle`, a parent chain that returns, or runs into one) or lies more than
 * {@link PARENT_GENERATIONS_MAX} generations below a root (`depth`, R-BTN-149) is stored as
 * none and returned for the snapshot to log `parent-invalid`; one naming no ticket the post or
 * the board holds is stored, `known: false` — drawn orphaned. Nothing is refused.
 *
 * The walk is iterative, as `dependsCycles`' is: a legal board holds a chain 10 000 long.
 */
export function resolveParents(
  repository: string,
  posted: readonly { id: string; parent: string | null }[],
  existing: ReadonlyMap<string, string | null>,
  closedKnown: ReadonlySet<string> = new Set(),
): ResolvedParents {
  // The graph over local ids: this post's raw parents beside the board's stored ones (already
  // qualified, this repository's by construction), each edge to a LOCAL id or none.
  const parentLocal = (fromPost: boolean, raw: string | null): string | null => {
    if (raw == null) return null;
    if (fromPost) return LOCAL_ID.test(raw) ? raw : null;
    const cut = raw.indexOf(':');
    return cut >= 0 ? raw.slice(cut + 1) : null;
  };
  const edges = new Map<string, string>();
  const postedIds = new Set(posted.map((t) => t.id));
  for (const t of posted) {
    const up = parentLocal(true, t.parent);
    if (up != null) edges.set(t.id, up);
  }
  for (const [id, up] of existing) {
    if (postedIds.has(id)) continue; // the post's own value wins for its tickets
    const local = parentLocal(false, up);
    if (local != null) edges.set(id, local);
  }
  const known = new Set<string>([...postedIds, ...existing.keys(), ...closedKnown]);
  // Depth below a root, memoized over the known nodes: an unknown parent is a root boundary (an
  // orphan's chain above it is nobody's to walk), a known parent adds one generation.
  const depth = new Map<string, number>();
  const depthOf = (start: string): number | 'cycle' => {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | null = start;
    let below = 0; // the depth of the path's topmost node: one under a memoized parent, else a root's 0
    while (at != null && known.has(at)) {
      const memo = depth.get(at);
      if (memo != null) {
        below = memo + 1;
        break;
      }
      if (onPath.has(at)) return 'cycle'; // a parent chain that returns — to the start or into one
      onPath.add(at);
      path.push(at);
      at = edges.get(at) ?? null;
      if (at != null && !known.has(at)) at = null; // an orphan parent: a root boundary, stored as posted
    }
    for (let i = 0; i < path.length; i++) depth.set(path[i], path.length - 1 - i + below);
    return depth.get(start) ?? below;
  };
  const parentOf = new Map<string, { qualified: string | null; known: boolean }>();
  const invalid: ParentInvalid[] = [];
  for (const t of posted) {
    const raw = t.parent;
    if (raw == null) {
      parentOf.set(t.id, { qualified: null, known: false });
      continue;
    }
    if (!LOCAL_ID.test(raw)) {
      parentOf.set(t.id, { qualified: null, known: false });
      invalid.push({ ticket: t.id, parent: raw, reason: 'foreign' });
      continue;
    }
    if (raw === t.id) {
      parentOf.set(t.id, { qualified: null, known: false });
      invalid.push({ ticket: t.id, parent: raw, reason: 'self' });
      continue;
    }
    const d = depthOf(t.id);
    if (d === 'cycle') {
      parentOf.set(t.id, { qualified: null, known: false });
      invalid.push({ ticket: t.id, parent: raw, reason: 'cycle' });
      continue;
    }
    if (d > PARENT_GENERATIONS_MAX) {
      parentOf.set(t.id, { qualified: null, known: false });
      invalid.push({ ticket: t.id, parent: raw, reason: 'depth' });
      continue;
    }
    parentOf.set(t.id, { qualified: `${repository}:${raw}`, known: known.has(raw) });
  }
  return { parentOf, invalid };
}
