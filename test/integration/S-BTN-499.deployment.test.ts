import { HOST } from '#host';
import { describe, expect, it, vi } from 'vitest';
import type { ConditionalOperation, DeploymentCandidate, DeploymentJournal, OperationResult } from '../../src/defaults/delivery/contract';
import { deployArtifact, observeDeployment, operationKey, reconcileDeployment, remediateDeployment } from '../../src/defaults/delivery/deployment';
import { ReferenceDeployment } from '../../src/defaults/delivery/reference-deployment';
import { sqliteDeploymentJournal } from '../../src/defaults/delivery/sqlite-journal';

const candidate: DeploymentCandidate = { attempt: 'a', planDigest: 'pin-a', environment: 'disposable',
  audience: ['preview', 'control'], rolloutId: 'rollout-a', artifact: { name: 'checkout', digest: 'artifact-a' } };
const replacement: DeploymentCandidate = { ...candidate, attempt: 'b', planDigest: 'pin-b',
  rolloutId: 'rollout-b', audience: ['control'], artifact: { name: 'checkout', digest: 'artifact-b' } };

function fixture() {
  let now = 100;
  const backend = new ReferenceDeployment(() => now);
  const writer = backend.writer((intent, at) => at < 110 && intent.environment === candidate.environment
    && intent.audience.every((cohort) => candidate.audience.includes(cohort)));
  const rows = new Map<string, ConditionalOperation>();
  const connect = (): DeploymentJournal => ({
    async read(id) { return structuredClone(rows.get(id) ?? null); },
    async pin(intent) {
      if (!rows.has(intent.operationId)) rows.set(intent.operationId, structuredClone(intent));
      return structuredClone(rows.get(intent.operationId)!);
    },
  });
  return { backend, writer, connect, journal: connect(), tick: () => { now += 10; } };
}

