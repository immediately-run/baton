import { canonicalJson } from '../../core/policy';
import type {
  Artifact, ConditionalDeployment, ConditionalOperation, DeploymentCandidate, DeploymentObservation, DeploymentReader,
  OperationResult,
} from './contract';
import { deploymentSubject, operationKey, sameCandidate } from './deployment';

interface Target {
  generation: number;
  active: DeploymentObservation | null;
  previous: DeploymentObservation | null;
}
type Authorize = (operation: ConditionalOperation, now: number, restore: DeploymentCandidate | null) => boolean;

/** Disposable, single-process effect destination. Runners may reconnect without resetting it.
 * One generation counter per environment serializes even overlapping audiences. */
export class ReferenceDeployment implements DeploymentReader {
  private readonly targets = new Map<string, Target>();
  private readonly staged = new Set<string>();
  private readonly operations = new Map<string, { intent: string; result: OperationResult }>();

  constructor(private readonly clock: () => number) {}

  stage(artifact: Artifact): void { this.staged.add(canonicalJson(artifact)); }

  async current(environment: string): Promise<DeploymentObservation | null> {
    const active = this.targets.get(environment)?.active;
    return active ? { ...structuredClone(active), observedAt: this.clock() } : null;
  }

  async lookup(operation: ConditionalOperation): Promise<OperationResult | null> {
    return this.recorded(operation);
  }

  private recorded(operation: ConditionalOperation): OperationResult | null {
    const found = this.operations.get(operation.operationId);
    if (!found) return null;
    if (found.intent !== canonicalJson(operation)) return { state: 'ambiguous' };
    if (operation.action === 'deploy' && found.result.state === 'observed'
        && this.targets.get(operation.environment)?.generation !== found.result.receipt.generation) return { state: 'superseded' };
    return structuredClone(found.result);
  }

  writer(authorize: Authorize): ConditionalDeployment {
    return { lookup: (operation) => this.lookup(operation), apply: async (operation) => this.apply(operation, authorize) };
  }

  private apply(operation: ConditionalOperation, authorize: Authorize): OperationResult {
    // Nothing yields between checking current authority, comparing ownership and recording the effect.
    const observedAt = this.clock();
    if (!['deploy', 'stop', 'rollback'].includes(operation.action)
        || operation.operationId !== operationKey(operation.attempt, operation.action)
        || !Number.isSafeInteger(operation.expectedGeneration) || operation.expectedGeneration < 0
        || operation.expectedGeneration === Number.MAX_SAFE_INTEGER) return { state: 'refused' };
    const snapshot = this.targets.get(operation.environment);
    const target = snapshot ?? { generation: 0, active: null, previous: null };
    const restore = operation.action === 'rollback' ? target.previous?.candidate ?? null : null;
    if (!authorize(structuredClone(operation), observedAt, structuredClone(restore))) return { state: 'refused' };
    const recorded = this.recorded(operation);
    if (recorded) return recorded;
    const record = (result: OperationResult): OperationResult => {
      this.operations.set(operation.operationId, { intent: canonicalJson(operation), result });
      return structuredClone(result);
    };
    if (snapshot !== this.targets.get(operation.environment) || target.generation !== operation.expectedGeneration) {
      return record({ state: 'superseded' });
    }
    const generation = target.generation + 1;
    let active: DeploymentObservation | null;
    if (operation.action === 'deploy') {
      if (!this.staged.has(canonicalJson(operation.artifact))) return record({ state: 'failed' });
      active = { candidate: deploymentSubject(operation), observedAt, generation };
    } else {
      const original = this.operations.get(operationKey(operation.attempt, 'deploy'))?.result;
      if (!target.active || !sameCandidate(operation, target.active.candidate) || original?.state !== 'observed'
          || original.receipt.generation !== operation.expectedGeneration) return record({ state: 'superseded' });
      if (operation.action === 'rollback' && !target.previous) return record({ state: 'failed' });
      active = operation.action === 'rollback' && target.previous ? { ...target.previous, observedAt, generation } : null;
    }
    this.targets.set(operation.environment, { generation, active, previous: operation.action === 'deploy' ? target.active : null });
    return record({ state: 'observed', receipt: { operation: structuredClone(operation), observedAt, generation,
      active: active ? { id: active.candidate.rolloutId, artifact: active.candidate.artifact, generation } : null } });
  }
}
