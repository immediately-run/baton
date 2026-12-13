import { expect, it } from 'vitest';
import { Git, placed, rows, withCore } from '../helpers';

it('S-BTN-305: upgrades standing causes to arena notices without another post', async () => {
  const git = new Git().add('A', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await withCore((core) => {
    core.store.transaction(() => {
      const sql = core.store;
      sql.script('DROP VIEW course_changed_waits; DELETE FROM _baton_migrations WHERE id = 195');
      sql.exec(`INSERT INTO course_refusals (repository_id, course_id, version, snapshot_sha, refused_at, violations)
        VALUES ('docs', 'roadmap-pr', 9, 'refused', 10, '[]')`);
      sql.exec("UPDATE leg_queues SET depth = 2, max_queue = 1 WHERE repository_id = 'docs' AND leg = 'implement'");
      sql.exec("UPDATE ticket_next_legs SET state = 'waiting', waiting_on = 'course-changed', waiting_since = 20 WHERE ticket_id = 'docs:A'");
    });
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
