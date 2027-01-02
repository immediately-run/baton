import { validate } from '../../shared/schema.mjs';
import type { DeliveryPlan, EvidencePolicy, EvidenceRead, EvidenceReader, RolloutObservationTarget, Window } from './contract';
import { readPinnedDeliveryPlan, StaleDeliveryEvidence, validateDeliveryObservations, type AcceptedObservation, type ObservationReads } from './observations';
import type { PinnedDeliveryPlan } from './plan';
import { deliverySchema, MAX_BASIS_POINTS } from './schemas';

const trafficKinds = ['exposure', 'functional', 'health'] as const;
const MAX_REFERENCES = 8;
const MAX_POLL_INTERVAL_MS = 60_000;

type Reason = 'window-open' | 'insufficient-exposure' | 'incomplete-functional' | 'incomplete-health'
  | 'failed-journey' | 'breached-health-limit' | 'rollout-stopped' | 'rollout-superseded'
  | 'invalid-attempt' | 'window-does-not-fit' | 'deadline-elapsed' | 'stale-evidence' | 'invalid-evidence' | 'read-unavailable';

interface Details {
  reasons: readonly Reason[];
  references: readonly EvidenceRead['pointer'][];
  referencesTruncated: boolean;
}
export type RolloutEvaluation = Details & (
  | { status: 'still-waiting'; nextObservationAt: number }
  | { status: 'passed' | 'failed' | 'decision-required'; nextObservationAt: null }
);

export interface RolloutEvaluationContext {
  pin: PinnedDeliveryPlan;
  policy: EvidencePolicy;
  target: RolloutObservationTarget;
  now: number;
}

function details(reasons: Reason[], records: AcceptedObservation[] = []): Details {
  const pointers = new Map(records.map(({ pointer }) => [`${pointer.digest}/${pointer.uri}`, pointer]));
  const references = [...pointers.keys()].sort().slice(0, MAX_REFERENCES).map((key) => pointers.get(key)!);
  return { reasons, references, referencesTruncated: pointers.size > MAX_REFERENCES };
}

function decision(reason: Reason): RolloutEvaluation {
  return { status: 'decision-required', nextObservationAt: null, ...details([reason]) };
}

interface PreparedRollout { plan: DeliveryPlan; window: Window }

function prepare({ pin, policy, target, now }: RolloutEvaluationContext): PreparedRollout | RolloutEvaluation {
  let plan: DeliveryPlan;
  try { plan = readPinnedDeliveryPlan(pin, policy); } catch { return decision('invalid-attempt'); }
  const from = target.startedAt;
  if (!Number.isSafeInteger(from) || from < plan.startedAt || !Number.isSafeInteger(now) || now < from
      || validate(target.rollout, 'delivery:rollout@1', deliverySchema).length) return decision('invalid-attempt');
  if (now > plan.deadline) return decision('deadline-elapsed');
  if (plan.deadline - from < plan.windowMs) return decision('window-does-not-fit');
  return { plan, window: { from, to: from + plan.windowMs } };
}

function pending(plan: DeliveryPlan, window: Window, now: number, info: Details): RolloutEvaluation {
  if (now === plan.deadline) return { status: 'decision-required', nextObservationAt: null, ...info };
  const cadence = Math.max(1, Math.min(MAX_POLL_INTERVAL_MS, Math.floor(plan.windowMs / 4)));
  const nextObservationAt = now + Math.min(cadence, plan.deadline - now, now < window.to ? window.to - now : Infinity);
  return { status: 'still-waiting', nextObservationAt, ...info };
}

// The validator already rules out overlaps. Boundary-crossing aggregates are never prorated.
function covers(samples: readonly { window: Window }[], window: Window): boolean {
  let cursor = window.from;
  for (const sample of samples.toSorted((a, b) => a.window.from - b.window.from)) {
    if (sample.window.from !== cursor) return false;
    cursor = sample.window.to;
  }
  return cursor === window.to;
}

function sum<T>(samples: readonly T[], count: (sample: T) => number): bigint {
  return samples.reduce((total, sample) => total + BigInt(count(sample)), 0n);
}

