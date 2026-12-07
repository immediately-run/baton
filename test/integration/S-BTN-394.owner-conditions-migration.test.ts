import { expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/migrations';
import { seedLegacyOwnerConditions } from '../lib/migrationRewind';
import { Git, withCore } from '../helpers';

it('S-BTN-394: migrates open owner decisions without making their tickets ready', async () => {
  expect((await new Git().add('A').add('B').add('C').post()).status).toBe(200);
  await withCore((core) => core.store.transaction(() => {
    const sql = core.store;
    seedLegacyOwnerConditions(sql);
    core.blocks.write(['docs:A', 'docs:B'], ['decision']);
    sql.script(MIGRATIONS.find(({ id }) => id === 178)!.sql);
    expect(sql.exec(`SELECT type, ref, disposition, default_restart, restarts_json FROM conditions
      WHERE outcome = 'open' AND type IN ('baton.no-progress', 'baton.dependency') ORDER BY ticket_id`).toArray())
      .toEqual([
        { type: 'baton.no-progress', ref: null, disposition: 'suspend', default_restart: null,
          restarts_json: '{"grant":"Restart the leg count","park":"Hold the ticket"}' },
        { type: 'baton.dependency', ref: 'docs:C', disposition: 'suspend', default_restart: null,
          restarts_json: '{"depend":"Add C to depends_on","go-on":"Go on without C","park":"Hold the ticket"}' },
      ]);
    expect(sql.exec(`SELECT b.ticket_id FROM ticket_blocks b JOIN conditions c ON b.ref = CAST(c.id AS TEXT)
      WHERE b.kind = 'condition' AND b.leg = '' AND b.ticket_id = c.ticket_id ORDER BY b.ticket_id`).toArray()).toEqual([
      { ticket_id: 'docs:A' }, { ticket_id: 'docs:B' },
    ]);
    expect(sql.exec("SELECT ticket_id FROM ready_tickets WHERE ticket_id IN ('docs:A', 'docs:B')").toArray()).toEqual([]);
    expect(sql.exec('SELECT decision_id FROM ticket_decisions').toArray()).toEqual([]);
  }));
});
