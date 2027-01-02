import { canonicalJson } from '../../core/policy';
import type { Artifact, DeliveryPlan, EvidenceRead, EvidencePolicy, Revision, Rollout } from './contract';
import { isStale, readChildRevisions, readCurrentExposure, readPinnedDeliveryPlan, readReleaseObservations,
  validateDeliveryObservations, type ObservationContext, type ObservationReads } from './observations';
import { revisionKey, type PinnedDeliveryPlan } from './plan';

/** Host-authenticated projection of Baton's invocation record, not ticket or runner data. */
export interface RecordedInvocation {
  id: string;
  planDigest: string;
  child: null | { id: string; course: string } & (
    | { state: 'pending' | 'withdrawn' | 'refused' }
    // Complete participating scope from the child/forge, not derived from the pin; null if unknown.
    | { state: 'done'; station: string; repositories: readonly string[] | null }
  );
}

interface LookupScope {
  invocation: string;
  child: string;
  planDigest: string;
  deadline: number;
  signal: AbortSignal;
}

export interface CandidateReaders {
  /** All associated PRs and existing revisions in the repository, not a search limited
   * to the pin. Verify invocation association, target membership, bound and merged heads.
   * Return null if enumeration or proof is incomplete. Honor signal and deadline. */
  forge(request: LookupScope & { repository: string; source: string }): Promise<EvidenceRead | null>;
  release(request: LookupScope & { kind: 'release'; source: string }): Promise<readonly EvidenceRead[]>;
  /** Current serving state for the requested artifact and target, or null if not established. */
  exposure(request: LookupScope & { kind: 'exposure'; source: string; artifact: Artifact; environment: string;
    audience: readonly string[] }): Promise<EvidenceRead | null>;
}

export interface ReleaseCandidate {
  invocation: string;
  child: string;
  planDigest: string;
  artifact: Artifact;
  revisions: readonly Revision[];
  deployment: { state: 'not-checked' | 'unestablished' } | { state: 'already-serving'; rollout: Rollout; observedAt: number };
  verification: 'required';
}

type WaitingFor = 'child-absent' | 'child-pending' | 'scope-unknown' | 'revision-missing' | 'artifact-missing' | 'reader-unavailable'
  | 'stale-forge-evidence' | 'stale-release-evidence' | 'stale-exposure-evidence';
export type CandidateResult =
  | { state: 'candidate'; candidate: ReleaseCandidate }
  | { state: 'wait'; reason: WaitingFor }
  | { state: 'decision'; reason: WaitingFor | 'deadline' | 'invalid-plan' | 'invocation-mismatch' | 'child-withdrawn'
    | 'child-refused' | 'unexpected-child' | 'scope-mismatch' | 'invalid-forge-evidence' | 'invalid-release-evidence'
    | 'invalid-exposure-evidence' | 'ambiguous-artifact' };

const deadlineDecision = { state: 'decision', reason: 'deadline' } as const;
const inWindow = (plan: DeliveryPlan, at: number) => Number.isSafeInteger(at) && at >= plan.startedAt && at < plan.deadline;

/** Use one budget for the entire lookup. The result does not depend on adapters honoring abort. */
async function beforeDeadline(ms: number, lookup: (signal: AbortSignal) => Promise<CandidateResult>): Promise<CandidateResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CandidateResult>((resolve) => {
    function schedule(remaining: number) {
      const delay = Math.min(remaining, 0x7fffffff);
      timer = setTimeout(() => {
        if (remaining > delay) schedule(remaining - delay);
        else {
          resolve(deadlineDecision);
          controller.abort();
        }
      }, delay);
    }
    schedule(ms);
  });
  try { return await Promise.race([timeout, lookup(controller.signal)]); }
  finally { clearTimeout(timer); }
}

