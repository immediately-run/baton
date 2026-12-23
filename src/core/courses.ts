import type { Conditions } from './conditions';
import { unsafeWriters } from './attestationRequirements';
// courses.ts — the course registry each repository's sync posts with its board (BATON_SPEC §2a
// R-BTN-48, §2e R-BTN-69, §7.1, R-BTN-22, R-BTN-65). Baton keeps one row per (repository,
// course): its version, the version a runner must declare (rule 9), and its course
// file. A posted file that fails `validateCourse` keeps the previous one in force and is listed
// under Needs you; with no previous one there is nothing to keep, so the post is refused.
import { arenaCapabilityTypes, executorTypes, executorTypesOf } from './executorCaps';
import type { Claims } from './claims';
import { strandedLegs, type StrandedLeg } from './courseFleet';
import { canonicalJson, sha256HexSync } from './policy';
import { parseCapabilityTypes, type CapabilityTypes } from './capabilityTypes';
import { validateCourse, type CourseViolation } from './course';
import { graphOf, legNeedsOf, operatorLegsOf, personLegsOf, resolveLeg } from './graph';
import { BatonError } from './http';
import { FREE_TEXT_MAX } from './text';
import type { Policies } from './policy';
import type { Store } from './ports';
import { COURSE_ID, COURSE_VERSION_MAX, COURSES_MAX } from './validate';
import { checkSchema, checkSchemaSet, parseSchemaId, POST_STATES_MAX, SCHEMA_MAX_BYTES, type Schema } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';
import { inert } from '../shared/terminalText.mjs';

export { COURSE_ID };

/** A branch pattern (R-BTN-51): `{ticket}` and `{repository}` placeholders and `*`. */
const BRANCH_PATTERN = /^[A-Za-z0-9._/{}*-]{1,200}$/;
/** The size of one course file (spec-silent, recorded on R3-1231): a whole registry of them
 *  stays well inside either host's 8 MiB body. docs' roadmap-pr is under 1 KiB. */
export const COURSE_FILE_MAX_BYTES = 64 * 1024;
export const REGISTRY_MAX = COURSES_MAX;
/** R-BTN-108: the schemas one course posts, and the bytes a whole registry's schemas may hold
 *  (spec-silent, recorded on B-3): with 64 course files at 64 KiB, the body stays inside either
 *  host's 8 MiB. */
const SCHEMAS_PER_COURSE = 32;
const REGISTRY_SCHEMA_BYTES_MAX = 2 * 1024 * 1024;
const DIGEST = /^[0-9a-f]{64}$/;

/** A schema as the sync posts it with its course (R-BTN-108): `<course>:<name>@<n>`, the
 *  SHA-256 of its file, and the schema. Its content is judged when the post is applied. */
export interface PostedSchema {
  id: string;
  digest: string;
  schema: unknown;
  /** Over SCHEMA_MAX_BYTES: refused with its course, never stored or walked. */
  oversized: boolean;
}

/** Violations kept per refused file: the dashboard shows the first, the owner fixes the file. */
export const REFUSAL_VIOLATIONS_MAX = 20;

/** A violation as stored and shown (§10.4): its path and message repeat the file's own keys, so
 *  each is cut to free-text length, drawn inert and stripped of markup delimiters. */
function safeText(v: string): string {
  return inert([...v].slice(0, FREE_TEXT_MAX).join('')).replace(/[<>{}]/g, '?');
}
export const storedViolations = (vs: CourseViolation[]) =>
  vs.slice(0, REFUSAL_VIOLATIONS_MAX).map((v) => ({ rule: v.rule, path: safeText(v.path), message: safeText(v.message) }));

export interface RegistryEntry {
  id: string;
  /** Over COURSE_FILE_MAX_BYTES: refused as a course, its file set aside unread. */
  oversized: boolean;
  version: number;
  min_runner_version: number;
  course: unknown;
  branch_pattern: string;
  previous_branch_pattern: string | null;
  /** R-BTN-108: the course's schemas, posted with its file at every sync. */
  schemas: PostedSchema[];
  /** R-BTN-134: what the course's entry declares it reads — `prs` (the forge's PRs through the
   *  fact adapter, R-BTN-96) or `branches` (the home repository's git). R-BTN-190 (B-182) reads
   *  it to follow the PRs: a `git` home's PR course keeps its rounds in its PR's conversation. */
  facts: string[];
}

const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** Stars per branch pattern (spec-silent, recorded on R3-1231): a pattern is a name, not a glob. */
const PATTERN_STARS_MAX = 4;

