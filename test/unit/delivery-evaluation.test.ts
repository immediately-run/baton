import { describe, expect, it } from 'vitest';
import type { EvidenceReader, ExposureObservation, Observation, Window } from '../../src/defaults/delivery/contract';
import { evaluateRollout, observeRollout } from '../../src/defaults/delivery/evaluate';
import { pinDeliveryPlan } from '../../src/defaults/delivery/plan';
import { deliveryFixture, evidenceRead } from '../fixtures/delivery';

function fixture() {
  const { plan, policy, pin, rollout, observations } = deliveryFixture();
  const window = { from: 1120, to: 1320 };
  const context = { pin, policy, target: { rollout, startedAt: window.from }, now: window.to };
  const sample = <T extends Observation>(item: T, span: Window, cohort: string): T => ({
    ...item, id: `${item.id}-${cohort}-${span.from}`, observedAt: span.to, window: span, cohort,
  });
  const samples = (span = window) => ({
    exposure: plan.audience.map((cohort): ExposureObservation => sample(observations.exposure, span, cohort)),
    functional: plan.audience.map((cohort) => sample(observations.functional, span, cohort)),
    health: plan.audience.map((cohort) => sample(observations.health, span, cohort)),
  });
  return { context, plan, window, samples };
}

function reads(samples: ReturnType<ReturnType<typeof fixture>['samples']>) {
  return { exposure: samples.exposure.map((item) => evidenceRead(item)),
    functional: samples.functional.map((item) => evidenceRead(item)), health: samples.health.map((item) => evidenceRead(item)) };
}

