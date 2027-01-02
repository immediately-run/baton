import { canonicalJson } from '../../core/policy';
import type { Artifact, EvidenceRead, EvidencePolicy, EvidenceReader, RequiredChange, Revision, Rollout } from './contract';
import { readChildRevision, readPinnedDeliveryPlan, validateDeliveryObservations, type ObservationContext, type ObservationReads } from './observations';
import { revisionKey, type PinnedDeliveryPlan } from './plan';

/** Host-authenticated projection of Baton's invocation record, not ticket or runner data. */
export interface RecordedInvocation {
  id: string;
  planDigest: string;
  child: null | { id: string; course: string } & (
    | { state: 'pending' | 'withdrawn' | 'refused' }
    | { state: 'done'; station: string }
  );
}

interface LookupScope {
  invocation: string;
  child: string;
  planDigest: string;
  deadline: number;
}

/** One authoritative, deadline-bounded snapshot per query, or null if not yet established.
 * The forge reader verifies invocation association and target revision membership, and reads
 * the independently bound PR head and the actual merged head (not the branch's current head). */
type ReadChange = (request: LookupScope & RequiredChange & { source: string }) => Promise<EvidenceRead | null>;
type ReadRelease = (request: LookupScope & Parameters<EvidenceReader['read']>[0] & { kind: 'release' }) => Promise<readonly EvidenceRead[]>;

export interface CandidateReaders {
  forge: ReadChange;
  release: ReadRelease;
}

export interface ReleaseCandidate {
  invocation: string;
  child: string;
  planDigest: string;
  artifact: Artifact;
  revisions: readonly Revision[];
  verification: 'required';
}

type WaitingFor = 'child-absent' | 'child-pending' | 'revision-missing' | 'artifact-missing' | 'reader-unavailable';
export type CandidateResult =
  | { state: 'candidate'; candidate: ReleaseCandidate }
  | { state: 'wait'; reason: WaitingFor }
  | { state: 'decision'; reason: WaitingFor | 'deadline' | 'invalid-plan' | 'invocation-mismatch' | 'child-withdrawn'
    | 'child-refused' | 'unexpected-child' | 'invalid-forge-evidence' | 'invalid-release-evidence' | 'ambiguous-artifact' };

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
  const inWindow = (at: number) => Number.isSafeInteger(at) && at >= plan.startedAt && at < plan.deadline;
  const wait = (reason: WaitingFor): CandidateResult => ({ state: inWindow(now()) ? 'wait' : 'decision', reason });
  if (record.planDigest !== pin.digest) return { state: 'decision', reason: 'invocation-mismatch' };
  const child = record.child;
  if (!child) return wait('child-absent');
  if (child.course !== 'create-pr') return { state: 'decision', reason: 'unexpected-child' };
  if (child.state === 'withdrawn') return { state: 'decision', reason: 'child-withdrawn' };
  if (child.state === 'refused') return { state: 'decision', reason: 'child-refused' };
  if (child.state !== 'done') return wait('child-pending');
  if (child.station !== 'merged' && child.station !== 'confirmed') return { state: 'decision', reason: 'unexpected-child' };
  if (!inWindow(now())) return { state: 'decision', reason: 'deadline' };

  const scope = { invocation: record.id, child: child.id, planDigest: pin.digest, deadline: plan.deadline };
  const forge = await Promise.allSettled(plan.requiredChanges.map(async (change) =>
    readers.forge({ ...scope, ...change, source: plan.inputs.forge.source })));
  const releaseClock = now();
  if (!inWindow(releaseClock)) return { state: 'decision', reason: 'deadline' };
  const revisions = new Map(plan.requiredRevisions.map((revision) => [revisionKey(revision), revision]));
  const proofs = new Map<string, { head: string; revision: string }>();
  const ids = new Set<string>();
  let oldestProof = releaseClock;
  for (const [i, reply] of forge.entries()) {
    if (reply.status !== 'fulfilled' || reply.value === null) continue;
    const change = plan.requiredChanges[i];
    try {
      const item = readChildRevision(reply.value, plan, { pin, policy, now: releaseClock });
      const { pullRequest } = item;
      if (ids.has(item.id) || item.invocation !== scope.invocation || item.child !== scope.child || item.requirement !== change.id
          || item.change.repository !== change.repository || (pullRequest === null && child.station !== 'confirmed')) {
        return { state: 'decision', reason: 'invalid-forge-evidence' };
      }
      if (pullRequest) {
        const { repository, number, boundHead, mergedHead } = pullRequest;
        const key = `${repository}#${number}`;
        const previous = proofs.get(key);
        if (repository !== change.repository || boundHead !== mergedHead
            || (previous && (previous.head !== mergedHead || previous.revision !== item.change.revision))) {
          return { state: 'decision', reason: 'invalid-forge-evidence' };
        }
        proofs.set(key, { head: mergedHead, revision: item.change.revision });
      }
      ids.add(item.id);
      oldestProof = Math.min(oldestProof, item.observedAt);
      revisions.set(revisionKey(item.change), item.change);
    } catch { return { state: 'decision', reason: 'invalid-forge-evidence' }; }
  }
  if (forge.some((reply) => reply.status === 'rejected')) return wait('reader-unavailable');
  if (forge.some((reply) => reply.status === 'fulfilled' && reply.value === null)) return wait('revision-missing');

  let releases;
  try { releases = await readers.release({ ...scope, kind: 'release', source: plan.inputs.release.source }); }
  catch { return wait('reader-unavailable'); }
  const observedAt = now();
  if (!inWindow(observedAt)) return { state: 'decision', reason: 'deadline' };
  if (observedAt < releaseClock || observedAt - oldestProof > plan.inputs.forge.maxAgeMs) return wait('revision-missing');
  const matches = new Map<string, Artifact>();
  try {
    for (const { observation } of validateDeliveryObservations({ release: releases }, { pin, policy, now: observedAt })) {
      if (observation.kind !== 'release') continue;
      const membership = new Set(observation.revisions.map(revisionKey));
      if ([...revisions.keys()].every((key) => membership.has(key))) {
        matches.set(canonicalJson(observation.artifact), observation.artifact);
      }
    }
  } catch { return { state: 'decision', reason: 'invalid-release-evidence' }; }
  if (!matches.size) return wait('artifact-missing');
  if (matches.size !== 1) return { state: 'decision', reason: 'ambiguous-artifact' };
  const [artifact] = matches.values();
  return { state: 'candidate', candidate: { invocation: scope.invocation, child: child.id, planDigest: pin.digest,
    artifact, revisions: [...revisions.values()], verification: 'required' } };
}

/** Join fresh deployment/verification reads to the retained candidate, not merely its commits. */
export function validateCandidateObservations(candidate: ReleaseCandidate, reads: ObservationReads,
  context: ObservationContext & { rollout: Rollout }) {
  if (context.pin.digest !== candidate.planDigest || canonicalJson(context.rollout.artifact) !== canonicalJson(candidate.artifact)) {
    throw new Error('delivery evidence: receipt does not match the candidate');
  }
  return validateDeliveryObservations(reads, context);
}
