import { validRequirement } from './attestationRequirements';
// course.ts — the course file's schema and graph rules (BATON_SPEC §2e R-BTN-69; contracts
// R-BTN-82, R-BTN-84; bounds R-BTN-79, R-BTN-90; renames R-BTN-64; labels §10.4). Pure, importing
// only the pure text.ts, so the course test kit (R3-1248) runs the very function Baton runs on
// every registry post. The work is bounded by the file's caps whatever it holds: lists are
// deduplicated and capped, and the graph pass runs only on a file within them.
//
// To core a course is names and edges: stations, and legs from stations to stations. What a
// station or a leg means is the course's own; this only checks that every ticket can finish
// and no loop is unbounded.

export type CourseRule =
  | 'shape' | 'unknown-key' | 'id' | 'unknown-station' | 'start-leg' | 'unreachable' | 'no-end' | 'terminal'
  | 'unbounded-cycle' | 'input' | 'bound' | 'renamed-from' | 'required-bar' | 'no-chain-from' | 'entry' | 'schema' | 'role-in-roles' | 'starts-from'
  | 'policy' // §12.8 (B-145, R-BTN-181): the repository policy the snapshot is judged against
  | 'conditions' | 'autonomous' // R-BTN-160 (B-234): declared condition types, and a leg's `autonomous`
  | 'spawns' // R-BTN-111 (B-52): a leg's declaration of the children it files
  | 'operator-legs'; // R-BTN-121 (B-329): the legs a person works

export interface CourseViolation {
  rule: CourseRule;
  /** Where in the file, as a dotted path (`legs.review.max_runs`); `` for the whole file. */
  path: string;
  message: string;
}

import { isFreeText } from './text';
import { OUTPUTS_MAX } from './contractPointers';
import { parseCapabilityTypes, type ParsedCapabilityTypes } from './capabilityTypes';
import { parseSchemaId } from '../shared/schema.mjs';
import { requirementKeys, requirementOf } from './ticketRequirement';
import { ROLES } from '../shared/vocabulary.mjs';
import { CONDITION_TYPE, CONDITION_TYPE_MAX, RESTART_ID, RESTARTS_MAX, barredFromAutonomous, declaredConditions, dispositionOf, type ConditionDeclaration, type Disposition } from './conditionTypes';
import { DECISION_ID, TICKET_DEPENDENCY_SCHEMA } from './decisionTypes';
import { operatorLegFault } from './graph';

/** R-BTN-121, R-BTN-157: the names a vocabulary expansion already means — a vocabulary role, the
 *  built-in literal `human-operator`, and `none`, which every runner holds. Review round 7,
 *  finding 3: a role key named one of these would quietly redefine it for legs only (a leg naming
 *  `create-pr` would ask for the role's list, while a ticket clause naming it kept its meaning). */
const VOCABULARY = new Set([...Object.keys(ROLES), ...Object.values(ROLES).flat(), 'human-operator', 'none']);

/** A station, leg or course id (R-BTN-69, R-BTN-48). */
export const COURSE_ID = /^[a-z][a-z0-9-]{0,39}$/;
const ID = COURSE_ID;
/** An input's or output's name: no `.`, which `from: "<leg>.<output>"` separates on. */
export const CONTRACT_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const NAME = CONTRACT_NAME;
/** A `short_waits` label is a `waiting_on` label, compared as a string (R-BTN-69, §6). */
const WAIT_LABEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// The validator's work bound (spec-silent, recorded on R3-1231): the graph pass touches at
// most COURSE_LEGS_MAX × COURSE_STATIONS_MAX² edge pairs and keeps at most
// COURSE_STATIONS_MAX² of them, so a registry post cannot spend a Durable Object's 128 MB or
// its CPU on a hostile file. COURSE_LIST_MAX bounds general-purpose declaration lists.
const COURSE_STATIONS_MAX = 100;
const COURSE_LEGS_MAX = 200;
/** A type's `values` pattern (R-BTN-121): printable ASCII, bounded — the full engine check is
 * B-10's acceptance of a leg's names; this one only bounds what is stored and printed. */
const COURSE_LIST_MAX = 64;
/** Shared by station entries and the descriptors that supply a start entry (R-BTN-111). */
export const STATION_ENTRY_MAX = 64;

/** The most violations a result holds: enough to fix a file from, small enough for a Needs
 *  you entry (spec-silent, recorded on R3-1231). The list is kept to this while it fills, so a
 *  hostile file's thousand faults cost no more memory than a hundred. */
const COURSE_VIOLATIONS_MAX = 100;
const TOP_KEYS = new Set(['start', 'start_leg', 'end', 'short_waits', 'stations', 'legs', 'capability_roles', 'capability_types', 'starts_from', 'test_script',
  'conditions', 'operator_legs']);
/** R-BTN-131 (B-98): the one way a course is entered that is not a hand-filed ticket —
 *  `starts_from: request`, which `baton request` reads before it files the ticket that starts the
 *  course. A closed set: anything else is a file Baton would record and never act on. */
const STARTS_FROM = new Set(['request']);
const STATION_KEYS = new Set(['label', 'renamed_from', 'entry', 'high_watermark', 'low_watermark']);
const ENTRY_KEYS = new Set(['output', 'schema']);
const LEG_KEYS = new Set(['from', 'to', 'label', 'max_runs', 'max_duration', 'max_queue', 'max_concurrency', 'max_per_host', 'pressure_returns', 'version', 'inputs', 'outputs', 'replay_safe', 'renamed_from',
  'no_chain_from', 'isolation', 'requires', 'kind', 'asks', 'answer_source', 'expires', 'conditions', 'autonomous', 'spawns', 'reads_only', 'approves', 'trusted', 'arrives', 'reconciles', 'passes', 'suspend_output', 'options', 'question_from', 'needs_person', 'drawn_as', 'sessions', 'reported_outcomes']);
export const FACT_KINDS = ['pr-opened', 'pr-verdict', 'pr-pushed', 'pr-merged'] as const;
export type Verdict = 'approve' | 'changes';
export interface FactArrival {
  fact: typeof FACT_KINDS[number];
  verdict?: Verdict;
  next?: string | Partial<Record<Verdict, string>>;
}
/** R-BTN-116: the one kind a leg may be today — `person`, a leg a person answers by a
 *  `std:decision@1`. A `call` leg (R-BTN-165) is not built, so a file carrying one is refused
 *  rather than kept unread. */
const LEG_KINDS = new Set(['person']);
/** R-BTN-116: who answers a person's leg — a label, the same shape a decision's `asks` takes
 *  (§7.1). Kept beside the course file's own patterns: `course.ts` is pure and imports no core. */
const ASKS_LABEL = /^[a-z][a-z0-9-]{0,31}$/;
/** R-BTN-116: what a person leg's `expires` holds — how long unanswered (60 s–30 d) and the
 *  outcome it reaches when it expires. */
