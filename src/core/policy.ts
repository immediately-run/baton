import { unsafeWriters } from './attestationRequirements';
import { graphOf } from './graph';
import { hasPrs } from './forges';
// policy.ts — the repository policy (BATON_SPEC §12.8 R-BTN-188, R-BTN-189, B-145): the knobs,
// their schemas, the presets, the guarantees computed over a version, the approver lists, the
// floors, and the store side — the append-only `repository_policies` log, `policy_floors`, the
// protection reports that feed `no-runner-lands` (R-BTN-180). Pure first: the knob table,
// `validatePolicyDocument`, `diff`,
// the presets and `guaranteesOf` hold no I/O, no clock and no store, so both hosts and the
// tests can check them alone; the `Policies` class beside them is the store's side, the way
// registry.ts splits its checks from its store. Nothing compares a preset name outside the
// change log's `preset` column, and no knob is ever read from git, a board post or a course
// file.
import { BatonError } from './http';
import { logEvent } from './db';
import { KEY_FINGERPRINT } from './auth';
import { crossHostEntries } from './codeRepos';
import { checkConfirm, DECISION_TYPE_NAME } from './validate';
import type { Store } from './ports';
import type { Forge } from './links';

// ── canonical JSON and the hash over it (R-BTN-188) ─────────────────────────────────────

/** RFC 8785 canonical JSON over the values a policy holds: objects with keys sorted by UTF-16
 *  code units, arrays in order, no whitespace, strings as JSON writes them, integers only —
 *  the validator admits no other number, so `String` is a number's one serialisation. An
 *  absent value (a knob a document leaves out) reads as null: absent and
 *  explicit null are one value to a diff. */
export function canonicalJson(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new BatonError('internal', 'a policy document holds integers only');
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  throw new BatonError('internal', 'a value no policy holds');
}

/** SHA-256 as hex, synchronous — the policy's hashes are computed inside the transaction that
 *  writes them, on either host, with no await to hold open. Checked against WebCrypto's digest
 *  by the unit tests. */
export function sha256HexSync(text: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bytes = new TextEncoder().encode(text);
  const l = bytes.length;
  const padded = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[l] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(l / 0x20000000));
  dv.setUint32(padded.length - 4, (l << 3) >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** The policy document's hash: the SHA-256 over its canonical JSON (R-BTN-188). */
export const hashOfDocument = (policy: PolicyDocument): string => sha256HexSync(canonicalJson(policy));

// ── the knobs (R-BTN-188's table, as data) ──────────────────────────────────────────────

/** Who may update a ref class (R-BTN-180): the writers a `refs.*` knob admits. */
export const REF_WRITERS = ['runner', 'trusted-runner', 'courier', 'human'] as const;
export type RefWriter = (typeof REF_WRITERS)[number];
/** Who may post the board (R-BTN-187): the three `inputs.board` admits. */
export const BOARD_INPUTS = ['sync-key', 'ci-identity', 'machine'] as const;
/** An approver-list entry (R-BTN-188): a class, or one named key. */
export type ApproverEntry = 'owner' | 'human' | `key:${string}`;
export type HumanKeyMinimum = 'any' | 'hardware';

/** An attestation's or reading's writer class (R-BTN-181). */
export type WriterClass = 'human' | 'owner' | 'member' | 'baton' | 'runner' | 'instrument' | 'admin' | 'sync' | 'session' | `service:${string}`;

/** One outbox route's knob (R-BTN-171): who delivers, at what trust, and whether a release is
 *  minimally verified. `min_release` waits on B-64's deliverer; the knob carries it. */
export interface OutboxRoute {
  deliverers: ('courier' | 'trusted-runner')[];
  trust: 'any' | 'trusted';
  min_release?: 'any' | 'signed';
}

/** The current versioned policy document (R-BTN-188). */
export interface PolicyDocument {
  approvers: { members: ApproverEntry[]; trust: ApproverEntry[]; policy: ApproverEntry[] };
  human_key: HumanKeyMinimum;
  /** R-BTN-188: the human-only identity as the fact reader and the merge runner see it — on a
   *  forge its immutable forge user id, on `git` the `pre-receive` pusher identity. Absent or
   *  null means none; B-182: while a `code_repos` entry sits on another host, it stays null —
   *  one identity cannot be told from a pusher's across hosts. */
  human_identity?: string | null;
  grants: { default_trust: 'trusted' | 'untrusted'; one_per_domain: boolean; trusted_domain: 'shared' | 'separate' };
  refs: Record<'default_branch' | 'tags' | 'other' | 'baton' | 'legs', RefWriter[]>;
  paths: { protected: string[]; control: 'any' | 'trusted-runner' | 'human'; tickets: 'any' | 'approval' };
  merge: { trusted: boolean; reviews: { count: number }; checks: 'optional' | 'required' };
  tickets: { created: 'filed' | 'proposed' };
  repos?: { unlisted: 'by-name' | 'none' };
  outbox: { git: OutboxRoute; source: { deliverers: 'runner'[] } };
  inputs: { board: (typeof BOARD_INPUTS)[number][] };
  floors: GuaranteeName[];
  attestations: Record<string, WriterClass[]>;
  /** R-BTN-188 (§12.8, B-168): whose readings count for this repository — `writers` alone. An
   *  old document's `signed` was retired with the restructure's part 4 (a reading carries no
   *  signature, R-BTN-181): export writes none, and import tolerates and drops it. */
  readings: Record<string, { writers: WriterClass[] }>;
}

/** Every knob's dotted name, in the table's order — `diff` reports these, the change log
 *  carries them, and nothing else is a knob. */
export const KNOBS = [
  'approvers.members', 'approvers.trust', 'approvers.policy', 'human_key', 'human_identity',
  'grants.default_trust', 'grants.one_per_domain', 'grants.trusted_domain',
  'refs.default_branch', 'refs.tags', 'refs.other', 'refs.baton', 'refs.legs',
  'paths.protected', 'paths.control', 'paths.tickets',
  'merge.trusted', 'merge.reviews', 'merge.checks', 'tickets.created',
  'repos.unlisted', 'outbox.git', 'outbox.source', 'inputs.board', 'attestations', 'readings', 'floors',
] as const;
export type Knob = (typeof KNOBS)[number];
const HISTORICAL_KNOBS = [...KNOBS, 'authorship', 'leg_state', 'inputs.answers'] as const;
type HistoricalKnob = (typeof HISTORICAL_KNOBS)[number];

const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (b: Record<string, unknown>, keys: string[], at: string) => {
  for (const k of Object.keys(b)) if (!keys.includes(k)) bad(`${at}.${k}`, 'unknown field');
};

/** Project a stored version without rewriting the document or hash in the ledger (R-BTN-188).
 *  New policy writes go straight to validation and cannot name retired knobs. */
function withoutRetiredForgeCheck(doc: unknown): unknown {
  if (!isObj(doc) || !isObj(doc.outbox) || !Object.hasOwn(doc.outbox, 'forge-check')) return doc;
  const outbox = { ...doc.outbox };
  delete outbox['forge-check'];
  return { ...doc, outbox };
}

/** Shape-only conversion also used to validate historical documents on import. The
 *  ledger and its historical diffs still use the original JSON. */
export function projectPolicyKnobs(doc: unknown): unknown {
  // Retired ref writers stay for the caller: import validates them as historical lists.
  const raw = withoutRetiredForgeCheck(doc);
  if (!isObj(raw) || !isObj(raw.inputs) || !isObj(raw.merge) || !isObj(raw.merge.reviews) || !isObj(raw.outbox) || !isObj(raw.attestations)) return raw;
  if (Object.hasOwn(raw, 'authorship') && raw.authorship !== 'any' && raw.authorship !== 'signed') bad('policy.authorship', "must be 'any' or 'signed' in a legacy policy");
  if (Object.hasOwn(raw, 'leg_state') && raw.leg_state !== 'forge' && raw.leg_state !== 'branch') bad('policy.leg_state', "must be 'forge' or 'branch' in a legacy policy");
  if (Object.hasOwn(raw.inputs, 'answers') && raw.inputs.answers !== 'git' && raw.inputs.answers !== 'attestation') bad('policy.inputs.answers', "must be 'git' or 'attestation' in a legacy policy");
  if (Object.hasOwn(raw.merge.reviews, 'distinct')) {
    const distinct = raw.merge.reviews.distinct;
    if (!Array.isArray(distinct) || distinct.some((field) => field !== 'trust_domain' && field !== 'model_family') || new Set(distinct).size !== distinct.length) {
      bad('policy.merge.reviews.distinct', "must list 'trust_domain', 'model_family' or neither in a legacy policy");
    }
  }
  const { authorship: _authorship, leg_state: _legState, ...rest } = raw;
  const { distinct: _distinct, ...reviews } = raw.merge.reviews;
  const { answers, ...inputs } = raw.inputs;
  const attestations = answers === 'git' || answers === 'attestation'
    ? { ...raw.attestations, [DECISION_TYPE_NAME]: answers === 'git' ? ['human', 'owner', 'sync'] : ['human'] }
    : raw.attestations;
  return { ...rest, inputs, merge: { ...raw.merge, reviews }, attestations, outbox: { source: { deliverers: [] }, ...raw.outbox } };
}

const APPROVERS_MAX = 8;
const PATHS_MAX = 64;
const ENTRIES_MAX = 32;
const ATTESTATION_TYPE = /^[a-z][a-z0-9-]{0,39}(:[a-z0-9][a-z0-9._-]{0,63})?@\d{1,4}$/;
const RESOURCE_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const PATH_PATTERN = /^[!A-Za-z0-9_./*?[\]-]{1,200}$/;

/** An approver-list entry as the body carries it: `owner`, `human` or `key:<fingerprint>`. */
function checkEntry(v: unknown, at: string): ApproverEntry {
  if (v === 'owner' || v === 'human') return v;
  if (typeof v === 'string' && v.startsWith('key:')) {
    if (!KEY_FINGERPRINT.test(v.slice(4))) bad(at, 'names a key by its SHA256:… fingerprint');
    return v as ApproverEntry;
  }
  return bad(at, "must be 'owner', 'human' or 'key:<fingerprint>'");
}

/** A non-empty approver list (R-BTN-188: each `approvers.*` knob is one). */
function checkApproverList(v: unknown, at: string): ApproverEntry[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > APPROVERS_MAX) bad(at, `must be a non-empty list of at most ${APPROVERS_MAX} entries`);
  const out = (v as unknown[]).map((e, i) => checkEntry(e, `${at}[${i}]`));
  if (new Set(out).size !== out.length) bad(at, 'names an entry twice');
  return out;
}

/** A writers list (R-BTN-181): the classes, and one key named `service:<fingerprint>`. */
function checkWriters(v: unknown, at: string): WriterClass[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > ENTRIES_MAX) bad(at, `must be a non-empty list of at most ${ENTRIES_MAX} writers`);
  return (v as unknown[]).map((w, i) => {
    if (w === 'human' || w === 'owner' || w === 'baton' || w === 'runner' || w === 'instrument' || w === 'admin') return w;
    if (typeof w === 'string' && w.startsWith('service:')) {
      if (!KEY_FINGERPRINT.test(w.slice(8))) bad(`${at}[${i}]`, 'names a service key by its SHA256:… fingerprint');
      return w as WriterClass;
    }
    return bad(`${at}[${i}]`, "must be human, owner, baton, runner, instrument, admin or 'service:<fingerprint>'");
  });
}