/** R-BTN-190 (B-174, B-176): the reserved side-branch namespaces — `baton-legs/*` (leg state,
 *  R-BTN-190), `baton-request/*` (the request command's fallback branches, R-BTN-131) and
 *  `baton-ticket/*` (`baton tickets new`'s filing branches, R-BTN-74) — whose PRs are never one of
 *  a ticket's own. No `branch_pattern` may match a branch of any of them, so no reader of
 *  `branch_pattern` — a station function, R-BTN-25's continuation, the PR courses' mapping, the
 *  branch-holder query — ever sees one, and no work branch's name collides with one. */
const RESERVED_NAMESPACES = ['baton-request/', 'baton-ticket/', 'baton-legs/'] as const;

/** Whether a branch pattern can match a branch of the reserved namespace `ns` — some
 *  `<ns><id>` with a nonempty id. The pattern's own words decide, as the LOOSEST
 *  reader of `branch_pattern` reads them (round 1: the PR courses' mapping reader substitutes
 *  `*` for `{repository}` — course-pr.ts's matchPatterns, a star that spans `/` — while
 *  claims.ts's branch-holder query substitutes the repository's id; the guard must hold for
 *  the `*` reading, and `{repository}` is walked as one below): a literal must match the
 *  namespace's fixed half letter for letter (case-insensitively, as branch names are
 *  compared), `*` and `{repository}` may cover any run of the half and of the id after it,
 *  and `{ticket}` stands for an id — never empty, never a `/` (the id is substituted
 *  literally by every reader) — so it cannot cross the namespace's own trailing slash
 *  (`baton-{ticket}` never reaches `baton-request/<id>`, while `baton-request/{ticket}`
 *  always does). The walk keeps every position in the fixed half the match may have reached,
 *  and `past`, the state where the half is covered and the match is writing the branch's own
 *  id: a pattern that can end there claims the namespace. Ending exactly at the half's end
 *  claims nothing — no branch is named `baton-request/` alone, and no token is left to write
 *  an id. */
function claimsReservedNamespace(pattern: string, ns: string): boolean {
  let at = new Set([0]);
  let past = false;
  for (let i = 0; i < pattern.length; ) {
    if (pattern.startsWith('{ticket}', i)) {
      const next = new Set<number>();
      for (const j of at) {
        // An id is one or more characters without a `/`: it may run through the fixed half's
        // letters but never over its trailing slash, and at the half's end it writes the id.
        if (j === ns.length) past = true;
        else for (let k = j + 1; k < ns.length; k++) next.add(k);
      }
      at = next;
      i += '{ticket}'.length;
    } else if (pattern.startsWith('{repository}', i)) {
      // The loosest reader's `*`: any run, the slash included — `baton-request{repository}`
      // reads as `baton-request*` there, matching `baton-request/<id>` whole.
      const next = new Set<number>();
      for (const j of at) for (let k = j; k <= ns.length; k++) next.add(k);
      past = past || at.size > 0;
      at = next;
      i += '{repository}'.length;
    } else if (pattern[i] === '*') {
      // A star covers any run — part of the half, all of it, or the id past it.
      const next = new Set<number>();
      for (const j of at) for (let k = j; k <= ns.length; k++) next.add(k);
      past = past || at.size > 0;
      at = next;
      i++;
    } else {
      const c = pattern[i].toLowerCase();
      const next = new Set<number>();
      for (const j of at) {
        if (j === ns.length) past = true;
        else if (ns[j] === c) next.add(j + 1);
      }
      at = next;
      i++;
    }
    if (!at.size && !past) return false;
  }
  return past;
}

function pattern(v: unknown, field: string): string {
  if (typeof v !== 'string' || !BRANCH_PATTERN.test(v) || !v.includes('{ticket}')) bad(field, 'must be a branch pattern containing {ticket}');
  if ((v as string).split('*').length - 1 > PATTERN_STARS_MAX) bad(field, `must have at most ${PATTERN_STARS_MAX} *`);
  const reserved = RESERVED_NAMESPACES.find((ns) => claimsReservedNamespace(v as string, ns));
  if (reserved) bad(field, `must not match ${reserved}* — a reserved namespace of side branches (R-BTN-190), whose PRs are never a ticket's own`);
  return v as string;
}

/** The registry's shape, checked before anything is written (§10.4). The course files
 *  themselves are judged by `validateCourse` when the post is applied: a file that fails it is a
 *  refusal of that course, not of the shape. */
