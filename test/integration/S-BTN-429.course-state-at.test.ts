// S-BTN-429 (B-575, BATON_SPEC §14): a leg's state by station, on both hosts.
import { expect, it } from 'vitest';
import { course, placed, seedTicketBlock, seedTicketOverride, sessionCall } from '../helpers';
import { courseFixture, FILE, H } from '../lib/courseFixture';
import type { CourseLeg } from '../../src/dashboard/screens/courses/types';

it('splits a three-source leg by station in full and summary reads, omitting the empty source', async () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const { git, cookie } = await courseFixture(now);
  const from = ['pr-open', 'reviewed', 'fixed'];
  git.registry = [course(5, 3, { course: { ...FILE, legs: { ...FILE.legs, review: { ...FILE.legs.review, from } } } })];
  git.place('C1', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['review', 'waiting', 'ci']]));
  git.add('C2', {}, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['review', 'ready']]));
  expect((await git.postWithHistory(['C1', 'C2'])).status).toBe(200);
  await seedTicketOverride({ ticket_id: 'docs:C2', retry_after: now + H, set_by: 'test', set_at: now });
  // Two refs in one group count once; a different kind for the same ticket counts again.
  const block = { repository_id: 'docs', ticket_id: 'docs:B1', since: now };
  await seedTicketBlock({ ...block, leg: '', kind: 'ticket', ref: 'docs:A1' });
  await seedTicketBlock({ ...block, leg: '', kind: 'ticket', ref: 'docs:A2' });
  await seedTicketBlock({ ...block, leg: 'review', kind: 'resource', ref: 'ci' });

  for (const query of ['', '?summary=1']) {
    const res = await sessionCall(cookie, `/v1/repositories/docs/courses/roadmap-pr${query}`);
    expect(res.status).toBe(200);
    const view = await res.json() as { legs: CourseLeg[]; tickets?: { station: string }[] };
    if (query) expect(view).not.toHaveProperty('tickets');
    else expect(view.tickets?.map((t) => t.station)).toEqual(Array(100).fill('filed'));
    const review = view.legs.find((leg) => leg.leg === 'review')!;
    expect(review.from).toEqual(from);
    expect(review.state.at).toEqual({
      'pr-open': { ready: 1, waiting: 0, backing_off: 0, blocked: 2 },
      reviewed: { ready: 0, waiting: 1, backing_off: 1, blocked: 0 },
    });
    for (const { state } of view.legs) {
      const byStation = Object.values(state.at!);
      for (const kind of ['ready', 'waiting', 'backing_off'] as const) {
        expect(byStation.reduce((sum, at) => sum + at![kind], 0)).toBe(state[kind]);
      }
      expect(byStation.reduce((sum, at) => sum + at!.blocked, 0)).toBe(state.blocked.reduce((sum, group) => sum + group.count, 0));
    }
    expect(view.legs.find((leg) => leg.leg === 'merge')?.state.at).toEqual({});
  }
});
