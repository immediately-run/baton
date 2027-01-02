import type { WorkRequirement } from './attestationRequirements';
// graph.ts — a course file read as a graph (BATON_SPEC §2e R-BTN-63/-64/-70/-71): the edge a leg
// follows, the runs a ticket has made of a leg, whether one path extends another by edges, the
// legs from a station to an end, and the names a renaming file still resolves. Pure, and only
// ever given a file `validateCourse` accepted (courses.ts stores no other), so it trusts the
// shape. To core a station and a leg are names: nothing here reads what one means.

import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { declaredConditions, type ConditionDeclaration } from './conditionTypes';
import type { FactArrival } from './course';

/** One step of a ticket's path: the leg run and the station it reached (R-BTN-70). */
export interface Step {
  leg: string;
  reached: string;
}

interface ContractFields {
  version?: number;
  inputs?: Record<string, { from: string; accepts?: number[]; required?: boolean }>;
  outputs?: Record<string, { schema: string; required?: boolean }>;
}

export interface PersonOption { id: string; reached: string; grants?: string[] }
interface QuestionFrom { leg?: string; output: string; option?: string; scoped_option?: string }

export interface Leg {
  version: number;
  suspendOutput?: { name: string; schema: string };
  inputs: ContractFields['inputs'];
  outputs: ContractFields['outputs'];
  from: string[];
  to: string[];
  maxRuns: number | null;
  /** R-BTN-79: the queue depth above which the leg raises `queue-over`; null for unbounded. */
  maxQueue: number | null;
  maxConcurrency: number | null;
  maxPerHost?: number;
  /** R-BTN-106: the legs a key that ran any of them on the ticket may not take this one. */
  noChainFrom: string[];
  /** R-BTN-107: the isolation a runner must declare to take it, or null for any. */
  isolation: 'session' | null;
  /** R-BTN-120, R-BTN-121: the capabilities the leg requires of whoever takes it — rule 4's own
   *  input beside the ticket's clause (B-86); empty when it requires none. Read as
   *  `legCapabilities` reads them: the course's `capability_roles` named here are replaced by
   *  their capabilities and a vocabulary role by its four, so no role name is left (§12.5) —
   *  except `human-operator`, which is no role and stands literal (R-BTN-121). */
  requires: string[];
  /** R-BTN-116: a person's leg — no runner may take it (rule `person`); it arrives when a person
   *  answers it with a `std:decision@1`. */
  person: boolean;
  arrives?: FactArrival;
  reconciles?: Record<string, string | null>;
  reportedOutcomes?: string[];
  /** Outcomes used only to return to the departure station, for pressure accounting. */
  pressureReturns?: string[];
  /** R-BTN-116: who answers a person's leg; null on any other. */
  asks: string | null;
  answerSource?: 'person';
  options?: PersonOption[];
  questionFrom?: QuestionFrom[];
  needsPerson?: string;
  /** R-BTN-116: a person leg's expiry — unanswered this long, it reaches `reached`; null with none. */
  expires: { afterS: number; reached: string } | null;
  /** R-BTN-82/R-BTN-84: false when the leg has side effects outside git and its forge, so
   *  `baton leg replay` refuses it. True unless the course file marks `"replay_safe": false`. */
  replaySafe: boolean;
  /** R-BTN-167: how long one run may take (the spec's `deadline_s`), null with none. */
  maxDuration: number | null;
  /** R-BTN-160: the condition types the leg may raise, when it narrows them; null when it
   *  narrows nothing (every standard and declared type). */
  conditionTypes: string[] | null;
  /** R-BTN-195: the leg never asks for a person. */
  autonomous: boolean;
  /** R-BTN-183: the leg's agent receives review data, not a checkout. */
  readsOnly: boolean;
  approves?: string;
  attestations?: WorkRequirement[];
  /** R-BTN-107: the trust declaration passed to the executor, not a grant. */
  trusted: boolean;
  /** R-BTN-372: `"sessions": "allow"` — a person's session may claim the leg. */
  sessions: boolean;
  /** B-433: the blind passes a run makes in parallel inside its one session, then merged; null for one. */
  passes: { count: number; on: 'first-run' | 'every-run' } | null;
}

