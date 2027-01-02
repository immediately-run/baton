import { describe, expect, it } from 'vitest';
import {
  executionAdmission, executionPreferenceMisses, executionResult, resolveExecutionRequirements,
  type ExecutionDimension, type ExecutionSubject,
} from '../../src/core/executionRequirements';

const author: ExecutionSubject = {
  arena: 'work', ticket: 'T-1', course: 'create-pr', course_version: 'course-v1', leg: 'implement',
  run: 'r_author', attempt: 1, pass: 'single', revision: 'head',
};
const reviewer = { ...author, leg: 'review', run: 'r_review', pass: 'left' };
const fix = { ...author, leg: 'fix', run: 'r_fix' };
const policy_version = 'work/policy-1';
const instrument = { source: 'instrument', writer: 'trusted-observer' } as const;
const declaration = { source: 'declaration', writer: 'review-runner' } as const;
const baton = { source: 'baton', writer: 'baton' } as const;

function layer(dimension: ExecutionDimension, source: string, instruments?: string[]) {
  return { version: 1, requirements: { [dimension]: { source, ...(instruments && { instruments }) } } };
}
function resolve(input: Parameters<typeof resolveExecutionRequirements>[0]) {
  const resolved = resolveExecutionRequirements(input);
  if (!resolved.ok) throw new Error(JSON.stringify(resolved));
  return resolved.plan;
}
function finding(dimension: ExecutionDimension, proof: { source: 'instrument' | 'declaration' | 'baton'; writer: string }, holds = true) {
  return { dimension, ...proof, policy_version, subject: reviewer, comparison: author, holds };
}
function check(dimension: ExecutionDimension, findings: ReturnType<typeof finding>[] = [], comparisons = [author]) {
  return { version: 1, subject: reviewer, policy_version, comparisons: { [dimension]: comparisons }, findings };
}