export function checkRegistry(v: unknown): RegistryEntry[] {
  if (!Array.isArray(v) || v.length > REGISTRY_MAX) bad('registry', `must be a list of at most ${REGISTRY_MAX} courses`);
  const seen = new Set<string>();
  let schemaBytes = 0;
  return (v as unknown[]).map((e, i) => {
    const at = `registry[${i}]`;
    if (!isObj(e)) bad(at, 'must be an object');
    const r = e as Record<string, unknown>;
    if (typeof r.id !== 'string' || !COURSE_ID.test(r.id)) bad(`${at}.id`, 'must be a course id');
    const id = r.id as string;
    if (seen.has(id)) bad(`${at}.id`, `repeats ${id}`);
    seen.add(id);
    if (!int(r.version, 0, COURSE_VERSION_MAX)) bad(`${at}.version`, 'must be a non-negative integer');
    if (Object.hasOwn(r, 'min_worker_version')) bad(`${at}.min_worker_version`, 'no longer accepted; use min_runner_version');
    const minRunnerVersion = r.min_runner_version;
    if (!int(minRunnerVersion, 0, r.version as number)) bad(`${at}.min_runner_version`, 'must be an integer from 0 to version');
    // Older sync clients still send skill and step_kinds. The projection below discards
    // them; only the validated graph supplies leg names.
    // An oversized file is a refusal of that course, as any file failing R-BTN-69 is: the previous
    // one stays in force and the board still advances. It is never stored or walked.
    let size = Infinity;
    try {
      size = new TextEncoder().encode(JSON.stringify(r.course ?? null)).length;
    } catch {
      // A value JSON cannot hold is no course file.
    }
    // R-BTN-108: the schemas' shape here; their content, prefix and immutability at apply, so a
    // bad schema refuses its course and not the board.
    const schemas: PostedSchema[] = [];
    if (r.schemas !== undefined) {
      if (!Array.isArray(r.schemas) || r.schemas.length > SCHEMAS_PER_COURSE) bad(`${at}.schemas`, `must be a list of at most ${SCHEMAS_PER_COURSE} schemas`);
      const ids = new Set<string>();
      for (const [j, x] of (r.schemas as unknown[]).entries()) {
        const sp = `${at}.schemas[${j}]`;
        if (!isObj(x)) bad(sp, 'must be {id, digest, schema}');
        const o = x as Record<string, unknown>;
        if (!parseSchemaId(o.id)) bad(`${sp}.id`, 'must be a schema id, <id>@<version>');
        if (ids.has(o.id as string)) bad(`${sp}.id`, `repeats ${o.id}`);
        ids.add(o.id as string);
        if (typeof o.digest !== 'string' || !DIGEST.test(o.digest)) bad(`${sp}.digest`, 'must be a SHA-256 in hex');
        let n = Infinity;
        try { n = new TextEncoder().encode(JSON.stringify(o.schema ?? null)).length; } catch { /* no JSON */ }
        schemaBytes += Math.min(n, SCHEMA_MAX_BYTES + 1);
        if (schemaBytes > REGISTRY_SCHEMA_BYTES_MAX) bad('registry', `its schemas must total at most ${REGISTRY_SCHEMA_BYTES_MAX} bytes`);
        schemas.push({ id: o.id as string, digest: o.digest as string, schema: n > SCHEMA_MAX_BYTES ? null : o.schema, oversized: n > SCHEMA_MAX_BYTES });
      }
    }
    // B-167: a course entry's `route_choices` is a field the restructure took out of the wire,
    // taken with the field ignored — a sync older than B-167 keeps posting (the history's
    // Migrations entry "part 4's retired fields"), and nothing is stored.
    const retired = r as Record<string, unknown>;
    if (retired.route_choices !== undefined) delete retired.route_choices;
    // R-BTN-134: what the course's entry declares it reads. `prs` and `branches` are the names
    // built so far; a course declaring none reads as none (R-BTN-190's rule treats it so).
    let facts: string[] = [];
    if (r.facts !== undefined) {
      if (!Array.isArray(r.facts) || r.facts.length > 2 || !r.facts.every((x) => x === 'prs' || x === 'branches')) {
        bad(`${at}.facts`, "must be a list from 'prs', 'branches'");
      }
      facts = [...new Set(r.facts as string[])];
    }
    return {
      schemas,
      oversized: size > COURSE_FILE_MAX_BYTES,
      id,
      version: r.version as number,
      min_runner_version: minRunnerVersion as number,
      course: r.course,
      branch_pattern: pattern(r.branch_pattern, `${at}.branch_pattern`),
      previous_branch_pattern: r.previous_branch_pattern == null ? null : pattern(r.previous_branch_pattern, `${at}.previous_branch_pattern`),
      facts,
    };
  });
}

export interface CourseRow {
  repository_id: string;
  id: string;
  version: number;
  min_runner_version: number;
}

export type CourseRefusal = { id: string; version: number; violations: CourseViolation[]; stranded?: StrandedLeg[] };
export type RegistryRetry = { head: string | null; digest: string; approved?: boolean };