/** B-433: how many passes run `run` (1-based) of `leg` makes — its `count` on run 1, or on every
 *  run with `every-run`; else 1. */
export function passesOf(leg: Pick<Leg, 'passes'> | undefined, run: number | null | undefined): number {
  const p = leg?.passes;
  if (!p) return 1;
  return p.on === 'every-run' || (run ?? 1) <= 1 ? p.count : 1;
}

export interface Graph {
  start: string;
  startLeg: string;
  ends: Set<string>;
  shortWaits: string[];
  stations: Set<string>;
  thresholds: Map<string, { high: number; low: number }>;
  legs: Map<string, Leg>;
  /** An old leg or station name → the current one (`renamed_from`, R-BTN-64). */
  legRenames: Map<string, string>;
  stationRenames: Map<string, string>;
  /** R-BTN-109: what a leg arriving at each station must have produced, by output and schema. */
  entry: Map<string, { output: string; schema: string }[]>;
  /** R-BTN-160: the course's declared condition types, by type. */
  conditionTypes: Map<string, ConditionDeclaration>;
  /** Shortest runner route to an end, falling back to all outcomes (R-BTN-69). */
  toEnd: Map<string, number>;
  /** R-BTN-121 (B-329): the course's operator legs (`operatorLegsOf`); empty for a course with none. */
  operatorLegs: Set<string>;
}


const names = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? (v as string[]) : []);

/**
 * R-BTN-120, R-BTN-121: a leg's `requires.capabilities` as the capabilities rule 4 compares —
 * one normalization, used by `graphOf` and by the runner's own reading of the course file, so
 * every reader of a leg's needs sees the same list. Each name is replaced by the course's
 * `capability_roles` entry when it has one (a role expands once; roles do not nest), then by
 * the vocabulary's `capabilitiesOf` — a vocabulary role (`agent-venue`) becomes the capabilities
 * it carries. What is left is capabilities only, never a role name (§12.5). Names that are
 * neither are taken as themselves (a namespaced capability such as `vpn:corp`).
 *
 * `human-operator` is the one name that is never expanded (review round 6, finding 0): R-BTN-121
 * makes it a built-in bare capability "compared as a string", and the ticket side keeps it so —
 * `board.ts` sets `operator_only` for a clause naming it and rule 6 compares the literal. The
 * vocabulary happens to give it the agent venue's four, so expanding it here let any autonomous
 * `agent-venue` runner take a leg the course reserved for a person. It stands literal, and rule 4
 * and the candidate query check that literal the way rule 6 does.
 */
export function legCapabilities(requires: unknown, capabilityRoles: unknown): string[] {
  const listed = (requires as { capabilities?: unknown } | null | undefined)?.capabilities;
  if (!Array.isArray(listed)) return [];
  const roles = typeof capabilityRoles === 'object' && capabilityRoles !== null && !Array.isArray(capabilityRoles)
    ? (capabilityRoles as Record<string, unknown>) : {};
  const out = new Set<string>();
  for (const name of listed) {
    if (typeof name !== 'string') continue;
    const own = Object.hasOwn(roles, name) ? roles[name] : null;
    for (const c of name === 'human-operator' ? [name] : capabilitiesOf(Array.isArray(own) ? (own as string[]) : [name])) out.add(c);
  }
  return [...out];
}

