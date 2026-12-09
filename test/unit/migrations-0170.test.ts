// S-BTN-91 / S-BTN-338: retire old resource advice without waking work or diagnosing refusals.
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Baton } from '../../src/cloudflare/baton';
import { rewindResourceRetirement, seedLegacyQueueHealthRunners, seedLegacyResourceBlocks } from '../lib/migrationRewind';

it('clears resource-only block ages silently and preserves surviving blocks and queue facts', async () => {
  await runInDurableObject(env.BATON.get(env.BATON.idFromName('migrations-0170')), (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    rewindResourceRetirement(sql);
    seedLegacyResourceBlocks(sql);
    const all = (q: string) => sql.exec(q).toArray();
    expect(all(`SELECT ticket_id FROM queue_observation_facts WHERE payload->>'resource_blocked' = 1 ORDER BY ticket_id`))
      .toEqual(['A', 'B', 'C'].map((id) => ({ ticket_id: `docs:${id}` })));

    o.core.migrate();

    expect(all('SELECT id, blocked_since FROM tickets ORDER BY id')).toEqual([
      { id: 'docs:A', blocked_since: null }, { id: 'docs:B', blocked_since: 10 }, { id: 'docs:C', blocked_since: null },
    ]);
    expect(all('SELECT ticket_id, kind FROM ticket_blocks ORDER BY ticket_id')).toEqual([
      { ticket_id: 'docs:B', kind: 'ticket' }, { ticket_id: 'docs:C', kind: 'ticket' },
    ]);
    expect(all(`SELECT seq FROM events WHERE kind = 'unblocked'`)).toEqual([]);
    expect(all(`SELECT id FROM messages WHERE kind = 'unblocked'`)).toEqual([]);
    expect(all('SELECT repository_id FROM unblocked_dispatch')).toEqual([]);
    expect(all(`SELECT name FROM sqlite_master WHERE name IN ('leg_needs', 'resource_fleet')`)).toEqual([]);
    expect(all(`SELECT name FROM pragma_table_info('tickets') WHERE name = 'answer_lost'`)).toEqual([]);
    expect(all(`SELECT ticket_id, payload->>'blocked' AS blocked FROM queue_observation_facts
      WHERE json_type(payload, '$.resource_needs') IS NULL AND json_type(payload, '$.resource_blocked') IS NULL
        AND json_type(payload, '$.history') = 'array' AND json_type(payload, '$.repos') = 'array' ORDER BY ticket_id`))
      .toEqual([{ ticket_id: 'docs:A', blocked: 0 }, { ticket_id: 'docs:B', blocked: 1 }, { ticket_id: 'docs:C', blocked: 0 }]);
    expect(all('PRAGMA foreign_key_check')).toEqual([]);
  });
});

it('retires old notices and resource evidence while retaining queue refusal counts', async () => {
  const stub = env.BATON.get(env.BATON.idFromName('migrations-0170-queue-health'));
  await runInDurableObject(stub, (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    rewindResourceRetirement(sql);
    seedLegacyResourceBlocks(sql);
    const now = 16 * 60_000;
    o.core.now = () => now;
    seedLegacyQueueHealthRunners(sql, now);
    sql.exec(`INSERT INTO queue_refusals VALUES
      ('docs', 'docs:A', 'implement', 1, 7, 'resource', 1),
      ('docs', 'docs:B', 'implement', 1, 8, 'resource', 1),
      ('docs', 'docs:B', 'implement', 1, 8, 'blocked', 2)`);
    sql.exec(`INSERT INTO runner_starvation VALUES (7, 'docs', 1, 'resource', 1)`);
    sql.exec(`INSERT INTO conditions (repository_id, type, ticket_id, leg, disposition, raised_at, detail_json) VALUES
      ('docs', 'baton.unclaimable', 'docs:A', 'implement', 'notify', 1, '{"codes":[{"code":"resource","count":1}]}'),
      ('docs', 'baton.unclaimable', 'docs:B', 'implement', 'notify', 1, '{"codes":[{"code":"resource","count":1},{"code":"blocked","count":2}]}'),
      ('docs', 'baton.no-runner', NULL, NULL, 'notify', 1, NULL),
      ('docs', 'baton.runner-starved', NULL, NULL, 'notify', 1, NULL),
      ('docs', 'baton.capability-missing', 'docs:C', 'implement', 'notify', 1, NULL),
      ('docs', 'baton.other', NULL, NULL, 'notify', 1, NULL)`);
    const health = o.core.queueHealth;
    const diagnosis = (ticket: string, code: string) => ({ repository_id: 'docs', ticket_id: `docs:${ticket}`, leg: 'implement', queued_since: 1, code });
    health.remember(7, [diagnosis('C', 'resource')]);
    expect(health.repeat(health.remember(8, [diagnosis('C', 'resource'), diagnosis('B', 'blocked')]))).toBe(true);
    o.core.migrate();

    expect(sql.exec("SELECT name FROM sqlite_master WHERE name = 'runner_starvation'").toArray()).toEqual([]);
    expect(sql.exec("SELECT type FROM conditions WHERE outcome = 'open' ORDER BY type").toArray()).toEqual([{ type: 'baton.other' }]);
    expect(sql.exec("SELECT closed_at, closed_how FROM conditions WHERE outcome = 'closed'").toArray())
      .toEqual(Array.from({ length: 5 }, () => ({ closed_at: now, closed_how: 'cause-ended' })));
    health.alarm(now, o.core.conditions);
    expect(sql.exec("SELECT code, count FROM queue_refusals").toArray()).toEqual([{ code: 'blocked', count: 4 }]);
    expect(sql.exec("SELECT type FROM conditions WHERE outcome = 'open' ORDER BY type").toArray())
      .toEqual([{ type: 'baton.other' }, { type: 'baton.queue-health' }]);
  });
});