const EXPIRES_KEYS = new Set(['after_s', 'reached']);
/** 30 days in seconds: `expires.after_s`'s upper bound. */
const EXPIRES_AFTER_MAX = 30 * 86_400;
/** R-BTN-120: the prerequisite kinds a course leg declares. */
const REQUIRES_KEYS = new Set(['capabilities', 'tickets', 'attestations']);
export const RESOURCE_NAME = /^[a-z][a-z0-9:._/-]{0,79}$/;
/** A capability name: a vocabulary name (`create-pr`) or a namespaced one (`vpn:corp`). */
const CAPABILITY = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const INPUT_KEYS = new Set(['from', 'accepts', 'required']);
const OUTPUT_KEYS = new Set(['schema', 'required']);
/** R-BTN-111 (B-52): what a leg's `spawns` holds — the courses of the children it files (one
 *  id, a list, or `"*"` for any course the repository lists other than its own), what it
 *  `provides` for their start entries, and their `lifetime` (R-BTN-168: `parent` or `station` —
 *  accepted and validated here; acting on it, supersession, is B-65's). */
const SPAWNS_KEYS = new Set(['course', 'provides', 'lifetime']);
const SPAWNS_LIFETIMES = new Set(['parent', 'station']);

/** R-BTN-160 (B-234): what a course's declaration of one condition type holds. Only
 * `disposition` is required; a restart id matches §12.3's decision-id pattern. */
const CONDITION_KEYS = new Set(['disposition', 'restarts', 'default', 'wait_s', 'retryable', 'description']);
const DISPOSITIONS = new Set(['interrupt', 'suspend', 'notify']);
/** Retiring (B-564): a declared wait is never more than 900 s. */
const WAIT_S_MAX = 900;
/** A declaration's restarts: ids with one-line descriptions — a question's options. */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const own = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Every way `json` fails to be a course file, sorted by path then rule (at most 100); empty
 * when it is one. A file passes only if every station is reachable from `start` through any
 * outcome, an end is reachable from every station, no leg leaves an end (an end is terminal:
 * a ticket at one is done), every `from` and `to` names a station,
 * every cycle contains a leg with `max_runs`, `start_leg` leaves `start`, and every
 * `inputs.from` names a leg and one of its outputs.
 */