/** The graph of a validated course file. */
export function graphOf(json: unknown): Graph {
  const f = json as {
    start: string; start_leg: string; end: string[]; short_waits?: string[];
    capability_roles?: Record<string, string[]>;
    stations: Record<string, { high_watermark?: number; low_watermark?: number; renamed_from?: string | string[]; entry?: { output: string; schema: string }[] }>;
    legs: Record<string, { from: string[]; to: string | string[]; max_runs?: number; max_queue?: number; renamed_from?: string | string[]; no_chain_from?: string[]; isolation?: 'session'; requires?: { capabilities?: string[]; attestations?: WorkRequirement[] };
      kind?: 'person'; options?: PersonOption[]; question_from?: QuestionFrom[]; asks?: string; answer_source?: 'person'; expires?: { after_s: number; reached: string }; replay_safe?: boolean; max_duration?: number; conditions?: string[]; autonomous?: boolean; reads_only?: boolean; approves?: true | string; passes?: { count: number; on: 'first-run' | 'every-run' };
      max_concurrency?: number; max_per_host?: number; pressure_returns?: string[]; trusted?: boolean; sessions?: string; arrives?: FactArrival; reconciles?: { to: Record<string, string | null> }; reported_outcomes?: string[]; suspend_output?: Leg['suspendOutput']; needs_person?: string } & ContractFields>;
  };
  const legs = new Map<string, Leg>();
  const legRenames = new Map<string, string>();
  const stationRenames = new Map<string, string>();
  for (const [id, l] of Object.entries(f.legs)) {
    legs.set(id, { from: [...new Set(l.from)], to: [...new Set(l.reconciles ? [...l.from, ...Object.keys(l.reconciles.to)] : names(l.to))], maxRuns: l.max_runs ?? null, maxQueue: l.max_queue ?? null,
      version: l.version ?? 0, inputs: l.inputs, outputs: l.outputs, maxConcurrency: l.max_concurrency ?? null,
      ...(l.max_per_host != null ? { maxPerHost: l.max_per_host } : {}),
      ...(l.suspend_output ? { suspendOutput: l.suspend_output } : {}),
      ...(l.arrives ? { arrives: l.arrives } : {}), ...(l.reconciles ? { reconciles: l.reconciles.to } : {}),
      ...(l.reported_outcomes ? { reportedOutcomes: l.reported_outcomes } : {}),
      ...(l.pressure_returns ? { pressureReturns: l.pressure_returns } : {}),
      noChainFrom: [...new Set(l.no_chain_from ?? [])], isolation: l.isolation ?? null, requires: legCapabilities(l.requires, f.capability_roles),
      person: l.kind === 'person', asks: l.kind === 'person' ? l.asks ?? null : null, expires: l.kind === 'person' && l.expires ? { afterS: l.expires.after_s, reached: l.expires.reached } : null,
      ...(l.options ? { options: l.options } : {}),
      ...(l.question_from ? { questionFrom: l.question_from } : {}),
      ...(l.needs_person ? { needsPerson: l.needs_person } : {}),
      ...(l.answer_source === 'person' ? { answerSource: 'person' as const } : {}),
      replaySafe: l.replay_safe !== false, maxDuration: l.max_duration ?? null,
      conditionTypes: Array.isArray(l.conditions) ? [...new Set(l.conditions)] : null, autonomous: l.autonomous === true, readsOnly: l.reads_only === true, trusted: l.trusted === true, sessions: l.sessions === 'allow',
      ...(l.approves ? { approves: l.approves === true ? names(l.to)[0] : l.approves } : {}),
      ...(l.requires?.attestations?.length ? { attestations: l.requires.attestations } : {}),
      passes: l.passes ? { count: l.passes.count, on: l.passes.on } : null });
    for (const old of names(l.renamed_from)) legRenames.set(old, id);
  }
  const entry = new Map<string, { output: string; schema: string }[]>();
  const thresholds: Graph['thresholds'] = new Map();
  for (const [id, s] of Object.entries(f.stations)) {
    if (s.high_watermark != null) thresholds.set(id, { high: s.high_watermark, low: s.low_watermark ?? s.high_watermark - 1 });
    for (const old of names(s.renamed_from)) stationRenames.set(old, id);
    if (s.entry?.length) entry.set(id, s.entry.map((r) => ({ output: r.output, schema: r.schema })));
  }
  const stations = new Set(Object.keys(f.stations));
  const ends = new Set(f.end);
  const toEnd = distancesToEnd(ends, legs, true);
  if (toEnd.size < stations.size) {
    for (const [station, distance] of distancesToEnd(ends, legs, false)) {
      if (!toEnd.has(station)) toEnd.set(station, distance);
    }
  }
  return { start: f.start, startLeg: f.start_leg, ends, shortWaits: f.short_waits ?? [], stations, thresholds, legs, legRenames, stationRenames, toEnd, entry, conditionTypes: declaredConditions(json), operatorLegs: new Set(operatorLegsOf(json)) };
}

