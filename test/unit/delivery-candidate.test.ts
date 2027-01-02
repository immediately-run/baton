import { describe, expect, it, vi } from 'vitest';
import { signatureOf } from '../../src/core/graph';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { resolveReleaseCandidate, validateCandidateObservations, type RecordedInvocation } from '../../src/defaults/delivery/candidate';
import type { ChildRevisionObservation } from '../../src/defaults/delivery/contract';
import { pinDeliveryPlan } from '../../src/defaults/delivery/plan';
import { deliveryFixture, evidenceRead } from '../fixtures/delivery';

function fixture(station = CREATE_PR_COURSE.legs['merged-by-hand'].to) {
  const { plan, policy, observations, rollout } = deliveryFixture();
  // Neither repository's resolved revision is supplied as a pin or an end output.
  const pin = pinDeliveryPlan({ ...plan, requiredRevisions: [] }, policy);
  const record: RecordedInvocation = { id: 'invoke-7', planDigest: pin.digest,
    child: { id: 'D-41', course: 'create-pr', state: 'done', station } };
  const bindings: ChildRevisionObservation[] = plan.requiredChanges.map(({ id, repository }, i) => ({
    ...observations.forge, planDigest: pin.digest, id: `proof-${i}`, requirement: id,
    change: plan.requiredRevisions[i], invocation: record.id, child: 'D-41',
    pullRequest: station === 'confirmed' && i === 1 ? null
      : { repository, number: 7, boundHead: 'f'.repeat(40), mergedHead: 'f'.repeat(40) },
  }));
  const release = { ...observations.release, planDigest: pin.digest };
  const forgeReads = new Map(bindings.map((item) => [item.change.repository, evidenceRead(item)]));
  const releases = [evidenceRead(release)];
  const input = { pin, policy, record, now: () => 1380 };
  const readers = {
    forge: vi.fn(async ({ repository }: { repository: string }) => forgeReads.get(repository) ?? null),
    release: vi.fn(async () => releases),
  };
  return { input, readers, bindings, forgeReads, releases, release, rollout, observations };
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
      } });
      expect(readers.forge).toHaveBeenCalledTimes(2);
      expect(readers.forge).toHaveBeenCalledWith({ invocation: 'invoke-7', child: 'D-41', repository: 'shop/search',
        id: 'change-1', planDigest: input.pin.digest, source: 'forge-source', deadline: 2000 });
      expect(readers.release).toHaveBeenCalledOnce();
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
    const [item] = bindings;
    const { pullRequest, ...unbound } = item;
    if (!pullRequest) throw new Error('expected merged PR');
    for (const read of [
      evidenceRead(item, JSON.stringify({ ...unbound, title: 'D-41' })),
      evidenceRead({ ...item, change: { ...item.change, repository: 'other/repo' } }),
      evidenceRead({ ...item, pullRequest: { ...pullRequest, repository: 'other/repo' } }),
      evidenceRead({ ...item, pullRequest: null }),
      evidenceRead({ ...item, child: 'D-99' }),
      evidenceRead({ ...item, invocation: 'old-invocation' }),
      evidenceRead({ ...item, pullRequest: { ...pullRequest, mergedHead: 'e'.repeat(40) } }),
      { ...evidenceRead(item), writer: 'runner-not-admitted' },
    ]) {
      forgeReads.set(item.change.repository, read);
      await expect(resolveReleaseCandidate(input, readers)).resolves.toEqual({ state: 'decision', reason: 'invalid-forge-evidence' });
    }
    expect(readers.release).not.toHaveBeenCalled();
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
