import { expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/migrations';
import { rewindStationWaits, seedLegacyOwnerConditions } from '../lib/migrationRewind';
import { Git, placed, rows, withCore } from '../helpers';

it('S-BTN-394: migrates open owner decisions without making their tickets ready', async () => {
  const git = new Git().add('A').add('B').add('C').add('D', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await withCore((core) => core.store.transaction(() => {
    const sql = core.store;
    seedLegacyOwnerConditions(sql);
    core.blocks.write(['docs:A', 'docs:B', 'docs:D'], ['decision']);
    sql.script('DROP TABLE run_restarts');
    rewindStationWaits(sql);
    // Rewind the later block schema before replaying 0178 on this materialized board.
    const readyView = sql.exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'ready_ticket_source'").toArray()[0].sql;
    sql.exec('DROP VIEW ready_ticket_source');
    sql.exec(readyView.replace("(b.kind IN ('ticket', 'decision', 'need', 'condition') OR (b.kind = 'attestation' AND b.binds = 'gate'))",
      "b.kind IN ('ticket', 'decision', 'need')"));
    sql.exec('ALTER TABLE ticket_blocks DROP COLUMN binds');
    sql.exec('ALTER TABLE ticket_blocks DROP COLUMN why');
    sql.script(MIGRATIONS.find(({ id }) => id === 178)!.sql);
    sql.script(MIGRATIONS.find(({ id }) => id === 179)!.sql);
    sql.script(MIGRATIONS.find(({ id }) => id === 172)!.sql);
    core.migrate();
    expect(sql.exec(`SELECT type, ref, disposition, default_restart, restarts_json FROM conditions
      WHERE outcome = 'open' AND type IN ('baton.no-progress', 'baton.dependency') ORDER BY ticket_id`).toArray())
      .toEqual([
        { type: 'baton.no-progress', ref: null, disposition: 'suspend', default_restart: null,
          restarts_json: '{"grant":"Restart the leg count","park":"Hold the ticket"}' },
        { type: 'baton.dependency', ref: 'docs:C', disposition: 'suspend', default_restart: null,
          restarts_json: '{"depend":"Add C to depends_on","go-on":"Go on without C","park":"Hold the ticket"}' },
        { type: 'baton.no-progress', ref: null, disposition: 'suspend', default_restart: null,
          restarts_json: '{"retry":"Allow one more claim","park":"Hold the ticket"}' },
      ]);
    expect(sql.exec(`SELECT b.ticket_id FROM ticket_blocks b JOIN conditions c ON b.ref = CAST(c.id AS TEXT)
      WHERE b.kind = 'condition' AND b.leg = '' AND b.ticket_id = c.ticket_id ORDER BY b.ticket_id`).toArray()).toEqual([
      { ticket_id: 'docs:A' }, { ticket_id: 'docs:B' }, { ticket_id: 'docs:D' },
    ]);
    expect(sql.exec("SELECT ticket_id FROM ready_tickets WHERE ticket_id IN ('docs:A', 'docs:B', 'docs:D')").toArray()).toEqual([]);
    expect(sql.exec('SELECT decision_id FROM ticket_decisions').toArray()).toEqual([]);
  }));
  const repeat = () => rows("SELECT id, outcome FROM conditions WHERE ticket_id = 'docs:D' AND type = 'baton.no-progress'");
  const block = () => rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:D' AND kind = 'condition'");
  const [before] = await repeat();
  expect((await git.post()).status).toBe(200);
  expect(await repeat()).toEqual([{ id: before.id, outcome: 'open' }]);
  expect(await block()).toEqual([{ ref: String(before.id) }]);

  git.place('D', placed('filed', [], [['implement', 'waiting', 'ci']]));
  expect((await git.post()).status).toBe(200);
  expect(await repeat()).toEqual([{ id: before.id, outcome: 'closed' }]);
  expect(await block()).toEqual([]);
});