/** Breadth-first from the ends, backwards along the outcomes counted by this pass. */
function distancesToEnd(ends: Set<string>, legs: Map<string, Leg>, runnerOnly: boolean): Map<string, number> {
  const incoming = new Map<string, Leg[]>();
  for (const leg of legs.values()) {
    // Reconciliation is claimed, but only records where outside work already took the ticket.
    if (runnerOnly && (leg.person || leg.arrives || leg.reconciles)) continue;
    for (const to of leg.to) {
      if (runnerOnly && leg.reportedOutcomes?.includes(to)) continue;
      const prior = incoming.get(to);
      if (prior) prior.push(leg);
      else incoming.set(to, [leg]);
    }
  }
  const toEnd = new Map<string, number>([...ends].map((e) => [e, 0]));
  const queue = [...ends];
  for (let i = 0; i < queue.length; i++) {
    const station = queue[i];
    const distance = toEnd.get(station)! + 1;
    for (const leg of incoming.get(station) ?? []) {
      for (const from of leg.from) {
        if (toEnd.has(from)) continue;
        toEnd.set(from, distance);
        queue.push(from);
      }
    }
  }
  return toEnd;
}

/**
 * R-BTN-120, R-BTN-121, §12.5: every leg's needs as `graphOf` reads them, by leg id — the view the
 * registry derives beside the course file it stores (`courses.ts` writes it to `leg_capabilities_json`)
 * so the candidate query (`claims.ts`, SQL that cannot expand a role) compares the same
 * capabilities rule 4 does. The course file itself is stored as posted: this is never the file.
 */
export function legNeedsOf(json: unknown): Record<string, string[]> {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return {};
  const f = json as { legs?: unknown; capability_roles?: unknown };
  if (typeof f.legs !== 'object' || f.legs === null || Array.isArray(f.legs)) return {};
  const out: Record<string, string[]> = {};
  for (const [id, l] of Object.entries(f.legs as Record<string, unknown>)) {
    out[id] = legCapabilities(typeof l === 'object' && l !== null ? (l as { requires?: unknown }).requires : undefined, f.capability_roles);
  }
  return out;
}

/**
 * R-BTN-121 (B-329): why a leg of a course file is no operator leg — a person works it in a
 * session claim, so it is a runner leg (no person's, fact or reconcile leg), not `autonomous`, not
 * `trusted`, with a run deadline (`max_duration`, R-BTN-167), `"sessions": "allow"` (R-BTN-372)
 * and, where it narrows its `conditions` (R-BTN-160), one admitting `interact` (R-BTN-195). Null
 * when it qualifies. The validator words its refusals from this, and `operatorLegsOf` derives the
 * default from it, so the two never disagree.
 */
export function operatorLegFault(json: unknown, leg: string): string | null {
  const legs = typeof json === 'object' && json !== null ? (json as { legs?: unknown }).legs : null;
  const l = typeof legs === 'object' && legs !== null && !Array.isArray(legs) && Object.hasOwn(legs, leg)
    ? (legs as Record<string, unknown>)[leg] : null;
  if (typeof l !== 'object' || l === null || Array.isArray(l)) return 'is not a leg of the course';
  const f = l as Record<string, unknown>;
  if (f.kind === 'person' || 'arrives' in f || 'reconciles' in f) return 'is not a runner leg';
  if (f.autonomous === true) return 'is autonomous, and a person works an operator leg';
  if (f.trusted === true) return 'is trusted';
  if (!('max_duration' in f)) return 'has no run deadline (max_duration, R-BTN-167)';
  if (f.sessions !== 'allow') return 'does not say "sessions": "allow" (R-BTN-372)';
  if (Array.isArray(f.conditions) && !f.conditions.includes('interact')) return 'narrows its conditions without interact (R-BTN-195)';
  return null;
}

