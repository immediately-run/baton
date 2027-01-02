import { observationKinds, type DeliveryPlan, type EvidencePolicy, type EvidenceRead, type Observation, type ObservationKind } from '../../src/defaults/delivery/contract';
import { deliveryDigest, pinDeliveryPlan } from '../../src/defaults/delivery/plan';

export function evidenceRead<T extends Pick<Observation, 'kind' | 'id'>>(observation: T, text = JSON.stringify(observation)): EvidenceRead {
  return {
    source: `${observation.kind}-source`, writer: `${observation.kind}-writer`,
    pointer: { uri: `https://evidence.example.test/${observation.kind}/${observation.id}`, digest: deliveryDigest(text) },
    body: new TextEncoder().encode(text),
  };
}

export function deliveryFixture() {
  const revisions = [{ repository: 'shop/checkout', revision: '1'.repeat(40) }, { repository: 'shop/search', revision: '2'.repeat(40) }];
  const inputs = <T>(make: (kind: ObservationKind) => T) => Object.fromEntries(observationKinds.map((kind) => [kind, make(kind)])) as Record<ObservationKind, T>;
  const plan: DeliveryPlan = {
    version: 1, attempt: 'attempt-1', startedAt: 1000, policy: 'prod-v3', environment: 'prod', audience: ['north', 'south'],
    requiredChanges: revisions.map(({ repository }, i) => ({ repository, id: `change-${i}` })), requiredRevisions: revisions,
    exposure: { minRequests: 60, minCoverageBps: 2500 }, functional: { id: 'buy', minRuns: 2 },
    health: [{ id: 'errors', unit: 'basis-points', comparison: 'at-most', threshold: 100, minSamples: 60 }],
    windowMs: 200, deadline: 2000, exception: { route: 'delivery-oncall', authority: 'release-operator', choices: ['park', 'rollback', 'new-attempt'] },
    inputs: inputs((kind) => ({ source: `${kind}-source`, maxAgeMs: 400 })),
  };
  const policy: EvidencePolicy = {
    id: plan.policy, environment: plan.environment, audience: [...plan.audience],
    exception: { ...plan.exception, choices: [...plan.exception.choices] },
    inputs: inputs((kind) => ({ ...plan.inputs[kind], writers: [`${kind}-writer`] })),
  };
  const pin = pinDeliveryPlan(plan, policy);
  const artifact = { name: 'storefront', digest: `sha256:${'a'.repeat(64)}` };
  const rollout = { id: 'rollout-7', generation: 1, artifact };
  const envelope = { version: 1, planDigest: pin.digest, observedAt: 1360 } as const;
  const sample = { ...envelope, environment: plan.environment, cohort: 'north', rollout, window: { from: 1120, to: 1340 } };
  const observations = {
    forge: { ...envelope, kind: 'forge', id: 'forge-1', requirement: 'change-0', change: revisions[0] },
    release: { ...envelope, kind: 'release', id: 'release-1', artifact, revisions },
    exposure: { ...sample, kind: 'exposure', id: 'exposure-1', eligibleRequests: 120, servedRequests: 80, state: 'active', replacement: null },
    functional: { ...sample, kind: 'functional', id: 'functional-1', check: 'buy', runs: 5, passed: 5 },
    health: { ...sample, kind: 'health', id: 'health-1', check: 'errors', samples: 80, unit: 'basis-points', value: 10 },
  } satisfies Record<ObservationKind, Observation>;
  return { plan, policy, pin, rollout, observations, context: { pin, policy, rollout, now: 1380 },
    reads: inputs((kind) => [evidenceRead(observations[kind])]) };
}
