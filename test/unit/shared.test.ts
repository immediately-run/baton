// R-BTN-37: the source modules also run in the Workers bundle.
import { describe, it, expect } from 'vitest';
import * as baton from '../../src/shared/baton.mjs';
import * as vocabulary from '../../src/shared/vocabulary.mjs';

describe('src/shared', () => {
  it('bundles and runs in the Workers runtime', () => {
    expect([...vocabulary.capabilitiesOf(['agent-venue'])].sort()).toEqual(['authentication', 'create-pr', 'drivable-browser', 'llm-call']);
    expect(vocabulary.fitsTier(null, 'judgement')).toBe(false);
    expect(baton.familyOf('opencode-go/deepseek-v4-pro', { families: { deepseek: ['deepseek'] } })).toBe('deepseek');
  });
});

// B-329 (R-BTN-121, G-BTN-40): the shared mirror scopes a ticket's human-operator as gatesFor does.
describe('isEligible: human-operator at a course\'s operator legs (S-BTN-413)', () => {
  const runner = { declared: ['agent-venue'], model_id: 'm', model_provider_id: 'p', courses: [{ repository: 'docs', course: 'create-pr', version: 7 }] };
  const item = (leg: string) => ({ id: 'docs:T-1', repository: 'docs', course: 'create-pr', leg, requires: ['human-operator'] });
  const ctx = (operatorLegs?: string[]) => ({ now: 0, minRunnerVersion: 3, suspensions: [], ...(operatorLegs ? { operatorLegs } : {}) });
  it('counts it at an operator leg, and at every leg of a course with none', () => {
    expect(baton.isEligible(runner, item('implement'), ctx(['implement', 'fix']))).toMatchObject({ ok: false, rule: 4 });
    expect(baton.isEligible(runner, item('review'), ctx([]))).toMatchObject({ ok: false, rule: 4 });
    expect(baton.isEligible(runner, item('review'), ctx())).toMatchObject({ ok: false, rule: 4 });
  });
  it('leaves it out at a leg outside them', () => {
    expect(baton.isEligible(runner, item('review'), ctx(['implement', 'fix']))).toEqual({ ok: true });
  });
});
