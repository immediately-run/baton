// reads/course.ts — `GET …/courses/{course}` (`course.show`, B-197): one course of a repository
// as src/core/courseView.ts joins it. `?since=` is the window (24 hours unless given, 7 days at
// most), `?cursor=` the next page of its tickets, `?summary=1` the list screen's poll — the
// course, its legs and stations with their counts and the window's stats, no tickets, no runs.
import { BatonError } from '../http';
import { COURSE_ID } from '../courses';
import { courseView, isCoursePosition, type CoursePosition } from '../courseView';
import { cursorOf, pageOf, queryOf, type ReadRoute } from './kit';
import { legacySpan, WINDOW_MAX_MS, windowOf } from './window';

export const COURSE_SHOW_READS: ReadRoute[] = [
  {
    action: 'repo.inference-budget',
    etag: false,
    clock: true,
    async run(cx, call) {
      if (queryOf(call).cursor !== undefined) throw new BatonError('invalid-params', 'The inference budget has no cursor.');
      return { budget: await cx.core.recovery.budget(cx.core, call.repository!) };
    },
  },
  {
    // The window, the queues' and the runners' liveness are the clock's.
    action: 'course.show',
    // Advice can arrive or expire independently of the SQL version and clock bucket.
    etag: (call, cx) => call.url.searchParams.get('summary') === '1' || call.principal.kind !== 'session' ||
      call.principal.role !== 'administrator' || !cx.core.recovery.enabled(call.repository!),
    clock: true,
    signedCursor: (call) => call.url.searchParams.get('summary') !== '1',
    run(cx, call) {
      const q = queryOf(call);
      const { since, until } = windowOf(q.since, q.until, cx.now(), { maxAge: WINDOW_MAX_MS, legacySince: legacySpan });
      if (q.summary !== undefined && q.summary !== '1') throw new BatonError('invalid-params', 'summary: 1, or nothing');
      const summary = q.summary === '1';
      if (summary && q.cursor !== undefined) throw new BatonError('invalid-params', 'cursor: a summary has no page');
      const id = call.params.course ?? '';
      if (!COURSE_ID.test(id)) throw new BatonError('not-found', 'no such course');
      const after = summary ? null : cursorOf<CoursePosition>(cx, call);
      if (after !== null && !isCoursePosition(after)) throw new BatonError('invalid-params', 'cursor: not a page of this read');
      const view = courseView(cx, call.repository!, id, { since, until, summary, after, current: q.until == null, sessionLink: call.sessionLink,
        operator: call.principal.kind === 'session' && call.principal.role === 'administrator' });
      // A course the repository's registry does not hold is `not-found` (B-197).
      if (!view) throw new BatonError('not-found', 'no such course');
      if (!('next' in view)) return view;
      const { next, ...body } = view;
      // B-205's cursor, bound to this caller, action, path and query.
      const cursor = next ? pageOf(cx, call, [next, next], (last) => last, 1).next_cursor : undefined;
      const enrolled = !after && call.principal.kind === 'session' && call.principal.role === 'administrator' &&
        cx.core.recovery.enabled(call.repository!);
      return { ...body, ...(enrolled ? { inference_budget: true } : {}), ...(cursor ? { next_cursor: cursor } : {}) };
    },
  },
];
