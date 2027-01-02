import { canonicalJson } from '../../core/policy';
import type {
  ConditionalDeployment, ConditionalOperation, DeploymentCandidate, DeploymentJournal, DeploymentLookup,
  DeploymentObservation, DeploymentReader, OperationResult,
} from './contract';

type Action = ConditionalOperation['action'];
export const operationKey = (attempt: string, action: Action): string => JSON.stringify([attempt, action]);
const same = (left: unknown, right: unknown) => canonicalJson(left) === canonicalJson(right);
const ambiguous = { state: 'ambiguous' } as const;
const pending = { state: 'pending' } as const;
const validTime = (time: number): boolean => Number.isSafeInteger(time) && time >= 0;
const validGeneration = (generation: number): boolean => Number.isSafeInteger(generation) && generation > 0;
const nonBlank = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

export function deploymentSubject(candidate: DeploymentCandidate): DeploymentCandidate {
  const { attempt, planDigest, environment, audience, rolloutId, artifact: { name, digest } } = candidate;
  return { attempt, planDigest, environment, audience: audience.toSorted(), rolloutId, artifact: { name, digest } };
}

export const sameCandidate = (a: DeploymentCandidate, b: DeploymentCandidate): boolean =>
  same(deploymentSubject(a), deploymentSubject(b));

export async function observeDeployment(reader: DeploymentReader, candidate: DeploymentCandidate, generation: number): Promise<
  { state: 'observed'; observation: DeploymentObservation } | { state: 'pending' | 'superseded' | 'ambiguous' }
> {
  try {
    if (!validGeneration(generation)) return ambiguous;
    const observation = await reader.current(candidate.environment);
    if (!observation) return pending;
    if (!validGeneration(observation.generation) || !validTime(observation.observedAt)
        || observation.candidate.environment !== candidate.environment) return ambiguous;
    if (observation.generation > generation) return { state: 'superseded' };
    return observation.generation === generation && sameCandidate(candidate, observation.candidate)
      ? { state: 'observed', observation } : ambiguous;
  } catch { return ambiguous; }
}

function checked(operation: ConditionalOperation, result: OperationResult): OperationResult {
  if (result.state !== 'observed') return result;
  const { receipt } = result;
  if (!same(operation, receipt.operation) || !validTime(receipt.observedAt)
      || !validGeneration(receipt.generation) || receipt.generation !== operation.expectedGeneration + 1) return ambiguous;
  const { active } = receipt;
  if (operation.action === 'stop') return active === null ? result : ambiguous;
  if (active?.generation !== receipt.generation || !nonBlank(active.id)
      || !nonBlank(active.artifact?.name) || !nonBlank(active.artifact?.digest)) return ambiguous;
  if (operation.action === 'deploy' && (active.id !== operation.rolloutId || !same(active.artifact, operation.artifact))) return ambiguous;
  return result;
}

async function reconcile(operation: ConditionalOperation, lookup: DeploymentLookup,
  apply?: ConditionalDeployment['apply']): Promise<OperationResult> {
  try {
    const recorded = await lookup.lookup(operation);
    if (recorded !== null) return checked(operation, recorded);
    return apply ? checked(operation, await apply(operation)) : pending;
  } catch { return ambiguous; }
}

/** Reconcile the original intent only. Cancellation and takeover need no write credential to read it. */
export async function reconcileDeployment(journal: DeploymentJournal, lookup: DeploymentLookup,
  candidate: DeploymentCandidate, action: Action = 'deploy'): Promise<OperationResult> {
  try {
    const operationId = operationKey(candidate.attempt, action);
    const intent = await journal.read(operationId);
    if (!intent) return pending;
    return intent.action === action && intent.operationId === operationId && sameCandidate(intent, candidate)
      ? await reconcile(intent, lookup) : ambiguous;
  } catch { return ambiguous; }
}

/** The caller chooses deploy with independent action authority; a retry must supply the original
 * precondition, not refresh it. The destination rechecks authority at the effect. */
export async function deployArtifact(journal: DeploymentJournal, destination: ConditionalDeployment,
  candidate: DeploymentCandidate, expectedGeneration: number): Promise<OperationResult> {
  return await dispatch(journal, destination, candidate, 'deploy', expectedGeneration);
}

async function dispatch(journal: DeploymentJournal, destination: ConditionalDeployment,
  candidate: DeploymentCandidate, action: Action, expectedGeneration: number): Promise<OperationResult> {
  try {
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0 || expectedGeneration === Number.MAX_SAFE_INTEGER) return ambiguous;
    const intent: ConditionalOperation = { ...deploymentSubject(candidate), action, expectedGeneration,
      operationId: operationKey(candidate.attempt, action) };
    const pinned = await journal.pin(intent);
    if (!same(pinned, intent)) return ambiguous;
    return await reconcile(pinned, destination, (operation) => destination.apply(operation));
  } catch { return ambiguous; }
}

/** Cancellation is first a read. No observed deploy means there is no generation to remediate.
 * Reconcile a previously pinned remediation first: it may itself have made deploy superseded. */
export async function remediateDeployment(journal: DeploymentJournal, destination: ConditionalDeployment,
  candidate: DeploymentCandidate, action: 'stop' | 'rollback'): Promise<OperationResult> {
  try {
    const prior = await journal.read(operationKey(candidate.attempt, action));
    if (prior) return await dispatch(journal, destination, candidate, action, prior.expectedGeneration);
    const original = await reconcileDeployment(journal, destination, candidate);
    if (original.state !== 'observed') return original;
    return await dispatch(journal, destination, candidate, action, original.receipt.generation);
  } catch { return ambiguous; }
}