export function validateCourse(json: unknown, arena?: ParsedCapabilityTypes): CourseViolation[] {
  const out: CourseViolation[] = [];
  const add = (rule: CourseRule, path: string, message: string) => {
    out.push({ rule, path, message });
    // Sort and cut while filling: the result equals sorting everything and taking the first
    // COURSE_VIOLATIONS_MAX, at a bounded size.
    if (out.length >= 10 * COURSE_VIOLATIONS_MAX) out.splice(0, out.length, ...finish(out));
  };

  if (!isObject(json)) {
    add('shape', '', 'a course file is a JSON object');
    return out;
  }
  for (const k of Object.keys(json)) if (!TOP_KEYS.has(k)) add('unknown-key', k, `unknown key "${k}"`);
  const local = 'capability_types' in json ? parseCapabilityTypes(json.capability_types) : undefined;
  if (local) {
    out.push(...local.violations);
    if (arena) for (const [type, def] of Object.entries(local.definitions)) {
      if (JSON.stringify(def) !== JSON.stringify(arena.definitions[type])) {
        add('shape', `capability_types.${type}`, `"${type}" differs from the arena declaration (R-BTN-121)`);
      }
    }
  }
  const typePatterns = (arena ?? local)?.valueMatches;
  // R-BTN-120, R-BTN-121: a course's capability roles — named capability lists a leg's
  // `requires.capabilities` may name; `graphOf` expands them (`legCapabilities`), so rule 4, the
  // candidate query and the runner's never-eligible line all compare capabilities.
  if ('capability_roles' in json) {
    const roles = json.capability_roles;
    if (!isObject(roles)) add('shape', 'capability_roles', 'capability_roles is an object of role names');
    else if (Object.keys(roles).length > COURSE_LIST_MAX) add('shape', 'capability_roles', `at most ${COURSE_LIST_MAX} capability roles`);
    else for (const [role, caps] of Object.entries(roles)) {
      // R-BTN-121: a role expands once — roles do not nest. A role naming one holds the file. So
      // does one named a name the vocabulary already means (review round 7, finding 3): a bare
      // capability, `human-operator` or `none`, all of which a leg and a ticket clause read alike.
      if (VOCABULARY.has(role)) {
        add('role-in-roles', `capability_roles.${role}`, `a capability role may not be named "${role}": it is a vocabulary name, and a role redefining it would change what a leg asking for it requires (R-BTN-121, R-BTN-157)`);
        continue;
      }
      if (Array.isArray(caps)) {
        for (const [i, c] of caps.entries()) {
          // R-BTN-121, R-BTN-157: a role names capabilities, never another role of this file either —
          // an unexpanded name here reaches rule 4 as a literal capability no grant holds (review
          // round 6, finding 1).
          if (typeof c === 'string' && (Object.hasOwn(ROLES, c) || c === 'human-operator' || Object.hasOwn(roles, c))) {
            add('role-in-roles', `capability_roles.${role}.${i}`, `"${c}" is a ${c === 'human-operator' || Object.hasOwn(ROLES, c) ? 'vocabulary role' : 'capability role of this file'}: a role expands to capabilities, and roles do not nest (R-BTN-121, R-BTN-157)`);
          }
        }
      }
      capabilityList(caps, `capability_roles.${role}`, role);
    }
  }

  // R-BTN-160 (B-234): the course's declared condition types — `{<type>: {disposition, …}}`,
  // only `disposition` required. `baton` and `baton.*` are core's alone: the validator refuses
  // a course declaring them. What a declaration means for a raise (bindings, waits, restarts)
  // is not built here; the table is what the raise check and the signature read.
  const declared = isObject(json.conditions) && Object.keys(json.conditions).length <= COURSE_LIST_MAX ? declaredConditions(json) : new Map();
  if ('conditions' in json) {
    const conditions = json.conditions;
    if (!isObject(conditions)) add('shape', 'conditions', 'conditions is an object of declared condition types (R-BTN-160)');
    else if (Object.keys(conditions).length > COURSE_LIST_MAX) add('shape', 'conditions', `at most ${COURSE_LIST_MAX} declared condition types`);
    else for (const [type, def] of Object.entries(conditions)) {
      const at = `conditions.${type}`;
      if (!CONDITION_TYPE.test(type) || type.length > CONDITION_TYPE_MAX) {
        add('id', at, `type "${type}" must be a dotted ^[a-z][a-z0-9-]* name of at most ${CONDITION_TYPE_MAX} characters (R-BTN-160)`);
        continue;
      }
      if (type === 'baton' || type.startsWith('baton.')) {
        add('conditions', at, 'baton and baton.* are core\'s alone: a course declares none of them (R-BTN-160)');
        continue;
      }
      if (!isObject(def)) { add('shape', at, 'a declaration is {disposition, restarts?, default?, wait_s?, retryable?, description?} (R-BTN-160)'); continue; }
      for (const k of Object.keys(def)) if (!CONDITION_KEYS.has(k)) add('unknown-key', `${at}.${k}`, `unknown key "${k}"`);
      if (own(def, 'disposition') ? typeof def.disposition !== 'string' || !DISPOSITIONS.has(def.disposition) : !declared.has(type)) {
        add('shape', `${at}.disposition`, `disposition is required: one of ${[...DISPOSITIONS].join(', ')} (R-BTN-160)`);
        continue;
      }
      if ('restarts' in def) {
        const restarts = def.restarts;
        if (!isObject(restarts) || Object.keys(restarts).length === 0 || Object.keys(restarts).length > RESTARTS_MAX) {
          add('shape', `${at}.restarts`, `restarts is 1–${RESTARTS_MAX} ids with one-line descriptions (R-BTN-160)`);
        } else for (const [id, text] of Object.entries(restarts)) {
          if (!RESTART_ID.test(id) || id.startsWith('baton.')) add('id', `${at}.restarts.${id}`, `restart id "${id}" matches ^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$ and never starts baton. (§12.3)`);
          if (!isFreeText(text)) add('bound', `${at}.restarts.${id}`, 'a restart description is §10.4 free text');
        }
      }
      if ('default' in def && (typeof def.default !== 'string' || !RESTART_ID.test(def.default) || !isObject(def.restarts) || !own(def.restarts, def.default))) {
        add('shape', `${at}.default`, 'default names one of the declaration\'s restarts (R-BTN-160)');
      }
      if ('wait_s' in def && !(isInt(def.wait_s) && def.wait_s >= 0 && def.wait_s <= WAIT_S_MAX)) {
        add('bound', `${at}.wait_s`, `wait_s is an integer from 0 to ${WAIT_S_MAX} seconds (retiring, B-564)`);
      }
      if ('retryable' in def && typeof def.retryable !== 'boolean') add('bound', `${at}.retryable`, 'retryable is true or false (R-BTN-122)');
      if ('description' in def && !isFreeText(def.description)) add('bound', `${at}.description`, 'a description is §10.4 free text');
    }
  }

  // Stations.
  const stations = isObject(json.stations) ? json.stations : null;
  if (!stations) add('shape', 'stations', 'stations must be an object of station ids');
  const stationIds = stations ? Object.keys(stations) : [];
  if (stationIds.length === 0 && stations) add('shape', 'stations', 'a course has at least one station');
  if (stationIds.length > COURSE_STATIONS_MAX) add('shape', 'stations', `at most ${COURSE_STATIONS_MAX} stations`);
  const isStation = new Set(stationIds);
  for (const id of stationIds) {
    const at = `stations.${id}`;
    if (!ID.test(id)) add('id', at, `station id "${id}" must match ${ID.source}`);
    const s = stations![id];
    if (!isObject(s)) {
      add('shape', at, 'a station is an object');
      continue;
    }
    for (const k of Object.keys(s)) if (!STATION_KEYS.has(k)) add('unknown-key', `${at}.${k}`, `unknown key "${k}"`);
    if ('high_watermark' in s || 'low_watermark' in s) {
      const high = s.high_watermark;
      if (!isInt(high) || high < 1 || high > 10_000 || (Array.isArray(json.end) && json.end.includes(id))) {
        add('bound', `${at}.high_watermark`, 'expected 1 to 10000 on a non-end station');
      } else if ('low_watermark' in s && (!isInt(s.low_watermark) || s.low_watermark < 0 || s.low_watermark >= high)) {
        add('bound', `${at}.low_watermark`, 'expected an integer from zero to high_watermark minus one');
      }
    }
    // R-BTN-109: what any leg arriving here must have produced, by output name and schema id.
    if ('entry' in s) {
      if (!Array.isArray(s.entry) || s.entry.length > STATION_ENTRY_MAX) add('entry', `${at}.entry`, `entry is a list of at most ${STATION_ENTRY_MAX} requirements`);
      else {
        const names = new Set<string>();
        for (const [i, r] of (s.entry as unknown[]).entries()) {
          const rp = `${at}.entry.${i}`;
          if (!isObject(r)) { add('entry', rp, 'a requirement is {output, schema}'); continue; }
          for (const k of Object.keys(r)) if (!ENTRY_KEYS.has(k)) add('unknown-key', `${rp}.${k}`, `unknown key "${k}"`);
          if (typeof r.output !== 'string' || !NAME.test(r.output)) add('entry', `${rp}.output`, `output must match ${NAME.source}`);
          else if (names.has(r.output)) add('entry', `${rp}.output`, `the output ${r.output} is required twice`);
          else names.add(r.output);
          if (!parseSchemaId(r.schema)) add('entry', `${rp}.schema`, 'schema names a schema as <id>@<version>');
        }
      }
    }
    if ('label' in s && !isFreeText(s.label)) add('bound', `${at}.label`, 'a label is §10.4 free text: 1–500 characters, no control characters, none of < > { }');
  }

  // Legs.
  const legs = isObject(json.legs) ? json.legs : null;
  if (!legs) add('shape', 'legs', 'legs must be an object of leg ids');
  const legIds = legs ? Object.keys(legs) : [];
  if (legIds.length > COURSE_LEGS_MAX) add('shape', 'legs', `at most ${COURSE_LEGS_MAX} legs`);
  const isLeg = new Set(legIds);
  /** Each leg's edges as the graph rules read them: from-stations, to-stations, bounded. */
  const edges = new Map<string, { from: string[]; to: string[]; bounded: boolean }>();
  const special = new Set<string>();
  const reconcilerByStation = new Map<string, string>();
  const continuations: { station: string; leg: unknown; path: string; nullable?: boolean }[] = [];
  for (const id of legIds) {
    const at = `legs.${id}`;
    if (!ID.test(id)) add('id', at, `leg id "${id}" must match ${ID.source}`);
    const l = legs![id];
    if (!isObject(l)) {
      add('shape', at, 'a leg is an object');
      continue;
    }
    for (const k of Object.keys(l)) if (!LEG_KEYS.has(k)) add('unknown-key', `${at}.${k}`, `unknown key "${k}"`);

    const from = stationList(l.from, `${at}.from`, false);
    let to: string[];
    if ('reconciles' in l) {
      special.add(id);
      const r = l.reconciles;
      const path = `${at}.reconciles`;
      to = [...from];
      if ('to' in l || 'arrives' in l || 'kind' in l || !('max_runs' in l)) {
        add('shape', path, 'a reconcile leg has max_runs and no to, arrives or kind');
      }
      for (const station of from) {
        const prior = reconcilerByStation.get(station);
        if (prior) add('shape', path, `${prior} already reconciles ${station}`);
        reconcilerByStation.set(station, id);
      }
      if (!isObject(r) || Object.keys(r).length !== 1 || !isObject(r.to)) {
        add('shape', path, 'reconciles is {to: {station: next leg or null}}');
      } else {
        for (const [station, leg] of Object.entries(r.to)) {
          if (!isStation.has(station)) add('unknown-station', `${path}.to.${station}`, `"${station}" is not a station`);
          else {
            if (!to.includes(station)) to.push(station);
            continuations.push({ station, leg, path: `${path}.to.${station}`, nullable: true });
          }
        }
      }
    } else {
      to = typeof l.to === 'string' ? stationList([l.to], `${at}.to`, true) : stationList(l.to, `${at}.to`, false);
    }
    if ('pressure_returns' in l) {
      const path = `${at}.pressure_returns`;
      if ('arrives' in l || 'reconciles' in l || 'kind' in l) add('shape', path, 'only an ordinary runner leg can declare pressure returns');
      for (const station of stationList(l.pressure_returns, path, false, 'expected a nonempty list of self-loop stations')) {
        if (!from.includes(station) || !to.includes(station)) add('shape', path, `"${station}" must be both a source and an outcome`);
      }
    }
    if ('reported_outcomes' in l) {
      const path = `${at}.reported_outcomes`;
      if ('arrives' in l || 'reconciles' in l || 'kind' in l) add('shape', path, 'only an ordinary runner leg can declare reported outcomes');
      for (const station of stationList(l.reported_outcomes, path, false, `must be a list of 1–${COURSE_STATIONS_MAX} station ids`)) {
        if (!to.includes(station)) add('shape', path, `"${station}" is not one of the leg's outcomes`);
      }
    }
    if ('arrives' in l) {
      special.add(id);
      const a = l.arrives;
      const path = `${at}.arrives`;
      if ('kind' in l || to.length !== 1) add('shape', path, 'a fact leg has exactly one outcome and no kind');
      if (!isObject(a) || !FACT_KINDS.some((fact) => fact === a.fact)) add('shape', path, 'arrives names a standard forge fact');
      else {
        for (const key of Object.keys(a)) if (!['fact', 'verdict', 'next'].includes(key)) add('unknown-key', `${path}.${key}`, `unknown key "${key}"`);
        if ('verdict' in a && (a.fact !== 'pr-verdict' || (a.verdict !== 'approve' && a.verdict !== 'changes'))) {
          add('shape', `${path}.verdict`, 'verdict narrows a pr-verdict to approve or changes');
        }
        if ('next' in a && to.length === 1) {
          if (a.fact === 'pr-verdict' && isObject(a.next)) {
            const options = Object.entries(a.next);
            if (!options.length) add('shape', `${path}.next`, 'name at least one verdict continuation');
            for (const [verdict, leg] of options) {
              if (verdict !== 'approve' && verdict !== 'changes') add('unknown-key', `${path}.next.${verdict}`, 'expected approve or changes');
              else continuations.push({ station: to[0], leg, path: `${path}.next.${verdict}` });
            }
          } else continuations.push({ station: to[0], leg: a.next, path: `${path}.next` });
        }
      }
    }
    edges.set(id, { from, to, bounded: 'max_runs' in l || (l.kind === 'person' && l.answer_source === 'person' && !('expires' in l)) });

    if ('max_runs' in l && !(isInt(l.max_runs) && l.max_runs >= 1)) add('bound', `${at}.max_runs`, 'max_runs is an integer of at least 1');
    if ('max_duration' in l && !(isInt(l.max_duration) && l.max_duration >= 60 && l.max_duration <= 604_800)) add('bound', `${at}.max_duration`, 'max_duration is an integer from 60 to 604800 seconds');
    if ('max_queue' in l && !(isInt(l.max_queue) && l.max_queue >= 1 && l.max_queue <= 10_000)) add('bound', `${at}.max_queue`, 'max_queue is an integer from 1 to 10000');
    if ('max_concurrency' in l && (!isInt(l.max_concurrency) || l.max_concurrency < 1 || l.max_concurrency > 10_000 || l.kind === 'person' || 'arrives' in l)) {
      add('bound', `${at}.max_concurrency`, 'expected 1 to 10000 on a leg run under a claim');
    }
    if ('max_per_host' in l && (!isInt(l.max_per_host) || l.max_per_host < 1
      || !isInt(l.max_concurrency) || l.max_per_host > l.max_concurrency)) {
      add('bound', `${at}.max_per_host`, 'expected a positive integer no greater than the required max_concurrency');
    }
    if ('version' in l && !(isInt(l.version) && l.version >= 0)) add('bound', `${at}.version`, 'a contract version is an integer of at least 0');
    if ('replay_safe' in l && typeof l.replay_safe !== 'boolean') add('bound', `${at}.replay_safe`, 'replay_safe is true or false');
    // R-BTN-106: the legs a key that ran any of them on the ticket may not take this one.
    if ('no_chain_from' in l) {
      const named = l.no_chain_from;
      if (!Array.isArray(named) || named.length > COURSE_LIST_MAX) add('no-chain-from', `${at}.no_chain_from`, `no_chain_from is a list of at most ${COURSE_LIST_MAX} leg ids`);
      else for (const [i, n] of named.entries()) if (typeof n !== 'string' || !isLeg.has(n)) add('no-chain-from', `${at}.no_chain_from.${i}`, 'no_chain_from names a leg of this course');
    }
    // R-BTN-107: `session` is the one floor a leg may require.
    if ('isolation' in l && l.isolation !== 'session') add('bound', `${at}.isolation`, 'isolation, when given, is "session"');
    // R-BTN-120: a leg's prerequisites — the capabilities rule 4 must find among the runner's
    // declaration (B-86), as names or as the course's capability roles.
    if ('requires' in l) {
      const r = l.requires;
      if (!isObject(r)) add('shape', `${at}.requires`, 'requires is an object of prerequisites');
      else {
        for (const k of Object.keys(r)) if (!REQUIRES_KEYS.has(k)) add('unknown-key', `${at}.requires.${k}`, `unknown key "${k}"`);
        if ('attestations' in r && (!Array.isArray(r.attestations) || r.attestations.length > COURSE_LIST_MAX || !r.attestations.every((entry) => validRequirement(entry, l.trusted === true)))) {
          add('shape', `${at}.requires.attestations`, 'must be bounded work requirements; trusted legs may not use advice or missing: allow (R-BTN-181)');
        }
        if ('capabilities' in r) capabilityList(r.capabilities, `${at}.requires.capabilities`, 'a leg');
        if ('tickets' in r) {
          if (!Array.isArray(r.tickets) || r.tickets.length > COURSE_LIST_MAX) add('shape', `${at}.requires.tickets`, 'must be a bounded list of ticket prerequisites');
          else for (const [i, entry] of r.tickets.entries()) {
            const path = `${at}.requires.tickets.${i}`;
            if (!isObject(entry) || (entry.select !== 'parent' && entry.select !== 'posted')) {
              add('shape', path, 'select must be parent or posted');
              continue;
            }
            for (const key of Object.keys(entry)) if (!['select', 'course', 'skip_withdrawn', 'allow_empty', ...requirementKeys].includes(key)) add('unknown-key', `${path}.${key}`, `unknown key "${key}"`);
            if ('course' in entry && (entry.select !== 'parent' || typeof entry.course !== 'string' || !ID.test(entry.course))) add('shape', `${path}.course`, 'only a parent may name a course id');
            for (const key of ['skip_withdrawn', 'allow_empty']) if (key in entry && typeof entry[key] !== 'boolean') add('shape', `${path}.${key}`, 'must be a boolean');
            const predicate = requirementOf(entry, ID);
            if (!predicate) add('shape', path, 'must name exactly one of at, reached, done, withdrawn, closed');
            else if (entry.select === 'parent' && !entry.course) {
              if ('at' in predicate) stationList(predicate.at, `${path}.at`, false);
              if ('reached' in predicate) stationList(predicate.reached, `${path}.reached`, false);
            }
          }
        }
      }
    }
    // R-BTN-111 (B-52): a leg that files children declares their courses — one id, a list, or
    // "*" for any course the repository lists other than its own — and what it provides for
    // their start entries; `lifetime` (R-BTN-168) names how long the children outlive the leg.
    // This is the file's own shape alone: whether `provides` meets each named course's input is
    // the kit's to check, over the repository's other course files.
    if ('spawns' in l) {
      const sp = l.spawns;
      const at2 = `${at}.spawns`;
      if (!isObject(sp)) add('spawns', at2, 'spawns is {course, provides, lifetime?} (R-BTN-111)');
      else {
        for (const k of Object.keys(sp)) if (!SPAWNS_KEYS.has(k)) add('unknown-key', `${at2}.${k}`, `unknown key "${k}"`);
        if (sp.course !== '*') {
          const ids = typeof sp.course === 'string' ? [sp.course] : Array.isArray(sp.course) ? sp.course : [];
          if ((typeof sp.course !== 'string' && !Array.isArray(sp.course))
            || ids.length === 0 || ids.length > COURSE_LIST_MAX || !ids.every((x) => typeof x === 'string' && ID.test(x)) || new Set(ids).size !== ids.length) {
            add('spawns', `${at2}.course`, `course is "*", a course id, or a list of 1–${COURSE_LIST_MAX} distinct ids (R-BTN-111)`);
          }
        }
        if (!Array.isArray(sp.provides) || sp.provides.length > COURSE_LIST_MAX || !sp.provides.every((x) => typeof x === 'string' && NAME.test(x))) {
          add('spawns', `${at2}.provides`, `provides is a list of at most ${COURSE_LIST_MAX} output names (R-BTN-111)`);
        }
        if ('lifetime' in sp && !SPAWNS_LIFETIMES.has(sp.lifetime as string)) {
          add('spawns', `${at2}.lifetime`, 'lifetime, when given, is "parent" or "station" (R-BTN-168; supersession itself is B-65\'s)');
        }
      }
    }
    // R-BTN-116: a person's leg — `kind: "person"` with `asks` (who answers) and, at most, an
    // `expires`. `asks` and `expires` sit only on a person's leg; a person's leg names who
    // answers. A `call` leg is not built, so any other kind is refused.
    const person = l.kind === 'person';
    if ('drawn_as' in l) {
      const path = `${at}.drawn_as`;
      if (l.drawn_as !== 'forward' && l.drawn_as !== 'check') {
        add('shape', path, `${path}: expected "forward" or "check" (R-BTN-69)`);
      } else if (l.drawn_as === 'check') {
        if (person || 'arrives' in l || 'reconciles' in l) {
          add('shape', path, `${path}: check is not allowed on a person, fact or reconcile leg (R-BTN-69)`);
        } else if (!from.every((station) => to.includes(station))) {
          add('shape', path, `${path}: check requires every from station in to (R-BTN-69)`);
        }
      }
    }
    if ('needs_person' in l) {
      const target = typeof l.needs_person === 'string' && isLeg.has(l.needs_person) ? legs![l.needs_person] : null;
      if (person || 'arrives' in l || !isObject(target) || target.kind !== 'person') {
        add('shape', `${at}.needs_person`, 'needs_person on a runner leg names a person leg of the same course (R-BTN-195)');
      }
    }
    if ('suspend_output' in l) {
      const output = l.suspend_output;
      if (person || 'arrives' in l || 'reconciles' in l || l.autonomous === true || !isObject(output)
        || Object.keys(output).length !== 2 || typeof output.name !== 'string' || !NAME.test(output.name) || output.schema !== TICKET_DEPENDENCY_SCHEMA) {
        add('shape', `${at}.suspend_output`, `suspend_output is {name, schema: ${TICKET_DEPENDENCY_SCHEMA}} on a non-autonomous ordinary runner leg`);
      }
    }
    if ('kind' in l && !LEG_KINDS.has(l.kind as string)) add('shape', `${at}.kind`, `kind, when given, is "person" (R-BTN-116); a call leg is not built (R-BTN-165)`);
    if ('asks' in l && (typeof l.asks !== 'string' || !ASKS_LABEL.test(l.asks))) add('shape', `${at}.asks`, `asks is a label of who answers (${ASKS_LABEL.source}, R-BTN-116)`);
    if (person && !('asks' in l)) add('shape', `${at}.asks`, 'a person leg says who answers: asks is required on kind: person (R-BTN-116)');
    if ('asks' in l && !person) add('shape', `${at}.asks`, 'asks sits only on a kind: person leg (R-BTN-116)');
    if ('answer_source' in l && (!person || l.answer_source !== 'person')) add('shape', `${at}.answer_source`, 'only a person leg may set answer_source: person (R-BTN-116)');
    const options = new Set<string>();
    if ('options' in l) {
      if (!person || !Array.isArray(l.options) || !l.options.length || l.options.length > COURSE_LIST_MAX) {
        add('shape', `${at}.options`, 'options is a nonempty bounded list on a person leg');
      } else for (const [i, o] of l.options.entries()) {
        const path = `${at}.options.${i}`;
        if (!isObject(o) || Object.keys(o).some((k) => !['id', 'reached', 'grants'].includes(k)) || typeof o.id !== 'string'
          || !DECISION_ID.test(o.id) || o.id.startsWith('baton.') || options.has(o.id) || typeof o.reached !== 'string' || !to.includes(o.reached)) {
          add('shape', path, 'option needs a unique decision id and an outcome in to');
          continue;
        }
        options.add(o.id);
        if ('grants' in o && (!Array.isArray(o.grants) || o.grants.length > COURSE_LIST_MAX || new Set(o.grants).size !== o.grants.length
          || !o.grants.every((name) => {
            const target = typeof name === 'string' && legs && own(legs, name) ? legs[name] : null;
            return isObject(target) && target.kind !== 'person' && !('arrives' in target);
          }))) {
          add('shape', `${path}.grants`, 'grants names distinct runner legs of this course');
        }
      }
    }
    if ('question_from' in l) {
      if (!person || !Array.isArray(l.question_from) || l.question_from.length > COURSE_LIST_MAX) {
        add('shape', `${at}.question_from`, 'question_from is a bounded list on a person leg');
      } else for (const [i, source] of l.question_from.entries()) {
        const producer = isObject(source) && typeof source.leg === 'string' && legs && own(legs, source.leg) ? legs[source.leg] : null;
        if (!isObject(source) || Object.keys(source).some((k) => !['leg', 'output', 'option', 'scoped_option'].includes(k))
          || ('leg' in source && (!isObject(producer) || producer.kind === 'person' || 'arrives' in producer))
          || typeof source.output !== 'string' || !NAME.test(source.output)
          || ('scoped_option' in source && (!producer || l.answer_source !== 'person' || 'option' in source
            || typeof source.scoped_option !== 'string' || !options.has(source.scoped_option)))
          || ('option' in source && (typeof source.option !== 'string' || source.option.length > 62 || !options.has(source.option)
            || [1, 2, 3, 4].some((i) => options.has(`${source.option}-${i}`))))) {
          add('shape', `${at}.question_from.${i}`, 'name a producing runner leg and output, with a declared replacement or direct-answer scoped option if needed');
        }
      }
    }
    if ('expires' in l) {
      const e = l.expires;
      const at2 = `${at}.expires`;
      if (!isObject(e)) add('shape', at2, 'expires is {after_s, reached} (R-BTN-116)');
      else {
        for (const k of Object.keys(e)) if (!EXPIRES_KEYS.has(k)) add('unknown-key', `${at2}.${k}`, `unknown key "${k}"`);
        if (!(isInt(e.after_s) && e.after_s >= 60 && e.after_s <= EXPIRES_AFTER_MAX)) add('bound', `${at2}.after_s`, `after_s is an integer from 60 to ${EXPIRES_AFTER_MAX} seconds (60 s–30 d, R-BTN-116)`);
        if (typeof e.reached !== 'string' || !to.includes(e.reached)) add('shape', `${at2}.reached`, 'reached names one of the leg\'s own outcomes (R-BTN-116)');
      }
      if (!person) add('shape', at2, 'expires sits only on a kind: person leg (R-BTN-116)');
    }
    // R-BTN-167: a person leg has no deadline — its clock is its `expires`, and no claim ever
    // runs it to time out.
    if (person && 'max_duration' in l) add('bound', `${at}.max_duration`, 'a person leg carries no deadline: its clock is its expires (R-BTN-167, R-BTN-116)');
    // R-BTN-160 (B-234): a leg may narrow the condition types it may raise — a list of the
    // course's declared types and the standard ones (`[]`: none). Each name must be one a leg
    // may raise at all: standard, or declared by this course.
    if ('conditions' in l) {
      const list = l.conditions;
      if (!Array.isArray(list) || list.length > COURSE_LIST_MAX || !list.every((t) => typeof t === 'string')) {
        add('shape', `${at}.conditions`, `conditions is a list of at most ${COURSE_LIST_MAX} condition types ([] allows none, R-BTN-160)`);
      } else {
        for (const [i, t] of (list as string[]).entries()) {
          if (!CONDITION_TYPE.test(t) || t.length > CONDITION_TYPE_MAX) {
            add('id', `${at}.conditions.${i}`, `type "${t}" must be a dotted ^[a-z][a-z0-9-]* name of at most ${CONDITION_TYPE_MAX} characters (R-BTN-160)`);
            continue;
          }
          if (t === 'baton' || t.startsWith('baton.')) {
            add('conditions', `${at}.conditions.${i}`, 'baton and baton.* are core\'s alone: a leg raises none of them (R-BTN-160)');
            continue;
          }
          if (dispositionOf(t, declared) == null) add('conditions', `${at}.conditions.${i}`, `"${t}" is neither a standard type nor one this course declares (R-BTN-160)`);
        }
      }
    }
    // R-BTN-195 (B-234): a leg declared `autonomous` never asks for a person. The field sits on
    // no `kind: person` leg (a person's leg is answered by a person, R-BTN-116), nor on any
    // fact leg (which no runner claims), and never
    // beside a `conditions` list naming `interact`, a `suspend` type — `hitl` and its subtypes
    // included — or a subtype of either: the leg would be promising not to ask while arming
    // itself to. R-BTN-69's clause reads on the field's presence, `false` included: a leg that
    // is not autonomous says nothing, so `autonomous: false` beside a barred type or on a
    // person leg is the same broken promise, refused as such.
    if ('approves' in l && (l.reads_only !== true || (l.approves !== true && (typeof l.approves !== 'string' || !(Array.isArray(l.to) ? l.to : [l.to]).includes(l.approves))))) {
      add('shape', `${at}.approves`, 'must select an outcome of a reads_only leg (R-BTN-183)');
    }
    if ('reads_only' in l && (typeof l.reads_only !== 'boolean' || l.kind === 'person' || 'arrives' in l)) {
      add('shape', `${at}.reads_only`, 'reads_only is a boolean on a runner leg (R-BTN-183)');
    }
    if ('trusted' in l && (typeof l.trusted !== 'boolean' || l.kind === 'person' || 'arrives' in l)) {
      add('shape', `${at}.trusted`, 'trusted is a boolean on a runner leg (R-BTN-107)');
    }
    if ('autonomous' in l && typeof l.autonomous !== 'boolean') add('bound', `${at}.autonomous`, 'autonomous is true or false (R-BTN-195)');
    // R-BTN-372 (R-BTN-69): `"sessions": "allow"` — a person's session may claim the leg. A
    // runner leg's alone, and never a trusted leg's nor one whose floor is a session of its own.
    if ('sessions' in l && (l.sessions !== 'allow' || l.kind === 'person' || 'arrives' in l)) {
      add('shape', `${at}.sessions`, 'sessions is "allow" on a runner leg (R-BTN-372)');
    } else if (l.sessions === 'allow' && (l.trusted === true || l.isolation === 'session')) {
      add('bound', `${at}.sessions`, 'a trusted leg or one with "isolation": "session" admits no session claim (R-BTN-372)');
    }
    // B-433 (R-BTN-131): a leg's blind passes, made in parallel inside its one run and session,
    // then merged — `{count: 2..4, on: first-run | every-run}`. A person's leg runs no agent.
    if ('passes' in l) {
      const p = l.passes;
      if (!isObject(p) || !isInt(p.count) || p.count < 2 || p.count > 4 || (p.on !== 'first-run' && p.on !== 'every-run')
        || Object.keys(p).some((k) => k !== 'count' && k !== 'on')) {
        add('bound', `${at}.passes`, 'passes is {count: 2 to 4, on: "first-run" or "every-run"} (B-433)');
      } else if (l.kind === 'person') {
        add('bound', `${at}.passes`, 'a person leg makes no passes: no agent runs it (B-433)');
      }
    }
    if ('autonomous' in l) {
      if (person) {
        add('autonomous', `${at}.autonomous`, 'a person leg is answered by a person: autonomous sits on no kind: person leg (R-BTN-195, R-BTN-116)');
      } else if ('arrives' in l) {
        add('autonomous', `${at}.autonomous`, 'a fact leg is never run (R-BTN-69)');
      } else if (l.kind != null && l.kind !== 'person') {
        add('autonomous', `${at}.autonomous`, `autonomous sits on no kind: ${String(l.kind)} leg (R-BTN-195)`);
      }
      if (Array.isArray(l.conditions)) {
        const barred = (l.conditions as string[]).filter((t) => barredFromAutonomous(t, declared));
        for (const t of barred) {
          add('autonomous', `${at}.autonomous`, `"${t}" is beside autonomous: an autonomous leg never asks for a person — take it out of the leg's conditions, or the leg's autonomous (R-BTN-195)`);
        }
      }
    }
    if ('label' in l && !isFreeText(l.label)) add('bound', `${at}.label`, 'a label is §10.4 free text: 1–500 characters, no control characters, none of < > { }');
    if ('outputs' in l) {
      if (!isObject(l.outputs)) add('shape', `${at}.outputs`, 'outputs is an object of output names');
      else if (Object.keys(l.outputs).length > OUTPUTS_MAX) add('shape', `${at}.outputs`, `at most ${OUTPUTS_MAX} outputs (R-BTN-82)`);
      else for (const [name, o] of Object.entries(l.outputs)) {
        const op = `${at}.outputs.${name}`;
        if (!NAME.test(name)) add('id', op, `output name "${name}" must match ${NAME.source}`);
        if (!isObject(o)) { add('shape', op, 'an output is an object'); continue; }
        for (const k of Object.keys(o)) if (!OUTPUT_KEYS.has(k)) add('unknown-key', `${op}.${k}`, `unknown key "${k}"`);
        // R-BTN-108: a named schema `<id>@<version>`. The legacy relative-path window is closed
        // (history, Migrations: Legacy schema forms, deleted with it): a path is a shape
        // violation like any other non-id string, and the kit names the id to write in its place.
        if ('required' in o && typeof o.required !== 'boolean') add('shape', `${op}.required`, 'required is a boolean');
        if (!parseSchemaId(o.schema)) add('shape', `${op}.schema`, 'a schema is <id>@<version> (R-BTN-108)');
      }
    }
  }

  /** A non-empty list of capability names, deduplicated; `what` names where it sits for the
   *  message ("a leg", a capability role). Bounded like every list a file holds. */
  function capabilityList(v: unknown, path: string, what: string): void {
    if (!Array.isArray(v) || v.length === 0 || v.length > COURSE_LIST_MAX) {
      add('shape', path, `${what}: a list of 1–${COURSE_LIST_MAX} capability names`);
      return;
    }
    // Per element, as `stationList` does: a role of four with one bad name is fixable in place,
    // and a list that is fine element by element reports nothing.
    for (const [i, x] of v.entries()) {
      if (typeof x !== 'string' || !CAPABILITY.test(x)) add('shape', `${path}.${i}`, `${what}: "${String(x)}" is not a capability name (${CAPABILITY.source})`);
      else if (typePatterns) {
        const roles = (json as Record<string, unknown>).capability_roles;
        if (what === 'a leg' && isObject(roles) && own(roles, x)) continue;
        const colon = x.indexOf(':');
        const type = x.slice(0, colon);
        const value = x.slice(colon + 1);
        if (x !== 'human-operator' && !(arena && colon < 0) && !(colon > 0 && (type === 'runner' || (typePatterns.get(type)?.(value) ?? (type === 'credential' && !arena))))) {
          add('shape', `${path}.${i}`, `"${x}" is not a capability of a declared or built-in type (R-BTN-121)`);
        }
      }
    }
  }

  /** A non-empty list of station ids, each one a station, deduplicated (a repeat names the
   *  same edge). Longer than a file may have stations, it is a shape violation, and empty. */
  function stationList(v: unknown, path: string, single: boolean, shapeMessage?: string): string[] {
    if (!Array.isArray(v) || v.length === 0 || v.length > COURSE_STATIONS_MAX || !v.every((x) => typeof x === 'string')) {
      add('shape', path, shapeMessage ?? (single ? 'must name a station' : `must be a station id or a list of 1–${COURSE_STATIONS_MAX} of them`));
      return [];
    }
    for (const [i, s] of (v as string[]).entries()) {
      if (!isStation.has(s)) add('unknown-station', single ? path : `${path}.${i}`, `"${s}" is not a station`);
    }
    return [...new Set((v as string[]).filter((s) => isStation.has(s)))];
  }

  // start, end, start_leg, short_waits.
  const start = typeof json.start === 'string' ? json.start : null;
  if (start === null) add('shape', 'start', 'start must name a station');
  else if (!isStation.has(start)) add('unknown-station', 'start', `"${start}" is not a station`);
  const ends = Array.isArray(json.end) && json.end.length > 0 && json.end.length <= COURSE_STATIONS_MAX && json.end.every((x) => typeof x === 'string') ? [...new Set(json.end as string[])] : null;
  if (!ends) add('shape', 'end', `end must be a list of 1–${COURSE_STATIONS_MAX} stations`);
  else for (const [i, e] of ends.entries()) if (!isStation.has(e)) add('unknown-station', `end.${i}`, `"${e}" is not a station`);
  if (typeof json.start_leg !== 'string') add('shape', 'start_leg', 'start_leg must name a leg');
  else if (!isLeg.has(json.start_leg)) add('start-leg', 'start_leg', `"${json.start_leg}" is not a leg`);
  else if (special.has(json.start_leg)) add('start-leg', 'start_leg', 'the start leg cannot be a fact or reconcile leg');
  else if (start !== null && !(edges.get(json.start_leg)?.from ?? []).includes(start)) add('start-leg', 'start_leg', `"${json.start_leg}" does not leave the start station "${start}"`);
  for (const { station, leg, path, nullable } of continuations) {
    if (leg === null && nullable && ends?.includes(station)) continue;
    if (typeof leg !== 'string' || special.has(leg) || !edges.get(leg)?.from.includes(station)) {
      add('shape', path, `next must name an ordinary leg leaving ${station}${nullable ? ', or null at an end' : ''}`);
    }
  }
  // R-BTN-121 (B-329): the runner legs a person works, where a ticket's `human-operator` counts.
  // Each is a leg `operatorLegFault` passes; `[]` names none. Absent, the start leg is the
  // course's operator leg when it qualifies, which needs no check here.
  if ('operator_legs' in json) {
    const named = json.operator_legs;
    if (!Array.isArray(named) || named.length > COURSE_LIST_MAX || !named.every((x) => typeof x === 'string')) {
      add('shape', 'operator_legs', `operator_legs is a list of at most ${COURSE_LIST_MAX} leg names`);
    } else {
      for (const [i, leg] of (named as string[]).entries()) {
        const fault = operatorLegFault(json, leg);
        if (fault) add('operator-legs', `operator_legs.${i}`, `"${leg}" ${fault}: an operator leg is a runner leg a person works (R-BTN-121)`);
      }
    }
  }
  // R-BTN-131 (B-98): how the course is entered — `request`, filed by `baton request`, which
  // reads this key from the checkout before it writes the ticket. Absent, the course is entered by
  // a hand-filed ticket. Any other value is refused rather than kept unread.
  if ('starts_from' in json && (typeof json.starts_from !== 'string' || !STARTS_FROM.has(json.starts_from))) {
    add('starts-from', 'starts_from', `starts_from, when given, is one of ${[...STARTS_FROM].join(', ')}`);
  }
  // B-110: the deterministic test gate's script — `npm run <test_script>`, the run-tests leg's
  // own, no agent. A course without the leg never reads it; a script name is an npm script
  // name, nothing wider.
  if ('test_script' in json && (typeof json.test_script !== 'string' || !/^[\w:.+-]{1,64}$/.test(json.test_script))) {
    add('shape', 'test_script', 'test_script, when given, is an npm script name (a word of at most 64 characters)');
  }
  if ('short_waits' in json) {
    if (!Array.isArray(json.short_waits) || json.short_waits.length > COURSE_LIST_MAX || !json.short_waits.every((x) => typeof x === 'string')) add('shape', 'short_waits', `short_waits is a list of at most ${COURSE_LIST_MAX} waiting_on labels`);
    else for (const [i, w] of (json.short_waits as string[]).entries()) if (!WAIT_LABEL.test(w)) add('id', `short_waits.${i}`, `label "${w}" must match ${WAIT_LABEL.source}`);
  }

  // Inputs: each reads one leg's declared output.
  for (const id of legIds) {
    const l = legs![id];
    if (!isObject(l) || !('inputs' in l)) continue;
    const at = `legs.${id}.inputs`;
    if (!isObject(l.inputs)) { add('shape', at, 'inputs is an object of input names'); continue; }
    if (Object.keys(l.inputs).length > COURSE_LIST_MAX) { add('shape', at, `at most ${COURSE_LIST_MAX} inputs`); continue; }
    for (const [name, inp] of Object.entries(l.inputs)) {
      const ip = `${at}.${name}`;
      if (!NAME.test(name)) add('id', ip, `input name "${name}" must match ${NAME.source}`);
      if (!isObject(inp)) { add('shape', ip, 'an input is an object'); continue; }
      for (const k of Object.keys(inp)) if (!INPUT_KEYS.has(k)) add('unknown-key', `${ip}.${k}`, `unknown key "${k}"`);
      if ('accepts' in inp && !(Array.isArray(inp.accepts) && inp.accepts.length > 0 && inp.accepts.length <= COURSE_LIST_MAX && inp.accepts.every((v) => isInt(v) && v >= 0))) add('bound', `${ip}.accepts`, `accepts is a list of 1–${COURSE_LIST_MAX} contract versions`);
      if ('required' in inp && typeof inp.required !== 'boolean') add('bound', `${ip}.required`, 'required is true or false');
      const m = typeof inp.from === 'string' ? /^([^.]+)\.([^.]+)$/.exec(inp.from) : null;
      if (!m) { add('input', `${ip}.from`, 'from is "<leg>.<output>"'); continue; }
      const producer = isLeg.has(m[1]) ? legs![m[1]] : undefined;
      if (!isLeg.has(m[1])) add('input', `${ip}.from`, `"${m[1]}" is not a leg`);
      // Own keys only: an inherited name (`toString`, `__proto__`) is no declared output.
      else if (!isObject(producer) || (producer.kind === 'person' ? m[2] !== 'answer' : !isObject(producer.outputs) || !NAME.test(m[2]) || !own(producer.outputs, m[2]))) add('input', `${ip}.from`, `leg "${m[1]}" declares no output "${m[2]}"`);
    }
  }

  // renamed_from: an old name, or a list of them, never a current name of its kind, never
  // claimed by two.
  const renames = (kind: 'stations' | 'legs', ids: string[], current: Set<string>, all: Record<string, unknown> | null) => {
    const claimed = new Map<string, string>();
    for (const id of ids) {
      const v = all && isObject(all[id]) ? (all[id] as Record<string, unknown>).renamed_from : undefined;
      if (v === undefined) continue;
      const at = `${kind}.${id}.renamed_from`;
      const names = typeof v === 'string' ? [v] : Array.isArray(v) && v.length <= COURSE_LIST_MAX && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
      if (!names || names.length === 0) { add('renamed-from', at, 'renamed_from is an id or a list of ids'); continue; }
      for (const n of names) {
        if (!ID.test(n)) add('renamed-from', at, `"${n}" must match ${ID.source}`);
        else if (current.has(n)) add('renamed-from', at, `"${n}" is a current ${kind === 'legs' ? 'leg' : 'station'}`);
        else if (claimed.has(n) && claimed.get(n) !== id) add('renamed-from', at, `"${n}" is also claimed by "${claimed.get(n)}"`);
        else claimed.set(n, id);
      }
    }
  };
  renames('stations', stationIds, isStation, stations);
  renames('legs', legIds, isLeg, legs);

  // The graph rules run only on a file within its caps, so the work is bounded whatever it
  // holds (at most 200 legs × 100 × 100 edges); past them the shape violations stand alone.
  if (stationIds.length > COURSE_STATIONS_MAX || legIds.length > COURSE_LEGS_MAX) return finish(out);

  // The graph: station → station along every leg's every outcome.
  const next = new Map<string, Set<string>>(stationIds.map((s) => [s, new Set()]));
  const prev = new Map<string, Set<string>>(stationIds.map((s) => [s, new Set()]));
  for (const { from, to } of edges.values()) {
    for (const f of from) for (const t of to) {
      next.get(f)!.add(t);
      prev.get(t)!.add(f);
    }
  }
  const reach = (seeds: string[], via: Map<string, Set<string>>) => {
    const seen = new Set(seeds);
    const todo = [...seeds];
    while (todo.length) for (const n of via.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    return seen;
  };
  if (start !== null && isStation.has(start)) {
    const fromStart = reach([start], next);
    for (const s of stationIds) if (!fromStart.has(s)) add('unreachable', `stations.${s}`, `no leg reaches "${s}" from "${start}"`);
  }
  if (ends) {
    const toEnd = reach(ends.filter((e) => isStation.has(e)), prev);
    for (const s of stationIds) if (!toEnd.has(s)) add('no-end', `stations.${s}`, `no path leads from "${s}" to an end`);
    // R-BTN-69: one start, at least one end, and every end terminal — a ticket at one is done,
    // so a leg leaving it could never be offered
    const isEnd = new Set(ends);
    for (const [id, { from }] of edges) for (const f of from) if (isEnd.has(f)) add('terminal', `legs.${id}.from`, `"${f}" is an end station: no leg leaves it`);
  }

  // Every cycle contains a capped leg or waits for a direct human answer (R-BTN-69).
  // The graph of the remaining legs alone must be acyclic.
  // The graph is kept as station pairs (at most stations², whatever the legs), never per leg.
  const loose = new Map<string, Set<string>>(stationIds.map((s) => [s, new Set()]));
  for (const { from, to, bounded } of edges.values()) if (!bounded) for (const f of from) for (const t of to) loose.get(f)!.add(t);
  const sccOf = new Map<string, number>();
  const sccs = components(stationIds, loose);
  sccs.forEach((scc, i) => scc.forEach((s) => sccOf.set(s, i)));
  // A leg loops inside a component when it leaves a station of it for a station of it: in a
  // component of two or more stations any such edge lies on a cycle; in one of one, it is a
  // self-loop.
  const legsIn = new Map<number, string[]>();
  for (const [leg, { from, to, bounded }] of edges) {
    if (bounded) continue;
    const into = new Set(to.map((t) => sccOf.get(t)!));
    for (const c of new Set(from.map((f) => sccOf.get(f)!))) {
      if (!into.has(c)) continue;
      if (sccs[c].length === 1 && !(from.includes(sccs[c][0]) && to.includes(sccs[c][0]))) continue;
      legsIn.set(c, [...(legsIn.get(c) ?? []), leg]);
    }
  }
  for (const legsHere of legsIn.values()) {
    const names = legsHere.sort();
    add('unbounded-cycle', `legs.${names[0]}`, `the legs ${names.map((n) => `"${n}"`).join(', ')} form a cycle with no max_runs or non-expiring direct-answer person leg`);
  }

  return finish(out);
}

function finish(out: CourseViolation[]): CourseViolation[] {
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  return out.slice(0, COURSE_VIOLATIONS_MAX);
}

/** Tarjan's strongly connected components, iteratively (no recursion on a 100-station file). */
function components(nodes: string[], adj: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const list = new Map<string, string[]>([...adj].map(([k, v]) => [k, [...v]]));
  for (const root of nodes) {
    if (idx.has(root)) continue;
    const work: { node: string; i: number }[] = [{ node: root, i: 0 }];
    idx.set(root, index); low.set(root, index); index++;
    stack.push(root); onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const edges = list.get(top.node) ?? [];
      if (top.i < edges.length) {
        const w = edges[top.i++];
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++;
          stack.push(w); onStack.add(w);
          work.push({ node: w, i: 0 });
        } else if (onStack.has(w)) low.set(top.node, Math.min(low.get(top.node)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].node;
        low.set(parent, Math.min(low.get(parent)!, low.get(top.node)!));
      }
      if (low.get(top.node) === idx.get(top.node)) {
        const scc: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          scc.push(w);
        } while (w !== top.node);
        out.push(scc);
      }
    }
  }
  return out;
}
