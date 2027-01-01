// R-BTN-107 / S-BTN-506. Pure contract; no live settings or claim/result hooks.
import { validate, type Schema } from '../shared/schema.mjs';

const sources = {
  context_freshness: ['declaration', 'instrument'],
  model_family: ['declaration', 'instrument'],
  isolation: ['instrument'],
  credential_separation: ['baton'],
  administrative_control: ['instrument'],
} as const;
export type ExecutionDimension = keyof typeof sources;
const dimensions = Object.keys(sources) as ExecutionDimension[];
const preferences = ['different_model_family', 'lower_cost', 'more_quota', 'reuse_checkout'] as const;
type Preference = typeof preferences[number];
type Minimum = { source: typeof sources[ExecutionDimension][number]; instruments?: readonly string[] };
type Minimums = Partial<Record<ExecutionDimension, Minimum>>;
type Layer = { version: 1; requirements?: Minimums; preferences?: readonly Preference[] };
export type ExecutionPlan = { version: 1; requirements: Minimums; preferences: readonly Preference[] };

const closed = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: 'object', additionalProperties: false, properties, required });
const layerSchema = closed({
  version: { const: 1 },
  requirements: closed(Object.fromEntries(dimensions.map((dimension) => [dimension, closed({
    source: { enum: sources[dimension] },
    ...(dimension === 'credential_separation' ? {} : { instruments: {
      type: 'array', minItems: 1, maxItems: 32, items: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9._:/-]+$' },
    } }),
  }, ['source'])]))),
  preferences: { type: 'array', maxItems: preferences.length, items: { enum: preferences } },
}, ['version']);
const schemaId = 'std:execution-requirements@1';

function parseLayer(raw: unknown) {
  if (raw === undefined) return { layer: { version: 1 } as Layer } as const;
  if (raw && typeof raw === 'object' && 'version' in raw && Number.isInteger(raw.version) && raw.version !== 1) {
    return { reason: 'unsupported-version' } as const;
  }
  const faults = validate(raw, schemaId, (id) => id === schemaId ? layerSchema : null);
  if (faults.length) return { reason: 'invalid-layer', path: faults[0].path } as const;
  const layer = raw as Layer;
  const misplaced = dimensions.find((key) => {
    const min = layer.requirements?.[key];
    return min?.instruments !== undefined && min.source !== 'instrument';
  });
  if (misplaced) return { reason: 'invalid-layer', path: `/requirements/${misplaced}/instruments` } as const;
  return { layer } as const;
}

/** Bound plans are server-owned snapshots of applicable obligations, not caller grants. */
export function resolveExecutionRequirements(input: { course?: unknown; arena?: unknown; bound?: readonly unknown[] }) {
  const course = parseLayer(input.course);
  if (!course.layer) return { ok: false, layer: 'course', ...course } as const;
  const arena = parseLayer(input.arena);
  if (!arena.layer) return { ok: false, layer: 'arena', ...arena } as const;
  const layers = [course.layer, arena.layer];
  for (const [index, raw] of (input.bound ?? []).entries()) {
    const bound = parseLayer(raw ?? null);
    if (!bound.layer) return { ok: false, layer: 'bound', index, ...bound } as const;
    layers.push(bound.layer);
  }
  const requirements: Minimums = {};
  for (const dimension of dimensions) {
    const mins = layers.flatMap((layer) => layer.requirements?.[dimension] ?? []);
    if (!mins.length) continue;
    const source = mins.find((min) => min.source === 'instrument')?.source ?? mins[0].source;
    const lists = mins.flatMap((min) => min.instruments ? [min.instruments] : []);
    const instruments = lists.length ? [...new Set(lists[0])].filter((id) => lists.every((list) => list.includes(id))).sort() : undefined;
    if (instruments?.length === 0) return { ok: false, reason: 'incompatible-requirements', dimension } as const;
    requirements[dimension] = instruments ? { source, instruments } : { source };
  }
  return { ok: true, plan: { version: 1, requirements,
    preferences: [...new Set([...arena.layer.preferences ?? [], ...course.layer.preferences ?? []])],
  } satisfies ExecutionPlan } as const;
}

