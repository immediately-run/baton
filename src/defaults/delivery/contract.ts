export const observationKinds = ['forge', 'release', 'exposure', 'functional', 'health'] as const;
export type ObservationKind = typeof observationKinds[number];
export const healthUnits = ['count', 'ms', 'basis-points'] as const;
export type HealthUnit = typeof healthUnits[number];
export const exceptionChoices = ['park', 'stop', 'rollback', 'new-attempt'] as const;
export type ExceptionChoice = typeof exceptionChoices[number];

export interface Revision { repository: string; revision: string }
export interface RequiredChange { repository: string; id: string }
export interface Artifact { name: string; digest: string }
export interface Rollout { id: string; generation: number; artifact: Artifact }
export interface Window { from: number; to: number }
export interface HealthCheck {
  id: string;
  unit: HealthUnit;
  comparison: 'at-most' | 'at-least';
  threshold: number;
  minSamples: number;
}

export interface DeliveryPlan {
  version: 1;
  attempt: string;
  startedAt: number;
  policy: string;
  environment: string;
  audience: string[];
  requiredChanges: RequiredChange[];
  requiredRevisions: Revision[];
  exposure: { minRequests: number; minCoverageBps: number };
  functional: { id: string; minRuns: number };
  health: HealthCheck[];
  windowMs: number;
  deadline: number;
  exception: { route: string; authority: string; choices: ExceptionChoice[] };
  inputs: Record<ObservationKind, { source: string; maxAgeMs: number }>;
}

interface Envelope<K extends ObservationKind> {
  version: 1;
  kind: K;
  id: string;
  planDigest: string;
  observedAt: number;
}
interface Sample<K extends ObservationKind> extends Envelope<K> {
  environment: string;
  cohort: string;
  rollout: Rollout;
  window: Window;
}
export interface ForgeObservation extends Envelope<'forge'> { requirement: string; change: Revision }
export interface ReleaseObservation extends Envelope<'release'> { artifact: Artifact; revisions: Revision[] }
export interface ExposureObservation extends Sample<'exposure'> {
  eligibleRequests: number;
  servedRequests: number;
  state: 'active' | 'stopped' | 'superseded';
  replacement: Rollout | null;
}
export interface FunctionalObservation extends Sample<'functional'> { check: string; runs: number; passed: number }
export interface HealthObservation extends Sample<'health'> { check: string; unit: HealthUnit; samples: number; value: number }
export type Observation = ForgeObservation | ReleaseObservation | ExposureObservation | FunctionalObservation | HealthObservation;

/** Host-authenticated metadata, not fields deserialized from the evidence body. */
export interface EvidenceRead {
  source: string;
  writer: string;
  pointer: { uri: string; digest: string };
  body: Uint8Array;
}

export interface EvidencePolicy {
  id: string;
  environment: string;
  audience: readonly string[];
  exception: { route: string; authority: string; choices: readonly ExceptionChoice[] };
  inputs: Record<ObservationKind, { source: string; maxAgeMs: number; writers: readonly string[] }>;
}

/** Resolves bounded pointers under the configured source's reach and authenticates the writer.
 * Returns compact snapshots, not logs. The caller supplies the pinned source, never a ticket URL. */
export interface EvidenceReader {
  read(request: { kind: ObservationKind; planDigest: string; source: string }): Promise<readonly EvidenceRead[]>;
}

/** Host-resolved candidate, not deployment instructions from a ticket. */
export interface DeploymentCandidate {
  attempt: string;
  planDigest: string;
  environment: string;
  audience: readonly string[];
  rolloutId: string;
  artifact: Artifact;
}
export interface ConditionalOperation extends DeploymentCandidate {
  operationId: string;
  action: 'deploy' | 'stop' | 'rollback';
  expectedGeneration: number;
}
export interface DeploymentReceipt {
  operation: ConditionalOperation;
  observedAt: number;
  generation: number;
  active: Rollout | null;
}
export type OperationResult =
  | { state: 'observed'; receipt: DeploymentReceipt }
  | { state: 'pending' | 'refused' | 'failed' | 'superseded' | 'ambiguous' };

export interface DeploymentLookup {
  /** Null is authoritative absence. The destination compares the entire intent on a hit. */
  lookup(operation: ConditionalOperation): Promise<OperationResult | null>;
}
export interface DeploymentObservation {
  candidate: DeploymentCandidate;
  generation: number;
  observedAt: number;
}
export interface DeploymentReader {
  /** Reads the current installation, not traffic. Null does not confirm a stop. */
  current(environment: string): Promise<DeploymentObservation | null>;
}
/** A separately authorized path. Atomically authorize, deduplicate and check target ownership
 * and generation at the effect destination. Do not expose this port for unguarded destinations. */
export interface ConditionalDeployment extends DeploymentLookup {
  apply(operation: ConditionalOperation): Promise<OperationResult>;
}

/** Installations share a durable, immutable journal across runners. Pin returns the winner and
 * must commit before it returns. A missing row is not evidence about the deployment system. */
export interface DeploymentJournal {
  read(operationId: string): Promise<ConditionalOperation | null>;
  pin(operation: ConditionalOperation): Promise<ConditionalOperation>;
}
