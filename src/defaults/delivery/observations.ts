import { canonicalJson } from '../../core/policy';
import { GIT_POINTER, HTTPS_POINTER, HTTPS_POINTER_MAX_LENGTH, POINTER_DIGEST, POINTER_MAX_LENGTH, S3_POINTER } from '../../shared/contractPointerShapes.mjs';
import { validate } from '../../shared/schema.mjs';
import { observationKinds, type ChildRevisionSnapshot, type CurrentExposure, type DeliveryPlan, type EvidencePolicy, type EvidenceRead,
  type ExposureObservation, type Observation, type ObservationKind, type Rollout } from './contract';
import { changeKey, deliveryDigest, pinDeliveryPlan, revisionKey, unique, type PinnedDeliveryPlan } from './plan';
import { deliverySchema, validHealthValue } from './schemas';

export interface ObservationContext {
  pin: PinnedDeliveryPlan;
  policy: EvidencePolicy;
  now: number;
  /** Required for traffic evidence; taken from the independently resolved deployment receipt. */
  rollout?: Rollout;
}
export interface AcceptedObservation {
  observation: Observation;
  writer: string;
  pointer: EvidenceRead['pointer'];
}
export type ObservationReads = Partial<Record<ObservationKind, readonly EvidenceRead[]>>;

const sameRollout = (a: Rollout, b: Rollout): boolean => canonicalJson(a) === canonicalJson(b);
const invalid = (reason: string): never => { throw new Error(`delivery evidence: ${reason}`); };
// Bodies are out-of-line; a compact release can list 32 revisions with 160-character repository names.
const RELEASE_MAX_BYTES = 8 * 1024;
const OBSERVATION_MAX_BYTES = 4 * 1024;
const CHILD_REVISIONS_MAX_BYTES = 24 * 1024;
function parseJson(text: string): unknown {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return invalid('invalid JSON'); }
  // Syntax is already checked. Scan quoted strings whole so braces and colons inside them
  // aren't structure. Compare decoded keys within each object, including objects in arrays.
  const objects: Set<string>[] = [];
  for (const [token, quoted, colon] of text.matchAll(/("(?:[^"\\]|\\[\s\S])*")(\s*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (colon) {
      const keys = objects[objects.length - 1];
      const key: string = JSON.parse(quoted);
      if (keys.has(key)) invalid('duplicate JSON member');
      keys.add(key);
    }
  }
  return value;
}
function decodeBody(body: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body); } catch { return invalid('invalid UTF-8'); }
}

export function isStale(observation: Pick<Observation, 'kind' | 'observedAt'>, plan: DeliveryPlan, now: number): boolean {
  return now - observation.observedAt > plan.inputs[observation.kind].maxAgeMs;
}

function readEnvelope<T extends Pick<Observation, 'kind' | 'observedAt' | 'planDigest'>>(
  read: EvidenceRead, kind: T['kind'], schema: string, plan: DeliveryPlan, context: ObservationContext,
  maxBytes = kind === 'release' ? RELEASE_MAX_BYTES : OBSERVATION_MAX_BYTES,
): T {
  const { source, writer, pointer: { uri, digest }, body } = read;
  const admitted = context.policy.inputs[kind];
  if (source !== plan.inputs[kind].source || source !== admitted.source || !admitted.writers.includes(writer)
      || plan.inputs[kind].maxAgeMs > admitted.maxAgeMs) invalid('source or writer not admitted');
  if (uri.length > POINTER_MAX_LENGTH || !POINTER_DIGEST.test(digest) ||
      !(GIT_POINTER.test(uri) || S3_POINTER.test(uri) || (uri.length <= HTTPS_POINTER_MAX_LENGTH && HTTPS_POINTER.test(uri)))) invalid('invalid pointer');
  if (body.byteLength > maxBytes) invalid('observation body exceeds limit');
  const text = decodeBody(body);
  if (deliveryDigest(text) !== digest) invalid('integrity mismatch');
  const raw = parseJson(text);
  const faults = validate(raw, schema, deliverySchema);
  if (faults.length) invalid(`invalid ${kind} observation at ${faults[0].path || '/'}`);
  const observation = raw as T;
  if (observation.planDigest !== context.pin.digest) invalid('observation belongs to another attempt');
  if (observation.observedAt < plan.startedAt || observation.observedAt > context.now) invalid('observation is outside the attempt clock');
  return observation;
}

export function readChildRevisions(read: EvidenceRead, plan: DeliveryPlan, context: ObservationContext): ChildRevisionSnapshot {
  return readEnvelope<ChildRevisionSnapshot>(read, 'forge', 'delivery:child-revisions@1', plan, context, CHILD_REVISIONS_MAX_BYTES);
}

export function readCurrentExposure(read: EvidenceRead, plan: DeliveryPlan, context: ObservationContext): CurrentExposure {
  const observation = readEnvelope<CurrentExposure>(read, 'exposure', 'delivery:current-exposure@1', plan, context);
  if (observation.environment !== plan.environment || !unique(observation.serving)
      || observation.serving.some((cohort) => !plan.audience.includes(cohort))) invalid('exposure belongs to another target or audience');
  return observation;
}

