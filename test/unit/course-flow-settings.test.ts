import { expect, it } from 'vitest';
import { applyCourseFlow, resolveCourseAt } from '../../src/defaults/resolved-course';
import { builtIn } from '../../src/defaults/courses';
import { gitText } from '../../src/defaults/git.mjs';
import { validateCourse } from '../../src/core/course';
import { graphOf } from '../../src/core/graph';
import { splitCourseFile } from '../../src/defaults/repo-source';
import own from '../../.baton/courses/create-pr/course.json';
import standard from '../../.baton/courses/standard-create-pr/course.json';

it('S-BTN-459: applies arena limits to both local and pinned course reads without modifying the source', async () => {
  const at = gitText('.', 'rev-parse', 'HEAD');
  const opts = { cache: '.', warn: () => {}, localSource: () => builtIn('create-pr') };
  const flow = { legs: { 'run-tests': { max_concurrency: 2, max_per_host: 1 } } };
  const local = await resolveCourseAt('.', at, { id: 'create-pr', flow }, opts);
  const source = `github/immediately-run/baton/${at}/standard-create-pr`;
  const pinned = await resolveCourseAt('.', at, { id: 'trial', source, flow }, opts);
  for (const { graph } of [local, pinned]) expect(graph.legs['run-tests']).toMatchObject({ max_concurrency: 2, max_per_host: 1 });
  expect(JSON.parse(pinned.source!.graph).legs['run-tests'].max_concurrency).toBeUndefined();
  for (const limit of [0, 1.5, 3, '1']) {
    applyCourseFlow(local.graph, { legs: { 'run-tests': { max_per_host: limit } } });
    expect(validateCourse(local.graph)).toContainEqual(expect.objectContaining({ path: 'legs.run-tests.max_per_host' }));
  }
});

it.each([own, standard])('S-BTN-459: schedules the v9 graph without changing its code or routes', (file) => {
  const { graph } = splitCourseFile(structuredClone(file));
  const settings = { stations: { 'pr-open': { high_watermark: 8, low_watermark: 5 } },
    legs: { 'run-tests': { max_concurrency: 1, pressure_returns: ['pr-open', 'reviewed'] } } };
  applyCourseFlow(graph, settings);
  expect(validateCourse(graph)).toEqual([]);
  const resolved = graphOf(graph);
  expect(resolved.thresholds.get('pr-open')).toEqual({ high: 8, low: 5 });
  expect(resolved.legs.get('run-tests')).toMatchObject({
    to: file.legs['run-tests'].to, maxConcurrency: 1, pressureReturns: ['pr-open', 'reviewed'],
  });
  for (const bad of [{ legs: { review: { requires: {} } } }, { legs: { missing: {} } },
    { legs: { review: { to: 'merged' } } }, { stations: { filed: { label: 'oops' } } }, { legs: null }]) {
    expect(() => applyCourseFlow(graph, bad)).toThrow();
  }
  applyCourseFlow(graph, { legs: { 'run-tests': { pressure_returns: ['merged'] } } });
  expect(validateCourse(graph)).toContainEqual(expect.objectContaining({ path: 'legs.run-tests.pressure_returns' }));
});
