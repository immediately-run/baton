import { unsafeWriters } from './attestationRequirements';
import { graphOf } from './graph';
import { hasPrs } from './forges';
// policy.ts — the repository policy (BATON_SPEC §12.8 R-BTN-188, R-BTN-189, B-145): the knobs,
// their schemas, the presets, the guarantees computed over a version, the approver lists, the
// floors, and the store side — the append-only `repository_policies` log, `policy_floors`, the
// named legacy floors. Pure first: the knob table,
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

/** An approver-list entry (R-BTN-188): a class, or one named key. */
export type ApproverEntry = 'owner' | 'human' | `key:${string}`;
export type HumanKeyMinimum = 'any' | 'hardware';

/** An attestation's or reading's writer class (R-BTN-181). */
export type WriterClass = 'human' | 'owner' | 'member' | 'baton' | 'runner' | 'instrument' | 'admin' | 'sync' | 'session' | `service:${string}`;

/** The current versioned policy document (R-BTN-188). */
export interface PolicyDocument {
  approvers: { members: ApproverEntry[]; policy: ApproverEntry[] };
  human_key: HumanKeyMinimum;
  /** R-BTN-188: the human-only identity as the fact reader and the merge runner see it — on a
   *  forge its immutable forge user id, on `git` the `pre-receive` pusher identity. Absent or
   *  null means none; B-182: while a `code_repos` entry sits on another host, it stays null —
   *  one identity cannot be told from a pusher's across hosts. */
  human_identity?: string | null;
  paths: { protected: string[]; control: 'any' | 'approval' | 'human'; tickets: 'any' | 'approval' };
  merge: { trusted: boolean; reviews: { count: number }; checks: 'optional' | 'required' };
  tickets: { created: 'filed' | 'proposed' };
  repos?: { unlisted: 'by-name' | 'none' };
  outbox: { source: { deliverers: [] | ['runner'] } };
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
  'approvers.members', 'approvers.policy', 'human_key', 'human_identity',
  'paths.protected', 'paths.control', 'paths.tickets',
  'merge.trusted', 'merge.reviews', 'merge.checks', 'tickets.created',
  'repos.unlisted', 'outbox.source', 'attestations', 'readings', 'floors',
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
export function projectStoredPolicy(doc: unknown): unknown {
  if (!isObj(doc)) return doc;
  const { refs: _refs, grants: _grants, ...current } = structuredClone(doc);
  if (isObj(current.approvers)) {
    delete current.approvers.trust;
    delete current.approvers.roles;
  }
  if (isObj(current.inputs)) delete current.inputs.board;
  if (isObj(current.merge) && isObj(current.merge.reviews)) delete current.merge.reviews.distinct;
  if (isObj(current.paths) && current.paths.control === 'trusted-runner') current.paths.control = 'approval';
  if (isObj(current.outbox)) {
    delete current.outbox.git;
    delete current.outbox['forge-check'];
  }
  if (isObj(current.inputs) && !Object.keys(current.inputs).length) delete current.inputs;
  current.floors ??= [];
  return current;
}

/** Shape-only conversion also used to validate historical documents on import. The
 *  ledger and its historical diffs still use the original JSON. */
export function projectPolicyKnobs(doc: unknown): unknown {
  const raw = isObj(doc) ? structuredClone(doc) : doc;
  if (!isObj(raw) || !isObj(raw.merge) || !isObj(raw.merge.reviews) || !isObj(raw.outbox) || !isObj(raw.attestations)) return raw;
  if (Object.hasOwn(raw, 'authorship') && raw.authorship !== 'any' && raw.authorship !== 'signed') bad('policy.authorship', "must be 'any' or 'signed' in a legacy policy");
  if (Object.hasOwn(raw, 'leg_state') && raw.leg_state !== 'forge' && raw.leg_state !== 'branch') bad('policy.leg_state', "must be 'forge' or 'branch' in a legacy policy");
  if (isObj(raw.inputs) && Object.hasOwn(raw.inputs, 'answers') && raw.inputs?.answers !== 'git' && raw.inputs?.answers !== 'attestation') bad('policy.inputs.answers', "must be 'git' or 'attestation' in a legacy policy");
  if (raw.inputs !== undefined && !isObj(raw.inputs)) bad('policy.inputs', 'must be an object in a legacy policy');
  if (Object.hasOwn(raw.merge.reviews, 'distinct')) {
    const distinct = raw.merge.reviews.distinct;
    if (!Array.isArray(distinct) || distinct.some((field) => field !== 'trust_domain' && field !== 'model_family') || new Set(distinct).size !== distinct.length) {
      bad('policy.merge.reviews.distinct', "must list 'trust_domain', 'model_family' or neither in a legacy policy");
    }
  }
  const { authorship: _authorship, leg_state: _legState, ...rest } = raw;
  const { distinct: _distinct, ...reviews } = raw.merge.reviews;
  const { answers, ...inputs } = isObj(raw.inputs) ? raw.inputs : {};
  const attestations = answers === 'git' || answers === 'attestation'
    ? { ...raw.attestations, [DECISION_TYPE_NAME]: answers === 'git' ? ['human', 'owner', 'sync'] : ['human'] }
    : raw.attestations;
  return projectStoredPolicy({ ...rest, inputs, merge: { ...raw.merge, reviews }, attestations, outbox: { source: { deliverers: [] }, ...raw.outbox } });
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

/** A policy document as `PUT /v1/owner/{repository}/policy` carries it, or a preset expanded.
 *  Unknown knobs, values outside their schema,
 *  and writers a standard type may not take (R-BTN-181), are refused here; the checks that
 *  need the store (a live credential behind a list, a
 *  `service:` key's roles) are the `Policies` class's. */
export function validatePolicyDocument(input: unknown, opts: { forge: Forge; stored?: boolean }): PolicyDocument {
  const v: Record<string, unknown> = isObj(input) ? input : bad('policy', 'must be a JSON object');
  for (const group of ['refs', 'grants']) {
    if (Object.hasOwn(v, group)) {
      const value = v[group];
      const first = isObj(value) ? Object.keys(value)[0] : undefined;
      bad(`policy.${group}${first ? `.${first}` : ''}`, 'retired knob');
    }
  }
  if (isObj(v.inputs)) {
    const first = Object.keys(v.inputs)[0];
    if (first) bad(`policy.inputs.${first}`, 'retired knob');
  }
  only(v, ['approvers', 'human_key', 'human_identity', 'paths', 'merge', 'tickets', 'repos', 'outbox', 'attestations', 'readings', 'floors'], 'policy');
  const repos = v.repos === undefined ? undefined : isObj(v.repos) ? v.repos : bad('policy.repos', 'must be {unlisted}');
  if (repos) {
    only(repos, ['unlisted'], 'policy.repos');
    if (repos.unlisted !== 'by-name' && repos.unlisted !== 'none') bad('policy.repos.unlisted', 'must be by-name or none');
  }
  const approvers = isObj(v.approvers) ? v.approvers : bad('policy.approvers', 'must be an object');
  only(approvers, ['members', 'policy'], 'policy.approvers');
  const paths = isObj(v.paths) ? v.paths : bad('policy.paths', 'must be an object');
  only(paths, ['protected', 'control', 'tickets'], 'policy.paths');
  const protectedPaths = Array.isArray(paths.protected) && paths.protected.length <= PATHS_MAX && (paths.protected as unknown[]).every((p) => typeof p === 'string' && PATH_PATTERN.test(p as string))
    ? (paths.protected as string[]) : bad('policy.paths.protected', `must be at most ${PATHS_MAX} path patterns`);
  if (new Set(protectedPaths).size !== protectedPaths.length) bad('policy.paths.protected', 'names a path twice');
  if (paths.control !== 'any' && paths.control !== 'approval' && paths.control !== 'human') bad('policy.paths.control', `invalid value ${JSON.stringify(paths.control)}; must be any, approval or human`);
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
  only(outbox, ['source'], 'policy.outbox');
  const source = isObj(outbox.source) ? outbox.source : bad('policy.outbox.source', 'must be {deliverers}');
  only(source, ['deliverers'], 'policy.outbox.source');
  const deliverers = source.deliverers;
  if (!Array.isArray(deliverers) || !(deliverers.length === 0 || (deliverers.length === 1 && deliverers[0] === 'runner'))) {
    bad('policy.outbox.source.deliverers', 'must be [] or [runner]');
  }
  const floors = checkGuaranteeList(v.floors === undefined ? [] : v.floors, GUARANTEE_NAMES, 'policy.floors', true);
  if (v.human_key !== 'any' && v.human_key !== 'hardware') bad('policy.human_key', "must be 'any' or 'hardware'");
  // R-BTN-188's `human_identity`: absent or null is none; a set value is the identity as its
  // forge or `pre-receive` log spells it — a short plain string, interpreted by the readers
  // that need it (R-BTN-184, R-BTN-192), never by the hash or the diff.
  if (v.human_identity != null && (typeof v.human_identity !== 'string' || !v.human_identity.length || v.human_identity.length > 100)) {
    bad('policy.human_identity', 'must be null or a short identity string, the forge user id or pusher identity');
  }
  if (merge.trusted && tickets.created === 'filed' && !opts.stored) {
    bad('policy.tickets.created', "must be 'proposed' with merge.trusted (R-BTN-188)");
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
      policy: checkApproverList(approvers.policy, 'policy.approvers.policy'),
    },
    ...(repos ? { repos: { unlisted: repos.unlisted as 'by-name' | 'none' } } : {}),
    human_key: v.human_key as PolicyDocument['human_key'],
    ...(v.human_identity != null ? { human_identity: v.human_identity as string } : {}),
    paths: { protected: protectedPaths, control: paths.control as PolicyDocument['paths']['control'], tickets: paths.tickets as PolicyDocument['paths']['tickets'] },
    merge: { trusted: merge.trusted as boolean, reviews: { count: reviews.count as number }, checks: merge.checks as PolicyDocument['merge']['checks'] },
    tickets: { created: tickets.created as PolicyDocument['tickets']['created'] },
    outbox: { source: { deliverers: deliverers as PolicyDocument['outbox']['source']['deliverers'] } },
    floors,
    attestations,
    readings,
  };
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
  approvers: { members: ['owner'], policy: ['owner'] },
  human_key: 'any',
  paths: { protected: [], control: 'any', tickets: 'any' },
  merge: { trusted: false, reviews: { count: 0 }, checks: 'optional' },
  floors: [],
  tickets: { created: 'filed' },
  outbox: { source: { deliverers: ['runner'] } },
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
  approvers: { members: ['human'], policy: ['human'] },
  paths: { protected: [], control: 'human', tickets: 'approval' },
  merge: { trusted: true, reviews: { count: 2 }, checks: 'required' },
  tickets: { created: 'proposed' },
  outbox: { source: { deliverers: [] } },
  attestations: { ...COOPERATIVE.attestations, 'std:arrival@1': ['runner'], 'std:decision@1': ['human'] },
};

/** The hardware preset raises only the key minimum. */
export const PROTECTED_HARDWARE: PolicyDocument = { ...PROTECTED, human_key: 'hardware' };
export const PLAIN_GIT: PolicyDocument = COOPERATIVE;
export const PRESETS = { cooperative: COOPERATIVE, protected: PROTECTED, 'protected-hardware': PROTECTED_HARDWARE, 'plain-git': PLAIN_GIT } as const;
export type PresetName = keyof typeof PRESETS;

export function policyForPreset(name: PresetName, current?: PolicyDocument): PolicyDocument {
  const doc = structuredClone(PRESETS[name]);
  if (current) {
    if (current.human_identity !== undefined) doc.human_identity = current.human_identity;
    doc.floors = current.floors ?? [];
    const arrival = 'std:arrival@1';
    const services = current.attestations[arrival]?.filter((writer) => writer.startsWith('service:')) ?? [];
    if (services.length) doc.attestations[arrival] = [...new Set([...doc.attestations[arrival]!, ...services])];
  }
  return doc;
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
  'control-paths-human', 'tickets-approved', 'independent-review',
  'human-gates', 'human-gates-hardware', 'board-from-trusted',
] as const;
type LegacyPolicy = PolicyDocument & {
  authorship?: 'any' | 'signed';
  leg_state?: 'forge' | 'branch';
  inputs?: { answers?: 'git' | 'attestation'; board?: string[] };
  refs?: Partial<Record<'default_branch' | 'tags' | 'other', string[]>>;
  grants?: { one_per_domain?: boolean };
  outbox: PolicyDocument['outbox'] & { git?: { deliverers: string[]; trust: string } };
  merge: PolicyDocument['merge'] & { reviews: PolicyDocument['merge']['reviews'] & { distinct?: string[] } };
};

/** A refused conversion continues to use the exact legacy answer gates. */
export function decisionWriters(policy?: LegacyPolicy): readonly WriterClass[] {
  if (!policy || policy.inputs?.answers === 'git') return ['human', 'owner', 'sync'];
  if (policy.inputs?.answers === 'attestation') return ['human'];
  return policy.attestations[DECISION_TYPE_NAME] ?? [];
}
export type GuaranteeName = (typeof GUARANTEE_NAMES)[number];


/** Whether every entry of an approver list is `human` or names a key marked `human_only` —
 *  `humanKeys` holds every fingerprint a `human` entry counts (R-BTN-185's human-only lists). */
export function humanOnlyList(list: ApproverEntry[], humanKeys: ReadonlySet<string>): boolean {
  return list.every((e) => e === 'human' || (e.startsWith('key:') && humanKeys.has(e.slice(4))));
}

type GuaranteeFacts = { approvers?: ApproverFacts; markdown?: boolean };

/** Comparison only: evaluate the historical policy conditions, not a retired live report. */
function legacyGuaranteesOf(policy: LegacyPolicy, opts: GuaranteeFacts) {
  const current = liveGuaranteesOf(policy, opts);
  const attOnly = (type: string, writer: WriterClass) => {
    const writers = policy.attestations[type] ?? [];
    return writers.length > 0 && writers.every((w) => w === writer);
  };
  const landing = policy.merge.trusted && policy.tickets.created === 'proposed' && policy.paths.control !== 'any';
  const refs = policy.refs;
  const git = policy.outbox.git;
  if (!refs && !git) return { ...current, 'signed-authorship': landing && policy.authorship === 'signed' };
  const refsLand = ([refs?.default_branch, refs?.tags, refs?.other]).every((writers) =>
    writers?.length && writers.every((w) => w === 'trusted-runner' || w === 'human'));
  const legacyLanding = landing && refsLand && git?.trust === 'trusted'
    && git.deliverers.length > 0 && git.deliverers.every((w) => w === 'trusted-runner');
  return {
    ...current,
    'control-paths-human': legacyLanding && policy.paths.control === 'human',
    'tickets-approved': legacyLanding && policy.paths.tickets === 'approval' && attOnly('std:approval@1', 'human'),
    'independent-review': legacyLanding && policy.merge.reviews.count >= 2
      && (policy.merge.reviews.distinct?.includes('trust_domain') ?? true) && (policy.merge.reviews.distinct?.includes('model_family') ?? true)
      && policy.grants?.one_per_domain === true
      && ['std:review@1', 'std:wrote@1', 'std:ran@1'].every((t) => attOnly(t, 'baton')),
    'signed-authorship': legacyLanding && policy.authorship === 'signed',
    'board-from-trusted': legacyLanding && !policy.inputs?.board?.includes('machine')
      && !decisionWriters(policy).includes('sync') && !decisionWriters(policy).includes('owner'),
  };
}

/** R-BTN-189's table: policy conditions, not proof of the deployment's duty. */
export function guaranteesOf(policy: PolicyDocument, opts: { markdown?: boolean; approvers?: ApproverFacts } = {}): Record<GuaranteeName, boolean> {
  const landing = policy.merge.trusted && policy.tickets.created === 'proposed' && policy.paths.control !== 'any';
  const att = (type: string) => policy.attestations[type] ?? [];
  const onlyWriter = (type: string, writer: WriterClass) => att(type).length > 0 && att(type).every((w) => w === writer);
  const humans = opts.approvers?.humans ?? new Set<string>();
  const human = humanOnlyList(policy.approvers.members, humans) && humanOnlyList(policy.approvers.policy, humans);
  return {
    'control-paths-human': landing && policy.paths.control === 'human',
    'tickets-approved': landing && opts.markdown === true && policy.paths.tickets === 'approval' && onlyWriter('std:approval@1', 'human'),
    'independent-review': landing && policy.merge.reviews.count >= 2 && onlyWriter('std:review@1', 'baton') && onlyWriter('std:wrote@1', 'baton'),
    'human-gates': human,
    'human-gates-hardware': human && policy.human_key === 'hardware'
      && [...(opts.approvers?.humanOwners ?? [])].some((fp) => opts.approvers?.hardware?.has(fp)),
    'board-from-trusted': landing && !att('std:arrival@1').includes('sync') && onlyWriter('std:decision@1', 'human'),
  };
}

/** An unconverted policy still uses its legacy decision writer list. */
function liveGuaranteesOf(policy: LegacyPolicy, facts: GuaranteeFacts) {
  if (!policy.inputs?.answers) return guaranteesOf(policy, facts);
  return guaranteesOf({ ...policy, attestations: { ...policy.attestations, [DECISION_TYPE_NAME]: [...decisionWriters(policy)] } }, facts);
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

export function checkFloorGuarantees(value: unknown): GuaranteeName[] {
  return checkGuaranteeList(value, GUARANTEE_NAMES, 'guarantees');
}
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
    const doc = policyForPreset(preset);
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
    const row = this.rows<PolicyVersionRow>('SELECT * FROM repository_policies WHERE repository_id = ? AND version = ?', repository, cur.version)[0];
    const raw = JSON.parse(row.policy_json) as LegacyPolicy;
    // The earlier forge-check-only projection on its own keeps the stored hash.
    if (raw.floors && raw.outbox.source && !raw.authorship && !raw.leg_state && !raw.inputs?.answers && !raw.merge.reviews.distinct) return;
    const facts = this.guaranteeFacts(repository);
    const before = legacyGuaranteesOf(raw, facts);
    let projected: { json: string; hash: string } | null = null;
    let refusal: string | null = null;
    try {
      const doc = validatePolicyDocument(projectPolicyKnobs(raw), { forge, stored: true });
      // On restore the source is unknown until a board post declares it. Check
      // whether tickets-approved could hold on markdown before deferring it.
      const sourceUnknown = !facts.sourceKind;
      const after = guaranteesOf(doc, { ...facts, markdown: sourceUnknown || facts.markdown });
      for (const floor of this.floors(repository)) {
        for (const name of floor.guarantees) {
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
      .map((r) => [r.version, JSON.parse(r.policy_json) as PolicyDocument]));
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

  /** The guarantees over the current version and arena facts. */
  guaranteesFor(repository: string, opts: { restoring?: boolean } = {}): Record<GuaranteeName, boolean> {
    const facts = this.guaranteeFacts(repository);
    return liveGuaranteesOf(this.current(repository)?.policy ?? COOPERATIVE, { ...facts, markdown: opts.restoring || facts.markdown });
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

  /** `PUT /v1/owner/{repository}/policy {base_version, policy | preset, dry_run?}` — in the caller's one
   *  transaction: the compare-and-set on `base_version`, the approver check against the list in
   *  force, the satisfiable-list refusal, the floors re-checked against the new version, and
   *  the append-only insert with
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
      doc = validatePolicyDocument(policyForPreset(body.preset as PresetName, cur.policy), { forge });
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

    const guarantees = guaranteesOf(doc, facts);
    for (const g of cur.policy.floors ?? []) {
      if (!guarantees[g]) throw new BatonError('floor-violated', `the change would break ${g} (R-BTN-189)`, { guarantee: g });
    }
    for (const g of doc.floors) if (!guarantees[g]) bad('policy.floors', `${g} would not hold (R-BTN-189)`);
    for (const floor of this.floors(repository)) {
      for (const g of floor.guarantees) {
        if (!guarantees[g as GuaranteeName]) {
          throw new BatonError('floor-violated', `floor ${floor.name}: the change would break ${g} (R-BTN-189)`, { floor: floor.name, guarantee: g });
        }
      }
    }
    if (cur.policy.inputs?.answers && this.floors(repository).length) {
      bad('policy', 'remove the legacy named floors through their own removal gates before writing a new-shape policy');
    }

    const hash = hashOfDocument(doc);
    const changed = diffPolicies(cur.policy, doc);
    if (body.dry_run === true) {
      const before = decisionWriters(cur.policy);
      const after = decisionWriters(doc);
      const lost = ['sync', 'owner'].some((writer) => before.includes(writer as WriterClass) && !after.includes(writer as WriterClass));
      const legs = lost && !after.includes('sync') && !after.includes('owner')
        ? after.includes('human') ? personAnswerStops(this.effectiveHumanKey(doc.human_key)) : personAnswerStops(null) : [];
      // Core cannot predict effects of gates it doesn't enforce. Name those gaps rather than
      // guessing which legs merge by their names or whether external checks would pass.
      return {
        changed, guarantees, trust_cleared: [], stops: { legs, tickets: [...new Set(legs.map(({ ticket_id }) => ticket_id))] },
        not_evaluated: ['outbox-delivery', 'leg-attestation-requirements', 'trusted-merge', 'repos.unlisted'],
      };
    }

    const version = cur.version + 1;
    this.exec('INSERT INTO repository_policies (repository_id, version, policy_json, hash, previous_hash, changed_by, approver, preset, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      repository, version, canonicalJson(doc), hash, cur.storedHash, actor.label, approver, preset, this.c.now());
    logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'policy-changed', repository, from: cur.version, to: version, changed }, null, null, repository);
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
      const role = this.serviceWriterConflict(fp);
      if (role) out.push(`service:${fp.slice(0, 16)}… is ${role}, and a service: writer holds no owner, runner or courier role (R-BTN-181)`);
    }
    return out;
  }

  serviceWriterConflict(fp: string): string | null {
    return this.rows('SELECT 1 FROM repository_owners WHERE fingerprint = ? AND removed_at IS NULL', fp).length ? 'an owner key'
      : this.rows('SELECT 1 FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', fp).length ? 'a runner key'
        : this.rows('SELECT 1 FROM couriers WHERE credential_id = ?', fp).length ? 'a courier key' : null;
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
    const guarantees = checkFloorGuarantees(body.guarantees);
    const remove_by = body.remove_by === undefined ? 'human' : body.remove_by === 'human' || body.remove_by === 'owner' ? body.remove_by : bad('remove_by', "must be 'human' or 'owner'");
    if (this.rows('SELECT 1 FROM policy_floors WHERE repository_id = ? AND name = ?', repository, name).length) {
      throw new BatonError('conflict', `${repository} already has a floor named ${name} (R-BTN-189)`);
    }
    // Refused when a named guarantee is not met now.
    const now = liveGuaranteesOf(cur.policy, { ...this.guaranteeFacts(repository), approvers: facts });
    for (const g of guarantees) {
      if (!now[g]) throw new BatonError('floor-violated', `${g} does not hold now (R-BTN-189)`, { guarantee: g });
    }
    this.exec('INSERT INTO policy_floors (repository_id, name, guarantees, remove_by, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)',
      repository, name, JSON.stringify(guarantees), remove_by, actor.label, this.c.now());
    logEvent(this.c.store, this.c.now(), 'admin', actor.label, { act: 'floor-added', repository, name, guarantees, remove_by }, null, null, repository);
    return { ok: true };
  }

  // ── floors against the live state (R-BTN-189) ─────────────────────────────────────────

  /** The guarantees broken under a repository's floors — the
   *  state Baton itself enforces, never by asking a runner. */
  brokenUnderFloors(repository: string): { floor: string; guarantee: string }[] {
    const cur = this.current(repository);
    if (!cur) return [];
    const floors = this.floors(repository);
    if (!floors.length && !cur.policy.floors?.length) return [];
    const facts = this.guaranteeFacts(repository);
    const guarantees = liveGuaranteesOf(cur.policy, facts);
    const out = (cur.policy.floors ?? []).filter((name) => !guarantees[name]).map((guarantee) => ({ floor: guarantee as string, guarantee: guarantee as string }));
    for (const floor of floors) {
      for (const g of floor.guarantees) {
        if (!guarantees[g as GuaranteeName]) out.push({ floor: floor.name, guarantee: g });
      }
    }
    return out;
  }

  /** A broken floor releases every claim that reaches its repository (R-BTN-189). */
  enforceFloors(): void {
    for (const r of this.flooredRepositories()) this.enforceArenaFloors(r.id);
  }

  enforceArenaFloors(repository: string): void {
    if (this.brokenUnderFloors(repository).length) this.c.releaseForFloor(repository);
  }
}

const retiredFloorNames = new Set(['no-runner-lands', 'trusted-domain-separate']);

export function isRetiredFloorGuarantee(name: unknown): boolean {
  return typeof name === 'string' && retiredFloorNames.has(name);
}

/** S-BTN-190: apply the owner's 2026-11-09 ruling without editing policy history. */
export function retireRunnerDistrust(store: Store, now: number): void {
  const closed = store.exec<{ repository_id: string; ref: string }>(`UPDATE policy_conditions SET closed_at = ?, outcome = 'closed'
    WHERE type = 'baton.unprotected' AND closed_at IS NULL RETURNING repository_id, ref`, now).toArray();
  for (const { repository_id, ref } of closed) {
    logEvent(store, now, 'admin', 'server', { act: 'condition-closed', type: 'baton.unprotected', ref, reason: 'protection-report-retired' }, null, null, repository_id);
  }
  for (const row of store.exec<PolicyVersionRow & { projected: string | null }>(`SELECT p.*, x.policy_json AS projected FROM repository_policies p
    LEFT JOIN policy_projections x ON x.repository_id = p.repository_id AND x.version = p.version
    WHERE p.version = (SELECT MAX(v.version) FROM repository_policies v WHERE v.repository_id = p.repository_id)`).toArray()) {
    const repository = row.repository_id;
    const before = JSON.parse(row.policy_json);
    const next = projectStoredPolicy(row.projected ? JSON.parse(row.projected) : before) as PolicyDocument;
    const removed = new Set<string>();
    const stripFloors = (names: string[], field: string): GuaranteeName[] => {
      const keep = names.filter((g) => {
        if (!isRetiredFloorGuarantee(g)) return true;
        removed.add(g);
        return false;
      });
      for (const g of keep) {
        if (!(GUARANTEE_NAMES as readonly string[]).includes(g)) bad(`${repository} ${field}`, `${g} has no successor`);
      }
      return keep as GuaranteeName[];
    };
    stripFloors(before.floors ?? [], 'policy.floors');
    next.floors = stripFloors(next.floors, 'policy.floors');
    const dropped: string[] = [];
    for (const group of ['refs', 'grants']) {
      for (const key of Object.keys(before[group] ?? {})) dropped.push(`${group}.${key}`);
    }
    for (const [group, field] of [['approvers', 'trust'], ['approvers', 'roles'], ['inputs', 'board'], ['outbox', 'git'], ['outbox', 'forge-check']]) {
      if (Object.hasOwn(before[group] ?? {}, field)) dropped.push(`${group}.${field}`);
    }
    if (Object.hasOwn(before.merge?.reviews ?? {}, 'distinct')) dropped.push('merge.reviews.distinct');
    const floors = store.exec<{ name: string; guarantees: string }>('SELECT name, guarantees FROM policy_floors WHERE repository_id = ?', repository).toArray();
    const floorChanges = floors.flatMap((floor) => {
      const names = JSON.parse(floor.guarantees) as string[];
      const keep = stripFloors(names, `floor ${floor.name}`);
      return keep.length === names.length ? [] : [{ name: floor.name, keep }];
    });
    for (const { name, keep } of floorChanges) {
      if (keep.length) store.exec('UPDATE policy_floors SET guarantees = ? WHERE repository_id = ? AND name = ?', JSON.stringify(keep), repository, name);
      else store.exec('DELETE FROM policy_floors WHERE repository_id = ? AND name = ?', repository, name);
    }
    const incompatible = next.merge.trusted && next.tickets.created === 'filed';
    const renamed = before.paths.control === 'trusted-runner';
    if (!dropped.length && !removed.size && !incompatible && !renamed) continue;
    if (removed.size) {
      const since = Number(store.exec<{ value: string }>("SELECT value FROM baton_settings WHERE key = 'session_writer_at'").toArray()[0]?.value ?? NaN);
      const arrival = next.attestations['std:arrival@1'];
      if (row.at < since && arrival?.includes('sync') && !arrival.includes('session')) arrival.push('session');
    }
    const effective = hashOfDocument(next);
    if (removed.size) {
      store.exec(`INSERT INTO repository_policies (repository_id, version, policy_json, hash, previous_hash, changed_by, approver, preset, at)
        VALUES (?, ?, ?, ?, ?, 'server', NULL, NULL, ?)`, repository, row.version + 1, canonicalJson(next), effective, row.hash, now);
    } else if (row.projected) {
      store.exec('UPDATE policy_projections SET policy_json = ?, effective_hash = ? WHERE repository_id = ? AND version = ?',
        canonicalJson(next), effective, repository, row.version);
    }
    logEvent(store, now, 'admin', 'server', {
      act: 'runner-distrust-retired', ruling: 'owner 2026-11-09', old_hash: row.hash, effective_hash: effective,
      dropped, removed_floors: [...removed], ...(renamed ? { renamed: 'paths.control: trusted-runner -> approval' } : {}),
      ...(incompatible ? { retained: 'merge.trusted with tickets.created: filed' } : {}),
      ...(before.inputs?.board && !before.inputs.board.includes('machine') ? { machine_board_posts_now_admitted: true } : {}),
      ...(dropped.includes('outbox.git') ? { git_delivery_uses_runner_class: true } : {}),
      review_independence: 'distinct runs, not keys or domains',
    }, null, null, repository);
  }
}