function fleetViolations(lost: StrandedLeg[]): CourseViolation[] {
  return lost.map(({ leg, missing, isolation, min_runner_version, course }) => ({
    rule: 'fleet-capability', path: course ? `courses.${course}.legs.${leg}.requires.capabilities` : `legs.${leg}.requires.capabilities`,
    message: `no alive runner can supply all requirements; missing: ${missing.join(', ')}` +
      (isolation ? `; no eligible runner has ${isolation} isolation` : '') +
      (min_runner_version !== undefined ? `; no runner declares version ${min_runner_version} or later` : ''),
  }));
}

export class Courses {
  constructor(private readonly c: { store: Store; requiredBars: (repo: string) => { course: string; leg: string }[]; /** §12.8 (B-145, R-BTN-181): the repository policies — the `service:` writer check runs again at every snapshot, against the roles as they stand now. */ policies: Pick<Policies, 'serviceWriterDrift' | 'current'>; notifications: Pick<Conditions, 'notifyCore' | 'closeCore'>; fleet: Claims['courseFleet'] }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }

  /** Apply a posted registry inside the board's transaction. It is the repository's whole
   *  registry (its `.baton/baton.json`), so a course it no longer lists leaves, with any refusal
   *  of it; the caller then refuses the post if a ticket still names one. Each course whose file
   *  passes is written whole and its refusal cleared; each whose file fails keeps the row it had
   *  and is recorded under Needs you. A failing course with no row in force refuses the post:
   *  its tickets would have no course. Returns the refused course ids. */
  apply(repo: string, registry: RegistryEntry[], sha: string, now: number,
    onRefusals: (refusals: CourseRefusal[], retry?: RegistryRetry) => void,
    types: CapabilityTypes | undefined, sources: Record<string, unknown> | undefined, head: string | null): string[] {
    const arena = types === undefined ? undefined : parseCapabilityTypes(types);
    const oldTypes = arenaCapabilityTypes(this.c.store, repo);
    const oldExecutorTypes = executorTypes(this.c.store, repo);
    const previous = new Map(this.rows<{ id: string; course_json: string; min_runner_version: number }>(
      'SELECT id, course_json, min_runner_version FROM courses WHERE repository_id = ?', repo).map((r) => [r.id, r]));
    const listed = JSON.stringify(registry.map((e) => e.id));
    this.c.store.exec('DELETE FROM courses WHERE repository_id = ? AND id NOT IN (SELECT value FROM json_each(?))', repo, listed);
    for (const { course_id } of this.rows<{ course_id: string }>('DELETE FROM course_refusals WHERE repository_id = ? AND course_id NOT IN (SELECT value FROM json_each(?)) RETURNING course_id', repo, listed)) {
      this.c.notifications.closeCore(repo, 'baton.course-refused', course_id);
    }
    const retry: RegistryRetry = { head, digest: sha256HexSync(JSON.stringify([registry, types, sources])) };
    const approved = new Set(this.rows<{ course_id: string }>(`SELECT course_id FROM course_refusals
      WHERE repository_id = ? AND snapshot_sha = ? AND retry_json = ?`, repo, sha, JSON.stringify({ ...retry, approved: true }))
      .map((r) => r.course_id));
    const faults = new Map<string, CourseViolation[]>();
    const stranded = new Map<string, StrandedLeg[]>();
    const meter = { steps: POST_STATES_MAX };
    for (const e of registry) faults.set(e.id, this.ownViolations(repo, e, arena, meter));
    const accepted = (e: RegistryEntry) => !faults.get(e.id)!.length;
    const refused = () => registry.flatMap(({ id, version }) => {
      const violations = faults.get(id)!;
      return violations.length ? [{ id, version, violations, stranded: stranded.get(id) }] : [];
    });
    // R-BTN-108: pull refused candidates' schemas out of the reference pool to a fixpoint.
    const checkRefs = () => {
      for (let changed = true; changed; ) {
        changed = false;
        const pool = new Map(registry.filter(accepted).flatMap((e) => e.schemas.map((x) => [x.id, x.schema] as const)));
        for (const e of registry) {
          if (!accepted(e)) continue;
          const v = this.refViolations(e, (id) => pool.has(id) ? pool.get(id) as Schema : this.schema(repo, id));
          if (v.length) { faults.set(e.id, v); changed = true; }
        }
      }
    };
    const typesChanged = types !== undefined && canonicalJson(oldTypes) !== canonicalJson(types);
    const checkNonFleet = () => {
      for (const { id, violations } of refused()) {
        if (stranded.has(id)) continue;
        onRefusals(refused());
        if (!previous.has(id)) {
          throw new BatonError('invalid-params', `registry: ${id}'s course file fails R-BTN-69 and no earlier one is in force — ${storedViolations(violations).slice(0, 3).map((v) => `${v.path || '(file)'}: ${v.message}`).join('; ')}`);
        }
        if (typesChanged) {
          throw new BatonError('invalid-params', `capability_types: cannot change while ${id}'s course file is refused — ${violations[0].path}: ${violations[0].message}`);
        }
        if (Object.hasOwn(sources ?? {}, id)) {
          throw new BatonError('conflict', 'a branch course registry was refused; the snapshot must use one exact source');
        }
      }
    };
    checkRefs();
    checkNonFleet();

    const oldFile = (id: string) => JSON.parse(previous.get(id)?.course_json ?? 'null');
    const liveFleet = new Map<string, ReturnType<Claims['courseFleet']>>();
    const compare = (e: RegistryEntry, after: Set<string>, keep = false) => {
      const old = previous.get(e.id);
      if (!old || ((keep || (old.course_json === JSON.stringify(e.course) && old.min_runner_version === e.min_runner_version)) &&
        oldExecutorTypes.size === after.size && [...oldExecutorTypes].every((t) => after.has(t)))) return [];
      if (!liveFleet.has(e.id)) liveFleet.set(e.id, this.c.fleet(repo, e.id, now));
      const fleet = liveFleet.get(e.id)!;
      if (!fleet.length) return [];
      const graph = graphOf(oldFile(e.id));
      return strandedLegs(fleet, { graph, floor: old.min_runner_version, executorTypes: oldExecutorTypes },
        { graph: keep ? graph : graphOf(e.course), floor: keep ? old.min_runner_version : e.min_runner_version, executorTypes: after });
    };
    const hold = (id: string, lost: StrandedLeg[]) => {
      stranded.set(id, lost);
      faults.set(id, fleetViolations(lost));
    };
    const arenaTypes = types ?? oldTypes;
    const arenaExecutorTypes = new Set(executorTypesOf({ capability_types: arenaTypes }));
    for (;;) {
      const proposed = new Map(registry.map((e) => [e.id, executorTypesOf(accepted(e) ? e.course : oldFile(e.id))]));
      const inForce = arenaTypes != null ? arenaExecutorTypes : new Set([...proposed.values()].flat());
      let checkedTypes = inForce;
      if (arenaTypes == null) {
        // A newly shared gate can hurt even a course we have already held. Hold the courses
        // that introduce it. An explicit approval covers that gate's arena-wide effect.
        const approvedTypes = registry.filter((e) => approved.has(e.id) && accepted(e)).flatMap((e) => proposed.get(e.id)!);
        checkedTypes = new Set([...inForce].filter((t) => oldExecutorTypes.has(t) || !approvedTypes.includes(t)));
        const baseline = new Set([...checkedTypes].filter((t) => oldExecutorTypes.has(t)));
        const contributors = new Map<string, StrandedLeg[]>();
        for (const e of registry) {
          if (approved.has(e.id) && accepted(e)) continue;
          const ownLoss = new Set(compare(e, baseline, !accepted(e)).map((l) => l.leg));
          for (const loss of compare(e, checkedTypes, !accepted(e))) {
            if (ownLoss.has(loss.leg)) continue;
            const introduced = new Set(loss.missing.map((c) => c.split(':')[0]).filter((t) => !baseline.has(t)));
            for (const source of registry) {
              if (!accepted(source) || !proposed.get(source.id)!.some((t) => introduced.has(t))) continue;
              const found = contributors.get(source.id) ?? [];
              found.push(source.id === e.id ? loss : { ...loss, course: e.id });
              contributors.set(source.id, found);
            }
          }
        }
        if (contributors.size) {
          for (const [id, lost] of contributors) hold(id, lost);
          checkRefs();
          continue;
        }
      }
      const losses = registry.filter((e) => accepted(e) && !approved.has(e.id)).map((e) => [e.id, compare(e, checkedTypes)] as const);
      if (!losses.some(([, lost]) => lost.length)) break;
      for (const [id, lost] of losses) if (lost.length) hold(id, lost);
      checkRefs();
    }

    // A held candidate is not overridable if its references need another held candidate's
    // schemas. A coordinated retry instead revalidates the whole exact registry on a fresh post.
    const mustApplyTogether = refused().some(({ id }) => !previous.has(id) || Object.hasOwn(sources ?? {}, id));
    const cannotKeepOldTypes = typesChanged && (
      [...oldExecutorTypes].some((t) => !arenaExecutorTypes.has(t)) ||
      Object.entries(oldTypes ?? {}).some(([name, def]) => canonicalJson(def) !== canonicalJson(types[name] ?? null)) ||
      refused().some(({ id }) => !stranded.has(id)) ||
      registry.some((e) => stranded.has(e.id) && (validateCourse(oldFile(e.id), arena).length || compare(e, arenaExecutorTypes, true).length)));
    const coordinated = stranded.size > 0 && (mustApplyTogether || cannotKeepOldTypes);
    if (coordinated) {
      onRefusals(refused(), retry);
      throw new BatonError('conflict', 'the registry has a capability refusal requiring an exact owner-approved sync');
    }
    const pool = new Map(registry.filter(accepted).flatMap((e) => e.schemas.map((x) => [x.id, x.schema] as const)));
    for (const e of registry) {
      if (!stranded.has(e.id)) continue;
      const violations = this.refViolations(e, (id) =>
        (e.schemas.find((x) => x.id === id)?.schema as Schema | undefined) ??
        (pool.has(id) ? pool.get(id) as Schema : this.schema(repo, id)));
      if (violations.length) { stranded.delete(e.id); faults.set(e.id, violations); }
    }
    checkNonFleet();
    onRefusals(refused());
    for (const e of registry) if (accepted(e)) this.write(repo, e, sha, now);
    if (typesChanged) this.c.store.exec('UPDATE board_head SET capability_types = ? WHERE repository_id = ?', JSON.stringify(types), repo);
    this.recordRefusals(repo, sha, now, refused(), registry);
    return refused().map((e) => e.id);
  }

