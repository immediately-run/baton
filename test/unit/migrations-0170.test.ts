// S-BTN-91: retire old resource advice without waking work.
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/migrations';
import { rewindOutsideNeeds } from '../lib/migrationRewind';

it('clears resource-only block ages silently and preserves surviving blocks and queue facts', async () => {
  await runInDurableObject(env.BATON.get(env.BATON.idFromName('migrations-0170')), (_o: unknown, state: DurableObjectState) => {
    const sql = state.storage.sql;
    rewindOutsideNeeds(sql);
    for (const m of MIGRATIONS.filter(({ id }) => id > 155 && id < 170)) sql.exec(m.sql);
    sql.exec('PRAGMA foreign_keys = ON');
    sql.exec(`INSERT OR IGNORE INTO repositories (id, github, default_branch, sync_workflow) VALUES ('docs', 'immediately-run/docs', 'main', 'sync.yml')`);
    const all = (q: string) => sql.exec(q).toArray();
    for (const id of ['A', 'B', 'C']) {
      const ticket = `docs:${id}`;
      sql.exec(`INSERT INTO tickets (id, repository_id, local_id, path, title, status, node, queue, tags, requires_clause, depends_on, blocked_by, repos, snapshot_sha, row_hash, course_id, blocked_since)
        VALUES (?, 'docs', ?, ?, ?, '', '', '', '[]', 'none', '[]', '[]', '[]', '', '', 'roadmap-pr', 10)`, ticket, id, `tickets/${id}.md`, id);
      sql.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
        VALUES (?, 'filed', '[]', 0, 1, 'implement', 'course', '', 1)`, ticket);
      sql.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, 'implement', 'ready', 1)`, ticket);
      sql.exec(`INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since)
        VALUES ('docs', ?, 'implement', 'resource', 'quota:model', 10)`, ticket);
    }
    sql.exec(`INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since) VALUES
      ('docs', 'docs:B', '', 'ticket', 'docs:A', 20), ('docs', 'docs:C', 'review', 'ticket', 'docs:A', 30)`);
    expect(all(`SELECT ticket_id FROM queue_observation_facts WHERE payload->>'resource_blocked' = 1 ORDER BY ticket_id`))
      .toEqual(['A', 'B', 'C'].map((id) => ({ ticket_id: `docs:${id}` })));

    state.storage.transactionSync(() => sql.exec(MIGRATIONS.find(({ id }) => id === 170)!.sql));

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
