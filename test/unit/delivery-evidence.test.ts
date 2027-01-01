import { describe, expect, it } from 'vitest';
import { checkSchemaSet, validate } from '../../src/shared/schema.mjs';
import { observationKinds, type EvidenceReader } from '../../src/defaults/delivery/contract';
import { validateDeliveryObservations } from '../../src/defaults/delivery/observations';
import { pinDeliveryPlan } from '../../src/defaults/delivery/plan';
import { deliverySchema, deliverySchemas } from '../../src/defaults/delivery/schemas';
import { deliveryFixture, evidenceRead } from '../fixtures/delivery';

describe('S-BTN-497 production delivery evidence', () => {
  it('executes all schema fixtures through a disposable reader for a shared release and two cohorts', async () => {
    const { plan, observations, context, reads } = deliveryFixture();
    expect(checkSchemaSet(deliverySchemas, deliverySchema)).toEqual([]);
    expect(validate(plan, 'delivery:plan@1', deliverySchema)).toEqual([]);
    const reader: EvidenceReader = { async read({ kind, planDigest, source }) {
      expect(planDigest).toBe(context.pin.digest);
      expect(source).toBe(`${kind}-source`);
      return reads[kind];
    } };
    reads.forge.push(evidenceRead({ ...observations.forge, id: 'forge-2', requirement: 'change-1', change: plan.requiredRevisions[1] }));
    reads.exposure.push(evidenceRead({ ...observations.exposure, id: 'exposure-2', cohort: 'south' }));
    for (const kind of observationKinds) {
      expect(validate(observations[kind], `delivery:${kind}@1`, deliverySchema)).toEqual([]);
      await expect(reader.read({ kind, planDigest: context.pin.digest, source: plan.inputs[kind].source })).resolves.toEqual(reads[kind]);
    }
    expect(validateDeliveryObservations({ ...reads, release: [...reads.release, ...reads.release] }, context)).toHaveLength(7);
  });

  it('refuses malformed versions, clocks, pointers, and sources or writers not admitted for that fact', () => {
    const { plan, policy, context, reads } = deliveryFixture();
    expect(() => pinDeliveryPlan({ ...plan, version: 2 }, policy)).toThrow('/version');
    expect(() => pinDeliveryPlan({ ...plan, deadline: undefined }, policy)).toThrow('/deadline');
    expect(() => pinDeliveryPlan({ ...plan, deadline: 1050 }, policy)).toThrow('does not fit');
    expect(() => pinDeliveryPlan({ ...plan, exception: { ...plan.exception, route: 'other' } }, policy)).toThrow('not admitted');
    const read = reads.health[0];
    for (const [changes, reason] of [
      [{ writer: 'forge-writer' }, 'not admitted'],
      [{ source: 'other-source' }, 'not admitted'],
      [{ pointer: { ...read.pointer, uri: 'http://example.test/health' } }, 'invalid pointer'],
      [{ pointer: { ...read.pointer, digest: `sha256:${'e'.repeat(64)}` } }, 'integrity mismatch'],
      [{ body: new Uint8Array(4097) }, 'exceeds limit'],
    ] as const) expect(() => validateDeliveryObservations({ health: [{ ...read, ...changes }] }, context)).toThrow(reason);
    expect(() => validateDeliveryObservations(reads, { ...context, now: 1761 })).toThrow('stale');
    expect(() => validateDeliveryObservations(reads, { ...context, now: 2001 })).toThrow('attempt clock');
    const future = { ...deliveryFixture().observations.forge, observedAt: 1381 };
    expect(() => validateDeliveryObservations({ forge: [evidenceRead(future)] }, context)).toThrow('attempt clock');
    const unsupported = { ...future, version: 2 };
    expect(() => validateDeliveryObservations({ forge: [evidenceRead(unsupported as typeof future)] }, context)).toThrow('/version');
  });

  it('refuses duplicate and contradictory membership, invalid units, and inconsistent or overlapping samples', () => {
    const { observations: o, context, reads } = deliveryFixture();
    const release = (revisions: typeof o.release.revisions, id = o.release.id) => evidenceRead({ ...o.release, revisions, id });
    expect(() => validateDeliveryObservations({ release: [release([o.release.revisions[0], o.release.revisions[0]])] }, context)).toThrow('ambiguous release');
    expect(() => validateDeliveryObservations({ release: [reads.release[0], release(o.release.revisions.slice(1), 'another')] }, context)).toThrow('conflicting release');
    expect(() => validateDeliveryObservations({ release: [reads.release[0], release(o.release.revisions.slice(1))] }, context)).toThrow('conflicting observation id');
    expect(() => validateDeliveryObservations({ forge: [...reads.forge, evidenceRead({ ...o.forge, id: 'forge-2', change: { ...o.forge.change, revision: '3'.repeat(40) } })] }, context)).toThrow('conflicting forge');
    expect(() => validateDeliveryObservations({ ...reads, health: [evidenceRead({ ...o.health, unit: 'ms' })] }, context)).toThrow('unit');
    expect(() => validateDeliveryObservations({ ...reads, health: [evidenceRead({ ...o.health, value: 10_001 })] }, context)).toThrow('unit');
    expect(() => validateDeliveryObservations({ ...reads, functional: [evidenceRead({ ...o.functional, passed: 6 })] }, context)).toThrow('inconsistent functional');
    expect(() => validateDeliveryObservations({ ...reads, exposure: [evidenceRead({ ...o.exposure, servedRequests: 121 })] }, context)).toThrow('inconsistent exposure');
    expect(() => validateDeliveryObservations({ ...reads, health: [...reads.health, evidenceRead({ ...o.health, id: 'health-2' })] }, context)).toThrow('overlapping');
  });

  it('refuses duplicate JSON members in integrity-checked bytes, including escaped nested keys', () => {
    const { observations: { release }, context } = deliveryFixture();
    const text = JSON.stringify(release);
    for (const ambiguous of [
      text.replace('"revisions":', '"revisions":[],"revisions":'),
      text.replace('"repository":', String.raw`"reposit\u006fry":"other/repo","repository":`),
    ]) {
      expect(JSON.parse(ambiguous)).toEqual(release);
      expect(() => validateDeliveryObservations({ release: [evidenceRead(release, ambiguous)] }, context)).toThrow('duplicate JSON member');
    }
  });

  it('reads one complete release manifest at the plan and schema membership limits', () => {
    const { plan, policy, observations: o, context } = deliveryFixture();
    const repository = `${'a'.repeat(80)}/${'b'.repeat(79)}`;
    const revisions = Array.from({ length: 32 }, (_, i) => ({ repository, revision: i.toString(16).padStart(40, '0') }));
    const requiredChanges = revisions.slice(16).map((_, i) => ({ repository, id: `change-${i}` }));
    const pin = pinDeliveryPlan({ ...plan, requiredChanges, requiredRevisions: revisions.slice(0, 16) }, policy);
    const forge = requiredChanges.map(({ id }, i) => evidenceRead({ ...o.forge, planDigest: pin.digest,
      id: `forge-${i}`, requirement: id, change: revisions[16 + i] }));
    const release = { ...o.release, planDigest: pin.digest, revisions, id: 'i'.repeat(80),
      artifact: { ...o.release.artifact, name: 'a'.repeat(80) } };
    const manifest = evidenceRead(release);
    expect(manifest.body.byteLength).toBeGreaterThan(4096);
    const accepted = validateDeliveryObservations({ forge, release: [manifest] }, { ...context, pin });
    expect(accepted).toHaveLength(17);
    expect(accepted.at(-1)?.observation).toEqual(release);
    expect(() => validateDeliveryObservations({ release: [evidenceRead(release, JSON.stringify(release).padEnd(8193))] }, { ...context, pin }))
      .toThrow('exceeds limit');
  });

  it('accepts continuous served exposure across adjacent intervals but not across gaps or zero traffic', () => {
    const { observations: o, context, reads } = deliveryFixture();
    const first = evidenceRead({ ...o.exposure, window: { from: 1120, to: 1230 } });
    const second = { ...o.exposure, id: 'exposure-2', window: { from: 1230, to: 1340 } };
    expect(validateDeliveryObservations({ ...reads, exposure: [evidenceRead(second), first] }, context)).toHaveLength(6);
    for (const sample of [
      { ...second, window: { ...second.window, from: 1231 } }, { ...second, servedRequests: 0 },
      { ...second, cohort: 'south' },
    ]) expect(() => validateDeliveryObservations({ ...reads, exposure: [first, evidenceRead(sample)] }, context)).toThrow('coverage');
  });

  it('represents partial and superseded exposure without borrowing a replacement rollout or another cohort', () => {
    const { observations: o, context, reads, rollout } = deliveryFixture();
    const replacement = { ...rollout, generation: 2, artifact: { ...rollout.artifact, digest: `sha256:${'b'.repeat(64)}` } };
    const partial = { ...reads, release: [...reads.release, evidenceRead({ ...o.release, id: 'release-2', artifact: replacement.artifact })] };
    expect(validateDeliveryObservations(partial, context)).toHaveLength(6);
    expect(() => validateDeliveryObservations({ ...partial, health: [evidenceRead({ ...o.health, cohort: 'south' })] }, context)).toThrow('coverage');
    const terminal = { ...partial, exposure: [evidenceRead({ ...o.exposure, state: 'superseded', replacement })] };
    expect(validateDeliveryObservations(terminal, context).find((x) => x.observation.kind === 'exposure')?.observation)
      .toMatchObject({ state: 'superseded', replacement });
    expect(() => validateDeliveryObservations({ ...terminal, health: [evidenceRead({ ...o.health, rollout: replacement })] }, context)).toThrow('another rollout');
    const laterSample = evidenceRead({ ...o.exposure, id: 'exposure-3', observedAt: 1370, window: { from: 1340, to: 1370 } });
    expect(() => validateDeliveryObservations({ ...terminal, exposure: [...terminal.exposure, laterSample] }, context)).toThrow('terminal');
  });

  it('pins each material edit and rejects old observations on a new authorized attempt', () => {
    const { plan, policy, pin, reads, context } = deliveryFixture();
    for (const edit of [
      { health: [{ ...plan.health[0], threshold: 101 }] }, { audience: ['north'] },
      { requiredRevisions: [{ ...plan.requiredRevisions[0], revision: '3'.repeat(40) }] }, { deadline: 2001 },
    ]) {
      expect(pinDeliveryPlan({ ...plan, ...edit }, policy).digest).not.toBe(pin.digest);
      expect(() => pinDeliveryPlan({ ...plan, ...edit }, policy, pin.digest)).toThrow('new attempt');
    }
    const reordered = { ...plan, audience: [...plan.audience].reverse(), requiredRevisions: [...plan.requiredRevisions].reverse() };
    expect(pinDeliveryPlan(reordered, policy, pin.digest)).toEqual(pin);
    expect(Object.isFrozen(pin)).toBe(true);
    const next = pinDeliveryPlan({ ...plan, attempt: 'attempt-2', startedAt: 1300 }, policy);
    expect(() => validateDeliveryObservations(reads, { ...context, pin: next })).toThrow('another attempt');
  });

  it('refuses sparse plan sets rather than pinning an attempt it cannot reopen', () => {
    const { plan, policy, context } = deliveryFixture();
    expect(() => pinDeliveryPlan({ ...plan, requiredRevisions: new Array(1) }, policy)).toThrow('/requiredRevisions/0: sparse array');
    const pin = pinDeliveryPlan({ ...plan, requiredRevisions: [] }, policy);
    expect(validateDeliveryObservations({}, { ...context, pin })).toEqual([]);
  });
});
