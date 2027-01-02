import { canonicalJson, sha256HexSync } from '../../core/policy';
import { validate } from '../../shared/schema.mjs';
import { observationKinds, type DeliveryPlan, type EvidencePolicy, type RequiredChange, type Revision } from './contract';
import { deliverySchema, MAX_OBSERVATIONS_PER_KIND, validHealthValue } from './schemas';

export const deliveryDigest = (text: string): string => `sha256:${sha256HexSync(text)}`;
export const revisionKey = ({ repository, revision }: Revision): string => `${repository}@${revision}`;
export const changeKey = ({ repository, id }: RequiredChange): string => `${repository}@${id}`;
export const unique = (keys: readonly string[]): boolean => new Set(keys).size === keys.length;
const sorted = <T>(items: readonly T[], key: (item: T) => string) => items.toSorted((a, b) => {
  const x = key(a), y = key(b);
  return x < y ? -1 : x > y ? 1 : 0;
});

export interface PinnedDeliveryPlan {
  readonly canonical: string;
  readonly digest: string;
}

/** Host supplies the approved policy snapshot, and may pin only after authorizing the attempt.
 * On retry, supply the digest retained with the original attempt, not a digest from ticket text. */
export function pinDeliveryPlan(raw: unknown, policy: EvidencePolicy, retainedDigest?: string): PinnedDeliveryPlan {
  const faults = validate(raw, 'delivery:plan@1', deliverySchema);
  if (faults.length) throw new Error(`invalid delivery plan at ${faults[0].path || '/'}`);
  const plan = raw as DeliveryPlan;
  // The shared schema walker visits present array entries only; a pin must have JSON arrays.
  for (const [path, items] of Object.entries({ audience: plan.audience, requiredChanges: plan.requiredChanges,
    requiredRevisions: plan.requiredRevisions, health: plan.health, 'exception/choices': plan.exception.choices })) {
    for (let i = 0; i < items.length; i++) {
      if (!Object.hasOwn(items, i)) throw new Error(`invalid delivery plan at /${path}/${i}: sparse array`);
    }
  }
  if (plan.deadline - plan.startedAt < plan.windowMs) throw new Error('delivery window does not fit before deadline');
  if (!unique(plan.audience) || !unique(plan.requiredChanges.map(changeKey)) || !unique(plan.requiredRevisions.map(revisionKey)) || !unique(plan.health.map((check) => check.id))
      || !unique(plan.exception.choices)) throw new Error('delivery plan has duplicate set members');
  if (plan.health.some((check) => !validHealthValue(check.threshold, check.unit))) throw new Error('invalid health threshold');
  if (plan.audience.length * plan.health.length > MAX_OBSERVATIONS_PER_KIND) {
    throw new Error('delivery plan exceeds the health observation budget');
  }
  if (plan.policy !== policy.id || plan.environment !== policy.environment || plan.audience.some((cohort) => !policy.audience.includes(cohort))
      || plan.exception.route !== policy.exception.route || plan.exception.authority !== policy.exception.authority
      || plan.exception.choices.some((choice) => !policy.exception.choices.includes(choice))) throw new Error('delivery scope or exception is not admitted');
  for (const kind of observationKinds) {
    const { source, maxAgeMs } = plan.inputs[kind];
    const admitted = policy.inputs[kind];
    if (source !== admitted.source || maxAgeMs > admitted.maxAgeMs || !admitted.writers.length) {
      throw new Error(`delivery evidence input is not admitted: ${kind}`);
    }
  }
  const canonical = canonicalJson({ ...plan, audience: plan.audience.toSorted(),
    requiredChanges: sorted(plan.requiredChanges, changeKey), requiredRevisions: sorted(plan.requiredRevisions, revisionKey), health: sorted(plan.health, (check) => check.id),
    exception: { ...plan.exception, choices: plan.exception.choices.toSorted() } });
  const digest = deliveryDigest(canonical);
  if (retainedDigest !== undefined && digest !== retainedDigest) throw new Error('delivery plan changed: authorize a new attempt');
  return Object.freeze({ canonical, digest });
}