function checkRefWriters(v: unknown, at: string, historical: boolean): RefWriter[] {
  // The old schema allowed up to five entries, including repeated writers.
  const allowed: readonly string[] = historical ? [...REF_WRITERS, 'mirror'] : REF_WRITERS;
  if (!Array.isArray(v) || v.length > allowed.length) bad(at, `must be a list from ${allowed.join(', ')}`);
  return (v as unknown[]).flatMap((w, i) => {
    if (!allowed.includes(w as string)) bad(`${at}[${i}]`, `must be one of ${allowed.join(', ')}`);
    return w === 'mirror' ? [] : [w as RefWriter];
  });
}

function checkOutboxRoute(v: unknown, at: string): OutboxRoute {
  const o: Record<string, unknown> = isObj(v) ? v : bad(at, 'must be {deliverers, trust, min_release?}');
  only(o, ['deliverers', 'trust', 'min_release'], at);
  const deliverers = Array.isArray(o.deliverers) && o.deliverers.length <= 2 && (o.deliverers as unknown[]).every((d) => d === 'courier' || d === 'trusted-runner')
    ? (o.deliverers as OutboxRoute['deliverers']) : bad(`${at}.deliverers`, "must be a list from 'courier', 'trusted-runner'");
  if (o.trust !== 'any' && o.trust !== 'trusted') bad(`${at}.trust`, "must be 'any' or 'trusted'");
  const min = o.min_release === undefined ? undefined : o.min_release === 'any' || o.min_release === 'signed' ? o.min_release : bad(`${at}.min_release`, "must be 'any' or 'signed'");
  return { deliverers, trust: o.trust as OutboxRoute['trust'], ...(min ? { min_release: min } : {}) };
}

/** A policy document as `PUT /v1/owner/{repository}/policy` carries it, or a preset expanded.
 *  Unknown knobs, values outside their schema,
 *  the writers a type `merge` or a trusted leg acts on may not take (R-BTN-181), and — on a
 *  `git` repository — the values a repository with no forge cannot use (R-BTN-188 `plain-git`)
 *  are refused here; the checks that need the store (a live credential behind a list, a
 *  `service:` key's roles) are the `Policies` class's. */
export function validatePolicyDocument(input: unknown, opts: { forge: Forge }): PolicyDocument {
  return checkPolicyDocument(input, opts.forge, false);
}

/** Owner-state import alone accepts historical lists, while validating the effective policy. */
export function validateImportedPolicyDocument(input: unknown, forge: Forge): void {
  checkPolicyDocument(withoutRetiredForgeCheck(input), forge, true);
}

function checkPolicyDocument(input: unknown, forge: Forge, historical: boolean): PolicyDocument {
  const v: Record<string, unknown> = isObj(input) ? input : bad('policy', 'must be a JSON object');
  only(v, ['approvers', 'human_key', 'human_identity', 'grants', 'refs', 'paths', 'merge', 'tickets', 'repos', 'outbox', 'inputs', 'attestations', 'readings', 'floors'], 'policy');
  const repos = v.repos === undefined ? undefined : isObj(v.repos) ? v.repos : bad('policy.repos', 'must be {unlisted}');
  if (repos) {
    only(repos, ['unlisted'], 'policy.repos');
    if (repos.unlisted !== 'by-name' && repos.unlisted !== 'none') bad('policy.repos.unlisted', 'must be by-name or none');
  }
  const approvers = isObj(v.approvers) ? v.approvers : bad('policy.approvers', 'must be an object');
  only(approvers, ['members', 'trust', 'policy'], 'policy.approvers');
  const grants = isObj(v.grants) ? v.grants : bad('policy.grants', 'must be an object');
  only(grants, ['default_trust', 'one_per_domain', 'trusted_domain'], 'policy.grants');
  if (grants.default_trust !== 'trusted' && grants.default_trust !== 'untrusted') bad('policy.grants.default_trust', "must be 'trusted' or 'untrusted'");
  if (typeof grants.one_per_domain !== 'boolean') bad('policy.grants.one_per_domain', 'must be true or false');
  if (grants.trusted_domain !== 'shared' && grants.trusted_domain !== 'separate') bad('policy.grants.trusted_domain', "must be 'shared' or 'separate'");
  const refs = isObj(v.refs) ? v.refs : bad('policy.refs', 'must be an object');
  only(refs, ['default_branch', 'tags', 'other', 'baton', 'legs'], 'policy.refs');
  const paths = isObj(v.paths) ? v.paths : bad('policy.paths', 'must be an object');
  only(paths, ['protected', 'control', 'tickets'], 'policy.paths');
  const protectedPaths = Array.isArray(paths.protected) && paths.protected.length <= PATHS_MAX && (paths.protected as unknown[]).every((p) => typeof p === 'string' && PATH_PATTERN.test(p as string))
    ? (paths.protected as string[]) : bad('policy.paths.protected', `must be at most ${PATHS_MAX} path patterns`);
  if (new Set(protectedPaths).size !== protectedPaths.length) bad('policy.paths.protected', 'names a path twice');
  if (paths.control !== 'any' && paths.control !== 'trusted-runner' && paths.control !== 'human') bad('policy.paths.control', "must be 'any', 'trusted-runner' or 'human'");
  if (paths.tickets !== 'any' && paths.tickets !== 'approval') bad('policy.paths.tickets', "must be 'any' or 'approval'");
  const merge = isObj(v.merge) ? v.merge : bad('policy.merge', 'must be an object');
  only(merge, ['trusted', 'reviews', 'checks'], 'policy.merge');
  if (typeof merge.trusted !== 'boolean') bad('policy.merge.trusted', 'must be true or false');
  const reviews = isObj(merge.reviews) ? merge.reviews : bad('policy.merge.reviews', 'must be {count}');
  only(reviews, ['count'], 'policy.merge.reviews');
  if (!Number.isInteger(reviews.count) || (reviews.count as number) < 0 || (reviews.count as number) > 10) bad('policy.merge.reviews.count', 'must be an integer from 0 to 10');
  if (merge.checks !== 'optional' && merge.checks !== 'required') bad('policy.merge.checks', "must be 'optional' or 'required'");
  const tickets = isObj(v.tickets) ? v.tickets : bad('policy.tickets', 'must be an object');
  only(tickets, ['created'], 'policy.tickets');
  if (tickets.created !== 'filed' && tickets.created !== 'proposed') bad('policy.tickets.created', "must be 'filed' or 'proposed'");
  const outbox = isObj(v.outbox) ? v.outbox : bad('policy.outbox', 'must be an object');
  only(outbox, ['git', 'source'], 'policy.outbox');
  const source = outbox.source === undefined ? { deliverers: [] } : isObj(outbox.source) ? outbox.source : bad('policy.outbox.source', 'must be {deliverers}');
  only(source, ['deliverers'], 'policy.outbox.source');
  const deliverers = source.deliverers;
  if (!Array.isArray(deliverers) || deliverers.length > 1 || deliverers.some((w) => w !== 'runner')) {
    bad('policy.outbox.source.deliverers', 'must be [runner] or []');
  }
  const floors = checkGuaranteeList(v.floors === undefined ? [] : v.floors, GUARANTEE_NAMES, 'policy.floors', true);
  const outboxGit = checkOutboxRoute(outbox.git, 'policy.outbox.git');
  const inputs = isObj(v.inputs) ? v.inputs : bad('policy.inputs', 'must be an object');
  only(inputs, ['board'], 'policy.inputs');
  const board = Array.isArray(inputs.board) && inputs.board.length >= 1 && (inputs.board as unknown[]).every((b) => (BOARD_INPUTS as readonly string[]).includes(b as string))
    ? (inputs.board as PolicyDocument['inputs']['board']) : bad('policy.inputs.board', `must be a non-empty list from ${BOARD_INPUTS.join(', ')}`);
  if (new Set(board).size !== board.length) bad('policy.inputs.board', 'names an input twice');
  if (v.human_key !== 'any' && v.human_key !== 'hardware') bad('policy.human_key', "must be 'any' or 'hardware'");
  // R-BTN-188's `human_identity`: absent or null is none; a set value is the identity as its
  // forge or `pre-receive` log spells it — a short plain string, interpreted by the readers
  // that need it (R-BTN-184, R-BTN-192), never by the hash or the diff.
  if (v.human_identity != null && (typeof v.human_identity !== 'string' || !v.human_identity.length || v.human_identity.length > 100)) {
    bad('policy.human_identity', 'must be null or a short identity string, the forge user id or pusher identity');
  }
  const refsOf: PolicyDocument['refs'] = {
    default_branch: checkRefWriters(refs.default_branch, 'policy.refs.default_branch', historical),
    tags: checkRefWriters(refs.tags, 'policy.refs.tags', historical),
    other: checkRefWriters(refs.other, 'policy.refs.other', historical),
    baton: checkRefWriters(refs.baton, 'policy.refs.baton', historical),
    legs: checkRefWriters(refs.legs, 'policy.refs.legs', historical),
  };

  // CI identity tokens are GitHub's and GitLab's (R-BTN-156).
  if (!hasPrs(forge)) {
    if (board.includes('ci-identity')) bad('policy.inputs.board', "a git repository has no CI identity: 'ci-identity' is a forge's");
  }

  // R-BTN-180: Baton refuses a policy whose writes could never land — one whose `outbox.git`
  // admits a class (courier or trusted-runner) that `refs.default_branch` (under
  // `tickets.created: filed`) or `refs.other` (under `proposed`) excludes, and one whose
  // `refs.default_branch` excludes `runner` while `tickets.created` is `filed`, since a runner
  // then files tickets nowhere (R-BTN-165).
  const landingRef = tickets.created === 'filed' ? 'default_branch' : 'other';
  for (const d of outboxGit.deliverers) {
    if (!refsOf[landingRef].includes(d)) {
      bad('policy.outbox.git', `admits ${d}, which refs.${landingRef} excludes under tickets.created: ${tickets.created} — its writes could never land (R-BTN-180)`);
    }
  }
  if (tickets.created === 'filed' && !refsOf.default_branch.includes('runner')) {
    bad('policy.refs.default_branch', "excludes 'runner' while tickets.created is 'filed': a runner would file tickets nowhere (R-BTN-180)");
  }

  const attestations: Record<string, WriterClass[]> = {};
  const attObj: Record<string, unknown> = isObj(v.attestations) ? v.attestations : bad('policy.attestations', 'must be an object');
  for (const [type, writers] of Object.entries(attObj)) {
    if (!ATTESTATION_TYPE.test(type)) bad(`policy.attestations.${type}`, 'must be a schema id, <std:|course:>type@n');
    // R-BTN-181: for a type merge or a trusted leg acts on — the `std:` types — only `human`,
    // `baton` and `service:` keys are admitted (a `service:` key's roles are the store's check).
    if (type === DECISION_TYPE_NAME) {
      if (!Array.isArray(writers) || writers.length > ENTRIES_MAX || writers.some((w) => !['sync', 'human', 'owner', 'member'].includes(w))) {
        bad(`policy.attestations.${type}`, 'must list sync, human, owner or member writers');
      }
      attestations[type] = [...new Set(writers as WriterClass[])];
      continue;
    }
    const list = Array.isArray(writers) && writers.length && writers.length <= ENTRIES_MAX
      ? writers.map((w, i) => w === 'sync' || (w === 'session' && type === 'std:arrival@1') ? w as WriterClass : checkWriters([w], `policy.attestations.${type}[${i}]`)[0])
      : checkWriters(writers, `policy.attestations.${type}`);
    if (type.startsWith('std:')) {
      for (const w of list) {
        if ((type === 'std:arrival@1' && (w === 'runner' || w === 'sync' || w === 'session')) || (w === 'sync' && (type === 'std:evidence@1' || type.startsWith('std:git.')))) continue;
        if (w !== 'human' && w !== 'baton' && !w.startsWith('service:')) {
          bad(`policy.attestations.${type}`, `admits ${w}: a std: type merge or a trusted leg acts on takes only human, baton and service: writers (R-BTN-181)`);
        }
      }
    }
    attestations[type] = list;
  }
  const readings: Record<string, { writers: WriterClass[] }> = {};
  const readObj: Record<string, unknown> = isObj(v.readings) ? v.readings : bad('policy.readings', 'must be an object');
  for (const [resource, rawEntry] of Object.entries(readObj)) {
    if (resource !== '*' && !RESOURCE_NAME.test(resource)) bad(`policy.readings.${resource}`, "must be a resource name or '*'");
    const entry: Record<string, unknown> = isObj(rawEntry) ? rawEntry : bad(`policy.readings.${resource}`, 'must be {writers}');
    // B-168: `signed` is retired — a reading carries no signature of its own (R-BTN-181), so an
    // old document's is read and dropped, never a refusal of the document.
    only(entry, ['writers', 'signed'], `policy.readings.${resource}`);
    // R-BTN-181/R-BTN-76: a reading's writers are the classes that may report one —
    // administrators, instrument keys and runners, beside one named `service:` key. Which of
    // them count for a resource a trusted leg requires (instrument, admin and service: keys) is
    // judged where a requirement names the resource, once B-146 builds them.
    const list = checkWriters(entry.writers, `policy.readings.${resource}.writers`);
    for (const w of list) {
      if (w !== 'instrument' && w !== 'admin' && w !== 'runner' && !w.startsWith('service:')) {
        bad(`policy.readings.${resource}.writers`, `admits ${w}: a reading's writers are instrument, admin, runner and service: keys (R-BTN-76, R-BTN-181)`);
      }
    }
    readings[resource] = { writers: list };
  }
  return {
    approvers: {
      members: checkApproverList(approvers.members, 'policy.approvers.members'),
      trust: checkApproverList(approvers.trust, 'policy.approvers.trust'),
      policy: checkApproverList(approvers.policy, 'policy.approvers.policy'),
    },
    ...(repos ? { repos: { unlisted: repos.unlisted as 'by-name' | 'none' } } : {}),
    human_key: v.human_key as PolicyDocument['human_key'],
    ...(v.human_identity != null ? { human_identity: v.human_identity as string } : {}),
    grants: { default_trust: grants.default_trust as PolicyDocument['grants']['default_trust'], one_per_domain: grants.one_per_domain as boolean, trusted_domain: grants.trusted_domain as PolicyDocument['grants']['trusted_domain'] },
    refs: refsOf,
    paths: { protected: protectedPaths, control: paths.control as PolicyDocument['paths']['control'], tickets: paths.tickets as PolicyDocument['paths']['tickets'] },
    merge: { trusted: merge.trusted as boolean, reviews: { count: reviews.count as number }, checks: merge.checks as PolicyDocument['merge']['checks'] },
    tickets: { created: tickets.created as PolicyDocument['tickets']['created'] },
    outbox: { git: outboxGit, source: { deliverers: deliverers as 'runner'[] } },
    inputs: { board },
    floors,
    attestations,
    readings,
  };
}

