import { expect, it } from 'vitest';
import homeCreatePr from '../../.baton/courses/create-pr/course.json';
import { validateCourse } from '../../src/core/course';
import { graphOf } from '../../src/core/graph';
import { splitCourseFile } from '../../src/defaults/repo-source';

it('S-BTN-432: the home test gate draws as a check without changing the execution graph', () => {
  const { graph } = splitCourseFile(homeCreatePr);
  expect(validateCourse(graph)).toEqual([]);
  const { drawn_as, ...runTests } = graph.legs['run-tests'];
  expect(drawn_as).toBe('check');
  expect(graph.legs['review-resolution']).toMatchObject({ from: ['fixed'], to: 'reviewed' });
  expect(graph.legs['review-resolution']).not.toHaveProperty('drawn_as');
  expect(graphOf(graph)).toEqual(graphOf({ ...graph, legs: { ...graph.legs, 'run-tests': runTests } }));
});