/** Resolve once; no polling, effect authority or interpretation of child outputs. */
export async function resolveReleaseCandidate(input: {
  pin: PinnedDeliveryPlan;
  policy: EvidencePolicy;
  record: RecordedInvocation;
  now: () => number;
}, readers: CandidateReaders): Promise<CandidateResult> {
  const { pin, policy, record, now } = input;
  let plan;
  try { plan = readPinnedDeliveryPlan({ pin, policy }); } catch { return { state: 'decision', reason: 'invalid-plan' }; }
  const wait = (reason: WaitingFor): CandidateResult => ({ state: inWindow(plan, now()) ? 'wait' : 'decision', reason });
  if (record.planDigest !== pin.digest) return { state: 'decision', reason: 'invocation-mismatch' };
  const child = record.child;
  if (!child) return wait('child-absent');
  if (child.course !== 'create-pr') return { state: 'decision', reason: 'unexpected-child' };
  if (child.state === 'withdrawn') return { state: 'decision', reason: 'child-withdrawn' };
  if (child.state === 'refused') return { state: 'decision', reason: 'child-refused' };
  if (child.state !== 'done') return wait('child-pending');
  const { station } = child;
  if (station !== 'merged' && station !== 'confirmed') return { state: 'decision', reason: 'unexpected-child' };
  const at = now();
  if (!inWindow(plan, at)) return deadlineDecision;
  if (!child.repositories?.length) return wait('scope-unknown');
  const required = new Map<string, Set<string>>();
  for (const { repository, id } of plan.requiredChanges) {
    const ids = required.get(repository) ?? new Set<string>();
    ids.add(id);
    required.set(repository, ids);
  }
  const repositories = new Set(child.repositories);
  if (repositories.size !== child.repositories.length || repositories.size !== required.size
      || [...required.keys()].some((repository) => !repositories.has(repository))) {
    return { state: 'decision', reason: 'scope-mismatch' };
  }
  return beforeDeadline(plan.deadline - at, (signal) => lookupCandidate(
    { invocation: record.id, child: child.id, planDigest: pin.digest, deadline: plan.deadline, signal },
    plan, required, station, { pin, policy }, now, readers,
  ));
}

