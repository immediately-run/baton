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

it('drops retired queue-health evidence before the first alarm and keeps other counts', async () => {
  const stub = env.BATON.get(env.BATON.idFromName('migrations-0170-queue-health'));
  await runInDurableObject(stub, (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    rewindResourceRetirement(sql);
    seedLegacyResourceBlocks(sql);
    const now = 16 * 60_000;
    o.core.now = () => now;
    seedLegacyQueueHealthRunners(sql, now);
    // Let the current alarm seed legacy notices on the rewound schema. It requires the
    // newer partial index; drop it again before exercising the real upgrade.
    sql.exec(`CREATE INDEX conditions_open_queue_health ON conditions(id)
      WHERE outcome = 'open' AND type IN ('baton.unclaimable', 'baton.runner-starved', 'baton.no-runner')`);
    // The current alarm reads 0183's `arenas`; on the rewound schema a view of `repositories`
    // stands in, dropped with the index before the real upgrade.
    sql.exec('CREATE VIEW arenas AS SELECT * FROM repositories');
    const diagnosis = (ticket: string, code: string) => ({
      repository_id: 'docs', ticket_id: `docs:${ticket}`, leg: 'implement', queued_since: 1, code,
    });
    const health = o.core.queueHealth;
    health.record(7, 1, [diagnosis('A', 'resource')], 'no-eligible-ticket', true);
    health.record(8, 1, [diagnosis('B', 'resource')], 'no-eligible-ticket', true);
    health.record(8, 1, [diagnosis('B', 'blocked')], 'no-eligible-ticket', true, 2);
    health.alarm(now);
    const open = () => sql.exec(`SELECT COALESCE(ticket_id, ref) AS subject, detail_json->>'$.codes' AS codes
      FROM conditions WHERE outcome = 'open' ORDER BY subject`).toArray();
    expect(open()).toHaveLength(4);

    health.remember(7, 1, [diagnosis('C', 'resource')], 'no-eligible-ticket');
    const batch = health.remember(8, 1, [diagnosis('C', 'resource'), diagnosis('B', 'blocked')], 'no-eligible-ticket');
    expect(health.repeat(batch)).toBe(true);
    sql.exec('DROP INDEX conditions_open_queue_health');
    sql.exec('DROP VIEW arenas');
    o.core.migrate();

    const remaining = (count: number) => ['8', 'docs:B'].map((subject) => ({
      subject, codes: JSON.stringify([{ code: 'blocked', count }]),
    }));
    expect(open()).toEqual(remaining(2));
    expect(sql.exec(`SELECT COALESCE(ticket_id, ref) AS subject, closed_at, closed_how
      FROM conditions WHERE outcome = 'closed' ORDER BY subject`).toArray()).toEqual(
      ['7', 'docs:A'].map((subject) => ({ subject, closed_at: now, closed_how: 'cause-ended' })),
    );
    health.alarm(now);
    expect(open()).toEqual(remaining(4));
    expect(sql.exec("SELECT code FROM queue_refusals UNION SELECT code FROM runner_starvation").toArray())
      .toEqual([{ code: 'blocked' }]);
  });
});