describe('S-BTN-506: execution requirements', () => {
  it.each([
    ['context_freshness', declaration, instrument],
    ['model_family', declaration, instrument],
    ['isolation', instrument, instrument],
    ['credential_separation', baton, baton],
    ['administrative_control', instrument, instrument],
  ] as const)('%s follows the decision table for evidence and refusals', (dimension, minimum, strongest) => {
    const plan = resolve({ course: layer(dimension, minimum.source), arena: { version: 1 } });
    expect(plan.requirements).toEqual({ [dimension]: { source: minimum.source } });
    expect(executionAdmission(plan, {})).toEqual({ ok: false, reason: 'unsupported-path' });
    expect(executionAdmission(plan, { version: 1 })).toEqual({ ok: false, reason: 'proof-unavailable', dimension });
    expect(executionAdmission(plan, { version: 1, support: { [dimension]: [minimum] } })).toEqual({ ok: true });
    expect(executionResult(plan, check(dimension))).toMatchObject({ ok: false, reason: 'missing-proof', dimension });
    expect(executionResult(plan, check(dimension, [finding(dimension, strongest, false)])))
      .toMatchObject({ ok: false, reason: 'requirement-not-met', dimension });
    expect(executionResult(plan, check(dimension, [finding(dimension, minimum)])))
      .toEqual({ ok: true, used: [{ dimension, comparison: author, proof: minimum }] });
    expect(executionResult(plan, check(dimension, [finding(dimension, strongest)])))
      .toEqual({ ok: true, used: [{ dimension, comparison: author, proof: strongest }] });
  });

  it('keeps permissive defaults, applies a strict arena to the same course and intersects instrument lists', () => {
    const course = undefined; // A course without a v1 block, including today's default create-pr.
    const laptop = resolve({ course });
    expect(executionAdmission(laptop, {})).toEqual({ ok: true });
    expect(executionResult(laptop, { ...check('isolation'), version: undefined })).toEqual({ ok: true, used: [] });
    const arena = layer('isolation', 'instrument', ['test-host']);
    expect(executionAdmission(resolve({ course, arena }), { version: 1, support: { isolation: [declaration] } }))
      .toEqual({ ok: false, reason: 'proof-unavailable', dimension: 'isolation' });
    expect(resolve({ course: layer('isolation', 'instrument', ['test-host', 'other-host']), arena }).requirements)
      .toEqual({ isolation: { source: 'instrument', instruments: ['test-host'] } });
    expect(resolveExecutionRequirements({ course: layer('isolation', 'instrument', ['other-host']), arena }))
      .toEqual({ ok: false, reason: 'incompatible-requirements', dimension: 'isolation' });
  });

  it.each([
    [null, 'invalid-layer'], [{}, 'invalid-layer'], [{ version: 2 }, 'unsupported-version'],
    [{ version: 1, requirements: { new_dimension: { source: 'instrument' } } }, 'invalid-layer'],
    [{ version: 1, preferences: ['unlisted'] }, 'invalid-layer'],
    [layer('administrative_control', 'declaration'), 'invalid-layer'],
    [layer('isolation', 'instrument', []), 'invalid-layer'],
    [layer('model_family', 'declaration', ['trusted-observer']), 'invalid-layer'],
    [layer('credential_separation', 'baton', ['trusted-observer']), 'invalid-layer'],
  ])('refuses invalid or unsupported schema fixture %j', (arena, reason) => {
    expect(resolveExecutionRequirements({ arena })).toMatchObject({ ok: false, layer: 'arena', reason });
  });

  it('validates raw limits before deduplicating instrument ids and preferences', () => {
    const writer = 'a'.repeat(128);
    const instruments = Array<string>(32).fill(writer);
    const preferences = Array<string>(4).fill('reuse_checkout');
    const arena = { ...layer('isolation', 'instrument', instruments), preferences };
    expect(resolve({ arena })).toEqual({ version: 1, preferences: ['reuse_checkout'], requirements: {
      isolation: { source: 'instrument', instruments: [writer] },
    } });
    for (const invalid of [
      layer('isolation', 'instrument', [...instruments, writer]),
      layer('isolation', 'instrument', [`${writer}a`]),
      layer('isolation', 'instrument', ['bad writer']),
      { ...arena, preferences: [...preferences, 'reuse_checkout'] },
    ]) {
      expect(resolveExecutionRequirements({ arena: invalid })).toMatchObject({ ok: false, layer: 'arena', reason: 'invalid-layer' });
      expect(resolveExecutionRequirements({ arena: { ...invalid, version: 2 } }))
        .toMatchObject({ ok: false, layer: 'arena', reason: 'unsupported-version' });
    }
  });

  it('does not infer model from keys, context from family, or isolation from restart', () => {
    const evidence = [finding('credential_separation', baton), finding('model_family', instrument, false)];
    expect(executionResult(resolve({ course: layer('credential_separation', 'baton') }), check('credential_separation', evidence)).ok).toBe(true);
    const model = resolve({ course: layer('model_family', 'instrument') });
    expect(executionResult(model, check('model_family', evidence))).toMatchObject({ reason: 'requirement-not-met' });
    const differentFamily = [finding('model_family', instrument)];
    expect(executionResult(model, check('model_family', differentFamily)).ok).toBe(true);
    expect(executionResult(resolve({ course: layer('context_freshness', 'instrument') }), check('context_freshness', differentFamily)))
      .toMatchObject({ reason: 'missing-proof' });
    const restarted = { ...reviewer, run: 'r_restarted', attempt: 2 };
    expect(executionResult(resolve({ course: layer('isolation', 'instrument') }), { ...check('isolation'), subject: restarted }))
      .toMatchObject({ reason: 'missing-proof' });
  });

  it('keeps scoped evidence for all contributing attempts and distinguishes self-review from unknown', () => {
    const plan = resolve({ course: layer('model_family', 'declaration') });
    const evidence = finding('model_family', declaration);
    expect(executionResult(plan, check('model_family', [evidence], []))).toMatchObject({ reason: 'unknown-comparisons' });
    expect(executionResult(plan, check('model_family', [], [reviewer]))).toMatchObject({ reason: 'self-review' });
    expect(executionResult(plan, check('model_family', [evidence], [author, fix])))
      .toMatchObject({ reason: 'missing-proof', comparison: fix });
    expect(executionResult(plan, check('model_family', [evidence, { ...evidence, comparison: fix }], [author, fix])).ok).toBe(true);
    for (const mismatch of [{ pass: 'right' }, { revision: 'old-head' }, { course_version: 'older' }, { arena: 'outside' }, { attempt: 2 }]) {
      expect(executionResult(plan, { ...check('model_family', [evidence]), subject: { ...reviewer, ...mismatch } }))
        .toMatchObject({ reason: 'missing-proof' });
    }
    expect(executionResult(plan, check('model_family', [{ ...evidence, writer: '' }])))
      .toMatchObject({ reason: 'missing-proof' });
    expect(executionResult(plan, check('model_family', [evidence, { ...evidence, holds: false }])))
      .toMatchObject({ reason: 'conflicting-proof' });
    expect(executionResult(plan, check('model_family', [evidence, finding('model_family', instrument, false)])))
      .toMatchObject({ reason: 'requirement-not-met' });
  });

  it('carries obligations, not preferences, through nested calls; uses current proof', () => {
    expect(resolveExecutionRequirements({ bound: [{ version: 2 }] })).toMatchObject({
      ok: false, layer: 'bound', index: 0, reason: 'unsupported-version',
    });
    const original = resolve({ course: { ...layer('model_family', 'declaration'), preferences: ['reuse_checkout'] } });
    const intermediate = resolve({ arena: layer('context_freshness', 'instrument'), bound: [original] });
    const current = resolve({ course: { version: 1 }, arena: layer('model_family', 'instrument', [instrument.writer]), bound: [intermediate] });
    expect(current).toEqual({ version: 1, preferences: [], requirements: {
      context_freshness: { source: 'instrument' }, model_family: { source: 'instrument', instruments: [instrument.writer] },
    } });
    expect(executionAdmission(current, { version: 1, support: { context_freshness: [instrument], model_family: [declaration] } }))
      .toEqual({ ok: false, reason: 'proof-unavailable', dimension: 'model_family' });
    const attempt = {
      ...check('model_family', [finding('model_family', instrument), finding('context_freshness', instrument)]),
      comparisons: { context_freshness: [author], model_family: [author] },
    };
    expect(executionResult(current, attempt).ok).toBe(true);
    const notAllowed = { ...finding('model_family', instrument), writer: 'other-instrument' };
    expect(executionResult(current, { ...attempt, findings: [attempt.findings[1], notAllowed, finding('model_family', declaration)] }))
      .toMatchObject({ reason: 'missing-proof', dimension: 'model_family' });
    expect(executionResult(current, { ...attempt, version: undefined })).toMatchObject({ reason: 'unsupported-path' });
    expect(executionResult(current, { ...attempt, policy_version: 'work/policy-2' })).toMatchObject({ reason: 'missing-proof' });
  });

  it('binds a direct test result at admission and keeps its minimum on retry after policy weakens', () => {
    const original = resolve({ arena: layer('isolation', 'instrument') });
    const supported = { version: 1, support: { isolation: [instrument] } };
    expect(executionAdmission(original, supported)).toEqual({ ok: true });
    const bound = [original]; // The orchestration record for the result owed by both attempts.
    const weakened = { version: 1 };
    const retryPlan = resolve({ arena: weakened, bound });
    expect(retryPlan.requirements).toEqual({ isolation: { source: 'instrument' } });
    expect(executionAdmission(retryPlan, { version: 1 }))
      .toEqual({ ok: false, reason: 'proof-unavailable', dimension: 'isolation' });
    expect(executionAdmission(retryPlan, supported)).toEqual({ ok: true });

    const first = { ...author, leg: 'run-tests', run: 'r_tests' };
    const second = { ...first, run: 'r_tests_retry', attempt: 2 };
    const attempt = { ...check('isolation'), subject: second, policy_version: 'work/policy-2' };
    expect(executionResult(resolve({ arena: weakened, bound }), { ...attempt, subject: first }))
      .toMatchObject({ ok: false, reason: 'missing-proof', dimension: 'isolation' });
    const resultPlan = resolve({ arena: weakened, bound: [retryPlan] });
    const oldRun = { ...finding('isolation', instrument), policy_version: attempt.policy_version, subject: first };
    const currentRun = { ...oldRun, subject: second };
    expect(executionResult(resultPlan, attempt)).toMatchObject({ ok: false, reason: 'missing-proof', dimension: 'isolation' });
    expect(executionResult(resultPlan, { ...attempt, findings: [oldRun] }))
      .toMatchObject({ ok: false, reason: 'missing-proof', dimension: 'isolation' });
    expect(executionResult(resultPlan, { ...attempt, findings: [currentRun] }).ok).toBe(true);
  });

  it('on advance, rechecks a consumed child without imposing its minimum on the next leg', () => {
    const child = { ...reviewer, ticket: 'T-2', course: 'review-pr' };
    const bound = [resolve({ course: layer('model_family', 'declaration') })];
    const priorFinding = { ...finding('model_family', declaration), subject: child };
    const reported = { ...check('model_family', [priorFinding]), subject: child };
    expect(executionResult(bound[0], reported).ok).toBe(true);
    const attempts = new Map([['child-review', { bound, reported }]]);
    const currentArena = layer('model_family', 'instrument', [instrument.writer]);
    const currentPolicy = 'work/policy-2';

    // Fixture orchestration: course edges name consumed results. The arena restriction
    // is scoped to the child review, not to the next leg's own execution.
    const advance = (edge: { consumes: string[] }, arena: unknown) => {
      for (const id of edge.consumes) {
        const record = attempts.get(id);
        if (!record) throw new Error(`Missing result: ${id}`);
        const plan = resolve({ arena, bound: record.bound });
        const result = executionResult(plan, { ...record.reported, policy_version: currentPolicy });
        if (!result.ok) return result;
      }
      return executionAdmission(resolve({}), {});
    };
    const consumesChild = { consumes: ['child-review'] };
    const unrelated = { consumes: [] };
    expect(advance(unrelated, currentArena)).toEqual({ ok: true });
    expect(advance(consumesChild, undefined)).toMatchObject({ ok: false, reason: 'missing-proof', dimension: 'model_family' });

    const declarationNow = { ...priorFinding, policy_version: currentPolicy };
    attempts.set('child-review', { bound, reported: { ...reported, findings: [declarationNow] } });
    expect(advance(consumesChild, undefined)).toEqual({ ok: true });
    expect(advance(consumesChild, currentArena)).toMatchObject({ ok: false, reason: 'missing-proof', dimension: 'model_family' });

    const newFinding = { ...priorFinding, ...instrument, policy_version: currentPolicy };
    attempts.set('child-review', { bound, reported: { ...reported, findings: [newFinding] } });
    expect(advance(consumesChild, currentArena)).toEqual({ ok: true });
  });

  it('orders and discloses preference misses without refusing eligible fallback', () => {
    const course = { version: 1, preferences: ['different_model_family', 'reuse_checkout'] };
    const arena = { version: 1, preferences: ['more_quota', 'different_model_family'] };
    const fallback = resolve({ course, arena });
    expect(executionAdmission(fallback, {})).toEqual({ ok: true });
    expect(executionPreferenceMisses(fallback, ['more_quota', 'reuse_checkout'])).toEqual([
      { preference: 'more_quota', missed: false }, { preference: 'different_model_family', missed: true },
      { preference: 'reuse_checkout', missed: false },
    ]);
  });
});