/**
 * R-BTN-121 (B-329): a course file's operator legs — its `operator_legs` as named, else its start
 * leg when that leg qualifies (`operatorLegFault`), else none. `[]` is a course with none, where a
 * ticket's `human-operator` counts at every leg; the registry writes this view to
 * `operator_legs_json` beside the file, so the ready projection's SQL reads the same scope rule 4
 * does. A view, never the file.
 */
export function operatorLegsOf(json: unknown): string[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return [];
  const f = json as { operator_legs?: unknown; start_leg?: unknown };
  if (Array.isArray(f.operator_legs)) return [...new Set(f.operator_legs.filter((x): x is string => typeof x === 'string'))];
  return typeof f.start_leg === 'string' && operatorLegFault(json, f.start_leg) === null ? [f.start_leg] : [];
}

/** R-BTN-121 (B-329): whether a ticket's `human-operator` counts at rule 4 at `leg` — at every leg
 *  of a course with no operator legs (or none registered), else at its operator legs alone. */
export function humanOperatorCounts(g: Pick<Graph, 'operatorLegs'> | null | undefined, leg: string): boolean {
  return !g || g.operatorLegs.size === 0 || g.operatorLegs.has(leg);
}

/**
 * R-BTN-116: the legs of a course file that are a person's, by leg id — the view the registry
 * derives beside the course file (`courses.ts` writes it to `person_legs_json`) so the candidate
 * query's SQL, which cannot read a graph, offers none of them, as rule `person` refuses them at
 * a claim and an advance. Like `legNeedsOf`, a view, never the file.
 */
export function personLegsOf(json: unknown): string[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return [];
  const legs = (json as { legs?: unknown }).legs;
  if (typeof legs !== 'object' || legs === null || Array.isArray(legs)) return [];
  return Object.entries(legs as Record<string, unknown>)
    .filter(([, l]) => typeof l === 'object' && l !== null && !Array.isArray(l) && (l as { kind?: unknown }).kind === 'person')
    .map(([id]) => id);
}

/** One requirement of a station's `entry` (R-BTN-109), as the signature reads it. */
export interface EntryRequirement {
  output: string;
  schema: string;
}

/**
 * R-BTN-111 (B-52): a course's signature — its **input**, the `start` station's `entry`, and
 * its **output**, each `end` station's — the two contracts another course composes against.
 * `baton course test` prints it and the repository's stats carry it per course. A view of the
 * file like `legNeedsOf`, defensive over an unvalidated one: the kit prints it before the file
 * is judged, and the stats read it after. The conditions its legs may raise (R-BTN-160) are
 * `signatureConditions`' half of it (B-234).
 */
export function signatureOf(json: unknown): { input: EntryRequirement[]; output: { station: string; entry: EntryRequirement[] }[] } {
  const entryOf = (station: unknown): EntryRequirement[] =>
    Array.isArray((station as { entry?: unknown } | null)?.entry)
      ? ((station as { entry: unknown[] }).entry)
        .map((r) => (typeof r === 'object' && r !== null && !Array.isArray(r) ? (r as Record<string, unknown>) : {}))
        .filter((r) => typeof r.output === 'string' && typeof r.schema === 'string')
        .map((r) => ({ output: r.output as string, schema: r.schema as string }))
      : [];
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { input: [], output: [] };
  const f = json as { start?: unknown; end?: unknown; stations?: unknown };
  const stations = typeof f.stations === 'object' && f.stations !== null && !Array.isArray(f.stations) ? (f.stations as Record<string, unknown>) : {};
  const ends = Array.isArray(f.end) ? f.end.filter((s): s is string => typeof s === 'string') : [];
  return {
    input: typeof f.start === 'string' ? entryOf(stations[f.start]) : [],
    output: [...new Set(ends)].sort().map((station) => ({ station, entry: entryOf(stations[station]) })),
  };
}