/** Project historical versions without changing their stored document or chain hash. */
export function projectStoredPolicy(stored: unknown): unknown {
  const doc = withoutRetiredForgeCheck(stored);
  if (!isObj(doc) || !isObj(doc.refs)) return doc;
  return { ...doc, refs: Object.fromEntries(Object.entries(doc.refs).map(([k, writers]) =>
    [k, Array.isArray(writers) ? writers.filter((writer) => writer !== 'mirror') : writers])) };
}

/** One knob's value, read out of a document by its dotted path. A version stored before B-168
 *  carries `readings.*.signed`, retired and read nowhere: it is left out, so the first change
 *  after it is not reported as one to `readings`. */
function knobOf(doc: PolicyDocument, knob: HistoricalKnob): unknown {
  if (knob === 'repos.unlisted') return doc.repos?.unlisted ?? 'by-name';
  const v = knob.split('.').reduce<unknown>((v, seg) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[seg] : undefined), doc);
  if (knob !== 'readings' || !v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v as Record<string, { writers?: unknown }>).map(([k, e]) => [k, e && typeof e === 'object' ? { writers: e.writers } : e]));
}

/** The knobs a change from `old` to `new` touches, in `KNOBS`'s order: the change log's
 *  `changed` and the diff the CLI prints. Compared canonically — a document stored canonical
 *  and one the validator rebuilt differ in key order alone, which is no change. */
export function diffPolicies(oldPolicy: PolicyDocument, newPolicy: PolicyDocument): Knob[] {
  return KNOBS.filter((k) => canonicalJson(knobOf(oldPolicy, k)) !== canonicalJson(knobOf(newPolicy, k)));
}

// ── the presets (R-BTN-188's columns, as documents) ─────────────────────────────────────

/** The `cooperative` column: a new repository's policy on a forge. */
export const COOPERATIVE: PolicyDocument = {
  approvers: { members: ['owner'], trust: ['owner'], policy: ['owner'] },
  human_key: 'any',
  grants: { default_trust: 'trusted', one_per_domain: false, trusted_domain: 'shared' },
  refs: {
    default_branch: ['runner', 'trusted-runner', 'courier', 'human'],
    tags: ['runner', 'trusted-runner', 'courier', 'human'],
    other: ['runner', 'trusted-runner', 'courier', 'human'],
    baton: ['runner', 'trusted-runner', 'courier', 'human'],
    legs: ['runner', 'trusted-runner', 'human'],
  },
  paths: { protected: [], control: 'any', tickets: 'any' },
  merge: { trusted: false, reviews: { count: 0 }, checks: 'optional' },
  floors: [],
  tickets: { created: 'filed' },
  outbox: {
    git: { deliverers: ['courier'], trust: 'any' },
    source: { deliverers: ['runner'] },
  },
  inputs: { board: ['sync-key', 'ci-identity', 'machine'] },
  // R-BTN-181's standard writers, `std:checks@1` alone absent until the owner names the trusted
  // executor's `service:` key.
  attestations: { 'std:wrote@1': ['baton'], 'std:ran@1': ['baton'], 'std:review@1': ['baton'], 'std:approval@1': ['human'], 'std:branch-deletion@1': ['baton'],
    'std:arrival@1': ['runner', 'sync', 'session'], 'std:evidence@1': ['sync'],
    'std:git.evidence@1': ['sync'], 'std:git.output@1': ['sync'], 'std:git.commit@1': ['sync'],
    'std:git.readiness@1': ['sync'], 'std:git.implied@1': ['sync'], [DECISION_TYPE_NAME]: ['sync', 'human', 'owner', 'member'] },
  readings: { '*': { writers: ['admin', 'instrument', 'runner'] } },
};

/** The `protected` column. */
export const PROTECTED: PolicyDocument = {
  ...COOPERATIVE,
  repos: { unlisted: 'none' },
  approvers: { members: ['human'], trust: ['human'], policy: ['human'] },
  grants: { default_trust: 'untrusted', one_per_domain: true, trusted_domain: 'separate' },
  refs: {
    ...COOPERATIVE.refs,
    default_branch: ['trusted-runner', 'human'],
    tags: ['trusted-runner', 'human'],
    other: ['trusted-runner', 'human'],
  },
  paths: { protected: [], control: 'human', tickets: 'approval' },
  merge: { trusted: true, reviews: { count: 2 }, checks: 'required' },
  tickets: { created: 'proposed' },
  outbox: {
    git: { deliverers: ['trusted-runner'], trust: 'trusted' },
    source: { deliverers: [] },
  },
  inputs: { board: ['sync-key', 'ci-identity'] },
  attestations: { ...COOPERATIVE.attestations, 'std:arrival@1': ['runner'], [DECISION_TYPE_NAME]: ['human'] },
};

/** The `protected-hardware` column: `protected` except `human_key`. */
export const PROTECTED_HARDWARE: PolicyDocument = { ...PROTECTED, human_key: 'hardware' };

/** The `plain-git` preset: `cooperative` with what a repository with no forge cannot use taken
 *  out — `inputs.board` without `ci-identity`. Its leg state is
 *  the side branch by R-BTN-190's rule, not by a knob: the preset writes no `leg_state`, so a
 *  PR course's rounds still live in its PR's conversation on whichever forge holds the PR
 *  (B-182). */
export const PLAIN_GIT: PolicyDocument = {
  ...COOPERATIVE,
  inputs: { board: ['sync-key', 'machine'] },
};

export const PRESETS = { cooperative: COOPERATIVE, protected: PROTECTED, 'protected-hardware': PROTECTED_HARDWARE, 'plain-git': PLAIN_GIT } as const;
export type PresetName = keyof typeof PRESETS;

/** A preset writes the knobs it has a value for (R-BTN-188), taking the `plain-git`
 *  board restriction on `git` and retaining the repository's existing exceptions. */
