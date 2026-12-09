import { expect, it } from 'vitest';
import { parseCapabilityTypes } from '../../src/core/capabilityTypes';
import { validateCourse } from '../../src/core/course';
import { checkOutputs } from '../../src/core/validate';
import { CREATE_PR_CAPABILITY_TYPES, CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { validate } from '../../src/shared/schema.mjs';
import { stdSchema } from '../../src/shared/std.mjs';

it('accepts the standard person options and bindings, and rejects invalid ones', () => {
  expect(validateCourse(CREATE_PR_COURSE, parseCapabilityTypes(CREATE_PR_CAPABILITY_TYPES))).toEqual([]);
  const def = CREATE_PR_COURSE.legs.decide;
  for (const [change, path] of [
    [{ options: [{ id: 'fix', reached: 'merged' }] }, 'options.0'],
    [{ options: [{ id: 'fix', reached: 'reviewed' }, { id: 'fix', reached: 'reviewed' }] }, 'options.1'],
    [{ question_from: [{ output: 'review-question', option: 'absent' }] }, 'question_from.0'],
    [{ options: [{ id: 'fix', reached: 'reviewed', grants: ['confirm'] }] }, 'options.0.grants'],
  ] as const) {
    expect(validateCourse({ ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, decide: { ...def, ...change } } }, parseCapabilityTypes(CREATE_PR_CAPABILITY_TYPES))).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `legs.decide.${path}` }),
    ]));
  }
});

it('bounds each std:owner-question@1 field in the schema and the output checker', () => {
  const schema = 'std:owner-question@1';
  expect(validate({ question: 'x'.repeat(300) }, schema, stdSchema)).toEqual([]);
  for (const key of ['question', 'finding']) {
    const value = { question: 'Choose', [key]: 'x'.repeat(301) };
    expect(validate(value, schema, stdSchema)).toHaveLength(1);
    expect(() => checkOutputs([{ name: 'gate-question', schema, value }])).toThrow(key);
  }
});