/** Exact work identity supplied by trusted history, not chosen by the reporter. */
export interface ExecutionSubject {
  arena: string; ticket: string; course: string; course_version: string; leg: string;
  run: string; attempt: number; pass: string; revision: string;
}
const subjectFields = ['arena', 'ticket', 'course', 'course_version', 'leg', 'run', 'attempt', 'pass', 'revision'] as const;
const sameSubject = (a: ExecutionSubject, b: ExecutionSubject) => subjectFields.every((field) => a[field] === b[field]);
type Proof = { source: 'declaration' | 'instrument' | 'baton'; writer: string };
type Finding = Proof & {
  dimension: ExecutionDimension; subject: ExecutionSubject; comparison: ExecutionSubject;
  policy_version: string; holds: boolean;
};
type Path = { version?: number; support?: Partial<Record<ExecutionDimension, readonly Proof[]>> };
type Attempt = {
  version?: number; subject: ExecutionSubject; policy_version: string;
  comparisons: Partial<Record<ExecutionDimension, readonly ExecutionSubject[]>>;
  findings: readonly Finding[];
};

function acceptsProof(minimum: Minimum, proof: Proof) {
  if (!proof.writer) return false;
  if (proof.source === 'instrument') {
    return minimum.source !== 'baton' && (minimum.instruments?.includes(proof.writer) ?? true);
  }
  return proof.source === minimum.source;
}

/** Support is currently available proof paths, not observations about work already done. */
export function executionAdmission(plan: ExecutionPlan, path: Path) {
  for (const dimension of dimensions) {
    const min = plan.requirements[dimension];
    if (!min) continue;
    if (path.version !== plan.version) return { ok: false, reason: 'unsupported-path' } as const;
    if (!path.support?.[dimension]?.some((proof) => acceptsProof(min, proof))) {
      return { ok: false, reason: 'proof-unavailable', dimension } as const;
    }
  }
  return { ok: true } as const;
}

/** Findings enter here only after writer authentication, current admission and validity checks.
 *  A declaration must be attributed to the subject's reporting runner; it is not admitted
 *  as an instrument just because it arrived on an authenticated channel. */
export function executionResult(plan: ExecutionPlan, attempt: Attempt) {
  const used: { dimension: ExecutionDimension; comparison: ExecutionSubject; proof: Proof }[] = [];
  for (const dimension of dimensions) {
    const minimum = plan.requirements[dimension];
    if (!minimum) continue;
    if (attempt.version !== plan.version) return { ok: false, reason: 'unsupported-path' } as const;
    const comparisons = attempt.comparisons[dimension];
    if (!comparisons?.length) return { ok: false, reason: 'unknown-comparisons', dimension } as const;
    for (const comparison of comparisons) {
      const { subject, policy_version } = attempt;
      if (subject.arena === comparison.arena && subject.run === comparison.run && subject.pass === comparison.pass) {
        return { ok: false, reason: 'self-review', dimension, comparison } as const;
      }
      const matching = attempt.findings.filter((f) => f.dimension === dimension && f.policy_version === policy_version
        && sameSubject(subject, f.subject) && sameSubject(comparison, f.comparison) && acceptsProof(minimum, f));
      const instruments = matching.filter((f) => f.source === 'instrument');
      const best = instruments.length ? instruments : matching;
      const positive = best.filter((f) => f.holds);
      if (!best.length) return { ok: false, reason: 'missing-proof', dimension, comparison } as const;
      if (positive.length !== best.length) {
        return { ok: false, reason: positive.length ? 'conflicting-proof' : 'requirement-not-met', dimension, comparison } as const;
      }
      const { source, writer } = positive[0];
      used.push({ dimension, comparison, proof: { source, writer } });
    }
  }
  return { ok: true, used } as const;
}

/** For eligible options only: compare misses lexicographically (false sorts first).
 *  Unknown preference signals count as misses, not refusals. */
export function executionPreferenceMisses(plan: ExecutionPlan, met: readonly Preference[]) {
  return plan.preferences.map((preference) => ({ preference, missed: !met.includes(preference) }));
}
