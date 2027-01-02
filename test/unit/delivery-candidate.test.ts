import { describe, expect, it, vi } from 'vitest';
import { signatureOf } from '../../src/core/graph';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { resolveReleaseCandidate, validateCandidateObservations, type RecordedInvocation } from '../../src/defaults/delivery/candidate';
import type { ChildRevisionSnapshot, CurrentExposure, EvidenceRead } from '../../src/defaults/delivery/contract';
import { pinDeliveryPlan } from '../../src/defaults/delivery/plan';
import { deliveryFixture, evidenceRead } from '../fixtures/delivery';

function fixture(station = CREATE_PR_COURSE.legs['merged-by-hand'].to) {
  const { plan, policy, observations, rollout } = deliveryFixture();
  // Neither repository's resolved revision is supplied as a pin or an end output.
  const pin = pinDeliveryPlan({ ...plan, requiredRevisions: [] }, policy);
  const record: RecordedInvocation = { id: 'invoke-7', planDigest: pin.digest,
    child: { id: 'D-41', course: 'create-pr', state: 'done', station, repositories: plan.requiredChanges.map(({ repository }) => repository) } };
  const bindings: ChildRevisionSnapshot[] = plan.requiredChanges.map(({ id, repository }, i) => ({
    version: 1, kind: 'forge', observedAt: observations.forge.observedAt, planDigest: pin.digest, id: `proof-${i}`,
    invocation: record.id, child: 'D-41', repository, complete: true, revisions: [{ requirement: id, change: plan.requiredRevisions[i],
      pullRequest: station === 'confirmed' && i === 1 ? null
        : { repository, number: 7, boundHead: 'f'.repeat(40), mergedHead: 'f'.repeat(40) } }],
  }));
  const release = { ...observations.release, planDigest: pin.digest };
  const forgeReads = new Map(bindings.map((item) => [item.repository, evidenceRead(item)]));
  const releases = [evidenceRead(release)];
  const input = { pin, policy, record, now: () => 1380 };
  const readers = {
    forge: vi.fn(async ({ repository }: { repository: string; signal: AbortSignal }) => forgeReads.get(repository) ?? null),
    release: vi.fn(async () => releases),
    exposure: vi.fn(async (): Promise<EvidenceRead | null> => null),
  };
  return { input, readers, bindings, forgeReads, releases, release, rollout, observations, plan };
}

