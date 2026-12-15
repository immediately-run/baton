import { expect, it } from 'vitest';
import { Git, placed, rows, withCore } from '../helpers';
import { seedLegacyListingConditions } from '../lib/migrationRewind';

it('S-BTN-305: upgrades standing causes to arena notices without another post', async () => {
  const git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await withCore((core) => {
    seedLegacyListingConditions(core.store);
    core.migrate();
    core.migrate();
  });
  const conditions = await rows(`SELECT type, ticket_id, disposition, detail_json FROM conditions
    WHERE outcome = 'open' AND type IN ('baton.course-changed', 'baton.course-refused', 'baton.queue-over') ORDER BY type`);
  expect(conditions.map(({ detail_json, ...row }) => ({ ...row, detail: JSON.parse(String(detail_json)) }))).toEqual([
    { type: 'baton.course-changed', ticket_id: null, disposition: 'notify', detail: { course: 'roadmap-pr', leg: 'implement' } },
    { type: 'baton.course-refused', ticket_id: null, disposition: 'notify', detail: { course: 'roadmap-pr', version: 9 } },
    { type: 'baton.queue-over', ticket_id: null, disposition: 'notify', detail: { course: 'roadmap-pr', leg: 'implement', depth: 2, max_queue: 1 } },
  ]);
});