describe('S-BTN-499 conditional deployment', () => {
  it.each(['before', 'after'] as const)('reconciles a lost reply %s acceptance across runner takeover', async (when) => {
    const { backend, writer, journal, connect } = fixture();
    backend.stage(candidate.artifact);
    expect(await observeDeployment(backend, candidate, 1)).toEqual({ state: 'pending' });
    const lost = { ...writer, async apply(intent: ConditionalOperation) {
      expect(await journal.read(intent.operationId)).toEqual(intent);
      if (when === 'after') await writer.apply(intent);
      throw new Error('lost reply');
    } };
    expect(await deployArtifact(journal, lost, candidate, 0)).toEqual({ state: 'ambiguous' });
    const retry = vi.fn(writer.apply);
    expect(await deployArtifact(connect(), { ...writer, apply: retry }, candidate, 0)).toMatchObject({ state: 'observed', receipt: { generation: 1 } });
    expect(retry).toHaveBeenCalledTimes(when === 'before' ? 1 : 0);
    expect(await observeDeployment(backend, candidate, 1)).toMatchObject({ state: 'observed', observation: { generation: 1 } });
    expect(await observeDeployment(backend, { ...candidate, audience: ['control'] }, 1)).toEqual({ state: 'ambiguous' });
  });

  it('does not dispatch on pending, ambiguous or mismatched lookup; a known failure needs a new attempt', async () => {
    const { backend, writer, journal } = fixture();
    const apply = vi.fn(writer.apply);
    const alteredReceipt = { operation: { ...candidate, planDigest: 'wrong', action: 'deploy' as const,
      operationId: operationKey(candidate.attempt, 'deploy'), expectedGeneration: 0 }, generation: 1, observedAt: 100,
    active: { id: candidate.rolloutId, artifact: candidate.artifact, generation: 1 } };
    const reads: OperationResult[] = [{ state: 'pending' }, { state: 'ambiguous' }, { state: 'observed', receipt: alteredReceipt }];
    for (const result of reads) {
      const lookup = vi.fn(async () => result);
      expect(await deployArtifact(journal, { lookup, apply }, candidate, 0)).toEqual({ state: result.state === 'pending' ? 'pending' : 'ambiguous' });
    }
    expect(apply).not.toHaveBeenCalled();
    expect(await deployArtifact(journal, writer, candidate, 0)).toEqual({ state: 'failed' });
    backend.stage(candidate.artifact);
    expect(await deployArtifact(journal, writer, candidate, 0)).toEqual({ state: 'failed' });
    expect(await deployArtifact(journal, writer, { ...candidate, planDigest: 'changed' }, 0)).toEqual({ state: 'ambiguous' });
    const retry = { ...candidate, attempt: 'new-attempt', planDigest: 'new-pin' };
    const originalOnly = backend.writer((intent) => intent.attempt === candidate.attempt);
    expect(await deployArtifact(journal, originalOnly, retry, 0)).toEqual({ state: 'refused' });
    expect(await deployArtifact(journal, writer, retry, 0)).toMatchObject({ state: 'observed', receipt: { generation: 1 } });
  });

  it('deduplicates concurrent dispatch of one pinned intent even when both lookups miss', async () => {
    const { backend, writer, journal, connect } = fixture();
    backend.stage(candidate.artifact);
    const apply = vi.fn(writer.apply);
    const both = { ...writer, apply };
    const results = await Promise.all([deployArtifact(journal, both, candidate, 0), deployArtifact(connect(), both, candidate, 0)]);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(results[0]).toMatchObject({ state: 'observed', receipt: { generation: 1 } });
    expect(results[1]).toEqual(results[0]);
  });

  it('serializes competing deliveries and refuses a rollback after replacement between read and effect', async () => {
    const { backend, writer, journal, connect } = fixture();
    backend.stage(candidate.artifact);
    backend.stage(replacement.artifact);
    const loser = { ...replacement, attempt: 'competing' };
    const results = await Promise.all([deployArtifact(journal, writer, candidate, 0), deployArtifact(connect(), writer, loser, 0)]);
    expect(results.map((result) => result.state).sort()).toEqual(['observed', 'superseded']);
    const owner = results[0].state === 'observed' ? candidate : loser;
    const next = { ...replacement, rolloutId: 'rollout-next' };
    const racing = { ...writer, async apply(intent: ConditionalOperation) {
      expect(await deployArtifact(connect(), writer, next, 1)).toMatchObject({ state: 'observed', receipt: { generation: 2 } });
      return await writer.apply(intent);
    } };
    expect(await remediateDeployment(journal, racing, owner, 'rollback')).toEqual({ state: 'superseded' });
    expect(await reconcileDeployment(journal, writer, owner)).toEqual({ state: 'superseded' });
    expect(await observeDeployment(backend, next, 2)).toMatchObject({ state: 'observed' });
    const restricted = backend.writer((_, __, restore) => restore?.attempt === next.attempt);
    expect(await remediateDeployment(journal, restricted, next, 'rollback')).toEqual({ state: 'refused' });
    expect(await remediateDeployment(journal, writer, next, 'rollback')).toMatchObject({ state: 'observed',
      receipt: { generation: 3, operation: { expectedGeneration: 2 }, active: { id: owner.rolloutId, generation: 3 } } });
  });

  it('requires the restored rollout and artifact identity in a rollback receipt', async () => {
    const { backend, writer, journal } = fixture();
    backend.stage(candidate.artifact);
    backend.stage(replacement.artifact);
    expect(await deployArtifact(journal, writer, candidate, 0)).toMatchObject({ state: 'observed' });
    expect(await deployArtifact(journal, writer, replacement, 1)).toMatchObject({ state: 'observed' });
    const rollback = await remediateDeployment(journal, writer, replacement, 'rollback');
    expect(rollback).toMatchObject({ state: 'observed', receipt: { active: {
      id: candidate.rolloutId, artifact: candidate.artifact, generation: 3,
    } } });
    if (rollback.state !== 'observed') throw new Error('expected a rollback receipt');
    const apply = vi.fn(writer.apply);
    for (const active of [
      { generation: 3 },
      { generation: 3, id: ' ', artifact: candidate.artifact },
      { generation: 3, id: candidate.rolloutId, artifact: { name: candidate.artifact.name } },
      { generation: 3, id: candidate.rolloutId, artifact: { name: '', digest: candidate.artifact.digest } },
    ]) {
      // Transport data can violate the static receipt type even when the intent and generation match.
      const lookup = async () => ({ ...rollback, receipt: { ...rollback.receipt, active } }) as OperationResult;
      expect(await remediateDeployment(journal, { lookup, apply }, replacement, 'rollback')).toEqual({ state: 'ambiguous' });
    }
    expect(apply).not.toHaveBeenCalled();
    expect(await reconcileDeployment(journal, backend, replacement, 'rollback')).toEqual(rollback);
  });

  it('classifies only well-formed installation observations', async () => {
    const observation = { candidate, generation: 1, observedAt: 100 };
    for (const observedAt of [NaN, Infinity, -1, 0.5]) {
      expect(await observeDeployment({ current: async () => ({ ...observation, observedAt }) }, candidate, 1))
        .toEqual({ state: 'ambiguous' });
    }
    for (const generation of [NaN, Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(await observeDeployment({ current: async () => ({ ...observation, generation }) }, candidate, 1))
        .toEqual({ state: 'ambiguous' });
    }
    const newer = { current: async () => ({ ...observation, generation: 2 }) };
    expect(await observeDeployment(newer, candidate, -1)).toEqual({ state: 'ambiguous' });
    expect(await observeDeployment(newer, candidate, 1)).toEqual({ state: 'superseded' });
  });

  it('leaves cancellation unresolved until the exact stop receipt is read, and checks authority at dispatch', async () => {
    const { backend, writer, journal, connect, tick } = fixture();
    backend.stage(candidate.artifact);
    let accept!: () => void;
    const paused = new Promise<void>((resolve) => { accept = resolve; });
    let dispatching!: () => void;
    const inFlight = new Promise<void>((resolve) => { dispatching = resolve; });
    const deploy = deployArtifact(journal, { ...writer, async apply(intent) {
      dispatching();
      await paused;
      await writer.apply(intent);
      throw new Error('lost deploy reply');
    } }, candidate, 0);
    await inFlight;
    try {
      const stop = vi.fn(writer.apply);
      expect(await remediateDeployment(connect(), { ...writer, apply: stop }, candidate, 'stop')).toEqual({ state: 'pending' });
      expect(stop).not.toHaveBeenCalled();
    } finally { accept(); await deploy; }
    expect(await reconcileDeployment(connect(), backend, candidate)).toMatchObject({ state: 'observed', receipt: { generation: 1 } });

    tick();
    expect(await remediateDeployment(connect(), writer, candidate, 'stop')).toEqual({ state: 'refused' });
    expect(await observeDeployment(backend, candidate, 1)).toMatchObject({ state: 'observed' });
    const renewed = backend.writer((intent) => intent.action === 'stop' && intent.attempt === candidate.attempt);
    const loss = { ...renewed, async apply(intent: ConditionalOperation) {
      await renewed.apply(intent);
      throw new Error('lost stop reply');
    } };
    expect(await remediateDeployment(connect(), loss, candidate, 'stop')).toEqual({ state: 'ambiguous' });
    expect(await backend.current(candidate.environment)).toBeNull();
    expect(await reconcileDeployment(connect(), { lookup: async () => ({ state: 'ambiguous' }) }, candidate, 'stop')).toEqual({ state: 'ambiguous' });
    expect(await reconcileDeployment(connect(), backend, candidate, 'stop')).toMatchObject({ state: 'observed',
      receipt: { observedAt: 110, generation: 2, active: null, operation: { action: 'stop', expectedGeneration: 1 } } });
    const duplicate = vi.fn(renewed.apply);
    expect(await remediateDeployment(connect(), { ...renewed, apply: duplicate }, candidate, 'stop')).toMatchObject({ state: 'observed' });
    expect(duplicate).not.toHaveBeenCalled();
  });

  it.runIf(HOST === 'local')('reopens a durable journal after the first runner exits', async () => {
    const sqlite = 'node:sqlite';
    const { DatabaseSync } = await import(/* @vite-ignore */ sqlite) as typeof import('node:sqlite');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'baton-delivery-'));
    try {
      const { backend, writer } = fixture();
      backend.stage(candidate.artifact);
      const path = join(dir, 'journal.db');
      const first = new DatabaseSync(path);
      try {
        const journal = sqliteDeploymentJournal(first);
        const apply = vi.fn(writer.apply);
        first.exec('BEGIN');
        try {
          expect(await deployArtifact(journal, { ...writer, apply }, candidate, 0)).toEqual({ state: 'ambiguous' });
          expect(apply).not.toHaveBeenCalled();
        } finally { first.exec('ROLLBACK'); }
        expect(await backend.current(candidate.environment)).toBeNull();
        expect(await journal.read(operationKey(candidate.attempt, 'deploy'))).toBeNull();

        const lost = { ...writer, async apply(intent: ConditionalOperation) { await writer.apply(intent); throw new Error('reply lost'); } };
        expect(await deployArtifact(journal, lost, candidate, 0)).toEqual({ state: 'ambiguous' });
      } finally { first.close(); }
      const second = new DatabaseSync(path);
      try {
        const journal = sqliteDeploymentJournal(second);
        expect(await journal.read(operationKey(candidate.attempt, 'deploy'))).toMatchObject({ planDigest: candidate.planDigest });
        expect(await deployArtifact(journal, writer, candidate, 1)).toEqual({ state: 'ambiguous' });
        expect(await reconcileDeployment(journal, backend, candidate)).toMatchObject({ state: 'observed', receipt: { generation: 1 } });
      } finally { second.close(); }
    } finally { rmSync(dir, { recursive: true }); }
  });
});