function readObservation(read: EvidenceRead, kind: ObservationKind, plan: DeliveryPlan, context: ObservationContext): AcceptedObservation {
  const observation = readEnvelope<Observation>(read, kind, `delivery:${kind}@1`, plan, context);
  const { writer, pointer: { uri, digest } } = read;
  if (observation.kind === 'forge') {
    if (!plan.requiredChanges.some(({ id, repository }) => id === observation.requirement && repository === observation.change.repository)) {
      invalid('unrequested forge change');
    }
  } else if (observation.kind === 'release') {
    if (!unique(observation.revisions.map(revisionKey))) invalid('ambiguous release membership');
  } else {
    const { now } = context;
    const fresh = (at: number) => at >= plan.startedAt && at <= now && now - at <= plan.inputs[kind].maxAgeMs;
    if (!context.rollout || !sameRollout(context.rollout, observation.rollout) || observation.environment !== plan.environment
        || !plan.audience.includes(observation.cohort)) invalid('sample belongs to another rollout or audience');
    const { from, to } = observation.window;
    if (from < plan.startedAt || from >= to || to > observation.observedAt || !fresh(to)) invalid('invalid or stale sample window');
    if (observation.kind === 'exposure') {
      const { replacement, rollout, state, eligibleRequests, servedRequests } = observation;
      if (servedRequests > eligibleRequests || (state === 'superseded') !== (replacement !== null)
          || (replacement && replacement.id === rollout.id && replacement.generation <= rollout.generation)) invalid('inconsistent exposure');
    } else if (observation.kind === 'functional') {
      if (observation.check !== plan.functional.id || observation.passed > observation.runs) invalid('inconsistent functional sample');
    } else {
      const check = plan.health.find((item) => item.id === observation.check);
      if (!check || check.unit !== observation.unit || !validHealthValue(observation.value, observation.unit)) invalid('inconsistent health sample or unit');
    }
  }
  return { observation, writer, pointer: { uri, digest } };
}

function checkConflicts(records: AcceptedObservation[]): void {
  const changes = new Map<string, string>();
  const manifests = new Map<string, string>();
  const streams = new Map<string, (ExposureObservation | Extract<Observation, { check: string }>)[]>();
  for (const { observation: item } of records) {
    if (item.kind === 'forge') {
      const key = changeKey({ repository: item.change.repository, id: item.requirement });
      if (changes.has(key) && changes.get(key) !== item.change.revision) invalid('conflicting forge revisions');
      changes.set(key, item.change.revision);
    } else if (item.kind === 'release') {
      const key = canonicalJson(item.artifact);
      const revisions = canonicalJson(item.revisions.map(revisionKey).sort());
      if (manifests.has(key) && manifests.get(key) !== revisions) invalid('conflicting release membership');
      manifests.set(key, revisions);
    } else if ('window' in item) {
      const key = canonicalJson([item.kind, item.cohort, 'check' in item ? item.check : null]);
      const stream = streams.get(key) ?? [];
      stream.push(item);
      streams.set(key, stream);
    }
  }
  const exposure = new Map<string, ExposureObservation[]>();
  for (const stream of streams.values()) {
    stream.sort((a, b) => a.window.from - b.window.from);
    for (let i = 1; i < stream.length; i++) {
      const previous = stream[i - 1];
      if (previous.window.to > stream[i].window.from || (previous.kind === 'exposure' && previous.state !== 'active')) {
        invalid('overlapping samples or observations after a terminal exposure');
      }
    }
    const first = stream[0];
    if (first.kind === 'exposure') exposure.set(first.cohort, stream as ExposureObservation[]);
  }
  for (const { observation: item } of records) {
    if (item.kind !== 'functional' && item.kind !== 'health') continue;
    // Exposure streams are already sorted and checked for overlaps and terminal state.
    let coveredUntil = item.window.from;
    for (const sample of exposure.get(item.cohort) ?? []) {
      if (sample.window.to <= coveredUntil) continue;
      if (sample.window.from > coveredUntil || sample.servedRequests === 0) break;
      coveredUntil = sample.window.to;
      if (coveredUntil >= item.window.to) break;
    }
    if (coveredUntil < item.window.to) invalid('sample lacks matching exposure coverage');
  }
}

export function readPinnedDeliveryPlan(context: Pick<ObservationContext, 'pin' | 'policy'>): DeliveryPlan {
  const raw = parseJson(context.pin.canonical);
  if (pinDeliveryPlan(raw, context.policy, context.pin.digest).canonical !== context.pin.canonical) invalid('noncanonical plan pin');
  return raw as DeliveryPlan;
}

/** An empty, partial or terminal set can be sound evidence. Acceptance is not delivery success. */
export function validateDeliveryObservations(reads: ObservationReads, context: ObservationContext): AcceptedObservation[] {
  const plan = readPinnedDeliveryPlan(context);
  const accepted = readObservations(reads, context, plan);
  if (accepted.some(({ observation }) => isStale(observation, plan, context.now))) invalid('observation is stale');
  return accepted;
}

/** Check the entire release batch for contradictions before classifying its freshness. */
export function readReleaseObservations(release: readonly EvidenceRead[], plan: DeliveryPlan, context: ObservationContext) {
  return readObservations({ release }, context, plan);
}

function readObservations(reads: ObservationReads, context: ObservationContext, plan: DeliveryPlan): AcceptedObservation[] {
  if (!Number.isSafeInteger(context.now) || context.now < plan.startedAt || context.now > plan.deadline) invalid('outside the attempt clock');
  if (context.rollout && validate(context.rollout, 'delivery:rollout@1', deliverySchema).length) invalid('invalid rollout subject');
  const seen = new Map<string, AcceptedObservation>();
  for (const kind of observationKinds) {
    const items = reads[kind] ?? [];
    if (items.length > 64) invalid('too many observations');
    for (const read of items) {
      const record = readObservation(read, kind, plan, context);
      const key = `${kind}/${record.observation.id}`;
      const previous = seen.get(key);
      if (previous && (previous.pointer.digest !== record.pointer.digest || previous.writer !== record.writer
          || previous.pointer.uri !== record.pointer.uri)) invalid('conflicting observation id');
      if (!previous) seen.set(key, record);
    }
  }
  const accepted = [...seen.values()];
  checkConflicts(accepted);
  return accepted;
}