  /** An authorization against a previous head cannot follow a later head, even on a rewind. */
  clearRegistryRetries(repo: string): void {
    for (const { course_id } of this.rows<{ course_id: string }>(`DELETE FROM course_refusals
      WHERE repository_id = ? AND retry_json IS NOT NULL RETURNING course_id`, repo)) {
      this.c.notifications.closeCore(repo, 'baton.course-refused', course_id);
    }
  }

  private ownViolations(repo: string, e: RegistryEntry, arena: ReturnType<typeof parseCapabilityTypes> | undefined, meter: { steps: number }) {
    const violations: CourseViolation[] = e.oversized
      ? [{ rule: 'bound', path: '', message: `the course file is over ${COURSE_FILE_MAX_BYTES} bytes` }]
      : validateCourse(e.course, arena);
    if (!violations.length) violations.push(...this.ownSchemaViolations(repo, e, meter));
    // R-BTN-67, R-BTN-142: a file missing a leg an owner's required bar names — by its name or a
    // `renamed_from` — is held until an owner updates or drops the bar.
    if (!violations.length) {
      const g = graphOf(e.course);
      for (const type of unsafeWriters(g.legs.values(), this.c.policies.current(repo)?.policy.attestations ?? {})) {
        violations.push({ rule: 'policy', path: 'legs', message: `${type} admits a writer a trusted leg may not rely on (R-BTN-181)` });
      }
      for (const bar of this.c.requiredBars(repo)) {
        if (bar.course === e.id && bar.leg !== '*' && !resolveLeg(g, bar.leg)) {
          violations.push({ rule: 'required-bar', path: `legs.${bar.leg}`, message: `an owner's required bar names the leg ${bar.leg}, which this file no longer has` });
        }
      }
    }
    // R-BTN-181 (B-145 item 2: "checked again at every course snapshot"): a `service:` writer
    // the current policy names that has since gained an owner, runner or courier role — the
    // roles move with membership actions, the policy document does not. A drifted policy
    // holds every course at its previous version until an approver fixes the policy.
    if (!violations.length) {
      for (const message of this.c.policies.serviceWriterDrift(repo)) {
        violations.push({ rule: 'policy', path: '', message });
      }
    }
    return violations;
  }