describe('S-BTN-498 resolve the exact release candidate', () => {
  it('joins manual merges and existing revisions using the actual standard course signature', async () => {
    const signature = signatureOf(CREATE_PR_COURSE);
    expect(signature.output).toEqual(expect.arrayContaining(['merged', 'confirmed'].map((station) => ({ station, entry: [] }))));
    expect(signature.output).toHaveLength(2);
    for (const { station } of signature.output) {
      const { input, readers, release } = fixture(station);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'candidate', candidate: {
        invocation: 'invoke-7', child: 'D-41', planDigest: input.pin.digest, artifact: release.artifact,
        revisions: release.revisions, verification: 'required',
        deployment: { state: station === 'merged' ? 'not-checked' : 'unestablished' },
      } });
      expect(readers.forge).toHaveBeenCalledTimes(2);
      expect(readers.forge).toHaveBeenCalledWith({ invocation: 'invoke-7', child: 'D-41', repository: 'shop/search',
        planDigest: input.pin.digest, source: 'forge-source', deadline: 2000, signal: expect.any(AbortSignal) });
      expect(readers.release).toHaveBeenCalledOnce();
      expect(readers.exposure).toHaveBeenCalledTimes(station === 'confirmed' ? 1 : 0);
    }
  });

  it('separates child absence, pending, withdrawal and refusal from missing evidence', async () => {
    const { input, readers, forgeReads, releases } = fixture('confirmed');
    for (const [child, result] of [
      [null, { state: 'wait', reason: 'child-absent' }],
      [{ id: 'D-41', course: 'create-pr', state: 'pending' }, { state: 'wait', reason: 'child-pending' }],
      [{ id: 'D-41', course: 'create-pr', state: 'withdrawn' }, { state: 'decision', reason: 'child-withdrawn' }],
      [{ id: 'D-41', course: 'create-pr', state: 'refused' }, { state: 'decision', reason: 'child-refused' }],
    ] as const) {
      await expect(resolveReleaseCandidate({ ...input, record: { ...input.record, child } }, readers)).resolves.toEqual(result);
    }
    expect(readers.forge).not.toHaveBeenCalled();
    const binding = forgeReads.get('shop/search')!;
    forgeReads.delete('shop/search');
    await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'wait', reason: 'revision-missing' });
    expect(readers.release).not.toHaveBeenCalled();
    forgeReads.set('shop/search', binding);
    releases.length = 0;
    await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'wait', reason: 'artifact-missing' });
    await expect(resolveReleaseCandidate({ ...input, now: () => 2000 }, readers)).resolves.toEqual({ state: 'decision', reason: 'deadline' });
  });

  it('refuses title-only, wrong-repository, stale-invocation, wrong-child and mismatched-head evidence', async () => {
    const { input, readers, bindings, forgeReads } = fixture();
    const [snapshot] = bindings;
    const [item] = snapshot.revisions;
    const { pullRequest, ...unbound } = item;
    if (!pullRequest) throw new Error('expected merged PR');
    const withRevision = (revision: typeof item) => evidenceRead({ ...snapshot, revisions: [revision] });
    for (const read of [
      evidenceRead(snapshot, JSON.stringify({ ...snapshot, revisions: [{ ...unbound, title: 'D-41' }] })),
      withRevision({ ...item, change: { ...item.change, repository: 'other/repo' } }),
      withRevision({ ...item, pullRequest: { ...pullRequest, repository: 'other/repo' } }),
      withRevision({ ...item, pullRequest: null }),
      evidenceRead({ ...snapshot, child: 'D-99' }),
      evidenceRead({ ...snapshot, invocation: 'old-invocation' }),
      evidenceRead({ ...snapshot, complete: false }),
      withRevision({ ...item, pullRequest: { ...pullRequest, mergedHead: 'e'.repeat(40) } }),
      { ...evidenceRead(snapshot), writer: 'runner-not-admitted' },
    ]) {
      forgeReads.set(item.change.repository, read);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'decision', reason: 'invalid-forge-evidence' });
    }
    expect(readers.release).not.toHaveBeenCalled();
  });

  it('refuses a narrowed pin and waits if the authoritative scope is unknown', async () => {
    const { input, plan, readers, release, releases } = fixture();
    const child = input.record.child;
    if (child?.state !== 'done') throw new Error('expected finished child');
    const pin = pinDeliveryPlan({ ...plan, requiredChanges: plan.requiredChanges.slice(0, 1), requiredRevisions: [] }, input.policy);
    releases[0] = evidenceRead({ ...release, planDigest: pin.digest, revisions: release.revisions.slice(0, 1) });
    await expect(resolveReleaseCandidate({ ...input, pin, record: { ...input.record, planDigest: pin.digest } }, readers))
      .resolves.toEqual({ state: 'decision', reason: 'scope-mismatch' });
    await expect(resolveReleaseCandidate({ ...input, record: { ...input.record, child: { ...child, repositories: null } } }, readers))
      .resolves.toEqual({ state: 'wait', reason: 'scope-unknown' });
    expect(readers.forge).not.toHaveBeenCalled();
    expect(readers.release).not.toHaveBeenCalled();
  });

  it('requires all same-repository sibling PRs even when they fulfill the same change', async () => {
    const { input, readers, bindings, forgeReads, release, releases } = fixture();
    const [snapshot] = bindings;
    const [item] = snapshot.revisions;
    if (!item.pullRequest) throw new Error('expected merged PR');
    const sibling = { ...item.change, revision: '3'.repeat(40) };
    forgeReads.set(snapshot.repository, evidenceRead({ ...snapshot, revisions: [...snapshot.revisions,
      { ...item, change: sibling, pullRequest: { ...item.pullRequest, number: 8 } }] }));
    await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'wait', reason: 'artifact-missing' });
    releases[0] = evidenceRead({ ...release, revisions: [...release.revisions, sibling] });
    await expect(resolveReleaseCandidate(input, readers)).resolves.toMatchObject({ state: 'candidate',
      candidate: { revisions: expect.arrayContaining([...release.revisions, sibling]) } });
  });

  it.each(['forge', 'release', 'exposure'] as const)('expires a stalled %s read and cancels it without a reply', async (kind) => {
    vi.useFakeTimers();
    try {
      const { input, readers } = fixture('confirmed');
      let signal: AbortSignal | undefined;
      const stalled = vi.fn(({ signal: readSignal }: { signal: AbortSignal }) => {
        signal = readSignal;
        return new Promise<never>(() => {});
      });
      const result = resolveReleaseCandidate(input, { ...readers, [kind]: stalled });
      await vi.advanceTimersByTimeAsync(619);
      expect(stalled).toHaveBeenCalled();
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({ state: 'decision', reason: 'deadline' });
      expect(signal?.aborted).toBe(true);
      if (kind === 'forge') expect(readers.release).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each(['forge', 'release'] as const)('waits for stale %s evidence, but not for contradictory evidence or past the deadline', async (kind) => {
    const { input, readers, bindings, forgeReads, release, releases } = fixture();
    let time = 1761;
    const freshInput = { ...input, now: () => time };
    if (kind === 'release') {
      for (const snapshot of bindings) forgeReads.set(snapshot.repository, evidenceRead({ ...snapshot, observedAt: 1760 }));
    }
    await expect(resolveReleaseCandidate(freshInput, readers)).resolves.toEqual({ state: 'wait', reason: `stale-${kind}-evidence` });
    // Deliver that same stale observation with a contradiction. Staleness cannot hide it.
    const [snapshot] = bindings;
    if (kind === 'forge') forgeReads.set(snapshot.repository, evidenceRead({ ...snapshot, child: 'wrong-child' }));
    else releases.push(evidenceRead({ ...release, id: 'contradiction', revisions: release.revisions.slice(0, 1) }));
    await expect(resolveReleaseCandidate(freshInput, readers)).resolves.toEqual({ state: 'decision', reason: `invalid-${kind}-evidence` });
    if (kind === 'forge') forgeReads.set(snapshot.repository, evidenceRead(snapshot));
    else releases.pop();
    const boundary = { ...readers, [kind]: async (request: Parameters<typeof readers.forge>[0]) => {
      time = 2000;
      return kind === 'forge' ? readers.forge(request) : readers.release();
    } };
    await expect(resolveReleaseCandidate(freshInput, boundary)).resolves.toEqual({ state: 'decision', reason: 'deadline' });
  });

  it('only treats confirmed work as serving with an admitted exact-artifact, full-target observation', async () => {
    const { input, readers, rollout, plan } = fixture('confirmed');
    const exposure: CurrentExposure = { version: 1, kind: 'exposure', id: 'current', planDigest: input.pin.digest,
      observedAt: 1370, environment: plan.environment, serving: [...plan.audience], rollout };
    for (const observation of [null, { ...exposure, serving: ['north'] },
      { ...exposure, rollout: { ...rollout, artifact: { ...rollout.artifact, digest: `sha256:${'b'.repeat(64)}` } } }]) {
      readers.exposure.mockResolvedValueOnce(observation ? evidenceRead(observation) : null);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toMatchObject({ state: 'candidate',
        candidate: { deployment: { state: 'unestablished' }, verification: 'required' } });
    }
    readers.exposure.mockResolvedValueOnce(evidenceRead(exposure));
    await expect(resolveReleaseCandidate(input, readers)).resolves.toMatchObject({ state: 'candidate',
      candidate: { deployment: { state: 'already-serving', rollout, observedAt: exposure.observedAt }, verification: 'required' } });
    expect(readers.exposure).toHaveBeenCalledWith(expect.objectContaining({ source: 'exposure-source', artifact: rollout.artifact,
      environment: plan.environment, audience: plan.audience, invocation: input.record.id, planDigest: input.pin.digest }));
    for (const read of [evidenceRead({ ...exposure, environment: 'staging' }), { ...evidenceRead(exposure), writer: 'unadmitted' }]) {
      readers.exposure.mockResolvedValueOnce(read);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'decision', reason: 'invalid-exposure-evidence' });
    }
  });

  it('requires complete sibling membership in one manifest and an admitted writer and digest', async () => {
    const { input, readers, releases, release } = fixture();
    releases.splice(0, 1, ...release.revisions.map((revision, i) => evidenceRead({ ...release, id: `partial-${i}`,
      artifact: { ...release.artifact, name: `partial-${i}` }, revisions: [revision] })));
    await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'wait', reason: 'artifact-missing' });
    for (const read of [
      { ...evidenceRead(release), writer: 'forge-writer' },
      evidenceRead({ ...release, artifact: { ...release.artifact, digest: 'storefront:latest' } }),
      { ...evidenceRead(release), body: new Uint8Array(1) },
    ]) {
      releases.splice(0, releases.length, read);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'decision', reason: 'invalid-release-evidence' });
    }
  });

  it('does not choose between rebuilds or share exposure across them', async () => {
    const { input, readers, releases, release, rollout, observations } = fixture();
    const selected = await resolveReleaseCandidate(input, readers);
    if (selected.state !== 'candidate') throw new Error('expected candidate');
    const rebuilt = { ...rollout, artifact: { ...rollout.artifact, digest: `sha256:${'b'.repeat(64)}` } };
    releases.push(evidenceRead({ ...release, id: 'rebuild', artifact: rebuilt.artifact }));
    await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'decision', reason: 'ambiguous-artifact' });
    const context = { pin: input.pin, policy: input.policy, now: input.now(), rollout };
    const exposure = { ...observations.exposure, planDigest: input.pin.digest };
    expect(validateCandidateObservations(selected.candidate, { exposure: [evidenceRead(exposure)] }, context)).toHaveLength(1);
    expect(() => validateCandidateObservations(selected.candidate, { exposure: [evidenceRead({ ...exposure, rollout: rebuilt })] }, context)).toThrow('another rollout');
    expect(() => validateCandidateObservations(selected.candidate, {}, { ...context, rollout: rebuilt })).toThrow('receipt does not match');
  });
});