export function policyForPreset(name: PresetName, forge: Forge, current?: PolicyDocument): PolicyDocument {
  const doc = structuredClone(PRESETS[name]);
  if (current) {
    if (current.human_identity !== undefined) doc.human_identity = current.human_identity;
    doc.floors = current.floors ?? [];
    const arrival = 'std:arrival@1';
    const services = current.attestations[arrival]?.filter((writer) => writer.startsWith('service:')) ?? [];
    if (services.length) doc.attestations[arrival] = [...new Set([...doc.attestations[arrival]!, ...services])];
  }
  if (hasPrs(forge)) return doc;
  const board = doc.inputs.board.filter((b) => b !== 'ci-identity');
  return { ...doc, inputs: { ...doc.inputs, board: board.length ? board : ['sync-key'] } };
}

/** Where state one leg hands the next lives (R-BTN-190 as amended by B-182): `forge` when the
 *  home is on a forge **or** the claimed ticket's course reads PR facts (`facts: ["prs"]`,
 *  R-BTN-134) — a `git` home's PR course among them, its rounds in its PR's conversation on
 *  whichever forge holds the PR — `branch` otherwise. Legacy policy values do not choose it. */
export function legStateOf(forge: Forge, courseReadsPrs = false): 'forge' | 'branch' {
  return hasPrs(forge) || courseReadsPrs ? 'forge' : 'branch';
}

// ── the guarantees (R-BTN-189's table) ──────────────────────────────────────────────────

export const GUARANTEE_NAMES = [
  'control-paths-human', 'tickets-approved', 'independent-review', 'human-gates', 'human-gates-hardware', 'board-from-trusted',
] as const;
const OLD_GUARANTEES = ['no-runner-lands', 'trusted-domain-separate', 'signed-authorship'] as const;
const LEGACY_GUARANTEES = [...GUARANTEE_NAMES, ...OLD_GUARANTEES] as const;
type LegacyGuarantee = (typeof LEGACY_GUARANTEES)[number];
type LegacyPolicy = PolicyDocument & {
  authorship?: 'any' | 'signed';
  leg_state?: 'forge' | 'branch';
  inputs: PolicyDocument['inputs'] & { answers?: 'git' | 'attestation' };
  merge: PolicyDocument['merge'] & { reviews: PolicyDocument['merge']['reviews'] & { distinct?: string[] } };
};

/** A refused conversion continues to use the exact legacy answer gates. */
export function decisionWriters(policy?: LegacyPolicy): readonly WriterClass[] {
  if (!policy || policy.inputs.answers === 'git') return ['human', 'owner', 'sync'];
  if (policy.inputs.answers === 'attestation') return ['human'];
  return policy.attestations[DECISION_TYPE_NAME] ?? [];
}
export type GuaranteeName = (typeof GUARANTEE_NAMES)[number];

/** A list admits only writers from `allowed`. */
const admitsOnly = (list: readonly string[], allowed: readonly string[]) => list.length > 0 && list.every((x) => allowed.includes(x));

/** Whether every entry of an approver list is `human` or names a key marked `human_only` —
 *  `humanKeys` holds every fingerprint a `human` entry counts (R-BTN-185's human-only lists). */
export function humanOnlyList(list: ApproverEntry[], humanKeys: ReadonlySet<string>): boolean {
  return list.every((e) => e === 'human' || (e.startsWith('key:') && humanKeys.has(e.slice(4))));
}

/** R-BTN-189's table over one version. The protection report is applied separately: with
 *  `protection` true, `no-runner-lands` needs the checker's latest report to have matched
 *  within 24 hours; with `protection` undefined the guarantee is judged on the policy alone —
 *  the mode a floor is judged in, the report never being a policy condition. */
type GuaranteeFacts = { protection?: boolean; approvers?: ApproverFacts; markdown?: boolean };

function legacyGuaranteesOf(policy: LegacyPolicy, opts: GuaranteeFacts = {}): Record<LegacyGuarantee, boolean> {
  const refsLand = admitsOnly(policy.refs.default_branch, ['trusted-runner', 'human'])
    && admitsOnly(policy.refs.tags, ['trusted-runner', 'human'])
    && admitsOnly(policy.refs.other, ['trusted-runner', 'human']);
  const reported = opts.protection === undefined ? true : opts.protection;
  const noRunnerLands = refsLand && policy.paths.control !== 'any' && policy.merge.trusted
    && policy.tickets.created === 'proposed'
    && admitsOnly(policy.outbox.git.deliverers, ['trusted-runner']) && policy.outbox.git.trust === 'trusted'
    && reported;
  const att = (type: string): WriterClass[] | undefined => policy.attestations[type];
  const attOnly = (type: string, writer: WriterClass) => att(type) !== undefined && att(type)!.every((w) => w === writer);
  return {
    'no-runner-lands': noRunnerLands,
    'control-paths-human': noRunnerLands && policy.paths.control === 'human',
    'tickets-approved': noRunnerLands && policy.paths.tickets === 'approval' && policy.tickets.created === 'proposed' && attOnly('std:approval@1', 'human'),
    'independent-review': noRunnerLands && policy.merge.reviews.count >= 2
      && (policy.merge.reviews.distinct?.includes('trust_domain') ?? true) && (policy.merge.reviews.distinct?.includes('model_family') ?? true)
      && policy.grants.one_per_domain
      && ['std:review@1', 'std:wrote@1', 'std:ran@1'].every((t) => attOnly(t, 'baton')),
    'signed-authorship': noRunnerLands && policy.authorship === 'signed',
    'trusted-domain-separate': policy.grants.trusted_domain === 'separate' && policy.grants.default_trust === 'untrusted',
    // The custody-only guarantee remains pending B-189; the hardware one needs live evidence.
    'human-gates': false,
    'human-gates-hardware': policy.human_key === 'hardware' && !!opts.approvers
      && humanOnlyList(policy.approvers.policy, opts.approvers.humans)
      && humanOnlyList(policy.approvers.members, opts.approvers.humans)
      && [...opts.approvers.humanOwners].some((fp) => opts.approvers!.hardware?.has(fp)),
    'board-from-trusted': noRunnerLands && !policy.inputs.board.includes('machine') && !decisionWriters(policy).includes('sync') && !decisionWriters(policy).includes('owner'),
  };
}

/** R-BTN-189's knob guarantees. Forge protection reports still feed the legacy
 * `no-runner-lands` guarantee, not the policy knob's landing condition. */
export function guaranteesOf(policy: PolicyDocument, opts: GuaranteeFacts = {}): Record<GuaranteeName, boolean> {
  const landing = policy.merge.trusted && policy.tickets.created === 'proposed' && policy.paths.control !== 'any';
  const onlyWriter = (type: string, writer: WriterClass) => admitsOnly(policy.attestations[type] ?? [], [writer]);
  return {
    'control-paths-human': landing && policy.paths.control === 'human',
    'tickets-approved': landing && policy.paths.tickets === 'approval' && onlyWriter('std:approval@1', 'human') && opts.markdown === true,
    'independent-review': landing && policy.merge.reviews.count >= 2 && onlyWriter('std:review@1', 'baton') && onlyWriter('std:wrote@1', 'baton'),
    'board-from-trusted': landing && !policy.attestations['std:arrival@1']?.includes('sync') && onlyWriter(DECISION_TYPE_NAME, 'human'),
    'human-gates': false, // B-189 owns this computation.
    'human-gates-hardware': legacyGuaranteesOf(policy, opts)['human-gates-hardware'],
  };
}

// ── the store's side ────────────────────────────────────────────────────────────────────

/** One version row of the append-only log. */
export interface PolicyVersionRow {
  repository_id: string;
  version: number;
  policy_json: string;
  hash: string;
  previous_hash: string | null;
  changed_by: string;
  approver: string | null;
  preset: string | null;
  at: number;
}

/** A floor a deployment registered (R-BTN-189). */
export interface FloorRow {
  repository_id: string;
  name: string;
  guarantees: string[];
  remove_by: 'human' | 'owner';
  added_by: string;
  added_at: number;
}

/** What a heartbeat's protection report says (R-BTN-180). */
export interface ProtectionReport { repository: string; matched: boolean; reading_hash: string; legs?: { count: number; tickets: number } }

/** A repository's live owners, and the human-only keys among them — everything the approver
 *  checks read. `humans` is every fingerprint a `human` entry counts when ACTING: the
 *  repository's human-only owners and the host's BATON_HUMAN_KEYS lines; `breakGlass` is those
 *  lines alone, still subject to `human_key` (R-BTN-188). `humanOwners` is the
 *  repository's owners alone that are human keys by their own mark or the tenant's register —
 *  break-glass excluded: R-BTN-188's no-gate rule needs "a `human_only` key meeting the
 *  resulting `human_key` among the repository's owners", so a list a break-glass key alone
 *  could satisfy is a gate with no key to open it. */
export interface ApproverFacts {
  owners: Map<string, { human_only: boolean }>;
  humans: Set<string>;
  breakGlass: Set<string>;
  humanOwners: Set<string>;
  hardware?: ReadonlySet<string>;
}

const FLOOR_NAME = /^[a-z][a-z0-9-]{0,39}$/;

export function checkFloorName(value: unknown): string {
  return typeof value === 'string' && FLOOR_NAME.test(value) ? value : bad('name', 'must be a short floor name');
}

function checkGuaranteeList<T extends string>(value: unknown, names: readonly T[], at: string, empty = false): T[] {
  if (!Array.isArray(value) || (!empty && !value.length)) return bad(at, `must list guarantees from ${names.join(', ')}`);
  for (const name of value) {
    if (typeof name !== 'string') bad(at, 'guarantee names must be strings');
    if (!names.includes(name as T)) bad(at, `unknown guarantee ${name}`);
  }
  return [...new Set(value as T[])];
}

export function checkFloorGuarantees(value: unknown): LegacyGuarantee[] {
  return checkGuaranteeList(value, LEGACY_GUARANTEES, 'guarantees');
}
/** A protection report feeds `no-runner-lands` this long (R-BTN-180). */
export const PROTECTION_WINDOW_MS = 24 * 3_600_000;

export class Policies {
  private readonly humanKeyFloor: HumanKeyMinimum;

  constructor(private readonly c: {
    store: Store;
    now: () => number;
    /** R-BTN-189: a broken floor releases the running claims on tickets that reach it. */
    releaseForFloor: (repository: string) => void;
  }, humanKeyFloor = 'any', readonly attestationPins: ReadonlySet<string> = new Set()) {
    if (humanKeyFloor !== 'any' && humanKeyFloor !== 'hardware') throw new Error("BATON_HUMAN_KEY: must be 'any' or 'hardware'");
    this.humanKeyFloor = humanKeyFloor;
  }

  effectiveHumanKey(minimum: HumanKeyMinimum = 'any'): HumanKeyMinimum {
    return this.humanKeyFloor === 'hardware' ? 'hardware' : minimum;
  }