  private write(repo: string, e: RegistryEntry, sha: string, now: number) {
    this.c.store.exec(
      `INSERT INTO courses (repository_id, id, version, course_json, leg_capabilities_json, person_legs_json, operator_legs_json, executor_types, min_runner_version, branch_pattern, previous_branch_pattern, facts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (repository_id, id) DO UPDATE SET version = excluded.version, course_json = excluded.course_json,
         leg_capabilities_json = excluded.leg_capabilities_json,
         person_legs_json = excluded.person_legs_json,
         operator_legs_json = excluded.operator_legs_json,
         executor_types = excluded.executor_types,
         min_runner_version = excluded.min_runner_version,
         branch_pattern = excluded.branch_pattern, previous_branch_pattern = excluded.previous_branch_pattern,
         facts = excluded.facts`,
      // §12.1's `courses` row holds the validated file as the repository posted it — its
      // `capability_roles` and its own lists (§12: "each course as the repository's last accepted
      // snapshot posted it"; `GET …/courses` returns the roles, and the CLI expands a grant's
      // role from that read, R-BTN-157). Review round 6, finding 2: the expanded form is never
      // the stored file. What rule 4 needs instead is derived beside it, from the one expansion
      // `graphOf` reads (`legNeedsOf`), for the candidate query's SQL — a view, kept in step with
      // the file by being written in the same statement. So is R-BTN-116's view (`personLegsOf`):
      // the person legs the candidate query's SQL leaves out, as rule `person` refuses them. And
      // R-BTN-121's (`operatorLegsOf`, B-329): the legs where a ticket's `human-operator` counts.
      repo, e.id, e.version, JSON.stringify(e.course), JSON.stringify(legNeedsOf(e.course)), JSON.stringify(personLegsOf(e.course)), JSON.stringify(operatorLegsOf(e.course)), JSON.stringify(executorTypesOf(e.course)), e.min_runner_version,
      e.branch_pattern, e.previous_branch_pattern, JSON.stringify(e.facts));
    if (this.rows('DELETE FROM course_refusals WHERE repository_id = ? AND course_id = ? RETURNING course_id', repo, e.id).length) {
      this.c.notifications.closeCore(repo, 'baton.course-refused', e.id);
    }
    // Immutable: a schema already held has the same digest (schemaViolations), so it is kept.
    for (const x of e.schemas) {
      this.c.store.exec(`INSERT OR IGNORE INTO course_schemas (repository_id, id, course_id, digest, schema_json, posted_at, snapshot_sha) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        repo, x.id, e.id, x.digest, JSON.stringify(x.schema), now, sha);
    }
  }

  /** Apply an in-place candidate, or authorize its exact registry on a fresh sync. */
  applyRefused(repo: string, id: string, version: number, sha: string, now: number) {
    const pending = this.rows<{ retry_json: string; head: string | null }>(`SELECT f.retry_json, h.sha AS head
      FROM course_refusals f JOIN board_head h ON h.repository_id = f.repository_id
      WHERE f.repository_id = ? AND f.course_id = ? AND f.version = ? AND f.snapshot_sha = ? AND f.retry_json IS NOT NULL`, repo, id, version, sha)[0];
    if (pending) {
      const retry = JSON.parse(pending.retry_json) as RegistryRetry;
      if (retry.head !== pending.head) throw new BatonError('conflict', 'the board advanced since the capability refusal');
      this.c.store.exec('UPDATE course_refusals SET retry_json = ? WHERE repository_id = ? AND course_id = ?',
        JSON.stringify({ ...retry, approved: true }), repo, id);
      return 'pending-sync';
    }
    const row = this.rows<{ candidate_json: string }>(`SELECT f.candidate_json FROM course_refusals f
      JOIN board_head h ON h.repository_id = f.repository_id AND h.sha = f.snapshot_sha
      WHERE f.repository_id = ? AND f.course_id = ? AND f.version = ? AND f.snapshot_sha = ? AND f.candidate_json IS NOT NULL`, repo, id, version, sha)[0];
    if (!row) throw new BatonError('conflict', 'no current capability refusal matches that course, version and snapshot');
    const e = JSON.parse(row.candidate_json) as RegistryEntry;
    const types = arenaCapabilityTypes(this.c.store, repo);
    const violations = this.ownViolations(repo, e, types == null ? undefined : parseCapabilityTypes(types), { steps: POST_STATES_MAX });
    if (!violations.length) violations.push(...this.refViolations(e, (name) =>
      (e.schemas.find((x) => x.id === name)?.schema as Schema | undefined) ?? this.schema(repo, name)));
    if (violations.length) throw new BatonError('conflict', `course no longer passes validation: ${storedViolations(violations)[0].message}`);
    this.write(repo, e, sha, now);
    return 'applied';
  }

  /** Failed board posts keep diagnostics and, for coordinated fleet refusals, a registry digest. */
  recordRefusals(repo: string, sha: string, now: number, refusals: readonly CourseRefusal[], registry: RegistryEntry[] = [], retry?: RegistryRetry): void {
    for (const { id, version, violations, stranded } of refusals) {
      this.c.store.exec(
        `INSERT INTO course_refusals (repository_id, course_id, version, snapshot_sha, refused_at, violations, candidate_json, retry_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (repository_id, course_id) DO UPDATE SET version = excluded.version, snapshot_sha = excluded.snapshot_sha,
           refused_at = excluded.refused_at, violations = excluded.violations, candidate_json = excluded.candidate_json, retry_json = excluded.retry_json`,
        repo, id, version, sha, now, JSON.stringify(storedViolations(violations)),
        stranded && registry.length ? JSON.stringify(registry.find((e) => e.id === id)) : null,
        stranded && retry ? JSON.stringify(retry) : null);
      this.c.notifications.notifyCore(repo, 'baton.course-refused', id, { course: id, version, ...(stranded ? { stranded: stranded.slice(0, REFUSAL_VIOLATIONS_MAX) } : {}) },
        { severity: stranded ? 'high' : 'normal' });
    }
  }

  /**
   * R-BTN-108's rules for one course's own schemas, as course-file violations (rule `schema`):
   * each named `<course>:` for this course, never `std:`; within its size; the same digest as
   * any version Baton holds.
   */
  private ownSchemaViolations(repo: string, e: RegistryEntry, meter: { steps: number }): CourseViolation[] {
    const out: CourseViolation[] = [];
    const v = (path: string, message: string) => out.push({ rule: 'schema', path, message });
    for (const x of e.schemas) {
      const p = parseSchemaId(x.id)!;
      if (p.prefix === 'std') { v(`schemas.${x.id}`, `${x.id}: std: schemas come only from Baton's library`); continue; }
      if (p.prefix !== e.id) { v(`schemas.${x.id}`, `${x.id}: a course posts only its own schemas, ${e.id}:<name>@<n>`); continue; }
      if (x.oversized) { v(`schemas.${x.id}`, `${x.id}: a schema is at most ${SCHEMA_MAX_BYTES} bytes`); continue; }
      const held = this.rows<{ digest: string }>('SELECT digest FROM course_schemas WHERE repository_id = ? AND id = ?', repo, x.id)[0];
      if (held && held.digest !== x.digest) { v(`schemas.${x.id}`, `${x.id}: a schema version is immutable; this digest differs from the one held — post a new version`); continue; }
      // The subset, once per post: the reference fixpoint below never re-checks it (2-r2-1).
      for (const f of checkSchema(x.schema, meter)) v(`schemas.${x.id}${f.path ? `.${f.path}` : ''}`, `${x.id}: ${f.message}`);
    }
    return out;
  }

  /**
   * The rest of R-BTN-108 for a course whose own schemas passed: each inside the subset; every
   * `$ref` and `x-baton-base` resolving through `resolve` (the repository's held schemas, the
   * schemas this post carries for courses it accepts, and the library), with no cycle; and every
   * schema the file's outputs and entries name, resolvable the same way.
   */
  private refViolations(e: RegistryEntry, resolve: (id: string) => Schema | null): CourseViolation[] {
    const out: CourseViolation[] = [];
    const v = (path: string, message: string) => out.push({ rule: 'schema', path, message });
    const posted = Object.fromEntries(e.schemas.map((x) => [x.id, x.schema]));
    for (const f of checkSchemaSet(posted, resolve, { subset: false })) v(`schemas.${f.id}${f.path ? `.${f.path}` : ''}`, `${f.id}: ${f.message}`);
    // The schemas the file itself names.
    const c = e.course as { stations?: Record<string, { entry?: { schema: string }[] }>; legs?: Record<string, { outputs?: Record<string, { schema?: string }> }> };
    for (const [sid, st] of Object.entries(c.stations ?? {})) {
      for (const [i, r] of (st.entry ?? []).entries()) if (!resolve(r.schema)) v(`stations.${sid}.entry.${i}.schema`, `${r.schema} is not posted, held or in the std: library`);
    }
    for (const [lid, l] of Object.entries(c.legs ?? {})) {
      for (const [name, o] of Object.entries(l.outputs ?? {})) {
        if (o.schema && !resolve(o.schema)) v(`legs.${lid}.outputs.${name}.schema`, `${o.schema} is not posted, held or in the std: library`);
      }
    }
    return out;
  }

  /** A schema by id for `repo`: the `std:` library's, or the repository's stored one; null when
   *  neither. Core's one resolver (R-BTN-108): to core an id is a string with a digest. */
  schema(repo: string, id: string): Schema | null {
    const std = stdSchema(id);
    if (std) return std;
    const row = this.rows<{ schema_json: string }>('SELECT schema_json FROM course_schemas WHERE repository_id = ? AND id = ?', repo, id)[0];
    return row ? (JSON.parse(row.schema_json) as Schema) : null;
  }

  get(repo: string, id: string): CourseRow | null {
    return this.rows<CourseRow>('SELECT repository_id, id, version, min_runner_version FROM courses WHERE repository_id = ? AND id = ?', repo, id)[0] ?? null;
  }

  /** Every course in force, by repository then id: the dashboard's and rule 9's view. */
  all(): CourseRow[] {
    return this.rows<CourseRow>('SELECT repository_id, id, version, min_runner_version FROM courses ORDER BY repository_id, id');
  }

  /** Needs you (R-BTN-69): each refused course file, the one in force staying. */
  refusals() {
    return this.rows<{ repository_id: string; course_id: string; version: number; snapshot_sha: string; refused_at: number; violations: string }>(
      'SELECT repository_id, course_id, version, snapshot_sha, refused_at, violations FROM course_refusals ORDER BY repository_id, course_id')
      .map((r) => ({ ...r, violations: JSON.parse(r.violations) as CourseViolation[] }));
  }
}
