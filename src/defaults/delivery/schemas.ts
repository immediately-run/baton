import type { Schema } from '../../shared/schema.mjs';
import { exceptionChoices, healthUnits, observationKinds, type ObservationKind } from './contract';

const object = (properties: Record<string, Schema>): Schema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const enumeration = (values: readonly string[]): Schema => ({ type: 'string', enum: [...values] });
const array = (items: Schema, maxItems: number, minItems = 1): Schema => ({ type: 'array', items, minItems, maxItems });
const integer = (minimum: number, maximum = Number.MAX_SAFE_INTEGER): Schema => ({ type: 'integer', minimum, maximum });
const token = { type: 'string', maxLength: 80, pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$' };
const digest = { type: 'string', maxLength: 71, pattern: '^sha256:[0-9a-f]{64}$' };
const version = { type: 'integer', const: 1 };
const time = integer(0);
const positive = integer(1);
const MAX_BASIS_POINTS = 10_000;
const unit = enumeration(healthUnits);
const repository = { type: 'string', maxLength: 160, pattern: '^[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*$' };
const oid = { type: 'string', maxLength: 40, pattern: '^[0-9a-f]{40}$' };
const revision = object({ repository, revision: oid });
const artifact = object({ name: token, digest });
const rollout = object({ id: token, generation: positive, artifact });
const input = object({ source: token, maxAgeMs: positive });

const plan = object({
  version, attempt: token, startedAt: time, policy: token, environment: token, audience: array(token, 16),
  requiredChanges: array(object({ repository, id: token }), 16), requiredRevisions: array(revision, 16, 0),
  exposure: object({ minRequests: positive, minCoverageBps: integer(1, MAX_BASIS_POINTS) }),
  functional: object({ id: token, minRuns: positive }),
  health: array(object({ id: token, unit, comparison: enumeration(['at-most', 'at-least']), threshold: time, minSamples: positive }), 16),
  windowMs: positive, deadline: time,
  exception: object({ route: token, authority: token, choices: array(enumeration(exceptionChoices), exceptionChoices.length) }),
  inputs: object(Object.fromEntries(observationKinds.map((kind) => [kind, input]))),
});
const envelope = (kind: ObservationKind) => ({ version, kind: { const: kind }, id: token, planDigest: digest, observedAt: time });
const sample = (kind: 'exposure' | 'functional' | 'health') => ({
  ...envelope(kind), environment: token, cohort: token, rollout, window: object({ from: time, to: time }),
});
const forge = { ...envelope('forge'), requirement: token, change: revision };
const childRevision = object({ requirement: token, change: revision,
  pullRequest: { ...object({ repository, number: positive, boundHead: oid, mergedHead: oid }), type: ['object', 'null'] } });

export const deliverySchemas = {
  'delivery:plan@1': plan,
  'delivery:rollout@1': rollout,
  'delivery:forge@1': object(forge),
  'delivery:child-revisions@1': object({ ...envelope('forge'), invocation: token, child: token,
    repository, complete: { const: true }, revisions: array(childRevision, 32) }),
  'delivery:release@1': object({ ...envelope('release'), artifact, revisions: array(revision, 32) }),
  'delivery:current-exposure@1': object({ ...envelope('exposure'), environment: token, serving: array(token, 16, 0), rollout }),
  'delivery:exposure@1': object({ ...sample('exposure'), eligibleRequests: time, servedRequests: time,
    state: enumeration(['active', 'stopped', 'superseded']), replacement: { ...rollout, type: ['object', 'null'] } }),
  'delivery:functional@1': object({ ...sample('functional'), check: token, runs: positive, passed: time }),
  'delivery:health@1': object({ ...sample('health'), check: token, unit, samples: positive, value: time }),
};

export function deliverySchema(id: string): Schema | null {
  return Object.hasOwn(deliverySchemas, id) ? deliverySchemas[id as keyof typeof deliverySchemas] : null;
}

export function validHealthValue(value: number, unit: string): boolean {
  return unit !== 'basis-points' || value <= MAX_BASIS_POINTS;
}
