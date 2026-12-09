// S-BTN-412 / B-358: migration 0183 renames the arena tables in place (R-BTN-88; BATON_SPEC §13).
// A database at 0182 holding an arena, its owner and its policy log keeps every row under the new
// names; the append-only policy triggers still bind, the foreign keys follow the rename, and the
// old names are gone.
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Baton } from '../../src/cloudflare/baton';
import { ARENA_POLICY_REWRITES, seedPreArenaTables } from '../lib/migrationRewind';

it('migration 0183 renames repositories, repository_owners and repository_policies to the arena names, rows and triggers kept', async () => {
  await runInDurableObject(env.BATON.get(env.BATON.idFromName('migrations-0183')), (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    const policies = seedPreArenaTables(sql);

    o.core.migrate();

    const all = (q: string) => sql.exec(q).toArray();
    const tables = all("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => (r as { name: string }).name);
    expect(tables).toEqual(expect.arrayContaining(['arenas', 'arena_owners', 'arena_policies']));
    expect(tables.filter((t) => ['repositories', 'repository_owners', 'repository_policies'].includes(t))).toEqual([]);
    expect(all("SELECT id, github FROM arenas WHERE id = 'docs'")).toEqual([{ id: 'docs', github: 'fixture/docs' }]);
    expect(all('SELECT repository_id, fingerprint FROM arena_owners')).toEqual([{ repository_id: 'docs', fingerprint: 'SHA256:o' }]);
    expect(all("SELECT COUNT(*) AS n FROM arena_policies WHERE repository_id = 'docs'")).toEqual([{ n: policies }]);
    // The policy log stays append-only (R-BTN-188): its triggers followed the rename.
    for (const write of ARENA_POLICY_REWRITES) expect(() => sql.exec(write)).toThrow(/append-only/);
    // Foreign keys name the new table, and nothing dangles.
    for (const t of ['arena_owners', 'arena_policies', 'board_head']) {
      expect([t, all(`SELECT DISTINCT "table" FROM pragma_foreign_key_list('${t}') WHERE "from" = 'repository_id'`)]).toEqual([t, [{ table: 'arenas' }]]);
    }
    expect(all('PRAGMA foreign_key_check')).toEqual([]);
    // No view or trigger still names an old table.
    const sqlText = all("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL").map((r) => (r as { sql: string }).sql).join('\n');
    expect(sqlText).not.toMatch(/\b(REFERENCES|ON|FROM|JOIN|INTO|UPDATE|TABLE)\s+"?(repositories|repository_owners|repository_policies)\b/i);
  });
});