function evaluate(reads: ObservationReads, context: RolloutEvaluationContext, { plan, window }: PreparedRollout, readUnavailable = false): RolloutEvaluation {
  const { now, target } = context;
  let accepted: AcceptedObservation[];
  try {
    accepted = validateDeliveryObservations(reads, { ...context, rollout: target.rollout });
  } catch (error) {
    const reason = error instanceof StaleDeliveryEvidence ? 'stale-evidence' : 'invalid-evidence';
    return pending(plan, window, now, details(readUnavailable ? [reason, 'read-unavailable'] : [reason]));
  }

  const failures = new Map<Reason, AcceptedObservation[]>();
  const fail = (reason: Reason, record: AcceptedObservation) => {
    const records = failures.get(reason) ?? [];
    records.push(record);
    failures.set(reason, records);
  };
  const inWindow = accepted.filter((record) => {
    const item = record.observation;
    if (item.kind === 'exposure' && item.state !== 'active') fail(item.state === 'stopped' ? 'rollout-stopped' : 'rollout-superseded', record);
    if (!('window' in item) || item.window.from < window.from || item.window.to > window.to) return false;
    if (item.kind === 'functional' && item.passed < item.runs) fail('failed-journey', record);
    if (item.kind === 'health') {
      const { comparison, threshold } = plan.health.find(({ id }) => id === item.check)!;
      if (comparison === 'at-most' ? item.value > threshold : item.value < threshold) fail('breached-health-limit', record);
    }
    return true;
  });
  if (failures.size) return { status: 'failed', nextObservationAt: null,
    ...details([...failures.keys()].sort(), [...failures.values()].flat()) };
  if (readUnavailable) return pending(plan, window, now, details(['read-unavailable']));

  const reasons = new Set<Reason>();
  if (now < window.to) reasons.add('window-open');
  const observations = inWindow.map(({ observation }) => observation);
  const exposureSamples = observations.filter((item) => item.kind === 'exposure');
  const functionalSamples = observations.filter((item) => item.kind === 'functional');
  const healthSamples = observations.filter((item) => item.kind === 'health');
  for (const cohort of plan.audience) {
    const exposure = exposureSamples.filter((item) => item.cohort === cohort);
    const served = sum(exposure, (item) => item.servedRequests);
    const eligible = sum(exposure, (item) => item.eligibleRequests);
    if (!covers(exposure.filter((item) => item.servedRequests > 0), window) || served < BigInt(plan.exposure.minRequests)
        || served * BigInt(MAX_BASIS_POINTS) < eligible * BigInt(plan.exposure.minCoverageBps)) reasons.add('insufficient-exposure');
    const functional = functionalSamples.filter((item) => item.cohort === cohort);
    if (sum(functional, (item) => item.passed) < BigInt(plan.functional.minRuns)) reasons.add('incomplete-functional');
    for (const check of plan.health) {
      const health = healthSamples.filter((item) => item.cohort === cohort && item.check === check.id);
      if (!covers(health, window) || sum(health, (item) => item.samples) < BigInt(check.minSamples)) reasons.add('incomplete-health');
    }
  }
  const info = details([...reasons].sort(), inWindow);
  return reasons.size ? pending(plan, window, now, info) : { status: 'passed', nextObservationAt: null, ...info };
}

/** Use the retained pin and receipt/start from course state, never from a fresh ticket read. */
export function evaluateRollout(reads: ObservationReads, context: RolloutEvaluationContext): RolloutEvaluation {
  const prepared = prepare(context);
  return 'status' in prepared ? prepared : evaluate(reads, context, prepared);
}

/** The deployment supplies the authenticated reader; it accounts for terminal state even outside the window. */
export async function observeRollout(reader: EvidenceReader, context: RolloutEvaluationContext): Promise<RolloutEvaluation> {
  const prepared = prepare(context);
  if ('status' in prepared) return prepared;
  const { plan, window } = prepared;
  const { pin, target, now } = context;
  const results = await Promise.allSettled(trafficKinds.map(async (kind) => [kind, await reader.read({
    kind, planDigest: pin.digest, source: plan.inputs[kind].source, observation: { rollout: target.rollout, window, asOf: now },
  })] as const));
  const reads: ObservationReads = {};
  let readUnavailable = false;
  for (const result of results) {
    if (result.status === 'rejected') {
      readUnavailable = true;
      continue;
    }
    const [kind, items] = result.value;
    reads[kind] = items;
  }
  // Neither journey nor health can establish a failure without matching exposure.
  if (reads.exposure === undefined) return pending(plan, window, now, details(['read-unavailable']));
  return evaluate(reads, context, prepared, readUnavailable);
}