describe('S-BTN-500 bounded rollout evaluation', () => {
  it('passes at the window boundary and accepts adjacent buckets in any order', () => {
    const { context, window, samples } = fixture();
    const split = window.from + 100;
    const first = samples({ from: window.from, to: split });
    const last = samples({ from: split, to: window.to });
    const batch = reads({ exposure: [...last.exposure, ...first.exposure], functional: first.functional, health: [...last.health, ...first.health] });
    expect(evaluateRollout(reads(first), { ...context, now: window.to - 1 })).toMatchObject({
      status: 'still-waiting', reasons: expect.arrayContaining(['window-open']), nextObservationAt: window.to,
    });
    const result = evaluateRollout(batch, context);
    expect(result).toMatchObject({ status: 'passed', reasons: [], nextObservationAt: null, referencesTruncated: true });
    expect(result.references).toHaveLength(8);
    expect(evaluateRollout({ ...batch, exposure: batch.exposure.toReversed() }, context)).toEqual(result);
  });

  it('requires traffic, coverage and journey and health minima independently in each cohort', () => {
    const { context, samples } = fixture();
    const batch = samples();
    for (const [eligibleRequests, servedRequests] of [[120, 0], [120, 59], [241, 60]]) {
      const exposure = [{ ...batch.exposure[0], eligibleRequests, servedRequests }, batch.exposure[1]];
      const usable = servedRequests > 0 ? batch : { functional: batch.functional.slice(1), health: batch.health.slice(1) };
      expect(evaluateRollout(reads({ ...usable, exposure }), context)).toMatchObject({
        status: 'still-waiting', reasons: expect.arrayContaining(['insufficient-exposure']),
      });
    }
    batch.exposure[0] = { ...batch.exposure[0], eligibleRequests: 240, servedRequests: 60 };
    batch.health[0] = { ...batch.health[0], value: 100, samples: 60 };
    batch.functional[0] = { ...batch.functional[0], runs: 2, passed: 2 };
    expect(evaluateRollout(reads(batch), context).status).toBe('passed');
    const short = reads({ ...batch, exposure: [{ ...batch.exposure[0], servedRequests: 59 }, batch.exposure[1]] });
    expect(evaluateRollout({ ...short, exposure: [...short.exposure, short.exposure[0]] }, context).reasons)
      .toEqual(['insufficient-exposure']);
    batch.functional[0] = { ...batch.functional[0], runs: 1, passed: 1 };
    batch.health[0] = { ...batch.health[0], samples: 59 };
    const once = reads(batch);
    expect(evaluateRollout({ ...once, functional: [...once.functional, once.functional[0]], health: [...once.health, once.health[0]] }, context))
      .toMatchObject({ status: 'still-waiting', reasons: ['incomplete-functional', 'incomplete-health'] });
  });

  it('fails a bad journey or breached limit without averaging it away or waiting to meet minima', () => {
    const { context, window, samples } = fixture();
    const span = { ...window, to: window.from + 30 };
    const batch = samples(span);
    batch.functional[0] = { ...batch.functional[0], passed: 0, runs: 1 };
    batch.health[1] = { ...batch.health[1], value: 101, samples: 1 };
    const evidence = reads(batch);
    expect(evaluateRollout(evidence, { ...context, now: span.to })).toMatchObject({
      status: 'failed', reasons: ['breached-health-limit', 'failed-journey'], nextObservationAt: null,
      references: expect.arrayContaining([evidence.functional[0].pointer, evidence.health[1].pointer]),
    });
  });

  it('requires gap-free health for the full interval and does not prorate a straddling bucket', () => {
    const { context, window, samples } = fixture();
    const batch = samples();
    batch.health[0] = { ...batch.health[0], window: { ...window, from: window.from + 1 } };
    expect(evaluateRollout(reads(batch), context)).toMatchObject({ reasons: ['incomplete-health'] });
    expect(evaluateRollout(reads(samples({ ...window, from: window.from - 1 })), context)).toMatchObject({
      status: 'still-waiting', reasons: expect.arrayContaining(['insufficient-exposure']), references: [],
    });
  });

  it('admits a full health batch at the budget and refuses a plan requiring 65 buckets', () => {
    const { context, plan, samples } = fixture();
    const batch = samples();
    const audience = ['north', 'south', 'east', 'west', 'central'];
    const policy = { ...context.policy, audience };
    const health = Array.from({ length: 16 }, (_, i) => ({ ...plan.health[0], id: `check-${i}` }));
    const cohorts = audience.slice(0, 4);
    const pin = pinDeliveryPlan({ ...plan, audience: cohorts, health }, policy);
    const bind = <T extends Observation>(item: T, cohort: string, suffix = ''): T => ({
      ...item, cohort, planDigest: pin.digest, id: `${item.id}-${cohort}${suffix}`,
    });
    const full = reads({
      exposure: cohorts.map((cohort) => bind(batch.exposure[0], cohort)),
      functional: cohorts.map((cohort) => bind(batch.functional[0], cohort)),
      health: cohorts.flatMap((cohort) => health.map(({ id }) => bind({ ...batch.health[0], check: id }, cohort, `-${id}`))),
    });
    expect(full.health).toHaveLength(64);
    expect(evaluateRollout(full, { ...context, policy, pin }).status).toBe('passed');
    expect(evaluateRollout({ ...full, health: [...full.health, full.health[0]] }, { ...context, policy, pin }).reasons)
      .toEqual(['invalid-evidence']);
    expect(() => pinDeliveryPlan({ ...plan, audience, health: health.slice(0, 13) }, policy)).toThrow('health observation budget');
  });

  it('waits or asks for a decision on incomplete, contradictory and stale evidence at the pinned deadline', () => {
    const { context, plan, samples } = fixture();
    // Closing the window at 1600 makes its end exactly fresh at the 2000 deadline.
    const target = { ...context.target, startedAt: 1600 - plan.windowMs };
    const full = reads(samples({ from: target.startedAt, to: 1600 }));
    const stale = reads(samples({ from: target.startedAt - 1, to: 1599 }));
    const conflict = { ...full, health: [...full.health, evidenceRead({
      ...samples({ from: target.startedAt, to: 1600 }).health[0], value: 2,
    })] };
    const before = { ...context, target, now: plan.deadline - 1 };
    const deadline = { ...before, now: plan.deadline };
    expect(evaluateRollout({}, before)).toMatchObject({ status: 'still-waiting', nextObservationAt: plan.deadline });
    expect(evaluateRollout({}, deadline)).toMatchObject({ status: 'decision-required', reasons: expect.arrayContaining(['insufficient-exposure']) });
    expect(evaluateRollout(conflict, before)).toMatchObject({ status: 'still-waiting', reasons: ['invalid-evidence'] });
    expect(evaluateRollout(conflict, deadline)).toMatchObject({ status: 'decision-required', reasons: ['invalid-evidence'] });
    expect(evaluateRollout(stale, deadline)).toMatchObject({ status: 'decision-required', reasons: ['stale-evidence'] });
    const mixed = { ...stale, health: [stale.health[0], { ...stale.health[1], writer: 'unknown' }] };
    for (const health of [mixed.health, mixed.health.toReversed()]) {
      expect(evaluateRollout({ ...mixed, health }, deadline)).toMatchObject({ status: 'decision-required', reasons: ['invalid-evidence'] });
    }
    expect(evaluateRollout(full, deadline).status).toBe('passed');
    expect(evaluateRollout(full, { ...deadline, now: plan.deadline + 1 })).toMatchObject({ status: 'decision-required', reasons: ['deadline-elapsed'] });
  });

  it('does not let replacements or different revisions complete an earlier window', () => {
    const { context, window, samples } = fixture();
    const split = window.from + 100;
    const first = samples({ ...window, to: split });
    const last = samples({ ...window, from: split });
    const current = context.target.rollout;
    for (const replacement of [{ ...current, generation: 2 }, { ...current, artifact: { ...current.artifact, digest: `sha256:${'b'.repeat(64)}` } }]) {
      const later = { exposure: last.exposure.map((item) => ({ ...item, rollout: replacement })),
        functional: last.functional.map((item) => ({ ...item, rollout: replacement })), health: last.health.map((item) => ({ ...item, rollout: replacement })) };
      const combined = reads({ exposure: [...first.exposure, ...later.exposure], functional: later.functional, health: later.health });
      expect(evaluateRollout(combined, context)).toMatchObject({ status: 'still-waiting', reasons: ['invalid-evidence'] });
    }
    first.exposure[0] = { ...first.exposure[0], state: 'superseded', replacement: { ...current, generation: 2 } };
    expect(evaluateRollout(reads(first), context)).toMatchObject({ status: 'failed', reasons: ['rollout-superseded'] });
    const full = reads(samples());
    const later = samples({ from: window.to, to: window.to + 1 });
    later.exposure[0] = { ...later.exposure[0], state: 'stopped' };
    expect(evaluateRollout({ ...full, exposure: [...full.exposure, evidenceRead(later.exposure[0])] }, { ...context, now: window.to + 1 }))
      .toMatchObject({ status: 'failed', reasons: ['rollout-stopped'] });
  });

  it('resets all checks after remediation, without extending the deadline', () => {
    const { context, plan, window, samples } = fixture();
    const old = reads(samples());
    const target = { ...context.target, startedAt: window.to };
    const now = target.startedAt + plan.windowMs;
    const fresh = reads(samples({ from: target.startedAt, to: now }));
    expect(evaluateRollout({ exposure: fresh.exposure, functional: old.functional, health: old.health }, { ...context, target, now }).status)
      .not.toBe('passed');
    expect(evaluateRollout(old, { ...context, target, now })).toMatchObject({ status: 'still-waiting', references: [] });
    expect(evaluateRollout(fresh, { ...context, target, now }).status).toBe('passed');
    expect(evaluateRollout({}, { ...context, target: { ...target, startedAt: plan.deadline }, now: plan.deadline }))
      .toMatchObject({ status: 'decision-required', reasons: ['window-does-not-fit'] });
  });

  it('refuses writer, units, future times, mixed populations, and evidence for a different attempt or plan', () => {
    const { context, plan, samples } = fixture();
    const batch = samples();
    const full = reads(batch);
    for (const item of [{ ...batch.health[0], unit: 'ms' as const }, { ...batch.health[0], observedAt: context.now + 1 },
      { ...batch.health[0], cohort: 'west' }]) {
      expect(evaluateRollout({ ...full, health: [evidenceRead(item), full.health[1]] }, context).reasons).toEqual(['invalid-evidence']);
    }
    expect(evaluateRollout({ ...full, health: [{ ...full.health[0], writer: 'unknown' }, full.health[1]] }, context).reasons).toEqual(['invalid-evidence']);
    for (const changed of [{ ...plan, attempt: 'attempt-2' }, { ...plan, health: [{ ...plan.health[0], threshold: 500 }] }]) {
      const pin = pinDeliveryPlan(changed, context.policy);
      expect(evaluateRollout(full, { ...context, pin }).reasons).toEqual(['invalid-evidence']);
      expect(evaluateRollout(full, { ...context, pin: { ...pin, digest: context.pin.digest } }).reasons).toEqual(['invalid-attempt']);
    }
  });

  it('reads only pinned sources through a deterministic adapter and handles read outages', async () => {
    const { context, plan, window, samples } = fixture();
    const batch = reads(samples());
    const requests: Parameters<EvidenceReader['read']>[0][] = [];
    const reader: EvidenceReader = { async read(request) {
      requests.push(request);
      return request.kind in batch ? batch[request.kind as keyof typeof batch] : [];
    } };
    expect(await observeRollout(reader, context)).toEqual(evaluateRollout(batch, context));
    expect(requests).toEqual((['exposure', 'functional', 'health'] as const).map((kind) => ({
      kind, planDigest: context.pin.digest, source: plan.inputs[kind].source, observation: { rollout: context.target.rollout, window, asOf: context.now },
    })));
    expect(await observeRollout(reader, { ...context, now: plan.deadline + 1 })).toMatchObject({ reasons: ['deadline-elapsed'] });
    expect(requests).toHaveLength(3);
    const offline: EvidenceReader = { async read() { throw new Error('deployment diagnostic not in verdict'); } };
    expect(await observeRollout(offline, context)).toMatchObject({ status: 'still-waiting', reasons: ['read-unavailable'], references: [] });
    expect(await observeRollout(offline, { ...context, now: plan.deadline })).toMatchObject({ status: 'decision-required', reasons: ['read-unavailable'] });
  });

  it('schedules a check within the window and can see a breach at the suggested time', async () => {
    const { context, plan, window, samples } = fixture();
    const empty: EvidenceReader = { async read() { return []; } };
    const first = await observeRollout(empty, { ...context, now: window.from });
    expect(first).toMatchObject({ status: 'still-waiting', nextObservationAt: window.from + 50 });
    const now = first.nextObservationAt!;
    const batch = samples({ ...window, to: now });
    batch.health[0] = { ...batch.health[0], value: 101 };
    expect(evaluateRollout(reads(batch), { ...context, now })).toMatchObject({ status: 'failed', reasons: ['breached-health-limit'] });
    expect(evaluateRollout({}, context).nextObservationAt).toBe(window.to + 50);
    expect(evaluateRollout({}, { ...context, now: plan.deadline - 1 }).nextObservationAt).toBe(plan.deadline);
  });

  it('keeps checked failures during unrelated outages but cannot pass with a missing source', async () => {
    const { context, plan, samples } = fixture();
    const span = { from: plan.deadline - plan.windowMs, to: plan.deadline - 1 };
    const target = { ...context.target, startedAt: span.from };
    const healthy = reads(samples(span));
    const batch = samples(span);
    batch.exposure[0] = { ...batch.exposure[0], state: 'stopped' };
    batch.health[0] = { ...batch.health[0], value: 101 };
    batch.functional[0] = { ...batch.functional[0], passed: 0 };
    const bad = reads(batch);
    const reader = (evidence: typeof bad, offline: keyof typeof bad): EvidenceReader => ({ async read({ kind }) {
      if (kind === offline) throw new Error('source offline');
      return evidence[kind as keyof typeof bad];
    } });
    for (const now of [plan.deadline - 1, plan.deadline]) {
      const current = { ...context, target, now };
      for (const [kind, offline, reason] of [
        ['exposure', 'health', 'rollout-stopped'], ['health', 'functional', 'breached-health-limit'],
        ['functional', 'health', 'failed-journey'],
      ] as const) {
        const evidence = { ...healthy, [kind]: bad[kind] };
        expect(await observeRollout(reader(evidence, offline), current)).toMatchObject({
          status: 'failed', reasons: [reason], references: [bad[kind][0].pointer], nextObservationAt: null,
        });
      }
      const expected = { status: now === plan.deadline ? 'decision-required' : 'still-waiting', reasons: ['read-unavailable'], references: [] };
      expect(await observeRollout(reader(bad, 'exposure'), current)).toMatchObject(expected);
      expect(await observeRollout(reader(healthy, 'health'), current)).toMatchObject(expected);
    }
    const full = reads(samples({ ...span, to: plan.deadline }));
    const current = { ...context, target, now: plan.deadline };
    expect(evaluateRollout(full, current).status).toBe('passed');
    expect(await observeRollout(reader(full, 'health'), current)).toMatchObject({ status: 'decision-required', reasons: ['read-unavailable'] });
  });
});