/**
 * §5.6, §12.5, R-BTN-121: every leg's `requires.capabilities` replaced by its expansion, by leg
 * id, with `capability_roles` left out — the course file as a reader compares it once no role name
 * is in it. A view of the file, never the file the registry stores (review round 6, finding 2: the
 * `courses` row holds the file as posted, §12's table); `legNeedsOf` is what the candidate query
 * reads, and this keeps the same shape for a reader that wants one file.
 */
export function expandedCourse(json: unknown): unknown {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return json;
  const f = json as { legs?: unknown; capability_roles?: unknown };
  if (typeof f.legs !== 'object' || f.legs === null || Array.isArray(f.legs)) return json;
  const out = { ...(json as Record<string, unknown>) };
  delete out.capability_roles;
  const legs: Record<string, unknown> = {};
  for (const [id, l] of Object.entries(f.legs as Record<string, unknown>)) {
    if (typeof l !== 'object' || l === null || Array.isArray(l) || !('requires' in l)) { legs[id] = l; continue; }
    const req = (l as { requires?: unknown }).requires;
    const kept = typeof req === 'object' && req !== null && !Array.isArray(req) ? { ...(req as Record<string, unknown>) } : req;
    if (typeof kept === 'object' && kept !== null && !Array.isArray(kept)) {
      (kept as Record<string, unknown>).capabilities = legCapabilities(req, f.capability_roles);
    }
    legs[id] = { ...(l as Record<string, unknown>), requires: kept };
  }
  out.legs = legs;
  return out;
}

/** A leg's current name: itself, or the leg whose `renamed_from` names it; null when neither. */
export function resolveLeg(g: Graph, name: string): string | null {
  return g.legs.has(name) ? name : g.legRenames.get(name) ?? null;
}

/** A station's current name, as `resolveLeg`. */
export function resolveStation(g: Graph, name: string): string | null {
  return g.stations.has(name) ? name : g.stationRenames.get(name) ?? null;
}

/** A path under current names; a step naming a leg or station the file no longer has keeps its
 *  name, so it matches nothing and extends nothing. */
export function resolvePath(g: Graph, path: Step[]): Step[] {
  return path.map((s) => ({ leg: resolveLeg(g, s.leg) ?? s.leg, reached: resolveStation(g, s.reached) ?? s.reached }));
}

/** Whether `leg` leaves `station` (an edge of the file, R-BTN-63). */
export function leaves(g: Graph, leg: string, station: string): boolean {
  return g.legs.get(leg)?.from.includes(station) ?? false;
}

/** Whether `step` follows from `station`: its leg leaves it and it reached one of its outcomes. */
function follows(g: Graph, station: string, step: Step): boolean {
  const l = g.legs.get(step.leg);
  return !!l && l.from.includes(station) && l.to.includes(step.reached);
}

const sameStep = (a: Step, b: Step) => a.leg === b.leg && a.reached === b.reached;

/**
 * R-BTN-71 and §2e's off-graph rule: whether `path` begins with `base` and continues, if at all,
 * by edges of the file in order from `base`'s last station (`from` when `base` is empty). Both
 * are read under current names. Equal paths extend.
 */
export function extendsPath(g: Graph, base: Step[], path: Step[], from: string): boolean {
  const b = resolvePath(g, base);
  const p = resolvePath(g, path);
  if (p.length < b.length || !b.every((s, i) => sameStep(s, p[i]))) return false;
  let at = b.length ? b[b.length - 1].reached : resolveStation(g, from) ?? from;
  for (const step of p.slice(b.length)) {
    if (!follows(g, at, step)) return false;
    at = step.reached;
  }
  return true;
}

/** Whether a whole path, from the course's start, follows the file's edges. */
export function onGraph(g: Graph, path: Step[]): boolean {
  return extendsPath(g, [], path, g.start);
}

/** How often `leg` was run in `legs` (names, any of them old), counted under current names
 *  (R-BTN-63, R-BTN-64). */
export function runsOf(g: Graph, leg: string, legs: string[]): number {
  return legs.filter((l) => (resolveLeg(g, l) ?? l) === leg).length;
}