async function lookupCandidate(scope: LookupScope, plan: DeliveryPlan, required: Map<string, Set<string>>, station: 'merged' | 'confirmed',
  context: Omit<ObservationContext, 'now' | 'rollout'>, now: () => number, readers: CandidateReaders): Promise<CandidateResult> {
  const closed = (at: number) => scope.signal.aborted || !inWindow(plan, at);
  const wait = (reason: WaitingFor): CandidateResult => closed(now()) ? deadlineDecision : { state: 'wait', reason };
  const repositories = [...required.keys()];
  const forge = await Promise.allSettled(repositories.map(async (repository) =>
    readers.forge({ ...scope, repository, source: plan.inputs.forge.source })));
  const releaseClock = now();
  if (closed(releaseClock)) return deadlineDecision;
  const revisions = new Map(plan.requiredRevisions.map((revision) => [revisionKey(revision), revision]));
  const proofs = new Map<string, { head: string; revision: string }>();
  const ids = new Set<string>();
  let oldestProof = releaseClock;
  let missing = false;
  let proofCount = 0;
  for (const [i, reply] of forge.entries()) {
    if (reply.status !== 'fulfilled' || reply.value === null) continue;
    const repository = repositories[i];
    const remaining = new Set(required.get(repository));
    try {
      const snapshot = readChildRevisions(reply.value, plan, { ...context, now: releaseClock });
      proofCount += snapshot.revisions.length;
      if (ids.has(snapshot.id) || snapshot.invocation !== scope.invocation || snapshot.child !== scope.child
          || snapshot.repository !== repository || proofCount > 32) {
        return { state: 'decision', reason: 'invalid-forge-evidence' };
      }
      for (const { requirement, change, pullRequest } of snapshot.revisions) {
        if (!required.get(repository)?.has(requirement) || change.repository !== repository || (!pullRequest && station !== 'confirmed')) {
          return { state: 'decision', reason: 'invalid-forge-evidence' };
        }
        if (pullRequest) {
          const { number, boundHead, mergedHead } = pullRequest;
          const key = `${repository}#${number}`;
          const previous = proofs.get(key);
          if (pullRequest.repository !== repository || boundHead !== mergedHead
              || (previous && (previous.head !== mergedHead || previous.revision !== change.revision))) {
            return { state: 'decision', reason: 'invalid-forge-evidence' };
          }
          proofs.set(key, { head: mergedHead, revision: change.revision });
        }
        remaining.delete(requirement);
        revisions.set(revisionKey(change), change);
      }
      ids.add(snapshot.id);
      oldestProof = Math.min(oldestProof, snapshot.observedAt);
      missing ||= remaining.size > 0;
    } catch { return { state: 'decision', reason: 'invalid-forge-evidence' }; }
  }
  if (forge.some((reply) => reply.status === 'rejected')) return wait('reader-unavailable');
  if (revisions.size > 32) return { state: 'decision', reason: 'invalid-forge-evidence' };
  if (missing || forge.some((reply) => reply.status === 'fulfilled' && reply.value === null)) return wait('revision-missing');
  const forgeStale = (at: number) => isStale({ kind: 'forge', observedAt: oldestProof }, plan, at);
  if (forgeStale(releaseClock)) return wait('stale-forge-evidence');

  let releases;
  try { releases = await readers.release({ ...scope, kind: 'release', source: plan.inputs.release.source }); }
  catch { return wait('reader-unavailable'); }
  const observedAt = now();
  if (closed(observedAt) || observedAt < releaseClock) return deadlineDecision;
  if (forgeStale(observedAt)) return wait('stale-forge-evidence');
  const matches = new Map<string, Artifact>();
  let oldestRelease = observedAt;
  try {
    for (const { observation } of readReleaseObservations(releases, plan, { ...context, now: observedAt })) {
      if (observation.kind !== 'release') continue;
      oldestRelease = Math.min(oldestRelease, observation.observedAt);
      const membership = new Set(observation.revisions.map(revisionKey));
      if ([...revisions.keys()].every((key) => membership.has(key))) {
        matches.set(canonicalJson(observation.artifact), observation.artifact);
      }
    }
  } catch { return { state: 'decision', reason: 'invalid-release-evidence' }; }
  const releaseStale = (at: number) => isStale({ kind: 'release', observedAt: oldestRelease }, plan, at);
  if (releaseStale(observedAt)) return wait('stale-release-evidence');
  if (!matches.size) return wait('artifact-missing');
  if (matches.size !== 1) return { state: 'decision', reason: 'ambiguous-artifact' };
  const [artifact] = matches.values();
  let deployment: ReleaseCandidate['deployment'] = { state: 'not-checked' };
  if (station === 'confirmed') {
    let read;
    try { read = await readers.exposure({ ...scope, kind: 'exposure', source: plan.inputs.exposure.source, artifact,
      environment: plan.environment, audience: plan.audience }); }
    catch { return wait('reader-unavailable'); }
    const at = now();
    if (closed(at) || at < observedAt) return deadlineDecision;
    if (forgeStale(at)) return wait('stale-forge-evidence');
    if (releaseStale(at)) return wait('stale-release-evidence');
    deployment = { state: 'unestablished' };
    if (read) {
      try {
        const exposure = readCurrentExposure(read, plan, { ...context, now: at });
        if (isStale(exposure, plan, at)) return wait('stale-exposure-evidence');
        if (exposure.serving.length === plan.audience.length && canonicalJson(exposure.rollout.artifact) === canonicalJson(artifact)) {
          deployment = { state: 'already-serving', rollout: exposure.rollout, observedAt: exposure.observedAt };
        }
      } catch { return { state: 'decision', reason: 'invalid-exposure-evidence' }; }
    }
  }
  return { state: 'candidate', candidate: { invocation: scope.invocation, child: scope.child, planDigest: scope.planDigest,
    artifact, revisions: [...revisions.values()], deployment, verification: 'required' } };
}

/** Join fresh deployment/verification reads to the retained candidate, not merely its commits. */
export function validateCandidateObservations(candidate: ReleaseCandidate, reads: ObservationReads,
  context: ObservationContext & { rollout: Rollout }) {
  if (context.pin.digest !== candidate.planDigest || canonicalJson(context.rollout.artifact) !== canonicalJson(candidate.artifact)) {
    throw new Error('delivery evidence: receipt does not match the candidate');
  }
  return validateDeliveryObservations(reads, context);
}