  hasHardwareEnrollment(fp: string): boolean {
    return this.rows('SELECT 1 FROM human_keys WHERE fingerprint = ? AND revoked_at IS NULL AND hardware_attestation IS NOT NULL', fp).length > 0;
  }

  meetsHardware(fp: string): boolean {
    const row = this.rows<{ pin: string }>(`SELECT json_extract(hardware_attestation, '$.attester') AS pin FROM human_keys
      WHERE fingerprint = ? AND revoked_at IS NULL AND json_valid(hardware_attestation)`, fp)[0];
    return !!row && this.attestationPins.has(row.pin);
  }

  humanKeyAllowed(fp: string, minimum?: HumanKeyMinimum): boolean {
    return this.effectiveHumanKey(minimum) === 'any' || this.meetsHardware(fp);
  }

  private rows<T = Record<string, unknown>>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray() as T[];
  }
  private exec(q: string, ...p: unknown[]) {
    return this.c.store.exec(q, ...p);
  }

  /** Every repository's version 1, at start: the `cooperative` preset on a forge, `plain-git`
   *  where `forge` is `git` (R-BTN-188). Idempotent, like `ensure`. */
  seedAll(): void {
    for (const r of this.rows<{ id: string; forge: Forge }>('SELECT id, forge FROM repositories')) this.ensure(r.id, r.forge);
  }

  /** R-BTN-188: a startup floor may not strand a live approver list. */
  checkInstanceHumanKeyFloor(breakGlass: ReadonlySet<string>): void {
    if (this.humanKeyFloor === 'any') return;
    for (const { id } of this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL')) {
      const policy = this.current(id)?.policy;
      if (!policy || policy.human_key === 'hardware') continue;
      const facts = this.facts(id, breakGlass);
      const lists: [string, ApproverEntry[]][] = [
        ...Object.entries(policy.approvers).map(([name, list]): [string, ApproverEntry[]] => [`approvers.${name}`, list]),
        ...this.floors(id).map((floor): [string, ApproverEntry[]] => [`floor:${floor.name}`, [floor.remove_by]]),
      ];
      for (const [name, list] of lists) {
        if (!this.listSatisfiable(list, facts, policy.human_key) && [...facts.owners.keys()].some((fp) => this.matchesApprover(list, fp, facts, 'any'))) {
          throw new BatonError('unsatisfiable-approvers', `${id}: BATON_HUMAN_KEY would leave ${name} without a live approver (R-BTN-188)`, { list: name });
        }
      }
    }
  }

  /** The repository's first version, if it has none — written `server`, the preset named in the
   *  `preset` column alone (R-BTN-188: nowhere else is a preset name stored). */
  ensure(repository: string, forge: Forge): void {
    if (this.rows('SELECT 1 FROM repository_policies WHERE repository_id = ? AND version = 1', repository).length) return;
    const preset: PresetName = !hasPrs(forge) ? 'plain-git' : 'cooperative';
    const doc = policyForPreset(preset, forge);
    this.exec('INSERT INTO repository_policies (repository_id, version, policy_json, hash, previous_hash, changed_by, approver, preset, at) VALUES (?, 1, ?, ?, NULL, ?, NULL, ?, ?)',
      repository, canonicalJson(doc), hashOfDocument(doc), 'server', preset, this.c.now());
  }

  /** The current version: its number, its hash and its document. */
  current(repository: string): { version: number; hash: string; storedHash: string; policy: LegacyPolicy; at: number } | null {
    const r = this.rows<PolicyVersionRow & { projected: string | null; effective_hash: string | null }>(`SELECT v.*, p.policy_json AS projected, p.effective_hash
      FROM repository_policies v LEFT JOIN policy_projections p ON p.repository_id = v.repository_id AND p.version = v.version
      WHERE v.repository_id = ? ORDER BY v.version DESC LIMIT 1`, repository)[0];
    return r ? { version: r.version, hash: r.effective_hash ?? r.hash, storedHash: r.hash,
      policy: projectStoredPolicy(JSON.parse(r.projected ?? r.policy_json)) as LegacyPolicy, at: r.at } : null;
  }

  /** R-BTN-188/189: backfill current legacy versions only. A refusal leaves the
   *  arena on the stored document and named rows, without blocking other arenas. */
  migrateLegacyPolicies(): void {
    for (const { id, forge } of this.rows<{ id: string; forge: Forge }>('SELECT id, forge FROM repositories WHERE retired_at IS NULL')) {
      this.c.store.transaction(() => this.migrateLegacyPolicy(id, forge));
    }
  }

  /** Called inside the startup or board-post transaction. */
  migrateLegacyPolicy(repository: string, forge: Forge): void {
    const cur = this.current(repository);
    if (!cur || cur.hash !== cur.storedHash) return;
    const raw = cur.policy;
    // The earlier forge-check-only projection on its own keeps the stored hash.
    if (raw.floors && raw.outbox.source && !raw.authorship && !raw.leg_state && !raw.inputs.answers && !raw.merge.reviews.distinct) return;
    const facts = this.guaranteeFacts(repository);
    const before = legacyGuaranteesOf(raw, facts);
    let projected: { json: string; hash: string } | null = null;
    let refusal: string | null = null;
    try {
      const doc = validatePolicyDocument(projectPolicyKnobs(raw), { forge });
      // On restore the source is unknown until a board post declares it. Check
      // whether tickets-approved could hold on markdown before deferring it.
      const sourceUnknown = !facts.sourceKind;
      const after = guaranteesOf(doc, { ...facts, markdown: sourceUnknown || facts.markdown });
      for (const floor of this.floors(repository)) {
        for (const name of floor.guarantees) {
          if (name === 'no-runner-lands' || name === 'trusted-domain-separate') {
            bad(`floor ${floor.name}`, `${name} remains enforced as a named floor until B-189`);
          }
          if (!(GUARANTEE_NAMES as readonly string[]).includes(name)) bad(`floor ${floor.name}`, `${name} has no successor`);
          if (!after[name as GuaranteeName]) bad(`floor ${floor.name}`, `${name} would not hold`);
          // Neither removal class is implied in every future version: an owner
          // list can admit non-human owners, and a human list can admit break-glass.
          if (floor.remove_by === 'human' || floor.remove_by === 'owner') {
            bad(`floor ${floor.name}`, `remove_by: ${floor.remove_by} cannot be preserved by later approvers.policy lists`);
          }
          doc.floors.push(name as GuaranteeName);
        }
      }
      doc.floors = [...new Set(doc.floors)];
      for (const name of GUARANTEE_NAMES) {
        if (before[name] && !after[name]) bad('guarantees', `held guarantee ${name} would become broken`);
      }
      for (const name of doc.floors) if (!after[name]) bad('policy.floors', `${name} would not hold`);
      for (const [name, list] of Object.entries(doc.approvers)) {
        if (!this.listSatisfiable(list, facts.approvers, doc.human_key)) {
          bad(`approvers.${name}`, 'no live credential can satisfy it');
        }
      }
      for (const violation of this.serviceWriterViolations(doc)) bad('policy', violation);
      const needsSource = !doc.outbox.source.deliverers.length || before['tickets-approved'] || doc.floors.includes('tickets-approved');
      if (sourceUnknown && needsSource) return;
      this.checkSourcePolicy(doc, facts.sourceKind);
      projected = { json: canonicalJson(doc), hash: hashOfDocument(doc) };
    } catch (error) {
      if (!(error instanceof BatonError)) throw error;
      refusal = error.message;
    }
    const previous = this.rows<{ version: number; refusal: string | null }>('SELECT version, refusal FROM policy_projections WHERE repository_id = ?', repository)[0];
    if (refusal !== null && previous?.version === cur.version && previous.refusal === refusal) return;
    this.exec(`INSERT INTO policy_projections (repository_id, version, policy_json, effective_hash, refusal) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (repository_id) DO UPDATE SET version = excluded.version, policy_json = excluded.policy_json, effective_hash = excluded.effective_hash, refusal = excluded.refusal`,
    repository, cur.version, projected?.json ?? null, projected?.hash ?? null, refusal);
    logEvent(this.c.store, this.c.now(), 'admin', 'server', {
      act: refusal === null ? 'policy-projected' : 'policy-projection-refused', repository, version: cur.version,
      old_hash: cur.storedHash, effective_hash: projected?.hash ?? null,
      ...(refusal !== null ? { reason: refusal } : { no_successor: before['signed-authorship'] ? ['signed-authorship'] : [] }),
    }, null, null, repository);
  }

  /** R-BTN-372, R-BTN-188: whether the arena's policy counts a session claim's arrival — its
   *  `std:arrival@1` writers name `session`, or, in a version stored before writer `session`
   *  existed (migration 0200), name `sync`, as a policy stored before `std:evidence@1` admits
   *  `sync` for it. */
  admitsSessionArrival(repository: string): boolean {
    const cur = this.current(repository);
    const writers = cur?.policy.attestations['std:arrival@1'] ?? [];
    if (writers.includes('session')) return true;
    const since = Number(this.rows<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'session_writer_at'`)[0]?.value ?? NaN);
    return cur != null && Number.isFinite(since) && cur.at < since && writers.includes('sync');
  }

  /** The append-only log after `after` (R-BTN-188), each version with the knobs it changed. */
  log(repository: string, after: number): { version: number; hash: string; previous_hash: string | null; changed_by: string; approver: string | null; preset: string | null; at: number; changed: HistoricalKnob[] }[] {
    const from = Number.isSafeInteger(after) ? after : 0;
    const docs = new Map<number, PolicyDocument>(this.rows<{ version: number; policy_json: string }>('SELECT version, policy_json FROM repository_policies WHERE repository_id = ? AND version >= ? ORDER BY version', repository, Math.max(1, from))
      .map((r) => [r.version, projectStoredPolicy(JSON.parse(r.policy_json)) as PolicyDocument]));
    return this.rows<{ version: number; hash: string; previous_hash: string | null; changed_by: string; approver: string | null; preset: string | null; at: number }>(
      'SELECT version, hash, previous_hash, changed_by, approver, preset, at FROM repository_policies WHERE repository_id = ? AND version > ? ORDER BY version', repository, from)
      .map((r) => {
        // Version 1 is the seed: nothing came before it, so nothing changed (a git repository's
        // `plain-git` seed is not a change from `cooperative` — the baseline a diff needs does
        // not exist).
        const before = r.version === 1 ? null : docs.get(r.version - 1) ?? null;
        const after = docs.get(r.version);
        return { ...r, changed: before && after ? HISTORICAL_KNOBS.filter((k) => canonicalJson(knobOf(before, k)) !== canonicalJson(knobOf(after, k))) : [] };
      });
  }

  /** The live floors (R-BTN-189). */
  floors(repository: string): FloorRow[] {
    return this.rows<{ repository_id: string; name: string; guarantees: string; remove_by: 'human' | 'owner'; added_by: string; added_at: number }>(
      'SELECT * FROM policy_floors WHERE repository_id = ? ORDER BY name', repository)
      .map((f) => ({ ...f, guarantees: JSON.parse(f.guarantees) as string[] }));
  }

  floorNames(repository: string): string[] {
    return [...new Set([...(this.current(repository)?.policy.floors ?? []), ...this.floors(repository).flatMap((f) => f.guarantees)])];
  }

  flooredRepositories(): { id: string; path: string; retired_at: number | null }[] {
    return this.rows(`SELECT r.id, lower(r.github) AS path, r.retired_at FROM repositories r
      WHERE r.id IN (
        SELECT repository_id FROM policy_floors
        UNION
        SELECT v.repository_id FROM repository_policies v WHERE json_array_length(v.policy_json, '$.floors') > 0
          AND NOT EXISTS (SELECT 1 FROM repository_policies later WHERE later.repository_id = v.repository_id AND later.version > v.version)
        UNION
        SELECT p.repository_id FROM policy_projections p WHERE json_array_length(p.policy_json, '$.floors') > 0
          AND NOT EXISTS (SELECT 1 FROM repository_policies later WHERE later.repository_id = p.repository_id AND later.version > p.version)
      )`);
  }

  private guaranteeFacts(repository: string) {
    const head = this.rows<{ source_kind: string | null }>('SELECT source_kind FROM board_head WHERE repository_id = ?', repository)[0];
    return { approvers: this.facts(repository), markdown: head?.source_kind === 'markdown', sourceKind: head?.source_kind };
  }

  private checkSourcePolicy(doc: PolicyDocument, sourceKind?: string | null): void {
    if (sourceKind === 'custom' && !doc.outbox.source.deliverers.length) bad('policy.outbox.source', 'an ejected ticket source needs a deliverer');
  }

  /** Whether the protection checker's latest report feeds `no-runner-lands`: one within 24
   *  hours that matched, with no open `baton.unprotected` (a report that did not match or
   *  differed from the previous reading, R-BTN-180). */
  protectionOk(repository: string): boolean {
    const r = this.rows<{ matched: number; at: number }>('SELECT matched, at FROM protection_reports WHERE repository_id = ?', repository)[0];
    if (!r || !r.matched || this.c.now() - r.at >= PROTECTION_WINDOW_MS) return false;
    return !this.rows('SELECT 1 FROM policy_conditions WHERE repository_id = ? AND type = ? AND ref = ? AND closed_at IS NULL', repository, 'baton.unprotected', '').length;
  }

  /** The guarantees over the current version, the protection report applied. */
  guaranteesFor(repository: string): Record<string, boolean> {
    const cur = this.current(repository);
    const policy: LegacyPolicy = cur?.policy ?? COOPERATIVE;
    const facts = this.guaranteeFacts(repository);
    const legacy = legacyGuaranteesOf(policy, { ...facts, protection: this.protectionOk(repository) });
    const guarantees = policy.inputs.answers ? legacy : { ...legacy, ...guaranteesOf(policy, facts) };
    // B-189 owns the remaining retired names. Signed authorship is visible only
    // as a backing row on a refused legacy migration, not as a current guarantee.
    const { 'signed-authorship': _signed, ...read } = guarantees;
    return read;
  }

  legacyGuaranteesFor(repository: string, live = false): Record<LegacyGuarantee, boolean> {
    return legacyGuaranteesOf(this.current(repository)?.policy ?? COOPERATIVE, {
      ...this.guaranteeFacts(repository), ...(live ? { protection: this.protectionOk(repository) } : {}),
    });
  }

  // ── approvers (R-BTN-188) ──────────────────────────────────────────────────────────────

  /** The facts every approver check reads: the repository's live owners (with their human-only
   *  marks) and every fingerprint a `human` entry counts. `breakGlass` — BATON_HUMAN_KEYS'
   *  fingerprints — is passed by the routes that judge an acting credential or a list's
   *  satisfiability (R-BTN-185). */
  facts(repository: string, breakGlass: ReadonlySet<string> = new Set()): ApproverFacts {
    const owners = new Map(this.rows<{ fingerprint: string; human_only: number }>(
      'SELECT fingerprint, human_only FROM repository_owners WHERE repository_id = ? AND removed_at IS NULL', repository)
      .map((o) => [o.fingerprint, { human_only: !!o.human_only }]));
    const registered = new Set(this.rows<{ fingerprint: string }>('SELECT fingerprint FROM human_keys WHERE revoked_at IS NULL').map((r) => r.fingerprint));
    const humans = new Set<string>(breakGlass);
    const humanOwners = new Set<string>();
    for (const [fp, o] of owners) {
      // A `human_only` mark, or the tenant's register, makes an owner a human key — even if its
      // row lost the mark.
      if (o.human_only || registered.has(fp)) {
        humans.add(fp);
        humanOwners.add(fp);
      }
    }
    return { owners, humans, breakGlass: new Set(breakGlass), humanOwners, hardware: new Set([...humans].filter((fp) => this.meetsHardware(fp))) };
  }

  /** Whether `credential` matches an approver entry of `list`, as it stands (R-BTN-188): an
   *  owner key matches `owner`; a `human` entry needs a `human_only` owner meeting `human_key`,
   *  or a break-glass key; a `key:` entry names one live owner key, meeting `human_key` when
   *  it is a `human_only` key. A delegated key (R-BTN-130) matches no entry — none is
   *  registered yet (B-124 builds them); when one is, its class answers before this runs. */
  entryMatches(list: ApproverEntry[], credential: string, facts: ApproverFacts, humanKey: HumanKeyMinimum): boolean {
    return this.matchesApprover(list, credential, facts, this.effectiveHumanKey(humanKey));
  }

  private matchesApprover(list: ApproverEntry[], credential: string, facts: ApproverFacts, humanKey: HumanKeyMinimum): boolean {
    const humanAllowed = humanKey === 'any' || facts.hardware?.has(credential);
    const owner = facts.owners.get(credential);
    return list.some((e) => {
      if (e === 'human') return humanAllowed && (facts.breakGlass.has(credential) || facts.humanOwners.has(credential));
      return !!owner && (!facts.humans.has(credential) || humanAllowed) && (e === 'owner' || e === `key:${credential}`);
    });
  }

  /** R-BTN-188's no-gate-without-a-key: whether some live credential could satisfy `list` —
   *  `owner` needs a live owner, a `human` entry a human-only key among the repository's OWNERS
   *  meeting `human_key` (break-glass never opens a gate: it is the acting root of trust, not
   *  an owner; a repository whose human lists only break-glass could satisfy has no key to open
   *  them), a `key:` entry a live owner of its own. */
  listSatisfiable(list: ApproverEntry[], facts: ApproverFacts, humanKey: HumanKeyMinimum): boolean {
    return [...facts.owners.keys()].some((fp) => this.entryMatches(list, fp, facts, humanKey));
  }

  // ── the change (R-BTN-188, R-BTN-189) ──────────────────────────────────────────────────

  /** Compute the trust settings the change clears, without touching their rows. */
  private trustToClear(repository: string, before: PolicyDocument, after: PolicyDocument, facts: ApproverFacts) {
    const ids = (table: 'runner_grants' | 'couriers') => this.rows<{ credential_id: string; trust_set_by: string }>(
      `SELECT DISTINCT credential_id, trust_set_by FROM ${table} WHERE repository_id = ? AND trust_set_by IS NOT NULL${table === 'runner_grants' ? ' AND revoked_at IS NULL' : ''} ORDER BY credential_id`, repository)
      .filter((r) => !this.entryMatches(after.approvers.trust, ownerOfTrustSet(r.trust_set_by), facts, after.human_key))
      .map((r) => r.credential_id);
    return !humanOnlyList(before.approvers.trust, facts.humans) && humanOnlyList(after.approvers.trust, facts.humans)
      ? { grants: ids('runner_grants'), couriers: [...new Set(ids('couriers'))] }
      : { grants: [], couriers: [] };
  }

  /** `PUT /v1/owner/{repository}/policy {base_version, policy | preset, dry_run?}` — in the caller's one
   *  transaction: the compare-and-set on `base_version`, the approver check against the list in
   *  force, the satisfiable-list refusal, the floors re-checked against the new version, the
   *  trust clearing when `approvers.trust` becomes human-only, and the append-only insert with
   *  its `admin` event. A dry run returns before the writes. `breakGlass` is BATON_HUMAN_KEYS'
   *  fingerprints (R-BTN-185). */
  put(repository: string, input: unknown, forge: Forge, actor: { credential: string; label: string },
    { breakGlass, personAnswerStops }: { breakGlass: ReadonlySet<string>; personAnswerStops: (minimum: HumanKeyMinimum | null) => { ticket_id: string; leg: string }[] }) {
    const body: Record<string, unknown> = isObj(input) ? input : bad('body', 'must be a JSON object');
    only(body, ['base_version', 'policy', 'preset', 'dry_run'], 'body');
    if (Object.hasOwn(body, 'dry_run') && typeof body.dry_run !== 'boolean') bad('dry_run', 'must be true or false');
    if (!Number.isSafeInteger(body.base_version) || (body.base_version as number) < 1) bad('base_version', 'must be the version the change builds on');
    if (body.policy !== undefined && body.preset !== undefined) bad('body', 'carries either a policy or a preset, not both');
    const cur = this.current(repository);
    if (!cur) throw new BatonError('not-found', `${repository} has no policy yet`);
    // Check reach before exposing the current version or repository-specific validation.
    const factsNow = this.facts(repository, breakGlass);
    const approver = cur.policy.approvers.policy.find((e) => this.entryMatches([e], actor.credential, factsNow, cur.policy.human_key));
    if (!approver) throw new BatonError('forbidden', 'this credential is not an approver on approvers.policy as it stands (R-BTN-188)');
    if (body.base_version !== cur.version) throw new BatonError('conflict', `base_version ${body.base_version} is stale: the policy is at version ${cur.version}`);

    let doc: PolicyDocument;
    let preset: string | null = null;
    if (body.preset !== undefined) {
      if (body.preset === 'protected-signed') bad('preset', 'protected-signed is retired; use protected-hardware');
      if (typeof body.preset !== 'string' || !Object.hasOwn(PRESETS, body.preset)) bad('preset', `must be one of ${Object.keys(PRESETS).join(', ')}`);
      preset = body.preset as string;
      doc = validatePolicyDocument(policyForPreset(body.preset as PresetName, forge, cur.policy), { forge });
    } else {
      doc = validatePolicyDocument(body.policy, { forge });
    }

    for (const course of this.rows<{ id: string; course_json: string }>('SELECT id, course_json FROM courses WHERE repository_id = ?', repository)) {
      const unsafe = unsafeWriters(graphOf(JSON.parse(course.course_json)).legs.values(), doc.attestations);
      if (unsafe.length) bad('policy.attestations', `${course.id} has a trusted leg requiring ${unsafe.join(', ')} (R-BTN-181)`);
    }

    // B-182 (R-BTN-188): `human_identity` names one identity, so while a code repository sits on
    // a host other than the home's — every entry of a `git` home — a policy version may not set
    // one: a human's merge or verdict there could not be told from a pusher's. Per-host human
    // identities are a later ticket.
    if (doc.human_identity != null || doc.floors.length) {
      const cross = crossHostEntries(this.c.store, repository)[0];
      if (cross) {
        bad(doc.human_identity != null ? 'policy.human_identity' : 'policy.floors', `${repository} holds the code repository ${cross.path} on ${cross.host}, another host than the home's — no human identity or floors across hosts yet (B-182)`);
      }
    }
    const facts = { ...this.guaranteeFacts(repository), approvers: factsNow };
    this.checkSourcePolicy(doc, facts.sourceKind);

    // No gate without a key to open it (R-BTN-188, R-BTN-185): the new lists must be
    // satisfiable, under the new `human_key` for their `human` entries.
    const lists: [string, ApproverEntry[]][] = Object.entries(doc.approvers).map(([name, list]) => [`approvers.${name}`, list]);
    if (this.effectiveHumanKey(cur.policy.human_key) !== this.effectiveHumanKey(doc.human_key)) {
      lists.push(...this.floors(repository).map((floor): [string, ApproverEntry[]] => [`floor:${floor.name}`, [floor.remove_by]]));
    }
    for (const [name, list] of lists) {
      if (!this.listSatisfiable(list, factsNow, doc.human_key)) {
        throw new BatonError('unsatisfiable-approvers', `${name}: no live credential can satisfy it (R-BTN-188)`, { list: name });
      }
    }
    for (const v of this.serviceWriterViolations(doc)) bad('policy', v);

    // R-BTN-188: a policy that live grants already break is refused — `one_per_domain` and
    // `trusted_domain: separate`, naming them. `one_per_domain` counts GRANTS (at most one
    // active grant per trust domain, couriers are not grants); `separate` needs a trusted
    // entry's domain shared with no other grant or courier (an untrusted grant's domain it
    // leaves alone). A courier registers one row per ask, so its rows are one courier; only a
    // set trust domain collides — a grant with a null domain is not offered work instead
    // (B-147 reads it so).
    if (doc.grants.one_per_domain || doc.grants.trusted_domain === 'separate') {
      const grants = this.rows<{ credential_id: string; trust_level: string | null; trust_domain: string | null }>(
        'SELECT credential_id, trust_level, trust_domain FROM runner_grants WHERE repository_id = ? AND revoked_at IS NULL AND trust_domain IS NOT NULL', repository);
      const couriers = [...new Map(this.rows<{ credential_id: string; trust_level: string | null; trust_domain: string | null }>(
        'SELECT credential_id, trust_level, trust_domain FROM couriers WHERE repository_id = ? AND trust_domain IS NOT NULL', repository).map((c) => [c.credential_id, c])).values()];
      const byDomain = new Map<string, { who: string; grant: boolean; trusted: boolean }[]>();
      for (const x of [...grants.map((g) => ({ ...g, grant: true })), ...couriers.map((c) => ({ ...c, grant: false }))]) {
        byDomain.set(x.trust_domain!, [...(byDomain.get(x.trust_domain!) ?? []), { who: `${x.grant ? 'grant' : 'courier'}:${x.credential_id}`, grant: x.grant, trusted: x.trust_level === 'trusted' }]);
      }
      for (const [domain, es] of byDomain) {
        if (doc.grants.one_per_domain && es.filter((e) => e.grant).length > 1) {
          bad('policy.grants.one_per_domain', `trust domain ${domain} already holds the grants ${es.filter((e) => e.grant).map((e) => e.who).join(', ')} (R-BTN-188)`);
        }
        if (doc.grants.trusted_domain === 'separate' && es.length > 1 && es.some((e) => e.trusted)) {
          bad('policy.grants.trusted_domain', `trust domain ${domain} is already shared by ${es.map((e) => e.who).join(', ')} (R-BTN-188)`);
        }
      }
    }

    // The floors (R-BTN-189): judged on the policy alone — the protection report is not a
    // policy condition, so a lapsed or failed report never refuses a change.
    const nextGuarantees = guaranteesOf(doc, facts);
    for (const g of cur.policy.floors ?? []) {
      if (!nextGuarantees[g]) throw new BatonError('floor-violated', `the change would break ${g} (R-BTN-189)`, { guarantee: g });
    }
    for (const g of doc.floors) if (!nextGuarantees[g]) bad('policy.floors', `${g} would not hold (R-BTN-189)`);
    const legacy = legacyGuaranteesOf(doc, facts);
    for (const floor of this.floors(repository)) {
      for (const g of floor.guarantees) {
        if (!legacy[g as LegacyGuarantee]) {
          throw new BatonError('floor-violated', `floor ${floor.name}: the change would break ${g} (R-BTN-189)`, { floor: floor.name, guarantee: g });
        }
      }
    }
    if (cur.policy.inputs.answers && this.floors(repository).length) {
      bad('policy', 'remove the legacy named floors through their own removal gates before writing a new-shape policy');
    }

    // R-BTN-188: on `approvers.trust` becoming human-only, every trust setting made by a
    // credential the new list does not admit is cleared — untrusted, roles dropped, domains and
    // families null.
    const trust = this.trustToClear(repository, cur.policy, doc, factsNow);
    const cleared = [...trust.grants.map((id) => `grant:${id}`), ...trust.couriers.map((id) => `courier:${id}`)];
    const hash = hashOfDocument(doc);
    const changed = diffPolicies(cur.policy, doc);
    const guarantees = { ...nextGuarantees, 'no-runner-lands': legacy['no-runner-lands'] && this.protectionOk(repository), 'trusted-domain-separate': legacy['trusted-domain-separate'] };
    if (body.dry_run === true) {
      const before = decisionWriters(cur.policy);
      const after = decisionWriters(doc);
      const lost = ['sync', 'owner'].some((writer) => before.includes(writer as WriterClass) && !after.includes(writer as WriterClass));
      const legs = lost && !after.includes('sync') && !after.includes('owner')
        ? after.includes('human') ? personAnswerStops(this.effectiveHumanKey(doc.human_key)) : personAnswerStops(null) : [];
      // Core cannot predict effects of gates it doesn't enforce. Name those gaps rather than
      // guessing which legs merge by their names or whether external checks would pass.
      return {
        changed, guarantees, trust_cleared: cleared, stops: { legs, tickets: [...new Set(legs.map(({ ticket_id }) => ticket_id))] },
        not_evaluated: ['outbox-delivery', 'leg-attestation-requirements', 'trusted-merge', 'repos.unlisted'],
      };
    }

    for (const id of trust.grants) {
      this.exec('UPDATE runner_grants SET trust_level = ?, trust_domain = NULL, model_family = NULL, role = NULL WHERE credential_id = ? AND repository_id = ?', 'untrusted', id, repository);
    }
    for (const id of trust.couriers) {
      this.exec('UPDATE couriers SET trust_level = ?, trust_domain = NULL WHERE credential_id = ? AND repository_id = ?', 'untrusted', id, repository);
    }
    if (cleared.length) logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'policy-trust-cleared', repository, cleared }, null, null, repository);

    const version = cur.version + 1;
    this.exec('INSERT INTO repository_policies (repository_id, version, policy_json, hash, previous_hash, changed_by, approver, preset, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      repository, version, canonicalJson(doc), hash, cur.storedHash, actor.label, approver, preset, this.c.now());
    logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'policy-changed', repository, from: cur.version, to: version, changed }, null, null, repository);
    // The answer's guarantees are the enforced state of the new version — the protection report
    // counted, as the signed read counts it (the floors above stayed policy-only, R-BTN-189).
    return { version, hash, changed, guarantees };
  }

  /** R-BTN-181's store half: a `service:` writer the policy names must hold no owner, runner or
   *  courier role — a key that holds one is not a neutral third service. The violations a
   *  document's named service keys draw, as messages: the policy change refuses them, and the
   *  course snapshot re-checks the same thing against the roles as they stand NOW (a key that
   *  gained a role since the policy named it — R-BTN-188 item 2's "checked again at every
   *  course snapshot"). */
  serviceWriterViolations(doc: PolicyDocument): string[] {
    const named = new Set<string>();
    for (const writers of Object.values(doc.attestations)) {
      for (const w of writers) if (w.startsWith('service:')) named.add(w.slice(8));
    }
    for (const entry of Object.values(doc.readings)) {
      for (const w of entry.writers) if (w.startsWith('service:')) named.add(w.slice(8));
    }
    const out: string[] = [];
    for (const fp of named) {
      const role = this.rows('SELECT 1 FROM repository_owners WHERE fingerprint = ? AND removed_at IS NULL', fp).length ? 'an owner key'
        : this.rows('SELECT 1 FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', fp).length ? 'a runner key'
          : this.rows('SELECT 1 FROM couriers WHERE credential_id = ?', fp).length ? 'a courier key' : null;
      if (role) out.push(`service:${fp.slice(0, 16)}… is ${role}, and a service: writer holds no owner, runner or courier role (R-BTN-181)`);
    }
    return out;
  }

  /** The service-writer drift of `repository`'s current policy — the same check a policy
   *  change runs, read against the roles as they stand now, for the course snapshot to refuse
   *  a post over (the previous course version stays in force). */
  serviceWriterDrift(repository: string): string[] {
    const cur = this.current(repository);
    return cur ? this.serviceWriterViolations(cur.policy) : [];
  }

  /** `POST /v1/owner/{repository}/policy/floors` (R-BTN-189): the `approvers.policy` approver
   *  registers a floor; a credential satisfying both its `remove_by` (read as a one-entry list)
   *  and `approvers.policy` removes one. */
  floorsRoute(repository: string, input: unknown, actor: { credential: string; label: string }, breakGlass: ReadonlySet<string>): { ok: true } {
    const body: Record<string, unknown> = isObj(input) ? input : bad('body', 'must be a JSON object');
    const facts = this.facts(repository, breakGlass);
    const cur = this.current(repository);
    if (!cur) throw new BatonError('not-found', `${repository} has no policy yet`);
    if (!this.entryMatches(cur.policy.approvers.policy, actor.credential, facts, cur.policy.human_key)) {
      throw new BatonError('forbidden', 'this credential is not an approver on approvers.policy (R-BTN-189)');
    }
    if (body.remove === true) {
      only(body, ['name', 'remove', 'confirm'], 'body');
      const name = typeof body.name === 'string' && FLOOR_NAME.test(body.name) ? body.name : bad('name', 'must be a floor name');
      const floor = this.floors(repository).find((f) => f.name === name);
      if (!floor) throw new BatonError('not-found', `${repository} has no floor ${name}`);
      if (!this.entryMatches([floor.remove_by], actor.credential, facts, cur.policy.human_key)) {
        throw new BatonError('forbidden', `removing floor ${name} needs a credential its remove_by (${floor.remove_by}) admits (R-BTN-189)`);
      }
      checkConfirm(body);
      this.exec('DELETE FROM policy_floors WHERE repository_id = ? AND name = ?', repository, name);
      logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'floor-removed', repository, name }, null, null, repository);
      return { ok: true };
    }
    only(body, ['name', 'guarantees', 'remove_by'], 'body');
    const name = checkFloorName(body.name);
    // B-182 (R-BTN-188): a floor names guarantees a human identity underwrites; while a code
    // repository sits on another host, none may stand — the other order of the refusal `put`
    // makes. Judged before the guarantees, so the refusal is the same whatever would be floored.
    {
      const cross = crossHostEntries(this.c.store, repository)[0];
      if (cross) {
        throw new BatonError('invalid-params', `floors: ${repository} holds the code repository ${cross.path} on ${cross.host}, another host than the home's — no floor may stand while a human identity cannot be named across hosts (B-182)`);
      }
    }
    const guarantees = checkGuaranteeList(body.guarantees, LEGACY_GUARANTEES.filter((name) => name !== 'signed-authorship'), 'guarantees');
    const remove_by = body.remove_by === undefined ? 'human' : body.remove_by === 'human' || body.remove_by === 'owner' ? body.remove_by : bad('remove_by', "must be 'human' or 'owner'");
    if (this.rows('SELECT 1 FROM policy_floors WHERE repository_id = ? AND name = ?', repository, name).length) {
      throw new BatonError('conflict', `${repository} already has a floor named ${name} (R-BTN-189)`);
    }
    // Refused when a named guarantee's policy conditions are not met now — judged on the policy
    // alone, the report never a policy condition.
    const now = legacyGuaranteesOf(cur.policy, { approvers: facts });
    for (const g of guarantees) {
      if (!now[g]) throw new BatonError('floor-violated', `${g} does not hold now (R-BTN-189)`, { guarantee: g });
    }
    this.exec('INSERT INTO policy_floors (repository_id, name, guarantees, remove_by, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)',
      repository, name, JSON.stringify(guarantees), remove_by, actor.label, this.c.now());
    logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'floor-added', repository, name, guarantees, remove_by }, null, null, repository);
    return { ok: true };
  }

  // ── floors against the live state (R-BTN-189) ─────────────────────────────────────────

  /** The guarantees broken under a repository's floors, the protection report counted — the
   *  state Baton itself enforces, never by asking a runner. */
  brokenUnderFloors(repository: string): { floor: string; guarantee: string }[] {
    const cur = this.current(repository);
    if (!cur) return [];
    const floors = this.floors(repository);
    if (!floors.length && !cur.policy.floors?.length) return [];
    const facts = this.guaranteeFacts(repository);
    const guarantees = guaranteesOf(cur.policy, facts);
    const legacy = floors.length ? legacyGuaranteesOf(cur.policy, { ...facts, protection: this.protectionOk(repository) }) : null;
    const out = (cur.policy.floors ?? []).filter((name) => !guarantees[name]).map((guarantee) => ({ floor: guarantee as string, guarantee: guarantee as string }));
    for (const floor of floors) {
      for (const g of floor.guarantees) {
        if (!legacy?.[g as LegacyGuarantee]) out.push({ floor: floor.name, guarantee: g });
      }
    }
    return out;
  }

  /** Every repository with floors: a broken one stops the repository — Baton offers and
   *  accepts no claim or advance on any ticket that reaches it, and releases the running claims
   *  `released:floor` (R-BTN-189). Called from the report and the alarm paths, so a floor that
   *  breaks by any way back is enforced — a report lapsing past its 24 hours included, which
   *  raises `baton.unprotected` first (R-BTN-189: a lapsed or failed report raises it all the
   *  same as a mismatched one). */
  enforceFloors(): void {
    this.raiseLapsedReports();
    for (const r of this.flooredRepositories()) this.enforceArenaFloors(r.id);
  }

  enforceArenaFloors(repository: string): void {
    if (this.brokenUnderFloors(repository).length) this.c.releaseForFloor(repository);
  }

  /** R-BTN-189: a report lapsed past 24 hours raises `baton.unprotected` — the guarantee it
   *  fed is broken by the lapse, exactly as by a mismatch, wherever the policy's own conditions
   *  hold (a cooperative repository never expected a report; its `no-runner-lands` is broken by
   *  its knobs, not by the checker's silence). Idempotent: an open condition stays open, a
   *  matching report within the window closes it (recordProtection). */
  private raiseLapsedReports(): void {
    for (const r of this.rows<{ repository_id: string; at: number; by: string }>(
      'SELECT repository_id, at, by FROM protection_reports WHERE at < ?', this.c.now() - PROTECTION_WINDOW_MS)) {
      const cur = this.current(r.repository_id);
      if (!cur) continue;
      const g = legacyGuaranteesOf(cur.policy);
      if (!g['no-runner-lands']) continue; // the policy's own conditions already break it
      if (this.rows('SELECT 1 FROM policy_conditions WHERE repository_id = ? AND type = ? AND ref = ? AND closed_at IS NULL', r.repository_id, 'baton.unprotected', '').length) continue;
      this.openCondition(r.repository_id, 'baton.unprotected', '', { lapsed: true, last_at: r.at, by: r.by });
      logEvent(this.c.store, this.c.now(), 'discrepancy', 'server', { kind: 'condition', type: 'baton.unprotected', repository: r.repository_id, lapsed: true }, null, null, r.repository_id);
    }
  }

  // ── protection reports and pins (R-BTN-180, R-BTN-189) ────────────────────────────────

  /** The protection checker's report with its heartbeat: stored as the latest, `baton.unprotected`
   *  raised on a report that does not match or differs from the previous reading, closed by a
   *  matching report (R-BTN-180). The reading a report differs FROM is the last one that
   *  MATCHED — the stable baseline — so a report that restores the forge after a mismatch (its
   *  reading returns to the baseline) closes the condition at once, while a reading that
   *  changes while matching (the forge's protection settings moved) raises it, to be closed by
   *  the next report that repeats the new reading. Returns false when the caller is not the
   *  repository's protection checker (the grant's role names it, R-BTN-180). */
  recordProtection(repository: string, report: { matched: boolean; reading_hash: string; legs?: { count: number; tickets: number } }, credential: string): boolean {
    if (!this.rows('SELECT 1 FROM runner_grants WHERE credential_id = ? AND repository_id = ? AND revoked_at IS NULL AND role = ?', credential, repository, 'protection-checker').length) return false;
    const prev = this.rows<{ matched: number; reading_hash: string; matched_hash: string | null }>('SELECT matched, reading_hash, matched_hash FROM protection_reports WHERE repository_id = ?', repository)[0];
    this.exec('INSERT INTO protection_reports (repository_id, matched, reading_hash, matched_hash, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (repository_id) DO UPDATE SET matched = excluded.matched, reading_hash = excluded.reading_hash, matched_hash = excluded.matched_hash, by = excluded.by, at = excluded.at',
      repository, report.matched ? 1 : 0, report.reading_hash, report.matched ? report.reading_hash : prev?.matched_hash ?? null, credential, this.c.now());
    const baseline = prev?.matched_hash ?? null;
    const breaks = !report.matched || (baseline != null && baseline !== report.reading_hash);
    if (breaks) {
      this.openCondition(repository, 'baton.unprotected', '', { matched: report.matched, reading_hash: report.reading_hash, changed_reading: baseline != null && baseline !== report.reading_hash, ...(report.legs ? { legs: report.legs } : {}) });
      logEvent(this.c.store, this.c.now(), 'discrepancy', 'server', { kind: 'condition', type: 'baton.unprotected', repository, matched: report.matched }, null, null, repository);
      this.enforceFloors();
    } else {
      this.closeCondition(repository, 'baton.unprotected', '');
    }
    return true;
  }

  /** Whether the runner's credential is the repository's protection checker — the one claimant
   *  exempt from a broken floor (R-BTN-180, R-BTN-189). */
  isProtectionChecker(credential: string, repository: string): boolean {
    return this.rows('SELECT 1 FROM runner_grants WHERE credential_id = ? AND repository_id = ? AND revoked_at IS NULL AND role = ?', credential, repository, 'protection-checker').length > 0;
  }

  private openCondition(repository: string, type: string, ref: string, detail: Record<string, unknown>): void {
    if (this.rows('SELECT 1 FROM policy_conditions WHERE repository_id = ? AND type = ? AND ref = ? AND closed_at IS NULL', repository, type, ref).length) {
      this.exec('UPDATE policy_conditions SET detail_json = ? WHERE repository_id = ? AND type = ? AND ref = ? AND closed_at IS NULL', JSON.stringify(detail), repository, type, ref);
      return;
    }
    // A condition re-raised in the same millisecond a closed one was (a test clock that does
    // not move between two raises): the row's key is (repository, type, ref, raised_at), so the
    // new raise is stamped one tick after anything the key already holds.
    const last = this.rows<{ raised_at: number }>('SELECT raised_at FROM policy_conditions WHERE repository_id = ? AND type = ? AND ref = ? ORDER BY raised_at DESC LIMIT 1', repository, type, ref)[0]?.raised_at;
    const at = Math.max(this.c.now(), (last ?? -1) + 1);
    this.exec('INSERT INTO policy_conditions (repository_id, type, ref, raised_at, detail_json) VALUES (?, ?, ?, ?, ?)', repository, type, ref, at, JSON.stringify(detail));
  }

  private closeCondition(repository: string, type: string, ref: string): void {
    const open = this.rows<{ raised_at: number }>('SELECT raised_at FROM policy_conditions WHERE repository_id = ? AND type = ? AND ref = ? AND closed_at IS NULL', repository, type, ref)[0];
    if (!open) return;
    this.exec('UPDATE policy_conditions SET closed_at = ?, outcome = ? WHERE repository_id = ? AND type = ? AND ref = ? AND raised_at = ?', this.c.now(), 'closed', repository, type, ref, open.raised_at);
  }
}

/** A trust setting's `trust_set_by` is an actor column; the credential it names is its value's
 *  `owner:<fp>` (another actor's shape names a credential no approver entry admits). */
function ownerOfTrustSet(trustSetBy: string): string {
  return trustSetBy.startsWith('owner:') ? trustSetBy.slice(6) : `no-credential:${trustSetBy}`;
}
